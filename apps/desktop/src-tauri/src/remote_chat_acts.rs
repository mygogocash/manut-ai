//! A paired phone's Allow, No, answers and Stop taken in the shell while no page is attached (item 222b; docs/remote-access.md,
//! "The phone's chats in the core"). Item 222 moved a phone's reads here; its acts still waited for the page, which checks
//! the person's passkey and then settles the ask through `core_answer`. With no page (a reload, or main's window closed) they
//! waited past the phone's deadline. Now the stream table hands them to `remote_reads.rs`, which answers them here, exactly
//! as the page's server does (`src/remote/serve.ts`, `#allow`, `#reply`, `#stop`) and through the same two gates:
//!
//! - **The passkey, by the gate.** An Allow, and an answer to a question, take two steps: a one-use challenge bound to this
//!   phone, the ask (`askBinding`: the chat and the request id), the revision the phone was shown and the choice (`once`, or
//!   `answerOption` of the exact words), issued by the shell's gate (`remote_gate.rs`); then the phone's signed answer, checked
//!   against the passkey in its own keychain record and its counter stored (`check_answer`, `finish_answer`), as the page's
//!   `shellChallenges` has the gate check it. A No needs no passkey, as on the page: it can only stop something.
//! - **The ask, by the core.** The revision a phone is shown is the generation of the core's record of the ask (the `ask_gen`
//!   stamped on its event), and the shell remembers which asks each phone was shown at which generation (`Reads::shown_now`).
//!   A press is taken only for an ask the core still holds open, at the generation this phone was shown. It then reaches the
//!   agent only through `Core::answer`, which is `ChatSessions::answer` (`core_answer`): the record decided once under
//!   approval-core's rules (`session_core/asks.rs`), carrying that generation, and only then delivered. There is no other way.
//! - **Check again after you wait.** The switch, the phone's pairing and level (the gate, from its keychain record, so a phone
//!   still pending is refused), its session on the stream, whether a page attached, and the ask's generation are read when the
//!   request is taken and again after the passkey's check, right before the act.
//! - **One answerer at a time.** A page that attached while this waited answers from then on: the act stands down `changed`,
//!   and the phone reads the page's view and asks again. Between that last check and the core's decision a page's answer may
//!   still come first; the core decides the ask once whoever asks, so the later one is refused `ask_closed` and nothing
//!   reaches the agent twice.
//! - **A second delivery does nothing.** A challenge is spent by its first answer, so a replayed Allow is refused by the gate.
//!   Each press carries a command id made from what it is (the challenge it answered, or for a No the ask and its
//!   generation), so the core gives a doubled one the same receipt and sends nothing again.
//!
//! What crosses to the phone is a fixed word, a challenge or `done`. Nothing here is logged, and no refusal names a passkey, a
//! key, a token or a chat's text.

use data_encoding::BASE64URL_NOPAD;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Instant;

use crate::lock::LockOrRecover;
use crate::remote_gate::{Form, Gate};
use crate::remote_passkey::Binding;
use crate::remote_reads::{ask_event, approval, id_text, question_ids, refused, session_of, text, Core, Reads, KEY_PREFIX};
use crate::remote_sim_acts::Reply;
use crate::session_core::agent_asks::{Answer, Receipt};
use crate::session_core::journal::Entry;

pub const ALLOW: &str = "allow";
pub const REPLY: &str = "reply";
pub const STOP: &str = "stop";

/// The longest answer to a question, in UTF-16 units (serve.ts `MAX_ANSWER_CHARS`).
pub const ANSWER_CHARS_MAX: usize = 8_000;
/// The largest number a phone may send as an id or a revision (`Number.MAX_SAFE_INTEGER`).
const SAFE_MAX: u64 = 9_007_199_254_740_991;

/// Whether `name` is one of the acts this module takes.
pub fn is_act(name: &str) -> bool {
    matches!(name, ALLOW | REPLY | STOP)
}

/// The act's name as a constant, for the refusals.
pub(crate) fn name_of(name: &str) -> &'static str {
    match name {
        ALLOW => ALLOW,
        REPLY => REPLY,
        _ => STOP,
    }
}

/// One act, read whole.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Act {
    /// Allow once: without `answer` a challenge is asked for, with it the signed answer to one.
    Allow { session: Option<String>, ask: String, revision: u64, answer: Option<Value> },
    /// No to an approval, or an answer to a question; which is read once the ask's kind is known.
    Reply { session: Option<String>, ask: String, request: Value },
    Stop { session: Option<String> },
}

impl Act {
    pub(crate) fn name(&self) -> &'static str {
        match self {
            Act::Allow { .. } => ALLOW,
            Act::Reply { .. } => REPLY,
            Act::Stop { .. } => STOP,
        }
    }
}

fn revision_of(value: Option<&Value>) -> Option<u64> {
    value.and_then(Value::as_u64).filter(|r| (1..=SAFE_MAX).contains(r))
}

/// Reads an act as serve.ts reads it, refusing what it refuses before any ask is looked up.
pub(crate) fn read(id: u64, name: &'static str, request: &Value) -> Result<Act, Value> {
    let refuse = |reason: &str| refused(Some(id), name, reason);
    let chat = id_text(request, "chat");
    let session = chat.and_then(session_of);
    match name {
        ALLOW => {
            // Only Allow once leaves the Mac: Always allow and Allow for the session stay there.
            match request.get("option") {
                None => {}
                Some(Value::String(o)) if o == "once" => {}
                Some(Value::String(o)) if crate::remote_gate::stays_on_mac(o) => return Err(refuse("stays_on_mac")),
                Some(_) => return Err(refuse("not_offered")),
            }
            let (Some(_), Some(ask), Some(revision)) = (chat, id_text(request, "ask"), revision_of(request.get("revision"))) else {
                return Err(refuse("malformed"));
            };
            Ok(Act::Allow { session, ask: ask.to_owned(), revision, answer: request.get("answer").cloned() })
        }
        REPLY => {
            let (Some(_), Some(ask)) = (chat, id_text(request, "ask")) else { return Err(refuse("malformed")) };
            Ok(Act::Reply { session, ask: ask.to_owned(), request: request.clone() })
        }
        _ => Ok(Act::Stop { session }),
    }
}

/// Spends, unchecked, the challenge a refused act's passkey answer names, when it waits for `device` (serve.ts
/// `#spendUnchecked`), so it does not hold one of the phone's four places for its whole minute. An Allow carries its answer as
/// `answer`, a reply as `passkey`.
pub(crate) fn spend_unchecked(core: &dyn Core, device: &str, request: &Value) {
    let field = match request.get("t").and_then(Value::as_str) {
        Some(ALLOW) => "answer",
        Some(REPLY) => "passkey",
        _ => return,
    };
    if let Some(challenge) = crate::remote_sim_acts::challenge_id(request.get(field)) {
        let mut gate = core.gate().lock_or_recover();
        gate.get_or_insert_with(Gate::new).spend(&challenge, device);
    }
}

/// The text the Mac binds an ask's challenge to (project.ts `askBinding`): the chat and the request id as a JSON array.
fn ask_binding(key: &str, rid: &str) -> String {
    serde_json::to_string(&[key, rid]).unwrap_or_default()
}

/// A press's command id, made from what the press is, so the same press sent twice is one press to the core.
fn command_id(parts: &[&str]) -> String {
    let json = serde_json::to_string(parts).unwrap_or_default();
    format!("phone:{}", BASE64URL_NOPAD.encode(&Sha256::digest(json.as_bytes())))
}

/// An ask of a chat as the shell can tell it: its kind's event, and the generation the core holds it open at (none when the
/// core holds it open no longer).
struct Found<'a> {
    event: Option<&'a Entry>,
    open: Option<u64>,
    question: bool,
}

/// Finds the ask `rid` among a chat's entries: `no_ask` when the journal never held one of that id.
fn find_ask<'a>(entries: &'a [Entry], open: Option<u64>, rid: &str) -> Result<Found<'a>, &'static str> {
    let newest = entries
        .iter()
        .rev()
        .find(|e| matches!(text(&e.event, "event"), Some("approval.request" | "clarify.request")) && text(&e.event, "request_id") == Some(rid))
        .ok_or("no_ask")?;
    let question = text(&newest.event, "event") == Some("clarify.request");
    Ok(Found { event: open.and_then(|g| ask_event(entries, rid, g)), open, question })
}

/// What one press settles: which ask, at which generation, with which option and answer, and as which command.
struct Press<'a> {
    name: &'static str,
    form: Form,
    session: &'a str,
    rid: &'a str,
    revision: u64,
    option: &'a str,
    answer: Option<Value>,
    command: String,
}

impl Reads {
    /// The answer to one act from `device`, a refusal included.
    pub(crate) fn act(&self, device: &str, id: u64, act: &Act, reply: &dyn Reply) -> Value {
        let name = act.name();
        let decided = match act {
            Act::Allow { session, ask, revision, answer } => self.allow(device, id, session.as_deref(), ask, *revision, answer.as_ref(), reply),
            Act::Reply { session, ask, request } => self.reply(device, id, session.as_deref(), ask, request, reply),
            Act::Stop { session } => self.stop(device, id, session.as_deref(), reply),
        };
        decided.unwrap_or_else(|reason| refused(Some(id), name, reason))
    }

    /// A chat's entries, or `not_taken` when its journal could not be read (never read as a chat with no asks).
    fn entries_of(&self, session: &str) -> Result<Vec<Entry>, &'static str> {
        self.core.entries(session, crate::remote_reads::VIEW_READ_MAX).map_err(|_| "not_taken")
    }

    /// A challenge for one decision, issued by the gate, as the phone reads it.
    fn challenge(&self, device: &str, id: u64, key: &str, rid: &str, revision: u64, option: &str) -> Result<Value, &'static str> {
        let revision32 = u32::try_from(revision).map_err(|_| "changed")?;
        let nonce = self.core.nonce().ok_or("busy")?;
        let binding = Binding { device_id: device.to_owned(), request_id: ask_binding(key, rid), revision: revision32, option_id: option.to_owned() };
        let issued = {
            let mut gate = self.core.gate().lock_or_recover();
            gate.get_or_insert_with(Gate::new).issue(binding, nonce, Instant::now(), self.core.wall_ms())
        }
        .map_err(|why| if why == "busy" || why == "unknown_device" { why } else { "not_taken" })?;
        Ok(json!({"t": "challenge", "id": id, "chat": key, "ask": rid, "revision": revision, "option": option, "nonce": issued.id, "expiresAt": issued.expires_at}))
    }

    /// Checks the phone's signed answer to the challenge for exactly this device, ask, revision and choice, spends it and
    /// stores its counter. The challenge id it names is handed back, for the press's command id.
    fn passkey(&self, device: &str, key: &str, rid: &str, revision: u64, option: &str, signed: &Value) -> Result<String, &'static str> {
        let revision32 = u32::try_from(revision).map_err(|_| "changed")?;
        let answer = crate::remote_sim_acts::read_answer_at(signed, &ask_binding(key, rid), revision32, option)?;
        let challenge = answer.challenge_id.clone();
        let checked = crate::remote_gate::check_answer(self.core.gate(), device, &answer)?;
        crate::remote_gate::finish_answer(self.core.gate(), checked, |count| self.core.store_count(device, count))?;
        Ok(challenge)
    }

    /// Settles one press, everything read again right before the act: the switch, the phone's pairing and level, its session,
    /// that no page attached meanwhile, and that the core still holds the ask open at the generation this phone was shown.
    /// Then the core's one answer path decides and delivers it.
    fn settle(&self, device: &str, id: u64, press: Press, reply: &dyn Reply) -> Result<Value, &'static str> {
        self.may(device, press.name, press.form, reply)?;
        // A page attached while this waited: it answers from now on, and the phone asks it again from its view.
        if reply.page_attached() {
            return Err("changed");
        }
        let chat = self.find(press.session).ok_or("no_chat")?;
        let generation = chat.open_ask(press.rid).ok_or("ask_closed")?;
        if generation != press.revision || !self.was_shown(device, press.session, press.rid, generation) {
            return Err("changed");
        }
        let answer = Answer {
            command_id: press.command,
            request_id: press.rid.to_owned(),
            option: press.option.to_owned(),
            answer: press.answer,
            seen_revision: 1,
            ask_gen: Some(generation),
            by: device.to_owned(),
        };
        match self.core.answer(chat.id, &answer) {
            Ok(Receipt::Accepted) => Ok(json!({"t": "done", "id": id})),
            // Someone else decided first (the Mac, another phone, the page come back) or the ask went: it is closed now, and
            // the phone is told so, never `done` for an answer that was not its own. Anything else the core could not take.
            Ok(Receipt::Refused { .. }) => Err(if self.find(press.session).and_then(|c| c.open_ask(press.rid)).is_none() { "ask_closed" } else { "not_taken" }),
            Ok(Receipt::Undelivered { .. }) | Err(_) => Err("not_taken"),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn allow(&self, device: &str, id: u64, session: Option<&str>, rid: &str, revision: u64, signed: Option<&Value>, reply: &dyn Reply) -> Result<Value, &'static str> {
        self.may(device, ALLOW, Form::Full, reply)?;
        let session = session.ok_or("no_chat")?;
        let key = format!("{KEY_PREFIX}{session}");
        if let Some(signed) = signed {
            // Step two: the passkey first, so the challenge is spent whatever the ask did meanwhile; then everything again.
            let challenge = self.passkey(device, &key, rid, revision, "once", signed)?;
            let press = Press { name: ALLOW, form: Form::Full, session, rid, revision, option: "once", answer: None, command: command_id(&["once", device, &challenge]) };
            return self.settle(device, id, press, reply);
        }
        // Step one: a challenge for this device, this ask, the revision it was shown and Allow once.
        let chat = self.find(session).ok_or("no_chat")?;
        let entries = self.entries_of(session)?;
        let found = find_ask(&entries, chat.open_ask(rid), rid)?;
        if found.question {
            return Err("no_ask");
        }
        let generation = found.open.ok_or("ask_closed")?;
        let event = found.event.ok_or("changed")?;
        if revision != generation || !self.was_shown(device, session, rid, generation) {
            return Err("changed");
        }
        if !approval(&event.event).offers.contains(&"once") {
            return Err("not_offered");
        }
        self.challenge(device, id, &key, rid, generation, "once")
    }

    fn reply(&self, device: &str, id: u64, session: Option<&str>, rid: &str, request: &Value, reply: &dyn Reply) -> Result<Value, &'static str> {
        // No alone, with no answer, is the narrower form (levels.ts `ruleFor`): Watch may say it, with no passkey.
        let no = request.get("no") == Some(&Value::Bool(true)) && request.get("answer").is_none() && request.get("answers").is_none();
        let form = if no { Form::No } else { Form::Full };
        self.may(device, REPLY, form, reply)?;
        let session = session.ok_or("no_chat")?;
        let key = format!("{KEY_PREFIX}{session}");
        let chat = self.find(session).ok_or("no_chat")?;
        let entries = self.entries_of(session)?;
        let found = find_ask(&entries, chat.open_ask(rid), rid)?;
        let revision = revision_of(request.get("revision"));
        if !found.question {
            // No stays free: it can only stop something, never start it.
            if !no {
                return Err("malformed");
            }
            let generation = found.open.ok_or("ask_closed")?;
            let event = found.event.ok_or("changed")?;
            if revision != Some(generation) || !self.was_shown(device, session, rid, generation) {
                return Err("changed");
            }
            if !approval(&event.event).offers.contains(&"deny") {
                return Err("not_offered");
            }
            let command = command_id(&["deny", device, session, rid, &generation.to_string()]);
            let press = Press { name: REPLY, form: Form::No, session, rid, revision: generation, option: "deny", answer: None, command };
            return self.settle(device, id, press, reply);
        }
        // An answer steers the agent as much as an Allow, so it takes the same challenge, bound to the exact words.
        let generation = found.open.ok_or("ask_closed")?;
        let revision = revision.ok_or("malformed")?;
        let event = found.event.ok_or("changed")?;
        if revision != generation || !self.was_shown(device, session, rid, generation) {
            return Err("changed");
        }
        let (answer, option) = read_answer(&event.event, request).ok_or("malformed")?;
        let Some(signed) = request.get("passkey") else {
            return self.challenge(device, id, &key, rid, generation, &option);
        };
        let challenge = self.passkey(device, &key, rid, generation, &option, signed)?;
        let press = Press { name: REPLY, form: Form::Full, session, rid, revision: generation, option: "answer", answer: Some(answer), command: command_id(&["answer", device, &challenge]) };
        self.settle(device, id, press, reply)
    }

    fn stop(&self, device: &str, id: u64, session: Option<&str>, reply: &dyn Reply) -> Result<Value, &'static str> {
        self.may(device, STOP, Form::Full, reply)?;
        let session = session.ok_or("no_chat")?;
        let chat = self.find(session).ok_or("no_chat")?;
        if !chat.working {
            return Err("no_turn");
        }
        // A page attached meanwhile answers from now on; the phone's Stop is asked of it again.
        if reply.page_attached() {
            return Err("not_taken");
        }
        // The same path the page's Stop takes for a chat of this process: an interrupt through `ChatSessions::input`.
        self.core.stop(chat.id).map(|_| json!({"t": "done", "id": id})).map_err(|_| "not_taken")
    }
}

/// A question's answer as a request carries it: the value the core delivers and the option id its challenge binds
/// (`answerOption`), or none when it is not exactly one text, or for an interview a text or null for each of its questions and
/// nothing else (serve.ts `#readAnswer`).
fn read_answer(ask: &Value, request: &Value) -> Option<(Value, String)> {
    let fits = |v: &Value| v.as_str().filter(|t| !t.is_empty() && t.encode_utf16().count() <= ANSWER_CHARS_MAX).map(str::to_owned);
    let ids = question_ids(ask);
    if !ids.is_empty() {
        let given = request.get("answers")?.as_object()?;
        if given.len() != ids.len() || given.keys().any(|k| !ids.contains(k)) {
            return None;
        }
        // In the order the ask lists its questions, which the phone shows too, never the order the phone sent them in.
        let mut bound: Vec<(String, Option<String>)> = Vec::new();
        for qid in &ids {
            let value = given.get(qid)?;
            bound.push((qid.clone(), if value.is_null() { None } else { Some(fits(value)?) }));
        }
        let json = serde_json::to_string(&("answers", &bound)).ok()?;
        let answer: serde_json::Map<String, Value> = bound.into_iter().map(|(q, v)| (q, v.map_or(Value::Null, Value::String))).collect();
        return Some((Value::Object(answer), crate::remote_sim_acts::option_of_json(&json)));
    }
    let given = fits(request.get("answer")?)?;
    let json = serde_json::to_string(&("text", given.as_str())).ok()?;
    Some((Value::String(given), crate::remote_sim_acts::option_of_json(&json)))
}

#[cfg(test)]
mod tests;

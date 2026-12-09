//! A phone's chat kept up to date from the core while no page is attached (item 222b; docs/remote-access.md, "The phone's
//! chats in the core"). The page's server pushes each change of the chat a phone has in front as an `event`, numbered in its
//! own journal (serve.ts `publish`). With no page, item 222 answered `open` and `catchup` from the core, and the phone then saw
//! nothing change until it asked again. Now the shell does what the page did, from the core:
//!
//! - **A projection per chat.** Each chat a channel has in front is projected: its view as `remote_reads.rs` builds it, and a
//!   cursor of the core's own, `core:<run>:<n>` with a seq that goes up by one for each change. The changes between two
//!   views are the page's (project.ts `chatEvents`): its state when its state or title moved, each message and each ask that
//!   is new or differs, and here also each ask that left, sent closed, since this view keeps no settled ask. An `open` or a
//!   `catchup` is answered at the projection's cursor, so the changes pushed after it follow it exactly. A projection no channel
//!   has in front is let go; the next is numbered as another journal (`<n>` goes up), which every client takes as a new start
//!   rather than as behind what it holds.
//! - **Read from the journal under the core's cursor.** Every `LIVE_TICK` the shell looks at each chat in front: its newest seq
//!   in the journal, its title, its turn and its asks (`change_key`). Only a chat where one of those moved is read again.
//! - **A late read changes nothing.** Each read of a journal takes a ticket before it reads, and a projection moves only to a
//!   view read after the one it holds, so a slow read can never move a phone's chat back.
//! - **It stops when it must.** A channel stops being sent changes when its stream closes, the switch goes off, its phone is
//!   removed or narrowed past reading (the gate, from the keychain record), or a page attaches to its road; each is read when
//!   the tick begins and again right before each send. A page then answers, and the phone's next catch-up takes its view.
//!
//! The same tick moves every other row of a phone's list (item 222c, `remote_rows.rs`), which this module's chat in front
//! leaves out of its row events.
//!
//! Limits: at most `WATCHES_MAX` channels, the oldest let go past it (it hears nothing more and catches up when it asks); at
//! most `EVENTS_MAX` changes pushed for one chat in one tick, and none past `ANSWER_BYTES_MAX` as JSON. A change not pushed
//! still takes its number, so the phone sees a gap and asks for the whole chat, which `ANSWER_BYTES_MAX` bounds.
//!
//! Each ask pushed to a phone is recorded as shown to it (`Reads::shown_now`), as the page's `publish` records it, just
//! before it is sent, since the phone may answer the moment it lands. Nothing here is logged.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

use crate::lock::LockOrRecover;
use crate::remote_gate::Form;
use crate::remote_reads::{ask_shown, bytes, change_key, ChangeKey, Channel, ChatView, Reads, ANSWER_BYTES_MAX, KEY_PREFIX, OPEN};
use crate::remote_sim_acts::Reply;

/// How often the shell looks for changes in the chats phones have in front. A phone's own list is read again every few
/// seconds; a second keeps a chat being read as quick as a person reads it without reading any journal that did not move.
pub const LIVE_TICK: Duration = Duration::from_secs(1);
/// The most channels kept up to date at once: eight phones on a road or two each, with room for redials.
pub const WATCHES_MAX: usize = 64;
/// The most changes pushed for one chat in one tick. Past it the rest are numbered and not sent, and the phone catches up with
/// one whole view, which is smaller than so many changes. A view's own limits (100 messages, 20 asks) allow about 140.
pub const EVENTS_MAX: usize = 64;

struct Watch {
    reply: Arc<dyn Reply>,
    /// The chat in front, by its SESSIONS id: the one this channel's newest `open` or `catchup` named.
    front: String,
    /// When it was last named, so the oldest is let go past `WATCHES_MAX`.
    order: u64,
}

struct Projection {
    journal: String,
    seq: u64,
    view: ChatView,
    key: ChangeKey,
    ticket: u64,
}

#[derive(Default)]
pub(crate) struct Live {
    watches: HashMap<Channel, Watch>,
    projections: HashMap<String, Projection>,
    /// Numbers each projection made in this run, so no two share a journal name.
    made: u64,
    pub(crate) order: u64,
    /// A thread of the shell's ticks while there is something to watch.
    ticking: bool,
    /// The channels sent every row's changes (item 222c, `remote_rows.rs`).
    pub(crate) rows: crate::remote_rows::Listers,
}

impl Live {
    /// A journal name no projection or lister of this run has had.
    pub(crate) fn journal(&mut self, run: &str) -> String {
        self.made += 1;
        format!("core:{run}:{}", self.made)
    }

    /// Each watched channel's chat in front.
    pub(crate) fn watches_fronts(&self) -> HashMap<Channel, String> {
        self.watches.iter().map(|(k, w)| (k.clone(), w.front.clone())).collect()
    }
}

/// The changes that take a phone from `before` to `after` (project.ts `chatEvents`), and a closed copy of each ask that left.
fn changes(before: &ChatView, after: &ChatView) -> Vec<Value> {
    let mut out = Vec::new();
    if before.state != after.state || before.title != after.title {
        out.push(json!({"k": "state", "state": after.state, "step": null, "title": after.title}));
    }
    for message in &after.messages {
        if !before.messages.iter().any(|m| m == message) {
            out.push(json!({"k": "message", "message": message}));
        }
    }
    for ask in &after.asks {
        if !before.asks.iter().any(|a| a == ask) {
            out.push(json!({"k": "ask", "ask": ask}));
        }
    }
    // An ask this view no longer holds was settled or taken back: the phone is told it is closed and offers nothing, so a
    // card it still shows can never be pressed for it.
    for ask in &before.asks {
        if !after.asks.iter().any(|a| a.get("id") == ask.get("id")) {
            let mut closed = ask.clone();
            closed["open"] = json!(false);
            if closed.get("offers").is_some() {
                closed["offers"] = json!([]);
            }
            out.push(json!({"k": "ask", "ask": closed}));
        }
    }
    out
}

impl Reads {
    /// Numbers the view of `session` read with `ticket` under its projection, made now if it has none: the view and cursor a
    /// phone is answered with. The changes since the view the projection held are pushed to the other channels with the chat
    /// in front. A view read before the one the projection holds moves nothing: the newer one is answered instead.
    pub(crate) fn project(&self, session: &str, view: ChatView, key: ChangeKey, ticket: u64) -> (ChatView, Value) {
        let (answered, cursor, pushed) = {
            let mut live = self.live.lock_or_recover();
            let fresh = !live.projections.contains_key(session);
            if fresh {
                let journal = live.journal(&self.run());
                live.projections.insert(session.to_owned(), Projection { journal, seq: 0, view: view.clone(), key: key.clone(), ticket });
            }
            let Some(projection) = live.projections.get_mut(session) else { unreachable!("inserted above") };
            let pushed = if fresh { Vec::new() } else { advance(projection, view, key, ticket) };
            let answered = projection.view.clone();
            let cursor = json!({"journal": projection.journal, "seq": projection.seq});
            (answered, cursor, pushed)
        };
        self.push(session, pushed);
        (answered, cursor)
    }

    /// The channel `channel` keeps `session` in front from now on, and is sent its changes while no page is attached.
    pub(crate) fn watch(self: &Arc<Self>, channel: &Channel, session: String, reply: Arc<dyn Reply>) {
        {
            let mut live = self.live.lock_or_recover();
            live.order += 1;
            let order = live.order;
            live.watches.insert(channel.clone(), Watch { reply, front: session, order });
            while live.watches.len() > WATCHES_MAX {
                let Some(oldest) = live.watches.iter().min_by_key(|(_, w)| w.order).map(|(k, _)| k.clone()) else { break };
                live.watches.remove(&oldest);
            }
        }
        self.tick_soon();
    }

    /// The run's name as a cursor carries it, at most 40 characters.
    fn run(&self) -> String {
        self.core.run().chars().take(40).collect()
    }

    /// A journal name for a new lister (`remote_rows.rs`).
    pub(crate) fn new_journal(&self, live: &mut Live) -> String {
        live.journal(&self.run())
    }

    /// Starts the thread of ticks, unless it runs already. It ends once no channel is watched and none lists.
    pub(crate) fn tick_soon(self: &Arc<Self>) {
        let start = {
            let mut live = self.live.lock_or_recover();
            let start = self.ticker && !live.ticking;
            if start {
                live.ticking = true;
            }
            start
        };
        if start {
            let reads = self.clone();
            let spawned = std::thread::Builder::new().name("remote-live".into()).spawn(move || loop {
                std::thread::sleep(LIVE_TICK);
                reads.tick();
                let mut live = reads.live.lock_or_recover();
                if live.watches.is_empty() && live.rows.is_empty() {
                    live.ticking = false;
                    live.projections.clear();
                    return;
                }
            });
            if spawned.is_err() {
                // No thread: the next watch tries again, and the phone sees changes when it asks.
                self.live.lock_or_recover().ticking = false;
            }
        }
    }

    /// Whether the channel may still be sent changes now: the switch on, its session open, no page on its road, and its phone
    /// kept at a level that reads.
    fn keeps(&self, channel: &Channel, reply: &dyn Reply) -> bool {
        !reply.page_attached() && self.may(&channel.device, OPEN, Form::Full, reply).is_ok()
    }

    /// One look at every chat in front: each that changed is read again and its changes pushed. Channels that may no longer be
    /// sent anything are let go first. Then every lister's rows (`remote_rows.rs`).
    pub(crate) fn tick(&self) {
        if !self.core.ready() {
            return;
        }
        self.tick_fronts();
        self.tick_rows();
    }

    fn tick_fronts(&self) {
        let watches: Vec<(Channel, Arc<dyn Reply>, String)> =
            self.live.lock_or_recover().watches.iter().map(|(k, w)| (k.clone(), w.reply.clone(), w.front.clone())).collect();
        let gone: Vec<Channel> = watches.iter().filter(|(k, r, _)| !self.keeps(k, r.as_ref())).map(|(k, _, _)| k.clone()).collect();
        let fronts: std::collections::HashSet<String> = {
            let mut live = self.live.lock_or_recover();
            for k in &gone {
                live.watches.remove(k);
            }
            let fronts: std::collections::HashSet<String> = live.watches.values().map(|w| w.front.clone()).collect();
            live.projections.retain(|s, _| fronts.contains(s));
            fronts
        };
        if fronts.is_empty() {
            return;
        }
        let chats = self.core.chats();
        for session in fronts {
            let Some(chat) = chats.iter().find(|c| c.session == session) else { continue };
            let key = change_key(self.core.as_ref(), chat);
            if self.live.lock_or_recover().projections.get(&session).is_some_and(|p| p.key == key) {
                continue;
            }
            // A journal that could not be read now is read again at the next tick; nothing is pushed in its place.
            let Ok((view, ticket)) = self.view_of(chat) else { continue };
            let pushed = {
                let mut live = self.live.lock_or_recover();
                match live.projections.get_mut(&session) {
                    Some(projection) => advance(projection, view, key, ticket),
                    None => Vec::new(),
                }
            };
            self.push(&session, pushed);
        }
    }

    /// Sends each numbered change of `session` to every channel with it in front, each checked right before its send, and
    /// records the asks each change carried as shown to that channel's phone just before its send.
    fn push(&self, session: &str, pushed: Vec<(Value, Value)>) {
        if pushed.is_empty() {
            return;
        }
        let to: Vec<(Channel, Arc<dyn Reply>)> =
            self.live.lock_or_recover().watches.iter().filter(|(_, w)| w.front == session).map(|(k, w)| (k.clone(), w.reply.clone())).collect();
        let chat = format!("{KEY_PREFIX}{session}");
        for (channel, reply) in to {
            for (event, cursor) in &pushed {
                if !reply.alive() || !self.keeps(&channel, reply.as_ref()) {
                    break;
                }
                let message = json!({"t": "event", "chat": chat, "event": event, "cursor": cursor});
                // A change past the answer's limit is not sent: the next one shows a gap, and the phone asks for the whole chat.
                let sent = bytes(&message);
                if sent.len() > ANSWER_BYTES_MAX {
                    continue;
                }
                // Recorded before the send, since the phone may answer the moment it lands.
                if let Some(shown) = event.get("ask").and_then(ask_shown) {
                    if event["ask"]["open"] == json!(true) {
                        self.shown_now(&channel.device, Some(session), &[shown]);
                    }
                }
                if !reply.send(&sent) {
                    break;
                }
            }
        }
    }

    /// Channels kept up to date, for the tests.
    #[cfg(test)]
    pub(crate) fn watching(&self) -> usize {
        self.live.lock_or_recover().watches.len()
    }
}

/// Moves `projection` to `view` read with `ticket`, numbering each change; nothing when the view is older than the one held.
fn advance(projection: &mut Projection, view: ChatView, key: ChangeKey, ticket: u64) -> Vec<(Value, Value)> {
    if ticket <= projection.ticket {
        return Vec::new();
    }
    let events = changes(&projection.view, &view);
    projection.view = view;
    projection.key = key;
    projection.ticket = ticket;
    let mut out = Vec::new();
    for (n, event) in events.into_iter().enumerate() {
        projection.seq += 1;
        if n < EVENTS_MAX {
            out.push((event, json!({"journal": projection.journal, "seq": projection.seq})));
        }
    }
    out
}

#[cfg(test)]
mod tests;

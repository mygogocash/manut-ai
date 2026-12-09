//! A simulator's screen as a paired phone sees it, decided in the shell (item 206j; docs/remote-access.md, "The simulator
//! acts in the core"). Until it, a phone's `view_open` of a simulator, its `view_input` (a picture, Take control, a tap,
//! typing) and its `view_close` reached the page whole, and the page's views (`src/remote/views.ts`, item 110) held each
//! frame in its memory and called the shell's `simulators_picture` and `simulators_input` for it. Now the stream table hands
//! those requests here on every road, as 206i hands it `sim_list` and `sim_power`, and the page sees none of them:
//!
//! - A view is the shell's, named by a lower-case UUID whose version digit is 8 (`is_shell_view`); a preview's view (108g) is
//!   the page's, named by `crypto.randomUUID()`, whose version digit is always 4, so the two never meet. Both are UUIDs
//!   because the phone takes no other view name (machine-client's `PREVIEW_ID`), and a frame's id is a UUID for the same
//!   reason. A `view_input` or `view_close` of a shell view's name is answered here, open or not, so a view the shell closed
//!   is refused here as `not_taken` and never reaches the page.
//! - Each request is admitted by the gate from the phone's keychain record, with the switch and the stream read at the
//!   moment of use, again after every wait, and right before the act (`Acts::may`). Opening, Take control, a tap and typing
//!   ask for the person's passkey as they did in the page (once in Work's grace, bound to the channel and to
//!   `answerOption(JSON.stringify([name, payload]))`); a picture only looks, so past the grace it is refused
//!   `passkey_required` and never challenged; letting go and closing take authority away, so they are done whenever they
//!   come (serve.ts `viewQuiet`).
//! - A frame goes to the phone that opened the view, through that session's `Reply`, and nowhere else: nothing here is
//!   logged, an error is one of a few fixed words, and main's page is told only which simulators a phone holds Take control
//!   of (`holds`), as the band said before.
//! - A view ends when the phone closes it, after `VIEW_LEASE` with no picture asked, when the switch goes off, when the
//!   phone is removed or narrowed below Work, and when its stream or session closes (`Acts::session_ended`, and the sweep).
//!   A picture that was being read when it ended is dropped (its view's name is gone, and a name is never given twice),
//!   and so is one read for a phone the gate no longer admits.

use super::*;
use crate::simulators::Input;
use std::time::Duration;

pub const VIEW_OPEN: &str = "view_open";
pub const VIEW_INPUT: &str = "view_input";
pub const VIEW_CLOSE: &str = "view_close";

/// The version digit of every view name this shell gives (RFC 9562's version 8, for an id of one's own making). The page's
/// names come from `crypto.randomUUID()`, version 4.
pub const VIEW_VERSION: u8 = 8;
/// How long a view stands with no picture asked (views.ts `VIEW_LEASE_MS`): past it the view is closed and its hold let go,
/// so a phone that went quiet leaves no control held.
pub const VIEW_LEASE: Duration = Duration::from_secs(15);
/// A view's pictures are read at most once in this long; a request sooner is answered with no new picture.
pub const PICTURE_EVERY: Duration = Duration::from_secs(1);
/// How often the sweep looks for views to end (the lease, the switch, the gate, the stream).
pub const SWEEP_EVERY: Duration = Duration::from_secs(1);
/// A frame's bytes at most (108g's `PREVIEW_MAX_BYTES`), and its sides in pixels: past either it is not handed on, and the
/// request is refused `not_taken`.
pub const FRAME_MAX_BYTES: usize = 4 * 1024 * 1024;
pub const FRAME_SIDE_MAX: u32 = 4096;
/// One part of a frame, as a phone reads it (`PREVIEW_PART`): a part's offset is a multiple of it.
pub const FRAME_PART: usize = 32 * 1024;
/// The longest frame name a request may carry (views.ts `viewAction`).
pub const FRAME_ID_MAX: usize = 64;
/// Pictures being read for one view at once. A request past it is answered with no new picture, as the page answered one
/// asked while it read, rather than queued.
pub const FRAMES_IN_FLIGHT: usize = 1;
/// Taps and typings under way for one view at once. One past it is refused `busy`, which leaves the hold standing.
pub const INPUTS_IN_FLIGHT: usize = 1;
/// Views (open or opening) one phone may have at once, over all its channels and roads, and the whole shell. One past
/// either is refused `busy`. A channel also has at most one view of each simulator (item 110a).
pub const VIEWS_PER_PHONE: usize = 4;
pub const VIEWS_MAX: usize = 16;
/// A tap's place is a fraction of the picture's width and height, from 0 up to and not including this (views.ts
/// `viewAction`); the simulators module turns it into the device's own pixels, inside its screen.
pub const TAP_MAX: f64 = 1.0;
/// The most UTF-8 bytes one typing carries (views.ts `viewAction`, simulators.rs `MAX_TEXT`).
pub const TEXT_MAX_BYTES: usize = 4096;

/// What a tap or typing may be refused with that leaves the hold standing (views.ts `ViewWord`), said to the phone as it is.
const INPUT_WORDS: [&str; 3] = ["uncertain", "busy", "too_long"];
/// The PNG signature every frame begins with.
const PNG: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];

/// Whether a message is a simulator's view this shell answers: a `view_open` that names a `simulator`, or a `view_input`
/// or `view_close` whose `view` is a name this shell gives. A preview's view is the page's.
pub fn claims(message: &Value) -> bool {
    match message.get("t").and_then(Value::as_str) {
        Some(VIEW_OPEN) => message.get("simulator").is_some(),
        Some(VIEW_INPUT | VIEW_CLOSE) => message.get("view").and_then(Value::as_str).is_some_and(is_shell_view),
        _ => false,
    }
}

/// Sixteen random bytes as a UUID in the phone's form (machine-client's `PREVIEW_ID`): lower-case, dashed 8-4-4-4-12, with
/// `version` in its version digit and RFC 9562's variant, so 122 of its bits stay random.
pub(super) fn uuid(mut bytes: [u8; 16], version: u8) -> String {
    bytes[6] = (bytes[6] & 0x0f) | (version << 4);
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = data_encoding::HEXLOWER.encode(&bytes);
    format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
}

/// Whether `view` is a name this shell gives: a lower-case UUID whose version digit is `VIEW_VERSION`. Anything else, a
/// page's UUID or an upper-case spelling included, is not the shell's and goes to the page.
pub fn is_shell_view(view: &str) -> bool {
    let b = view.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_digit() || (b'a'..=b'f').contains(c) })
        && b[14] == b'0' + VIEW_VERSION
}

/// What one view request asks.
#[derive(Debug, Clone)]
pub(super) enum ViewAct {
    Open { simulator: String },
    Picture { view: String, frame: Option<String>, offset: usize },
    Control { view: String, held: bool },
    Input { view: String, input: Input },
    Close { view: String },
}

/// A view request read whole: its id, its name, what it asks, the passkey answer it carries, and the option id that answer
/// must be bound to.
#[derive(Debug)]
pub(super) struct ViewRead {
    pub id: u64,
    pub name: &'static str,
    pub act: ViewAct,
    pub passkey: Option<Value>,
    pub option: String,
}

/// What a request does to the person's authority (serve.ts `viewQuiet`): letting go and closing only take it away, and a
/// picture only looks.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Quiet {
    Release,
    Look,
}

impl ViewAct {
    fn quiet(&self) -> Option<Quiet> {
        match self {
            ViewAct::Close { .. } | ViewAct::Control { held: false, .. } => Some(Quiet::Release),
            ViewAct::Picture { .. } => Some(Quiet::Look),
            _ => None,
        }
    }
}

/// A number as JavaScript's `Number.prototype.toString` writes it, so the option id built here is the one the phone signs
/// over `JSON.stringify`. serde_json writes the same shortest digits, but in its own notation (`1e-6` where JavaScript
/// writes `0.000001`), so its digits and exponent are taken and written again by ECMAScript's rules.
pub fn js_number(value: f64) -> String {
    if value == 0.0 {
        return "0".into();
    }
    let text = serde_json::to_string(&value).unwrap_or_default();
    let (sign, text) = match text.strip_prefix('-') {
        Some(rest) => ("-", rest),
        None => ("", text.as_str()),
    };
    // The digits with no point, and `n`: the number is 0.digits times ten to the `n`.
    let (mantissa, exponent) = match text.split_once(['e', 'E']) {
        Some((m, e)) => (m, e.parse::<i32>().unwrap_or(0)),
        None => (text, 0),
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let joined = format!("{whole}{fraction}");
    let leading = joined.len() - joined.trim_start_matches('0').len();
    let digits = joined.trim_start_matches('0').trim_end_matches('0');
    if digits.is_empty() {
        return "0".into();
    }
    let n = whole.len() as i32 - leading as i32 + exponent;
    let k = digits.len() as i32;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let sign = if e < 0 { '-' } else { '+' };
        if k == 1 { format!("{digits}e{sign}{}", e.abs()) } else { format!("{}.{}e{sign}{}", &digits[..1], &digits[1..], e.abs()) }
    };
    format!("{sign}{body}")
}

fn js_string(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_default()
}

/// The payload's JSON as the phone writes it, field by field in the order serve.ts builds it (`[name, payload]`).
fn signed_text(name: &str, act: &ViewAct) -> String {
    let payload = match act {
        ViewAct::Open { simulator } => format!(r#"{{"simulator":{}}}"#, js_string(simulator)),
        ViewAct::Close { view } => format!(r#"{{"view":{}}}"#, js_string(view)),
        ViewAct::Picture { view, frame, offset } => {
            let frame = frame.as_deref().map_or("null".to_string(), js_string);
            format!(r#"{{"view":{},"action":{{"kind":"picture","frame":{frame},"offset":{offset}}}}}"#, js_string(view))
        }
        ViewAct::Control { view, held } => format!(r#"{{"view":{},"action":{{"kind":"control","held":{held}}}}}"#, js_string(view)),
        ViewAct::Input { view, input: Input::Click { x, y } } => {
            format!(r#"{{"view":{},"action":{{"kind":"click","x":{},"y":{}}}}}"#, js_string(view), js_number(*x), js_number(*y))
        }
        ViewAct::Input { view, input: Input::Text { text } } => {
            format!(r#"{{"view":{},"action":{{"kind":"text","text":{}}}}}"#, js_string(view), js_string(text))
        }
    };
    format!("[{},{payload}]", js_string(name))
}

/// The option id a view request's passkey answer is bound to.
pub(super) fn view_option(name: &str, act: &ViewAct) -> String {
    option_of(&signed_text(name, act))
}

/// A tap's place: a finite fraction from 0 up to `TAP_MAX`.
fn place(value: Option<&Value>) -> Option<f64> {
    value.filter(|v| v.is_number()).and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0 && *n < TAP_MAX)
}

/// A view's action read whole (views.ts `viewAction`): exactly its fields, each of its shape and inside its limit.
fn action(view: String, raw: Option<&Value>) -> Option<ViewAct> {
    let a = raw?.as_object()?;
    let exactly = |names: &[&str]| a.len() == names.len() && names.iter().all(|n| a.contains_key(*n));
    match a.get("kind")?.as_str()? {
        "control" if exactly(&["kind", "held"]) => Some(ViewAct::Control { view, held: a.get("held")?.as_bool()? }),
        "click" if exactly(&["kind", "x", "y"]) => Some(ViewAct::Input { view, input: Input::Click { x: place(a.get("x"))?, y: place(a.get("y"))? } }),
        "text" if exactly(&["kind", "text"]) => {
            let text = a.get("text")?.as_str()?;
            (!text.is_empty() && text.len() <= TEXT_MAX_BYTES).then(|| ViewAct::Input { view, input: Input::Text { text: text.to_owned() } })
        }
        "picture" if exactly(&["kind", "frame", "offset"]) => {
            let frame = match a.get("frame")? {
                Value::Null => None,
                Value::String(f) if f.len() <= FRAME_ID_MAX => Some(f.clone()),
                _ => return None,
            };
            let offset = usize::try_from(a.get("offset")?.as_u64()?).ok().filter(|o| *o < FRAME_MAX_BYTES)?;
            let fits = match frame {
                None => offset == 0,
                Some(_) => offset > 0 && offset % FRAME_PART == 0,
            };
            fits.then_some(ViewAct::Picture { view, frame, offset })
        }
        _ => None,
    }
}

/// Reads a view request whole: its id, its name, and only the fields its name takes, each of its shape. Refused here,
/// before any thread or passkey is spent, as serve.ts refuses before any challenge.
pub(super) fn read(request: &Value) -> Result<ViewRead, Value> {
    let name = request.get("t").and_then(Value::as_str);
    let id = request.get("id").and_then(Value::as_u64).filter(|id| *id <= 9_007_199_254_740_991);
    let Some(id) = id else { return Err(refused(None, name, "malformed")) };
    let malformed = || refused(Some(id), name, "malformed");
    let object = request.as_object().ok_or_else(malformed)?;
    let only = |fields: &[&str]| object.keys().all(|k| k == "t" || k == "id" || fields.contains(&k.as_str()));
    let view = || {
        object.get("view").and_then(Value::as_str).filter(|v| is_shell_view(v)).map(str::to_owned)
    };
    let (name, act) = match name {
        // A view of a simulator names it and nothing else: a `port` beside it is no request.
        Some(VIEW_OPEN) if only(&["simulator", "passkey"]) => {
            let simulator = object.get("simulator").and_then(Value::as_str).filter(|s| sim_id_ok(s)).ok_or_else(malformed)?;
            (VIEW_OPEN, ViewAct::Open { simulator: simulator.to_owned() })
        }
        Some(VIEW_INPUT) if only(&["view", "action", "passkey"]) => (VIEW_INPUT, action(view().ok_or_else(malformed)?, object.get("action")).ok_or_else(malformed)?),
        Some(VIEW_CLOSE) if only(&["view", "passkey"]) => (VIEW_CLOSE, ViewAct::Close { view: view().ok_or_else(malformed)? }),
        _ => return Err(malformed()),
    };
    let option = view_option(name, &act);
    Ok(ViewRead { id, name, act, passkey: object.get("passkey").cloned(), option })
}

/// A frame read from the device: its name, its bytes and its size.
struct Frame {
    id: String,
    bytes: Vec<u8>,
    width: u32,
    height: u32,
}

/// One open view.
struct View {
    key: Key,
    simulator: String,
    /// The session the view was opened on, so the sweep can see it close.
    reply: Arc<dyn Reply>,
    held: bool,
    /// Counts every change of `held`, so an input reserved under one hold neither reaches the device nor lets go of the
    /// hold once the phone let go and took control again meanwhile: that is another hold, the phone's newer turn.
    hold_turn: u64,
    /// When a picture was last asked, or the view opened: the lease runs from it.
    lease: Instant,
    /// When a picture was last read, for `PICTURE_EVERY`.
    read_at: Option<Instant>,
    reading: usize,
    inputs: usize,
    frame: Option<Frame>,
}

#[derive(Default)]
struct ViewState {
    views: HashMap<String, View>,
    /// Views being opened: their channel and simulator, so a second opening of the same is refused while the first waits.
    opening: Vec<(Key, String)>,
    /// Counts every change of the holds, so main's page keeps only the newest it read.
    holds_version: u64,
    sweeping: bool,
}

#[derive(Default)]
pub(super) struct Views {
    state: Mutex<ViewState>,
    /// Wakes the sweep early, for the tests.
    wake: Condvar,
}

/// Which simulators a phone holds Take control of, and the count of changes it was read at (`remote_sim_holds`).
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Holds {
    pub version: u64,
    pub simulators: Vec<String>,
}

/// Gives back a view's opening, however the opening ends.
struct Opening<'a> {
    views: &'a Views,
    key: Key,
    simulator: String,
}

impl Drop for Opening<'_> {
    fn drop(&mut self) {
        let mut state = self.views.state.lock_or_recover();
        if let Some(at) = state.opening.iter().position(|(k, s)| *k == self.key && *s == self.simulator) {
            state.opening.remove(at);
        }
    }
}

fn picture_part(id: u64, frame: &Frame, offset: usize) -> Value {
    let end = frame.bytes.len().min(offset + FRAME_PART);
    json!({"t": "done", "id": id, "picture": {
        "frame": frame.id, "mime": "image/png", "data": BASE64URL_NOPAD.encode(&frame.bytes[offset..end]),
        "total": frame.bytes.len(), "offset": offset, "width": frame.width, "height": frame.height,
    }})
}

/// A frame fit to hand on: a PNG inside the byte and side limits.
fn frame_ok(bytes: &[u8], width: u32, height: u32) -> bool {
    bytes.len() <= FRAME_MAX_BYTES && bytes.starts_with(&PNG) && (1..=FRAME_SIDE_MAX).contains(&width) && (1..=FRAME_SIDE_MAX).contains(&height)
}

impl Acts {
    /// The answer to one view request, and a refused passkey answer's challenge spent.
    pub(super) fn view_answer(self: &Arc<Self>, key: &Key, read: &ViewRead, reply: &Arc<dyn Reply>) -> Value {
        match self.view_decide(key, read, reply) {
            Ok(answer) => answer,
            Err(reason) => {
                self.spend(&key.device, read.passkey.as_ref());
                refused(Some(read.id), Some(read.name), reason)
            }
        }
    }

    /// Whether `key` may still have `name` done, as `may`; when it may not, every view of the channel ends at once (the
    /// switch went off, the phone was removed or narrowed, or the session closed), as the page's `#owns` ended one.
    fn may_view(&self, key: &Key, name: &str, reply: &dyn Reply) -> Result<(u64, Passkey), &'static str> {
        let may = self.may(key, name, reply);
        if may.is_err() {
            self.close_where(|v| v.key == *key);
        }
        may
    }

    fn view_decide(self: &Arc<Self>, key: &Key, read: &ViewRead, reply: &Arc<dyn Reply>) -> Result<Value, &'static str> {
        let tools = self.env.tools().ok_or("not_offered")?;
        let (epoch, needs) = self.may_view(key, read.name, reply.as_ref())?;
        match read.act.quiet() {
            // Letting go and closing take authority away, so they are done with whatever passkey they carry or lack; a
            // challenge one names is spent, since nothing will check it.
            Some(Quiet::Release) => {
                self.spend(&key.device, read.passkey.as_ref());
                return self.view_do(key, read, tools.as_ref(), reply, epoch);
            }
            Some(Quiet::Look) | None => {}
        }
        if let Some(passkey) = &read.passkey {
            self.check(key, passkey, &read.option)?;
            return self.view_do(key, read, tools.as_ref(), reply, epoch);
        }
        if self.in_grace(key, needs) {
            return self.view_do(key, read, tools.as_ref(), reply, epoch);
        }
        // A picture only looks: nobody answers a challenge for a poll, and one issued would hold one of the phone's four
        // places for a minute.
        if read.act.quiet() == Some(Quiet::Look) {
            return Err("passkey_required");
        }
        self.challenge(key, read.id, read.name, work_binding(&key.device, &key.session_name()), read.option.clone(), reply.as_ref())
    }

    /// Work's grace renewed for an opening, Take control, a tap and typing: never for a picture, a release or a close.
    fn view_renew(&self, key: &Key, epoch: u64) {
        let mut gate = self.env.gate().lock_or_recover();
        gate.get_or_insert_with(Gate::new).renew(&key.device, &key.session_name(), epoch, Instant::now());
    }

    /// Does one view request, once the passkey or the grace allowed it, checking the switch, the gate and the stream again
    /// first, since the passkey's check waited on the keychain.
    fn view_do(self: &Arc<Self>, key: &Key, read: &ViewRead, tools: &dyn Tools, reply: &Arc<dyn Reply>, epoch: u64) -> Result<Value, &'static str> {
        self.may_view(key, read.name, reply.as_ref())?;
        let id = read.id;
        match &read.act {
            ViewAct::Open { simulator } => self.open(key, id, simulator, tools, reply, epoch),
            ViewAct::Picture { view, frame, offset } => self.picture(key, id, view, frame.as_deref(), *offset, tools, reply.as_ref()),
            ViewAct::Control { view, held } => {
                let changed = {
                    let mut state = self.views.state.lock_or_recover();
                    let Some(simulator) = state.views.get(view).filter(|v| v.key == *key).map(|v| v.simulator.clone()) else { return Err("not_taken") };
                    if *held && !simulator.starts_with("android:") {
                        // `simctl` has no tap or key: an iPhone's Take control ends the view, as the page's did.
                        drop(state);
                        self.close_view(view);
                        return Err("not_taken");
                    }
                    // Checked and taken with nothing let go between, so two Take controls can never both win (item 110a).
                    if *held && state.views.iter().any(|(name, other)| name != view && other.held && other.simulator == simulator) {
                        return Err("busy");
                    }
                    let v = state.views.get_mut(view).ok_or("not_taken")?;
                    let changed = v.held != *held;
                    v.held = *held;
                    if changed {
                        v.hold_turn += 1;
                        state.holds_version += 1;
                    }
                    changed
                };
                if changed {
                    self.env.holds_changed();
                }
                if *held {
                    self.view_renew(key, epoch);
                }
                Ok(json!({"t": "done", "id": id}))
            }
            ViewAct::Input { view, input } => self.input(key, id, view, input, tools, reply.as_ref(), epoch),
            ViewAct::Close { view } => {
                let owned = self.views.state.lock_or_recover().views.get(view).is_some_and(|v| v.key == *key);
                if !owned {
                    return Err("not_taken");
                }
                self.close_view(view);
                Ok(json!({"t": "done", "id": id}))
            }
        }
    }

    fn open(self: &Arc<Self>, key: &Key, id: u64, simulator: &str, tools: &dyn Tools, reply: &Arc<dyn Reply>, epoch: u64) -> Result<Value, &'static str> {
        // Looked at and reserved with nothing let go between, so two openings that arrive together cannot both pass.
        let _opening = {
            let mut state = self.views.state.lock_or_recover();
            let same = |k: &Key, s: &str| *k == *key && s == simulator;
            if state.opening.iter().any(|(k, s)| same(k, s)) || state.views.values().any(|v| same(&v.key, &v.simulator)) {
                return Err("busy");
            }
            let phone = state.opening.iter().filter(|(k, _)| k.device == key.device).count()
                + state.views.values().filter(|v| v.key.device == key.device).count();
            if phone >= VIEWS_PER_PHONE || state.opening.len() + state.views.len() >= VIEWS_MAX {
                return Err("busy");
            }
            state.opening.push((key.clone(), simulator.to_owned()));
            Opening { views: &self.views, key: key.clone(), simulator: simulator.to_owned() }
        };
        // A view opens only of a device the shell lists as on.
        let listing = tools.list().map_err(|_| "not_taken")?;
        let on = listing.get("devices").and_then(Value::as_array).is_some_and(|devices| {
            devices.iter().any(|d| d.get("id").and_then(Value::as_str) == Some(simulator) && d.get("state").and_then(Value::as_str) == Some("on"))
        });
        if !on {
            return Err("not_taken");
        }
        self.may_view(key, VIEW_OPEN, reply.as_ref())?;
        let nonce = self.env.nonce().ok_or("busy")?;
        let name = uuid(nonce[..16].try_into().map_err(|_| "busy")?, VIEW_VERSION);
        {
            let mut state = self.views.state.lock_or_recover();
            // With no sweep, a view would outlive its lease: none is opened rather than one that cannot end by itself.
            if !state.sweeping {
                let acts = Arc::downgrade(self);
                let spawned = std::thread::Builder::new().name("remote-sim-views".into()).spawn(move || sweep_loop(acts));
                if spawned.is_err() {
                    return Err("busy");
                }
                state.sweeping = true;
            }
            state.views.insert(name.clone(), View {
                key: key.clone(),
                simulator: simulator.to_owned(),
                reply: reply.clone(),
                held: false,
                hold_turn: 0,
                lease: Instant::now(),
                read_at: None,
                reading: 0,
                inputs: 0,
                frame: None,
            });
        }
        self.view_renew(key, epoch);
        Ok(json!({"t": "done", "id": id, "view": name}))
    }

    #[allow(clippy::too_many_arguments)]
    fn picture(&self, key: &Key, id: u64, view: &str, frame: Option<&str>, offset: usize, tools: &dyn Tools, reply: &dyn Reply) -> Result<Value, &'static str> {
        let simulator = {
            let mut state = self.views.state.lock_or_recover();
            let v = state.views.get_mut(view).filter(|v| v.key == *key).ok_or("not_taken")?;
            let now = Instant::now();
            v.lease = now;
            if let Some(frame) = frame {
                // A later part of the frame on hand, from memory.
                let current = v.frame.as_ref().filter(|f| f.id == frame && offset < f.bytes.len()).ok_or("not_taken")?;
                return Ok(picture_part(id, current, offset));
            }
            let recent = v.read_at.is_some_and(|at| now.checked_duration_since(at).is_none_or(|gone| gone < PICTURE_EVERY));
            if v.reading >= FRAMES_IN_FLIGHT || recent {
                return Ok(json!({"t": "done", "id": id, "picture": null}));
            }
            v.reading += 1;
            v.read_at = Some(now);
            v.simulator.clone()
        };
        let shot = tools.picture(&simulator);
        // After the wait: the frame is the phone's only while the gate still admits it (a refusal ends the channel's views,
        // and this frame with them) and while its view stands.
        self.may_view(key, VIEW_INPUT, reply)?;
        let mut state = self.views.state.lock_or_recover();
        let Some(v) = state.views.get_mut(view) else { return Err("not_taken") };
        v.reading = v.reading.saturating_sub(1);
        v.read_at = Some(Instant::now());
        let (bytes, width, height) = shot.map_err(|_| "not_taken")?;
        if !frame_ok(&bytes, width, height) {
            return Err("not_taken");
        }
        if v.frame.as_ref().is_some_and(|f| f.width == width && f.height == height && f.bytes == bytes) {
            return Ok(json!({"t": "done", "id": id, "picture": null}));
        }
        let nonce = self.env.nonce().ok_or("not_taken")?;
        let made = Frame { id: uuid(nonce[..16].try_into().map_err(|_| "not_taken")?, 4), bytes, width, height };
        let answer = picture_part(id, &made, 0);
        v.frame = Some(made);
        Ok(answer)
    }

    #[allow(clippy::too_many_arguments)]
    fn input(&self, key: &Key, id: u64, view: &str, input: &Input, tools: &dyn Tools, reply: &dyn Reply, epoch: u64) -> Result<Value, &'static str> {
        let (simulator, turn) = {
            let mut state = self.views.state.lock_or_recover();
            let v = state.views.get_mut(view).filter(|v| v.key == *key).ok_or("not_taken")?;
            // Input with no hold is dropped, and said to be: `done` would say a tap landed that nothing saw.
            if !v.held {
                return Err("not_taken");
            }
            if v.inputs >= INPUTS_IN_FLIGHT {
                return Err("busy");
            }
            v.inputs += 1;
            (v.simulator.clone(), v.hold_turn)
        };
        // Read again once the device was looked up (an Android's serial can take `adb` a while), right before the tap or the
        // typing is sent: the switch, the gate and the session, and the very hold this input was reserved under. A view
        // closed, or a hold let go (and perhaps taken again) meanwhile, sends nothing.
        let still = || -> Result<(), String> {
            self.may(key, VIEW_INPUT, reply).map_err(String::from)?;
            let state = self.views.state.lock_or_recover();
            match state.views.get(view) {
                Some(v) if v.key == *key && v.held && v.hold_turn == turn => Ok(()),
                _ => Err("not_taken".into()),
            }
        };
        let done = tools.input(&simulator, input, &still);
        self.may_view(key, VIEW_INPUT, reply)?;
        let released = {
            let mut state = self.views.state.lock_or_recover();
            let Some(v) = state.views.get_mut(view) else { return Err("not_taken") };
            v.inputs = v.inputs.saturating_sub(1);
            match &done {
                Ok(()) => false,
                // The hold stands, here and for the phone, and the phone is told why.
                Err(word) if INPUT_WORDS.contains(&word.as_str()) => {
                    return Err(INPUT_WORDS.iter().find(|w| **w == word.as_str()).copied().unwrap_or("not_taken"));
                }
                // Any other failure lets go of the hold, as `not_taken` tells the phone none stands, but only the hold this
                // input was reserved under: one the phone took again meanwhile is its newer turn, and stands.
                Err(_) => {
                    let changed = v.held && v.hold_turn == turn;
                    if changed {
                        v.held = false;
                        v.hold_turn += 1;
                        state.holds_version += 1;
                    }
                    changed
                }
            }
        };
        if released {
            self.env.holds_changed();
        }
        done.map_err(|_| "not_taken")?;
        self.view_renew(key, epoch);
        Ok(json!({"t": "done", "id": id}))
    }

    /// Ends one view: its frame dropped, its hold let go.
    fn close_view(&self, view: &str) {
        self.close_where_named(|name, _| name == view);
    }

    fn close_where(&self, which: impl Fn(&View) -> bool) {
        self.close_where_named(|_, v| which(v));
    }

    fn close_where_named(&self, which: impl Fn(&str, &View) -> bool) {
        let held = {
            let mut state = self.views.state.lock_or_recover();
            let gone: Vec<String> = state.views.iter().filter(|(name, v)| which(name, v)).map(|(name, _)| name.clone()).collect();
            let mut held = false;
            for name in gone {
                if let Some(v) = state.views.remove(&name) {
                    held |= v.held;
                }
            }
            if held {
                state.holds_version += 1;
            }
            held
        };
        if held {
            self.env.holds_changed();
        }
    }

    /// The session `session` on `stream` closed: its views end at once, and a picture or a tap still under way for them is
    /// dropped when it finishes.
    pub fn session_ended(&self, stream: u32, session: u64) {
        self.close_where(|v| v.key.stream == stream && v.key.session == session);
    }

    /// Ends every view whose lease ran out by `now`, whose session closed, or whose phone the switch or the gate no longer
    /// admits. Run by the sweep each `SWEEP_EVERY`, and by the tests with a clock of their own.
    pub(super) fn sweep(&self, now: Instant) {
        let views: Vec<(String, Key, Arc<dyn Reply>, Instant)> = {
            let state = self.views.state.lock_or_recover();
            state.views.iter().map(|(name, v)| (name.clone(), v.key.clone(), v.reply.clone(), v.lease)).collect()
        };
        for (name, key, reply, lease) in views {
            if self.may(&key, VIEW_INPUT, reply.as_ref()).is_err() {
                self.close_view(&name);
            } else if now.checked_duration_since(lease).is_some_and(|gone| gone >= VIEW_LEASE) {
                // Only while its lease is still the one read above: a picture asked meanwhile renewed it.
                self.close_where_named(|n, v| n == name && v.lease == lease);
            }
        }
    }

    /// Which simulators a phone holds Take control of now, for main's page.
    pub fn holds(&self) -> Holds {
        let state = self.views.state.lock_or_recover();
        let mut simulators: Vec<String> = state.views.values().filter(|v| v.held).map(|v| v.simulator.clone()).collect();
        simulators.sort();
        simulators.dedup();
        Holds { version: state.holds_version, simulators }
    }

    /// The views open now, for the tests.
    #[cfg(test)]
    pub(super) fn views_open(&self) -> usize {
        self.views.state.lock_or_recover().views.len()
    }

    /// Keeps the background sweep from starting, so a test's own sweep is the only one: marked as running, a view's open
    /// spawns none.
    #[cfg(test)]
    pub(super) fn views_no_sweep(&self) {
        self.views.state.lock_or_recover().sweeping = true;
    }

    /// When a view's lease began, so a test can sweep at its very edge.
    #[cfg(test)]
    pub(super) fn views_lease(&self, view: &str) -> Option<Instant> {
        self.views.state.lock_or_recover().views.get(view).map(|v| v.lease)
    }

    /// Renews a view's lease now, as a picture asked does.
    #[cfg(test)]
    pub(super) fn views_touch(&self, view: &str) {
        if let Some(v) = self.views.state.lock_or_recover().views.get_mut(view) {
            v.lease = Instant::now();
        }
    }

    /// Moves a view's last picture `by` into the past, so a test need not wait `PICTURE_EVERY`.
    #[cfg(test)]
    pub(super) fn views_age(&self, view: &str, by: Duration) {
        if let Some(v) = self.views.state.lock_or_recover().views.get_mut(view) {
            v.read_at = v.read_at.and_then(|at| at.checked_sub(by));
        }
    }
}

/// The sweep: each `SWEEP_EVERY` until no view is left, or the acts are gone.
fn sweep_loop(acts: std::sync::Weak<Acts>) {
    loop {
        let Some(strong) = acts.upgrade() else { return };
        {
            let state = strong.views.state.lock_or_recover();
            let (state, _) = strong.views.wake.wait_timeout(state, SWEEP_EVERY).unwrap_or_else(|e| e.into_inner());
            drop(state);
        }
        strong.sweep(Instant::now());
        let mut state = strong.views.state.lock_or_recover();
        if state.views.is_empty() && state.opening.is_empty() {
            state.sweeping = false;
            return;
        }
    }
}

/// Which simulators a phone holds Take control of, for main's band (item 206j). Only main's page asks: the check is in this
/// handler as well as lib.rs's caller guard.
#[tauri::command]
pub fn remote_sim_holds<R: tauri::Runtime>(webview: tauri::Webview<R>) -> Result<Holds, String> {
    crate::remote_relay::main_only(&webview)?;
    Ok(ACTS.holds())
}


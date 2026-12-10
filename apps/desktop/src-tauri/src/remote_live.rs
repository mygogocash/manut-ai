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
//!   rather than as behind what it holds. A channel's watch is made with the projection its view was numbered under, in one
//!   step, so no tick can let that projection go before the watch that keeps it is there.
//! - **The view first, then its changes.** A watch made with a view is held until that view has been sent: a change numbered
//!   meanwhile waits in the watch (at most `EVENTS_MAX`), and goes right after the view, in order. Every change is numbered
//!   and sent under one lock (`Reads::sending`), so no two pushes of a chat cross on the way to a phone.
//! - **Read from the journal under the core's cursor.** Every `LIVE_TICK` the shell looks at each chat in front: its newest seq
//!   in the journal, its title, its turn and its asks (`change_key`). Only a chat where one of those moved is read again.
//! - **A late read changes nothing.** Each read of a journal takes a ticket before it reads, and a projection moves only to a
//!   view read after the one it holds, so a slow read can never move a phone's chat back.
//! - **It stops when it must.** A channel stops being sent changes when its stream closes, the switch goes off, its phone is
//!   removed or narrowed past reading (the gate, from the keychain record), or a page attaches to its road; each is read when
//!   the tick begins and again right before each send, and the page's last under the road's own lock with the send
//!   (`Reply::send_unpaged`). A page then answers, and the phone's next catch-up takes its view.
//!
//! The same tick moves every other row of a phone's list (item 222c, `remote_rows.rs`), which this module's chat in front
//! leaves out of its row events.
//!
//! Limits: at most `WATCHES_MAX` channels, the oldest let go past it (it hears nothing more and catches up when it asks); at
//! most `EVENTS_MAX` changes pushed for one chat in one tick, and none past `ANSWER_BYTES_MAX` as JSON. A change not pushed
//! still takes its number, and so does a rewind or a dropped send, which takes messages away where a change can only add or
//! replace them. Either way the push ends with a state change numbered past a number never sent, so even a chat that then
//! goes quiet shows the phone a gap at once, and the phone asks for the whole chat, which `ANSWER_BYTES_MAX` bounds.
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
    /// When it was last named, so the oldest is let go past `WATCHES_MAX`, and which naming a view's send belongs to.
    order: u64,
    /// Whether the view this watch was made with has been sent. Until then a change is held, not sent, since a phone drops a
    /// change of a chat it has no view of yet, and a view that came after its own changes would leave them out.
    primed: bool,
    /// The changes numbered while the view was on its way, oldest first, at most `EVENTS_MAX`.
    held: Vec<(Value, Value)>,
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

    /// Makes `channel` keep `session` in front from now on, held until its view is sent (`Reads::sent_view`); the oldest is
    /// let go past `WATCHES_MAX`. The naming's number, which the view's send names.
    pub(crate) fn add_watch(&mut self, channel: &Channel, session: &str, reply: Arc<dyn Reply>) -> u64 {
        self.order += 1;
        let order = self.order;
        self.watches.insert(channel.clone(), Watch { reply, front: session.to_owned(), order, primed: false, held: Vec::new() });
        while self.watches.len() > WATCHES_MAX {
            let Some(oldest) = self.watches.iter().min_by_key(|(_, w)| w.order).map(|(k, _)| k.clone()) else { break };
            self.watches.remove(&oldest);
        }
        order
    }

    /// Holds `pushed`, changes of `session`, for each watch of it whose view has not been sent yet. Past `EVENTS_MAX` the
    /// newest takes the last place, so what is held still ends at a gap the phone sees.
    fn hold(&mut self, session: &str, pushed: &[(Value, Value)]) {
        for w in self.watches.values_mut().filter(|w| w.front == session && !w.primed) {
            for change in pushed {
                if w.held.len() < EVENTS_MAX {
                    w.held.push(change.clone());
                } else if let Some(last) = w.held.last_mut() {
                    *last = change.clone();
                }
            }
        }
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

/// Whether going from `before` to `after` took messages away (a rewind, or a send the agent dropped), which no change can
/// say: a message `before` held is gone while a newer one of `before` is still there, or none of `before` is left. Only the
/// oldest leave when the view is full (`MESSAGES_MAX`), so the messages gone from the front of `before`, up to the first one
/// still held, are no removal; a follow-up dropped from the middle, with the newest kept, is one (CodeRabbit on #987).
fn took_away(before: &ChatView, after: &ChatView) -> bool {
    let held = |m: &Value| after.messages.iter().any(|n| n.get("id") == m.get("id"));
    match before.messages.iter().position(held) {
        None => !before.messages.is_empty(),
        Some(first) => !before.messages[first..].iter().all(held),
    }
}

/// A change as a phone is sent it.
fn message_of(chat: &str, event: &Value, cursor: &Value) -> Value {
    json!({"t": "event", "chat": chat, "event": event, "cursor": cursor})
}

impl Reads {
    /// Numbers the view of `session` read with `ticket` under its projection, made now if it has none: the view and cursor a
    /// phone is answered with. The changes since the view the projection held are pushed to the other channels with the chat
    /// in front. A view read before the one the projection holds moves nothing: the newer one is answered instead. With
    /// `watcher`, that channel keeps the chat in front from here on, its watch made in the same step as the projection (so no
    /// tick can let the projection go before the watch is there) and held until `sent_view`; its number is handed back.
    pub(crate) fn project(&self, session: &str, view: ChatView, key: ChangeKey, ticket: u64, watcher: Option<(&Channel, Arc<dyn Reply>)>) -> (ChatView, Value, Option<u64>) {
        let _sending = self.sending.lock_or_recover();
        let (answered, cursor, pushed, order) = {
            let mut live = self.live.lock_or_recover();
            let fresh = !live.projections.contains_key(session);
            if fresh {
                let journal = live.journal(&self.run());
                live.projections.insert(session.to_owned(), Projection { journal, seq: 0, view: view.clone(), key: key.clone(), ticket });
            }
            let chat = format!("{KEY_PREFIX}{session}");
            let Some(projection) = live.projections.get_mut(session) else { unreachable!("inserted above") };
            let pushed = if fresh { Vec::new() } else { advance(projection, &chat, view, key, ticket) };
            let answered = projection.view.clone();
            let cursor = json!({"journal": projection.journal, "seq": projection.seq});
            // Held for the channels whose views are on their way, then the new watch: its own view already holds these.
            live.hold(session, &pushed);
            let order = watcher.map(|(channel, reply)| live.add_watch(channel, session, reply));
            (answered, cursor, pushed, order)
        };
        self.push(session, pushed);
        (answered, cursor, order)
    }

    /// The view a watch numbered `order` was made with has been sent to `channel`, or could not be (`sent` false). Sent: the
    /// changes held meanwhile go now, in order, and the channel is sent each change from here on. Not sent: the watch is let
    /// go. A watch made again since (another `open`, another number) is left alone. The caller holds `sending` across the
    /// view's send and this, so no change of the chat reaches the phone between the two.
    pub(crate) fn sent_view(self: &Arc<Self>, channel: &Channel, order: u64, sent: bool) {
        let primed = {
            let mut live = self.live.lock_or_recover();
            match live.watches.get_mut(channel) {
                Some(w) if w.order == order && !w.primed && sent => {
                    w.primed = true;
                    Some((w.reply.clone(), w.front.clone(), std::mem::take(&mut w.held)))
                }
                Some(w) if w.order == order && !sent => {
                    live.watches.remove(channel);
                    None
                }
                _ => None,
            }
        };
        let Some((reply, session, held)) = primed else { return };
        self.send_changes(channel, reply.as_ref(), &session, &held);
        self.tick_soon();
    }

    /// Lets go of the watch numbered `order` that a view was answered under and then not sent (a refusal took its place).
    pub(crate) fn unwatch(&self, channel: &Channel, order: u64) {
        let mut live = self.live.lock_or_recover();
        if live.watches.get(channel).is_some_and(|w| w.order == order) {
            live.watches.remove(channel);
        }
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
            let chat = format!("{KEY_PREFIX}{session}");
            let _sending = self.sending.lock_or_recover();
            let pushed = {
                let mut live = self.live.lock_or_recover();
                let pushed = match live.projections.get_mut(&session) {
                    Some(projection) => advance(projection, &chat, view, key, ticket),
                    None => Vec::new(),
                };
                live.hold(&session, &pushed);
                pushed
            };
            self.push(&session, pushed);
        }
    }

    /// Sends each numbered change of `session` to every channel with it in front whose view has been sent (the others hold
    /// them, `Live::hold`). The caller holds `sending`, so changes go out in the order they were numbered.
    fn push(&self, session: &str, pushed: Vec<(Value, Value)>) {
        if pushed.is_empty() {
            return;
        }
        let to: Vec<(Channel, Arc<dyn Reply>)> = self
            .live
            .lock_or_recover()
            .watches
            .iter()
            .filter(|(_, w)| w.front == session && w.primed)
            .map(|(k, w)| (k.clone(), w.reply.clone()))
            .collect();
        for (channel, reply) in to {
            self.send_changes(&channel, reply.as_ref(), session, &pushed);
        }
    }

    /// Sends `changes` of `session` to one channel, in order, each checked right before its send (the page's attachment under
    /// the road's lock with the send itself), and records the asks each carried as shown to the phone just before its send.
    /// The first that cannot be sent ends the rest: the phone sees the gap and catches up.
    fn send_changes(&self, channel: &Channel, reply: &dyn Reply, session: &str, changes: &[(Value, Value)]) {
        let chat = format!("{KEY_PREFIX}{session}");
        for (event, cursor) in changes {
            if !reply.alive() || !self.keeps(channel, reply) {
                break;
            }
            // Recorded before the send, since the phone may answer the moment it lands.
            if let Some(shown) = event.get("ask").and_then(ask_shown) {
                if event["ask"]["open"] == json!(true) {
                    self.shown_now(&channel.device, Some(session), &[shown]);
                }
            }
            if !reply.send_unpaged(&bytes(&message_of(&chat, event, cursor))) {
                break;
            }
        }
    }

    /// Channels kept up to date, for the tests.
    #[cfg(test)]
    pub(crate) fn watching(&self) -> usize {
        self.live.lock_or_recover().watches.len()
    }
}

/// Moves `projection` (of the chat a phone knows as `chat`) to `view` read with `ticket`, numbering each change; nothing when
/// the view is older than the one held. Every change takes its number, sent or not. Once one is left out (past `EVENTS_MAX`,
/// or past `ANSWER_BYTES_MAX` as JSON), or the move took messages away, none after it is sent, and the push ends with the
/// chat's state numbered past a number never sent: the gap a phone with the chat in front sees at once, and asks the whole
/// chat for, even when nothing changes after.
fn advance(projection: &mut Projection, chat: &str, view: ChatView, key: ChangeKey, ticket: u64) -> Vec<(Value, Value)> {
    if ticket <= projection.ticket {
        return Vec::new();
    }
    let events = changes(&projection.view, &view);
    let mut omitted = took_away(&projection.view, &view);
    let marker = json!({"k": "state", "state": view.state, "step": null, "title": view.title});
    projection.view = view;
    projection.key = key;
    projection.ticket = ticket;
    let mut out = Vec::new();
    for event in events {
        projection.seq += 1;
        if omitted {
            continue;
        }
        let cursor = json!({"journal": projection.journal, "seq": projection.seq});
        // One place is kept for the marker, so a push is never more than `EVENTS_MAX`.
        if out.len() + 1 >= EVENTS_MAX || bytes(&message_of(chat, &event, &cursor)).len() > ANSWER_BYTES_MAX {
            omitted = true;
            continue;
        }
        out.push((event, cursor));
    }
    if omitted {
        // A number never sent, then the marker after it.
        projection.seq += 2;
        out.push((marker, json!({"journal": projection.journal, "seq": projection.seq})));
    }
    out
}

#[cfg(test)]
mod tests;

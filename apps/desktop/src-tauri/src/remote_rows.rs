//! Every row of a paired phone's list kept moving from the core while no page is attached (item 222c; docs/remote-access.md,
//! "The phone's chats in the core"). Item 222b pushed the changes of the chat a phone has in front (`remote_live.rs`); the
//! other rows moved only at the phone's next list read, every five seconds (machine-client's `LIST_MS`). The page's server
//! sends a `state` event of a chat out of front, which the phone applies to that chat's row alone (serve.ts `publish`,
//! machine-client's `#onEvent`); the shell now sends the same event for every row its list shows:
//!
//! - **What the phone was sent.** A channel that was answered a list is a lister: it keeps the rows that answer held (each
//!   chat's title and state), and the ticket of the newest read it was brought up to. Each later list answer replaces the
//!   rows with what it carried, since that is what the phone now shows, however old.
//! - **Only what the list shows.** A row's change is its `state` event (`{"k":"state","state","step":null,"title"}`, the
//!   page's shape): the title masked as the list masks it, and the state the list says (`needs_you` while an ask is open,
//!   `working`, `done`). No chat's text, no ask's words, no count beyond what the state says. Only the rows a list read would
//!   answer now are looked at (the newest `CHATS_MAX` that have said anything); a chat new to the list is left to the next
//!   list read, which the phone needs to draw a row anyway, since it only moves rows it has.
//! - **Not the chat in front.** The channel's own chat in front is pushed by its projection (`remote_live.rs`), under that
//!   projection's cursor; a second `state` event of it under another cursor would read to the phone as a gap.
//! - **A late read changes nothing.** The rows are read under a ticket taken before the read, and a tick moves a lister only
//!   with rows read after the newest it was brought up to, so two ticks that cross never send a row back. A list answer read
//!   before a tick but sent after it leaves the lister holding the older rows it carried, and the next tick sends the newer
//!   state again.
//! - **It stops when it must**, as 222b's live updates do: the stream closing, the switch off, the phone removed or narrowed
//!   past `list`, or a page attaching to its road, each read when the tick begins and again right before each send.
//!
//! Cursor: each lister numbers its row changes under a journal of its own, `core:<run>:<n>` from the same count as the
//! projections, so no two share a name, with a seq that goes up by one for each change, sent or not. The phone applies a row's
//! `state` event without looking at its cursor, as it must with a page, whose `state` events of a chat out of front skip the
//! numbers of the events it holds back; a change not sent is taken with the whole list at the phone's next list read.
//!
//! Limits: `WATCHES_MAX` listers, the oldest let go (it hears nothing more and its rows move at its next list read);
//! `CHATS_MAX` rows looked at, as the list answers; `ROW_CHANGES_MAX` changes sent to one lister in one tick, the rest
//! numbered and not sent. Nothing here is logged.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use serde_json::{json, Value};

use crate::lock::LockOrRecover;
use crate::remote_gate::Form;
use crate::remote_live::WATCHES_MAX;
use crate::remote_reads::{bytes, seconds, Channel, Reads, ANSWER_BYTES_MAX, KEY_PREFIX, LIST};
use crate::remote_sim_acts::Reply;

/// The most row changes sent to one channel in one tick. A list holds up to `CHATS_MAX` rows, and a person moves far fewer
/// than this at once; past it the rest are numbered and not sent, and the phone's next list read (every five seconds) brings
/// them whole.
pub const ROW_CHANGES_MAX: usize = 64;

/// One row as a list read shows it, before it is written as JSON.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Row {
    /// The chat's SESSIONS id.
    pub session: String,
    /// The title as the list sends it, masked.
    pub title: String,
    pub state: &'static str,
    /// When it last said anything, in milliseconds, which orders the list.
    pub at: u64,
}

impl Row {
    pub(crate) fn json(&self) -> Value {
        json!({"chat": format!("{KEY_PREFIX}{}", self.session), "title": self.title, "state": self.state, "updatedAt": seconds(self.at)})
    }
}

/// The rows one list answer held, and the ticket of the read they came from.
pub(crate) struct Listed {
    pub ticket: u64,
    pub rows: Vec<Row>,
}

pub(crate) struct Lister {
    reply: Arc<dyn Reply>,
    /// Each row the phone holds, by SESSIONS id: its title and state as it was last sent or numbered.
    rows: HashMap<String, (String, &'static str)>,
    ticket: u64,
    journal: String,
    seq: u64,
    /// When it last listed, so the oldest is let go past `WATCHES_MAX`.
    order: u64,
}

#[derive(Default)]
pub(crate) struct Listers {
    pub(crate) listers: HashMap<Channel, Lister>,
}

impl Listers {
    pub(crate) fn is_empty(&self) -> bool {
        self.listers.is_empty()
    }
}

impl Reads {
    /// The rows a list read answers now, the newest first, and the ticket taken before they were read.
    pub(crate) fn listed(&self) -> Listed {
        let ticket = self.tickets.fetch_add(1, Ordering::SeqCst);
        Listed { ticket, rows: self.row_list() }
    }

    /// The channel `channel` was sent the rows `listed`: from now on it is sent each of their changes while no page is
    /// attached. The rows it holds become the ones the answer carried, which is what the phone may now show, whenever they
    /// were read; its ticket never goes back. A list read before a tick's rows, and sent after that tick's changes, so leaves
    /// the next tick sending the newer state again rather than the row stuck at the older one.
    pub(crate) fn list_sent(self: &Arc<Self>, channel: &Channel, listed: Listed, reply: Arc<dyn Reply>) {
        {
            let mut live = self.live.lock_or_recover();
            live.order += 1;
            let order = live.order;
            let rows = listed.rows.into_iter().map(|r| (r.session, (r.title, r.state))).collect();
            match live.rows.listers.get_mut(channel) {
                Some(held) => {
                    held.reply = reply;
                    held.rows = rows;
                    held.ticket = held.ticket.max(listed.ticket);
                    held.order = order;
                }
                None => {
                    let journal = self.new_journal(&mut live);
                    live.rows.listers.insert(channel.clone(), Lister { reply, rows, ticket: listed.ticket, journal, seq: 0, order });
                    while live.rows.listers.len() > WATCHES_MAX {
                        let Some(oldest) = live.rows.listers.iter().min_by_key(|(_, l)| l.order).map(|(k, _)| k.clone()) else { break };
                        live.rows.listers.remove(&oldest);
                    }
                }
            }
        }
        self.tick_soon();
    }

    /// Whether the channel may still be sent its rows' changes now: the switch on, its session open, no page on its road, and
    /// its phone kept at a level that lists.
    fn keeps_rows(&self, channel: &Channel, reply: &dyn Reply) -> bool {
        !reply.page_attached() && self.may(&channel.device, LIST, Form::Full, reply).is_ok()
    }

    /// One look at every lister's rows: each row whose title or state moved since the lister was sent it is numbered, and up
    /// to `ROW_CHANGES_MAX` of them sent. Listers that may no longer be sent anything are let go first.
    pub(crate) fn tick_rows(&self) {
        let listers: Vec<(Channel, Arc<dyn Reply>)> =
            self.live.lock_or_recover().rows.listers.iter().map(|(k, l)| (k.clone(), l.reply.clone())).collect();
        let gone: Vec<Channel> = listers.iter().filter(|(k, r)| !self.keeps_rows(k, r.as_ref())).map(|(k, _)| k.clone()).collect();
        if !gone.is_empty() {
            let mut live = self.live.lock_or_recover();
            for k in &gone {
                live.rows.listers.remove(k);
            }
        }
        if listers.len() == gone.len() {
            return;
        }
        let now = self.listed();
        // Numbered under the lock, so a list answer that lands meanwhile either comes before (and these rows, read after it,
        // replace what it set) or after (and was read after these, so these change nothing).
        let mut sends: Vec<(Channel, Arc<dyn Reply>, Vec<Value>)> = Vec::new();
        {
            let mut live = self.live.lock_or_recover();
            let fronts: HashMap<Channel, String> = live.watches_fronts();
            for (channel, lister) in live.rows.listers.iter_mut() {
                if lister.ticket >= now.ticket {
                    continue;
                }
                lister.ticket = now.ticket;
                let front = fronts.get(channel);
                let mut out = Vec::new();
                for row in &now.rows {
                    let Some(held) = lister.rows.get_mut(&row.session) else { continue };
                    if held.0 == row.title && held.1 == row.state {
                        continue;
                    }
                    *held = (row.title.clone(), row.state);
                    // The chat in front is pushed by its projection, under its own cursor.
                    if front == Some(&row.session) {
                        continue;
                    }
                    lister.seq += 1;
                    if out.len() < ROW_CHANGES_MAX {
                        out.push(json!({
                            "t": "event",
                            "chat": format!("{KEY_PREFIX}{}", row.session),
                            "event": {"k": "state", "state": row.state, "step": null, "title": row.title},
                            "cursor": {"journal": lister.journal, "seq": lister.seq},
                        }));
                    }
                }
                if !out.is_empty() {
                    sends.push((channel.clone(), lister.reply.clone(), out));
                }
            }
        }
        for (channel, reply, out) in sends {
            for message in out {
                // Checked again right before each send: the switch, the phone's level, its session and a page may each have
                // changed since the tick began.
                if !reply.alive() || !self.keeps_rows(&channel, reply.as_ref()) {
                    break;
                }
                let sent = bytes(&message);
                // A row change past the answer's limit is not sent; the next list read carries the row.
                if sent.len() > ANSWER_BYTES_MAX {
                    continue;
                }
                if !reply.send(&sent) {
                    break;
                }
            }
        }
    }

    /// Channels sent their rows' changes, for the tests.
    #[cfg(test)]
    pub(crate) fn listing(&self) -> usize {
        self.live.lock_or_recover().rows.listers.len()
    }
}

#[cfg(test)]
mod tests;

//! Per-key usage metering, spending limits and runaway brake (item 395).
//!
//! Enforced in the desktop shell BEFORE `curl` starts, behind one `Mutex` in [`KeyMeter`], so the page cannot skip it
//! and two concurrent calls racing at the cap are checked strictly one after the other.
//!
//! Accounting rules:
//! - Exact integer millisatang and 3,500 satang per USD (matching `apps/api/src/model-price.ts`).
//! - Separate ledger from the API gateway (`~/.manut/ai-usage.json`, mode 0600, atomic write, never holding keys or
//!   message text): counts only money the customer's own key spends through Manut.
//! - Worst-case hold before the request leaves; settle at the provider's reported tokens when readable, or settle at
//!   the hold when usage is unreadable or a stream breaks mid-answer, or release at 0 when the call failed before any
//!   answer started.
//! - Runaway brake in EVERY mode (`follow_key`, `custom`, `unlimited`) with no switch: at most 60 calls in 10 minutes
//!   per connection, at most 1 active answer at a time per chat, and at most 8,000 output tokens per call.
//! - Warn at 80%, stop at 100%, never cut an answer already being written.

use super::catalog::{ModelSpec, DEFAULT_SATANG_PER_USD, MILLISATANG_PER_SATANG};
use super::provider_limits::{ProviderLimitInfo, ProviderLimitState};
use super::store::{store_path, ConnectionRecord, LimitConfig, LimitMode};
use super::{Line, MAX_TOKENS};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// TODO(owner): default daily cap in whole satang (5,000 satang = 50 baht/day) for a paid key whose provider limit
/// cannot be read. Owned by the product owner; change this one constant to adjust the default.
pub const DEFAULT_PAID_DAILY_CAP_SATANG: u64 = 5_000;

/// Largest user-configured cap in whole satang (10 million baht, matching `apps/api/src/model-price.ts`).
pub const MAX_CAP_SATANG: u64 = 1_000_000_000;
/// Largest user-configured daily message cap for a free-tier key.
pub const MAX_DAILY_MESSAGES: u32 = 100_000;
/// Warning threshold percentage (warn at 80%, stop at 100%, never cut an in-flight answer).
pub const WARN_PERCENT: u64 = 80;

/// Runaway brake constants, active in every mode (including `unlimited`) with no switch.
pub const BRAKE_MAX_CALLS: usize = 60;
pub const BRAKE_WINDOW_MS: u64 = 10 * 60 * 1000;

/// Minimum interval between provider limit HTTP reads for one connection (at most once a minute).
pub const PROVIDER_LIMIT_CACHE_MS: u64 = 60 * 1000;
/// Stale hold TTL: abandoned holds settle at their worst case after 15 minutes (matching `model-meter.ts`).
pub const HOLD_TTL_MS: u64 = 15 * 60 * 1000;

/// Generous input-token framing overhead (matching `apps/api/src/model-price.ts`).
const REQUEST_OVERHEAD_TOKENS: u64 = 512;
const MESSAGE_OVERHEAD_TOKENS: u64 = 16;

/// Bangkok is UTC+7 all year with no daylight saving.
const BANGKOK_OFFSET_MS: u64 = 7 * 3600 * 1000;

pub const LEDGER_VERSION: u32 = 1;
pub const LEDGER_FILE: &str = "ai-usage.json";
const MAX_LEDGER_BYTES: u64 = 512 * 1024;
const MAX_KEEP_DAYS: usize = 62;
const MAX_KEEP_MONTHS: usize = 24;

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Current wall-clock epoch milliseconds.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Exact civil `(year, month, day)` in Bangkok time (UTC+7, no DST) at epoch `ms`.
fn bangkok_ymd(ms: u64) -> (i64, u64, u64) {
    let shifted_secs = ms.saturating_add(BANGKOK_OFFSET_MS) / 1_000;
    let days = (shifted_secs / 86_400) as i64;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if mo <= 2 { y + 1 } else { y };
    (yr, mo, d)
}

/// Bangkok calendar day (`YYYY-MM-DD`); turns at 17:00 UTC.
pub fn bangkok_day(ms: u64) -> String {
    let (y, m, d) = bangkok_ymd(ms);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Bangkok calendar month (`YYYY-MM`); turns at 17:00 UTC on the last day of the month.
pub fn bangkok_month(ms: u64) -> String {
    let (y, m, _) = bangkok_ymd(ms);
    format!("{y:04}-{m:02}")
}

/// Whole satang rounded up (for spend shown to the person).
pub fn ceil_satang(millisatang: u64) -> u64 {
    let rem = millisatang % MILLISATANG_PER_SATANG;
    let whole = millisatang / MILLISATANG_PER_SATANG;
    if rem == 0 {
        whole
    } else {
        whole.saturating_add(1)
    }
}

/// Upper bound on input tokens from UTF-8 byte lengths plus framing overhead (matching `model-price.ts`).
pub fn estimate_input_tokens(system: &str, lines: &[Line]) -> u64 {
    let mut bytes = system.len() as u64;
    for l in lines {
        bytes = bytes.saturating_add(l.text.len() as u64);
    }
    bytes
        .saturating_add(REQUEST_OVERHEAD_TOKENS)
        .saturating_add(MESSAGE_OVERHEAD_TOKENS.saturating_mul(lines.len() as u64))
}

/// Worst-case call cost in integer millisatang reserved before `curl` starts.
pub fn worst_case_millisatang(model: &ModelSpec, system: &str, lines: &[Line], max_tokens: u32) -> Result<u64, &'static str> {
    let input = estimate_input_tokens(system, lines);
    let clamped_out = max_tokens.min(MAX_TOKENS) as u64;
    model.cost_millisatang(input, clamped_out, DEFAULT_SATANG_PER_USD)
}

/// Validates user-supplied `LimitConfig` bounds.
pub fn validate_limit_config(limit: &LimitConfig) -> Result<(), &'static str> {
    if let Some(d) = limit.daily_satang {
        if d > MAX_CAP_SATANG {
            return Err("invalid_limit");
        }
    }
    if let Some(m) = limit.monthly_satang {
        if m > MAX_CAP_SATANG {
            return Err("invalid_limit");
        }
    }
    if let Some(msg) = limit.daily_messages {
        if msg > MAX_DAILY_MESSAGES {
            return Err("invalid_limit");
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodTotals {
    pub spent_millisatang: u64,
    pub calls_ok: u64,
    pub calls_unreadable: u64,
    pub calls_failed: u64,
    pub calls_abandoned: u64,
    pub calls_refused: u64,
    pub messages: u32,
    pub input_tokens: u64,
    pub output_tokens: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayBump {
    pub day: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_satang: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extra_messages: Option<u32>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionLedger {
    #[serde(default)]
    pub days: BTreeMap<String, PeriodTotals>,
    #[serde(default)]
    pub months: BTreeMap<String, PeriodTotals>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub today_bump: Option<TodayBump>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerFile {
    pub version: u32,
    #[serde(default)]
    pub connections: BTreeMap<String, ConnectionLedger>,
}

impl Default for LedgerFile {
    fn default() -> Self {
        Self { version: LEDGER_VERSION, connections: BTreeMap::new() }
    }
}

#[derive(Debug, Clone)]
struct Hold {
    conn_id: String,
    chat_key: String,
    day: String,
    month: String,
    worst_msat: u64,
    expires_at: u64,
}

#[derive(Debug, Clone)]
struct CachedProviderLimit {
    checked_at_ms: u64,
    state: ProviderLimitState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReserveDeny {
    CapReached,
    RateBrake,
    ChatBusy,
}

impl ReserveDeny {
    pub fn word(self) -> &'static str {
        match self {
            ReserveDeny::CapReached => "cap_reached",
            ReserveDeny::RateBrake => "rate_brake",
            ReserveDeny::ChatBusy => "chat_busy",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReserveGrant {
    pub hold_id: u64,
    pub worst_msat: u64,
    pub near_limit: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettleOutcome {
    /// Completed with provider-reported token counts.
    Exact { input_tokens: u64, output_tokens: u64, millisatang: u64 },
    /// Provider ran tokens (or stream broke mid-way) and usage could not be read: settle at worst-case hold.
    Unreadable,
    /// Request failed before any answer was produced (e.g., 401/402/429/offline): release at 0.
    ReleasedFailed,
}

/// Snapshot returned to Settings and the stop card for one connection. Separate from the API gateway ledger.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionUsageView {
    pub id: String,
    pub provider: String,
    pub label: String,
    pub free_tier: bool,
    pub limit: LimitConfig,
    pub day: String,
    pub month: String,
    pub day_spent_satang: u64,
    pub month_spent_satang: u64,
    pub day_messages: u32,
    pub held_satang: u64,
    pub effective_daily_cap_satang: Option<u64>,
    pub effective_monthly_cap_satang: Option<u64>,
    pub effective_daily_messages: Option<u32>,
    pub today_bump_satang: u64,
    pub near_limit: bool,
    pub at_limit: bool,
    pub provider_limit: ProviderLimitState,
    pub brake_used: usize,
    pub brake_limit: usize,
}

struct MeterInner {
    next_hold_id: u64,
    loaded_home: Option<PathBuf>,
    ledger: LedgerFile,
    holds: HashMap<u64, Hold>,
    active_chats: HashMap<String, u64>,
    call_times: HashMap<String, VecDeque<u64>>,
    provider_limits: HashMap<String, CachedProviderLimit>,
}

impl Default for MeterInner {
    fn default() -> Self {
        Self {
            next_hold_id: 1,
            loaded_home: None,
            ledger: LedgerFile::default(),
            holds: HashMap::new(),
            active_chats: HashMap::new(),
            call_times: HashMap::new(),
            provider_limits: HashMap::new(),
        }
    }
}

/// Single-lock usage meter and runaway brake for all own-key connections.
#[derive(Default)]
pub struct KeyMeter {
    inner: Mutex<MeterInner>,
}

impl KeyMeter {
    pub fn new() -> std::sync::Arc<Self> {
        std::sync::Arc::new(Self::default())
    }

    /// Reserves budget and runaway-brake slots behind ONE lock BEFORE `curl` starts.
    #[allow(clippy::too_many_arguments)]
    pub fn reserve(
        &self,
        home: &Path,
        conn: &ConnectionRecord,
        is_local: bool,
        chat_key: &str,
        worst_msat: u64,
        at_ms: u64,
    ) -> Result<ReserveGrant, ReserveDeny> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.ensure_loaded(home);
        inner.expire_stale_holds(home, at_ms);

        // 1. Runaway brake: ALWAYS enforced in every mode (including `unlimited`), with no switch.
        if inner.active_chats.contains_key(chat_key) {
            return Err(ReserveDeny::ChatBusy);
        }
        let cutoff = at_ms.saturating_sub(BRAKE_WINDOW_MS);
        let times = inner.call_times.entry(conn.id.clone()).or_default();
        while times.front().is_some_and(|&t| t <= cutoff) {
            times.pop_front();
        }
        if times.len() >= BRAKE_MAX_CALLS {
            let day = bangkok_day(at_ms);
            let month = bangkok_month(at_ms);
            inner.bump_refused(&conn.id, &day, &month);
            let _ = write_ledger(home, &inner.ledger);
            return Err(ReserveDeny::RateBrake);
        }

        // 2. Cap enforcement (local models have no money cap; brake above still applies).
        let day = bangkok_day(at_ms);
        let month = bangkok_month(at_ms);
        let provider_limit = inner.provider_limits.get(&conn.id).map(|c| &c.state);
        let caps = effective_caps(conn, is_local, provider_limit, &day, inner.ledger.connections.get(&conn.id));

        let (day_spent, day_msgs) = inner
            .ledger
            .connections
            .get(&conn.id)
            .and_then(|c| c.days.get(&day))
            .map_or((0, 0), |t| (t.spent_millisatang, t.messages));
        let month_spent = inner
            .ledger
            .connections
            .get(&conn.id)
            .and_then(|c| c.months.get(&month))
            .map_or(0, |t| t.spent_millisatang);
        let (day_held_msat, day_held_msgs, month_held_msat) = inner.held_totals(&conn.id, &day, &month);

        if caps.provider_exhausted {
            inner.bump_refused(&conn.id, &day, &month);
            let _ = write_ledger(home, &inner.ledger);
            return Err(ReserveDeny::CapReached);
        }
        if let Some(max_msgs) = caps.daily_messages {
            if day_msgs.saturating_add(day_held_msgs).saturating_add(1) > max_msgs {
                inner.bump_refused(&conn.id, &day, &month);
                let _ = write_ledger(home, &inner.ledger);
                return Err(ReserveDeny::CapReached);
            }
        }
        if let Some(daily_cap) = caps.daily_satang {
            let cap_msat = (daily_cap as u128).saturating_mul(MILLISATANG_PER_SATANG as u128);
            let needed = (day_spent as u128)
                .saturating_add(day_held_msat as u128)
                .saturating_add(worst_msat as u128);
            if needed > cap_msat {
                inner.bump_refused(&conn.id, &day, &month);
                let _ = write_ledger(home, &inner.ledger);
                return Err(ReserveDeny::CapReached);
            }
        }
        if let Some(monthly_cap) = caps.monthly_satang {
            let cap_msat = (monthly_cap as u128).saturating_mul(MILLISATANG_PER_SATANG as u128);
            let needed = (month_spent as u128)
                .saturating_add(month_held_msat as u128)
                .saturating_add(worst_msat as u128);
            if needed > cap_msat {
                inner.bump_refused(&conn.id, &day, &month);
                let _ = write_ledger(home, &inner.ledger);
                return Err(ReserveDeny::CapReached);
            }
        }
        if let Some(rem_satang) = caps.provider_remaining_satang {
            let rem_msat = (rem_satang as u128).saturating_mul(MILLISATANG_PER_SATANG as u128);
            let needed = (day_held_msat as u128).saturating_add(worst_msat as u128);
            if needed > rem_msat {
                inner.bump_refused(&conn.id, &day, &month);
                let _ = write_ledger(home, &inner.ledger);
                return Err(ReserveDeny::CapReached);
            }
        }

        // 3. Commit hold and brake timestamp atomically inside the same lock.
        let hold_id = inner.next_hold_id;
        inner.next_hold_id = inner.next_hold_id.saturating_add(1);
        inner.holds.insert(
            hold_id,
            Hold {
                conn_id: conn.id.clone(),
                chat_key: chat_key.to_owned(),
                day: day.clone(),
                month: month.clone(),
                worst_msat,
                expires_at: at_ms.saturating_add(HOLD_TTL_MS),
            },
        );
        inner.active_chats.insert(chat_key.to_owned(), hold_id);
        inner.call_times.entry(conn.id.clone()).or_default().push_back(at_ms);

        let near = is_near_limit(day_spent, month_spent, day_msgs, &caps);
        Ok(ReserveGrant { hold_id, worst_msat, near_limit: near })
    }

    /// Settles `hold_id` once (idempotent). Returns `true` if settled usage has reached or passed 80% of the cap.
    pub fn settle(&self, home: &Path, conn: &ConnectionRecord, is_local: bool, hold_id: u64, outcome: SettleOutcome, at_ms: u64) -> bool {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.ensure_loaded(home);
        let Some(hold) = inner.holds.remove(&hold_id) else {
            return false;
        };
        if inner.active_chats.get(&hold.chat_key) == Some(&hold_id) {
            inner.active_chats.remove(&hold.chat_key);
        }

        let (charge_msat, input_tokens, output_tokens, count_msg) = match outcome {
            SettleOutcome::Exact { input_tokens, output_tokens, millisatang } => (millisatang, input_tokens, output_tokens, true),
            SettleOutcome::Unreadable => (hold.worst_msat, 0, 0, true),
            SettleOutcome::ReleasedFailed => (0, 0, 0, false),
        };

        let entry = inner.ledger.connections.entry(hold.conn_id.clone()).or_default();
        for period in [entry.days.entry(hold.day.clone()).or_default(), entry.months.entry(hold.month.clone()).or_default()] {
            period.spent_millisatang = period.spent_millisatang.saturating_add(charge_msat);
            period.input_tokens = period.input_tokens.saturating_add(input_tokens);
            period.output_tokens = period.output_tokens.saturating_add(output_tokens);
            if count_msg {
                period.messages = period.messages.saturating_add(1);
            }
            match outcome {
                SettleOutcome::Exact { .. } => period.calls_ok = period.calls_ok.saturating_add(1),
                SettleOutcome::Unreadable => period.calls_unreadable = period.calls_unreadable.saturating_add(1),
                SettleOutcome::ReleasedFailed => period.calls_failed = period.calls_failed.saturating_add(1),
            }
        }
        prune_old_periods(entry);
        let _ = write_ledger(home, &inner.ledger);

        let day = bangkok_day(at_ms);
        let month = bangkok_month(at_ms);
        let provider_limit = inner.provider_limits.get(&conn.id).map(|c| &c.state);
        let caps = effective_caps(conn, is_local, provider_limit, &day, inner.ledger.connections.get(&conn.id));
        let (day_spent, day_msgs) = inner
            .ledger
            .connections
            .get(&conn.id)
            .and_then(|c| c.days.get(&day))
            .map_or((0, 0), |t| (t.spent_millisatang, t.messages));
        let month_spent = inner
            .ledger
            .connections
            .get(&conn.id)
            .and_then(|c| c.months.get(&month))
            .map_or(0, |t| t.spent_millisatang);
        is_near_limit(day_spent, month_spent, day_msgs, &caps)
    }

    /// Raises the cap for TODAY ONLY (current Bangkok day) without altering tomorrow's configured limit.
    pub fn bump_today(
        &self,
        home: &Path,
        conn_id: &str,
        extra_satang: Option<u64>,
        extra_messages: Option<u32>,
        at_ms: u64,
    ) -> Result<(), String> {
        if let Some(s) = extra_satang {
            if s == 0 || s > MAX_CAP_SATANG {
                return Err("invalid_limit".into());
            }
        }
        if let Some(m) = extra_messages {
            if m == 0 || m > MAX_DAILY_MESSAGES {
                return Err("invalid_limit".into());
            }
        }
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.ensure_loaded(home);
        let day = bangkok_day(at_ms);
        let entry = inner.ledger.connections.entry(conn_id.to_owned()).or_default();
        let next = match &entry.today_bump {
            Some(prev) if prev.day == day => TodayBump {
                day,
                extra_satang: match (prev.extra_satang, extra_satang) {
                    (Some(a), Some(b)) => Some(a.saturating_add(b).min(MAX_CAP_SATANG)),
                    (Some(a), None) => Some(a),
                    (None, Some(b)) => Some(b),
                    (None, None) => None,
                },
                extra_messages: match (prev.extra_messages, extra_messages) {
                    (Some(a), Some(b)) => Some(a.saturating_add(b).min(MAX_DAILY_MESSAGES)),
                    (Some(a), None) => Some(a),
                    (None, Some(b)) => Some(b),
                    (None, None) => None,
                },
            },
            _ => TodayBump { day, extra_satang, extra_messages },
        };
        entry.today_bump = Some(next);
        write_ledger(home, &inner.ledger)
    }

    /// Checks whether a provider limit read is allowed right now (at most once per minute per connection unless forced
    /// by a fresh key save).
    pub fn should_refresh_provider_limit(&self, conn_id: &str, at_ms: u64, force: bool) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if force {
            return true;
        }
        match inner.provider_limits.get(conn_id) {
            Some(cached) => at_ms.saturating_sub(cached.checked_at_ms) >= PROVIDER_LIMIT_CACHE_MS,
            None => true,
        }
    }

    /// Records the latest provider limit read result (including `Unread` on failure, never zero/free).
    pub fn record_provider_limit(&self, conn_id: &str, state: ProviderLimitState, at_ms: u64) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.provider_limits.insert(conn_id.to_owned(), CachedProviderLimit { checked_at_ms: at_ms, state });
    }

    /// Drops cached provider limit when a key is cleared or replaced.
    pub fn clear_provider_limit(&self, conn_id: &str) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.provider_limits.remove(conn_id);
    }

    /// Returns a read-only usage snapshot for `conn` at `at_ms`.
    pub fn snapshot(
        &self,
        home: &Path,
        conn: &ConnectionRecord,
        is_local: bool,
        has_limit_reader: bool,
        at_ms: u64,
    ) -> ConnectionUsageView {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.ensure_loaded(home);
        inner.expire_stale_holds(home, at_ms);

        let day = bangkok_day(at_ms);
        let month = bangkok_month(at_ms);
        let provider_limit = inner.provider_limits.get(&conn.id).map(|c| c.state.clone()).unwrap_or(
            if has_limit_reader {
                ProviderLimitState::Unread
            } else {
                ProviderLimitState::Unsupported
            },
        );
        let ledger_entry = inner.ledger.connections.get(&conn.id);
        let caps = effective_caps(conn, is_local, Some(&provider_limit), &day, ledger_entry);
        let (day_spent_msat, day_messages) = ledger_entry
            .and_then(|c| c.days.get(&day))
            .map_or((0, 0), |t| (t.spent_millisatang, t.messages));
        let month_spent_msat = ledger_entry
            .and_then(|c| c.months.get(&month))
            .map_or(0, |t| t.spent_millisatang);
        let (day_held_msat, _, _) = inner.held_totals(&conn.id, &day, &month);
        let today_bump_satang = ledger_entry
            .and_then(|c| c.today_bump.as_ref())
            .filter(|b| b.day == day)
            .and_then(|b| b.extra_satang)
            .unwrap_or(0);

        let cutoff = at_ms.saturating_sub(BRAKE_WINDOW_MS);
        let brake_used = inner
            .call_times
            .get(&conn.id)
            .map_or(0, |q| q.iter().filter(|&&t| t > cutoff).count());

        let at_limit = is_at_limit(day_spent_msat, month_spent_msat, day_messages, &caps);
        let near_limit = !at_limit && is_near_limit(day_spent_msat, month_spent_msat, day_messages, &caps);

        ConnectionUsageView {
            id: conn.id.clone(),
            provider: conn.provider.clone(),
            label: conn.label.clone(),
            free_tier: conn.free_tier,
            limit: conn.limit.clone(),
            day,
            month,
            day_spent_satang: ceil_satang(day_spent_msat),
            month_spent_satang: ceil_satang(month_spent_msat),
            day_messages,
            held_satang: ceil_satang(day_held_msat),
            effective_daily_cap_satang: caps.daily_satang,
            effective_monthly_cap_satang: caps.monthly_satang,
            effective_daily_messages: caps.daily_messages,
            today_bump_satang,
            near_limit,
            at_limit,
            provider_limit,
            brake_used,
            brake_limit: BRAKE_MAX_CALLS,
        }
    }
}

impl MeterInner {
    fn ensure_loaded(&mut self, home: &Path) {
        if self.loaded_home.as_deref() == Some(home) {
            return;
        }
        self.ledger = read_ledger(home).unwrap_or_default();
        self.loaded_home = Some(home.to_path_buf());
    }

    fn held_totals(&self, conn_id: &str, day: &str, month: &str) -> (u64, u32, u64) {
        let mut day_msat = 0u64;
        let mut day_msgs = 0u32;
        let mut month_msat = 0u64;
        for h in self.holds.values() {
            if h.conn_id != conn_id {
                continue;
            }
            if h.day == day {
                day_msat = day_msat.saturating_add(h.worst_msat);
                day_msgs = day_msgs.saturating_add(1);
            }
            if h.month == month {
                month_msat = month_msat.saturating_add(h.worst_msat);
            }
        }
        (day_msat, day_msgs, month_msat)
    }

    fn bump_refused(&mut self, conn_id: &str, day: &str, month: &str) {
        let entry = self.ledger.connections.entry(conn_id.to_owned()).or_default();
        entry.days.entry(day.to_owned()).or_default().calls_refused += 1;
        entry.months.entry(month.to_owned()).or_default().calls_refused += 1;
    }

    fn expire_stale_holds(&mut self, home: &Path, at_ms: u64) {
        let expired: Vec<u64> = self
            .holds
            .iter()
            .filter_map(|(&id, h)| if h.expires_at <= at_ms { Some(id) } else { None })
            .collect();
        if expired.is_empty() {
            return;
        }
        for id in expired {
            if let Some(h) = self.holds.remove(&id) {
                if self.active_chats.get(&h.chat_key) == Some(&id) {
                    self.active_chats.remove(&h.chat_key);
                }
                let entry = self.ledger.connections.entry(h.conn_id).or_default();
                for period in [entry.days.entry(h.day).or_default(), entry.months.entry(h.month).or_default()] {
                    period.spent_millisatang = period.spent_millisatang.saturating_add(h.worst_msat);
                    period.calls_abandoned = period.calls_abandoned.saturating_add(1);
                    period.messages = period.messages.saturating_add(1);
                }
            }
        }
        let _ = write_ledger(home, &self.ledger);
    }
}

struct EffectiveCaps {
    daily_satang: Option<u64>,
    monthly_satang: Option<u64>,
    daily_messages: Option<u32>,
    provider_limit_satang: Option<u64>,
    provider_remaining_satang: Option<u64>,
    provider_exhausted: bool,
}

fn effective_caps(
    conn: &ConnectionRecord,
    is_local: bool,
    provider_limit: Option<&ProviderLimitState>,
    day: &str,
    ledger: Option<&ConnectionLedger>,
) -> EffectiveCaps {
    if is_local || conn.limit.mode == LimitMode::Unlimited {
        return EffectiveCaps {
            daily_satang: None,
            monthly_satang: None,
            daily_messages: None,
            provider_limit_satang: None,
            provider_remaining_satang: None,
            provider_exhausted: false,
        };
    }
    let bump = ledger.and_then(|l| l.today_bump.as_ref()).filter(|b| b.day == day);
    let extra_satang = bump.and_then(|b| b.extra_satang).unwrap_or(0);
    let extra_msgs = bump.and_then(|b| b.extra_messages).unwrap_or(0);

    match conn.limit.mode {
        LimitMode::Unlimited => unreachable!(),
        LimitMode::Custom => {
            let daily_satang = conn.limit.daily_satang.map(|d| d.saturating_add(extra_satang).min(MAX_CAP_SATANG));
            // A same-day bump also relaxes a hit monthly cap for today only (next Bangkok day restores the monthly cap).
            let monthly_satang = conn.limit.monthly_satang.map(|m| m.saturating_add(extra_satang).min(MAX_CAP_SATANG));
            let daily_messages = if conn.free_tier {
                conn.limit.daily_messages.map(|m| m.saturating_add(extra_msgs).min(MAX_DAILY_MESSAGES))
            } else {
                None
            };
            EffectiveCaps {
                daily_satang,
                monthly_satang,
                daily_messages,
                provider_limit_satang: None,
                provider_remaining_satang: None,
                provider_exhausted: false,
            }
        }
        LimitMode::FollowKey => {
            if conn.free_tier {
                let provider_free_cap = match provider_limit {
                    Some(ProviderLimitState::Known(ProviderLimitInfo { free_daily_limit: Some(lim), .. })) => {
                        Some(lim.saturating_add(extra_msgs).min(MAX_DAILY_MESSAGES))
                    }
                    _ => None,
                };
                return EffectiveCaps {
                    daily_satang: None,
                    monthly_satang: None,
                    daily_messages: provider_free_cap,
                    provider_limit_satang: None,
                    provider_remaining_satang: None,
                    provider_exhausted: matches!(
                        provider_limit,
                        Some(ProviderLimitState::Known(ProviderLimitInfo { exhausted: true, .. }))
                    ),
                };
            }
            match provider_limit {
                Some(ProviderLimitState::Known(info)) if info.has_provider_cap => EffectiveCaps {
                    daily_satang: None,
                    monthly_satang: None,
                    daily_messages: None,
                    provider_limit_satang: info.limit_satang,
                    provider_remaining_satang: info.remaining_satang,
                    provider_exhausted: info.exhausted,
                },
                // OpenRouter null limit, unreadable limit, or provider with no readable limit: fall back to Manut's daily cap.
                _ => EffectiveCaps {
                    daily_satang: Some(DEFAULT_PAID_DAILY_CAP_SATANG.saturating_add(extra_satang).min(MAX_CAP_SATANG)),
                    monthly_satang: None,
                    daily_messages: None,
                    provider_limit_satang: None,
                    provider_remaining_satang: None,
                    provider_exhausted: matches!(
                        provider_limit,
                        Some(ProviderLimitState::Known(ProviderLimitInfo { exhausted: true, .. }))
                    ),
                },
            }
        }
    }
}

fn reaches_percent_msat(spent_msat: u64, cap_satang: u64, pct: u64) -> bool {
    if cap_satang == 0 {
        return true;
    }
    (spent_msat as u128).saturating_mul(100) >= (cap_satang as u128).saturating_mul(MILLISATANG_PER_SATANG as u128).saturating_mul(pct as u128)
}

fn reaches_percent_count(used: u32, cap: u32, pct: u64) -> bool {
    if cap == 0 {
        return true;
    }
    (used as u64).saturating_mul(100) >= (cap as u64).saturating_mul(pct)
}

fn is_at_limit(day_spent: u64, month_spent: u64, day_msgs: u32, caps: &EffectiveCaps) -> bool {
    if caps.provider_exhausted {
        return true;
    }
    if caps.provider_remaining_satang == Some(0) {
        return true;
    }
    if let Some(d) = caps.daily_satang {
        if reaches_percent_msat(day_spent, d, 100) {
            return true;
        }
    }
    if let Some(m) = caps.monthly_satang {
        if reaches_percent_msat(month_spent, m, 100) {
            return true;
        }
    }
    if let Some(msgs) = caps.daily_messages {
        if reaches_percent_count(day_msgs, msgs, 100) {
            return true;
        }
    }
    false
}

fn is_near_limit(day_spent: u64, month_spent: u64, day_msgs: u32, caps: &EffectiveCaps) -> bool {
    if let Some(d) = caps.daily_satang {
        if reaches_percent_msat(day_spent, d, WARN_PERCENT) {
            return true;
        }
    }
    if let Some(m) = caps.monthly_satang {
        if reaches_percent_msat(month_spent, m, WARN_PERCENT) {
            return true;
        }
    }
    if let Some(msgs) = caps.daily_messages {
        if reaches_percent_count(day_msgs, msgs, WARN_PERCENT) {
            return true;
        }
    }
    if let (Some(lim), Some(rem)) = (caps.provider_limit_satang, caps.provider_remaining_satang) {
        if lim == 0 {
            return true;
        }
        let used = lim.saturating_sub(rem);
        if (used as u128).saturating_mul(100) >= (lim as u128).saturating_mul(WARN_PERCENT as u128) {
            return true;
        }
    }
    false
}

fn prune_old_periods(entry: &mut ConnectionLedger) {
    while entry.days.len() > MAX_KEEP_DAYS {
        if let Some(oldest) = entry.days.keys().next().cloned() {
            entry.days.remove(&oldest);
        }
    }
    while entry.months.len() > MAX_KEEP_MONTHS {
        if let Some(oldest) = entry.months.keys().next().cloned() {
            entry.months.remove(&oldest);
        }
    }
}

pub fn ledger_path(home: &Path) -> PathBuf {
    // Sits beside `ai-connections.json` inside `~/.manut/`.
    store_path(home).with_file_name(LEDGER_FILE)
}

fn read_ledger(home: &Path) -> Result<LedgerFile, String> {
    let dir = home.join(".manut");
    if let Ok(meta) = fs::symlink_metadata(&dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("ledger path refused".into());
        }
    }
    let path = ledger_path(home);
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    let f = match opts.open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(LedgerFile::default()),
        Err(_) => return Err("ledger read failed".into()),
    };
    let meta = f.metadata().map_err(|_| "ledger read failed".to_string())?;
    if !meta.is_file() || meta.len() > MAX_LEDGER_BYTES {
        return Err("ledger invalid".into());
    }
    let mut bytes = Vec::new();
    f.take(MAX_LEDGER_BYTES + 1).read_to_end(&mut bytes).map_err(|_| "ledger read failed".to_string())?;
    if (bytes.len() as u64) > MAX_LEDGER_BYTES {
        return Err("ledger too large".into());
    }
    let parsed: LedgerFile = serde_json::from_slice(&bytes).map_err(|_| "ledger corrupt".to_string())?;
    if parsed.version != LEDGER_VERSION {
        return Err("ledger version".into());
    }
    Ok(parsed)
}

fn write_ledger(home: &Path, ledger: &LedgerFile) -> Result<(), String> {
    let dir = home.join(".manut");
    match fs::symlink_metadata(&dir) {
        Ok(m) if !m.file_type().is_symlink() && m.is_dir() => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let mut b = fs::DirBuilder::new();
            b.recursive(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                b.mode(0o700);
            }
            b.create(&dir).map_err(|_| "ledger dir failed".to_string())?;
        }
        _ => return Err("ledger path refused".into()),
    }
    let target = ledger_path(home);
    if let Ok(m) = fs::symlink_metadata(&target) {
        if m.file_type().is_symlink() || !m.is_file() {
            return Err("ledger path refused".into());
        }
    }
    let json = serde_json::to_vec_pretty(ledger).map_err(|_| "ledger serialize failed".to_string())?;
    if (json.len() as u64) > MAX_LEDGER_BYTES {
        return Err("ledger too large".into());
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(".{LEDGER_FILE}.{}.{seq}.tmp", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut f = opts.open(&tmp).map_err(|_| "ledger write failed".to_string())?;
    let res = f.write_all(&json).and_then(|()| f.write_all(b"\n")).and_then(|()| f.sync_all());
    drop(f);
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("ledger write failed".into());
    }
    if fs::rename(&tmp, &target).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err("ledger write failed".into());
    }
    if let Ok(d) = File::open(&dir) {
        let _ = d.sync_all();
    }
    Ok(())
}

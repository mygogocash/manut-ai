//! Provider-reported key limit readers (item 395): OpenRouter `GET /api/v1/key` and DeepSeek `GET /user/balance`.
//!
//! Reads go through the same S1-hardened `curl` path as chat/test requests. Any failure returns
//! [`ProviderLimitState::Unread`] ("could not tell"), never zero and never "free".

use super::catalog::{LimitReaderKind, ProviderSpec, DEFAULT_SATANG_PER_USD};
use super::{curl_config_for, read_bounded_line, spawn_curl, MAX_ERROR, MAX_STREAM_LINE, STATUS_MARK};
use serde::Serialize;
use serde_json::Value;
use std::io::BufReader;

/// Normalized provider-side balance/limit reading in whole satang.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderLimitInfo {
    /// True when the provider itself enforces a non-null spending limit or prepaid balance.
    /// OpenRouter `limit: null` sets this to `false` so Manut's daily cap applies instead.
    pub has_provider_cap: bool,
    pub limit_satang: Option<u64>,
    pub remaining_satang: Option<u64>,
    pub usage_daily_satang: Option<u64>,
    pub free_daily_limit: Option<u32>,
    pub free_daily_used: Option<u32>,
    pub free_daily_remaining: Option<u32>,
    pub exhausted: bool,
    /// Optional raw currency code when a provider reports a non-USD balance (e.g. DeepSeek CNY).
    pub currency: Option<String>,
}

/// Outcome of asking a provider about a key's limit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProviderLimitState {
    /// Provider returned a readable limit/balance payload.
    Known(ProviderLimitInfo),
    /// Provider does not expose a limit endpoint for normal keys (OpenAI, Anthropic, Gemini).
    Unsupported,
    /// Endpoint could not be read or parsed: say it could not tell, never zero and never "free".
    Unread,
}

const USD_MICRO_SCALE: u128 = 1_000_000;

/// Parses a base-10 decimal literal (from a JSON number or string) into integer micro-USD (`1 USD = 1_000_000 micros`)
/// without IEEE-754 floating-point drift.
/// - When `clamp_negative_to_zero` is `false`, negative inputs return `None` (`Unread`, never zero).
/// - When `clamp_negative_to_zero` is `true`, negative inputs clamp to `0` (for overdrawn remaining balances).
/// - `round_up` controls rounding of fractional sub-micro digits (`true` for spent usage, `false` for remaining/cap).
fn parse_decimal_usd_micros(raw: &str, clamp_negative_to_zero: bool, round_up: bool) -> Option<u128> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let (neg, rest) = if let Some(r) = s.strip_prefix('-') {
        (true, r)
    } else if let Some(r) = s.strip_prefix('+') {
        (false, r)
    } else {
        (false, s)
    };
    if rest.is_empty() {
        return None;
    }

    let (mantissa, exp_part) = match rest.find(['e', 'E']) {
        Some(idx) => (&rest[..idx], Some(&rest[idx + 1..])),
        None => (rest, None),
    };
    let exp: i32 = match exp_part {
        Some(ep) => ep.parse::<i32>().ok()?,
        None => 0,
    };
    if !(-18..=18).contains(&exp) {
        return None;
    }

    let mut parts = mantissa.split('.');
    let int_part = parts.next()?;
    let frac_part = parts.next().unwrap_or("");
    if parts.next().is_some() {
        return None;
    }
    if int_part.is_empty() && frac_part.is_empty() {
        return None;
    }
    if !int_part.bytes().all(|b| b.is_ascii_digit()) || !frac_part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }

    let mut digits = String::with_capacity(int_part.len() + frac_part.len());
    digits.push_str(int_part);
    digits.push_str(frac_part);
    let trimmed_digits = digits.trim_start_matches('0');
    if trimmed_digits.is_empty() {
        return Some(0);
    }
    if neg {
        return if clamp_negative_to_zero { Some(0) } else { None };
    }

    // Value = trimmed_digits * 10^(exp - frac_part.len()); we want Value * 10^6.
    let shift: i32 = exp.checked_sub(frac_part.len() as i32)?.checked_add(6)?;
    if shift >= 0 {
        if shift > 18 {
            return None;
        }
        let base: u128 = trimmed_digits.parse().ok()?;
        let pow = 10u128.checked_pow(shift as u32)?;
        base.checked_mul(pow)
    } else {
        let drop = (-shift) as usize;
        if drop >= trimmed_digits.len() {
            return Some(if round_up { 1 } else { 0 });
        }
        let split = trimmed_digits.len() - drop;
        let head: u128 = trimmed_digits[..split].parse().ok()?;
        let has_nonzero_tail = trimmed_digits[split..].bytes().any(|b| b != b'0');
        if round_up && has_nonzero_tail {
            head.checked_add(1)
        } else {
            Some(head)
        }
    }
}

fn value_usd_to_satang(val: &Value, clamp_negative_to_zero: bool, round_up: bool) -> Option<u64> {
    let raw = match val {
        Value::Number(n) => n.to_string(),
        Value::String(s) => s.clone(),
        _ => return None,
    };
    let micros = parse_decimal_usd_micros(&raw, clamp_negative_to_zero, round_up)?;
    let scaled = micros.checked_mul(DEFAULT_SATANG_PER_USD as u128)?;
    let satang = if round_up {
        scaled.checked_add(USD_MICRO_SCALE - 1)? / USD_MICRO_SCALE
    } else {
        scaled / USD_MICRO_SCALE
    };
    u64::try_from(satang).ok()
}

/// Parses OpenRouter `GET /api/v1/key` JSON (`data.{limit, limit_remaining, usage_daily, free_model_daily_requests}`).
/// A null `limit` means OpenRouter has no key cap set, so `has_provider_cap` is `false` and Manut uses its daily cap.
pub fn parse_openrouter_key(body: &str) -> ProviderLimitState {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return ProviderLimitState::Unread;
    };
    let Some(data) = v.get("data").and_then(Value::as_object) else {
        return ProviderLimitState::Unread;
    };
    let limit_satang = match data.get("limit") {
        Some(Value::Null) | None => None,
        Some(val) => match value_usd_to_satang(val, false, false) {
            Some(s) => Some(s),
            None => return ProviderLimitState::Unread,
        },
    };
    let remaining_satang = match data.get("limit_remaining") {
        Some(Value::Null) | None => None,
        Some(val) => match value_usd_to_satang(val, true, false) {
            Some(s) => Some(s),
            None => return ProviderLimitState::Unread,
        },
    };
    let usage_daily_satang = match data.get("usage_daily") {
        Some(Value::Null) | None => None,
        Some(val) => match value_usd_to_satang(val, false, true) {
            Some(s) => Some(s),
            None => return ProviderLimitState::Unread,
        },
    };

    let (free_daily_limit, free_daily_used, free_daily_remaining) = match data.get("free_model_daily_requests") {
        Some(Value::Object(obj)) => (
            obj.get("limit").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()),
            obj.get("used").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()),
            obj.get("remaining").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()),
        ),
        Some(Value::Number(n)) => (n.as_u64().and_then(|x| u32::try_from(x).ok()), None, None),
        _ => (None, None, None),
    };

    let has_provider_cap = limit_satang.is_some();
    let exhausted = has_provider_cap && remaining_satang == Some(0);
    ProviderLimitState::Known(ProviderLimitInfo {
        has_provider_cap,
        limit_satang,
        remaining_satang,
        usage_daily_satang,
        free_daily_limit,
        free_daily_used,
        free_daily_remaining,
        exhausted,
        currency: Some("USD".into()),
    })
}

/// Parses DeepSeek `GET /user/balance` JSON (`{ is_available, balance_infos: [{ currency, total_balance, ... }] }`).
pub fn parse_deepseek_balance(body: &str) -> ProviderLimitState {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return ProviderLimitState::Unread;
    };
    let Some(is_available) = v.get("is_available").and_then(Value::as_bool) else {
        return ProviderLimitState::Unread;
    };
    let Some(infos) = v.get("balance_infos").and_then(Value::as_array) else {
        return ProviderLimitState::Unread;
    };

    // Prefer USD entry for exact integer satang conversion.
    let mut usd_balance: Option<u64> = None;
    let mut currency: Option<String> = None;
    for info in infos {
        let cur = info.get("currency").and_then(Value::as_str).unwrap_or("");
        if cur.eq_ignore_ascii_case("USD") {
            let Some(val) = info.get("total_balance") else {
                return ProviderLimitState::Unread;
            };
            let Some(amount) = value_usd_to_satang(val, true, false) else {
                return ProviderLimitState::Unread;
            };
            usd_balance = Some(amount);
            currency = Some("USD".into());
            break;
        } else if currency.is_none() && !cur.is_empty() {
            currency = Some(cur.to_ascii_uppercase());
        }
    }

    // Non-USD accounts (e.g. CNY) cannot be converted at 3,500 satang/USD: return `Unread` when available
    // (never claim "no spending cap"), and report exhausted when `is_available` is false.
    if usd_balance.is_none() {
        if is_available {
            return ProviderLimitState::Unread;
        }
        return ProviderLimitState::Known(ProviderLimitInfo {
            has_provider_cap: true,
            limit_satang: None,
            remaining_satang: Some(0),
            usage_daily_satang: None,
            free_daily_limit: None,
            free_daily_used: None,
            free_daily_remaining: None,
            exhausted: true,
            currency,
        });
    }

    let exhausted = !is_available || usd_balance == Some(0);
    ProviderLimitState::Known(ProviderLimitInfo {
        has_provider_cap: true,
        limit_satang: None,
        remaining_satang: usd_balance,
        usage_daily_satang: None,
        free_daily_limit: None,
        free_daily_used: None,
        free_daily_remaining: None,
        exhausted,
        currency,
    })
}

/// Queries `url` for `provider`'s limit endpoint using `key`, returning `Known`, `Unsupported` or `Unread`.
pub fn fetch_provider_limit_at(provider: &ProviderSpec, url: &str, key: &str) -> ProviderLimitState {
    if provider.limit_reader == LimitReaderKind::None {
        return ProviderLimitState::Unsupported;
    }
    let config = curl_config_for(provider, url, Some(key), None);
    let mut child = match spawn_curl(url, &config) {
        Ok(c) => c,
        Err(_) => return ProviderLimitState::Unread,
    };
    drop(config);
    let mut status: Option<u16> = None;
    let mut body = String::new();
    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout);
        while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_STREAM_LINE) {
            if let Some(code) = line.strip_prefix(STATUS_MARK) {
                status = code.trim().parse::<u16>().ok();
            } else if body.len() < MAX_ERROR {
                body.push_str(&line);
            }
        }
    }
    let _ = child.wait();
    if status != Some(200) {
        return ProviderLimitState::Unread;
    }
    match provider.limit_reader {
        LimitReaderKind::OpenrouterKey => parse_openrouter_key(&body),
        LimitReaderKind::DeepseekBalance => parse_deepseek_balance(&body),
        LimitReaderKind::None => ProviderLimitState::Unsupported,
    }
}

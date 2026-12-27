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

/// Converts a non-negative USD decimal value into whole satang, rounding down (for remaining budget / cap) or up
/// (for spent usage) with saturation so negative or NaN values fail closed.
fn usd_to_satang_floor(usd: f64) -> Option<u64> {
    if !usd.is_finite() {
        return None;
    }
    if usd <= 0.0 {
        return Some(0);
    }
    let satang = (usd * (DEFAULT_SATANG_PER_USD as f64)).floor();
    if !satang.is_finite() || satang < 0.0 || satang > (u64::MAX as f64) {
        return None;
    }
    Some(satang as u64)
}

fn usd_to_satang_ceil(usd: f64) -> Option<u64> {
    if !usd.is_finite() {
        return None;
    }
    if usd <= 0.0 {
        return Some(0);
    }
    let satang = (usd * (DEFAULT_SATANG_PER_USD as f64)).ceil();
    if !satang.is_finite() || satang < 0.0 || satang > (u64::MAX as f64) {
        return None;
    }
    Some(satang as u64)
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
        Some(val) => match val.as_f64().and_then(usd_to_satang_floor) {
            Some(s) => Some(s),
            None => return ProviderLimitState::Unread,
        },
    };
    let remaining_satang = match data.get("limit_remaining") {
        Some(Value::Null) | None => None,
        Some(val) => match val.as_f64().and_then(usd_to_satang_floor) {
            Some(s) => Some(s),
            None => return ProviderLimitState::Unread,
        },
    };
    let usage_daily_satang = match data.get("usage_daily") {
        Some(Value::Null) | None => None,
        Some(val) => match val.as_f64().and_then(usd_to_satang_ceil) {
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

    // Prefer USD entry for exact satang conversion; fall back to first balance entry if only CNY is listed.
    let mut usd_balance: Option<u64> = None;
    let mut currency: Option<String> = None;
    for info in infos {
        let cur = info.get("currency").and_then(Value::as_str).unwrap_or("");
        let total = info
            .get("total_balance")
            .and_then(|t| t.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| t.as_f64()));
        if cur.eq_ignore_ascii_case("USD") {
            if let Some(amount) = total.and_then(usd_to_satang_floor) {
                usd_balance = Some(amount);
                currency = Some("USD".into());
                break;
            }
        } else if currency.is_none() && !cur.is_empty() {
            currency = Some(cur.to_ascii_uppercase());
        }
    }

    let exhausted = !is_available || usd_balance == Some(0);
    ProviderLimitState::Known(ProviderLimitInfo {
        has_provider_cap: usd_balance.is_some(),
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

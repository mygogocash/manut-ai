//! Compiled-in model catalogue loaded from `packages/model-catalog/src/catalog.json` (item 394).
//!
//! Hosts, paths, auth headers, key prefixes, stop codes and token prices live in that single JSON file and are read
//! identically by TypeScript and Rust. Adding a provider adds one row there with no new provider branches here.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub const MIN_KEY: usize = 20;
pub const MAX_KEY: usize = 512;
pub const MILLISATANG_PER_SATANG: u64 = 1_000;
pub const DEFAULT_SATANG_PER_USD: u64 = 3_500;
const COST_DIVISOR: u128 = (1_000_000u128 * 1_000_000u128) / (MILLISATANG_PER_SATANG as u128);

const BUILTIN_JSON: &str = include_str!("../../../../../packages/model-catalog/src/catalog.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireKind {
    AnthropicMessages,
    OpenaiChat,
    GeminiNative,
    OllamaChat,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitReaderKind {
    None,
    OpenrouterKey,
    DeepseekBalance,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyCharSet {
    AlnumDashUnderscore,
    AlnumDashUnderscoreDot,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelLevel {
    SaveMoney,
    #[default]
    Recommended,
    Strongest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenLimitField {
    MaxCompletionTokens,
    MaxTokens,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReasoningKind {
    OpenaiEffort,
    AnthropicEffort,
    GeminiLevel,
    DeepseekThinking,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct KeyPrefixSpec {
    pub prefix: String,
    pub certain: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuthSpec {
    pub kind: String,
    #[serde(default)]
    pub header: Option<String>,
    #[serde(default)]
    pub prefix: Option<String>,
    #[serde(default)]
    pub extra_headers: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct PathsSpec {
    pub chat: String,
    pub models: String,
    #[serde(default)]
    pub test: Option<String>,
    #[serde(default)]
    pub limit: Option<String>,
    #[serde(default)]
    pub responses: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DataNoteSpec {
    pub id: String,
    pub source_url: String,
    pub checked_at: String,
    pub summary: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RequestOptionsSpec {
    pub token_limit_field: TokenLimitField,
    pub store_false: bool,
    pub include_usage: bool,
    #[serde(default)]
    pub extra_body: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StopCodesSpec {
    pub source_url: String,
    pub checked_at: String,
    #[serde(default)]
    pub no_credit_http: Vec<u16>,
    #[serde(default)]
    pub no_credit_matches: Vec<String>,
    #[serde(default)]
    pub declined_matches: Vec<String>,
    #[serde(default)]
    pub temporary402_matches: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LongPromptPrice {
    pub over_input_tokens: u64,
    pub input_micros_usd: u64,
    pub output_micros_usd: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct ReasoningSpec {
    pub kind: ReasoningKind,
    pub value: String,
    #[serde(default)]
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpec {
    pub id: String,
    pub name: String,
    pub level: ModelLevel,
    pub input_micros_usd: u64,
    pub output_micros_usd: u64,
    #[serde(default)]
    pub long_prompt: Option<LongPromptPrice>,
    pub max_output_tokens: u32,
    pub context_tokens: u64,
    #[serde(default)]
    pub reasoning: Option<ReasoningSpec>,
    pub source_url: String,
    pub checked_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSpec {
    pub id: String,
    pub name: String,
    pub wire: WireKind,
    pub host: String,
    #[serde(default)]
    pub local: bool,
    pub paths: PathsSpec,
    pub auth: AuthSpec,
    #[serde(default)]
    pub key_prefixes: Vec<KeyPrefixSpec>,
    #[serde(default)]
    pub refused_prefixes: Vec<String>,
    pub key_chars: KeyCharSet,
    #[serde(default)]
    pub key_hint_prefix: String,
    #[serde(default)]
    pub key_page: String,
    #[serde(default)]
    pub limit_page: String,
    pub limit_reader: LimitReaderKind,
    pub data_note: DataNoteSpec,
    pub request_options: RequestOptionsSpec,
    pub stop_codes: StopCodesSpec,
    #[serde(default)]
    pub default_model: String,
    #[serde(default)]
    pub models: Vec<ModelSpec>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub version: u32,
    pub checked_at: String,
    pub providers: Vec<ProviderSpec>,
}

#[cfg(test)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PrefixDetection {
    Certain(String),
    Uncertain(Vec<String>),
    Refused { provider: String, prefix: String },
    Unknown,
}

static BUILTIN: OnceLock<Catalog> = OnceLock::new();

impl Catalog {
    /// The compiled-in catalogue from `packages/model-catalog/src/catalog.json`.
    pub fn builtin() -> &'static Catalog {
        BUILTIN.get_or_init(|| Catalog::from_json(BUILTIN_JSON).expect("compiled-in catalog.json must be valid"))
    }

    /// Parses and validates a catalogue JSON string, failing closed on invalid hosts, paths or headers.
    pub fn from_json(json: &str) -> Result<Self, String> {
        let cat: Catalog = serde_json::from_str(json).map_err(|e| format!("catalog json: {e}"))?;
        cat.validate()?;
        Ok(cat)
    }

    fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("catalog: unsupported version".into());
        }
        if self.providers.is_empty() {
            return Err("catalog: providers must be non-empty".into());
        }
        let mut seen = std::collections::HashSet::new();
        for p in &self.providers {
            if p.id.is_empty()
                || p.id.len() > 32
                || !p.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
                || !seen.insert(p.id.as_str())
            {
                return Err(format!("catalog: invalid or duplicate provider id {}", p.id));
            }
            if !valid_host(&p.host, p.local) {
                return Err(format!("catalog: invalid host {} for {}", p.host, p.id));
            }
            for path in [&p.paths.chat, &p.paths.models] {
                if !safe_path(path) {
                    return Err(format!("catalog: unsafe path {path} for {}", p.id));
                }
            }
            if let Some(test_path) = &p.paths.test {
                if !safe_path(test_path) {
                    return Err(format!("catalog: unsafe test path {test_path} for {}", p.id));
                }
            }
            if let Some(limit) = &p.paths.limit {
                if !safe_path(limit) {
                    return Err(format!("catalog: unsafe limit path {limit} for {}", p.id));
                }
            }
            if let Some(responses) = &p.paths.responses {
                if !safe_path(responses) {
                    return Err(format!("catalog: unsafe responses path {responses} for {}", p.id));
                }
            }
            match p.auth.kind.as_str() {
                "header" => {
                    if p.local {
                        return Err(format!("catalog: local provider {} cannot send auth headers over plain http", p.id));
                    }
                    let h = p.auth.header.as_deref().unwrap_or("");
                    if h.is_empty() || !h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
                        return Err(format!("catalog: invalid auth header for {}", p.id));
                    }
                    let pref = p.auth.prefix.as_deref().unwrap_or("");
                    if pref.bytes().any(|b| matches!(b, b'\r' | b'\n' | b'"' | b'\\')) {
                        return Err(format!("catalog: invalid auth prefix for {}", p.id));
                    }
                }
                "none" => {}
                other => return Err(format!("catalog: unknown auth kind {other}")),
            }
            for (k, v) in &p.auth.extra_headers {
                if k.is_empty() || !k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') || v.bytes().any(|b| b == b'\r' || b == b'\n') {
                    return Err(format!("catalog: invalid extra header {k} for {}", p.id));
                }
            }
            for key in p.request_options.extra_body.keys() {
                if is_reserved_body_key(key) {
                    return Err(format!("catalog: extraBody forbids reserved key {key} for {}", p.id));
                }
            }
            if !p.local && !p.models.iter().any(|m| m.id == p.default_model) {
                return Err(format!("catalog: default model {} missing for {}", p.default_model, p.id));
            }
        }
        Ok(())
    }

    pub fn provider(&self, id: &str) -> Option<&ProviderSpec> {
        self.providers.iter().find(|p| p.id == id)
    }

    /// Validates that `key` matches `provider_id`'s shape, is not a refused admin prefix, and does not match
    /// another provider's certain or refused prefix.
    pub fn checked_key(&self, provider_id: &str, key: &str) -> Result<(), &'static str> {
        let provider = self.provider(provider_id).ok_or("provider")?;
        if provider.auth.kind == "none" {
            return Ok(());
        }
        if key.len() < MIN_KEY || key.len() > MAX_KEY {
            return Err("not a key");
        }
        let valid_chars = match provider.key_chars {
            KeyCharSet::AlnumDashUnderscore => key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
            KeyCharSet::AlnumDashUnderscoreDot => key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.'),
        };
        if !valid_chars {
            return Err("not a key");
        }
        if provider.refused_prefixes.iter().any(|pref| key.starts_with(pref.as_str())) {
            return Err("not a key");
        }
        for other in &self.providers {
            if other.id == provider.id {
                continue;
            }
            if other.refused_prefixes.iter().any(|pref| key.starts_with(pref.as_str())) {
                return Err("not a key");
            }
            if other.key_prefixes.iter().any(|kp| kp.certain && key.starts_with(kp.prefix.as_str())) {
                return Err("not a key");
            }
        }
        if !provider.key_prefixes.is_empty() && !provider.key_prefixes.iter().any(|kp| key.starts_with(kp.prefix.as_str())) {
            return Err("not a key");
        }
        Ok(())
    }

    /// Local prefix classification (longest prefix match; refused prefixes checked first).
    #[cfg(test)]
    pub fn detect_prefix(&self, key: &str) -> PrefixDetection {
        let trimmed = key.trim();
        if trimmed.is_empty() {
            return PrefixDetection::Unknown;
        }
        let mut refused: Option<(&str, &str)> = None;
        for p in &self.providers {
            for pref in &p.refused_prefixes {
                if trimmed.starts_with(pref.as_str()) && refused.is_none_or(|(_, r)| pref.len() > r.len()) {
                    refused = Some((p.id.as_str(), pref.as_str()));
                }
            }
        }
        if let Some((provider, prefix)) = refused {
            return PrefixDetection::Refused { provider: provider.to_owned(), prefix: prefix.to_owned() };
        }
        let mut certain: Option<(&str, usize)> = None;
        for p in &self.providers {
            for kp in &p.key_prefixes {
                if kp.certain && trimmed.starts_with(kp.prefix.as_str()) && certain.is_none_or(|(_, len)| kp.prefix.len() > len) {
                    certain = Some((p.id.as_str(), kp.prefix.len()));
                }
            }
        }
        if let Some((provider, _)) = certain {
            return PrefixDetection::Certain(provider.to_owned());
        }
        let uncertain: Vec<String> = self
            .providers
            .iter()
            .filter(|p| p.key_prefixes.iter().any(|kp| !kp.certain && trimmed.starts_with(kp.prefix.as_str())))
            .map(|p| p.id.clone())
            .collect();
        if !uncertain.is_empty() {
            return PrefixDetection::Uncertain(uncertain);
        }
        PrefixDetection::Unknown
    }

    /// Compiled-in endpoint URL for `provider_id` and `what` (`chat`, `models`, `test`, `limit`).
    /// `test` uses `paths.test` when set and falls back to `paths.models`.
    /// Always `https://` for cloud providers; `http://127.0.0.1[:port]` only for `local: true` providers.
    pub fn endpoint_url(&self, provider_id: &str, what: &str, model_id: Option<&str>) -> Option<String> {
        let p = self.provider(provider_id)?;
        let raw_path = match what {
            "chat" => p.paths.chat.as_str(),
            "models" => p.paths.models.as_str(),
            "test" => p.paths.test.as_deref().unwrap_or(p.paths.models.as_str()),
            "limit" => p.paths.limit.as_deref()?,
            "responses" => p.paths.responses.as_deref()?,
            _ => return None,
        };
        let path = if raw_path.contains("{model}") {
            let model = model_id.unwrap_or(p.default_model.as_str());
            if model.is_empty()
                || model.contains("..")
                || !model.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'/' | b'-'))
            {
                return None;
            }
            raw_path.replace("{model}", model)
        } else {
            raw_path.to_owned()
        };
        let scheme = if p.local { "http" } else { "https" };
        Some(format!("{scheme}://{}{path}", p.host))
    }
}

impl ProviderSpec {
    pub fn default_model_spec(&self) -> Option<&ModelSpec> {
        self.models
            .iter()
            .find(|m| m.id == self.default_model && m.level == ModelLevel::Recommended)
            .or_else(|| self.models.iter().find(|m| m.id == self.default_model))
            .or_else(|| self.models.first())
    }

    /// Returns the model spec for the requested tier level (`save_money`, `recommended`, `strongest`), falling back
    /// to `default_model_spec()` when that tier is absent (item 398).
    pub fn model_for_level(&self, level: ModelLevel) -> Option<&ModelSpec> {
        self.models.iter().find(|m| m.level == level).or_else(|| self.default_model_spec())
    }

    #[cfg(test)]
    pub fn model_by_id(&self, id: &str) -> Option<&ModelSpec> {
        self.models
            .iter()
            .find(|m| m.id == id && m.level == ModelLevel::Recommended)
            .or_else(|| self.models.iter().find(|m| m.id == id))
    }
}

impl ModelSpec {
    /// Exact integer cost in millisatang, rounded up once for the whole call (matches `packages/model-catalog` and
    /// `apps/api/src/model-price.ts`).
    pub fn cost_millisatang(&self, input_tokens: u64, output_tokens: u64, satang_per_usd: u64) -> Result<u64, &'static str> {
        if satang_per_usd == 0 {
            return Err("invalid_exchange_rate");
        }
        let (in_rate, out_rate) = match &self.long_prompt {
            Some(lp) if input_tokens > lp.over_input_tokens => (lp.input_micros_usd, lp.output_micros_usd),
            _ => (self.input_micros_usd, self.output_micros_usd),
        };
        let micros = (input_tokens as u128)
            .checked_mul(in_rate as u128)
            .and_then(|a| (output_tokens as u128).checked_mul(out_rate as u128).and_then(|b| a.checked_add(b)))
            .ok_or("cost_out_of_range")?;
        let scaled = micros.checked_mul(satang_per_usd as u128).ok_or("cost_out_of_range")?;
        let rounded = scaled.checked_add(COST_DIVISOR - 1).ok_or("cost_out_of_range")? / COST_DIVISOR;
        u64::try_from(rounded).map_err(|_| "cost_out_of_range")
    }
}

pub fn is_reserved_body_key(key: &str) -> bool {
    matches!(
        key,
        "model"
            | "stream"
            | "messages"
            | "system"
            | "systemInstruction"
            | "contents"
            | "tools"
            | "tool_choice"
            | "functions"
            | "function_call"
            | "max_tokens"
            | "max_completion_tokens"
            | "generationConfig"
            | "options"
    )
}

fn valid_host(host: &str, local: bool) -> bool {
    if host.is_empty() || host.contains("://") || host.contains('/') || host.contains('@') {
        return false;
    }
    if local {
        return is_loopback_ip_authority(host);
    }
    if host.contains(':') || !host.contains('.') || host.contains("..") {
        return false;
    }
    if host == "localhost" || host.ends_with(".localhost") {
        return false;
    }
    // Reject bare IPv4 addresses on cloud rows.
    if host.split('.').all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())) {
        return false;
    }
    host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
        && !host.starts_with('.')
        && !host.starts_with('-')
        && !host.ends_with('.')
        && !host.ends_with('-')
}

/// Strictly `127.0.0.1` or `127.0.0.1:<port>` (never `localhost`, never another IP).
pub fn is_loopback_ip_authority(authority: &str) -> bool {
    if authority == "127.0.0.1" {
        return true;
    }
    let Some(port) = authority.strip_prefix("127.0.0.1:") else {
        return false;
    };
    !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) && port.parse::<u16>().is_ok_and(|p| p > 0)
}

fn safe_path(path: &str) -> bool {
    path.starts_with('/')
        && !path.contains("..")
        && !path.contains("//")
        && path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'.' | b':' | b'?' | b'=' | b'&' | b'{' | b'}' | b'-'))
}

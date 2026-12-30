//! Compiled-in catalogue of ready-made connection services and tools (item 416, `docs/connections.md`).
//!
//! Reads `packages/connection-catalog/src/catalog.json` via `include_str!`, validates it with the same rules as
//! `packages/connection-catalog/src/index.ts`, and exposes plain Rust types. Both readers run the shared test table
//! `packages/connection-catalog/test/catalog.cases.json` and return identical verdicts on every row.

use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};

pub const CATALOG_VERSION: u64 = 1;
pub const MAX_SERVICE_ID_LEN: usize = 32;
pub const MAX_SERVICE_NAME_LEN: usize = 80;
pub const MAX_HOST_LEN: usize = 253;
pub const MAX_HOST_LABEL_LEN: usize = 63;
pub const MAX_URL_LEN: usize = 2048;
pub const MAX_SCOPE_LEN: usize = 128;
pub const MAX_NOTE_TEXT_LEN: usize = 500;
pub const MAX_SERVER_NAME_LEN: usize = 64;
pub const MAX_DESCRIPTION_CHARS: usize = 200;
pub const MAX_CARD_CHARS: usize = 200;
pub const MAX_RESULT_FIELD_LEN: usize = 128;
pub const MAX_ARG_NAME_LEN: usize = 64;
pub const MAX_SCHEMA_DEPTH: usize = 4;
pub const MAX_SERVICE_TOOLS_CHARS: usize = 8_000;
pub const ISSUER_PLACEHOLDER_PREFIX: &str = "UNVERIFIED:";

/// Largest integer represented exactly in JavaScript `Number` (`2^53 - 1`), so integer checks agree with TypeScript.
const MAX_SAFE_INT: i64 = 9_007_199_254_740_991;

const BUILTIN_JSON: &str =
    include_str!("../../../../../packages/connection-catalog/src/catalog.json");

const ROOT_KEYS: &[&str] = &["version", "services"];
const SERVICE_KEYS: &[&str] = &[
    "id",
    "name",
    "state",
    "address",
    "allowedHosts",
    "issuer",
    "signIn",
    "scopes",
    "planNote",
    "termsNote",
    "dataNote",
    "tools",
];
const NOTE_KEYS: &[&str] = &["text", "source", "readAt"];
const TOOL_KEYS: &[&str] = &[
    "serverName",
    "class",
    "enabled",
    "description",
    "input",
    "fixed",
    "resultFields",
    "card",
];
const INPUT_KEYS: &[&str] = &["type", "properties", "required", "additionalProperties"];
const PROPERTY_KEYS: &[&str] = &[
    "type",
    "description",
    "enum",
    "pattern",
    "minLength",
    "maxLength",
    "minimum",
    "maximum",
    "items",
    "minItems",
    "maxItems",
    "properties",
    "required",
    "additionalProperties",
];
const CARD_KEYS: &[&str] = &["en", "th", "ja", "ko", "zh"];

const LOCAL_TLDS: &[&str] = &[
    "localhost",
    "local",
    "localdomain",
    "internal",
    "arpa",
    "lan",
    "home",
    "corp",
    "intranet",
];

const RESERVED_ARG_NAMES: &[&str] = &["__proto__", "prototype", "constructor"];

const CREDENTIAL_KEY_PARTS: &[&str] = &[
    "secret",
    "apikey",
    "token",
    "password",
    "passwd",
    "clientid",
    "privatekey",
    "accesskey",
    "credential",
    "authorization",
    "bearer",
    "cookie",
];

const THAI_POLITE_PARTICLES: &[&str] = &["ค่ะ", "คะ", "ครับ"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ServiceState {
    Off,
    Trial,
    On,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SignInKind {
    Register,
    OwnClient,
}

/// Only `"read"` and `"write"` can appear in the catalogue; `"never"` is never written in JSON so forgetting to list
/// a tool fails closed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolClass {
    Read,
    Write,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolAccess {
    Read,
    Write,
    Never,
}

impl From<ToolClass> for ToolAccess {
    fn from(value: ToolClass) -> Self {
        match value {
            ToolClass::Read => Self::Read,
            ToolClass::Write => Self::Write,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PropertyType {
    String,
    Integer,
    Number,
    Boolean,
    Array,
    Object,
}

impl PropertyType {
    fn as_str(self) -> &'static str {
        match self {
            Self::String => "string",
            Self::Integer => "integer",
            Self::Number => "number",
            Self::Boolean => "boolean",
            Self::Array => "array",
            Self::Object => "object",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum SchemaNumber {
    Int(i64),
    Float(f64),
}

/// Formats a finite `f64` identically to ECMAScript `Number::toString` / RFC 8785 (JCS) so
/// `model_tool_json` and `service_tool_chars` match TypeScript's `JSON.stringify` for every finite float.
fn canonical_f64(v: f64) -> String {
    debug_assert!(v.is_finite());
    if v == 0.0 {
        return "0".to_owned();
    }
    let neg = v.is_sign_negative();
    let raw = serde_json::to_string(&v.abs()).expect("finite f64 serializes");
    let (mantissa, exp_part) = match raw.find(['e', 'E']) {
        Some(idx) => (
            &raw[..idx],
            raw[idx + 1..].parse::<i32>().expect("valid exponent"),
        ),
        None => (raw.as_str(), 0i32),
    };
    let (int_part, frac_part) = match mantissa.find('.') {
        Some(dot) => (&mantissa[..dot], &mantissa[dot + 1..]),
        None => (mantissa, ""),
    };
    let mut digits = String::with_capacity(int_part.len() + frac_part.len());
    digits.push_str(int_part);
    digits.push_str(frac_part);
    let trimmed_start = digits.trim_start_matches('0');
    let s = trimmed_start.trim_end_matches('0');
    let trailing_zeros = (trimmed_start.len() - s.len()) as i32;
    let k = s.len() as i32;
    let n = exp_part - (frac_part.len() as i32) + trailing_zeros + k;

    let mut out = String::new();
    if neg {
        out.push('-');
    }
    if k <= n && n <= 21 {
        out.push_str(s);
        for _ in 0..(n - k) {
            out.push('0');
        }
    } else if 0 < n && n <= 21 {
        let split = n as usize;
        out.push_str(&s[..split]);
        out.push('.');
        out.push_str(&s[split..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        for _ in 0..(-n) {
            out.push('0');
        }
        out.push_str(s);
    } else if k == 1 {
        out.push_str(s);
        out.push('e');
        let e = n - 1;
        if e >= 0 {
            out.push('+');
        }
        out.push_str(&e.to_string());
    } else {
        out.push_str(&s[..1]);
        out.push('.');
        out.push_str(&s[1..]);
        out.push('e');
        let e = n - 1;
        if e >= 0 {
            out.push('+');
        }
        out.push_str(&e.to_string());
    }
    out
}

impl SchemaNumber {
    fn as_f64(&self) -> f64 {
        match *self {
            Self::Int(v) => v as f64,
            Self::Float(v) => v,
        }
    }

    fn canonical_json(&self) -> String {
        match *self {
            Self::Int(v) => v.to_string(),
            Self::Float(v) => canonical_f64(v),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum EnumPrimitive {
    String(String),
    Number(SchemaNumber),
    Bool(bool),
}

impl EnumPrimitive {
    fn canonical_json(&self) -> String {
        match self {
            Self::String(s) => serde_json::to_string(s).expect("string serializes"),
            Self::Number(n) => n.canonical_json(),
            Self::Bool(b) => if *b { "true" } else { "false" }.to_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub text: String,
    pub source: String,
    pub read_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CardText {
    pub en: String,
    pub th: String,
    pub ja: String,
    pub ko: String,
    pub zh: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PropertySchema {
    #[serde(rename = "type")]
    pub kind: PropertyType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(rename = "enum", skip_serializing_if = "Option::is_none")]
    pub enum_values: Option<Vec<EnumPrimitive>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_length: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_length: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub minimum: Option<SchemaNumber>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maximum: Option<SchemaNumber>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Box<PropertySchema>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_items: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_items: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub properties: Option<BTreeMap<String, PropertySchema>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub additional_properties: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputSchema {
    pub properties: BTreeMap<String, PropertySchema>,
    pub required: Vec<String>,
    pub additional_properties: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub server_name: String,
    pub class: ToolClass,
    pub enabled: bool,
    pub description: String,
    pub input: InputSchema,
    pub fixed: BTreeMap<String, Value>,
    pub result_fields: Vec<String>,
    pub card: CardText,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub id: String,
    pub name: String,
    pub state: ServiceState,
    pub address: Option<String>,
    pub allowed_hosts: Vec<String>,
    pub issuer: String,
    pub sign_in: SignInKind,
    pub scopes: Vec<String>,
    pub plan_note: Option<Note>,
    pub terms_note: Option<Note>,
    pub data_note: Option<Note>,
    pub tools: Vec<Tool>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Catalog {
    pub version: u64,
    pub services: Vec<Service>,
}

static BUILTIN: OnceLock<Catalog> = OnceLock::new();
static ENGLISH_SHOP_RE: OnceLock<Regex> = OnceLock::new();

fn english_shop_re() -> &'static Regex {
    // Match JS `/\bshops?\b/i` with ASCII word boundaries so both readers agree on every string.
    ENGLISH_SHOP_RE
        .get_or_init(|| Regex::new(r"(?i)(?-u:\b)shops?(?-u:\b)").expect("valid shop regex"))
}

fn check_only_keys(map: &Map<String, Value>, allowed: &[&str], label: &str) -> Result<(), String> {
    for key in map.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(format!("catalog: unknown field {label}.{key}"));
        }
    }
    Ok(())
}

fn has_control_or_bom(value: &str) -> bool {
    value
        .chars()
        .any(|c| matches!(c as u32, 0x00..=0x1F | 0x7F..=0x9F | 0xFEFF))
}

fn is_trimmed(value: &str) -> bool {
    !value.is_empty() && value.trim() == value
}

fn parse_text(value: Option<&Value>, label: &str, max_chars: usize) -> Result<String, String> {
    let Some(text) = value.and_then(Value::as_str) else {
        return Err(format!("catalog: invalid {label}"));
    };
    if !is_trimmed(text) || has_control_or_bom(text) {
        return Err(format!("catalog: invalid {label}"));
    }
    if text.chars().count() > max_chars {
        return Err(format!("catalog: {label} exceeds {max_chars} characters"));
    }
    Ok(text.to_owned())
}

fn parse_safe_int(value: &Value, label: &str) -> Result<i64, String> {
    let Some(n) = value.as_i64() else {
        return Err(format!("catalog: {label} must be an integer"));
    };
    if !(-MAX_SAFE_INT..=MAX_SAFE_INT).contains(&n) {
        return Err(format!("catalog: {label} exceeds safe integer range"));
    }
    Ok(n)
}

fn parse_safe_non_neg_int(value: &Value, label: &str) -> Result<u64, String> {
    let n = parse_safe_int(value, label)?;
    if n < 0 {
        return Err(format!("catalog: {label} must be non-negative"));
    }
    Ok(n as u64)
}

fn parse_finite_number(value: &Value, label: &str) -> Result<SchemaNumber, String> {
    if let Some(i) = value.as_i64() {
        if (-MAX_SAFE_INT..=MAX_SAFE_INT).contains(&i) {
            return Ok(SchemaNumber::Int(i));
        }
    }
    let Some(f) = value.as_f64() else {
        return Err(format!("catalog: {label} must be a number"));
    };
    if !f.is_finite() {
        return Err(format!("catalog: {label} must be finite"));
    }
    Ok(SchemaNumber::Float(f))
}

/// Whether `issuer` is an explicit unverified placeholder (`UNVERIFIED:<slug>`), accepted only while state is not `on`.
pub fn is_issuer_placeholder(issuer: &str) -> bool {
    let Some(slug) = issuer.strip_prefix(ISSUER_PLACEHOLDER_PREFIX) else {
        return false;
    };
    let bytes = slug.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn is_valid_host_label(label: &str) -> bool {
    let bytes = label.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_HOST_LABEL_LEN {
        return false;
    }
    let edge = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    edge(bytes[0]) && edge(bytes[bytes.len() - 1]) && bytes.iter().all(|&b| edge(b) || b == b'-')
}

fn is_valid_tld(tld: &str) -> bool {
    let bytes = tld.as_bytes();
    if bytes.len() >= 2
        && bytes.len() <= MAX_HOST_LABEL_LEN
        && bytes.iter().all(u8::is_ascii_lowercase)
    {
        return true;
    }
    if let Some(rest) = tld.strip_prefix("xn--") {
        let rb = rest.as_bytes();
        if rb.is_empty() || rb.len() > 59 {
            return false;
        }
        let edge = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
        return edge(rb[0]) && edge(rb[rb.len() - 1]) && rb.iter().all(|&b| edge(b) || b == b'-');
    }
    false
}

/// Whether `host` is a canonical lowercase public DNS host (no IPv4/IPv6, no local/reserved domain, no port or userinfo).
pub fn is_valid_public_host(host: &str) -> bool {
    if host.is_empty() || host.len() > MAX_HOST_LEN {
        return false;
    }
    if host.starts_with('.') || host.ends_with('.') || host.contains("..") {
        return false;
    }
    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    if !labels.iter().all(|l| is_valid_host_label(l)) {
        return false;
    }
    let tld = labels[labels.len() - 1];
    is_valid_tld(tld) && !LOCAL_TLDS.contains(&tld)
}

/// Parses a strict HTTPS URL with no userinfo, port, query, fragment, backslash or dot-segments, on a public non-IP host.
fn parse_strict_https_url<'a>(
    value: Option<&'a Value>,
    label: &str,
) -> Result<(&'a str, &'a str), String> {
    let Some(url) = value.and_then(Value::as_str) else {
        return Err(format!("catalog: invalid {label}"));
    };
    if url.is_empty() || url.len() > MAX_URL_LEN {
        return Err(format!("catalog: invalid {label}"));
    }
    let Some(rest) = url.strip_prefix("https://") else {
        return Err(format!("catalog: {label} must be https"));
    };
    if has_control_or_bom(url)
        || url.chars().any(char::is_whitespace)
        || url.contains('\\')
        || url.contains('?')
        || url.contains('#')
    {
        return Err(format!(
            "catalog: {label} forbids whitespace, backslashes, queries and fragments"
        ));
    }
    let (authority, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if authority.is_empty()
        || authority.contains('@')
        || authority.contains(':')
        || authority.contains('[')
        || authority.contains(']')
    {
        return Err(format!(
            "catalog: {label} forbids userinfo, ports and IP literals"
        ));
    }
    if !is_valid_public_host(authority) {
        return Err(format!(
            "catalog: {label} has invalid or local host {authority}"
        ));
    }
    if !path.is_empty() {
        let valid_path_char =
            |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'/' | b'-');
        if !path.starts_with('/') || !path.bytes().all(valid_path_char) || path.contains("//") {
            return Err(format!("catalog: {label} has invalid path"));
        }
        if path[1..].split('/').any(|seg| seg == "." || seg == "..") {
            return Err(format!("catalog: {label} forbids dot path segments"));
        }
    }
    Ok((url, authority))
}

/// Whether `date` is an exact `YYYY-MM-DD` real Gregorian calendar date.
pub fn is_valid_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    let (ys, ms, ds) = (&date[0..4], &date[5..7], &date[8..10]);
    if !digits(ys) || !digits(ms) || !digits(ds) {
        return false;
    }
    let Ok(year) = ys.parse::<u32>() else {
        return false;
    };
    let Ok(month) = ms.parse::<u32>() else {
        return false;
    };
    let Ok(day) = ds.parse::<u32>() else {
        return false;
    };
    if year < 1 || !(1..=12).contains(&month) || day < 1 {
        return false;
    }
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if leap {
                29
            } else {
                28
            }
        }
        _ => return false,
    };
    day <= max_day
}

/// Whether `text` contains a standalone Thai polite particle (`ค่ะ`, `คะ`, `ครับ`, not followed by another Thai character).
pub fn has_thai_polite_particle(text: &str) -> bool {
    for particle in THAI_POLITE_PARTICLES {
        for (idx, _) in text.match_indices(particle) {
            let after = &text[idx + particle.len()..];
            match after.chars().next() {
                None => return true,
                Some(ch) if !('\u{0E00}'..='\u{0E7F}').contains(&ch) => return true,
                Some(_) => {}
            }
        }
    }
    false
}

/// Whether English card text uses the retired word "shop".
pub fn has_english_shop_word(text: &str) -> bool {
    english_shop_re().is_match(text)
}

/// Whether a parameter or fixed-argument name looks like a secret, key, token or client id.
pub fn is_credential_field_name(name: &str) -> bool {
    let norm: String = name
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect();
    CREDENTIAL_KEY_PARTS.iter().any(|part| norm.contains(part))
}

fn is_valid_service_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_SERVICE_ID_LEN {
        return false;
    }
    bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|&b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn is_valid_server_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_SERVER_NAME_LEN
        && bytes
            .iter()
            .all(|&b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_valid_scope(scope: &str) -> bool {
    let bytes = scope.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_SCOPE_LEN
        && bytes
            .iter()
            .all(|&b| b == 0x21 || (0x23..=0x5B).contains(&b) || (0x5D..=0x7E).contains(&b))
}

fn is_valid_result_field(field: &str) -> bool {
    if field.is_empty() || field.len() > MAX_RESULT_FIELD_LEN {
        return false;
    }
    field.split('.').all(|seg| {
        let bytes = seg.as_bytes();
        !bytes.is_empty()
            && (bytes[0].is_ascii_alphabetic() || bytes[0] == b'_')
            && bytes
                .iter()
                .all(|&b| b.is_ascii_alphanumeric() || b == b'_')
    })
}

fn check_valid_arg_name(name: &str, label: &str) -> Result<(), String> {
    let bytes = name.as_bytes();
    let valid_chars = !bytes.is_empty()
        && bytes.len() <= MAX_ARG_NAME_LEN
        && (bytes[0].is_ascii_alphabetic() || bytes[0] == b'_')
        && bytes
            .iter()
            .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'));
    if !valid_chars || RESERVED_ARG_NAMES.contains(&name) || is_credential_field_name(name) {
        return Err(format!(
            "catalog: invalid or forbidden argument name {label}.{name}"
        ));
    }
    Ok(())
}

fn parse_note(value: &Value, label: &str) -> Result<Note, String> {
    let Some(map) = value.as_object() else {
        return Err(format!("catalog: {label} must be an object"));
    };
    check_only_keys(map, NOTE_KEYS, label)?;
    let text = parse_text(map.get("text"), &format!("{label}.text"), MAX_NOTE_TEXT_LEN)?;
    let (source, _) = parse_strict_https_url(map.get("source"), &format!("{label}.source"))?;
    let Some(read_at) = map.get("readAt").and_then(Value::as_str) else {
        return Err(format!("catalog: {label}.readAt is missing or impossible"));
    };
    if !is_valid_date(read_at) {
        return Err(format!("catalog: {label}.readAt is missing or impossible"));
    }
    Ok(Note {
        text,
        source: source.to_owned(),
        read_at: read_at.to_owned(),
    })
}

fn parse_optional_note(
    value: Option<&Value>,
    state: ServiceState,
    label: &str,
) -> Result<Option<Note>, String> {
    match value {
        None | Some(Value::Null) => {
            if state != ServiceState::Off {
                return Err(format!(
                    "catalog: {label} is required while state is {state:?}"
                ));
            }
            Ok(None)
        }
        Some(v) => Ok(Some(parse_note(v, label)?)),
    }
}

fn parse_object_schema_fields(
    map: &Map<String, Value>,
    label: &str,
    depth: usize,
) -> Result<(BTreeMap<String, PropertySchema>, Vec<String>), String> {
    if map.get("additionalProperties").and_then(Value::as_bool) != Some(false) {
        return Err(format!(
            "catalog: {label}.additionalProperties must be false"
        ));
    }
    let Some(props_obj) = map.get("properties").and_then(Value::as_object) else {
        return Err(format!("catalog: {label}.properties must be an object"));
    };
    let mut properties = BTreeMap::new();
    for (key, val) in props_obj {
        check_valid_arg_name(key, &format!("{label}.properties"))?;
        let schema = parse_property_schema(val, &format!("{label}.properties.{key}"), depth + 1)?;
        properties.insert(key.clone(), schema);
    }
    let mut required = Vec::new();
    if let Some(req_val) = map.get("required") {
        let Some(arr) = req_val.as_array() else {
            return Err(format!("catalog: {label}.required must be an array"));
        };
        let mut seen = HashSet::new();
        for item in arr {
            let Some(name) = item.as_str() else {
                return Err(format!("catalog: {label}.required entry is invalid"));
            };
            if !properties.contains_key(name) || !seen.insert(name) {
                return Err(format!(
                    "catalog: {label}.required entry is unknown or duplicate"
                ));
            }
            required.push(name.to_owned());
        }
    }
    Ok((properties, required))
}

/// Checks that `pattern` stays inside the portable linear regex subset shared by Rust `regex` and JS `RegExp`:
/// refuses lookarounds, inline flags, backreferences (`\1`-`\9`, `\k<...>`), Unicode-vs-ASCII divergent or
/// Rust-only shorthand escapes (`\d`/`\D`/`\w`/`\W`/`\s`/`\S`/`\b`/`\B`/`\A`/`\z`/`\p`/`\P`), unescaped
/// leading `]` or nested `[` / set operators (`&&`, `--`, `~~`) in character classes, and unclosed classes.
fn check_portable_regex(pattern: &str) -> Result<(), &'static str> {
    let chars: Vec<char> = pattern.chars().collect();
    let mut in_class = false;
    let mut class_start = false;
    let mut saw_caret = false;
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '\\' {
            let Some(&next) = chars.get(i + 1) else {
                return Err("trailing escape");
            };
            if matches!(
                next,
                'd' | 'D' | 'w' | 'W' | 's' | 'S' | 'b' | 'B' | 'A' | 'z' | 'p' | 'P'
            ) {
                return Err("non-portable shorthand escape is not permitted");
            }
            if !in_class && (next.is_ascii_digit() && next != '0' || next == 'k') {
                return Err("backreferences are not permitted");
            }
            i += 2;
            class_start = false;
            continue;
        }
        if in_class {
            if ch == ']' {
                if class_start {
                    return Err("unescaped ] at start of character class; use \\]");
                }
                in_class = false;
                saw_caret = false;
            } else if ch == '^' && class_start && !saw_caret {
                saw_caret = true;
            } else if ch == '[' {
                return Err("unescaped [ inside character class; use \\[");
            } else if matches!(ch, '&' | '-' | '~') && chars.get(i + 1) == Some(&ch) {
                return Err("character-class set operators (&&, --, ~~) are not permitted");
            } else {
                class_start = false;
            }
            i += 1;
            continue;
        }
        if ch == '[' {
            in_class = true;
            class_start = true;
            saw_caret = false;
            i += 1;
            continue;
        }
        if ch == '(' && chars.get(i + 1) == Some(&'?') && chars.get(i + 2) != Some(&':') {
            return Err("only non-capturing (?:...) groups are permitted");
        }
        i += 1;
    }
    if in_class {
        return Err("unclosed character class");
    }
    Ok(())
}

fn parse_property_schema(
    value: &Value,
    label: &str,
    depth: usize,
) -> Result<PropertySchema, String> {
    if depth > MAX_SCHEMA_DEPTH {
        return Err(format!("catalog: {label} exceeds max schema depth"));
    }
    let Some(map) = value.as_object() else {
        return Err(format!("catalog: {label} must be an object"));
    };
    check_only_keys(map, PROPERTY_KEYS, label)?;
    let kind = match map.get("type").and_then(Value::as_str) {
        Some("string") => PropertyType::String,
        Some("integer") => PropertyType::Integer,
        Some("number") => PropertyType::Number,
        Some("boolean") => PropertyType::Boolean,
        Some("array") => PropertyType::Array,
        Some("object") => PropertyType::Object,
        _ => return Err(format!("catalog: {label}.type is invalid")),
    };

    let description = match map.get("description") {
        None => None,
        Some(v) => Some(parse_text(
            Some(v),
            &format!("{label}.description"),
            MAX_DESCRIPTION_CHARS,
        )?),
    };

    let enum_values = match map.get("enum") {
        None => None,
        Some(v) => {
            if matches!(kind, PropertyType::Array | PropertyType::Object) {
                return Err(format!(
                    "catalog: {label}.enum is only allowed on scalar types"
                ));
            }
            let Some(arr) = v.as_array() else {
                return Err(format!("catalog: {label}.enum must be a non-empty array"));
            };
            if arr.is_empty() {
                return Err(format!("catalog: {label}.enum must be a non-empty array"));
            }
            let mut seen = HashSet::new();
            let mut checked = Vec::with_capacity(arr.len());
            for item in arr {
                let parsed = match kind {
                    PropertyType::String => {
                        let Some(s) = item.as_str() else {
                            return Err(format!("catalog: {label}.enum entry invalid"));
                        };
                        if has_control_or_bom(s) {
                            return Err(format!("catalog: {label}.enum entry invalid"));
                        }
                        EnumPrimitive::String(s.to_owned())
                    }
                    PropertyType::Integer => {
                        let n = parse_safe_int(item, &format!("{label}.enum"))?;
                        EnumPrimitive::Number(SchemaNumber::Int(n))
                    }
                    PropertyType::Number => {
                        let n = parse_finite_number(item, &format!("{label}.enum"))?;
                        EnumPrimitive::Number(n)
                    }
                    PropertyType::Boolean => {
                        let Some(b) = item.as_bool() else {
                            return Err(format!("catalog: {label}.enum entry must be a boolean"));
                        };
                        EnumPrimitive::Bool(b)
                    }
                    PropertyType::Array | PropertyType::Object => unreachable!(),
                };
                let dedup_key = parsed.canonical_json();
                if !seen.insert(dedup_key) {
                    return Err(format!("catalog: {label}.enum has duplicate value"));
                }
                checked.push(parsed);
            }
            Some(checked)
        }
    };

    let pattern = match map.get("pattern") {
        None => None,
        Some(v) => {
            if kind != PropertyType::String {
                return Err(format!(
                    "catalog: {label}.pattern is only allowed on strings"
                ));
            }
            let Some(p) = v.as_str() else {
                return Err(format!("catalog: {label}.pattern is invalid"));
            };
            if p.is_empty() || has_control_or_bom(p) {
                return Err(format!("catalog: {label}.pattern is invalid"));
            }
            if let Err(reason) = check_portable_regex(p) {
                return Err(format!("catalog: {label}.pattern is not portable ({reason})"));
            }
            if Regex::new(p).is_err() {
                return Err(format!("catalog: {label}.pattern is not a valid regex"));
            }
            Some(p.to_owned())
        }
    };

    let min_length = match map.get("minLength") {
        None => None,
        Some(v) => {
            if kind != PropertyType::String {
                return Err(format!("catalog: {label}.minLength is invalid"));
            }
            Some(parse_safe_non_neg_int(v, &format!("{label}.minLength"))?)
        }
    };

    let max_length = match map.get("maxLength") {
        None => None,
        Some(v) => {
            if kind != PropertyType::String {
                return Err(format!("catalog: {label}.maxLength is invalid"));
            }
            Some(parse_safe_non_neg_int(v, &format!("{label}.maxLength"))?)
        }
    };
    if let (Some(lo), Some(hi)) = (min_length, max_length) {
        if lo > hi {
            return Err(format!("catalog: {label}.minLength exceeds maxLength"));
        }
    }

    let minimum = match map.get("minimum") {
        None => None,
        Some(v) => match kind {
            PropertyType::Integer => Some(SchemaNumber::Int(parse_safe_int(
                v,
                &format!("{label}.minimum"),
            )?)),
            PropertyType::Number => Some(parse_finite_number(v, &format!("{label}.minimum"))?),
            _ => {
                return Err(format!(
                    "catalog: {label}.minimum is only allowed on numeric types"
                ))
            }
        },
    };

    let maximum = match map.get("maximum") {
        None => None,
        Some(v) => match kind {
            PropertyType::Integer => Some(SchemaNumber::Int(parse_safe_int(
                v,
                &format!("{label}.maximum"),
            )?)),
            PropertyType::Number => Some(parse_finite_number(v, &format!("{label}.maximum"))?),
            _ => {
                return Err(format!(
                    "catalog: {label}.maximum is only allowed on numeric types"
                ))
            }
        },
    };
    if let (Some(lo), Some(hi)) = (&minimum, &maximum) {
        if lo.as_f64() > hi.as_f64() {
            return Err(format!("catalog: {label}.minimum exceeds maximum"));
        }
    }

    let (items, min_items, max_items) = if kind == PropertyType::Array {
        let Some(items_val) = map.get("items") else {
            return Err(format!("catalog: {label}.items is required for array"));
        };
        let items = Box::new(parse_property_schema(
            items_val,
            &format!("{label}.items"),
            depth + 1,
        )?);
        let min_items = match map.get("minItems") {
            None => None,
            Some(v) => Some(parse_safe_non_neg_int(v, &format!("{label}.minItems"))?),
        };
        let max_items = match map.get("maxItems") {
            None => None,
            Some(v) => Some(parse_safe_non_neg_int(v, &format!("{label}.maxItems"))?),
        };
        if let (Some(lo), Some(hi)) = (min_items, max_items) {
            if lo > hi {
                return Err(format!("catalog: {label}.minItems exceeds maxItems"));
            }
        }
        (Some(items), min_items, max_items)
    } else {
        if map.contains_key("items") || map.contains_key("minItems") || map.contains_key("maxItems")
        {
            return Err(format!(
                "catalog: {label} array keywords are only allowed on arrays"
            ));
        }
        (None, None, None)
    };

    let (properties, required, additional_properties) = if kind == PropertyType::Object {
        let (props, req) = parse_object_schema_fields(map, label, depth)?;
        (Some(props), Some(req), Some(false))
    } else {
        if map.contains_key("properties")
            || map.contains_key("required")
            || map.contains_key("additionalProperties")
        {
            return Err(format!(
                "catalog: {label} object keywords are only allowed on objects"
            ));
        }
        (None, None, None)
    };

    Ok(PropertySchema {
        kind,
        description,
        enum_values,
        pattern,
        min_length,
        max_length,
        minimum,
        maximum,
        items,
        min_items,
        max_items,
        properties,
        required,
        additional_properties,
    })
}

fn parse_input_schema(value: Option<&Value>, label: &str) -> Result<InputSchema, String> {
    let Some(map) = value.and_then(Value::as_object) else {
        return Err(format!("catalog: {label} must be an object"));
    };
    check_only_keys(map, INPUT_KEYS, label)?;
    if map.get("type").and_then(Value::as_str) != Some("object") {
        return Err(format!("catalog: {label}.type must be object"));
    }
    let (properties, required) = parse_object_schema_fields(map, label, 0)?;
    Ok(InputSchema {
        properties,
        required,
        additional_properties: false,
    })
}

fn check_fixed_value(value: &Value, label: &str, depth: usize) -> Result<(), String> {
    if depth > MAX_SCHEMA_DEPTH {
        return Err(format!("catalog: {label} exceeds max depth"));
    }
    match value {
        Value::Null | Value::Bool(_) => Ok(()),
        Value::Number(n) => {
            if n.as_f64().is_some_and(f64::is_finite) {
                Ok(())
            } else {
                Err(format!("catalog: {label} must be finite"))
            }
        }
        Value::String(s) => {
            if has_control_or_bom(s) {
                Err(format!("catalog: {label} contains control characters"))
            } else {
                Ok(())
            }
        }
        Value::Array(arr) => {
            for (idx, item) in arr.iter().enumerate() {
                check_fixed_value(item, &format!("{label}[{idx}]"), depth + 1)?;
            }
            Ok(())
        }
        Value::Object(map) => {
            for (k, v) in map {
                check_valid_arg_name(k, label)?;
                check_fixed_value(v, &format!("{label}.{k}"), depth + 1)?;
            }
            Ok(())
        }
    }
}

fn parse_fixed_object(
    value: Option<&Value>,
    input_props: &BTreeMap<String, PropertySchema>,
    label: &str,
) -> Result<BTreeMap<String, Value>, String> {
    let Some(map) = value.and_then(Value::as_object) else {
        return Err(format!("catalog: {label} must be an object"));
    };
    let mut out = BTreeMap::new();
    for (key, val) in map {
        check_valid_arg_name(key, label)?;
        if input_props.contains_key(key) {
            return Err(format!("catalog: {label}.{key} overlaps with input"));
        }
        check_fixed_value(val, &format!("{label}.{key}"), 1)?;
        out.insert(key.clone(), val.clone());
    }
    Ok(out)
}

fn parse_card(value: Option<&Value>, label: &str) -> Result<CardText, String> {
    let Some(map) = value.and_then(Value::as_object) else {
        return Err(format!("catalog: {label} must be an object"));
    };
    check_only_keys(map, CARD_KEYS, label)?;
    let en = parse_text(map.get("en"), &format!("{label}.en"), MAX_CARD_CHARS)?;
    if has_english_shop_word(&en) {
        return Err(format!("catalog: {label}.en must not say \"shop\""));
    }
    let th = parse_text(map.get("th"), &format!("{label}.th"), MAX_CARD_CHARS)?;
    if has_thai_polite_particle(&th) {
        return Err(format!(
            "catalog: {label}.th must not contain Thai polite particles"
        ));
    }
    let ja = parse_text(map.get("ja"), &format!("{label}.ja"), MAX_CARD_CHARS)?;
    let ko = parse_text(map.get("ko"), &format!("{label}.ko"), MAX_CARD_CHARS)?;
    let zh = parse_text(map.get("zh"), &format!("{label}.zh"), MAX_CARD_CHARS)?;
    Ok(CardText { en, th, ja, ko, zh })
}

fn canonical_property_json(schema: &PropertySchema) -> String {
    let mut parts: Vec<String> = Vec::new();
    if schema.kind == PropertyType::Object {
        parts.push("\"additionalProperties\":false".to_owned());
    }
    if let Some(desc) = &schema.description {
        parts.push(format!(
            "\"description\":{}",
            serde_json::to_string(desc).expect("string")
        ));
    }
    if let Some(enums) = &schema.enum_values {
        let items: Vec<String> = enums.iter().map(EnumPrimitive::canonical_json).collect();
        parts.push(format!("\"enum\":[{}]", items.join(",")));
    }
    if let Some(items) = &schema.items {
        parts.push(format!("\"items\":{}", canonical_property_json(items)));
    }
    if let Some(v) = schema.max_items {
        parts.push(format!("\"maxItems\":{v}"));
    }
    if let Some(v) = schema.max_length {
        parts.push(format!("\"maxLength\":{v}"));
    }
    if let Some(v) = &schema.maximum {
        parts.push(format!("\"maximum\":{}", v.canonical_json()));
    }
    if let Some(v) = schema.min_items {
        parts.push(format!("\"minItems\":{v}"));
    }
    if let Some(v) = schema.min_length {
        parts.push(format!("\"minLength\":{v}"));
    }
    if let Some(v) = &schema.minimum {
        parts.push(format!("\"minimum\":{}", v.canonical_json()));
    }
    if let Some(pat) = &schema.pattern {
        parts.push(format!(
            "\"pattern\":{}",
            serde_json::to_string(pat).expect("string")
        ));
    }
    if let Some(props) = &schema.properties {
        let entries: Vec<String> = props
            .iter()
            .map(|(k, v)| {
                format!(
                    "{}:{}",
                    serde_json::to_string(k).expect("key"),
                    canonical_property_json(v)
                )
            })
            .collect();
        parts.push(format!("\"properties\":{{{}}}", entries.join(",")));
    }
    if let Some(req) = &schema.required {
        if !req.is_empty() {
            let items: Vec<String> = req
                .iter()
                .map(|r| serde_json::to_string(r).expect("req"))
                .collect();
            parts.push(format!("\"required\":[{}]", items.join(",")));
        }
    }
    parts.push(format!("\"type\":\"{}\"", schema.kind.as_str()));
    format!("{{{}}}", parts.join(","))
}

fn canonical_input_json(input: &InputSchema) -> String {
    let entries: Vec<String> = input
        .properties
        .iter()
        .map(|(k, v)| {
            format!(
                "{}:{}",
                serde_json::to_string(k).expect("key"),
                canonical_property_json(v)
            )
        })
        .collect();
    let mut parts = vec![
        "\"additionalProperties\":false".to_owned(),
        format!("\"properties\":{{{}}}", entries.join(",")),
    ];
    if !input.required.is_empty() {
        let items: Vec<String> = input
            .required
            .iter()
            .map(|r| serde_json::to_string(r).expect("req"))
            .collect();
        parts.push(format!("\"required\":[{}]", items.join(",")));
    }
    parts.push("\"type\":\"object\"".to_owned());
    format!("{{{}}}", parts.join(","))
}

/// Canonical compact JSON of the model-visible part of a tool (`name`, `description`, `input`), matching TypeScript.
pub fn model_tool_json(tool: &Tool) -> String {
    format!(
        "{{\"description\":{},\"input\":{},\"name\":{}}}",
        serde_json::to_string(&tool.description).expect("description"),
        canonical_input_json(&tool.input),
        serde_json::to_string(&tool.server_name).expect("server_name")
    )
}

/// Total Unicode character count of every model-visible tool definition for a service.
pub fn service_tool_chars(service: &Service) -> usize {
    service
        .tools
        .iter()
        .map(|t| model_tool_json(t).chars().count())
        .sum()
}

fn parse_tool(value: &Value, label: &str) -> Result<Tool, String> {
    let Some(map) = value.as_object() else {
        return Err(format!("catalog: {label} must be an object"));
    };
    check_only_keys(map, TOOL_KEYS, label)?;

    let Some(server_name) = map.get("serverName").and_then(Value::as_str) else {
        return Err(format!("catalog: {label}.serverName is invalid"));
    };
    if !is_valid_server_name(server_name) {
        return Err(format!("catalog: {label}.serverName is invalid"));
    }

    let class = match map.get("class").and_then(Value::as_str) {
        Some("read") => ToolClass::Read,
        Some("write") => ToolClass::Write,
        _ => return Err(format!("catalog: {label}.class is invalid")),
    };

    let Some(enabled) = map.get("enabled").and_then(Value::as_bool) else {
        return Err(format!("catalog: {label}.enabled must be boolean"));
    };

    let description = parse_text(
        map.get("description"),
        &format!("{label}.description"),
        MAX_DESCRIPTION_CHARS,
    )?;
    let input = parse_input_schema(map.get("input"), &format!("{label}.input"))?;
    let fixed = parse_fixed_object(
        map.get("fixed"),
        &input.properties,
        &format!("{label}.fixed"),
    )?;

    let Some(rf_arr) = map.get("resultFields").and_then(Value::as_array) else {
        return Err(format!("catalog: {label}.resultFields must be an array"));
    };
    let mut seen_fields = HashSet::new();
    let mut result_fields = Vec::with_capacity(rf_arr.len());
    for item in rf_arr {
        let Some(field) = item.as_str() else {
            return Err(format!("catalog: {label}.resultFields entry is invalid"));
        };
        if !is_valid_result_field(field) || !seen_fields.insert(field) {
            return Err(format!(
                "catalog: {label}.resultFields entry is invalid or duplicate"
            ));
        }
        result_fields.push(field.to_owned());
    }
    if enabled && class == ToolClass::Read && result_fields.is_empty() {
        return Err(format!(
            "catalog: {label}.resultFields must be non-empty for enabled read tools"
        ));
    }

    let card = parse_card(map.get("card"), &format!("{label}.card"))?;

    Ok(Tool {
        server_name: server_name.to_owned(),
        class,
        enabled,
        description,
        input,
        fixed,
        result_fields,
        card,
    })
}

fn parse_service(value: &Value, index: usize) -> Result<Service, String> {
    let label = format!("services[{index}]");
    let Some(map) = value.as_object() else {
        return Err(format!("catalog: {label} must be an object"));
    };
    check_only_keys(map, SERVICE_KEYS, &label)?;

    let Some(id) = map.get("id").and_then(Value::as_str) else {
        return Err(format!("catalog: {label}.id is invalid"));
    };
    if !is_valid_service_id(id) {
        return Err(format!("catalog: {label}.id is invalid"));
    }
    let slabel = format!("service:{id}");

    let name = parse_text(
        map.get("name"),
        &format!("{slabel}.name"),
        MAX_SERVICE_NAME_LEN,
    )?;

    let state = match map.get("state").and_then(Value::as_str) {
        Some("off") => ServiceState::Off,
        Some("trial") => ServiceState::Trial,
        Some("on") => ServiceState::On,
        _ => return Err(format!("catalog: {slabel}.state is invalid")),
    };

    let sign_in = match map.get("signIn").and_then(Value::as_str) {
        Some("register") => SignInKind::Register,
        Some("own_client") => SignInKind::OwnClient,
        _ => return Err(format!("catalog: {slabel}.signIn is invalid")),
    };

    let Some(hosts_arr) = map.get("allowedHosts").and_then(Value::as_array) else {
        return Err(format!("catalog: {slabel}.allowedHosts must be an array"));
    };
    let mut host_set = HashSet::new();
    let mut allowed_hosts = Vec::with_capacity(hosts_arr.len());
    for item in hosts_arr {
        let Some(host) = item.as_str() else {
            return Err(format!("catalog: {slabel}.allowedHosts entry is invalid"));
        };
        if !is_valid_public_host(host) || !host_set.insert(host) {
            return Err(format!(
                "catalog: {slabel}.allowedHosts entry is invalid or duplicate"
            ));
        }
        allowed_hosts.push(host.to_owned());
    }

    let address = match map.get("address") {
        None | Some(Value::Null) => {
            if state != ServiceState::Off {
                return Err(format!(
                    "catalog: {slabel}.address is required while state is {state:?}"
                ));
            }
            None
        }
        Some(v) => {
            let (url, host) = parse_strict_https_url(Some(v), &format!("{slabel}.address"))?;
            if !host_set.contains(host) {
                return Err(format!(
                    "catalog: {slabel}.address host {host} is not in allowedHosts"
                ));
            }
            Some(url.to_owned())
        }
    };

    let Some(issuer_str) = map.get("issuer").and_then(Value::as_str) else {
        return Err(format!("catalog: {slabel}.issuer is required"));
    };
    if issuer_str.is_empty() {
        return Err(format!("catalog: {slabel}.issuer is required"));
    }
    if is_issuer_placeholder(issuer_str) {
        if state == ServiceState::On {
            return Err(format!(
                "catalog: {slabel}.issuer cannot be a placeholder while state is on"
            ));
        }
    } else {
        parse_strict_https_url(map.get("issuer"), &format!("{slabel}.issuer"))?;
    }

    let Some(scopes_arr) = map.get("scopes").and_then(Value::as_array) else {
        return Err(format!("catalog: {slabel}.scopes must be an array"));
    };
    let mut seen_scopes = HashSet::new();
    let mut scopes = Vec::with_capacity(scopes_arr.len());
    for item in scopes_arr {
        let Some(scope) = item.as_str() else {
            return Err(format!("catalog: {slabel}.scopes entry is invalid"));
        };
        if !is_valid_scope(scope) || !seen_scopes.insert(scope) {
            return Err(format!(
                "catalog: {slabel}.scopes entry is invalid or duplicate"
            ));
        }
        scopes.push(scope.to_owned());
    }
    if state != ServiceState::Off && scopes.is_empty() {
        return Err(format!(
            "catalog: {slabel}.scopes must be non-empty while state is {state:?}"
        ));
    }

    let plan_note = parse_optional_note(map.get("planNote"), state, &format!("{slabel}.planNote"))?;
    let terms_note =
        parse_optional_note(map.get("termsNote"), state, &format!("{slabel}.termsNote"))?;
    let data_note = parse_optional_note(map.get("dataNote"), state, &format!("{slabel}.dataNote"))?;

    let Some(tools_arr) = map.get("tools").and_then(Value::as_array) else {
        return Err(format!("catalog: {slabel}.tools must be an array"));
    };
    let mut seen_tools = HashSet::new();
    let mut tools = Vec::with_capacity(tools_arr.len());
    for (idx, item) in tools_arr.iter().enumerate() {
        let tool = parse_tool(item, &format!("{slabel}.tools[{idx}]"))?;
        if !seen_tools.insert(tool.server_name.clone()) {
            return Err(format!(
                "catalog: {slabel} defines tool {} more than once",
                tool.server_name
            ));
        }
        tools.push(tool);
    }

    let service = Service {
        id: id.to_owned(),
        name,
        state,
        address,
        allowed_hosts,
        issuer: issuer_str.to_owned(),
        sign_in,
        scopes,
        plan_note,
        terms_note,
        data_note,
        tools,
    };

    if service_tool_chars(&service) >= MAX_SERVICE_TOOLS_CHARS {
        return Err(format!(
            "catalog: {slabel} tool definitions must stay under {MAX_SERVICE_TOOLS_CHARS} characters"
        ));
    }

    Ok(service)
}

impl Catalog {
    /// The compiled-in reviewed catalogue loaded from `packages/connection-catalog/src/catalog.json`.
    pub fn builtin() -> &'static Catalog {
        BUILTIN.get_or_init(|| {
            Catalog::from_json(BUILTIN_JSON).expect("compiled-in catalog.json must be valid")
        })
    }

    /// Parses and validates a catalogue JSON string, failing closed on any broken or unknown field.
    pub fn from_json(json: &str) -> Result<Self, String> {
        let value: Value =
            serde_json::from_str(json).map_err(|_| "catalog: invalid JSON".to_owned())?;
        Self::from_value(&value)
    }

    /// Validates a parsed JSON value into a typed `Catalog`, failing closed on any broken or unknown field.
    pub fn from_value(raw: &Value) -> Result<Self, String> {
        let Some(map) = raw.as_object() else {
            return Err("catalog: root must be an object".to_owned());
        };
        check_only_keys(map, ROOT_KEYS, "root")?;
        if map.get("version").and_then(Value::as_u64) != Some(CATALOG_VERSION) {
            return Err("catalog: unsupported version".to_owned());
        }
        let Some(services_arr) = map.get("services").and_then(Value::as_array) else {
            return Err("catalog: services must be a non-empty array".to_owned());
        };
        if services_arr.is_empty() {
            return Err("catalog: services must be a non-empty array".to_owned());
        }
        let mut seen_ids = HashSet::new();
        let mut services = Vec::with_capacity(services_arr.len());
        for (idx, item) in services_arr.iter().enumerate() {
            let service = parse_service(item, idx)?;
            if !seen_ids.insert(service.id.clone()) {
                return Err(format!("catalog: duplicate service id {}", service.id));
            }
            services.push(service);
        }
        Ok(Catalog {
            version: CATALOG_VERSION,
            services,
        })
    }

    /// Finds a service by exact id.
    pub fn service(&self, id: &str) -> Option<&Service> {
        self.services.iter().find(|s| s.id == id)
    }

    /// Finds a tool by exact service id and exact serverName.
    pub fn tool(&self, service_id: &str, tool_name: &str) -> Option<&Tool> {
        self.service(service_id)?
            .tools
            .iter()
            .find(|t| t.server_name == tool_name)
    }

    /// Returns `Read`, `Write`, or `Never` for `(service_id, tool_name)`.
    /// An unknown service, an unknown tool, a service in `Off`, or a tool with `enabled == false` always gives `Never`.
    pub fn class_of(&self, service_id: &str, tool_name: &str) -> ToolAccess {
        if service_id.is_empty() || tool_name.is_empty() {
            return ToolAccess::Never;
        }
        let Some(service) = self.service(service_id) else {
            return ToolAccess::Never;
        };
        if service.state == ServiceState::Off {
            return ToolAccess::Never;
        }
        let Some(tool) = service.tools.iter().find(|t| t.server_name == tool_name) else {
            return ToolAccess::Never;
        };
        if !tool.enabled {
            return ToolAccess::Never;
        }
        ToolAccess::from(tool.class)
    }
}

/// Convenience wrapper for `Catalog::builtin().class_of(service_id, tool_name)`.
pub fn class_of(service_id: &str, tool_name: &str) -> ToolAccess {
    Catalog::builtin().class_of(service_id, tool_name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CASES_JSON: &str =
        include_str!("../../../../../packages/connection-catalog/test/catalog.cases.json");

    fn parse_access(name: &str) -> ToolAccess {
        match name {
            "read" => ToolAccess::Read,
            "write" => ToolAccess::Write,
            "never" => ToolAccess::Never,
            other => panic!("unexpected access expectation {other}"),
        }
    }

    fn exposed_field_names(service: &Service) -> Vec<String> {
        let mut out = Vec::new();
        for tool in &service.tools {
            for rf in &tool.result_fields {
                out.push(rf.clone());
                for seg in rf.split('.') {
                    out.push(seg.to_owned());
                }
            }
            if let Some(Value::Array(fields)) = tool.fixed.get("fields") {
                for entry in fields {
                    if let Some(s) = entry.as_str() {
                        out.push(s.to_owned());
                        for seg in s.split('.') {
                            out.push(seg.to_owned());
                        }
                    }
                }
            }
        }
        out
    }

    fn collect_all_keys(value: &Value, out: &mut Vec<String>) {
        match value {
            Value::Array(arr) => {
                for item in arr {
                    collect_all_keys(item, out);
                }
            }
            Value::Object(map) => {
                for (k, v) in map {
                    out.push(k.clone());
                    collect_all_keys(v, out);
                }
            }
            _ => {}
        }
    }

    #[test]
    fn shared_cases_table_matches_typescript_on_every_row() {
        let table: Value = serde_json::from_str(CASES_JSON).expect("catalog.cases.json must parse");
        let valid = table["valid"].as_array().expect("valid rows");
        let invalid = table["invalid"].as_array().expect("invalid rows");
        assert!(valid.len() >= 4, "expected at least 4 valid cases");
        assert!(invalid.len() >= 20, "expected at least 20 broken cases");

        for row in valid {
            let name = row["name"].as_str().expect("row name");
            let res = Catalog::from_value(&row["catalog"]);
            assert!(res.is_ok(), "valid row {name} failed: {:?}", res.err());
        }

        for row in invalid {
            let name = row["name"].as_str().expect("row name");
            let res = Catalog::from_value(&row["catalog"]);
            assert!(res.is_err(), "broken row {name} was unexpectedly accepted");
        }

        for row in table["classOfBuiltin"].as_array().expect("classOfBuiltin") {
            let service = row[0].as_str().expect("service");
            let tool = row[1].as_str().expect("tool");
            let want = parse_access(row[2].as_str().expect("expected"));
            assert_eq!(class_of(service, tool), want, "{service}:{tool}");
        }

        let custom =
            Catalog::from_value(&table["classOfCustom"]["catalog"]).expect("custom catalog");
        for row in table["classOfCustom"]["cases"]
            .as_array()
            .expect("custom cases")
        {
            let service = row[0].as_str().expect("service");
            let tool = row[1].as_str().expect("tool");
            let want = parse_access(row[2].as_str().expect("expected"));
            assert_eq!(custom.class_of(service, tool), want, "{service}:{tool}");
        }
    }

    #[test]
    fn builtin_catalog_contents_and_size_budget() {
        let cat = Catalog::builtin();
        assert_eq!(cat.version, 1);
        assert!(serde_json::to_string(cat)
            .expect("catalog serializes")
            .contains("\"flowaccount\""));
        let ids: Vec<&str> = cat.services.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["flowaccount", "peak", "google"]);
        assert!(Catalog::from_json("{bad json").is_err());

        let fa = cat.service("flowaccount").expect("flowaccount");
        assert_eq!(fa.state, ServiceState::Trial);
        assert_eq!(fa.sign_in, SignInKind::Register);
        assert_eq!(
            fa.address.as_deref(),
            Some("https://mcp.flowaccount.com/mcp")
        );
        assert_eq!(fa.allowed_hosts, vec!["mcp.flowaccount.com"]);
        assert!(is_issuer_placeholder(&fa.issuer));
        assert_eq!(
            fa.scopes,
            vec!["openid", "profile", "flowaccount-api", "offline_access"]
        );
        assert_eq!(
            fa.plan_note.as_ref().map(|n| n.read_at.as_str()),
            Some("2026-12-27")
        );
        assert_eq!(
            fa.terms_note.as_ref().map(|n| n.read_at.as_str()),
            Some("2026-12-27")
        );
        assert_eq!(
            fa.data_note.as_ref().map(|n| n.read_at.as_str()),
            Some("2026-12-27")
        );
        assert_eq!(
            fa.tools
                .iter()
                .filter(|t| t.class == ToolClass::Read && t.enabled)
                .count(),
            10
        );
        assert_eq!(
            fa.tools
                .iter()
                .filter(|t| t.class == ToolClass::Write && !t.enabled)
                .map(|t| t.server_name.as_str())
                .collect::<Vec<_>>(),
            vec!["sales__create_quotation", "expense__create_expense"]
        );

        let table: Value = serde_json::from_str(CASES_JSON).expect("catalog.cases.json must parse");
        let expected_chars = table["flowaccountToolChars"]
            .as_u64()
            .expect("flowaccountToolChars") as usize;
        let total_chars = service_tool_chars(fa);
        assert_eq!(total_chars, expected_chars);
        assert!(total_chars < MAX_SERVICE_TOOLS_CHARS);
        println!(
            "FlowAccount model-visible tool definitions: {total_chars} characters (limit < {MAX_SERVICE_TOOLS_CHARS})"
        );

        let peak = cat.service("peak").expect("peak");
        assert_eq!(peak.state, ServiceState::Off);
        assert_eq!(peak.sign_in, SignInKind::Register);
        assert_eq!(
            peak.address.as_deref(),
            Some("https://mcp.peakaccount.com/mcp")
        );
        assert!(peak.tools.is_empty());

        let google = cat.service("google").expect("google");
        assert_eq!(google.state, ServiceState::Off);
        assert_eq!(google.sign_in, SignInKind::OwnClient);
        assert!(google.address.is_none());
        assert_eq!(
            google.scopes,
            vec!["https://www.googleapis.com/auth/drive.file"]
        );
        assert!(google.tools.is_empty());
    }

    #[test]
    fn no_secret_fields_and_no_forbidden_data_fields_in_builtin_catalog() {
        let raw: Value = serde_json::from_str(BUILTIN_JSON).expect("builtin json");
        let mut keys = Vec::new();
        collect_all_keys(&raw, &mut keys);
        assert!(keys.len() > 20);
        for key in &keys {
            assert!(
                !is_credential_field_name(key),
                "unexpected credential-like key {key}"
            );
        }

        let table: Value = serde_json::from_str(CASES_JSON).expect("cases json");
        let forbidden: HashSet<&str> = table["forbiddenDataFields"]
            .as_array()
            .expect("forbiddenDataFields")
            .iter()
            .map(|v| v.as_str().expect("string"))
            .collect();
        assert_eq!(forbidden.len(), 7);
        for service in &Catalog::builtin().services {
            for field in exposed_field_names(service) {
                assert!(
                    !forbidden.contains(field.as_str()),
                    "{} exposed forbidden field {field}",
                    service.id
                );
            }
        }
    }

    #[test]
    fn flowaccount_period_patterns_and_exact_size_boundary() {
        let cat = Catalog::builtin();
        let named = [
            "this_month",
            "last_month",
            "this_year",
            "last_year",
            "this_quarter",
            "last_quarter",
            "last_3_months",
        ];

        let doc_tool = cat
            .tool("flowaccount", "sales__list_tax_invoices")
            .expect("tax tool");
        let doc_re = Regex::new(
            doc_tool.input.properties["period"]
                .pattern
                .as_deref()
                .expect("pattern"),
        )
        .expect("valid regex");
        for ok in named
            .iter()
            .copied()
            .chain(["2026-12", "2026-12-27", "2026-12-01_2026-12-27"])
        {
            assert!(doc_re.is_match(ok), "doc ok {ok}");
        }
        for bad in [
            "year_to_date",
            "2026-01_2026-12",
            "2026-13",
            "2026-12-32",
            "2026-12-00",
            "๒๐๒๖-12",
            "",
        ] {
            assert!(!doc_re.is_match(bad), "doc bad {bad}");
        }

        let pnl_tool = cat
            .tool("flowaccount", "accounting__get_profit_loss")
            .expect("pnl tool");
        let pnl_re = Regex::new(
            pnl_tool.input.properties["period"]
                .pattern
                .as_deref()
                .expect("pattern"),
        )
        .expect("valid regex");
        for ok in named.iter().copied().chain(["2026-12"]) {
            assert!(pnl_re.is_match(ok), "pnl ok {ok}");
        }
        for bad in [
            "year_to_date",
            "2026-12-27",
            "2026-12-01_2026-12-27",
            "2026-01_2026-12",
            "2026-00",
            "๒๐๒๖-12",
        ] {
            assert!(!pnl_re.is_match(bad), "pnl bad {bad}");
        }

        for name in [
            "overview__get_income_vs_expense",
            "overview__get_sales_by_product",
        ] {
            let tool = cat.tool("flowaccount", name).expect("overview tool");
            let re = Regex::new(
                tool.input.properties["period"]
                    .pattern
                    .as_deref()
                    .expect("pattern"),
            )
            .expect("valid regex");
            for ok in named
                .iter()
                .copied()
                .chain(["year_to_date", "2026-12", "2026-01_2026-12"])
            {
                assert!(re.is_match(ok), "{name} ok {ok}");
            }
            for bad in [
                "2026-12-27",
                "2026-12-01_2026-12-27",
                "2026-13_2026-12",
                "๒๐๒๖-12",
                "",
            ] {
                assert!(!re.is_match(bad), "{name} bad {bad}");
            }
        }

        // Exact 7,999 (allowed) vs 8,000 (refused) model-visible character budget boundary.
        let make_tool_val = |idx: usize, desc_len: usize| -> Value {
            json!({
                "serverName": format!("t_{idx:02}"),
                "class": "read",
                "enabled": true,
                "description": "x".repeat(desc_len),
                "input": { "type": "object", "properties": {}, "additionalProperties": false },
                "fixed": {},
                "resultFields": ["id"],
                "card": {
                    "en": "Read sample item.",
                    "th": "อ่านรายการตัวอย่าง",
                    "ja": "サンプルを読み取ります。",
                    "ko": "샘플 항목을 읽어옵니다.",
                    "zh": "读取示例项目。"
                }
            })
        };
        let sample_tool = parse_tool(&make_tool_val(0, 1), "sample").expect("sample tool");
        let overhead = model_tool_json(&sample_tool).chars().count() - 1;

        let build_with_total = |target: usize| -> Value {
            let mut tools = Vec::new();
            let mut used = 0usize;
            let mut idx = 0usize;
            while target - used > overhead + MAX_DESCRIPTION_CHARS {
                tools.push(make_tool_val(idx, MAX_DESCRIPTION_CHARS));
                used += overhead + MAX_DESCRIPTION_CHARS;
                idx += 1;
            }
            let rem = target - used - overhead;
            assert!((1..=MAX_DESCRIPTION_CHARS).contains(&rem));
            tools.push(make_tool_val(idx, rem));
            json!({
                "version": 1,
                "services": [{
                    "id": "acme_exact",
                    "name": "Acme Exact",
                    "state": "trial",
                    "address": "https://mcp.acme.example/mcp",
                    "allowedHosts": ["mcp.acme.example"],
                    "issuer": "UNVERIFIED:acme_exact",
                    "signIn": "register",
                    "scopes": ["read"],
                    "planNote": { "text": "Plan.", "source": "https://acme.example/plan", "readAt": "2026-12-27" },
                    "termsNote": { "text": "Terms.", "source": "https://acme.example/terms", "readAt": "2026-12-27" },
                    "dataNote": { "text": "Data.", "source": "https://acme.example/data", "readAt": "2026-12-27" },
                    "tools": tools
                }]
            })
        };

        let ok = Catalog::from_value(&build_with_total(MAX_SERVICE_TOOLS_CHARS - 1))
            .expect("7999 allowed");
        assert_eq!(
            service_tool_chars(&ok.services[0]),
            MAX_SERVICE_TOOLS_CHARS - 1
        );
        assert!(Catalog::from_value(&build_with_total(MAX_SERVICE_TOOLS_CHARS)).is_err());

        // Helper boundary checks.
        assert!(is_valid_date("2024-02-29"));
        assert!(is_valid_date("2000-02-29"));
        assert!(!is_valid_date("2100-02-29"));
        assert!(!is_valid_date("2026-02-29"));
        assert!(is_valid_public_host("mcp.flowaccount.com"));
        assert!(!is_valid_public_host("0x7f.0.0.1"));
        assert!(!is_valid_public_host("0177.0.0.1"));
        assert!(!is_valid_public_host("box.home.arpa"));
        assert!(!has_thai_polite_particle("อ่านคะแนนสรุป"));
        assert!(has_thai_polite_particle("อ่านรายการคะ"));
        assert!(has_thai_polite_particle("อ่านรายการค่ะ"));
        assert!(has_thai_polite_particle("อ่านรายการครับ"));
        assert!(!has_english_shop_word("Read orders from Acme."));
        assert!(has_english_shop_word("Read shop orders."));
        assert!(has_english_shop_word("Read Shops summary."));
    }

    #[test]
    fn portable_regex_integer_literals_and_extreme_float_canonicalization_match_typescript() {
        let base_service = json!({
            "id": "acme_parity",
            "name": "Acme Parity",
            "state": "trial",
            "address": "https://mcp.acme.example/mcp",
            "allowedHosts": ["mcp.acme.example"],
            "issuer": "UNVERIFIED:acme_parity",
            "signIn": "register",
            "scopes": ["read"],
            "planNote": { "text": "Plan.", "source": "https://acme.example/plan", "readAt": "2026-12-27" },
            "termsNote": { "text": "Terms.", "source": "https://acme.example/terms", "readAt": "2026-12-27" },
            "dataNote": { "text": "Data.", "source": "https://acme.example/data", "readAt": "2026-12-27" },
            "tools": [{
                "serverName": "probe",
                "class": "read",
                "enabled": true,
                "description": "Probe tool.",
                "input": {
                    "type": "object",
                    "properties": {
                        "q": { "type": "string", "pattern": "^(?:[0-9]{4})$" },
                        "n": { "type": "integer", "minimum": 1, "maximum": 10 }
                    },
                    "required": [],
                    "additionalProperties": false
                },
                "fixed": {},
                "resultFields": ["id"],
                "card": { "en": "Read probe.", "th": "อ่านค่า", "ja": "読み取り", "ko": "읽기", "zh": "读取" }
            }]
        });

        let with_pattern = |pat: &str| {
            let mut svc = base_service.clone();
            svc["tools"][0]["input"]["properties"]["q"]["pattern"] = json!(pat);
            json!({ "version": 1, "services": [svc] }).to_string()
        };

        assert!(Catalog::from_json(&with_pattern("^(?:[0-9]{4}|foo|[\\]\\[]|[^^])$")).is_ok());
        for bad in [
            "^(?=foo)foo$",
            "^(?!bar)foo$",
            "^(?<=a)b$",
            "^(?<!a)b$",
            "^(a)\\1$",
            "^(?<x>a)\\k<x>$",
            "(?i)abc",
            "^\\d{4}$",
            "^[\\d]+$",
            "[^](?=foo)foo",
            "[](a)\\1",
            "[^]",
            "[]a]",
            "[[a]]",
            "[a&&b]",
            "[a--b]",
            "[a~~b]",
            "[abc",
            "^\\D+$",
            "^\\w+$",
            "^\\W+$",
            "^\\s+$",
            "^\\S+$",
            "\\bfoo\\b",
            "\\Bfoo",
            "\\Afoo\\z",
            "\\p{L}",
            "\\P{L}",
        ] {
            assert!(
                Catalog::from_json(&with_pattern(bad)).is_err(),
                "pattern {bad} must be rejected"
            );
        }

        let valid_json = json!({ "version": 1, "services": [base_service] }).to_string();
        assert!(Catalog::from_json(&valid_json).is_ok());
        assert!(Catalog::from_json(&valid_json.replace("\"minimum\":1", "\"minimum\":1.0")).is_err());
        assert!(Catalog::from_json(&valid_json.replace("\"minimum\":1", "\"minimum\":1e0")).is_err());
        assert!(Catalog::from_json(&valid_json.replace("\"minimum\":1", "\"minimum\":-0")).is_err());
        assert!(
            Catalog::from_json(&valid_json.replace("\"minimum\":1", "\"\\u006dinimum\":1.0"))
                .is_err()
        );
        assert!(Catalog::from_json(&valid_json.replace("\"maximum\":10", "\"maximum\":1e1")).is_err());
        assert!(Catalog::from_json(&valid_json.replace("\"version\":1", "\"version\":1.0")).is_err());

        // Extreme-float canonical JSON must match JS JSON.stringify byte-for-byte.
        let float_json = r#"{"version":1,"services":[{"id":"acme_parity","name":"Acme Parity","state":"trial","address":"https://mcp.acme.example/mcp","allowedHosts":["mcp.acme.example"],"issuer":"UNVERIFIED:acme_parity","signIn":"register","scopes":["read"],"planNote":{"text":"Plan.","source":"https://acme.example/plan","readAt":"2026-12-27"},"termsNote":{"text":"Terms.","source":"https://acme.example/terms","readAt":"2026-12-27"},"dataNote":{"text":"Data.","source":"https://acme.example/data","readAt":"2026-12-27"},"tools":[{"serverName":"probe","class":"read","enabled":true,"description":"Probe tool.","input":{"type":"object","properties":{"x":{"type":"number","enum":[1e-7,1e-6,1.25e-7,1e16,1e20,1e21,1.5e21,-1.7976931348623157e308,5e-324]}},"required":[],"additionalProperties":false},"fixed":{},"resultFields":["id"],"card":{"en":"Read probe.","th":"อ่านค่า","ja":"読み取り","ko":"읽기","zh":"读取"}}]}]}"#;
        let cat = Catalog::from_json(float_json).expect("extreme floats parse");
        let canonical = model_tool_json(&cat.services[0].tools[0]);
        assert!(
            canonical.contains(
                "\"enum\":[1e-7,0.000001,1.25e-7,10000000000000000,100000000000000000000,1e+21,1.5e+21,-1.7976931348623157e+308,5e-324]"
            ),
            "canonical JSON drifted: {canonical}"
        );
    }
}

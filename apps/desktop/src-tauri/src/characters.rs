//! Local storage for user-defined AI characters (`~/.manut/characters/<sha256_shop>.json`).
//!
//! Security invariants:
//! - Main window only (`main_window_only` in `lib.rs` commands).
//! - Workspace ID is hashed via SHA-256 for the filename, so arbitrary shop IDs never cause path traversal.
//! - Symlinks along `~/.manut` and `~/.manut/characters` are refused before reading or writing.
//! - Writes are atomic (temp file + sync + rename) with `0600` permissions on Unix.
//! - Free-text fields are passed through `mask::mask_secrets` before persisting, connector objects never accept
//!   secret-bearing keys, power modes are strictly `"ask"` or `"never"`, and each workspace caps at 20 characters.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

static CHARACTERS_LOCK: Mutex<()> = Mutex::new(());
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

pub const MAX_CHARACTERS_PER_WORKSPACE: usize = 20;
const MAX_CHARACTERS_FILE_BYTES: u64 = 512 * 1024;
const MAX_NAME_CHARS: usize = 48;
const MAX_ROLE_CHARS: usize = 96;
const MAX_SOUL_CHARS: usize = 1200;
const MAX_BOUNDARIES_CHARS: usize = 600;
const MAX_STARTERS: usize = 4;
const MAX_STARTER_CHARS: usize = 120;
const MAX_SKILLS: usize = 16;
const MAX_SKILL_CHARS: usize = 80;
const MAX_CONNECTORS: usize = 16;
const MAX_CONNECTOR_LABEL_CHARS: usize = 64;
const MAX_MODEL_CHARS: usize = 80;
const MAX_SENTENCE_CHARS: usize = 240;
const MAX_NEVER_POWERS: usize = 32;
const MAX_JOB_KIND_CHARS: usize = 32;

const ALLOWED_SWATCHES: &[&str] = &["peach", "sky", "mint", "lilac", "butter", "rose", "aqua"];
const ALLOWED_ACCESSORIES: &[&str] = &["none", "headset", "cap", "glasses", "beret", "coin", "flower", "bowtie"];
const ALLOWED_HEADS: &[&str] = &["manut", "mali", "ploy", "arm", "nok", "kit", "guest"];
const ALLOWED_TONES: &[&str] = &["friendly", "plain", "formal"];
const ALLOWED_LENGTHS: &[&str] = &["short", "normal", "detailed"];
const ALLOWED_CONNECTOR_KINDS: &[&str] = &["mcp", "vault", "channel", "folder"];
const ALLOWED_POWERS: &[&str] = &["ask", "never"];
const ALLOWED_WRITE_CAPABILITIES: &[&str] = &["reply_customers", "publish_posts", "send_books"];

fn valid_job_kind(kind: &str) -> bool {
    let bytes = kind.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_JOB_KIND_CHARS {
        return false;
    }
    if !bytes[0].is_ascii_lowercase() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterLook {
    pub colour: String,
    pub accessory: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plain: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterSoul {
    pub persona: String,
    pub tone: String,
    pub length: String,
    pub boundaries: String,
    #[serde(default)]
    pub starter_prompts: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CharacterConnectorRef {
    pub id: String,
    pub kind: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_only: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterPowers {
    pub external_writes: String,
    pub shell_commands: String,
    pub spend_money: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProfile {
    pub id: String,
    pub name: String,
    pub role: String,
    pub look: CharacterLook,
    pub soul: CharacterSoul,
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub connectors: Vec<CharacterConnectorRef>,
    pub powers: CharacterPowers,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub job_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sentence: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub never_powers: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset_id: Option<String>,
    pub updated_at: u64,
}

pub fn characters_dir(home: &Path) -> PathBuf {
    home.join(".manut").join("characters")
}

fn shop_file(home: &Path, shop: &str) -> Result<PathBuf, String> {
    if shop.trim().is_empty() || shop.len() > 256 {
        return Err("invalid_shop".into());
    }
    let mut hasher = Sha256::new();
    hasher.update(shop.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    Ok(characters_dir(home).join(format!("{hex}.json")))
}

fn ensure_safe_dir(home: &Path) -> Result<PathBuf, String> {
    let base = home.join(".manut");
    let dir = characters_dir(home);
    for path in [&base, &dir] {
        if path.is_symlink() {
            return Err(format!("{} is a link", path.display()));
        }
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create characters folder: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

pub fn valid_character_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("ch-") else {
        return false;
    };
    let bytes = rest.as_bytes();
    (2..=41).contains(&bytes.len())
        && (bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_')
}

fn valid_connector_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
}

fn clean_text(raw: &str, single_line: bool) -> String {
    let masked = crate::mask::mask_secrets(raw);
    let filtered: String = masked
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\t', " ")
        .chars()
        .filter(|c| !matches!(*c, '\u{0000}'..='\u{0009}' | '\u{000B}'..='\u{001F}' | '\u{007F}'..='\u{009F}' | '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}' | '\u{E0000}'..='\u{E007F}'))
        .collect();
    // Re-mask after stripping zero-width/control characters so a separator inside a key cannot reconstruct it unmasked.
    let normalized = if single_line {
        filtered.split_whitespace().collect::<Vec<_>>().join(" ")
    } else {
        filtered.trim().to_string()
    };
    crate::mask::mask_secrets(&normalized)
}

fn sanitize_profile(mut input: CharacterProfile) -> Result<CharacterProfile, String> {
    if !valid_character_id(&input.id) {
        return Err("invalid_id".into());
    }
    input.name = clean_text(&input.name, true);
    if input.name.is_empty() || input.name.chars().count() > MAX_NAME_CHARS {
        return Err("invalid_name".into());
    }
    input.role = clean_text(&input.role, true);
    if input.role.is_empty() || input.role.chars().count() > MAX_ROLE_CHARS {
        return Err("invalid_role".into());
    }
    if !ALLOWED_SWATCHES.contains(&input.look.colour.as_str())
        || !ALLOWED_ACCESSORIES.contains(&input.look.accessory.as_str())
    {
        return Err("invalid_look".into());
    }
    if let Some(ref head) = input.look.head {
        if !ALLOWED_HEADS.contains(&head.as_str()) {
            return Err("invalid_look".into());
        }
    }
    if !ALLOWED_TONES.contains(&input.soul.tone.as_str())
        || !ALLOWED_LENGTHS.contains(&input.soul.length.as_str())
    {
        return Err("invalid_soul".into());
    }
    input.soul.persona = clean_text(&input.soul.persona, false);
    if input.soul.persona.chars().count() > MAX_SOUL_CHARS {
        return Err("too_long".into());
    }
    input.soul.boundaries = clean_text(&input.soul.boundaries, false);
    if input.soul.boundaries.chars().count() > MAX_BOUNDARIES_CHARS {
        return Err("too_long".into());
    }
    if input.soul.starter_prompts.len() > MAX_STARTERS {
        return Err("too_many_items".into());
    }
    let mut starters = Vec::with_capacity(input.soul.starter_prompts.len());
    for s in input.soul.starter_prompts {
        let cleaned = clean_text(&s, true);
        if cleaned.chars().count() > MAX_STARTER_CHARS {
            return Err("too_long".into());
        }
        if !cleaned.is_empty() {
            starters.push(cleaned);
        }
    }
    input.soul.starter_prompts = starters;

    if input.skills.len() > MAX_SKILLS {
        return Err("too_many_items".into());
    }
    let mut skills = Vec::with_capacity(input.skills.len());
    let mut seen_skills = HashSet::new();
    for s in input.skills {
        let cleaned = clean_text(&s, true);
        if cleaned.chars().count() > MAX_SKILL_CHARS {
            return Err("too_long".into());
        }
        if !cleaned.is_empty() && seen_skills.insert(cleaned.to_lowercase()) {
            skills.push(cleaned);
        }
    }
    input.skills = skills;

    if input.connectors.len() > MAX_CONNECTORS {
        return Err("too_many_items".into());
    }
    let mut connectors = Vec::with_capacity(input.connectors.len());
    let mut seen_connectors = HashSet::new();
    for mut c in input.connectors {
        if !valid_connector_id(&c.id) || !ALLOWED_CONNECTOR_KINDS.contains(&c.kind.as_str()) {
            return Err("invalid_connector".into());
        }
        c.label = clean_text(&c.label, true);
        if c.label.is_empty() || c.label.chars().count() > MAX_CONNECTOR_LABEL_CHARS {
            return Err("invalid_connector".into());
        }
        if seen_connectors.insert((c.kind.clone(), c.id.clone())) {
            connectors.push(c);
        }
    }
    input.connectors = connectors;

    if !ALLOWED_POWERS.contains(&input.powers.external_writes.as_str())
        || !ALLOWED_POWERS.contains(&input.powers.shell_commands.as_str())
        || !ALLOWED_POWERS.contains(&input.powers.spend_money.as_str())
    {
        return Err("invalid_power".into());
    }

    if let Some(kind) = input.job_kind.take() {
        if !kind.is_empty() {
            if !valid_job_kind(&kind) {
                return Err("invalid_job_kind".into());
            }
            input.job_kind = Some(kind);
        }
    }

    if let Some(sentence) = input.sentence.take() {
        let cleaned = clean_text(&sentence, true);
        if cleaned.chars().count() > MAX_SENTENCE_CHARS {
            return Err("too_long".into());
        }
        if !cleaned.is_empty() {
            input.sentence = Some(cleaned);
        }
    }

    if let Some(raw_never) = input.never_powers.take() {
        if raw_never.len() > MAX_NEVER_POWERS {
            return Err("invalid_power".into());
        }
        if input.job_kind.is_none() {
            if !raw_never.is_empty() {
                return Err("invalid_power".into());
            }
            input.never_powers = Some(Vec::new());
        } else {
            let mut seen = HashSet::new();
            for cap in raw_never {
                if !ALLOWED_WRITE_CAPABILITIES.contains(&cap.as_str()) {
                    return Err("invalid_power".into());
                }
                seen.insert(cap);
            }
            let canonical: Vec<String> = ALLOWED_WRITE_CAPABILITIES
                .iter()
                .filter(|cap| seen.contains(**cap))
                .map(|cap| (*cap).to_string())
                .collect();
            input.never_powers = Some(canonical);
        }
    }

    if let Some(model) = input.model.take() {
        let cleaned = clean_text(&model, true);
        if cleaned.chars().count() > MAX_MODEL_CHARS {
            return Err("too_long".into());
        }
        if !cleaned.is_empty() {
            input.model = Some(cleaned);
        }
    }
    if let Some(preset) = input.preset_id.take() {
        let ok = !preset.is_empty()
            && preset.len() <= 32
            && preset.as_bytes()[0].is_ascii_lowercase()
            && preset
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
        if !ok {
            return Err("invalid_preset".into());
        }
        input.preset_id = Some(preset);
    }
    Ok(input)
}

fn write_atomic(path: &Path, items: &[CharacterProfile]) -> Result<(), String> {
    let dir = path.parent().ok_or_else(|| "invalid_path".to_string())?;
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(
        ".{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("characters"),
        std::process::id(),
        seq
    ));
    let body = serde_json::to_vec_pretty(items).map_err(|e| format!("could not encode characters: {e}"))?;
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp).map_err(|e| format!("could not write characters: {e}"))?;
        f.write_all(&body).map_err(|e| format!("could not write characters: {e}"))?;
        f.sync_all().map_err(|e| format!("could not sync characters: {e}"))?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("could not save characters: {e}")
    })
}

pub fn list(home: &Path, shop: &str) -> Result<Vec<CharacterProfile>, String> {
    let path = shop_file(home, shop)?;
    let base = home.join(".manut");
    let dir = characters_dir(home);
    if base.is_symlink() || dir.is_symlink() || path.is_symlink() {
        return Err("characters path is a link".into());
    }
    if !path.exists() {
        return Ok(Vec::new());
    }
    use std::io::Read;
    let file = std::fs::File::open(&path).map_err(|e| format!("could not read characters: {e}"))?;
    let mut bytes = Vec::new();
    file.take(MAX_CHARACTERS_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("could not read characters: {e}"))?;
    if bytes.len() as u64 > MAX_CHARACTERS_FILE_BYTES {
        return Err("characters file is too large".into());
    }
    let raw = String::from_utf8(bytes).map_err(|e| format!("could not decode characters: {e}"))?;
    let items: Vec<CharacterProfile> =
        serde_json::from_str(&raw).map_err(|e| format!("could not parse characters: {e}"))?;
    if items.len() > MAX_CHARACTERS_PER_WORKSPACE {
        return Err("character_limit_reached".into());
    }
    let mut seen = HashSet::with_capacity(items.len());
    let mut validated = Vec::with_capacity(items.len());
    for item in items {
        let clean = sanitize_profile(item)?;
        if !seen.insert(clean.id.clone()) {
            return Err("duplicate_character_id".into());
        }
        validated.push(clean);
    }
    Ok(validated)
}

pub fn save(home: &Path, shop: &str, profile: CharacterProfile) -> Result<Vec<CharacterProfile>, String> {
    let clean = sanitize_profile(profile)?;
    let _guard = CHARACTERS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    ensure_safe_dir(home)?;
    let path = shop_file(home, shop)?;
    if path.is_symlink() {
        return Err("characters file is a link".into());
    }
    let mut items = list(home, shop)?;
    if let Some(pos) = items.iter().position(|c| c.id == clean.id) {
        items[pos] = clean;
    } else {
        if items.len() >= MAX_CHARACTERS_PER_WORKSPACE {
            return Err("character_limit_reached".into());
        }
        items.push(clean);
    }
    write_atomic(&path, &items)?;
    Ok(items)
}

pub fn delete(home: &Path, shop: &str, id: &str) -> Result<Vec<CharacterProfile>, String> {
    if !valid_character_id(id) {
        return Err("invalid_id".into());
    }
    let _guard = CHARACTERS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    ensure_safe_dir(home)?;
    let path = shop_file(home, shop)?;
    if path.is_symlink() {
        return Err("characters file is a link".into());
    }
    let mut items = list(home, shop)?;
    items.retain(|c| c.id != id);
    write_atomic(&path, &items)?;
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("manut-chars-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample(id: &str) -> CharacterProfile {
        CharacterProfile {
            id: id.into(),
            name: "Mali".into(),
            role: "Sales closer".into(),
            look: CharacterLook {
                colour: "peach".into(),
                accessory: "headset".into(),
                head: Some("mali".into()),
                plain: None,
            },
            soul: CharacterSoul {
                persona: "Helpful and crisp.".into(),
                tone: "friendly".into(),
                length: "short".into(),
                boundaries: "Ask before sending.".into(),
                starter_prompts: vec!["Follow up leads".into()],
            },
            skills: vec!["Order intake".into(), "order intake".into()],
            connectors: vec![CharacterConnectorRef {
                id: "line-inbox".into(),
                kind: "channel".into(),
                label: "LINE inbox".into(),
                read_only: Some(true),
            }],
            powers: CharacterPowers {
                external_writes: "ask".into(),
                shell_commands: "never".into(),
                spend_money: "never".into(),
            },
            job_kind: None,
            sentence: None,
            never_powers: None,
            model: None,
            preset_id: Some("sales_closer".into()),
            updated_at: 1_700_000_000_000,
        }
    }

    #[test]
    fn saves_lists_masks_and_deletes_character() {
        let home = temp_home("roundtrip");
        let mut p = sample("ch-mali-1234");
        let fake_key = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
        p.soul.persona = format!("Use key {fake_key}");

        let saved = save(&home, "shop-a", p).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].skills, vec!["Order intake"]);
        assert!(!saved[0].soul.persona.contains("abcdefghijklmnopqrstuvwxyz0123456789"));

        let listed = list(&home, "shop-a").unwrap();
        assert_eq!(listed.len(), 1);
        assert!(list(&home, "shop-b").unwrap().is_empty());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let path = shop_file(&home, "shop-a").unwrap();
            let mode = std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        let after = delete(&home, "shop-a", "ch-mali-1234").unwrap();
        assert!(after.is_empty());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn rejects_invalid_powers_and_enforces_workspace_cap() {
        let home = temp_home("caps");
        let mut bad = sample("ch-bad-1");
        bad.powers.external_writes = "auto".into();
        assert_eq!(save(&home, "shop-cap", bad).unwrap_err(), "invalid_power");

        for i in 0..MAX_CHARACTERS_PER_WORKSPACE {
            save(&home, "shop-cap", sample(&format!("ch-role-{i:02}"))).unwrap();
        }
        assert_eq!(
            save(&home, "shop-cap", sample("ch-role-overflow")).unwrap_err(),
            "character_limit_reached"
        );
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn rejects_unknown_connector_fields_over_ipc() {
        let fake_pat = format!("{}{}", "ghp_", "secret");
        let json = serde_json::json!({
            "id": "github",
            "kind": "mcp",
            "label": "GitHub",
            "token": fake_pat
        });
        assert!(serde_json::from_value::<CharacterConnectorRef>(json).is_err());
    }

    #[test]
    fn corrupt_json_fails_closed_without_overwriting() {
        let home = temp_home("corrupt");
        ensure_safe_dir(&home).unwrap();
        let path = shop_file(&home, "shop-corrupt").unwrap();
        let corrupt = "{not valid json";
        std::fs::write(&path, corrupt).unwrap();

        assert!(save(&home, "shop-corrupt", sample("ch-new-1")).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), corrupt);

        assert!(delete(&home, "shop-corrupt", "ch-new-1").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), corrupt);

        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn masks_secret_split_with_zero_width_space() {
        let home = temp_home("zwsp");
        let mut p = sample("ch-zwsp-1");
        let split_key = ["sk", "ant", "api03", "abcdef\u{200b}ghijklmnopqrstuvwxyz0123456789"].join("-");
        p.soul.persona = format!("Key {split_key}");
        let saved = save(&home, "shop-zwsp", p).unwrap();
        assert!(!saved[0].soul.persona.contains("abcdefghijklmnopqrstuvwxyz0123456789"));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn list_rejects_oversized_and_invalid_disk_files_without_rewriting() {
        let home = temp_home("bounds");
        ensure_safe_dir(&home).unwrap();

        let big_path = shop_file(&home, "shop-big").unwrap();
        let big = vec![b' '; (MAX_CHARACTERS_FILE_BYTES + 1) as usize];
        std::fs::write(&big_path, &big).unwrap();
        assert_eq!(list(&home, "shop-big").unwrap_err(), "characters file is too large");
        assert_eq!(std::fs::metadata(&big_path).unwrap().len(), MAX_CHARACTERS_FILE_BYTES + 1);

        let bad_path = shop_file(&home, "shop-bad").unwrap();
        let mut bad = sample("ch-bad-disk");
        bad.powers.external_writes = "auto".into();
        let bad_json = serde_json::to_string(&vec![bad]).unwrap();
        std::fs::write(&bad_path, &bad_json).unwrap();
        assert_eq!(list(&home, "shop-bad").unwrap_err(), "invalid_power");
        assert_eq!(std::fs::read_to_string(&bad_path).unwrap(), bad_json);

        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn preserves_working_member_fields_and_rejects_invalid_job_kind_or_never_powers() {
        let home = temp_home("working-member-386b");
        let mut p = sample("ch-mali-work");
        p.job_kind = Some("reply".into());
        let fake_key = ["sk", "ant", "api03", "abcdefghijklmnopqrstuvwxyz0123456789"].join("-");
        p.sentence = Some(format!("Draft LINE replies with key {fake_key}"));
        p.never_powers = Some(vec!["reply_customers".into()]);
        p.look.head = Some("mali".into());

        let saved = save(&home, "shop-work", p).unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].job_kind.as_deref(), Some("reply"));
        assert_eq!(saved[0].never_powers.as_deref(), Some(&["reply_customers".to_string()][..]));
        assert_eq!(saved[0].look.head.as_deref(), Some("mali"));
        assert!(saved[0].sentence.as_deref().unwrap().starts_with("Draft LINE replies"));
        assert!(!saved[0].sentence.as_deref().unwrap().contains("abcdefghijklmnopqrstuvwxyz0123456789"));

        let listed = list(&home, "shop-work").unwrap();
        assert_eq!(listed[0], saved[0]);

        let mut bad_job = sample("ch-bad-job");
        bad_job.job_kind = Some("Invalid Kind!".into());
        assert_eq!(save(&home, "shop-work", bad_job).unwrap_err(), "invalid_job_kind");

        let mut long_job = sample("ch-long-job");
        long_job.job_kind = Some("a".repeat(MAX_JOB_KIND_CHARS + 1));
        assert_eq!(save(&home, "shop-work", long_job).unwrap_err(), "invalid_job_kind");

        let mut bad_never = sample("ch-bad-never");
        bad_never.job_kind = Some("reply".into());
        bad_never.never_powers = Some(vec!["send_money".into()]);
        assert_eq!(save(&home, "shop-work", bad_never).unwrap_err(), "invalid_power");

        let mut talk_only_never = sample("ch-talk-never");
        talk_only_never.job_kind = None;
        talk_only_never.never_powers = Some(vec!["reply_customers".into()]);
        assert_eq!(save(&home, "shop-work", talk_only_never).unwrap_err(), "invalid_power");

        let mut too_many_never = sample("ch-too-many-never");
        too_many_never.job_kind = Some("reply".into());
        too_many_never.never_powers = Some(vec!["reply_customers".into(); MAX_NEVER_POWERS + 1]);
        assert_eq!(save(&home, "shop-work", too_many_never).unwrap_err(), "invalid_power");

        let mut dup_never = sample("ch-dup-never");
        dup_never.job_kind = Some("reply".into());
        dup_never.never_powers = Some(vec![
            "publish_posts".into(),
            "reply_customers".into(),
            "publish_posts".into(),
        ]);
        let saved_dup = save(&home, "shop-work", dup_never).unwrap();
        let deduped = saved_dup.iter().find(|c| c.id == "ch-dup-never").unwrap();
        assert_eq!(
            deduped.never_powers.as_deref(),
            Some(&["reply_customers".to_string(), "publish_posts".to_string()][..])
        );

        let mut bad_head = sample("ch-bad-head");
        bad_head.look.head = Some("evil".into());
        assert_eq!(save(&home, "shop-work", bad_head).unwrap_err(), "invalid_look");

        let mut long_sent = sample("ch-long-sent");
        long_sent.sentence = Some("a".repeat(MAX_SENTENCE_CHARS + 1));
        assert_eq!(save(&home, "shop-work", long_sent).unwrap_err(), "too_long");

        let _ = std::fs::remove_dir_all(&home);
    }
}

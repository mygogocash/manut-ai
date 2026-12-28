//! Unit tests for Gemini `"not_sure"` vs `"free"` vs `"paid"` key tiers and Unix ELOOP symlink refusal.
use super::catalog::{Catalog, ModelLevel};
use super::limits::{KeyMeter, ReserveDeny, SettleOutcome, DEFAULT_PAID_DAILY_CAP_SATANG};
use super::store::{
    connection_tier, consents_path, find_connection, read_consents_store, read_store, seal_key, store_path,
    upsert_connection_with_untested, ConnectionRecord, KeyStore, KeyTier, LimitConfig, LimitMode, TryoutSummary,
};
use super::{clear_with, connections_with, save_box_at_with, save_connection_with, set_limit_with, usage_with, SaveBoxResult};
use serde::Deserialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use zeroize::Zeroizing;

const GEMINI_AQ: &str = concat!("AQ.", "Ab8RN6", "TestSample", "0000000000000000");

static TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

fn temp_home(tag: &str) -> PathBuf {
    let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let p = std::env::temp_dir().join(format!("manut-own-key-tier-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&p);
    std::fs::create_dir_all(&p).unwrap();
    p
}

#[derive(Default)]
struct MemKeyStore {
    items: Mutex<HashMap<String, String>>,
}

impl MemKeyStore {
    fn with(entries: &[(&str, &str)]) -> Self {
        let mut m = HashMap::new();
        for (k, v) in entries {
            m.insert((*k).to_owned(), (*v).to_owned());
        }
        Self { items: Mutex::new(m) }
    }
}

impl KeyStore for MemKeyStore {
    fn kept(&self, account: &str) -> Result<bool, String> {
        Ok(self.items.lock().unwrap().contains_key(account))
    }

    fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
        Ok(self.items.lock().unwrap().get(account).map(|v| Zeroizing::new(v.clone())))
    }

    fn write(&self, account: &str, value: &str) -> Result<(), String> {
        self.items.lock().unwrap().insert(account.to_owned(), value.to_owned());
        Ok(())
    }

    fn clear(&self, account: &str) -> Result<(), String> {
        self.items.lock().unwrap().remove(account);
        Ok(())
    }
}

fn serve_ok_json(body: &str) -> (String, std::thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let payload = body.to_owned();
    let handle = std::thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let mut buf = [0u8; 2048];
            let _ = stream.read(&mut buf);
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                payload.len(),
                payload
            );
            let _ = stream.write_all(resp.as_bytes());
        }
    });
    (origin, handle)
}

#[test]
fn gemini_not_sure_tier_round_trips_keeps_daily_cap_and_preserves_legacy_free_entries() {
    let cat = Catalog::builtin();
    let home = temp_home("not-sure");
    let keys = MemKeyStore::default();
    let meter = KeyMeter::new();
    let now: u64 = 1_766_800_000_000;

    // 1. Save Gemini with `KeyTier::NotSure`: round-trips distinctly from `Free` and `Paid` while staying v1-compatible.
    let (origin_ns, h_ns) = serve_ok_json(r#"{"models":[]}"#);
    let saved_ns = save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "gemini",
        GEMINI_AQ,
        KeyTier::NotSure,
        Some("Words go to Google Gemini."),
        Some(&format!("{origin_ns}/v1beta/models")),
    )
    .unwrap();
    let _ = h_ns.join();
    assert_eq!(saved_ns, SaveBoxResult { kept: true, test: "ok".into(), untested: false });

    let conn_ns = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    let tier_ns = connection_tier(&home, &conn_ns).unwrap();
    assert_eq!(tier_ns, KeyTier::NotSure);
    assert!(!conn_ns.free_tier);
    assert!(tier_ns.needs_free_privacy_guard());
    assert!(!tier_ns.is_explicit_free());

    let views_ns = connections_with(&home, cat, &keys).unwrap();
    assert_eq!(views_ns[0].key_tier, KeyTier::NotSure);
    assert!(!views_ns[0].free_tier);
    let view_json = serde_json::to_string(&views_ns[0]).unwrap();
    assert!(view_json.contains("\"keyTier\":\"not_sure\""));

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct StrictV1Conn {
        #[allow(dead_code)]
        id: String,
        #[allow(dead_code)]
        provider: String,
        #[allow(dead_code)]
        label: String,
        free_tier: bool,
        #[allow(dead_code)]
        added_at: String,
        #[allow(dead_code)]
        limit: LimitConfig,
        #[allow(dead_code)]
        tryout: Option<TryoutSummary>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct StrictV1File {
        version: u32,
        connections: Vec<StrictV1Conn>,
    }
    let parsed_v1: StrictV1File = serde_json::from_str(&std::fs::read_to_string(store_path(&home)).unwrap())
        .expect("ai-connections.json with not_sure tier must remain strictly v1-compatible");
    assert_eq!(parsed_v1.version, 1);
    assert!(!parsed_v1.connections[0].free_tier);

    // 2. Under FollowKey, `not_sure` enforces Manut's 50 baht (5,000 satang) daily cap.
    let usage_ns = usage_with(&home, cat, &keys, &meter, false, now).unwrap();
    assert_eq!(usage_ns[0].key_tier, KeyTier::NotSure);
    assert!(!usage_ns[0].free_tier);
    assert_eq!(usage_ns[0].effective_daily_cap_satang, Some(DEFAULT_PAID_DAILY_CAP_SATANG));
    assert_eq!(usage_ns[0].effective_daily_messages, None);

    let g1 = meter
        .reserve(&home, &conn_ns, false, "chat-ns", DEFAULT_PAID_DAILY_CAP_SATANG * 1_000, now)
        .expect("first call within 5,000 satang daily cap succeeds");
    meter.settle(
        &home,
        &conn_ns,
        false,
        g1.hold_id,
        SettleOutcome::Exact {
            input_tokens: 100,
            output_tokens: 100,
            millisatang: DEFAULT_PAID_DAILY_CAP_SATANG * 1_000,
        },
        now,
    );
    assert_eq!(
        meter.reserve(&home, &conn_ns, false, "chat-ns", 1_000, now),
        Err(ReserveDeny::CapReached),
        "not_sure Gemini key under FollowKey must stop once Manut's 50 baht daily cap is reached"
    );

    // Custom satang cap is accepted for `not_sure`, while message-only cap is rejected.
    assert!(set_limit_with(
        &home,
        cat,
        &keys,
        "gemini",
        LimitConfig { mode: LimitMode::Custom, daily_satang: None, monthly_satang: None, daily_messages: Some(10) },
    )
    .is_err());
    set_limit_with(
        &home,
        cat,
        &keys,
        "gemini",
        LimitConfig { mode: LimitMode::Custom, daily_satang: Some(2_000), monthly_satang: None, daily_messages: None },
    )
    .unwrap();

    // Legacy key re-save without tier override preserves `KeyTier::NotSure`.
    save_connection_with(&home, cat, &keys, "gemini", "gemini", None, None, None, Some(GEMINI_AQ)).unwrap();
    let after_resave = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert_eq!(connection_tier(&home, &after_resave).unwrap(), KeyTier::NotSure);

    // 3. Explicit `Free` has no baht cap under FollowKey, keeps privacy guards, and resets satang custom cap.
    let (origin_free, h_free) = serve_ok_json(r#"{"models":[]}"#);
    save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "gemini",
        GEMINI_AQ,
        KeyTier::Free,
        None,
        Some(&format!("{origin_free}/v1beta/models")),
    )
    .unwrap();
    let _ = h_free.join();
    let conn_free = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    let tier_free = connection_tier(&home, &conn_free).unwrap();
    assert_eq!(tier_free, KeyTier::Free);
    assert!(conn_free.free_tier);
    assert!(tier_free.needs_free_privacy_guard());
    assert!(tier_free.is_explicit_free());
    assert_eq!(conn_free.limit, LimitConfig::default());

    let usage_free = usage_with(&home, cat, &keys, &meter, false, now).unwrap();
    assert_eq!(usage_free[0].key_tier, KeyTier::Free);
    assert!(usage_free[0].free_tier);
    assert_eq!(usage_free[0].effective_daily_cap_satang, None);
    let g_free = meter
        .reserve(&home, &conn_free, false, "chat-free", 9_000_000, now)
        .expect("explicit free Gemini key has no baht cap under FollowKey");
    meter.settle(&home, &conn_free, false, g_free.hold_id, SettleOutcome::ReleasedFailed, now);

    // Free with custom message cap -> NotSure resets Custom cap back to FollowKey (50 baht daily cap).
    set_limit_with(
        &home,
        cat,
        &keys,
        "gemini",
        LimitConfig { mode: LimitMode::Custom, daily_satang: None, monthly_satang: None, daily_messages: Some(15) },
    )
    .unwrap();
    let (origin_ns2, h_ns2) = serve_ok_json(r#"{"models":[]}"#);
    save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "gemini",
        GEMINI_AQ,
        KeyTier::NotSure,
        None,
        Some(&format!("{origin_ns2}/v1beta/models")),
    )
    .unwrap();
    let _ = h_ns2.join();
    let conn_ns2 = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert_eq!(connection_tier(&home, &conn_ns2).unwrap(), KeyTier::NotSure);
    assert_eq!(conn_ns2.limit, LimitConfig::default(), "Free->NotSure must reset message-only cap to FollowKey");

    // 4. Clearing a `not_sure` connection removes its tier metadata so a later `Paid` save does not inherit `NotSure`.
    clear_with(&home, cat, &keys, "gemini").unwrap();
    let (origin_paid, h_paid) = serve_ok_json(r#"{"models":[]}"#);
    save_box_at_with(
        &home,
        cat,
        &keys,
        &meter,
        "gemini",
        GEMINI_AQ,
        KeyTier::Paid,
        None,
        Some(&format!("{origin_paid}/v1beta/models")),
    )
    .unwrap();
    let _ = h_paid.join();
    let conn_paid = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    let tier_paid = connection_tier(&home, &conn_paid).unwrap();
    assert_eq!(tier_paid, KeyTier::Paid);
    assert!(!tier_paid.needs_free_privacy_guard());

    // 5. Backward compatibility: legacy on-disk v1 `ai-connections.json` with `freeTier: true` and no `tiers` metadata
    // still hydrates as explicit `KeyTier::Free` with privacy guards on and no baht cap.
    let legacy_home = temp_home("legacy-free");
    std::fs::create_dir_all(legacy_home.join(".manut")).unwrap();
    std::fs::write(
        store_path(&legacy_home),
        r#"{"version":1,"connections":[{"id":"gemini","provider":"gemini","label":"Google Gemini","freeTier":true,"addedAt":"2026-12-27T00:00:00Z","limit":{"mode":"follow_key"},"tryout":null}]}"#,
    )
    .unwrap();
    let legacy_keys = MemKeyStore::with(&[("gemini", seal_key("gemini", GEMINI_AQ).as_str())]);
    let legacy_conn = find_connection(&legacy_home, cat, &legacy_keys, "gemini").unwrap().unwrap();
    let legacy_tier = connection_tier(&legacy_home, &legacy_conn).unwrap();
    assert_eq!(legacy_tier, KeyTier::Free);
    assert!(legacy_conn.free_tier);
    assert!(legacy_tier.needs_free_privacy_guard());
    assert!(legacy_tier.is_explicit_free());
    let legacy_usage = usage_with(&legacy_home, cat, &legacy_keys, &KeyMeter::new(), false, now).unwrap();
    assert_eq!(legacy_usage[0].key_tier, KeyTier::Free);
    assert_eq!(legacy_usage[0].effective_daily_cap_satang, None);

    // 6. Unix symlink-loop refusal remains active on `read_consents_store` under `#[cfg(unix)]`.
    #[cfg(unix)]
    {
        let sym_home = temp_home("consents-symlink");
        std::fs::create_dir_all(sym_home.join(".manut")).unwrap();
        let outside = sym_home.join("outside.json");
        std::fs::write(&outside, "{}").unwrap();
        std::os::unix::fs::symlink(&outside, consents_path(&sym_home)).unwrap();
        assert_eq!(read_consents_store(&sym_home), Err("store path refused".into()));
        let _ = std::fs::remove_dir_all(&sym_home);
    }

    let _ = std::fs::remove_dir_all(&home);
    let _ = std::fs::remove_dir_all(&legacy_home);
}

#[test]
fn corrupt_tier_value_in_consents_store_fails_closed() {
    let home = temp_home("corrupt-tier");
    std::fs::create_dir_all(home.join(".manut")).unwrap();
    std::fs::write(
        consents_path(&home),
        r#"{"version":1,"consents":[],"untestedIds":[],"tiers":[{"id":"gemini","tier":"unknown_plan"}]}"#,
    )
    .unwrap();
    assert_eq!(read_consents_store(&home), Err("store_corrupt".into()));
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn tier_mark_is_persisted_before_keychain_and_connection_and_rolls_back_on_failure() {
    struct ObservingKeyStore {
        home: PathBuf,
        inner: MemKeyStore,
        fail_writes: bool,
        observed_tier_before_conn: Mutex<Option<(Option<KeyTier>, bool)>>,
    }

    impl KeyStore for ObservingKeyStore {
        fn kept(&self, account: &str) -> Result<bool, String> {
            self.inner.kept(account)
        }

        fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
            self.inner.read(account)
        }

        fn write(&self, account: &str, value: &str) -> Result<(), String> {
            let tier_on_disk = read_consents_store(&self.home)
                .unwrap()
                .and_then(|m| m.tiers.into_iter().find(|t| t.id == account).map(|t| t.tier));
            let conn_present = read_store(&self.home)
                .unwrap()
                .is_some_and(|f| f.connections.iter().any(|c| c.id == account));
            *self.observed_tier_before_conn.lock().unwrap() = Some((tier_on_disk, conn_present));
            if self.fail_writes {
                return Err("keychain".into());
            }
            self.inner.write(account, value)
        }

        fn clear(&self, account: &str) -> Result<(), String> {
            self.inner.clear(account)
        }
    }

    let cat = Catalog::builtin();

    // 1. New `NotSure` save persists `tiers` in `ai-consents.json` BEFORE keychain write and `ai-connections.json`.
    let home = temp_home("tier-before-conn");
    let keys = ObservingKeyStore {
        home: home.clone(),
        inner: MemKeyStore::default(),
        fail_writes: false,
        observed_tier_before_conn: Mutex::new(None),
    };
    upsert_connection_with_untested(
        &home,
        cat,
        &keys,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::NotSure),
        None,
        Some(false),
        Some(GEMINI_AQ),
    )
    .unwrap();
    assert_eq!(
        *keys.observed_tier_before_conn.lock().unwrap(),
        Some((Some(KeyTier::NotSure), false)),
        "not_sure tier mark must be durable in ai-consents.json before writing keychain and ai-connections.json"
    );
    let saved = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert_eq!(connection_tier(&home, &saved).unwrap(), KeyTier::NotSure);

    // 2. Replacing `NotSure` -> `Free` keeps `NotSure` in `ai-consents.json` until AFTER `ai-connections.json` writes
    // `freeTier: true`, then removes the companion mark in phase 2.
    upsert_connection_with_untested(
        &home,
        cat,
        &keys,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::Free),
        None,
        Some(false),
        Some(GEMINI_AQ),
    )
    .unwrap();
    assert_eq!(
        *keys.observed_tier_before_conn.lock().unwrap(),
        Some((Some(KeyTier::NotSure), true)),
        "replacing not_sure with free must retain not_sure in ai-consents.json until after ai-connections.json writes"
    );
    let after_free = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert_eq!(connection_tier(&home, &after_free).unwrap(), KeyTier::Free);
    assert!(after_free.free_tier);
    assert!(
        read_consents_store(&home)
            .unwrap()
            .is_none_or(|m| m.tiers.iter().all(|t| t.id != "gemini")),
        "companion not_sure entry must be cleared once ai-connections.json records freeTier: true"
    );

    // 3. When `ai-consents.json` cannot be written, save fails before touching keychain or `ai-connections.json`.
    let fail_consents_home = temp_home("tier-consents-fail");
    std::fs::create_dir_all(consents_path(&fail_consents_home)).unwrap();
    let fail_consents_keys = MemKeyStore::default();
    let err = upsert_connection_with_untested(
        &fail_consents_home,
        cat,
        &fail_consents_keys,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::NotSure),
        None,
        Some(false),
        Some(GEMINI_AQ),
    )
    .unwrap_err();
    assert_eq!(err, "store path refused");
    assert!(!fail_consents_keys.kept("gemini").unwrap(), "keychain must not be written when consents save fails");
    assert!(
        read_store(&fail_consents_home).unwrap().is_none(),
        "ai-connections.json must not be written when consents save fails"
    );

    // 4. When keychain write fails after persisting `NotSure`, companion consents metadata rolls back cleanly.
    let fail_key_home = temp_home("tier-keychain-fail");
    let fail_key_store = ObservingKeyStore {
        home: fail_key_home.clone(),
        inner: MemKeyStore::default(),
        fail_writes: true,
        observed_tier_before_conn: Mutex::new(None),
    };
    let key_err = upsert_connection_with_untested(
        &fail_key_home,
        cat,
        &fail_key_store,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::NotSure),
        None,
        Some(false),
        Some(GEMINI_AQ),
    )
    .unwrap_err();
    assert_eq!(key_err, "keychain");
    assert_eq!(
        *fail_key_store.observed_tier_before_conn.lock().unwrap(),
        Some((Some(KeyTier::NotSure), false))
    );
    assert!(
        read_consents_store(&fail_key_home).unwrap().is_none(),
        "newly created ai-consents.json must roll back when keychain write fails"
    );
    assert!(read_store(&fail_key_home).unwrap().is_none());

    // 5. When `ai-connections.json` write fails after persisting `NotSure` and keychain, both roll back cleanly.
    struct SabotageStoreKeyStore {
        home: PathBuf,
        inner: MemKeyStore,
    }

    impl KeyStore for SabotageStoreKeyStore {
        fn kept(&self, account: &str) -> Result<bool, String> {
            self.inner.kept(account)
        }

        fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
            self.inner.read(account)
        }

        fn write(&self, account: &str, value: &str) -> Result<(), String> {
            self.inner.write(account, value)?;
            // Block the subsequent `write_store` call so rollback of both keychain and `ai-consents.json` runs.
            let _ = std::fs::create_dir_all(store_path(&self.home));
            Ok(())
        }

        fn clear(&self, account: &str) -> Result<(), String> {
            self.inner.clear(account)
        }
    }

    let fail_store_home = temp_home("tier-store-fail");
    let fail_store_keys = SabotageStoreKeyStore {
        home: fail_store_home.clone(),
        inner: MemKeyStore::default(),
    };
    let store_err = upsert_connection_with_untested(
        &fail_store_home,
        cat,
        &fail_store_keys,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::NotSure),
        None,
        Some(false),
        Some(GEMINI_AQ),
    )
    .unwrap_err();
    assert_eq!(store_err, "store path refused");
    assert!(
        !fail_store_keys.kept("gemini").unwrap(),
        "keychain item must roll back when ai-connections.json write fails"
    );
    assert!(
        read_consents_store(&fail_store_home).unwrap().is_none(),
        "ai-consents.json must roll back when ai-connections.json write fails"
    );

    let _ = std::fs::remove_dir_all(&home);
    let _ = std::fs::remove_dir_all(&fail_consents_home);
    let _ = std::fs::remove_dir_all(&fail_key_home);
    let _ = std::fs::remove_dir_all(&fail_store_home);
}

#[test]
fn not_sure_relaxing_transitions_preserve_not_sure_before_store_write_and_on_failure() {
    #[derive(Clone, Copy)]
    enum Fault {
        None,
        FailKeychain,
        SabotageStore,
    }

    struct FaultKeyStore {
        home: PathBuf,
        inner: MemKeyStore,
        fault: Mutex<Fault>,
        observed_tier: Mutex<Option<Option<KeyTier>>>,
    }

    impl KeyStore for FaultKeyStore {
        fn kept(&self, account: &str) -> Result<bool, String> {
            self.inner.kept(account)
        }

        fn read(&self, account: &str) -> Result<Option<Zeroizing<String>>, String> {
            self.inner.read(account)
        }

        fn write(&self, account: &str, value: &str) -> Result<(), String> {
            let tier_on_disk = read_consents_store(&self.home)
                .unwrap()
                .and_then(|m| m.tiers.into_iter().find(|t| t.id == account).map(|t| t.tier));
            *self.observed_tier.lock().unwrap() = Some(tier_on_disk);
            match *self.fault.lock().unwrap() {
                Fault::None => self.inner.write(account, value),
                Fault::FailKeychain => Err("keychain".into()),
                Fault::SabotageStore => {
                    self.inner.write(account, value)?;
                    let _ = std::fs::remove_file(store_path(&self.home));
                    let _ = std::fs::create_dir_all(store_path(&self.home));
                    Ok(())
                }
            }
        }

        fn clear(&self, account: &str) -> Result<(), String> {
            self.inner.clear(account)
        }
    }

    let cat = Catalog::builtin();
    let other_aq = concat!("AQ.", "Ab8RN6", "SecondKey", "0000000000000000");

    // 1. Keychain failures during `NotSure -> Paid`, `NotSure -> Free`, and `NotSure -> NotSure` never remove `NotSure`.
    let home = temp_home("relax-keychain-fail");
    let keys = FaultKeyStore {
        home: home.clone(),
        inner: MemKeyStore::default(),
        fault: Mutex::new(Fault::None),
        observed_tier: Mutex::new(None),
    };
    upsert_connection_with_untested(
        &home,
        cat,
        &keys,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::NotSure),
        None,
        Some(false),
        Some(GEMINI_AQ),
    )
    .unwrap();

    *keys.fault.lock().unwrap() = Fault::FailKeychain;
    for target_tier in [KeyTier::Paid, KeyTier::Free, KeyTier::NotSure] {
        let err = upsert_connection_with_untested(
            &home,
            cat,
            &keys,
            "gemini",
            "gemini",
            None,
            Some(target_tier),
            None,
            Some(false),
            Some(other_aq),
        )
        .unwrap_err();
        assert_eq!(err, "keychain");
        assert_eq!(
            *keys.observed_tier.lock().unwrap(),
            Some(Some(KeyTier::NotSure)),
            "ai-consents.json must still keep not_sure prior to store write for target {target_tier:?}"
        );
        let conn = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
        assert_eq!(connection_tier(&home, &conn).unwrap(), KeyTier::NotSure);
        assert_eq!(keys.read("gemini").unwrap().as_deref().map(String::as_str), Some(seal_key("gemini", GEMINI_AQ).as_str()));
    }

    // Successful `NotSure -> Paid` still holds `NotSure` during `keys.write`, then removes it after `write_store`.
    *keys.fault.lock().unwrap() = Fault::None;
    upsert_connection_with_untested(
        &home,
        cat,
        &keys,
        "gemini",
        "gemini",
        None,
        Some(KeyTier::Paid),
        None,
        Some(false),
        Some(other_aq),
    )
    .unwrap();
    assert_eq!(*keys.observed_tier.lock().unwrap(), Some(Some(KeyTier::NotSure)));
    let paid_conn = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert_eq!(connection_tier(&home, &paid_conn).unwrap(), KeyTier::Paid);
    assert!(read_consents_store(&home).unwrap().is_none_or(|m| m.tiers.iter().all(|t| t.id != "gemini")));

    // 2. Store write failures during `NotSure -> Paid` and `NotSure -> Free` keep `NotSure` intact and restore keychain.
    for (tag, target_tier) in [("relax-store-paid", KeyTier::Paid), ("relax-store-free", KeyTier::Free)] {
        let s_home = temp_home(tag);
        let s_keys = FaultKeyStore {
            home: s_home.clone(),
            inner: MemKeyStore::default(),
            fault: Mutex::new(Fault::None),
            observed_tier: Mutex::new(None),
        };
        upsert_connection_with_untested(
            &s_home,
            cat,
            &s_keys,
            "gemini",
            "gemini",
            None,
            Some(KeyTier::NotSure),
            None,
            Some(false),
            Some(GEMINI_AQ),
        )
        .unwrap();

        *s_keys.fault.lock().unwrap() = Fault::SabotageStore;
        let err = upsert_connection_with_untested(
            &s_home,
            cat,
            &s_keys,
            "gemini",
            "gemini",
            None,
            Some(target_tier),
            None,
            Some(false),
            Some(other_aq),
        )
        .unwrap_err();
        assert_eq!(err, "store path refused");
        assert_eq!(*s_keys.observed_tier.lock().unwrap(), Some(Some(KeyTier::NotSure)));
        let tier_after = read_consents_store(&s_home)
            .unwrap()
            .and_then(|m| m.tiers.into_iter().find(|t| t.id == "gemini").map(|t| t.tier));
        assert_eq!(tier_after, Some(KeyTier::NotSure), "not_sure must survive failed store write for {target_tier:?}");
        assert_eq!(
            s_keys.read("gemini").unwrap().as_deref().map(String::as_str),
            Some(seal_key("gemini", GEMINI_AQ).as_str()),
            "keychain must restore previous key on failed store write"
        );
        let _ = std::fs::remove_dir_all(&s_home);
    }

    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn free_custom_message_cap_transitioning_to_not_sure_fails_closed_to_daily_baht_cap() {
    let cat = Catalog::builtin();
    let home = temp_home("free-custom-to-not-sure");
    let now: u64 = 1_766_800_000_000;
    std::fs::create_dir_all(home.join(".manut")).unwrap();

    // Simulate an interrupted `Free (Custom daily_messages) -> NotSure` save: `ai-consents.json` already recorded
    // `not_sure`, while `ai-connections.json` still has `freeTier: true` and a message-only Custom limit.
    std::fs::write(
        store_path(&home),
        r#"{"version":1,"connections":[{"id":"gemini","provider":"gemini","label":"Google Gemini","freeTier":true,"addedAt":"2026-12-28T00:00:00Z","limit":{"mode":"custom","dailyMessages":15},"tryout":null}]}"#,
    )
    .unwrap();
    std::fs::write(
        consents_path(&home),
        r#"{"version":1,"consents":[],"untestedIds":[],"tiers":[{"id":"gemini","tier":"not_sure"}]}"#,
    )
    .unwrap();

    let keys = MemKeyStore::with(&[("gemini", seal_key("gemini", GEMINI_AQ).as_str())]);
    let hydrated = find_connection(&home, cat, &keys, "gemini").unwrap().unwrap();
    assert!(!hydrated.free_tier);
    assert_eq!(hydrated.limit, LimitConfig::default(), "hydration must normalize free-only Custom cap on not_sure");
    assert_eq!(connection_tier(&home, &hydrated).unwrap(), KeyTier::NotSure);

    let meter = KeyMeter::new();
    let usage = usage_with(&home, cat, &keys, &meter, false, now).unwrap();
    assert_eq!(usage[0].key_tier, KeyTier::NotSure);
    assert_eq!(usage[0].effective_daily_cap_satang, Some(DEFAULT_PAID_DAILY_CAP_SATANG));
    assert_eq!(usage[0].effective_daily_messages, None);

    // Direct `limits.rs::effective_caps` defense-in-depth: even if a non-free `ConnectionRecord` still carries
    // `Custom { daily_satang: None, monthly_satang: None, daily_messages: Some(15) }`, `KeyMeter` fails closed to 50 baht/day.
    let raw_non_free_custom = ConnectionRecord {
        id: "gemini".into(),
        provider: "gemini".into(),
        label: "Google Gemini".into(),
        free_tier: false,
        added_at: "2026-12-28T00:00:00Z".into(),
        limit: LimitConfig {
            mode: LimitMode::Custom,
            daily_satang: None,
            monthly_satang: None,
            daily_messages: Some(15),
        },
        tryout: None,
        untested: false,
        model: None,
        level: ModelLevel::Recommended,
        context_tokens: None,
        cloud_backed: false,
    };
    let g = meter
        .reserve(
            &home,
            &raw_non_free_custom,
            false,
            "chat-direct-custom",
            DEFAULT_PAID_DAILY_CAP_SATANG * 1_000,
            now,
        )
        .expect("call within fallback 5,000 satang daily cap succeeds");
    meter.settle(
        &home,
        &raw_non_free_custom,
        false,
        g.hold_id,
        SettleOutcome::Exact {
            input_tokens: 100,
            output_tokens: 100,
            millisatang: DEFAULT_PAID_DAILY_CAP_SATANG * 1_000,
        },
        now,
    );
    assert_eq!(
        meter.reserve(&home, &raw_non_free_custom, false, "chat-direct-custom", 1_000, now),
        Err(ReserveDeny::CapReached),
        "non-free Custom limit without satang caps must fail closed to Manut's 50 baht daily cap"
    );

    let _ = std::fs::remove_dir_all(&home);
}

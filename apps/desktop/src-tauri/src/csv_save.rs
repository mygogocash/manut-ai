//! Saving the activity log's CSV (item 237b): one command opens the system's save dialog and writes the text only to the path
//! the person picked there.
//!
//! The page never names a path. It sends a suggested file name and the text; the dialog is opened here, in the shell, so the
//! page needs no `dialog:allow-save` permission (capabilities/default.json still grants `dialog:allow-open` only), and the
//! only path ever written is the one the person's own click chose. A page that was tricked into calling this can at worst
//! make a save dialog appear with a CSV in it, which the person can cancel.
use std::path::{Path, PathBuf};

/// The largest file this will write. The log keeps months of events, not gigabytes; a bigger body is a bug, not an export.
pub const MAX_BYTES: usize = 32 * 1024 * 1024;

/// What the person's save came to. `Cancelled` is not an error: they closed the dialog.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Saved {
    Saved,
    Cancelled,
}

/// The suggested name, as a file name and nothing else: no folder, no control characters, and the `.csv` the dialog's
/// filter expects. The dialog only suggests it, but a name with a separator in it would suggest a place.
pub fn suggested_name(name: &str) -> String {
    let base: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let base = base.trim();
    let stem = base.strip_suffix(".csv").unwrap_or(base).trim_start_matches('.').trim();
    let stem = if stem.is_empty() { "manut-activity" } else { stem };
    format!("{stem}.csv")
}

/// Ask `pick` (the save dialog, or a stand-in in a test) where to save, and write `text` there. Nothing is written when the
/// person cancels, and nothing but the picked path is ever touched.
pub fn save_with(name: &str, text: &str, pick: impl FnOnce(&str) -> Option<PathBuf>) -> Result<Saved, String> {
    if text.len() > MAX_BYTES {
        return Err("too_large".into());
    }
    let Some(path) = pick(&suggested_name(name)) else {
        return Ok(Saved::Cancelled);
    };
    write_to(&path, text)?;
    Ok(Saved::Saved)
}

/// Write the file at `path`. A folder is refused, so a picked name that is also a folder is never replaced.
fn write_to(path: &Path, text: &str) -> Result<(), String> {
    if path.is_dir() {
        return Err("is_a_folder".into());
    }
    std::fs::write(path, text.as_bytes()).map_err(|e| format!("write_failed: {}", e.kind()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("manut-csv-save-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_the_text_to_the_path_the_person_picked_and_nowhere_else() {
        let dir = scratch("picked");
        let picked = dir.join("mine.csv");
        let asked = RefCell::new(String::new());
        let got = save_with("manut-activity-2026-11-22.csv", "a,b\r\n1,2\r\n", |n| {
            *asked.borrow_mut() = n.to_string();
            Some(picked.clone())
        });
        assert_eq!(got, Ok(Saved::Saved));
        assert_eq!(std::fs::read_to_string(&picked).unwrap(), "a,b\r\n1,2\r\n");
        assert_eq!(asked.into_inner(), "manut-activity-2026-11-22.csv");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "only the picked file exists");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn writes_nothing_when_the_person_cancels() {
        let dir = scratch("cancel");
        let got = save_with("x.csv", "secret", |_| None);
        assert_eq!(got, Ok(Saved::Cancelled));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn replaces_a_file_the_person_chose_to_replace() {
        let dir = scratch("replace");
        let picked = dir.join("old.csv");
        std::fs::write(&picked, "old and longer than the new one").unwrap();
        assert_eq!(save_with("x.csv", "new", |_| Some(picked.clone())), Ok(Saved::Saved));
        assert_eq!(std::fs::read_to_string(&picked).unwrap(), "new");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_a_folder_and_a_missing_parent_with_a_word_not_a_path() {
        let dir = scratch("refuse");
        assert_eq!(save_with("x.csv", "a", |_| Some(dir.clone())), Err("is_a_folder".into()));
        let err = save_with("x.csv", "a", |_| Some(dir.join("nope").join("x.csv"))).unwrap_err();
        assert!(err.starts_with("write_failed"), "{err}");
        assert!(!err.contains(dir.to_str().unwrap()), "the error must not echo a path");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_a_body_too_large_before_the_dialog_opens() {
        let big = "x".repeat(MAX_BYTES + 1);
        let opened = RefCell::new(false);
        let got = save_with("x.csv", &big, |_| {
            *opened.borrow_mut() = true;
            None
        });
        assert_eq!(got, Err("too_large".into()));
        assert!(!opened.into_inner());
    }

    #[test]
    fn suggests_a_plain_csv_file_name_whatever_the_page_sent() {
        assert_eq!(suggested_name("manut-activity-2026-11-22.csv"), "manut-activity-2026-11-22.csv");
        assert_eq!(suggested_name("report"), "report.csv");
        assert_eq!(suggested_name("../../etc/passwd"), "passwd.csv");
        assert_eq!(suggested_name("C:\\Users\\x\\a.csv"), "a.csv");
        assert_eq!(suggested_name("a\0b\n:c*.csv"), "abc.csv");
        assert_eq!(suggested_name(".bashrc"), "bashrc.csv");
        assert_eq!(suggested_name(""), "manut-activity.csv");
        assert_eq!(suggested_name("/"), "manut-activity.csv");
        assert_eq!(suggested_name(".csv"), "manut-activity.csv");
    }

    #[test]
    fn serialises_as_the_words_the_page_reads() {
        assert_eq!(serde_json::to_string(&Saved::Saved).unwrap(), "\"saved\"");
        assert_eq!(serde_json::to_string(&Saved::Cancelled).unwrap(), "\"cancelled\"");
    }

    #[test]
    fn the_capability_file_still_grants_no_save_dialog_or_file_writer() {
        // The page reaches the save dialog only through the one command above, so no plugin permission to save or write is added.
        let caps = include_str!("../capabilities/default.json");
        assert!(!caps.contains("dialog:allow-save") && !caps.contains("fs:"), "{caps}");
    }
}

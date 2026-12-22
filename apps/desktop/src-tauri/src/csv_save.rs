//! Saving the activity log's CSV (item 237b), and what the team made (item 237q2): one command each opens the system's save
//! dialog and writes the text only to the path the person picked there. A made item is saved as the words Copy gives, as a
//! plain-text file of one of `TEXT_EXTS`; nothing is drawn or run to make it.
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
    suggested_name_as(name, "csv", "manut-activity")
}

/// The suggested name with `ext` in place of `.csv` and `fallback` for a name with nothing left: the workspace's export before a
/// deletion (item 237u) is saved as `.json` the same way.
pub fn suggested_name_as(name: &str, ext: &str, fallback: &str) -> String {
    let base: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let base = base.trim();
    let suffix = format!(".{ext}");
    let stem = base.strip_suffix(suffix.as_str()).unwrap_or(base).trim_start_matches('.').trim();
    let stem = if stem.is_empty() { fallback } else { stem };
    format!("{stem}.{ext}")
}

/// Ask `pick` (the save dialog, or a stand-in in a test) where to save, and write `text` there. Nothing is written when the
/// person cancels, and nothing but the picked path is ever touched.
pub fn save_with(name: &str, text: &str, pick: impl FnOnce(&str) -> Option<PathBuf>) -> Result<Saved, String> {
    save_named(&suggested_name(name), text, pick)
}

/// `save_with` for the workspace's export (item 237u): a `.json` name, the same limit and the same guarded write.
pub fn save_json_with(name: &str, text: &str, pick: impl FnOnce(&str) -> Option<PathBuf>) -> Result<Saved, String> {
    save_named(&suggested_name_as(name, "json", "manut-workspace"), text, pick)
}

/// The kinds of file `save_text_with` writes: plain text, Markdown, a page's HTML as written, and a sheet's tab-separated rows.
/// The page names one of these; anything else is refused before the dialog opens.
pub const TEXT_EXTS: [&str; 4] = ["txt", "md", "html", "tsv"];

/// Save one of what the team made: `ext` must be one of `TEXT_EXTS`, then as `save_with`, the dialog suggesting `name.ext`.
pub fn save_text_with(name: &str, ext: &str, text: &str, pick: impl FnOnce(&str) -> Option<PathBuf>) -> Result<Saved, String> {
    if !TEXT_EXTS.contains(&ext) {
        return Err("bad_kind".into());
    }
    save_named(&suggested_name_as(name, ext, "manut"), text, pick)
}

fn save_named(suggested: &str, text: &str, pick: impl FnOnce(&str) -> Option<PathBuf>) -> Result<Saved, String> {
    if text.len() > MAX_BYTES {
        return Err("too_large".into());
    }
    let Some(path) = pick(suggested) else {
        return Ok(Saved::Cancelled);
    };
    write_to(&path, text)?;
    Ok(Saved::Saved)
}

/// Write the file at `path`. A folder is refused, so a picked name that is also a folder is never replaced.
fn write_to(path: &Path, text: &str) -> Result<(), String> {
    write_guarded(path, text, |p, t| std::fs::write(p, t))
}

/// Write through `put`, and put back what was there if `put` fails. `std::fs::write` truncates the file before it writes, so
/// a full disk would leave the person's old file lost and a part of the CSV in its place. The old bytes are read first and
/// written back on failure (and a file that did not exist is removed), which keeps the picked path itself, so a link, the
/// owner and the mode stay as they were (a temporary file and a rename would replace all of those). An old file too large to
/// hold in memory is written without a copy, as before.
fn write_guarded(path: &Path, text: &str, put: impl FnOnce(&Path, &[u8]) -> std::io::Result<()>) -> Result<(), String> {
    if path.is_dir() {
        return Err("is_a_folder".into());
    }
    let existed = path.exists();
    let old = if existed {
        match std::fs::metadata(path) {
            Ok(m) if m.len() <= MAX_BYTES as u64 => std::fs::read(path).ok(),
            _ => None,
        }
    } else {
        None
    };
    match put(path, text.as_bytes()) {
        Ok(()) => Ok(()),
        Err(e) => {
            // Best effort: the failure being reported is the first one, whatever the cleanup says.
            match (&old, existed) {
                (Some(bytes), _) => {
                    let _ = std::fs::write(path, bytes);
                }
                (None, false) => {
                    let _ = std::fs::remove_file(path);
                }
                _ => {}
            }
            Err(format!("write_failed: {}", e.kind()))
        }
    }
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
    fn a_write_that_fails_part_way_leaves_the_old_file_as_it_was() {
        let dir = scratch("partial");
        let picked = dir.join("keep.csv");
        std::fs::write(&picked, "the old file").unwrap();
        let failing = |p: &Path, t: &[u8]| {
            std::fs::write(p, &t[..1])?;
            Err(std::io::Error::from(std::io::ErrorKind::StorageFull))
        };
        let err = write_guarded(&picked, "new text", failing).unwrap_err();
        assert!(err.starts_with("write_failed"), "{err}");
        assert_eq!(std::fs::read_to_string(&picked).unwrap(), "the old file");
        let fresh = dir.join("fresh.csv");
        assert!(write_guarded(&fresh, "new text", failing).is_err());
        assert!(!fresh.exists(), "a part of a new file is not left behind");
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
    fn suggests_a_plain_json_name_for_the_workspace_export_and_writes_it_to_the_picked_path() {
        assert_eq!(suggested_name_as("manut-northlight.json", "json", "manut-workspace"), "manut-northlight.json");
        assert_eq!(suggested_name_as("../x/export", "json", "manut-workspace"), "export.json");
        assert_eq!(suggested_name_as(".json", "json", "manut-workspace"), "manut-workspace.json");
        let dir = scratch("json");
        let picked = dir.join("copy.json");
        let asked = RefCell::new(String::new());
        let got = save_json_with("manut-northlight", "{\"a\":1}", |n| {
            *asked.borrow_mut() = n.to_string();
            Some(picked.clone())
        });
        assert_eq!(got, Ok(Saved::Saved));
        assert_eq!(asked.into_inner(), "manut-northlight.json");
        assert_eq!(std::fs::read_to_string(&picked).unwrap(), "{\"a\":1}");
        let big = "x".repeat(MAX_BYTES + 1);
        assert_eq!(save_json_with("x", &big, |_| panic!("the dialog must not open")), Err("too_large".into()));
    }

    #[test]
    fn saves_what_the_team_made_as_one_of_the_text_kinds_only() {
        let dir = scratch("made");
        let picked = dir.join("menu.html");
        let asked = RefCell::new(String::new());
        let got = save_text_with("Menu", "html", "<h1>Somtam</h1>", |n| {
            *asked.borrow_mut() = n.to_string();
            Some(picked.clone())
        });
        assert_eq!(got, Ok(Saved::Saved));
        assert_eq!(asked.into_inner(), "Menu.html");
        assert_eq!(std::fs::read_to_string(&picked).unwrap(), "<h1>Somtam</h1>");
        let opened = RefCell::new(false);
        for bad in ["exe", "csv", "HTML", "", "html/../x", "command"] {
            let got = save_text_with("x", bad, "a", |_| {
                *opened.borrow_mut() = true;
                None
            });
            assert_eq!(got, Err("bad_kind".into()), "{bad}");
        }
        assert!(!opened.into_inner(), "the dialog never opens for a kind it does not write");
        let big = "x".repeat(MAX_BYTES + 1);
        assert_eq!(save_text_with("x", "txt", &big, |_| None), Err("too_large".into()));
        assert_eq!(save_text_with("x", "tsv", "a\tb", |_| None), Ok(Saved::Cancelled));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn suggests_a_plain_file_name_of_the_kind_asked() {
        assert_eq!(suggested_name_as("Prices", "tsv", "manut"), "Prices.tsv");
        assert_eq!(suggested_name_as("notes.md", "md", "manut"), "notes.md");
        assert_eq!(suggested_name_as("../../etc/passwd", "txt", "manut"), "passwd.txt");
        assert_eq!(suggested_name_as("", "html", "manut"), "manut.html");
        assert_eq!(suggested_name_as(".md", "md", "manut"), "manut.md");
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

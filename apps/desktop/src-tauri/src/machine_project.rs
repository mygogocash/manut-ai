//! A project's identity across machines (108c). Fixed, read-only git calls through item 114's runner, no fetch and no hook.
//! Only the host and path of a remote and the root commit leave here, never its username, password, query or fragment.
use std::path::Path;
use crate::lane::Git;

#[derive(Debug, serde::Serialize, PartialEq)]
pub struct Identity { pub remote: String, pub first: String }

fn address(raw: &str) -> Option<String> {
    let url = if raw.contains("://") {
        tauri::Url::parse(raw).ok()?
    } else {
        let (host, path) = raw.split_once(':')?;
        if host.contains('/') || path.starts_with('/') || path.starts_with(':') { return None; }
        tauri::Url::parse(&format!("ssh://{host}/{path}")).ok()?
    };
    if !["https", "http", "ssh", "git"].contains(&url.scheme()) { return None; }
    let host = url.host_str()?;
    let path = url.path().trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    if path.is_empty() || path.split('/').any(|p| p.is_empty() || p == "." || p == "..") { return None; }
    let address = format!("{host}/{path}");
    (crate::tasks::mask_secrets(&address) == address).then_some(address)
}

pub fn read(home: &Path, cwd: &Path) -> Option<Identity> {
    if !cwd.is_absolute() || !cwd.is_dir() { return None; }
    let git = Git::automatic(home).ok()?;
    if git.config_risk(cwd).is_some() { return None; }
    let remote = crate::lane_clean::remote_name(&git, cwd)?;
    let remote = address(&git.line(cwd, &["config", "--get", &format!("remote.{remote}.url")])?)?;
    // Sort multiple roots so two clones with a merged unrelated history still agree.
    let roots = git.run(cwd, &["rev-list", "--max-parents=0", "HEAD"]).ok()?;
    if roots.code != Some(0) { return None; }
    let first = roots.out.lines().filter(|s| [40, 64].contains(&s.len()) && s.bytes().all(|c| c.is_ascii_hexdigit())).min()?.to_string();
    Some(Identity { remote, first })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_omits_credentials_and_matches_ssh_and_https() {
        for raw in ["https://user:placeholder@example.com/shop/till.git?key=placeholder#private", "git@example.com:shop/till.git", "ssh://git@example.com/shop/till"] {
            assert_eq!(address(raw).as_deref(), Some("example.com/shop/till"));
        }
        for raw in ["/w/till", "ext::program", "file:///w/till", "https://example.com/"] { assert_eq!(address(raw), None); }
    }
    #[test]
    fn reads_only_identity_from_a_temporary_repository() {
        let root = std::env::temp_dir().join(format!("manut-machine-identity-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let git = |args: &[&str]| {
            let out = std::process::Command::new("git").arg("-C").arg(&root).args(["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false"]).args(args).output().unwrap();
            assert!(out.status.success());
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        git(&["init", "-q"]);
        git(&["commit", "--allow-empty", "-qm", "first"]);
        let first = git(&["rev-parse", "HEAD"]);
        git(&["remote", "add", "origin", "https://example.com/shop/till.git"]);
        assert_eq!(read(&root, &root), Some(Identity { remote: "example.com/shop/till".into(), first }));
        std::fs::remove_dir_all(root).unwrap();
    }
}

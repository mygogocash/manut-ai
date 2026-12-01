//! Whether this process can reach Apple's trust service (`docs/terminal-daemon.md`, "What Paradev's trustd lesson means
//! here").
//!
//! A daemon whose Mach bootstrap cannot reach `trustd` (an updater relaunch, or a login session that has since gone) gives
//! every program it starts a broken platform certificate check: Go programs such as `gh` fail with `x509: OSStatus
//! -26276`, and headless Chromium aborts. The probe asks the service the way those programs do. It runs
//! `/usr/bin/security verify-cert` as a child of the daemon, so the child has the daemon's own bootstrap, against system
//! roots Apple ships (`trust/`), with no keychain search list (`-N`), no network (`-L`) and nothing on disk: the root is
//! passed on the child's standard input.
//!
//! Only a definite refusal is `Degraded`. A probe that could not run, ran out of time or was killed proves nothing, and a
//! flaky probe must never tell a person that their terminals are broken, so every such case is `Inconclusive`, which the
//! wire reports as `Healthy`. Two roots from different chains with different end years (2035 and 2039) are asked, and the
//! verdict is `Untrusted` only when both are refused: one root that has expired is a refusal of its own, not the
//! service's. Nothing here ends a session; the verdict decides only what the page says (rule S9).
use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use super::messages::Health;

const APPLE_ROOT_CA: &str = include_str!("trust/apple-root-ca.pem");
const APPLE_ROOT_CA_G3: &str = include_str!("trust/apple-root-ca-g3.pem");
const ROOTS: [&str; 2] = [APPLE_ROOT_CA, APPLE_ROOT_CA_G3];

const SECURITY: &str = "/usr/bin/security";
/// `-c /dev/stdin`: the root arrives on the pipe. `-p basic`: a root is not a server certificate, so the `ssl` policy
/// refuses it for its key usage whatever trustd says. `-N` and `-L`: no keychain search list and no network, so the probe
/// can neither prompt nor wait on a host. `-q`: no output to read.
const ARGS: [&str; 8] = ["verify-cert", "-c", "/dev/stdin", "-p", "basic", "-N", "-L", "-q"];

/// The whole probe, as Paradev bounds its own. The healthy answer takes some 30 ms.
pub const DEADLINE: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Verdict {
    /// At least one root verified: the service answered.
    Trusted,
    /// Every root was refused within the time: the service did not.
    Untrusted,
    /// The probe could not say: a program that would not start, a timeout, a signal, or a mixed result.
    Inconclusive,
}

impl Verdict {
    /// Inconclusive means healthy (Paradev's rule, and this design's): only evidence raises the card.
    pub(crate) fn health(self) -> Health {
        match self {
            Self::Untrusted => Health::Degraded,
            Self::Trusted | Self::Inconclusive => Health::Healthy,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum One {
    Passed,
    Refused,
    Unknown,
}

/// The child gets an empty environment (the daemon's own holds nothing it needs) and no output, and is handed its root
/// once. Whether the root reached it comes back too: `security` exits 1 for an empty or broken input exactly as for a
/// refused root, so a child that never got its root says nothing of the service (153i review).
fn start(program: &Path, args: &[&str], pem: &str) -> Option<(Child, bool)> {
    let mut child = Command::new(program)
        .args(args)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let delivered = child.stdin.take().is_some_and(|mut stdin| stdin.write_all(pem.as_bytes()).is_ok());
    Some((child, delivered))
}

/// One child for each root, all run together and all gone when this returns: a child still running at the deadline is
/// killed and reaped, never left behind.
pub(crate) fn probe_with(program: &Path, args: &[&str], roots: &[&str], deadline: Duration) -> Verdict {
    let until = Instant::now() + deadline;
    let started: Vec<Option<(Child, bool)>> = roots.iter().map(|pem| start(program, args, pem)).collect();
    let delivered: Vec<bool> = started.iter().map(|s| s.as_ref().is_some_and(|(_, sent)| *sent)).collect();
    let mut children: Vec<Option<Child>> = started.into_iter().map(|s| s.map(|(child, _)| child)).collect();
    let mut result: Vec<Option<One>> = children.iter().map(|c| c.is_none().then_some(One::Unknown)).collect();
    while result.iter().any(Option::is_none) {
        for ((child, done), sent) in children.iter_mut().zip(result.iter_mut()).zip(&delivered) {
            let (Some(running), None) = (child.as_mut(), *done) else { continue };
            match running.try_wait() {
                Ok(Some(status)) => {
                    *done = Some(match status.code() {
                        Some(0) => One::Passed,
                        // a refusal only counts for a root the child was given
                        Some(_) if *sent => One::Refused,
                        Some(_) => One::Unknown,
                        // Ended by a signal: nothing the service said.
                        None => One::Unknown,
                    });
                    *child = None;
                }
                Ok(None) => {}
                Err(_) => *done = Some(One::Unknown),
            }
        }
        if Instant::now() >= until {
            break;
        }
        if result.iter().any(Option::is_none) {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    for (child, done) in children.iter_mut().zip(result.iter_mut()) {
        if let Some(mut late) = child.take() {
            let _ = late.kill();
            let _ = late.wait();
            done.get_or_insert(One::Unknown);
        }
    }
    let result: Vec<One> = result.into_iter().map(|r| r.unwrap_or(One::Unknown)).collect();
    if result.contains(&One::Passed) {
        Verdict::Trusted
    } else if !result.is_empty() && result.iter().all(|r| *r == One::Refused) {
        Verdict::Untrusted
    } else {
        Verdict::Inconclusive
    }
}

/// The daemon's own answer, asked once as it starts (`door::serve`).
pub(crate) fn run() -> Health {
    probe_with(Path::new(SECURITY), &ARGS, &ROOTS, DEADLINE).health()
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    const SH: &str = "/bin/sh";

    /// A stand-in for `security`: reads its root from standard input as the real one does, then `body` decides.
    fn stand_in(body: &str, roots: &[&str], deadline: Duration) -> Verdict {
        let script = format!("read root; {body}");
        probe_with(Path::new(SH), &["-c", &script], roots, deadline)
    }

    fn fingerprint(pem: &str) -> String {
        let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
        let der = data_encoding::BASE64.decode(body.as_bytes()).unwrap();
        Sha256::digest(&der).iter().map(|b| format!("{b:02X}")).collect()
    }

    #[test]
    fn the_embedded_roots_are_the_ones_apple_publishes() {
        // Apple's published SHA-256 fingerprints of Apple Root CA (ends 9 Feb 2035) and Apple Root CA - G3 (ends 30 Apr
        // 2039). They matched the system's own copies when these files were exported, and `openssl x509 -fingerprint`.
        assert_eq!(fingerprint(APPLE_ROOT_CA), "B0B1730ECBC7FF4505142C49F1295E6EDA6BCAED7E2C68C5BE91B5A11001F024");
        assert_eq!(fingerprint(APPLE_ROOT_CA_G3), "63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179");
        for pem in ROOTS {
            assert!(pem.starts_with("-----BEGIN CERTIFICATE-----"));
            assert!(pem.trim_end().ends_with("-----END CERTIFICATE-----"));
        }
    }

    #[test]
    fn a_root_that_verifies_is_trusted_and_healthy() {
        let verdict = stand_in("exit 0", &["a", "b"], Duration::from_secs(5));
        assert_eq!(verdict, Verdict::Trusted);
        assert_eq!(verdict.health(), Health::Healthy);
    }

    #[test]
    fn one_expired_root_does_not_make_the_service_look_down() {
        // The first root is refused (as an expired one is), the second verifies: the service answered.
        let verdict = stand_in("[ \"$root\" = good ]", &["bad", "good"], Duration::from_secs(5));
        assert_eq!(verdict, Verdict::Trusted);
        assert_eq!(verdict.health(), Health::Healthy);
    }

    #[test]
    fn every_root_refused_is_untrusted_and_degraded() {
        let verdict = stand_in("exit 1", &["a", "b"], Duration::from_secs(5));
        assert_eq!(verdict, Verdict::Untrusted);
        assert_eq!(verdict.health(), Health::Degraded);
    }

    #[test]
    fn a_probe_that_cannot_tell_is_healthy() {
        // A program that will not start, a signal, a root that times out beside one that is refused, and no roots at all.
        let missing = probe_with(Path::new("/nonexistent/security"), &ARGS, &ROOTS, Duration::from_secs(1));
        assert_eq!(missing, Verdict::Inconclusive);
        let killed = stand_in("kill -9 $$", &["a", "b"], Duration::from_secs(5));
        assert_eq!(killed, Verdict::Inconclusive);
        let mixed = stand_in("[ \"$root\" = slow ] && sleep 30; exit 1", &["slow", "refused"], Duration::from_millis(400));
        assert_eq!(mixed, Verdict::Inconclusive);
        assert_eq!(stand_in("exit 1", &[], Duration::from_secs(1)), Verdict::Inconclusive);
        for verdict in [missing, killed, mixed] {
            assert_eq!(verdict.health(), Health::Healthy, "{verdict:?}");
        }
    }

    #[test]
    fn a_child_that_never_got_its_root_says_nothing_of_the_service() {
        // It ends before reading, so a root larger than a pipe holds cannot reach it, and its exit 1 is what `security` says
        // for an empty input as much as for a refused root (153i review): unknown, never refused, and so never degraded.
        let big = "x".repeat(1 << 20);
        let verdict = probe_with(Path::new(SH), &["-c", "exit 1"], &[big.as_str(), big.as_str()], Duration::from_secs(5));
        assert_eq!(verdict, Verdict::Inconclusive);
        assert_eq!(verdict.health(), Health::Healthy);
    }

    #[test]
    fn a_probe_that_hangs_is_killed_and_reaped_at_the_deadline() {
        let dir = std::env::temp_dir().join(format!("manut-health-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        let pids = dir.join("pids");
        let started = Instant::now();
        let verdict = stand_in(&format!("echo $$ >> '{}'; exec sleep 30", pids.display()), &["a", "b"], Duration::from_millis(500));
        let took = started.elapsed();
        assert_eq!(verdict, Verdict::Inconclusive);
        assert!(took >= Duration::from_millis(450) && took < Duration::from_secs(3), "{took:?}");
        let written = std::fs::read_to_string(&pids).unwrap();
        let listed: Vec<u32> = written.lines().map(|l| l.trim().parse().unwrap()).collect();
        assert_eq!(listed.len(), 2, "{written:?}");
        for pid in listed {
            assert_eq!(crate::running::process_start(pid), None, "pid {pid} was left running");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_probe_hands_its_child_an_empty_environment_and_its_root() {
        let dir = std::env::temp_dir().join(format!("manut-health-env-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir(&dir).unwrap();
        let seen = dir.join("seen");
        let body = format!("env > '{}'; printf '%s' \"$root\" >> '{}.root'", seen.display(), seen.display());
        assert_eq!(stand_in(&body, &["the-root"], Duration::from_secs(5)), Verdict::Trusted);
        // This process has a HOME and a PATH; a child that sees neither was given a cleared environment.
        assert!(std::env::var_os("HOME").is_some() && std::env::var_os("PATH").is_some());
        let env = std::fs::read_to_string(&seen).unwrap();
        assert!(!env.contains("HOME=") && !env.contains("PATH="), "{env}");
        assert_eq!(std::fs::read_to_string(dir.join("seen.root")).unwrap(), "the-root");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The same command with none of this module's code around it: whether this process's own context reaches the trust
    /// service at all. A session that does not (a runner with no user session, say) is a degraded context, which is a
    /// true answer for the probe, so the test that wants a healthy one steps aside there instead of failing.
    fn context_reaches_trust() -> bool {
        let Ok(mut child) = Command::new(SECURITY).args(ARGS).env_clear().stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() else {
            return false;
        };
        let _ = child.stdin.take().unwrap().write_all(APPLE_ROOT_CA.as_bytes());
        child.wait().is_ok_and(|s| s.success())
    }

    #[test]
    fn the_probe_asks_the_real_program_with_exactly_these_arguments() {
        assert_eq!(SECURITY, "/usr/bin/security");
        assert_eq!(ARGS, ["verify-cert", "-c", "/dev/stdin", "-p", "basic", "-N", "-L", "-q"]);
        assert_eq!(DEADLINE, Duration::from_secs(3));
    }

    /// The real program, in this process's own context. Skipped where `security` is not at its place or this context does
    /// not reach the trust service.
    #[test]
    fn this_macs_trust_service_is_reached_by_the_real_probe() {
        if !Path::new(SECURITY).exists() || !context_reaches_trust() {
            eprintln!("this context does not reach the trust service; the healthy probe was not checked");
            return;
        }
        assert_eq!(probe_with(Path::new(SECURITY), &ARGS, &ROOTS, DEADLINE), Verdict::Trusted);
        assert_eq!(run(), Health::Healthy);
    }

    /// A context that cannot look up the user's trust agent is what Paradev saw after a relaunch or a dead login session.
    /// A sandbox that denies that one lookup makes the real `security` fail as it does there, with nothing of this Mac
    /// changed. The control runs the same wrapper with nothing denied; where it is not trusted (no `sandbox-exec`, or a
    /// service that is down for another reason) there is nothing to compare and the test steps aside.
    #[test]
    fn a_context_with_no_trust_agent_is_degraded_for_real() {
        let sandbox = Path::new("/usr/bin/sandbox-exec");
        if !sandbox.exists() || !Path::new(SECURITY).exists() {
            return;
        }
        let run_under = |profile: &str| {
            let mut args: Vec<&str> = vec!["-p", profile, SECURITY];
            args.extend(ARGS);
            probe_with(sandbox, &args, &ROOTS, DEADLINE)
        };
        if run_under("(version 1)(allow default)") != Verdict::Trusted {
            eprintln!("sandbox-exec is not usable here; the degraded context was not simulated");
            return;
        }
        let denied = run_under("(version 1)(allow default)(deny mach-lookup (global-name \"com.apple.trustd.agent\"))");
        assert_eq!(denied, Verdict::Untrusted);
        assert_eq!(denied.health(), Health::Degraded);
    }
}

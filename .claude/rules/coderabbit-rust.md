---
paths:
  - "apps/desktop/src-tauri/**/*.rs"
  - "apps/phone/src-tauri/**/*.rs"
---

# Rust: what CodeRabbit flags here

These add to `coderabbit-standard.md` for the desktop and phone cores.

- **Journals and replay.** Write the journal record before the effect it describes, append it with a trailing newline,
  repair a torn tail on read, and never rewrite a file from a partial read. Allocate ids from state that includes the
  restored entries, so a new one cannot reuse a restored id. Gate replayed events behind an explicit live flag. A replay
  test delivers the same event twice; a reload test restarts mid-effect; both assert exactly one effect. 222 findings,
  most on the session journal, adoption and reload.
- **The terminal masker is a state machine.** Carry its state across chunk, line, screen row and handover boundaries.
  Hold an incomplete token (a split UTF-8 character included) until it can be classified, and mask the held bytes when
  the hold expires instead of flushing them. Refuse a handover whose masking state cannot be carried. Test a secret split
  at every byte. Most of the 58 private-text findings are here.
- **Buffers are bounded.** Every terminal buffer, journal read, shadow cell store and catch-up read has a named limit and
  a decided behaviour at it.
- **The lane fence fails closed.** Build sandbox write roots from validated, canonical paths; resolve symlinks; leave out
  Git config, hooks and the ancestors of `config.worktree`; wrap every agent launch in the seatbelt; set private
  permissions on folders that already exist, not only new ones. Test a forged `.git` file and a symlinked config folder.
- **Identity is exact.** Match an executable by its canonical path and hash, not its name, and compare keys in one
  canonical spelling on every platform.
- **Tests are portable.** Gate platform code with `#[cfg(unix)]` and its pair, compare paths as `Path` values, set
  Git's environment, home folder and keychain explicitly in a fixture, and wait on a channel, never a sleep.

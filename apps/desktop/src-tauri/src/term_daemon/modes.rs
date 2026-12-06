// Ported from Paradev's TerminalModes.ts and types.ts, MIT, Copyright (c) 2025-2026 Superset Inc.
// paradevai/paradev at 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c. See CREDITS.md and THIRD_PARTY_NOTICES.md.
use serde::{Deserialize, Serialize};

use super::{
    records::{ModesSnapshot, Version},
    scanner::{ControlSequence, ControlSequenceScanner, ScannerSnapshot},
    Error,
};

pub const DEC_MODES: [u16; 10] = [1, 6, 7, 25, 45, 66, 1004, 2004, 2026, 2031];
const MOUSE_MODES: [u16; 4] = [9, 1000, 1002, 1003];
const MAX_FLAGS: u32 = 0x7fffffff;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LeakableInputMode {
    Kitty,
    Mouse,
    Focus,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReclaimState {
    pub armed: bool,
    pub shell_owned: bool,
    pub pending: bool,
}

/// This is the page's LeakedInputModeReclaimerSnapshot, including its ownership and pending semantics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReclaimerSnapshot {
    pub saw_marker: bool,
    pub modes: [(LeakableInputMode, ReclaimState); 3],
}

impl Default for ReclaimerSnapshot {
    fn default() -> Self {
        Self {
            saw_marker: false,
            modes: [
                (LeakableInputMode::Kitty, ReclaimState::default()),
                (LeakableInputMode::Mouse, ReclaimState::default()),
                (LeakableInputMode::Focus, ReclaimState::default()),
            ],
        }
    }
}

impl ReclaimerSnapshot {
    fn note_arm(&mut self, mode: LeakableInputMode, armed: bool) {
        let s = &mut self
            .modes
            .iter_mut()
            .find(|(m, _)| *m == mode)
            .expect("validated mode set")
            .1;
        s.armed = armed;
        if armed {
            s.pending = false;
            if !self.saw_marker {
                s.shell_owned = true;
            }
        } else {
            s.shell_owned = false;
        }
    }

    pub fn note_shell_ready(&mut self) {
        self.saw_marker = true;
        for (_, s) in &mut self.modes {
            if s.armed && !s.shell_owned {
                s.pending = true;
                s.armed = false;
            }
        }
    }

    fn collect_disarm(&mut self) -> Option<Vec<u8>> {
        let mut out = String::new();
        for (mode, s) in &mut self.modes {
            if s.pending && !s.armed {
                out.push_str(match mode {
                    LeakableInputMode::Kitty => "\x1b[<255u\x1b[=0;1u",
                    LeakableInputMode::Mouse => "\x1b[?1003l",
                    LeakableInputMode::Focus => "\x1b[?1004l",
                });
            }
            s.pending = false;
        }
        if out.is_empty() {
            None
        } else {
            Some(out.into_bytes())
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Keyboard {
    pub flags: u32,
    pub main_flags: u32,
    pub alt_flags: u32,
    pub main_stack: Vec<u32>,
    pub alt_stack: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CursorStyle {
    Block,
    Underline,
    Bar,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalModesSnapshot {
    pub version: Version,
    pub dec_modes: Vec<u16>,
    pub insert: bool,
    /// Insert mode as it stands where the retained history starts, which can be on while the `CSI 4 h` that set it has left the
    /// ring. A page parses the history with this and sets `insert` after (`src/sessions/term/daemon-attach.ts`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub replay_insert: bool,
    pub mouse_mode: u16,
    pub mouse_encoding: u16,
    pub alternate: bool,
    pub keyboard: Keyboard,
    pub parser: ScannerSnapshot,
    pub reclaimer: Option<ReclaimerSnapshot>,
    // The raw ring can lose DECSCUSR, which park.ts restores beside a serialized screen too.
    pub cursor_style: Option<CursorStyle>,
    pub cursor_blink: Option<bool>,
}

impl Default for TerminalModesSnapshot {
    fn default() -> Self {
        Self {
            version: Version,
            dec_modes: vec![7, 25],
            insert: false,
            replay_insert: false,
            mouse_mode: 0,
            mouse_encoding: 0,
            alternate: false,
            keyboard: Keyboard::default(),
            parser: ScannerSnapshot::default(),
            reclaimer: Some(ReclaimerSnapshot::default()),
            cursor_style: None,
            cursor_blink: None,
        }
    }
}

impl TerminalModesSnapshot {
    pub fn validate(&self) -> Result<(), Error> {
        let k = &self.keyboard;
        let p = &self.parser;
        if self.dec_modes.iter().any(|m| !DEC_MODES.contains(m))
            || self
                .dec_modes
                .iter()
                .enumerate()
                .any(|(i, m)| self.dec_modes[..i].contains(m))
            || ![0, 9, 1000, 1002, 1003].contains(&self.mouse_mode)
            || ![0, 1006, 1016].contains(&self.mouse_encoding)
            || k.main_stack.len() > 16
            || k.alt_stack.len() > 16
            || [k.flags, k.main_flags, k.alt_flags]
                .iter()
                .chain(&k.main_stack)
                .chain(&k.alt_stack)
                .any(|f| *f > MAX_FLAGS)
            || p.sequence.as_ref().is_some_and(|s| {
                s.chars().count() > 256
                    || s.chars()
                        .any(|c| !((' '..='\u{7e}').contains(&c) || c == '\u{a0}'))
            })
            || p.utf8_remaining > 3
            || (p.utf8_lead != 0 && !(0xc2..=0xf4).contains(&p.utf8_lead))
            || (p.utf8_remaining > 0
                && (p.utf8_lead == 0
                    || p.utf8_remaining
                        > if p.utf8_lead < 0xe0 {
                            1
                        } else if p.utf8_lead < 0xf0 {
                            2
                        } else {
                            3
                        }))
            || self.reclaimer.as_ref().is_some_and(|r| {
                r.modes.iter().map(|(m, _)| *m).collect::<Vec<_>>()
                    != [
                        LeakableInputMode::Kitty,
                        LeakableInputMode::Mouse,
                        LeakableInputMode::Focus,
                    ]
            })
        {
            return Err(Error::InvalidRecord);
        }
        Ok(())
    }

    /// The independently versioned payload inside 153b's opaque, bounded transport record.
    pub fn encode(&self) -> Result<ModesSnapshot, Error> {
        self.validate()?;
        let bytes = serde_json::to_vec(self).map_err(|_| Error::InvalidRecord)?;
        if bytes.len() > 8192 {
            return Err(Error::TooLarge);
        }
        Ok(ModesSnapshot {
            version: Version,
            bytes,
        })
    }

    pub fn decode(record: &ModesSnapshot) -> Result<Self, Error> {
        if record.bytes.len() > 8192 {
            return Err(Error::TooLarge);
        }
        let snapshot: Self =
            serde_json::from_slice(&record.bytes).map_err(|_| Error::InvalidJson)?;
        snapshot.validate()?;
        Ok(snapshot)
    }

    pub fn is_enabled(&self, mode: u16) -> bool {
        self.dec_modes.contains(&mode)
    }

    /// A page that adopts a terminal does not write the insert-mode part of this as it stands: it parses the history with
    /// `replay_insert` and sets `insert` after (`src/sessions/term/daemon-attach.ts`), so overwrites are not drawn as insertions.
    /// A fresh xterm has no alternate buffer or mode history. DECOM is emitted only when on;
    /// synchronized output is deliberately not enabled during replay, as in Paradev.
    pub fn build_preamble(&self) -> Vec<u8> {
        let mut out = String::new();
        if self.alternate {
            out.push_str("\x1b[?1049h");
        }
        for mode in DEC_MODES {
            let enabled = self.is_enabled(mode);
            if (mode == 6 && !enabled) || (mode == 2026 && enabled) {
                continue;
            }
            out.push_str(&format!("\x1b[?{mode}{}", if enabled { 'h' } else { 'l' }));
        }
        out.push_str(if self.insert { "\x1b[4h" } else { "\x1b[4l" });
        out.push_str(&format!(
            "\x1b[?{}{}",
            if self.mouse_mode != 0 {
                self.mouse_mode
            } else {
                1003
            },
            if self.mouse_mode != 0 { 'h' } else { 'l' }
        ));
        out.push_str(&format!(
            "\x1b[?{}{}",
            if self.mouse_encoding != 0 {
                self.mouse_encoding
            } else {
                1006
            },
            if self.mouse_encoding != 0 { 'h' } else { 'l' }
        ));
        out.push_str(&format!("\x1b[={};1u", self.keyboard.flags));
        if let Some(style) = self.cursor_style {
            let base = match style {
                CursorStyle::Block => 1,
                CursorStyle::Underline => 3,
                CursorStyle::Bar => 5,
            };
            out.push_str(&format!(
                "\x1b[{} q",
                base + u8::from(self.cursor_blink != Some(true))
            ));
        }
        out.into_bytes()
    }
}

#[derive(Default)]
pub struct TerminalModes {
    value: TerminalModesSnapshot,
    scanner: ControlSequenceScanner,
}

impl TerminalModes {
    pub fn snapshot(&self) -> TerminalModesSnapshot {
        let mut snapshot = self.value.clone();
        snapshot.parser = self.scanner.snapshot();
        snapshot
    }

    pub fn restore(&mut self, mut snapshot: TerminalModesSnapshot) -> Result<(), Error> {
        snapshot.validate()?;
        if snapshot.reclaimer.is_none() {
            snapshot.reclaimer = Some(ReclaimerSnapshot::default());
        }
        self.scanner.restore(snapshot.parser.clone());
        self.value = snapshot;
        Ok(())
    }

    pub fn feed(&mut self, bytes: &[u8]) {
        let value = &mut self.value;
        self.scanner.feed(bytes, |event| apply(value, event));
    }

    pub fn is_ground(&self) -> bool {
        self.scanner.is_ground()
    }

    pub fn insert(&self) -> bool {
        self.value.insert
    }

    /// Start a scan of retained bytes from the insert state their first byte met, so the line starts found in them are right.
    pub fn set_insert(&mut self, on: bool) {
        self.value.insert = on;
    }

    /// Manut AI calls this at the existing program boundary rather than installing shell hooks.
    pub fn note_shell_ready(&mut self) {
        self.value.reclaimer.as_mut().unwrap().note_shell_ready();
    }
    pub fn collect_disarm(&mut self) -> Option<Vec<u8>> {
        self.value.reclaimer.as_mut().unwrap().collect_disarm()
    }
    pub fn is_enabled(&self, mode: u16) -> bool {
        self.value.is_enabled(mode)
    }
    pub fn build_preamble(&self) -> Vec<u8> {
        self.value.build_preamble()
    }
}

fn apply(value: &mut TerminalModesSnapshot, event: ControlSequence) {
    match event {
        ControlSequence::Escape(sequence, final_byte) if sequence.is_empty() => {
            if final_byte == b'c' {
                *value = TerminalModesSnapshot::default();
            }
            if final_byte == b'=' || final_byte == b'>' {
                set_dec_mode(value, 66, final_byte == b'=');
            }
        }
        ControlSequence::Csi(sequence, final_byte) => apply_csi(value, &sequence, final_byte),
        ControlSequence::Osc(sequence) if sequence == "777;superset-shell-ready" => {
            value.reclaimer.as_mut().unwrap().note_shell_ready()
        }
        _ => {}
    }
}

fn apply_csi(value: &mut TerminalModesSnapshot, sequence: &str, final_byte: u8) {
    if sequence == "!" && final_byte == b'p' {
        let (mouse_mode, mouse_encoding, alternate) =
            (value.mouse_mode, value.mouse_encoding, value.alternate);
        *value = TerminalModesSnapshot {
            mouse_mode,
            mouse_encoding,
            alternate,
            ..Default::default()
        };
        return;
    }
    if final_byte == b'q' && sequence.ends_with(' ') {
        let code = &sequence[..sequence.len() - 1];
        if code.bytes().all(|b| b.is_ascii_digit()) {
            if let code @ 0..=6 =
                code.parse::<u8>()
                    .unwrap_or(if code.is_empty() { 0 } else { 255 })
            {
                value.cursor_style = Some(match code {
                    0..=2 => CursorStyle::Block,
                    3..=4 => CursorStyle::Underline,
                    _ => CursorStyle::Bar,
                });
                value.cursor_blink = Some(code == 0 || code % 2 == 1);
            }
        }
        return;
    }
    let (prefix, rest) = if sequence.starts_with(['?', '<', '=', '>']) {
        (sequence.as_bytes()[0], &sequence[1..])
    } else {
        (0, sequence)
    };
    if !rest.bytes().all(|b| b.is_ascii_digit() || b == b';') {
        return;
    }
    let params: Vec<u32> = rest
        .split(';')
        .take(32)
        .map(|s| {
            s.bytes().fold(0u32, |n, b| {
                n.saturating_mul(10)
                    .saturating_add(u32::from(b - b'0'))
                    .min(MAX_FLAGS)
            })
        })
        .collect();
    if final_byte == b'h' || final_byte == b'l' {
        for mode in params {
            if prefix == b'?' {
                if let Ok(mode) = u16::try_from(mode) {
                    set_dec_mode(value, mode, final_byte == b'h');
                }
            } else if prefix == 0 && mode == 4 {
                value.insert = final_byte == b'h';
            }
        }
    } else if final_byte == b'u' {
        let k = &mut value.keyboard;
        let stack = if value.alternate {
            &mut k.alt_stack
        } else {
            &mut k.main_stack
        };
        let flags = params[0];
        let reclaimer = value.reclaimer.as_mut().unwrap();
        match prefix {
            b'>' => {
                if stack.len() == 16 {
                    stack.remove(0);
                }
                stack.push(k.flags);
                k.flags = flags;
                reclaimer.note_arm(LeakableInputMode::Kitty, true);
            }
            b'<' => {
                for _ in 0..flags.max(1).min(stack.len() as u32) {
                    k.flags = stack.pop().unwrap_or(0);
                }
                if stack.is_empty() {
                    k.flags = 0;
                }
                reclaimer.note_arm(LeakableInputMode::Kitty, k.flags != 0);
            }
            b'=' => {
                reclaimer.note_arm(LeakableInputMode::Kitty, flags != 0);
                match params.get(1).copied().unwrap_or(1).max(1) {
                    1 => k.flags = flags,
                    2 => k.flags |= flags,
                    3 => k.flags &= !flags,
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

fn set_dec_mode(value: &mut TerminalModesSnapshot, mode: u16, enabled: bool) {
    let r = value.reclaimer.as_mut().unwrap();
    if MOUSE_MODES.contains(&mode) {
        r.note_arm(LeakableInputMode::Mouse, enabled);
    }
    if mode == 1004 {
        r.note_arm(LeakableInputMode::Focus, enabled);
    }
    if DEC_MODES.contains(&mode) {
        value.dec_modes.retain(|m| *m != mode);
        if enabled {
            value.dec_modes.push(mode);
        }
    } else if MOUSE_MODES.contains(&mode) {
        value.mouse_mode = if enabled { mode } else { 0 };
    } else if mode == 1006 || mode == 1016 {
        value.mouse_encoding = if enabled { mode } else { 0 };
    } else if [47, 1047, 1049].contains(&mode) {
        let k = &mut value.keyboard;
        if enabled {
            k.main_flags = k.flags;
            k.flags = k.alt_flags;
        } else {
            k.alt_flags = k.flags;
            k.flags = k.main_flags;
        }
        value.alternate = enabled;
    }
}

#[cfg(test)]
mod tests;

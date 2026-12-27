//! Wait for calm: compare small local pictures and look or click only once the window has settled, two seconds at most
//! (item 408, `docs/computer-use.md`).
//!
//! Adapted from Freefall (`walidboulanouar/freefall` at `b619728`, MIT: `src/freefall/brain/settle.py` and
//! `app/Sources/FreefallClient/FrameGate.swift`).
//!
//! - Samples small frames locally (never sent over the network) and feeds them through [`FrameGate`].
//! - Ignores thin blinking-caret / focus-ring changes (`<= CARET_PX`) and pre-existing churn areas.
//! - Waits until the window has been still for [`QUIET_MS`] (300 ms), bounded strictly by [`MAX_SETTLE_MS`] (2,000 ms).
//! - Aborts immediately when Stop, take over or redirect raises the room's run number.

use std::time::{Duration, Instant};

use super::capture::{FrameGate, RgbaFrame};

/// No real non-caret change for this long means the window has settled (Freefall `QUIET_S = 0.3`).
pub const QUIET_MS: u64 = 300;

/// Hard cap on waiting for calm: two seconds at most.
pub const MAX_SETTLE_MS: u64 = 2_000;

/// Interval between local frame samples while settling.
pub const POLL_MS: u64 = 60;

/// A changed area this thin (px) is a blinking caret or focus ring, not a moving window (Freefall `CARET_PX = 4`).
pub const CARET_PX: i32 = 4;

/// Result of waiting for a window to settle.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SettleOutcome {
    /// Window stayed calm for `QUIET_MS` within the 2-second cap.
    Calm { frames_checked: usize },
    /// Window was still moving when the 2-second cap elapsed (must never be clicked).
    StillMoving { frames_checked: usize, changed_rect: [i32; 4] },
    /// Aborted early because Stop, take over or redirect fired.
    Aborted,
    /// Desk could not supply frames (e.g. Screen capture off): pixel settling unavailable.
    Unavailable,
}

pub(crate) fn is_caret_rect(r: [i32; 4]) -> bool {
    r[2].min(r[3]) <= CARET_PX
}

/// Waits for a window to settle using real wall-clock sleep, capped at [`MAX_SETTLE_MS`] (2 seconds).
/// `sample` receives the remaining time budget so native captures stay inside the 2-second cap.
pub fn wait_for_calm<S, A>(sample: S, should_abort: A) -> SettleOutcome
where
    S: FnMut(Duration) -> Option<RgbaFrame>,
    A: Fn() -> bool,
{
    let start = Instant::now();
    wait_for_calm_with_clock(
        sample,
        should_abort,
        || start.elapsed().as_millis() as u64,
        |ms| std::thread::sleep(Duration::from_millis(ms)),
        QUIET_MS,
        MAX_SETTLE_MS,
        POLL_MS,
    )
}

/// Pure clock-injected implementation so tests drive real frame-change timelines in milliseconds without sleeping.
pub fn wait_for_calm_with_clock<S, A, N, L>(
    mut sample: S,
    should_abort: A,
    mut now_ms: N,
    mut sleep_ms: L,
    quiet_ms: u64,
    max_settle_ms: u64,
    poll_ms: u64,
) -> SettleOutcome
where
    S: FnMut(Duration) -> Option<RgbaFrame>,
    A: Fn() -> bool,
    N: FnMut() -> u64,
    L: FnMut(u64),
{
    if should_abort() {
        return SettleOutcome::Aborted;
    }
    // Start the 2-second cap BEFORE the first capture so slow frame capture time counts against the deadline.
    let start = now_ms();
    let Some(first) = sample(Duration::from_millis(max_settle_ms)) else {
        return if should_abort() { SettleOutcome::Aborted } else { SettleOutcome::Unavailable };
    };
    if should_abort() {
        return SettleOutcome::Aborted;
    }
    if !first.valid() {
        return SettleOutcome::Unavailable;
    }
    if now_ms().saturating_sub(start) >= max_settle_ms {
        // Zero frame pairs were compared, so we cannot claim the window is calm.
        return SettleOutcome::Unavailable;
    }
    let mut gate = FrameGate::default();
    let g0 = FrameGate::grid_rgba(&first.pixels, first.width as usize, first.height as usize);
    let _ = gate.feed(&g0, first.width as i32, first.height as i32);

    let mut last_change_at = now_ms();
    let mut last_changed_rect = [0i32; 4];
    let mut saw_real_change = false;
    let mut frames_checked = 1usize;
    let mut last_region = first.region;

    loop {
        if should_abort() {
            return SettleOutcome::Aborted;
        }
        let elapsed = now_ms().saturating_sub(start);
        if elapsed >= max_settle_ms {
            return if saw_real_change {
                SettleOutcome::StillMoving { frames_checked, changed_rect: last_changed_rect }
            } else if frames_checked < 2 {
                SettleOutcome::Unavailable
            } else {
                SettleOutcome::Calm { frames_checked }
            };
        }
        let remaining = max_settle_ms.saturating_sub(elapsed);
        sleep_ms(poll_ms.min(remaining));
        if should_abort() {
            return SettleOutcome::Aborted;
        }
        let rem_for_capture = max_settle_ms.saturating_sub(now_ms().saturating_sub(start));
        if rem_for_capture == 0 {
            return if saw_real_change {
                SettleOutcome::StillMoving { frames_checked, changed_rect: last_changed_rect }
            } else if frames_checked < 2 {
                SettleOutcome::Unavailable
            } else {
                SettleOutcome::Calm { frames_checked }
            };
        }
        let Some(frame) = sample(Duration::from_millis(rem_for_capture)).filter(|f| f.valid()) else {
            if should_abort() {
                return SettleOutcome::Aborted;
            }
            // Fail closed if motion was already detected before capture dropped out.
            return if saw_real_change {
                SettleOutcome::StillMoving { frames_checked, changed_rect: last_changed_rect }
            } else {
                SettleOutcome::Unavailable
            };
        };
        if should_abort() {
            return SettleOutcome::Aborted;
        }
        frames_checked += 1;
        let t = now_ms();

        // A window whose screen bounds moved or resized is actively moving even if its inner pixels stayed constant.
        let region_moved = (0..4).any(|k| (frame.region[k] - last_region[k]).abs() >= 1.0);
        if region_moved {
            last_region = frame.region;
            saw_real_change = true;
            last_change_at = t;
            last_changed_rect = [0, 0, frame.width as i32, frame.height as i32];
            let g = FrameGate::grid_rgba(&frame.pixels, frame.width as usize, frame.height as usize);
            gate.reset();
            let _ = gate.feed(&g, frame.width as i32, frame.height as i32);
            continue;
        }

        let g = FrameGate::grid_rgba(&frame.pixels, frame.width as usize, frame.height as usize);
        if let Some(changed) = gate.feed(&g, frame.width as i32, frame.height as i32) {
            if !is_caret_rect(changed) {
                saw_real_change = true;
                last_change_at = t;
                last_changed_rect = changed;
                continue;
            }
        }

        // Still frame (or only caret): if no change happened yet on two samples, settle quickly once quiet_ms elapsed.
        if t.saturating_sub(last_change_at) >= quiet_ms {
            return SettleOutcome::Calm { frames_checked };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn solid_frame(v: u8, region: [f64; 4]) -> RgbaFrame {
        RgbaFrame::new_solid(256, 160, region, [v, v, v, 255])
    }

    #[test]
    fn calm_window_settles_quickly() {
        let clock = Cell::new(0u64);
        let outcome = wait_for_calm_with_clock(
            |_| Some(solid_frame(200, [0.0, 0.0, 256.0, 160.0])),
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert!(matches!(outcome, SettleOutcome::Calm { .. }), "{outcome:?}");
        assert!(clock.get() < MAX_SETTLE_MS);
    }

    #[test]
    fn briefly_animating_window_waits_then_settles_within_two_seconds() {
        let clock = Cell::new(0u64);
        let step = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |_| {
                let s = step.get();
                step.set(s + 1);
                // Changes for first 4 frames, then holds steady.
                let shade = if s < 4 { (50 + s * 40) as u8 } else { 210 };
                Some(solid_frame(shade, [0.0, 0.0, 256.0, 160.0]))
            },
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert!(matches!(outcome, SettleOutcome::Calm { frames_checked } if frames_checked >= 5), "{outcome:?}");
        assert!(clock.get() < MAX_SETTLE_MS);
    }

    #[test]
    fn continuously_moving_window_reports_still_moving_at_two_second_cap() {
        let clock = Cell::new(0u64);
        let step = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |_| {
                let s = step.get();
                step.set(s + 1);
                let shade = if s % 2 == 0 { 40 } else { 220 };
                Some(solid_frame(shade, [0.0, 0.0, 256.0, 160.0]))
            },
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert!(matches!(outcome, SettleOutcome::StillMoving { .. }), "{outcome:?}");
        assert_eq!(clock.get(), MAX_SETTLE_MS);
    }

    #[test]
    fn shifting_window_bounds_reports_still_moving() {
        let clock = Cell::new(0u64);
        let step = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |_| {
                let s = step.get();
                step.set(s + 1);
                Some(solid_frame(200, [(s as f64) * 5.0, 80.0, 256.0, 160.0]))
            },
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert!(matches!(outcome, SettleOutcome::StillMoving { .. }), "{outcome:?}");
    }

    #[test]
    fn thin_blinking_caret_does_not_prevent_settling() {
        let clock = Cell::new(0u64);
        let step = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |_| {
                let s = step.get();
                step.set(s + 1);
                let mut f = solid_frame(240, [0.0, 0.0, 256.0, 160.0]);
                // 2px wide blinking caret (<= CARET_PX = 4).
                if s % 2 == 1 {
                    for y in 40..56 {
                        for x in 100..102 {
                            let idx = (y * 256 + x) * 4;
                            f.pixels[idx..idx + 4].copy_from_slice(&[0, 0, 0, 255]);
                        }
                    }
                }
                Some(f)
            },
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert!(matches!(outcome, SettleOutcome::Calm { .. }), "{outcome:?}");
    }

    #[test]
    fn abort_flag_stops_waiting_immediately() {
        let clock = Cell::new(0u64);
        let calls = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |_| Some(solid_frame(100, [0.0, 0.0, 256.0, 160.0])),
            || {
                let c = calls.get();
                calls.set(c + 1);
                c >= 2
            },
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert_eq!(outcome, SettleOutcome::Aborted);
    }

    #[test]
    fn dropped_frame_after_motion_returns_still_moving() {
        let clock = Cell::new(0u64);
        let step = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |_| {
                let s = step.get();
                step.set(s + 1);
                match s {
                    0 => Some(solid_frame(40, [0.0, 0.0, 256.0, 160.0])),
                    1 => Some(solid_frame(220, [0.0, 0.0, 256.0, 160.0])),
                    _ => None,
                }
            },
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert!(matches!(outcome, SettleOutcome::StillMoving { frames_checked: 2, .. }), "{outcome:?}");
    }

    #[test]
    fn slow_first_capture_counts_against_two_second_cap() {
        let clock = Cell::new(0u64);
        let calls = Cell::new(0usize);
        let outcome = wait_for_calm_with_clock(
            |budget| {
                assert_eq!(budget, Duration::from_millis(MAX_SETTLE_MS));
                calls.set(calls.get() + 1);
                // First capture itself takes 2.1 seconds, exhausting the 2-second cap immediately.
                clock.set(clock.get() + 2_100);
                Some(solid_frame(120, [0.0, 0.0, 256.0, 160.0]))
            },
            || false,
            || clock.get(),
            |ms| clock.set(clock.get() + ms),
            QUIET_MS,
            MAX_SETTLE_MS,
            POLL_MS,
        );
        assert_eq!(calls.get(), 1);
        assert_eq!(outcome, SettleOutcome::Unavailable);
    }

    #[test]
    fn copied_code_opens_no_network_connection() {
        let src = include_str!("settle.rs");
        let code: String = src
            .split("#[cfg(test)]\nmod tests")
            .next()
            .unwrap()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for banned in ["TcpStream", "TcpListener", "UdpSocket", "UnixStream", "UnixListener", "reqwest", "hyper", "http://", "https://", "std::net", "curl"] {
            assert!(!code.contains(banned), "unexpected network token {banned} in settle.rs");
        }
    }
}

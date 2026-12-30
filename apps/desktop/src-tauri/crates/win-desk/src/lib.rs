//! Read-only Windows UI Automation window reader for Manut AI (item 413).
//!
//! This crate only reads window trees; it contains no clicking, typing,
//! focusing, window-message posting, screen capture, networking, file writing,
//! or process launching. It is not wired into the desktop app yet.
//!
//! Pure modules (`types`, `privacy`, `policy`, `winlist`, `uia`, and the
//! bounded timeout runner below) compile and test on every OS. The `win` module
//! calls Windows APIs and compiles on Windows only.

pub mod policy;
pub mod privacy;
pub mod types;
pub mod uia;
pub mod winlist;

#[cfg(windows)]
pub mod win;

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::time::Duration;

use crate::types::ReadError;

/// Default per-window time limit for a UI Automation read.
pub const DEFAULT_WINDOW_TIMEOUT: Duration = Duration::from_secs(3);

/// Maximum number of UI Automation worker threads allowed in flight at once.
/// Prevents unbounded thread growth if a caller repeatedly queries hung windows.
pub const MAX_INFLIGHT_WORKERS: usize = 4;

/// Bounded worker counter ensuring a hung window read cannot leak unlimited OS
/// threads.
#[derive(Debug, Clone)]
pub struct WorkerBudget {
    inflight: Arc<AtomicUsize>,
    limit: usize,
}

impl Default for WorkerBudget {
    fn default() -> Self {
        Self::new(MAX_INFLIGHT_WORKERS)
    }
}

impl WorkerBudget {
    pub fn new(limit: usize) -> Self {
        Self {
            inflight: Arc::new(AtomicUsize::new(0)),
            limit,
        }
    }

    pub fn inflight(&self) -> usize {
        self.inflight.load(Ordering::Acquire)
    }

    fn try_acquire(&self) -> Option<WorkerSlot> {
        let mut cur = self.inflight.load(Ordering::Acquire);
        loop {
            if cur >= self.limit {
                return None;
            }
            match self
                .inflight
                .compare_exchange(cur, cur + 1, Ordering::AcqRel, Ordering::Acquire)
            {
                Ok(_) => {
                    return Some(WorkerSlot {
                        inflight: Arc::clone(&self.inflight),
                    });
                }
                Err(next) => cur = next,
            }
        }
    }

    /// Run `work` on a dedicated OS thread with a hard wall-clock `timeout`.
    /// A hung worker returns `Err(ReadError::TimedOut)` immediately at the
    /// deadline instead of blocking the caller.
    pub fn run_with_timeout<T, F>(&self, timeout: Duration, work: F) -> Result<T, ReadError>
    where
        T: Send + 'static,
        F: FnOnce() -> Result<T, ReadError> + Send + 'static,
    {
        let slot = self.try_acquire().ok_or(ReadError::WorkerPoolBusy)?;
        let (tx, rx) = sync_channel(1);
        let spawned = std::thread::Builder::new()
            .name("win-desk-uia".into())
            .spawn(move || {
                let _slot = slot;
                let outcome = work();
                let _ = tx.send(outcome);
            });
        if spawned.is_err() {
            return Err(ReadError::WorkerSpawnFailed);
        }
        match rx.recv_timeout(timeout) {
            Ok(result) => result,
            Err(RecvTimeoutError::Timeout) => Err(ReadError::TimedOut),
            Err(RecvTimeoutError::Disconnected) => Err(ReadError::WorkerDisconnected),
        }
    }
}

struct WorkerSlot {
    inflight: Arc<AtomicUsize>,
}

impl Drop for WorkerSlot {
    fn drop(&mut self) {
        self.inflight.fetch_sub(1, Ordering::AcqRel);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    #[test]
    fn worker_returns_fast_result_and_releases_slot() {
        let budget = WorkerBudget::new(2);
        let value = budget
            .run_with_timeout(Duration::from_secs(2), || Ok(42usize))
            .expect("fast work succeeds");
        assert_eq!(value, 42);
        // Wait briefly on a second job to confirm slot is released.
        let second = budget
            .run_with_timeout(Duration::from_secs(2), || Ok(99usize))
            .expect("slot reused");
        assert_eq!(second, 99);
    }

    #[test]
    fn hung_worker_hits_timeout_and_respects_worker_limit() {
        let budget = WorkerBudget::new(1);
        let (release_tx, release_rx) = channel::<()>();
        let err = budget
            .run_with_timeout(Duration::from_millis(80), move || {
                // Blocks on channel until released after the timeout assertion.
                let _ = release_rx.recv_timeout(Duration::from_secs(5));
                Ok(())
            })
            .unwrap_err();
        assert_eq!(err, ReadError::TimedOut);

        // Limit + 1 while the first worker is still held returns WorkerPoolBusy.
        let busy = budget
            .run_with_timeout(Duration::from_millis(80), || Ok(()))
            .unwrap_err();
        assert_eq!(busy, ReadError::WorkerPoolBusy);

        // Release the blocked worker and confirm the slot drains back to zero.
        let _ = release_tx.send(());
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while budget.inflight() != 0 && std::time::Instant::now() < deadline {
            std::thread::yield_now();
        }
        assert_eq!(budget.inflight(), 0);
    }

    #[test]
    fn worker_panic_returns_disconnected_and_releases_slot() {
        let budget = WorkerBudget::new(1);
        let err = budget
            .run_with_timeout(Duration::from_secs(2), || -> Result<(), ReadError> {
                panic!("simulated worker failure");
            })
            .unwrap_err();
        assert_eq!(err, ReadError::WorkerDisconnected);
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        while budget.inflight() != 0 && std::time::Instant::now() < deadline {
            std::thread::yield_now();
        }
        assert_eq!(budget.inflight(), 0);
    }
}

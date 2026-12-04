#!/usr/bin/env python3
"""The lead's day scheduler (3 Dec 2026): keeps every helper account busy without the lead watching.

Every few minutes it reads each tracked helper's newest report in /tmp/lead-cc/claude. A helper whose newest run
stopped at an account's limit is resumed, with its own session (every account's `projects` links to
~/.claude/projects), on another account that is not known to be limited and runs fewer than MAX helpers. The limit
message names its reset ("resets 4:20am (Asia/Bangkok)", "resets Dec 6 at 5am (Asia/Bangkok)"), so the account is left
alone until then. A helper that is running, finished, or stopped for any other reason is left alone.

Tracked helpers are lines of /tmp/lead-cc/day-helpers.txt, read again each round, in priority order:
    base|worktree folder name|model|brief file
The account a run used is in <report>.acct beside its report; this script writes one for each run it starts.
Never sub3 (the lead's own account, ~/.claude-info) and never Fronk's (~/.claude-fronk*): they are not in ACCOUNTS.
Log: /tmp/lead-cc/day-scheduler.log.
"""
import datetime as dt
import glob
import json
import os
import re
import subprocess
import time

ACCOUNTS = ["sub2", "sub20", "sub5"]  # 4 Dec: `it` refuses, sub6 is sub20's person, sub3 is the lead's; /tmp/lead-cc/day-accounts.txt overrides
MAX = 4
ROUND = 300
T = os.environ.get("WORKTREES", os.path.expanduser("~/.t3/worktrees/manut-ai"))
R = "/tmp/lead-cc/claude"
BKK = dt.timezone(dt.timedelta(hours=7))
blocked = {"sub4": dt.datetime(2026, 12, 6, 5, 0, tzinfo=BKK)}


def log(msg):
    with open("/tmp/lead-cc/day-scheduler.log", "a") as f:
        f.write(f"{dt.datetime.now(dt.timezone.utc):%H:%M:%SZ} {msg}\n")


def accounts():
    """The accounts file, when it exists, overrides the list (so sub5 and sub6 join without a restart)."""
    try:
        names = [a.strip() for a in open("/tmp/lead-cc/day-accounts.txt") if a.strip() and not a.startswith("#")]
        return [a for a in names if not a.startswith("fronk") and a not in ("info", "sub3")]
    except FileNotFoundError:
        return ACCOUNTS


def runs(base):
    files = glob.glob(f"{R}/{base}.json") + glob.glob(f"{R}/{base}-*.json")
    return sorted(files, key=os.path.getmtime)


def reap():
    """Collect every child this scheduler started that has ended. Without this a finished helper stays a zombie, which
    os.kill(pid, 0) still answers for, so its slot never frees (the other lead session found it on 3 Dec: two finished
    runs counted as running kept item278d waiting)."""
    while True:
        try:
            pid, _ = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return
        if pid == 0:
            return


def alive(report):
    """A run is alive while its process is, and only until its report is written: claude writes the report once, as it
    exits, so a written report means the run is over even when its PID was reused by another process."""
    try:
        if os.path.getsize(report) > 0:
            return False
    except OSError:
        pass
    try:
        pid = int(open(report[:-5] + ".pid").read().strip())
        os.kill(pid, 0)
        return True
    except (OSError, ValueError):
        return False


def acct_of(report):
    try:
        return open(report[:-5] + ".acct").read().strip()
    except FileNotFoundError:
        return None


def reset_time(text, seen):
    """When the limit in `text` ends, from the report's own time `seen` (Bangkok words, as Claude prints them)."""
    m = re.search(r"resets (?:([A-Z][a-z]{2}) (\d{1,2}) at )?(\d{1,2})(?::(\d{2}))?\s*([ap]m)", text)
    if not m:
        return seen + dt.timedelta(hours=1)
    mon, day, hour, minute, ampm = m.groups()
    h = int(hour) % 12 + (12 if ampm == "pm" else 0)
    local = seen.astimezone(BKK)
    if mon:
        month = dt.datetime.strptime(mon, "%b").month
        at = local.replace(month=month, day=int(day), hour=h, minute=int(minute or 0), second=0, microsecond=0)
    else:
        at = local.replace(hour=h, minute=int(minute or 0), second=0, microsecond=0)
        if at <= local:
            at += dt.timedelta(days=1)
    return at + dt.timedelta(minutes=2)


def state(base):
    files = runs(base)
    if not files:
        return "none", None, None
    newest = files[-1]
    if alive(newest):
        return "running", newest, None
    try:
        j = json.load(open(newest))
    except (OSError, ValueError):
        return "other", newest, None
    text = str(j.get("result", ""))
    if j.get("is_error") and re.search(r"limit", text, re.I):
        return "limit", newest, j
    return "other", newest, j


def running_on(acct, helpers):
    n = 0
    for base, *_ in helpers:
        st, newest, _ = state(base)
        if st == "running" and acct_of(newest) == acct:
            n += 1
    return n


def session_of(base):
    for f in reversed(runs(base)):
        try:
            sid = json.load(open(f)).get("session_id")
        except (OSError, ValueError):
            continue
        if sid:
            return sid
    return None


def one_round():
    reap()
    try:
        helpers = [l.strip().split("|") for l in open("/tmp/lead-cc/day-helpers.txt") if l.strip() and not l.startswith("#")]
    except FileNotFoundError:
        return
    now = dt.datetime.now(dt.timezone.utc)
    # Learn which accounts are limited, from every tracked helper's newest limit report.
    for base, *_ in helpers:
        st, newest, j = state(base)
        if st == "limit":
            acct = acct_of(newest)
            if acct:
                seen = dt.datetime.fromtimestamp(os.path.getmtime(newest), dt.timezone.utc)
                until = reset_time(str(j.get("result", "")), seen)
                if until > now and (acct not in blocked or blocked[acct] < until):
                    blocked[acct] = until
                    log(f"{acct} limited until {until.astimezone(dt.timezone.utc):%d %b %H:%MZ} ({base})")
    for base, wt, model, brief in helpers:
        st, newest, j = state(base)
        if st != "limit":
            continue
        free = [a for a in accounts() if (a not in blocked or blocked[a] <= now) and running_on(a, helpers) < MAX]
        if not free:
            log("no account free this round")
            return
        acct = min(free, key=lambda a: running_on(a, helpers))
        sid = session_of(base)
        if not sid:
            log(f"{base}: no session id")
            continue
        name = f"{base}-d{now.astimezone(BKK):%H%M}"
        prompt = f"/tmp/lead-cc/continue-{name}.md"
        with open(prompt, "w") as f:
            f.write(
                "Your last turn stopped at your account's limit; you now continue on another of the owner's Claude "
                f"accounts. Carry on where you left off: your instructions are in your earlier messages (if you cannot see "
                f"them, read {brief}). Check `git status` first for anything half done. alpha may have moved since you "
                "started; merge `origin/alpha` at the end as your instructions say.\n")
        cfg = os.path.expanduser(f"~/.claude-{acct}")
        p = subprocess.Popen([os.path.join(os.path.dirname(os.path.abspath(__file__)), "claude-resume.sh"), f"{T}/{wt}", prompt, name, cfg, sid, model],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        open(f"{R}/{name}.pid", "w").write(str(p.pid))
        open(f"{R}/{name}.acct", "w").write(acct)
        log(f"resumed {base} as {name} on {acct} ({model})")
        time.sleep(5)


if __name__ == "__main__":
    log("day scheduler started")
    end = time.time() + 16 * 3600
    while time.time() < end:
        try:
            one_round()
        except Exception as e:  # one bad round must not end the day
            log(f"round failed: {e!r}")
        time.sleep(ROUND)
    log("day scheduler finished")

# Write to CodeRabbit's standard

CodeRabbit reviews every pull request into `alpha`, and it reads this folder as the repository's coding guidelines. These
rules come from its 2,230 findings on 212 pull requests up to 6 Dec 2026 (`.claude/skills/coderabbit-standard/`). They
are the mistakes it finds again and again here. A pull request had a median of three review rounds with findings, and
each round costs a fixer, a CI run and a wait, so write to these rules the first time. The files beside this
one add the rules for the user interface, Rust, the API, scripts and docs, and each loads when you work in that area.

1. **A late answer changes nothing.** Every async step that writes state takes a generation number (or an
   `AbortController`) before its `await`, and its result is dropped unless that generation is still the latest. Unmount,
   sign-out, a workspace switch, a member's removal and a dialog's close each invalidate their own pending work. 282
   findings.
2. **A failure leaves things as they were.** Before an attempt that can fail, capture the exact prior state (the draft,
   the selection, the list, the busy flag). On a failure that is known to have changed nothing (a refusal, a local
   error, a request that never left), restore exactly that, with an error and a way to retry. When the outcome is
   unknown (the request went out and its answer was lost), do not restore or retry: keep it as unknown and re-read
   first (rule 7). Clear busy flags in `finally`. Say "Saved" or "Sent" only after the write resolves. Never replace a good list with an empty
   one because a read failed: "the read failed" and "there is nothing" are two states, shown differently. 267 findings.
3. **A second delivery does nothing.** Every effect, message and request has a stable id, recorded before the effect
   runs. A replay, retry or reload checks the record and skips what is done, and a handler run twice gives the same state
   and no second send, notice or count. Replayed history never reaches a callback that acts, except a turn-end notice that no
   page has taken yet: the core gives that notice once (`takeNotice` in `sessions.ts`), and the turn end's outbox work stays
   with the live page. 222 findings.
4. **Check again after you wait.** A grant, an ownership, an admission or a scope checked before an `await` is checked
   again after it, right before the action. Capture the workspace, chat or ask generation before the first `await` and
   compare it after the last. Bind a decision to the exact thing it covered: the head commit, the ask generation, the
   executable's path and hash. 74 findings, 31 of them Major.
5. **Key by workspace.** Every cache, map, draft and pending operation is keyed by the workspace (or shop or account) id
   as well as the entity's, and every request carries that id. A switch resets the workspace's state in one function.
   75 findings.
6. **Every limit is named.** Every buffer, queue, read, response, scan and polling loop has a named constant limit and a
   decided behaviour at it (refuse, truncate with a notice, or drop the oldest). Measure in the receiver's unit (UTF-8
   bytes for files and native names, UTF-16 units for a text box). Test the limit plus one. 94 findings.
7. **Say only what is known.** An outcome is confirmed, refused or unknown. "Queued" is not "delivered", "authorised" is
   not "sent", and a lost response is "we could not confirm", never "nothing changed". 83 findings.
8. **A test must be able to fail.** Before committing a regression test, take the fix out and watch it fail. Wait on a
   signal, never a sleep. Control the clock, and keep tests off the host's zone and time of day. Assert the exact
   outcome: the text, the count, where focus is. A race test interleaves the two operations and resolves the late one
   last. 171 findings.
9. **Match every input shape.** Before writing a parser, matcher or gate, list the input shapes it must take and test
   each. Prefer a real parser to a regex. A gate that finds no evidence fails, and anything unrecognised is refused. 166
   findings.
10. **Docs move with the code.** A change to a limit, a status code, a retry or an undo updates the doc and the decision
    in the same commit; grep the docs for the old value. Write a guarantee with its exceptions, and check the code before
    writing "every", "never" or "all". 153 findings.

Security, which is fewer findings (147 of 2,230) and 103 of the 593 Major ones, 17 percent:

- **Private text stays private.** A secret or a person's private text never reaches a log, a URL, history, a test's
  output or another person's screen. Redact before truncating. A masker carries its state across every chunk, line and
  handover, and masks what it holds when a hold expires. 58 findings, 45 Major.
- **Sign-out clears everything, once.** One cleanup function, independent of any screen still being mounted, cancels
  pending writes first, then wipes, then clears what is shown. A completion from an older session is dropped. 52
  findings, 25 Major.
- **Privileged actions fail closed.** Read the grant at the moment of use. Check the caller (the main window, the owner)
  in the handler itself. A missing record, an unreadable file or an unknown command means refuse. Every send, post,
  payment and delete goes through an approval and `packages/approval-core`. 37 findings, 33 Major.

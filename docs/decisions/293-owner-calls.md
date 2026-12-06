# Item 293: the product calls the documents left to the owner, built as rules

The owner answered on 6 Dec 2026 ("yes to all", `docs/decisions/2026-12-06-owner-answers.md`). The rows below are the
calls made while building those answers.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | Reads that reach a service the person is signed in to but run none of the project's code (`gh pr list`, `kubectl get pods`, `helm list`, `npm view`) stay reads, and the checks (tests, type checks) still never ask | The question the owner answered named `terraform plan`, `pulumi preview`, `go list -m all` and code the project runs; moving every signed-in read and every check would change most of what Kit does alone, and "reading and checks never ask" is the asking table's own rule, with item 287 deciding when an edited test asks. Left for later in `docs/code-editor.md` | Claude | Move them in `command/` with rows in the same item-293 test |
| 6 Dec 2026 | `terraform plan`, `tofu plan` and `pulumi preview` read as `unknown` with their own words (`kit.say.runsProject`), not as a change or a check; a saved plan (`-out`, `--save-plan`) the same | `unknown` is the one kind no level lets go alone and no kept rule covers; a change would go alone at Edits and safe commands, which would leave a saved plan looser than a plain one | Claude | `runsProject` in `command/deploy.ts` |
| 6 Dec 2026 | `go list -m all` asks as a send; `go list -m` and `go list ./...` stay reads | `-m all` needs every module's go.mod, which go fetches through the proxy when the cache lacks it; the other two read only the main module and the folder | Claude | The `-m all` line in `command/languages.ts` |

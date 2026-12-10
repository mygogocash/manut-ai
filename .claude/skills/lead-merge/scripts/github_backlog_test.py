"""Tests for github-backlog.py's project board sync: it reads the board once and changes only what differs, so a sync of an
unchanged plan makes no GitHub calls past the listing (on 2 Dec 2026 re-setting every item ran out the owner's hourly
GraphQL limit). No network: `gh` is replaced. Run: python3 .claude/skills/lead-merge/scripts/github_backlog_test.py"""
import importlib.util
import pathlib
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("github_backlog", HERE / "github-backlog.py")
gb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gb)

A, B, C = (f"https://github.com/mygogocash/manut-ai/issues/{n}" for n in (1, 2, 3))
IN_FLIGHT, READY, DONE = gb.GROUPS["started"][2], gb.GROUPS["ready"][2], gb.DONE_OPTION
K = gb.issue_key  # a board as board_now keys it


class BoardChanges(unittest.TestCase):
    def test_an_item_already_right_costs_no_call(self):
        self.assertEqual(gb.board_changes({K(A): (READY, "Todo"), K(B): (DONE, "Done")}, [(A, READY), (B, DONE)], gb.STATUS), [])

    def test_an_item_not_on_the_board_is_added_and_both_fields_set(self):
        self.assertEqual(gb.board_changes({}, [(A, IN_FLIGHT)], gb.STATUS), [
            ("item-add", A, None, None), ("item-edit", A, "Backlog", IN_FLIGHT), ("item-edit", A, "Status", "In Progress")])

    def test_only_the_fields_that_differ_are_set(self):
        self.assertEqual(gb.board_changes({K(A): (READY, "Todo")}, [(A, DONE)], gb.STATUS),
                         [("item-edit", A, "Backlog", DONE), ("item-edit", A, "Status", "Done")])
        self.assertEqual(gb.board_changes({K(B): (IN_FLIGHT, "Todo")}, [(B, IN_FLIGHT)], gb.STATUS),
                         [("item-edit", B, "Status", "In Progress")])

    def test_an_item_on_the_board_with_no_values_yet_gets_both(self):
        self.assertEqual(gb.board_changes({K(A): (None, None)}, [(A, READY)], gb.STATUS),
                         [("item-edit", A, "Backlog", READY), ("item-edit", A, "Status", "Todo")])

    def test_items_the_plan_does_not_name_are_left_alone(self):
        self.assertEqual(gb.board_changes({K(C): (READY, "Todo")}, [], gb.STATUS), [])

    def test_an_item_listed_in_another_url_form_is_the_same_item(self):
        board = {gb.issue_key("https://api.github.com/repos/mygogocash/manut-ai/issues/1"): (READY, "Todo"),
                 gb.issue_key("https://github.com/MyGoGoCash/manut-ai/issues/2/"): (DONE, "Done")}
        self.assertEqual(gb.board_changes(board, [(A, READY), (B, DONE)], gb.STATUS), [])


class IssueKey(unittest.TestCase):
    def test_the_web_and_api_forms_of_one_issue_or_pull_request_share_a_key(self):
        for url in (A, A + "/", A.upper().replace("HTTPS://GITHUB.COM", "https://github.com"),
                    "https://api.github.com/repos/mygogocash/manut-ai/issues/1", A + "#issuecomment-5"):
            self.assertEqual(gb.issue_key(url), "mygogocash/manut-ai#1", url)
        self.assertEqual(gb.issue_key("https://github.com/mygogocash/manut-ai/pull/7"),
                         gb.issue_key("https://api.github.com/repos/mygogocash/manut-ai/pulls/7"))

    def test_the_same_number_in_another_repository_is_another_item(self):
        self.assertNotEqual(gb.issue_key(A), gb.issue_key("https://github.com/mygogocash/other/issues/1"))

    def test_a_url_of_no_known_form_keys_as_itself(self):
        self.assertEqual(gb.issue_key("https://example.com/x"), "https://example.com/x")


class BoardNow(unittest.TestCase):
    def listing(self, items, total=None):
        return {"items": items, "totalCount": len(items) if total is None else total}

    def test_field_keys_are_read_without_case_and_drafts_left_out(self):
        board = self.listing([
            {"content": {"type": "Issue", "url": A}, "backlog": READY, "status": "Todo"},
            {"content": {"type": "Issue", "url": B}, "Backlog": DONE, "Status": "Done"},
            {"content": {"type": "DraftIssue", "title": "a note"}, "status": "Todo"},
            {"content": {"type": "Issue", "url": C}},
        ])
        with mock.patch.object(gb, "gh", return_value=board) as gh:
            self.assertEqual(gb.board_now(), {K(A): (READY, "Todo"), K(B): (DONE, "Done"), K(C): (None, None)})
        self.assertIn("item-list", gh.call_args.args)

    def test_a_listing_cut_short_stops_the_sync(self):
        board = self.listing([{"content": {"url": A}, "backlog": READY, "status": "Todo"}], total=2)
        with mock.patch.object(gb, "gh", return_value=board):
            with self.assertRaises(SystemExit):
                gb.board_now()

    def test_without_a_total_a_listing_at_the_limit_stops_the_sync_and_a_shorter_one_is_whole(self):
        item = {"content": {"url": A}, "backlog": READY, "status": "Todo"}
        with mock.patch.object(gb, "BOARD_LIMIT", 2):
            with mock.patch.object(gb, "gh", return_value={"items": [item, dict(item)]}):
                with self.assertRaises(SystemExit):
                    gb.board_now()
            with mock.patch.object(gb, "gh", return_value={"items": [item]}):
                self.assertEqual(gb.board_now(), {K(A): (READY, "Todo")})


class WorkingBranch(unittest.TestCase):
    """alpha is the working branch since the owner's word of 2 Dec 2026, and pilot/week-1 is frozen: an issue links the
    docs on alpha, tells a builder to start from alpha and merge it, and counts a branch's own commits from it."""

    def test_the_docs_are_linked_on_alpha(self):
        self.assertEqual(gb.WORKING, "alpha")
        self.assertEqual(gb.BLOB, f"https://github.com/{gb.REPO}/blob/alpha")

    def test_a_builder_starts_from_alpha_and_merges_it_never_pilot(self):
        started = gb.how_to({"id": "196", "branch": "chore/one-pr-per-ticket"}, "started", "")
        ready = gb.how_to({"id": "196"}, "ready", "")
        self.assertIn("merge `origin/alpha` into it", started)
        self.assertIn("From the newest `alpha`: `.claude/skills/lead-merge/scripts/start-item.sh 196", ready)
        self.assertIn("merge `origin/alpha`, push", ready)
        self.assertNotIn("pilot", started + ready)

    def test_a_builder_opens_the_item_s_one_pull_request_with_open_pr_after_pushing(self):
        # finish-item.sh merges an item only through its own pull request (one per ticket, the owner, 2 Dec 2026), and
        # CodeRabbit reviews a pull request once, when asked.
        started = gb.how_to({"id": "196", "branch": "chore/one-pr-per-ticket"}, "started", "")
        ready = gb.how_to({"id": "196"}, "ready", "")
        self.assertIn("`.claude/skills/lead-merge/scripts/open-pr.sh chore/one-pr-per-ticket <this issue's number>", started)
        self.assertIn("`.claude/skills/lead-merge/scripts/open-pr.sh <branch> <this issue's number>", ready)
        self.assertIn("Read `.claude/skills/helper/SKILL.md`", started)
        for text in (started, ready):
            self.assertIn("a draft into `alpha`", text)
            self.assertIn("ask CodeRabbit again with a comment on it, `@coderabbitai review`", text)
            self.assertLess(text.index("push, and let CI"), text.index("open-pr.sh"))
            self.assertLess(text.index("open-pr.sh"), text.index("finish-item.sh --ci"))

    def test_a_branch_s_own_commits_are_counted_from_alpha(self):
        answer = mock.Mock(returncode=0, stdout="")
        with mock.patch.object(gb, "_commits", {}), mock.patch.object(gb.subprocess, "run", return_value=answer) as run:
            self.assertEqual(gb.commits_on("feat/x"), [])
        self.assertIn("origin/alpha..origin/feat/x", run.call_args_list[-1].args[0])


class CommandLine(unittest.TestCase):
    """On 10 Dec 2026 a run given --help synced for real from the main checkout, which is behind alpha, and reopened two
    finished items' issues. An argument it does not know stops it, and a live run needs alpha's newest plan."""

    def test_dry_run_and_project_are_read(self):
        self.assertEqual(gb.parse_args([]), (False, None))
        self.assertEqual(gb.parse_args(["--dry-run", "--project", "20"]), (True, "20"))

    def test_an_unknown_argument_stops_it_with_the_usage(self):
        for argv in (["--dryrun"], ["--project"], ["--project", "x"], ["extra"]):
            with self.subTest(argv=argv), mock.patch("sys.stderr") as err, self.assertRaises(SystemExit) as stop:
                gb.parse_args(argv)
            self.assertEqual(stop.exception.code, 2)
            self.assertIn("usage:", "".join(c.args[0] for c in err.write.call_args_list))

    def test_help_prints_the_usage_and_stops_before_anything(self):
        for flag in ("--help", "-h"):
            with self.subTest(flag=flag), mock.patch("builtins.print") as out, self.assertRaises(SystemExit) as stop:
                gb.parse_args(["--dry-run", flag])
            self.assertEqual(stop.exception.code, 0)
            self.assertIn("--dry-run", out.call_args.args[0])

    def _git(self, answers):
        """A stand-in for subprocess.run that answers each git command by its first word."""
        def run(cmd, **_):
            out = answers[cmd[3]]
            return mock.Mock(returncode=out[0], stdout=out[1], stderr=out[2] if len(out) > 2 else "")
        return mock.patch.object(gb.subprocess, "run", side_effect=run)

    def test_a_checkout_at_alpha_s_newest_commit_has_no_problem(self):
        with self._git({"fetch": (0, ""), "rev-parse": (0, "abc123\n"), "status": (0, "")}):
            self.assertIsNone(gb.checkout_problem())

    def test_a_checkout_behind_alpha_is_a_problem(self):
        heads = iter(["old000000\n", "new111111\n"])
        def run(cmd, **_):
            if cmd[3] == "rev-parse":
                return mock.Mock(returncode=0, stdout=next(heads), stderr="")
            return mock.Mock(returncode=0, stdout="", stderr="")
        with mock.patch.object(gb.subprocess, "run", side_effect=run):
            self.assertEqual(gb.checkout_problem(), "this checkout is at old000000 and origin/alpha at new111111")

    def test_the_fetch_names_the_tracking_ref_it_compares(self):
        """CodeRabbit on #1039: a bare `fetch origin alpha` under a refspec naming only main moves FETCH_HEAD and leaves
        an old origin/alpha, which a stale checkout then matches."""
        with self._git({"fetch": (0, ""), "rev-parse": (0, "a\n"), "status": (0, "")}) as run:
            gb.checkout_problem()
        fetch = next(c.args[0] for c in run.call_args_list if c.args[0][3] == "fetch")
        self.assertIn("+refs/heads/alpha:refs/remotes/origin/alpha", fetch)

    def test_a_failed_fetch_is_a_problem(self):
        with self._git({"fetch": (128, "", "no network"), "rev-parse": (0, "a\n"), "status": (0, "")}):
            self.assertEqual(gb.checkout_problem(), "could not fetch origin/alpha: no network")

    def test_a_changed_plan_is_a_problem(self):
        with self._git({"fetch": (0, ""), "rev-parse": (0, "a\n"), "status": (0, " M docs/plan.md\n")}):
            self.assertEqual(gb.checkout_problem(), "docs/plan.md here differs from origin/alpha")


if __name__ == "__main__":
    unittest.main()

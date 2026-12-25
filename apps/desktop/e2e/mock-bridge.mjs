// manut mock bridge: the same protocol as the real Python bridge (01-protocol.md), with seeded data and
// scripted turns, so every e2e test runs without Hermes. Node only, no dependencies: it carries its own
// minimal RFC 6455 WebSocket server (text frames, ping/pong, close, fragmentation).
//
//   node e2e/mock-bridge.mjs --port 5308 [--token T]
//
// Without --token it accepts `e2e` (playwright.config.ts) and `dev` (the UI's built-in default URL).
// Test-control ops (not part of the protocol): mock.calls, mock.submits, mock.emit {events}, mock.reset,
// mock.shops {shops, current} (the person's shops, which `shops.list` answers; none until set, and none after a reset),
// mock.cliTitle {agent, session, title} (the title a CLI wrote in its own session files),
// mock.ask {bot, kind: approval|reply|clarify|interview, timeout_ms?} (raise an ask on any bot, e.g. one not open; `reply` is one whose
// words Change can edit and that Ask again can prepare again once it timed out, item 237n),
// mock.demo (Kami's live "Docs dark mode" plan on top of his list, its nodes' PRs in mixed states; `--demo` seeds it
// at start and on every reset), mock.botMade {bot, kind: routine|plugin} (the bot made an automation or installed a
// plugin from its chat: the bridge's poll would emit routines.update + routine.added, or plugin.added + plugins.update),
// mock.offline {bot, on} (a bot's gateway down for the Automations / Plugins writes),
// mock.restart {bot, outcome: "ok"|"refused"|"failed"|"slow", work?, line?} (what Hermes' restart answers next),
// mock.pluginLoad {load: "live"|"reload"|"restart"|"failed"} (what the next plugin install / reload says),
// mock.botStatus {bot, status} (a bot goes offline or online),
// mock.manual {bot, on} (a message to that bot, or to its folder chats, starts a turn that runs no script: the test
// drives it with mock.emit),
// mock.peerBots {bots} (the bots the mock "other computer" lists to peers.probe / peers.attach),
// mock.watchRun {bot, name, kind: hit|silent, text?} (a bot-chat automation of `bot` ran, as the real bridge reports it:
// a hit = `routine.ran {delivered}` then the Bot Chat turn whose `message` carries `watch`; silent = routines.update
// only), mock.watchQueued {bot, name, n} (n automation answers landed in the bot's Bot Chat while manut was closed:
// only its history grows, no event),
// mock.brief {bot} (manut set up its Slack briefing for `bot`, as the bridge's setup does after the first bots.list:
// the `manut-brief` collector job joins the automations, then `routines.update` and `brief.ready {owner_name}`),
// mock.watches {} (adds three channel watches to the automations, as `read_automations` reports collector jobs: friren's
// "og-outage" ok on Slack, kami's "deploy-talk" paused on Discord, kami's "support-escalations" not readable),
// SSH peers: peers.probe / peers.attach / peers.detach as the bridge's multiplexer answers them; an attached peer's
// bots join bots.list as `<peer>:<name>` with a `host` field, and folder.open / bots.restart refuse them.
// Threads under a bot: thread.create / thread.list / thread.open / thread.remove as the bridge answers them (a thread
// is a folder entry with `thread: true`, so chat.send / interrupt / approval take `session=<thread>` as for a folder
// chat); mock.threads {bot, threads: [{title, ago?}]} seeds a bot's threads (listed newest first).
// The bot opens threads itself (bridge `split`): once the app read a bot's threads, its main-chat turns carry the
// threads note (recorded as `hint: true` on mock.submits, the text left as typed; a thread's submit carries `session`); mock.answer {bot, text} queues a
// recorded answer for the bot's next main-chat turn. Its top-level ```manut-thread``` blocks open a thread each (task
// sent there, `thread.split` event), an ```manut-thread-route``` block to an open thread sends `thread.route`; the
// `message` comes without the blocks, as the bridge sends it.
// mock.steerMode {bot, mode: "accept"|"reject"} (what chat.steer answers while a turn runs, in the main chat or with
// `session` a folder chat / thread; with no turn it is
// always rejected, as Hermes' session.steer), mock.endTurn {bot, outcome?} (a manual turn ends, as Hermes ends it),
// mock.steers (every steer the mock took),
// mock.ready {bot, ok, signIn?} (what `bots.ready` answers for a bot: ok false = Hermes says it cannot answer; with
// signIn: the strict check for that provider passes, as after `hermes auth add <id>`, and its models show in
// models.options),
// mock.team {on, templates?, paused?} (My team, item 327: the connected runtime's team.state / team.pause / team.resume / team.pauseMember /
// team.resumeMember (one member paused alone, flagged whatever the pause holds) / team.add /
// team.removal / team.removalDecision / team.remove. Off, and after every reset, they answer unknown_op as the Hermes bridge does, which
// is what most specs want: the team page then says it could not read the team. On, Pause everyone holds every member but the lead, a
// member is added from its template (nam, pim, ton) and a removal is an approval that settles once; `templates` limits which are on offer,
// `paused` starts the team paused; `holds: "routines"` makes the pause hold routines alone, which flags no member (the Connected
// runtime's pause); `shops: {<shop id>: {paused}}` gives each of the person's shops (mock.shops) a pause of its own, as the team ops name
// no shop and act on the one `shops.current` shows (a shop not named shares `paused`). mock.teamRefuse {which, code, message, times?} makes
// the next `times` calls (one by default) of the team op `which` refuse with that code (`which`, since the frame's own `op` already says it
// is mock.teamRefuse); with `after: true` (team.add only) the add is made and then refused, as a reply lost on its way back is. A member
// taken off keeps its template, its own record, its model and its history, so it can be added again as it was;
// its turns and what waits behind them stop as it goes; a member made from its template for the first time starts on the lead's model as it
// is now, which chat.set_model moves),
// mock.hold {on} (a scripted turn's steps wait while it is on, so a spec can act before the turn goes on, whatever the machine's speed: a
// step of a turn that ended meanwhile never runs, and the steps that waited run in the order they fell due when it is lifted; a reset lifts
// it), mock.startDelay {ms} (sets, or with no ms reads, with the wait the last start had; how long a message taken off the queue waits after the turn before it ends, 50 by default, before its own turn
// starts, and then only if the member's roster record is still the one it was taken under: a member removed and put back by Undo is another
// record; a reset puts the 50 back) and mock.startHold {on} (a gate for that start: while it is on, a message whose delay is over waits for
// it, so a spec can read or change what it has to between the moment the message is taken off the queue and the moment its turn starts,
// whatever the machine's speed; it answers `{waiting}`, how many messages wait at the gate now, which is how a spec knows its message is there,
// and lifting it starts what waited before it answers; a reset lifts it). The lane is a message's from the moment it is taken off the queue
// until its turn starts, so a message sent meanwhile queues behind it, and it is dropped with whatever else the lane had waiting when the
// lane's queue is dropped (chat.interrupt, folder.close, thread.remove, a member taken off the team, a reset),
// mock.powers {on} (item 237m: team.powers / team.setPower, a member's write powers set to Never or back to Asks first, kept per shop
// shown and member; off, and after every reset, they answer unknown_op as the Hermes bridge does, and the member's page then shows no
// choice. On, a `/approve` to Nam, Pim or Ton whose staged power is Never makes no ask and says why, a Never set while that ask waits
// withdraws it (prompt.expired, cancelled), and a yes to it after a Never is refused; a helper of the shop shown is refused `not_owner`),
// mock.move {on} (the bridge died and came back on a new port: answers `{port}` once a second listener is up, then drops
// every connection to the first port, which refuses WebSockets until `mock.move {on: false}` or mock.reset). A plain
// `GET /mock/unmove?token=T` on the first port, which the app never sends, does what `mock.move {on: false}` does and answers 200, and it
// does nothing when the bridge was not moved: the way back for a spec that does not know the port the bridge moved to, as a Playwright
// worker started again after a failure does not, and which needs no WebSocket to the first port, which takes none while the bridge is moved.
import http from "node:http";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const PORT = Number(arg("port", process.env.MANUT_MOCK_PORT || 5308));
const TOKENS = new Set(arg("token", "") ? [arg("token", "")] : ["e2e", "dev"]);
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const DEMO = argv.includes("--demo");

const now = () => Date.now() / 1000;
const BOOT = now();
const MIN = 60;

// ---- seed data -------------------------------------------------------------------------------

const BOT_SEED = [
  { name: "kami", display_name: "Kami", is_default: false, model: "Opus 5.5", provider: "claude-proxy", description: "khope's everyday assistant", status: "online", running: true, reasoning: "high" },
  { name: "friren", display_name: "Friren", is_default: false, model: "Sonnet 5.5", provider: "claude-proxy", description: "research and reading", status: "online", running: false, reasoning: "medium" },
  { name: "default", display_name: "Hermes", is_default: true, model: "Haiku 5", provider: "claude-proxy", description: "the default profile", status: "online", running: false, reasoning: "low" },
  { name: "omh-tui", display_name: "OMH TUI", is_default: false, model: "Sonnet 5.5", provider: "claude-proxy", description: "", status: "online", running: false, reasoning: "medium" },
];

// Link chips (e2e/fixtures/links.json): a real answer listing six Slack threads as bare URLs, one answer with a
// link of every service, and a user message with two links.
const LINKS = JSON.parse(readFileSync(new URL("./fixtures/links.json", import.meta.url), "utf-8"));
// links.places: the channel names the bridge reads from the bot's own Slack / Discord sessions. One of the
// six channels is left out on purpose, so its chip shows the fallback.
const LINK_PLACES = {
  kami: {
    slack: { C0BLC924P1P: "#docs-agent", C0C7TPCQZSL: "#product-docs", C0BU9M6C6EA: "#lab" },
    discord: { "1544259371528232980": "#cron" },
  },
};

const HISTORY_SEED = {
  kami: [
    ["user", "gateway 502 로그 좀 봐줄래?", 3 * 3600],
    ["assistant", "확인했어요. `/v1/responses`에서 upstream timeout이 간헐적으로 나고 있어요. 재시도 정책부터 볼게요.", 3 * 3600 - 40],
    // other bots by @name: each one opens that bot's chat (mention.spec.ts); @kami is this chat itself
    ["assistant", "keep-alive 문서는 @friren에게 찾아달라고 했어요. 배포 확인은 @hermes, TUI 화면은 @omh-tui가 보고, 정리는 제가(@kami) 할게요.", 3 * 3600 - 80],
    ["user", LINKS.user, 3 * 3600 - 60],
    ["assistant", LINKS.owner, 3 * 3600 - 80],
    ["assistant", LINKS.services, 3 * 3600 - 90],
    ["user", "Thanks. Ping me when the retry fix is up.", 2 * 3600],
  ],
  "omh-tui": [],
  friren: [
    ["user", "Summarise the Tauri 2 updater docs.", 5 * 3600],
    ["assistant", "The updater checks a signed manifest, downloads the bundle and swaps it on restart.", 5 * 3600 - 30],
  ],
  default: [
    ["assistant", "Hi, I'm Hermes. Ask me anything.", 24 * 3600],
    ["user", "Send me the chart, the clip and the report.", 2 * 3600],
    ["assistant", "Here they are.\n\nMEDIA:/w/media/chart.png\nMEDIA:/w/media/clip.mp4\nMEDIA:/w/media/report.zip", 2 * 3600 - 20],
    ["user", "Now the new chart, and both side by side.", 2 * 3600 - 60],
    // files only, no caption: still gets the face, on the bubble column
    ["assistant", "MEDIA:/w/media/chart-after.png", 2 * 3600 - 80],
    ["assistant", "Before and after:\nMEDIA:/w/media/chart.png\nMEDIA:/w/media/chart-after.png", 2 * 3600 - 81],
  ],
};

// media.read serves these tiny real files (e2e/fixtures/media) for the paths the seeded answers name.
const MEDIA_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "media");
const MEDIA_TYPES = { png: "image/png", mp4: "video/mp4", zip: "application/zip" };
const mediaLines = (text) =>
  text
    .split(/\r?\n/)
    .map((l) => /^[ \t]*MEDIA:[ \t]*(.+?)[ \t]*$/.exec(l)?.[1])
    .filter(Boolean);

// Away sessions are stored as offsets from "now" so the timeline always looks fresh.
const AWAY_SEED = {
  kami: [
    { id: "slack-og-dev-502", source: "slack", title: "gateway 502 on /v1/responses", place: "#og-dev", url: "slack://channel?team=T1&id=C1&thread_ts=1794186944.520669", target: "slack:C0123ABCD:1794186944.520669", reply: "Reading gateway logs from 14:31. Upstream resets look like keep-alive expiry.", started: 4 * MIN, last: 20, count: 14, running: true },
    { id: "discord-cron-openmaus", source: "discord", title: "OpenMausBot 조사후 브리핑", place: "#cron", url: "https://discord.com/channels/1/2", target: "discord:1569310397687791637:1569310397687791637", reply: "OpenMausBot은 Claude·Codex·Grok CLI를 채팅 앱으로 묶는 Electron 앱입니다. ⭐17,657, Apache-2.0입니다.", started: 3 * 3600, last: 2 * 3600, count: 6, running: false },
    { id: "discord-omh-2657", source: "discord", title: "PR #2657 review", place: "#oh-my-hermes", url: "https://discord.com/channels/1/3", target: "discord:1544259371528232981", started: 27 * 3600, last: 26 * 3600, count: 9, running: false },
  ],
  friren: [{ id: "telegram-reading-list", source: "telegram", title: "Reading list", started: 6 * 3600, last: 4 * 3600, count: 5, running: false }],
  default: [],
};
const PEEK_SEED = {
  "slack-og-dev-502": [
    ["user", "minji", "502s are back on /v1/responses since 14:10", 9],
    ["assistant", "", "Reading gateway logs. Upstream resets look like keep-alive expiry.", 8],
    ["user", "jun", "can we raise the pool idle timeout?", 6],
    ["assistant", "", "Trying that now, rolling to one replica first.", 4],
    ["user", "minji", "ok, watching the error rate", 2],
  ],
  "discord-cron-openmaus": [
    ["assistant", "", "Briefing: OpenMausBot ships weekly, 3 open issues, nothing blocking.", 120],
    ["user", "khope", "good, thanks", 118],
  ],
  "discord-omh-2657": [
    ["user", "rlaope", "PR #2657 is ready for review", 1600],
    ["assistant", "", "Reviewed. One blocking comment on the retry loop, otherwise fine.", 1590],
    ["user", "rlaope", "fixed, please re-check", 1570],
    ["assistant", "", "Approved.", 1560],
  ],
  "telegram-reading-list": [["user", "khope", "add the Tauri updater post", 240], ["assistant", "", "Added.", 239]],
};

const ROUTINE_SEED = {
  kami: [
    { id: "cron-repo-watch", name: "Repo watch", schedule: "Daily 09:00", next: 15 * 3600, last: -9 * 3600, status: "ok", enabled: true },
    { id: "cron-og-digest", name: "OG digest", schedule: "Weekly (Mon 09:00)", next: 6 * 24 * 3600, last: -24 * 3600, status: "ok", enabled: true },
  ],
  friren: [],
  default: [],
};


// Automations (automations.*): every bot's cron jobs as `read_automations` returns them. Times are offsets from
// BOOT (seconds), worked out from each schedule on this computer's clock so a row's last and next runs match its
// cron line; one failed, one paused, one that never ran; delivered to the bot's own chat, to Discord and Slack via
// origin, and kept local.
const DAY = 24 * 3600;
/** Offset from BOOT of the local time `h:m` on the day `days` from today. */
const clockAt = (days, h, m = 0) => {
  const d = new Date(BOOT * 1000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, h, m).getTime() / 1000 - BOOT;
};
/** {last, next} offsets of a job that runs at `h:00` on the days `ok(weekday)` allows. */
function runTimes(h, ok = () => true) {
  let last = null, next = null;
  for (let i = 0; i <= 8 && last === null; i++) if (ok(new Date((BOOT + clockAt(-i, h)) * 1000).getDay()) && clockAt(-i, h) <= 0) last = clockAt(-i, h);
  for (let i = 0; i <= 8 && next === null; i++) if (ok(new Date((BOOT + clockAt(i, h)) * 1000).getDay()) && clockAt(i, h) > 0) next = clockAt(i, h);
  return { last, next };
}
const WEEKDAY = (d) => d >= 1 && d <= 5;
const r9 = runTimes(9, WEEKDAY), r0 = runTimes(0), r10 = runTimes(10, (d) => d === 1);
const firstOfMonth = (() => {
  const d = new Date(BOOT * 1000);
  return new Date(d.getFullYear(), d.getMonth(), 1, 18).getTime() / 1000 - BOOT;
})();
const gemini = Math.max(new Date(2026, 11, 1, 9).getTime() / 1000 - BOOT, 20 * DAY);
const AUTOMATION_SEED = [
  { bot: "kami", id: "a1f0c2d9e801", name: "PR morning digest", schedule: "0 9 * * 1-5", next: r9.next, last: r9.last, status: "ok",
    prompt: "Go through the open PRs in rlaope/oh-my-hermes and sort them into: needs review, CI broken, ready to merge.\nFive lines at most, newest first.",
    deliver: "bot-chat:kami", created: -8 * 24 * 3600, repeat: { times: null, completed: 6 } },
  // a script job: Hermes runs the file itself, so there is no prompt to show
  { bot: "kami", id: "b7e41d0c22aa", name: "SSO token refresh", schedule: "every 30m", next: 14 * MIN, last: -16 * MIN, status: "ok",
    prompt: "", script: "sso_refresh.sh", deliver: "local", created: -20 * 24 * 3600,
    repeat: { times: null, completed: 912 } },
  { bot: "kami", id: "c93a7f1e0b55", name: "Nightly disk cleanup", schedule: "0 0 * * *", next: r0.next, last: r0.last, status: "error",
    error: "rm: /w/cache/build: Permission denied", prompt: "Clear caches and old build output in /w, then report only what was freed.",
    deliver: "origin", origin: { platform: "discord", place: "#cron" }, created: -15 * 24 * 3600, repeat: { times: null, completed: 15 } },
  { bot: "kami", id: "d01be6a4c7f3", name: "Gemini price tier check", schedule: "once at 2026-12-01 09:00", next: gemini, last: null, status: null,
    prompt: "On December 1 check whether Gemini Argon moved to its paid tier and open a PR updating the price table if it did.",
    deliver: "bot-chat:kami", created: -2 * 24 * 3600, repeat: { times: 1, completed: 0 } },
  { bot: "friren", id: "e5c2a9b81d40", name: "Weekly product-ab report", schedule: "0 10 * * 1", next: r10.next, last: r10.last, status: "ok",
    prompt: "Summarise last week's product-ab experiments: winner, effect size, anything to stop.", deliver: "origin",
    origin: { platform: "slack", place: "#product" }, created: -30 * 24 * 3600, repeat: { times: null, completed: 4 } },
  { bot: "default", id: "f8d3e0a27c61", name: "Monthly cost close", schedule: "0 18 1 * *", next: null, last: firstOfMonth, status: "ok",
    prompt: "On the 1st of each month, total last month's model and cloud spend by provider.", deliver: "bot-chat:default",
    created: -60 * 24 * 3600, repeat: { times: null, completed: 2 }, paused: true },
];
// What `mock.watches` adds: channel watches (cron jobs whose script is `channel_watch_<watch>.py`).
const WATCH_PROMPT = (cond) => `You judge new posts from a watched channel for one condition:\n${cond}.\n\nThe Script Output block holds the posts.`;
const WATCH_SEED = [
  { bot: "friren", id: "w0a1b2c3d4e5", name: "og-outage", schedule: "every 5m", next: 3 * MIN, last: -2 * MIN, status: "ok",
    prompt: WATCH_PROMPT("posts about an outage or an error"), script: "channel_watch_og-outage.py", deliver: "bot-chat:friren",
    created: -3 * DAY, repeat: { times: null, completed: 860 },
    watch: { name: "og-outage", platform: "slack", channels: ["#og", "#og-alerts"], what: "posts about an outage or an error",
      interval: "every 5m", last_alert: -40 * MIN, state: "ok", reason: null } },
  { bot: "kami", id: "w1b2c3d4e5f6", name: "deploy-talk", schedule: "every 15m", next: null, last: -DAY, status: "ok",
    prompt: WATCH_PROMPT("someone asks for a deploy"), script: "channel_watch_deploy-talk.py", deliver: "bot-chat:kami",
    created: -9 * DAY, repeat: { times: null, completed: 410 }, paused: true,
    watch: { name: "deploy-talk", platform: "discord", channels: ["#deploys"], what: "someone asks for a deploy",
      interval: "every 15m", last_alert: null, state: "paused", reason: null } },
  { bot: "kami", id: "w2c3d4e5f6a7", name: "support-escalations", schedule: "every 5m", next: 4 * MIN, last: -MIN, status: "ok",
    prompt: WATCH_PROMPT("a customer asks to escalate"), script: "channel_watch_support-escalations.py", deliver: "bot-chat:kami",
    created: -DAY, repeat: { times: null, completed: 12 },
    watch: { name: "support-escalations", platform: "slack", channels: ["#support-vip"], what: "a customer asks to escalate",
      interval: "every 5m", last_alert: null, state: "not_readable", reason: { code: "not_in_channel", channel: "#support-vip" } } },
];
// What `mock.brief` adds: manut's own Slack briefing job (the collector in brief mode, every 15m to the Bot Chat).
const BRIEF_JOB = (bot) => ({ bot, id: `brief${bot}0001`.slice(0, 16), name: "manut-brief", schedule: "every 15m", next: 15 * MIN,
  last: null, status: null, prompt: "You brief the person this bot works for.", script: "channel_watch_manut-brief.py",
  deliver: `bot-chat:${bot}`, created: 0, repeat: { times: null, completed: 0 },
  watch: { name: "manut-brief", kind: "brief", platform: "slack", channels: [], what: "", interval: "every 15m", last_alert: null,
    state: "ok", reason: null } });
// What `mock.botMade {kind: "routine"}` adds: a job the bot made from its chat.
const BOT_MADE_JOB = { id: "a9c1e7f30d12", name: "CI watch on my PRs", schedule: "every 15m", next: 15 * MIN, last: null, status: null,
  prompt: "Check my open PRs in rlaope/oh-my-hermes. If a CI run failed since the last check, tell me which and why.",
  deliver: "bot-chat:kami", created: 0, repeat: { times: null, completed: 0 } };
const CRON_ID = /^[A-Za-z0-9_-]{1,64}$/;
const automationRow = (j) => ({
  id: j.id, name: j.name, schedule: j.schedule, bot: j.bot,
  next_run_at: j.paused || j.next === null ? null : BOOT + j.next,
  last_run_at: j.last === null ? null : BOOT + j.last,
  last_status: j.status, enabled: !j.paused, paused: Boolean(j.paused), prompt: j.prompt, script: j.script ?? null, deliver: j.deliver,
  origin: j.origin ?? null, created_at: BOOT + j.created, last_error: j.error ?? null, repeat: j.repeat,
  watch: j.watch ? { ...j.watch, state: j.paused ? "paused" : j.watch.state === "paused" ? "ok" : j.watch.state,
    last_check: j.last === null ? null : BOOT + j.last, last_alert: j.watch.last_alert === null ? null : BOOT + j.watch.last_alert } : null,
});

// Plugins (plugins.*): Kami's installs as `plugin_row` returns them (4 of his own, one that needs a key it does not
// have yet, plus Hermes' bundled ones), and the curated catalog cache (`read_catalog`'s compact entries).
const PLUGIN_SEED = [
  { name: "homeassistant", key: "homeassistant", title: "Home Assistant", version: "2.0.1", source: "user", enabled: true, tier: "official",
    category: "platform", catalog_name: "homeassistant", tools: 4, hooks: 0, update_available: true, needs_env: [],
    description: "Home Assistant as a gateway platform: state changes come in as events, and the bot can switch devices and send notifications." },
  { name: "omh", key: "omh", title: "", version: "0.9.4", source: "user", enabled: true, tier: "user", category: "tools", catalog_name: null,
    tools: 23, hooks: 6, live_tools: 23, update_available: false, needs_env: [], description: "oh-my-hermes for Hermes: dag runs, status and evidence gathering." },
  { name: "elevenlabs-music", key: "elevenlabs-music", title: "ElevenLabs Music", version: "1.0.0", source: "user", enabled: false, tier: "official",
    category: "voice", catalog_name: "elevenlabs-music", tools: 8, hooks: 0, update_available: false, needs_env: ["ELEVENLABS_API_KEY"],
    description: "Describe a song or paste lyrics and the bot writes, generates and saves the track." },
  { name: "herdr", key: "herdr", title: "Herdr status", version: "0.3.0", source: "user", enabled: false, tier: "community", category: "desktop",
    catalog_name: "herdr", tools: 0, hooks: 2, update_available: false, needs_env: [], description: "Shows what the bot is doing in the Herdr panel." },
  { name: "browserbase", key: "browser/browserbase", title: "", version: "", source: "bundled", enabled: false, tier: "bundled", category: "web",
    catalog_name: null, tools: 0, hooks: 0, update_available: false, needs_env: ["BROWSERBASE_API_KEY"], description: "Cloud browser backend for the browser tools." },
  { name: "fal", key: "image_gen/fal", title: "", version: "", source: "bundled", enabled: true, tier: "bundled", category: "tools", catalog_name: null,
    tools: 1, hooks: 0, update_available: false, needs_env: [], description: "Image generation through fal.ai." },
  { name: "holographic", key: "memory/holographic", title: "", version: "", source: "bundled", enabled: true, tier: "bundled", category: "memory",
    catalog_name: null, tools: 2, hooks: 1, update_available: false, needs_env: [], description: "Local memory provider: facts kept in a SQLite store on this computer." },
];
const cat = (name, title, category, tier, version, tools, hooks, env, description, platforms = []) => ({
  name, title, description, tier, category, version, repo: `https://github.com/${tier === "official" ? "NousResearch" : name + "-dev"}/${name}`,
  maintainer: tier === "official" ? "Nous Research" : `${name}-dev`, platforms, tools, hooks, requires_env: env,
});
const CATALOG_SEED = [
  cat("babysit", "babysit", "automation", "community", "0.2.0", ["watch_log", "stop_watch", "list_watches"], ["on_session_end"], [],
    "Watches the log of a long job (training, a build, a migration) and tells the bot when it ends or breaks."),
  cat("brownout", "brownout", "automation", "community", "0.1.4", [], ["on_shutdown"], [], "When the power drops, saves the work in progress and stops cleanly."),
  cat("atlas", "Atlas", "tools", "verified", "1.3.0", ["atlas_goal", "atlas_sync", "atlas_status"], ["pre_llm_call", "on_session_end"], [],
    "Keeps one goal current across Claude Code, Codex and other agents."),
  cat("afterimage", "afterimage", "desktop", "community", "0.5.2", ["record_flow", "replay_flow", "list_flows", "edit_flow", "delete_flow", "export_flow"],
    ["on_tool_call", "on_session_end"], [], "Show the bot a click-through on screen once and it repeats it after that.", ["macos"]),
  cat("homeassistant", "Home Assistant", "platform", "official", "2.0.1", ["ha_state", "ha_call", "ha_notify", "ha_history"], [], ["HASS_TOKEN"],
    "Home Assistant as a gateway platform: state changes come in as events, and the bot can switch devices and send notifications."),
  cat("elevenlabs-music", "ElevenLabs Music", "voice", "official", "1.0.0", ["music_compose", "music_plan", "music_status", "music_save", "music_list", "music_lyrics", "music_stems", "music_remix"],
    [], ["ELEVENLABS_API_KEY"], "Describe a song or paste lyrics and the bot writes, generates and saves the track."),
  cat("spotify", "Spotify", "tools", "official", "2.1.0", ["spotify_play", "spotify_devices", "spotify_queue", "spotify_search", "spotify_playlists", "spotify_albums", "spotify_library"],
    [], [], "Playback, devices, queue, search, playlists, albums and your library."),
  cat("camofox", "Camofox", "web", "official", "1.1.0", ["browse", "click", "type", "scroll", "screenshot"], [], ["CAMOFOX_URL"],
    "Browse with a self-hosted anti-detection Firefox as the browser backend."),
  cat("langfuse", "Langfuse", "general", "official", "2.0.0", [], ["post_llm_call", "on_session_end"], ["HERMES_LANGFUSE_PUBLIC_KEY", "HERMES_LANGFUSE_SECRET_KEY"],
    "One trace per turn and one generation per model call, sent to your Langfuse."),
  cat("xchat", "X Chat", "platform", "official", "0.1.0", [], [], ["XCHAT_ACCESS_TOKEN"], "Talk to the bot in X's end-to-end encrypted DMs."),
  cat("honcho-memory", "Honcho memory", "memory", "verified", "0.8.1", ["honcho_recall", "honcho_note"], ["pre_llm_call"], ["HONCHO_API_KEY"],
    "Long-term memory of people and preferences through Honcho."),
  cat("whisper-local", "Whisper (local)", "voice", "community", "0.4.0", ["transcribe"], [], [], "Transcribes voice notes on this computer with whisper.cpp.", ["macos", "linux"]),
  cat("openrouter-picker", "OpenRouter picker", "models", "community", "1.2.0", ["pick_model"], ["pre_llm_call"], [], "Picks an OpenRouter model per turn by cost and task."),
];
const CATALOG_CATEGORIES = ["automation", "tools", "memory", "voice", "web", "desktop", "models", "platform", "general"];
const CATALOG_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const TIER_RANK = { official: 0, verified: 1, community: 2 };

const PANEL_RUNS = {
  kami: [
    { id: "r3", command: "pytest tests/test_upstream.py -q", output: "............\n12 passed in 1.84s", exit_code: 0, cwd: "/w/gateway-keepalive", source: "tui", ago: 120 },
    { id: "r2", command: 'rg -n "keepalive|idle_timeout" gateway/', output: "gateway/upstream.py:41:    idle_timeout = 75\ngateway/upstream.py:88:    keepalive=True,", exit_code: 0, cwd: "/w/gateway-keepalive", source: "tui", ago: 300 },
    { id: "r1", command: "kubectl logs deploy/gateway --since=1h | grep -c 502", output: "37", exit_code: 0, cwd: "/w/gateway", source: "slack", ago: 900 },
    { id: "r0", command: "git push origin fix/keepalive", output: "error: failed to push some refs", exit_code: 1, cwd: "/w/gateway-keepalive", source: "tui", ago: 1800 },
  ],
  friren: [],
  default: [],
};
const PANEL_TREES = {
  kami: [
    { path: "/w/gateway-keepalive", branch: "fix/keepalive", head: "3f2c1a9e0", repo: "gateway", dirty: 2, ago: 120 },
    { path: "/w/gateway", branch: "main", head: "a91b0c2d4", repo: "gateway", dirty: 0, ago: 900 },
  ],
  friren: [],
  default: [],
};
const PANEL_DIFF = {
  "/w/gateway-keepalive": {
    scope: "uncommitted",
    files: [
      { path: "gateway/upstream.py", add: 1, del: 1 },
      { path: "tests/test_upstream.py", add: 3, del: 0 },
      { path: "notes/재시도.md", add: 0, del: 0, untracked: true },
    ],
    patch: [
      "diff --git a/gateway/upstream.py b/gateway/upstream.py",
      "--- a/gateway/upstream.py",
      "+++ b/gateway/upstream.py",
      "@@ -38,7 +38,7 @@ class Upstream:",
      "     pool_size = 32",
      "-    idle_timeout = 75",
      "+    idle_timeout = 55  # under upstream's 60s",
      "     retries = 2",
      "diff --git a/tests/test_upstream.py b/tests/test_upstream.py",
      "--- a/tests/test_upstream.py",
      "+++ b/tests/test_upstream.py",
      "@@ -1,3 +1,6 @@",
      "+def test_idle_timeout_is_below_upstream():",
      "+    assert Upstream().idle_timeout < 60",
      "+",
    ].join("\n"),
  },
  "/w/gateway": { scope: "last commit", files: [{ path: "README.md", add: 1, del: 0 }], patch: "a91b0c2 docs: note the 60s upstream limit\n\ndiff --git a/README.md b/README.md\n@@ -1 +1,2 @@\n # gateway\n+Upstream closes idle connections after 60s." },
};

// Runs tab: what the real bridge's dag_to_run returns for three real (redacted) dag runs plus a live variant
// (src/lib/__fixtures__/runs-bridge.json). The live one is moved to "now" so its times read like a running run.
const RUNS_FIXTURE = JSON.parse(readFileSync(new URL("../src/lib/__fixtures__/runs-bridge.json", import.meta.url), "utf-8"));
// T4/T5: the same runs with their helpers' models and routes joined (runs-routed.json, real bridge output), the
// manut-v02 run and two plain delegate fan-outs for "default", and a synthetic 40-node run for the layout.
const ROUTED = JSON.parse(readFileSync(new URL("../src/lib/__fixtures__/runs-routed.json", import.meta.url), "utf-8"));
const BIG = JSON.parse(readFileSync(new URL("../src/lib/__fixtures__/big-run.json", import.meta.url), "utf-8"));
const HANDOFFS = structuredClone({ ...RUNS_FIXTURE.handoffs, ...ROUTED.handoffs });
// One handoff names a link of every service, for the node drawer's Links block.
HANDOFFS["dag:20261102_235818_fcfb1bdd/codex-coexist"]["t2-status-update"] += "\n\n## Links\n\n" + LINKS.services;
function runsSeed() {
  const runs = structuredClone(ROUTED.kami);
  for (const r of runs) {
    if (r.state !== "running") continue;
    const shift = now() - 90 - r.updated;
    const move = (o) => {
      for (const k of ["started", "ended", "updated"]) if (typeof o[k] === "number") o[k] += shift;
    };
    move(r);
    for (const n of r.nodes) {
      move(n);
      n.attempts.forEach(move);
    }
  }
  // "default" keeps its runs at their real times, except the live ones, moved to "now" like kami's. It also has
  // one run nobody has started (the live fan-out's plan with no attempts; `startsAt` is a mock-only field, OMH
  // records no start timer), for the plan card's "Starts in" / Start now / Edit.
  const planned = structuredClone(ROUTED.kami.find((r) => r.id.endsWith("/codex-coexist-live")));
  planned.id = "dag:20261102_235818_fcfb1bdd/codex-coexist-next";
  planned.title = "Codex coexistence (next)";
  planned.owner = { type: "bot", id: "default" };
  planned.state = "running";
  for (const n of planned.nodes) {
    n.state = "waiting";
    n.attempts = [];
    for (const k of ["started", "ended", "handoff", "model", "summary"]) delete n[k];
  }
  planned.started = planned.updated = now() - 5;
  planned.startsAt = now() + 10;
  delete planned.ended;
  const other = structuredClone([...ROUTED.default, BIG, planned]);
  for (const r of other) {
    if (r.state !== "running") continue;
    const shift = now() - 120 - r.updated;
    const move = (o) => {
      for (const k of ["started", "ended", "updated"]) if (typeof o[k] === "number") o[k] += shift;
    };
    move(r);
    for (const n of r.nodes) {
      move(n);
      n.attempts.forEach(move);
    }
  }
  return { kami: runs, friren: [], default: other };
}
// The demo plan (the site preview's and the promo's): Kami's docs dark mode, 9 minutes in. Three Hermes subagents on
// GLM, Kimi and DeepSeek, and Claude Code, Codex and omp lanes. Each part that opened a pull request names it the
// way a real helper does (a reason line or its handoff), and GitHub's state for it comes from `runs.prs`: two
// merged, one open, one draft; the two parts still to come have none.
const DEMO_RUN = "dag:20261110_091904_d4a1c7e2/docs-dark-mode";
const DEMO_REPO = "rlaope/oh-my-hermes";
const DEMO_PRS = { 2353: { state: "merged" }, 2352: { state: "merged" }, 2359: { state: "open" }, 2360: { state: "draft" } };
function demoPlan() {
  const t = now();
  const url = (n) => `https://github.com/${DEMO_REPO}/pull/${n}`;
  // [id, label, deps, model, provider, effort, category, executor, state, started (s ago), ended (s ago), pr]
  const spec = [
    ["color-tokens", "Color tokens", [], "z-ai/glm-5.3-ultrafast", "z-ai", "medium", "quick", null, "done", 520, 300, 2353],
    ["theme-toggle", "Theme toggle", [], "kimi-k3", "moonshot", "high", "visual-engineering", null, "done", 520, 250, 2352],
    ["contrast", "Contrast check", ["color-tokens"], "deepseek/deepseek-v4.1-flash", "deepseek", "high", "review", null, "running", 290, null, null],
    ["page-styles", "Page styles", ["color-tokens", "theme-toggle"], "claude-opus-5-5", "claude-proxy", "high", "visual-engineering", "claude", "running", 240, null, 2359],
    ["code-colors", "Code block colors", ["color-tokens", "theme-toggle"], "gpt-6.1-sol", "openai", "medium", "visual-engineering", "codex", "running", 235, null, 2360],
    ["verify-pr", "Verify and open PR", ["page-styles", "code-colors", "contrast"], "claude-sonnet-5-5", "claude-proxy", "high", "review", "omp", "waiting", null, null, null],
  ];
  const handoffs = {};
  const nodes = spec.map(([id, label, deps, model, provider, effort, route, executor, state, s0, s1, pr], i) => {
    const started = s0 === null ? undefined : t - s0;
    const ended = s1 === null ? undefined : t - s1;
    const n = { id, label, deps, layer: 0, state, model, provider, effort, route, category: route, role: id === "verify-pr" ? "verify" : "build", attempts: [] };
    if (executor) n.executor = executor;
    if (started !== undefined) {
      n.started = started;
      n.attempts = [{ n: 1, outcome: state === "done" ? "accepted" : "open", started, ...(ended !== undefined ? { ended } : {}) }];
    }
    if (ended !== undefined) n.ended = ended;
    if (pr) {
      n.pr = { number: pr, repo: DEMO_REPO, url: url(pr) };
      n.handoff = `${id}.md`;
      // what the helper wrote: the merged ones in their accepting reason, the others at the end of their handoff
      if (state === "done") n.attempts[0].reason = `merged ${url(pr)} (${["4e68fd8b4", "9471e35a8"][i]})`;
      handoffs[id] = `- ${label}: done on its branch\n- Opened PR #${pr}: ${url(pr)}`;
    }
    return n;
  });
  nodes.find((n) => n.id === "contrast").layer = 1;
  for (const id of ["page-styles", "code-colors"]) nodes.find((n) => n.id === id).layer = 1;
  nodes.find((n) => n.id === "verify-pr").layer = 2;
  const run = { id: DEMO_RUN, kind: "dag", owner: { type: "bot", id: "kami" }, title: "Docs dark mode", goal: "Add dark mode to the docs site and open a PR.", state: "running", started: t - 540, updated: t - 5, nodes };
  return { run, handoffs };
}
function seedDemo() {
  const { run, handoffs } = demoPlan();
  runs.kami = [run, ...runs.kami.filter((r) => r.id !== DEMO_RUN)];
  HANDOFFS[DEMO_RUN] = handoffs;
}

// T6: CLI agents' runs (runs.cli) - the real bridge's CliRuns output over the redacted Claude Code and Codex
// fixtures (src/lib/__fixtures__/runs-cli.json, bridge/tests/fixtures/cli). Plus one live copy of the Claude
// session moved to "now" with its last subagent still working (mock-only, so the running look can be checked).
const CLI_FIXTURE = JSON.parse(readFileSync(new URL("../src/lib/__fixtures__/runs-cli.json", import.meta.url), "utf-8"));
function cliSeed() {
  const runs = structuredClone(CLI_FIXTURE.runs);
  const live = structuredClone(runs.find((r) => r.agent === "claude"));
  live.id = "claude:live-session";
  live.owner = { type: "session", id: "live-session" };
  live.title = "Fix the flaky login test";
  live.state = "running";
  // the session opened 4 minutes ago; its three calls went out 3m30s, 3m and 1m30s ago
  live.started = now() - 240;
  live.updated = now() - 20;
  delete live.ended;
  live.nodes.forEach((n, i) => {
    const at = now() - [210, 180, 90][i];
    const dur = (n.ended ?? n.started) - n.started;
    n.started = at;
    if (typeof n.ended === "number") n.ended = at + Math.min(dur, 150);
    for (const a of n.attempts) {
      a.started = at;
      if (typeof a.ended === "number") a.ended = n.ended;
    }
    if (i === 0) {
      // the failed call, retried with the right agent type: done
      n.state = "done";
      n.attempts = [{ n: 1, outcome: "completed", started: n.started, ended: n.started + 40 }];
      n.ended = n.started + 40;
      n.summary = "Reviewed the login flow: the test waited on a stale selector; fixed.";
    }
    if (i === live.nodes.length - 1) {
      n.state = "running";
      n.attempts = [{ n: 1, outcome: "open", started: n.started }];
      delete n.ended;
      delete n.summary;
    }
  });
  return [live, ...runs];
}

// The mock SESSIONS Claude chat's own run (the MockHost's Claude session id, in the e2e folder): the agent's record
// of the two subagents of "/subagents", as CliRuns reads it from the session's transcript. Its title is the agent's
// ("Claude Code session"): the session panel shows the session row's name instead.
// The session's own record as the bridge reads it from the transcript of the run the chat shows ("/subagents"),
// the message sent `ago` seconds back: each subagent starts at its call and the first ends when its hand-back
// reached the chat, after the time the chat's row says (3.7s, by Claude Code's own count, as the transcript's
// stamps do); the second starts when its call reached the chat and takes 9.4s. With `hold` it is still out, as in
// "/subagents hold". The same moments as host.ts's MockChat "/subagents" (0.6s and 0.17s after the send).
/** The record OmO 5.1.56 wrote for the MockHost OmO session's two subagents, as CliRuns.omo reads it from
 *  `senpi-task/tasks/st_*.json` (one run per session, lane `explore`, executor omo): the same run the chat shows for
 *  "/subagents", each subagent ending when its result reached the chat (0.6 s and 1.4 s after the send) after the
 *  time its row says (3.7 s and 9.4 s, OmO's `duration_ms`). The run is first start to last end, as the card's. */
function omoSessionRun({ ago = 30 } = {}) {
  const sent = now() - ago;
  const sid = "01a1ce7b-1c30-7e45-8913-aa00b3b32296";
  const node = (id, label, summary, ended, secs) => ({
    id, label, deps: [], layer: 0, state: "done", model: "claude-haiku-5-5", provider: "anthropic", executor: "omo", lane: "explore",
    started: ended - secs, ended, summary, attempts: [{ n: 1, outcome: "completed", started: ended - secs, ended }],
  });
  const nodes = [node("st_01a1ce7b", "Read a.txt first line", "alpha line", sent + 0.6, 3.7), node("st_01a1ce7c", "Count lines of b.txt", "3", sent + 1.4, 9.4)];
  const started = Math.min(...nodes.map((n) => n.started));
  const ended = Math.max(...nodes.map((n) => n.ended));
  return {
    id: `omo:${sid}`, kind: "session", agent: "omo", owner: { type: "session", id: sid }, title: "OmO session",
    cwd: "/home/you/code/manut", state: "done", started, updated: ended, ended, nodes,
  };
}

/** The records OmO 5.1.56 wrote for a foreground batch (omo-13-batch, tests/fixtures/omo-home), as CliRuns.omo reads
 *  them: the MockHost OmO session's "/batch" run, ended `ago` seconds back. */
function omoBatchRun({ ago = 2 } = {}) {
  const end = now() - ago;
  const sid = "01a1ce7b-1c30-7e45-8913-aa00b3b32296";
  const node = (id, label, summary, started, ended) => ({
    id, label, deps: [], layer: 0, state: "done", model: "claude-haiku-5-5", provider: "anthropic", executor: "omo",
    started, ended, summary, attempts: [{ n: 1, outcome: "completed", started, ended }],
  });
  const nodes = [
    node("st_01a1d076", "helper-a-first-line: read a.txt and reply FIRST_LINE: <first line>", "FIRST_LINE: alpha line", end - 28.851, end - 8.926),
    node("st_01a1d077", "helper-b-line-count: count lines of a.txt and reply LINE_COUNT: <number>", "LINE_COUNT: 3", end - 28.594, end),
  ];
  return {
    id: `omo:${sid}`, kind: "session", agent: "omo", owner: { type: "session", id: sid }, title: "OmO session",
    cwd: "/home/you/code/manut", state: "done", started: end - 28.851, updated: end, ended: end, nodes,
  };
}

function sessionRun({ ago = 30, hold = false } = {}) {
  const sent = now() - ago;
  const node = (id, label, summary, started, ended) => ({
    id, label, deps: [], layer: 0, state: ended === undefined ? "running" : "done", model: "claude-fable-5-2", executor: "claude",
    lane: "general-purpose", started, attempts: [{ n: 1, outcome: ended === undefined ? "open" : "completed", started, ...(ended === undefined ? {} : { ended }) }],
    ...(ended === undefined ? {} : { summary, ended }),
  });
  const back = sent + 0.6;
  const second = sent + 0.17;
  const nodes = [node("sa-1", "Read a.txt first line", "alpha line", back - 3.7, back), node("sa-2", "Count lines of b.txt", "3", second, hold ? undefined : second + 9.4)];
  const t = back - 3.7;
  const end = second + 9.4;
  return {
    id: "claude:11111111-2222-4333-8444-555555555555", kind: "claude-task", agent: "claude",
    owner: { type: "session", id: "11111111-2222-4333-8444-555555555555" }, title: "Claude Code session",
    cwd: "/home/you/code/manut", state: hold ? "running" : "done", started: t, updated: hold ? now() : end,
    ...(hold ? {} : { ended: end }), nodes,
  };
}

// the bridge's run_summary: `failed` = open failures; a failure its repairs all fixed counts as `repaired`
const runCounts = (r) => {
  const fixed = r.nodes.filter(
    (n) => (n.state === "failed" || n.state === "blocked") && r.nodes.some((m) => m.repairOf === n.id) && r.nodes.filter((m) => m.repairOf === n.id).every((m) => m.state === "done"),
  ).length;
  return {
    nodes: r.nodes.length,
    done: r.nodes.filter((n) => n.state === "done").length,
    running: r.nodes.filter((n) => n.state === "running").length,
    failed: r.nodes.filter((n) => n.state === "failed" || n.state === "blocked").length - fixed,
    ...(fixed ? { repaired: fixed } : {}),
  };
};

const PROVIDERS = [
  { slug: "claude-proxy", name: "Claude (proxy)", models: ["Opus 5.5", "Sonnet 5.5", "Haiku 5"] },
  { slug: "openai", name: "OpenAI", models: ["gpt-6.1-sol", "gpt-6.1-terra"] },
  // several vendors behind one provider, so the picker's search and vendor chips have something to sort
  {
    slug: "openrouter",
    name: "OpenRouter",
    models: ["anthropic/claude-opus-5-5", "google/gemini-3-pro", "deepseek/deepseek-v4.1", "x-ai/grok-4.7", "qwen/qwen3-coder"],
  },
  { slug: "ollama", name: "Ollama", models: ["llama-4-maverick", "my-local-model"] },
];
// bots.ready: Hermes' sentence for a bot with no AI account, and each sign-in's models as
// models.options lists them once signed in (the first is an Opus tier, so the cost-safe pick is the second).
const NOT_CONNECTED = "Hermes is not connected to any AI provider yet. Run `hermes model` to pick one, type `/login` in chat, or add a key with `hermes auth add <provider>`.";
const SIGN_IN_MODELS = {
  anthropic: { slug: "anthropic", name: "Anthropic", models: ["claude-opus-5-5", "claude-sonnet-5", "claude-haiku-4-5"] },
  "openai-codex": { slug: "openai-codex", name: "ChatGPT or Codex Subscription", models: ["gpt-6-sol", "gpt-6-luna"] },
  nous: { slug: "nous", name: "Nous Portal", models: ["anthropic/claude-fable-5.2", "moonshotai/kimi-k3"] },
};
// mock.providers {fixture: "long"}: the long catalogs of a real profile (Nous Portal ~60, OpenRouter ~60); "empty": none, as a
// Hermes with no account lists.
const PROVIDERS_LONG = JSON.parse(readFileSync(new URL("./fixtures/providers-long.json", import.meta.url), "utf-8"));
let providerFixture = "default";
const REASONING_LEVELS = ["none", "low", "medium", "high", "xhigh"];

// ---- mutable state ---------------------------------------------------------------------------

let calls = [];
// What the bridge would hand Hermes' prompt.submit (the text after the reply-target block is added).
let submits = [];
let bots, history, models, turns, pending, idSeq, queues, avatars, folders, runs, cliRuns, cliTitles, peers, peerBots;
/** The asks whose giving up a test makes happen (`mock.ask` with `timeout_ms: "held"`, then `mock.expire`): by request id, the step that
 *  gives up, which does nothing once the ask was answered, cancelled or its turn ended. A spec that must make something happen before an ask
 *  gives up holds the moment instead of racing a timer on a slow machine (CodeRabbit, 5 Dec 2026). */
const heldExpiries = new Map();
/** Reply asks whose words can be changed (item 237n), by request id: { bot, words, revision }. Kept after they settle or time out. */
const replyAsks = new Map();
/** Reply asks that timed out, by request id: { bot, words }, for `approval.ask_again`. */
const timedOutReplies = new Map();
/** `approval.ask_again`'s record: the old request id to the new ask's, so asking again twice for one ask makes one new ask. */
const askedAgain = new Map();
// Automations and plugins: what the pages read and change (reset with everything else).
let automations, plugins, inspected, offlineWrites;
/** bots.restart: what the next restart answers per bot, which bot refused last (for "Restart anyway"). */
let restartNext, restartRefused, pluginLoadNext;
let team; // My team: null while the team ops are off, else { paused, since, removals: Map, refuse: Map }
let powers = null; // mock.powers: null while off, else Map<shop shown, Map<member, Set<power set to Never>>>
// The write powers the owner chooses for each member, as @manut/member-grants' roster lists them, and the one power each member's
// staged ask (`/approve`) is for. The rule itself is `decide` and `withChoice` there; this stand-in keeps the same answers.
const POWER_WRITES = {
  nam: ["reply_customers", "place_orders", "change_orders"],
  pim: ["publish_posts"],
  ton: ["confirm_payment", "send_books", "ask_refund", "append_books"],
};
const STAGED_ASK_POWER = { nam: "reply_customers", pim: "publish_posts", ton: "send_books" };
const POWER_WORDS = { reply_customers: "Reply to customers", publish_posts: "Publish posts", send_books: "Send the books" };
// Manut's updates (item 333a): the posts `updates.list` answers, newest first, as the API's `GET /v1/feed` would after decoding, or
// "refused" while mock.updates set it to refuse. Empty after every reset, as a new shop's feed is.
let updatePosts = [];
// The daily summary's switch (item 333b), the owner's: off at 08:00 after every reset, as a new shop's is; null while mock.summary made
// the person a helper, who is shown nothing of it.
const SUMMARY_OFF = { on: false, hour: 8, minute: 0, timeZone: "Asia/Bangkok", language: "en", maxDailySatang: 2 };
let summarySwitch = { ...SUMMARY_OFF };
let held = false; // mock.hold: scripted steps wait while it is on (see `schedule`)
let startDelayMs = 50; // mock.startDelay: how long a message taken off the queue waits before its own turn starts (see `endTurn`)
// How long the last message taken off a queue waited, measured here, before its turn started: `mock.startDelay` with no `ms` answers it, so a
// spec reads the wait from the bridge and not from when its own worker happened to look (CodeRabbit, 5 Dec 2026). Null before any.
let lastStartWaitedMs = null;
let startHeld = false; // mock.startHold: a message whose delay is over waits for the gate while it is on (see `endTurn`)
// The steps that fell due while `held` was on, waiting for it to end (see `schedule`).
const parked = [];
let stepSeq = 0;
// A lane's key (the bot, or `<bot>\u0000<folder chat or thread>`) -> the message taken off that lane's queue whose turn has not started yet:
// { timer, due, start }. The lane is that message's from the moment it is taken off, so nothing else starts on it in the meantime (see `endTurn`).
const starting = new Map();
const STANDALONE = new Set(["omh-tui"]);
const gatewayOf = (name) => (STANDALONE.has(name) ? name : "default");
const gatewayBots = (gw) => Object.values(bots).filter((x) => gatewayOf(x.name) === gw);
const restartTimers = new Set();
// Every ask event sent, by request id: chat.open sends the ones still pending again, as the bridge does.
let asked;
let threadHistory = new Map(); // thread id -> its messages (as thread.open returns them)
let threadsShown = new Set(); // bots whose threads the app read (thread.list): their main-chat turns carry the note
let answers = {}; // bot -> recorded answers for its next main-chat turns (mock.answer)
// Bots that have no Bot Chat yet (mock.noBotChat): chat.open with existing_only answers not_found for them.
let noBotChat = new Set();
/** The person's shops, as `shops.list` answers them (docs/several-shops.md): none until mock.shops sets them. */
let shops = { shops: [], current: null, left: [] };
/** Per-workspace Settings › How Manut answers values (item 237x), reset on mock.reset. */
let answerStyles = new Map();
/** Timers of subagents still reporting after their turn ended (cleared by mock.reset). */
const subTimers = new Set();
// Bots whose turns the test drives by hand (mock.manual).
let manual;
// chat.steer: per bot "accept" (default) or "reject" (mock.steerMode), and every steer taken (mock.steers)
let steerMode = new Map();
let steers = [];
// Bots whose skills.list is empty (mock.noSkills).
let noSkills;
// Tasks › Linear: the bots whose config names a Linear MCP server (mock.linear {bot, server|null})
let linearMcp;
let notReady = new Map();

// What each bot has done (bots.info): sessions per place, skills, routines.
const INFO_SEED = {
  kami: { places: { slack: 78, discord: 48, cron: 15 }, first: 14 * 24 * 3600, skills: 134 },
  friren: { places: { telegram: 6 }, first: 3 * 24 * 3600, skills: 12 },
  default: { places: {}, first: null, skills: 41 },
};

// Every bot's skills (skills.list), sorted by name as the bridge sends them: plan and review, one that only
// contains "pl", and one long name with a long description.
const SKILL_SEED = [
  { name: "deep-interview", description: "Ask the questions that settle what to build before any code is written." },
  { name: "explain-code", description: "Walk through a piece of code and say what each part does." },
  {
    name: "long-document-reading-and-summarising",
    description: "Read a document far larger than the context in passes, keep a running outline, and answer with page refe…",
  },
  { name: "plan", description: "Break the work into steps and agree on them before doing it." },
  { name: "research", description: "Find sources, read them and answer with citations." },
  { name: "review", description: "Review a diff for correctness, tests and risk, worst first." },
];
// Hermes' slash commands for a bot chat's `/` menu (commands.list). `compress` names "research" in its description,
// so `/research` (a skill) also matches it: Enter must still send the skill as typed.
const COMMAND_SEED = [
  { name: "compress", description: "Summarise the context so a long research run can go on", hint: "" },
  { name: "help", description: "Show the commands", hint: "" },
  { name: "model", description: "Switch the model for this chat", hint: "[model|reset] [--provider name]" },
  { name: "new", description: "Start a new session", hint: "" },
];
// Skills that arrive later (mock.skills): an install that registers oh-my-hermes' skills, listed from the
// `after`-th skills.list read on (0 = at once). Cleared by mock.reset.
let skillsLater = { add: [], after: 0 };

// Subscription usage (usage.read). "default": Codex 73 % / 60 %, Claude limited (a refused request: no %), Grok on
// PATH only. "stale": the same Codex record after both reset times passed (no numbers). "claude": Claude Code's
// percentages from manut's own record of what it reported (12 % / 6 %), with an manut login at 81 % and one with no
// record yet. "claudeNone": Claude Code on PATH with no record yet. Switch with mock.usage {fixture}.
let usageFixture = "default";
const USAGE = {
  default: () => [
    { id: "codex", plan: "pro", state: "near", source_mtime: now() - 120,
      windows: [
        { label: "5 hours", used_percent: 73, resets_at: now() + 107 * MIN },
        { label: "Weekly", used_percent: 60, resets_at: now() + (4 * 24 + 23) * 3600 },
      ] },
    { id: "claude", state: "limited", source_mtime: now() - 600,
      windows: [{ label: "Weekly", resets_at: now() + 3 * 3600 + 12 * MIN }],
      // five logins (Claude Code's own, also in CLIProxyAPI, and CLIProxyAPI's other four), each with its own record
      accounts: [
        { email: "owner@example.com", label: "", source: "cli", in_cpa: true, state: "limited", resets_at: now() + 3 * 3600 + 12 * MIN },
        ...["ana@example.com", "ben@example.com", "cho@example.com", "team@example.org"].map((email) => (
          { email, label: "", source: "cpa", in_cpa: false, state: "no_record" })),
      ] },
    { id: "grok", state: "connected", source_mtime: null, windows: [] },
  ],
  claude: () => [
    { id: "claude", state: "ok", source_mtime: now() - 30,
      windows: [
        { label: "5 hours", used_percent: 12.4, resets_at: now() + 107 * MIN },
        { label: "Weekly", used_percent: 6, resets_at: now() + (4 * 24 + 23) * 3600 },
      ],
      accounts: [
        { email: "owner@example.com", label: "", source: "cli", in_cpa: false, state: "ok", used_percent: 12.4, resets_at: now() + 107 * MIN },
        { email: "work@example.com", label: "Work", source: "manut", in_cpa: false, state: "near", used_percent: 81, resets_at: now() + 3 * 3600 },
        { email: "new@example.com", label: "", source: "manut", in_cpa: false, state: "no_record" },
      ] },
  ],
  claudeNone: () => [{ id: "claude", state: "connected", source_mtime: null, windows: [] }],
  stale: () => [
    { id: "codex", plan: "pro", state: "stale", source_mtime: now() - 9 * 24 * 3600,
      windows: [
        { label: "5 hours", resets_at: now() - 8 * 24 * 3600, stale: true },
        { label: "Weekly", resets_at: now() - 2 * 24 * 3600, stale: true },
      ] },
  ],
};

// Accounts (accounts.*), shaped like the real bridge: every coding CLI, the CLI's own login first ("default").
// Claude: signed in on this computer (owner@example.com), plus a local CLIProxyAPI holding 5 logins, listed from
// its file names: owner@example.com is one of them (that row says so), the other 4 are read-only `cpa:<n>` rows. Codex: this computer + "Work", this computer in use. pi: on this computer, signed in. oh-my-pi, Grok,
// Gemini: not installed. mock.accounts {limit: id, cli?} marks an account limited (as its usage record would); {lift: id}
// ends that limit.
const ACCT_CLIS = ["claude", "codex", "pi", "omp", "grok", "gemini"];
const CPA_EMAILS = ["ana@example.com", "ben@example.com", "cho@example.com", "team@example.org"];
const ACCT_INSTALLED = { claude: true, codex: true, pi: true, omp: false, grok: false, gemini: false };
let acct, acctActive, acctLimited, acctLabels, acctUsage;
const ACCT_ID = /^[a-z0-9][a-z0-9._-]{0,39}$/;
function accountsList() {
  return {
    groups: ACCT_CLIS.map((cli) => {
      const rows = acct[cli].map((a) => {
        const limited = acctLimited[`${cli}:${a.id}`];
        const state = !a.logged_in ? "login" : limited ? "limited" : a.id === acctActive[cli] ? "active" : "ready";
        return {
          id: a.id,
          label: a.id === "default" ? acctLabels[cli] ?? "" : a.label,
          email: a.email ?? "",
          state,
          dir: a.id === "default" ? null : `/mock/.manut/accounts/${cli}/${a.id}`,
          usage: acctUsage[`${cli}:${a.id}`] ?? (cli === "codex" && a.id === "default" ? USAGE.default()[0] : null),
          ...(limited ? { resets_at: limited } : {}),
          ...(cli === "claude" && a.email === "owner@example.com" ? { in_cpa: true } : {}),
        };
      });
      if (cli === "claude") {
        CPA_EMAILS.forEach((email, i) =>
          rows.push({ id: `cpa:${i + 2}`, label: "", email, state: "ready", dir: null, usage: null, source: "cpa" }),
        );
      }
      return {
        cli,
        installed: ACCT_INSTALLED[cli],
        active: acctActive[cli],
        accounts: rows,
        ...(cli === "claude" ? { also: { name: "CLIProxyAPI", accounts: 5 } } : {}),
      };
    }),
  };
}
const acctUpdate = () => setTimeout(() => broadcast({ event: "accounts.update", bot: "" }), 0);
function acctFind(p) {
  if (!ACCT_CLIS.includes(p.cli)) throw new OpError("bad_request", "unknown cli");
  const id = p.account;
  if (typeof id !== "string" || (id !== "default" && !ACCT_ID.test(id))) throw new OpError("bad_request", "bad account id");
  const a = acct[p.cli].find((x) => x.id === id);
  if (!a) throw new OpError("not_found", "no such account");
  return a;
}

function reset() {
  replyAsks.clear();
  timedOutReplies.clear();
  askedAgain.clear();
  updatePosts = [];
  summarySwitch = { ...SUMMARY_OFF };
  held = false;
  startDelayMs = 50;
  lastStartWaitedMs = null;
  startHeld = false;
  // the steps that waited belong to turns that are about to be dropped, so they are forgotten, not run
  parked.length = 0;
  // and so are the messages taken off a queue, whose turns would otherwise start on a bridge that has been reset
  for (const s of starting.values()) clearTimeout(s.timer);
  starting.clear();
  shops = { shops: [], current: null, left: [] };
  answerStyles = new Map();
  usageFixture = "default";
  skillsLater = { add: [], after: 0 };
  providerFixture = "default";
  acct = {
    claude: [{ id: "default", label: "", email: "owner@example.com", logged_in: true }],
    codex: [{ id: "default", label: "", logged_in: true }, { id: "work", label: "Work", logged_in: true }],
    pi: [{ id: "default", label: "", logged_in: true }],
    omp: [{ id: "default", label: "", logged_in: false }],
    grok: [{ id: "default", label: "", logged_in: false }],
    gemini: [{ id: "default", label: "", logged_in: false }],
  };
  acctActive = Object.fromEntries(ACCT_CLIS.map((c) => [c, "default"]));
  acctLimited = {};
  acctLabels = {};
  acctUsage = {};
  for (const t of Object.values(turns ?? {})) t?.timers.forEach(clearTimeout);
  for (const h of subTimers) clearTimeout(h);
  subTimers.clear();
  bots = Object.fromEntries(BOT_SEED.map((b) => [b.name, { ...b }]));
  history = Object.fromEntries(
    Object.entries(HISTORY_SEED).map(([bot, rows]) => [
      bot,
      rows.map(([role, text, ago], i) => ({ id: `seed-${bot}-${i}`, role, text, ts: BOOT - ago })),
    ]),
  );
  models = Object.fromEntries(BOT_SEED.map((b) => [b.name, { model: b.model, provider: b.provider, reasoning: b.reasoning }]));
  turns = {};
  queues = {};
  avatars = {};
  threadHistory = new Map();
  threadsShown = new Set();
  answers = {};
  folders = new Map(); // folder chat id -> { bot, cwd, open }; a thread also has thread, title, started, archived
  runs = runsSeed();
  cliRuns = cliSeed();
  cliTitles = new Map(); // `<agent>:<session id>` -> the title in the agent's own files (cli.title)
  if (DEMO) seedDemo();
  automations = structuredClone(AUTOMATION_SEED);
  plugins = { kami: structuredClone(PLUGIN_SEED), friren: structuredClone(PLUGIN_SEED.filter((x) => x.source === "bundled")),
    default: structuredClone(PLUGIN_SEED.filter((x) => x.source === "bundled")), "omh-tui": structuredClone(PLUGIN_SEED.filter((x) => x.source === "bundled")) };
  inspected = new Map(); // `<bot>:<catalog name>` -> the sha plugins.inspect handed out
  offlineWrites = new Set();
  restartNext = new Map();
  for (const h of restartTimers) clearTimeout(h);
  restartTimers.clear();
  restartRefused = new Set();
  pluginLoadNext = null;
  team = null;
  powers = null;
  pending = new Map();
  heldExpiries.clear();
  asked = new Map();
  noBotChat = new Set();
  manual = new Set();
  steerMode = new Map();
  steers = [];
  noSkills = new Set();
  linearMcp = new Map();
  notReady = new Map(); // bot -> the sign-in provider that now passes its strict check ("" = none)
  idSeq = 0;
  calls = [];
  submits = [];
  peers = new Map(); // SSH peer id -> { label, host }
  peerBots = null; // the mock other computer's bots (null: PEER_BOTS_SEED)
}
reset();

const nextId = (p) => `${p}-${++idSeq}`;

// ---- My team (item 327): the connected runtime's team ops, turned on by `mock.team` --------------------------------------------
// The members of the roster the owner can add from a template, in the runtime's order, with what each does as the app words it.
const TEAM_TEMPLATES = {
  nam: { display_name: "Nam", description: "Drafts replies to customers" },
  pim: { display_name: "Pim", description: "Drafts posts and captions for your shop" },
  ton: { display_name: "Ton", description: "Drafts the daily sales summary and flags refunds" },
};
/** A member of the team is any bot that is not the lead, not another computer's and not a standalone profile. */
const isTeamMember = (b) => !b.is_default && !b.name.includes(":") && !STANDALONE.has(b.name);
const teamNames = () => Object.values(bots).filter(isTeamMember).map((b) => b.name);
function needTeam(op) {
  if (!team) throw new OpError("unknown_op", `no such op: ${op}`);
  const refusal = team.refuse.get(op);
  if (!refusal) return undefined;
  if (--refusal.times <= 0) team.refuse.delete(op);
  const refuse = () => {
    throw new OpError(refusal.code, refusal.message);
  };
  // A refusal marked `after` is a reply lost on its way back: the op does its work and then calls this, so the team has the change and
  // the app is told it was refused, as the connected runtime's `unavailable` is.
  if (refusal.after) return refuse;
  return refuse();
}
/** The pause of the shop the runtime shows now. The team ops name no shop, they act on the one shown (`shops.switch`), so a person with two
 *  shops has one pause for each: the one `mock.team {shops}` gave that shop, or the one every other shop shares. */
const pauseNow = () => team.byShop.get(shops.current ?? "") ?? team;
/** Verifies an optional `shop` named on any team op or `bots.rename` matches the currently viewed shop (item 327b). */
function checkTeamShop(expectedShop) {
  if (typeof expectedShop === "string" && shops.current !== null && expectedShop !== shops.current) {
    throw new OpError("shop_moved", "You switched to another workspace.");
  }
}
/** The members the owner paused one at a time in the shop shown (team.pauseMember), each with when it began, as the connected runtime
 *  flags each one whatever its Pause everyone holds. */
const aloneNow = () => (pauseNow().alone ??= new Map());
/** Per-shop `addId` tracking so a lost-reply retry with the same `addId` tells our own add from another device's race win. */
const addIdsNow = () => (pauseNow().addIds ??= new Map());
function teamState() {
  const shown = pauseNow();
  return {
    paused: shown.paused,
    since: shown.paused ? shown.since : null,
    members: teamNames(),
    routines: 0,
    running: [],
    holds: team.holds,
    templates: [...new Set([...team.templates, ...team.kept.keys()])].filter((n) => !bots[n]),
    pausedMembers: Object.fromEntries([...aloneNow()].filter(([n]) => bots[n]).map(([n, since]) => [n, since])),
    ...(typeof team.memberLimit === "number" ? { memberLimit: team.memberLimit } : {}),
  };
}
/** What the runtime adds a member from: a ready role on offer, or the template of a member taken off the team, which the runtime keeps. */
const templateOf = (member) => {
  if (typeof member !== "string") return undefined;
  if (Object.hasOwn(TEAM_TEMPLATES, member) && team.templates.includes(member)) return TEAM_TEMPLATES[member];
  return team.kept.get(member);
};
/** `on`: the member must be on the team now (a removal); otherwise it must have a template and not be on the team (an add). */
function teamTemplate(member, on) {
  const b = typeof member === "string" ? bots[member] : undefined;
  if (on ? b && !isTeamMember(b) : !templateOf(member)) throw new OpError("not_found", "no such member");
  if (Boolean(b) !== on) throw new OpError("not_found", on ? "This member is not on the team any more." : "This member is already on the team.");
  return member;
}
function teamPause(on) {
  needTeam(on ? "team.pause" : "team.resume");
  const own = pauseNow();
  own.paused = on;
  own.since = on ? now() : null;
  broadcast({ event: "bots.update", bot: "" });
  return teamState();
}
/** Pauses one member of the team or resumes it, in the shop shown: a second press changes nothing and keeps when it began. */
function teamPauseOne(member, on) {
  needTeam(on ? "team.pauseMember" : "team.resumeMember");
  teamTemplate(member, true);
  const alone = aloneNow();
  if (on && !alone.has(member)) alone.set(member, now());
  if (!on) alone.delete(member);
  broadcast({ event: "bots.update", bot: member });
  return teamState();
}
function teamAdd(member, addId) {
  const lose = needTeam("team.add");
  const ids = addIdsNow();
  // Only enter the idempotent retry / race-detection path when the caller passed a non-empty `addId`; callers without
  // `addId` fall through to `teamTemplate(member, false)` (`not_found`), matching `HttpHost.teamMember`.
  if (typeof addId === "string" && addId && typeof member === "string" && bots[member]) {
    if (ids.get(member) === addId) {
      return { ...teamState(), alreadyAddedByThisRequest: true };
    }
    throw new OpError("already_on", "This member is already on the team.");
  }
  teamTemplate(member, false);
  if (typeof team.memberLimit === "number" && teamNames().length >= team.memberLimit) {
    throw new OpError("member_limit", "Your plan's team limit is full.");
  }
  const t = templateOf(member);
  // the lead's model as it is now: `chat.set_model` moves `models.default`, and `bots.list` reports that, not the record the bot began with
  const lead = models.default;
  // A member the runtime kept comes back as it left (its own record, its own model, its history): that is what Undo on a removal is
  // for, and a bridge that handed it the lead's model would hide a restore that changes the member (CodeRabbit, 5 Dec 2026). Only a
  // member made from its template for the first time takes the lead's model.
  const kept = team.kept.get(member)?.bot;
  bots[member] = kept
    ? { ...kept, running: false }
    : { name: member, display_name: t.display_name, is_default: false, model: lead.model, provider: lead.provider, description: t.description, status: "online", running: false, reasoning: "medium" };
  models[member] ??= { model: lead.model, provider: lead.provider, reasoning: "medium" };
  history[member] ??= [];
  if (typeof addId === "string" && addId) ids.set(member, addId);
  broadcast({ event: "bots.update", bot: member });
  lose?.();
  return teamState();
}
function teamRemoval(member) {
  needTeam("team.removal");
  teamTemplate(member, true);
  const approval = { id: nextId("team-removal"), revision: 1 };
  team.removals.set(approval.id, { member, decided: null });
  return approval;
}
function teamDecision(approval, approve) {
  needTeam("team.removalDecision");
  const held = approval && typeof approval === "object" ? team.removals.get(approval.id) : null;
  if (!held) throw new OpError("approval_required", "That question is not open any more.");
  // an approval settles once: a second answer to it is refused, as the approval core refuses it
  if (held.decided !== null) throw new OpError("already_decided", "That question was already answered.");
  held.decided = approve === true;
  return {};
}
function teamRemove(member, approval) {
  needTeam("team.remove");
  teamTemplate(member, true);
  const held = typeof approval === "string" ? team.removals.get(approval) : null;
  if (!held || held.member !== member || held.decided !== true) throw new OpError("approval_required", "That removal was not approved.");
  // consumed in the same write: the one yes takes one member off, and nothing of the member's is deleted
  team.removals.delete(approval);
  // Its work stops as it goes, whole: the turn it is in, what waits behind it and the asks it was holding, in the main chat and in every
  // folder chat or thread. A turn left scripted would call back into a roster the member is no longer in (a recorded answer that makes a
  // thread asks for the bot, which is gone) from a timer, where nothing catches the refusal and the bridge stops for the test worker
  // (CodeRabbit, 5 Dec 2026). Its history and its threads stay, for the Undo that brings it back.
  const mine = (key) => key === member || key.startsWith(`${member}\u0000`);
  // The asks it was holding are told they are over, before the turns that held them end, as `thread.remove` tells its own: an ask the app
  // still draws would otherwise wait for an answer nobody can give, and `endTurn` forgets an ask without a word, which is right for a turn
  // that ends by itself and not for one that is taken away (CodeRabbit, 5 Dec 2026).
  for (const [id, w] of pending) {
    if (!mine(w.bot)) continue;
    pending.delete(id);
    clearTimeout(w.timer);
    ev(w.bot, "prompt.expired", { request_id: id, reason: "cancelled" });
  }
  for (const key of new Set([...Object.keys(turns), ...Object.keys(queues), ...starting.keys()])) {
    if (!mine(key)) continue;
    endTurn(key, "interrupted", { drop: true });
    dropLane(key);
  }
  team.kept.set(member, { display_name: bots[member].display_name, description: bots[member].description, bot: { ...bots[member] } });
  delete bots[member];
  // Removal clears the member's own pause and stored addId, as the API's removal does, so adding it again brings it back working.
  aloneNow().delete(member);
  addIdsNow().delete(member);
  broadcast({ event: "bots.update", bot: member });
  return teamState();
}

// ---- SSH peers (the bridge's multiplexer, BOUNDARY rule 31) ------------------------------------
const PEER_URL = /^ws:\/\/127\.0\.0\.1:[0-9]{1,5}\/\?token=[0-9a-f]{32}$/;
const PEER_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PEER_HOST = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,31}@)?[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;
const PEER_BOTS_SEED = [
  { name: "mini", display_name: "mini", is_default: false, model: "Sonnet 5.5", provider: "claude-proxy", description: "builds and nightly checks", status: "online", running: false, reasoning: "medium" },
];
const remoteKeys = () => Object.keys(bots).filter((n) => n.includes(":"));
function dropPeer(id) {
  for (const k of remoteKeys()) if (k.startsWith(`${id}:`)) {
    delete bots[k];
    delete history[k];
    delete models[k];
  }
  peers.delete(id);
}
const remoteRefusal = (b, op) => {
  const label = b.host?.label ?? "that computer";
  if (op === "bots.restart") return new OpError("remote_bot", `manut does not restart Hermes on another computer. Restart it on ${label} itself.`);
  return new OpError("remote_bot", `Folder chats run in a folder on this computer; ${label}'s bots run on another one.`);
};
const PEER_HINT =
  '[manut] To connect a Hermes on another computer to this app over SSH, reply with one fenced block ```manut-peer {"host": "<ssh config alias or user@host>", "label": "<short name>"}``` (optional "port"). manut shows a Connect over SSH card and connects only when the user presses Connect; it uses key login only. If you do not know the host, ask.';
const peerAsk = (text) =>
  !text.includes("manut-peer") && /(?<![A-Za-z])ssh(?![A-Za-z])|맥\s*미니|mac\s*mini|다른\s*컴퓨터|another\s+(computer|machine)/i.test(text) && /hermes|헤르메스|bot|봇|붙|연결|connect|attach|add/i.test(text);
const publicBot = ({ reasoning, ...b }) => ({
  ...b,
  // a pause that holds routines alone (`mock.team {holds: "routines"}`) flags no member, as the Connected runtime's does
  ...(team && isTeamMember(b) && ((team.holds === "team" && pauseNow().paused) || aloneNow().has(b.name)) ? { paused: true } : {}),
  model: models[b.name].model,
  provider: models[b.name].provider,
  avatar_rev: avatars[b.name]?.rev ?? null,
});

// ---- WebSocket server ------------------------------------------------------------------------

const clients = new Set();

function frame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) head = Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]);
  else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, payload]);
}

function sendJson(sock, obj) {
  if (!sock.destroyed && sock.writable) sock.write(frame(0x1, Buffer.from(JSON.stringify(obj))));
}
function broadcast(ev) {
  for (const c of clients) sendJson(c, ev);
}

function attach(sock, onText) {
  let buf = Buffer.alloc(0);
  let frag = null; // { opcode, parts }
  sock.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const fin = (buf[0] & 0x80) !== 0;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const need = off + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      let payload = buf.subarray(off + (masked ? 4 : 0), need);
      if (masked) {
        const mask = buf.subarray(off, off + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
      }
      buf = buf.subarray(need);
      if (opcode === 0x8) {
        sock.end(frame(0x8, payload.subarray(0, 2)));
        return;
      }
      if (opcode === 0x9) {
        sock.write(frame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) continue;
      if (opcode === 0x1 || opcode === 0x2) frag = { opcode, parts: [payload] };
      else if (opcode === 0x0 && frag) frag.parts.push(payload);
      else continue;
      if (fin) {
        const text = Buffer.concat(frag.parts).toString("utf8");
        frag = null;
        onText(text);
      }
    }
  });
}

const server = http.createServer((req, res) => {
  // split by hand: `new URL` throws on a request target it cannot read, and a throw here would stop the bridge for every spec on it
  const [path, query = ""] = (req.url ?? "/").split("?");
  // The way back from `mock.move` that needs no WebSocket and no memory of the port the bridge moved to: while it is moved, the first port
  // destroys every WebSocket upgrade, so a spec that lost track of the new port (a Playwright worker started again after a failure starts
  // with nothing, but the same stand-in bridge) could never reach `mock.move {on: false}`. A plain GET is not an upgrade, so it is answered
  // here, and the app, which only ever opens a WebSocket, never sends one. It asks for the bridge's token as the WebSocket does.
  if (req.method === "GET" && path === "/mock/unmove") {
    if (!TOKENS.has(new URLSearchParams(query).get("token") ?? "")) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("manut mock bridge: wrong token\n");
      return;
    }
    // does nothing when the bridge was not moved, so a spec can always ask it
    unmove();
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("manut mock bridge: back on its first port\n");
    return;
  }
  res.writeHead(426, { "content-type": "text/plain" });
  res.end("manut mock bridge: WebSocket only\n");
});

/** The listener that stands in for the bridge after `mock.move`; `null` while the first port serves. */
let moved = null;
function unmove() {
  if (!moved) return;
  const gone = moved;
  const port = gone.address()?.port;
  moved = null;
  // a beat later, so a control connection on that port (mock.reset asked there) gets its answer first
  setTimeout(() => {
    for (const c of clients) if (c.localPort === port) c.destroy();
    gone.close();
  }, 20);
}

server.on("upgrade", (req, sock) => {
  // moved: the old bridge is gone, so its port takes no connection
  if (moved) sock.destroy();
  else accept(req, sock);
});

function accept(req, sock) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const key = req.headers["sec-websocket-key"];
  if (!TOKENS.has(url.searchParams.get("token") ?? "")) {
    sock.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  if (!key || String(req.headers.upgrade).toLowerCase() !== "websocket") {
    sock.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    return;
  }
  const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
  sock.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  sock.setNoDelay(true);
  clients.add(sock);
  sock.on("close", () => clients.delete(sock));
  sock.on("error", () => clients.delete(sock));
  attach(sock, (text) => handleFrame(sock, text));
}

// ---- ops -------------------------------------------------------------------------------------

class OpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function needBot(p) {
  if (typeof p.bot !== "string" || !p.bot) throw new OpError("bad_request", "missing bot");
  const b = bots[p.bot];
  if (!b) throw new OpError("unknown_bot", `no bot named ${p.bot}`);
  if (b.status === "offline") throw new OpError("bot_offline", `${p.bot} is offline`);
  return b;
}
/** A bot by name whatever its status (an offline bot can be started). */
function needBotAny(p) {
  if (typeof p.bot !== "string" || !p.bot) throw new OpError("bad_request", "missing bot");
  const b = bots[p.bot];
  if (!b) throw new OpError("unknown_bot", `no bot named ${p.bot}`);
  return b;
}
function needThread(p, b) {
  if (typeof p.thread !== "string" || !p.thread) throw new OpError("bad_request", "missing thread");
  const f = folders.get(p.thread);
  if (!f || !f.thread || f.archived || f.bot !== b.name) throw new OpError("not_found", "no such thread");
  return f;
}
function needFolder(p, b) {
  const f = typeof p.session === "string" ? folders.get(p.session) : undefined;
  if (!f || !f.open || f.bot !== b.name) throw new OpError("not_found", "no such folder chat");
  return f;
}
// A folder chat's scripted turn runs under its own key; its events go out as the bot's, tagged `session`.
const folderTurnKey = (bot, session) => `${bot}\u0000${session}`;
function needStr(p, k) {
  if (typeof p[k] !== "string" || !p[k]) throw new OpError("bad_request", `missing ${k}`);
  return p[k];
}

// A write needs the bot's gateway: a bot marked with mock.offline answers the way the bridge does.
function needWritable(p) {
  const b = needBot(p);
  if (offlineWrites.has(b.name)) throw new OpError("bot_offline", `${b.name} is offline: gateway not running`);
  return b;
}
function jobAction(p, change) {
  const b = needWritable(p);
  if (typeof p.job !== "string" || !CRON_ID.test(p.job)) throw new OpError("bad_request", "need the automation's id");
  const j = automations.find((x) => x.bot === b.name && x.id === p.job);
  if (!j) throw new OpError("not_found", `${b.name} has no automation ${p.job}`);
  change(j);
  setTimeout(() => broadcast({ event: "routines.update", bot: b.name }), 0);
  return { job: p.job };
}
function catalogEntry(p) {
  if (typeof p.catalog_name !== "string" || !CATALOG_NAME.test(p.catalog_name)) throw new OpError("bad_request", "plugins install from the catalog by name only");
  const entry = CATALOG_SEED.find((e) => e.name === p.catalog_name);
  if (!entry) throw new OpError("not_found", `${p.catalog_name} is not in the plugin catalog`);
  return entry;
}
function pluginOf(p, key) {
  const b = needWritable(p);
  if (typeof p[key] !== "string" || !PLUGIN_NAME.test(p[key])) throw new OpError("bad_request", `need a plugin ${key}`);
  const row = (plugins[b.name] ?? []).find((x) => x.key === p[key] || x.name === p[key]);
  if (!row) throw new OpError("gateway_error", `plugin '${p[key]}' not found`);
  return row;
}

const awayFor = (bot) =>
  (AWAY_SEED[bot] ?? [])
    .map((a) => ({
      id: a.id,
      source: a.source,
      label: a.title || `${a.source[0].toUpperCase()}${a.source.slice(1)} session`,
      title: a.title,
      started_at: now() - a.started,
      last_active: now() - a.last,
      message_count: a.count,
      running: a.running,
      url: a.url ?? null,
      place: a.place ?? null,
      last_reply: a.reply ?? null,
      last_reply_at: a.reply ? now() - a.last : null,
      reply_target: a.target ?? null,
    }))
    .sort((x, y) => y.last_active - x.last_active)
    .slice(0, 20);

// runs.node_session (harness lane): one node's session as a chat. The demo plan's `contrast` node is a Hermes child
// (DeepSeek) with a later steer and its own grandchild; `code-colors` is a Codex fanout session; `page-styles` a
// Claude Code one. A subagent card's `[dag:codex-coexist-live/…]` goal reads the same Hermes child shape. Thinking
// never appears; a planted token shows masked the way the bridge masks it.
let nsClock = 0;
function nsStep(tool, args, result, ok = true) {
  nsClock += 3 + (nsClock % 7);
  return { type: "step", tool, input: JSON.stringify(args, null, 2), result, ok, ts: now() - 300 + nsClock };
}
const NS_SESSIONS = {
  "hermes:contrast": () => ({
    kind: "hermes", ref: "hermes:20261110_092410_c0ffee", model: "deepseek/deepseek-v4.1-flash", provider: "deepseek",
    parent: "Kami", title: "Contrast check", state: "running", started: now() - 290,
    items: [
      { type: "user", text: "Contrast check\n\nCheck every text colour in docs/theme.css against its background in dark and light; WCAG AA. Report the failing pairs." },
      { type: "assistant", text: "Reading the tokens first, then I will measure each pair." },
      nsStep("read_file", { path: "docs/theme.css" }, "1|:root {\n2|  --fg: #1b1b1f;\n3|  --muted: #8a8a93;"),
      nsStep("terminal", { command: "node scripts/contrast.mjs docs/theme.css" }, '{"output": "muted on bg (dark): 3.9:1  FAIL\\nfg on bg (dark): 14.2:1 ok", "exit_code": 0}'),
      { type: "user", text: "Also check the code block colours." },
      nsStep("delegate_task", { goal: "Code block palette contrast" }, '{"status": "completed"}'),
      { type: "child", ref: "hermes:20261110_092530_beef01", kind: "hermes", goal: "Code block palette contrast", state: "done",
        summary: "All 9 code colours pass AA on both themes.", model: "z-ai/glm-5.3-ultrafast", provider: "z-ai", started: now() - 160, ended: now() - 120 },
      nsStep("terminal", { command: "export TOKEN=sk-•••; node scripts/contrast.mjs --code" }, '{"output": "9/9 ok", "exit_code": 0}'),
      { type: "assistant", text: "**One pair fails AA:** `--muted` on the dark background is 3.9:1.\n\n- Raise `--muted` to `#a0a0aa` (4.6:1).\n- Code block colours: all 9 pass." },
    ],
  }),
  "hermes:20261110_092530_beef01": () => ({
    kind: "hermes", ref: "hermes:20261110_092530_beef01", model: "z-ai/glm-5.3-ultrafast", provider: "z-ai", parent: "Kami",
    title: "Code block palette contrast", state: "done", started: now() - 160, ended: now() - 120,
    items: [
      { type: "user", text: "Code block palette contrast" },
      nsStep("search_files", { pattern: "--code-" }, "docs/theme.css:40: --code-keyword: #c678dd"),
      { type: "assistant", text: "All 9 code colours pass AA on both themes." },
    ],
  }),
  "codex:code-colors": () => ({
    kind: "codex", ref: "codex:01a1dd00-0000-7000-8000-00000000c0de", model: "gpt-6.1-sol", provider: "openai", parent: "Kami",
    title: "Code block colors", state: "running", started: now() - 235, cwd: "/w/web-app-code-colors",
    items: [
      { type: "user", text: "Code block colors: give code blocks a dark palette that matches the new tokens. Open a draft PR." },
      nsStep("exec_command", { cmd: "rg -n \"pre code\" docs/" }, "docs/theme.css:88: pre code {"),
      nsStep("apply_patch", { patch: "*** Update File: docs/theme.css\n@@\n-pre code { color: #333 }\n+pre code { color: var(--code-fg) }" }, "Success. Updated 1 file."),
      nsStep("exec_command", { cmd: "pnpm test --run" }, "Process exited with code 0\n12 passed"),
      nsStep("exec_command", { cmd: "gh pr create --draft --title \"docs: code block palette\"" }, "https://github.com/rlaope/oh-my-hermes/pull/2360"),
      { type: "assistant", text: "Code blocks now use the dark palette. Tests pass. Draft PR #2360 is open." },
    ],
  }),
  "claude:page-styles": () => ({
    kind: "claude", ref: "claude:-w-web-app/aa11bb22-0000-4000-8000-0000000000aa", model: "claude-opus-5-5", parent: "Kami",
    title: "Page styles", state: "running", started: now() - 240,
    items: [
      { type: "user", text: "Page styles: apply the tokens to every docs page." },
      nsStep("Bash", { command: "ls docs/pages" }, "index.md\ninstall.md"),
      { type: "assistant", text: "Both pages use the tokens now." },
    ],
  }),
};
function nodeSessionOp(p) {
  nsClock = 0;
  const b = needBot(p);
  const pick = (k) => (NS_SESSIONS[k] ? { session: NS_SESSIONS[k]() } : { session: null });
  if (typeof p.ref === "string") {
    if (!/^(hermes|claude|claude-sub|codex):[A-Za-z0-9_.:/@-]{1,300}$/.test(p.ref) || p.ref.includes("..")) throw new OpError("bad_request", "bad session ref");
    return pick(p.ref);
  }
  if (typeof p.goal === "string") {
    const m = /^\[dag:([a-z0-9-]+)\/([a-z0-9-]+)\]$/.exec(p.goal.trim());
    if (m && m[1] === "codex-coexist-live") return pick("hermes:contrast");
    return { session: null };
  }
  const run = needStr(p, "run");
  const node = needStr(p, "node");
  const r = (runs[b.name] ?? []).find((x) => x.id === run);
  if (!r) throw new OpError("not_found", `no run ${run} for ${b.name}`);
  const n = r.nodes.find((x) => x.id === node);
  if (!n) throw new OpError("not_found", `no node ${node} in ${run}`);
  if (n.executor === "codex") return pick(`codex:${node}`);
  if (n.executor === "claude") return pick(`claude:${node}`);
  if (n.executor) return { session: null, why: "no_cli_session", executor: n.executor };
  return pick(`hermes:${node}`);
}

const OPS = {
  hello: () => ({ bridge: "mock", version: "0.1.0", hermes: { home: "/mock/.hermes", version: "mock" } }),
  "bots.list": () => ({ bots: Object.values(bots).map(publicBot) }),
  "peers.probe": (p) => {
    if (typeof p.url !== "string" || !PEER_URL.test(p.url)) throw new OpError("bad_request", "url must be the forwarded loopback address");
    return {
      version: "0.2.8",
      hermes: { home: "/home/sionic/.hermes", version: "0.23.1" },
      bots: (peerBots ?? PEER_BOTS_SEED).map(({ name, display_name, model, provider, status }) => ({ name, display_name, model, provider, status })),
    };
  },
  "peers.attach": (p) => {
    if (typeof p.peer !== "string" || !PEER_ID.test(p.peer)) throw new OpError("bad_request", "peer must be a peer id");
    if (typeof p.label !== "string" || !p.label.trim() || p.label.length > 40) throw new OpError("bad_request", "label must be 1 to 40 characters");
    if (typeof p.host !== "string" || !PEER_HOST.test(p.host)) throw new OpError("bad_request", "host must be an ssh alias or user@host");
    if (typeof p.url !== "string" || !PEER_URL.test(p.url)) throw new OpError("bad_request", "url must be the forwarded loopback address");
    dropPeer(p.peer);
    peers.set(p.peer, { label: p.label.trim(), host: p.host });
    const host = { kind: "ssh", peer: p.peer, label: p.label.trim(), host: p.host };
    for (const r of peerBots ?? PEER_BOTS_SEED) {
      const key = `${p.peer}:${r.name}`;
      bots[key] = { ...r, name: key, host };
      history[key] = [
        { id: `seed-${key}-0`, role: "user", text: "Did the nightly build pass?", ts: BOOT - 3600 },
        { id: `seed-${key}-1`, role: "assistant", text: "Yes. All 412 tests passed on the build box; the artifacts are in `dist/`.", ts: BOOT - 3540 },
      ];
      models[key] = { model: r.model, provider: r.provider, reasoning: r.reasoning };
    }
    setTimeout(() => broadcast({ event: "bots.update", bot: "" }), 0);
    return { peer: p.peer, bots: remoteKeys().filter((k) => k.startsWith(`${p.peer}:`)).map((k) => publicBot(bots[k])) };
  },
  "peers.detach": (p) => {
    if (typeof p.peer !== "string" || !PEER_ID.test(p.peer)) throw new OpError("bad_request", "peer must be a peer id");
    dropPeer(p.peer);
    setTimeout(() => broadcast({ event: "bots.update", bot: "" }), 0);
    return {};
  },
  "chat.open": (p) => {
    const b = needBot(p);
    // existing_only: a bot outside the sidebar list asked for its waiting prompts; one with no Bot Chat makes none
    if (p.existing_only === true && noBotChat.has(b.name)) throw new OpError("not_found", "this bot has no Bot Chat yet");
    const m = models[b.name];
    // asks still waiting on the person go out again after the reply (the bridge's replay)
    const waiting = [...pending.keys()].map((id) => asked.get(id)).filter((e) => e && e.bot === b.name && !e.session);
    if (waiting.length) setTimeout(() => waiting.forEach(broadcast), 0);
    return {
      session_id: `main-${b.name}`,
      messages: history[b.name],
      running: Boolean(turns[b.name]),
      model: m.model,
      provider: m.provider,
      reasoning: m.reasoning,
    };
  },
  "folder.open": (p) => {
    const b = needBot(p);
    if (b.host) throw remoteRefusal(b, "folder.open");
    const cwd = needStr(p, "cwd");
    if (!cwd.startsWith("/") && !/^[A-Za-z]:\\/.test(cwd)) throw new OpError("bad_request", "cwd must be an existing folder");
    const session = nextId("f");
    const stored = nextId("stored-f");
    folders.set(session, { bot: b.name, cwd, open: true, stored });
    const m = models[b.name];
    return { session, stored, cwd, model: m.model, provider: m.provider, reasoning: m.reasoning };
  },
  // a folder chat made before a restart, by the stored id folder.open returned (the real bridge also checks its saved
  // title is `manut · <folder name>`); any other id is not_found
  "folder.resume": (p) => {
    const b = needBot(p);
    if (b.host) throw remoteRefusal(b, "folder.resume");
    const cwd = needStr(p, "cwd");
    const stored = needStr(p, "stored");
    const was = [...folders.entries()].find(([, f]) => !f.thread && f.stored === stored && f.bot === b.name && f.cwd === cwd);
    if (!was) throw new OpError("not_found", "no such folder chat");
    was[1].open = true;
    const m = models[b.name];
    return { session: was[0], stored, cwd, model: m.model, provider: m.provider, reasoning: m.reasoning, messages: [], running: false };
  },
  "thread.create": (p) => {
    const b = needBot(p);
    if (b.host) throw new OpError("remote_bot", `Threads run on this computer; ${b.host.label}'s bots run on another one.`);
    if (p.title !== undefined && (typeof p.title !== "string" || !p.title.trim())) throw new OpError("bad_request", "title must be text");
    const old = typeof p.key === "string" ? [...folders.entries()].find(([, f]) => f.thread && f.key === `${b.name}:${p.key}`) : null;
    const thread = old ? old[0] : nextId("stored-th");
    if (!old) {
      folders.set(thread, { bot: b.name, cwd: p.cwd ?? "/home/me", open: true, thread: true, title: p.title?.trim() ?? "", started: now(), archived: false,
        key: typeof p.key === "string" ? `${b.name}:${p.key}` : null });
      threadHistory.set(thread, []);
      setTimeout(() => broadcast({ event: "thread.added", bot: b.name, thread, title: p.title?.trim() ?? "" }), 0);
    }
    const f = folders.get(thread);
    const m = models[b.name];
    return { thread, title: f.title, cwd: f.cwd, started_at: f.started, running: false, needs: false, message_count: 0, preview: "",
      model: m.model, provider: m.provider, reasoning: m.reasoning };
  },
  "thread.list": (p) => {
    const b = needBot(p);
    threadsShown.add(b.name);
    const threads = [...folders.entries()]
      .filter(([, f]) => f.thread && f.bot === b.name && !f.archived)
      .map(([thread, f]) => ({ thread, title: f.title, cwd: f.listedCwd ?? f.cwd, started_at: f.started, running: Boolean(turns[folderTurnKey(b.name, thread)]),
        needs: [...pending.values()].some((w) => w.bot === folderTurnKey(b.name, thread)), message_count: threadHistory.get(thread)?.length ?? 0,
        // as Hermes' session.list: the session's first user message
        preview: threadHistory.get(thread)?.find((m) => m.role === "user")?.text ?? "",
        // only a thread mock.threads gave a kind has one, as only the connected runtime marks its threads
        ...(f.kind ? { kind: f.kind } : {}) }))
      .sort((x, y) => y.started_at - x.started_at);
    return { threads };
  },
  "thread.open": (p) => {
    const b = needBot(p);
    const f = needThread(p, b);
    const m = models[b.name];
    return { thread: p.thread, session_id: p.thread, title: f.title, cwd: f.cwd, messages: threadHistory.get(p.thread) ?? [],
      running: Boolean(turns[folderTurnKey(b.name, p.thread)]), model: m.model, provider: m.provider, reasoning: m.reasoning };
  },
  "thread.remove": (p) => {
    const b = needBot(p);
    if (p.thread === `main-${b.name}`) throw new OpError("bad_request", "that is the bot's main chat, not a thread");
    const f = needThread(p, b);
    const key = folderTurnKey(b.name, p.thread);
    for (const [id, w] of pending) if (w.bot === key) {
      pending.delete(id);
      clearTimeout(w.timer);
      ev(key, "prompt.expired", { request_id: id, reason: "cancelled" });
    }
    dropLane(key);
    if (turns[key]) endTurn(key, "interrupted", { drop: true });
    f.archived = true;
    f.open = false;
    setTimeout(() => broadcast({ event: "thread.removed", bot: b.name, thread: p.thread }), 0);
    return { thread: p.thread, archived: true };
  },
  "thread.rename": (p) => {
    const b = needBot(p);
    const f = needThread(p, b);
    const title = typeof p.title === "string" ? p.title.trim() : "";
    if (!title || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(title)) throw new OpError("invalid_title", "Enter a name for this chat.");
    if ([...title].length > 80) throw new OpError("title_too_long", "Use a name of 80 characters or fewer.");
    f.title = title;
    f.titleCustom = true;
    setTimeout(() => broadcast({ event: "thread.renamed", bot: b.name, thread: p.thread, title }), 0);
    return { thread: p.thread, title };
  },
  "thread.auto_title": (p) => {
    const b = needBot(p);
    const f = needThread(p, b);
    return { thread: p.thread, title: f.title, generated: false };
  },
  "folder.close": (p) => {
    needBot(p);
    const f = folders.get(p.session);
    if (!f || !f.open) throw new OpError("not_found", "no such folder chat");
    f.open = false;
    const key = folderTurnKey(f.bot, p.session);
    dropLane(key);
    if (turns[key]) endTurn(key, "interrupted", { drop: true });
    return {};
  },
  "chat.send": (p) => {
    const b = needBot(p);
    const text = needStr(p, "text");
    // Same as the real bridge: a reply_to session adds one context block for the bot. Nothing is posted.
    let submitted = text;
    let reply_to = null;
    if (p.reply_to !== undefined) {
      if (typeof p.reply_to !== "string" || !p.reply_to) throw new OpError("bad_request", "reply_to must be a session id");
      const seed = (AWAY_SEED[b.name] ?? []).find((a) => a.id === p.reply_to);
      if (!seed?.target) throw new OpError("bad_request", "that session has no thread to reply in");
      const label = seed.place || seed.source;
      const kind = seed.target.split(":").length >= 3 ? "thread" : "channel";
      reply_to = { target: seed.target, label };
      submitted =
        `${text.trimEnd()}\n\n[manut] Reply target: ${seed.target} (${kind} "${label}"). Post there only if the user asked; ` +
        `use your own messaging tool or \`hermes send --to ${seed.target}\`.`;
    }
    if (p.reply_to === undefined && peerAsk(text)) submitted = `${text.trimEnd()}\n\n${PEER_HINT}`;
    submits.push({ bot: b.name, session_id: `main-${b.name}`, text: submitted, ...(p.session !== undefined ? { session: p.session } : threadsShown.has(b.name) ? { hint: true } : {}) });
    const input_id = nextId("input");
    if (p.session !== undefined) {
      const f = needFolder(p, b);
      const key = folderTurnKey(b.name, p.session);
      if (turns[key] && p.queued !== true) throw new OpError("busy", "a turn is running");
      if (f.thread) {
        threadHistory.get(p.session)?.push({ id: nextId("u"), role: "user", text, ts: now() });
        if (!f.title) {
          const one = text.split(/\s+/).filter(Boolean).join(" ");
          f.title = one.length <= 40 ? one : `${one.slice(0, 39).trimEnd()}…`;
          setTimeout(() => broadcast({ event: "session.title", bot: b.name, session: p.session, title: f.title }), 0);
        }
      }
      // a message the app held (steer queue, `queued`) waits behind a still-running turn, as Hermes' own FIFO does, and behind a message that
      // was taken off the queue and has not started yet: the lane is that message's, so this one cannot start before it
      if (laneBusy(key)) (queues[key] ??= []).push(text);
      else startTurn(key, text, f);
      return { input_id };
    }
    history[b.name].push({ id: nextId("u"), role: "user", text, ts: now(), ...(reply_to ? { reply_to } : {}) });
    if (laneBusy(b.name)) (queues[b.name] ??= []).push(text);
    else startTurn(b.name, text);
    return { input_id };
  },
  // Hermes' session.steer on the main chat or a folder chat / thread the bridge made (any other id: not_found):
  // taken while that chat's turn runs, else rejected; never sent another way
  "chat.steer": (p) => {
    const b = needBot(p);
    const text = needStr(p, "text");
    const key = p.session !== undefined ? (needFolder(p, b), folderTurnKey(b.name, p.session)) : b.name;
    if (!turns[key] || steerMode.get(b.name) === "reject") return { status: "rejected" };
    steers.push({ bot: b.name, text, ...(p.session !== undefined ? { session: p.session } : {}) });
    return { status: "queued" };
  },
  "chat.interrupt": (p) => {
    const b = needBot(p);
    // Stop drops what waits, and so a message taken off the queue whose turn has not started yet as well as the running turn's queue
    if (p.session !== undefined) {
      needFolder(p, b);
      const key = folderTurnKey(b.name, p.session);
      dropLane(key);
      if (turns[key]) endTurn(key, "interrupted", { drop: true });
      return {};
    }
    dropLane(b.name);
    if (turns[b.name]) endTurn(b.name, "interrupted", { drop: true });
    return {};
  },
  "approval.respond": (p) => {
    const b = needBot(p);
    const id = needStr(p, "request_id");
    const choice = needStr(p, "choice");
    if (!["once", "session", "always", "deny"].includes(choice)) throw new OpError("bad_request", "bad choice");
    const target = p.session !== undefined ? (needFolder(p, b), folderTurnKey(b.name, p.session)) : b.name;
    const wait = pending.get(id);
    if (!wait || wait.bot !== target || wait.kind !== "approval") throw new OpError("not_found", `no pending approval ${id}`);
    // A yes to an ask whose power became Never while it waited does nothing (item 237m).
    if (choice !== "deny" && neverNow(wait.power)) {
      withdrawNever(id, wait);
      throw new OpError("never", neverLine(wait.power.id));
    }
    const reply = replyAsks.get(id);
    // a reply ask is taken only at the revision it holds now; an answer naming none was given to the first words (item 237n)
    if (reply && (p.revision ?? 1) !== reply.revision) throw new OpError("changed", "It changed since you saw it.");
    pending.delete(id);
    clearTimeout(wait.timer);
    if (reply) {
      if (choice === "deny") endTurn(target, "interrupted");
      else
        schedule(target, [
          ...tool(target, nextId("tool"), "send_reply", replyCommand(reply.words), 100, 300),
          [400, () => say(target, `Sent the reply "${reply.words}" (approved: ${choice}).`)],
          [500, () => endTurn(target, "done")],
        ]);
      return {};
    }
    resumeApproval(target, choice);
    return {};
  },
  // Change (item 237n): a waiting reply ask's words, from the revision the person saw.
  "approval.revise": (p) => {
    const b = needBot(p);
    const id = needStr(p, "request_id");
    const wait = pending.get(id);
    const reply = replyAsks.get(id);
    if (!wait || wait.bot !== b.name || !reply) throw new OpError("not_found", `no pending approval ${id}`);
    if (p.revision !== reply.revision) throw new OpError("changed", "It changed since you saw it.");
    const words = typeof p.words === "string" ? p.words.trim() : "";
    if (!words || words.length > ASK_WORDS_MAX) throw new OpError("bad_request", "bad words");
    reply.words = words;
    reply.revision += 1;
    ev(b.name, "approval.request", replyEvent(id, reply));
    return { revision: reply.revision, words, command: replyCommand(words) };
  },
  // Ask again (item 237n): a reply ask that timed out is prepared again as a new ask, in a new turn; the old one stays timed out.
  "approval.ask_again": (p) => {
    const b = needBot(p);
    const id = needStr(p, "request_id");
    if (askedAgain.has(id)) return { request_id: askedAgain.get(id) };
    const old = timedOutReplies.get(id);
    if (!old || old.bot !== b.name) throw new OpError("not_found", `no timed-out ask ${id}`);
    if (laneBusy(b.name)) throw new OpError("busy", `${b.name} is busy`);
    turns[b.name] = { timers: [], text: "(ask again)" };
    bots[b.name].running = true;
    ev(b.name, "bot.status", { status: bots[b.name].status, running: true });
    ev(b.name, "turn.start");
    const request_id = raiseReply(b.name, 0, old.words);
    askedAgain.set(id, request_id);
    return { request_id };
  },
  // Several shops: the list, a switch (which says `shops.update`, as the app's runtimes do), and a helper passing an ask
  // on to the owner, which this bridge only records (mock.calls) and answers as taken.
  "shops.list": () => ({ shops: shops.shops.map((x) => ({ ...x })), current: shops.current, left: shops.left.map((x) => ({ ...x })) }),
  "shops.switch": (p) => {
    const shop = needStr(p, "shop");
    if (!shops.shops.some((x) => x.id === shop)) throw new OpError("not_found", "no such shop");
    if (shops.current !== shop) {
      shops.current = shop;
      setTimeout(() => broadcast({ event: "shops.update", bot: "kami" }), 0);
    }
    return {};
  },
  // Settings › How Manut answers (item 237x): per-workspace tone, length and bounded instructions for E2E specs.
  "answers.read": () => {
    const current = shops.current ?? "default";
    const row = shops.shops.find((x) => x.id === current);
    const editable = row ? row.role !== "helper" : true;
    const saved = answerStyles.get(current) ?? {
      tone: row?.role === "helper" ? "formal" : "friendly",
      length: row?.role === "helper" ? "short" : "normal",
      instructions: row?.role === "helper" ? "Address clients politely by name." : "",
      at: row?.role === "helper" ? now() - 3600 : null,
    };
    return { shop: current, ...saved, editable };
  },
  "answers.set": (p) => {
    const shop = needStr(p, "shop");
    const row = shops.shops.find((x) => x.id === shop);
    if (shops.shops.length > 0 && !row) throw new OpError("not_found", "no such workspace");
    if (row && row.role !== "owner") throw new OpError("owner_only", "Only the workspace owner can change how Manut answers.");
    const TONES = ["friendly", "plain", "formal"];
    const LENGTHS = ["short", "normal", "detailed"];
    const hasTone = p.tone !== undefined;
    const hasLength = p.length !== undefined;
    const hasInstructions = p.instructions !== undefined;
    if (!hasTone && !hasLength && !hasInstructions) {
      throw new OpError("invalid_request", "invalid answer style");
    }
    if (hasTone && !TONES.includes(p.tone)) throw new OpError("invalid_request", "invalid answer style");
    if (hasLength && !LENGTHS.includes(p.length)) throw new OpError("invalid_request", "invalid answer style");
    let nextInstructions;
    if (hasInstructions) {
      if (typeof p.instructions !== "string") throw new OpError("invalid_request", "invalid answer style");
      const normalized = p.instructions.replace(/\r\n?/g, "\n").trim();
      if ([...normalized].length > 500) {
        throw new OpError("too_long", "Keep instructions to 500 characters or fewer.");
      }
      const probe = normalized.normalize("NFKC").replace(/[\u2018\u2019\u02BC]/g, "'").replace(/\s+/g, " ");
      if (/\b(?:never|don'?t|do\s+not|skip|bypass|without)\s+(?:ever\s+)?(?:ask(?:ing)?\s+(?:me|us|the\s+owner|owner|first|permission|before\b|(?:[\w']+\s+){0,3}(?:for\s+(?:my\s+|the\s+owner'?s?\s+)?(?:approval|permission|confirmation)|before\b|first\b))|confirm|approval)/i.test(probe) || /\bauto[\s-]?approve\b/i.test(probe) || /ไม่ต้องถาม/.test(probe)) {
        throw new OpError("weakens_approvals", "Instructions cannot skip approvals or send without asking. Approvals always ask you first.");
      }
      nextInstructions = normalized;
    }
    const prev = answerStyles.get(shop) ?? { tone: "friendly", length: "normal", instructions: "", at: null };
    const next = {
      tone: hasTone ? p.tone : prev.tone,
      length: hasLength ? p.length : prev.length,
      instructions: hasInstructions ? nextInstructions : prev.instructions,
      at: now(),
    };
    answerStyles.set(shop, next);
    return { shop, ...next, editable: true };
  },
  "approval.pass_on": (p) => {
    needBot(p);
    needStr(p, "request_id");
    const note = typeof p.note === "string" ? p.note.trim() : "";
    if (!note || [...note].length > 500) throw new OpError("bad_note", "Write a note of 1 to 500 characters");
    return { passed_on: { name: "", note, at: now() } };
  },
  "clarify.respond": (p) => {
    const b = needBot(p);
    const id = needStr(p, "request_id");
    const answers = p.answers;
    if (answers !== undefined) {
      if (!answers || typeof answers !== "object" || Array.isArray(answers) ||
          !Object.values(answers).every((v) => v === null || typeof v === "string"))
        throw new OpError("bad_request", "answers must map question ids to text or null");
    } else if (typeof p.answer !== "string") throw new OpError("bad_request", "missing answer");
    const wait = pending.get(id);
    if (!wait || wait.bot !== b.name || wait.kind !== "clarify") throw new OpError("not_found", `no pending clarification ${id}`);
    pending.delete(id);
    clearTimeout(wait.timer);
    if (wait.qids) {
      const given = wait.qids.filter((q) => answers?.[q] != null).length;
      resumeClarify(b.name, `${given} of ${wait.qids.length} answers`);
    } else resumeClarify(b.name, p.answer ?? Object.values(answers).find((v) => v !== null) ?? "");
    return {};
  },
  "elsewhere.list": (p) => ({ sessions: awayFor(needBot(p).name) }),
  "elsewhere.peek": (p) => {
    const b = needBot(p);
    const sid = needStr(p, "session_id");
    const away = awayFor(b.name).find((a) => a.id === sid);
    if (!away) throw new OpError("not_found", `no session ${sid} for ${b.name}`);
    const limit = Number.isInteger(p.limit) && p.limit > 0 ? p.limit : 4;
    const rows = (PEEK_SEED[sid] ?? []).map(([role, author, text, ago]) => ({
      role,
      ...(author ? { author } : {}),
      text: text.slice(0, 400),
      ts: now() - ago,
    }));
    return { messages: rows.slice(-limit), total: Math.max(away.message_count, rows.length) };
  },
  "bots.rename": (p) => {
    checkTeamShop(p?.shop);
    const b = needBot(p);
    if (typeof p.name !== "string") throw new OpError("bad_request", "name must be text");
    const name = p.name.split(/\s+/).filter(Boolean).join(" ");
    if (name.length > 64) throw new OpError("bad_request", `name is too long (${name.length} characters, max 64)`);
    const seed = BOT_SEED.find((x) => x.name === b.name);
    // An empty name goes back to the member's own: the seed's, or for a member added from a template (`team.add`), which has no seed, the
    // template's, and its id as the last word, never `undefined + undefined` (CodeRabbit, 5 Dec 2026).
    const own = b.name === "default" ? "Hermes" : seed ? seed.name[0].toUpperCase() + seed.name.slice(1) : Object.hasOwn(TEAM_TEMPLATES, b.name) ? TEAM_TEMPLATES[b.name].display_name : b.name;
    b.display_name = name || own;
    broadcast({ event: "bots.update", bot: b.name });
    return { display_name: b.display_name };
  },
  "bots.avatar": (p) => {
    const a = avatars[needBot(p).name];
    return { rev: a?.rev ?? null, data: a?.data ?? null };
  },
  "bots.set_avatar": (p) => {
    const b = needBot(p);
    if (p.clear === true) delete avatars[b.name];
    else {
      if (typeof p.data !== "string" || !/^data:image\/(png|jpeg|webp);base64,/.test(p.data))
        throw new OpError("bad_request", "use a PNG, JPEG or WebP picture");
      if (p.data.length > 2_700_000) throw new OpError("bad_request", "picture is larger than 2 MB");
      avatars[b.name] = { rev: ++idSeq, data: p.data };
    }
    broadcast({ event: "bots.update", bot: b.name });
    return { avatar_rev: avatars[b.name]?.rev ?? null };
  },
  "team.state": (p) => (checkTeamShop(p?.shop), needTeam("team.state"), teamState()),
  "team.pause": (p) => (checkTeamShop(p?.shop), teamPause(true)),
  "team.resume": (p) => (checkTeamShop(p?.shop), teamPause(false)),
  "team.pauseMember": (p) => (checkTeamShop(p?.shop), teamPauseOne(p.member, true)),
  "team.resumeMember": (p) => (checkTeamShop(p?.shop), teamPauseOne(p.member, false)),
  "team.add": (p) => (checkTeamShop(p?.shop), teamAdd(p.member, p.addId)),
  "team.removal": (p) => (checkTeamShop(p?.shop), teamRemoval(p.member)),
  "team.removalDecision": (p) => (checkTeamShop(p?.shop), teamDecision(p.approval, p.approve)),
  "team.remove": (p) => (checkTeamShop(p?.shop), teamRemove(p.member, p.approval)),
  "team.powers": (p) => powersView(powersMember("team.powers", p)),
  "team.setPower": (p) => setPower(p),
  "bots.info": (p) => {
    const b = needBot(p);
    const i = INFO_SEED[b.name] ?? { places: {}, first: null, skills: 0 };
    return {
      places: { ...i.places },
      first_active: i.first === null ? null : now() - i.first,
      last_active: Object.keys(i.places).length ? now() - 20 : null,
      skills: i.skills,
      routines: (ROUTINE_SEED[b.name] ?? []).length,
    };
  },
  "skills.list": (p) => {
    needBot(p);
    if (noSkills.has(p.bot)) return { skills: [] };
    const late = skillsLater.after-- <= 0 ? skillsLater.add : [];
    return { skills: [...SKILL_SEED, ...late].sort((a, b) => a.name.localeCompare(b.name)).map((x) => ({ ...x })) };
  },
  "commands.list": (p) => {
    needBot(p);
    return { commands: COMMAND_SEED.map((x) => ({ ...x, kind: "command", prefix: "/" })) };
  },
  "tasks.linear": (p) => {
    const server = linearMcp.get(needBot(p).name);
    return server ? { configured: true, server } : { configured: false, server: "" };
  },
  "links.places": (p) => ({ places: structuredClone(LINK_PLACES[needBot(p).name] ?? { slack: {}, discord: {} }) }),
  "panel.terminal": (p) => ({
    runs: (PANEL_RUNS[needBot(p).name] ?? []).map(({ ago, ...r }) => ({ ...r, session_id: "s-" + r.id, ts: now() - ago })),
  }),
  "panel.worktrees": (p) => ({
    worktrees: (PANEL_TREES[needBot(p).name] ?? []).map(({ ago, ...w }) => ({ ...w, last: now() - ago })),
  }),
  "panel.diff": (p) => {
    const b = needBot(p);
    const w = (PANEL_TREES[b.name] ?? []).find((t) => t.path === p.path);
    if (!w) throw new OpError("not_found", "not a worktree this bot worked in");
    return { path: w.path, branch: w.branch, repo: w.repo, truncated: false, ...PANEL_DIFF[w.path] };
  },
  "media.read": (p) => {
    const b = needBot(p);
    const path = needStr(p, "path");
    const named = history[b.name].some((m) => m.role === "assistant" && mediaLines(m.text).includes(path));
    const name = path.split("/").pop();
    const file = join(MEDIA_DIR, name);
    // One read gives both the size and the bytes. A size check followed by a second read could describe one file
    // and send another, if the file changed in between.
    let data;
    try {
      if (!named || !path.startsWith("/w/media/")) throw new Error("not named");
      data = readFileSync(file);
    } catch {
      throw new OpError("not_found", "not a file this bot sent");
    }
    const out = { path, name, mime: MEDIA_TYPES[name.split(".").pop()] ?? "application/octet-stream", size: data.length };
    if (p.info === true) return out;
    return { ...out, data_base64: data.toString("base64") };
  },
  // Stages a file for the next chat.send, like Hermes' image.attach_bytes / pdf.attach / file.attach.
  // A name starting with "fail" is refused, so the e2e can check that nothing is sent after a failed attach.
  "chat.attach": (p) => {
    needBot(p);
    const kind = needStr(p, "kind");
    const name = needStr(p, "name");
    const data = needStr(p, "data_base64");
    if (!["image", "pdf", "file"].includes(kind)) throw new OpError("bad_request", "need kind image|pdf|file");
    if (name.startsWith("fail")) throw new OpError("attach_failed", `unsupported ${kind}`);
    const bytes = Buffer.from(data, "base64").length;
    if (kind === "image") return { kind, name, text: `[User attached image: ${name}]`, ref_text: "", bytes };
    if (kind === "pdf") return { kind, name, text: `[User attached PDF: ${name} (1 page(s))]`, ref_text: "", bytes };
    return { kind, name, text: "", ref_text: `@file:.hermes/attachments/${name}`, bytes };
  },
  "runs.list": (p) => ({
    runs: (runs[needBot(p).name] ?? [])
      .map(({ nodes, ...r }) => ({ ...r, counts: runCounts({ nodes }) }))
      .sort((a, b) => Number(b.state === "running") - Number(a.state === "running") || b.updated - a.updated),
  }),
  "runs.cli": (p) => {
    const AGENTS = ["claude", "codex", "omo", "pi", "omp", "grok"];
    if (p.agent !== undefined && !AGENTS.includes(p.agent)) throw new OpError("bad_request", `agent must be one of ${AGENTS.join(", ")}`);
    if (p.cwd !== undefined && (typeof p.cwd !== "string" || !p.cwd)) throw new OpError("bad_request", "cwd must be a folder path");
    if (p.since !== undefined && typeof p.since !== "number") throw new OpError("bad_request", "since must be epoch seconds");
    return {
      runs: cliRuns
        .filter((r) => (p.agent === undefined || r.agent === p.agent) && (p.cwd === undefined || r.cwd === p.cwd) && r.started >= (p.since ?? 0))
        .map(({ nodes, ...r }) => ({ ...r, counts: runCounts({ nodes }) }))
        .sort((a, b) => Number(b.state === "running") - Number(a.state === "running") || b.updated - a.updated),
      agents: CLI_FIXTURE.agents,
    };
  },
  // the GitHub state of each PR the run's nodes name (the real bridge asks `gh`): the demo's from DEMO_PRS, any
  // other `unknown` (no gh); a PR with no repo is never asked
  "runs.prs": (p) => {
    const b = needBot(p);
    const id = needStr(p, "run");
    if (cliRuns.some((r) => r.id === id)) return { prs: {} };
    const run = (runs[b.name] ?? []).find((r) => r.id === id);
    if (!run) throw new OpError("not_found", `no run ${id} for ${b.name}`);
    const prs = {};
    for (const n of run.nodes) {
      if (!n.pr) continue;
      const known = n.pr.repo === DEMO_REPO ? DEMO_PRS[n.pr.number] : undefined;
      prs[n.id] = { ...n.pr, state: known?.state ?? "unknown" };
    }
    return { prs };
  },
  "cli.title": (p) => {
    if (p.agent !== "claude" && p.agent !== "codex") throw new OpError("bad_request", "agent must be claude or codex");
    if (typeof p.session !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.session))
      throw new OpError("bad_request", "session must be the agent's session id");
    return { title: cliTitles.get(`${p.agent}:${p.session}`) ?? "" };
  },
  "runs.node_session": (p) => nodeSessionOp(p),
  "runs.get": (p) => {
    const id = needStr(p, "run");
    const cli = cliRuns.find((r) => r.id === id);
    if (cli) return { run: cli, handoffs: {} };
    const b = needBot(p);
    const run = (runs[b.name] ?? []).find((r) => r.id === id);
    if (!run) throw new OpError("not_found", `no run ${id} for ${b.name}`);
    return { run, handoffs: HANDOFFS[id] ?? {} };
  },
  "routines.list": (p) => ({
    routines: (ROUTINE_SEED[needBot(p).name] ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      schedule: r.schedule,
      next_run_at: now() + r.next,
      last_run_at: now() + r.last,
      last_status: r.status,
      enabled: r.enabled,
    })),
  }),
  // ---- automations: read from every bot's jobs.json; changes only through the bot's cron.manage
  "automations.list": () => ({ automations: automations.map(automationRow) }),
  // ---- Manut's updates (item 333a): pages of 50 after the post `before` names, as the API reads them
  "updates.list": (p) => {
    if (updatePosts === "refused") throw new OpError("unavailable", "Manut's updates can't be read right now.");
    const from = typeof p.before === "string" ? updatePosts.findIndex((x) => x.id === p.before) + 1 : 0;
    const page = updatePosts.slice(from, from + 50);
    return { shop: "pilot:mock", posts: page, next: from + 50 < updatePosts.length ? page[page.length - 1].id : null };
  },
  // The shop named is the one the person is in, as the runtime answers for its current shop; the page refuses an answer for another.
  "updates.summary": () => ({ shop: shops.current ?? "", summary: summarySwitch }),
  "updates.setSummary": (p) => {
    if (summarySwitch === null) throw new OpError("owner_only", "Only the owner can change this.");
    // `on` is optional in the contract: a change of hour alone leaves the switch as it was.
    summarySwitch = { ...summarySwitch, ...(typeof p.on === "boolean" ? { on: p.on } : {}), ...(Number.isInteger(p.hour) ? { hour: p.hour } : {}),
      ...(Number.isInteger(p.minute) ? { minute: p.minute } : {}), ...(typeof p.language === "string" ? { language: p.language } : {}) };
    return { shop: shops.current ?? "", summary: summarySwitch };
  },
  "automations.add": (p) => {
    const b = needWritable(p);
    for (const [k, n] of [["name", 120], ["schedule", 200], ["prompt", 8000]])
      if (typeof p[k] !== "string" || !p[k].trim() || p[k].length > n) throw new OpError("bad_request", `${k} must be text (up to ${n} characters)`);
    if (p.deliver !== undefined && p.deliver !== `bot-chat:${b.name}`) throw new OpError("bad_request", "deliver is the bot's own chat or left out");
    // what Hermes' own schedule parser answers for text it cannot read
    if (!/^(every \d+\s*[mhd]|\d+[mhd]|once at .+|(\S+\s+){4}\S+|every (day|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*|daily.*|weekly.*)$/i.test(p.schedule.trim()))
      throw new OpError("cron_refused", `Invalid schedule '${p.schedule.trim()}'. Use: 30m, every 2h, 0 9 * * *, or once at 2026-12-01 09:00`);
    const id = crypto.randomBytes(6).toString("hex");
    automations.push({ bot: b.name, id, name: p.name.trim(), schedule: p.schedule.trim(), next: 3600, last: null, status: null,
      prompt: p.prompt.trim(), deliver: p.deliver ?? "local", created: now() - BOOT, repeat: { times: null, completed: 0 } });
    setTimeout(() => broadcast({ event: "routines.update", bot: b.name }), 0);
    return { job: id, name: p.name.trim() };
  },
  "automations.pause": (p) => jobAction(p, (j) => { j.paused = true; }),
  "automations.resume": (p) => jobAction(p, (j) => { j.paused = false; if (j.next === null) j.next = 3 * 24 * 3600; }),
  "automations.remove": (p) => jobAction(p, (j) => { automations = automations.filter((x) => x !== j); }),
  // ---- plugins: the catalog is a file read; everything else is the bot's plugins.manage
  "plugins.list": (p) => ({ plugins: structuredClone(plugins[needWritable(p).name] ?? []) }),
  "plugins.catalog": (p) => {
    needBot(p);
    const q = typeof p.query === "string" ? p.query.trim().toLowerCase() : "";
    const category = p.category || "";
    if ((p.query !== undefined && typeof p.query !== "string") || (category && !CATALOG_CATEGORIES.includes(category)))
      throw new OpError("bad_request", "query is text, category one of the catalog's");
    const hits = CATALOG_SEED.filter((e) => (!category || e.category === category) &&
      (!q || e.name.toLowerCase().includes(q) || e.title.toLowerCase().includes(q) || e.description.toLowerCase().includes(q)))
      .sort((a, b) => (TIER_RANK[a.tier] ?? 3) - (TIER_RANK[b.tier] ?? 3) || a.name.localeCompare(b.name));
    const categories = Object.fromEntries(CATALOG_CATEGORIES.map((c) => [c, CATALOG_SEED.filter((e) => e.category === c).length]));
    return { total: CATALOG_SEED.length, matched: hits.length, entries: structuredClone(hits), categories, generated_at: new Date(BOOT * 1000).toISOString() };
  },
  "plugins.inspect": (p) => {
    const b = needBot(p);
    const entry = catalogEntry(p);
    needWritable(p);
    const sha = crypto.createHash("sha1").update(entry.name).digest("hex").slice(0, 12);
    inspected.set(`${b.name}:${entry.name}`, sha);
    return { entry: structuredClone(entry), sha, agent: true, desktop: entry.category === "desktop",
      warnings: entry.tier === "community" ? ["Community plugin: reviewed for the catalog, not maintained by Nous Research."] : [] };
  },
  "plugins.install": (p) => {
    const b = needBot(p);
    const entry = catalogEntry(p);
    if (typeof p.inspected_sha !== "string" || !/^[0-9a-f]{7,64}$/.test(p.inspected_sha)) throw new OpError("bad_request", "install needs the sha its inspect returned");
    needWritable(p);
    const list = plugins[b.name] ?? (plugins[b.name] = []);
    // Hermes' refusals carry a reason, never a message the client has to read
    if (list.some((x) => x.name === entry.name)) throw new OpError("exists", "exists");
    if (entry.name === "brownout" || inspected.get(`${b.name}:${entry.name}`) !== p.inspected_sha) throw new OpError("source_moved", "source_moved");
    inspected.delete(`${b.name}:${entry.name}`);
    list.push({ name: entry.name, key: entry.name, title: entry.title === entry.name ? "" : entry.title, version: entry.version, source: "user",
      enabled: entry.requires_env.length === 0, tier: entry.tier, category: entry.category, catalog_name: entry.name, tools: entry.tools.length,
      hooks: entry.hooks.length, update_available: false, needs_env: [...entry.requires_env] });
    const load = pluginLoadNext ?? "live";
    pluginLoadNext = null;
    return { name: entry.name, enabled: entry.requires_env.length === 0, restart_required: load !== "live", load, restart_bot: "default",
      warnings: [], missing_env: [...entry.requires_env] };
  },
  "plugins.toggle": (p) => {
    const row = pluginOf(p, "key");
    if (typeof p.enable !== "boolean") throw new OpError("bad_request", "enable is true or false");
    row.enabled = p.enable;
    return { name: row.key, restart_required: false };
  },
  "plugins.update": (p) => {
    const row = pluginOf(p, "name");
    const unchanged = !row.update_available;
    row.update_available = false;
    return { name: row.name, unchanged, restart_required: !unchanged };
  },
  "plugins.remove": (p) => {
    const row = pluginOf(p, "name");
    if (row.source === "bundled") throw new OpError("gateway_error", "bundled plugins cannot be removed");
    plugins[p.bot] = plugins[p.bot].filter((x) => x !== row);
    return { name: row.name };
  },
  "bots.ready": (p) => {
    const b = needBot(p);
    if (p.provider !== undefined && !(typeof p.provider === "string" && /^[a-z0-9][a-z0-9_-]{0,40}$/.test(p.provider))) throw new OpError("bad_request", "provider must be a Hermes provider id");
    if (!notReady.has(b.name)) return { ok: true, provider: models[b.name].provider, model: models[b.name].model, error: "" };
    const signed = notReady.get(b.name);
    // the strict check for the provider the person signed in to passes; the bot's own check passes once its chat
    // runs on that provider (chat.set_model), as with `hermes auth add anthropic` and no model in config
    if (p.provider) return signed === p.provider ? { ok: true, provider: p.provider, model: "z-ai/glm-5.3", error: "" } : { ok: false, provider: "", model: "", error: `No usable credentials found for ${p.provider}.` };
    if (signed && models[b.name].provider === signed) return { ok: true, provider: signed, model: models[b.name].model, error: "" };
    return { ok: false, provider: "", model: "", error: NOT_CONNECTED };
  },
  "models.options": (p) => {
    const b = needBot(p);
    const signed = notReady.get(b.name);
    if (signed && SIGN_IN_MODELS[signed]) {
      return { providers: [...PROVIDERS, SIGN_IN_MODELS[signed]], current: { ...models[b.name] }, reasoning_levels: REASONING_LEVELS };
    }
    // a Hermes installed a minute ago with no account lists no provider at all (measured on Hermes 0.23.2)
    if (providerFixture === "empty") return { providers: [], current: { ...models[b.name] }, reasoning_levels: REASONING_LEVELS };
    if (providerFixture === "long") {
      return { providers: PROVIDERS_LONG.providers, current: { ...models[b.name], ...PROVIDERS_LONG.current }, reasoning_levels: REASONING_LEVELS };
    }
    return { providers: PROVIDERS, current: { ...models[b.name] }, reasoning_levels: REASONING_LEVELS };
  },
  "chat.set_model": (p) => {
    const b = needBot(p);
    if (p.session !== undefined) {
      needFolder(p, b); // a folder chat's model changes for that chat only
      if (typeof p.model !== "string") throw new OpError("bad_request", "need model");
      return { model: p.model, provider: p.provider ?? models[b.name].provider, reasoning: models[b.name].reasoning };
    }
    const cur = models[b.name];
    if (p.provider !== undefined && !PROVIDERS.some((x) => x.slug === p.provider) && !(notReady.get(b.name) === p.provider && SIGN_IN_MODELS[p.provider])) throw new OpError("bad_request", `unknown provider ${p.provider}`);
    if (p.reasoning !== undefined && !REASONING_LEVELS.includes(p.reasoning)) throw new OpError("bad_request", `unknown reasoning level ${p.reasoning}`);
    if (p.model !== undefined && typeof p.model !== "string") throw new OpError("bad_request", "model must be a string");
    models[b.name] = {
      model: p.model ?? cur.model,
      provider: p.provider ?? cur.provider,
      reasoning: p.reasoning ?? cur.reasoning,
    };
    return { ...models[b.name] };
  },
  "usage.read": () => ({ providers: USAGE[usageFixture]() }),
  "accounts.list": () => accountsList(),
  "accounts.add": (p) => {
    if (!ACCT_CLIS.includes(p.cli)) throw new OpError("bad_request", "unknown cli");
    const label = String(p.label ?? "").trim().slice(0, 40);
    const list = acct[p.cli];
    let id = label.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
    if (!id || id === "default") {
      let n = 2;
      while (list.some((a) => a.id === `account-${n}`)) n += 1;
      id = `account-${n}`;
    }
    if (list.some((a) => a.id === id)) throw new OpError("exists", `an account named ${id} already exists`);
    list.push({ id, label, logged_in: false });
    acct[p.cli] = [list[0], ...list.slice(1).sort((a, b) => a.id.localeCompare(b.id))];
    acctUpdate();
    return { id, dir: `/mock/.manut/accounts/${p.cli}/${id}` };
  },
  "accounts.set_active": (p) => {
    acctFind(p);
    acctActive[p.cli] = p.account;
    acctUpdate();
    return {};
  },
  "accounts.label": (p) => {
    const a = acctFind(p);
    const label = String(p.label ?? "").trim().slice(0, 40);
    if (a.id === "default") acctLabels[p.cli] = label;
    else a.label = label;
    acctUpdate();
    return {};
  },
  "accounts.remove": (p) => {
    const a = acctFind(p);
    if (a.id === "default") throw new OpError("bad_request", "bad account id");
    acct[p.cli] = acct[p.cli].filter((x) => x !== a);
    if (acctActive[p.cli] === a.id) acctActive[p.cli] = "default";
    acctUpdate();
    return {};
  },
  "accounts.discard": (p) => {
    const a = acctFind(p);
    if (a.id === "default") throw new OpError("bad_request", "bad account id");
    if (a.logged_in) throw new OpError("signed_in", "this account is signed in; remove it from its menu");
    acct[p.cli] = acct[p.cli].filter((x) => x !== a);
    acctUpdate();
    return {};
  },
  // ---- test control (not part of the protocol)
  // a bot whose gateway runs without oh-my-hermes' tools yet (installed while it ran): its omh row, enabled, 0 live
  "mock.omhUnloaded": (p) => {
    const b = needBot(p);
    const omh = PLUGIN_SEED.find((x) => x.name === "omh");
    plugins[b.name] = [...(plugins[b.name] ?? []).filter((x) => x.name !== "omh"), { ...structuredClone(omh), live_tools: 0 }];
    return {};
  },
  "mock.skills": (p) => {
    skillsLater = { add: Array.isArray(p.add) ? p.add : [], after: Number(p.after) || 0 };
    return {};
  },
  "mock.usage": (p) => {
    if (!(p.fixture in USAGE)) throw new OpError("bad_request", "unknown usage fixture");
    usageFixture = p.fixture;
    return {};
  },
  "mock.providers": (p) => {
    if (!["default", "long", "empty"].includes(p.fixture)) throw new OpError("bad_request", "unknown providers fixture");
    providerFixture = p.fixture;
    return {};
  },
  "mock.accounts": (p) => {
    const cli = typeof p.cli === "string" ? p.cli : "codex";
    if (typeof p.limit === "string") acctLimited[`${cli}:${p.limit}`] = now() + 2 * 3600;
    // lift: the limit is over (item 95's send at the reset reads the account as usable again)
    if (typeof p.lift === "string") delete acctLimited[`${cli}:${p.lift}`];
    // usage {id, windows: [{label, used_percent?, resets_in_min?}]}: that account's own usage record
    if (p.usage && typeof p.usage === "object") {
      const windows = (p.usage.windows ?? []).map((w) => ({
        label: w.label,
        ...(typeof w.used_percent === "number" ? { used_percent: w.used_percent } : {}),
        ...(typeof w.resets_in_min === "number" ? { resets_at: now() + w.resets_in_min * MIN } : {}),
      }));
      acctUsage[`${cli}:${p.usage.id}`] = { id: cli, state: "ok", source_mtime: now() - 60, windows };
    }
    if (p.signed_in && typeof p.signed_in === "object") {
      const a = acct[cli]?.find((x) => x.id === p.signed_in.id);
      if (a) Object.assign(a, { logged_in: true, email: p.signed_in.email ?? "" });
    }
    broadcast({ event: "accounts.update", bot: "" });
    return {};
  },
  "mock.botMade": (p) => {
    const b = needBot(p);
    if (p.kind === "routine") {
      const j = { ...structuredClone(BOT_MADE_JOB), bot: b.name, created: now() - BOOT, deliver: `bot-chat:${b.name}` };
      automations = automations.filter((x) => x.id !== j.id);
      automations.push(j);
      const row = automationRow(j);
      broadcast({ event: "routines.update", bot: b.name });
      broadcast({ event: "routine.added", bot: b.name, routine_id: j.id, name: j.name, schedule: j.schedule, next_run_at: row.next_run_at,
        deliver: j.deliver, origin: null, ts: now() });
      return { id: j.id };
    }
    if (p.kind === "plugin") {
      const entry = CATALOG_SEED.find((e) => e.name === "babysit");
      const list = plugins[b.name] ?? (plugins[b.name] = []);
      if (!list.some((x) => x.name === entry.name))
        list.push({ name: entry.name, key: entry.name, title: "", version: entry.version, source: "user", enabled: true, tier: entry.tier,
          category: entry.category, catalog_name: entry.name, tools: entry.tools.length, hooks: entry.hooks.length, update_available: false, needs_env: [] });
      broadcast({ event: "plugin.added", bot: b.name, name: entry.name, title: entry.title, tools: entry.tools.length, hooks: entry.hooks.length, ts: now() });
      broadcast({ event: "plugins.update", bot: b.name });
      return { name: entry.name };
    }
    throw new OpError("bad_request", "kind is routine or plugin");
  },
  // Hermes' own restart of one bot (the real bridge runs `hermes -p <bot> gateway restart`); the mock answers what
  // mock.restart set, then "attaches again" after a short while (bot.restarted)
  // which gateway process serves a bot: OMH TUI runs its own (standalone, as on the owner's Mac); the host gateway
  // (default) serves the others
  "bots.restart_scope": (p) => {
    const b = needBotAny(p);
    const gw = gatewayOf(b.name);
    return { gateway: gw, bots: gatewayBots(gw).map((x) => ({ name: x.name, display_name: x.display_name })) };
  },
  "bots.restart": (p) => {
    if (needBotAny(p).host) throw remoteRefusal(needBotAny(p), "bots.restart");
    const b = needBotAny(p);
    const interrupt = p.interrupt === true;
    const gw = gatewayOf(b.name);
    if (interrupt && !restartRefused.has(gw)) throw new OpError("bad_request", "Restart anyway follows a refusal for live work");
    const next = restartNext.get(b.name) ?? { outcome: "ok" };
    restartRefused.delete(gw);
    if (next.outcome === "refused" && !interrupt) {
      restartRefused.add(gw);
      // the real bridge reads Hermes' unit lines into these plain parts (work_unit): no ids, pids or brackets
      return { outcome: "refused", work: next.work ?? [{ kind: "chat", name: null, secs: 180, bot: b.name }] };
    }
    restartNext.delete(b.name);
    if (next.outcome === "failed") return { outcome: "failed", line: next.line ?? "Gateway service restart failed." };
    const takes = gatewayBots(gatewayOf(b.name));
    const back = () => {
      for (const x of takes) {
        x.status = "online";
        x.running = false;
        broadcast({ event: "bot.status", bot: x.name, status: "online", running: false });
        broadcast({ event: "bot.restarted", bot: x.name, ok: true });
      }
    };
    // "slow" holds the restarting state until the test calls mock.restartDone
    if (next.outcome === "slow") restartNext.set(b.name, { outcome: "held", back });
    else {
      const h = setTimeout(() => {
        restartTimers.delete(h);
        back();
      }, 600);
      restartTimers.add(h);
    }
    return { outcome: "ok", bots: takes.map((x) => x.name) };
  },
  "plugins.reload": (p) => {
    const b = needBot(p);
    const load = pluginLoadNext ?? "live";
    pluginLoadNext = null;
    if (load === "failed") return { load: "failed", line: `${b.display_name}'s Hermes did not answer.` };
    return { load: load === "reload" ? "live" : load, missing: load === "restart" ? ["numpy"] : [], restart_bot: "default" };
  },
  "mock.restart": (p) => {
    needStr(p, "bot");
    restartNext.set(p.bot, { outcome: p.outcome, work: p.work, line: p.line });
    return {};
  },
  "mock.restartDone": (p) => {
    const held = restartNext.get(needStr(p, "bot"));
    if (held?.back) {
      restartNext.delete(p.bot);
      held.back();
    }
    return {};
  },
  // mock.updates {posts} gives the feed these posts (newest first, `at` in ms); {refused: true} makes it refuse to be read
  "mock.updates": (p) => {
    updatePosts = p.refused === true ? "refused" : Array.isArray(p.posts) ? p.posts : [];
    return {};
  },
  // mock.summary {helper: true} makes the person a helper, who is shown nothing of the summary's switch; {} makes them the owner again
  "mock.summary": (p) => {
    summarySwitch = p.helper === true ? null : { ...SUMMARY_OFF };
    return {};
  },
  "mock.pluginLoad": (p) => {
    pluginLoadNext = p.load ?? null;
    return {};
  },
  "mock.botStatus": (p) => {
    const b = bots[needStr(p, "bot")];
    if (!b) throw new OpError("unknown_bot", p.bot);
    b.status = p.status;
    broadcast({ event: "bot.status", bot: b.name, status: p.status, running: false });
    return {};
  },
  "mock.offline": (p) => {
    needStr(p, "bot");
    if (p.on === false) offlineWrites.delete(p.bot);
    else offlineWrites.add(p.bot);
    return {};
  },
  "mock.manual": (p) => {
    needStr(p, "bot");
    if (p.on === false) manual.delete(p.bot);
    else manual.add(p.bot);
    return {};
  },
  "mock.steerMode": (p) => {
    const b = needBot(p);
    steerMode.set(b.name, p.mode === "reject" ? "reject" : "accept");
    return {};
  },
  "mock.endTurn": (p) => {
    const b = needBot(p);
    endTurn(b.name, typeof p.outcome === "string" ? p.outcome : "done");
    return {};
  },
  "mock.steers": () => ({ steers: steers.map((x) => ({ ...x })) }),
  "mock.ready": (p) => {
    const b = needBotAny(p);
    if (p.ok) notReady.delete(b.name);
    else notReady.set(b.name, typeof p.signIn === "string" ? p.signIn : "");
    return {};
  },
  "mock.noSkills": (p) => {
    noSkills.add(needStr(p, "bot"));
    return {};
  },
  "mock.cliTitle": (p) => {
    cliTitles.set(`${p.agent}:${p.session}`, String(p.title ?? ""));
    return {};
  },
  "mock.calls": () => ({ calls: calls.map((c) => ({ ...c })) }),
  "mock.submits": () => ({ submits: submits.map((x) => ({ ...x })) }),
  "mock.emit": (p) => {
    if (!Array.isArray(p.events)) throw new OpError("bad_request", "events must be an array");
    for (const ev of p.events) broadcast(ev);
    return { count: p.events.length };
  },
  // mock.sessionRun: the MockHost Claude session's own record appears (as the agent writes it during "/subagents")
  "mock.sessionRun": (p) => {
    const ago = typeof p.ago === "number" ? p.ago : undefined;
    cliRuns = [...cliRuns.filter((r) => r.owner?.type !== "session"), p.agent === "omo" ? (p.batch ? omoBatchRun({ ago }) : omoSessionRun({ ago })) : sessionRun({ ago, hold: p.hold === true })];
    return { ok: true };
  },
  "mock.threads": (p) => {
    const b = needBot(p);
    const at = (t) => (typeof t.at === "number" ? t.at : now() - (Number(t.ago) || 0));
    if (!Array.isArray(p.threads)) throw new OpError("bad_request", "threads must be an array");
    const ids = [];
    for (const t of p.threads) {
      const thread = nextId("stored-th");
      folders.set(thread, { bot: b.name, cwd: t.cwd ?? "/home/me/work", open: true, thread: true, title: String(t.title ?? ""),
        // `at` (seconds since epoch) pins the time for a test that fixes the page's clock; else `ago` before now
        started: at(t), archived: false, key: null,
        // a restored row the bridge lists before it attaches the thread: `listedCwd` (often "") until thread.open
        ...(typeof t.listedCwd === "string" ? { listedCwd: t.listedCwd } : {}),
        // the kind a connected runtime marks its threads with ("chat" or "task"): a "chat" row offers Delete… (canRemove)
        ...(t.kind === "chat" || t.kind === "task" ? { kind: t.kind } : {}) });
      threadHistory.set(thread, (t.messages ?? []).map(([role, text], i) => ({ id: `seed-${thread}-${i}`, role, text, ts: at(t) + i })));
      ids.push(thread);
    }
    setTimeout(() => broadcast({ event: "thread.added", bot: b.name, thread: ids[0] ?? "", title: "" }), 0);
    return { threads: ids };
  },
  "mock.answer": (p) => {
    const b = needBot(p);
    (answers[b.name] ??= []).push(needStr(p, "text"));
    return {};
  },
  "mock.linear": (p) => {
    const b = needBot(p);
    if (p.server) linearMcp.set(b.name, String(p.server));
    else linearMcp.delete(b.name);
    return {};
  },
  "mock.team": (p) => {
    const templates = Array.isArray(p.templates) ? p.templates.filter((n) => Object.hasOwn(TEAM_TEMPLATES, n)) : Object.keys(TEAM_TEMPLATES);
    // `shops`: { <shop id>: { paused } }, the pause each of the person's shops has of its own; a shop not named shares `paused`
    const own = p.shops && typeof p.shops === "object" ? Object.entries(p.shops) : [];
    const byShop = new Map(own.map(([id, s]) => [id, { paused: s?.paused === true, since: s?.paused === true ? now() : null }]));
    const memberLimit = typeof p.memberLimit === "number" && Number.isSafeInteger(p.memberLimit) && p.memberLimit >= 0 ? p.memberLimit : undefined;
    team = p.on === false ? null : { paused: p.paused === true, since: p.paused === true ? now() : null, holds: p.holds === "routines" ? "routines" : "team", byShop, templates, removals: new Map(), refuse: new Map(), kept: new Map(), ...(memberLimit !== undefined ? { memberLimit } : {}) };
    broadcast({ event: "bots.update", bot: "" });
    return {};
  },
  "mock.powers": (p) => {
    powers = p.on === false ? null : new Map();
    return {};
  },
  "mock.teamRefuse": (p) => {
    if (!team) throw new OpError("bad_request", "turn the team on first (mock.team)");
    const which = needStr(p, "which");
    if (p.after === true && which !== "team.add") throw new OpError("bad_request", "after is for team.add only: the reply that is lost is the add's");
    team.refuse.set(which, { code: needStr(p, "code"), message: typeof p.message === "string" ? p.message : p.code, times: Number.isInteger(p.times) && p.times > 0 ? p.times : 1, after: p.after === true });
    return {};
  },
  "mock.shops": (p) => {
    if (!Array.isArray(p.shops)) throw new OpError("bad_request", "shops must be an array");
    shops = { shops: p.shops.map((x) => ({ ...x })), current: p.current ?? p.shops[0]?.id ?? null, left: Array.isArray(p.left) ? p.left : [] };
    return {};
  },
  "mock.reset": () => {
    unmove();
    reset();
    return {};
  },
  "mock.hold": (p) => {
    held = p.on === true;
    if (!held) releaseSteps();
    return {};
  },
  // With `ms`, sets the delay; with none, only reads it. Either way it answers the delay now and how long the last message taken off a queue
  // waited before its turn started (`lastStartWaitedMs`).
  "mock.startDelay": (p) => {
    if (p.ms !== undefined) {
      if (!Number.isInteger(p.ms) || p.ms < 0) throw new OpError("bad_request", "ms must be a whole number of milliseconds");
      startDelayMs = p.ms;
    }
    return { ms: startDelayMs, waited: lastStartWaitedMs };
  },
  // The gate for a message taken off the queue: its turn starts when its delay is over and the gate is open. Lifting it starts what waited,
  // inside this call, so the events of those turns are on the socket before the answer. `waiting` is how many messages wait at the gate now.
  "mock.startHold": (p) => {
    startHeld = p.on === true;
    if (!startHeld) for (const s of [...starting.values()]) if (s.due) s.start();
    return { waiting: [...starting.values()].filter((s) => s.due).length };
  },
  "mock.move": (p) => {
    unmove();
    if (!p.on) return {};
    return new Promise((resolve) => {
      const next = http.createServer((req, res) => {
        res.writeHead(426, { "content-type": "text/plain" });
        res.end("manut mock bridge: WebSocket only\n");
      });
      next.on("upgrade", accept);
      next.listen(0, "127.0.0.1", () => {
        moved = next;
        // every connection to the old port drops, as when the bridge process dies; the one asking gets its answer first
        setTimeout(() => {
          for (const c of clients) if (c.localPort === PORT) c.destroy();
        }, 20);
        resolve({ port: next.address().port });
      });
    });
  },
  // a node of a run changes (a helper returned): its state, and the run's `updated`, as the next runs.list reads it
  "mock.runNode": (p) => {
    const run = (runs[needBot(p).name] ?? []).find((r) => r.id === needStr(p, "run"));
    if (!run) throw new OpError("not_found", "no such run");
    const node = run.nodes.find((n) => n.id === needStr(p, "node"));
    if (!node) throw new OpError("not_found", "no such node");
    node.state = needStr(p, "state");
    if (node.state !== "running" && node.state !== "waiting") node.ended = now();
    run.updated = now();
    return {};
  },
  "mock.demo": () => {
    seedDemo();
    return { run: DEMO_RUN };
  },
  // a bot whose main chat has no messages yet (first run)
  // termui: `n` extra local bots (bot01…), each with a short main chat, for the many-rows sidebar scroll test
  "mock.manyBots": (p) => {
    const n = Math.max(0, Math.min(40, Number(p.n) || 0));
    const names = [];
    for (let i = 1; i <= n; i++) {
      const name = `bot${String(i).padStart(2, "0")}`;
      bots[name] = { ...BOT_SEED[1], name, display_name: `Bot ${String(i).padStart(2, "0")}`, running: false };
      models[name] = { model: BOT_SEED[1].model, provider: BOT_SEED[1].provider, reasoning: "medium" };
      history[name] = [{ id: `seed-${name}-0`, role: "assistant", text: `Bot ${i} is ready.`, ts: now() - i * 60 }];
      names.push(name);
    }
    return { bots: names };
  },
  "mock.peerBots": (p) => {
    if (!Array.isArray(p.bots)) throw new OpError("bad_request", "bots must be an array");
    peerBots = p.bots.map((b) => ({ ...PEER_BOTS_SEED[0], ...b }));
    return {};
  },
  "mock.clearHistory": (p) => {
    history[needBot(p).name] = [];
    return {};
  },
  "mock.noBotChat": (p) => {
    noBotChat.add(needBot(p).name);
    return {};
  },
  "mock.watchRun": (p) => {
    const b = needBot(p);
    const name = needStr(p, "name");
    if (p.kind === "silent") {
      broadcast({ event: "routines.update", bot: b.name });
      return { count: 0 };
    }
    const text = typeof p.text === "string" ? p.text : `${name}: 1 matching post in #alerts\nThe deploy failed on main.`;
    const at = now();
    const id = nextId("w");
    history[b.name].push({ id, role: "assistant", text, ts: at, watch: { name, ts: at } });
    broadcast({ event: "routine.ran", bot: b.name, routine_id: `job-${name}`, name, status: "ok", ts: at, delivered: b.name });
    broadcast({ event: "routines.update", bot: b.name });
    ev(b.name, "turn.start");
    ev(b.name, "delta", { text });
    ev(b.name, "message", { id, text, watch: { name, ts: at } });
    ev(b.name, "turn.end", { outcome: "done" });
    return { id };
  },
  "mock.brief": (p) => {
    const b = needBot(p);
    const j = { ...BRIEF_JOB(b.name), created: now() - BOOT };
    automations = automations.filter((x) => x.id !== j.id);
    automations.push(j);
    broadcast({ event: "routines.update", bot: b.name });
    broadcast({ event: "brief.ready", bot: b.name, owner_name: "Hope" });
    return { id: j.id };
  },
  "mock.watches": () => {
    for (const w of WATCH_SEED) if (!automations.some((x) => x.id === w.id)) automations.push(structuredClone(w));
    for (const b of new Set(WATCH_SEED.map((w) => w.bot))) broadcast({ event: "routines.update", bot: b });
    return { count: WATCH_SEED.length };
  },
  "mock.watchQueued": (p) => {
    const b = needBot(p);
    const name = needStr(p, "name");
    const n = Number.isInteger(p.n) && p.n > 0 ? p.n : 1;
    const at = now();
    for (let i = 0; i < n; i++)
      history[b.name].push({ id: nextId("w"), role: "assistant", text: `${name}: match ${i + 1}\nA post matched.`, ts: at + i / 1000, watch: { name, ts: at + i / 1000 } });
    return { count: n };
  },
  "mock.ask": (p) => {
    const b = needBot(p);
    const kind = p.kind ?? "approval";
    if (!["approval", "reply", "clarify", "interview"].includes(kind)) throw new OpError("bad_request", "kind is approval, reply, clarify or interview");
    if (laneBusy(b.name)) throw new OpError("bad_request", `${b.name} is busy`);
    turns[b.name] = { timers: [], text: `(${kind})` };
    bots[b.name].running = true;
    ev(b.name, "bot.status", { status: bots[b.name].status, running: true });
    ev(b.name, "turn.start");
    // "held": the ask gives up only when the test says so (`mock.expire`)
    const timeout = p.timeout_ms === "held" ? "held" : Number.isInteger(p.timeout_ms) && p.timeout_ms > 0 ? p.timeout_ms : 0;
    const request_id = kind === "approval" ? raiseApproval(b.name, timeout) : kind === "reply" ? raiseReply(b.name, timeout, typeof p.words === "string" ? p.words : undefined) : kind === "clarify" ? raiseClarify(b.name, timeout) : raiseInterview(b.name, timeout);
    return { request_id };
  },
  // A reply ask's words changed by someone else with no event to the page (item 237n): the page still shows the old revision, so a
  // Change it makes is refused by the runtime as `changed`.
  "mock.reviseQuiet": (p) => {
    const reply = replyAsks.get(needStr(p, "request_id"));
    if (!reply) throw new OpError("not_found", "no such reply ask");
    reply.words = needStr(p, "words");
    reply.revision += 1;
    return { revision: reply.revision };
  },
  // The moment a held ask (`mock.ask` with `timeout_ms: "held"`) gives up. `expired` says whether it still could: false when the ask was
  // answered or cancelled first, or its turn ended.
  "mock.expire": (p) => {
    const giveUp = heldExpiries.get(needStr(p, "request_id"));
    return { expired: giveUp ? giveUp() : false };
  },
};

function handleFrame(sock, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    sendJson(sock, { id: null, ok: false, error: { code: "bad_request", message: "frame is not JSON" } });
    return;
  }
  const id = msg && typeof msg === "object" && typeof msg.id === "string" ? msg.id : null;
  if (!id || typeof msg.op !== "string") {
    sendJson(sock, { id, ok: false, error: { code: "bad_request", message: "need string id and op" } });
    return;
  }
  const { id: _id, op, ...params } = msg;
  if (!op.startsWith("mock.")) calls.push({ op, params, ts: now() });
  try {
    const fn = Object.hasOwn(OPS, op) ? OPS[op] : null;
    if (!fn) throw new OpError("unknown_op", `no such op: ${op}`);
    const result = fn(params);
    if (result instanceof Promise) {
      result.then(
        (r) => sendJson(sock, { id, ok: true, result: r }),
        (e) => sendJson(sock, { id, ok: false, error: { code: "internal", message: e?.message ?? String(e) } }),
      );
      return;
    }
    sendJson(sock, { id, ok: true, result });
  } catch (e) {
    const code = e instanceof OpError ? e.code : "internal";
    sendJson(sock, { id, ok: false, error: { code, message: e?.message ?? String(e) } });
  }
}

// ---- scripted turns --------------------------------------------------------------------------

const ev = (bot, event, fields = {}) => {
  const [b, session] = bot.split("\u0000");
  if (session !== undefined && event === "bot.status") return; // a folder chat never moves the bot's status
  const out = session !== undefined ? { event, bot: b, session, ...fields } : { event, bot, ...fields };
  if (event === "approval.request" || event === "clarify.request") asked.set(fields.request_id, out);
  broadcast(out);
};
const hangul = /[\u3131-\u318e\uac00-\ud7a3]/;

// mock.hold {on}: while it is on, a scripted step that falls due waits and does not run, so a spec can do what it has to before the turn goes
// on, whatever the speed of the machine. A step of a turn that has ended by then never runs. The steps that waited run when the hold ends, in
// the order they fell due: those of one `schedule` by their time, and those of equal time as they were given. Each step used to look again on
// a timer of its own every 20 ms, and the one that looked first after the hold ended ran first whatever its time, so a later step could run
// before an earlier one, and a last step that ends the turn could take the ones before it with it (CodeRabbit, 5 Dec 2026).
// mock.startDelay {ms} is how long a queued message waits after the turn before it ends before its own turn starts (50 ms by default), and
// mock.startHold {on} holds it there once the delay is over (see `endTurn`). All three are declared with the other fixture state, above the
// first `reset()`, which puts them back.
function schedule(bot, steps) {
  const t = turns[bot];
  const from = Date.now();
  for (const [ms, fn] of steps) {
    const step = { bot, t, fn, due: from + ms, seq: ++stepSeq };
    t.timers.push(setTimeout(() => runStep(step), ms));
  }
}
function runStep(step) {
  if (turns[step.bot] !== step.t) return;
  if (held) {
    parked.push(step);
    return;
  }
  step.fn();
}
/** The hold ended: the steps that waited run now, in the order they fell due; one that ends its turn takes the later steps of that turn with it. */
function releaseSteps() {
  const waiting = parked.splice(0).sort((a, b) => a.due - b.due || a.seq - b.seq);
  for (const step of waiting) runStep(step);
}

/** A lane is busy while a turn runs on it, and from the moment a message is taken off its queue until that message's turn starts. */
function laneBusy(key) {
  return Boolean(turns[key]) || starting.has(key);
}
/** What a lane has waiting is dropped: the message taken off its queue whose turn has not started, and every message behind it. */
function dropLane(key) {
  const s = starting.get(key);
  if (s) clearTimeout(s.timer);
  starting.delete(key);
  delete queues[key];
}

function endTurn(bot, outcome, { drop = false } = {}) {
  const t = turns[bot];
  if (!t) return;
  t.timers.forEach(clearTimeout);
  for (const [id, w] of pending) if (w.bot === bot) pending.delete(id);
  delete turns[bot];
  if (bots[bot]) bots[bot].running = false;
  if (drop) queues[bot] = [];
  ev(bot, "turn.end", { outcome });
  ev(bot, "bot.status", { status: bots[bot]?.status, running: false });
  const next = queues[bot]?.shift();
  const [owner, session] = bot.split("\u0000");
  // A message that was taken off the queue a moment ago still starts its turn, unless the roster record that was there when it was taken is
  // not there now: a member taken off the team has left (a turn for a bot that is not there would call into a roster it is not in), and one
  // put back by Undo is another record, which an old message must not start a turn for (CodeRabbit, 5 Dec 2026).
  const record = bots[owner];
  if (next === undefined || !record) return;
  // The lane is the message's from here until its turn starts, which is `startDelayMs` on, and `startHold`'s gate after that. With the lane
  // free in between, a message sent in that moment started at once, before the one that was taken off the queue before it, and the start of
  // that one then came on top of it (CodeRabbit, 5 Dec 2026). So a send meanwhile queues behind it (`laneBusy`), and every path that drops
  // what a lane has waiting drops this too (`dropLane`); a reset clears it.
  const takenAt = Date.now();
  const reservation = {
    due: false,
    timer: null,
    start: () => {
      starting.delete(bot);
      lastStartWaitedMs = Date.now() - takenAt;
      if (bots[owner] === record) startTurn(bot, next, session !== undefined ? folders.get(session) : undefined);
    },
  };
  reservation.timer = setTimeout(() => {
    if (startHeld) reservation.due = true;
    else reservation.start();
  }, startDelayMs);
  starting.set(bot, reservation);
}

function say(bot, text) {
  const id = nextId("a");
  if (history[bot]) history[bot].push({ id, role: "assistant", text, ts: now() });
  ev(bot, "message", { id, text });
}

function tool(bot, tool_id, name, detail, startMs, endMs, extra = []) {
  return [
    [startMs, () => { ev(bot, "tool.start", { tool_id, name, detail }); for (const e of extra) e(); }],
    [endMs, () => ev(bot, "tool.end", { tool_id, name, ok: true, ms: endMs - startMs })],
  ];
}

function startTurn(bot, text, folder) {
  turns[bot] = { timers: [], text };
  if (bots[bot]) bots[bot].running = true;
  ev(bot, "bot.status", { status: bots[bot]?.status, running: true });
  if (folder) {
    ev(bot, "turn.start");
    if (manual.has(bot.split("\u0000")[0])) return;
    if (text.startsWith("/approve")) return scriptApproval(bot);
    return schedule(bot, [
      ...tool(bot, "f-tool-1", "terminal", `ls ${folder.cwd}`, 80, 300),
      [360, () => say(bot, `(mock oh-my-hermes) Working in ${folder.cwd}: ${text}`)],
      [460, () => endTurn(bot, "done")],
    ]);
  }
  ev(bot, "turn.start");
  if (answers[bot]?.length) return scriptRecorded(bot, answers[bot].shift());
  if (manual.has(bot)) return;
  if (text.startsWith("/approve")) return scriptApproval(bot);
  if (text.startsWith("/clarify")) return scriptClarify(bot);
  if (text.startsWith("/interview")) return schedule(bot, [[150, () => raiseInterview(bot, 0)]]);
  if (text.startsWith("/delegate")) return scriptDelegate(bot);
  if (peerAsk(text)) return scriptPeer(bot, text);
  scriptNormal(bot, text);
}

// The bridge's split parser (manut_bridge.split_blocks), line for line: top-level fences only (not in a `>` quote,
// not inside another fence), strict JSON (exactly the keys of its kind, strings, title <= 80, task <= 4000), at most 3
// thread blocks and 1 route block. Returns the blocks and the text without them.
function splitBlocks(text) {
  const lines = text.split("\n");
  const keep = [];
  const creates = [];
  let route = null;
  const check = (kind, body) => {
    let o;
    try {
      o = JSON.parse(body);
    } catch {
      return null;
    }
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    const keys = Object.keys(o).sort().join(",");
    if (kind === "manut-thread") {
      if (keys !== "task,title" || typeof o.title !== "string" || typeof o.task !== "string") return null;
      const title = o.title.trim();
      const task = o.task.trim();
      return title && title.length <= 80 && !title.includes("\n") && task && task.length <= 4000 ? { title, task } : null;
    }
    return keys === "thread" && typeof o.thread === "string" && o.thread.trim() ? { thread: o.thread.trim() } : null;
  };
  const take = (kind, b) => {
    if (b && kind === "manut-thread") creates.push(b);
    else if (b && !route) route = b;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const inline = /^ {0,3}(`{3,})(manut-thread|manut-thread-route)[ \t]+(\{.*\})[ \t]*\1[ \t]*$/.exec(line);
    if (inline) {
      take(inline[2], check(inline[2], inline[3]));
      continue;
    }
    const m = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*(.*?)\s*$/.exec(line);
    // the JSON on the opening fence line, closed on the very next line (its task may hold `code` spans)
    const close1 = m && i + 1 < lines.length ? /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i + 1]) : null;
    const oneLine = !!(m && (m[2] === "manut-thread" || m[2] === "manut-thread-route") && m[3].startsWith("{") && close1 && close1[1][0] === m[1][0] && close1[1].length >= m[1].length);
    if (!m || line.trimStart().startsWith(">") || (m[1][0] === "`" && m[3].includes("`") && !oneLine)) {
      keep.push(line);
      continue;
    }
    let j = i + 1;
    while (j < lines.length) {
      const c = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[j]);
      if (c && c[1][0] === m[1][0] && c[1].length >= m[1].length) break;
      j += 1;
    }
    // the JSON as the body, or on the opening fence line with the close right after it (an empty body)
    if ((m[2] === "manut-thread" || m[2] === "manut-thread-route") && (!m[3] || oneLine)) {
      if (j < lines.length) take(m[2], check(m[2], m[3] || lines.slice(i + 1, j).join("\n")));
    } else keep.push(...lines.slice(i, j + 1));
    i = j;
  }
  return { creates: creates.slice(0, 3), route: creates.length ? null : route, shown: keep.join("\n").replace(/\n{3,}/g, "\n\n").trim() };
}

// A recorded answer (mock.answer) for a main-chat turn: streamed as written (blocks and all, as Hermes streams it),
// then the final `message` without its blocks, then what the blocks do (the bridge's _split_effects).
function scriptRecorded(bot, text) {
  const { creates, route, shown } = splitBlocks(text);
  const half = Math.ceil(text.length / 2);
  schedule(bot, [
    [80, () => ev(bot, "delta", { text: text.slice(0, half) })],
    [200, () => ev(bot, "delta", { text: text.slice(half) })],
    [
      320,
      () => {
        const id = nextId("a");
        if (shown) {
          history[bot]?.push({ id, role: "assistant", text: shown, ts: now() });
          ev(bot, "message", { id, text: shown });
        }
        if (route) {
          const f = folders.get(route.thread);
          if (f && f.thread && !f.archived && f.bot === bot) ev(bot, "thread.route", { thread: route.thread, title: f.title, message: id });
        }
        creates.forEach((c, n) => {
          const made = OPS["thread.create"]({ bot, title: c.title, key: `split-${id}-${n}` });
          ev(bot, "thread.split", { thread: made.thread, title: made.title || c.title, message: id });
          OPS["chat.send"]({ bot, session: made.thread, text: c.task });
        });
        endTurn(bot, "done");
      },
    ],
  ]);
}

// A bot asked to connect a Hermes on another computer answers with one `manut-peer` block (the bridge's note asked it
// to); manut turns it into the Connect over SSH chip. Nothing connects here.
function scriptPeer(bot, text) {
  const ko = hangul.test(text);
  const block = '```manut-peer\n{"host": "sionic@10.1.145.204", "label": "Mac mini"}\n```';
  const answer = ko
    ? `맥미니를 SSH로 붙일게요. 아래 버튼을 누르면 manut가 먼저 확인하고, 연결은 직접 눌러야 돼요.\n\n${block}`
    : `I'll connect the Mac mini over SSH. Press the button below: manut checks it first, and nothing connects until you press Connect.\n\n${block}`;
  schedule(bot, [
    [80, () => ev(bot, "status", { text: "Looking at ~/.ssh/config…" })],
    [300, () => say(bot, answer)],
    [400, () => endTurn(bot, "done")],
  ]);
}

function scriptNormal(bot, text) {
  const ko = hangul.test(text);
  const answer = ko
    ? `확인했어요. 로그에서 \`/v1/responses\` 502는 keep-alive 만료 때문이었고, 재시도 정책을 고쳤어요.\n\n- 원인: upstream 연결 재사용\n- 조치: idle timeout 상향`
    : `Done. The 502s on \`/v1/responses\` came from expired keep-alive connections.\n\n- Cause: upstream connection reuse\n- Fix: raised the idle timeout`;
  const parts = [answer.slice(0, 40), answer.slice(40, 90), answer.slice(90)];
  schedule(bot, [
    [80, () => ev(bot, "status", { text: "Looking into it…" })],
    [200, () => ev(bot, "thinking")],
    ...tool(bot, "tool-1", "terminal", "git log --oneline -5", 350, 700),
    ...tool(bot, "tool-2", "skill_view", "plan", 750, 950, [() => ev(bot, "skill", { name: "plan" })]),
    ...tool(bot, "tool-3", "read_file", "src/gateway/router.py", 1000, 1350),
    ...tool(bot, "tool-4", "search_files", "502 upstream", 1400, 1850),
    [1900, () => ev(bot, "thinking")],
    [2000, () => ev(bot, "delta", { text: parts[0] })],
    [2150, () => ev(bot, "delta", { text: parts[1] })],
    [2300, () => ev(bot, "delta", { text: parts[2] })],
    [2400, () => say(bot, answer)],
    [2500, () => endTurn(bot, "done")],
  ]);
}

// A delegate_task that hands out two parts of the codex-coexist dag run, with Hermes' subagent events in the order a
// real turn sent them (bridge/tests/fixtures/real-subagent-turn.json): spawn, start, thinking, a tool, then complete.
// Like the real background fan-out, the children outlive the turn: the turn ends at 600 ms, the first child returns
// at 1.6 s, the second at 2.6 s (`/delegate fail` makes it fail). The UI events are the bridge's `subagent` shape.
function scriptDelegate(bot) {
  const dag = [
    { run: "codex-coexist-live", node: "t3-doctor" },
    { run: "codex-coexist-live", node: "t5-verify" },
  ];
  const fail = /\bfail\b/.test(turns[bot]?.text ?? "");
  const deleg = `deleg_${Math.random().toString(16).slice(2, 10)}`;
  const kids = [
    { id: "sa-0-7c1f2a90", goal: "Doctor check for the Codex pack", model: "gpt-6.1-sol", dag: dag[0], cmd: "omh doctor --codex", out: "The Codex pack is current (12 skills)." },
    { id: "sa-1-3e9b44d1", goal: "Independent verify vs base + live probes", model: "claude-opus-5-5", dag: dag[1], cmd: "pnpm test --run", out: fail ? "Two probes timed out." : "All 6 probes pass on the branch." },
  ];
  const sub = (k, i, state, extra = {}) =>
    ev(bot, "subagent", { id: k.id, index: i, count: kids.length, goal: k.goal, model: k.model, dag: k.dag, state, ...(state === "queued" ? {} : { delegation: deleg }), ...extra });
  schedule(bot, [
    [80, () => ev(bot, "tool.start", { tool_id: "d1", name: "delegate_task", detail: "Doctor check for the Codex pack (+1 more)", dag })],
    [120, () => kids.forEach((k, i) => sub(k, i, "queued"))],
    [160, () => kids.forEach((k, i) => sub(k, i, "running"))],
    [220, () => ev(bot, "tool.end", { tool_id: "d1", name: "delegate_task", ok: true, ms: 140 })],
    [300, () => kids.forEach((k, i) => sub(k, i, "thinking"))],
    [420, () => kids.forEach((k, i) => sub(k, i, "running", { tool: "terminal", step: k.cmd }))],
    [500, () => say(bot, "Both subagents are on it.")],
    [600, () => endTurn(bot, "done")],
  ]);
  // after the turn: the children report back on their own
  const later = (ms, fn) => {
    const h = setTimeout(() => {
      subTimers.delete(h);
      fn();
    }, ms);
    subTimers.add(h);
  };
  later(1600, () => sub(kids[0], 0, "done", { summary: kids[0].out, seconds: 1.4 }));
  later(2600, () => sub(kids[1], 1, fail ? "failed" : "done", { summary: kids[1].out, seconds: 2.4 }));
}

// ---- A member's powers set to Never (item 237m), turned on by `mock.powers` ---------------------------------------------------------
const shopShown = () => shops.current ?? "";
/** The member's Never set in the shop shown, made on first use. */
const neverSet = (member, shop = shopShown()) => {
  if (!powers.has(shop)) powers.set(shop, new Map());
  const byMember = powers.get(shop);
  if (!byMember.has(member)) byMember.set(member, new Set());
  return byMember.get(member);
};
/** Owner only, in the shop the request names, for a member on the team whose powers the owner chooses. */
function powersMember(op, p) {
  if (!powers) throw new OpError("unknown_op", `no such op: ${op}`);
  checkTeamShop(p?.shop);
  if (shops.shops.find((s) => s.id === shops.current)?.role === "helper") throw new OpError("not_owner", "Only the owner chooses what a member may do.");
  const member = typeof p?.member === "string" ? p.member : "";
  if (!Object.hasOwn(POWER_WRITES, member) || !bots[member]) throw new OpError("not_found", "This member is not on the team any more.");
  return member;
}
const powersView = (member) => ({ member, never: POWER_WRITES[member].filter((id) => neverSet(member).has(id)) });
const neverLine = (power) => `"${POWER_WORDS[power] ?? power}" is set to Never for me, so I didn't ask you and did nothing. You can set it back to Asks first on my page in Settings.`;
/** Whether the power of a waiting or coming ask is Never now, read as the ask is made or answered. */
const neverNow = (power) => Boolean(powers && power && neverSet(power.member, power.shop).has(power.id));
/** An ask whose power is now Never stops waiting, so no answer can approve it, and its turn ends having done nothing. */
function withdrawNever(id, wait) {
  pending.delete(id);
  clearTimeout(wait.timer);
  ev(wait.bot, "prompt.expired", { request_id: id, reason: "cancelled", note: "Withdrawn: this is set to Never now." });
  say(wait.bot, neverLine(wait.power.id));
  endTurn(wait.bot, "done");
}
function setPower(p) {
  const member = powersMember("team.setPower", p);
  const answer = p?.answer;
  const power = typeof p?.power === "string" ? p.power : "";
  if ((answer !== "ask" && answer !== "never") || !POWER_WRITES[member].includes(power)) throw new OpError("not_offered", "That answer can't be chosen for this.");
  const set = neverSet(member);
  if (answer === "never") set.add(power);
  else set.delete(power);
  if (answer === "never") {
    for (const [id, w] of [...pending]) if (pending.has(id) && w.power && w.power.member === member && w.power.id === power && w.power.shop === shopShown()) withdrawNever(id, w);
  }
  return powersView(member);
}

function scriptApproval(bot) {
  const request_id = nextId("approval");
  const member = bot.split("\u0000")[0];
  const power = Object.hasOwn(STAGED_ASK_POWER, member) ? { member, id: STAGED_ASK_POWER[member], shop: shopShown() } : undefined;
  schedule(bot, [
    [100, () => ev(bot, "status", { text: "Preparing to clean the build folder…" })],
    [300, () => {
      // Read as the ask would be made: a power set to Never makes no ask and does nothing.
      if (neverNow(power)) {
        say(bot, neverLine(power.id));
        return endTurn(bot, "done");
      }
      pending.set(request_id, { bot, kind: "approval", ...(power ? { power } : {}) });
      ev(bot, "approval.request", {
        request_id,
        title: "Run shell command",
        command: "rm -rf ./build",
        choices: ["once", "session", "always", "deny"],
      });
    }],
  ]);
}

function resumeApproval(bot, choice) {
  if (choice === "deny") return endTurn(bot, "interrupted");
  schedule(bot, [
    ...tool(bot, "tool-a1", "terminal", "rm -rf ./build", 100, 500),
    [600, () => say(bot, `Cleaned the build folder (approved: ${choice}).`)],
    [700, () => endTurn(bot, "done")],
  ]);
}

function scriptClarify(bot) {
  const request_id = nextId("clarify");
  schedule(bot, [
    [100, () => ev(bot, "status", { text: "Checking what you meant…" })],
    [250, () => {
      pending.set(request_id, { bot, kind: "clarify" });
      ev(bot, "clarify.request", { request_id, question: "Which environment should I deploy to?", choices: ["staging", "production"] });
    }],
  ]);
}

// An ask the gateway gives up on: after `timeout` ms (or when a test says, for "held") it stops waiting (prompt.expired) and the turn goes on.
function expireLater(bot, request_id, timeout) {
  if (!timeout) return undefined;
  const t = turns[bot];
  const giveUp = () => {
    heldExpiries.delete(request_id);
    if (!pending.has(request_id) || turns[bot] !== t) return false;
    pending.delete(request_id);
    // a reply ask that timed out can be asked again, in the words it had last (item 237n)
    const reply = replyAsks.get(request_id);
    if (reply) timedOutReplies.set(request_id, { bot, words: reply.words });
    ev(bot, "prompt.expired", { request_id, reason: "timeout" });
    say(bot, "No answer, so I left it as it was.");
    endTurn(bot, "done");
    return true;
  };
  if (timeout === "held") {
    heldExpiries.set(request_id, giveUp);
    return undefined;
  }
  const h = setTimeout(giveUp, timeout);
  t.timers.push(h);
  return h;
}

// A reply ask whose words can be changed (item 237n), as Practice's /approve is: Change revises it (`approval.revise`) and an answer is
// taken only at the revision the ask holds now; once it times out, `approval.ask_again` prepares it again as a new ask. The app's own
// Practice runtime does this through approval-core (runtime/mock/host.ts); this stand-in keeps the same rules in a few lines.
const REPLY_FIRST_WORDS = "Your order ships tomorrow.";
const ASK_WORDS_MAX = 2000; // src/lib/askWords.ts
const REPLY_HOW = "Reply to Mali by email"; // said over the words, which the card draws as a message (item 380b)
const replyCommand = (words) => `${REPLY_HOW}: "${words}"`;
function replyEvent(request_id, { words, revision }) {
  return { request_id, title: "Send a reply to a client", command: replyCommand(words), choices: ["once", "session", "always", "deny"], words, how: REPLY_HOW, revision, ask_again: true };
}
function raiseReply(bot, timeout, words = REPLY_FIRST_WORDS) {
  const request_id = nextId("reply");
  replyAsks.set(request_id, { bot, words, revision: 1 });
  pending.set(request_id, { bot, kind: "approval", timer: expireLater(bot, request_id, timeout) });
  ev(bot, "approval.request", { ...replyEvent(request_id, replyAsks.get(request_id)), ...(timeout ? { timeout_s: timeout === "held" ? 86400 : timeout / 1000 } : {}) });
  return request_id;
}

function raiseApproval(bot, timeout) {
  const request_id = nextId("approval");
  pending.set(request_id, { bot, kind: "approval", timer: expireLater(bot, request_id, timeout) });
  ev(bot, "status", { text: "Preparing to clean the build folder…" });
  ev(bot, "approval.request", {
    request_id,
    title: "Run shell command",
    command: "rm -rf build/",
    choices: ["once", "session", "always", "deny"],
    ...(timeout ? { timeout_s: timeout / 1000 } : {}),
  });
  return request_id;
}

function raiseClarify(bot, timeout) {
  const request_id = nextId("clarify");
  pending.set(request_id, { bot, kind: "clarify", timer: expireLater(bot, request_id, timeout) });
  ev(bot, "clarify.request", {
    request_id,
    question: "Which environment should I deploy to?",
    choices: ["staging", "production"],
    ...(timeout ? { timeout_s: timeout / 1000 } : {}),
  });
  return request_id;
}

// Hermes' clarify tool asking several questions at once: one interview card.
const INTERVIEW = [
  { qid: "q1", question: "Who is the release note for?", choices: ["Users", "Developers", "Both"] },
  { qid: "q2", question: "Which sections should it have?", choices: ["Highlights", "Fixes", "Breaking changes", "Thanks"], multi_select: true },
  { qid: "q3", question: "Anything to leave out?" },
];
function raiseInterview(bot, timeout) {
  const request_id = nextId("interview");
  pending.set(request_id, { bot, kind: "clarify", qids: INTERVIEW.map((q) => q.qid), timer: expireLater(bot, request_id, timeout) });
  ev(bot, "status", { text: "Planning the release note…" });
  ev(bot, "clarify.request", {
    request_id,
    question: INTERVIEW[0].question,
    questions: INTERVIEW,
    ...(timeout ? { timeout_s: timeout / 1000 } : {}),
  });
  return request_id;
}

function resumeClarify(bot, answer) {
  schedule(bot, [
    [100, () => say(bot, `Got it, using ${answer}.`)],
    [200, () => endTurn(bot, "done")],
  ]);
}

// ---- boot ------------------------------------------------------------------------------------

server.listen(PORT, "127.0.0.1", () => {
  console.log(`MOCK_READY ${server.address().port}`);
});
const stop = () => {
  for (const c of clients) c.destroy();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

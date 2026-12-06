// A ChatGPT data export made by hand for the tests (item 311): no real person's data, only the shapes the export writes. One
// conversation with an edited question and a regenerated answer (only the branch it was left on is the chat), one with a
// system message, a tool's call and result, the model's thoughts and a file, one with no `current_node`, and helpers that zip
// any list of conversations the way the export does, stored or deflated, so a test (and the browser spec) reads a real zip.

type Node = { id: string; parent: string | null; children: string[]; message: unknown };

const msg = (id: string, role: string, text: string | null, at: number, extra: Record<string, unknown> = {}) => ({
  id,
  author: { role, name: null, metadata: {} },
  create_time: at,
  content: text === null ? { content_type: "text", parts: [""] } : { content_type: "text", parts: [text] },
  status: "finished_successfully",
  recipient: "all",
  metadata: {},
  ...extra,
});

/** A tree from a flat list: each node's `children` from the others' `parent`. */
function tree(nodes: Omit<Node, "children">[]): Record<string, Node> {
  const out: Record<string, Node> = {};
  for (const n of nodes) out[n.id] = { ...n, children: [] };
  for (const n of nodes) if (n.parent) out[n.parent]?.children.push(n.id);
  return out;
}

const T = 1_764_000_000; // 24 Nov 2025, in seconds

/** Asked, edited and asked again, then an answer regenerated: the chat is the edited question and the second answer. */
export const branched = {
  title: "Price list for the spring menu",
  create_time: T,
  update_time: T + 600,
  conversation_id: "conv-branched",
  id: "conv-branched",
  current_node: "a2",
  mapping: tree([
    { id: "root", parent: null, message: null },
    { id: "sys", parent: "root", message: msg("sys", "system", "", T, { metadata: { is_visually_hidden_from_conversation: true } }) },
    { id: "q1", parent: "sys", message: msg("q1", "user", "First try at the question", T + 10) },
    { id: "a1", parent: "q1", message: msg("a1", "assistant", "An answer to the first try", T + 20) },
    { id: "q1e", parent: "sys", message: msg("q1e", "user", "Write a price list for a spring menu", T + 30) },
    { id: "a2old", parent: "q1e", message: msg("a2old", "assistant", "The answer that was regenerated", T + 40) },
    { id: "a2", parent: "q1e", message: msg("a2", "assistant", "Here is a spring price list", T + 50) },
  ]),
};

/** System, tools, thoughts and a file: only the person's words and the answers they saw are kept. */
export const withTools = {
  title: "Sales this week",
  create_time: T + 86_400,
  update_time: T + 86_400 + 300,
  conversation_id: "conv-tools",
  current_node: "a3",
  mapping: tree([
    { id: "r", parent: null, message: null },
    { id: "s", parent: "r", message: msg("s", "system", "You are ChatGPT", T + 86_400) },
    {
      id: "u",
      parent: "s",
      message: { ...msg("u", "user", "Add up this week's sales", T + 86_401), metadata: { attachments: [{ id: "file-1", name: "sales-week.csv", size: 2048 }] } },
    },
    { id: "think", parent: "u", message: { ...msg("think", "assistant", null, T + 86_402), content: { content_type: "thoughts", thoughts: [{ summary: "Thinking", content: "..." }] } } },
    { id: "call", parent: "think", message: { ...msg("call", "assistant", null, T + 86_403), recipient: "python", content: { content_type: "code", language: "python", text: "sum(x)" } } },
    { id: "out", parent: "call", message: { ...msg("out", "tool", null, T + 86_404), author: { role: "tool", name: "python" }, content: { content_type: "execution_output", text: "4200" } } },
    { id: "a3", parent: "out", message: msg("a3", "assistant", "This week's sales add up to 4,200 baht.", T + 86_405) },
  ]),
};

/** An older export with no `current_node`: the newest leaf ends the chat. */
export const noCurrent = {
  title: "A quick question",
  create_time: T + 2 * 86_400,
  update_time: T + 2 * 86_400 + 60,
  id: "conv-nocurrent",
  mapping: tree([
    { id: "r", parent: null, message: null },
    { id: "u", parent: "r", message: msg("u", "user", "Is it open on Sunday?", T + 2 * 86_400 + 1) },
    { id: "a-old", parent: "u", message: msg("a-old", "assistant", "An older answer", T + 2 * 86_400 + 2) },
    { id: "a-new", parent: "u", message: msg("a-new", "assistant", "Yes, from ten to four.", T + 2 * 86_400 + 3) },
  ]),
};

/** Only a system message: nothing the person saw, so it is skipped. */
export const emptyChat = {
  title: "Empty",
  create_time: T,
  update_time: T,
  conversation_id: "conv-empty",
  current_node: "s",
  mapping: tree([
    { id: "r", parent: null, message: null },
    { id: "s", parent: "r", message: msg("s", "system", "hidden", T) },
  ]),
};

export const FIXTURE = [branched, withTools, noCurrent, emptyChat];

/** A small conversation numbered `n`, for exports of any size. */
export function numbered(n: number) {
  const at = T + n * 60;
  return {
    title: `Chat ${n}`,
    create_time: at,
    update_time: at + 30,
    conversation_id: `conv-${n}`,
    current_node: "a",
    mapping: tree([
      { id: "r", parent: null, message: null },
      { id: "u", parent: "r", message: msg("u", "user", `Question ${n}`, at + 1) },
      { id: "a", parent: "u", message: msg("a", "assistant", `Answer ${n}`, at + 2) },
    ]),
  };
}

// ---- zip writing, for the tests only --------------------------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflate(b: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** A zip of `files` (name to bytes or text), each deflated unless `stored`. */
export async function zipOf(files: Record<string, string | Uint8Array>, stored = false): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = typeof content === "string" ? enc.encode(content) : content;
    const data = stored ? raw : await deflate(raw);
    const nameB = enc.encode(name);
    const crc = crc32(raw);
    const method = stored ? 0 : 8;
    const local = new Uint8Array(30 + nameB.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameB.length, true);
    local.set(nameB, 30);
    local.set(data, 30 + nameB.length);
    const central = new Uint8Array(46 + nameB.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameB.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameB, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const dirSize = centrals.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/** An export as ChatGPT sends it: `conversations.json` beside the other files it holds. */
export async function exportZip(conversations: unknown[], stored = false): Promise<Blob> {
  const bytes = await zipOf({ "user.json": '{"id":"user-test"}', "conversations.json": JSON.stringify(conversations), "chat.html": "<html></html>" }, stored);
  return new Blob([bytes as BlobPart]);
}

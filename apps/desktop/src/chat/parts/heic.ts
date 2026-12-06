// A phone's HEIC picture, made a JPEG before it is attached (item 238j4, docs/buddy-files.md): the API takes PNG, JPEG, WebP and PDF only,
// and the webview that runs this app can draw a HEIC (WebKit does) but no server of ours decodes one. The picture is drawn once on a
// canvas and written as JPEG at 0.92, which keeps a photo's look at a fraction of its size; the drawing carries no metadata, so a
// phone's place and time are left behind as a side effect, never relied on (the API takes them out of a JPEG too).
import { extOf } from "./mediaLines";

/** Whether a file is a HEIC or HEIF picture, by its extension or the type the system names (a pasted one has no name). */
export function isHeicFile(name: string, mime = ""): boolean {
  return ["heic", "heif"].includes(extOf(name)) || /^image\/hei[cf]$/i.test(mime);
}

/** The picture's width and height after it is drawn, never more than `MAX_EDGE`: the API refuses an edge over 8,000 px, and a larger
 *  phone photo is shrunk to fit rather than refused after the person waited. */
const MAX_EDGE = 4096;
export function drawnSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** `file` as JPEG bytes in base64 (no `data:` prefix), or a rejection with `failed` when this webview cannot draw it. */
export async function heicToJpegBase64(file: Blob, failed: string): Promise<string> {
  try {
    const picture = await createImageBitmap(file);
    const { width, height } = drawnSize(picture.width, picture.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(picture, 0, 0, width, height);
    picture.close();
    const jpeg = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
    // a webview that cannot write JPEG answers a PNG: that is not what was promised
    if (!jpeg || jpeg.type !== "image/jpeg") throw new Error("no jpeg");
    const url = await new Promise<string>((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => no(r.error);
      r.readAsDataURL(jpeg);
    });
    return url.replace(/^data:[^,]*,/, "");
  } catch {
    throw new Error(failed);
  }
}

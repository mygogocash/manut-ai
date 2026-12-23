import type { tailscale as en } from "../en/tailscale";

export const tailscale: Record<keyof typeof en, string> = {
  // Tailscale (item 78f, docs/remote-access.md, "The second road: Tailscale"): what Settings, Sharing and access will say
  // about Tailscale on this Mac, as src-tauri/src/tailscale.rs reads it (src/remote/tailscale.ts). Nothing shows them yet.
  "tailscale.missing": "ยังไม่ได้ติดตั้ง Tailscale",
  "tailscale.signedOut": "เปิด Tailscale แล้วเข้าสู่ระบบ",
  "tailscale.needsHttps": "ผู้ดูแล tailnet ของคุณต้องเปิด MagicDNS และ HTTPS Certificates (ในหน้า DNS ของคอนโซลผู้ดูแล Tailscale) การทำแบบนี้จะเผยแพร่ชื่อของ Mac เครื่องนี้ลงในบันทึกใบรับรองสาธารณะอย่างถาวร",
  "tailscale.ready": "พร้อมแล้ว: {name}",
};

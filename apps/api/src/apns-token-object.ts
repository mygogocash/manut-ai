import { DurableObject } from "cloudflare:workers";
import { type ApnsBindings, type HeldToken, apnsSigner, reuseToken, signProviderToken, signerPublicKey } from "./apns";

/// The one signer of APNs provider tokens for one key (item 241, apns.ts), named `apns:<key id>`: GoSpark's
/// `ApnsTokenObject` (its spike B0, docs/plans/worker-apns-spike.md at a7537c80, "One Durable Object as the only
/// minter").
///
/// Why one object: Apple refuses a connection whose provider token changes more often than every 20 minutes
/// (`429 TooManyProviderTokenUpdates`), and the Worker does not hold its connection to Apple, Cloudflare's proxy does,
/// pooling it as it likes. Tokens signed by each relay object or isolate would differ (ECDSA signatures are random) and
/// could meet on one pooled connection. So every relay object asks this one, which hands out the token it holds until
/// that is 40 minutes old (`reuseToken`), and only then signs a new one. Storage keeps the token, so an object that
/// restarts does not sign again early, and the signing runs inside `blockConcurrencyWhile`, so relays that ask at once
/// get the one token.
///
/// It keeps one record, `token`: the provider token (a credential for an hour at most), when it was signed, the key id,
/// the team id and the key's public half. Never the key, which stays a Wrangler secret, and nothing of any device or
/// person. It logs nothing, and only this Worker's own code reaches it.
export class ApnsTokenObject extends DurableObject {
  /// `POST /token`: the current provider token, `{ jwt }`, or 503 while the key is missing or cannot sign.
  override async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== "/token") return new Response(null, { status: 404 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const jwt = await this.ctx.blockConcurrencyWhile(() => this.current());
    return jwt === null ? new Response(null, { status: 503 }) : Response.json({ jwt });
  }

  /// The token held, while `reuseToken` says it may be handed out, or a new one signed now and kept.
  private async current(): Promise<string | null> {
    const signer = apnsSigner(this.env as unknown as ApnsBindings);
    if (signer === null) return null;
    const publicKey = await signerPublicKey(signer);
    if (publicKey === null) return null;
    const now = Math.floor(Date.now() / 1000);
    const held = await this.ctx.storage.get<HeldToken>("token");
    if (held !== undefined && reuseToken(held, { keyId: signer.keyId, teamId: signer.teamId, publicKey }, now)) return held.jwt;
    const jwt = await signProviderToken(signer, now);
    if (jwt === null) return null;
    await this.ctx.storage.put("token", { jwt, iat: now, keyId: signer.keyId, teamId: signer.teamId, publicKey } satisfies HeldToken);
    return jwt;
  }
}

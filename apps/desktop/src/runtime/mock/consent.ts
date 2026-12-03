// Practice's consent to cloud work (item 232), so Settings › Shop › Permission can be seen and tried without an API. The person's
// own shop starts with the consent given nine days ago, as a shop whose team already works for it has; a shop made in Practice
// starts unanswered, which is no consent, as a new shop's is on the API (apps/api/src/tenant-object.ts, `readConsent`). Giving it
// or taking it back is kept for the page's life and nothing else, and nothing is sent anywhere. Practice's sample team works in
// this page and not in the cloud, so taking the consent back here stops none of it: the page says what the API would do.
//
// Only the owner reads or changes it; the host refuses the shop the person helps at, as the API refuses a helper's session.
// Times are seconds.
import type { CloudConsent } from "../consent";

const DAY = 24 * 3600;

export class PracticeConsent {
  /** Each shop's consent as it was last answered, by shop; a shop with none has never been answered. */
  private kept = new Map<string, { cloudWork: boolean; at: number }>();

  /** The person's own shop, `own`, with the consent given nine days before `now`. */
  constructor(own: string, now: number) {
    this.kept.set(own, { cloudWork: true, at: now - 9 * DAY });
  }

  /** `shop`'s consent: unanswered, which is no consent, until its owner gives it. */
  read(shop: string): CloudConsent {
    const one = this.kept.get(shop);
    return one ? { shop, ...one } : { shop, cloudWork: false, at: null };
  }

  /** Gives or takes back `shop`'s consent at `now`. The API writes the time on every answer, the same one again included, and so
   *  does this. */
  set(shop: string, cloudWork: boolean, now: number): CloudConsent {
    this.kept.set(shop, { cloudWork, at: now });
    return this.read(shop);
  }
}

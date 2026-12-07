// A background job's log line names an error by a code the Worker threw on purpose, or by its kind, never by its free text.
import { describe, expect, it } from "vitest";
import { EmailSendError } from "../src/email-sender";
import { errorCode } from "../src/log-safe";
import { ProviderError } from "../src/model-provider";

describe("errorCode", () => {
  it("keeps a code the Worker throws, and only the kind of any other error", () => {
    expect(errorCode(new Error("routine_unavailable"))).toBe("routine_unavailable");
    expect(errorCode(new TypeError("Cannot read properties of undefined (reading 'message from Lek: my address is ...')"))).toBe("TypeError");
    expect(errorCode(new Error("Customer Somchai owes 500 baht"))).toBe("Error");
    expect(errorCode("vault_unavailable")).toBe("vault_unavailable");
    expect(errorCode({ text: "secret" })).toBe("unknown_error");
  });

  // The Worker ships minified (item rfa1), which may rename a class, so an error's kind in a log line must be the string
  // its constructor sets and never `constructor.name`. These literals are what an operator greps for.
  it("names our own error classes by the string they set, which a minifier cannot rename", () => {
    expect(errorCode(new EmailSendError("E_RESEND_INVALID"))).toBe("EmailSendError");
    expect(errorCode(new ProviderError({ status: 502, retryable: false }))).toBe("provider_error");
    expect(new ProviderError({ status: 502, retryable: false }).name).toBe("ProviderError");
  });
});

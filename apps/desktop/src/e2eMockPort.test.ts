// The mock bridge's port as every browser spec reads it (e2e/mockPort.ts): an integer from 1024 to 65535, else 5308, and a
// host that is fixed (CodeQL alert 66, js/request-forgery).
import { describe, expect, it } from "vitest";
import { DEFAULT_MOCK_PORT, MOCK_HOST, mockPort } from "../e2e/mockPort";

describe("the mock bridge's port", () => {
  it("is the number MANUT_MOCK_PORT holds when it is a port from 1024 to 65535", () => {
    expect(mockPort("5308")).toBe(5308);
    expect(mockPort("1024")).toBe(1024);
    expect(mockPort("65535")).toBe(65535);
    expect(mockPort(" 20111 ")).toBe(20111);
  });

  it("is 5308 when it is unset, empty, or anything but such a number", () => {
    for (const value of [undefined, "", "  ", "1023", "0", "65536", "99999", "123456", "-5308", "53.08", "5e3", "0x1f90", "5308/x", "evil.example:80", "5308@evil.example", "127.0.0.1:5308", "abc", "5308 5309"]) {
      expect(mockPort(value), String(value)).toBe(DEFAULT_MOCK_PORT);
    }
    expect(DEFAULT_MOCK_PORT).toBe(5308);
  });

  it("is only ever reached on 127.0.0.1", () => {
    expect(MOCK_HOST).toBe("127.0.0.1");
  });
});

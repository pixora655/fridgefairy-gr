import { describe, expect, it } from "vitest";
import { signAnonymousId, verifyAnonymousToken } from "./anonymous-quota.server";

const id = "4d3f2f0e-6c46-4b5f-a7f0-fcb7a1d6d90a";
const secret = "test-only-signing-secret-with-at-least-32-characters";

describe("anonymous recipe quota tokens", () => {
  it("round-trips a server-signed anonymous device id", async () => {
    const token = await signAnonymousId(id, secret);
    expect(await verifyAnonymousToken(token, secret)).toBe(id);
  });

  it("rejects a tampered device id or signature", async () => {
    const token = await signAnonymousId(id, secret);
    expect(await verifyAnonymousToken(`${token.slice(0, -2)}xx`, secret)).toBeNull();
    expect(await verifyAnonymousToken(token.replace(id, "f47b1523-dcae-4f87-b8f1-f42ca505c3f5"), secret)).toBeNull();
  });

  it("rejects malformed and wrong-secret tokens", async () => {
    expect(await verifyAnonymousToken("not-a-token", secret)).toBeNull();
    expect(await verifyAnonymousToken(await signAnonymousId(id, secret), "a-different-test-secret")).toBeNull();
  });
});

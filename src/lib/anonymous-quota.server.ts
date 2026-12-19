import { getCookie, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";

const COOKIE_NAME = "fridgie_anonymous_quota";
const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signAnonymousId(id: string, secret: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(id));
  return `${id}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifyAnonymousToken(token: string, secret: string): Promise<string | null> {
  const [id, encodedSignature, extra] = token.split(".");
  if (!id || !encodedSignature || extra || token.length > 160 || !z.string().uuid().safeParse(id).success) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret, "verify"),
      fromBase64Url(encodedSignature),
      encoder.encode(id),
    );
    return valid ? id : null;
  } catch {
    return null;
  }
}

// Called only inside a server-function handler. A cleared cookie can create a
// new device allowance, but clients cannot choose or tamper with an existing ID.
export async function getAnonymousQuotaId(): Promise<string> {
  const secret = process.env["ANONYMOUS_QUOTA_SECRET"];
  if (!secret) throw new Error("Anonymous recipe allowances are not configured.");
  const existing = getCookie(COOKIE_NAME);
  if (existing) {
    const verified = await verifyAnonymousToken(existing, secret);
    if (verified) return verified;
  }

  const id = crypto.randomUUID();
  const token = await signAnonymousId(id, secret);
  setCookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  return id;
}

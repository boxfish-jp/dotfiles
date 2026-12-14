import { createHash, createHmac } from "node:crypto";
import { decodeBase64Url, encodeBase64Url } from "./base64url.js";

// dsh は申告寿命が authentication-token の cookieMaxAgeDays を超える cookie を拒否する（401）。patch 側と同じ 365 日に揃える。(#52)
export const SESSION_COOKIE_RENEW_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;

const SECRET_BYTES = 32;

export const decodeCanonicalSecret = (value: unknown): Buffer | undefined => {
  if (typeof value !== "string") return undefined;
  const decoded = decodeBase64Url(value);
  return decoded !== undefined && decoded.byteLength === SECRET_BYTES
    ? decoded
    : undefined;
};

export const requestAudience = (
  host: string | undefined,
  secure: boolean,
): string | undefined => {
  if (host === undefined) return undefined;
  try {
    const url = new URL(`${secure ? "https:" : "http:"}//${host}`);
    return secure ? url.origin : url.host;
  } catch {
    return undefined;
  }
};

const sessionCookieName = (authority: string): string =>
  `dsh-auth-${encodeBase64Url(createHash("sha256").update(authority).digest())}`;

export const buildSessionCookie = (
  authority: string,
  secret: Buffer,
  issuedAt: number,
  maxAgeMs: number,
  secure: boolean,
): string => {
  const expiresAt = issuedAt + maxAgeMs;
  const body = encodeBase64Url(
    Buffer.from(
      JSON.stringify({ version: 1, authority, issuedAt, expiresAt }),
      "utf8",
    ),
  );
  const signature = encodeBase64Url(
    createHmac("sha256", secret).update(body).digest(),
  );
  const attributes = `${sessionCookieName(authority)}=v1.${body}.${signature}; Max-Age=${Math.floor(maxAgeMs / 1000)}; Path=/; Expires=${new Date(expiresAt).toUTCString()}; HttpOnly; SameSite=Strict`;
  return secure ? `${attributes}; Secure` : attributes;
};

import { generateKeyPairSync } from "node:crypto";
import webPush from "web-push";
import { encodeBase64Url } from "./base64url.js";

export type SubscriptionKeys = {
  readonly p256dh: string;
  readonly auth: string;
};

export type PushSubscriptionRecord = {
  readonly endpoint: string;
  readonly keys: SubscriptionKeys;
};

export type PushPayload = {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly sessionId: string | null;
  readonly kind: string;
  readonly url: string;
};

export type PushSender = (
  subscription: PushSubscriptionRecord,
  payload: PushPayload,
) => Promise<number>;

export type VapidKeys = {
  readonly publicKey: string;
  readonly privateKey: string;
};

export type GeneratedVapid = {
  readonly publicKey: string;
  readonly privateJwk: Record<string, string>;
};

export const DEFAULT_VAPID_SUBJECT = "mailto:dsh-pwa@sandbox.taildb6ca.ts.net";

const isValidVapidSubject = (value: string): boolean => {
  if (value.startsWith("mailto:")) {
    const address = value.slice("mailto:".length);
    const at = address.lastIndexOf("@");
    if (at <= 0) return false;
    return address.slice(at + 1).includes(".");
  }
  if (value.startsWith("https://")) {
    try {
      return new URL(value).hostname.includes(".");
    } catch {
      return false;
    }
  }
  return false;
};

export const resolveVapidSubject = (config: unknown): string => {
  if (typeof config !== "object" || config === null)
    return DEFAULT_VAPID_SUBJECT;
  const candidate = (config as { readonly vapidSubject?: unknown })
    .vapidSubject;
  return typeof candidate === "string" && isValidVapidSubject(candidate)
    ? candidate
    : DEFAULT_VAPID_SUBJECT;
};

export const generateVapid = (): GeneratedVapid => {
  const { privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = privateKey.export({ format: "jwk" });
  if (
    jwk.kty === undefined ||
    jwk.crv === undefined ||
    jwk.x === undefined ||
    jwk.y === undefined ||
    jwk.d === undefined
  ) {
    throw new Error("dsh-pwa: ec key export is missing coordinates");
  }
  const point = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x, "base64url"),
    Buffer.from(jwk.y, "base64url"),
  ]);
  return {
    publicKey: encodeBase64Url(point),
    privateJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d },
  };
};

export const createWebPushSender = (
  ensureKeys: () => Promise<VapidKeys>,
  subject: string = DEFAULT_VAPID_SUBJECT,
): PushSender => {
  let keysPromise: Promise<VapidKeys> | undefined;
  const loadKeys = (): Promise<VapidKeys> => {
    if (keysPromise === undefined) {
      keysPromise = ensureKeys()
        .then((keys) => {
          webPush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
          return keys;
        })
        .catch((error: unknown) => {
          keysPromise = undefined;
          throw error;
        });
    }
    return keysPromise;
  };
  return async (subscription, payload) => {
    await loadKeys();
    try {
      const result = await webPush.sendNotification(
        { endpoint: subscription.endpoint, keys: subscription.keys },
        JSON.stringify(payload),
        { TTL: 3600 },
      );
      return result.statusCode;
    } catch (error) {
      const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
      return typeof statusCode === "number" ? statusCode : 0;
    }
  };
};

import { decodeBase64Url } from "./base64url.js";
import { createPresenceStore } from "./presence.js";
import {
  createWebPushSender,
  generateVapid,
  type PushPayload,
  type PushSender,
  type PushSubscriptionRecord,
  resolveVapidSubject,
  type VapidKeys,
} from "./push.js";
import { serviceWorkerSource } from "./service_worker.js";
import {
  buildSessionCookie,
  decodeCanonicalSecret,
  requestAudience,
  SESSION_COOKIE_LIFETIME_MS,
} from "./session_cookie.js";
import {
  createSubagentRunTracker,
  type TrackableAgent,
} from "./subagent_runs.js";

type CredentialRecord = {
  readonly kind: string;
  readonly payload?: unknown;
};

type Credentials = {
  modifyRecord(
    key: string,
    mutate: (
      current: CredentialRecord | undefined,
    ) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined>;
};

type WebServer = {
  readonly protocol: string;
  register(route: {
    readonly kind: "exact";
    readonly path: string;
    readonly resource: (request: Request) => Promise<Response>;
  }): unknown;
};

type ConnectionFetchRoute = {
  readonly path: string;
  readonly methods: readonly string[];
  readonly requestBody?: string;
  readonly fetch: (request: Request) => Promise<Response>;
};

type Connection = {
  readonly fetch: {
    register(route: ConnectionFetchRoute): unknown;
  };
};

type SessionLike = {
  readonly id: string;
  readonly header: {
    readonly origin?: string;
  };
};

type ContentBlockLike = {
  readonly type: string;
  readonly text?: string;
};

type SessionEventLike = {
  readonly type: string;
  readonly data?: {
    readonly message?: {
      readonly content?: readonly ContentBlockLike[];
    };
  };
};

type InjectedContext = {
  readonly webServer: WebServer;
  readonly connection: Connection;
  readonly credentials: Credentials;
  readonly logger?: {
    warn(...args: unknown[]): void;
  };
  on(
    event: "session/event",
    listener: (session: SessionLike, event: SessionEventLike) => unknown,
  ): unknown;
  on(
    event: "session/disposed",
    listener: (session: SessionLike) => void,
  ): unknown;
  on(
    event: "agent/created" | "agent/disposed",
    listener: (event: { readonly agent: TrackableAgent }) => unknown,
  ): unknown;
  on(
    event: "user-questions/request" | "approval/request",
    listener: (
      request: unknown,
      next: () => Promise<unknown>,
    ) => Promise<unknown>,
  ): unknown;
  effect(effect: () => unknown, name?: string): unknown;
};

type PluginContext = {
  inject(
    services: readonly string[],
    callback: (ctx: InjectedContext) => void,
  ): void;
};

const MAX_SUBSCRIPTIONS = 32;
const MAX_ENDPOINT_LENGTH = 2048;
const MAX_CLIENT_ID_LENGTH = 128;
const PRESENCE_TTL_MS = 90_000;
const MAX_CLIENTS_PER_ENDPOINT = 8;

const VAPID_RECORD_KEY = "dsh-pwa/vapid";
const SUBSCRIPTIONS_RECORD_KEY = "dsh-pwa/subscriptions";
const BROWSER_SESSION_RECORD_KEY = "client-connection/browser-session";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readRecordViaNoopMutate = (
  credentials: Credentials,
  key: string,
): Promise<CredentialRecord | undefined> =>
  credentials.modifyRecord(key, async () => undefined);

const parseVapid = (
  record: CredentialRecord | undefined,
): VapidKeys | undefined => {
  if (
    record === undefined ||
    record.kind !== "grant" ||
    !isRecord(record.payload)
  )
    return undefined;
  if (record.payload.version !== 1 || !isRecord(record.payload.privateJwk))
    return undefined;
  const { d, x, y } = record.payload.privateJwk;
  const publicKey = record.payload.publicKey;
  if (typeof d !== "string" || typeof x !== "string" || typeof y !== "string")
    return undefined;
  if (typeof publicKey !== "string" || publicKey === "") return undefined;
  return { publicKey, privateKey: d };
};

const ensureVapid = async (credentials: Credentials): Promise<VapidKeys> => {
  const existing = parseVapid(
    await readRecordViaNoopMutate(credentials, VAPID_RECORD_KEY),
  );
  if (existing !== undefined) return existing;
  const generated = generateVapid();
  const record = await credentials.modifyRecord(
    VAPID_RECORD_KEY,
    async (current) =>
      parseVapid(current) !== undefined
        ? undefined
        : {
            kind: "grant",
            payload: {
              version: 1,
              privateJwk: generated.privateJwk,
              publicKey: generated.publicKey,
            },
          },
  );
  const parsed = parseVapid(record);
  if (parsed === undefined)
    throw new Error("dsh-pwa: vapid record was not created");
  return parsed;
};

const parseSubscriptions = (
  record: CredentialRecord | undefined,
): PushSubscriptionRecord[] => {
  if (
    record === undefined ||
    record.kind !== "grant" ||
    !isRecord(record.payload)
  )
    return [];
  if (
    record.payload.version !== 1 ||
    !Array.isArray(record.payload.subscriptions)
  )
    return [];
  return record.payload.subscriptions.filter(
    (entry): entry is PushSubscriptionRecord =>
      isRecord(entry) &&
      typeof entry.endpoint === "string" &&
      isRecord(entry.keys) &&
      typeof entry.keys.p256dh === "string" &&
      typeof entry.keys.auth === "string",
  );
};

const subscriptionsPayload = (
  subscriptions: readonly PushSubscriptionRecord[],
): CredentialRecord => ({
  kind: "grant",
  payload: { version: 1, subscriptions: [...subscriptions] },
});

const parseEndpoint = (value: unknown): string | undefined => {
  if (typeof value !== "string" || value.length > MAX_ENDPOINT_LENGTH)
    return undefined;
  try {
    if (new URL(value).protocol !== "https:") return undefined;
  } catch {
    return undefined;
  }
  return value;
};

const parseSubscriptionBody = (
  value: unknown,
): PushSubscriptionRecord | undefined => {
  if (!isRecord(value)) return undefined;
  const endpoint = parseEndpoint(value.endpoint);
  if (endpoint === undefined) return undefined;
  if (!isRecord(value.keys)) return undefined;
  if (
    typeof value.keys.p256dh !== "string" ||
    typeof value.keys.auth !== "string"
  )
    return undefined;
  const p256dhBytes = decodeBase64Url(value.keys.p256dh);
  if (
    p256dhBytes === undefined ||
    p256dhBytes.byteLength !== 65 ||
    p256dhBytes[0] !== 0x04
  )
    return undefined;
  if (decodeBase64Url(value.keys.auth)?.byteLength !== 16) return undefined;
  return {
    endpoint,
    keys: { p256dh: value.keys.p256dh, auth: value.keys.auth },
  };
};

type PresenceReport = {
  readonly endpoint: string;
  readonly clientId: string;
  readonly visible: boolean;
};

const parsePresenceBody = (value: unknown): PresenceReport | undefined => {
  if (!isRecord(value)) return undefined;
  const endpoint = parseEndpoint(value.endpoint);
  if (endpoint === undefined) return undefined;
  if (
    typeof value.clientId !== "string" ||
    value.clientId === "" ||
    value.clientId.length > MAX_CLIENT_ID_LENGTH
  )
    return undefined;
  if (typeof value.visible !== "boolean") return undefined;
  return { endpoint, clientId: value.clientId, visible: value.visible };
};

const browserSessionSecret = (
  record: CredentialRecord | undefined,
): Buffer | undefined => {
  if (
    record === undefined ||
    record.kind !== "grant" ||
    !isRecord(record.payload)
  )
    return undefined;
  if (record.payload.version !== 1) return undefined;
  return decodeCanonicalSecret(record.payload.secret);
};

const sessionIdOfRequest = (request: unknown): string | null => {
  if (!isRecord(request)) return null;
  if (isRecord(request.agent) && isRecord(request.agent.session)) {
    const { id } = request.agent.session;
    if (typeof id === "string" && id !== "") return id;
  }
  return null;
};

const TURN_END_FALLBACK_BODY = "応答が完了しました。";
const TURN_END_BODY_LIMIT = 120;

const extractAssistantText = (
  content: readonly ContentBlockLike[] | undefined,
): string => {
  if (content === undefined) return "";
  const texts: string[] = [];
  for (const block of content) {
    if (block.type !== "text") continue;
    if (block.text === undefined || block.text === "") continue;
    texts.push(block.text);
  }
  return texts.join("\n\n");
};

const notificationBodyFromText = (text: string | undefined): string => {
  if (text === undefined) return TURN_END_FALLBACK_BODY;
  const oneLine = text.replace(/\s+/gu, " ").trim();
  if (oneLine === "") return TURN_END_FALLBACK_BODY;
  const chars = [...oneLine];
  return chars.length > TURN_END_BODY_LIMIT
    ? `${chars.slice(0, TURN_END_BODY_LIMIT).join("")}…`
    : oneLine;
};

const turnEndedPayload = (sessionId: string, text?: string): PushPayload => ({
  title: "DSH: 応答が完了しました",
  body: notificationBodyFromText(text),
  tag: `dsh-${sessionId}-turn-end`,
  sessionId,
  kind: "turn-end",
  url: "/",
});

const questionPayload = (sessionId: string | null): PushPayload => ({
  title: "DSH: 質問があります",
  body: "エージェントが質問しています。",
  tag: sessionId === null ? "dsh-question" : `dsh-${sessionId}-question`,
  sessionId,
  kind: "question",
  url: "/",
});

const approvalPayload = (sessionId: string | null): PushPayload => ({
  title: "DSH: 承認が必要です",
  body: "承認リクエストが届いています。",
  tag: sessionId === null ? "dsh-approval" : `dsh-${sessionId}-approval`,
  sessionId,
  kind: "approval",
  url: "/",
});

export const createApply =
  (makeSender: (credentials: Credentials, subject: string) => PushSender) =>
  (ctx: PluginContext, config?: unknown): void => {
    const subject = resolveVapidSubject(config);
    ctx.inject(["webServer", "connection", "credentials"], (injected) => {
      const { credentials } = injected;
      const sender = makeSender(credentials, subject);

      const readSubscriptions = async (): Promise<PushSubscriptionRecord[]> =>
        parseSubscriptions(
          await readRecordViaNoopMutate(credentials, SUBSCRIPTIONS_RECORD_KEY),
        );

      const removeSubscriptions = async (
        endpoints: ReadonlySet<string>,
      ): Promise<void> => {
        await credentials.modifyRecord(
          SUBSCRIPTIONS_RECORD_KEY,
          async (current) =>
            subscriptionsPayload(
              parseSubscriptions(current).filter(
                (s) => !endpoints.has(s.endpoint),
              ),
            ),
        );
      };

      const logWarn = (error: unknown): void => {
        if (injected.logger !== undefined) injected.logger.warn(error);
        else console.error(error);
      };

      const presence = createPresenceStore({
        ttlMs: PRESENCE_TTL_MS,
        maxEndpoints: MAX_SUBSCRIPTIONS,
        maxClientsPerEndpoint: MAX_CLIENTS_PER_ENDPOINT,
      });

      const sendToAll = async (
        payload: PushPayload,
      ): Promise<{ sent: number; removed: number }> => {
        const subscriptions = await readSubscriptions().catch(
          (error: unknown) => {
            logWarn(error);
            return [] as PushSubscriptionRecord[];
          },
        );
        const now = Date.now();
        const targets =
          payload.kind === "test"
            ? subscriptions
            : subscriptions.filter(
                (subscription) =>
                  !presence.hasVisible(subscription.endpoint, now),
              );
        const statuses = await Promise.all(
          targets.map((subscription) =>
            sender(subscription, payload).catch((error: unknown) => {
              logWarn(error);
              return 0;
            }),
          ),
        );
        targets.forEach((subscription, index) => {
          const status = statuses[index];
          if (
            status !== undefined &&
            !(status >= 200 && status < 300) &&
            status !== 404 &&
            status !== 410
          ) {
            logWarn(
              new Error(
                `dsh-pwa: push to ${subscription.endpoint} failed with status ${status}`,
              ),
            );
          }
        });
        const stale = targets
          .filter(
            (_, index) => statuses[index] === 410 || statuses[index] === 404,
          )
          .map((subscription) => subscription.endpoint);
        if (stale.length > 0) {
          try {
            await removeSubscriptions(new Set(stale));
          } catch (error) {
            logWarn(error);
          }
        }
        const sent = statuses.filter(
          (status) => status >= 200 && status < 300,
        ).length;
        return { sent, removed: stale.length };
      };

      injected.effect(
        () =>
          injected.webServer.register({
            kind: "exact",
            path: "/sw.js",
            resource: async () =>
              new Response(serviceWorkerSource, {
                headers: {
                  "content-type": "text/javascript; charset=utf-8",
                  "cache-control": "no-cache",
                },
              }),
          }),
        "dsh-pwa: /sw.js route",
      );

      injected.connection.fetch.register({
        path: "/api/pwa/vapid-public",
        methods: ["GET"],
        requestBody: "buffered",
        fetch: async () => {
          const keys = await ensureVapid(credentials);
          return Response.json(
            { publicKey: keys.publicKey },
            { headers: { "cache-control": "no-store" } },
          );
        },
      });

      injected.connection.fetch.register({
        path: "/api/pwa/subscriptions",
        methods: ["POST", "DELETE"],
        requestBody: "buffered",
        fetch: async (request) => {
          const body = await request.json().catch(() => undefined);
          if (request.method === "DELETE") {
            if (!isRecord(body) || typeof body.endpoint !== "string") {
              return Response.json(
                { error: "invalid subscription" },
                { status: 400 },
              );
            }
            await removeSubscriptions(new Set([body.endpoint]));
            return Response.json({ ok: true });
          }
          const subscription = parseSubscriptionBody(body);
          if (subscription === undefined) {
            return Response.json(
              { error: "invalid subscription" },
              { status: 400 },
            );
          }
          const current = await readSubscriptions();
          if (
            !current.some((s) => s.endpoint === subscription.endpoint) &&
            current.length >= MAX_SUBSCRIPTIONS
          ) {
            return Response.json(
              { error: "too many subscriptions" },
              { status: 400 },
            );
          }
          await credentials.modifyRecord(
            SUBSCRIPTIONS_RECORD_KEY,
            async (current) =>
              subscriptionsPayload([
                ...parseSubscriptions(current).filter(
                  (s) => s.endpoint !== subscription.endpoint,
                ),
                subscription,
              ]),
          );
          return Response.json({ ok: true });
        },
      });

      injected.connection.fetch.register({
        path: "/api/pwa/presence",
        methods: ["POST"],
        requestBody: "buffered",
        fetch: async (request) => {
          const body = await request.json().catch(() => undefined);
          const report = parsePresenceBody(body);
          if (report === undefined) {
            return Response.json(
              { error: "invalid presence" },
              { status: 400 },
            );
          }
          if (report.visible) {
            const subscriptions = await readSubscriptions();
            if (
              !subscriptions.some(
                (subscription) => subscription.endpoint === report.endpoint,
              )
            ) {
              return Response.json(
                { error: "unknown endpoint" },
                { status: 400 },
              );
            }
          }
          const result = presence.report(
            report.endpoint,
            report.clientId,
            report.visible,
            Date.now(),
          );
          if (!result.ok) {
            return Response.json(
              { error: result.error },
              { status: 400 },
            );
          }
          return Response.json({ ok: true });
        },
      });

      injected.connection.fetch.register({
        path: "/api/pwa/test",
        methods: ["POST"],
        requestBody: "buffered",
        fetch: async () => {
          const result = await sendToAll({
            title: "DSH: テスト通知",
            body: "テスト通知です。",
            tag: "dsh-test",
            sessionId: null,
            kind: "test",
            url: "/",
          });
          return Response.json(result);
        },
      });

      injected.connection.fetch.register({
        path: "/api/pwa/renew",
        methods: ["POST"],
        requestBody: "buffered",
        fetch: async (request) => {
          const secret = browserSessionSecret(
            await readRecordViaNoopMutate(
              credentials,
              BROWSER_SESSION_RECORD_KEY,
            ),
          );
          if (secret === undefined) {
            return Response.json(
              { error: "browser-session unavailable" },
              { status: 501 },
            );
          }
          const secure = injected.webServer.protocol === "https:";
          const authority = requestAudience(
            request.headers.get("host") ?? undefined,
            secure,
          );
          if (authority === undefined) {
            return Response.json({ error: "host required" }, { status: 501 });
          }
          const cookie = buildSessionCookie(
            authority,
            secret,
            Date.now(),
            SESSION_COOKIE_LIFETIME_MS,
            secure,
          );
          return Response.json(
            { ok: true },
            { headers: { "set-cookie": cookie, "cache-control": "no-store" } },
          );
        },
      });

      const pendingBySession = new Map<string, string>();
      const tracker = createSubagentRunTracker();

      injected.on("agent/created", ({ agent }) => {
        if (agent.session.header?.origin === "subagent") return;
        tracker.attach(agent);
      });

      injected.on("agent/disposed", ({ agent }) => {
        if (agent.session.header?.origin === "subagent") return;
        if (!tracker.detach(agent)) return;
        pendingBySession.delete(agent.session.id);
      });

      injected.on("session/event", (session, event) => {
        if (session.header.origin === "subagent") return;
        if (event.type === "assistant/message") {
          const text = extractAssistantText(event.data?.message?.content);
          if (text !== "") pendingBySession.set(session.id, text);
          return;
        }
        if (event.type !== "turn/end") return;
        const pending = pendingBySession.get(session.id);
        pendingBySession.delete(session.id);
        if (tracker.hasActive(session.id)) return;
        void sendToAll(turnEndedPayload(session.id, pending)).catch(
          () => undefined,
        );
      });

      injected.on("session/disposed", (session) => {
        pendingBySession.delete(session.id);
        tracker.clear(session.id);
      });

      injected.on("user-questions/request", (request, next) => {
        void sendToAll(questionPayload(sessionIdOfRequest(request))).catch(
          () => undefined,
        );
        return next();
      });

      injected.on("approval/request", (request, next) => {
        void sendToAll(approvalPayload(sessionIdOfRequest(request))).catch(
          () => undefined,
        );
        return next();
      });
    });
  };

export const apply = createApply((credentials, subject) =>
  createWebPushSender(() => ensureVapid(credentials), subject),
);

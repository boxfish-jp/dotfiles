import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import vm from "node:vm";
import { createApply } from "../dist/index.js";
import {
  DEFAULT_VAPID_SUBJECT,
  type PushPayload,
  type PushSender,
  type PushSubscriptionRecord,
  resolveVapidSubject,
} from "../dist/push.js";
import { serviceWorkerSource } from "../dist/service_worker.js";
import { SESSION_COOKIE_LIFETIME_MS } from "../dist/session_cookie.js";

type CredentialRecord = {
  kind: string;
  payload?: unknown;
};

type Mutate = (
  current: CredentialRecord | undefined,
) => Promise<CredentialRecord | undefined>;

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

class FakeCredentials {
  readonly records = new Map<string, CredentialRecord>();

  modifyRecord = async (
    key: string,
    mutate: Mutate,
  ): Promise<CredentialRecord | undefined> => {
    const current = this.records.get(key);
    const next = await mutate(
      current === undefined ? undefined : clone(current),
    );
    if (next !== undefined) this.records.set(key, clone(next));
    const stored = this.records.get(key);
    return stored === undefined ? undefined : clone(stored);
  };
}

type SentPush = {
  subscription: PushSubscriptionRecord;
  payload: PushPayload;
};

const createSender = (
  statusByEndpoint: ReadonlyMap<string, number> = new Map(),
) => {
  const calls: SentPush[] = [];
  const sender: PushSender = async (subscription, payload) => {
    calls.push({ subscription, payload });
    return statusByEndpoint.get(subscription.endpoint) ?? 201;
  };
  return { calls, sender };
};

const createFakeAgent = (sessionId: string) => {
  const listeners = new Map<string, (run: { runId: string }) => unknown>();
  const agent = {
    session: { id: sessionId, header: {} },
    ctx: {
      on: (event: string, listener: (run: { runId: string }) => unknown) => {
        listeners.set(event, listener);
        return () => undefined;
      },
    },
  };
  const fire = (event: string, runId: string): void => {
    listeners.get(event)?.({ runId });
  };
  return { agent, fire };
};

type Listener = (...args: never[]) => unknown;

type FetchRoute = {
  path: string;
  methods: readonly string[];
  fetch: (request: Request) => Promise<Response>;
};

const createHarness = (
  credentials: FakeCredentials,
  sender: PushSender,
  protocol = "https:",
  config?: unknown,
) => {
  const subjects: string[] = [];
  const webRoutes = new Map<
    string,
    {
      resource: (request: Request) => Promise<Response>;
    }
  >();
  const fetchRoutes = new Map<string, FetchRoute>();
  const listeners = new Map<string, Listener[]>();
  const injected = {
    protocol,
    webServer: {
      protocol,
      register: (route: {
        path: string;
        resource: (request: Request) => Promise<Response>;
      }) => {
        webRoutes.set(route.path, route);
        return () => {
          webRoutes.delete(route.path);
        };
      },
    },
    connection: {
      fetch: {
        register: (route: FetchRoute) => {
          if (fetchRoutes.has(route.path))
            throw new Error(`duplicate route ${route.path}`);
          fetchRoutes.set(route.path, route);
          return () => {
            fetchRoutes.delete(route.path);
          };
        },
      },
    },
    credentials,
    logger: {
      warn: () => undefined,
      error: () => undefined,
    },
    on: (event: string, listener: Listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return () => undefined;
    },
    effect: (effect: () => unknown) => {
      effect();
      return undefined;
    },
  };
  const ctx = {
    inject: (
      _services: readonly string[],
      callback: (injectedCtx: typeof injected) => void,
    ) => {
      callback(injected);
    },
  };
  createApply((_credentials, subject) => {
    subjects.push(subject);
    return sender;
  })(ctx as never, config);
  const emit = async (event: string, ...args: unknown[]): Promise<unknown[]> =>
    Promise.all(
      (listeners.get(event) ?? []).map((listener) =>
        (listener as (...a: unknown[]) => unknown)(...args),
      ),
    );
  const callFetch = async (
    path: string,
    request: Request,
  ): Promise<Response> => {
    const route = fetchRoutes.get(path);
    assert.ok(route !== undefined, `missing fetch route ${path}`);
    assert.ok(
      route.methods.includes(request.method),
      `${request.method} not allowed on ${path}`,
    );
    return route.fetch(request);
  };
  return { webRoutes, fetchRoutes, listeners, emit, callFetch, subjects };
};

const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

const ENDPOINT = "https://push.example.com/subscriptions/abc";
const OTHER_ENDPOINT = "https://push.example.com/subscriptions/other";
const KEYS = {
  p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 3)]).toString(
    "base64url",
  ),
  auth: Buffer.alloc(16, 4).toString("base64url"),
};

const postJson = (url: string, body: unknown, method = "POST"): Request =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const storedSubscriptions = (
  credentials: FakeCredentials,
): PushSubscriptionRecord[] => {
  const record = credentials.records.get("dsh-pwa/subscriptions");
  assert.ok(record !== undefined, "subscriptions record exists");
  const payload = record.payload as { subscriptions: PushSubscriptionRecord[] };
  return payload.subscriptions;
};

const seedSubscription = async (
  harness: ReturnType<typeof createHarness>,
  endpoint = ENDPOINT,
  keys: { p256dh: string; auth: string } = KEYS,
): Promise<Response> =>
  harness.callFetch(
    "/api/pwa/subscriptions",
    postJson("https://example.ts.net/api/pwa/subscriptions", {
      endpoint,
      keys,
    }),
  );

const seedPresence = (
  harness: ReturnType<typeof createHarness>,
  body: unknown,
): Promise<Response> =>
  harness.callFetch(
    "/api/pwa/presence",
    postJson("https://example.ts.net/api/pwa/presence", body),
  );

describe("service worker route", () => {
  test("sw.js が /sw.js で登録され JavaScript として返る", async () => {
    const harness = createHarness(new FakeCredentials(), createSender().sender);
    const route = harness.webRoutes.get("/sw.js");
    assert.ok(route !== undefined);
    const response = await route.resource(
      new Request("https://example.ts.net/sw.js"),
    );
    assert.equal(
      response.headers.get("content-type"),
      "text/javascript; charset=utf-8",
    );
    assert.equal(response.headers.get("cache-control"), "no-cache");
    const body = await response.text();
    assert.ok(body.includes("addEventListener('push'"));
    assert.ok(body.includes("addEventListener('fetch'"));
  });
});

describe("vapid public key", () => {
  test("安定した公開鍵を返し、記録を再生成しない", async () => {
    const credentials = new FakeCredentials();
    const first = createHarness(credentials, createSender().sender);
    const response1 = await first.callFetch(
      "/api/pwa/vapid-public",
      new Request("https://example.ts.net/api/pwa/vapid-public"),
    );
    const body1 = (await response1.json()) as { publicKey: string };
    assert.equal(typeof body1.publicKey, "string");
    assert.ok(body1.publicKey.length > 40);
    const second = createHarness(credentials, createSender().sender);
    const response2 = await second.callFetch(
      "/api/pwa/vapid-public",
      new Request("https://example.ts.net/api/pwa/vapid-public"),
    );
    const body2 = (await response2.json()) as { publicKey: string };
    assert.equal(body2.publicKey, body1.publicKey);
    assert.ok(credentials.records.has("dsh-pwa/vapid"));
  });
});

describe("vapid subject", () => {
  test("設定がなければドット入りの既定値を使う", () => {
    const harness = createHarness(new FakeCredentials(), createSender().sender);
    assert.equal(harness.subjects[0], DEFAULT_VAPID_SUBJECT);
    assert.ok(DEFAULT_VAPID_SUBJECT.startsWith("mailto:"));
    assert.ok(
      DEFAULT_VAPID_SUBJECT.slice("mailto:dsh-pwa@".length).includes("."),
    );
    assert.equal(resolveVapidSubject(undefined), DEFAULT_VAPID_SUBJECT);
    assert.equal(resolveVapidSubject({}), DEFAULT_VAPID_SUBJECT);
  });

  test("有効な mailto 設定を送信側へ渡す", () => {
    const harness = createHarness(
      new FakeCredentials(),
      createSender().sender,
      "https:",
      { vapidSubject: "mailto:me@example.com" },
    );
    assert.equal(harness.subjects[0], "mailto:me@example.com");
    assert.equal(
      resolveVapidSubject({ vapidSubject: "https://example.com/contact" }),
      "https://example.com/contact",
    );
  });

  test("ドットを含まない・不正な subject は既定値に倒れる", () => {
    assert.equal(
      resolveVapidSubject({ vapidSubject: "mailto:dsh-pwa@localhost" }),
      DEFAULT_VAPID_SUBJECT,
    );
    assert.equal(
      resolveVapidSubject({ vapidSubject: "not-a-subject" }),
      DEFAULT_VAPID_SUBJECT,
    );
    assert.equal(
      resolveVapidSubject({ vapidSubject: 42 }),
      DEFAULT_VAPID_SUBJECT,
    );
    const harness = createHarness(
      new FakeCredentials(),
      createSender().sender,
      "https:",
      { vapidSubject: "mailto:dsh-pwa@localhost" },
    );
    assert.equal(harness.subjects[0], DEFAULT_VAPID_SUBJECT);
  });
});

describe("subscriptions", () => {
  test("upsert と削除ができる", async () => {
    const credentials = new FakeCredentials();
    const harness = createHarness(credentials, createSender().sender);
    const created = await seedSubscription(harness);
    assert.equal(created.status, 200);
    assert.equal(storedSubscriptions(credentials).length, 1);
    await seedSubscription(harness, ENDPOINT, {
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 9)]).toString(
        "base64url",
      ),
      auth: Buffer.alloc(16, 8).toString("base64url"),
    });
    const subscriptions = storedSubscriptions(credentials);
    assert.equal(subscriptions.length, 1);
    assert.equal(
      subscriptions[0]?.keys.p256dh,
      Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 9)]).toString(
        "base64url",
      ),
    );
    const removed = await harness.callFetch(
      "/api/pwa/subscriptions",
      postJson(
        "https://example.ts.net/api/pwa/subscriptions",
        { endpoint: ENDPOINT },
        "DELETE",
      ),
    );
    assert.equal(removed.status, 200);
    assert.equal(storedSubscriptions(credentials).length, 0);
  });

  test("不正な購読は 400", async () => {
    const harness = createHarness(new FakeCredentials(), createSender().sender);
    const url = "https://example.ts.net/api/pwa/subscriptions";
    assert.equal(
      (
        await harness.callFetch(
          "/api/pwa/subscriptions",
          postJson(url, { endpoint: "http://x", keys: KEYS }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await harness.callFetch(
          "/api/pwa/subscriptions",
          postJson(url, {
            endpoint: ENDPOINT,
            keys: { p256dh: "cH256dh", auth: KEYS.auth },
          }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await harness.callFetch(
          "/api/pwa/subscriptions",
          postJson(url, {
            endpoint: ENDPOINT,
            keys: { p256dh: KEYS.p256dh, auth: "YXV0aA" },
          }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await harness.callFetch(
          "/api/pwa/subscriptions",
          postJson(url, {
            endpoint: ENDPOINT,
            keys: {
              p256dh: Buffer.alloc(65, 3).toString("base64url"),
              auth: KEYS.auth,
            },
          }),
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await harness.callFetch(
          "/api/pwa/subscriptions",
          postJson(url, { endpoint: "not a url", keys: KEYS }),
        )
      ).status,
      400,
    );
  });

  test("購読件数の上限を超えた新規登録は 400", async () => {
    const credentials = new FakeCredentials();
    const harness = createHarness(credentials, createSender().sender);
    for (let i = 0; i < 32; i += 1) {
      const response = await seedSubscription(
        harness,
        `https://push.example.com/sub/${i}`,
      );
      assert.equal(response.status, 200);
    }
    const overflow = await seedSubscription(
      harness,
      "https://push.example.com/sub/overflow",
    );
    assert.equal(overflow.status, 400);
    const again = await seedSubscription(
      harness,
      "https://push.example.com/sub/0",
    );
    assert.equal(again.status, 200);
    assert.equal(storedSubscriptions(credentials).length, 32);
  });

  test("410 Gone の購読は除去される", async () => {
    const credentials = new FakeCredentials();
    const statuses = new Map([[ENDPOINT, 410]]);
    const harness = createHarness(credentials, createSender(statuses).sender);
    await seedSubscription(harness);
    const response = await harness.callFetch(
      "/api/pwa/test",
      new Request("https://example.ts.net/api/pwa/test", { method: "POST" }),
    );
    const body = (await response.json()) as { sent: number; removed: number };
    assert.equal(body.removed, 1);
    assert.equal(body.sent, 0);
    assert.equal(storedSubscriptions(credentials).length, 0);
  });

  test("404 の購読も除去され、sent は成功分のみ数える", async () => {
    const credentials = new FakeCredentials();
    const other = "https://push.example.com/subscriptions/other";
    const failing = "https://push.example.com/subscriptions/failing";
    const statuses = new Map<string, number>([
      [other, 404],
      [failing, 500],
    ]);
    const harness = createHarness(credentials, createSender(statuses).sender);
    await seedSubscription(harness);
    await seedSubscription(harness, other);
    await seedSubscription(harness, failing);
    const response = await harness.callFetch(
      "/api/pwa/test",
      new Request("https://example.ts.net/api/pwa/test", { method: "POST" }),
    );
    const body = (await response.json()) as { sent: number; removed: number };
    assert.equal(body.sent, 1);
    assert.equal(body.removed, 1);
    const remaining = storedSubscriptions(credentials).map((s) => s.endpoint);
    assert.deepEqual(remaining.sort(), [ENDPOINT, failing].sort());
  });
});

describe("presence", () => {
  const emitTurnEnd = async (
    harness: ReturnType<typeof createHarness>,
  ): Promise<void> => {
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      { type: "turn/end" },
    );
    await flush();
  };

  test("visibleなpresenceがあるendpointにはturn/endを送らない", async () => {
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    const response = await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    assert.equal(response.status, 200);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
  });

  test("visible: falseを送ると再び送る", async () => {
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: false,
    });
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 1);
  });

  test("別endpointのpresenceは他のendpointへの送信を妨げない", async () => {
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedSubscription(harness, OTHER_ENDPOINT);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.subscription.endpoint, OTHER_ENDPOINT);
  });

  test("同一endpointで1クライアントを隠しても他のvisibleなクライアントがあれば抑止する", async () => {
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c2",
      visible: true,
    });
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: false,
    });
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
  });

  test("/api/pwa/testはpresenceがあっても送る", async () => {
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    const response = await harness.callFetch(
      "/api/pwa/test",
      new Request("https://example.ts.net/api/pwa/test", { method: "POST" }),
    );
    assert.equal(response.status, 200);
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.kind, "test");
  });

  test("不正なpresence bodyは400", async () => {
    const harness = createHarness(
      new FakeCredentials(),
      createSender().sender,
    );
    const invalidBodies: unknown[] = [
      undefined,
      {},
      { endpoint: "http://push.example.com/x", clientId: "c1", visible: true },
      { endpoint: ENDPOINT, clientId: "", visible: true },
      { endpoint: ENDPOINT, clientId: "x".repeat(129), visible: true },
      { endpoint: ENDPOINT, clientId: "c1", visible: "yes" },
      {
        endpoint: `https://push.example.com/${"a".repeat(2048)}`,
        clientId: "c1",
        visible: true,
      },
    ];
    for (const body of invalidBodies) {
      assert.equal((await seedPresence(harness, body)).status, 400);
    }
  });

  test("presenceはTTLを過ぎると失効する", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
    t.mock.timers.tick(90_001);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 1);
  });

  test("購読していないendpointのvisibleなpresenceは400", async () => {
    const harness = createHarness(
      new FakeCredentials(),
      createSender().sender,
    );
    const visibleReport = await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    assert.equal(visibleReport.status, 400);
    const hiddenReport = await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: false,
    });
    assert.equal(hiddenReport.status, 200);
  });

  test("30秒ごとの再報告で失効が延びる", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    const report = { endpoint: ENDPOINT, clientId: "c1", visible: true };
    await seedPresence(harness, report);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
    t.mock.timers.tick(60_000);
    await seedPresence(harness, report);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
    t.mock.timers.tick(40_000);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
    t.mock.timers.tick(51_000);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 1);
  });

  test("同一endpointで片方だけ期限切れでも他方が可視なら抑止する", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    t.mock.timers.tick(60_000);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c2",
      visible: true,
    });
    t.mock.timers.tick(31_000);
    await emitTurnEnd(harness);
    assert.equal(fake.calls.length, 0);
  });

  test("questionのpushもpresenceで抑止される", async () => {
    const fake = createSender();
    const harness = createHarness(new FakeCredentials(), fake.sender);
    await seedSubscription(harness);
    await seedPresence(harness, {
      endpoint: ENDPOINT,
      clientId: "c1",
      visible: true,
    });
    await harness.emit(
      "user-questions/request",
      { agent: { session: { id: "s2" } } },
      async () => "answered",
    );
    await flush();
    assert.equal(fake.calls.length, 0);
  });
});

describe("notifications events", () => {
  test("turn/end で Push が送られ、subagent セッションでは送られない", async () => {
    const credentials = new FakeCredentials();
    const fake = createSender();
    const harness = createHarness(credentials, fake.sender);
    await seedSubscription(harness);
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      { type: "turn/end" },
    );
    await flush();
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.kind, "turn-end");
    assert.equal(fake.calls[0]?.payload.sessionId, "s1");
    assert.equal(fake.calls[0]?.payload.tag, "dsh-s1-turn-end");
    assert.equal(fake.calls[0]?.payload.title, "DSH: 応答が完了しました");
    await harness.emit(
      "session/event",
      { id: "sub1", header: { origin: "subagent" } },
      { type: "turn/end" },
    );
    await flush();
    assert.equal(fake.calls.length, 1);
  });

  test("最後の応答本文を通知の本文に入れる", async () => {
    const credentials = new FakeCredentials();
    const fake = createSender();
    const harness = createHarness(credentials, fake.sender);
    await seedSubscription(harness);
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      {
        type: "assistant/message",
        data: {
          turn: 1,
          message: {
            content: [{ type: "text", text: "行1\n行2  複数   空白" }],
          },
        },
      },
    );
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      { type: "turn/end" },
    );
    await flush();
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.body, "行1 行2 複数 空白");
  });

  test("長い応答本文は120字で切り詰められる", async () => {
    const credentials = new FakeCredentials();
    const fake = createSender();
    const harness = createHarness(credentials, fake.sender);
    await seedSubscription(harness);
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      {
        type: "assistant/message",
        data: {
          turn: 1,
          message: { content: [{ type: "text", text: "あ".repeat(200) }] },
        },
      },
    );
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      { type: "turn/end" },
    );
    await flush();
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.body, `${"あ".repeat(120)}…`);
  });

  test("サブエージェント実行中は完了通知を送らず、終了後に送る", async () => {
    const credentials = new FakeCredentials();
    const fake = createSender();
    const harness = createHarness(credentials, fake.sender);
    await seedSubscription(harness);
    const rootAgent = createFakeAgent("s1");
    await harness.emit("agent/created", { agent: rootAgent.agent });
    rootAgent.fire("subagent/start", "run-1");
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      {
        type: "assistant/message",
        data: {
          turn: 1,
          message: { content: [{ type: "text", text: "途中の文" }] },
        },
      },
    );
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      { type: "turn/end" },
    );
    await flush();
    assert.equal(fake.calls.length, 0);
    rootAgent.fire("subagent/end", "run-1");
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      {
        type: "assistant/message",
        data: {
          turn: 2,
          message: { content: [{ type: "text", text: "最終文" }] },
        },
      },
    );
    await harness.emit(
      "session/event",
      { id: "s1", header: {} },
      { type: "turn/end" },
    );
    await flush();
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.body, "最終文");
  });

  test("質問イベントで Push が送られ next() が呼ばれる", async () => {
    const credentials = new FakeCredentials();
    const fake = createSender();
    const harness = createHarness(credentials, fake.sender);
    await seedSubscription(harness);
    let nextCalls = 0;
    const results = await harness.emit(
      "user-questions/request",
      {
        agent: { session: { id: "s2" } },
      },
      async () => {
        nextCalls += 1;
        return "answered";
      },
    );
    assert.equal(nextCalls, 1);
    assert.deepEqual(results, ["answered"]);
    await flush();
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.kind, "question");
    assert.equal(fake.calls[0]?.payload.sessionId, "s2");
    assert.equal(fake.calls[0]?.payload.tag, "dsh-s2-question");
  });

  test("承認イベントで agent.session.id から Push が送られ next() が呼ばれる", async () => {
    const credentials = new FakeCredentials();
    const fake = createSender();
    const harness = createHarness(credentials, fake.sender);
    await seedSubscription(harness);
    let nextCalls = 0;
    await harness.emit(
      "approval/request",
      { agent: { session: { id: "s3" } } },
      async () => {
        nextCalls += 1;
        return "allowed";
      },
    );
    assert.equal(nextCalls, 1);
    await flush();
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0]?.payload.kind, "approval");
    assert.equal(fake.calls[0]?.payload.sessionId, "s3");
    assert.equal(fake.calls[0]?.payload.tag, "dsh-s3-approval");
  });
});

describe("session cookie renew", () => {
  const secretBytes = Buffer.alloc(32, 7);
  const encode = (value: Buffer): string =>
    value
      .toString("base64")
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/u, "");

  const seedBrowserSession = (credentials: FakeCredentials): void => {
    credentials.records.set("client-connection/browser-session", {
      kind: "grant",
      payload: { version: 1, secret: encode(secretBytes) },
    });
  };

  test("browser-auth v1 と同形式の Cookie を SESSION_COOKIE_LIFETIME_MSの寿命で再発行する", async () => {
    const credentials = new FakeCredentials();
    seedBrowserSession(credentials);
    const harness = createHarness(credentials, createSender().sender, "https:");
    const response = await harness.callFetch(
      "/api/pwa/renew",
      new Request("https://example.ts.net/api/pwa/renew", {
        method: "POST",
        headers: { host: "example.ts.net" },
      }),
    );
    assert.equal(response.status, 200);
    const setCookie =
      response.headers.getSetCookie()[0] ??
      response.headers.get("set-cookie") ??
      "";
    assert.ok(setCookie !== "", "set-cookie header is present");
    const [pair, ...attributes] = setCookie.split("; ");
    const [name, value] = (pair ?? "").split("=");
    const authority = "https://example.ts.net";
    const expectedName = `dsh-auth-${encode(createHash("sha256").update(authority).digest())}`;
    assert.equal(name, expectedName);
    const parts = (value ?? "").split(".");
    assert.equal(parts[0], "v1");
    const body = parts[1] ?? "";
    const payload = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as {
      version: number;
      authority: string;
      issuedAt: number;
      expiresAt: number;
    };
    assert.equal(payload.version, 1);
    assert.equal(payload.authority, authority);
    assert.equal(
      payload.expiresAt - payload.issuedAt,
      SESSION_COOKIE_LIFETIME_MS,
    );
    const expectedSignature = encode(
      createHmac("sha256", secretBytes).update(body).digest(),
    );
    assert.equal(parts[2], expectedSignature);
    assert.ok(attributes.includes("HttpOnly"));
    assert.ok(attributes.includes("SameSite=Strict"));
    assert.ok(attributes.includes("Secure"));
    assert.ok(attributes.includes("Path=/"));
    assert.ok(
      attributes.includes(
        `Max-Age=${Math.floor(SESSION_COOKIE_LIFETIME_MS / 1000)}`,
      ),
    );
  });

  test("記録が無い場合は 501 で Cookie を発行しない", async () => {
    const harness = createHarness(
      new FakeCredentials(),
      createSender().sender,
      "https:",
    );
    const response = await harness.callFetch(
      "/api/pwa/renew",
      new Request("https://example.ts.net/api/pwa/renew", {
        method: "POST",
        headers: { host: "example.ts.net" },
      }),
    );
    assert.equal(response.status, 501);
    const setCookie =
      response.headers.getSetCookie()[0] ?? response.headers.get("set-cookie");
    assert.ok(
      setCookie === null || setCookie === undefined || setCookie === "",
    );
  });

  test("Host ヘッダが無い場合は 501", async () => {
    const credentials = new FakeCredentials();
    seedBrowserSession(credentials);
    const harness = createHarness(credentials, createSender().sender, "https:");
    const response = await harness.callFetch(
      "/api/pwa/renew",
      new Request("https://example.ts.net/api/pwa/renew", { method: "POST" }),
    );
    assert.equal(response.status, 501);
  });
});

describe("cordis.patch.yml", () => {
  const parseTopLevelRows = (
    source: string,
  ): Map<string, Map<string, string>> => {
    const rows = new Map<string, Map<string, string>>();
    let current: Map<string, string> | undefined;
    for (const line of source.split("\n")) {
      const rowId = /^- id: (.+)$/u.exec(line)?.[1];
      if (rowId !== undefined) {
        current = new Map();
        rows.set(rowId, current);
        continue;
      }
      const field = /^ {4}([A-Za-z][A-Za-z0-9]*): (.+)$/u.exec(line);
      if (current !== undefined && field !== null) {
        current.set(field[1] ?? "", field[2] ?? "");
      }
    }
    return rows;
  };

  const rows = parseTopLevelRows(
    readFileSync(new URL("../cordis.patch.yml", import.meta.url), "utf8"),
  );

  test("authentication-token の cookieMaxAgeDays は SESSION_COOKIE_LIFETIME_MSと一致する", () => {
    const cookieMaxAgeDays = rows
      .get("authentication-token")
      ?.get("cookieMaxAgeDays");
    assert.ok(cookieMaxAgeDays !== undefined, "cookieMaxAgeDays がある");
    assert.equal(
      Number(cookieMaxAgeDays) * 24 * 60 * 60 * 1000,
      SESSION_COOKIE_LIFETIME_MS,
    );
  });

  test("connection 行は cookieMaxAgeDays を持たない", () => {
    assert.equal(rows.get("connection")?.has("cookieMaxAgeDays"), false);
  });
});

type ClientStub = {
  focused?: boolean;
  visibilityState?: string;
  url: string;
  focus: () => Promise<ClientStub>;
  navigate: (url: string) => Promise<ClientStub>;
  postMessage: (message: unknown) => void;
};

describe("service worker behavior", () => {
  const createSwHarness = () => {
    const handlers = new Map<string, (event: never) => void>();
    const cacheStore = new Map<string, Map<string, Response>>();
    const clientsList: ClientStub[] = [];
    const notifications: { title: unknown; options: unknown }[] = [];
    const opened: string[] = [];
    const fetchCalls: string[] = [];
    const caches = {
      open: async (name: string) => {
        let store = cacheStore.get(name);
        if (store === undefined) {
          store = new Map<string, Response>();
          cacheStore.set(name, store);
        }
        const entries = store;
        return {
          match: async (key: string | { url: string }) =>
            entries.get(typeof key === "string" ? key : key.url),
          put: async (key: string | { url: string }, value: Response) => {
            entries.set(typeof key === "string" ? key : key.url, value);
          },
        };
      },
      keys: async (): Promise<string[]> => [...cacheStore.keys()],
      delete: async (name: string): Promise<boolean> => cacheStore.delete(name),
    };
    const sandbox: Record<string, unknown> = {
      console,
      URL,
      Response,
      fetch: async (input: string | { url: string }) => {
        const url = typeof input === "string" ? input : input.url;
        fetchCalls.push(url);
        return new Response(`network:${url}`, { status: 200 });
      },
      caches,
    };
    sandbox.self = {
      location: { origin: "https://example.ts.net" },
      registration: {
        scope: "https://example.ts.net/",
        showNotification: async (title: unknown, options: unknown) => {
          notifications.push({ title, options });
        },
      },
      clients: {
        claim: async (): Promise<void> => undefined,
        matchAll: async (): Promise<ClientStub[]> => clientsList,
        openWindow: async (url: string): Promise<void> => {
          opened.push(url);
        },
      },
      skipWaiting: async (): Promise<void> => undefined,
      addEventListener: (type: string, fn: (event: never) => void) => {
        handlers.set(type, fn);
      },
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(serviceWorkerSource, sandbox, { filename: "sw.js" });

    const collect = () => {
      const promises: Promise<unknown>[] = [];
      return {
        promises,
        waitUntil: (promise: Promise<unknown>) => {
          promises.push(promise);
        },
      };
    };
    const firePush = async (payload: unknown): Promise<void> => {
      const handler = handlers.get("push");
      assert.ok(handler !== undefined);
      const { promises, waitUntil } = collect();
      handler({ data: { json: () => payload }, waitUntil } as never);
      await Promise.all(promises);
    };
    const fireFetch = async (url: string): Promise<Response | undefined> => {
      const handler = handlers.get("fetch");
      assert.ok(handler !== undefined);
      const { promises, waitUntil } = collect();
      let responded: Promise<Response> | undefined;
      handler({
        request: { method: "GET", url },
        respondWith: (promise: Promise<Response>) => {
          responded = promise;
        },
        waitUntil,
      } as never);
      const response = responded === undefined ? undefined : await responded;
      await Promise.all(promises);
      return response;
    };
    const fireClick = async (data: unknown): Promise<void> => {
      const handler = handlers.get("notificationclick");
      assert.ok(handler !== undefined);
      const { promises, waitUntil } = collect();
      handler({
        notification: { close: () => undefined, data },
        waitUntil,
      } as never);
      await Promise.all(promises);
    };
    return {
      cacheStore,
      clientsList,
      notifications,
      opened,
      fetchCalls,
      firePush,
      fireFetch,
      fireClick,
    };
  };

  const createWindowClient = (): ClientStub => ({
    url: "https://example.ts.net/",
    focus: async function focus(this: ClientStub): Promise<ClientStub> {
      return this;
    },
    navigate: async function navigate(this: ClientStub): Promise<ClientStub> {
      return this;
    },
    postMessage: () => undefined,
  });

  const pushPayload = (sessionId: string | null): unknown => ({
    title: "DSH",
    body: "done",
    tag: "dsh-x",
    sessionId,
    kind: "turn-end",
    url: "/",
  });

  test("可視クライアントと一致するstateがあってもpushは通知を表示する", async () => {
    const sw = createSwHarness();
    sw.clientsList.push({
      ...createWindowClient(),
      focused: true,
      visibilityState: "visible",
    });
    sw.cacheStore.set(
      "dsh-pwa-meta-v2",
      new Map([
        ["/__dsh_pwa_state__", Response.json({ sessionId: "s1" })],
      ]),
    );
    await sw.firePush(pushPayload("s1"));
    assert.equal(sw.notifications.length, 1);
  });

  test("fetch は assets セグメントのみ横取りし、それ以外は素通しにする", async () => {
    const sw = createSwHarness();
    assert.equal(
      await sw.fireFetch("https://example.ts.net/api/pwa/vapid-public"),
      undefined,
    );
    assert.equal(
      await sw.fireFetch("https://example.ts.net/?token=abc"),
      undefined,
    );
    assert.equal(
      await sw.fireFetch("https://example.ts.net/assetsfoo/x.js"),
      undefined,
    );
    const rootAsset = await sw.fireFetch(
      "https://example.ts.net/assets/index-abc.js",
    );
    assert.ok(rootAsset !== undefined);
    assert.equal(
      await rootAsset.text(),
      "network:https://example.ts.net/assets/index-abc.js",
    );
    const prefixed = await sw.fireFetch(
      "https://example.ts.net/ui/assets/index-abc.js",
    );
    assert.ok(prefixed !== undefined);
  });

  test("notificationclick で既存クライアントを focus し、対象セッションを開く", async () => {
    const sw = createSwHarness();
    let focused = 0;
    const messages: unknown[] = [];
    const client = createWindowClient();
    client.focus = async function focus(this: ClientStub): Promise<ClientStub> {
      focused += 1;
      return this;
    };
    client.postMessage = (message: unknown) => {
      messages.push(message);
    };
    sw.clientsList.push(client);
    await sw.fireClick({ url: "/", sessionId: "s9" });
    assert.equal(focused, 1);
    assert.equal(messages.length, 1);
    const message = messages[0] as
      | { type?: unknown; sessionId?: unknown }
      | undefined;
    assert.equal(message?.type, "dsh-pwa:open-session");
    assert.equal(message?.sessionId, "s9");
    assert.equal(sw.opened.length, 0);
  });
});

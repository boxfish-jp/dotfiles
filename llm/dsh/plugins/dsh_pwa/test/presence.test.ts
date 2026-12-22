import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createPresenceStore } from "../dist/presence.js";

const TTL_MS = 90_000;
const ENDPOINT = "https://push.example.com/subscriptions/a";
const OTHER_ENDPOINT = "https://push.example.com/subscriptions/b";

const createStore = (options?: {
  ttlMs?: number;
  maxEndpoints?: number;
  maxClientsPerEndpoint?: number;
}) =>
  createPresenceStore({
    ttlMs: options?.ttlMs ?? TTL_MS,
    maxEndpoints: options?.maxEndpoints ?? 4,
    maxClientsPerEndpoint: options?.maxClientsPerEndpoint ?? 2,
  });

describe("createPresenceStore", () => {
  test("TTLを過ぎたpresenceは失効する", () => {
    const store = createStore();
    assert.deepEqual(store.report(ENDPOINT, "c1", true, 0), { ok: true });
    assert.equal(store.hasVisible(ENDPOINT, TTL_MS - 1), true);
    assert.equal(store.hasVisible(ENDPOINT, TTL_MS), false);
  });

  test("再報告すると失効が延びる", () => {
    const store = createStore();
    store.report(ENDPOINT, "c1", true, 0);
    store.report(ENDPOINT, "c1", true, 60_000);
    assert.equal(store.hasVisible(ENDPOINT, 100_000), true);
    assert.equal(store.hasVisible(ENDPOINT, 149_999), true);
    assert.equal(store.hasVisible(ENDPOINT, 150_000), false);
  });

  test("クライアントごとに失効し、1つでも可視なら抑止する", () => {
    const store = createStore();
    store.report(ENDPOINT, "c1", true, 0);
    store.report(ENDPOINT, "c2", true, 60_000);
    assert.equal(store.hasVisible(ENDPOINT, 91_000), true);
    assert.equal(store.hasVisible(ENDPOINT, 150_001), false);
  });

  test("visible: falseでpresenceを削除する", () => {
    const store = createStore();
    store.report(ENDPOINT, "c1", true, 0);
    store.report(ENDPOINT, "c1", false, 1_000);
    assert.equal(store.hasVisible(ENDPOINT, 1_000), false);
  });

  test("endpoint数の上限を超える報告は拒否する", () => {
    const store = createStore({ maxEndpoints: 1 });
    assert.deepEqual(store.report(ENDPOINT, "c1", true, 0), { ok: true });
    assert.deepEqual(store.report(OTHER_ENDPOINT, "c1", true, 0), {
      ok: false,
      error: "too-many-endpoints",
    });
    store.report(ENDPOINT, "c1", false, 0);
    assert.deepEqual(store.report(OTHER_ENDPOINT, "c1", true, 0), { ok: true });
  });

  test("失効したendpointは上限を占有しない", () => {
    const store = createStore({ maxEndpoints: 1 });
    store.report(ENDPOINT, "c1", true, 0);
    assert.deepEqual(store.report(OTHER_ENDPOINT, "c1", true, TTL_MS), {
      ok: true,
    });
  });

  test("endpointごとのクライアント数上限を超える報告は拒否する", () => {
    const store = createStore({ maxClientsPerEndpoint: 1 });
    assert.deepEqual(store.report(ENDPOINT, "c1", true, 0), { ok: true });
    assert.deepEqual(store.report(ENDPOINT, "c2", true, 0), {
      ok: false,
      error: "too-many-clients",
    });
    assert.deepEqual(store.report(ENDPOINT, "c1", true, 1_000), { ok: true });
    store.report(ENDPOINT, "c1", false, 2_000);
    assert.deepEqual(store.report(ENDPOINT, "c2", true, 2_000), { ok: true });
  });
});

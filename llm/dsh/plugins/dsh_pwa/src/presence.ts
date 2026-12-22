export type PresenceStoreOptions = {
  readonly ttlMs: number;
  readonly maxEndpoints: number;
  readonly maxClientsPerEndpoint: number;
};

export type PresenceReportResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: "too-many-endpoints" | "too-many-clients";
    };

export type PresenceStore = {
  report(
    endpoint: string,
    clientId: string,
    visible: boolean,
    now: number,
  ): PresenceReportResult;
  hasVisible(endpoint: string, now: number): boolean;
};

export const createPresenceStore = (
  options: PresenceStoreOptions,
): PresenceStore => {
  const clientsByEndpoint = new Map<string, Map<string, number>>();

  const pruneEndpoint = (
    endpoint: string,
    now: number,
  ): Map<string, number> | undefined => {
    const clients = clientsByEndpoint.get(endpoint);
    if (clients === undefined) return undefined;
    for (const [clientId, expiresAt] of clients) {
      if (expiresAt <= now) clients.delete(clientId);
    }
    if (clients.size > 0) return clients;
    clientsByEndpoint.delete(endpoint);
    return undefined;
  };

  const pruneAll = (now: number): void => {
    for (const endpoint of clientsByEndpoint.keys())
      pruneEndpoint(endpoint, now);
  };

  const report = (
    endpoint: string,
    clientId: string,
    visible: boolean,
    now: number,
  ): PresenceReportResult => {
    if (!visible) {
      const clients = clientsByEndpoint.get(endpoint);
      if (clients !== undefined) {
        clients.delete(clientId);
        if (clients.size === 0) clientsByEndpoint.delete(endpoint);
      }
      return { ok: true };
    }
    pruneAll(now);
    let clients = clientsByEndpoint.get(endpoint);
    if (clients === undefined) {
      if (clientsByEndpoint.size >= options.maxEndpoints)
        return { ok: false, error: "too-many-endpoints" };
      clients = new Map();
      clientsByEndpoint.set(endpoint, clients);
    }
    if (!clients.has(clientId) && clients.size >= options.maxClientsPerEndpoint)
      return { ok: false, error: "too-many-clients" };
    clients.set(clientId, now + options.ttlMs);
    return { ok: true };
  };

  const hasVisible = (endpoint: string, now: number): boolean =>
    pruneEndpoint(endpoint, now) !== undefined;

  return { report, hasVisible };
};

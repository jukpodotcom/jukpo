// Real-time GET /events NDJSON stream follower with exponential backoff reconnect (N18).
import { parseRefusal, parseSpaceEvent, type SpaceEvent } from "@jukpo/core";
import type { SyncHttp } from "./http";
import type { SyncAccountContext } from "./keys";

const initialBackoffMs = 1_000;
const maxBackoffMs = 30_000;
const deletedRetryMs = 5_000;

export type EventsFollowerOptions = {
  http: SyncHttp;
  account: SyncAccountContext;
  onEvent: (event: SpaceEvent) => void;
  onConnect?: () => void;
  onReconnect: () => void;
  onDisconnect?: () => void;
  onFatalRefusal?: (refusal: string, status: 401 | 403 | 426) => void;
};

export type EventsFollower = {
  start(): void;
  stop(): void;
};

export function createEventsFollower({
  http,
  account,
  onEvent,
  onConnect,
  onReconnect,
  onDisconnect,
  onFatalRefusal,
}: EventsFollowerOptions): EventsFollower {
  let stopped = false;
  let activeAbort: AbortController | undefined;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let backoffMs = initialBackoffMs;
  let connectedOnce = false;
  let hadFailure = false;

  const scheduleReconnect = (fixedDelayMs?: number) => {
    if (stopped) return;
    const delay = fixedDelayMs ?? backoffMs;
    if (fixedDelayMs === undefined) backoffMs = Math.min(backoffMs * 2, maxBackoffMs);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, delay);
  };

  async function connect(): Promise<void> {
    if (stopped) return;
    const controller = new AbortController();
    activeAbort = controller;

    try {
      const response = await http.openEvents(account.serverOrigin, account.token, controller.signal);
      if (stopped) {
        await response.body?.cancel().catch(() => {});
        return;
      }
      if (response.status === 401 || response.status === 403 || response.status === 426) {
        const status = response.status;
        const json: unknown = await response.json().catch(() => undefined);
        if (stopped) return;
        const refusal = parseRefusal(json);
        const fallback = status === 401 ? "logged-out" : status === 426 ? "app-too-old" : "disabled";
        const code = refusal?.error ?? fallback;
        onFatalRefusal?.(code, status);
        if (code === "deleted") {
          // A10, A11: a deleted User stays logged in during the Lease and recovers when an Admin clicks Undo.
          hadFailure = true;
          scheduleReconnect(deletedRetryMs);
        }
        return;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => {});
        if (stopped) return;
        hadFailure = true;
        onDisconnect?.();
        scheduleReconnect();
        return;
      }

      backoffMs = initialBackoffMs;
      if (connectedOnce || hadFailure) {
        onReconnect();
      } else {
        onConnect?.();
      }
      connectedOnce = true;
      hadFailure = false;

      const reader = response.body.getReader();
      activeReader = reader;
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (line.trim() === "") continue;
            let json: unknown;
            try {
              json = JSON.parse(line);
            } catch {
              continue;
            }
            const event = parseSpaceEvent(json);
            if (event) onEvent(event);
          }
        }
      } finally {
        if (activeReader === reader) activeReader = undefined;
        await reader.cancel().catch(() => {});
      }
    } catch {
      if (stopped) return;
      hadFailure = true;
    } finally {
      if (activeAbort === controller) activeAbort = undefined;
    }

    if (!stopped) {
      onDisconnect?.();
      scheduleReconnect();
    }
  }

  return {
    start() {
      if (stopped || activeAbort || retryTimer) return;
      void connect();
    },
    stop() {
      stopped = true;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      activeAbort?.abort();
      activeAbort = undefined;
      void activeReader?.cancel().catch(() => {});
      activeReader = undefined;
    },
  };
}

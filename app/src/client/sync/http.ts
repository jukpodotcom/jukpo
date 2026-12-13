// Typed HTTP boundary for Space sync routes: protocol headers, auth, and strict JSON response parsing.
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  hasExactKeys,
  parsePersonalAnswer,
  parseRecordsAnswer,
  parseRefusal,
  parseSpacesAnswer,
  type PersonalAnswer,
  type RecordsAnswer,
  type RefusalCode,
  type SpacesAnswer,
} from "@jukpo/core";
import { parseNumberedEntry, type NumberedMembershipEntry, type WireMembershipEntry } from "@jukpo/core/membership";
import { parsePageItem, type PageItem, type WireRecord } from "@jukpo/core/record";
import type { HttpClient } from "../ports";

export type SyncHttpResult<T> = { ok: true; data: T } | { ok: false; status: number; refusal?: RefusalCode };

export type ParsedPage = {
  items: PageItem[];
  entries: NumberedMembershipEntry[];
  latest: number;
};

export type SyncHttp = {
  listSpaces(origin: string, token: string): Promise<SyncHttpResult<SpacesAnswer>>;
  putSpace(origin: string, token: string, spaceId: string, entry: WireMembershipEntry): Promise<SyncHttpResult<void>>;
  createPersonal(
    origin: string,
    token: string,
    body: { space: string; entry: WireMembershipEntry; records: WireRecord[] },
  ): Promise<SyncHttpResult<PersonalAnswer>>;
  postRecords(
    origin: string,
    token: string,
    spaceId: string,
    records: readonly WireRecord[],
  ): Promise<SyncHttpResult<RecordsAnswer>>;
  getRecords(origin: string, token: string, spaceId: string, after: number): Promise<SyncHttpResult<ParsedPage>>;
  openEvents(origin: string, token: string, signal: AbortSignal): Promise<Response>;
};

export function createSyncHttp(fetch: HttpClient): SyncHttp {
  const headersFor = (token: string, hasBody: boolean): Record<string, string> => ({
    [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
    authorization: `Bearer ${token}`,
    ...(hasBody ? { "content-type": "application/json" } : {}),
  });

  async function requestJson<T>(
    url: string,
    init: RequestInit,
    parse: (json: unknown) => Promise<T | undefined> | T | undefined,
  ): Promise<SyncHttpResult<T>> {
    const res = await fetch(url, init);
    const json: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const refusal = parseRefusal(json);
      return { ok: false, status: res.status, ...(refusal ? { refusal: refusal.error } : {}) };
    }
    const parsed = await parse(json);
    if (parsed === undefined) {
      return { ok: false, status: res.status };
    }
    return { ok: true, data: parsed };
  }

  return {
    listSpaces(origin, token) {
      return requestJson(`${origin}/spaces`, { method: "GET", headers: headersFor(token, false) }, parseSpacesAnswer);
    },

    async putSpace(origin, token, spaceId, entry) {
      const res = await fetch(`${origin}/spaces/${encodeURIComponent(spaceId)}`, {
        method: "PUT",
        headers: headersFor(token, true),
        body: JSON.stringify({ entry }),
      });
      if (res.ok) return { ok: true, data: undefined };
      const json: unknown = await res.json().catch(() => undefined);
      const refusal = parseRefusal(json);
      return { ok: false, status: res.status, ...(refusal ? { refusal: refusal.error } : {}) };
    },

    createPersonal(origin, token, body) {
      return requestJson(
        `${origin}/personal`,
        { method: "POST", headers: headersFor(token, true), body: JSON.stringify(body) },
        parsePersonalAnswer,
      );
    },

    postRecords(origin, token, spaceId, records) {
      return requestJson(
        `${origin}/spaces/${encodeURIComponent(spaceId)}/records`,
        { method: "POST", headers: headersFor(token, true), body: JSON.stringify({ records }) },
        parseRecordsAnswer,
      );
    },

    getRecords(origin, token, spaceId, after) {
      return requestJson(
        `${origin}/spaces/${encodeURIComponent(spaceId)}/records?after=${after}`,
        { method: "GET", headers: headersFor(token, false) },
        parsePageAnswer,
      );
    },

    openEvents(origin, token, signal) {
      return fetch(`${origin}/events`, {
        method: "GET",
        headers: headersFor(token, false),
        signal,
      });
    },
  };
}

async function parsePageAnswer(json: unknown): Promise<ParsedPage | undefined> {
  if (!hasExactKeys(json, ["items", "entries", "latest"])) return undefined;
  const itemsRaw: unknown = Reflect.get(json, "items");
  const entriesRaw: unknown = Reflect.get(json, "entries");
  const latest: unknown = Reflect.get(json, "latest");
  if (
    !Array.isArray(itemsRaw) ||
    !Array.isArray(entriesRaw) ||
    typeof latest !== "number" ||
    !Number.isSafeInteger(latest) ||
    latest < 0
  ) {
    return undefined;
  }

  const items: PageItem[] = [];
  for (const raw of itemsRaw) {
    const item = parsePageItem(raw);
    if (!item) return undefined;
    items.push(item);
  }

  const entries: NumberedMembershipEntry[] = [];
  for (const raw of entriesRaw) {
    const entry = await parseNumberedEntry(raw);
    if (!entry) return undefined;
    entries.push(entry);
  }

  return { items, entries, latest };
}

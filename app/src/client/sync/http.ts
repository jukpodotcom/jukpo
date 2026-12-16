// Typed HTTP boundary for Space sync routes: protocol headers, auth, strict JSON parsing, and raw Attachment bodies.
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  decodeBase64,
  encodeBase64,
  hasExactKeys,
  isKeyNumber,
  isUuid,
  parseEraseAnswer,
  parseMembershipAnswer,
  parsePeopleAnswer,
  parsePersonalAnswer,
  parseRecordsAnswer,
  parseRefusal,
  parseSpacesAnswer,
  type EraseAnswer,
  type MembershipAnswer,
  type PeopleAnswer,
  type PersonalAnswer,
  type RecordsAnswer,
  type RefusalCode,
  type SpacesAnswer,
} from "@jukpo/core";
import { ATTACHMENT_HEADERS, ATTACHMENT_MAX_BYTES, type NumberedAttachment } from "@jukpo/core/attachment";
import { parseNumberedEntry, type NumberedMembershipEntry, type WireMembershipEntry } from "@jukpo/core/membership";
import { parsePageItem, type PageItem, type SealedRecord, type WireRecord } from "@jukpo/core/record";
import type { HttpClient } from "../ports";

export type SyncHttpResult<T> = { ok: true; data: T } | { ok: false; status: number; refusal?: RefusalCode };

export type ParsedPage = {
  items: PageItem[];
  entries: NumberedMembershipEntry[];
  latest: number;
};

export type SyncHttp = {
  listSpaces(origin: string, token: string): Promise<SyncHttpResult<SpacesAnswer>>;
  getPeople(origin: string, token: string): Promise<SyncHttpResult<PeopleAnswer>>;
  postMembership(
    origin: string,
    token: string,
    spaceId: string,
    entries: readonly WireMembershipEntry[],
  ): Promise<SyncHttpResult<MembershipAnswer>>;
  leaveSpace(origin: string, token: string, spaceId: string): Promise<SyncHttpResult<void>>;
  deleteSpace(origin: string, token: string, spaceId: string): Promise<SyncHttpResult<void>>;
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
  postErase(
    origin: string,
    token: string,
    spaceId: string,
    body: { read: number; tree: WireRecord; notes: readonly string[]; attachments: readonly string[] },
  ): Promise<SyncHttpResult<EraseAnswer>>;
  getRecords(origin: string, token: string, spaceId: string, after: number): Promise<SyncHttpResult<ParsedPage>>;
  /** Uploads a record sealed by `sealAttachment` (F1); its document is the Attachment ID. */
  putAttachment(
    origin: string,
    token: string,
    record: SealedRecord,
    signal?: AbortSignal,
  ): Promise<SyncHttpResult<{ number: number; at: number }>>;
  /** Downloads an Attachment's sealed body and signed header (F5), unverified. */
  getAttachment(
    origin: string,
    token: string,
    spaceId: string,
    attachmentId: string,
    signal?: AbortSignal,
  ): Promise<SyncHttpResult<NumberedAttachment>>;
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

  /** Sends a request the Server answers with no body (204) when it succeeds. */
  async function requestEmpty(url: string, init: RequestInit): Promise<SyncHttpResult<void>> {
    const res = await fetch(url, init);
    if (res.ok) return { ok: true, data: undefined };
    const json: unknown = await res.json().catch(() => undefined);
    const refusal = parseRefusal(json);
    return { ok: false, status: res.status, ...(refusal ? { refusal: refusal.error } : {}) };
  }

  const spaceUrl = (origin: string, spaceId: string): string => `${origin}/spaces/${encodeURIComponent(spaceId)}`;

  return {
    listSpaces(origin, token) {
      return requestJson(`${origin}/spaces`, { method: "GET", headers: headersFor(token, false) }, parseSpacesAnswer);
    },

    getPeople(origin, token) {
      return requestJson(`${origin}/people`, { method: "GET", headers: headersFor(token, false) }, parsePeopleAnswer);
    },

    postMembership(origin, token, spaceId, entries) {
      return requestJson(
        `${spaceUrl(origin, spaceId)}/membership`,
        { method: "POST", headers: headersFor(token, true), body: JSON.stringify({ entries }) },
        parseMembershipAnswer,
      );
    },

    leaveSpace(origin, token, spaceId) {
      return requestEmpty(`${spaceUrl(origin, spaceId)}/leave`, { method: "POST", headers: headersFor(token, false) });
    },

    deleteSpace(origin, token, spaceId) {
      return requestEmpty(spaceUrl(origin, spaceId), { method: "DELETE", headers: headersFor(token, false) });
    },

    putSpace(origin, token, spaceId, entry) {
      return requestEmpty(spaceUrl(origin, spaceId), {
        method: "PUT",
        headers: headersFor(token, true),
        body: JSON.stringify({ entry }),
      });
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

    postErase(origin, token, spaceId, body) {
      return requestJson(
        `${origin}/spaces/${encodeURIComponent(spaceId)}/erase`,
        { method: "POST", headers: headersFor(token, true), body: JSON.stringify(body) },
        parseEraseAnswer,
      );
    },

    getRecords(origin, token, spaceId, after) {
      return requestJson(
        `${origin}/spaces/${encodeURIComponent(spaceId)}/records?after=${after}`,
        { method: "GET", headers: headersFor(token, false) },
        parsePageAnswer,
      );
    },

    putAttachment(origin, token, record, signal) {
      return requestJson(
        `${origin}/spaces/${encodeURIComponent(record.space)}/attachments/${encodeURIComponent(record.document)}`,
        {
          method: "PUT",
          headers: {
            ...headersFor(token, false),
            "content-type": "application/octet-stream",
            [ATTACHMENT_HEADERS.recordId]: record.id,
            [ATTACHMENT_HEADERS.key]: String(record.key),
            [ATTACHMENT_HEADERS.read]: String(record.read),
            [ATTACHMENT_HEADERS.signature]: encodeBase64(record.signature),
          },
          body: Uint8Array.from(record.sealed),
          signal,
        },
        parseFiledAnswer,
      );
    },

    async getAttachment(origin, token, spaceId, attachmentId, signal) {
      const res = await fetch(
        `${origin}/spaces/${encodeURIComponent(spaceId)}/attachments/${encodeURIComponent(attachmentId)}`,
        { method: "GET", headers: headersFor(token, false), signal },
      );
      if (!res.ok) {
        const json: unknown = await res.json().catch(() => undefined);
        const refusal = parseRefusal(json);
        return { ok: false, status: res.status, ...(refusal ? { refusal: refusal.error } : {}) };
      }
      const sealed = await readAttachmentBody(res);
      if (sealed === undefined) return { ok: false, status: res.status };
      const record = parseAttachmentHeaders(res.headers, spaceId, attachmentId, sealed);
      return record ? { ok: true, data: record } : { ok: false, status: res.status };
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

function parseFiledAnswer(json: unknown): { number: number; at: number } | undefined {
  if (!hasExactKeys(json, ["number", "at"])) return undefined;
  const number: unknown = Reflect.get(json, "number");
  const at: unknown = Reflect.get(json, "at");
  if (!isCount(number) || number === 0 || !isCount(at)) return undefined;
  return { number, at };
}

function parseAttachmentHeaders(
  headers: Headers,
  space: string,
  document: string,
  sealed: Uint8Array,
): NumberedAttachment | undefined {
  const id = headers.get(ATTACHMENT_HEADERS.recordId);
  const author = headers.get(ATTACHMENT_HEADERS.author);
  const key = countOf(headers.get(ATTACHMENT_HEADERS.key));
  const read = countOf(headers.get(ATTACHMENT_HEADERS.read));
  const number = countOf(headers.get(ATTACHMENT_HEADERS.number));
  const at = countOf(headers.get(ATTACHMENT_HEADERS.at));
  const signatureRaw = headers.get(ATTACHMENT_HEADERS.signature);
  const signature = signatureRaw === null ? undefined : decodeBase64(signatureRaw);
  if (!isUuid(id) || !isUuid(author) || key === undefined || !isKeyNumber(key)) return undefined;
  if (read === undefined || number === undefined || number === 0 || at === undefined || signature === undefined) {
    return undefined;
  }
  return { space, kind: "attachment", document, id, key, author, read, number, at, sealed, signature };
}

function countOf(raw: string | null): number | undefined {
  if (raw === null || !/^\d{1,16}$/.test(raw)) return undefined;
  const value = Number(raw);
  return isCount(value) ? value : undefined;
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Reads at most `ATTACHMENT_MAX_BYTES`, so a Server sending more cannot make the App buffer it; undefined if over. */
async function readAttachmentBody(res: Response): Promise<Uint8Array | undefined> {
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > ATTACHMENT_MAX_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (res.body === null) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > ATTACHMENT_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
}

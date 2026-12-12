// Shared HTTP boundary: strict JSON body parsing, canonical base64 decoding, trusted-proxy IP extraction, and refusals.
import { isIPv4, isIPv6 } from "node:net";
import { decodeBase64, hasExactStrings, type Refusal, type RefusalCode } from "@jukpo/core";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

const refusals: Record<RefusalCode, { status: ContentfulStatusCode; message: string }> = {
  "protocol-missing": { status: 400, message: "Include the Jukpo-Protocol header." },
  "app-too-old": { status: 426, message: "This App is too old for this Server. Update the App." },
  "server-too-old": { status: 426, message: "This Server is too old for this App. Update the Server." },
  "bad-request": { status: 400, message: "That request is not valid for this Server." },
  "wrong-setup-code": { status: 403, message: "That setup code is not right." },
  "unknown-user": { status: 404, message: "This Server has no User by that username." },
  "wrong-password": { status: 401, message: "That password is not right." },
  "wrong-key": { status: 401, message: "That recovery key is not right." },
  disabled: { status: 403, message: "That User is disabled." },
  "too-many-tries": { status: 429, message: "Too many wrong tries. Wait, then try again." },
  "logged-out": { status: 401, message: "That session has ended. Log in again." },
  deleted: { status: 403, message: "An Admin deleted that User." },
  "not-admin": { status: 403, message: "Only an Admin can do that." },
  "unknown-invite": { status: 404, message: "This Server has no such Invite." },
  "closed-invite": { status: 410, message: "That Invite no longer works." },
  "username-unavailable": { status: 409, message: "Someone has that username, or it is held for someone deleted." },
};

const maxBytes = 1024;

export async function bodyOf<Field extends string>(
  c: Context,
  fields: readonly Field[],
): Promise<Record<Field, string> | undefined> {
  const json: unknown = await c.req.json().catch(() => undefined);
  return hasExactStrings(json, fields) ? json : undefined;
}

export function bytesOf(text: string): Uint8Array | undefined {
  const bytes = decodeBase64(text);
  if (bytes === undefined || bytes.length === 0 || bytes.length > maxBytes) return undefined;
  return bytes;
}

export function parseTrustedProxies(raw: string | undefined): ReadonlySet<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(",")) {
    const normalized = normalizeAddress(part.trim());
    if (normalized) set.add(normalized);
  }
  return set;
}

export function normalizeAddress(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.startsWith("::ffff:")) {
    const mapped = trimmed.slice("::ffff:".length);
    if (isIPv4(mapped)) return mapped;
  }
  return trimmed;
}

/** Extracts the client IP, honoring X-Forwarded-For right-to-left only when the socket peer is a trusted proxy. */
export function clientAddress(c: Context, trustedProxies: ReadonlySet<string>): string {
  const socketRaw = getConnInfo(c).remote.address ?? "";
  const socket = normalizeAddress(socketRaw);
  if (!socket || !trustedProxies.has(socket)) return socket;
  const forwarded = c.req.header("x-forwarded-for");
  if (!forwarded) return socket;
  const hops = forwarded
    .split(",")
    .map((part) => normalizeAddress(part))
    .filter((part) => isIPv4(part) || isIPv6(part));
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i];
    if (hop !== undefined && !trustedProxies.has(hop)) return hop;
  }
  return hops[0] ?? socket;
}

/** Normalizes an IP address to its rate-limit bucket (exact IPv4 or IPv6 /64 prefix). */
export function networkBucket(address: string): string {
  const normalized = normalizeAddress(address);
  if (!isIPv6(normalized)) return normalized;
  const expanded = expandIPv6(normalized);
  return expanded ? `${expanded.slice(0, 4).join(":")}::/64` : normalized;
}

export class Refused extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly retryAfter?: number,
  ) {
    super(code);
  }
}

export function refuse(c: Context, error: RefusalCode, retryAfter?: number): Response {
  const { status, message } = refusals[error];
  const answer: Refusal = { error, message, ...(retryAfter === undefined ? {} : { retryAfter }) };
  return c.json(answer, status);
}

function expandIPv6(address: string): string[] | undefined {
  const zoneIndex = address.indexOf("%");
  const clean = zoneIndex === -1 ? address : address.slice(0, zoneIndex);
  const parts = clean.split("::");
  if (parts.length > 2) return undefined;
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts[1] ? parts[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (parts.length === 1 && missing !== 0) return undefined;
  if (parts.length === 2 && missing < 1) return undefined;
  const groups = [...left, ...Array<string>(Math.max(0, missing)).fill("0"), ...right];
  if (groups.length !== 8) return undefined;
  return groups.map((group) => group.padStart(4, "0"));
}

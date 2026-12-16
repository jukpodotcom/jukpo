// Shared HTTP boundary: body parsing, base64 decoding, origin validation, trusted-proxy IP extraction, and refusals.
import { isIP, isIPv4 } from "node:net";
import { decodeBase64, type Refusal, type RefusalCode } from "@jukpo/core";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import ipaddr from "ipaddr.js";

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
  "not-a-member": { status: 403, message: "You are not a Member of that Space." },
  "read-only": { status: 403, message: "You cannot write to that Space." },
  "old-key": { status: 409, message: "That Space has a newer key. Sync and try again." },
  "too-large": { status: 413, message: "That attachment exceeds the 50 MB limit." },
  outdated: { status: 409, message: "This Space has newer changes. Sync and try again." },
  erased: { status: 410, message: "That Page was permanently erased." },
  "not-owner": { status: 403, message: "Only the Space's Owner can do that." },
  "own-user": { status: 403, message: "Admins cannot make that change to their own User." },
};

const maxBytes = 1024;

export async function bodyOf<T>(c: Context, parse: (json: unknown) => T | undefined): Promise<T | undefined> {
  const json: unknown = await c.req.json().catch(() => undefined);
  return parse(json);
}

export function bytesOf(text: string): Uint8Array | undefined {
  const bytes = decodeBase64(text);
  if (bytes === undefined || bytes.length === 0 || bytes.length > maxBytes) return undefined;
  return bytes;
}

/** Parses comma-separated trusted proxy IPs; throws RangeError if any non-empty entry is not a valid IP. */
export function parseTrustedProxies(raw: string | undefined): ReadonlySet<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const canonical = canonicalAddress(trimmed);
    if (canonical === undefined) throw new RangeError(`Invalid TRUSTED_PROXIES entry: ${trimmed}`);
    set.add(canonical);
  }
  return set;
}

/** Extracts the client IP, walking X-Forwarded-For right-to-left only when the peer is a trusted proxy. */
export function clientAddress(c: Context, trustedProxies: ReadonlySet<string>): string {
  const socketRaw = getConnInfo(c).remote.address ?? "";
  const socket = canonicalAddress(socketRaw) ?? "";
  if (!socket || !trustedProxies.has(socket)) return socket;
  const forwarded = c.req.header("x-forwarded-for");
  if (!forwarded) return socket;

  const entries = forwarded.split(",");
  let lastValid = socket;
  for (let i = entries.length - 1; i >= 0; i--) {
    const hop = canonicalAddress(entries[i] ?? "");
    if (hop === undefined) return lastValid;
    if (!trustedProxies.has(hop)) return hop;
    lastValid = hop;
  }
  return lastValid;
}

/** Normalizes an IP address to its rate-limit bucket (exact IPv4 or IPv6 /64 prefix). */
export function networkBucket(address: string): string {
  const canonical = canonicalAddress(address);
  if (canonical === undefined) return address.trim().toLowerCase();
  if (isIPv4(canonical)) return canonical;
  return `${canonical.split(":").slice(0, 4).join(":")}::/64`;
}

export function parseServerOrigin(address: string): { origin: string } | { refusal: string } {
  const url = URL.parse(address);
  if (url?.protocol !== "https:" && url?.protocol !== "http:") {
    return { refusal: `"${address}" is not an http or https address. Give the address Apps use to reach this Server.` };
  }
  return { origin: url.origin };
}

/** Thrown inside a transaction to roll it back and answer with `code`. */
export class Refused extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode) {
    super(code);
    this.code = code;
  }
}

export function refuse(c: Context, error: RefusalCode, retryAfter?: number): Response {
  const { status, message } = refusals[error];
  const answer: Refusal = { error, message, ...(retryAfter === undefined ? {} : { retryAfter }) };
  return c.json(answer, status);
}

export function refuseInternal(c: Context): Response {
  return c.json({ error: "internal", message: "Internal server error." }, 500);
}

export function refuseNotFound(c: Context): Response {
  return c.json({ error: "not-found", message: "Not found." }, 404);
}

/** Returns canonical dotted-quad IPv4 (including unwrapped IPv4-mapped IPv6) or 8-group zero-padded IPv6. */
function canonicalAddress(raw: string): string | undefined {
  const trimmed = raw.trim().toLowerCase();
  if (isIP(trimmed) === 0) return undefined;
  const zoneIndex = trimmed.indexOf("%");
  const clean = zoneIndex === -1 ? trimmed : trimmed.slice(0, zoneIndex);
  const parsed = ipaddr.parse(clean);
  if (parsed instanceof ipaddr.IPv4) return parsed.toString();
  if (parsed.isIPv4MappedAddress()) return parsed.toIPv4Address().toString();
  return parsed.parts.map((group) => group.toString(16).padStart(4, "0")).join(":");
}

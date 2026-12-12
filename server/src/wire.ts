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

/** Returns canonical dotted-quad IPv4 (including unwrapped IPv4-mapped IPv6) or 8-group zero-padded IPv6. */
function canonicalAddress(raw: string): string | undefined {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (isIPv4(trimmed)) return trimmed;
  const zoneIndex = trimmed.indexOf("%");
  const clean = zoneIndex === -1 ? trimmed : trimmed.slice(0, zoneIndex);
  if (!isIPv6(clean)) return undefined;

  const groups = parseIPv6Groups(clean);
  if (groups === undefined) return undefined;

  // Unwrap IPv4-mapped IPv6 (0:0:0:0:0:ffff:xxxx:xxxx) to dotted-quad IPv4.
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const high = groups[6] ?? 0;
    const low = groups[7] ?? 0;
    return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
  }

  return groups.map((group) => group.toString(16).padStart(4, "0")).join(":");
}

function parseIPv6Groups(address: string): number[] | undefined {
  const halves = address.split("::");
  if (halves.length > 2) return undefined;
  const left = parseHalf(halves[0] ?? "");
  const right = halves.length === 2 ? parseHalf(halves[1] ?? "") : [];
  if (left === undefined || right === undefined) return undefined;
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 && missing !== 0) return undefined;
  if (halves.length === 2 && missing < 1) return undefined;
  return [...left, ...Array<number>(Math.max(0, missing)).fill(0), ...right];
}

function parseHalf(half: string): number[] | undefined {
  if (half === "") return [];
  const parts = half.split(":");
  const groups: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? "";
    if (i === parts.length - 1 && part.includes(".") && isIPv4(part)) {
      const octets = part.split(".").map(Number);
      const a = octets[0] ?? 0;
      const b = octets[1] ?? 0;
      const c = octets[2] ?? 0;
      const d = octets[3] ?? 0;
      groups.push((a << 8) | b, (c << 8) | d);
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/.test(part)) return undefined;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

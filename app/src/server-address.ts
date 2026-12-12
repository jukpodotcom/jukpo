// Server address and invite link parsing with HTTPS enforcement (S3).
import { isInviteToken } from "@jukpo/core";

export type Parsed<T> = ({ ok: true } & T) | { ok: false; problem: string };

/** Parses a user-entered Server address; bare hosts default to https://. */
export function parseServerAddress(text: string): Parsed<{ origin: string }> {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, problem: "Enter your server's address." };
  const url = toUrl(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  if (url === undefined) {
    return { ok: false, problem: "That doesn't look like an address. Try something like https://notes.example.com." };
  }
  if (!isAllowedServerUrl(url)) {
    return { ok: false, problem: "Use an https:// address, so nobody between you and your server can read it." };
  }
  return { ok: true, origin: url.origin };
}

/** Parses an Invite link such as https://notes.example.com/invite/<token> into its Server origin and token. */
export function parseInviteLink(text: string): Parsed<{ origin: string; token: string }> {
  const url = toUrl(text.trim());
  const match = url?.pathname.match(/^\/invite\/([^/]+)\/?$/);
  const token = match?.[1];
  if (url === undefined || token === undefined || !isInviteToken(token)) {
    return { ok: false, problem: "That isn't an invite link. They look like https://notes.example.com/invite/…" };
  }
  if (!isAllowedServerUrl(url)) {
    return { ok: false, problem: "Invite links start with https://. Ask for a new one." };
  }
  return { ok: true, origin: url.origin, token };
}

export type ServerOrInvite =
  | { kind: "server"; origin: string }
  | { kind: "invite"; origin: string; token: string }
  | { kind: "invalid"; problem: string };

/** Parses a user-entered Server address or Invite link into a discriminated union. */
export function parseServerOrInvite(text: string): ServerOrInvite {
  const invite = parseInviteLink(text);
  if (invite.ok) return { kind: "invite", origin: invite.origin, token: invite.token };
  if (looksLikeInviteUrl(text)) return { kind: "invalid", problem: invite.problem };
  const server = parseServerAddress(text);
  return server.ok ? { kind: "server", origin: server.origin } : { kind: "invalid", problem: server.problem };
}

/** Formats a shareable Invite link for a normalized Server origin and Invite token. */
export function formatInviteLink(origin: string, token: string): string {
  return `${origin}/invite/${token}`;
}

/** Returns whether `text` is a normalized Server origin allowed by S3. */
export function isServerOrigin(text: string): boolean {
  const url = toUrl(text);
  return url !== undefined && url.origin === text && isAllowedServerUrl(url);
}

function looksLikeInviteUrl(raw: string): boolean {
  const trimmed = raw.trim();
  const url = toUrl(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  return url !== undefined && (url.pathname === "/invite" || url.pathname.startsWith("/invite/"));
}

function toUrl(text: string): URL | undefined {
  try {
    return new URL(text);
  } catch {
    return undefined;
  }
}

function isAllowedServerUrl(url: URL): boolean {
  if (url.protocol === "https:") return true;
  if (url.protocol !== "http:") return false;
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

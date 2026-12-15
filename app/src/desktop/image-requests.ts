// Holds the Desktop window to the App's web image policy at the network layer, where markup and redirects cannot get
// around it: every image request, and every redirect hop of one, goes only to a public `https:` address.
import type { WebRequestFilter } from "electron";
import { publicImageUrl } from "../external-image-url";

type Verdict = (response: { cancel: boolean }) => void;

/** The parts of an Electron session's `webRequest` the guard listens on. */
export type ImageRequestHooks = {
  onBeforeRequest(filter: WebRequestFilter, listener: (details: { url: string }, callback: Verdict) => void): void;
  onHeadersReceived(
    filter: WebRequestFilter,
    listener: (
      details: { url: string; statusCode: number; responseHeaders?: Record<string, string[]> },
      callback: Verdict,
    ) => void,
  ): void;
};

const imageRequests: WebRequestFilter = { urls: ["http://*/*", "https://*/*"], types: ["image"] };

/**
 * Cancels every image request in `hooks`' session, and every redirect, that leads anywhere but a public `https:`
 * address or `pageUrl`'s own origin, which is the dev server while developing and never matches a packaged page.
 */
export function guardImageRequests(hooks: ImageRequestHooks, pageUrl: string): void {
  const page = new URL(pageUrl);
  // Packaged pages load from `file:`, whose WHATWG origin is `"null"` —
  // never match opaque origins like `data:` or `jukpo-file:`.
  const pageOrigin = page.protocol === "http:" || page.protocol === "https:" ? page.origin : undefined;
  const allowed = (url: string) =>
    URL.canParse(url) &&
    ((pageOrigin !== undefined && new URL(url).origin === pageOrigin) || publicImageUrl(url) !== undefined);

  // Chromium asks again before following each redirect; the Location check below refuses one before it is followed.
  hooks.onBeforeRequest(imageRequests, (details, callback) => callback({ cancel: !allowed(details.url) }));
  hooks.onHeadersReceived(imageRequests, (details, callback) => {
    const location = redirectTarget(details);
    callback({ cancel: location !== undefined && !allowed(location) });
  });
}

function redirectTarget(details: {
  url: string;
  statusCode: number;
  responseHeaders?: Record<string, string[]>;
}): string | undefined {
  if (details.statusCode < 300 || details.statusCode >= 400) return undefined;
  const header = Object.entries(details.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === "location");
  const location = header?.[1][0];
  return location === undefined || !URL.canParse(location, details.url)
    ? undefined
    : new URL(location, details.url).href;
}

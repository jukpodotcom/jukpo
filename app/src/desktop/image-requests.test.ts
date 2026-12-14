import type { WebRequestFilter } from "electron";
import { describe, expect, it } from "vitest";
import { guardImageRequests, type ImageRequestHooks } from "./image-requests";

type BeforeRequest = Parameters<ImageRequestHooks["onBeforeRequest"]>[1];
type HeadersReceived = Parameters<ImageRequestHooks["onHeadersReceived"]>[1];

// Stands in for a session's `webRequest`, answering each request as Electron would ask the guard about it.
function guarded(pageUrl: string) {
  const filters: WebRequestFilter[] = [];
  let beforeRequest: BeforeRequest = () => {};
  let headersReceived: HeadersReceived = () => {};
  const hooks: ImageRequestHooks = {
    onBeforeRequest: (filter, listener) => {
      filters.push(filter);
      beforeRequest = listener;
    },
    onHeadersReceived: (filter, listener) => {
      filters.push(filter);
      headersReceived = listener;
    },
  };
  guardImageRequests(hooks, pageUrl);
  const verdict = (ask: (callback: (response: { cancel: boolean }) => void) => void) => {
    let cancel: boolean | undefined;
    ask((response) => (cancel = response.cancel));
    return cancel;
  };
  return {
    filters,
    refuses: (url: string) => verdict((callback) => beforeRequest({ url }, callback)),
    refusesRedirect: (url: string, location: string, statusCode = 302) =>
      verdict((callback) => headersReceived({ url, statusCode, responseHeaders: { Location: [location] } }, callback)),
  };
}

const packaged = "file:///opt/jukpo/resources/app/out/renderer/index.html";

describe("guardImageRequests", () => {
  it("listens only to image requests over http and https", () => {
    const { filters } = guarded(packaged);
    expect(filters).toEqual([
      { urls: ["http://*/*", "https://*/*"], types: ["image"] },
      { urls: ["http://*/*", "https://*/*"], types: ["image"] },
    ]);
  });

  it("lets an image load from a public https address", () => {
    const { refuses } = guarded(packaged);
    expect(refuses("https://pictures.example.com/cat.png")).toBe(false);
    expect(refuses("https://93.184.215.14/cat.png")).toBe(false);
  });

  it.each([
    "http://pictures.example.com/cat.png",
    "https://localhost/cat.png",
    "https://127.0.0.1/cat.png",
    "https://192.168.1.1/cat.png",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/cat.png",
    "https://router/cat.png",
    "https://nas.local/cat.png",
  ])("refuses an image from %j", (url) => {
    expect(guarded(packaged).refuses(url)).toBe(true);
  });

  it.each([
    "http://pictures.example.com/cat.png",
    "http://127.0.0.1:8080/admin",
    "https://10.0.0.1/cat.png",
    "file:///etc/passwd",
    "data:image/svg+xml,<svg/>",
    "jukpo-file://attachment/space-1/att-1",
  ])("refuses a public image's redirect to %j, and the redirected request itself", (location) => {
    const { refuses, refusesRedirect } = guarded(packaged);
    expect(refusesRedirect("https://pictures.example.com/cat.png", location)).toBe(true);
    expect(refuses(location)).toBe(true);
  });

  it("follows a public image's redirect to another public https address, or a relative one", () => {
    const { refusesRedirect } = guarded(packaged);
    expect(refusesRedirect("https://pictures.example.com/cat.png", "https://cdn.example.net/cat.png", 301)).toBe(false);
    expect(refusesRedirect("https://pictures.example.com/cat.png", "/cats/1.png", 307)).toBe(false);
  });

  it("refuses a relative redirect that keeps a refused origin, and ignores a response that is not a redirect", () => {
    const { refusesRedirect } = guarded(packaged);
    expect(refusesRedirect("http://pictures.example.com/cat.png", "/cats/1.png")).toBe(true);
    expect(refusesRedirect("https://pictures.example.com/cat.png", "http://example.com/", 200)).toBe(false);
  });

  it("lets the dev server's own images load while developing", () => {
    const { refuses } = guarded("http://localhost:5173/");
    expect(refuses("http://localhost:5173/icons/note.svg")).toBe(false);
    expect(refuses("http://localhost:6000/secret.png")).toBe(true);
  });
});

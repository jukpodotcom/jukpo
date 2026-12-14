// Decides which web addresses the App may fetch an image from: only `https:` on the public internet, never this Device
// or its local network. The Note editor judges links by it and the Desktop shell judges every image request and
// redirect by it, so a Note another Device wrote can never make this Device fetch from itself or over plain `http:`.

const localNames = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];

// The URL parser has already turned every spelling of an IPv4 address, such as 2130706433, into dotted form.
function isPrivateIPv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (match === null) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

// Unspecified, loopback, link-local (fe80::/10), unique-local (fc00::/7), and IPv4-mapped addresses.
function isPrivateIPv6(address: string): boolean {
  return (
    address === "::" ||
    address === "::1" ||
    /^fe[89ab]/.test(address) ||
    /^f[cd]/.test(address) ||
    address.startsWith("::ffff:")
  );
}

// A name with no dot, such as "router", is looked up on the local network rather than the internet.
function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) return isPrivateIPv6(host.slice(1, -1));
  return !host.includes(".") || localNames.some((suffix) => host.endsWith(suffix)) || isPrivateIPv4(host);
}

/** `text` as an `https:` address on the public internet, or undefined for anything else, including surrounding words. */
export function publicImageUrl(text: string): URL | undefined {
  const trimmed = text.trim();
  if (/\s/.test(trimmed) || !URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  return url.protocol === "https:" && !isLocalHost(url.hostname) ? url : undefined;
}

// Which links a Note may show as an image: only a single `https:` address on the public internet. The rest of the App
// deals only in the address to show, never in a page-local, file, or script URL, and a Note another Device wrote cannot
// make this Device fetch from itself or its local network.

const imageFile = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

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

// One public web address and nothing else, as typed or pasted.
function webLink(text: string): URL | undefined {
  const trimmed = text.trim();
  if (/\s/.test(trimmed) || !URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  return url.protocol === "https:" && !isLocalHost(url.hostname) ? url : undefined;
}

/** The address of a web image, from any public `https:` link; undefined for anything else. */
export function parseImageLink(text: string): string | undefined {
  return webLink(text)?.href;
}

/** Like `parseImageLink`, but only for a link whose name ends like an image file's, such as photo.jpg. */
export function parseImageFileLink(text: string): string | undefined {
  const url = webLink(text);
  return url && imageFile.test(url.pathname) ? url.href : undefined;
}

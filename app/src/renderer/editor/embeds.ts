// Which links a Note may show as an image: only a single http or https address, so the rest of the App deals only in
// the address to show and never in a page-local, file, or script URL.

const imageFile = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

// One web address and nothing else, as typed or pasted.
function webLink(text: string): URL | undefined {
  const trimmed = text.trim();
  if (/\s/.test(trimmed) || !URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
}

/** The address of a web image, from any http or https link; undefined for anything else. */
export function parseImageLink(text: string): string | undefined {
  return webLink(text)?.href;
}

/** Like `parseImageLink`, but only for a link whose name ends like an image file's, such as photo.jpg. */
export function parseImageFileLink(text: string): string | undefined {
  const url = webLink(text);
  return url && imageFile.test(url.pathname) ? url.href : undefined;
}

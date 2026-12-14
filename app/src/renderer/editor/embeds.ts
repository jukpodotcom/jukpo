// Which links a Note may show as an image: only a single public `https:` address, as `publicImageUrl` judges it. The
// rest of the App deals only in the address to show, never in a page-local, file, or script URL.
import { publicImageUrl } from "../../external-image-url";

const imageFile = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

/** The address of a web image, from any public `https:` link; undefined for anything else. */
export function parseImageLink(text: string): string | undefined {
  return publicImageUrl(text)?.href;
}

/** Like `parseImageLink`, but only for a link whose name ends like an image file's, such as photo.jpg. */
export function parseImageFileLink(text: string): string | undefined {
  const url = publicImageUrl(text);
  return url && imageFile.test(url.pathname) ? url.href : undefined;
}

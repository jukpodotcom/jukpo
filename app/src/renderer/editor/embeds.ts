// What a link a person gives can show in a Note: a YouTube or Vimeo player, a video file, or an image. It knows each
// site's link shapes, so the rest of the App deals only in the address to show.

/** A video a Note can play: a site's player to frame, or a file for the page's own player. */
export type Video = { kind: "youtube" | "vimeo"; embed: string } | { kind: "file"; src: string };

// Chromium plays these itself; most .mov files hold codecs it can't.
const videoFile = /\.(mp4|m4v|webm|ogg|ogv)$/i;
const imageFile = /\.(png|jpe?g|gif|webp|avif|svg)$/i;

// One web address and nothing else, as typed or pasted.
function webLink(text: string): URL | undefined {
  const trimmed = text.trim();
  if (/\s/.test(trimmed) || !URL.canParse(trimmed)) return undefined;
  const url = new URL(trimmed);
  return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
}

/** The video a link shows, or undefined if it isn't a YouTube or Vimeo video or a link to a video file. */
export function parseVideoLink(text: string): Video | undefined {
  const url = webLink(text);
  if (url === undefined) return undefined;
  const host = url.hostname.replace(/^(www|m)\./, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    const id = host === "youtu.be" ? path[0] : path[0] === "watch" ? url.searchParams.get("v") : path[1];
    const shaped = host === "youtu.be" || path[0] === "watch" || ["shorts", "embed", "live"].includes(path[0] ?? "");
    if (!shaped || !id || !/^[\w-]{11}$/.test(id)) return undefined;
    const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
    const start = seconds(url.searchParams.get("t") ?? url.searchParams.get("start"));
    if (start) embed.searchParams.set("start", String(start));
    return { kind: "youtube", embed: embed.href };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const [id, hash] = host === "vimeo.com" ? path : path[0] === "video" ? path.slice(1) : [];
    if (!id || !/^\d+$/.test(id)) return undefined;
    const embed = new URL(`https://player.vimeo.com/video/${id}`);
    // An unlisted video's link carries a key the player needs.
    const key = hash ?? url.searchParams.get("h");
    if (key && /^\w+$/.test(key)) embed.searchParams.set("h", key);
    return { kind: "vimeo", embed: embed.href };
  }
  return videoFile.test(url.pathname) ? { kind: "file", src: url.href } : undefined;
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

// YouTube writes a start time as plain seconds, "90s", or "1h2m3s".
function seconds(time: string | null): number | undefined {
  const parts = time?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!parts) return undefined;
  const [, hours = "0", minutes = "0", rest = "0"] = parts;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(rest);
}

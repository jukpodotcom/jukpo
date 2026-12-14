import { describe, expect, it } from "vitest";
import { parseImageFileLink, parseImageLink, parseVideoLink } from "./embeds";

const youtube = (query = "") => ({
  kind: "youtube",
  embed: `https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ${query}`,
});

describe("parseVideoLink", () => {
  it.each([
    "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
    "https://youtube.com/watch?v=aqz-KE-bpKQ&list=PL123",
    "https://m.youtube.com/watch?v=aqz-KE-bpKQ",
    "https://youtu.be/aqz-KE-bpKQ?si=abc",
    "https://www.youtube.com/shorts/aqz-KE-bpKQ",
    "https://www.youtube.com/live/aqz-KE-bpKQ?feature=share",
    "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
    "  http://www.youtube.com/watch?v=aqz-KE-bpKQ  ",
  ])("plays %s with YouTube's private player", (link) => {
    expect(parseVideoLink(link)).toEqual(youtube());
  });

  it.each([
    ["https://youtu.be/aqz-KE-bpKQ?t=90", "?start=90"],
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=1m30s", "?start=90"],
    ["https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=1h0m5s", "?start=3605"],
    ["https://www.youtube.com/embed/aqz-KE-bpKQ?start=42", "?start=42"],
    ["https://youtu.be/aqz-KE-bpKQ?t=soon", ""],
  ])("starts %s where its link says", (link, query) => {
    expect(parseVideoLink(link)).toEqual(youtube(query));
  });

  it.each([
    ["https://vimeo.com/76979871", "https://player.vimeo.com/video/76979871"],
    ["https://www.vimeo.com/76979871", "https://player.vimeo.com/video/76979871"],
    ["https://player.vimeo.com/video/76979871", "https://player.vimeo.com/video/76979871"],
    ["https://player.vimeo.com/video/76979871?h=0a1b2c3d4e", "https://player.vimeo.com/video/76979871?h=0a1b2c3d4e"],
    ["https://vimeo.com/76979871/0a1b2c3d4e", "https://player.vimeo.com/video/76979871?h=0a1b2c3d4e"],
  ])("plays %s with Vimeo's player", (link, embed) => {
    expect(parseVideoLink(link)).toEqual({ kind: "vimeo", embed });
  });

  it.each(["https://example.com/clips/holiday.mp4", "http://127.0.0.1:8080/a.WEBM?x=1", "https://x.org/v.ogv"])(
    "plays the video file at %s itself",
    (link) => {
      expect(parseVideoLink(link)).toEqual({ kind: "file", src: new URL(link.trim()).href });
    },
  );

  it.each([
    "",
    "not a link",
    "youtube.com/watch?v=aqz-KE-bpKQ",
    "javascript:alert(1)//.mp4",
    "file:///home/alex/holiday.mp4",
    "ftp://example.com/holiday.mp4",
    "https://www.youtube.com/watch?v=short",
    "https://www.youtube.com/@blender",
    "https://www.youtube.com/watch?v=aqz-KE-bpKQ and more",
    "https://vimeo.com/channels/staffpicks",
    "https://example.com/holiday.mov",
    "https://example.com/holiday.mp4.html",
  ])("plays nothing for %j", (link) => {
    expect(parseVideoLink(link)).toBeUndefined();
  });
});

describe("parseImageLink", () => {
  it("takes any web link, with or without an image's ending", () => {
    expect(parseImageLink(" https://example.com/photo ")).toBe("https://example.com/photo");
    expect(parseImageLink("http://127.0.0.1:9/cat.png")).toBe("http://127.0.0.1:9/cat.png");
  });

  it.each(["", "cat.png", "javascript:alert(1)", "file:///tmp/cat.png", "data:image/png;base64,AAAA"])(
    "refuses %j",
    (link) => {
      expect(parseImageLink(link)).toBeUndefined();
    },
  );
});

describe("parseImageFileLink", () => {
  it("takes only a web link to an image file", () => {
    expect(parseImageFileLink("https://example.com/a/Photo.JPG?size=large")).toBe(
      "https://example.com/a/Photo.JPG?size=large",
    );
    expect(parseImageFileLink("https://example.com/photo")).toBeUndefined();
    expect(parseImageFileLink("https://example.com/notes.png.html")).toBeUndefined();
    expect(parseImageFileLink("file:///tmp/cat.png")).toBeUndefined();
  });
});

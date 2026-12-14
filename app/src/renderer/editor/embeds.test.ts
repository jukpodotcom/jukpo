import { describe, expect, it } from "vitest";
import { parseImageFileLink, parseImageLink } from "./embeds";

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

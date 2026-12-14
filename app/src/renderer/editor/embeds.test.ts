import { describe, expect, it } from "vitest";
import { parseImageFileLink, parseImageLink } from "./embeds";

describe("parseImageLink", () => {
  it("takes any public https link, with or without an image's ending", () => {
    expect(parseImageLink(" https://example.com/photo ")).toBe("https://example.com/photo");
    expect(parseImageLink("https://93.184.215.14/cat.png")).toBe("https://93.184.215.14/cat.png");
    expect(parseImageLink("https://[2606:4700::1111]/cat.png")).toBe("https://[2606:4700::1111]/cat.png");
  });

  it.each(["", "cat.png", "javascript:alert(1)", "file:///tmp/cat.png", "data:image/png;base64,AAAA"])(
    "refuses %j",
    (link) => {
      expect(parseImageLink(link)).toBeUndefined();
    },
  );

  it("refuses a plain http link, which anyone on the network could read or change", () => {
    expect(parseImageLink("http://example.com/cat.png")).toBeUndefined();
  });

  it.each([
    "https://localhost/cat.png",
    "https://LOCALHOST./cat.png",
    "https://printer.localhost/cat.png",
    "https://nas.local/cat.png",
    "https://router/cat.png",
    "https://127.0.0.1:9/cat.png",
    "https://2130706433/cat.png",
    "https://0.0.0.0/cat.png",
    "https://10.1.2.3/cat.png",
    "https://172.16.0.1/cat.png",
    "https://172.31.255.255/cat.png",
    "https://192.168.1.1/cat.png",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/cat.png",
    "https://[::1]/cat.png",
    "https://[::]/cat.png",
    "https://[fe80::1]/cat.png",
    "https://[fc00::1]/cat.png",
    "https://[fd12:3456::1]/cat.png",
    "https://[::ffff:127.0.0.1]/cat.png",
  ])("refuses %j, which points at this Device or its local network", (link) => {
    expect(parseImageLink(link)).toBeUndefined();
    expect(parseImageFileLink(link)).toBeUndefined();
  });

  it("takes a public address beside the private ranges", () => {
    expect(parseImageLink("https://172.32.0.1/cat.png")).toBe("https://172.32.0.1/cat.png");
    expect(parseImageLink("https://192.169.0.1/cat.png")).toBe("https://192.169.0.1/cat.png");
  });
});

describe("parseImageFileLink", () => {
  it("takes only a web link to an image file", () => {
    expect(parseImageFileLink("https://example.com/a/Photo.JPG?size=large")).toBe(
      "https://example.com/a/Photo.JPG?size=large",
    );
    expect(parseImageFileLink("https://example.com/photo")).toBeUndefined();
    expect(parseImageFileLink("https://example.com/notes.png.html")).toBeUndefined();
    expect(parseImageFileLink("file:///tmp/cat.png")).toBeUndefined();
    expect(parseImageFileLink("http://example.com/cat.png")).toBeUndefined();
  });
});

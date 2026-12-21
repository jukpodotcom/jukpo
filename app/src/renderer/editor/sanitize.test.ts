// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sanitizePastedHtml } from "./sanitize";

describe("sanitizePastedHtml", () => {
  it("keeps ordinary formatting", () => {
    expect(sanitizePastedHtml('<p><strong>Bold</strong> and <a href="https://example.com">a link</a></p>')).toBe(
      '<p><strong>Bold</strong> and <a href="https://example.com">a link</a></p>',
    );
  });

  it.each([
    '<iframe src="https://www.youtube.com/embed/x"></iframe>',
    '<object data="https://example.com/x.swf"></object>',
    '<embed src="https://example.com/x.swf">',
    '<audio controls autoplay src="https://example.com/track.mp3"></audio>',
    '<video controls autoplay><source src="https://example.com/clip.mp4" type="video/mp4"></video>',
    '<video src="jukpo-file://attachment/a/b" poster="https://example.com/p.png"></video>',
    "<script>alert(1)</script>",
    "<style>body { display: none }</style>",
    '<form action="https://example.com"><input name="password"></form>',
    '<svg><circle r="5"></circle></svg>',
    "<math><mi>x</mi></math>",
  ])("drops %s entirely", (html) => {
    expect(sanitizePastedHtml(`<p>before</p>${html}<p>after</p>`)).toBe("<p>before</p><p>after</p>");
  });

  it("drops event handlers, script links, and inline styles", () => {
    const cleaned = sanitizePastedHtml(
      '<p style="color: red" onclick="alert(1)">Hi <a href="javascript:alert(1)">there</a>' +
        '<img src="https://example.com/a.png" onerror="alert(1)"></p>',
    );
    expect(cleaned).toBe('<p>Hi <a>there</a><img src="https://example.com/a.png"></p>');
  });

  it("drops a player's stray sources and captions outside any player", () => {
    expect(
      sanitizePastedHtml('<p>a<source src="https://example.com/x.mp3"><track src="https://example.com/x.vtt">b</p>'),
    ).toBe("<p>ab</p>");
  });

  it("keeps an image's width and height but not its styles", () => {
    expect(
      sanitizePastedHtml('<img src="https://example.com/a.png" width="300" height="200" style="width: 9px">'),
    ).toBe('<img src="https://example.com/a.png" width="300" height="200">');
  });

  it("keeps a Table's column widths but not its styles", () => {
    expect(
      sanitizePastedHtml(
        '<table><tbody><tr><td colwidth="180" style="width: 180px"><p>Day</p></td></tr></tbody></table>',
      ),
    ).toBe('<table><tbody><tr><td colwidth="180"><p>Day</p></td></tr></tbody></table>');
  });
});

// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sanitizeSvg } from "./svg";

const wrap = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${inner}</svg>`;

describe("the gate for Mermaid's SVG", () => {
  it("keeps a plain picture, with its style and its own arrowheads", () => {
    const out = sanitizeSvg(
      wrap(
        "<style>#diagram-1 .node{fill:#fff;stroke:url(#grad)}</style><defs>" +
          '<marker id="m"><path d="M0 0"/></marker></defs><g class="node">' +
          '<rect width="4" height="4" marker-end="url(#m)"/><text>Hi</text></g>',
      ),
    );
    expect(out).toContain("<rect");
    expect(out).toContain("<text>Hi</text>");
    expect(out).toContain("<style>");
    expect(out).toContain("marker-end");
  });
  it("takes out scripts, handlers, foreignObject, images, links, animation and use", () => {
    const out = sanitizeSvg(
      wrap(
        "<script>window.x=1</script>" +
          '<rect onclick="x()" onload="y()" width="1" height="1"/><foreignObject>' +
          '<div xmlns="http://www.w3.org/1999/xhtml"><img src=x onerror=z()></div>' +
          '</foreignObject><image href="https://evil.example/a.png"/>' +
          '<a href="javascript:alert(1)"><text>l</text></a>' +
          '<animate attributeName="x" to="1"/><set attributeName="href" to="javascript:1"/>' +
          '<use href="https://evil.example/a.svg#b"/>',
      ),
    );
    expect(out).not.toMatch(
      /script|onclick|onload|foreignObject|<image|<a[ >]|javascript|<animate|<set|<use|evil\.example/i,
    );
    expect(out).toContain("<rect");
  });
  it("takes out CSS that could fetch or run, and an href that leaves the picture", () => {
    expect(
      sanitizeSvg(wrap("<style>@import url(https://evil.example/a.css); .a{fill:red}</style><rect/>")),
    ).not.toMatch(/evil|@import|<style/);
    expect(sanitizeSvg(wrap("<style>.a{background:url(https://evil.example/a.png)}</style><rect/>"))).not.toMatch(
      /evil|<style/,
    );
    expect(sanitizeSvg(wrap('<rect style="fill:url(https://evil.example)" width="1" height="1"/>'))).not.toContain(
      "evil",
    );
  });
  it("takes out url() in any attribute, CSS escapes, image-set, and styles that reach outside the diagram", () => {
    expect(
      sanitizeSvg(
        wrap(
          '<rect fill="url(https://evil.example/a.svg#x)" filter="url(//evil.example/f)" ' +
            'mask="url(http://evil.example)" width="1" height="1"/>',
        ),
      ),
    ).not.toMatch(/evil/);
    expect(
      sanitizeSvg(wrap("<style>#diagram-1 .a{background:\\75rl(https://evil.example)}</style><rect/>")),
    ).not.toContain("<style");
    expect(sanitizeSvg(wrap("<style>#diagram-1 .a{background:image-set('x' 1x)}</style><rect/>"))).not.toContain(
      "<style",
    );
    expect(sanitizeSvg(wrap("<style>*{display:none}</style><rect/>"))).not.toContain("<style");
    expect(sanitizeSvg(wrap("<style>#diagram-1 .a{fill:red} body{display:none}</style><rect/>"))).not.toContain(
      "<style",
    );
    expect(
      sanitizeSvg(wrap("<style>#diagram-12 .a,#diagram-12 .b{fill:red}@keyframes k{0%{opacity:0}}</style><rect/>")),
    ).toContain("<style");
  });
  it("gives nothing for what is not an SVG", () => {
    expect(sanitizeSvg("<div>hi</div>")).toBe("");
    expect(sanitizeSvg("")).toBe("");
  });
});

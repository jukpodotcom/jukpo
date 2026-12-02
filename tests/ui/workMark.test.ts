import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Shimmer, WorkMark } from "../../src/ui/components/WorkMark";

describe("the work mark", () => {
  it("is nine cells, hidden from assistive tech: the caller's words carry the meaning", () => {
    const html = renderToStaticMarkup(createElement(WorkMark));
    expect(html).toMatch(/^<span aria-hidden="true" data-testid="work-mark"/);
    expect(html.match(/<span style="animation-delay:\d+ms"><\/span>/g)).toHaveLength(9);
  });
  it("lights its cells as a chevron driving right", () => {
    const delays = [...renderToStaticMarkup(createElement(WorkMark)).matchAll(/animation-delay:(\d+)ms/g)].map((m) =>
      Number(m[1]),
    );
    expect(delays).toEqual([90, 180, 270, 0, 90, 180, 90, 180, 270]);
  });
  it("Shimmer renders its text, readable as it is", () => {
    expect(renderToStaticMarkup(createElement(Shimmer, null, "Writing the lesson…"))).toBe(
      '<span class="shimmer">Writing the lesson…</span>',
    );
  });
});

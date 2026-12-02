/**
 * Model-written text drawn richly: a lesson written by the fake model with a table, maths and a
 * Mermaid flowchart is shown as such; a diagram that cannot be drawn shows its source and the card
 * goes on; nothing a model writes (HTML, links, images, diagram handlers) acts. The pictures of the
 * same cards are the screens' (tests/screens/rich.spec.ts).
 */
import { expect, test } from "@playwright/test";
import { FLOW, NEW_KINDS, run } from "../support/rich";
import { patiently } from "../support/ui";

test(
  "a lesson with " +
    "a table, maths, " +
    "code and a flowchart is drawn " +
    "as such, in both themes, and " +
    "nothing a model wrote acts",
  async () => {
    await run(FLOW, async (win) => {
      const text = win.getByTestId("card-text");
      await expect(text.locator("table")).toBeVisible();
      await expect(text.locator("tbody tr")).toHaveCount(2);
      await expect(text.getByTestId("math").first().locator(".katex")).toBeVisible();
      await expect(text.getByTestId("math-block").first().locator(".katex-display")).toBeVisible();
      await expect(text.getByTestId("diagram").locator("svg")).toBeVisible({ timeout: patiently(15_000) });
      await expect(text.getByTestId("diagram")).toContainText("Chlorophyll");
      await expect(text.getByTestId("code-block").locator('[class^="tok-"]').first()).toBeVisible();
      // Nothing the model wrote ran, loaded or navigates.
      expect(await win.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
      expect(await text.locator("script, img, a, iframe, foreignObject, [onerror], [onclick]").count()).toBe(0);
      await expect(text).toContainText("a link");
      await expect(text).toContainText("window.hacked = 1");
    });
  },
);

test("a diagram that cannot be drawn shows its source, quietly, and the card goes on", async () => {
  await run("flowchart LR\n  A[Light --> ??? ((", async (win) => {
    const text = win.getByTestId("card-text");
    await expect(text.getByTestId("diagram-failed")).toBeVisible({ timeout: patiently(15_000) });
    await expect(text.getByTestId("diagram-failed")).toContainText("This diagram couldn't be drawn.");
    await expect(text.getByTestId("diagram-failed")).toContainText("flowchart LR");
    await expect(text.locator("table")).toBeVisible();
  });
});

test("a diagram with a click handler is drawn without it", async () => {
  await run(`${FLOW}\n  click A callback "tip"\n  click B "https://example.com"`, async (win) => {
    const diagram = win.getByTestId("card-text").getByTestId("diagram");
    await expect(diagram.locator("svg")).toBeVisible({ timeout: patiently(15_000) });
    expect(await diagram.locator("a, [onclick], script").count()).toBe(0);
  });
});

test("every kind of diagram the prompts offer is drawn", async () => {
  test.slow(); // several diagrams are drawn in a row, which a shared CI machine takes longer over
  const kinds = [
    "sequenceDiagram\n  participant L as Learner\n  participant A as App\n  L->>A: answer\n  A-->>L: feedback",
    "stateDiagram-v2\n  direction " +
      "LR\n  [*] --> New\n  New --> " +
      "Learning: read\n" +
      "  Learning --> " +
      "Known: recall\n  Known --> [*]",
    "classDiagram\n  class Idea {\n    +title\n    +keyPoints\n  }\n  class Lesson\n  Idea <|-- Lesson",
    "graph TD\n  A --> B",
    "stateDiagram\n  [*] --> A\n  A --> B",
  ];
  await run(kinds[0]!, async (win) => {
    await expect(win.getByTestId("card-text").getByTestId("diagram").locator("svg")).toBeVisible({
      timeout: patiently(15_000),
    });
  });
  for (const kind of kinds.slice(1)) {
    await run(kind, async (win) => {
      await expect(win.getByTestId("card-text").getByTestId("diagram").locator("svg")).toBeVisible({
        timeout: patiently(15_000),
      });
    });
  }
});

const SVG = (win: import("@playwright/test").Page) =>
  win.getByTestId("card-text").getByTestId("diagram").locator("svg");

test("a lesson's \\ce equations and \\pu quantities are drawn as chemistry, in both themes", async () => {
  await run(FLOW, async (win) => {
    const maths = win.getByTestId("card-text").getByTestId("math");
    await expect(maths.filter({ hasText: "CO" }).first().locator(".katex")).toBeVisible();
    await expect(win.getByTestId("card-text").getByTestId("math-block").nth(1).locator(".katex")).toContainText("→");
    await expect(win.getByTestId("card-text").locator(".katex-error")).toHaveCount(0);
  });
});

test("each added kind of diagram is drawn, with text and in the card's width", async () => {
  const text = {
    xychart: "Rate by temperature",
    pie: "Nitrogen",
    timeline: "Rutherford",
    mindmap: "Mitochondria",
    quadrant: "Do now",
  } as const;
  for (const [kind, source] of Object.entries(NEW_KINDS) as [keyof typeof NEW_KINDS, string][]) {
    await run(source, async (win) => {
      await expect(SVG(win)).toBeVisible({ timeout: patiently(15_000) });
      await expect(win.getByTestId("card-text").getByTestId("diagram")).toContainText(text[kind]);
      await expect(async () => {
        const [card, svg] = await Promise.all([win.getByTestId("card-text").boundingBox(), SVG(win).boundingBox()]);
        expect(svg!.width).toBeLessThanOrEqual(card!.width);
      }).toPass();
    });
  }
});

test("an added kind that does not parse shows its source, quietly, and the card goes on", async () => {
  test.slow(); // several diagrams are drawn in a row, which a shared CI machine takes longer over
  const broken = [
    "xychart-beta\n  x-axis [a, b\n  bar [1,",
    'pie\n  "a" : words',
    "timeline\n  : :",
    "quadrantChart\n  x-axis",
    "mindmap\n",
  ];
  for (const source of broken) {
    await run(source, async (win) => {
      await expect(win.getByTestId("card-text").getByTestId("diagram-failed")).toBeVisible({
        timeout: patiently(15_000),
      });
      await expect(win.getByTestId("card-text").locator("table")).toBeVisible();
    });
  }
});

test(
  "injection in the added " + "kinds draws nothing that " + "acts: handlers, links, " + "configuration, HTML in labels",
  async () => {
    const payloads = [
      "mindmap\n  root((Cell))\n    Nucleus " +
        "::icon(fa fa-book)\n    <img src=x " +
        'onerror="window.hacked=1">\n    ' +
        "<script>window.hacked=2</script>\n    click " +
        'Nucleus href "https://example.com"\n    ' +
        '%%{init: {"securityLevel":"loose"}}%%',
      "pie title <img src=x " +
        'onerror="window.hacked=3">\n  "<b ' +
        'onmouseover=window.hacked=4>A</b>" : 1\n  ' +
        '"B" : 2\n  click A href ' +
        '"https://example.com"',
      "timeline TD\n  title <a " +
        'href="https://example.com">t</a>\n  2020 : <img src=x ' +
        'onerror="window.hacked=5">\n  2021 : [x](https://example.com)\n  %%{init: ' +
        '{"theme":"forest","themeCSS":"svg{background:url(https://example.com/x)}"}}%%',
      "quadrantChart\n  title " +
        "<script>window.hacked=6</script>\n  x-axis " +
        "A --> B\n  y-axis C --> D\n  quadrant-1 " +
        '<img src=x onerror="window.hacked=7">\n' +
        "  P: [0.5, 0.5]\n  click P " +
        'href "https://example.com"',
      'xychart-beta\n  title "<img src=x ' +
        'onerror=window.hacked=8>"\n  x-axis ' +
        '["<a href=https://example.com>a</a>", ' +
        '"b"]\n  y-axis "y" 0 --> 3\n  bar ' +
        "[1, 2]\n  %%{init: " +
        '{"securityLevel":"loose","xyChart":{"width":9000}}}%%',
    ];
    for (const source of payloads) {
      await run(source, async (win) => {
        const text = win.getByTestId("card-text");
        // Drawn or shown as source: either way nothing runs, loads or links.
        await expect(text.getByTestId("diagram").or(text.getByTestId("diagram-failed"))).toBeVisible({
          timeout: patiently(15_000),
        });
        expect(await win.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
        const drawn = text.getByTestId("diagram");
        if (await drawn.count())
          expect(
            await drawn
              .locator(
                "a, img, script, foreignObject, image, [onerror], [onclick], [onmouseover], [href]:not([href^='#'])",
              )
              .count(),
          ).toBe(0);
        expect(await text.locator("script, img, a, iframe, [onerror]").count()).toBe(0);
      });
    }
  },
);

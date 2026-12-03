import { describe, expect, it } from "vitest";
import {
  CAPABILITIES,
  DIAGRAM_KINDS,
  MAX_DIAGRAM_CHARS,
  cleanDiagram,
  diagramKind,
  diagramProblem,
  diagramsIn,
  oversizedDiagram,
  repairMarkdown,
} from "./rich";
import { OVERVIEW_PROMPT } from "../drafting/overview";
import { GRADE_PROMPT } from "../grading/grade";
import { lessonRequest, readLesson } from "../teaching/lesson";
import { lessonReply, sentenceOf } from "../teaching/fixtures";
import { request as tutorRequest } from "../tutor/prompt";

describe("repairMarkdown", () => {
  it("takes tags and comments out and keeps the words between", () => {
    expect(repairMarkdown("a <b>bold</b> <script>x()</script> word <!-- note --> end")).toBe("a bold x() word  end");
    expect(repairMarkdown('<img src=x onerror="y()"> after')).toBe(" after");
  });
  it("replaces an image by its description and keeps a link as it is", () => {
    expect(repairMarkdown("![a ring](https://e.com/r.png) and [site](https://e.com)")).toBe(
      "a ring and [site](https://e.com)",
    );
  });
  it("closes a code fence that was never closed, so the rest of the card is not swallowed", () => {
    expect(repairMarkdown("Text\n\n```python\nprint(1)")).toBe("Text\n\n```python\nprint(1)\n```");
    expect(repairMarkdown("```mermaid\nflowchart TD\nA-->B")).toBe("```mermaid\nflowchart TD\nA-->B\n```");
  });
  it("leaves a closed fence, inline code and maths alone, even with tags in them", () => {
    const text = "```html\n<b>x</b>\n```\n\nUse `<div>` and $a<b>c$ and $$x<y>z$$ here.";
    expect(repairMarkdown(text)).toBe(text);
  });
  it("does not take a comparison, a generic type or a vector for a tag", () => {
    for (const t of ["a<b and c>d", "Vector<int> and Map<string, int>", "x <y> z"])
      expect(repairMarkdown(t), t).toBe(t);
  });
  it("does not take a comparison for a tag", () => {
    expect(repairMarkdown("if x < 3 and y > 2 then")).toBe("if x < 3 and y > 2 then");
  });
});

describe("diagrams", () => {
  const flow = "flowchart TD\n  A --> B";
  it("finds the diagrams of a text", () => {
    expect(diagramsIn(`one\n\n\`\`\`mermaid\n${flow}\n\`\`\`\n\n\`\`\`js\nx\n\`\`\``)).toEqual([flow]);
  });
  it("draws the kinds it says it draws, and no others", () => {
    for (const kind of DIAGRAM_KINDS) expect(diagramProblem(`${kind} TD\n  A --> B`), kind).toBeNull();
    for (const kind of ["xychart-beta", "pie", "timeline", "mindmap", "quadrantChart"])
      expect(DIAGRAM_KINDS, kind).toContain(kind);
    for (const kind of [
      "gantt",
      "journey",
      "gitGraph",
      "sankey-beta",
      "block-beta",
      "packet-beta",
      "kanban",
      "xychart",
      "C4Context",
    ])
      expect(diagramProblem(`${kind}\n  title x`), kind).toMatch(/not drawn/);
    expect(diagramProblem('pie title Air\n  "N" : 78\n  "O" : 21')).toBeNull();
    expect(diagramProblem("mindmap\n  root((Cell))\n    Nucleus")).toBeNull();
    expect(diagramProblem("   ")).toMatch(/empty/);
  });
  it("removes what could act: click handlers, callbacks, links, init directives, comments", () => {
    const clean = cleanDiagram(
      `%%{init: {"securityLevel":"loose"}}%%\n${flow}\n  click A callback "tip"\n` +
        `  click B href "https://e.com"\n  %% a comment\n  link A "https://e.com"`,
    );
    expect(clean).toBe(flow);
  });
  it("keeps the new kinds when cleaning, and takes out what could act in them", () => {
    const pie = 'pie title Air\n  "N" : 78\n  "O" : 21';
    expect(cleanDiagram(`${pie}\n  %% note\n  click N href "https://e.com"`)).toBe(pie);
    expect(
      cleanDiagram('mindmap\n  root((Cell))\n    Nucleus ::icon(fa fa-book)\n    click Nucleus callback "x"'),
    ).toBe("mindmap\n  root((Cell))\n    Nucleus");
    expect(diagramKind("xychart-beta\n  bar [1]")).toBe("xychart-beta");
    expect(diagramKind("%% c\nquadrantChart\n  title x")).toBe("quadrantChart");
    for (const src of [
      'pie\n  "a" : 1\n%%{init: {"securityLevel":"loose"}}%%',
      "---\nconfig:\n  theme: forest\n---\ntimeline\n  2020 : x",
    ])
      expect(diagramProblem(src), src).toMatch(/configuration/);
  });
  it("removes an init directive wherever it sits, closed or not, and refuses configuration", () => {
    const payload =
      'flowchart LR\nA["<img src=x onerror=alert(1)>"]-->B ' +
      '%%{init: {"htmlLabels": true, "flowchart": {"htmlLabels": true}, "look": "handDrawn", ' +
      '"themeCSS": "rect{fill:red}"}';
    expect(cleanDiagram(payload)).not.toMatch(/htmlLabels|themeCSS|handDrawn|%%/);
    expect(diagramProblem(payload)).toMatch(/configuration/);
    expect(diagramProblem("---\nconfig:\n  look: handDrawn\n---\nflowchart LR\nA-->B")).toMatch(/configuration/);
  });
  it("refuses a diagram that is too large", () => {
    const big = `flowchart TD\n${Array.from({ length: 300 }, (_, i) => `  N${i} --> N${i + 1}`).join("\n")}`;
    expect(big.length).toBeGreaterThan(MAX_DIAGRAM_CHARS);
    expect(diagramProblem(big)).toMatch(/too large/);
    expect(oversizedDiagram(`\`\`\`mermaid\n${big}\n\`\`\``)).not.toBeNull();
    expect(oversizedDiagram(`\`\`\`mermaid\n${flow}\n\`\`\``)).toBeNull();
  });
});

describe("what every prompt is told the app can show", () => {
  it("says which diagrams, maths, code and tables, and what is not shown", () => {
    for (const word of [
      "flowchart",
      "sequenceDiagram",
      "stateDiagram-v2",
      "classDiagram",
      "xychart-beta",
      "pie",
      "timeline",
      "mindmap",
      "quadrantChart",
      "\\ce",
      "\\pu",
      "$$",
      "```python",
      "table",
      "raw HTML",
      "images",
      "short",
    ])
      expect(CAPABILITIES, word).toContain(word);
  });
  it("is in the lesson, big picture, tutor and grading prompts", () => {
    const input = {
      space: { title: "S", kind: "knowledge" as const },
      idea: { title: "I", kind: "concept" as const, afterThis: "" },
      points: [{ id: "k1" as never, text: "t" }],
    };
    expect(lessonRequest(input).system.contract).toContain(CAPABILITIES);
    expect(OVERVIEW_PROMPT.contract).toContain(CAPABILITIES);
    expect(GRADE_PROMPT.contract).toContain(CAPABILITIES);
    const context = { space: input.space, idea: input.idea, points: ["t"], lesson: ["x"], note: null, highlights: [] };
    expect(tutorRequest.ask(context, "why?").system.contract).toContain(CAPABILITIES);
    expect(tutorRequest.explain(context).system.contract).toContain(CAPABILITIES);
  });
});

describe("a lesson with rich text", () => {
  const input = {
    space: { title: "S", kind: "knowledge" as const },
    idea: { title: "I", kind: "concept" as const, afterThis: "" },
    points: [1, 2, 3].map((n) => ({ id: `k${n}` as never, text: "t" })),
  };
  const choose = (n: number) => ({
    shape: "choose",
    asks: "classify",
    prompt: "Q?",
    options: [
      { text: "R", right: true },
      { text: "a", wrong: `P${n}.W1` },
      { text: "b", wrong: `P${n}.W2` },
    ],
    taughtBy: sentenceOf(n),
  });
  const cards = (first: string) =>
    [1, 2, 3].map((n) => ({
      text: n === 1 ? first : `### Card ${n}\n${sentenceOf(n)}`,
      points: [`P${n}`],
      check: choose(n),
    }));
  const read = (first: string) => readLesson(lessonReply({ cards: cards(first) }), input);

  it("keeps a table, maths and a diagram, takes out HTML and closes an open fence", () => {
    const r = read(
      `### Card 1\n${sentenceOf(1)}\n\n| a | b |\n| - | - |\n| 1 | $x$ |\n\n<b>hi</b>\n\n` +
        `\`\`\`mermaid\nflowchart TD\n  A --> B`,
    );
    if (typeof r === "string" || !("kind" in r)) throw new Error(JSON.stringify(r));
    if (r.kind !== "lesson") throw new Error("split");
    const text = r.cards[0]!.text;
    expect(text).toContain("| 1 | $x$ |");
    expect(text).not.toContain("<b>");
    expect(text.endsWith("```")).toBe(true);
  });
  it("refuses a lesson with a diagram too large to draw", () => {
    const big = Array.from({ length: 200 }, (_, i) => `  N${i} --> N${i + 1}`).join("\n");
    expect(read(`Card 1. ${sentenceOf(1)}\n\n\`\`\`mermaid\nflowchart TD\n${big}\n\`\`\``)).toMatchObject({
      why: expect.stringMatching(/too large/),
    });
  });
});

import { describe, expect, it } from "vitest";
import { grouped, listed, paragraphs } from "./steps";

const EXAMPLE =
  "To describe the load, follow these steps: 1. Trace the primary traffic: users hit the API. 2. Count incoming " +
  "volume: 500 requests a second. 3. Size the payloads: about 2.5 KB each. 4. Multiply them. 5. State the result.";

describe("listed", () => {
  it("sets the owner's example on separate lines, lead-in kept", () => {
    expect(listed(EXAMPLE).split("\n")).toEqual([
      "To describe the load, follow these steps:",
      "1. Trace the primary traffic: users hit the API.",
      "2. Count incoming volume: 500 requests a second.",
      "3. Size the payloads: about 2.5 KB each.",
      "4. Multiply them.",
      "5. State the result.",
    ]);
  });
  it("is stable when applied twice", () => expect(listed(listed(EXAMPLE))).toBe(listed(EXAMPLE)));
  it("reads a sequence that begins the line", () => expect(listed("1. Mix. 2. Bake.")).toBe("1. Mix.\n2. Bake."));
  it("reads inline bullets after a colon, and bullet dots", () => {
    expect(listed("Remember: - speed - cost - safety")).toBe("Remember:\n- speed\n- cost\n- safety");
    expect(listed("Three • a • b • c")).toBe("Three\n- a\n- b\n- c");
  });
  it("leaves near-misses alone", () => {
    for (const t of [
      "It takes 2.5 litres and 3.5 hours.",
      "In version 2. the API changed.",
      "Only 1. one thing here.",
      "Start at 2. then 3. then 4.",
      "Fast - and cheap - and good.",
      "One - two.",
      "Section 1. Intro and 1. again.",
    ])
      expect(listed(t)).toBe(t);
  });
  it("keeps a ``` block whole when a ~~~ line sits inside it", () => {
    const text = "```\n~~~\n1. a 2. b\n```";
    expect(listed(text)).toBe(text);
  });
  it("leaves code, maths and existing lists alone", () => {
    const fence = "```\n1. a 2. b\n```";
    expect(listed(fence)).toBe(fence);
    expect(listed("Take `1. a 2. b` literally")).toBe("Take `1. a 2. b` literally");
    expect(listed("Since $1. a 2. b$ holds")).toBe("Since $1. a 2. b$ holds");
    expect(listed("- a - b\n- c")).toBe("- a - b\n- c");
    expect(listed("1. a\n2. b")).toBe("1. a\n2. b");
  });
});

describe("listed leaves tables and maths alone", () => {
  it("a table's rows and a $$ block are not set into steps", () => {
    const table = "| a | b |\n| - | - |\n| 1. x 2. y | - p - q |";
    expect(listed(table)).toBe(table);
    const maths = "$$\nx = 1. a 2. b\n$$";
    expect(listed(maths)).toBe(maths);
  });
});

/** A card as a model wrote it before cards were asked for in paragraphs (the owner's example). */
const CHOPPED = [
  "Under normal operation, exactly one node serves as the leader, while all others act as followers.",
  "Most nodes spend their lifetime as followers.",
  "Followers remain passive, responding only to requests from leaders and candidates.",
  "Key rules for a follower:",
  "- It never sends requests on its own.\n- It redirects clients to the leader.",
  "If a follower hears nothing for a while, it becomes a candidate.",
  "It then asks the others for their votes.",
  "A candidate that wins a majority becomes the leader.",
  "The others go back to following.",
].join("\n\n");

describe("grouped", () => {
  it("joins the owner's one-sentence paragraphs into paragraphs of two or three, lists and lead-ins untouched", () => {
    expect(grouped(CHOPPED).split("\n\n")).toEqual([
      "Under normal operation, exactly one node serves as the leader, while all others act as followers. Most nodes " +
        "spend their lifetime as followers. Followers remain passive, responding only to requests from leaders and " +
        "candidates.",
      "Key rules for a follower:",
      "- It never sends requests on its own.\n- It redirects clients to the leader.",
      "If a follower hears nothing for a while, it becomes a candidate. It then asks the others for their votes.",
      "A candidate that wins a majority becomes the leader. The others go back to following.",
    ]);
  });
  it("is stable when applied twice", () => {
    expect(grouped(grouped(CHOPPED))).toBe(grouped(CHOPPED));
    for (const n of [1, 2, 3, 4, 5, 7, 10]) {
      const text = Array.from({ length: n }, (_, i) => `Sentence ${i}.`).join("\n\n");
      expect(grouped(grouped(text))).toBe(grouped(text));
      const sizes = grouped(text)
        .split("\n\n")
        .map((p) => p.split(". ").length);
      expect(Math.max(...sizes), String(n)).toBeLessThanOrEqual(3);
      if (n > 1) expect(Math.min(...sizes), String(n)).toBeGreaterThanOrEqual(2);
    }
  });
  it("leaves text with nothing to join exactly as it was", () => {
    for (const t of ["One. Two.\n\nThree. Four.\n", "Only one.", "### A heading\n\nOne. Two.", ""])
      expect(grouped(t)).toBe(t);
  });
  it("never joins a heading, list, quote, code, maths, diagram, table, caption or a paragraph of two sentences", () => {
    const keep = [
      "### Heading.",
      "> **Key idea:** One leads.",
      "```mermaid\nflowchart LR\n\n  A --> B\n```",
      "*Notice the arrow.*",
      "**A label.**",
      "$$x = 1.$$",
      "| a | b |\n| - | - |\n| 1. | 2. |",
      "1. Step one.",
      "    code.",
      "Two here. Really two.",
    ];
    for (const k of keep) {
      const text = `Before.\n\n${k}\n\nAfter.`;
      expect(grouped(text), k).toBe(text);
    }
  });
  it("keeps a fenced block whole even with blank lines inside it", () => {
    const text = "One.\n\n```python\nx = 1.\n\ny = 2.\n```\n\nTwo.\n\nThree.";
    expect(grouped(text)).toBe("One.\n\n```python\nx = 1.\n\ny = 2.\n```\n\nTwo. Three.");
  });
  it("reads each block's kind and sentences for the lesson check", () => {
    expect(paragraphs(CHOPPED).map((p) => (p.prose ? p.sentences : "-"))).toEqual([1, 1, 1, "-", "-", 1, 1, 1, 1]);
  });
});

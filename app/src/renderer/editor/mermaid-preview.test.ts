// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { mermaidPreview, type MermaidPreview } from "./mermaid-preview";
import { noteEditor, typeText } from "./test-editor";

vi.mock("svelte", () => ({ mount: () => ({}), unmount: () => undefined }));
vi.mock("../workspace/Icon.svelte", () => ({ default: () => undefined }));

const flowchart = "flowchart LR\n  A[Start] --> B[Done]";
const previews: MermaidPreview[] = [];

function preview(): MermaidPreview {
  const made = mermaidPreview();
  previews.push(made);
  document.body.append(made.element);
  return made;
}

afterEach(() => {
  for (const made of previews.splice(0)) {
    made.destroy();
    made.element.remove();
  }
  delete document.documentElement.dataset.scheme;
});

function picture(made: MermaidPreview): HTMLImageElement {
  const found = made.element.querySelector("img");
  if (!(found instanceof HTMLImageElement)) throw new Error("No diagram picture.");
  return found;
}

// The SVG document a drawn preview shows, as the picture's data address holds it.
function drawnSvg(made: MermaidPreview): string {
  const src = picture(made).getAttribute("src") ?? "";
  const prefix = "data:image/svg+xml;charset=utf-8,";
  expect(src.startsWith(prefix)).toBe(true);
  return decodeURIComponent(src.slice(prefix.length));
}

async function settled(made: MermaidPreview, state: "drawn" | "error"): Promise<void> {
  await vi.waitFor(() => expect(made.element.dataset.state).toBe(state), { timeout: 10_000 });
}

describe("mermaidPreview", () => {
  it("draws a diagram as a sanitized SVG picture, sized as drawn, with no inline style", async () => {
    const made = preview();
    expect(made.element.dataset.state).toBe("pending");
    made.show(flowchart);
    await settled(made, "drawn");

    const svg = new DOMParser().parseFromString(drawnSvg(made), "image/svg+xml");
    expect(svg.querySelector("parsererror")).toBeNull();
    expect(svg.documentElement.getAttribute("viewBox")).toMatch(/^0 0 \d/);
    expect(svg.documentElement.textContent).toContain("Start");
    expect(svg.querySelector("[style], style")).toBeNull();
    expect(picture(made).width).toBeGreaterThan(0);
    expect(picture(made).height).toBeGreaterThan(0);
    expect(picture(made).alt).toBe("Mermaid diagram");
    expect(picture(made).hidden).toBe(false);
    expect(made.element.querySelector("[style]")).toBeNull();
  });

  it("shows the syntax error in place of a diagram it cannot draw", async () => {
    const made = preview();
    made.show("flowchart LR\n  A -->");
    await settled(made, "error");
    const problem = made.element.querySelector(".mermaid-error");
    expect(problem?.textContent).toMatch(/^Diagram error: /);
    expect(problem?.textContent).not.toContain("\n");
    expect(picture(made).hidden).toBe(true);
    expect(picture(made).hasAttribute("src")).toBe(false);
    expect(picture(made).hasAttribute("width")).toBe(false);
  });

  it("keeps scripts, handlers, and foreign HTML out of the drawing", async () => {
    const made = preview();
    made.show(
      [
        "flowchart LR",
        '  A["<img src=x onerror=alert(1)><script>alert(2)</script>"] --> B',
        '  click A "javascript:alert(3)"',
      ].join("\n"),
    );
    await settled(made, "drawn");
    const svg = new DOMParser().parseFromString(drawnSvg(made), "image/svg+xml");
    expect(svg.querySelectorAll("script, foreignObject, iframe, img")).toHaveLength(0);
    for (const element of svg.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        expect(name).not.toMatch(/^on/i);
        expect(value).not.toMatch(/javascript:/i);
      }
    }
    expect(svg.documentElement.textContent).toContain("<script>alert(2)</script>");
  });

  it("draws only the newest of several quick changes, once they settle", async () => {
    const made = preview();
    made.show(flowchart);
    await settled(made, "drawn");
    made.show("flowchart LR\n  A[First] --> B");
    made.show("flowchart LR\n  A[Second] --> B");
    await vi.waitFor(() => expect(drawnSvg(made)).toContain("Second"), { timeout: 10_000 });
    expect(drawnSvg(made)).not.toContain("First");
  });

  it("draws again in the dark scheme when the App switches to it", async () => {
    const made = preview();
    made.show(flowchart);
    await settled(made, "drawn");
    const light = drawnSvg(made);
    document.documentElement.dataset.scheme = "dark";
    await vi.waitFor(() => expect(drawnSvg(made)).not.toBe(light), { timeout: 10_000 });
  });
});

describe("a Mermaid code block", () => {
  const mermaidBlock = (code: string) => ({
    type: "codeBlock",
    attrs: { language: "mermaid" },
    content: [{ type: "text", text: code }],
  });

  it("draws its diagram below its source, and stops once it names another language", async () => {
    const { editor } = noteEditor([mermaidBlock(flowchart)]);
    const wrap = editor.view.dom.querySelector(".code-block-wrap");
    const shown = wrap?.querySelector(".mermaid-preview");
    expect(wrap?.lastElementChild).toBe(shown);
    await vi.waitFor(() => expect(shown?.getAttribute("data-state")).toBe("drawn"), { timeout: 10_000 });
    expect(editor.view.dom.querySelector<HTMLSelectElement>(".code-lang")?.value).toBe("mermaid");

    editor.commands.updateAttributes("codeBlock", { language: "javascript" });
    expect(editor.view.dom.querySelector(".mermaid-preview")).toBeNull();
  });

  it("offers Mermaid in its language picker and draws once picked", () => {
    const { editor } = noteEditor([
      { type: "codeBlock", attrs: { language: null }, content: [{ type: "text", text: flowchart }] },
    ]);
    const picker = editor.view.dom.querySelector<HTMLSelectElement>(".code-lang");
    if (picker === null) throw new Error("No language picker.");
    expect([...picker.options].map((option) => option.text)).toContain("Mermaid");
    picker.value = "mermaid";
    picker.dispatchEvent(new Event("change"));
    expect(editor.state.doc.firstChild?.attrs.language).toBe("mermaid");
    expect(editor.view.dom.querySelector(".mermaid-preview")).not.toBeNull();
  });

  it("comes from the slash menu as an empty Mermaid code block", async () => {
    const { editor, menu } = noteEditor([{ type: "paragraph" }]);
    editor.commands.setTextSelection(1);
    typeText(editor, "/mermaid");
    await vi.waitFor(() => expect(menu()?.labels).toEqual(["Mermaid diagram"]));
    menu()?.pick("Mermaid diagram");
    expect(editor.state.doc.firstChild?.type.name).toBe("codeBlock");
    expect(editor.state.doc.firstChild?.attrs.language).toBe("mermaid");
  });
});

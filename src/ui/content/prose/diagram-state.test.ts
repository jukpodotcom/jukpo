// @vitest-environment jsdom
import { createElement } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

/** One pending drawing per source, settled by the test. */
const drawing = new Map<string, { resolve(svg: string): void; reject(): void }>();
vi.mock("./diagram", () => ({
  drawDiagram: (source: string) =>
    new Promise<string>((resolve, reject) => drawing.set(source, { resolve, reject: () => reject(new Error("no")) })),
}));

import { Prose } from "./Prose";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fenced = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;
const svgOf = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg"><text>${name}</text></svg>`;

const mounted: { unmount(): void }[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  drawing.clear();
});

function render() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  return { host, show: (text: string) => act(() => root.render(createElement(Prose, { text }))) };
}
/** Lets the dynamic import of the drawing module finish, so a drawing has been asked for. */
const asked = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
const settle = async (source: string, svg: string) => {
  await asked();
  await act(async () => drawing.get(source)!.resolve(svg));
};

describe("a diagram in prose", () => {
  it("is drawn once its source has been", async () => {
    const { host, show } = render();
    show(fenced("flowchart LR\n A --> B"));
    expect(host.querySelector('[data-testid="diagram-loading"]')).not.toBeNull();
    await settle("flowchart LR\n A --> B", svgOf("first"));
    expect(host.querySelector('[data-testid="diagram"]')?.textContent).toBe("first");
  });

  it("never shows the picture of an earlier source under a new one while the new one is drawn", async () => {
    const { host, show } = render();
    show(fenced("flowchart LR\n A --> B"));
    await settle("flowchart LR\n A --> B", svgOf("first"));
    show(fenced("flowchart LR\n C --> D"));
    expect(host.querySelector('[data-testid="diagram"]')).toBeNull();
    expect(host.querySelector('[data-testid="diagram-loading"]')).not.toBeNull();
    await settle("flowchart LR\n C --> D", svgOf("second"));
    expect(host.querySelector('[data-testid="diagram"]')?.textContent).toBe("second");
  });

  it("never shows the failure of an earlier source for a new one", async () => {
    const { host, show } = render();
    show(fenced("flowchart LR\n A --> B"));
    await asked();
    await act(async () => drawing.get("flowchart LR\n A --> B")!.reject());
    expect(host.querySelector('[data-testid="diagram-failed"]')).not.toBeNull();
    show(fenced("flowchart LR\n C --> D"));
    expect(host.querySelector('[data-testid="diagram-failed"]')).toBeNull();
    expect(host.querySelector('[data-testid="diagram-loading"]')).not.toBeNull();
  });
});

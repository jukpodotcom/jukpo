// @vitest-environment jsdom
/// <reference types="vite/client" />
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { MAX_TEX, loadKatex } from "../katex";
import { Prose } from "./Prose";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a formula in model-written text", () => {
  it("changed to one too long to draw, shows the new source, never the old drawing", async () => {
    await loadKatex();
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(createElement(Prose, { text: "$$x$$" })));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const block = () => host.querySelector<HTMLElement>('[data-testid="math-block"]')!;
    expect(block().dataset["drawn"]).toBe("true");
    const long = "y".repeat(MAX_TEX + 1);
    await act(async () => root.render(createElement(Prose, { text: `$$${long}$$` })));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(block().dataset["drawn"]).toBe("false");
    expect(block().textContent).toContain(long);
    expect(block().querySelector(".katex")).toBeNull();
    act(() => root.unmount());
  });
});

// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { Workspace } from "../../core";
import { WorkspaceProvider } from "../app/workspace";
import { ThinkingNotes } from "./ThinkingNotes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { unmount(): void }[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

/** Only what the notes read of the workspace: whether the panel is open, kept as the appearance. */
function fakeWorkspace(open = false) {
  let snapshot = { appearance: { thinkingOpen: open } };
  const listeners = new Set<() => void>();
  return {
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    snapshot: () => snapshot,
    setAppearance: (patch: { thinkingOpen: boolean }) => {
      snapshot = { appearance: { ...snapshot.appearance, ...patch } };
      for (const l of listeners) l();
    },
  } as unknown as Workspace;
}

function render(props: Parameters<typeof ThinkingNotes>[0], workspace = fakeWorkspace()) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() =>
    root.render(createElement(WorkspaceProvider, { workspace, children: createElement(ThinkingNotes, props) })),
  );
  const toggle = () => host.querySelector<HTMLButtonElement>('[data-testid="thinking-toggle"]');
  const panel = () => host.querySelector<HTMLElement>('[data-testid="thinking-panel"]');
  /** The rows the panel eases between, which also hide it when closed. */
  const rows = () => panel()!.parentElement!.parentElement!;
  return { host, toggle, panel, rows, press: () => act(() => toggle()!.click()) };
}

describe("ThinkingNotes", () => {
  it("shows nothing without thought text", () => {
    expect(render({ thoughts: undefined }).host.childElementCount).toBe(0);
    expect(render({ thoughts: "", settled: { seconds: 3 } }).host.childElementCount).toBe(0);
  });

  it("while thinking, offers to show and hide the thinking, and the panel eases open and shut on its rows", () => {
    const n = render({ thoughts: "Weighing <b>the</b> opener." });
    expect(n.toggle()!.textContent).toBe("Show thinking");
    expect(n.toggle()!.getAttribute("aria-expanded")).toBe("false");
    expect(n.toggle()!.getAttribute("aria-controls")).toBe(n.panel()!.id);
    // Closed, the panel is mounted (so it can ease shut) but hidden: not seen, not read aloud, not focused.
    expect(n.rows().className).toContain("grid-rows-[0fr]");
    expect(n.rows().className).toContain("invisible");
    expect(n.rows().className).toContain("duration-150");
    n.press();
    expect(n.toggle()!.textContent).toBe("Hide thinking");
    expect(n.toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(n.rows().className).toContain("grid-rows-[1fr]");
    expect(n.rows().className).not.toContain("invisible");
    // Plain text: a tag the model wrote is letters, never markup.
    expect(n.panel()!.textContent).toBe("Weighing <b>the</b> opener.");
    expect(n.panel()!.querySelector("b")).toBeNull();
    expect(n.panel()!.getAttribute("role")).toBe("region");
    expect(n.panel()!.getAttribute("aria-label")).toBe("What the model is thinking");
  });

  it("once settled, says how long it thought, and that is the button's name; its chevron turns while open", () => {
    const n = render({ thoughts: "Weighing the opener.", settled: { seconds: 12 } });
    const chevron = () => n.toggle()!.querySelector("svg:last-of-type")!;
    expect(n.toggle()!.textContent).toBe("Thought for 12 s");
    expect(n.toggle()!.getAttribute("aria-expanded")).toBe("false");
    expect(chevron().getAttribute("aria-hidden")).toBe("true");
    expect(chevron().getAttribute("class")).not.toContain("rotate-180");
    expect(chevron().getAttribute("class")).toContain("duration-100");
    n.press();
    expect(n.toggle()!.textContent).toBe("Thought for 12 s");
    expect(n.toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(chevron().getAttribute("class")).toContain("rotate-180");
    expect(n.rows().className).toContain("grid-rows-[1fr]");
    expect(n.panel()!.textContent).toBe("Weighing the opener.");
    n.press();
    expect(n.toggle()!.getAttribute("aria-expanded")).toBe("false");
    expect(n.rows().className).toContain("grid-rows-[0fr]");
  });

  it("opens as the learner left it, from the appearance", () => {
    const n = render({ thoughts: "Hmm.", settled: { seconds: 4 } }, fakeWorkspace(true));
    expect(n.toggle()!.getAttribute("aria-expanded")).toBe("true");
    expect(n.rows().className).not.toContain("invisible");
  });
});

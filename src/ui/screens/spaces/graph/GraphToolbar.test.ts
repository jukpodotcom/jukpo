// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { useGraphToolbar } from "./GraphToolbar";
import type { GraphModel } from "./graphModel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A = { id: "a", title: "Space A", colour: null }, B = { id: "b", title: "Space B", colour: null };
const model = { groups: [A, B], nodes: [{ id: "i1", group: "a", title: "Ring", text: "ring" }, { id: "i2", group: "b", title: "Quorum", text: "quorum" }], links: [], stubs: [] } as unknown as GraphModel;

function Probe({ groups, model }: { groups: readonly { id: string; title: string }[]; model: GraphModel }) {
  const t = useGraphToolbar({ model, groups, plural: "Spaces", singular: "Space", controls: { current: null }, onPick: () => undefined });
  return createElement("div", { "data-dimmed": [...t.dimmed].join(",") }, t.bar);
}

describe("a graph's filter", () => {
  it("forgets a filtered group that is gone: no count for it, and nothing dimmed by it", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Probe, { groups: [A, B], model })));
    const trigger = () => [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Spaces"))!;
    await act(async () => trigger().click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-filter="a"]')!.click());
    expect(trigger().textContent).toContain("· 1");
    expect(host.firstElementChild!.getAttribute("data-dimmed")).toBe("i2");
    // Space A archived by a sync: its group and its ideas are gone.
    const left = { ...model, groups: [B], nodes: model.nodes.filter((n) => n.group === "b") } as GraphModel;
    await act(async () => root.render(createElement(Probe, { groups: [B], model: left })));
    expect(trigger().textContent).not.toContain("·");
    expect(host.firstElementChild!.getAttribute("data-dimmed")).toBe("");
    act(() => root.unmount());
    host.remove();
  });
});

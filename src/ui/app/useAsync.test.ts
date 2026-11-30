// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useAsync } from "./useAsync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { unmount(): void }[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
});

/** One pending read per name, answered by the test. */
function reads() {
  const pending = new Map<string, (v: string) => void>();
  return {
    // `Promise.withResolvers` is ES2024; the renderer's lib is ES2023.
    read: (name: string) => () => new Promise<string>((resolve) => pending.set(name, resolve)),
    answer: (name: string, v: string) => act(async () => pending.get(name)!(v)),
  };
}

/** Mounts a component showing the hook's value for `key`, read again whenever `refresh` changes. */
function render(read: (key: string, refresh: number) => () => Promise<string>) {
  const shown: { value: string | null; set: ((v: string) => void) | null } = { value: null, set: null };
  function Probe({ id, refresh }: { id: string; refresh: number }) {
    const [value, set] = useAsync(read(id, refresh), [refresh], { key: id });
    shown.value = value;
    shown.set = set;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  mounted.push(root);
  return { shown, show: (id: string, refresh = 0) => act(() => root.render(createElement(Probe, { id, refresh }))) };
}

describe("useAsync", () => {
  it("shows a value only for the key it was read for: a new key shows nothing until its own answer", async () => {
    const r = reads();
    const { shown, show } = render((id) => r.read(id));
    show("a");
    await r.answer("a", "A");
    expect(shown.value).toBe("A");
    show("b");
    expect(shown.value).toBeNull();
    await r.answer("b", "B");
    expect(shown.value).toBe("B");
  });

  it("drops a late answer for a key no longer asked for", async () => {
    const r = reads();
    const { shown, show } = render((id) => r.read(id));
    show("a");
    show("b");
    await r.answer("b", "B");
    await r.answer("a", "A");
    expect(shown.value).toBe("B");
  });

  it("keeps the value shown while the same key is read again", async () => {
    const r = reads();
    const { shown, show } = render((id, n) => r.read(`${id}${n}`));
    show("a", 0);
    await r.answer("a0", "first");
    show("a", 1);
    expect(shown.value).toBe("first");
    await r.answer("a1", "second");
    expect(shown.value).toBe("second");
  });

  it("a key that comes back before another key's answer shows its own last value, never the other's", async () => {
    const r = reads();
    const { shown, show } = render((id, n) => r.read(`${id}${n}`));
    show("a", 0);
    await r.answer("a0", "A");
    show("b", 1);
    show("a", 2);
    expect(shown.value).toBe("A");
    await r.answer("a2", "A again");
    expect(shown.value).toBe("A again");
  });

  it("`set` replaces the value for the key shown, which a new key does not inherit", async () => {
    const r = reads();
    const { shown, show } = render((id) => r.read(id));
    show("a");
    await r.answer("a", "A");
    act(() => shown.set!("changed"));
    expect(shown.value).toBe("changed");
    show("b");
    expect(shown.value).toBeNull();
  });
});

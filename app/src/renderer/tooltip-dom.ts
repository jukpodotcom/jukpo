// Plain-TS DOM tooltip attachment delegating to the global Svelte Tooltip presenter when mounted.
export type TooltipSide = "top" | "bottom" | "right";

export type TooltipSpec = {
  label: string;
  keys?: string;
  side?: TooltipSide;
};

export type ActiveTooltip = {
  label: string;
  keys?: string;
  side: TooltipSide;
  rect: DOMRect;
};

export type TooltipPresenter = {
  show(owner: HTMLElement, build: () => ActiveTooltip): void;
  hide(owner: HTMLElement): void;
  clear(owner?: HTMLElement): void;
};

let presenter: TooltipPresenter | undefined;

export function registerTooltipPresenter(next: TooltipPresenter): void {
  presenter = next;
}

export function resolveTooltipSpec(spec: string | TooltipSpec | (() => string | TooltipSpec)): {
  label: string;
  keys?: string;
  side: TooltipSide;
} {
  const value = typeof spec === "function" ? spec() : spec;
  const resolved = typeof value === "string" ? { label: value } : value;
  return { label: resolved.label, keys: resolved.keys, side: resolved.side ?? "top" };
}

/** Attaches Jukpo's global hover/focus tooltip to an imperative DOM element; returns a cleanup callback. */
export function attachTooltip(
  node: HTMLElement,
  spec: string | TooltipSpec | (() => string | TooltipSpec),
): () => void {
  const build = (): ActiveTooltip => {
    const { label, keys, side } = resolveTooltipSpec(spec);
    return { label, keys, side, rect: node.getBoundingClientRect() };
  };
  const open = () => {
    if (node.matches(":disabled")) return;
    presenter?.show(node, build);
  };
  const onEnter = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    open();
  };
  const onLeave = () => {
    presenter?.hide(node);
  };
  const onFocus = () => {
    if (node.matches(":focus-visible")) open();
  };
  const onBlur = () => {
    queueMicrotask(() => presenter?.clear(node));
  };
  const onClear = () => {
    presenter?.clear();
  };
  node.addEventListener("pointerenter", onEnter);
  node.addEventListener("pointerleave", onLeave);
  node.addEventListener("focus", onFocus);
  node.addEventListener("blur", onBlur);
  node.addEventListener("pointerdown", onClear);
  node.addEventListener("click", onClear);
  return () => {
    node.removeEventListener("pointerenter", onEnter);
    node.removeEventListener("pointerleave", onLeave);
    node.removeEventListener("focus", onFocus);
    node.removeEventListener("blur", onBlur);
    node.removeEventListener("pointerdown", onClear);
    node.removeEventListener("click", onClear);
    presenter?.clear(node);
  };
}

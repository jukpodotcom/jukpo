// Shared hover/focus tooltip state and Svelte attachment for Desktop icon buttons, matching SpaceRail's warm timing.
import { untrack } from "svelte";
import type { Attachment } from "svelte/attachments";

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

let current = $state.raw<ActiveTooltip | undefined>(undefined);
let timer: number | undefined;
let warmUntil = 0;

export const tooltipState = {
  get current(): ActiveTooltip | undefined {
    return current;
  },
};

function show(next: ActiveTooltip): void {
  if (timer !== undefined) window.clearTimeout(timer);
  if (current !== undefined || Date.now() < warmUntil) {
    current = next;
    return;
  }
  timer = window.setTimeout(() => {
    current = next;
    timer = undefined;
  }, 120);
}

function hide(): void {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  if (current !== undefined) {
    warmUntil = Date.now() + 80;
    current = undefined;
  }
}

export function clearTooltip(): void {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  warmUntil = 0;
  if (current !== undefined) current = undefined;
}

export function tooltip(spec: string | TooltipSpec): Attachment<HTMLElement> {
  return (node) => {
    const resolved = typeof spec === "string" ? { label: spec } : spec;
    const side = resolved.side ?? "top";
    const open = () => {
      if (node.matches(":disabled")) return;
      show({
        label: resolved.label,
        keys: resolved.keys,
        side,
        rect: node.getBoundingClientRect(),
      });
    };
    const onEnter = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      open();
    };
    const onFocus = () => {
      if (node.matches(":focus-visible")) open();
    };
    // Blur can fire synchronously while Svelte removes a focused node from the DOM, so defer state clearing.
    const onBlur = () => {
      queueMicrotask(clearTooltip);
    };
    node.addEventListener("pointerenter", onEnter);
    node.addEventListener("pointerleave", hide);
    node.addEventListener("focus", onFocus);
    node.addEventListener("blur", onBlur);
    node.addEventListener("pointerdown", clearTooltip);
    node.addEventListener("click", clearTooltip);
    return () => {
      node.removeEventListener("pointerenter", onEnter);
      node.removeEventListener("pointerleave", hide);
      node.removeEventListener("focus", onFocus);
      node.removeEventListener("blur", onBlur);
      node.removeEventListener("pointerdown", clearTooltip);
      node.removeEventListener("click", clearTooltip);
      if (untrack(() => current)?.label === resolved.label) {
        queueMicrotask(clearTooltip);
      }
    };
  };
}

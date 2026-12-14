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

export const TOOLTIP_SHOW_DELAY_MS = 450;

let current = $state.raw<ActiveTooltip | undefined>(undefined);
let currentOwner: HTMLElement | undefined;
let pendingOwner: HTMLElement | undefined;
let timer: number | undefined;
let warmUntil = 0;

export const tooltipState = {
  get current(): ActiveTooltip | undefined {
    return current;
  },
};

function cancelPending(): void {
  if (timer !== undefined) {
    window.clearTimeout(timer);
    timer = undefined;
  }
  pendingOwner = undefined;
}

function show(owner: HTMLElement, next: ActiveTooltip): void {
  cancelPending();
  if (current !== undefined || Date.now() < warmUntil) {
    currentOwner = owner;
    current = next;
    return;
  }
  pendingOwner = owner;
  timer = window.setTimeout(() => {
    timer = undefined;
    pendingOwner = undefined;
    currentOwner = owner;
    current = next;
  }, TOOLTIP_SHOW_DELAY_MS);
}

function hide(owner: HTMLElement): void {
  if (pendingOwner === owner) cancelPending();
  if (currentOwner === owner && current !== undefined) {
    warmUntil = Date.now() + 80;
    currentOwner = undefined;
    current = undefined;
  }
}

export function clearTooltip(): void {
  cancelPending();
  warmUntil = 0;
  currentOwner = undefined;
  if (current !== undefined) current = undefined;
}

export function tooltip(spec: string | TooltipSpec): Attachment<HTMLElement> {
  return (node) => {
    const resolved = typeof spec === "string" ? { label: spec } : spec;
    const side = resolved.side ?? "top";
    const open = () => {
      if (node.matches(":disabled")) return;
      show(node, {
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
    const onLeave = () => {
      hide(node);
    };
    const onFocus = () => {
      if (node.matches(":focus-visible")) open();
    };
    // Blur can fire synchronously while Svelte removes a focused node from the DOM, so defer state clearing.
    const onBlur = () => {
      queueMicrotask(() => {
        if (currentOwner === node || pendingOwner === node) clearTooltip();
      });
    };
    node.addEventListener("pointerenter", onEnter);
    node.addEventListener("pointerleave", onLeave);
    node.addEventListener("focus", onFocus);
    node.addEventListener("blur", onBlur);
    node.addEventListener("pointerdown", clearTooltip);
    node.addEventListener("click", clearTooltip);
    return () => {
      node.removeEventListener("pointerenter", onEnter);
      node.removeEventListener("pointerleave", onLeave);
      node.removeEventListener("focus", onFocus);
      node.removeEventListener("blur", onBlur);
      node.removeEventListener("pointerdown", clearTooltip);
      node.removeEventListener("click", clearTooltip);
      if (pendingOwner === node) cancelPending();
      if (currentOwner === node && untrack(() => current) !== undefined) {
        queueMicrotask(() => {
          if (currentOwner === node) clearTooltip();
        });
      }
    };
  };
}

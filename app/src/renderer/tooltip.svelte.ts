// Shared hover/focus tooltip state and Svelte attachment for Desktop icon buttons, matching SpaceRail's warm timing.
import { untrack } from "svelte";
import type { Attachment } from "svelte/attachments";
import {
  attachTooltip,
  registerTooltipPresenter,
  resolveTooltipSpec,
  type ActiveTooltip,
  type TooltipSide,
  type TooltipSpec,
} from "./tooltip-dom";

export type { ActiveTooltip, TooltipSide, TooltipSpec };

/** The modifier-key prefix this platform's shortcut hints show, `⌘` on a Mac and `Ctrl+` elsewhere. */
export function modKeyLabel(): string {
  return document.documentElement.dataset.platform === "mac" ? "⌘" : "Ctrl+";
}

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

function show(owner: HTMLElement, build: () => ActiveTooltip): void {
  cancelPending();
  if (current !== undefined || Date.now() < warmUntil) {
    currentOwner = owner;
    current = build();
    return;
  }
  pendingOwner = owner;
  timer = window.setTimeout(() => {
    timer = undefined;
    pendingOwner = undefined;
    if (!owner.isConnected || owner.matches(":disabled")) return;
    currentOwner = owner;
    current = build();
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

registerTooltipPresenter({
  show,
  hide,
  clear(owner) {
    if (owner === undefined) {
      clearTooltip();
      return;
    }
    if (pendingOwner === owner) cancelPending();
    if (currentOwner === owner && untrack(() => current) !== undefined) {
      queueMicrotask(() => {
        if (currentOwner === owner) clearTooltip();
      });
    }
  },
});

export function tooltip(spec: string | TooltipSpec | (() => string | TooltipSpec)): Attachment<HTMLElement> {
  return (node) => {
    $effect(() => {
      if (typeof spec !== "function") return;
      const { label, keys, side } = resolveTooltipSpec(spec);
      if (untrack(() => currentOwner) === node && untrack(() => current) !== undefined) {
        current = { label, keys, side, rect: node.getBoundingClientRect() };
      }
    });
    return attachTooltip(node, spec);
  };
}

// Shared long-press pointer drag controller for mobile touch lists (works identically in browsers and Capacitor WebViews).

const HOLD_MS = 280;
const MOVE_SLOP_PX = 10;
const AUTO_SCROLL_EDGE_PX = 56;
const AUTO_SCROLL_STEP_PX = 10;
const CLICK_SUPPRESS_MS = 50;

export type ActiveTouchDrag<T> = {
  payload: T;
  x: number;
  y: number;
  width: number;
  offsetX: number;
  offsetY: number;
};

export type TouchDragOptions<T> = {
  getScrollContainer?: () => HTMLElement | undefined;
  onStart?: (payload: T) => void;
  onMove?: (x: number, y: number, payload: T) => void;
  onDrop: (x: number, y: number, payload: T) => void;
  onCancel?: () => void;
};

export type TouchDragController<T> = {
  readonly active: ActiveTouchDrag<T> | undefined;
  startPress(event: PointerEvent, payload: T, rowElement?: HTMLElement | null): void;
  cancel(): void;
};

function vibrateLight(): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(12);
    }
  } catch {
    // Ignore browsers/WebViews that disallow vibration.
  }
}

export function createTouchDrag<T>(options: TouchDragOptions<T>): TouchDragController<T> {
  let active = $state.raw<ActiveTouchDrag<T> | undefined>(undefined);

  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollFrame: number | undefined;
  let pending:
    | {
        pointerId: number;
        payload: T;
        startX: number;
        startY: number;
        lastX: number;
        lastY: number;
        width: number;
        offsetX: number;
        offsetY: number;
      }
    | undefined;
  let activePointerId: number | undefined;
  let escapedPointerId: number | undefined;
  let suppressClickTimer: ReturnType<typeof setTimeout> | undefined;
  let suppressClickActive = false;

  function onSwallowClick(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    clearClickSuppression();
  }

  function clearClickSuppression(): void {
    if (suppressClickTimer !== undefined) {
      clearTimeout(suppressClickTimer);
      suppressClickTimer = undefined;
    }
    if (suppressClickActive) {
      window.removeEventListener("click", onSwallowClick, { capture: true });
      window.removeEventListener("pointerdown", clearClickSuppression, { capture: true });
      suppressClickActive = false;
    }
  }

  function suppressNextClick(): void {
    clearClickSuppression();
    suppressClickActive = true;
    window.addEventListener("click", onSwallowClick, { capture: true });
    window.addEventListener("pointerdown", clearClickSuppression, { capture: true });
    suppressClickTimer = setTimeout(clearClickSuppression, CLICK_SUPPRESS_MS);
  }

  function clearEscapedPointer(): void {
    if (escapedPointerId !== undefined) {
      window.removeEventListener("pointerup", onEscapedPointerUp, { capture: true });
      window.removeEventListener("pointercancel", onEscapedPointerCancel, { capture: true });
      escapedPointerId = undefined;
    }
  }

  function onEscapedPointerUp(event: PointerEvent): void {
    if (event.pointerId !== escapedPointerId) return;
    clearEscapedPointer();
    suppressNextClick();
  }

  function onEscapedPointerCancel(event: PointerEvent): void {
    if (event.pointerId !== escapedPointerId) return;
    clearEscapedPointer();
  }

  function stopAutoScroll(): void {
    if (scrollFrame !== undefined) {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = undefined;
    }
  }

  function stepAutoScroll(): void {
    if (active === undefined) {
      scrollFrame = undefined;
      return;
    }
    const scroller = options.getScrollContainer?.();
    if (scroller === undefined) {
      scrollFrame = undefined;
      return;
    }
    const rect = scroller.getBoundingClientRect();
    let delta = 0;
    if (active.y < rect.top + AUTO_SCROLL_EDGE_PX) {
      delta = -AUTO_SCROLL_STEP_PX;
    } else if (active.y > rect.bottom - AUTO_SCROLL_EDGE_PX) {
      delta = AUTO_SCROLL_STEP_PX;
    }
    if (delta !== 0) {
      scroller.scrollTop += delta;
      options.onMove?.(active.x, active.y, active.payload);
      scrollFrame = requestAnimationFrame(stepAutoScroll);
    } else {
      scrollFrame = undefined;
    }
  }

  function ensureAutoScroll(): void {
    if (scrollFrame === undefined && active !== undefined) {
      scrollFrame = requestAnimationFrame(stepAutoScroll);
    }
  }

  function detachPendingListeners(): void {
    window.removeEventListener("pointermove", onPendingMove);
    window.removeEventListener("pointerup", onPendingEnd);
    window.removeEventListener("pointercancel", onPendingEnd);
  }

  function detachActiveListeners(): void {
    window.removeEventListener("pointermove", onActiveMove);
    window.removeEventListener("pointerup", onActiveUp);
    window.removeEventListener("pointercancel", onActiveCancel);
    window.removeEventListener("touchmove", preventTouchScroll);
    window.removeEventListener("keydown", onActiveKeyDown);
    window.removeEventListener("blur", onWindowBlur);
  }

  function preventTouchScroll(event: TouchEvent): void {
    if (active !== undefined && event.cancelable) {
      event.preventDefault();
    }
  }

  function clearPending(): void {
    if (holdTimer !== undefined) {
      clearTimeout(holdTimer);
      holdTimer = undefined;
    }
    pending = undefined;
    detachPendingListeners();
  }

  function onPendingMove(event: PointerEvent): void {
    if (pending === undefined || event.pointerId !== pending.pointerId) return;
    pending.lastX = event.clientX;
    pending.lastY = event.clientY;
    const dx = event.clientX - pending.startX;
    const dy = event.clientY - pending.startY;
    if (Math.hypot(dx, dy) > MOVE_SLOP_PX) {
      clearPending();
    }
  }

  function onPendingEnd(event: PointerEvent): void {
    if (pending === undefined || event.pointerId !== pending.pointerId) return;
    clearPending();
  }

  function onActiveMove(event: PointerEvent): void {
    if (active === undefined || event.pointerId !== activePointerId) return;
    if (event.cancelable) event.preventDefault();
    active = { ...active, x: event.clientX, y: event.clientY };
    options.onMove?.(event.clientX, event.clientY, active.payload);
    ensureAutoScroll();
  }

  function finishActive(mode: "drop" | "cancel" | "escape"): void {
    const current = active;
    const pointerId = activePointerId;
    stopAutoScroll();
    detachActiveListeners();
    active = undefined;
    activePointerId = undefined;
    if (mode === "drop") {
      suppressNextClick();
    } else if (mode === "escape" && pointerId !== undefined) {
      clearEscapedPointer();
      escapedPointerId = pointerId;
      window.addEventListener("pointerup", onEscapedPointerUp, { capture: true });
      window.addEventListener("pointercancel", onEscapedPointerCancel, { capture: true });
    }
    if (current === undefined) return;
    if (mode === "drop") {
      options.onDrop(current.x, current.y, current.payload);
    } else {
      options.onCancel?.();
    }
  }

  function onActiveUp(event: PointerEvent): void {
    if (active === undefined || event.pointerId !== activePointerId) return;
    active = { ...active, x: event.clientX, y: event.clientY };
    finishActive("drop");
  }

  function onActiveCancel(event: PointerEvent): void {
    if (active === undefined || event.pointerId !== activePointerId) return;
    finishActive("cancel");
  }

  function onWindowBlur(): void {
    if (active !== undefined) {
      finishActive("cancel");
    }
  }

  function onActiveKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      finishActive("escape");
    }
  }

  function activate(): void {
    const started = pending;
    clearPending();
    if (started === undefined) return;
    activePointerId = started.pointerId;
    active = {
      payload: started.payload,
      x: started.lastX,
      y: started.lastY,
      width: started.width,
      offsetX: started.offsetX,
      offsetY: started.offsetY,
    };
    vibrateLight();
    window.addEventListener("pointermove", onActiveMove, { passive: false });
    window.addEventListener("pointerup", onActiveUp);
    window.addEventListener("pointercancel", onActiveCancel);
    window.addEventListener("touchmove", preventTouchScroll, { passive: false });
    window.addEventListener("keydown", onActiveKeyDown);
    window.addEventListener("blur", onWindowBlur);
    options.onStart?.(started.payload);
    options.onMove?.(started.lastX, started.lastY, started.payload);
  }

  return {
    get active() {
      return active;
    },

    startPress(event: PointerEvent, payload: T, rowElement?: HTMLElement | null): void {
      if (!event.isPrimary || event.button !== 0 || pending !== undefined || active !== undefined) return;
      clearEscapedPointer();
      const rect =
        rowElement?.getBoundingClientRect() ??
        (event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : undefined);
      const width = rect !== undefined ? Math.min(rect.width, 320) : 240;
      const offsetX = rect !== undefined ? Math.min(Math.max(event.clientX - rect.left, 24), width - 24) : width / 2;
      const offsetY = rect !== undefined ? Math.min(Math.max(event.clientY - rect.top, 16), 36) : 24;
      pending = {
        pointerId: event.pointerId,
        payload,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        width,
        offsetX,
        offsetY,
      };
      window.addEventListener("pointermove", onPendingMove, { passive: true });
      window.addEventListener("pointerup", onPendingEnd);
      window.addEventListener("pointercancel", onPendingEnd);
      holdTimer = setTimeout(activate, HOLD_MS);
    },

    cancel(): void {
      clearPending();
      clearEscapedPointer();
      clearClickSuppression();
      if (active !== undefined) {
        finishActive("cancel");
      }
    },
  };
}

/**
 * A graph picture's camera: where it looks and how near, moved by the wheel, a drag, the keys and the toolbar's
 * buttons. It hides when the camera is fitted, kept, put back and brought to a chosen idea, as `CanvasMode` promises.
 */
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type { Camera } from "../../../../core";
import type { Layout } from "./layout";
import type { CanvasMode } from "./GraphCanvas";

const MIN_K = 0.15;
const MAX_K = 3;
const FIT_K = 3;
const clamp = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const PAN_BY_KEY: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [48, 0],
  ArrowRight: [-48, 0],
  ArrowUp: [0, 48],
  ArrowDown: [0, -48],
};

export interface CameraView {
  /** The picture's box: its size is measured, and the wheel is heard on it. */
  readonly box: RefObject<HTMLDivElement | null>;
  readonly size: { readonly width: number; readonly height: number };
  readonly camera: Camera;
  /** Chooses an idea from inside the picture: it is in view already, so the camera is not brought to it. */
  choose(idea: string | null): void;
  /** For the picture itself: a drag pans (a click without one chooses the background), and keys pan and zoom. */
  readonly gestures: {
    onPointerDown(e: PointerEvent): void;
    onPointerMove(e: PointerEvent): void;
    onPointerUp(): void;
    onKeyDown(e: KeyboardEvent): void;
  };
}

/** The camera on `layout`, whose structure is `signature`. Only the `ideas` mode zooms, pans and is remembered. */
export function useCamera(mode: CanvasMode, layout: Layout, signature: string): CameraView {
  const ideas = mode.kind === "ideas" ? mode : null;
  const compact = ideas === null;
  const selected = ideas?.selected ?? null;
  const memory = ideas?.memory;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { width, height } = size;
  // Taken as the picture opens: a camera kept on another structure (an area opened since, say) is not put back.
  const [restored] = useState(() => (memory?.camera?.layout === signature ? memory.camera.at : null));
  const [camera, setCamera] = useState<Camera>(restored ?? { x: 0, y: 0, k: 1 });
  const restoring = useRef(false);
  useLayoutEffect(() => {
    restoring.current = restored != null;
  }, [restored]);
  const keep = useEffectEvent((at: Camera) => memory?.keep({ at, layout: signature }));
  useEffect(() => keep(camera), [camera]);
  const fitted = useRef<Layout | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (width === 0 || height === 0) return;
    const { bounds } = layout;
    const pad = compact ? 16 : 72; // room for a cluster's name under it, clear of the pane's foot
    const k = clamp(
      Math.min((width - pad * 2) / bounds.width, (height - pad * 2) / bounds.height, compact ? MAX_K : FIT_K),
    );
    setCamera({
      k,
      x: width / 2 - (bounds.x + bounds.width / 2) * k,
      y: height / 2 - (bounds.y + bounds.height / 2) * k,
    });
  }, [layout, width, height, compact]);

  // Fitted when the picture first has a size or the layout changes; a resize alone must not undo the learner's zoom.
  useLayoutEffect(() => {
    if (fitted.current === layout || width === 0) return;
    fitted.current = layout;
    if (restoring.current) restoring.current = false;
    else fit();
  }, [layout, width, fit]);

  // The inspector narrows and widens the picture: keep its centre, and bring a chosen idea under the panel into view.
  // Only a resize does this, so the chosen idea is read as an event, not a dependency.
  const selectedNode = useEffectEvent(() => (selected ? layout.nodes.find((n) => n.id === selected) : undefined));
  const last = useRef(size);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { width, height };
    if (width === 0 || height === 0) return;
    const node = selectedNode();
    setCamera((c) => {
      const moved =
        before.width > 0 && before.height > 0
          ? { ...c, x: c.x + (width - before.width) / 2, y: c.y + (height - before.height) / 2 }
          : c;
      if (!node) return moved;
      const x = node.x * moved.k + moved.x;
      const y = node.y * moved.k + moved.y;
      const margin = 48;
      const inside = x >= margin && x <= width - margin && y >= margin && y <= height - margin;
      return inside ? moved : { ...moved, x: width / 2 - node.x * moved.k, y: height / 2 - node.y * moved.k };
    });
  }, [width, height]);

  const zoomAt = useCallback((factor: number, at: { x: number; y: number }) => {
    setCamera((c) => {
      const k = clamp(c.k * factor);
      return { k, x: at.x - ((at.x - c.x) * k) / c.k, y: at.y - ((at.y - c.y) * k) / c.k };
    });
  }, []);

  useImperativeHandle(
    ideas?.tools.camera,
    () => ({
      zoomIn: () => zoomAt(1.25, { x: width / 2, y: height / 2 }),
      zoomOut: () => zoomAt(0.8, { x: width / 2, y: height / 2 }),
      fit,
    }),
    [zoomAt, fit, width, height],
  );

  // A wheel must not scroll the page: React's handler is passive, so it is attached here.
  useEffect(() => {
    const el = box.current;
    if (!el || compact) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, compact]);

  // A selection from outside the picture centres that idea (in a picture with a memory); one made here (`clicked`) is
  // already in view, and a camera just put back is not moved.
  const follows = memory !== undefined;
  const [centre, setCentre] = useState<{ id: string; n: number } | null>(null);
  const clicked = useRef(false);
  const keepCamera = useRef(restored !== null);
  useEffect(() => {
    if (follows && selected && !clicked.current && !keepCamera.current)
      setCentre((c) => ({ id: selected, n: (c?.n ?? 0) + 1 }));
    clicked.current = false;
    keepCamera.current = false;
  }, [selected, follows]);
  const choose = (id: string | null) => {
    if (!ideas) return;
    clicked.current = id !== ideas.selected;
    ideas.choose(id);
  };

  // Only a new request centres: a resize or a new layout must not pull the picture back.
  const [centred, setCentred] = useState(0);
  if (centre && centre.n !== centred && width > 0) {
    setCentred(centre.n);
    const node = layout.nodes.find((n) => n.id === centre.id);
    if (node)
      setCamera((c) => ({
        k: Math.max(c.k, 1),
        x: width / 2 - node.x * Math.max(c.k, 1),
        y: height / 2 - node.y * Math.max(c.k, 1),
      }));
  }

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const gestures: CameraView["gestures"] = {
    onPointerDown(e) {
      if (compact || e.button !== 0) return;
      drag.current = { x: e.clientX, y: e.clientY, moved: false };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove(e) {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      d.x = e.clientX;
      d.y = e.clientY;
      setCamera((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
    },
    onPointerUp() {
      const moved = drag.current?.moved;
      drag.current = null;
      if (moved === false) choose(null);
    },
    onKeyDown(e) {
      const centreOf = { x: width / 2, y: height / 2 };
      const pan = e.target === e.currentTarget ? PAN_BY_KEY[e.key] : undefined;
      if (pan) setCamera((c) => ({ ...c, x: c.x + pan[0], y: c.y + pan[1] }));
      else if (e.key === "+" || e.key === "=") zoomAt(1.25, centreOf);
      else if (e.key === "-") zoomAt(0.8, centreOf);
      else if (e.key === "0") fit();
      else return;
      e.preventDefault();
    },
  };

  return { box, size, camera, choose, gestures };
}

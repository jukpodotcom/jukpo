/**
 * Draws any Lucide icon by name. The drawings (every icon's lines, one JSON file
 * from `lucide-static`) are a chunk of their own, fetched the first time something
 * shows an icon and kept; until then an icon is a faint rounded square of its size. So the
 * window does not carry 2,000 drawings it never shows, and the picker can offer them all.
 */
import { createElement, useEffect, useState, type CSSProperties } from "react";

type Node = readonly [tag: string, attrs: object];
type Nodes = Readonly<Record<string, readonly Node[]>>;

let loaded: Nodes | null = null;
let loading: Promise<void> | null = null;
const waiting = new Set<() => void>();

/** The file's own drawings, each a tag and its attributes, kept as far as they have that shape. */
function nodesOf(raw: Readonly<Record<string, readonly (readonly unknown[])[]>>): Nodes {
  return Object.fromEntries(
    Object.entries(raw).map(([name, parts]) => [
      name,
      parts.flatMap(([tag, attrs]): Node[] =>
        typeof tag === "string" && typeof attrs === "object" && attrs ? [[tag, attrs]] : [],
      ),
    ]),
  );
}

function load(): void {
  if (loaded || loading) return;
  loading = import("lucide-static/icon-nodes.json").then((m) => {
    loaded = nodesOf(m.default);
    for (const w of waiting) w();
  });
}

/** The drawings once they have arrived (null until then); asks for them. */
export function useIconNodes(): Nodes | null {
  const [, again] = useState(0);
  useEffect(() => {
    if (loaded) return;
    const on = () => again((n) => n + 1);
    waiting.add(on);
    load();
    return () => void waiting.delete(on);
  }, []);
  return loaded;
}

export function Lucide({ name, className, style }: { name: string; className?: string; style?: CSSProperties }) {
  const nodes = useIconNodes();
  const parts = nodes?.[name];
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
    >
      {!parts && <rect x="4" y="4" width="16" height="16" rx="4" opacity={0.2} />}
      {parts?.map(([tag, attrs], i) => {
        return createElement(tag, { key: i, ...attrs });
      })}
    </svg>
  );
}

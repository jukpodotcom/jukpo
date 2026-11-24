/**
 * The record folder's summary: the first thing the UI asks the core, which
 * proves the shape (UI, core, port, adapter) end to end.
 *
 * Hides: how the summary is worked out. The UI shows `text` and may rely on
 * `entries` being sorted by name.
 */
import type { DirEntry, Port } from "../port";

export interface HomeSummary {
  readonly entries: readonly DirEntry[];
  /** One line a person can read, e.g. "3 items: a.txt, notes/, z.md". */
  readonly text: string;
}

export async function summariseHome(port: Port): Promise<HomeSummary> {
  const entries = await port.record.list("");
  const names = entries.map((e) => (e.kind === "dir" ? `${e.name}/` : e.name));
  const text =
    entries.length === 0
      ? "The record folder is empty."
      : `${entries.length} ${entries.length === 1 ? "item" : "items"}: ${names.join(", ")}`;
  return { entries, text };
}

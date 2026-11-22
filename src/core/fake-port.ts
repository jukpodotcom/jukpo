/** An in-memory port for tests of the core. Folders are implied by file paths. */
import type { DirEntry, Port } from "./port";

export function fakePort(files: Record<string, string> = {}, now = 0): Port {
  const store = new Map(Object.entries(files));
  const prefix = (p: string) => (p === "" ? "" : `${p.replace(/\/$/, "")}/`);
  return {
    clock: { now: () => now },
    files: {
      async readText(path) {
        return store.get(path) ?? null;
      },
      async writeText(path, text) {
        store.set(path, text);
      },
      async list(path) {
        const pre = prefix(path);
        const seen = new Map<string, DirEntry>();
        for (const key of store.keys()) {
          if (!key.startsWith(pre)) continue;
          const rest = key.slice(pre.length);
          const slash = rest.indexOf("/");
          const name = slash === -1 ? rest : rest.slice(0, slash);
          seen.set(name, { name, kind: slash === -1 ? "file" : "dir" });
        }
        return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      },
      async remove(path) {
        const pre = prefix(path);
        for (const key of [...store.keys()]) if (key === path || key.startsWith(pre)) store.delete(key);
      },
      async exists(path) {
        const pre = prefix(path);
        return store.has(path) || [...store.keys()].some((k) => k.startsWith(pre));
      },
    },
  };
}

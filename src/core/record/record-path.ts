/**
 * How a path into the record's files is spelt: names joined by "/", none of them empty, "." or "..", and none holding a
 * "\"; "" is the record's root. The core builds every record path this way (port.ts), and the bridge and the adapter
 * refuse any other spelling.
 *
 * Hides: why there is one spelling. Each rule on a record path (the erasure rule's `writeGuard`, erase.ts) reads it name
 * by name, and so must the file system that carries it out: a "\" is a separator on Windows and part of a name elsewhere,
 * and a ".." undoes whatever name came before it, so a path spelt otherwise could name one file to the rule and another
 * on disk.
 */

/** Whether `path` is a record path, spelt the one way (see above). */
export function isRecordPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    (path === "" ||
      path.split("/").every((name) => name !== "" && name !== "." && name !== ".." && !name.includes("\\")))
  );
}

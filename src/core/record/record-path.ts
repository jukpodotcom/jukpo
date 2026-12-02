/**
 * How a path into the record's files is spelt: names joined by "/", none empty, "." or "..", none holding a "\"; ""
 * is the root. The core builds every record path this way (port.ts), and the bridge and the adapter refuse any other.
 *
 * There is one spelling because every rule on a path (`writeGuard`, erase.ts) reads it name by name, and so must the
 * file system: a "\" is a separator on Windows and ".." undoes the name before it, so another spelling could name one
 * file to the rule and another on disk.
 */

/** Whether `path` is a record path, spelt the one way (see above). */
export function isRecordPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    (path === "" ||
      path.split("/").every((name) => name !== "" && name !== "." && name !== ".." && !name.includes("\\")))
  );
}

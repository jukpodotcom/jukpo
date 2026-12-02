/**
 * How a path into the record's files is spelt: names joined by "/", none empty, "." or "..", none holding a "\"; "" is
 * the root. The core builds every path this way and the bridge and adapter refuse any other, because a "\" is a
 * separator on Windows and ".." undoes the name before it, so another spelling could name one file to a rule and
 * another on disk.
 */

/** Whether `path` is a record path, spelt the one way (see above). */
export function isRecordPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    (path === "" ||
      path.split("/").every((name) => name !== "" && name !== "." && name !== ".." && !name.includes("\\")))
  );
}

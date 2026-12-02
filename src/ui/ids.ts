/**
 * Narrowing a plain string, such as a graph node's id or a list's selected value, to the core's typed id of one kind.
 *
 * Hides: how an id's prefix names its kind (the core's `ids`); a caller relies only on the guard.
 */
export function isIdOf<P extends string>(prefix: P, value: string | null | undefined): value is `${P}_${string}` {
  return typeof value === "string" && value.startsWith(`${prefix}_`);
}

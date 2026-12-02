/**
 * What an entity's id names, recovered from its prefix: the fold keys every entity by a plain string, and an id's
 * prefix (ids.ts) is the only thing that says whether it is an idea, an area or a key point.
 */
import type { Id } from "../ids";

export const hasPrefix = <P extends string>(prefix: P, id: string): id is Id<P> => id.startsWith(`${prefix}_`);

/** `id` as an id of `prefix`'s kind; an id of another kind is a bug in the caller, so it throws. */
export function withPrefix<P extends string>(prefix: P, id: string): Id<P> {
  if (!hasPrefix(prefix, id)) throw new Error(`"${id}" is not an id of kind ${prefix}`);
  return id;
}

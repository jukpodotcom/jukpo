/**
 * Ids: a prefix, "_", then 12 characters of lowercase Crockford base 32
 * (0-9 a-z without i l o u), which is 60 random bits. Example: "i_7k2m9x4qh8c3".
 *
 * Hides: how an id is made and checked. What a caller may rely on:
 * - An id is random, never made from a name or a time, so renaming touches one
 *   field and moves no file, and two devices never need to agree on one.
 *   60 bits make a collision negligible.
 * - Lowercase and a small alphabet keep an id safe as a file name on
 *   case-insensitive file systems. The prefix says what kind of thing it names,
 *   so code can refuse an id of the wrong kind: `isId("i", x)`. Every id that
 *   becomes part of a path is checked this way first.
 * - Ids are unique across the whole record, so an idea or key point keeps its
 *   id if it ever moves to another Space.
 * - Randomness comes in through `RandomPort`; the core has no source of its own.
 */
import type { RandomPort } from "./port";

export type Id<P extends string> = `${P}_${string}`;
export type RecordId = Id<"r">;
export type DeviceId = Id<"d">;
export type SpaceId = Id<"s">;
export type AreaId = Id<"a">;
export type IdeaId = Id<"i">;
export type KeyPointId = Id<"k">;
export type MustHaveId = Id<"m">;
export type WrongId = Id<"w">;
export type CardId = Id<"c">;
export type QuestionId = Id<"q">;
export type OptionId = Id<"o">;
export type EventId = Id<"e">;
export type BridgeId = Id<"b">;
export type SittingId = Id<"t">;
export type ChecklistId = Id<"x">;
/** A sidebar folder: it lives in the device folder, never in the record. */
export type FolderId = Id<"f">;
/** Milliseconds since the Unix epoch, UTC. */
export type Time = number;

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const LENGTH = 12;
const SHAPE = /^[0-9a-hjkmnp-tv-z]{12}$/;

export function newId<P extends string>(prefix: P, random: RandomPort): Id<P> {
  // 256 is a multiple of 32, so the low five bits of a random byte are uniform.
  const bytes = random.bytes(LENGTH);
  let body = "";
  for (let i = 0; i < LENGTH; i++) body += ALPHABET[(bytes[i] ?? 0) & 31];
  return `${prefix}_${body}`;
}

export function isId<P extends string>(prefix: P, value: unknown): value is Id<P> {
  return typeof value === "string" && value.startsWith(`${prefix}_`) && SHAPE.test(value.slice(prefix.length + 1));
}

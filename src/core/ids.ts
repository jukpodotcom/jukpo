/**
 * Ids: a prefix, "_", then 12 random lowercase base-32 characters ("i_7k2m9x4qh8c3"), never made from a name or a time,
 * so renaming moves no file. Lowercase keeps it safe as a file name on case-insensitive systems; `isId` refuses the
 * wrong kind, and every id that becomes part of a path is checked with it. Ids are unique across the record, so an idea
 * keeps its id when it moves Space.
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
/** A target: one thing understanding a key point lets a person do, which a question is written for. */
export type TargetId = Id<"g">;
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
  // 256 is a multiple of 32, so the low five bits are uniform.
  const bytes = random.bytes(LENGTH);
  let body = "";
  for (let i = 0; i < LENGTH; i++) body += ALPHABET[(bytes[i] ?? 0) & 31];
  return `${prefix}_${body}`;
}

export function isId<P extends string>(prefix: P, value: unknown): value is Id<P> {
  return typeof value === "string" && value.startsWith(`${prefix}_`) && SHAPE.test(value.slice(prefix.length + 1));
}

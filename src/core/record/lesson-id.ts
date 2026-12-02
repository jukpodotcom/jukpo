/**
 * LessonId: the identity of one written lesson, as every caller outside the
 * record sees it. It can be kept, compared for equality and handed back to the
 * record (to say which lesson a card was read in, a check was made of, a
 * highlight sits on, or what a rewrite must still find current); nothing else.
 *
 * Hides: what a lesson is on disk. Its value is the hash of its file, which is
 * what the record's events carry, so the format does not change; and which
 * idea's folder holds that file (a split's part shows the lesson of the idea
 * it came from) is replay's private knowledge (`lessonHomes` in replay.ts). A
 * caller cannot make an id (only the record does, from a hash it wrote or
 * read), cannot take a path or a hash out of one, and cannot pass a hash where
 * an id is wanted.
 */
import { isHash, type Hash } from "./sha256";

declare const lessonBrand: unique symbol;
export type LessonId = Hash & { readonly [lessonBrand]: true };

/** Record-side only: the lesson whose file has this hash. */
export function lessonId(file: Hash): LessonId {
  if (!isLessonId(file)) throw new Error(`A lesson's id is the hash of its file, not "${file}"`);
  return file;
}

const isLessonId = (file: Hash): file is LessonId => isHash(file);

/** Record-side only: the hash of the lesson's file (what events carry and `readContent` looks for). */
export const fileOf = (lesson: LessonId): Hash => lesson;

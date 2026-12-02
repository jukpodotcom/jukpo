/**
 * The identity of one written lesson, as every caller outside the record sees it: it can be kept, compared and handed
 * back to the record, nothing else. Only the record makes one (from a hash it wrote or read); a caller cannot take a
 * path or a hash out of it or pass a hash where an id is wanted.
 *
 * Its value is the hash of the lesson's file. Which idea's folder holds that file is replay's private knowledge
 * (`lessonHomes` in replay.ts).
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

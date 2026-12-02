/**
 * The unsent draft of a typed answer: what a learner has typed and not sent,
 * kept in the device folder (`drafts/<ideaId>.json`, never synced) so leaving
 * the idea or closing the window loses nothing. And a lesson's first guess at
 * its opening problem, kept beside the drafts (`drafts/<ideaId>.guess.json`,
 * never synced): it is neither an answer nor evidence, so it never reaches the
 * record.
 *
 * Hides: the files' names and shape, and that a draft belongs to one question
 * and a guess to one lesson (its id: a rewritten lesson asks a different
 * problem, so the old guess reads as ""). Each names its Space, so the drafts
 * and guesses of a Space erased on any device can be found after its folder
 * (and with it, which ideas were its) is gone: `forgetSpaceDrafts`.
 *
 * What a caller may rely on: `readDraft` and `readGuess` never throw and answer
 * "" for no file, a file that is not ours, or one written for another question
 * or lesson (it moved on, so the text is no use); writing blank text removes
 * the file instead; a write that fails is not an error (a draft or a guess is
 * a convenience, never the record).
 */
import type { DeviceFiles } from "../port";
import { isId, type IdeaId, type QuestionId, type SpaceId } from "../ids";
import type { LessonId } from "../types";
import { DRAFTS_FOLDER } from "../device/device-files";
import { removeAll } from "../device/forget-once";

type Files = Pick<DeviceFiles, "readText" | "writeText" | "remove">;

const FOLDER = DRAFTS_FOLDER;
/** The two texts kept per idea: each one's file name ending, and the field naming what it belongs to. */
const KEPT = {
  draft: { ending: ".json", owner: "question" },
  guess: { ending: ".guess.json", owner: "lesson" },
} as const;
type Kept = keyof typeof KEPT;

const pathOf = (kept: Kept, idea: IdeaId): string => `${FOLDER}/${idea}${KEPT[kept].ending}`;

/** The text kept for `idea`, if it belongs to `owner` (the question or the lesson it was written for); else "". */
async function readKept(device: Pick<Files, "readText">, kept: Kept, idea: IdeaId, owner: string): Promise<string> {
  try {
    const raw: unknown = JSON.parse((await device.readText(pathOf(kept, idea))) ?? "null");
    if (typeof raw !== "object" || raw === null) return "";
    const o = raw as Record<string, unknown>;
    return o[KEPT[kept].owner] === owner && typeof o["text"] === "string" ? o["text"] : "";
  } catch {
    return "";
  }
}

async function writeKept(
  device: Files,
  kept: Kept,
  idea: IdeaId,
  owner: string,
  text: string,
  space?: SpaceId,
): Promise<void> {
  try {
    if (text.trim() === "") await device.remove(pathOf(kept, idea));
    else
      await device.writeText(
        pathOf(kept, idea),
        JSON.stringify({ [KEPT[kept].owner]: owner, text, ...(space ? { space } : {}) }),
      );
  } catch {
    // A draft or a guess is a convenience.
  }
}

export const readDraft = (device: Pick<Files, "readText">, idea: IdeaId, question: QuestionId): Promise<string> =>
  readKept(device, "draft", idea, question);
export const writeDraft = (
  device: Files,
  idea: IdeaId,
  question: QuestionId,
  text: string,
  space?: SpaceId,
): Promise<void> => writeKept(device, "draft", idea, question, text, space);

// A draft left behind is only an unsent text that is shown again; removing it is a courtesy.
export const clearDraft = (device: Pick<Files, "remove">, idea: IdeaId): Promise<void> =>
  device.remove(pathOf("draft", idea)).catch(() => undefined);

export const readGuess = (device: Pick<Files, "readText">, idea: IdeaId, lesson: LessonId): Promise<string> =>
  readKept(device, "guess", idea, lesson);
export const writeGuess = (
  device: Files,
  idea: IdeaId,
  lesson: LessonId,
  text: string,
  space?: SpaceId,
): Promise<void> => writeKept(device, "guess", idea, lesson, text, space);

/** Whether `name` is a draft's or a guess's file name, for an idea of any id. */
const isKeptName = (name: string): boolean =>
  Object.values(KEPT).some(({ ending }) => name.endsWith(ending) && isId("i", name.slice(0, -ending.length)));

/** The drafts and guesses (their paths in the device folder) that name one of `spaces`; one that names none is never among them. */
async function draftsOf(
  device: Pick<DeviceFiles, "list" | "readText">,
  spaces: ReadonlySet<string>,
): Promise<string[]> {
  const out: string[] = [];
  // A folder that is not there lists as empty; one that cannot be listed is a failure.
  for (const f of await device.list(FOLDER)) {
    if (f.kind !== "file" || !isKeptName(f.name)) continue;
    const path = `${FOLDER}/${f.name}`;
    try {
      const raw: unknown = JSON.parse((await device.readText(path)) ?? "null");
      const space = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)["space"] : undefined;
      if (typeof space === "string" && spaces.has(space)) out.push(path);
    } catch {
      // not ours to judge
    }
  }
  return out;
}

/**
 * Forgets the drafts and guesses of Spaces erased from the record, whether this device erased them or sync did: tries every one,
 * and rejects if the folder could not be listed or any removal failed. How often it is asked, and what is said of a failure, is
 * the caller's (device/forget-once.ts).
 */
export async function forgetSpaceDrafts(
  device: Pick<DeviceFiles, "list" | "readText" | "remove">,
  spaces: ReadonlySet<string>,
): Promise<void> {
  await removeAll((await draftsOf(device, spaces)).map((path) => device.remove(path)));
}

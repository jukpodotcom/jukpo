/**
 * The unsent draft of a typed answer, and a lesson's first guess at its opening problem, kept in the device folder
 * (never synced). Neither is an answer or evidence, so neither reaches the record.
 *
 * Hides: the file names and shape, and that a draft belongs to one question and a guess to one lesson. Each names its
 * Space so `forgetSpaceDrafts` can find them after an erased Space's folder is gone.
 *
 * Callers may rely on: reads never throw and answer "" for no file, a foreign file, or one written for another question
 * or lesson; blank text removes the file; a failed write is not an error.
 */
import type { DeviceFiles } from "../port";
import { isId, type IdeaId, type QuestionId, type SpaceId } from "../ids";
import type { LessonId } from "../types";
import { DRAFTS_FOLDER } from "../device/device-files";
import { removeAll } from "../device/forget-once";
import { isObject } from "../record/schema";

type Files = Pick<DeviceFiles, "readText" | "writeText" | "remove">;

const FOLDER = DRAFTS_FOLDER;
const KEPT = {
  draft: { ending: ".json", owner: "question" },
  guess: { ending: ".guess.json", owner: "lesson" },
} as const;
type Kept = keyof typeof KEPT;

const pathOf = (kept: Kept, idea: IdeaId): string => `${FOLDER}/${idea}${KEPT[kept].ending}`;

async function readKept(device: Pick<Files, "readText">, kept: Kept, idea: IdeaId, owner: string): Promise<string> {
  try {
    const raw: unknown = JSON.parse((await device.readText(pathOf(kept, idea))) ?? "null");
    if (!isObject(raw)) return "";
    return raw[KEPT[kept].owner] === owner && typeof raw["text"] === "string" ? raw["text"] : "";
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
    // A draft or a guess is a convenience, never the record.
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

const isKeptName = (name: string): boolean =>
  Object.values(KEPT).some(({ ending }) => name.endsWith(ending) && isId("i", name.slice(0, -ending.length)));

async function draftsOf(
  device: Pick<DeviceFiles, "list" | "readText">,
  spaces: ReadonlySet<string>,
): Promise<string[]> {
  const out: string[] = [];
  for (const f of await device.list(FOLDER)) {
    if (f.kind !== "file" || !isKeptName(f.name)) continue;
    const path = `${FOLDER}/${f.name}`;
    try {
      const raw: unknown = JSON.parse((await device.readText(path)) ?? "null");
      const space = isObject(raw) ? raw["space"] : undefined;
      if (typeof space === "string" && spaces.has(space)) out.push(path);
    } catch {
      // Not ours to judge.
    }
  }
  return out;
}

/**
 * Forgets the drafts and guesses of Spaces erased from the record, here or by sync. Tries every one, and rejects if the
 * folder could not be listed or any removal failed; how often to ask is the caller's (device/forget-once.ts).
 */
export async function forgetSpaceDrafts(
  device: Pick<DeviceFiles, "list" | "readText" | "remove">,
  spaces: ReadonlySet<string>,
): Promise<void> {
  await removeAll((await draftsOf(device, spaces)).map((path) => device.remove(path)));
}

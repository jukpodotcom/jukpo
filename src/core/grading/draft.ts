/**
 * The unsent draft of a typed answer: what a learner has typed and not sent,
 * kept in the device folder (`drafts/<ideaId>.json`, never synced) so leaving
 * the idea or closing the window loses nothing.
 *
 * Hides: the file's name and shape, and that a draft belongs to one question.
 * Each draft names its Space, so the drafts of a Space erased on any device
 * can be found after its folder (and with it, which ideas were its) is gone:
 * `createDraftSweep`.
 *
 * What a caller may rely on: `readDraft` never throws and answers "" for no
 * file, a file that is not ours, or a draft written for another question (the
 * question moved on, so its draft is no use); `writeDraft` of blank text
 * removes the file instead; a write that fails is not an error (a draft is a
 * convenience, never the record).
 */
import type { DeviceFiles } from "../port";
import type { IdeaId, QuestionId, SpaceId } from "../ids";
import { forgetOnce } from "../device/forget-once";

type Files = Pick<DeviceFiles, "readText" | "writeText" | "remove">;
const path = (idea: IdeaId): string => `drafts/${idea}.json`;

export async function readDraft(device: Pick<Files, "readText">, idea: IdeaId, question: QuestionId): Promise<string> {
  try {
    const raw: unknown = JSON.parse((await device.readText(path(idea))) ?? "null");
    if (typeof raw !== "object" || raw === null) return "";
    const o = raw as Record<string, unknown>;
    return o["question"] === question && typeof o["text"] === "string" ? o["text"] : "";
  } catch {
    return "";
  }
}

export async function writeDraft(device: Files, idea: IdeaId, question: QuestionId, text: string, space?: SpaceId): Promise<void> {
  try {
    if (text.trim() === "") await device.remove(path(idea));
    else await device.writeText(path(idea), JSON.stringify({ question, text, ...(space ? { space } : {}) }));
  } catch {
    // A draft is a convenience.
  }
}

export const clearDraft = (device: Pick<Files, "remove">, idea: IdeaId): Promise<void> => device.remove(path(idea)).catch(() => undefined);

/**
 * A lesson's first guess at its opening problem, kept beside the drafts
 * (`drafts/<ideaId>.guess.json`, never synced): it is neither an answer nor
 * evidence, so it never reaches the record. It belongs to one lesson (its
 * file hash): a rewritten lesson asks a different problem, so the old guess
 * reads as "". Same promises as the drafts: never throws, blank removes.
 */
const guessPath = (idea: IdeaId): string => `drafts/${idea}.guess.json`;

export async function readGuess(device: Pick<Files, "readText">, idea: IdeaId, lesson: string): Promise<string> {
  try {
    const raw: unknown = JSON.parse((await device.readText(guessPath(idea))) ?? "null");
    if (typeof raw !== "object" || raw === null) return "";
    const o = raw as Record<string, unknown>;
    return o["lesson"] === lesson && typeof o["text"] === "string" ? o["text"] : "";
  } catch {
    return "";
  }
}

export async function writeGuess(device: Files, idea: IdeaId, lesson: string, text: string, space?: SpaceId): Promise<void> {
  try {
    if (text.trim() === "") await device.remove(guessPath(idea));
    else await device.writeText(guessPath(idea), JSON.stringify({ lesson, text, ...(space ? { space } : {}) }));
  } catch {
    // A guess is a convenience.
  }
}

/** The drafts and guesses (their paths in the device folder) that name one of `spaces`; one that names none is never among them. */
async function draftsOf(device: Pick<DeviceFiles, "list" | "readText">, spaces: ReadonlySet<string>): Promise<string[]> {
  const out: string[] = [];
  // A folder that is not there lists as empty; one that cannot be listed is a failure, tried again at the next sweep.
  for (const f of await device.list("drafts")) {
    if (f.kind !== "file" || !/^i_[0-9a-z]{12}(\.guess)?\.json$/.test(f.name)) continue;
    try {
      const raw: unknown = JSON.parse((await device.readText(`drafts/${f.name}`)) ?? "null");
      const space = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)["space"] : undefined;
      if (typeof space === "string" && spaces.has(space)) out.push(`drafts/${f.name}`);
    } catch {
      // not ours to judge
    }
  }
  return out;
}

/**
 * Forgets the drafts and guesses of Spaces erased from the record, whether this device erased them or sync did. Each Space's are
 * looked for until they are gone, then not again while the sweep lives (forget-once.ts), so a read of the record that finds
 * nothing newly erased reads no draft. Rejects if a removal failed; the next call tries again.
 */
export function createDraftSweep(device: Pick<DeviceFiles, "list" | "readText" | "remove">): { forgetSpaces(gone: ReadonlySet<string>): Promise<void> } {
  return {
    forgetSpaces: forgetOnce(async (spaces) => {
      for (const path of await draftsOf(device, spaces)) await device.remove(path);
    }),
  };
}

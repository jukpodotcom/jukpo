/**
 * The unsent draft of a typed answer: what a learner has typed and not sent,
 * kept in the device folder (`drafts/<ideaId>.json`, never synced) so leaving
 * the idea or closing the window loses nothing.
 *
 * Hides: the file's name and shape, and that a draft belongs to one question.
 * What a caller may rely on: `readDraft` never throws and answers "" for no
 * file, a file that is not ours, or a draft written for another question (the
 * question moved on, so its draft is no use); `writeDraft` of blank text
 * removes the file instead; a write that fails is not an error (a draft is a
 * convenience, never the record).
 */
import type { DeviceFiles } from "../port";
import type { IdeaId, QuestionId } from "../ids";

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

export async function writeDraft(device: Files, idea: IdeaId, question: QuestionId, text: string): Promise<void> {
  try {
    if (text.trim() === "") await device.remove(path(idea));
    else await device.writeText(path(idea), JSON.stringify({ question, text }));
  } catch {
    // A draft is a convenience.
  }
}

export const clearDraft = (device: Pick<Files, "remove">, idea: IdeaId): Promise<void> => device.remove(path(idea)).catch(() => undefined);

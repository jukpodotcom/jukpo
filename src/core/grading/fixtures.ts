/**
 * Test support for grading: a Space with one idea of two key points and a typed question, on a fake port. Not used by
 * the app.
 */
import { fakePort } from "../testing/fake-port";
import type { EventId, IdeaId, KeyPointId, QuestionId, SpaceId } from "../ids";
import type { ModelRef } from "../types";
import { openRecord, type LearningRecord } from "../record/record";
import type { SpaceHandle } from "../record/space";
import { createModels } from "../models/models";
import { TASKS } from "../tasks";

export const REF: ModelRef = { provider: "claude-code", model: "haiku" };

/** `rules` is the text of the device's rules.json, if any. */
export async function gradingWorld(rules?: string) {
  const port = fakePort();
  if (rules) await port.device.writeText("rules.json", rules);
  await port.models.setTier("standard", { provider: "claude", model: "haiku" });
  const record: LearningRecord = await openRecord(port);
  const space: SpaceId = await record.createSpace({ title: "Hashing" });
  const handle: SpaceHandle = record.space(space);
  const area = await handle.outline.addArea({ title: "Rings" });
  const idea: IdeaId = await handle.outline.addIdea(area, { title: "Consistent hashing", kind: "concept" });
  const k1: KeyPointId = await handle.outline.addKeyPoint(idea, "Only nearby keys move");
  const k2: KeyPointId = await handle.outline.addKeyPoint(idea, "They move to the new node");
  await handle.outline.addMustHave(k1, "keys between the new node and its predecessor");
  await handle.outline.addMustHave(k1, "no other key moves");
  await handle.outline.addMustHave(k2, "to the new node");
  const asked = async (): Promise<QuestionId> =>
    handle.teaching.addQuestion(
      {
        form: "typed",
        keyPoints: [k1, k2],
        type: "recall",
        prompt: "Which keys move when a node joins?",
        reference: "Only the keys between the new node and the one before it, to the new node.",
        taughtBy: { sentence: "Taught." },
      },
      REF,
    );
  const question = await asked();
  /** Records a typed answer from this device, as the answers service would. */
  const answer = (text: string, q: QuestionId = question, at?: number): Promise<EventId> => {
    if (at !== undefined) port.time.now = at;
    return handle.evidence.recordAttempt({
      idea,
      keyPoints: [k1, k2],
      question: q,
      prompt: "Which keys move when a node joins?",
      form: "typed",
      answer: { text },
      counts: "cold",
      via: "free",
      grades: [{ by: { kind: "learner" }, points: {} }],
    });
  };
  return {
    port,
    record,
    handle,
    space,
    idea,
    k1,
    k2,
    question,
    answer,
    asked,
    models: createModels(port.models, TASKS),
    script: (f: (task: string, user: string) => string | Error) => {
      port.models.script = (r) => {
        const out = f(r.task, r.messages[0]?.content ?? "");
        return out instanceof Error ? out : [out];
      };
    },
  };
}

/** A grading reply naming labels P1 and P2 for answer A1 (and A2, A3…). */
export const reply = (...answers: Record<string, { mark: string; quote?: string; error?: string }>[]): string =>
  JSON.stringify({ answers: answers.map((points, i) => ({ answer: `A${i + 1}`, points })) });

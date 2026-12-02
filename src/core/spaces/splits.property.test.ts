/**
 * Property: whatever was answered, an accepted split or merge keeps every attempt on every key point, and the levels
 * afterwards are what `splitLevels` / `mergeLevels` said before (which is `levelsOf` of the points moved).
 * JUKPO_PROP_RUNS=1000 for a long soak.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fakePort } from "../testing/fake-port";
import { learningOf } from "../learning";
import { mergeLevels, splitLevels } from "../learning/size";
import { openRecord } from "../record/record";
import type { KeyPointId } from "../ids";
import type { IdeaView } from "../record/replay";
import type { Mark } from "../types";

const RUNS = Number(process.env["JUKPO_PROP_RUNS"] ?? 40);
const DAY = 86_400_000;
const marks: Mark[] = ["gotIt", "mostly", "partly", "notYet"];

const scenario = fc.record({
  points: fc.integer({ min: 2, max: 6 }),
  split: fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }),
  answers: fc.array(
    fc.record({
      point: fc.nat(5),
      mark: fc.constantFrom(...marks),
      days: fc.integer({ min: 0, max: 20 }),
      typed: fc.boolean(),
    }),
    { maxLength: 14 },
  ),
});

describe("a split then a merge", () => {
  it("lose no evidence, and the levels are what the proposal said", async () => {
    let q = 0;
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const port = fakePort({}, { now: 1_000 * DAY });
        const record = await openRecord(port);
        const id = await record.createSpace({ title: "S" });
        const space = record.space(id);
        const [area] = (await space.outline.batch.addAreas([{ title: "A" }]))!;
        const idea = await space.outline.addIdea(area!, { title: "I", kind: "concept" });
        const kps: KeyPointId[] = [];
        for (let n = 0; n < s.points; n++) kps.push(await space.outline.addKeyPoint(idea, `P${n}`));
        const file = await space.teaching.setLesson(idea, {
          opener: { kind: "hook", text: "h" },
          cards: [{ text: "c", keyPoints: kps }],
          by: { provider: "claude-code", model: "y" },
        });
        await space.outline.set(idea, {
          opened: true,
          progress: { lesson: file, card: (await space.teaching.lesson(idea))!.cards[0]!.card },
        } as never);
        for (const a of s.answers) {
          port.time.now += a.days * DAY;
          const kp = kps[a.point % s.points]!;
          const text = "some typed words here";
          await space.evidence.recordAttempt({
            idea,
            keyPoints: [kp],
            question: `q_00000000${String(++q).padStart(4, "0")}` as never,
            prompt: "p",
            form: a.typed ? "typed" : "tap",
            answer: a.typed ? { text } : { options: [] },
            counts: "cold",
            via: "sitting",
            grades: a.typed
              ? [
                  { by: { kind: "learner" as const }, points: { [kp]: { mark: a.mark } } },
                  {
                    by: { kind: "model" as const, provider: "claude-code" as const, model: "y" },
                    points: { [kp]: { mark: a.mark, quote: text } },
                  },
                ]
              : [{ by: { kind: "code" }, points: { [kp]: { mark: a.mark } } }],
          });
        }
        const evidenceOf = (ideas: IdeaView[]) =>
          new Map(ideas.flatMap((i) => i.keyPoints).map((k) => [k.id, k.evidence.map((e) => e.id)] as const));
        const ideasOf = async () => (await space.state()).areas.flatMap((a) => a.ideas);
        const before = await ideasOf();
        const want = evidenceOf(before);

        // A split into two (each part non-empty).
        const left = kps.filter((_, n) => s.split[n]);
        const right = kps.filter((_, n) => !s.split[n]);
        fc.pre(left.length > 0 && right.length > 0);
        const promised = splitLevels(before[0]!, [left, right], record.rules, port.time.now);
        const [a, b] = await space.outline.reshape.splitIdea(idea, [
          { title: "L", keyPoints: left },
          { title: "R", keyPoints: right },
        ]);
        const split = await ideasOf();
        expect(evidenceOf(split)).toEqual(want);
        const lv = learningOf(await space.state(), record.rules, port.time.now);
        expect([lv.ideas.get(a!)!.level, lv.ideas.get(b!)!.level]).toEqual(promised);

        // And back: a merge of the second into the first.
        const [ia, ib] = [split.find((i) => i.id === a)!, split.find((i) => i.id === b)!];
        const said = mergeLevels(ib, ia, record.rules, port.time.now);
        await space.outline.reshape.mergeIdeas([b!], a!);
        const merged = await ideasOf();
        expect(evidenceOf(merged)).toEqual(want);
        const after = learningOf(await space.state(), record.rules, port.time.now);
        expect(after.ideas.get(a!)!.level).toBe(said.after);
      }),
      { numRuns: RUNS },
    );
  });
});

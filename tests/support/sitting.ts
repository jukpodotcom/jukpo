/**
 * A Space for the sitting's tests and screens: ideas whose lessons and banks are in the record, back-dated as the test
 * says.
 */
import type { Seeder } from "./seed";
import { MODEL } from "./ring";

const DAY = 86_400_000;

export interface IdeaSpec {
  title: string;
  /** The lesson's cards were all read this many days ago (null: never opened). */
  readDaysAgo: number | null;
  /** Only the first two of its three cards were read (a lesson in progress). */
  half?: boolean;
  /** The lesson opens by asking for the learner's take (a viewpoint) instead of a problem. */
  take?: boolean;
  /** Cold tap successes, this many days back each. */
  successesDaysAgo?: number[];
}

export async function sittingSpace(s: Seeder, specs: IdeaSpec[], title = "Hashing"): Promise<string> {
  const now = Date.now();
  const id = await s.space(title, {}, now - 300 * DAY);
  const handle = s.record.space(id as never);
  const area = await handle.outline.addArea({ title: "Partitioning" });
  for (const spec of specs) {
    const idea = await handle.outline.addIdea(area, { title: spec.title, kind: "concept" });
    const kp = await handle.outline.addKeyPoint(idea, `${spec.title} in a sentence`);
    const tap = (n: number, card?: number) => ({
      keyPoints: [kp],
      asks: (["classify", "recall", "critique"] as const)[n % 3]!,
      form: "tap" as const,
      shape: "choose" as const,
      taughtBy: { sentence: "Taught." },
      ...(card === undefined ? { target: 0 } : { card }),
      prompt: `${spec.title}: which is right (${n})?`,
      options: [{ text: `Right ${n}` }, { text: `Wrong ${n}`, feedback: "Not that." }],
      key: [0],
    });
    await handle.teaching.setTeaching(idea, {
      lesson: {
        opener: spec.take
          ? { kind: "take", text: `What is your take on ${spec.title}?` }
          : { kind: "problem", text: `A problem about ${spec.title}.` },
        cards: [
          { text: `${spec.title} card one says **keys** move.`, keyPoints: [kp] },
          { text: `${spec.title} card two says few move.`, keyPoints: [kp] },
          { text: `${spec.title} card three sums up.`, keyPoints: [kp] },
        ],
        by: MODEL,
      },
      criteria: [
        {
          keyPoint: kp,
          mustHaves: ["only nearby keys"],
          wrongs: [{ text: "all keys", why: "That is mod N." }],
          targets: [{ kind: "term" as const, claim: "c", shows: [0], taughtBy: { sentence: "Taught." } }],
        },
      ],
      checklist: [],
      questions: [
        {
          questions: [
            tap(1, 0),
            tap(2, 1),
            tap(3),
            tap(4),
            tap(5),
            tap(6),
            tap(7),
            {
              keyPoints: [kp],
              // A type the taps ask too, so practice does not prefer it as the one type not yet asked.
              asks: "critique",
              target: 0,
              form: "typed",
              taughtBy: { sentence: "Taught." },
              prompt: `Explain ${spec.title}.`,
              reference: "Only nearby keys move.",
            },
          ],
          by: MODEL,
        },
      ],
    });
    if (spec.readDaysAgo !== null) {
      s.clock.now = now - spec.readDaysAgo * DAY;
      await handle.outline.set(idea, { opened: true });
      const lesson = (await handle.teaching.lesson(idea))!;
      for (const c of spec.half ? lesson.cards.slice(0, 2) : lesson.cards)
        await handle.outline.set(idea, { progress: { lesson: lesson.id, card: c.card } });
    }
    const bank = (await handle.state()).areas[0]!.ideas.find((i) => i.id === idea)!.keyPoints[0]!.bank.filter(
      (q) => q.form === "tap" && q.card === undefined,
    );
    for (const [n, ago] of (spec.successesDaysAgo ?? []).entries()) {
      s.clock.now = now - ago * DAY;
      await handle.evidence.recordAttempt({
        idea,
        keyPoints: [kp],
        question: bank[n]!.id,
        prompt: "p",
        form: "tap",
        answer: { options: [] },
        counts: "cold",
        via: "free",
        grades: [{ by: { kind: "code" }, points: { [kp]: { mark: "gotIt" } } }],
      });
    }
  }
  return id;
}

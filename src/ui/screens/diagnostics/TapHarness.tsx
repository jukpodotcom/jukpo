/**
 * A stand-in host for the tap components, for developers, the e2e tests and
 * the screens, apart from the idea page and sittings that host them. It is reached from the
 * diagnostics page (an unpackaged app started with JUKPO_DIAGNOSTICS=1), never
 * in a normal window. It does what a host does: lays a question out once per
 * showing, keeps the answer so far, checks it and shows the feedback. Its
 * questions are samples, not content.
 */
import { useMemo, useState } from "react";
import {
  answerOf,
  checkTap,
  kindOf,
  layoutTap,
  startingAnswer,
  tapGrade,
  type DraftAnswer,
  type OptionId,
  type RandomPort,
  type TapQuestion,
  type TapResult,
} from "../../../core";
import { Button } from "../../components/Button";
import { StepCard } from "../../components/StepCard";
import { ReasonFeedback } from "../../learn/ReasonFeedback";
import { TapAsk } from "../../learn/TapAsk";

/** A repeatable source of bytes (mulberry32), so a screen of the harness is the same every time. */
function seeded(seed: number): RandomPort {
  let a = seed >>> 0;
  return {
    bytes: (count) => {
      const out = new Uint8Array(count);
      for (let i = 0; i < count; i++) {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        out[i] = ((t ^ (t >>> 14)) >>> 0) & 255;
      }
      return out;
    },
  };
}

const q = (n: string): TapQuestion["id"] => `q_${n.padStart(12, "0")}`;
const k = (n: string): TapQuestion["keyPoints"][number] => `k_${n.padStart(12, "0")}`;
const o = (n: string): OptionId => `o_${n.padStart(12, "0")}`;
const base = {
  keyPoints: [k("1")],
  type: "recall" as const,
  taughtBy: { sentence: "Taught in the lesson." },
  form: "tap" as const,
};

export const SAMPLES: TapQuestion[] = [
  {
    ...base,
    id: q("1"),
    shape: "choose",
    prompt: "Which change moves the fewest keys?",
    options: [
      { id: o("1"), text: "Going from mod 8 to mod 9", feedback: "Changing the modulus moves almost every key." },
      { id: o("2"), text: "Adding a node to a ring" },
      { id: o("3"), text: "Doubling the partitions", feedback: "Doubling the partitions moves half the keys." },
      { id: o("4"), text: "Rehashing with a new seed", feedback: "A new seed moves every key." },
    ],
    key: [o("2")],
  },
  {
    ...base,
    id: q("2"),
    shape: "spot",
    prompt: "Which step is wrong?",
    options: [
      { id: o("1"), text: "Hash the key onto the ring." },
      {
        id: o("2"),
        text: "Walk anticlockwise to the first node.",
        feedback: "Walk clockwise: the next node on the ring owns the key.",
      },
      { id: o("3"), text: "Store the key there." },
    ],
    key: [o("2")],
  },
  {
    ...base,
    id: q("3"),
    shape: "order",
    prompt: "Put adding a node in order.",
    options: [
      { id: o("1"), text: "Place the node on the ring" },
      { id: o("2"), text: "Find the keys it now owns" },
      { id: o("3"), text: "Move only those keys" },
    ],
    key: [o("1"), o("2"), o("3")],
  },
  {
    ...base,
    id: q("4"),
    shape: "match",
    prompt: "Match each scheme to its cost.",
    options: [
      { id: o("1"), text: "Mod N", side: "left" },
      { id: o("2"), text: "Ring", side: "left" },
      { id: o("3"), text: "Moves almost every key", side: "right" },
      { id: o("4"), text: "Moves about 1/N of the keys", side: "right" },
    ],
    key: [o("3"), o("4")],
  },
  {
    ...base,
    id: q("5"),
    shape: "sort",
    prompt: "Sort each change by how many keys it moves.",
    options: [
      { id: o("1"), text: "Going from mod 8 to mod 9", side: "left" },
      { id: o("2"), text: "Adding a node to a ring", side: "left" },
      { id: o("3"), text: "Rehashing with a new seed", side: "left" },
      { id: o("4"), text: "Removing a node from a ring", side: "left" },
      { id: o("5"), text: "Almost every key", side: "right" },
      { id: o("6"), text: "About 1/N of the keys", side: "right" },
    ],
    key: [o("5"), o("6"), o("5"), o("6")],
  },
  {
    ...base,
    id: q("6"),
    shape: "label",
    prompt: "Label the steps that find the node that owns a key.",
    diagram: 'flowchart LR\n  K[Key] --> A["@1"] --> R((Ring)) --> B["@2"] --> N[Node]',
    options: [
      { id: o("1"), text: "1", side: "left" },
      { id: o("2"), text: "2", side: "left" },
      { id: o("3"), text: "Hash the key", side: "right" },
      { id: o("4"), text: "Walk clockwise", side: "right" },
      { id: o("5"), text: "Take it mod N", side: "right" },
    ],
    key: [o("3"), o("4")],
  },
  {
    ...base,
    id: q("7"),
    type: "tellApart",
    shape: "choose",
    reason: "Each key belongs to the next node clockwise, so only the keys the new node takes over change owner.",
    prompt: "A node joins a ring. Which keys move?",
    options: [
      { id: o("1"), text: "Every key is rehashed", feedback: "That is mod N, not a ring." },
      { id: o("2"), text: "Only the keys the new node takes over" },
      { id: o("3"), text: "Half the keys move", feedback: "Half is what doubling the partitions moves." },
    ],
    key: [o("2")],
  },
];

function Sample({ question }: { question: TapQuestion }) {
  const layout = useMemo(() => layoutTap(question, seeded(7)), [question]);
  const [value, setValue] = useState<DraftAnswer>(() => startingAnswer(layout));
  const [result, setResult] = useState<TapResult | null>(null);
  const [guessing, setGuessing] = useState(false);
  const [reason, setReason] = useState("");
  const [graded, setGraded] = useState(false);
  const [firstPoint] = question.keyPoints;
  return (
    <StepCard label={question.shape} testId={`tap-${kindOf(question) === "reason" ? "reason" : question.shape}`}>
      <TapAsk
        question={question}
        layout={layout}
        value={value}
        onChange={setValue}
        reason={reason}
        onReason={setReason}
        result={result}
        guessing={guessing}
        onGuessing={setGuessing}
        onSubmit={() => setResult(checkTap(question, answerOf(value) ?? []))}
        head={{ kind: kindOf(question) ?? "practice" }}
        after={
          result &&
          question.reason !== undefined && (
            <>
              <ReasonFeedback
                reason={reason}
                points={
                  graded && firstPoint !== undefined
                    ? [
                        {
                          id: firstPoint,
                          text: "",
                          learner: null,
                          model: {
                            mark: "partly",
                            missing: "It says the keys move, not why only some do.",
                            tip: "Say who owns a key.",
                          },
                          grader: "partly",
                          quoteOk: false,
                          confirmed: true,
                          disputable: false,
                          mark: "partly",
                          missed: [],
                          reteach: [],
                        },
                      ]
                    : []
                }
                summary={graded ? "A start: the reason names no owner." : null}
                pending={!graded}
                reading={!graded}
              />
              {!graded && <Button onClick={() => setGraded(true)}>Grader reads it</Button>}
            </>
          )
        }
        next={
          result && (
            <>
              <output data-testid="grade" className="sr-only">
                {JSON.stringify(tapGrade(question, result).points)}
              </output>
              <output data-testid="guessing" className="sr-only">
                {String(guessing)}
              </output>
            </>
          )
        }
        onNotTaught={() => undefined}
        onReport={() => undefined}
      />
    </StepCard>
  );
}

export function TapHarness() {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Taps harness
      </button>
    );
  return (
    <div
      data-testid="taps-harness"
      className="fixed inset-0 z-20 overflow-y-auto bg-page p-6 pb-[calc(1.5rem+var(--pill-space,0px))]"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-heading font-semibold">Taps</h2>
          <Button onClick={() => setOpen(false)}>Close</Button>
        </div>
        {SAMPLES.map((s) => (
          <Sample key={s.id} question={s} />
        ))}
      </div>
    </div>
  );
}

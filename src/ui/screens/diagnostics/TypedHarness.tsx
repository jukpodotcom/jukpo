/**
 * A stand-in host for the typed-answer components, for developers, the e2e
 * tests and the screens, apart from the idea page and sittings that host them. It is reached from the
 * diagnostics page (an unpackaged app started with JUKPO_DIAGNOSTICS=1), never in
 * a normal window. It does what a host does: keeps the text, the ticks and the
 * marks, and shows the feedback, with a button to stand in for the model's late
 * grade. Its question is a sample, and it reads the marks the way the record does (the core's `readAnswer`). Nothing is
 * written.
 */
import { useState } from "react";
import {
  DEFAULT_RULES,
  disputable,
  modelReading,
  readAnswer,
  type Grade,
  type KeyPointId,
  type MustHaveId,
} from "../../../core";
import { Button } from "../../components/Button";
import { StepCard } from "../../components/StepCard";
import { SelfMark, type SelfMarkPoint, type SelfMarkValue } from "../../learn/SelfMark";
import { TypedFeedback, type PointFeedback } from "../../learn/TypedFeedback";
import { TypedQuestion } from "../../learn/TypedQuestion";

const k = (n: string): KeyPointId => `k_${n.padStart(12, "0")}`;
const m = (n: string): MustHaveId => `m_${n.padStart(12, "0")}`;

/** What a harness asks: its words, and the question's key points and reference. */
export interface TypedSample {
  button: string;
  testId: string;
  title: string;
  prompt: string;
  hint?: string;
  reference: string;
  points: SelfMarkPoint[];
  /** Set for code: the language of the answer and the reference. */
  language?: string;
}

const TEXT: TypedSample = {
  button: "Typed harness",
  testId: "typed-harness",
  title: "Typed answers",
  prompt: "On a hash ring, which keys move when a node joins?",
  hint: "Say which keys, and where they go",
  reference: "Only the keys between the new node and the one before it move, and they go to the new node.",
  points: [
    {
      id: k("1"),
      text: "Only nearby keys move",
      mustHaves: [
        { id: m("1"), text: "the keys between the new node and its predecessor" },
        { id: m("2"), text: "no other key moves" },
      ],
    },
    { id: k("2"), text: "They move to the new node", mustHaves: [{ id: m("3"), text: "to the new node" }] },
  ],
};

const CODE: TypedSample = {
  button: "Code harness",
  testId: "code-harness",
  title: "Write code",
  prompt: "Write `owner(ring, key)`: return the first node clockwise from `key` on a sorted list of node positions.",
  reference:
    "def owner(ring, key):\n    for node in ring:\n        if node >= key:\n            return " +
    "node\n    return ring[0]",
  language: "python",
  points: [
    {
      id: k("1"),
      text: "The next node clockwise owns the key",
      mustHaves: [
        { id: m("1"), text: "returns the first node at or after the key" },
        { id: m("2"), text: "wraps round to the first node" },
      ],
    },
  ],
};

export const CodeHarness = () => <TypedHarness sample={CODE} />;

export function TypedHarness({ sample = TEXT }: { sample?: TypedSample }) {
  const REFERENCE = sample.reference;
  const POINTS = sample.points;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [value, setValue] = useState<SelfMarkValue>({ ticked: [], chosen: {} });
  const [grade, setGrade] = useState<Grade | null>(null);
  const [model, setModel] = useState<"pending" | "later" | "agrees" | "disagrees">("pending");
  const [notice, setNotice] = useState("");

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        {sample.button}
      </button>
    );

  const feedback: PointFeedback[] = POINTS.map((p) => {
    const marked = grade?.points[p.id]?.mark;
    const learner = marked === undefined || marked === "untested" ? null : marked;
    const said = model === "disagrees" ? "notYet" : learner;
    const mod: PointFeedback["model"] =
      model === "pending" || model === "later" || !said
        ? null
        : said === "notYet"
          ? {
              mark: "notYet",
              missing: "Your answer does not say where these keys go.",
              tip: "Look at what happens to the keys between the new node and its predecessor.",
            }
          : {
              mark: said,
              quote: (sent ?? "").split(" ").slice(0, 4).join(" "),
              ...(said === "gotIt"
                ? {}
                : { missing: "It leaves out that no other key moves.", tip: "Check what stays where it is." }),
            };
    // The marks as evidence reads them, as the real host does.
    const grades: Grade[] = [
      ...(grade ? [grade] : []),
      ...(mod
        ? [
            {
              by: { kind: "model" as const, provider: "claude-code" as const, model: "harness" },
              points: { [p.id]: mod },
            },
          ]
        : []),
    ];
    const answered = { form: "typed" as const, answer: { text: sent ?? "" }, grades, disputed: false };
    const outcome = readAnswer(answered, p.id).outcome;
    const reading = modelReading(answered, p.id);
    return {
      id: p.id,
      text: p.text,
      learner,
      model: mod,
      confirmed: outcome?.confirmed ?? false,
      mark: outcome?.mark ?? null,
      grader: reading?.mark ?? null,
      quoteOk: reading?.quoteOk ?? false,
      disputable: disputable(answered, p.id),
      missed: p.mustHaves.filter((h) => !(grade?.points[p.id]?.ticked ?? []).includes(h.id)).map((h) => h.text),
      reteach: ["Adding a node takes over only the keys that fall between it and the node before it."],
    };
  });

  const reset = () => {
    setText("");
    setSent(null);
    setValue({ ticked: [], chosen: {} });
    setGrade(null);
    setModel("pending");
    setNotice("");
  };

  return (
    <div
      data-testid={sample.testId}
      className="fixed inset-0 z-20 overflow-y-auto bg-page p-6 pb-[calc(1.5rem+var(--pill-space,0px))]"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-heading font-semibold">{sample.title}</h2>
          <div className="flex gap-2">
            <Button onClick={reset}>Start again</Button>
            <Button onClick={() => setOpen(false)}>Close</Button>
          </div>
        </div>
        <StepCard label="Typed answer">
          {sent === null ? (
            <TypedQuestion
              maxLength={DEFAULT_RULES.answerMaxChars}
              prompt={sample.prompt}
              {...(sample.hint ? { hint: sample.hint } : {})}
              {...(sample.language ? { language: sample.language } : {})}
              value={text}
              onChange={setText}
              onSubmit={(a) => setSent(a.text)}
              head={sample.language ? { kind: "code", detail: "Practice" } : { kind: "practice" }}
            />
          ) : grade === null ? (
            <SelfMark
              answer={sent}
              reference={REFERENCE}
              {...(sample.language ? { language: sample.language } : {})}
              points={POINTS}
              value={value}
              onChange={setValue}
              onDone={setGrade}
              rules={DEFAULT_RULES}
            />
          ) : (
            <TypedFeedback
              compare={{
                prompt: sample.prompt,
                yours: sent,
                reference: REFERENCE,
                ...(sample.language ? { language: sample.language } : {}),
              }}
              points={feedback}
              summary={
                model === "agrees" || model === "disagrees"
                  ? model === "agrees"
                    ? "You said which keys move and where they go."
                    : "Your answer does not yet say which keys move."
                  : null
              }
              reading={model === "pending"}
              onDispute={() => setNotice("Disputed: we'll look at it again.")}
              onNotTaught={() => setNotice("Reported: not taught.")}
              onReport={() => setNotice("Reported: error.")}
            />
          )}
        </StepCard>
        {grade !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-small text-faint">Stand in for the grader:</span>
            <Button onClick={() => setModel("agrees")}>Model agrees</Button>
            <Button onClick={() => setModel("disagrees")}>Model disagrees</Button>
            <Button onClick={() => setModel("later")}>No model</Button>
            {notice && (
              <p data-testid="harness-notice" className="text-small text-soft">
                {notice}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

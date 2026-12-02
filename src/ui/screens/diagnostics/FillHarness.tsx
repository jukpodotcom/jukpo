/**
 * A stand-in host for the fill components, for developers, the e2e tests and the
 * screens (see TapHarness): reached from the diagnostics page, never in a normal
 * window. It keeps the entries, checks them with the core's `checkFill` and shows
 * the feedback. Its questions are samples, not content.
 */
import { useState } from "react";
import { checkFill, tapGrade, type FillQuestion, type FillResult } from "../../../core";
import { Button } from "../../components/Button";
import { StepCard } from "../../components/StepCard";
import { FillAsk } from "../../learn/FillAsk";
import { kindOf } from "../../../core";

const q = (n: string): FillQuestion["id"] => `q_${n.padStart(12, "0")}`;
const k = (n: string): FillQuestion["keyPoints"][number] => `k_${n.padStart(12, "0")}`;
const base = {
  keyPoints: [k("1")],
  type: "recall" as const,
  taughtBy: { sentence: "Taught in the lesson." },
  form: "fill" as const,
};

export const FILL_SAMPLES: FillQuestion[] = [
  {
    ...base,
    id: q("1"),
    prompt:
      "On a hash ring, a key belongs to the [[1]] node clockwise from it, so adding a node moves " +
      "only about [[2]] of the keys.",
    gaps: [
      { kind: "text", accepted: ["next", "nearest"] },
      { kind: "text", accepted: ["1/N", "one in N"] },
    ],
  },
  {
    ...base,
    id: q("2"),
    type: "apply",
    prompt: "A ring has 10 nodes and 1,000 keys. About how many keys move when one node joins?",
    gaps: [{ kind: "number", value: 100, tolerance: 20, unit: "keys" }],
  },
];

function Sample({ question }: { question: FillQuestion }) {
  const [value, setValue] = useState<string[]>(() => question.gaps.map(() => ""));
  const [result, setResult] = useState<FillResult | null>(null);
  const [guessing, setGuessing] = useState(false);
  return (
    <StepCard label={kindOf(question) ?? "fill"} testId={`fill-${kindOf(question)}`}>
      <FillAsk
        question={question}
        value={value}
        onChange={setValue}
        result={result}
        guessing={guessing}
        onGuessing={setGuessing}
        onSubmit={() => setResult(checkFill(question, value))}
        head={{ kind: kindOf(question) ?? "cloze", detail: "Practice" }}
        next={
          result && (
            <output data-testid="grade" className="sr-only">
              {JSON.stringify(tapGrade(question, result).points)}
            </output>
          )
        }
        onNotTaught={() => undefined}
        onReport={() => undefined}
      />
    </StepCard>
  );
}

export function FillHarness() {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Fill harness
      </button>
    );
  return (
    <div
      data-testid="fill-harness"
      className="fixed inset-0 z-20 overflow-y-auto bg-page p-6 pb-[calc(1.5rem+var(--pill-space,0px))]"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-heading font-semibold">Fill</h2>
          <Button onClick={() => setOpen(false)}>Close</Button>
        </div>
        {FILL_SAMPLES.map((s) => (
          <Sample key={s.id} question={s} />
        ))}
      </div>
    </div>
  );
}

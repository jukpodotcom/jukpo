/**
 * The New space page: what the learner wants to learn, in a composer with example chips
 * to start from; then a page that sketches the Space and saves it itself ("You wrote …",
 * three steps, the areas as they arrive, Cancel, and a note that the page may be left);
 * or, when the line names a whole discipline (Chemistry, Nursing), a question first: focused
 * Spaces to start with as numbered rows (1 to 4 pick), a box to say it another way, Keep the
 * broad line as it is, and Back (Esc);
 * and, if that fails, why, with Try again or a way back to the words. There is no form
 * to fill in: the learner changes the Space afterwards, in the Space. The tile on the
 * sketching page shows the icon the model chose for the topic once it has. With no model
 * chosen a card at the top says where to choose one.
 *
 * What is shown is the work's state (`useWork().newSpace`), so a draft that arrives while
 * the learner reads is never lost to a re-render, and leaving the page does not stop it.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button, Keycap } from "../../components/Button";
import { cx } from "../../components/cx";
import { TextArea, TextInput } from "../../components/Controls";
import { Steps } from "../../components/Marks";
import { WAITING } from "../../app/words";
import { Page } from "../../components/Page";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { SpaceTile } from "../../style/SpaceTile";
import { ConnectModel } from "./ConnectModel";
import { ModelLink } from "../../components/ModelLink";
import { useWork, useWorkspace } from "../../app/workspace";

const EXAMPLES = [
  "Organic chemistry for the MCAT",
  "Thinking, Fast and Slow",
  "How the immune system fights infection",
  "Music theory for guitarists",
  "Index fund investing basics",
  "System design for interviews",
];

export function NewSpacePage() {
  const ws = useWorkspace();
  const { stage } = useWork().newSpace;
  return (
    <Page title="New space" gap="gap-0">
      <div
        role="region"
        aria-label="New space"
        className="mx-auto flex w-full max-w-[560px] flex-col pt-14"
        onKeyDown={(e) => {
          if (e.defaultPrevented) return;
          // On a question the digits pick (unless the learner is typing).
          if (
            stage === "ask" &&
            /^[1-4]$/.test(e.key) &&
            !e.metaKey &&
            !e.ctrlKey &&
            !e.altKey &&
            !(e.target instanceof HTMLInputElement)
          ) {
            e.preventDefault();
            void ws.work.answerQuestion({ choice: Number(e.key) - 1 });
            return;
          }
          if (e.key !== "Escape") return;
          e.preventDefault();
          if (stage === "ask") ws.work.changeWords();
          else if (stage === "sketch") ws.work.stopDrafting();
          else ws.work.closeNewSpace();
        }}
      >
        {stage === "write" ? <Write /> : stage === "ask" ? <Ask /> : stage === "sketch" ? <Sketch /> : <Failed />}
      </div>
    </Page>
  );
}

function Write() {
  const work = useWork();
  const ws = useWorkspace();
  const api = ws.work;
  const form = work.newSpace;
  const goal = useRef<HTMLTextAreaElement>(null);
  // The page opens on its question. A turn late: the menu that opened it is still giving up the focus.
  useEffect(() => {
    const t = setTimeout(() => goal.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  const start = () => void api.startNewSpace();
  const canStart = form.goal.trim() !== "" && form.hasModel !== false;
  return (
    <div className="flex flex-col gap-7">
      {/* The card is first on the page but after the composer in the document, so Tab from the field
         reaches its link next. */}
      <section className="flex flex-col gap-2" style={{ order: -2 }}>
        <label className="block text-display font-semibold" htmlFor="goal">
          What do you want to learn?
        </label>
        <p className="text-body leading-[1.5] text-faint">
          Write it however it comes: a subject, a book or course, or something you want to be able to do.
        </p>
        <div
          className={cx(
            "mt-2 flex items-start gap-2 rounded-panel border border-edge bg-input",
            "py-1.5 pl-4 pr-1.5 shadow-composer focus-within:border-ring",
            "focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--sage)_15%,transparent)]",
          )}
        >
          <TextArea
            id="goal"
            ref={goal}
            rows={1}
            className="min-h-9 flex-1 border-0 bg-transparent px-0 py-[7px] text-heading shadow-none focus:border-0"
            placeholder="A subject, a book, or something you want to do"
            value={form.goal}
            onChange={(e) => api.setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && canStart) {
                e.preventDefault();
                start();
              }
            }}
          />
          <Button className="mt-0.5" variant="primary" disabled={!canStart} onClick={start}>
            Create space <Keycap>↵</Keycap>
          </Button>
        </div>
        <p className="text-small text-faint">
          Jukpo names it and sketches its areas. Nothing is tested, and you can rename it from the sidebar anytime.
        </p>
      </section>
      {form.hasModel === false && (
        <div style={{ order: -3 }}>
          <ConnectModel testId="no-model" onGo={() => api.closeNewSpace()} />
        </div>
      )}
      <section aria-label="Examples" className="flex flex-col gap-2" style={{ order: -1 }}>
        <p className="text-tiny font-medium text-faint">For example</p>
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((x) => (
            <button
              key={x}
              type="button"
              tabIndex={-1}
              onClick={() => api.setGoal(x)}
              className={cx(
                "h-7 rounded-full border px-3 text-small",
                form.goal === x
                  ? "border-ring bg-selected text-ink"
                  : "border-line bg-card text-soft hover:bg-hover hover:text-ink",
              )}
            >
              {x}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * The page when the line is a whole discipline: which focused Space to start with. Each choice is one new request; Keep
 * maps the line as written.
 */
function Ask() {
  const ws = useWorkspace();
  const f = useWork().newSpace;
  const first = useRef<HTMLButtonElement>(null);
  const [words, setWords] = useState("");
  useEffect(() => {
    const t = setTimeout(() => first.current?.focus(), 0);
    return () => clearTimeout(t);
  }, []);
  if (!f.question) return null;
  const api = ws.work;
  const say = () => {
    if (words.trim() !== "") void api.answerQuestion({ words });
  };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <p className="text-small text-faint">You wrote “{f.goal.trim()}”</p>
        <h2 className="text-display font-semibold" data-testid="space-question">
          {f.question.question}
        </h2>
        <p className="text-body text-faint">Pick one, say it another way, or keep your own words.</p>
      </div>
      <div
        role="group"
        aria-label="Choices"
        className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-card shadow-card"
      >
        {f.question.choices.map((choice, i) => (
          <button
            key={choice}
            ref={i === 0 ? first : undefined}
            type="button"
            onClick={() => void api.answerQuestion({ choice: i })}
            className={cx(
              "group flex h-11 w-full items-center gap-3 px-4 text-left text-body",
              "hover:bg-hover focus-visible:bg-hover",
            )}
          >
            <Keycap>{String(i + 1)}</Keycap>
            <span className="flex-1 font-medium">{choice}</span>
            <ArrowRight
              aria-hidden
              className="size-3.5 text-faint opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
            />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3 text-tiny text-faint">
        <span aria-hidden className="h-px flex-1 bg-line" />
        or
        <span aria-hidden className="h-px flex-1 bg-line" />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="say-another-way" className="text-small text-faint">
          Say it another way
        </label>
        <div
          className={cx(
            "flex items-center gap-2 rounded-panel border border-edge bg-input",
            "py-1.5 pl-4 pr-1.5 shadow-composer focus-within:border-ring",
            "focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--sage)_15%,transparent)]",
          )}
        >
          <TextInput
            id="say-another-way"
            className="h-9 flex-1 border-0 bg-transparent px-0 text-heading shadow-none focus:border-0"
            placeholder="Which part, what level, or what it is for"
            value={words}
            maxLength={200}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                say();
              }
            }}
          />
          <Button variant="quiet" disabled={words.trim() === ""} onClick={say}>
            Send <Keycap>↵</Keycap>
          </Button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button variant="quiet" className="min-w-0" onClick={() => void api.answerQuestion({ keep: true })}>
          <span className="truncate">Keep “{f.goal.trim()}”</span>
        </Button>
        <Button variant="quiet" aria-label="Back" onClick={() => api.changeWords()}>
          Back <Keycap>Esc</Keycap>
        </Button>
      </div>
    </div>
  );
}

/** The page while the model sketches the Space and it is saved. */
function Sketch() {
  const ws = useWorkspace();
  const f = useWork().newSpace;
  const step = f.phase === "saving" ? 2 : f.title !== "" || f.areas.length > 0 ? 1 : 0;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <p className="text-small text-faint">You wrote “{f.goal.trim()}”</p>
        <div className="flex items-center gap-3">
          {f.title !== "" && f.icon !== null && (
            <SpaceTile space={{ icon: f.icon, colour: null, title: f.title }} size="lg" />
          )}
          <h2 className="text-display font-semibold">{f.title !== "" ? f.title : "Sketching your space"}</h2>
        </div>
        <p className="text-body text-faint">
          {f.title !== ""
            ? "Areas appear as Jukpo writes them. Nothing is saved until all of them are in."
            : "Jukpo is reading what you wrote and outlining the areas it covers."}
        </p>
      </div>
      <Steps
        className="text-body"
        labels={["Reading what you wrote", "Sketching the areas", "Saving your space"]}
        step={step}
        note={f.areas.length > 0 ? { at: 1, text: `${f.areas.length} so far` } : undefined}
      />
      <ThinkingNotes thoughts={f.phase === "drafting" ? f.thoughts : undefined} />
      {f.areas.length > 0 && (
        <ul
          aria-label="Areas so far"
          data-testid="sketched-areas"
          className={cx(
            "grid grid-cols-2 gap-x-6 gap-y-2 rounded-panel border border-line",
            "bg-card px-4 py-3 text-small shadow-card",
          )}
        >
          {f.areas.map((a) => (
            <li key={a.key} className="flex items-center gap-2">
              <span aria-hidden className="size-1 shrink-0 rounded-full bg-soft" />
              {a.title}
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          variant="quiet"
          aria-label="Cancel"
          onClick={() => ws.work.stopDrafting()}
          disabled={f.phase === "saving"}
        >
          Cancel <Keycap>Esc</Keycap>
        </Button>
        <p className="mt-2 px-2.5 text-tiny text-faint">{WAITING.newSpace}</p>
      </div>
    </div>
  );
}

/** The page when it could not be made: why, and the two ways on. */
function Failed() {
  const ws = useWorkspace();
  const f = useWork().newSpace;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <p className="text-small text-faint">You wrote “{f.goal.trim()}”</p>
        <h2 className="text-display font-semibold">Jukpo couldn’t make this space</h2>
        <p className="text-body text-faint">Nothing was saved. Try again, or change what you wrote.</p>
      </div>
      {f.error && (
        <p
          role="alert"
          data-testid="draft-error"
          className="rounded-row border border-line border-l-2 border-l-danger bg-card px-4 py-3 text-small"
        >
          {f.error.message} <ModelLink error={f.error} onGo={() => ws.work.closeNewSpace()} />
        </p>
      )}
      <div className="flex gap-2">
        <Button variant="primary" onClick={() => void ws.work.startNewSpace()}>
          Try again
        </Button>
        <Button onClick={() => ws.work.changeWords()}>Change what you wrote</Button>
      </div>
    </div>
  );
}

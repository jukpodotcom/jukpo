/**
 * The New space page: what the learner wants to learn, in a composer with example chips
 * to start from; then a page that sketches the Space and saves it itself ("You wrote …",
 * three steps, the areas as they arrive, Cancel, and a note that the page may be left);
 * and, if that fails, why, with Try again or a way back to the words. There is no form
 * to fill in: the learner changes the Space afterwards, in the Space. The tile on the
 * sketching page shows the icon the model chose for the topic once it has. With no model
 * chosen a card at the top says where to choose one.
 *
 * What is shown is the work's state (`useWork().newSpace`), so a draft that arrives while
 * the learner reads is never lost to a re-render, and leaving the page does not stop it.
 */
import { useEffect, useRef } from "react";
import type { WorkError } from "../../core";
import { Button, Keycap } from "../components/Button";
import { cx } from "../components/cx";
import { TextArea } from "../components/Controls";
import { Steps } from "../components/Marks";
import { WAITING } from "../words";
import { Page } from "../components/Page";
import { ThinkingNotes } from "../components/ThinkingNotes";
import { SpaceTile } from "../style/SpaceTile";
import { ConnectModel } from "./ConnectModel";
import { useWork, useWorkspace } from "../workspace";

/** The errors that Settings › Model can fix. */
const FIXABLE = new Set(["NO_MODEL", "OFF", "NOT_INSTALLED", "SIGNED_OUT", "NEEDS_SETUP"]);

export function ModelLink({ error, onGo }: { error: WorkError; onGo?(): void }) {
  const ws = useWorkspace();
  if (!FIXABLE.has(error.code)) return null;
  return (
    <button
      type="button"
      className="text-sage-ink underline-offset-2 hover:underline"
      onClick={() => {
        onGo?.();
        ws.setSettingsSection("model");
        ws.go({ page: "settings" });
      }}
    >
      Open Settings › Model
    </button>
  );
}

const EXAMPLES = ["Organic chemistry for the MCAT", "Thinking, Fast and Slow", "How the immune system fights infection", "Music theory for guitarists", "Index fund investing basics", "System design for interviews"];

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
          if (e.key !== "Escape" || e.defaultPrevented) return;
          e.preventDefault();
          if (stage === "sketch") ws.work.stopDrafting();
          else ws.work.closeNewSpace();
        }}
      >
        {stage === "write" ? <Write /> : stage === "sketch" ? <Sketch /> : <Failed />}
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
      {/* The card is first on the page but after the composer in the document, so Tab from the field reaches its link next. */}
      <section className="flex flex-col gap-2" style={{ order: -2 }}>
        <label className="block text-display font-semibold" htmlFor="goal">
          What do you want to learn?
        </label>
        <p className="text-body leading-[1.5] text-faint">Write it however it comes: a subject, a book or course, or something you want to be able to do.</p>
        <div className="mt-2 flex items-start gap-2 rounded-panel border border-edge bg-input py-1.5 pl-4 pr-1.5 shadow-composer focus-within:border-ring focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--sage)_15%,transparent)]">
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
        <p className="text-small text-faint">Jukpo names it and sketches its areas. Nothing is tested, and you can rename it from the sidebar anytime.</p>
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
            <button key={x} type="button" tabIndex={-1} onClick={() => api.setGoal(x)} className={cx("h-7 rounded-full border px-3 text-small", form.goal === x ? "border-ring bg-selected text-ink" : "border-line bg-card text-soft hover:bg-hover hover:text-ink")}>
              {x}
            </button>
          ))}
        </div>
      </section>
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
          {f.title !== "" && f.icon !== null && <SpaceTile space={{ icon: f.icon, colour: null, title: f.title }} size="lg" />}
          <h2 className="text-display font-semibold">{f.title !== "" ? f.title : "Sketching your space"}</h2>
        </div>
        <p className="text-body text-faint">{f.title !== "" ? "Areas appear as Jukpo writes them. Nothing is saved until all of them are in." : "Jukpo is reading what you wrote and outlining the areas it covers."}</p>
      </div>
      <Steps className="text-body" labels={["Reading what you wrote", "Sketching the areas", "Saving your space"]} step={step} note={f.areas.length > 0 ? { at: 1, text: `${f.areas.length} so far` } : undefined} />
      <ThinkingNotes thoughts={f.phase === "drafting" ? f.thoughts : undefined} />
      {f.areas.length > 0 && (
        <ul aria-label="Areas so far" data-testid="sketched-areas" className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-panel border border-line bg-card px-4 py-3 text-small shadow-card">
          {f.areas.map((a) => (
            <li key={a.key} className="flex items-center gap-2">
              <span aria-hidden className="size-1 shrink-0 rounded-full bg-soft" />
              {a.title}
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button variant="quiet" aria-label="Cancel" onClick={() => ws.work.stopDrafting()} disabled={f.phase === "saving"}>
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
        <p role="alert" data-testid="draft-error" className="rounded-row border border-line border-l-2 border-l-danger bg-card px-4 py-3 text-small">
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

/**
 * The screens/idea/ folder is the idea page: this module, its head (Head),
 * one component per step (steps/, which a sitting's lesson draws too), the
 * highlights on a lesson's cards (Highlights), the one toolbar by selected words or a highlight (SelectionToolbar) and the
 * tutor (Tutor).
 *
 * An idea's page (the route `{ page: "idea" }`): breadcrumbs (led by "Back to History" when
 * the idea was opened from a History row, which goes back to History as it was), the head (the
 * mark, the level, where it stands, the one action; `Head.tsx`) and, under it,
 * whatever step the study session is at (`steps/`, one component per step
 * kind) beside the plan rail of its walk (`PlanRail`), or the error. It draws what `useStudy()` and the Space's learning say
 * and calls the session's intents; it decides nothing. What it keeps is the
 * page's own: which of the head or a step shows, the writing line above a
 * step, and where the focus goes when the step changes by itself.
 */
import { ArrowLeft, Loader2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { HistoryRoute, IdeaSession, IdeaView, SpaceView, Study } from "../../../core";
import { Button } from "../../components/Button";
import { Frame } from "../../components/Page";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { Notes } from "../../notes/Notes";
import { Offers } from "../../splits/Offers";
import { useSpaceView } from "../../app/useRead";
import { HISTORY, PLAN, WAITING, WHERE } from "../../app/words";
import { useWorkSettings } from "../../app/useWorkSettings";
import { useSnapshot, useStudy, useWorkspace } from "../../app/workspace";
import { Head, HeadActions } from "./Head";
import { Waiting } from "./steps/parts";
import { StepBody } from "./steps/StepBody";
import { PlanRail } from "./PlanRail";
import { SelectionTools } from "./SelectionToolbar";
import { Tutor } from "./Tutor";

export function IdeaPage() {
  const route = useSnapshot().route;
  if (route.page !== "idea") return null;
  return <Body key={route.idea} space={route.space} idea={route.idea} back={route.back ?? null} />;
}

function Body({ space, idea, back: history }: { space: IdeaSession["space"]; idea: IdeaSession["idea"]; back: HistoryRoute | null }) {
  const ws = useWorkspace();
  const view = useSpaceView(space);
  const session = useStudy();
  const mine = session && session.idea === idea ? session : null;
  const found = view?.state.areas.flatMap((a) => a.ideas.map((i) => ({ i, a }))).find((x) => x.i.id === idea);
  const back = () => ws.go({ page: "space", space });
  const heading = useRef<HTMLHeadingElement>(null);

  // The focus goes to the title when the page opens, so the next Tab starts in it; what the learner does next puts it on the step.
  useEffect(() => {
    const t = setTimeout(() => {
      const none = !document.activeElement || document.activeElement === document.body || document.activeElement === document.querySelector("main");
      if (none) heading.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <Frame
      title={found?.i.title ?? ""}
      testId="idea-title"
      headingRef={heading}
      aside={<Notes space={space} idea={idea} />}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[var(--content-width)] flex-col gap-5 px-8 pb-14 pt-7">
          {view && found && (
            <nav aria-label="Where this is" className="flex flex-wrap items-center gap-2 text-small text-faint">
              {history && (
                <>
                  <button type="button" className="inline-flex items-center gap-1 font-medium text-soft hover:text-ink" onClick={() => ws.go(history)}>
                    <ArrowLeft className="size-3.5" aria-hidden="true" />
                    {HISTORY.back}
                  </button>
                  <span aria-hidden className="px-1 text-line">|</span>
                </>
              )}
              <button type="button" className="hover:text-ink" onClick={back}>{view.state.title}</button>
              <span aria-hidden>›</span>
              <button type="button" className="hover:text-ink" onClick={() => ws.go({ page: "space", space, area: found.a.id })}>{found.a.title}</button>
              <span aria-hidden>›</span>
              <span className="font-medium text-ink">{found.i.title}</span>
            </nav>
          )}
          {!view || !found ? <p className="text-body text-soft">Reading this idea…</p> : !mine ? null : mine.error ? <ErrorPanel session={mine} study={ws.study} onBack={back} /> : <SelectionTools space={mine.space} study={ws.study} highlights={found.i.highlights}><Steps view={view} idea={found.i} session={mine} study={ws.study} onBack={back} /></SelectionTools>}
        </div>
      </div>
    </Frame>
  );
}

function ErrorPanel({ session, study, onBack }: { session: IdeaSession; study: Study; onBack(): void }) {
  return (
    <section role="alert" data-testid="idea-error" className="flex flex-col gap-2.5 rounded-panel border border-danger bg-card p-5 shadow-card">
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Something went wrong</p>
      <p className="text-body text-danger">{session.error}</p>
      <div className="flex gap-2">
        <Button onClick={() => void study.retry()}>Try again</Button>
        <Button variant="quiet" onClick={onBack}>Back to Space</Button>
      </div>
    </section>
  );
}

/**
 * A step that changes by itself (a card the learner waited for arrives, the questions come) must not take the focus
 * from wherever the learner put it: if it was outside the step (the notes, the tutor), it is given back once the new
 * step's own autofocus has run. A step the learner moved on themselves had the focus inside it, so it keeps its own.
 */
function useFocusStays(box: React.RefObject<HTMLElement | null>, key: string) {
  const before = useRef<Element | null>(null);
  // The cleanup runs as the next step is committed, before its buttons mount and take the focus: what was focused then.
  useLayoutEffect(() => () => {
    before.current = document.activeElement;
  }, [key]);
  useEffect(() => {
    const el = before.current;
    before.current = null;
    if (el instanceof HTMLElement && el !== document.body && el.isConnected && !box.current?.contains(el)) el.focus();
  }, [key, box]);
}

/** Where the learner is, for the head's line during a walk: three names (Lesson, Question, How you did), not one per activity. */
function whereOf(step: IdeaSession["step"], looking: boolean): string {
  if (looking) return PLAN.looking;
  switch (step.kind) {
    case "opener": return WHERE.before;
    case "writing": return step.waiting.for === "card" ? WHERE.cardAt(step.waiting.index + 1) : step.waiting.for === "opener" ? WHERE.before : WHERE.wrapUp;
    case "card": return WHERE.card(step.index + 1, step.of, step.about);
    case "explain": return step.ask.stage === "asking" ? WHERE.wrapUp : WHERE.howYouDid;
    case "recall": case "end": return WHERE.wrapUp;
    case "practice": return step.ask && step.ask.stage !== "asking" && step.ask.question.form === "typed" ? WHERE.howYouDid : WHERE.question;
    case "stopped": return WHERE.question;
    case "know": return WHERE.prove(step.index + 1, step.of);
    case "reading": return WHERE.reading;
    case "head": return "";
  }
}

const stepKey = (step: IdeaSession["step"]): string => `${step.kind}:${"index" in step ? step.index : ""}:${"draft" in step ? step.draft : ""}:${"owed" in step ? step.owed : ""}`;

function Steps({ view, idea, session, study, onBack }: { view: SpaceView; idea: IdeaView; session: IdeaSession; study: Study; onBack(): void }) {
  const step = session.step;
  const box = useRef<HTMLDivElement>(null);
  useFocusStays(box, stepKey(step));
  const head = session.head;
  const notice = session.notice && <p role="status" data-testid="idea-notice" className="rounded-panel border border-line bg-card p-3 text-body text-soft shadow-card">{session.notice}</p>;
  const lessonBusy = session.lesson?.phase === "writing";
  // Prepared ahead and not begun, with Prepare ahead off: its call waits for the learner's Start, so no wait is promised.
  const prepareAhead = useWorkSettings().settings?.prepareAhead;
  const parked = lessonBusy && prepareAhead === false && !session.lesson?.preview && !session.lesson?.status;

  if (step.kind === "head") {
    const failed = session.lesson?.phase === "failed" ? session.lesson.error : null;
    return (
      <>
        <Head view={view} idea={idea} session={session} />
        <Offers space={session.space} view={view} only={idea.id} />
        {notice}
        {failed && (
          <section role="alert" data-testid="lesson-error" className="flex flex-col gap-2 rounded-panel border border-danger bg-card p-5 shadow-card">
            <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Something went wrong</p>
            <p className="text-body text-danger">{failed.message}</p>
          </section>
        )}
        {lessonBusy &&
          (parked ? (
            <div data-testid="lesson-parked" className="flex flex-col gap-0.5">
              <p className="text-body font-medium text-ink">{WAITING.writing.parked.what}</p>
              <p className="text-small text-faint">{WAITING.writing.parked.hint}</p>
            </div>
          ) : (
            <Waiting what="Writing a lesson…" hint={WAITING.writing.ahead} />
          ))}
        {session.lesson?.step === "questions" && <Waiting what={WAITING.writing.questionsWait} hint={WAITING.writing.questionsHead} />}
        {head && <HeadActions head={head} study={study} hasLesson={!!idea.lesson} />}
        {/* Under the way on, so it never competes with it. */}
        {!lessonBusy && idea.lesson && <Tutor space={session.space} idea={idea.id} />}
      </>
    );
  }

  const leave = <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>;

  return (
    <>
      {/* During a walk the head is one line: the title, the level, and where the learner is. */}
      <Head view={view} idea={idea} session={session} where={whereOf(step, session.look !== null)} />
      {/* A wait says what it waits for itself; the line is for the steps the learner reads while the writing goes on. */}
      {step.kind !== "writing" && <WritingLine session={session} />}
      {notice}
      <PlanRail plan={session.plan} study={study}>
        <div ref={box} className="contents">
        <StepBody step={step} session={session} study={study} title={idea.title} kind={idea.kind ?? null} highlights={idea.highlights} leave={leave} onBack={onBack} />
        </div>
      </PlanRail>
      {/* The tutor works from the kept lesson: none while it is still being written. */}
      {!session.look && ((step.kind === "card" && !step.draft) || step.kind === "reading" || step.kind === "practice") && <Tutor space={session.space} idea={idea.id} />}
    </>
  );
}

/**
 * The quiet line above a lesson still being read as it is written: how far it has got ("Writing the lesson · 2 of
 * about 4 cards written", then "Lesson complete · getting your questions ready"), and what the model is doing when
 * it is not writing (thinking, with the seconds). A first lesson is kept before its questions are written: the line
 * stays, "Lesson complete", until they are, and the screen under it never swaps.
 */
function WritingLine({ session }: { session: IdeaSession }) {
  const w = session.writing;
  if (!w) return null;
  const doing = WAITING.writing.modelDoing(session.lesson?.status ?? null);
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p role="status" data-testid="writing-status" className="flex items-center gap-2 text-small text-faint">
        <Loader2 className="size-3 animate-spin" aria-hidden />
        {[WAITING.writing.status(w.cards, w.of, w.done), doing].filter(Boolean).join(" · ")}
      </p>
      <ThinkingNotes thoughts={session.lesson?.status?.thoughts} />
    </div>
  );
}

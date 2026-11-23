/**
 * An idea's page (the route `{ page: "idea" }`): breadcrumbs, the head (the
 * mark, the level, where it stands, the one action) and, under it, whatever
 * step the study session is at: the waiting screen, the opener, a card and its
 * tap, Explain it, the lesson read through, a question, "I already know this",
 * the kind stop, or the error. It draws what `useStudy()` and the Space's
 * learning say and calls the session's intents; it decides nothing.
 */
import { Clock, Loader2, PanelRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { HINT_TEXT, MARK_WORDS, type IdeaSession, type IdeaView, type SpaceView, type Study } from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { Chip } from "../components/Marks";
import { Frame } from "../components/Page";
import { Mark, standingFor, STANDING_COLOUR } from "../graph/Mark";
import { Tooltip } from "../components/Tooltip";
import { NotesPanel } from "../notes/NotesPanel";
import { Offers } from "../splits/Offers";
import { useSpaceView } from "../spaces/useRead";
import { ACTIVITIES, cardsLeft, GUESS, LEVEL_WORDS, rememberedFor, WARM_UP, WORTH_REVISITING } from "../words";
import { useSnapshot, useStudy, useTutor, useWorkspace } from "../workspace";
import { AskView } from "./AskView";
import { Highlightable } from "./Highlights";
import { Prose } from "./Prose";
import { Tutor } from "./Tutor";

/** Which activity an opener is: the problem is the warm-up; the others are ways into a fact, a procedure or a viewpoint. */
const OPENER_ACTIVITY = { problem: "warmUp", hook: "hook", worked: "worked", take: "take" } as const;

/** Reading the lesson makes answers on the idea practice for a while: the line the first three times, then a clock. */
function Hint({ mode }: { mode: IdeaSession["hint"] }) {
  if (!mode) return null;
  return mode === "line" ? (
    <p data-testid="reads-hint" className="text-small text-faint">{HINT_TEXT}</p>
  ) : (
    <span data-testid="reads-hint" title={HINT_TEXT} className="inline-flex w-fit items-center gap-1 text-small text-faint"><Clock className="size-3.5" aria-label={HINT_TEXT} /></span>
  );
}

/** The highlights made on one card of one lesson. */
const marksOn = (all: IdeaView["highlights"], file: string, card: string) => all.filter((h) => h.lesson === file && h.card === card);

const card = "flex flex-col gap-4 rounded-panel border border-line bg-card p-5 shadow-card";

export function IdeaPage() {
  const route = useSnapshot().route;
  if (route.page !== "idea") return null;
  return <Body key={route.idea} space={route.space} idea={route.idea} />;
}

function Body({ space, idea }: { space: IdeaSession["space"]; idea: IdeaSession["idea"] }) {
  const ws = useWorkspace();
  const view = useSpaceView(space);
  const session = useStudy();
  const mine = session && session.idea === idea ? session : null;
  const found = view?.state.areas.flatMap((a) => a.ideas.map((i) => ({ i, a }))).find((x) => x.i.id === idea);
  const back = () => ws.go({ page: "space", space });
  const heading = useRef<HTMLHeadingElement>(null);
  const notes = useSnapshot().notesOpen;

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
      actions={
        <Tooltip label={notes ? "Close the notes" : "Open the notes"}>
          <Button variant="quiet" icon aria-label="Notes" aria-pressed={notes} onClick={() => ws.setNotesOpen(!notes)}>
            <PanelRight className="size-3.5" />
          </Button>
        </Tooltip>
      }
      aside={notes ? <NotesPanel space={space} idea={idea} /> : null}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[var(--content-width)] flex-col gap-5 px-8 pb-14 pt-7">
          {view && found && (
            <nav aria-label="Where this is" className="flex flex-wrap items-center gap-2 text-small text-faint">
              <button type="button" className="hover:text-ink" onClick={back}>{view.state.title}</button>
              <span aria-hidden>›</span>
              <button type="button" className="hover:text-ink" onClick={() => ws.go({ page: "space", space, area: found.a.id as never })}>{found.a.title}</button>
              <span aria-hidden>›</span>
              <span className="font-medium text-ink">{found.i.title}</span>
            </nav>
          )}
          {!view || !found ? <p className="text-body text-soft">Reading this idea…</p> : !mine ? null : mine.error ? <ErrorPanel session={mine} study={ws.study} onBack={back} /> : <Steps view={view} idea={found.i} session={mine} study={ws.study} onBack={back} />}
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

/** The head: where the idea stands. */
function Head({ view, idea, session }: { view: SpaceView; idea: IdeaView; session: IdeaSession }) {
  const standing = standingFor(view.learning, idea.id);
  const mine = view.learning.ideas.get(idea.id);
  const buildsOn = session.head?.buildsOn ?? [];
  const line =
    [mine?.lesson ? cardsLeft(mine.lesson) : null, mine?.rememberedFor ? rememberedFor(mine.rememberedFor) : null, buildsOn.length > 0 ? `Builds on ${buildsOn.join(", ")}` : null].filter(Boolean).join(" · ") ||
    (idea.keyPoints.some((k) => k.evidence.length > 0) ? idea.afterThis : "Nothing has been shown on your own yet.");
  return (
    <section aria-label="Where it stands" data-testid="idea-head" className={card}>
      <div className="flex items-start gap-3">
        <Mark standing={standing} size={32} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-title font-semibold">
            {idea.title}
            <Chip colour={STANDING_COLOUR[standing.level]}>{LEVEL_WORDS[standing.level]}</Chip>
            {mine?.worthRevisiting && <Chip colour="var(--amber)">{WORTH_REVISITING}</Chip>}
          </p>
          <p className="mt-0.5 text-small text-faint">{line}</p>
        </div>
      </div>
      {idea.keyPoints.length > 0 && (
        <ul aria-label="Key points" className="flex flex-col gap-1 text-small">
          {idea.keyPoints.map((k) => {
            const p = mine?.points.find((x) => x.id === k.id);
            return (
              <li key={k.id} className="flex items-baseline gap-2">
                <span className="text-faint" aria-hidden>·</span>
                <span className="flex-1 text-ink">{k.text}</span>
                {p?.last && <span className="text-faint">{MARK_WORDS[p.last.mark]}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {session.take && (
        <div>
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Your take</p>
          <p data-testid="your-take" className="text-body">{session.take}</p>
        </div>
      )}
    </section>
  );
}

function Steps({ view, idea, session, study, onBack }: { view: SpaceView; idea: IdeaView; session: IdeaSession; study: Study; onBack(): void }) {
  const step = session.step;
  const ws = useWorkspace();
  const head = session.head;
  const nextIdea = session.next;
  const notice = session.notice && <p role="status" data-testid="idea-notice" className="rounded-panel border border-line bg-card p-3 text-body text-soft shadow-card">{session.notice}</p>;
  const lessonBusy = session.lesson?.phase === "writing";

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
        {!lessonBusy && idea.lesson && <Tutor space={session.space} idea={idea.id} />}
        {lessonBusy && <p role="status" className="flex items-center gap-2 text-small text-faint"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Writing a lesson…</p>}
        {head && (
          <div className="flex flex-wrap items-center gap-2">
            {head.action === "practise" ? (
              <Button variant="primary" autoFocus onClick={() => void study.practise()}>Practise</Button>
            ) : (
              <Button variant="primary" autoFocus onClick={() => void study.continueLesson()}>{head.action === "continue" ? "Continue the lesson" : "Start the lesson"}</Button>
            )}
            {head.alsoPractise && <Button variant="quiet" onClick={() => void study.practise()}>Practise</Button>}
            {head.readLesson && head.action === "practise" && <Button variant="quiet" onClick={() => void study.readLesson()}>Read the lesson</Button>}
            {head.knowIt && <Button variant="quiet" onClick={() => void study.knowIt()}>I already know this</Button>}
            {nextIdea && <Button variant="quiet" onClick={() => ws.go({ page: "idea", space: session.space, idea: nextIdea.idea })}>Next: {nextIdea.title}</Button>}
            <Button variant="quiet" onClick={onBack}>Back to Space</Button>
            <span className="flex-1" />
            <Button variant="quiet" onClick={() => void study.size("tooBig")}>Too big</Button>
            <Button variant="quiet" onClick={() => void study.size("tooSmall")}>Too small</Button>
          </div>
        )}
      </>
    );
  }

  const leave = <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>;

  return (
    <>
      <Head view={view} idea={idea} session={session} />
      {notice}
      <StepBody step={step} session={session} study={study} highlights={idea.highlights} leave={leave} onBack={onBack} />
      {(step.kind === "card" || step.kind === "reading" || step.kind === "practise") && <Tutor space={session.space} idea={idea.id} />}
    </>
  );
}

/** The learner's first guess, shown back with the problem it answers, so the question is never lost. */
function GuessText({ guess, problem, label, testId }: { guess: string; problem: string | null; label: string; testId: string }) {
  return (
    <div data-testid={testId} className="flex flex-col gap-2 rounded-control border border-line p-3">
      {problem && (
        <div data-testid={`${testId}-problem`} className="flex flex-col gap-1">
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{GUESS.problem}</p>
          <div className="text-small text-soft"><Prose text={problem} /></div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{label}</p>
        <p className="whitespace-pre-wrap text-small text-soft">{guess}</p>
      </div>
    </div>
  );
}

/**
 * After the last card: the guess, and a few words from the tutor on it beside
 * the lesson, streamed. If there is no model or it fails, the guess and the
 * problem it was about stay, with no error: Continue never waits for the comment.
 */
function Compare({ step, session, study, leave }: { step: Extract<IdeaSession["step"], { kind: "compare" }>; session: IdeaSession; study: Study; leave: ReactNode }) {
  const { tutor } = useWorkspace();
  const reply = useTutor();
  const mine = reply && reply.idea === session.idea && reply.kind === "compare" ? reply : null;
  const { space, idea, guess } = session;
  useEffect(() => {
    void tutor.compare(space, idea, guess);
    return () => tutor.clear();
  }, [tutor, space, idea, guess]);
  const streaming = !mine || mine.status === "streaming";
  return (
    <>
      <ActivityHeader kind="guessCompare" />
      <GuessText guess={guess} problem={session.problem ?? step.opener} label={GUESS.label} testId="compare-guess" />
      {mine && mine.text !== "" && <div data-testid="compare-comment" aria-live="polite"><Prose text={mine.text} /></div>}
      {streaming && <p role="status" className="flex items-center gap-2 text-small text-faint"><Loader2 className="size-3.5 animate-spin" aria-hidden /> {GUESS.comparing}</p>}
      <div className="flex gap-2">
        <Button variant="primary" autoFocus onClick={() => void study.next()}>{GUESS.next}</Button>
        {leave}
      </div>
    </>
  );
}

export function StepBody({ step, session, study, highlights = [], leave, onBack }: { step: IdeaSession["step"]; session: IdeaSession; study: Study; /** The idea's highlights, for the cards (the sitting has none to show). */ highlights?: IdeaView["highlights"]; leave: ReactNode; onBack(): void }) {
  const ws = useWorkspace();
  const [take, setTake] = useState("");
  const answered = "ask" in step && step.ask?.stage === "answered";
  switch (step.kind) {
    case "head":
      return null;
    case "writing": {
      const l = session.lesson;
      if (l?.phase === "failed")
        return (
          <section role="alert" data-testid="lesson-error" className="flex flex-col gap-2.5 rounded-panel border border-danger bg-card p-5 shadow-card">
            <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Something went wrong</p>
            <p className="text-body text-danger">{l.error?.message}</p>
            <div className="flex gap-2"><Button onClick={() => void study.continueLesson()}>Try again</Button><Button variant="quiet" onClick={onBack}>Back to Space</Button></div>
          </section>
        );
      return (
        <section aria-label="Writing the lesson" data-testid="lesson-writing" className={card}>
          <p role="status" className="flex items-center gap-2 text-small font-medium"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Writing the lesson</p>
          {l?.preview?.opener && <Prose text={l.preview.opener} />}
          {l?.preview?.cards.map((c, i) => <Prose key={i} text={c} />)}
        </section>
      );
    }
    case "opener":
      return (
        <section aria-label="Opener" data-testid="opener" className={card}>
          <ActivityHeader kind={OPENER_ACTIVITY[step.opener.kind]} />
          {step.opener.kind === "problem" && <p className="text-small text-soft">{WARM_UP.line}</p>}
          <Prose text={step.opener.text} />
          <Hint mode={session.hint} />
          {step.opener.kind === "take" ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-small text-faint">Your take (kept, never graded)</span>
              <textarea aria-label="Your take" rows={3} value={take} onChange={(e) => setTake(e.target.value)} className="rounded-control border border-line bg-card p-2 text-body" />
            </label>
          ) : null}
          {step.opener.kind === "problem" ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-small text-faint">What do you think?</span>
              <textarea
                aria-label="What do you think?"
                rows={3}
                autoFocus
                value={session.guess}
                onChange={(e) => study.guess(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && session.guess.trim()) {
                    e.preventDefault();
                    void study.submitGuess();
                  }
                }}
                className="rounded-control border border-line bg-card p-2 text-body"
              />
            </label>
          ) : null}
          <div className="flex gap-2">
            {step.opener.kind === "take" ? (
              <Button variant="primary" autoFocus onClick={() => void study.saveTake(take)}>{take.trim() ? "Save and read" : "Skip and read"}</Button>
            ) : step.opener.kind === "problem" ? (
              <>
                <Button variant="primary" disabled={!session.guess.trim()} onClick={() => void study.submitGuess()}>See how it works</Button>
                <Button variant="quiet" onClick={() => void study.skipProblem()}>Skip</Button>
              </>
            ) : (
              <Button variant="primary" autoFocus onClick={() => void study.startCards()}>Read the lesson</Button>
            )}
            {leave}
          </div>
        </section>
      );
    case "guessed":
      return (
        <section aria-label={GUESS.label} data-testid="guess-back" className={card}>
          <ActivityHeader kind="warmUp" />
          <GuessText guess={session.guess} problem={session.problem ?? step.opener} label={GUESS.label} testId="guess-back-text" />
          <p role="status" className="text-body">{GUESS.held}</p>
          <div className="flex gap-2">
            <Button variant="primary" autoFocus onClick={() => void study.startCards()}>{GUESS.start}</Button>
            {leave}
          </div>
        </section>
      );
    case "compare":
      return (
        <section aria-label={ACTIVITIES.guessCompare.title} data-testid="compare" className={card}>
          <Compare step={step} session={session} study={study} leave={leave} />
        </section>
      );
    case "card":
      return (
        <>
        {session.guess.trim() && (
          <details data-testid="guess-strip" className="rounded-control border border-line bg-card px-3 py-2 text-small">
            <summary className="cursor-pointer select-none text-faint">{GUESS.label}</summary>
            <div className="mt-1.5"><GuessText guess={session.guess} problem={session.problem} label={GUESS.label} testId="guess-strip-text" /></div>
          </details>
        )}
        <section aria-label={`Card ${step.index + 1} of ${step.of}`} data-testid="lesson-card" className={card}>
          <ActivityHeader kind="lessonCard" detail={`card ${step.index + 1} of ${step.of}`} />
          <Highlightable study={study} card={step.id} text={step.text} highlights={marksOn(highlights, step.file, step.id)} />
          <Hint mode={session.hint} />
          {step.ask && <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} activity="quickCheck" />}
          <div className="flex flex-wrap items-center gap-2">
            {(!step.ask || answered) && <Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next card" : "Explain it"}</Button>}
            {leave}
            <Button variant="quiet" onClick={() => void study.report("error", "card")}>Report an error in this card</Button>
          </div>
        </section>
        </>
      );
    case "explain":
      return (
        <section aria-label="Explain it" data-testid="explain" className={card}>
          {session.guess.trim() && (
            <div data-testid="first-guess" className="flex flex-col gap-1 rounded-control border border-line p-3">
              <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Your first guess</p>
              <p className="whitespace-pre-wrap text-small text-soft">{session.guess}</p>
            </div>
          )}
          <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} activity="explain" />
          <div className="flex gap-2">
            {answered && <Button variant="primary" autoFocus onClick={() => void study.next()}>Done</Button>}
            {leave}
          </div>
        </section>
      );
    case "reading":
      return (
        <section aria-label="The lesson" data-testid="lesson-reading" className={card}>
          <ActivityHeader kind="reading" />
          <Hint mode={session.hint} />
          <Prose text={step.opener} />
          {step.cards.map((c) => <Highlightable key={c.id} study={study} card={c.id} text={c.text} highlights={marksOn(highlights, step.file, c.id)} />)}
          {/* After reading, the way on is practice (when the lesson is done); going back to the idea is the quiet choice. */}
          <div className="flex flex-wrap gap-2">
            {session.head && (session.head.action === "practise" || session.head.alsoPractise) ? (
              <>
                <Button variant="primary" autoFocus onClick={() => void study.practise()}>Practise</Button>
                <Button variant="quiet" onClick={() => void study.next()}>Back to this idea</Button>
              </>
            ) : (
              <Button variant="primary" autoFocus onClick={() => void study.next()}>Back to this idea</Button>
            )}
            <Button variant="quiet" onClick={() => void study.report("error", "lesson")}>Report an error in this lesson</Button>
          </div>
        </section>
      );
    case "practise":
      return (
        <section aria-label="Practise" className={card}>
          {step.ask ? <AskView ask={step.ask} study={study} rules={session.rules} showTag activity="practice" /> : <p className="text-body text-soft">There is no question to ask yet.</p>}
          <div className="flex gap-2">
            {(answered || !step.ask) && step.ask && <Button variant="primary" autoFocus onClick={() => void study.next()}>Next question</Button>}
            {leave}
          </div>
        </section>
      );
    case "know":
      return (
        <section aria-label="I already know this" data-testid="know" className={card}>
          {step.result === null && step.ask && (
            <>
              <ActivityHeader kind="prove" detail={`${step.index + 1} of ${step.of}`} />
              <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} activity={null} />
            </>
          )}
          {step.result === "reading" && <p role="status" className="flex items-center gap-2 text-body text-soft"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Reading your answers…</p>}
          {step.result === "reading" && <div><Button variant="primary" autoFocus onClick={() => void study.toHead()}>Continue without waiting</Button></div>}
          {step.result === "passed" && <p data-testid="know-passed" role="status" className="text-body">You already know this. It now counts as Holding.</p>}
          {step.result === "missed" && <p data-testid="know-missed" role="status" className="text-body">Not all of it yet. Your answers count as usual. The lesson opens at the first point you missed.</p>}
          <div className="flex gap-2">
            {step.result === null && step.ask?.stage === "answered" && <Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next question" : "Finish"}</Button>}
            {step.result === "passed" && <Button variant="primary" autoFocus onClick={() => void study.toHead()}>Back to this idea</Button>}
            {step.result === "missed" && <Button variant="primary" autoFocus onClick={() => void study.lessonAtMissed()}>Open the lesson at that point</Button>}
            {step.result === "missed" && <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>}
            {step.result === null && leave}
          </div>
        </section>
      );
    case "stopped":
      return (
        <>
          <section data-testid="stopped" role="status" className={card}>
            <p className="text-body text-soft">That is enough on this one for now. It will come back in a later sitting, when it has had time to settle.</p>
          </section>
          <div className="flex gap-2">
            {step.next ? <Button variant="primary" autoFocus onClick={() => ws.go({ page: "idea", space: session.space, idea: step.next!.idea })}>Next: {step.next.title}</Button> : null}
            <Button variant={step.next ? "secondary" : "primary"} autoFocus={!step.next} onClick={onBack}>Back to Space</Button>
            <Button variant="quiet" onClick={() => void study.toHead()}>This idea</Button>
          </div>
        </>
      );
  }
}

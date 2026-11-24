/**
 * An idea's page (the route `{ page: "idea" }`): breadcrumbs, the head (the
 * mark, the level, where it stands, the one action) and, under it, whatever
 * step the study session is at: the waiting screen, the opener, a card and its
 * tap, Explain it, the lesson read through, a question, "I already know this",
 * the kind stop, or the error. It draws what `useStudy()` and the Space's
 * learning say and calls the session's intents; it decides nothing.
 */
import { Clock, Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { HINT_TEXT, lessonIsReady, MARK_WORDS, type IdeaSession, type IdeaView, type SpaceView, type Study } from "../../core";
import { ActivityHeader } from "../components/ActivityHeader";
import { Button } from "../components/Button";
import { TextArea } from "../components/Controls";
import * as Marks from "../components/Marks";
import { Chip, Verdict } from "../components/Marks";
import { Eyebrow, Foot, Part, StepCard } from "../components/StepCard";
import { Frame } from "../components/Page";
import { Mark, standingFor, STANDING_COLOUR } from "../graph/Mark";
import { Notes } from "../notes/Notes";
import { Offers } from "../splits/Offers";
import { Objections } from "../learn/Objections";
import { useSpaceView } from "../spaces/useRead";
import { ACTIVITIES, cardsLeft, GUESS, LEVEL_WORDS, rememberedFor, WAITING, WARM_UP, WORTH_REVISITING } from "../words";
import { useSnapshot, useStudy, useTutor, useWorkspace } from "../workspace";
import { AskView } from "./AskView";
import { Highlightable } from "./Highlights";
import { Prose } from "../prose/Prose";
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
        {lessonBusy && <Waiting what="Writing a lesson…" hint={WAITING.writing.background} />}
        {head && (
          <div className="flex flex-wrap items-center gap-2">
            {head.action === "practice" ? (
              <Button variant="primary" autoFocus onClick={() => void study.practice()}>Practice</Button>
            ) : (
              <Button variant="primary" autoFocus onClick={() => void study.continueLesson()}>{head.action === "continue" ? "Continue the lesson" : "Start the lesson"}</Button>
            )}
            {head.alsoPractice && <Button variant="quiet" onClick={() => void study.practice()}>Practice</Button>}
            {head.readLesson && head.action === "practice" && <Button variant="quiet" onClick={() => void study.readLesson()}>Read the lesson</Button>}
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
      <StepBody step={step} session={session} study={study} highlights={idea.highlights} leave={leave} onBack={onBack} points={idea.keyPoints.length} />
      {(step.kind === "card" || step.kind === "reading" || step.kind === "practice") && <Tutor space={session.space} idea={idea.id} />}
    </>
  );
}

/** The learner's first guess, shown back with the problem it answers, so the question is never lost: a recessed part of the step's card. */
function GuessText({ guess, problem, label, testId }: { guess: string; problem: string | null; label: string; testId: string }) {
  return (
    <Part recessed testId={testId}>
      {problem && (
        <div data-testid={`${testId}-problem`} className="flex flex-col gap-1">
          <Eyebrow>{GUESS.problem}</Eyebrow>
          <div className="text-small text-soft"><Prose text={problem} /></div>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Eyebrow>{label}</Eyebrow>
        <p className="whitespace-pre-wrap text-small text-soft">{guess}</p>
      </div>
    </Part>
  );
}

/** A wait, said in full: a spinner and what is happening, then (muted) how long and what to do meanwhile. */
function Waiting({ what, hint }: { what: string; hint?: string }) {
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="flex items-center gap-2 text-body font-medium text-ink"><Loader2 className="size-3.5 animate-spin" aria-hidden /> {what}</p>
      {hint && <p className="pl-5.5 text-small text-faint">{hint}</p>}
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
    <StepCard label={ACTIVITIES.guessCompare.title} testId="compare">
      <Part><ActivityHeader kind="guessCompare" /></Part>
      <GuessText guess={guess} problem={session.problem ?? step.opener} label={GUESS.label} testId="compare-guess" />
      {(mine?.text || streaming) && (
        <Part>
          {mine && mine.text !== "" && <div data-testid="compare-comment" aria-live="polite"><Prose text={mine.text} /></div>}
          {streaming && <Waiting what={GUESS.comparing} hint={WAITING.compare} />}
        </Part>
      )}
      <Foot>
        <Button variant="primary" autoFocus onClick={() => void study.next()}>{GUESS.next}</Button>
        {leave}
      </Foot>
    </StepCard>
  );
}

/** The lesson being written: the two stages with how long each has taken, what each is, what to do meanwhile, and the cards as they come. When it is ready, Start the lesson is there, focused. */
function Writing({ session, study, onBack, points }: { session: IdeaSession; study: Study; onBack(): void; points: number }) {
  const l = session.lesson;
  const start = useRef<HTMLButtonElement>(null);
  const ready = lessonIsReady(l);
  useEffect(() => {
    if (ready) start.current?.focus();
  }, [ready]);
  if (l?.phase === "failed")
    return (
      <StepCard label="The lesson could not be written" testId="lesson-error" role="alert">
        <Part>
          <Eyebrow>Something went wrong</Eyebrow>
          <p className="text-body text-danger">{l.error?.message}</p>
        </Part>
        <Foot><Button onClick={() => void study.continueLesson()}>Try again</Button><Button variant="quiet" onClick={onBack}>Back to Space</Button></Foot>
      </StepCard>
    );
  const stage = !l || l.step === "lesson" ? 0 : 1;
  const cards = l?.preview?.cards ?? [];
  const about = Math.min(6, Math.max(2, points));
  // Before any text, say what the model is doing; once cards come, count them.
  const doing = WAITING.writing.modelDoing(l?.status ?? null);
  const noteText = stage === 0 ? (cards.length === 0 ? doing : null) ?? WAITING.writing.cardsSoFar(cards.length, about) : doing;
  const note = noteText === null ? undefined : { at: stage, text: noteText };
  return (
    <StepCard label={WAITING.writing.title} testId="lesson-writing">
      <Part>
        <h2 className="text-heading font-semibold text-ink">{ready ? WAITING.writing.ready : WAITING.writing.title}</h2>
        {ready ? (
          <p className="text-small text-soft">{WAITING.writing.readyHint}</p>
        ) : (
          <>
            <Marks.Steps labels={WAITING.writing.steps} step={stage} note={note} className="text-body" />
            <div role="status" className="flex flex-col gap-1 text-small text-soft">
              <p>{stage === 0 ? WAITING.writing.lesson : WAITING.writing.questions}</p>
              <p className="text-faint">{WAITING.writing.meanwhile}</p>
            </div>
          </>
        )}
      </Part>
      {!ready && (l?.preview?.opener || cards.length > 0) && (
        <Part>
          {l?.preview?.opener && <Prose text={l.preview.opener} />}
          {cards.map((c, i) => <Prose key={i} text={c} />)}
        </Part>
      )}
      <Foot>
        {ready && <Button ref={start} variant="primary" autoFocus onClick={() => void study.continueLesson()}>{WAITING.writing.start}</Button>}
        <Button variant={ready ? "quiet" : "secondary"} onClick={onBack}>Back to Space</Button>
      </Foot>
    </StepCard>
  );
}

export function StepBody({ step, session, study, highlights = [], leave, onBack, points = 3 }: { step: IdeaSession["step"]; session: IdeaSession; study: Study; /** The idea's highlights, for the cards (the sitting has none to show). */ highlights?: IdeaView["highlights"]; leave: ReactNode; onBack(): void; /** How many key points the idea has: how many cards its lesson will have, roughly. */ points?: number }) {
  const ws = useWorkspace();
  const [take, setTake] = useState("");
  switch (step.kind) {
    case "head":
      return null;
    case "writing":
      return <Writing session={session} study={study} onBack={onBack} points={points} />;
    case "opener":
      return (
        <StepCard label="Opener" testId="opener">
          <Part>
            <ActivityHeader kind={OPENER_ACTIVITY[step.opener.kind]} />
            {step.opener.kind === "problem" && <p className="text-small text-soft">{WARM_UP.line}</p>}
            <Prose text={step.opener.text} />
            <Hint mode={session.hint} />
            {step.opener.kind === "take" ? (
              <label className="flex flex-col gap-1.5">
                <span className="text-small text-faint">Your take (kept, never graded)</span>
                <TextArea aria-label="Your take" rows={3} value={take} onChange={(e) => setTake(e.target.value)} />
              </label>
            ) : null}
            {step.opener.kind === "problem" ? (
              <label className="flex flex-col gap-1.5">
                <span className="text-small text-faint">What do you think?</span>
                <TextArea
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
                />
              </label>
            ) : null}
          </Part>
          <Foot>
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
          </Foot>
        </StepCard>
      );
    case "guessed":
      return (
        <StepCard label={GUESS.label} testId="guess-back">
          <Part><ActivityHeader kind="warmUp" /></Part>
          <GuessText guess={session.guess} problem={session.problem ?? step.opener} label={GUESS.label} testId="guess-back-text" />
          <Part><p role="status" className="text-body">{GUESS.held}</p></Part>
          <Foot>
            <Button variant="primary" autoFocus onClick={() => void study.startCards()}>{GUESS.start}</Button>
            {leave}
          </Foot>
        </StepCard>
      );
    case "compare":
      return <Compare step={step} session={session} study={study} leave={leave} />;
    case "card": {
      const nextCard = <Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next card" : "Explain it"}</Button>;
      const reportCard = <Objections objections={[{ what: "error", label: "Report an error in this card", onSend: (note) => void study.report("error", "card", note) }]} />;
      return (
        <>
        {session.guess.trim() && (
          <details data-testid="guess-strip" className="rounded-control border border-line bg-card px-3 py-2 text-small">
            <summary className="cursor-pointer select-none text-faint">{GUESS.label}</summary>
            <div className="mt-1.5 overflow-hidden rounded-control border border-line"><GuessText guess={session.guess} problem={session.problem} label={GUESS.label} testId="guess-strip-text" /></div>
          </details>
        )}
        <StepCard label={`Card ${step.index + 1} of ${step.of}`} testId="lesson-card">
          <Part>
            <ActivityHeader kind="lessonCard" detail={`card ${step.index + 1} of ${step.of}`} />
            <Highlightable study={study} card={step.id} text={step.text} highlights={marksOn(highlights, step.file, step.id)} />
            <Hint mode={session.hint} />
          </Part>
          {step.ask ? (
            <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} activity="quickCheck" next={nextCard} leave={leave} quiet={reportCard} />
          ) : (
            <Foot quiet={reportCard}>{nextCard}{leave}</Foot>
          )}
        </StepCard>
        </>
      );
    }
    case "explain":
      return (
        <StepCard label="Explain it" testId="explain">
          <AskView
            ask={step.ask}
            study={study}
            rules={session.rules}
            showTag={false}
            activity="explain"
            context={session.guess.trim() ? (
              <div data-testid="first-guess" className="flex flex-col gap-1 rounded-control bg-recessed px-3 py-2.5">
                <Eyebrow>Your first guess</Eyebrow>
                <p className="whitespace-pre-wrap text-small text-soft">{session.guess}</p>
              </div>
            ) : undefined}
            next={<Button variant="primary" autoFocus onClick={() => void study.next()}>Done</Button>}
            leave={leave}
          />
        </StepCard>
      );
    case "reading":
      return (
        <StepCard label="The lesson" testId="lesson-reading">
          <Part>
            <ActivityHeader kind="reading" />
            <Hint mode={session.hint} />
            {/* The opener is the way in, set apart as a quiet lead; each card is a section of its own, ruled off from the one before. */}
            <div data-testid="lesson-opener" className="max-w-[68ch] border-l-2 border-line pl-4"><Prose text={step.opener} lead /></div>
            {step.cards.map((c, i) => (
              <section key={c.id} aria-label={`Card ${i + 1} of ${step.cards.length}`} data-testid="lesson-section" className="mt-2 border-t border-line pt-5">
                <Highlightable study={study} card={c.id} text={c.text} highlights={marksOn(highlights, step.file, c.id)} />
              </section>
            ))}
          </Part>
          {/* After reading, the way on is practice (when the lesson is done); going back to the idea is the quiet choice. */}
          <Foot quiet={<Objections objections={[{ what: "error", label: "Report an error in this lesson", onSend: (note) => void study.report("error", "lesson", note) }]} />}>
            {session.head && (session.head.action === "practice" || session.head.alsoPractice) ? (
              <>
                <Button variant="primary" autoFocus onClick={() => void study.practice()}>Practice</Button>
                <Button variant="quiet" onClick={() => void study.next()}>Back to this idea</Button>
              </>
            ) : (
              <Button variant="primary" autoFocus onClick={() => void study.next()}>Back to this idea</Button>
            )}
          </Foot>
        </StepCard>
      );
    case "practice":
      return (
        <StepCard label="Practice">
          {step.ask ? (
            <AskView ask={step.ask} study={study} rules={session.rules} showTag activity="practice" next={<Button variant="primary" autoFocus onClick={() => void study.next()}>Next question</Button>} leave={leave} />
          ) : (
            <>
              <Part>
                <ActivityHeader kind="practice" />
                <p data-testid="no-question" className="text-body text-soft">{WAITING.noQuestion}</p>
              </Part>
              <Foot>
                <Button variant="primary" autoFocus onClick={() => void study.readLesson()}>Read the lesson</Button>
                {leave}
              </Foot>
            </>
          )}
        </StepCard>
      );
    case "know":
      return (
        <StepCard label="I already know this" testId="know">
          {step.result === null && step.ask && (
            <AskView
              ask={step.ask}
              study={study}
              rules={session.rules}
              showTag={false}
              activity="prove"
              detail={`${step.index + 1} of ${step.of}`}
              next={<Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next question" : "Finish"}</Button>}
              leave={leave}
            />
          )}
          {step.result !== null && (
            <>
              <Part>
                <ActivityHeader kind="prove" status={step.result === "passed" ? <Verdict tone="right">Holding</Verdict> : step.result === "missed" ? <Verdict tone="partly">Not all of it yet</Verdict> : undefined} />
                {step.result === "reading" && <Waiting what="Reading your answers…" hint={WAITING.knowReading} />}
                {step.result === "passed" && <p data-testid="know-passed" role="status" className="text-body">You already know this. It now counts as Holding.</p>}
                {step.result === "missed" && <p data-testid="know-missed" role="status" className="text-body">Not all of it yet. Your answers count as usual. The lesson opens at the first point you missed.</p>}
              </Part>
              <Foot>
                {step.result === "reading" && <Button variant="primary" autoFocus onClick={() => void study.toHead()}>Continue without waiting</Button>}
                {step.result === "passed" && <Button variant="primary" autoFocus onClick={() => void study.toHead()}>Back to this idea</Button>}
                {step.result === "missed" && <Button variant="primary" autoFocus onClick={() => void study.lessonAtMissed()}>Open the lesson at that point</Button>}
                {step.result === "missed" && <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>}
              </Foot>
            </>
          )}
        </StepCard>
      );
    case "stopped":
      return (
        <StepCard label="Stopped for now" testId="stopped" role="status">
          <Part>
            <p className="text-body text-soft">That is enough on this one for now. It will come back in a later sitting, when it has had time to settle.</p>
          </Part>
          <Foot>
            {step.next ? <Button variant="primary" autoFocus onClick={() => ws.go({ page: "idea", space: session.space, idea: step.next!.idea })}>Next: {step.next.title}</Button> : null}
            <Button variant={step.next ? "secondary" : "primary"} autoFocus={!step.next} onClick={onBack}>Back to Space</Button>
            <Button variant="quiet" onClick={() => void study.toHead()}>This idea</Button>
          </Foot>
        </StepCard>
      );
  }
}

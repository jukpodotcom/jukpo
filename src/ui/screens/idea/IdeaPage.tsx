/**
 * An idea's page (the route `{ page: "idea" }`): breadcrumbs, the head (the
 * mark, the level, where it stands, the one action) and, under it, whatever
 * step the study session is at: the waiting screen, the opener, a card and its
 * tap, Explain it, the lesson read through, a question, "I already know this",
 * the kind stop, or the error. It draws what `useStudy()` and the Space's
 * learning say and calls the session's intents; it decides nothing.
 */
import { Clock, Loader2, MoreHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { HINT_TEXT, MARK_WORDS, type IdeaSession, type RoundEnd, type IdeaView, type SpaceView, type Study } from "../../../core";
import { ActivityHeader } from "../../components/ActivityHeader";
import { Button } from "../../components/Button";
import { TextArea } from "../../components/Controls";
import * as Marks from "../../components/Marks";
import { Chip, Elapsed, Verdict } from "../../components/Marks";
import { Eyebrow, Foot, Part, StepCard } from "../../components/StepCard";
import { Frame } from "../../components/Page";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { Mark, standingFor, STANDING_COLOUR } from "../spaces/graph/Mark";
import { Notes } from "../../notes/Notes";
import { Offers } from "../../splits/Offers";
import { ObjectionForm, Objections } from "../../learn/Objections";
import { DropdownMenu } from "../../components/Menu";
import { useSpaceView } from "../../app/useRead";
import { ACTIVITIES, cardsLeft, GUESS, LEVEL_WORDS, rememberedFor, ROUND_END, WAITING, WARM_UP, WORTH_REVISITING } from "../../app/words";
import { useSnapshot, useStudy, useTutor, useWorkspace } from "../../app/workspace";
import { AskView } from "../../learn/AskView";
import { Highlightable } from "./Highlights";
import { Prose } from "../../content/prose/Prose";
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

const stepKey = (step: IdeaSession["step"]): string => `${step.kind}:${"index" in step ? step.index : ""}:${"draft" in step ? step.draft : ""}:${"owed" in step ? step.owed : ""}`;

/**
 * The head's way on: one primary (the lesson, or practice once it is read), at most one secondary beside it (the
 * lesson again when practice is the primary, practice when the lesson was left halfway), and everything else in one
 * "More" menu at the right: I already know this, Too big, Too small, Report an error in this lesson. Back to Space is
 * the breadcrumb's; the next idea is offered where a round ends, not here.
 */
function HeadActions({ head, study, hasLesson }: { head: NonNullable<IdeaSession["head"]>; study: Study; hasLesson: boolean }) {
  const [reporting, setReporting] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  if (reporting)
    return (
      <div className="flex flex-wrap items-center gap-2">
        {/* Sent, the form goes and the row comes back, its primary focused; the page says what the report does. */}
        <ObjectionForm what="error" onSend={(note) => { setReporting(false); void study.report("error", "lesson", note); }} onCancel={() => { setReporting(false); setTimeout(() => more.current?.focus(), 0); }} />
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {head.action === "practice" ? (
        <Button variant="primary" autoFocus onClick={() => void study.practice()}>Practice</Button>
      ) : (
        <Button variant="primary" autoFocus onClick={() => void study.continueLesson()}>{head.action === "continue" ? "Continue the lesson" : "Start the lesson"}</Button>
      )}
      {head.action === "practice" && head.readLesson ? (
        <Button variant="quiet" onClick={() => void study.readLesson()}>Read the lesson</Button>
      ) : head.alsoPractice ? (
        <Button variant="quiet" onClick={() => void study.practice()}>Practice</Button>
      ) : null}
      <span className="flex-1" />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button ref={more} variant="quiet" icon aria-label="More for this idea">
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {head.knowIt && <DropdownMenu.Item onSelect={() => void study.knowIt()}>I already know this</DropdownMenu.Item>}
          <DropdownMenu.Item onSelect={() => void study.size("tooBig")}>Too big…</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => void study.size("tooSmall")}>Too small…</DropdownMenu.Item>
          {hasLesson && (
            <>
              <DropdownMenu.Separator />
              <DropdownMenu.Item onSelect={() => setReporting(true)}>Report an error in this lesson…</DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
}

function Steps({ view, idea, session, study, onBack }: { view: SpaceView; idea: IdeaView; session: IdeaSession; study: Study; onBack(): void }) {
  const step = session.step;
  const box = useRef<HTMLDivElement>(null);
  useFocusStays(box, stepKey(step));
  const head = session.head;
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
        {lessonBusy && <Waiting what="Writing a lesson…" hint={WAITING.writing.background} />}
        {head && <HeadActions head={head} study={study} hasLesson={!!idea.lesson} />}
        {/* Under the way on, so it never competes with it. */}
        {!lessonBusy && idea.lesson && <Tutor space={session.space} idea={idea.id} />}
      </>
    );
  }

  const leave = <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>;

  return (
    <>
      <Head view={view} idea={idea} session={session} />
      {/* A wait says what it waits for itself; the line is for the steps the learner reads while the writing goes on. */}
      {step.kind !== "writing" && <WritingLine session={session} />}
      {notice}
      <div ref={box} className="contents">
      <StepBody step={step} session={session} study={study} highlights={idea.highlights} leave={leave} onBack={onBack} />
      </div>
      {/* The tutor works from the kept lesson: none while it is still being written. */}
      {((step.kind === "card" && !step.draft) || step.kind === "reading" || step.kind === "practice") && <Tutor space={session.space} idea={idea.id} />}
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

/** A wait, said in full: a spinner and what is happening (with its one clock, if `clock`), then (muted) how long and what to do meanwhile. */
function Waiting({ what, hint, clock }: { what: string; hint?: string; clock?: boolean }) {
  return (
    <div role="status" className="flex flex-col gap-0.5">
      <p className="flex items-center gap-2 text-body font-medium text-ink"><Loader2 className="size-3.5 animate-spin" aria-hidden /> <span data-testid="wait-what">{what}{clock && <Elapsed />}</span></p>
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
          {streaming && <ThinkingNotes thoughts={mine?.thoughts} />}
        </Part>
      )}
      <Foot>
        <Button variant="primary" autoFocus onClick={() => void study.next()}>{GUESS.next}</Button>
        {leave}
      </Foot>
    </StepCard>
  );
}

/**
 * The quiet line above a lesson still being read as it is written: how far it has got ("Writing the lesson · 2 of
 * about 4 cards written", then "Lesson complete · getting your questions ready"), and what the model is doing when
 * it is not writing (thinking, with the seconds). It goes when the lesson is kept: the screen under it never swaps.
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

/** What the learner has read of a lesson still being written, tucked away, to look back at while they wait. */
function ReadSoFar({ read }: { read: readonly string[] }) {
  if (read.length === 0) return null;
  return (
    <Part>
      <details data-testid="read-so-far" className="text-small">
        <summary className="cursor-pointer select-none text-soft">{WAITING.writing.readSoFar}</summary>
        <div className="mt-3 flex flex-col gap-4 text-body">{read.map((t, i) => <Prose key={i} text={t} />)}</div>
      </details>
    </Part>
  );
}

/**
 * The end of what is written, while the learner reads the lesson as it comes: before the opening (the two stages,
 * what the model is doing), the next card (in the card's own place, said calmly; it appears on its own), or, past the
 * last card, the questions. Or the lesson could not be written: why, Try again, and what was read kept on screen.
 */
function Writing({ step, session, study, onBack, leave }: { step: Extract<IdeaSession["step"], { kind: "writing" }>; session: IdeaSession; study: Study; onBack(): void; leave: ReactNode }) {
  const l = session.lesson;
  if (l?.phase === "failed")
    return (
      <StepCard label="The lesson could not be written" testId="lesson-error" role="alert">
        <Part>
          <Eyebrow>Something went wrong</Eyebrow>
          <p className="text-body text-danger">{l.error?.message}</p>
        </Part>
        <ReadSoFar read={step.read} />
        <Foot><Button onClick={() => void study.continueLesson()}>Try again</Button><Button variant="quiet" onClick={onBack}>Back to Space</Button></Foot>
      </StepCard>
    );
  const w = step.waiting;
  if (w.for === "card") {
    const of = session.writing?.of;
    return (
      <StepCard label={WAITING.writing.nextCard(w.index + 1)} testId="lesson-next" state="draft">
        <Part>
          <ActivityHeader kind="lessonCard" detail={of ? `card ${w.index + 1} of about ${of}` : `card ${w.index + 1}`} />
          {/* The thinking status joins the wait here, where the learner is looking. */}
          <Waiting key={w.index} what={WAITING.writing.nextCard(w.index + 1, WAITING.writing.modelDoing(l?.status ?? null))} hint={WAITING.writing.nextCardHint} clock />
          <ThinkingNotes thoughts={l?.status?.thoughts} />
        </Part>
        <ReadSoFar read={step.read} />
        <Foot>
          <Button variant="secondary" onClick={onBack}>Back to Space</Button>
          {leave}
        </Foot>
      </StepCard>
    );
  }
  if (w.for === "questions")
    return (
      <StepCard label={WAITING.writing.questionsWait} testId="questions-waiting">
        <Part>
          <ActivityHeader kind="quickCheck" />
          <Waiting what={[WAITING.writing.questionsWait, WAITING.writing.modelDoing(l?.status ?? null)].filter(Boolean).join(" · ")} hint={WAITING.writing.questionsHint} clock />
        </Part>
        <ReadSoFar read={step.read} />
        <Foot>
          <Button variant="secondary" onClick={onBack}>Back to Space</Button>
          {leave}
        </Foot>
      </StepCard>
    );
  // Before the opening: what the model is doing, then how many cards have come.
  const stage = !l || l.step === "lesson" ? 0 : 1;
  const doing = WAITING.writing.modelDoing(l?.status ?? null);
  const noteText = stage === 0 ? doing ?? WAITING.writing.cardsSoFar(0, 0) : doing;
  return (
    <StepCard label={WAITING.writing.title} testId="lesson-writing">
      <Part>
        <h2 className="text-heading font-semibold text-ink">{WAITING.writing.title}</h2>
        <Marks.Steps labels={WAITING.writing.steps} step={stage} note={noteText === null ? undefined : { at: stage, text: noteText }} className="text-body" />
        <div role="status" className="flex flex-col gap-1 text-small text-soft">
          <p>{stage === 0 ? WAITING.writing.lesson : WAITING.writing.questions}</p>
          <p className="text-faint">{WAITING.writing.meanwhile}</p>
        </div>
        <ThinkingNotes thoughts={l?.status?.thoughts} />
      </Part>
      <Foot>
        <Button variant="secondary" onClick={onBack}>Back to Space</Button>
      </Foot>
    </StepCard>
  );
}

/** The end of a practice round: what it did, the one way on, "Keep practising" once the bank has more, and the lesson again. */
function RoundEndCard({ done, session, study, onBack, leave }: { done: RoundEnd; session: IdeaSession; study: Study; onBack(): void; leave: ReactNode }) {
  const ws = useWorkspace();
  const more = done.fresh > 0;
  return (
    <>
      <Part testId="round-end">
        <ActivityHeader kind="practice" detail={ROUND_END.title} status={<Chip colour="var(--sage-ink)">{ROUND_END.tally(done.answered, done.right)}</Chip>} />
        <p className="text-body text-soft">{ROUND_END.said}</p>
        <p data-testid="round-more" role="status" aria-live="polite" className="text-small text-faint">{more ? ROUND_END.ready(done.fresh) : ROUND_END.writing}</p>
      </Part>
      <Foot>
        {done.next ? (
          <Button variant="primary" autoFocus onClick={() => ws.go({ page: "idea", space: session.space, idea: done.next!.idea })}>{ROUND_END.nextIdea(done.next.title)}</Button>
        ) : (
          <Button variant="primary" autoFocus onClick={onBack}>{ROUND_END.backToSpace}</Button>
        )}
        <Button variant="secondary" disabled={!more} onClick={() => void study.next()}>{ROUND_END.keep}</Button>
        <Button variant="quiet" onClick={() => void study.readLesson()}>{ROUND_END.readAgain}</Button>
        {leave}
      </Foot>
    </>
  );
}

export function StepBody({ step, session, study, highlights = [], leave, onBack }: { step: IdeaSession["step"]; session: IdeaSession; study: Study; /** The idea's highlights, for the cards (the sitting has none to show). */ highlights?: IdeaView["highlights"]; leave: ReactNode; onBack(): void }) {
  const ws = useWorkspace();
  const [take, setTake] = useState("");
  // The next idea is offered where a round ends (the lesson's Explain it, a practice round with nothing left), as the quiet way on.
  const upNext = session.next ? <Button variant="quiet" onClick={() => ws.go({ page: "idea", space: session.space, idea: session.next!.idea })}>Next: {session.next.title}</Button> : null;
  switch (step.kind) {
    case "head":
      return null;
    case "writing":
      return <Writing step={step} session={session} study={study} onBack={onBack} leave={leave} />;
    case "opener":
      return (
        <StepCard label="Opener" testId="opener">
          <Part>
            <ActivityHeader kind={OPENER_ACTIVITY[step.opener.kind]} />
            {step.opener.kind === "problem" && <p className="text-small text-soft">{WARM_UP.line}</p>}
            <Prose text={step.opener.text} />
            {!step.whole && <p role="status" data-testid="opener-writing" className="flex items-center gap-2 text-small text-faint"><Loader2 className="size-3 animate-spin" aria-hidden /> {WAITING.writing.openerStill}</p>}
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
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && session.guess.trim() && step.whole) {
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
              <Button variant="primary" autoFocus disabled={!step.whole} onClick={() => void study.saveTake(take)}>{take.trim() ? "Save and read" : "Skip and read"}</Button>
            ) : step.opener.kind === "problem" ? (
              <>
                <Button variant="primary" disabled={!session.guess.trim() || !step.whole} onClick={() => void study.submitGuess()}>See how it works</Button>
                <Button variant="quiet" disabled={!step.whole} onClick={() => void study.skipProblem()}>Skip</Button>
              </>
            ) : (
              <Button variant="primary" autoFocus disabled={!step.whole} onClick={() => void study.startCards()}>Read the lesson</Button>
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
      // A card of a lesson still being written: its text, plainly (no highlights, no reports: it has no id yet), and Next.
      // Where Next goes is the core's (`then`): the next card, a check owed by a card read as the lesson was written, or the end.
      const nextWords = step.then === "card" ? "Next card" : step.then === "check" ? WAITING.writing.toChecks(step.owed !== null) : step.draft ? WAITING.writing.doneReading : "Explain it";
      const nextCard = <Button variant="primary" autoFocus onClick={() => void study.next()}>{nextWords}</Button>;
      const reportCard = step.draft ? undefined : <Objections objections={[{ what: "error", label: "Report an error in this card", onSend: (note) => void study.report("error", "card", note) }]} />;
      const of = step.about ? `about ${step.of}` : `${step.of}`;
      const text = step.id && step.file ? <Highlightable study={study} card={step.id} text={step.text} highlights={marksOn(highlights, step.file, step.id)} /> : <Prose text={step.text} />;
      return (
        <>
        {session.guess.trim() && (
          <details data-testid="guess-strip" className="rounded-control border border-line bg-card px-3 py-2 text-small">
            <summary className="cursor-pointer select-none text-faint">{GUESS.label}</summary>
            <div className="mt-1.5 overflow-hidden rounded-control border border-line"><GuessText guess={session.guess} problem={session.problem} label={GUESS.label} testId="guess-strip-text" /></div>
          </details>
        )}
        <StepCard label={step.owed ? `Card ${step.index + 1} of ${of} · quick check` : `Card ${step.index + 1} of ${of}`} testId="lesson-card" state={step.draft ? "draft" : step.owed ? "owed" : undefined}>
          <Part>
            {step.owed ? (
              <>
                {/* Read while it was written, with no check then: the check now, the card tucked away if it reads as it did. */}
                <ActivityHeader kind="lessonCard" detail={`card ${step.index + 1} of ${step.of}`} />
                {step.owed === "folded" ? (
                  <details data-testid="owed-card" className="text-small">
                    <summary className="cursor-pointer select-none text-soft">{WAITING.writing.owedCard(step.index + 1)}</summary>
                    <div className="mt-3 text-body">{text}</div>
                  </details>
                ) : (
                  text
                )}
              </>
            ) : (
              <>
                <ActivityHeader kind="lessonCard" detail={`card ${step.index + 1} of ${of}`} />
                {text}
                <Hint mode={session.hint} />
              </>
            )}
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
            next={<><Button variant="primary" autoFocus onClick={() => void study.next()}>Done</Button>{upNext}</>}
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
          ) : step.done ? (
            <RoundEndCard done={step.done} session={session} study={study} onBack={onBack} leave={leave} />
          ) : (
            <>
              <Part>
                <ActivityHeader kind="practice" />
                <p data-testid="no-question" className="text-body text-soft">{WAITING.noQuestion}</p>
              </Part>
              <Foot>
                <Button variant="primary" autoFocus onClick={() => void study.readLesson()}>Read the lesson</Button>
                {upNext}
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

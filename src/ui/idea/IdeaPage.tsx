/**
 * An idea's page (the route `{ page: "idea" }`): breadcrumbs, the head (the
 * mark, the level, where it stands, the one action) and, under it, whatever
 * step the study session is at: the waiting screen, the opener, a card and its
 * tap, Explain it, the lesson read through, a question, "I already know this",
 * the kind stop, or the error. It draws what `useStudy()` and the Space's
 * learning say and calls the session's intents; it decides nothing.
 */
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MARK_WORDS, type IdeaSession, type IdeaView, type SpaceView, type Study } from "../../core";
import { Button } from "../components/Button";
import { Chip } from "../components/Marks";
import { Frame } from "../components/Page";
import { Mark, standingFor, STANDING_COLOUR, standingWord } from "../graph/Mark";
import { useSpaceView } from "../spaces/useRead";
import { rememberedFor, WORTH_REVISITING } from "../words";
import { useSnapshot, useStudy, useWorkspace } from "../workspace";
import { AskView } from "./AskView";
import { Prose } from "./Prose";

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
    const t = setTimeout(() => heading.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  return (
    <Frame title={found?.i.title ?? ""} testId="idea-title" headingRef={heading}>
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
  const builds = idea.buildsOn.map((b) => view.state.areas.flatMap((a) => a.ideas).find((i) => i.id === b)).filter((b): b is IdeaView => !!b && (view.learning.ideas.get(b.id)?.level ?? "new") === "new" || (!!b && view.learning.ideas.get(b.id)?.level === "learning"));
  const line = [
    mine?.lesson ? `In progress · ${mine.lesson.cards - mine.lesson.cardsRead} card${mine.lesson.cards - mine.lesson.cardsRead === 1 ? "" : "s"} left` : null,
    mine?.rememberedFor ? rememberedFor(mine.rememberedFor) : null,
    standing.level === "new" ? "Not started yet." : null,
    builds.length > 0 ? `Builds on ${builds.map((b) => b.title).join(", ")}` : null,
  ].filter(Boolean).join(" · ");
  return (
    <section aria-label="Where it stands" data-testid="idea-head" className={card}>
      <div className="flex items-start gap-3">
        <Mark standing={standing} size={32} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-title font-semibold">
            {idea.title}
            <span className="text-tiny font-medium" style={{ color: STANDING_COLOUR[standing.level] }}>{standingWord({ ...standing, next: false })}</span>
            {mine?.worthRevisiting && <Chip colour="var(--amber)">{WORTH_REVISITING}</Chip>}
          </p>
          {line && <p className="mt-0.5 text-small text-faint">{line}</p>}
          {idea.afterThis && <p className="mt-0.5 text-small text-soft">{idea.afterThis}</p>}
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
  const standing = view.learning.ideas.get(idea.id);
  const hasBank = idea.keyPoints.some((k) => k.bank.length > 0);
  const readSome = idea.lesson ? idea.cardReads.some((r) => r.lesson === idea.lesson!.file) : false;
  const lessonFirst = !readSome || !!standing?.lesson;
  const notice = session.notice && <p role="status" data-testid="idea-notice" className="rounded-panel border border-line bg-card p-3 text-body text-soft shadow-card">{session.notice}</p>;
  const lessonBusy = session.lesson?.phase === "writing";

  if (step.kind === "head") {
    const failed = session.lesson?.phase === "failed" ? session.lesson.error : null;
    return (
      <>
        <Head view={view} idea={idea} session={session} />
        {notice}
        {failed && (
          <section role="alert" data-testid="lesson-error" className="flex flex-col gap-2 rounded-panel border border-danger bg-card p-5 shadow-card">
            <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Something went wrong</p>
            <p className="text-body text-danger">{failed.message}</p>
          </section>
        )}
        {lessonBusy && <p role="status" className="flex items-center gap-2 text-small text-faint"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Writing a lesson…</p>}
        <div className="flex flex-wrap items-center gap-2">
          {lessonFirst || !hasBank ? (
            <Button variant="primary" autoFocus onClick={() => void study.continueLesson()}>{readSome ? "Continue the lesson" : "Start the lesson"}</Button>
          ) : (
            <Button variant="primary" autoFocus onClick={() => void study.practise()}>Practise</Button>
          )}
          {!lessonFirst && hasBank && <Button onClick={() => void study.readLesson()}>Read the lesson</Button>}
          {lessonFirst && hasBank && readSome && <Button onClick={() => void study.practise()}>Practise</Button>}
          {hasBank && standing && (standing.level === "new" || standing.level === "learning") && <Button onClick={() => void study.knowIt()}>I already know this</Button>}
          <Button variant="quiet" onClick={() => void study.size("tooBig")}>Too big</Button>
          <Button variant="quiet" onClick={() => void study.size("tooSmall")}>Too small</Button>
          <Button variant="quiet" onClick={onBack}>Back to Space</Button>
        </div>
      </>
    );
  }

  const leave = <Button variant="quiet" onClick={() => void study.toHead()}>Back to this idea</Button>;

  return (
    <>
      <Head view={view} idea={idea} session={session} />
      {notice}
      <StepBody step={step} session={session} study={study} leave={leave} onBack={onBack} />
    </>
  );
}

function StepBody({ step, session, study, leave, onBack }: { step: IdeaSession["step"]; session: IdeaSession; study: Study; leave: ReactNode; onBack(): void }) {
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
          <Prose text={step.opener.text} />
          {step.opener.kind === "take" ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-small text-faint">Your take (kept, never graded)</span>
              <textarea aria-label="Your take" rows={3} value={take} onChange={(e) => setTake(e.target.value)} className="rounded-control border border-line bg-card p-2 text-body" />
            </label>
          ) : null}
          <div className="flex gap-2">
            {step.opener.kind === "take" ? <Button variant="primary" autoFocus onClick={() => void study.saveTake(take)}>{take.trim() ? "Save and read" : "Skip and read"}</Button> : <Button variant="primary" autoFocus onClick={() => void study.startCards()}>{step.opener.kind === "problem" ? "Skip the problem" : "Read the lesson"}</Button>}
            {leave}
          </div>
        </section>
      );
    case "card":
      return (
        <section aria-label={`Card ${step.index + 1} of ${step.of}`} data-testid="lesson-card" className={card}>
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Card {step.index + 1} of {step.of}</p>
          <Prose text={step.text} />
          {step.ask && <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} />}
          <div className="flex flex-wrap items-center gap-2">
            {(!step.ask || answered) && <Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next card" : "Explain it"}</Button>}
            {leave}
            <Button variant="quiet" onClick={() => void study.report("error", "card")}>Report an error in this card</Button>
          </div>
        </section>
      );
    case "explain":
      return (
        <section aria-label="Explain it" data-testid="explain" className={card}>
          <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">Explain it</p>
          <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} />
          <div className="flex gap-2">
            {answered && <Button variant="primary" autoFocus onClick={() => void study.next()}>Done</Button>}
            {leave}
          </div>
        </section>
      );
    case "reading":
      return (
        <section aria-label="The lesson" data-testid="lesson-reading" className={card}>
          <Prose text={step.opener} />
          {step.cards.map((c, i) => <Prose key={i} text={c} />)}
          <div className="flex gap-2"><Button variant="primary" autoFocus onClick={() => void study.next()}>Back to this idea</Button><Button variant="quiet" onClick={() => void study.report("error", "lesson")}>Report an error in this lesson</Button></div>
        </section>
      );
    case "practise":
      return (
        <section aria-label="Practise" className={card}>
          {step.ask ? <AskView ask={step.ask} study={study} rules={session.rules} showTag /> : <p className="text-body text-soft">There is no question to ask yet.</p>}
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
              <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">I already know this · {step.index + 1} of {step.of}</p>
              <AskView ask={step.ask} study={study} rules={session.rules} showTag={false} />
            </>
          )}
          {step.result === "reading" && <p role="status" className="flex items-center gap-2 text-body text-soft"><Loader2 className="size-3.5 animate-spin" aria-hidden /> Reading your answers…</p>}
          {step.result === "passed" && <p data-testid="know-passed" role="status" className="text-body">You already know this. It now counts as Holding.</p>}
          {step.result === "missed" && <p data-testid="know-missed" role="status" className="text-body">Not all of it yet. Your answers count as practice for now; the lesson will help.</p>}
          <div className="flex gap-2">
            {step.result === null && step.ask?.stage === "answered" && <Button variant="primary" autoFocus onClick={() => void study.next()}>{step.index + 1 < step.of ? "Next question" : "Finish"}</Button>}
            {(step.result === "passed" || step.result === "missed") && <Button variant="primary" autoFocus onClick={() => void study.toHead()}>Back to this idea</Button>}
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
            <Button variant="primary" autoFocus onClick={onBack}>Back to Space</Button>
            <Button variant="quiet" onClick={() => void study.toHead()}>This idea</Button>
          </div>
        </>
      );
  }
}

/**
 * The screens/sitting/ folder: the sitting's page (this module) and Start
 * (Learn, Review or Both), which Home and a Space's page show.
 *
 * The sitting's page (the route `{ page: "sitting" }`): the one step the
 * sitting is at, drawn from `useSitting()`, and for a question or a lesson card
 * the idea session's own step (`useStudy()`), drawn by the same components as
 * the idea page, beside the plan rail of what the sitting has done (`PlanRail`). It decides nothing: Next goes to the
 * sitting, which plans
 * again; a report on a question goes to the sitting, which moves on from it and says so; Stop goes to the close; at
 * "that's a full visit", Keep going
 * and Finish are the learner's. The close is one card, as the idea page's
 * result card is: what stuck first, then what moved, what comes ready next,
 * and why some answers were practice. It never shows a count of what waits,
 * a streak or red.
 */
import { useEffect } from "react";
import type { Close, IdeaSession, SittingState } from "../../../core";
import { ActivityHeader } from "../../components/ActivityHeader";
import { Button } from "../../components/Button";
import { Frame } from "../../components/Page";
import { AskView } from "../../learn/AskView";
import { StepBody } from "../idea/steps/StepBody";
import { PlanRail } from "../idea/PlanRail";
import { Prose } from "../../content/prose/Prose";
import { Foot, Part, StepCard } from "../../components/StepCard";
import { WorkMark } from "../../components/WorkMark";
import { SITTING, WAITING } from "../../app/words";
import { Notes } from "../../notes/Notes";
import { useSitting, useStudy, useWorkspace } from "../../app/workspace";

const card = "flex flex-col gap-4 rounded-panel border border-line bg-card p-5 shadow-card";

export function SittingPage() {
  const ws = useWorkspace();
  const sitting = useSitting();
  // The idea being asked or taught, whose note the panel shows (without counting it as read).
  const study = useStudy();

  // A sitting that is gone (the window was reloaded under it) leaves nothing to draw: back to Home.
  useEffect(() => {
    if (!sitting) ws.navigation.go({ page: "home" });
  }, [sitting, ws]);

  if (!sitting) return null;
  return (
    <Frame
      title={sitting.title}
      testId="sitting-title"
      focusTitle
      aside={<Notes space={sitting.space} idea={study?.space === sitting.space ? study.idea : null} />}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[var(--content-width)] flex-col gap-5 px-8 pb-14 pt-7">
          <Bar sitting={sitting} />
          {sitting.notice && (
            <p
              role="status"
              data-testid="sitting-notice"
              className="rounded-panel border border-line bg-card p-3 text-body text-soft shadow-card"
            >
              {sitting.notice.text}
            </p>
          )}
          {/* The rail one level up: the sitting's steps, the idea under way with its own. */}
          <PlanRail
            sitting={sitting.plan}
            plan={sitting.ideaUnderWay && study?.space === sitting.space ? study.plan : null}
            study={ws.study}
          >
            {sitting.error ? <ErrorCard message={sitting.error} /> : <StepView sitting={sitting} />}
          </PlanRail>
        </div>
      </div>
    </Frame>
  );
}

/** What kind of step this is: never a count of what waits, and no time. */
function Bar({ sitting }: { sitting: SittingState }) {
  const ws = useWorkspace();
  const step = sitting.step;
  if (step.kind === "close" || step.kind === "closing") return null;
  const label =
    step.kind === "overview"
      ? "The big picture"
      : step.kind === "reteach"
        ? `${SITTING.reteach} · ${step.idea}`
        : step.kind === "question"
          ? `Revisit · ${step.idea}`
          : step.kind === "reask"
            ? `Asked again · ${step.idea}`
            : step.kind === "practice"
              ? `Practice · ${step.idea}`
              : step.kind === "lesson"
                ? `${step.continued ? "Continue" : "New"} · ${step.idea}`
                : step.kind === "everything"
                  ? SITTING.everything
                  : "Getting ready";
  return (
    <div className="flex items-center gap-3 text-small text-faint">
      <span data-testid="sitting-kind" className="min-w-0 flex-1 truncate font-medium text-soft">
        {label}
      </span>
      <Button variant="quiet" data-testid="sitting-stop" onClick={() => void ws.sittings.stop()}>
        Stop
      </Button>
    </div>
  );
}

/** A short wait: what is happening and roughly how long. */
function Wait({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-small text-faint">
      <WorkMark /> {text}
    </p>
  );
}

function ErrorCard({ message }: { message: string }) {
  const ws = useWorkspace();
  const sitting = useSitting();
  return (
    <section
      role="alert"
      data-testid="sitting-error"
      className="flex flex-col gap-2.5 rounded-panel border border-danger bg-card p-5 shadow-card"
    >
      <p className="text-eyebrow font-semibold uppercase tracking-wide text-soft">Something went wrong</p>
      <p className="text-body text-danger">{message}</p>
      <div className="flex gap-2">
        <Button onClick={() => void ws.sittings.retry()}>Try again</Button>
        {sitting && (
          <Button variant="quiet" onClick={() => void ws.sittings.stop()}>
            Stop
          </Button>
        )}
      </div>
    </section>
  );
}

function StepView({ sitting }: { sitting: SittingState }) {
  const ws = useWorkspace();
  const step = sitting.step;
  const session = useStudy();
  const next = () => void ws.sittings.next();

  switch (step.kind) {
    case "planning":
      return <Wait text={WAITING.sittingPlanning} />;
    case "overview":
      return (
        <StepCard label="The big picture" testId="sitting-overview">
          <Part>
            <Prose text={step.markdown} />
          </Part>
          <Foot>
            <Button variant="primary" autoFocus onClick={next}>
              Start
            </Button>
          </Foot>
        </StepCard>
      );
    case "reteach":
      return (
        <StepCard label={SITTING.reteach} testId="sitting-reteach">
          <Part>
            <ActivityHeader kind="reteach" note={step.idea} />
            <p className="text-body font-medium">{step.point}</p>
            {step.cards.map((c, i) => (
              <Prose key={i} text={c} />
            ))}
          </Part>
          <Foot>
            <Button variant="primary" autoFocus onClick={next}>
              Next
            </Button>
          </Foot>
        </StepCard>
      );
    case "question":
    case "reask":
    case "practice": {
      const practice = session?.step.kind === "practice" ? session.step : null;
      if (!session || !practice) return <Wait text={WAITING.sittingChoosing} />;
      return (
        <StepCard label="Question" testId="sitting-question">
          {practice.ask ? (
            <AskView
              ask={practice.ask}
              rules={session.rules}
              head={{
                activity: "practice",
                tag: true,
                context: step.kind === "reask" ? <p className="text-small text-faint">In a new form.</p> : undefined,
              }}
              actions={{
                reports: {
                  notTaught: (note, about) => void ws.sittings.report("notTaught", note, about),
                  error: (note, about) => void ws.sittings.report("error", note, about),
                },
                next: (
                  <Button variant="primary" autoFocus onClick={next}>
                    Next
                  </Button>
                ),
              }}
            />
          ) : (
            <Part>
              <p className="text-body text-soft">{WAITING.noQuestion}</p>
            </Part>
          )}
        </StepCard>
      );
    }
    case "lesson":
      return <Lesson step={step} session={session} />;
    case "everything":
      return <Everything more={step.more} note={step.note} />;
    case "closing":
      return <Wait text={WAITING.sittingClosing} />;
    case "close":
      return <CloseCard close={step.close} space={sitting.space} title={sitting.title} />;
  }
}

/**
 * A lesson as the idea page draws it: its session is the sitting's, so its ways out stop the sitting (steps/parts.tsx
 * `useWaysOut`).
 */
function Lesson({
  step,
  session,
}: {
  step: Extract<SittingState["step"], { kind: "lesson" }>;
  session: IdeaSession | null;
}) {
  return (
    <>
      {step.recap && (
        <p data-testid="sitting-recap" className="text-body text-soft">
          Last time: {step.recap}
        </p>
      )}
      {session && session.step.kind !== "head" ? (
        session.error ? (
          <ErrorCard message={session.error} />
        ) : (
          <StepBody step={session.step} session={session} title={step.idea} />
        )
      ) : (
        <Wait text={WAITING.sittingOpening} />
      )}
    </>
  );
}

/**
 * A full visit is done: Keep going (more review, another new idea, or practice, as offered) or Finish. The first
 * offered is the primary.
 */
function Everything({
  more,
  note,
}: {
  more: Extract<SittingState["step"], { kind: "everything" }>["more"];
  note: string | null;
}) {
  const ws = useWorkspace();
  const first = more.review ? "review" : more.newIdea ? "new" : more.practice ? "practice" : null;
  const offer = SITTING.offer(more);
  const way = (choice: "review" | "new" | "practice", lead: string, plain: string) => (
    <Button
      variant={first === choice ? "primary" : "secondary"}
      autoFocus={first === choice}
      data-testid={`keep-going-${choice}`}
      onClick={() => void ws.sittings.keepGoing(choice)}
    >
      {first === choice ? lead : plain}
    </Button>
  );
  return (
    <StepCard label={SITTING.everything} testId="sitting-everything">
      <Part>
        <ActivityHeader kind="everything" />
        <p className="text-title font-semibold">{SITTING.everythingDone}</p>
        {offer && <p className="text-body text-soft">{offer}</p>}
        {note && (
          <p data-testid="sitting-note" className="text-small text-faint">
            {note}
          </p>
        )}
      </Part>
      <Foot>
        {more.review && way("review", "Keep going: more review", "More review")}
        {more.newIdea && way("new", "Keep going: another new idea", "Another new idea")}
        {more.practice && way("practice", "Keep going: practice", "Practice")}
        <Button
          variant={first ? "quiet" : "primary"}
          autoFocus={!first}
          data-testid="sitting-finish"
          onClick={() => void ws.sittings.stop()}
        >
          Finish
        </Button>
      </Foot>
    </StepCard>
  );
}

function CloseCard({ close, space, title }: { close: Close; space: SittingState["space"]; title: string }) {
  const ws = useWorkspace();
  return (
    <>
      <section aria-label="Your sitting" data-testid="sitting-close" className={card}>
        <ActivityHeader kind="close" />
        {close.stuck ? (
          <p data-testid="close-stuck" className="text-title font-semibold">
            {close.stuck}
          </p>
        ) : (
          <p className="text-title font-semibold">
            {close.answered === 0 ? "Nothing was asked this time." : "Good work."}
          </p>
        )}
        {close.pending && (
          <p data-testid="close-pending" className="text-body text-soft">
            {close.pending}
          </p>
        )}
        {close.moved.length > 0 && (
          <ul aria-label="What moved" data-testid="close-moved" className="flex flex-col gap-1 text-body">
            {close.moved.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {close.next && (
          <p data-testid="close-next" className="text-body text-soft">
            {close.next}
          </p>
        )}
        {close.practice.map((p) => (
          <p key={p} data-testid="close-practice" className="text-small text-faint">
            {p}
          </p>
        ))}
      </section>
      <div className="flex gap-2">
        <Button variant="primary" autoFocus onClick={() => ws.navigation.go({ page: "space", space })}>
          Back to {title}
        </Button>
        <Button variant="quiet" onClick={() => ws.navigation.go({ page: "home" })}>
          Home
        </Button>
      </div>
    </>
  );
}

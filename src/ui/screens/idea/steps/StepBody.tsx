/**
 * Whatever step an idea's study session is at, below the idea's head (or a past step looked at again from the plan
 * rail, over it: `Looked`): the waiting screen, an opener that asks for something, a card and its checks, the
 * wrap-up (Explain it, the quick questions on what it missed, the lesson's end), the lesson read through, practice
 * and its round's end, "I already know this", or the kind stop. Drawn the same on the idea page and in a sitting's
 * lesson; the host gives the way out (`leave`), where Back goes (`onBack`), the idea's title and kind, and a sitting
 * hands in its own `study` (so Next is the sitting's) and says it is one (`sitting`).
 *
 * Hides: which component draws which step kind (one each, in this folder, given only what it draws). The head step
 * is the page's own and draws nothing here. It holds the one thing a step's own state cannot: the take being typed
 * at an opener, which lives as long as the session's steps are shown.
 */
import { useState, type ReactNode } from "react";
import type { IdeaKind, IdeaSession, IdeaView, Study } from "../../../../core";
import { Button } from "../../../components/Button";
import { useWorkspace } from "../../../app/workspace";
import { End, Explain, Recall } from "./Explain";
import { Know } from "./Know";
import { LessonCard } from "./LessonCard";
import { Looked } from "./Looked";
import { Opener } from "./Opener";
import { Practice } from "./Practice";
import { Reading } from "./Reading";
import { Stopped } from "./Stopped";
import { Writing } from "./Writing";

export function StepBody({ step, session, study, title, kind = null, sitting = false, highlights = [], leave, onBack }: { step: IdeaSession["step"]; session: IdeaSession; study: Study; /** The idea's title and kind (for the lesson's end and Explain it). */ title: string; kind?: IdeaKind | null; /** Drawn in a sitting: the lesson's end goes on with the sitting. */ sitting?: boolean; /** The idea's highlights, for the cards (the sitting has none to show). */ highlights?: IdeaView["highlights"]; leave: ReactNode; onBack(): void }) {
  const ws = useWorkspace();
  const [take, setTake] = useState("");
  // The next idea is offered where a round ends (a practice round with nothing left), as the quiet way on.
  const upNext = session.next ? <Button variant="quiet" onClick={() => ws.go({ page: "idea", space: session.space, idea: session.next!.idea })}>Next: {session.next.title}</Button> : null;
  // A past step looked at from the plan rail is drawn in place of the step, which waits underneath as it was.
  if (session.look) return <Looked look={session.look} rules={session.rules} highlights={highlights} study={study} />;
  switch (step.kind) {
    case "head":
      return null;
    case "writing":
      return <Writing step={step} lesson={session.lesson} of={session.writing?.of} study={study} onBack={onBack} leave={leave} />;
    case "opener":
      return <Opener step={step} hint={session.hint} guess={session.guess} take={take} onTake={setTake} study={study} leave={leave} />;
    case "card":
      return <LessonCard step={step} guess={session.guess} hint={session.hint} rules={session.rules} highlights={highlights} study={study} leave={leave} />;
    case "explain":
      return <Explain step={step} kind={kind} guess={session.guess} rules={session.rules} study={study} leave={leave} />;
    case "recall":
      return <Recall step={step} rules={session.rules} study={study} leave={leave} />;
    case "end":
      return <End step={step} session={session} title={title} study={study} sitting={sitting} leave={leave} />;
    case "reading":
      return <Reading step={step} hint={session.hint} head={session.head} highlights={highlights} study={study} />;
    case "practice":
      return <Practice step={step} space={session.space} rules={session.rules} study={study} upNext={upNext} onBack={onBack} leave={leave} />;
    case "know":
      return <Know step={step} rules={session.rules} study={study} leave={leave} />;
    case "stopped":
      return <Stopped step={step} space={session.space} study={study} onBack={onBack} />;
  }
}

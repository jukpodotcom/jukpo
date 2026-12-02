/**
 * Whatever step an idea's study session is at, below the idea's head (or a past step looked at again from the plan
 * rail, over it: `Looked`): the waiting screen, an opener that asks for something, a card and its checks, the
 * wrap-up (Explain it, the quick questions on what it missed, the lesson's end), the lesson read through, practice
 * (and the lesson offered again after misses in a row), "I already know this". Drawn the same on the idea page and in a sitting's
 * lesson; the host gives the idea's title, kind and highlights. Each step takes the session's intents itself (`useWorkspace`), and
 * its ways out from the session's host (`useWaysOut`, `Leave`): nothing about the host is handed down.
 *
 * Hides: which component draws which step kind (one each, in this folder, given only what it draws). The head step
 * is the page's own and draws nothing here. It holds the one thing a step's own state cannot: the take being typed
 * at an opener. The take is kept together with what it was typed for (the session's idea and the opener's text) and
 * reads as empty when either has changed, and it is dropped once saved, so no host has to key or remount this to keep
 * one idea's take out of the next idea's opener.
 */
import { useState } from "react";
import type { IdeaKind, IdeaSession, IdeaView } from "../../../../core";
import { Button } from "../../../components/Button";
import { useWorkspace } from "../../../app/workspace";
import { End, Explain, Recall } from "./Explain";
import { Know } from "./Know";
import { LessonCard } from "./LessonCard";
import { Looked } from "./Looked";
import { Opener } from "./Opener";
import { Practice } from "./Practice";
import { Reading } from "./Reading";
import { Offer } from "./Offer";
import { Writing } from "./Writing";

export function StepBody({
  step,
  session,
  title,
  kind = null,
  highlights = [],
}: {
  step: IdeaSession["step"];
  session: IdeaSession;
  /** The idea's title and kind (for the lesson's end and Explain it). */ title: string;
  kind?: IdeaKind | null;
  /** The idea's highlights, for the cards (the sitting has none to show). */ highlights?: IdeaView["highlights"];
}) {
  const ws = useWorkspace();
  const [typed, setTyped] = useState<{ space: string; idea: string; opener: string; text: string } | null>(null);
  const opener = step.kind === "opener" ? step.opener.text : "";
  const take =
    typed && typed.space === session.space && typed.idea === session.idea && typed.opener === opener ? typed.text : "";
  const setTake = (text: string) => setTyped({ space: session.space, idea: session.idea, opener, text });
  const saveTake = (text: string) => {
    setTyped(null);
    void ws.study.saveTake(text);
  };
  // The next idea is offered where a round ends (a practice round with nothing left), as the quiet way on.
  const upNext = session.next ? (
    <Button
      variant="quiet"
      onClick={() => ws.navigation.go({ page: "idea", space: session.space, idea: session.next!.idea })}
    >
      Next: {session.next.title}
    </Button>
  ) : null;
  // A past step looked at from the plan rail is drawn in place of the step, which waits underneath as it was.
  if (session.look) return <Looked look={session.look} rules={session.rules} highlights={highlights} />;
  switch (step.kind) {
    case "head":
      return null;
    case "writing":
      return <Writing step={step} lesson={session.lesson} of={session.writing?.of} />;
    case "opener":
      return (
        <Opener
          step={step}
          hint={session.hint}
          guess={session.guess}
          take={take}
          onTake={setTake}
          onSaveTake={saveTake}
        />
      );
    case "card":
      return (
        <LessonCard
          step={step}
          guess={session.guess}
          hint={session.hint}
          rules={session.rules}
          highlights={highlights}
        />
      );
    case "explain":
      return <Explain step={step} kind={kind} guess={session.guess} rules={session.rules} />;
    case "recall":
      return <Recall step={step} rules={session.rules} />;
    case "end":
      return <End step={step} session={session} title={title} />;
    case "reading":
      return <Reading step={step} hint={session.hint} head={session.head} highlights={highlights} />;
    case "practice":
      return <Practice step={step} rules={session.rules} upNext={upNext} moreComing={session.moreComing} />;
    case "know":
      return <Know step={step} rules={session.rules} />;
    case "offer":
      return <Offer step={step} />;
  }
}

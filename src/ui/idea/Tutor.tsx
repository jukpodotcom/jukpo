/**
 * "Explain it simpler" and "Ask anything" on the idea page: two ways to ask the
 * tutor about the idea, and its reply as it streams. The reply is text to read
 * (never graded, never kept); what it is built from is the core's.
 */
import { Loader2 } from "lucide-react";
import { useState } from "react";
import type { IdeaId, SpaceId } from "../../core";
import { Button } from "../components/Button";
import { useTutor, useWorkspace } from "../workspace";
import { Prose } from "../prose/Prose";

export function Tutor({ space, idea }: { space: SpaceId; idea: IdeaId }) {
  const { tutor } = useWorkspace();
  const reply = useTutor();
  // The comment on a first guess has its own step; it is not this panel's reply.
  const mine = reply && reply.idea === idea && reply.kind !== "compare" ? reply : null;
  const [question, setQuestion] = useState("");
  const streaming = mine?.status === "streaming";

  return (
    <section aria-label="Ask about this idea" data-testid="tutor" className="flex flex-col gap-3 rounded-panel border border-line bg-card p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void tutor.explain(space, idea)} disabled={streaming}>Explain it simpler</Button>
        <form
          className="flex min-w-[16rem] flex-1 items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void tutor.ask(space, idea, question);
            setQuestion("");
          }}
        >
          <input aria-label="Ask anything" placeholder="Ask anything about this idea" value={question} onChange={(e) => setQuestion(e.target.value)} className="h-7 min-w-0 flex-1 rounded-control border border-line bg-card px-2 text-body" />
          <Button type="submit" disabled={streaming || question.trim() === ""}>Ask</Button>
        </form>
      </div>
      {mine && (
        <div data-testid="tutor-reply" aria-live="polite" className="flex flex-col gap-2">
          {mine.question && <p className="text-small text-faint">You asked: {mine.question}</p>}
          {mine.text !== "" && <Prose text={mine.text} />}
          {streaming && (
            <p role="status" className="flex items-center gap-2 text-small text-faint">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> Writing…
              <Button variant="quiet" onClick={() => tutor.stop()}>Stop</Button>
            </p>
          )}
          {mine.status === "failed" && <p role="alert" data-testid="tutor-error" className="text-body text-danger">{mine.error}</p>}
        </div>
      )}
    </section>
  );
}

/**
 * "Explain it simpler" and "Ask anything" on the idea page: two ways to ask the
 * tutor about the idea, and its reply as it streams. The reply is text to read
 * (never graded, never kept); what it is built from is the core's.
 *
 * Folded by default to one quiet "Ask about this idea", so it never competes with the step's one primary action;
 * opened, it is the two ways and the reply, and the ask box takes the focus. A reply on screen keeps it open.
 *
 * Selected words on the page may be asked about too (AskSelection, mounted here so it is offered exactly where this
 * panel is): "Explain this simpler" opens the panel and asks at once; "Ask about this" opens it with the words quoted
 * above an empty ask box, which takes the focus. The quote goes with the next question, or is taken off with its ×;
 * while it is there, the panel's Explain explains the quote.
 */
import { Loader2, MessageCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ABOUT_SELECTION, type AboutSelection, type IdeaId, type SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { useTutor, useWorkspace } from "../../app/workspace";
import { Prose } from "../../content/prose/Prose";
import { AskSelection } from "./AskSelection";

export function Tutor({ space, idea }: { space: SpaceId; idea: IdeaId }) {
  const { tutor } = useWorkspace();
  const reply = useTutor();
  // The comment on a first guess has its own step; it is not this panel's reply.
  const mine = reply && reply.idea === idea && reply.kind !== "compare" ? reply : null;
  const [question, setQuestion] = useState("");
  const [quote, setQuote] = useState<string | null>(null);
  const streaming = mine?.status === "streaming";
  const [opened, setOpened] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Bumped by a selection asked about: the panel is drawn, then shown and, for a question, focused.
  const [arrived, setArrived] = useState<{ what: AboutSelection; n: number } | null>(null);

  useEffect(() => {
    if (!arrived) return;
    if (arrived.what === "ask") input.current?.focus();
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [arrived]);

  const about = (what: AboutSelection, passage: string) => {
    setOpened(true);
    if (what === "explain") {
      setQuote(null);
      void tutor.explain(space, idea, passage);
    } else {
      setQuote(passage);
    }
    setArrived((a) => ({ what, n: (a?.n ?? 0) + 1 }));
  };
  const selection = <AskSelection onAbout={about} />;

  if (!opened && !mine)
    return (
      <div data-testid="tutor">
        {selection}
        <Button variant="quiet" aria-expanded={false} onClick={() => setOpened(true)}>
          <MessageCircle className="size-3.5" aria-hidden /> Ask about this idea
        </Button>
      </div>
    );
  return (
    <section ref={panel} aria-label="Ask about this idea" data-testid="tutor" className="scroll-mb-20 flex flex-col gap-3 rounded-panel border border-line bg-card p-4 shadow-card">
      {selection}
      {quote !== null && (
        <figure data-testid="tutor-quote" className="flex items-start gap-2">
          <blockquote aria-label="The selected words" className="line-clamp-4 min-w-0 flex-1 whitespace-pre-line border-l-2 border-line pl-3 text-body text-soft">{quote}</blockquote>
          <Button variant="quiet" icon aria-label="Take off the quote" onClick={() => setQuote(null)}><X className="size-3.5" aria-hidden /></Button>
        </figure>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void tutor.explain(space, idea, quote)} disabled={streaming}>{quote !== null ? ABOUT_SELECTION.explain : "Explain it simpler"}</Button>
        <form
          className="flex min-w-[16rem] flex-1 items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void tutor.ask(space, idea, question, quote);
            setQuestion("");
            setQuote(null);
          }}
        >
          <input ref={input} aria-label="Ask anything" autoFocus={opened && !mine && !arrived} placeholder={quote !== null ? "Ask about the quoted words" : "Ask anything about this idea"} value={question} onChange={(e) => setQuestion(e.target.value)} className="h-7 min-w-0 flex-1 rounded-control border border-line bg-card px-2 text-body" />
          <Button type="submit" disabled={streaming || question.trim() === ""}>Ask</Button>
        </form>
      </div>
      {mine && (
        <div data-testid="tutor-reply" aria-live="polite" className="flex flex-col gap-2">
          {mine.passage && <p data-testid="tutor-reply-about" className="line-clamp-2 whitespace-pre-line border-l-2 border-line pl-3 text-small text-faint">About: “{mine.passage}”</p>}
          {mine.question && <p className="text-small text-faint">You asked: {mine.question}</p>}
          {mine.text !== "" && <Prose text={mine.text} />}
          {streaming && (
            <p role="status" className="flex items-center gap-2 text-small text-faint">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> Writing…
              <Button variant="quiet" onClick={() => tutor.stop()}>Stop</Button>
            </p>
          )}
          {streaming && <ThinkingNotes thoughts={mine.thoughts} />}
          {mine.status === "failed" && <p role="alert" data-testid="tutor-error" className="text-body text-danger">{mine.error}</p>}
        </div>
      )}
    </section>
  );
}

/**
 * "Explain it simpler" and "Ask anything" on the idea page: two ways to ask the tutor about the idea, and its reply as
 * it streams. The reply is text to read (never graded, never kept); what it is built from is the core's.
 *
 * Folded by default to one quiet "Ask about this idea", so it never competes with the step's one primary action. Words
 * selected on the page may be asked about too (the page's toolbar offers asking exactly while this panel is mounted,
 * `useOfferAsk`); the quote goes with the next question, or is taken off with its ×, and Explain explains it meanwhile.
 *
 * The reply's fade and caret are CSS (`reply-stream` in the theme), so Prose is untouched and Reduce motion simply
 * shows the blocks.
 *
 * Adapted from Beautiful UI's StreamingText, StreamText, PromptBar and ContextCards (MIT, © 2026 Shane Levine); see
 * THIRD_PARTY_NOTICES.md.
 */
import { cx } from "../../components/cx";
import { ArrowUp, Copy, MessageCircle, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ABOUT_SELECTION, type AboutSelection, type IdeaId, type SpaceId } from "../../../core";
import { Button } from "../../components/Button";
import { ThinkingNotes } from "../../components/ThinkingNotes";
import { WorkMark } from "../../components/WorkMark";
import { TUTOR } from "../../app/words";
import { useTutor, useWorkspace } from "../../app/workspace";
import { Prose } from "../../content/prose/Prose";
import { cardOnPage, showQuoted, watchPage, type Quoted } from "../../content/selection";
import { useOfferAsk } from "./SelectionToolbar";

export function Tutor({ space, idea }: { space: SpaceId; idea: IdeaId }) {
  const { tutor } = useWorkspace();
  const reply = useTutor();
  // The comment on a first guess has its own step; it is not this panel's reply.
  const mine = reply && reply.idea === idea ? reply : null;
  const [question, setQuestion] = useState("");
  const [quote, setQuote] = useState<{ passage: string; from: Quoted | null } | null>(null);
  // The card the words of the reply on screen came from, if it is about words selected in one.
  const [replyFrom, setReplyFrom] = useState<Quoted | null>(null);
  const streaming = mine?.status === "streaming";
  const [opened, setOpened] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const canAsk = !streaming && question.trim() !== "";
  useLayoutEffect(() => {
    if (input.current) grow(input.current);
  }, [question]);
  // Bumped by a selection asked about: the panel is drawn, then shown and, for a question, focused.
  const [arrived, setArrived] = useState<{ what: AboutSelection; n: number } | null>(null);

  useEffect(() => {
    if (!arrived) return;
    if (arrived.what === "ask") input.current?.focus();
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [arrived]);

  const explain = (passage: string | null, from: Quoted | null) => {
    setReplyFrom(from);
    void tutor.explain(space, idea, passage);
  };
  const about = (what: AboutSelection, passage: string, from: Quoted | null) => {
    setOpened(true);
    if (what === "explain") {
      setQuote(null);
      explain(passage, from);
    } else {
      setQuote({ passage, from });
    }
    setArrived((a) => ({ what, n: (a?.n ?? 0) + 1 }));
  };
  useOfferAsk(about);

  if (!opened && !mine)
    return (
      <div data-testid="tutor">
        <Button variant="quiet" aria-expanded={false} onClick={() => setOpened(true)}>
          <MessageCircle className="size-3.5" aria-hidden /> Ask about this idea
        </Button>
      </div>
    );
  return (
    <section
      ref={panel}
      aria-label="Ask about this idea"
      data-testid="tutor"
      className="scroll-mb-20 flex flex-col gap-3 rounded-panel border border-line bg-card p-4 shadow-card"
    >
      {quote !== null && (
        <figure data-testid="tutor-quote" className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <blockquote
              aria-label="The selected words"
              className="line-clamp-4 whitespace-pre-line border-l-2 border-line pl-3 text-body text-soft"
            >
              {quote.passage}
            </blockquote>
            <QuotedFrom from={quote.from} />
          </div>
          <Button variant="quiet" icon aria-label="Take off the quote" onClick={() => setQuote(null)}>
            <X className="size-3.5" aria-hidden />
          </Button>
        </figure>
      )}
      <div className="flex flex-wrap items-start gap-2">
        <Button
          className="mt-1"
          onClick={() => explain(quote?.passage ?? null, quote?.from ?? null)}
          disabled={streaming}
        >
          {quote !== null ? ABOUT_SELECTION.explain : "Explain it simpler"}
        </Button>
        <form
          className={cx(
            "flex min-w-[16rem] flex-1 items-end gap-2 rounded-panel border",
            "border-edge bg-input py-1 pl-3 pr-1 shadow-composer",
            "focus-within:border-ring",
            "focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--sage)_15%,transparent)]",
          )}
          onSubmit={(e) => {
            e.preventDefault();
            if (!canAsk) return;
            setReplyFrom(quote?.from ?? null);
            void tutor.ask(space, idea, question, quote?.passage ?? null);
            setQuestion("");
            setQuote(null);
          }}
        >
          <textarea
            ref={input}
            rows={1}
            aria-label="Ask anything"
            autoFocus={opened && !mine && !arrived}
            placeholder={quote !== null ? "Ask about the quoted words" : "Ask anything about this idea"}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
            className={cx(
              "min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-1",
              "text-body leading-5 text-ink outline-none placeholder:text-faint",
            )}
          />
          <Button type="submit" variant="primary" icon aria-label="Ask" className="mb-[3px]" disabled={!canAsk}>
            <ArrowUp className="size-3.5" aria-hidden />
          </Button>
        </form>
      </div>
      {mine && (
        <div data-testid="tutor-reply" aria-live="polite" className="flex flex-col gap-2">
          {mine.passage && (
            <div className="flex flex-col items-start gap-1.5">
              <p
                data-testid="tutor-reply-about"
                className="line-clamp-2 whitespace-pre-line border-l-2 border-line pl-3 text-small text-faint"
              >
                About: “{mine.passage}”
              </p>
              <QuotedFrom from={replyFrom} />
            </div>
          )}
          {mine.question && <p className="text-small text-faint">You asked: {mine.question}</p>}
          <ThinkingNotes thoughts={mine.thoughts} settled={mine.thought} />
          {mine.text !== "" && (
            <div data-testid="tutor-reply-text" className="reply-stream" data-streaming={streaming || undefined}>
              <Prose text={mine.text} />
            </div>
          )}
          {streaming && (
            <p role="status" className="flex items-center gap-2 text-small text-faint">
              <WorkMark /> {TUTOR.writing}
              <Button variant="quiet" onClick={() => tutor.stop()}>
                {TUTOR.stop}
              </Button>
            </p>
          )}
          {mine.status === "done" && mine.text !== "" && <CopyReply text={mine.text} />}
          {mine.status === "failed" && (
            <p role="alert" data-testid="tutor-error" className="text-body text-danger">
              {mine.error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Where quoted words came from: a quiet chip naming their card that brings the words back into view. */
function QuotedFrom({ from }: { from: Quoted | null }) {
  const drawn = useSyncExternalStore(watchPage, () => from !== null && cardOnPage(from.card) !== null);
  if (from === null || !drawn) return null;
  return (
    <button
      type="button"
      data-testid="quoted-from"
      aria-label={TUTOR.showFrom(from.n)}
      onClick={() => showQuoted(from)}
      className={cx(
        "inline-flex h-5 shrink-0 items-center rounded-chip border border-line",
        "bg-recessed px-1.5 text-tiny text-soft hover:bg-hover hover:text-ink",
      )}
    >
      {TUTOR.from(from.n)}
    </button>
  );
}

/** The most lines the ask box grows to; past them it scrolls. */
const ASK_LINES = 6;

/** Sets the ask box's height to its text's, from one line to `ASK_LINES`; past them it scrolls. */
function grow(el: HTMLTextAreaElement) {
  const style = getComputedStyle(el);
  const most =
    parseFloat(style.lineHeight) * ASK_LINES + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  el.style.height = "0px";
  const needs = el.scrollHeight;
  el.style.height = `${Math.min(needs, most)}px`;
  el.style.overflowY = needs > most ? "auto" : "hidden";
}

/** How long "Copied" stays beside Copy. */
const COPIED_MS = 2000;

/** The quiet row under a finished reply: Copy, and "Copied" said (and shown) for a moment after. */
function CopyReply({ text }: { text: string }) {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (copied === 0) return;
    const t = setTimeout(() => setCopied(0), COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);
  // Pulled left by the button's own padding, so its icon lines up with the reply's text.
  return (
    <div className="-ml-2.5 flex items-center gap-2">
      <Button variant="quiet" onClick={() => copyText(text) && setCopied((n) => n + 1)}>
        <Copy className="size-3.5" aria-hidden /> {TUTOR.copy}
      </Button>
      <span role="status" className="text-small text-faint">
        {copied > 0 ? TUTOR.copied : ""}
      </span>
    </div>
  );
}

/**
 * Puts `text` on the clipboard through the page's own copy (the press is the gesture): the main process grants the
 * renderer no clipboard permission, so no port is needed.
 */
function copyText(text: string): boolean {
  const put = (e: ClipboardEvent) => {
    e.clipboardData?.setData("text/plain", text);
    e.preventDefault();
  };
  document.addEventListener("copy", put, { once: true });
  try {
    return document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", put);
  }
}

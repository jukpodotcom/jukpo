/**
 * The model's thinking, quiet: a small button ("Show thinking") by a wait's status that opens a collapsible panel
 * streaming the thoughts as plain text. Once the thinking is over (`settled`, given only where the thoughts outlive the
 * wait) the button reads "Thought for 12 s", by the core's clock and never the window's.
 *
 * It shows nothing unless there is thought text (the main process sends none unless the learner allows it). Thoughts
 * are shown as text nodes only, never Markdown or HTML, so nothing a model thinks can draw anything. A closed panel is
 * still mounted but hidden, so it is neither seen, read aloud nor focused, and can ease shut. Whether it is open is
 * kept on this device (the appearance file).
 *
 * Adapted from Beautiful UI's ThinkingState (MIT, © 2026 Shane Levine); see THIRD_PARTY_NOTICES.md.
 */
import { Brain, ChevronDown } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { useSnapshot, useWorkspace } from "../app/workspace";
import { cx } from "./cx";

/** How far from the bottom still counts as "at the bottom", in px. */
const NEAR = 24;

export function ThinkingNotes({
  thoughts,
  settled,
  className,
}: {
  thoughts: string | undefined;
  /**
   * The thinking is over and took `seconds` (whole, from the core): the button says so. Absent while the model thinks.
   */
  settled?: { readonly seconds: number } | undefined;
  className?: string;
}) {
  const open = useSnapshot().appearance.thinkingOpen;
  const { setAppearance } = useWorkspace();
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  /** True until the learner scrolls up; scrolling back to the bottom follows the text again. */
  const following = useRef(true);
  const shown = thoughts !== undefined && thoughts !== "";

  useLayoutEffect(() => {
    const el = panel.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [thoughts, open, shown]);

  if (!shown) return null;
  return (
    <div className={cx("flex flex-col items-start", className)}>
      <button
        type="button"
        data-testid="thinking-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setAppearance({ thinkingOpen: !open })}
        className={cx(
          "inline-flex h-6 items-center gap-1 rounded-small px-1.5 text-tiny text-faint hover:bg-hover",
          "hover:text-ink focus-visible:outline-2 focus-visible:outline-ring",
        )}
      >
        <Brain className="size-3" aria-hidden />
        {settled ? `Thought for ${settled.seconds} s` : open ? "Hide thinking" : "Show thinking"}
        {settled && (
          <ChevronDown
            className={cx("size-3 transition-transform duration-100 ease-out", open && "rotate-180")}
            aria-hidden
          />
        )}
      </button>
      {/* `visibility` eases with the rows; the clip would cut an outside focus ring, so the panel draws its own. */}
      <div
        className={cx(
          "grid w-full transition-[grid-template-rows,visibility] duration-150 ease-out",
          open ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div
            ref={panel}
            id={panelId}
            data-testid="thinking-panel"
            role="region"
            aria-label="What the model is thinking"
            tabIndex={0}
            onScroll={(e) => {
              const el = e.currentTarget;
              following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR;
            }}
            className={cx(
              "mt-1.5 max-h-36 w-full focus-visible:-outline-offset-2 overflow-y-auto whitespace-pre-wrap",
              "break-words rounded-row border border-line bg-recessed px-3 py-2 text-tiny leading-[1.55]",
              "text-faint",
            )}
          >
            {thoughts}
          </div>
        </div>
      </div>
    </div>
  );
}

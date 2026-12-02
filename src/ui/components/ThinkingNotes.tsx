/**
 * The model's thinking, quiet: a small button ("Show thinking") by a wait's status, and when pressed a collapsible
 * panel that streams the thoughts as plain text. Once the thinking is over (`settled`, given only where the thoughts
 * outlive the wait, as the tutor's do for its reply's life) the button reads "Thought for 12 s", with a chevron that
 * turns when the panel is open, so the thoughts can still be read after the reply has come.
 *
 * Responsible for: showing nothing at all unless there is thought text (the main process sends none unless the learner
 * allows it and the task is one whose thoughts may be shown, so no screen asks); keeping whether the panel is open on
 * this device (the appearance file) so it stays as the learner left it from one wait to the next; opening and closing
 * in one short ease (rows 0fr to 1fr, so the panel's own height is never measured), which `data-motion="reduced"` makes
 * instant through the theme; and following the text down unless the learner has scrolled up to read. Hides: that
 * thoughts are shown as text nodes only (never Markdown or HTML, so nothing a model thinks can draw anything), that a
 * closed panel is still mounted (hidden, so it is neither seen, read aloud nor focused, and can ease shut), and the
 * scroll arithmetic. A screen mounts it with the thoughts of its wait and, where the thinking has ended, how long it
 * took, by the core's clock and never the window's.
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
   * The thinking is over and took `seconds` (whole, from the core): the button says so. Absent while the model still
   * thinks.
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
      {/* `visibility` eases with the rows: it turns hidden only once the panel has closed, and visible as it starts to
          open. The clip would cut a focus ring drawn outside the panel, so the panel draws its own inside. */}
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

/**
 * The model's thinking, quiet: a small button ("Show thinking") by a wait's status, and when pressed a collapsible panel
 * that streams the thoughts as plain text.
 *
 * Responsible for: showing nothing at all unless there is thought text (the main process sends none unless the learner allows it
 * and the task is one whose thoughts may be shown, so no screen asks); keeping whether the panel is open on this device (the
 * appearance file) so it stays as the learner left it from one wait to the next; and following the text down unless the
 * learner has scrolled up to read. Hides: that thoughts are shown as text nodes only (never Markdown or HTML, so nothing a model
 * thinks can draw anything), and the scroll arithmetic. A screen mounts it with the thoughts of its wait and nothing else.
 */
import { Brain } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useSnapshot, useWorkspace } from "../app/workspace";
import { cx } from "./cx";

/** How far from the bottom still counts as "at the bottom", in px. */
const NEAR = 24;

export function ThinkingNotes({ thoughts, className }: { thoughts: string | undefined; className?: string }) {
  const open = useSnapshot().appearance.thinkingOpen;
  const { setAppearance } = useWorkspace();
  const panel = useRef<HTMLDivElement>(null);
  /** True until the learner scrolls up; scrolling back to the bottom follows the text again. */
  const following = useRef(true);
  const shown = thoughts !== undefined && thoughts !== "";

  useLayoutEffect(() => {
    const el = panel.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [thoughts, open, shown]);

  if (!shown) return null;
  return (
    <div className={cx("flex flex-col items-start gap-1.5", className)}>
      <button
        type="button"
        data-testid="thinking-toggle"
        aria-expanded={open}
        onClick={() => setAppearance({ thinkingOpen: !open })}
        className="inline-flex h-6 items-center gap-1 rounded-small px-1.5 text-tiny text-faint hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Brain className="size-3" aria-hidden />
        {open ? "Hide thinking" : "Show thinking"}
      </button>
      {open && (
        <div
          ref={panel}
          data-testid="thinking-panel"
          role="region"
          aria-label="What the model is thinking"
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR;
          }}
          className="max-h-36 w-full overflow-y-auto whitespace-pre-wrap break-words rounded-row border border-line bg-recessed px-3 py-2 text-tiny leading-[1.55] text-faint"
        >
          {thoughts}
        </div>
      )}
    </div>
  );
}

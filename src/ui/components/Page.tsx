/**
 * The components/ folder is the shared kit: Radix primitives styled once
 * (Button, Card, Dialog, Menu, Controls, Tooltip), the page frame (this module),
 * the step card, marks and the small pieces several screens draw alike. A
 * component here knows no screen and no core rule; it takes what it draws.
 *
 * A page of the window: the 46 px title bar (title on the left, the page's
 * actions on the right, a hairline below) and, under it, a body that scrolls.
 * `Page` gives the body the centred column (the content width, 32 px sides);
 * `Frame` gives only the bar, for a page that lays out its own body (Settings).
 */
import type { ReactNode, Ref } from "react";
import { cx } from "./cx";

export function Frame({ title, testId, actions, headingRef, after, onTitle, aside, children }: { title: string; testId?: string; actions?: ReactNode; /** Makes the title a way back (a breadcrumb's first step). */ onTitle?(): void; /** Drawn after the title in the bar: a breadcrumb's next step, a view's tabs. */ after?: ReactNode; /** A panel beside the body, under the bar, on the right (the notes panel). */ aside?: ReactNode; /** Makes the title focusable by script, for a page that puts the focus there when it opens. */ headingRef?: Ref<HTMLHeadingElement>; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-11.5 shrink-0 items-center gap-3 border-b border-line bg-card px-5">
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined} data-testid={testId} title={title} className={cx("min-w-0 truncate rounded-chip text-title font-semibold outline-none focus-visible:outline-2", !after && "flex-1")}>
          {onTitle ? (
            <button type="button" onClick={onTitle} className="max-w-full truncate rounded-chip text-left font-normal text-faint hover:text-ink">
              {title}
            </button>
          ) : (
            title
          )}
        </h1>
        {after}
        {after && <span className="flex-1" />}
        {actions && <div className="flex items-center gap-1.5">{actions}</div>}
      </header>
      {aside ? (
        <div className="flex min-h-0 min-w-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
          {aside}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export function Page({ title, testId, actions, headingRef, wide, gap = "gap-6", aside, bodyRef, onScrolled, children }: { title: string; testId?: string; actions?: ReactNode; headingRef?: Ref<HTMLHeadingElement>; /** The scrolling body, for a page that restores where it was scrolled. */ bodyRef?: Ref<HTMLDivElement>; onScrolled?(top: number): void; /** A page that wants more room than the content width (the full graph). */ wide?: boolean; gap?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Frame title={title} testId={testId} actions={actions} headingRef={headingRef} aside={aside}>
      <div ref={bodyRef} onScroll={onScrolled && ((e) => onScrolled(e.currentTarget.scrollTop))} className="min-h-0 flex-1 overflow-y-auto">
        <div className={cx("mx-auto flex w-full flex-col px-8 pb-14 pt-7", wide ? "max-w-[1200px]" : "max-w-[var(--content-width)]", gap)}>{children}</div>
      </div>
    </Frame>
  );
}

/** The small caps label over a block ("SPACES", "AREAS"), with a quiet action on the right. */
export function Eyebrow({ children, action, colour }: { children: ReactNode; action?: ReactNode; colour?: string }) {
  return (
    <div className="flex h-6 items-center justify-between gap-3">
      <h2 className="text-eyebrow font-semibold uppercase tracking-wide text-faint" style={colour ? { color: colour } : undefined}>
        {children}
      </h2>
      {action}
    </div>
  );
}

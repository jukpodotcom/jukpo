/**
 * A page of the window: the 46 px title bar (title on the left, actions on the right) and, under it, a body that
 * scrolls. `Page` gives the body the centred column; `Frame` gives only the bar, for a page that lays out its own body.
 * A page that asks (`focusTitle`) gets the focus on its title when it opens with the focus nowhere; anything already
 * focused, or an open dialog, keeps it. The components/ folder is the shared kit, and knows no screen and no core rule.
 */
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { cx } from "./cx";

export function Frame({
  title,
  testId,
  actions,
  focusTitle = false,
  after,
  onTitle,
  aside,
  children,
}: {
  title: string;
  testId?: string;
  actions?: ReactNode;
  /** Makes the title a way back (a breadcrumb's first step). */ onTitle?(): void;
  /** Drawn after the title in the bar: a breadcrumb's next step, a view's tabs. */ after?: ReactNode;
  /** A panel beside the body, under the bar, on the right (the notes panel). */ aside?: ReactNode;
  /** The focus goes to the title when the page opens with it nowhere (see the header). */ focusTitle?: boolean;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusTitle) return;
    // A moment after opening: the focus the page that was left, or a closing dialog, gives back lands first.
    const t = setTimeout(() => {
      const at = document.activeElement;
      const nowhere = !at || at === document.body || at === document.querySelector("main");
      if (nowhere && !document.querySelector('[role="dialog"]')) heading.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, [focusTitle]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-11.5 shrink-0 items-center gap-3 border-b border-line bg-card px-5">
        <h1
          ref={heading}
          tabIndex={focusTitle ? -1 : undefined}
          data-testid={testId}
          title={title}
          className={cx(
            "min-w-0 truncate rounded-chip text-title font-semibold outline-none focus-visible:outline-2",
            !after && "flex-1",
          )}
        >
          {onTitle ? (
            <button
              type="button"
              onClick={onTitle}
              className="max-w-full truncate rounded-chip text-left font-normal text-faint hover:text-ink"
            >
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

export function Page({
  title,
  testId,
  actions,
  focusTitle,
  wide,
  gap = "gap-6",
  aside,
  bodyRef,
  onScrolled,
  children,
}: {
  title: string;
  testId?: string;
  actions?: ReactNode;
  focusTitle?: boolean;
  /** The scrolling body, for a page that restores where it was scrolled. */ bodyRef?: Ref<HTMLDivElement>;
  onScrolled?(top: number): void;
  /** A page that wants more room than the content width (the full graph). */ wide?: boolean;
  gap?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Frame title={title} testId={testId} actions={actions} focusTitle={focusTitle} aside={aside}>
      <div
        ref={bodyRef}
        data-testid="page-body"
        onScroll={onScrolled && ((e) => onScrolled(e.currentTarget.scrollTop))}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div
          className={cx(
            "mx-auto flex w-full flex-col px-8 pb-14 pt-7",
            wide ? "max-w-[1200px]" : "max-w-[var(--content-width)]",
            gap,
          )}
        >
          {children}
        </div>
      </div>
    </Frame>
  );
}

/** The small caps label over a block ("SPACES", "AREAS"), with a quiet action on the right. */
export function Eyebrow({ children, action, colour }: { children: ReactNode; action?: ReactNode; colour?: string }) {
  return (
    <div className="flex h-6 items-center justify-between gap-3">
      <h2
        className="text-eyebrow font-semibold uppercase tracking-wide text-faint"
        style={colour ? { color: colour } : undefined}
      >
        {children}
      </h2>
      {action}
    </div>
  );
}

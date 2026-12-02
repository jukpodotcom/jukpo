/**
 * The step card: one card for one step of learning (a lesson card, a question, what an answer earned), in parts ruled
 * by hairlines: the head, the body parts, and the foot (the way on, then the quiet actions at the right). Its look and
 * spacing are hidden here, so every step on every surface reads the same way.
 *
 * Callers may rely on: a part that renders nothing leaves no rule; the foot is always last and holds at most one
 * primary button.
 */
import type { ReactNode } from "react";
import { cx } from "./cx";

export function StepCard({
  label,
  testId,
  role,
  state,
  children,
}: {
  label: string;
  testId?: string;
  role?: "alert" | "status";
  /** A word for tests and styles: "draft" for a card of a lesson still being written. */ state?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      data-testid={testId}
      data-state={state}
      role={role}
      className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-card shadow-card"
    >
      {children}
    </section>
  );
}

/** One part of a step card. `recessed` sets it back (a re-teach, a reminder of what was said before). */
export function Part({
  children,
  recessed,
  testId,
  label,
  className,
}: {
  children: ReactNode;
  recessed?: boolean;
  testId?: string;
  label?: string;
  className?: string;
}) {
  return (
    <div
      data-testid={testId}
      aria-label={label}
      role={label ? "group" : undefined}
      className={cx("flex flex-col gap-3 px-5 py-4", recessed && "bg-recessed", className)}
    >
      {children}
    </div>
  );
}

/** The foot: the way on (the primary first, then the way out) on the left, the quiet actions on the right. */
export function Foot({ children, quiet }: { children?: ReactNode; quiet?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 py-3">
      {children}
      {quiet && <div className="ml-auto flex flex-wrap items-center gap-0.5">{quiet}</div>}
    </div>
  );
}

/** An eyebrow inside a part ("YOUR ANSWER", "ONCE MORE, SHORT"). */
export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-eyebrow font-semibold uppercase tracking-wide text-faint">{children}</p>;
}

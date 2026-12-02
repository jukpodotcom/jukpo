/**
 * The plan rail: the walk's steps beside the step on screen (the idea page's and a sitting's), as dots on a hairline,
 * folded to its dots until it is hovered or focused, when the names unfold over the card, and folded again by a
 * press (so what it showed is not under it). A dot is done, here or ahead, never right or wrong; a press on one that
 * can be shown shows it (`study.visit`), the one here goes back. In a sitting the rail is one level up: each of the
 * sitting's steps is a group, the one under way holding its idea's own steps. A narrow window shows a thin line of
 * the same steps over the card instead.
 *
 * Hides: how the plan is drawn (rows of headings, dots and "…", their names and what a screen reader hears), the
 * dots as links (a step is somewhere to go, and its name must not be taken for one of the step's own buttons), the
 * roving focus inside the rail (one Tab stop; ↑/↓ move along it, Home and End to its ends, Enter or Space shows),
 * Alt+↑/↓ from anywhere on the page (`study.move`; not inside a code box, where it moves lines), and when the line
 * replaces the rail (the width of the step's column, a container query). It decides nothing about the plan: which
 * steps there are, which is here and which can be shown are the core's (`session.plan`, `sitting.plan`).
 */
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import type { Plan, PlanDot, PlanWhat, SittingPart, Study } from "../../../core";
import { PLAN } from "../../app/words";
import { cx } from "../../components/cx";

type Row =
  | { readonly type: "heading"; readonly text: string; readonly sub: boolean }
  | {
      readonly type: "dot";
      readonly key: string | null;
      readonly name: string;
      readonly spoken: string;
      readonly state: PlanDot["state"];
      readonly visitable: boolean;
      readonly shown: boolean;
    }
  | { readonly type: "more" };
type DotRow = Extract<Row, { type: "dot" }>;

const nameOf = (what: PlanWhat, n: number): string => {
  switch (what.kind) {
    // Under the Warm-up heading: what kind of way in it is.
    case "opener":
      return what.opener ? PLAN.openers[what.opener] : PLAN.groups.warmUp;
    case "card":
      return PLAN.card(n, what.heading);
    case "question":
      return PLAN.question(n, what.asked);
    case "explain":
      return PLAN.explain;
    case "end":
      return PLAN.end;
  }
};

/** The rows of a walk's plan; `sub` when they sit inside a sitting's step. */
function planRows(plan: Plan, walk: string, sub: boolean): Row[] {
  let step = 0;
  return plan.groups.flatMap((g): Row[] => [
    { type: "heading", text: PLAN.groups[g.kind], sub },
    ...g.dots.map((d): Row => {
      step += 1;
      const name = nameOf(d.what, d.n);
      return {
        type: "dot",
        key: d.key,
        name,
        spoken: PLAN.spoken(step, walk, PLAN.states[d.state], name, d.shown && plan.looking),
        state: d.state,
        visitable: d.visitable,
        shown: d.shown,
      };
    }),
    ...(g.more ? [{ type: "more" as const }] : []),
  ]);
}

/** The rows of a sitting: each of its steps a dot, the one under way a heading over its idea's own steps, then "…". */
function sittingRows(parts: readonly SittingPart[], inner: Plan | null): Row[] {
  return [
    ...parts.flatMap((p, i): Row[] => {
      const text = p.idea ? `${PLAN.sitting[p.kind]} · ${p.idea}` : PLAN.sitting[p.kind];
      if (p.state === "here" && inner)
        return [{ type: "heading", text, sub: false }, ...planRows(inner, PLAN.walks[inner.walk], true)];
      // A step of its own, with no steps inside: its dot says it, with no heading over it.
      return [
        {
          type: "dot",
          key: null,
          name: text,
          spoken: PLAN.spoken(i + 1, PLAN.walks.sitting, PLAN.states[p.state], text, false),
          state: p.state,
          visitable: false,
          shown: p.state === "here",
        },
      ];
    }),
    { type: "more" },
  ];
}

export function PlanRail({
  plan,
  sitting,
  study,
  children,
}: {
  plan: Plan | null;
  /** In a sitting: its steps so far; `plan` is then the idea's under way. */ sitting?: readonly SittingPart[];
  study: Study;
  children: ReactNode;
}) {
  const rows = sitting
    ? sitting.length > 0
      ? sittingRows(sitting, plan)
      : []
    : plan
      ? planRows(plan, PLAN.walks[plan.walk], false)
      : [];
  const dots = rows.filter((r): r is DotRow => r.type === "dot");
  const box = useRef<HTMLElement>(null);
  const has = dots.length > 0;
  const [open, setOpen] = useState(false);

  // Alt+↑/↓ from anywhere on the page: along the steps that can be shown. A code box keeps the keys (they move its
  // lines).
  useEffect(() => {
    if (!has) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.defaultPrevented ||
        (e.key !== "ArrowUp" && e.key !== "ArrowDown")
      )
        return;
      if (e.target instanceof Element && e.target.closest(".cm-editor")) return;
      e.preventDefault();
      study.look.move(e.key === "ArrowUp" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [has, study]);

  const stop = dots.find((d) => d.shown) ?? dots.find((d) => d.state === "here") ?? dots[0];
  if (!has || !stop) return <>{children}</>;
  // Where the learner is, as the line says it: the first dot of the idea under way, in a sitting.
  const walk = plan ? PLAN.walks[plan.walk] : PLAN.walks.sitting;
  const inner = plan ? planRows(plan, walk, false).filter((r): r is DotRow => r.type === "dot") : dots;
  const here = inner.findIndex((d) => d.state === "here");

  /** ↑/↓ inside the rail move the focus along its dots; Home and End to its ends. */
  const onRailKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey) return;
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>("button[data-dot]") ?? [])];
    const active = document.activeElement;
    const at = active instanceof HTMLButtonElement ? all.indexOf(active) : -1;
    const to =
      e.key === "ArrowUp"
        ? at - 1
        : e.key === "ArrowDown"
          ? at + 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? all.length - 1
              : null;
    if (to === null || at < 0) return;
    e.preventDefault();
    all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
  };
  const press = (r: DotRow) => {
    if (!r.visitable || !r.key) return;
    setOpen(false);
    study.look.at(r.key);
  };
  const names = cx("transition-opacity motion-reduce:transition-none", open ? "opacity-100" : "opacity-0");

  return (
    <div className="@container/plan relative flex flex-col gap-5">
      <Line rows={rows} label={PLAN.line(Math.max(1, here + 1), walk)} />
      <nav
        ref={box}
        aria-label={PLAN.label}
        data-testid="plan-rail"
        data-open={open || undefined}
        onKeyDown={onRailKey}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={(e: FocusEvent<HTMLElement>) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
        className="absolute -left-7 top-0 z-20 hidden h-full w-6 @min-[38rem]/plan:block"
      >
        <div
          data-testid="plan-rail-panel"
          // A focused name scrolls the folded panel sideways, out of its dots: it never scrolls but up and down.
          onScroll={(e) => {
            if (e.currentTarget.scrollLeft !== 0) e.currentTarget.scrollLeft = 0;
          }}
          className={cx(
            "sticky top-3 max-h-[calc(100vh-8rem)] overflow-hidden rounded-panel border py-1.5",
            "transition-[width,background-color,box-shadow] duration-150 ease-out",
            "motion-reduce:transition-none",
            open ? "w-72 overflow-y-auto border-line bg-card shadow-card" : "w-6 border-transparent",
          )}
        >
          <ul className="flex w-72 flex-col">
            {rows.map((r, i) => {
              if (r.type === "heading") {
                return (
                  <li
                    key={`h${i}`}
                    aria-hidden
                    className={cx(
                      "flex h-5 items-end whitespace-nowrap pr-3 text-eyebrow font-semibold uppercase",
                      "tracking-wide text-faint",
                      r.sub ? "pl-9" : "pl-7",
                      names,
                    )}
                  >
                    <span className="truncate">{r.text}</span>
                  </li>
                );
              }
              if (r.type === "more") {
                return (
                  <li key={`m${i}`} className="flex h-6 items-center" title={PLAN.more}>
                    <span
                      role="img"
                      aria-label={PLAN.more}
                      className="flex w-6 shrink-0 justify-center text-small leading-none text-faint"
                    >
                      …
                    </span>
                  </li>
                );
              }
              return (
                <li key={r.key ?? `d${i}`}>
                  {/* A link: the rail is navigation among steps, apart from the step's own buttons
                     ("Explain it", "Done"). */}
                  <button
                    type="button"
                    role="link"
                    data-dot={r.state}
                    data-shown={r.shown || undefined}
                    tabIndex={r === stop ? 0 : -1}
                    aria-label={r.spoken}
                    aria-current={r.state === "here" ? "step" : undefined}
                    aria-disabled={!r.visitable || undefined}
                    title={r.name}
                    onClick={() => press(r)}
                    className={cx(
                      "flex h-6 w-full items-center rounded-control text-left outline-none focus-visible:ring-2",
                      "focus-visible:ring-ring",
                      r.visitable ? "cursor-pointer hover:bg-hover" : "cursor-default",
                    )}
                  >
                    <span className="relative flex h-full w-6 shrink-0 items-center justify-center">
                      <span aria-hidden className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-line" />
                      <Dot state={r.state} shown={r.shown} />
                    </span>
                    <span
                      className={cx(
                        "truncate whitespace-nowrap pl-1.5 pr-3 text-small",
                        r.state === "here" ? "font-semibold text-ink" : r.state === "done" ? "text-soft" : "text-faint",
                        names,
                      )}
                    >
                      {r.name}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>
      {children}
    </div>
  );
}

/**
 * A step's dot: filled in the text colour where the learner is, filled quietly when done, hollow ahead; a ring round
 * the one on screen.
 */
function Dot({ state, shown }: { state: PlanDot["state"]; shown: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        "relative rounded-full border",
        state === "here"
          ? "size-2.5 border-ink bg-ink"
          : state === "done"
            ? "size-2 border-soft bg-soft"
            : "size-2 border-soft bg-page",
        shown && "outline outline-2 outline-offset-2 outline-ink",
      )}
    />
  );
}

/** The narrow window's line: one short segment per step, as the rail's dots, then a faded one for "…". */
function Line({ rows, label }: { rows: readonly Row[]; label: string }) {
  return (
    <div data-testid="plan-line" role="img" aria-label={label} className="flex h-1 gap-0.5 @min-[38rem]/plan:hidden">
      {rows.map((r, i) =>
        r.type === "heading" ? null : (
          <span
            key={i}
            data-dot={r.type === "dot" ? r.state : "more"}
            className={cx(
              "h-full flex-1 rounded-full",
              r.type === "more"
                ? "bg-line opacity-50"
                : r.state === "here"
                  ? "bg-ink"
                  : r.state === "done"
                    ? "bg-soft"
                    : "bg-line",
              r.type === "dot" && r.shown && r.state !== "here" && "outline outline-1 outline-offset-1 outline-ink",
            )}
          />
        ),
      )}
    </div>
  );
}

/**
 * The card and what is in it. A `Panel` is one card with ruled rows (a hairline
 * between rows; rows have no border or radius of their own). A `Card` is a
 * group: its title (15/600) and a line of help sit outside the panel. A
 * `SettingRow` is a name (13/500) and a hint (11 muted) on the left and the
 * control on the right.
 */
import { Children, createContext, isValidElement, useContext, type ReactNode } from "react";
import { cx } from "./cx";

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cx(
        "divide-y divide-line overflow-hidden rounded-panel border border-line bg-card shadow-card",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * What was typed in "Search settings": a Card shows only the rows that match it (all of them when its own title or help
 * matches) and is gone when none do.
 */
export const SettingsQuery = createContext("");

const has = (q: string, ...parts: unknown[]) => parts.some((p) => typeof p === "string" && p.toLowerCase().includes(q));

/** A titled group of several cards (Model: Providers, By workload). Gone while a search leaves it no card. */
export function Group({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5 [&:not(:has(section))]:hidden">
      <div>
        <h2 className="text-heading font-semibold">{title}</h2>
        {help && <p className="mt-0.5 text-small text-faint">{help}</p>}
      </div>
      {children}
    </div>
  );
}

export function Card({
  title,
  help,
  sub,
  children,
}: {
  title: string;
  help?: string;
  /** A card inside a `Group`: its title is a subgroup's (13/600). */ sub?: boolean;
  children: ReactNode;
}) {
  const q = useContext(SettingsQuery).trim().toLowerCase();
  let rows = children;
  if (q) {
    const own = has(q, title, help);
    const kept = Children.toArray(children).filter(
      (c) =>
        own ||
        (isValidElement<{ title?: string; help?: ReactNode }>(c) &&
          c.type === SettingRow &&
          has(q, c.props.title, c.props.help)),
    );
    if (kept.length === 0) return null;
    rows = kept;
  }
  return (
    <section>
      {sub ? (
        <h3 className="text-title font-semibold">{title}</h3>
      ) : (
        <h2 className="text-heading font-semibold">{title}</h2>
      )}
      {help && <p className="mt-0.5 text-small text-faint">{help}</p>}
      <Panel className="mt-2.5">{rows}</Panel>
    </section>
  );
}

export function SettingRow({
  title,
  help,
  children,
  id,
}: {
  title: string;
  help?: ReactNode;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <div className="flex items-center gap-6 px-4 py-3.5" data-setting={id}>
      <div className="min-w-0 flex-1">
        <div className="text-body font-medium">{title}</div>
        {help && <div className="mt-0.5 text-tiny text-faint">{help}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  );
}

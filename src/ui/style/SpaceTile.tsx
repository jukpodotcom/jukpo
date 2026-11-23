/**
 * A Space's tile: its icon on its colour. The only place a Space's look is
 * drawn, so the sidebar row, Home, the page's head and the dialog agree. The
 * colour is a CSS variable from theme.css (`--space-<id>`), never a literal.
 */
import { styleOf } from "../../core";
import { cx } from "../components/cx";
import { ICON_COMPONENTS } from "./icons";

const SIZES = { xs: "size-5 rounded-chip [&>svg]:size-3.5", sm: "size-8 rounded-control [&>svg]:size-4", md: "size-10 rounded-row [&>svg]:size-5", lg: "size-14 rounded-panel [&>svg]:size-7" } as const;

/** The CSS colour of a Space's colour id, for what is drawn outside a tile (a graph's cluster, a dot). */
export const colourVar = (colour: string | null): string => `var(--space-${styleOf({ icon: null, colour }).colour})`;

export function SpaceTile({ space, size = "sm", className }: { space: { readonly icon: string | null; readonly colour: string | null }; size?: keyof typeof SIZES; className?: string }) {
  const style = styleOf(space);
  const Icon = ICON_COMPONENTS[style.icon]!;
  return (
    <span
      data-tile=""
      data-icon={style.icon}
      data-colour={style.colour}
      aria-hidden="true"
      className={cx("flex shrink-0 items-center justify-center", SIZES[size], className)}
      style={{ color: `var(--space-${style.colour})`, background: `color-mix(in srgb, var(--space-${style.colour}) 18%, transparent)` }}
    >
      <Icon />
    </span>
  );
}

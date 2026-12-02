/**
 * The style/ folder is how a Space looks: its tile (this module, with `hueCss`,
 * the one place a hue becomes CSS), the Icon and colour dialog (StyleDialog) and
 * the icons drawn by name (Lucide). Which icons and hues exist is the core's
 * (look/style.ts, record/colour.ts).
 *
 * A Space's look, drawn in one place so the sidebar row, Home, the page's head
 * and the dialog agree. In the sidebar (`xs`) a Space with no icon of its own is
 * a 7 px dot in its colour, and one with an icon shows that icon, bare, in its
 * colour. Everywhere else it is a tile: the icon (55% of the side) in the colour
 * on an 8% tint of it, with the radius 22% of the side (the app icon's
 * proportion), or the Space's first letter when it has no icon. A Space's colour is a hue; `hueCss` is the
 * one place that turns it into CSS, with the lightness and chroma of the theme's `--hue-l` and `--hue-c`,
 * so it repaints with the theme and every hue has the weight the contrast test checks.
 */
import { styleOf } from "../../core";
import { cx } from "../components/cx";
import { Lucide } from "./Lucide";

const SIDES = { sm: 18, md: 34, lg: 40, xl: 64 } as const;

/** The CSS colour of a hue (degrees). */
export const hueCss = (degrees: number): string => `oklch(var(--hue-l) var(--hue-c) ${degrees})`;

/** The CSS colour of a Space's stored colour, for what is drawn outside a tile (a graph's cluster, a dot). */
export const colourVar = (colour: string | null): string => hueCss(styleOf({ icon: null, colour }).hue);

export function SpaceTile({
  space,
  size = "md",
  className,
}: {
  space: { readonly icon: string | null; readonly colour: string | null; readonly title?: string };
  size?: "xs" | keyof typeof SIDES;
  className?: string;
}) {
  const style = styleOf(space);
  const colour = hueCss(style.hue);
  const data = {
    "data-tile": "",
    "data-icon": style.icon ?? "none",
    "data-colour": style.colour,
    "aria-hidden": true as const,
  };
  if (size === "xs") {
    return style.icon === null ? (
      <span {...data} className={cx("size-[7px] shrink-0 rounded-full", className)} style={{ background: colour }} />
    ) : (
      <span
        {...data}
        className={cx("flex size-3.5 shrink-0 items-center justify-center [&>svg]:size-3.5", className)}
        style={{ color: colour }}
      >
        <Lucide name={style.icon} />
      </span>
    );
  }
  const side = SIDES[size];
  return (
    <span
      {...data}
      className={cx("flex shrink-0 items-center justify-center font-semibold", className)}
      style={{
        width: side,
        height: side,
        borderRadius: Math.round(side * 0.22),
        color: colour,
        background: `color-mix(in srgb, ${colour} 8%, transparent)`,
        fontSize: Math.round(side * (side < 24 ? 0.6 : 0.41)),
      }}
    >
      {style.icon === null ? (
        (space.title ?? "").trim().charAt(0).toUpperCase()
      ) : (
        <Lucide name={style.icon} style={{ width: side * 0.55, height: side * 0.55 }} />
      )}
    </span>
  );
}

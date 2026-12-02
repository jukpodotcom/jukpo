/**
 * The selected row's marker bar, in the row's colour. It carries the selection where the fill alone is too faint
 * (Paper).
 */
export const Marker = ({ colour }: { colour?: string }) => (
  <span
    aria-hidden
    className="absolute bottom-[7px] left-px top-[7px] w-[3px] rounded-full bg-ink"
    style={colour ? { background: colour } : undefined}
  />
);

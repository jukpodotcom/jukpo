/**
 * The graph banner: a recessed canvas box holding a small graph with an expand
 * button at its top right, 22 px and bordered. Its caller says what it draws (a
 * `GraphCanvas` in compact form) and what expanding does.
 */
import { Maximize2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../components/Button";
import { Tooltip } from "../../../components/Tooltip";

export function Banner({
  height,
  expandLabel,
  onExpand,
  expanded,
  children,
}: {
  height: number;
  expandLabel: string;
  onExpand(): void;
  /** Showing the full view: the button moves to the bottom right, out of the way of the view's own controls. */
  expanded?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-panel border border-line bg-canvas" style={{ height }}>
      {children}
      <div className={expanded ? "absolute bottom-3 right-3" : "absolute right-3 top-3"}>
        <Tooltip label={expandLabel}>
          <Button variant="secondary" icon aria-label={expandLabel} onClick={onExpand} className="bg-card">
            <Maximize2 className="size-3" />
          </Button>
        </Tooltip>
      </div>
    </div>
  );
}

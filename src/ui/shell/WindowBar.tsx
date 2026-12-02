/**
 * The top bar of a window with no system frame (Linux, when "Window buttons" is
 * "Jukpo's own"): a strip in the frame colour that moves the window when dragged
 * (the system also maximises it on a double-click there) and holds − □ × at the
 * right. Each button is a labelled button, reachable by keyboard; the maximise
 * button's icon and label follow the window's state, which the platform reports
 * (a maximise by the keyboard or the system changes it too). Close is the window's
 * ordinary close, so what was typed is saved first.
 */
import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect } from "react";
import { cx } from "../components/cx";
import { windowPort } from "../app/core";
import { useAsync } from "../app/useAsync";

const BUTTON =
  "flex h-full w-9 items-center justify-center text-faint outline-none [-webkit-app-region:no-drag] " +
  "hover:bg-hover hover:text-ink focus-visible:bg-hover focus-visible:text-ink focus-visible:outline-2 " +
  "focus-visible:-outline-offset-2";

export function WindowBar() {
  const [known, setMaximized] = useAsync(() => windowPort.isMaximized(), []);
  useEffect(() => windowPort.onMaximized(setMaximized), [setMaximized]);
  const maximized = known ?? false;
  return (
    <div
      data-testid="window-bar"
      className="order-first flex h-7 shrink-0 select-none justify-end [-webkit-app-region:drag]"
    >
      <div role="toolbar" aria-label="Window" className="flex h-full">
        <button
          type="button"
          aria-label="Minimise"
          title="Minimise"
          className={BUTTON}
          onClick={() => void windowPort.minimize()}
        >
          <Minus className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={maximized ? "Restore" : "Maximise"}
          title={maximized ? "Restore" : "Maximise"}
          className={BUTTON}
          onClick={() => void windowPort.toggleMaximize()}
        >
          {maximized ? <Copy className="size-3" /> : <Square className="size-3" />}
        </button>
        <button
          type="button"
          aria-label="Close"
          title="Close"
          className={cx(
            BUTTON,
            "hover:bg-danger hover:text-danger-ink focus-visible:bg-danger focus-visible:text-danger-ink",
          )}
          onClick={() => void windowPort.close()}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

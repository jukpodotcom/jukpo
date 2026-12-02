/**
 * The sidebar's foot: one row of quiet icon buttons under a hairline, the
 * Archive at the left (with a small count while anything is archived), and
 * Usage (the plan usage popover, read only while it is open) then Settings at
 * the right; the room between is for buttons to come. On the
 * collapsed rail the same buttons stack at its bottom, so the Archive and
 * Settings are always one click away. Each is named for a screen reader
 * ("Archived (2)", "Settings"), reachable with Tab, and pressed-looking while
 * its page is open. Hides: the count and which page is current, read from the
 * workspace.
 */
import { Archive, Gauge, Settings as SettingsIcon } from "lucide-react";
import { forwardRef, type ReactNode } from "react";
import { Button } from "../../components/Button";
import { cx } from "../../components/cx";
import { Tooltip } from "../../components/Tooltip";
import { WORDS } from "../../app/words";
import { UsagePopover } from "../status/UsagePanel";
import { useSnapshot, useWorkspace } from "../../app/workspace";

/** One foot button. Props and a ref given to it go to its button, so it can be a popover's trigger (Usage). */
const FootButton = forwardRef<
  HTMLButtonElement,
  { label: string; current?: boolean; onClick?(): void; children: ReactNode; "data-testid"?: string }
>(function FootButton({ label, current = false, children, ...rest }, ref) {
  return (
    <Tooltip label={label}>
      <Button
        ref={ref}
        variant="quiet"
        icon
        aria-label={label}
        aria-current={current ? "page" : undefined}
        {...rest}
        className={cx("relative", current && "bg-selected text-ink")}
      >
        {children}
      </Button>
    </Tooltip>
  );
});

export function Foot({ stacked = false }: { /** The collapsed rail's: one above the other. */ stacked?: boolean }) {
  const { archive, route } = useSnapshot();
  const ws = useWorkspace();
  const count = archive.length;
  const archived = `${WORDS.archived} (${count})`;
  return (
    <div
      data-testid="sidebar-foot"
      className={cx(
        "flex shrink-0 items-center",
        stacked ? "flex-col gap-2 pb-3" : "gap-1 border-t border-line px-2.5 py-2",
      )}
    >
      <FootButton
        label={archived}
        current={route.page === "archive"}
        onClick={() => ws.navigation.go({ page: "archive" })}
      >
        <Archive className="size-3.5" />
        {count > 0 && (
          <span
            aria-hidden
            data-testid="archived-count"
            className={cx(
              "absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full",
              "border border-line bg-card px-0.5 text-eyebrow font-medium tabular-nums text-soft",
            )}
          >
            {count}
          </span>
        )}
      </FootButton>
      {!stacked && <div className="flex-1" />}
      <UsagePopover side={stacked ? "right" : "top"} align={stacked ? "end" : "start"}>
        <FootButton label="Usage" data-testid="usage-button">
          <Gauge className="size-3.5" />
        </FootButton>
      </UsagePopover>
      <FootButton
        label={WORDS.settings}
        current={route.page === "settings"}
        onClick={() => ws.navigation.go({ page: "settings" })}
      >
        <SettingsIcon className="size-3.5" />
      </FootButton>
    </div>
  );
}

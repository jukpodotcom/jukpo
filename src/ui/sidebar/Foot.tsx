/**
 * The sidebar's foot: one row of quiet icon buttons under a hairline, the
 * Archive at the left (with a small count while anything is archived) and
 * Settings at the right; the room between is for buttons to come. On the
 * collapsed rail the same buttons stack at its bottom, so the Archive and
 * Settings are always one click away. Each is named for a screen reader
 * ("Archived (2)", "Settings"), reachable with Tab, and pressed-looking while
 * its page is open. Hides: the count and which page is current, read from the
 * workspace.
 */
import { Archive, Settings as SettingsIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/Button";
import { cx } from "../components/cx";
import { Tooltip } from "../components/Tooltip";
import { WORDS } from "../words";
import { useSnapshot, useWorkspace } from "../workspace";

function FootButton({ label, current, onClick, children }: { label: string; current: boolean; onClick(): void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <Button variant="quiet" icon aria-label={label} aria-current={current ? "page" : undefined} onClick={onClick} className={cx("relative", current && "bg-selected text-ink")}>
        {children}
      </Button>
    </Tooltip>
  );
}

export function Foot({ stacked = false }: { /** The collapsed rail's: one above the other. */ stacked?: boolean }) {
  const { archive, route } = useSnapshot();
  const ws = useWorkspace();
  const count = archive.length;
  const archived = `${WORDS.archived} (${count})`;
  return (
    <div data-testid="sidebar-foot" className={cx("flex shrink-0 items-center", stacked ? "flex-col gap-2 pb-3" : "gap-1 border-t border-line px-2.5 py-2")}>
      <FootButton label={archived} current={route.page === "archive"} onClick={() => ws.go({ page: "archive" })}>
        <Archive className="size-3.5" />
        {count > 0 && (
          <span aria-hidden data-testid="archived-count" className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full border border-line bg-card px-0.5 text-eyebrow font-medium tabular-nums text-soft">
            {count}
          </span>
        )}
      </FootButton>
      {!stacked && <div className="flex-1" />}
      <FootButton label={WORDS.settings} current={route.page === "settings"} onClick={() => ws.go({ page: "settings" })}>
        <SettingsIcon className="size-3.5" />
      </FootButton>
    </div>
  );
}

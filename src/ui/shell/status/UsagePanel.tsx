/**
 * The Usage popover: how much of each plan's limits is used, per provider the
 * learner uses (some tier or task points at it), opened from the sidebar foot's
 * Usage button and from Settings › Model. One card per provider, in the
 * providers' order: its icon, name and plan, and its own Refresh; each limit it
 * reports as a row (name, "N% used", a thin bar that turns amber near the limit
 * and red at it, when it resets); then the other facts it reports. A provider
 * that reports nothing says so; nothing is ever estimated. Usage is read when
 * it opens, and while it is open after each call; never when it is closed.
 *
 * The words are the core's (usage.ts).
 */
import * as Popover from "@radix-ui/react-popover";
import { RefreshCw, Settings as Cog, X } from "lucide-react";
import type { ReactNode } from "react";
import {
  GUIDES,
  resetsIn,
  tone,
  usedText,
  windowName,
  type ProviderId,
  type ProviderUsage,
  type UsageWindow,
} from "../../../core";
import { Button } from "../../components/Button";
import { cx } from "../../components/cx";
import { PROVIDER_ICONS } from "../../components/provider-icons";
import { useWorkspace } from "../../app/workspace";
import { clockTime, useInUse, useNow, useUsage } from "./useModelWork";

const FILL = { calm: "bg-sage", near: "bg-amber", full: "bg-danger" } as const;

/** The popover, opened by `children` (its trigger). */
export function UsagePopover({
  children,
  side = "top",
  align = "end",
}: {
  children: ReactNode;
  side?: "top" | "bottom" | "right";
  align?: "start" | "end";
}) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          aria-label="Usage"
          data-testid="usage-popover"
          className={cx(
            "z-50 flex max-h-[80vh] w-[380px] flex-col overflow-hidden rounded-menu border border-line bg-page",
            "text-small shadow-float",
          )}
        >
          <UsagePanel />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function UsagePanel() {
  const ws = useWorkspace();
  const { inUse, statuses } = useInUse();
  const { usage, refreshing, refresh } = useUsage();
  const now = useNow(true, 30_000);
  const shown = inUse.filter((id) => statuses?.find((s) => s.id === id)?.enabled !== false);
  return (
    <>
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line pl-3.5 pr-2">
        <h2 className="flex-1 text-title font-semibold">Usage</h2>
        <Button variant="quiet" className="h-6 px-1.5" disabled={shown.length === 0} onClick={() => refresh(shown)}>
          <RefreshCw
            aria-hidden
            className={cx("size-3.5", shown.some((id) => refreshing.has(id)) && "motion-safe:animate-spin")}
          />
          Refresh all
        </Button>
        <Button
          variant="quiet"
          icon
          aria-label="Settings › Model"
          onClick={() => {
            ws.navigation.setSettingsSection("model");
            ws.navigation.go({ page: "settings" });
          }}
        >
          <Cog aria-hidden className="size-3.5" />
        </Button>
        <Popover.Close asChild>
          <Button variant="quiet" icon aria-label="Close">
            <X aria-hidden className="size-3.5" />
          </Button>
        </Popover.Close>
      </div>
      <div className="flex flex-col gap-2 overflow-y-auto bg-recessed p-2">
        {shown.length === 0 && (
          <p className="px-2 py-3 text-faint">
            No provider is in use yet. Choose a model in Settings › Model, and its plan’s usage shows here.
          </p>
        )}
        {shown.map((id) => (
          <ProviderCard
            key={id}
            id={id}
            usage={usage?.find((u) => u.id === id)}
            read={usage !== null}
            refreshing={refreshing.has(id)}
            onRefresh={() => refresh([id])}
            now={now}
          />
        ))}
      </div>
    </>
  );
}

function ProviderCard({
  id,
  usage,
  read,
  refreshing,
  onRefresh,
  now,
}: {
  id: ProviderId;
  usage: ProviderUsage | undefined;
  read: boolean;
  refreshing: boolean;
  onRefresh(): void;
  now: number;
}) {
  const name = GUIDES[id].name;
  const Icon = PROVIDER_ICONS[id];
  const facts = usage?.facts ?? [];
  return (
    <section data-testid={`usage-card-${id}`} aria-label={name} className="rounded-panel border border-line bg-card">
      <div className="flex items-center gap-2 px-3 pb-1 pt-2.5">
        <Icon aria-hidden className="size-4 shrink-0 text-soft" />
        <h3 className="text-body font-semibold">{name}</h3>
        {usage?.plan && (
          <span
            data-testid={`usage-plan-${id}`}
            className="rounded-chip border border-line bg-recessed px-1.5 text-tiny capitalize text-soft"
          >
            {usage.plan}
          </span>
        )}
        <span className="flex-1" />
        <Button variant="quiet" icon aria-label={`Refresh ${name}`} onClick={onRefresh}>
          <RefreshCw aria-hidden className={cx("size-3.5", refreshing && "motion-safe:animate-spin")} />
        </Button>
      </div>
      {!read ? (
        <p className="px-3 pb-3 text-tiny text-faint">Reading…</p>
      ) : usage?.windows ? (
        <ul className="pb-1">
          {usage.windows.map((w) => (
            <Limit key={`${w.minutes}|${w.scope}`} w={w} now={now} />
          ))}
        </ul>
      ) : (
        <p data-testid={`usage-none-${id}`} className="px-3 pb-3 text-tiny text-faint">
          Usage not reported by {name}
        </p>
      )}
      {facts.length > 0 && (
        <dl className="mx-3 mb-2.5 border-t border-line pt-1.5">
          {facts.map((f) => (
            <div key={f.label} className="flex justify-between gap-3 py-0.5 text-tiny">
              <dt className="text-faint">{f.label}</dt>
              <dd className="truncate text-soft">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function Limit({ w, now }: { w: UsageWindow; now: number }) {
  const name = windowName(w);
  const reset = resetsIn(w.resetsAt, now);
  const level = tone(w);
  return (
    <li data-testid="usage-limit" data-tone={level} className="px-3 py-1.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-small text-ink">{name}</span>
        <span className={cx("text-small tabular-nums", level === "full" ? "text-danger" : "text-soft")}>
          {usedText(w)}
        </span>
      </div>
      <div aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-hover">
        <div
          className={cx("h-full rounded-full", FILL[level])}
          style={{ width: `${Math.min(100, Math.max(0, w.usedPercent))}%` }}
        />
      </div>
      {reset && (
        <div className="mt-0.5 text-tiny text-faint">
          {reset}
          {w.resetsAt !== null && w.resetsAt > now ? ` · ${clockTime(w.resetsAt, now)}` : ""}
        </div>
      )}
    </li>
  );
}

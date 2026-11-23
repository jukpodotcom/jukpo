/**
 * The tiers: Fast, Standard and Deep, each a model of any provider that is on
 * and available, chosen in a cascading menu: provider, then model, then (for a
 * model that comes in levels) thinking level. What each menu offers, and what
 * its closed button says, is the core's (tiers.ts).
 */
import {
  ChevronDown,
  Orbit,
  Plug,
  Sparkles,
  SquareTerminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  isModel,
  levelsOf,
  sameChoice,
  tierMenu,
  tierSummary,
  TIER_INFO,
  type ModelChoice,
  type ProviderId,
  type ProviderStatus,
  type Tier,
  type Tiers,
} from "../../core";
import { Card, SettingRow } from "../components/Card";
import { Button } from "../components/Button";
import { DropdownMenu } from "../components/Menu";
import { core } from "../core";

const ICONS: Record<ProviderId, typeof Plug> = {
  antigravity: Orbit,
  claude: Sparkles,
  codex: SquareTerminal,
  openai: Plug,
};
const NONE: Tiers = { fast: null, standard: null, deep: null };

export function TiersCard({
  statuses,
}: {
  statuses: readonly ProviderStatus[] | null;
}) {
  const [tiers, setTiers] = useState<Tiers>(NONE);
  const [boundary, setBoundary] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void core.models.tiers().then(setTiers, () => undefined);
  }, []);
  const choose = useCallback(async (tier: Tier, choice: ModelChoice | null) => {
    setError(null);
    try {
      await core.models.setTier(tier, choice);
      setTiers(await core.models.tiers());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  return (
    <div ref={setBoundary}>
      <Card
        title="Models"
        help="Which model answers what. Fast and Deep use Standard’s unless you choose one."
      >
        {TIER_INFO.map((info) => (
          <SettingRow
            key={info.id}
            title={info.label}
            help={info.hint}
            id={`tier-${info.id}`}
          >
            <TierSelect
              boundary={boundary}
              tier={info.id}
              label={info.label}
              statuses={statuses}
              tiers={tiers}
              onChoose={(choice) => void choose(info.id, choice)}
            />
          </SettingRow>
        ))}
        {error && (
          <div role="alert" className="px-4 py-3 text-sm text-danger">
            {error}
          </div>
        )}
      </Card>
    </div>
  );
}

/** The key a radio item in the menu has: "same", "kept", or "<provider>/<model>". */
const keyOf = (provider: ProviderId, label: string) => `${provider}/${label}`;

function TierSelect({
  tier,
  label,
  statuses,
  tiers,
  boundary,
  onChoose,
}: {
  boundary: HTMLElement | null;
  tier: Tier;
  label: string;
  statuses: readonly ProviderStatus[] | null;
  tiers: Tiers;
  onChoose(choice: ModelChoice | null): void;
}) {
  const menu = tierMenu(statuses, tiers, tier);
  const current = tiers[tier];
  const levels = levelsOf(menu, current);
  const currentKey = (() => {
    if (current === null) return "same";
    for (const p of menu.providers)
      for (const e of p.entries)
        if (isModel(e, current)) return keyOf(p.id, e.label);
    return "kept";
  })();
  const byKey = (key: string): ModelChoice | null => {
    if (key === "kept") return menu.kept?.choice ?? null;
    for (const p of menu.providers)
      for (const e of p.entries)
        if (keyOf(p.id, e.label) === key) return e.usual;
    return null;
  };
  return (
    <div className="flex items-center gap-2">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            className="min-w-56 justify-between"
            aria-label={`${label} model`}
          >
            <span className="truncate">
              {tierSummary(statuses, tiers, tier)}
            </span>
            <ChevronDown className="size-4 text-faint" />
          </Button>
        </DropdownMenu.Trigger>
        {/* The button sits at the window's right edge: the menu is right-aligned and its submenu opens leftwards, so neither is flipped over the other. */}
        <DropdownMenu.Content align="end">
          <DropdownMenu.RadioGroup
            value={currentKey}
            onValueChange={(key) =>
              onChoose(key === "same" ? null : byKey(key))
            }
          >
            {menu.same && (
              <DropdownMenu.RadioItem value="same">
                Same as Standard
              </DropdownMenu.RadioItem>
            )}
            {menu.kept && (
              <DropdownMenu.RadioItem value="kept">
                {menu.kept.label}
                {menu.kept.unavailable && (
                  <span className="ml-2 text-xs text-faint">(unavailable)</span>
                )}
              </DropdownMenu.RadioItem>
            )}
            {(menu.same || menu.kept) && menu.providers.length > 0 && (
              <DropdownMenu.Separator />
            )}
            {menu.providers.length === 0 && !menu.kept && !menu.same && (
              <div className="px-2.5 py-1.5 text-sm text-faint">
                Turn on a provider first.
              </div>
            )}
            {menu.providers.map((p) => {
              const Icon = ICONS[p.id];
              return (
                <DropdownMenu.Sub key={p.id}>
                  <DropdownMenu.SubTrigger
                    back
                    icon={<Icon className="size-4" />}
                  >
                    {p.name}
                  </DropdownMenu.SubTrigger>
                  {/* Radix puts a submenu on the right and flips it where there is no room. The card is the boundary, and the menu is at its right edge, so it flips to the left, with keyboard keys still left-to-right (Right opens it, Left closes it). */}
                  <DropdownMenu.SubContent
                    collisionBoundary={boundary ? [boundary] : []}
                  >
                    {p.entries.map((entry) => (
                      <DropdownMenu.RadioItem
                        key={entry.label}
                        value={keyOf(p.id, entry.label)}
                      >
                        {entry.label}
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
              );
            })}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      {levels.length > 0 && current && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              className="min-w-24 justify-between"
              aria-label={`${label} thinking level`}
            >
              <span>
                {levels.find((l) => sameChoice(l.choice, current))?.label ??
                  "Level"}
              </span>
              <ChevronDown className="size-4 text-faint" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            <DropdownMenu.RadioGroup
              value={
                levels.find((l) => sameChoice(l.choice, current))?.label ?? ""
              }
              onValueChange={(name) =>
                onChoose(
                  levels.find((l) => l.label === name)?.choice ?? current,
                )
              }
            >
              {levels.map((l) => (
                <DropdownMenu.RadioItem key={l.label} value={l.label}>
                  {l.label}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      )}
    </div>
  );
}

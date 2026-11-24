/**
 * The tiers: Fast, Standard and Deep, each a model of any provider that is on
 * and available, chosen in a cascading menu: provider, then model, then (for a
 * model that comes in levels) thinking level. What each menu offers, and what
 * its closed button says, is the core's (tiers.ts).
 */
import {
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
} from "../../../core";
import { Card, SettingRow } from "../../components/Card";
import { SelectButton } from "../../components/Controls";
import { DropdownMenu } from "../../components/Menu";
import { core } from "../../app/core";

const ICONS: Record<ProviderId, typeof Plug> = {
  antigravity: Orbit,
  claude: Sparkles,
  codex: SquareTerminal,
  openai: Plug,
};
const NONE: Tiers = { fast: null, standard: null, deep: null };

export function TiersCard({
  statuses,
  onChanged,
}: {
  statuses: readonly ProviderStatus[] | null;
  /** After a tier's model is saved. */
  onChanged?(): void;
}) {
  const [tiers, setTiers] = useState<Tiers>(NONE);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void core.models.tiers().then(setTiers, () => undefined);
  }, []);
  const choose = useCallback(async (tier: Tier, choice: ModelChoice | null) => {
    setError(null);
    try {
      await core.models.setTier(tier, choice);
      setTiers(await core.models.tiers());
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [onChanged]);
  return (
    <div>
      <Card
        sub
        title="By workload"
        help="Which model answers what. Fast and Deep use Standard’s unless you choose one."
      >
        {tiers.standard === null && statuses !== null && (
          <div role="status" data-testid="nothing-answers" className="px-4 py-3.5">
            <p className="text-body font-medium">Nothing answers yet</p>
            <p className="mt-1 text-small text-faint">Turn on a provider above, then choose a model for Standard below. Every other workload uses it unless you choose one.</p>
          </div>
        )}
        {TIER_INFO.map((info) => (
          <SettingRow
            key={info.id}
            title={info.label}
            help={info.hint}
            id={`tier-${info.id}`}
          >
            <TierSelect
              tier={info.id}
              label={info.label}
              statuses={statuses}
              tiers={tiers}
              onChoose={(choice) => void choose(info.id, choice)}
            />
          </SettingRow>
        ))}
        {error && (
          <div role="alert" className="px-4 py-3 text-body text-danger">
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
  onChoose,
}: {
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
          <SelectButton aria-label={`${label} model`}>{tierSummary(statuses, tiers, tier)}</SelectButton>
        </DropdownMenu.Trigger>
        {/* The menu hangs from the button's left edge and its submenu opens to the right of the menu, so neither covers the button. */}
        <DropdownMenu.Content align="start">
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
                  <span className="ml-2 text-tiny text-faint">(unavailable)</span>
                )}
              </DropdownMenu.RadioItem>
            )}
            {(menu.same || menu.kept) && menu.providers.length > 0 && (
              <DropdownMenu.Separator />
            )}
            {menu.providers.length === 0 && !menu.kept && !menu.same && (
              <div className="px-2.5 py-1.5 text-body text-faint">
                Turn on a provider first.
              </div>
            )}
            {menu.providers.map((p) => {
              const Icon = ICONS[p.id];
              return (
                <DropdownMenu.Sub key={p.id}>
                  <DropdownMenu.SubTrigger
                    icon={<Icon className="size-3.5" />}
                  >
                    {p.name}
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent>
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
            <SelectButton short aria-label={`${label} thinking level`}>{levels.find((l) => sameChoice(l.choice, current))?.label ?? "Level"}</SelectButton>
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

/**
 * The tiers: Fast, Standard and Deep, each a model of any provider that is on
 * and available, chosen in a cascading menu: provider, then model, then (for a
 * model that comes in levels) thinking level. What each menu offers, and what
 * its closed button says, is the core's (tiers.ts).
 */
import { ChevronDown, Orbit, Plug, Sparkles, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { sameChoice, tierMenu, tierSummary, TIER_INFO, type ModelChoice, type ProviderId, type ProviderStatus, type Tier, type Tiers } from "../../core";
import { Card, SettingRow } from "../components/Card";
import { Button } from "../components/Button";
import { DropdownMenu } from "../components/Menu";
import { core } from "../core";

const ICONS: Record<ProviderId, typeof Plug> = { antigravity: Orbit, claude: Sparkles, codex: SquareTerminal, openai: Plug };
const NONE: Tiers = { fast: null, standard: null, deep: null };

export function TiersCard({ statuses }: { statuses: readonly ProviderStatus[] | null }) {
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  return (
    <Card title="Models" help="Which model answers what. Fast and Deep use Standard’s unless you choose one.">
      {TIER_INFO.map((info) => (
        <SettingRow key={info.id} title={info.label} help={info.hint} id={`tier-${info.id}`}>
          <TierSelect tier={info.id} label={info.label} statuses={statuses} tiers={tiers} onChoose={(choice) => void choose(info.id, choice)} />
        </SettingRow>
      ))}
      {error && (
        <div role="alert" className="px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}
    </Card>
  );
}

function TierSelect({ tier, label, statuses, tiers, onChoose }: { tier: Tier; label: string; statuses: readonly ProviderStatus[] | null; tiers: Tiers; onChoose(choice: ModelChoice | null): void }) {
  const [open, setOpen] = useState(false);
  const menu = tierMenu(statuses, tiers, tier);
  const current = tiers[tier];
  const pick = (choice: ModelChoice | null) => {
    setOpen(false);
    onChoose(choice);
  };
  const chosen = (choice: ModelChoice) => (sameChoice(choice, current) ? "✓" : undefined);
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <Button className="min-w-56 justify-between" aria-label={`${label} model`}>
          <span className="truncate">{tierSummary(statuses, tiers, tier)}</span>
          <ChevronDown className="size-4 text-faint" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        {menu.same && (
          <DropdownMenu.Item hint={current === null ? "✓" : undefined} onSelect={() => pick(null)}>
            Same as Standard
          </DropdownMenu.Item>
        )}
        {menu.kept && (
          <DropdownMenu.Item hint={menu.kept.unavailable ? "(unavailable)" : undefined} onSelect={() => pick(menu.kept!.choice)}>
            {menu.kept.label}
          </DropdownMenu.Item>
        )}
        {(menu.same || menu.kept) && menu.providers.length > 0 && <DropdownMenu.Separator />}
        {menu.providers.length === 0 && !menu.kept && !menu.same && <div className="px-2.5 py-1.5 text-sm text-faint">Turn on a provider first.</div>}
        {menu.providers.map((p) => {
          const Icon = ICONS[p.id];
          return (
            <DropdownMenu.Sub key={p.id}>
              <DropdownMenu.SubTrigger icon={<Icon className="size-4" />}>{p.name}</DropdownMenu.SubTrigger>
              <DropdownMenu.SubContent>
                {p.entries.map((entry) =>
                  entry.kind === "model" ? (
                    <DropdownMenu.Item key={entry.choice.model} hint={chosen(entry.choice)} onSelect={() => pick(entry.choice)}>
                      {entry.label}
                    </DropdownMenu.Item>
                  ) : (
                    <DropdownMenu.Sub key={entry.label}>
                      {/* Clicking the model itself picks its usual level; hovering opens the levels. */}
                      <DropdownMenu.SubTrigger onClick={() => pick(entry.usual)}>{entry.label}</DropdownMenu.SubTrigger>
                      <DropdownMenu.SubContent>
                        {entry.levels.map((level) => (
                          <DropdownMenu.Item key={level.choice.model} hint={chosen(level.choice)} onSelect={() => pick(level.choice)}>
                            {level.label}
                          </DropdownMenu.Item>
                        ))}
                      </DropdownMenu.SubContent>
                    </DropdownMenu.Sub>
                  ),
                )}
              </DropdownMenu.SubContent>
            </DropdownMenu.Sub>
          );
        })}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
}

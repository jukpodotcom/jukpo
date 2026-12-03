/**
 * The tiers: Fast, Standard and Deep, each a model of any provider that is on and available, chosen in a cascading
 * menu. What each menu offers, says when closed and has chosen, and the thinking levels beside it, are the core's
 * (tiers.ts).
 */
import { useCallback, useEffect, useState } from "react";
import { learnerMessage, type ModelChoice, type ProviderStatus, type Tier, type TierRow, type Tiers } from "../../core";
import { Card, SettingRow } from "../components/Card";
import { SelectButton } from "../components/Controls";
import { DropdownMenu } from "../components/Menu";
import { PROVIDER_ICONS } from "../work/provider-icons";
import { core, modelSettings } from "../app/core";

export function TiersCard({
  statuses,
  onChanged,
}: {
  statuses: readonly ProviderStatus[] | null;
  /** After a tier's model is saved. */
  onChanged?(): void;
}) {
  const [tiers, setTiers] = useState<Tiers | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void core.models.settings.tiers().then(setTiers, () => undefined);
  }, []);
  const choose = useCallback(
    async (tier: Tier, choice: ModelChoice | null) => {
      setError(null);
      try {
        await modelSettings.setTier(tier, choice);
        setTiers(await core.models.settings.tiers());
        onChanged?.();
      } catch (e) {
        setError(learnerMessage(e));
      }
    },
    [onChanged],
  );
  const { rows, nothingAnswers } = core.tierRows(statuses, tiers);
  return (
    <div>
      <Card
        sub
        title="By workload"
        help="Which model answers what. Fast and Deep use Standard’s unless you choose one."
      >
        {nothingAnswers && (
          <div role="status" data-testid="nothing-answers" className="px-4 py-3.5">
            <p className="text-body font-medium">Nothing answers yet</p>
            <p className="mt-1 text-small text-faint">
              Turn on a provider above, then choose a model for Standard below. Every other workload uses it unless you
              choose one.
            </p>
          </div>
        )}
        {rows.map((row) => (
          <SettingRow key={row.tier} title={row.label} help={row.hint} id={`tier-${row.tier}`}>
            <TierSelect row={row} onChoose={(choice) => void choose(row.tier, choice)} />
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

function TierSelect({ row, onChoose }: { row: TierRow; onChoose(choice: ModelChoice | null): void }) {
  const { label, menu, levels } = row;
  const choices = [menu.same, menu.kept, ...menu.providers.flatMap((p) => p.choices)];
  return (
    <div className="flex items-center gap-2">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <SelectButton aria-label={`${label} model`}>{row.summary}</SelectButton>
        </DropdownMenu.Trigger>
        {/* The menu hangs from the button's left edge and its submenu opens to the right of it. */}
        <DropdownMenu.Content align="start">
          <DropdownMenu.RadioGroup
            value={row.chosen}
            onValueChange={(key) => onChoose(choices.find((c) => c?.key === key)?.value ?? null)}
          >
            {menu.same && <DropdownMenu.RadioItem value={menu.same.key}>{menu.same.label}</DropdownMenu.RadioItem>}
            {menu.kept && (
              <DropdownMenu.RadioItem value={menu.kept.key}>
                {menu.kept.label}
                {menu.kept.unavailable && <span className="ml-2 text-tiny text-faint">(unavailable)</span>}
              </DropdownMenu.RadioItem>
            )}
            {(menu.same || menu.kept) && menu.providers.length > 0 && <DropdownMenu.Separator />}
            {menu.providers.length === 0 && !menu.kept && !menu.same && (
              <div className="px-2.5 py-1.5 text-body text-faint">Turn on a provider first.</div>
            )}
            {menu.providers.map((p) => {
              const Icon = PROVIDER_ICONS[p.id];
              return (
                <DropdownMenu.Sub key={p.id}>
                  <DropdownMenu.SubTrigger icon={<Icon className="size-3.5" />} hint={p.maker}>
                    {p.name}
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent>
                    {p.choices.map((c) => (
                      <DropdownMenu.RadioItem key={c.key} value={c.key}>
                        {c.label}
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
              );
            })}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      {levels.length > 0 && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <SelectButton short aria-label={`${label} thinking level`}>
              {row.level ?? "Level"}
            </SelectButton>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end">
            <DropdownMenu.RadioGroup
              value={row.level ?? ""}
              onValueChange={(key) => {
                const level = levels.find((l) => l.key === key);
                if (level) onChoose(level.value);
              }}
            >
              {levels.map((l) => (
                <DropdownMenu.RadioItem key={l.key} value={l.key}>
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

/**
 * "Which model does what": the three tiers, each a model of any provider that is on and available, as Settings' rows
 * (`tierRows`). Pure. Hides that a model offered at several thinking levels is one entry with levels, and that a saved
 * choice no provider offers any more stays visible, marked unavailable, so nothing changes unseen. The rule "a tier
 * with no model uses Standard's" is models.ts's.
 */
import type { ModelChoice, ModelInfo, ProviderId, ProviderStatus, Tier, Tiers } from "../port";
import { providerMaker, providerName } from "./providers";

export const TIER_INFO: readonly { readonly id: Tier; readonly label: string; readonly hint: string }[] = [
  { id: "fast", label: "Fast", hint: "Quick reads and short notes. A small model is enough." },
  { id: "standard", label: "Standard", hint: "Questions and grading. Everyday work." },
  { id: "deep", label: "Deep", hint: "Writing lessons and examples. Your most capable model." },
];

/** Tiers with no model chosen: a first start's, and what Settings shows until the tiers are read. */
export const NO_TIERS: Tiers = { fast: null, standard: null, deep: null };

export const SAME_AS_STANDARD = "Same as Standard";
/** What Standard's closed menu says with no model chosen. */
export const CHOOSE_A_MODEL = "Choose a model";

/** The level choosing a model picks, when its provider offers a level by this name. */
const USUAL_LEVEL = "High";

/**
 * One model in a provider's list. Choosing it picks `usual`; `levels`, lowest first, are empty for a model with none.
 */
interface ModelEntry {
  readonly label: string;
  readonly usual: ModelChoice;
  readonly levels: readonly { readonly choice: ModelChoice; readonly label: string }[];
}

interface TierMenu {
  /** Whether "Same as Standard" is offered (Fast and Deep). */
  readonly same: boolean;
  /** A saved choice no provider offers now, kept first; `unavailable` once the providers have answered. */
  readonly kept: { readonly choice: ModelChoice; readonly label: string; readonly unavailable: boolean } | null;
  /** Each provider that is on and available, with its models: two levels of menu, provider then model. */
  readonly providers: readonly {
    readonly id: ProviderId;
    readonly name: string;
    readonly maker: string | null;
    readonly entries: readonly ModelEntry[];
  }[];
}

const sameChoice = (a: ModelChoice | null, b: ModelChoice | null): boolean =>
  a === null || b === null ? a === b : a.provider === b.provider && a.model === b.model;

/** Whether `choice` is this model, at any of its levels. */
const isModel = (entry: ModelEntry, choice: ModelChoice | null): boolean =>
  choice !== null && (sameChoice(entry.usual, choice) || entry.levels.some((l) => sameChoice(l.choice, choice)));

/** The model `choice` names, as its provider lists it now; undefined if it does not. */
const offered = (statuses: readonly ProviderStatus[] | null, choice: ModelChoice): ModelInfo | undefined =>
  statuses?.find((s) => s.id === choice.provider)?.models.find((m) => m.id === choice.model);

/** A saved model as a person reads it: its name if its provider lists it, else its id with a capital. */
export const keptName = (statuses: readonly ProviderStatus[] | null, saved: ModelChoice): string =>
  offered(statuses, saved)?.name ?? saved.model.replace(/^./, (c) => c.toUpperCase());

/** A model as the activity pill names it: "Claude Sonnet", the provider then the model. */
export const shortModel = (statuses: readonly ProviderStatus[] | null, model: ModelChoice): string =>
  `${providerName(model.provider)} ${keptName(statuses, model)}`;

/** The menu for `tier`: `statuses` is what `providers()` answered (null before it has). */
export function tierMenu(statuses: readonly ProviderStatus[] | null, tiers: Tiers, tier: Tier): TierMenu {
  const providers = (statuses ?? [])
    .filter((s) => s.enabled && s.state === "available" && s.models.length > 0)
    .map((s) => {
      // A model's levels, listed lowest first by its provider, are one entry.
      const grouped = new Map<string, { label: string; models: ModelInfo[] }>();
      for (const model of s.models) {
        const key = model.thinking?.model ?? `\u0000${model.id}`;
        const group = grouped.get(key) ?? { label: model.thinking?.model ?? model.name, models: [] };
        group.models.push(model);
        grouped.set(key, group);
      }
      const entries = [...grouped.values()].map(({ label, models }): ModelEntry => {
        const choice = (m: ModelInfo): ModelChoice => ({ provider: s.id, model: m.id });
        const [only] = models;
        if (models.length === 1 && only && !only.thinking) return { label, usual: choice(only), levels: [] };
        const middle = models[Math.floor((models.length - 1) / 2)];
        const usual = models.find((m) => m.thinking?.level === USUAL_LEVEL) ?? middle;
        if (usual === undefined) throw new Error(`The group ${label} lists no model.`);
        return {
          label,
          usual: choice(usual),
          levels: models.map((m) => ({ choice: choice(m), label: m.thinking?.level ?? m.name })),
        };
      });
      return { id: s.id, name: providerName(s.id), maker: providerMaker(s.id), entries };
    });
  const saved = tiers[tier];
  const kept =
    saved && !providers.some((p) => p.entries.some((e) => isModel(e, saved)))
      ? {
          choice: saved,
          label: `${keptName(statuses, saved)} · ${providerName(saved.provider)}`,
          unavailable: statuses !== null,
        }
      : null;
  return { same: tier !== "standard", kept, providers };
}

/** What a tier's closed menu says: "Gemini 4 Neon · Antigravity", "Same as Standard", or "Choose a model". */
function tierSummary(statuses: readonly ProviderStatus[] | null, tiers: Tiers, tier: Tier): string {
  const saved = tiers[tier];
  if (!saved) return tier === "standard" ? CHOOSE_A_MODEL : SAME_AS_STANDARD;
  // The thinking level is the second select's to show, so the menu says only the model.
  return `${offered(statuses, saved)?.thinking?.model ?? keptName(statuses, saved)} · ${providerName(saved.provider)}`;
}

/** One choice in a tier's menu: a stable key, its words, and what choosing it saves (null: Same as Standard). */
interface TierChoice {
  readonly key: string;
  readonly label: string;
  readonly value: ModelChoice | null;
}

/** One tier's row in Settings › Model: its words, its menu and the thinking level select beside it. */
export interface TierRow {
  readonly tier: Tier;
  readonly label: string;
  readonly hint: string;
  /** What the closed menu says: "Gemini 4 Neon · Antigravity", "Same as Standard", or "Choose a model". */
  readonly summary: string;
  readonly menu: {
    /** Same as Standard, offered for Fast and Deep. */
    readonly same: TierChoice | null;
    /** A saved choice no provider offers now, kept first; `unavailable` once the providers have answered. */
    readonly kept: (TierChoice & { readonly unavailable: boolean }) | null;
    /** Each provider that is on and available, with its models; a model's levels are the level select's. */
    readonly providers: readonly {
      readonly id: ProviderId;
      readonly name: string;
      readonly maker: string | null;
      readonly choices: readonly TierChoice[];
    }[];
  };
  /** The key of the menu's choice now. */
  readonly chosen: string;
  /** The chosen model's thinking levels, lowest first, each keyed by its words; empty for a model with none. */
  readonly levels: readonly TierChoice[];
  /** The key of the level chosen now, or null. */
  readonly level: string | null;
}

const entryKey = (provider: ProviderId, label: string): string => `${provider}/${label}`;

/**
 * Settings' tiers, in order, and whether nothing answers yet: Standard has no model once the providers are known.
 * `tiers` is null until read, and reads as no model chosen.
 */
export function tierRows(
  statuses: readonly ProviderStatus[] | null,
  tiers: Tiers | null,
): { rows: TierRow[]; nothingAnswers: boolean } {
  const known = tiers ?? NO_TIERS;
  const rows = TIER_INFO.map(({ id, label, hint }): TierRow => {
    const menu = tierMenu(statuses, known, id);
    const current = known[id];
    const owner = menu.providers
      .flatMap((p) => p.entries.map((entry) => ({ provider: p.id, entry })))
      .find(({ entry }) => isModel(entry, current));
    const levels = (owner?.entry.levels ?? []).map((l) => ({ key: l.label, label: l.label, value: l.choice }));
    const providers = menu.providers.map((p) => ({
      id: p.id,
      name: p.name,
      maker: p.maker,
      choices: p.entries.map((e) => ({ key: entryKey(p.id, e.label), label: e.label, value: e.usual })),
    }));
    return {
      tier: id,
      label,
      hint,
      summary: tierSummary(statuses, known, id),
      menu: {
        same: menu.same ? { key: "same", label: SAME_AS_STANDARD, value: null } : null,
        kept: menu.kept && {
          key: "kept",
          label: menu.kept.label,
          value: menu.kept.choice,
          unavailable: menu.kept.unavailable,
        },
        providers,
      },
      chosen: current === null ? "same" : owner ? entryKey(owner.provider, owner.entry.label) : "kept",
      levels,
      level: levels.find((l) => sameChoice(l.value, current))?.key ?? null,
    };
  });
  return { rows, nothingAnswers: known.standard === null && statuses !== null };
}

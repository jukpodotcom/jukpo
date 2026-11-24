/**
 * Each provider's icon, the one table every place that names a provider draws from
 * (Settings' providers and tiers, the usage panel), so a provider looks the same wherever it shows.
 */
import { Orbit, Plug, Sparkles, SquareTerminal } from "lucide-react";
import type { ProviderId } from "../../core";

export const PROVIDER_ICONS: Record<ProviderId, typeof Plug> = { antigravity: Orbit, claude: Sparkles, codex: SquareTerminal, openai: Plug };

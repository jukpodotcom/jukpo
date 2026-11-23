/** Settings: a page with a rail (Appearance, Model, Storage, About) and the chosen section. */
import { HardDrive, Info, Palette, Sparkles } from "lucide-react";
import { cx } from "../components/cx";
import { About } from "./About";
import { Appearance } from "./Appearance";
import { ProvidersCard } from "./ProvidersCard";
import { Storage } from "./Storage";
import { TiersCard } from "./Tiers";
import { useProviders } from "./useProviders";

import type { SettingsSection } from "../../core";
import { useSnapshot, useWorkspace } from "../workspace";

const SECTIONS = [
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "model", label: "Model", icon: Sparkles },
  { id: "storage", label: "Storage", icon: HardDrive },
  { id: "about", label: "About", icon: Info },
] as const;

export function Settings() {
  const section: SettingsSection = useSnapshot().settingsSection;
  const setSection = useWorkspace().setSettingsSection;
  return (
    <div className="flex h-full">
      <nav aria-label="Settings sections" className="w-48 shrink-0 border-r border-line p-3">
        <h1 className="px-2 pb-3 pt-1 text-lg font-semibold">Settings</h1>
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" onClick={() => setSection(id)} aria-current={section === id ? "page" : undefined} className={cx("flex h-8 w-full items-center gap-2 rounded-row px-2 text-sm", section === id ? "bg-selected" : "hover:bg-hover")}>
            <Icon className="size-4 text-faint" />
            {label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div data-testid="settings-content" className="mx-auto w-full max-w-[var(--content-width)] px-8 py-8">
          {section === "appearance" && <Appearance />}
          {section === "model" && <ModelSection />}
          {section === "storage" && <Storage />}
          {section === "about" && <About />}
        </div>
      </div>
    </div>
  );
}

/** Both cards read the same providers, so a switch turned in one is seen by the other. */
function ModelSection() {
  const providers = useProviders();
  return (
    <>
      <ProvidersCard providers={providers} />
      <TiersCard statuses={providers.statuses} />
    </>
  );
}

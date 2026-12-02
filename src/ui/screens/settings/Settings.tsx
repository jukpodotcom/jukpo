/**
 * The screens/settings/ folder is Settings: the page (this module) and one
 * module per card (Appearance, Tiers, Tasks and TaskEditor, ProvidersCard,
 * Thinking, Work, Usage, Storage, About). Every value is the core's or the
 * device's; a card shows it and asks for a change.
 *
 * Settings: a title bar with a "Search settings" field, a rail on the left
 * (Appearance, Model, Storage, About: a dot on a hairline, filled for the
 * current one) and the chosen group's cards to its right, the group's title and
 * help outside each card. Typing in the field shows every group's matching
 * rows instead, and a card with none is gone.
 */
import { useState } from "react";
import { Frame } from "../../components/Page";
import { Group, SettingsQuery } from "../../components/Card";
import { cx } from "../../components/cx";
import { TextInput } from "../../components/Controls";
import { About } from "./About";
import { Appearance } from "./Appearance";
import { ProvidersCard } from "./ProvidersCard";
import { Storage } from "./Storage";
import { TasksCard } from "./Tasks";
import { ThinkingCard } from "./Thinking";
import { TiersCard } from "./Tiers";
import { UsageCard } from "./Usage";
import { WorkCard } from "./Work";
import { useProviders } from "./useProviders";

import type { SettingsSection } from "../../../core";
import { useSnapshot, useWorkspace } from "../../app/workspace";

const SECTIONS = [
  { id: "appearance", label: "Appearance" },
  { id: "model", label: "Model" },
  { id: "storage", label: "Storage" },
  { id: "about", label: "About" },
] as const;

export function Settings() {
  const section: SettingsSection = useSnapshot().settingsSection;
  const setSection = useWorkspace().navigation.setSettingsSection;
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const show = (id: SettingsSection) => searching || section === id;
  return (
    <Frame
      title="Settings"
      actions={
        <TextInput
          aria-label="Search settings"
          placeholder="Search settings"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-[280px]"
        />
      }
    >
      {/* While searching, a group none of whose cards matched is dimmed in the rail: the cards decide
         whether they match, so the page is asked. */}
      <div
        data-searching={searching || undefined}
        className={cx(
          "flex min-h-0 flex-1",
          "[&[data-searching]:not(:has([data-group=appearance]_section))_[data-rail=appearance]]:opacity-40",
          "[&[data-searching]:not(:has([data-group=model]_section))_[data-rail=model]]:opacity-40",
          "[&[data-searching]:not(:has([data-group=storage]_section))_[data-rail=storage]]:opacity-40",
          "[&[data-searching]:not(:has([data-group=about]_section))_[data-rail=about]]:opacity-40",
        )}
      >
        <nav aria-label="Settings sections" className="w-[200px] shrink-0 pl-5 pt-7">
          {SECTIONS.map(({ id, label }, i) => {
            const current = !searching && section === id;
            return (
              <button
                key={id}
                type="button"
                data-rail={id}
                onClick={() => (setQuery(""), setSection(id))}
                aria-current={current ? "page" : undefined}
                className={cx(
                  "group flex h-[34px] w-full items-stretch rounded-control text-left",
                  !current && "hover:bg-hover",
                )}
              >
                <span className="relative flex w-4 shrink-0 items-center justify-center">
                  {i > 0 && <span aria-hidden className="absolute left-1/2 top-0 h-1/2 w-px bg-line" />}
                  {i < SECTIONS.length - 1 && (
                    <span aria-hidden className="absolute bottom-0 left-1/2 h-1/2 w-px bg-line" />
                  )}
                  <span
                    aria-hidden
                    className={cx(
                      "relative size-2 rounded-full border",
                      current ? "border-ink bg-ink" : "border-soft bg-page",
                    )}
                  />
                </span>
                <span
                  className={cx(
                    "flex items-center pl-2.5 text-small",
                    current ? "font-semibold text-ink" : "text-faint group-hover:text-ink",
                  )}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto">
          <SettingsQuery.Provider value={query}>
            <div
              data-testid="settings-content"
              className={cx(
                "flex w-full max-w-[var(--content-width)] flex-col gap-7 pb-14 pl-3",
                "pr-8 pt-7 [&:not(:has(section))_.nomatch]:block",
              )}
            >
              {show("appearance") && (
                <div data-group="appearance">
                  <Appearance />
                </div>
              )}
              {show("model") && (
                <div data-group="model">
                  <ModelSection />
                </div>
              )}
              {show("storage") && (
                <div data-group="storage">
                  <Storage />
                </div>
              )}
              {show("about") && (
                <div data-group="about">
                  <About />
                </div>
              )}
              {searching && <NoMatch query={query} />}
            </div>
          </SettingsQuery.Provider>
        </div>
      </div>
    </Frame>
  );
}

/**
 * Shown only when the field has text and no card is on the page (the cards remove themselves; the page shows this when
 * no card is left).
 */
function NoMatch({ query }: { query: string }) {
  return (
    <div className="nomatch hidden pt-16 text-center">
      <p className="text-title font-semibold">No setting matches</p>
      <p className="mt-1 text-small text-faint">Nothing in Settings matches “{query.trim()}”.</p>
    </div>
  );
}

/**
 * The cards read the same providers, so a switch turned in one is seen by the others; a tier changed is seen by the
 * task list.
 */
function ModelSection() {
  const providers = useProviders();
  const [tiersChanged, setTiersChanged] = useState(0);
  return (
    <Group title="Model" help="Where replies come from, and which model answers what.">
      <ProvidersCard providers={providers} />
      <UsageCard />
      <WorkCard />
      <TiersCard statuses={providers.statuses} onChanged={() => setTiersChanged((n) => n + 1)} />
      <ThinkingCard />
      <TasksCard statuses={providers.statuses} version={tiersChanged} />
    </Group>
  );
}

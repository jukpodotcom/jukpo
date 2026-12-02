/**
 * The screens/spaces/ folder is the pages about Spaces: Home (this module) with
 * its full graph (HomeGraph), a Space's page (SpacePage, AreasList), History,
 * one Space's or every Space's (HistoryPage), the New space page (NewSpacePage,
 * ConnectModel) and graph/, the picture both draw, with the activity grid.
 *
 * Home: a greeting and the date, the graph banner (every Space as a cluster,
 * with the bridges between them), one card of Space rows (the Spaces worked in
 * most recently first, each with its next idea and its counts), and 52 weeks of
 * activity, whose days open History at that day. A fresh record has none of
 * these and says how to begin. The banner opens the full graph (`HomeGraph.tsx`).
 */
import { cx } from "../../components/cx";
import { ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { activityWords, historyRoute, ideaIn, plural, spaceCounts } from "../../../core";
import { isIdOf } from "../../ids";
import { Button } from "../../components/Button";
import { Panel } from "../../components/Card";
import { EmptyState } from "../../components/Marks";
import { Eyebrow, Page } from "../../components/Page";
import { ActivityGrid } from "./graph/Activity";
import { Banner } from "./graph/Banner";
import { GraphCanvas } from "./graph/GraphCanvas";
import { nextOf } from "../../components/Standing";
import { SpaceTile } from "../../style/SpaceTile";
import { cardsLeft, HISTORY, WORDS } from "../../app/words";
import { useSnapshot, useWorkspace } from "../../app/workspace";
import { useHome } from "../../app/useRead";
import { FullGraph, useHomeGraph } from "./HomeGraph";

const SHOWN = 6;

/** "Good morning", "Good afternoon" or "Good evening", by the hour on this computer's clock. */
export const greeting = (hour: number) => (hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");

/** "Sunday 22 November". */
export const dateLine = (d: Date) => {
  const weekday = d.toLocaleDateString("en-GB", { weekday: "long" });
  const month = d.toLocaleDateString("en-GB", { month: "long" });
  return `${weekday} ${d.getDate()} ${month}`;
};

export function Home() {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const home = useHome();
  const failed = snap.status === "failed";
  const empty = snap.status === "ready" && snap.spaces.length === 0;
  const now = new Date();
  const [expanded, setExpanded] = useState(false);

  // The graph at full size is the whole window: a breadcrumb, the graph, the legend; "Home" goes back.
  if (expanded && home) return <FullGraph home={home} onBack={() => setExpanded(false)} />;

  return (
    <Page title="Home" gap="gap-10">
      {snap.moveNotice && (
        <div
          role="status"
          data-testid="move-notice"
          className="flex items-start gap-3 rounded-panel border border-line bg-card p-3 text-body shadow-card"
        >
          <p className="flex-1 text-soft">{snap.moveNotice}</p>
          <button
            type="button"
            className="text-sage-ink underline-offset-2 hover:underline"
            onClick={() => {
              ws.dismissMoveNotice();
              ws.navigation.setSettingsSection("storage");
              ws.navigation.go({ page: "settings" });
            }}
          >
            Open Storage
          </button>
          <button type="button" className="text-faint hover:text-ink" onClick={() => ws.dismissMoveNotice()}>
            Dismiss
          </button>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <p className="text-display font-semibold">{greeting(now.getHours())}</p>
        <p className="text-body text-faint">{dateLine(now)}</p>
      </div>
      {failed && (
        <p className="text-body text-soft">
          The record could not be opened. Choose another folder in Settings, or fix this one and start again.
        </p>
      )}
      {empty && (
        <EmptyState
          heading="Make your first space"
          hint={
            "A space is one thing you want to learn. Say what it is and Jukpo drafts its areas, which " +
            "you can change."
          }
          height={280}
          testId="home-empty"
        >
          <Button variant="primary" onClick={() => ws.work.openNewSpace()}>
            {WORDS.newSpace}
          </Button>
        </EmptyState>
      )}
      {!failed && !empty && home && <Content home={home} onExpand={() => setExpanded(true)} />}
    </Page>
  );
}

function Content({ home, onExpand }: { home: NonNullable<ReturnType<typeof useHome>>; onExpand(): void }) {
  const ws = useWorkspace();
  // Read through the subscription, so a folder renamed or a Space moved redraws its row whatever redraws (or does not
  // redraw) this component's parent.
  const { folders } = useSnapshot().sidebar;
  const [all, setAll] = useState(false);
  const rows = all ? home.spaces : home.spaces.slice(0, SHOWN);

  const graph = useHomeGraph(home);
  const answers = home.activity.reduce((n, c) => n + c.answers, 0);
  const changes = home.activity.reduce((n, c) => n + c.changes, 0);
  const days = `${home.activity.length} ${home.activity.length === 1 ? "day" : "days"}`;

  return (
    <>
      <Banner height={240} expandLabel="Expand the graph" onExpand={onExpand}>
        <GraphCanvas
          graph={graph}
          aspect={2.6}
          mode={{
            kind: "groups",
            choose: (space) => {
              if (isIdOf("s", space)) ws.navigation.go({ page: "space", space });
            },
          }}
        />
      </Banner>

      {(() => {
        const going = home.spaces.flatMap(({ entry, state, learning }) =>
          learning.inProgress.flatMap((id) => {
            const idea = ideaIn(state, id);
            const lesson = learning.ideas.get(id)?.lesson;
            return idea && lesson ? [{ space: entry.id, spaceTitle: entry.title, idea, lesson }] : [];
          }),
        );
        if (going.length === 0) return null;
        return (
          <section aria-label="Continue" data-testid="home-continue" className="flex flex-col gap-2.5">
            <Eyebrow>Continue</Eyebrow>
            <Panel>
              {going.map((g) => (
                <button
                  key={g.idea.id}
                  type="button"
                  onClick={() => ws.navigation.go({ page: "idea", space: g.space, idea: g.idea.id })}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-hover"
                >
                  <span className="min-w-0 flex-1 truncate text-body">
                    {g.idea.title}
                    <span className="ml-2 text-small text-faint">{g.spaceTitle}</span>
                  </span>
                  <span className="shrink-0 text-tiny text-faint">{cardsLeft(g.lesson)}</span>
                </button>
              ))}
            </Panel>
          </section>
        );
      })()}

      <section aria-label="Spaces" className="flex flex-col gap-2.5">
        <Eyebrow
          action={
            <Button variant="quiet" onClick={() => ws.work.openNewSpace()}>
              <Plus className="size-3" /> {WORDS.newSpace}
            </Button>
          }
        >
          Spaces
        </Eyebrow>
        <Panel>
          {rows.map(({ entry, state, learning }) => {
            const counts = spaceCounts(state);
            const next = nextOf(state, learning);
            const folder = folders.folders.find((f) => f.id === folders.of[entry.id])?.title ?? null;
            return (
              <button
                key={entry.id}
                type="button"
                data-recent={entry.title}
                onClick={() => ws.navigation.go({ page: "space", space: entry.id })}
                className="flex w-full items-center gap-3.5 px-4 py-[13px] text-left hover:bg-hover"
              >
                <SpaceTile space={entry} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-title font-semibold">{entry.title}</span>
                  {next && (
                    <span className="block truncate text-small text-faint">
                      Next <span className="ml-1 text-soft">{next.idea.title}</span>
                    </span>
                  )}
                </span>
                {folder && <span className="shrink-0 text-tiny text-faint">{folder}</span>}
                <span className="shrink-0 text-tiny text-faint">
                  {counts.opened} of {plural(counts.areas, "area")} · {plural(counts.ideas, "idea")}
                </span>
                <ChevronRight className="size-3.5 shrink-0 text-faint" />
              </button>
            );
          })}
          {home.spaces.length > SHOWN && (
            <button
              type="button"
              onClick={() => setAll(!all)}
              className={cx(
                "flex h-9.5 w-full items-center justify-center text-small text-faint",
                "hover:bg-hover hover:text-ink",
              )}
            >
              {all ? "Show fewer" : `Show all ${home.spaces.length} spaces`}
            </button>
          )}
        </Panel>
      </section>

      <section aria-label="Activity" className="flex flex-col gap-2.5">
        <Eyebrow
          action={
            <Button variant="quiet" onClick={() => ws.navigation.go(historyRoute(null))}>
              {HISTORY.showAll}
            </Button>
          }
        >
          Activity · all spaces
        </Eyebrow>
        <ActivityGrid
          days={home.activity}
          today={home.today}
          label={`${activityWords({ answers, changes })} on ${days}: pick a day to see it in History`}
          onPick={(day) => ws.navigation.go(historyRoute(null, day))}
        />
      </section>
    </>
  );
}

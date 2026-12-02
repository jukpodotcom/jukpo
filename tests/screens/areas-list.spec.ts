/**
 * A big Space's areas list, both themes, into test-results/screens/areas-<nn>-<name>-<graphite|paper>.png: eleven areas
 * (eight opened, forty-four ideas, three not opened), each with what it covers and each idea with its line, some ideas
 * held, some being learned, two with a note. The page as it opens (the Next idea's area unfolded), every opened area
 * unfolded, an area being drafted beside the others, the keyboard's focus on an idea row, and the narrow window.
 * Against the fake model and a seeded record; like the other screens it asserts only that each state was reached.
 */
import { rm } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import type { IdeaId } from "../../src/core";
import { fakeSpacesModel } from "../support/fakes";
import { launch } from "../support/launch";
import { seed } from "../support/seed";
import { scratchDir } from "../support/scratch";
import { THEMES, scaled } from "../support/screens";

const SPACE = "Distributed systems";

/** Each area: what it covers, then its ideas with their lines (none: not opened). */
const AREAS: [string, string, [string, string][]][] = [
  [
    "Replication",
    "Keep copies of the data in step across machines.",
    [
      ["Leader and followers", "Explain how one leader orders every write."],
      ["Replication lag", "Say what a reader sees while followers catch up."],
      ["Read your own writes", "Make sure a user sees what they just wrote."],
      ["Multi-leader replication", "Weigh writes in two places against conflicts."],
      ["Quorum reads and writes", "Choose r and w so reads see the latest write."],
      ["Anti-entropy", "Repair replicas that drifted apart in the background."],
    ],
  ],
  [
    "Partitioning",
    "Split a large dataset so no machine holds it all.",
    [
      ["Partitioning by key range", "Keep keys sorted so range scans stay cheap."],
      ["Partitioning by hash", "Spread keys evenly at the cost of range scans."],
      ["Consistent hashing", "Move few keys when a node joins or leaves."],
      ["Hot spots", "Spot and spread a key that takes most of the load."],
      ["Rebalancing", "Move partitions without stopping the cluster."],
    ],
  ],
  [
    "Consensus",
    "Get machines to agree on one value despite failures.",
    [
      ["Leader election", "Pick one leader so writes have one order."],
      ["Split brain", "Explain how two leaders can corrupt data."],
      ["The Raft log", "Follow how Raft commits an entry to a majority."],
      ["Terms and votes", "Say why a stale leader steps down."],
      ["Membership changes", "Add a node without losing a majority."],
      ["Linearizable reads", "Read from a leader that is still the leader."],
    ],
  ],
  [
    "Transactions",
    "Group writes so they all happen or none do.",
    [
      ["Atomic commit", "Say what all-or-nothing means across machines."],
      ["Two-phase commit", "Walk the prepare and commit rounds."],
      ["Isolation levels", "Name the anomalies each level allows."],
      ["Snapshot isolation", "Read a consistent snapshot while others write."],
      ["Write skew", "Spot two valid writes that break a rule together."],
    ],
  ],
  [
    "Consistency models",
    "Know what a reader may see, and when.",
    [
      ["Linearizability", "Behave as if there were one copy of the data."],
      ["Causal consistency", "Keep cause before effect for every reader."],
      ["Eventual consistency", "Say what converges, and what it does not promise."],
      ["The CAP theorem", "State what a partition forces you to give up."],
      ["Session guarantees", "Give one user a consistent view of their own work."],
    ],
  ],
  [
    "Clocks and ordering",
    "Order events when clocks cannot be trusted.",
    [
      ["Clock skew", "Explain why two machines disagree on the time."],
      ["Lamport clocks", "Order events with counters instead of time."],
      ["Vector clocks", "Tell concurrent writes from ordered ones."],
      ["Hybrid logical clocks", "Combine wall time with a counter."],
      ["Fencing tokens", "Stop a paused process from writing late."],
      ["Total order broadcast", "Deliver messages to everyone in one order."],
    ],
  ],
  [
    "Storage engines",
    "Know how a database lays data out on disk.",
    [
      ["Write-ahead log", "Survive a crash by writing intent first."],
      ["LSM trees", "Turn random writes into sequential ones."],
      ["B-trees", "Update pages in place with a balanced tree."],
      ["Compaction", "Merge segments and drop overwritten values."],
      ["Bloom filters", "Skip a segment that cannot hold a key."],
      ["Column storage", "Read only the columns a query needs."],
    ],
  ],
  [
    "Messaging",
    "Move work between services without losing it.",
    [
      ["Message queues", "Hand work to a consumer that may be slow."],
      ["Log-based brokers", "Replay a stream from any offset."],
      ["Exactly-once processing", "Say what it really means, and what it costs."],
      ["Idempotent consumers", "Make a repeated message harmless."],
      ["Backpressure", "Slow producers down before queues overflow."],
    ],
  ],
  ["Caching", "Serve hot reads fast without serving stale data.", []],
  ["Rate limiting", "Protect a service from more requests than it can take.", []],
  ["Observability", "See what a running system is doing, and why.", []],
];

/** The window in Graphite then in Paper, with the state on screen kept as it is. */
async function both(win: Page, name: string, keepFocus = false) {
  for (const [scheme, theme] of THEMES) {
    await win.emulateMedia({ colorScheme: scheme });
    if (!keepFocus) await win.mouse.move(1400, 880);
    // The theme's colours ease in: wait them out.
    await win.waitForTimeout(400);
    await win.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    await win.screenshot({ path: `test-results/screens/areas-${name}-${theme}.png` });
  }
}

/** Scrolls the page's body: the first element in the page that scrolls up and down. */
const scroll = (win: Page, to: number) =>
  win.evaluate((y) => {
    const el = [...document.querySelectorAll("main *")].find((e) => getComputedStyle(e).overflowY === "auto");
    if (el) el.scrollTop = y;
  }, to);
const area = (win: Page, title: string) => win.locator(`[data-area]:has(h3:text-is("${title}"))`);

test("a big Space's areas list", async () => {
  test.setTimeout(180_000);
  const scratch = await scratchDir("jukpo-screens-areas-");
  const model = await fakeSpacesModel(scratch, 40);
  const { app, close } = await launch({
    env: model.env,
    before: async (h) => {
      await model.choose(h);
      await seed(h, async (s) => {
        s.clock.now = Date.parse("2026-10-05T09:00:00Z");
        const id = await s.record.createSpace({ title: SPACE });
        const space = s.record.space(id);
        for (const [title, covers, ideas] of AREAS) {
          const a = await space.outline.addArea({ title, afterThis: covers });
          for (const [idea, line] of ideas) {
            const i = await space.outline.addIdea(a, { title: idea, kind: "concept", afterThis: line });
            await space.outline.addKeyPoint(i, `${idea} in a sentence`);
          }
        }
        const state = await space.state();
        const ideaOf = (t: string) => state.areas.flatMap((x) => x.ideas).find((i) => i.title === t)!.id as IdeaId;
        // How the learner stands: Replication well under way, a start on three others.
        for (const t of ["Leader and followers", "Replication lag", "Partitioning by key range", "Leader election"])
          await space.outline.set(ideaOf(t), { opened: true, mastered: true });
        for (const t of [
          "Read your own writes",
          "Quorum reads and writes",
          "Partitioning by hash",
          "Split brain",
          "Write-ahead log",
        ])
          await space.outline.set(ideaOf(t), { opened: true });
        for (const t of ["Leader and followers", "Replication lag"]) {
          const note = await space.notes.start({ idea: ideaOf(t) });
          await space.notes.write({ idea: ideaOf(t) }, `# ${t}\n\nMy words.`, note);
        }
      });
    },
  });
  try {
    const win = await app.firstWindow();
    await scaled(app, win);
    await win.locator(`aside [data-space="${SPACE}"] button`).first().click();
    await expect(win.getByTestId("space-title")).toHaveText(SPACE);
    await expect(win.locator("[data-area]")).toHaveCount(AREAS.length);
    // The big picture is written as the page opens: wait until the pill is quiet again, so it is not in the pictures.
    await expect(win.getByTestId("big-picture-link")).toBeVisible({ timeout: 15_000 });
    await expect(win.getByTestId("activity-pill")).toHaveText("Nothing running", { timeout: 15_000 });
    await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scroll(win, 0);
    await both(win, "01-as-opened");
    await win
      .locator("[data-area]")
      .first()
      .evaluate((el) => el.closest("ol")!.scrollIntoView({ block: "start" }));
    await both(win, "02-list-top");
    await scroll(win, 100_000);
    await both(win, "03-list-end");

    // Every opened area unfolded.
    for (const [title, , ideas] of AREAS) {
      if (ideas.length === 0) continue;
      const fold = win.getByRole("button", { name: `Show the ideas of ${title}` });
      if (await fold.count()) await fold.click();
      await expect(win.getByRole("button", { name: `Hide the ideas of ${title}` })).toBeVisible();
    }
    await win
      .locator("[data-area]")
      .first()
      .evaluate((el) => el.closest("ol")!.scrollIntoView({ block: "start" }));
    await both(win, "04-all-unfolded");

    // An area being drafted, with the others around it (its folded neighbours above).
    for (const t of [
      "Consensus",
      "Transactions",
      "Consistency models",
      "Clocks and ordering",
      "Storage engines",
      "Messaging",
    ])
      await win.getByRole("button", { name: `Hide the ideas of ${t}` }).click();
    const config = await model.claude.config();
    await model.claude.configure({
      ...config,
      replies: [
        {
          when: 'Area to open: "Rate limiting"',
          reply: [
            '{"ideas":[{"title":"Token ' +
              'bucket","kind":"concept","afterThis":"Allow bursts ' +
              'up to a limit.","keyPoints":["Tokens ' +
              'refill"]},{"title":"Sliding ' +
              'window","kind":"concept","afterThis":"Count ' +
              'requests in the last minute.","keyPoints":[',
          ],
          pieceDelayMs: 20,
          hang: true,
        },
        ...(config.replies ?? []),
      ],
    });
    await win.getByRole("button", { name: "Open area Rate limiting" }).click();
    await expect(area(win, "Rate limiting").locator("[data-arriving-idea]")).toHaveCount(2);
    await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await area(win, "Rate limiting").evaluate((el) => el.scrollIntoView({ block: "end" }));
    await both(win, "05-drafting");
    await area(win, "Rate limiting").getByRole("button", { name: "Stop drafting Rate limiting" }).click();

    // The keyboard on an idea row: its quiet actions show.
    await area(win, "Replication").locator("[data-idea-chip]").nth(2).focus();
    await win.keyboard.press("Shift+Tab");
    await win.keyboard.press("Tab");
    await area(win, "Replication").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await both(win, "06-idea-focused", true);

    // The narrow window.
    await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scaled(app, win, 1000, 700);
    await area(win, "Replication").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await both(win, "07-narrow");
  } finally {
    await close();
    await rm(scratch, { recursive: true, force: true });
  }
});

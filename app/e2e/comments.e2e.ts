import { rm } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import { launchApp, type LaunchedApp } from "./launch";
import { createSpace, joinWithInvite, openPage, setUpServerAdmin, share, type Member } from "./members";
import { comment, dragSelect } from "./page-comments";
import { test, type RunningServer } from "./real-server";

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "owner-pass-123" };
const sam: Member = { username: "sam", displayName: "Sam Rivera", password: "editor-pass-123" };
const rae: Member = { username: "rae", displayName: "Rae Okafor", password: "reader-pass-123" };

const planLines = [
  "Shared plan for the week.",
  "Ship the comments feature by Friday.",
  "Review the design with the whole team.",
];

/** Ada owning the Space "Studio" with the Page "Plan", shared with each of `others` in their role. */
async function studio(
  server: RunningServer,
  apps: LaunchedApp[],
  others: readonly { member: Member; role: "editor" | "reader" }[],
): Promise<Page[]> {
  const admin = await setUpServerAdmin(server);
  const devices = await Promise.all([ada, ...others.map((other) => other.member)].map(() => launchApp()));
  apps.push(...devices);
  const [owner, ...rest] = devices.map((device) => device.page);
  if (owner === undefined) throw new Error("No Owner Device.");
  await joinWithInvite(owner, await admin.invite(), ada);
  for (const [index, other] of others.entries()) {
    const page = rest[index];
    if (page === undefined) throw new Error("A Member has no Device.");
    await joinWithInvite(page, await admin.invite(), other.member);
  }
  await createSpace(owner, "Studio");
  await writePlan(owner);
  for (const other of others) await share(owner, other.member.username, other.role);
  for (const page of rest) await openPage(page, "Studio", "Plan");
  return [owner, ...rest];
}

async function writePlan(page: Page): Promise<void> {
  const sidebar = page.getByRole("navigation", { name: "Space sidebar" });
  await sidebar.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New page" }).click();
  await page.getByLabel("Page title").fill("Plan");
  await page.getByLabel("Page title").press("Enter");
  await page.keyboard.type(planLines.join("\n"));
  await expect(page.getByLabel("Page body")).toContainText(planLines[2] ?? "");
}

type Drawn = { thread: string; words: string; className: string };

/** Each thread drawn in `scope`'s Page body, its words joined across the pieces that overlapping spans cut it into. */
function drawn(scope: Page | Locator): Promise<Drawn[]> {
  return scope.getByLabel("Page body").evaluate((body) => {
    const threads = new Map<string, Drawn>();
    for (const piece of body.querySelectorAll("[data-comment-thread]")) {
      const thread = piece.getAttribute("data-comment-thread") ?? "";
      const words = `${threads.get(thread)?.words ?? ""}${piece.textContent}`;
      threads.set(thread, { thread, words, className: piece.className });
    }
    return [...threads.values()];
  });
}

/** How the span on `words` is drawn now: its classes, sorted, or undefined while none is drawn on exactly them. */
async function drawnOn(scope: Page | Locator, words: string): Promise<string[] | undefined> {
  return (await drawn(scope))
    .find((each) => each.words === words)
    ?.className.split(" ")
    .filter((name) => name !== "")
    .toSorted();
}

const plain = ["comment-highlight"];
const active = ["active", "comment-highlight"];
const resolvedActive = ["active", "comment-highlight", "resolved"];

/** Clicks the start of the span drawn on `words`. */
async function clickSpan(scope: Page | Locator, words: string): Promise<void> {
  await expect.poll(() => drawnOn(scope, words)).toBeDefined();
  const thread = (await drawn(scope)).find((each) => each.words === words)?.thread ?? "";
  await scope
    .getByLabel("Page body")
    .locator(`[data-comment-thread="${thread}"]`)
    .first()
    .click({ position: { x: 4, y: 6 } });
}

const thread = (scope: Page | Locator) => scope.getByRole("dialog", { name: "Comment thread" });
const panel = (scope: Page | Locator) => scope.getByRole("complementary", { name: "Comments" });
/** The panel card for the thread on `text`: its commented words, which name it, or words in its comments. */
const card = (scope: Page | Locator, text: string) =>
  panel(scope)
    .getByRole("article", { name: text })
    .or(panel(scope).getByRole("article").filter({ hasText: text }));

async function closeAll(apps: readonly LaunchedApp[]): Promise<void> {
  await Promise.all(apps.map((app) => app.close()));
}

test.describe("Desktop inline Page comments", () => {
  test.describe.configure({ timeout: 300_000 });

  test("an Owner, an Editor, and a Reader comment, reply, and resolve on one Page live", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    try {
      const [owner, editor, reader] = await studio(server, apps, [
        { member: sam, role: "editor" },
        { member: rae, role: "reader" },
      ]);
      if (owner === undefined || editor === undefined || reader === undefined) throw new Error("Missing Device.");
      await openPage(owner, "Studio", "Plan");

      // A Reader's selection toolbar shows only Comment (no formatting actions) and commenting never changes the body.
      const readerBody = reader.getByLabel("Page body");
      await expect(readerBody).toHaveAttribute("contenteditable", "false");
      await expect(reader.getByRole("navigation", { name: "Page path" })).toContainText("Read-only");
      const bodyBefore = await readerBody.innerText();
      await dragSelect(reader, "comments feature");
      const readerBubble = reader.getByRole("toolbar", { name: "Selection" });
      await expect(readerBubble).toBeVisible();
      await expect(readerBubble.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
      await expect(readerBubble.getByRole("button", { name: "Bold" })).toHaveCount(0);
      await expect(readerBubble.getByRole("button", { name: "Turn into" })).toHaveCount(0);
      await expect(readerBubble.getByRole("button", { name: "Link" })).toHaveCount(0);
      await readerBubble.getByRole("button", { name: "Comment", exact: true }).click();
      const readerDraft = reader.getByRole("dialog", { name: "New comment" });
      await expect(readerDraft.getByRole("textbox", { name: "Comment" })).toBeFocused();
      await readerDraft.getByRole("textbox", { name: "Comment" }).fill("Can we include Mobile?");
      await readerDraft.getByRole("textbox", { name: "Comment" }).press("ControlOrMeta+Enter");
      await expect(readerDraft).toBeHidden();
      await expect(thread(reader)).toContainText("Can we include Mobile?");
      await expect(reader.getByRole("toolbar", { name: "Formatting" })).toBeHidden();
      await expect(readerBody).toHaveAttribute("contenteditable", "false");
      expect(await readerBody.innerText()).toBe(bodyBefore);
      await expect.poll(() => drawnOn(reader, "comments feature")).toEqual(active);

      // The Owner sees it live, counted on the path, and replies from the highlight's popover.
      await expect(owner.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
      expect(await owner.getByLabel("Page body").innerText()).toBe(bodyBefore);
      await clickSpan(owner, "comments feature");
      await expect(thread(owner)).toContainText("Rae Okafor");
      await expect(thread(owner)).toContainText("Can we include Mobile?");
      await thread(owner).getByRole("textbox", { name: "Reply" }).fill("Yes, next sprint.");
      await thread(owner).getByRole("button", { name: "Reply", exact: true }).click();
      await expect(thread(owner)).toContainText("Yes, next sprint.");
      await owner.keyboard.press("Escape");
      await expect(thread(owner)).toBeHidden();

      // The Reader sees the reply live in the thread still open before them.
      await expect(thread(reader)).toContainText("Yes, next sprint.");
      await expect(thread(reader)).toContainText("Ada Lovelace");
      await reader.keyboard.press("Escape");

      // The Owner comments too; the Reader may reply to it but not resolve it.
      await comment(owner, "the design", "Let's book a slot.");
      await owner.keyboard.press("Escape");
      await clickSpan(reader, "the design");
      await expect(thread(reader)).toContainText("Let's book a slot.");
      await expect(thread(reader).getByRole("button", { name: "Resolve" })).toHaveCount(0);
      await expect(thread(reader).getByRole("textbox", { name: "Reply" })).toBeVisible();
      await reader.keyboard.press("Escape");

      // The Reader resolves a thread of their own, and it leaves every Device's Page.
      await comment(reader, "by Friday", "Friday is tight.");
      await thread(reader).getByRole("button", { name: "Resolve" }).click();
      await expect(thread(reader).getByRole("button", { name: "Reopen" })).toBeVisible();
      await expect.poll(() => drawnOn(reader, "by Friday")).toEqual(resolvedActive);
      await reader.keyboard.press("Escape");
      await expect.poll(() => drawnOn(reader, "by Friday")).toBeUndefined();
      await expect(owner.getByRole("button", { name: "Comments (2 open)" })).toBeVisible();

      // The Editor resolves and reopens the Owner's thread from the Comments panel.
      await editor.getByRole("button", { name: "Comments (2 open)" }).click();
      await expect(panel(editor).getByRole("tab", { name: "Open (2)" })).toHaveAttribute("aria-selected", "true");
      await expect(panel(editor).getByRole("tab", { name: "Resolved (1)" })).toBeVisible();
      await card(editor, "the design").getByRole("button").click();
      await expect.poll(() => drawnOn(editor, "the design")).toEqual(active);
      await expect(thread(editor)).toBeHidden();
      // Resolving or reopening moves the card to the other tab, and keyboard focus stays on the panel's current tab.
      await card(editor, "the design").getByRole("button", { name: "Resolve" }).click();
      await expect(panel(editor).getByRole("tab", { name: "Open (1)" })).toBeFocused();
      await expect(editor.getByLabel("Page body").locator(".comment-highlight.resolved")).toHaveCount(0);
      await expect(owner.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
      await expect.poll(() => drawnOn(owner, "the design")).toBeUndefined();
      await panel(editor).getByRole("tab", { name: "Resolved (2)" }).click();
      await card(editor, "the design").getByRole("button").click();
      await card(editor, "the design").getByRole("button", { name: "Reopen" }).click();
      await expect(panel(editor).getByRole("tab", { name: "Open (2)" })).toBeVisible();
      await expect(panel(editor).getByRole("tab", { name: "Resolved (1)" })).toBeFocused();
      await expect.poll(() => drawnOn(owner, "the design")).toEqual(plain);
      // Closing the panel with an expanded thread dismisses comments without popping open a popover; collapsing a card
      // moves keyboard focus back to its summary button.
      await panel(editor).getByRole("tab", { name: "Open (2)" }).click();
      const designCard = card(editor, "the design");
      await designCard.getByRole("button").click();
      await expect(designCard.getByRole("button", { name: "Resolve" })).toBeFocused();
      await designCard.getByRole("button", { name: "Close comment", exact: true }).click();
      await expect(designCard.getByRole("button")).toBeFocused();
      await designCard.getByRole("button").click();
      await editor.getByRole("button", { name: "Close comments" }).click();
      await expect(panel(editor)).toBeHidden();
      await expect(thread(editor)).toBeHidden();
      await expect(editor.getByRole("button", { name: "Comments (2 open)" })).toBeFocused();

      // Only a comment's author may edit or delete it: the Reader edits then deletes their reply, gets no actions on
      // the Owner's comment, and the Owner deletes their own thread. Replies arriving mid-edit never fold the reply
      // being edited out of view, and focus returns to the comment's actions or the reply field.
      await clickSpan(reader, "the design");
      await thread(reader).getByRole("textbox", { name: "Reply" }).fill("Count me in.");
      await thread(reader).getByRole("button", { name: "Reply", exact: true }).click();
      const mine = thread(reader).getByRole("listitem", { name: "Reply 1 by Rae Okafor" });
      await expect(mine).toContainText("Count me in.");
      const owners = thread(reader).getByRole("listitem", { name: "Comment by Ada Lovelace" });
      await expect(owners.getByRole("button", { name: /^More actions/ })).toHaveCount(0);
      const myActions = mine.getByRole("button", { name: "More actions for reply 1" });
      await mine.hover();
      await myActions.click();
      await reader.getByRole("menuitem", { name: "Edit reply" }).click();
      const editField = mine.getByRole("textbox", { name: "Edit comment" });
      await editField.fill("Count me in");
      await clickSpan(owner, "the design");
      for (const body of ["Booked for Tuesday.", "Room 4."]) {
        await thread(owner).getByRole("textbox", { name: "Reply" }).fill(body);
        await thread(owner).getByRole("button", { name: "Reply", exact: true }).click();
        await expect(thread(reader)).toContainText(body);
      }
      await owner.keyboard.press("Escape");
      await expect(editField).toBeFocused();
      await reader.keyboard.type(", and Sam.");
      await mine.getByRole("button", { name: "Save" }).click();
      await expect(mine).toContainText("Count me in, and Sam.");
      await expect(mine).toContainText("edited");
      await expect(myActions).toBeFocused();
      await myActions.click();
      await reader.getByRole("menuitem", { name: "Delete reply" }).click();
      await mine.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(thread(reader)).not.toContainText("Count me in");
      await expect(thread(reader).getByRole("textbox", { name: "Reply" })).toBeFocused();
      await expect(thread(reader)).toContainText("Let's book a slot.");
      await reader.keyboard.press("Escape");
      await clickSpan(owner, "the design");
      await thread(owner).getByRole("button", { name: "More actions for the comment" }).click();
      await owner.getByRole("menuitem", { name: "Delete comment" }).click();
      await expect(thread(owner)).toContainText("Delete thread & 2 replies?");
      await thread(owner).getByRole("button", { name: "Delete", exact: true }).click();
      await expect(thread(owner)).toBeHidden();
      await expect(owner.getByLabel("Page body")).toBeFocused();
      await expect.poll(() => drawnOn(reader, "the design")).toBeUndefined();
      await expect(editor.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();

      // Nobody's comments changed the Page.
      expect(await owner.getByLabel("Page body").innerText()).toBe(bodyBefore);
      for (const app of apps) expect(app.errors).toEqual([]);
    } finally {
      await closeAll(apps);
    }
  });

  test("spans follow edits, overlap cleanly, and outlive their words", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    try {
      const [owner, reader] = await studio(server, apps, [{ member: rae, role: "reader" }]);
      if (owner === undefined || reader === undefined) throw new Error("Missing Device.");
      await openPage(owner, "Studio", "Plan");

      // Two threads on the same sentence, one inside the other, each opens on its own.
      await comment(owner, "design with the whole team", "Who is the whole team?");
      await owner.keyboard.press("Escape");
      await comment(reader, "the whole", "Everyone in Studio.");
      await reader.keyboard.press("Escape");
      await clickSpan(owner, "the whole");
      await expect(thread(owner)).toContainText("Everyone in Studio.");
      await owner.keyboard.press("Escape");
      await clickSpan(owner, "design with the whole team");
      await expect(thread(owner)).toContainText("Who is the whole team?");
      await owner.keyboard.press("Escape");

      // The Owner writes before and inside the commented words; the spans move with them on both Devices.
      const ownerBody = owner.getByLabel("Page body");
      await ownerBody.getByText("Review the").click({ position: { x: 1, y: 6 } });
      await owner.keyboard.press("Home");
      await owner.keyboard.type("Please ");
      await dragSelect(owner, "whole");
      await owner.keyboard.press("ArrowRight");
      await owner.keyboard.type(" remote");
      await expect(ownerBody).toContainText("Please Review the design with the whole remote team.");
      // Words written inside a span join it; replacing the commented words keeps the thread linked on both Devices.
      await expect.poll(() => drawnOn(reader, "design with the whole remote team")).toEqual(plain);
      await expect.poll(() => drawnOn(reader, "the whole")).toEqual(plain);
      await expect.poll(() => drawnOn(owner, "design with the whole remote team")).toEqual(plain);
      await dragSelect(owner, "the whole");
      await owner.keyboard.type("everyone");
      await expect(ownerBody).toContainText("Please Review the design with everyone remote team.");
      await expect.poll(() => drawnOn(owner, "everyone")).toEqual(plain);
      await expect.poll(() => drawnOn(reader, "everyone")).toEqual(plain);
      await expect.poll(() => drawnOn(reader, "design with everyone remote team")).toEqual(plain);

      // Open cards in the margin line up vertically with their highlighted text, stack without overlap, and adding
      // a new comment further down a scrolled Page keeps the scroll position there instead of jumping to the top.
      const ownerApp = apps[0];
      if (ownerApp === undefined) throw new Error("Missing Owner app.");
      await ownerApp.electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.setSize(1240, 760);
      });
      await expect.poll(() => owner.evaluate(() => window.innerWidth)).toBeGreaterThan(1000);
      const filler = Array.from({ length: 35 }, (_, index) => `Spacer line ${index + 1}.`).join("\n");
      await ownerBody.getByText("Shared plan").click();
      await owner.keyboard.press("End");
      await owner.keyboard.press("Enter");
      await owner.keyboard.insertText(filler);
      await owner.getByRole("button", { name: "Comments (2 open)" }).click();
      await expect(panel(owner)).toBeVisible();
      const surface = owner.locator(".note-surface");
      const scrollToEnd = (): Promise<number> =>
        surface.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
          return el.scrollTop;
        });
      await scrollToEnd();
      await expect
        .poll(async () => {
          const spanBox = await ownerBody.locator("[data-comment-thread]", { hasText: "design" }).first().boundingBox();
          const outerBox = await card(owner, "Who is the whole team?").boundingBox();
          const innerBox = await card(owner, "Everyone in Studio.").boundingBox();
          if (spanBox === null || outerBox === null || innerBox === null) return null;
          return {
            aligned: Math.abs(outerBox.y - spanBox.y) < 16,
            stackedWithoutOverlap: innerBox.y >= outerBox.y + outerBox.height,
          };
        })
        .toEqual({ aligned: true, stackedWithoutOverlap: true });
      // The margin grows as its cards settle, so the Page's true end is known only now.
      const scrollBefore = await scrollToEnd();
      expect(scrollBefore).toBeGreaterThan(300);
      await dragSelect(owner, "remote team");
      await owner
        .getByRole("toolbar", { name: /^Selection/ })
        .getByRole("button", { name: "Comment" })
        .click();
      const lowerDraft = owner.getByRole("dialog", { name: "New comment" });
      await lowerDraft.getByRole("textbox", { name: "Comment" }).fill("Keep this visible.");
      await lowerDraft.getByRole("textbox", { name: "Comment" }).press("ControlOrMeta+Enter");
      await expect(lowerDraft).toBeHidden();
      await expect(card(owner, "Keep this visible.")).toBeVisible();
      // The Page never jumps up, though it may end sooner once the new card pushes the others up.
      await expect
        .poll(() =>
          surface.evaluate(
            (el, before) => el.scrollTop - Math.min(before, el.scrollHeight - el.clientHeight),
            scrollBefore,
          ),
        )
        .toBeGreaterThanOrEqual(-1);
      await card(owner, "Keep this visible.").getByRole("textbox", { name: "Reply" }).fill("Keep across resize");
      await ownerApp.electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.setSize(980, 760);
      });
      // Switching layouts remounts the panel, and the reply being written keeps its words and the keyboard focus.
      await expect(panel(owner)).toHaveClass(/drawer/);
      await expect(card(owner, "Keep this visible.").getByRole("textbox", { name: "Reply" })).toHaveValue(
        "Keep across resize",
      );
      await expect(card(owner, "Keep this visible.").getByRole("textbox", { name: "Reply" })).toBeFocused();
      await ownerApp.electron.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) window.setSize(1240, 760);
      });
      await expect(panel(owner)).toHaveClass(/margin/);
      await expect(card(owner, "Keep this visible.").getByRole("textbox", { name: "Reply" })).toHaveValue(
        "Keep across resize",
      );
      await expect(card(owner, "Keep this visible.").getByRole("textbox", { name: "Reply" })).toBeFocused();
      await card(owner, "Keep this visible.").getByRole("button", { name: "Resolve" }).click();
      await expect(panel(owner).getByRole("tab", { name: "Open (2)" })).toBeVisible();
      await owner.getByRole("button", { name: "Close comments" }).click();
      await owner.locator(".note-surface").evaluate((el) => {
        el.scrollTop = 0;
      });

      // A thread whose words are deleted stays detached even when another copy exists, and stays usable in the panel.
      await reader.getByLabel("Page body").getByText("comments feature").scrollIntoViewIfNeeded();
      await comment(reader, "comments feature", "Scope check.");
      await reader.keyboard.press("Escape");
      await expect.poll(() => drawnOn(owner, "comments feature")).toBeDefined();
      await ownerBody.getByText("Shared plan").click();
      await owner.keyboard.press("End");
      await owner.keyboard.type(" Notes on the comments feature.");
      await expect(ownerBody).toContainText("Notes on the comments feature.");
      await ownerBody.getByText("Ship the comments").click();
      await owner.keyboard.press("End");
      await owner.keyboard.press("Shift+Home");
      await owner.keyboard.press("Backspace");
      await expect(ownerBody).not.toContainText("Ship the comments");
      await expect.poll(() => drawnOn(owner, "comments feature")).toBeUndefined();
      await expect.poll(() => drawnOn(reader, "comments feature")).toBeUndefined();

      await reader.getByRole("button", { name: "Comments (3 open)" }).click();
      const gone = card(reader, "comments feature");
      await expect(gone).toContainText("Referenced text removed");
      await gone.getByRole("button").click();
      await expect(gone).toContainText("Referenced text removed");
      await expect(gone).toContainText("Scope check.");
      await gone.getByRole("textbox", { name: "Reply" }).fill("Moved to next week.");
      await gone.getByRole("button", { name: "Reply", exact: true }).click();
      await expect(gone).toContainText("Moved to next week.");
      await gone.getByRole("button", { name: "Resolve" }).click();
      await expect(panel(reader).getByRole("tab", { name: "Resolved (2)" })).toBeVisible();
      await expect(owner.getByRole("button", { name: "Comments (2 open)" })).toBeVisible();
    } finally {
      await closeAll(apps);
    }
  });

  test("both panes of a split view stay live, and threads survive a restart", async ({ startServer }) => {
    const server = await startServer();
    const apps: LaunchedApp[] = [];
    let kept: LaunchedApp | undefined;
    try {
      const [owner] = await studio(server, apps, []);
      if (owner === undefined) throw new Error("Missing Device.");
      await owner.getByLabel("Page body").click();
      await owner.keyboard.press("ControlOrMeta+\\");
      const left = owner.locator('[data-pane="pane-1"]');
      const right = owner.locator('[data-pane="pane-2"]');
      await expect(right.getByLabel("Page title")).toHaveValue("Plan");

      await comment(left, "the week", "Which week?");
      await owner.keyboard.press("Escape");
      await expect.poll(() => drawnOn(right, "the week")).toEqual(plain);
      await expect(right.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
      await comment(right, "the whole team", "All hands.");
      await owner.keyboard.press("Escape");
      await expect.poll(() => drawnOn(left, "the whole team")).toEqual(plain);

      // Saving an edit unchanged does not mark it edited.
      await clickSpan(right, "the week");
      await thread(right).getByRole("textbox", { name: "Reply" }).fill("Guests too.");
      await thread(right).getByRole("button", { name: "Reply", exact: true }).click();
      const rightReply = thread(right).getByRole("listitem", { name: "Reply 1 by Ada Lovelace" });
      await expect(rightReply).toContainText("Guests too.");
      await rightReply.hover();
      await rightReply.getByRole("button", { name: "More actions for reply 1" }).click();
      await owner.getByRole("menuitem", { name: "Edit reply" }).click();
      await rightReply.getByRole("button", { name: "Save" }).click();
      await expect(rightReply.getByRole("textbox", { name: "Edit comment" })).toBeHidden();
      // A later reply reloads the thread, which would by then show an edit had one been sent.
      await thread(right).getByRole("textbox", { name: "Reply" }).fill("Partners too.");
      await thread(right).getByRole("button", { name: "Reply", exact: true }).click();
      await expect(thread(right)).toContainText("Partners too.");
      await expect(rightReply).not.toContainText("edited");
      await owner.keyboard.press("Escape");

      // Escape pressed in the other pane never throws away a comment still being written in this one.
      await dragSelect(left, "the design");
      await left.getByRole("toolbar").getByRole("button", { name: "Comment", exact: true }).click();
      const leftDraft = left.getByRole("dialog", { name: "New comment" });
      await leftDraft.getByRole("textbox", { name: "Comment" }).fill("Half written");
      await right.getByLabel("Page body").click();
      await owner.keyboard.press("Escape");
      await expect(leftDraft.getByRole("textbox", { name: "Comment" })).toHaveValue("Half written");
      await leftDraft.getByRole("button", { name: "Cancel" }).click();
      await expect(leftDraft).toBeHidden();

      await right.getByRole("button", { name: "Comments (2 open)" }).click();
      await card(right, "the week").getByRole("button").click();
      await card(right, "the week").getByRole("button", { name: "Resolve" }).click();
      await expect.poll(() => drawnOn(left, "the week")).toBeUndefined();
      await expect(left.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
      await owner.keyboard.press("ControlOrMeta+\\");
      await expect(right).toHaveCount(0);

      const [device] = apps.splice(0, 1);
      if (device === undefined) throw new Error("Missing Device.");
      await device.close({ keepUserData: true });
      kept = await launchApp(device.userData);
      const page = kept.page;
      await openPage(page, "Studio", "Plan");
      await expect.poll(() => drawnOn(page, "the whole team")).toEqual(plain);
      await expect.poll(() => drawnOn(page, "the week")).toBeUndefined();
      await page.getByRole("button", { name: "Comments (1 open)" }).click();
      await expect(panel(page).getByRole("tab", { name: "Resolved (1)" })).toBeVisible();
      await expect(card(page, "the whole team")).toContainText("All hands.");
    } finally {
      await closeAll(apps);
      if (kept !== undefined) {
        await kept.close();
        await rm(kept.userData, { recursive: true, force: true });
      }
    }
  });
});

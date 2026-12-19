import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { setUpServerAdmin, type Member } from "./members";
import {
  createSpaceWithPage,
  joinOnPhone,
  openPageOnPhone,
  openPhone,
  shareOnPhone,
  spaceOptionOnPhone,
} from "./mobile-members";
import { startMobileBundleServer, type MobileBundleServer } from "./mobile-server";
import { selectWords } from "./page-comments";
import { test } from "./real-server";

const ada: Member = { username: "ada", displayName: "Ada Lovelace", password: "owner-pass-123" };
const sam: Member = { username: "sam", displayName: "Sam Rivera", password: "editor-pass-123" };
const rae: Member = { username: "rae", displayName: "Rae Okafor", password: "reader-pass-123" };

const planBody = [
  "Shared plan for the week.",
  "Ship the comments feature by Friday.",
  "Review the design with the whole team.",
].join("\n");

async function expectNoOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
}

async function withPhones(body: (browser: Browser, bundle: MobileBundleServer) => Promise<void>): Promise<void> {
  const bundle = await startMobileBundleServer();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    await body(browser, bundle);
  } finally {
    await browser?.close();
    await bundle.stop();
  }
}

async function commentOnPhone(page: Page, words: string, body: string, editable: boolean): Promise<void> {
  await selectWords(page, words);
  const toolbar = page.getByRole("toolbar", { name: editable ? "Formatting" : "Selection" });
  const btn = toolbar.getByRole("button", { name: "Comment", exact: true });
  await expect(btn).toBeEnabled();
  await btn.click();
  const sheet = page.getByRole("dialog", { name: "New comment" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "Comment" }).fill(body);
  await sheet.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Comment thread" })).toContainText(body);
}

test.describe("Mobile inline Page comments", () => {
  test.describe.configure({ timeout: 240_000 });

  test("Owner, Editor, and Reader comment, reply, edit, delete, and resolve live on phones", async ({
    startServer,
  }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const admin = await setUpServerAdmin(server);
      const [owner, editor, reader] = await Promise.all([
        openPhone(browser, bundle.origin),
        openPhone(browser, bundle.origin),
        openPhone(browser, bundle.origin),
      ]);
      try {
        await joinOnPhone(owner.page, await admin.invite(), ada);
        await joinOnPhone(editor.page, await admin.invite(), sam);
        await joinOnPhone(reader.page, await admin.invite(), rae);
        await createSpaceWithPage(owner.page, "Studio", "Plan", planBody);
        await shareOnPhone(owner.page, "sam", "editor");
        await shareOnPhone(owner.page, "rae", "reader");
        await owner.page.getByRole("button", { name: "Plan", exact: true }).click();
        await openPageOnPhone(editor.page, "Studio", "Plan");
        await openPageOnPhone(reader.page, "Studio", "Plan");

        // Reader comments on a read-only Page through the Selection bar without changing the body.
        const readerBody = reader.page.getByLabel("Page body");
        await expect(readerBody).toHaveAttribute("contenteditable", "false");
        await expect(reader.page.getByRole("toolbar", { name: "Formatting" })).toHaveCount(0);
        const bodyBefore = await readerBody.innerText();
        await commentOnPhone(reader.page, "comments feature", "Can we test on iOS too?", false);
        await expectNoOverflow(reader.page);
        expect(await readerBody.innerText()).toBe(bodyBefore);

        // Reader edits their own comment through the mobile ActionSheet.
        const readerThread = reader.page.getByRole("dialog", { name: "Comment thread" });
        await readerThread.getByRole("button", { name: "More actions for the comment" }).click();
        const actions = reader.page.getByRole("dialog", { name: "Comment actions" });
        await expect(actions).toBeVisible();
        await actions.getByRole("menuitem", { name: "Edit comment" }).click();
        await readerThread.getByRole("textbox", { name: "Edit comment" }).fill("Can we test on iOS and Android?");
        await readerThread.getByRole("button", { name: "Save", exact: true }).click();
        await expect(readerThread).toContainText("Can we test on iOS and Android?");
        await expect(readerThread).toContainText("(edited)");
        await readerThread.getByRole("button", { name: "Close", exact: true }).click();
        await expect(readerThread).toBeHidden();

        // Owner sees the open badge live, taps the highlight, and replies in the thread sheet.
        await expect(owner.page.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
        await owner.page
          .getByLabel("Page body")
          .locator("[data-comment-thread]", { hasText: "comments feature" })
          .first()
          .click();
        const ownerThread = owner.page.getByRole("dialog", { name: "Comment thread" });
        await expect(ownerThread).toContainText("Can we test on iOS and Android?");
        await expectNoOverflow(owner.page);
        await ownerThread.getByRole("textbox", { name: "Reply" }).fill("Yes, both platforms.");
        await ownerThread.getByRole("button", { name: "Reply", exact: true }).click();
        await expect(ownerThread).toContainText("Yes, both platforms.");
        await ownerThread.getByRole("button", { name: "Close", exact: true }).click();

        // Owner starts another thread; Reader can reply to it but cannot resolve or edit it.
        await commentOnPhone(owner.page, "the design", "Check spacing on 390px.", true);
        await owner.page.getByRole("dialog", { name: "Comment thread" }).getByRole("button", { name: "Close" }).click();
        await expect(reader.page.getByRole("button", { name: "Comments (2 open)" })).toBeVisible();
        await reader.page.getByRole("button", { name: "Comments (2 open)" }).click();
        const readerList = reader.page.getByRole("dialog", { name: "Comments" });
        await expect(readerList.getByRole("tab", { name: "Open (2)" })).toHaveAttribute("aria-selected", "true");
        await expectNoOverflow(reader.page);
        await readerList.getByRole("article").filter({ hasText: "the design" }).getByRole("button").click();
        await expect(readerThread).toContainText("Check spacing on 390px.");
        await expect(readerThread.getByRole("button", { name: "Resolve" })).toHaveCount(0);
        await expect(readerThread.getByRole("button", { name: /More actions/ })).toHaveCount(0);
        await readerThread.getByRole("button", { name: "Back to comments" }).click();
        await expect(readerList).toBeVisible();
        await readerList.getByRole("button", { name: "Close comments" }).click();
        await expect(readerList).toBeHidden();

        // Editor replies, deletes their own reply via ActionSheet, and resolves + reopens the thread.
        await editor.page.getByRole("button", { name: "Comments (2 open)" }).click();
        const editorList = editor.page.getByRole("dialog", { name: "Comments" });
        await editorList.getByRole("article").filter({ hasText: "the design" }).getByRole("button").click();
        const editorThread = editor.page.getByRole("dialog", { name: "Comment thread" });
        await editorThread.getByRole("textbox", { name: "Reply" }).fill("Draft reply to delete.");
        await editorThread.getByRole("button", { name: "Reply", exact: true }).click();
        await expect(editorThread).toContainText("Draft reply to delete.");
        await editorThread.getByRole("button", { name: "More actions for reply 1" }).click();
        await editor.page.getByRole("menuitem", { name: "Delete reply" }).click();
        await editorThread.getByRole("button", { name: "Delete", exact: true }).click();
        await expect(editorThread).not.toContainText("Draft reply to delete.");

        await editorThread.getByRole("button", { name: "Resolve" }).click();
        await expect(editorList.getByRole("tab", { name: "Open (1)" })).toBeVisible();
        await expect(owner.page.getByRole("button", { name: "Comments (1 open)" })).toBeVisible();
        await editorList.getByRole("tab", { name: "Resolved (1)" }).click();
        await editorList.getByRole("article").filter({ hasText: "the design" }).getByRole("button").click();
        await editorThread.getByRole("button", { name: "Reopen" }).click();
        await expect(editorList.getByRole("tab", { name: "Open (2)" })).toBeVisible();
        await editorList.getByRole("button", { name: "Close comments" }).click();

        // Nobody's comments mutated the Page body.
        expect(await owner.page.getByLabel("Page body").innerText()).toBe(bodyBefore);
        expect(owner.errors).toEqual([]);
        expect(editor.errors).toEqual([]);
        expect(reader.errors).toEqual([]);
      } finally {
        await Promise.all([owner.context.close(), editor.context.close(), reader.context.close()]);
      }
    });
  });

  test("keeps detached threads usable and protects unsent compose drafts on phones", async ({ startServer }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const admin = await setUpServerAdmin(server);
      const owner = await openPhone(browser, bundle.origin);
      try {
        await joinOnPhone(owner.page, await admin.invite(), ada);
        await createSpaceWithPage(owner.page, "Studio", "Plan", planBody);
        await owner.page.getByRole("button", { name: "Plan", exact: true }).click();

        // Backdrop tap does not discard a non-empty compose draft.
        await selectWords(owner.page, "the week");
        await owner.page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Comment" }).click();
        const draft = owner.page.getByRole("dialog", { name: "New comment" });
        await draft.getByRole("textbox", { name: "Comment" }).fill("Keep this draft.");
        await owner.page.mouse.click(10, 10);
        await expect(draft).toBeVisible();
        await expect(draft.getByRole("textbox", { name: "Comment" })).toHaveValue("Keep this draft.");
        await draft.getByRole("button", { name: "Cancel" }).click();
        await expect(draft).toBeHidden();

        // Erasing commented text leaves the thread detached and still usable in the Comments sheet.
        await commentOnPhone(owner.page, "by Friday", "Tight deadline.", true);
        await owner.page.getByRole("dialog", { name: "Comment thread" }).getByRole("button", { name: "Close" }).click();
        const body = owner.page.getByLabel("Page body");
        await body.getByText("Ship the comments").click();
        await owner.page.keyboard.press("End");
        await owner.page.keyboard.press("Shift+Home");
        await owner.page.keyboard.press("Backspace");
        await expect(body).not.toContainText("Ship the comments");

        await owner.page.getByRole("button", { name: "Comments (1 open)" }).click();
        const list = owner.page.getByRole("dialog", { name: "Comments" });
        await expect(list).toContainText("Referenced text removed");
        await list.getByRole("article").getByRole("button").click();
        const thread = owner.page.getByRole("dialog", { name: "Comment thread" });
        await expect(thread).toContainText("Referenced text removed");
        await expect(thread).toContainText("Tight deadline.");
        await thread.getByRole("button", { name: "Resolve" }).click();
        await expect(list.getByRole("tab", { name: "Resolved (1)" })).toBeVisible();
        expect(owner.errors).toEqual([]);
      } finally {
        await owner.context.close();
      }
    });
  });

  test("clears stale selections, keeps actions above the keyboard, restores focus, and removes cleanly", async ({
    startServer,
  }) => {
    const server = await startServer();
    await withPhones(async (browser, bundle) => {
      const admin = await setUpServerAdmin(server);
      const owner = await openPhone(browser, bundle.origin);
      const reader = await openPhone(browser, bundle.origin);
      try {
        await joinOnPhone(owner.page, await admin.invite(), ada);
        await joinOnPhone(reader.page, await admin.invite(), rae);
        await createSpaceWithPage(owner.page, "Studio", "Plan", planBody);
        await shareOnPhone(owner.page, "rae", "reader");

        await owner.page.getByRole("button", { name: "Plan", exact: true }).click();
        await openPageOnPhone(reader.page, "Studio", "Plan");

        // Editor: selecting text enables Comment (including keyboard activation); Page title disables it.
        const commentTool = owner.page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", {
          name: "Comment",
        });
        await selectWords(owner.page, "the design");
        await expect(commentTool).toBeEnabled();
        await commentTool.focus();
        await expect(commentTool).toBeEnabled();
        await owner.page.keyboard.press("Enter");
        const kbDraft = owner.page.getByRole("dialog", { name: "New comment" });
        await expect(kbDraft).toBeVisible();
        await expect(kbDraft).toContainText("“the design”");
        // Pressing Escape from the focused textarea with a non-empty draft keeps it open; explicit Cancel closes it.
        await kbDraft.getByRole("textbox", { name: "Comment" }).fill("Keep on Escape.");
        await owner.page.keyboard.press("Escape");
        await expect(kbDraft).toBeVisible();
        await kbDraft.getByRole("button", { name: "Cancel" }).click();
        await expect(kbDraft).toBeHidden();

        await selectWords(owner.page, "the design");
        await expect(commentTool).toBeEnabled();
        await owner.page.getByLabel("Page title").click();
        await expect(commentTool).toBeDisabled();

        // Reader: Selection bar hides when selection leaves the body or after submitting a comment.
        const readerBar = reader.page.getByRole("toolbar", { name: "Selection" });
        await selectWords(reader.page, "comments feature");
        await expect(readerBar).toBeVisible();
        await reader.page.evaluate(() => window.getSelection()?.removeAllRanges());
        await expect(readerBar).toBeHidden();

        await commentOnPhone(reader.page, "comments feature", "Needs a mobile pass.", false);
        await reader.page
          .getByRole("dialog", { name: "Comment thread" })
          .getByRole("button", { name: "Close" })
          .click();
        await expect(readerBar).toBeHidden();

        // Focus returns to the Comments button after opening with Enter and closing with Escape.
        const commentsBtn = owner.page.getByRole("button", { name: "Comments (1 open)" });
        await expect(commentsBtn).toBeVisible();
        await commentsBtn.focus();
        await owner.page.keyboard.press("Enter");
        await expect(owner.page.getByRole("dialog", { name: "Comments" })).toBeVisible();
        await owner.page.keyboard.press("Escape");
        await expect(owner.page.getByRole("dialog", { name: "Comments" })).toBeHidden();
        await expect(commentsBtn).toBeFocused();

        // Short landscape viewport with keyboard inset still reaches and submits a comment.
        await owner.page.setViewportSize({ width: 844, height: 390 });
        await owner.page.evaluate(() => {
          document.querySelector<HTMLElement>(".mobile")?.style.setProperty("--keyboard-inset", "260px");
        });
        await selectWords(owner.page, "the week");
        await commentTool.click();
        const shortDraft = owner.page.getByRole("dialog", { name: "New comment" });
        await shortDraft.getByRole("textbox", { name: "Comment" }).fill("Landscape note.");
        await shortDraft.getByRole("button", { name: "Comment", exact: true }).click();
        const shortThread = owner.page.getByRole("dialog", { name: "Comment thread" });
        await expect(shortThread).toContainText("Landscape note.");
        // Resolving from a highlight moves focus directly to Reopen instead of dropping to BODY.
        await shortThread.getByRole("button", { name: "Resolve" }).click();
        await expect(shortThread.getByRole("button", { name: "Reopen" })).toBeFocused();
        await shortThread.getByRole("button", { name: "Close" }).click();
        await owner.page.evaluate(() => {
          document.querySelector<HTMLElement>(".mobile")?.style.removeProperty("--keyboard-inset");
        });
        await owner.page.setViewportSize({ width: 390, height: 844 });

        // Own-comment ActionSheet honors --keyboard-inset so Edit, Delete, and Cancel stay above the keyboard.
        await reader.page.getByRole("button", { name: "Comments (1 open)" }).click();
        await reader.page.getByRole("dialog", { name: "Comments" }).getByRole("article").getByRole("button").click();
        await reader.page.evaluate(() => {
          document.querySelector<HTMLElement>(".mobile")?.style.setProperty("--keyboard-inset", "320px");
        });
        await reader.page
          .getByRole("dialog", { name: "Comment thread" })
          .getByRole("button", { name: /More actions/ })
          .click();
        const actions = reader.page.getByRole("dialog", { name: "Comment actions" });
        await expect(actions).toBeVisible();
        const sheetBox = await actions.boundingBox();
        const viewport = reader.page.viewportSize();
        expect(sheetBox).not.toBeNull();
        expect(viewport).not.toBeNull();
        if (sheetBox !== null && viewport !== null) {
          expect(sheetBox.y + sheetBox.height).toBeLessThanOrEqual(viewport.height - 320 + 1);
        }

        // Removing the Reader while CommentSheet and ActionSheet are open transitions cleanly with zero alerts.
        await reader.page.evaluate(() => {
          const seen: string[] = [];
          document.body.dataset.seenAlerts = "[]";
          new MutationObserver(() => {
            for (const el of document.querySelectorAll('[role="alert"]')) {
              const text = el.textContent?.trim();
              if (text) {
                seen.push(text);
                document.body.dataset.seenAlerts = JSON.stringify(seen);
              }
            }
          }).observe(document.body, { childList: true, subtree: true });
        });
        await owner.page.getByRole("button", { name: "Back to Studio" }).click();
        await spaceOptionOnPhone(owner.page, "Share…");
        const shareDialog = owner.page.getByRole("dialog", { name: "Share space" });
        await shareDialog.getByRole("button", { name: `Remove ${rae.displayName}` }).click();
        await shareDialog.getByRole("button", { name: "Confirm remove" }).click();
        await expect(reader.page.getByRole("heading", { name: "Spaces" })).toBeVisible({ timeout: 15_000 });
        const seenAlerts = await reader.page.evaluate(() => JSON.parse(document.body.dataset.seenAlerts ?? "[]"));
        expect(seenAlerts).toEqual([]);
        expect(owner.errors).toEqual([]);
        expect(reader.errors).toEqual([]);
      } finally {
        await Promise.all([owner.context.close(), reader.context.close()]);
      }
    });
  });
});

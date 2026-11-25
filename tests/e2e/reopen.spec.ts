/**
 * A restart is a fresh session: Jukpo starts on Home, with the window's size and the sidebar as they were. Within a session each Space
 * remembers where the learner was in it (an idea's lesson card, a question with its unsent words), and going into the Space again from
 * outside returns there, its own page one click away by the breadcrumb. What is progress survives a restart (how far a lesson was read,
 * an unsent answer); where the learner was does not, so a Space then opens on its page.
 */
import { expect, test, type Page } from "@playwright/test";
import { launch } from "../support/launch";
import { DAY, open, ring } from "../support/ring";
import { seed, type Seeder } from "../support/seed";
import { space, windowUp } from "../support/ui";

const card = (win: Page) => win.getByTestId("lesson-card");
const home = (win: Page) => win.locator("aside").getByRole("button", { name: "Home", exact: true });
const crumbs = (win: Page) => win.getByRole("navigation", { name: "Where this is" });
/** A Space that is not the ring's, to go to in between. */
const beta = async (s: Seeder) => void (await s.space("Beta", { Stars: ["Fusion"] }, Date.now() - 3600_000));
/** The Space's own page: its title, and no idea open. */
const onSpacePage = async (win: Page, title: string) => {
  await expect(win.getByTestId("space-title")).toHaveText(title);
  await expect(win.getByTestId("idea-head")).toHaveCount(0);
  await expect(card(win)).toHaveCount(0);
};
/** Opens the ring's idea from its Space's page. */
const ringFromItsPage = async (win: Page) => {
  await win.locator("[data-area]").first().waitFor();
  const toggle = win.getByRole("button", { name: "Show the ideas of Partitioning" });
  if (await toggle.isVisible()) await toggle.click();
  await win.getByRole("button", { name: "Ring", exact: true }).click();
  await expect(win.getByTestId("idea-head")).toBeVisible();
};
/** Goes into a Space from the sidebar. */
const into = (win: Page, title: string) => space(win, title).getByRole("button").first().click();
const typed = (kp: string) => ({ keyPoints: [kp], type: "apply" as const, form: "typed" as const, taughtBy: { sentence: "Taught." }, prompt: "Explain the ring.", reference: "Only nearby keys move." });

test("on a question in one Space, then Home and another Space: going back lands on the same question with its typed words; the breadcrumb is the Space's page", async () => {
  const launched = await launch({ before: (h) => seed(h, async (s) => { await ring(s, { readCardsAt: Date.now() - 2 * DAY, questions: (kp) => [typed(kp)] as never }); await beta(s); }) });
  try {
    const win = await launched.app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practice", exact: true }).click();
    await expect(win.getByText("Explain the ring.", { exact: true }).first()).toBeVisible();
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the nearby keys");
    await home(win).click();
    await windowUp(win);
    await into(win, "Beta");
    await onSpacePage(win, "Beta");
    await into(win, "Hashing");
    await expect(win.getByText("Explain the ring.", { exact: true }).first()).toBeVisible();
    await expect(win.getByRole("textbox", { name: "Your answer" })).toHaveValue("Only the nearby keys");
    // The Space's own page is one click away, and is then where the learner was in it.
    await crumbs(win).getByRole("button", { name: "Hashing", exact: true }).click();
    await onSpacePage(win, "Hashing");
    await home(win).click();
    await windowUp(win);
    await into(win, "Hashing");
    await onSpacePage(win, "Hashing");
  } finally {
    await launched.close();
  }
});

test("a lesson card is returned to in the session; after a restart Jukpo starts on Home, the Space opens on its page, and the lesson goes on from that card", async () => {
  const launched = await launch({ before: (h) => seed(h, async (s) => { await ring(s); await beta(s); }) });
  try {
    let win = await launched.app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Start the lesson" }).click();
    await win.getByRole("button", { name: "Skip", exact: true }).click();
    await win.getByText("Right 1", { exact: true }).click();
    await win.getByRole("button", { name: "Submit answer" }).click();
    await win.getByRole("button", { name: "Next card" }).click();
    await expect(card(win)).toContainText("Card two");
    await into(win, "Beta");
    await onSpacePage(win, "Beta");
    await into(win, "Hashing");
    await expect(card(win)).toContainText("Card two");

    win = await (await launched.reopen()).firstWindow();
    win.setDefaultTimeout(5000);
    await windowUp(win);
    await into(win, "Hashing");
    await onSpacePage(win, "Hashing");
    // How far the lesson was read is progress, and is kept.
    await ringFromItsPage(win);
    await win.getByRole("button", { name: "Continue the lesson" }).click();
    await expect(card(win)).toContainText("Card two");
  } finally {
    await launched.close();
  }
});

test("after a restart an unsent answer is still there: the Space opens on its page, and the question is asked again with its words", async () => {
  const launched = await launch({ before: (h) => seed(h, (s) => ring(s, { readCardsAt: Date.now() - 2 * DAY, questions: (kp) => [typed(kp)] as never })) });
  try {
    let win = await launched.app.firstWindow();
    await open(win);
    await win.getByRole("button", { name: "Practice", exact: true }).click();
    await win.getByRole("textbox", { name: "Your answer" }).fill("Only the nearby keys");
    win = await (await launched.reopen()).firstWindow();
    win.setDefaultTimeout(5000);
    await windowUp(win);
    await into(win, "Hashing");
    await onSpacePage(win, "Hashing");
    await ringFromItsPage(win);
    await win.getByRole("button", { name: "Practice", exact: true }).click();
    await expect(win.getByText("Explain the ring.", { exact: true }).first()).toBeVisible();
    await expect(win.getByRole("textbox", { name: "Your answer" })).toHaveValue("Only the nearby keys");
  } finally {
    await launched.close();
  }
});

test("the window's size and the sidebar's collapsed rail are found as they were left", async () => {
  const launched = await launch({});
  try {
    let win = await launched.app.firstWindow();
    await windowUp(win);
    await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1100, 700));
    await win.getByRole("button", { name: "Collapse the sidebar" }).click();
    await expect(win.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
    // The size settles before it is kept.
    await expect.poll(() => launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())).toEqual([1100, 700]);
    win = await (await launched.reopen()).firstWindow();
    await windowUp(win);
    expect(await launched.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize())).toEqual([1100, 700]);
    await expect(win.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  } finally {
    await launched.close();
  }
});

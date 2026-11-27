/** The question kinds beyond the four taps and the typed answer, each driven with the keyboard alone, in the diagnostics page's harnesses. */
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";

test("sort into groups: choose an item and then its group from the keyboard; a wrong sort names where each item belongs", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const sort = win.getByTestId("tap-sort");
    const grade = sort.getByTestId("grade");
    const submit = sort.getByRole("button", { name: "Submit answer" });
    await expect(sort.getByRole("heading", { name: /^Sort into groups/ })).toBeVisible();
    await expect(submit).toBeDisabled();

    // Enter on the item chooses it, Enter on the group's heading puts it there.
    const put = async (item: string, group: string) => {
      const chip = sort.getByRole("button", { name: new RegExp(`^${item}, `) });
      await chip.focus();
      await win.keyboard.press("Enter");
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      const heading = sort.getByRole("button", { name: new RegExp(`^${group}: put `) });
      await heading.focus();
      await win.keyboard.press("Enter");
    };
    await put("Going from mod 8 to mod 9", "Almost every key");
    await expect(sort.getByRole("button", { name: "Going from mod 8 to mod 9, in Almost every key" })).toBeVisible();
    // A chosen item can be dropped with Escape.
    await sort.getByRole("button", { name: /^Adding a node to a ring, / }).focus();
    await win.keyboard.press("Enter");
    await win.keyboard.press("Escape");
    await expect(sort.getByRole("button", { name: /^Adding a node to a ring, / })).toHaveAttribute("aria-pressed", "false");
    await put("Adding a node to a ring", "About 1/N of the keys");
    await put("Rehashing with a new seed", "About 1/N of the keys");
    await expect(submit).toBeDisabled();
    await put("Removing a node from a ring", "About 1/N of the keys");
    await expect(submit).toBeEnabled();
    await submit.focus();
    await win.keyboard.press("Enter");

    // One item is in the wrong group: the sort is Not yet, and the row says where it belongs.
    await expect(grade).toContainText("notYet");
    await expect(sort.getByText("Not quite")).toBeVisible();
    await expect(sort.getByText("Belongs in: Almost every key")).toBeVisible();
  } finally {
    await close();
  }
});

test("label the diagram: the blanks are numbered in the picture and paired with a word from the bank, from the keyboard", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const label = win.getByTestId("tap-label");
    await expect(label.getByRole("heading", { name: /^Label the diagram/ })).toBeVisible();
    // The blanks are drawn by us as numbers, never as words of the model's.
    await expect(label.getByTestId("label-diagram")).toContainText(/Blank 1/);
    await expect(label.getByTestId("label-diagram")).toContainText(/Blank 2/);
    const pair = async (blank: string, word: string) => {
      await label.getByRole("button", { name: new RegExp(`^${blank}`) }).focus();
      await win.keyboard.press("Enter");
      await label.getByRole("button", { name: new RegExp(`^${word}`) }).focus();
      await win.keyboard.press("Enter");
    };
    await pair("Blank 1", "Hash the key");
    await pair("Blank 2", "Take it mod N");
    const submit = label.getByRole("button", { name: "Submit answer" });
    await submit.focus();
    await win.keyboard.press("Enter");
    await expect(label.getByTestId("grade")).toContainText("notYet");
    await expect(label.getByText("Goes with: Walk clockwise")).toBeVisible();
  } finally {
    await close();
  }
});

test("fill: a cloze and a number are typed into their boxes and checked by code, from the keyboard; a wrong one shows what was accepted", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Fill harness" }).click();

    // The cloze: two gaps in a sentence. Tab goes from box to box; Enter submits.
    const cloze = win.getByTestId("fill-cloze");
    await expect(cloze.getByRole("heading", { name: /^Fill the gap/ })).toBeVisible();
    const submitCloze = cloze.getByRole("button", { name: "Submit answer" });
    await expect(submitCloze).toBeDisabled();
    await cloze.getByRole("textbox", { name: "Gap 1" }).fill("The NEXT");
    await expect(submitCloze).toBeDisabled();
    await win.keyboard.press("Tab");
    await win.keyboard.type("one in n");
    await win.keyboard.press("Enter");
    await expect(cloze.getByText("Right", { exact: true }).first()).toBeVisible();
    await expect(cloze.getByTestId("grade")).toContainText("gotIt");

    // The number: right within its tolerance, the unit shown beside the box; a wrong one names the range that was accepted.
    const number = win.getByTestId("fill-number");
    await expect(number.getByRole("heading", { name: /^Give a number/ })).toBeVisible();
    await expect(number.getByTestId("fill-unit")).toHaveText("keys");
    // Something that is not a number (or has another unit) is not an answer: it is not sent, and the box says what to write.
    await number.getByRole("textbox", { name: "Your answer" }).fill("about a hundred");
    await expect(number.getByTestId("fill-unreadable")).toContainText("Couldn\u2019t read that as a number");
    await expect(number.getByRole("button", { name: "Submit answer" })).toBeDisabled();
    await number.getByRole("textbox", { name: "Your answer" }).fill("250 keys");
    await expect(number.getByTestId("fill-unreadable")).toHaveCount(0);
    await number.getByRole("textbox", { name: "Your answer" }).press("Enter");
    await expect(number.getByTestId("grade")).toContainText("notYet");
    await expect(number.getByText("Not quite")).toBeVisible();
    await expect(number.getByTestId("fill-mark")).toContainText("Right answer: between 80 and 120 keys");
    await expect(number.getByRole("textbox", { name: "Your answer" })).toHaveJSProperty("readOnly", true);
  } finally {
    await close();
  }
});

test("choose and say why: the pick is checked at once, the reason is asked for and read later, from the keyboard", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const card = win.getByTestId("tap-reason");
    await expect(card.getByRole("heading", { name: /^Choose, then say why/ })).toBeVisible();
    const submit = card.getByRole("button", { name: "Submit answer" });
    // A pick alone is not an answer: the reason is part of it.
    await card.getByText("Only the keys the new node takes over").click();
    await expect(submit).toBeDisabled();
    await card.getByRole("textbox", { name: "Your reason" }).fill("Because only keys next to the node change owner.");
    await expect(submit).toBeEnabled();
    await card.getByRole("textbox", { name: "Your reason" }).press("Enter");
    // Right pick, settled by code; the reason waits for the grader.
    await expect(card.getByTestId("grade")).toContainText("gotIt");
    await expect(card.getByText("Right", { exact: true })).toBeVisible();
    await expect(card.getByTestId("reason-feedback")).toContainText("Because only keys next to the node change owner.");
    await expect(card.getByTestId("feedback-state")).toHaveText("Reading your reason…");
    await card.getByRole("button", { name: "Grader reads it" }).click();
    await expect(card.getByTestId("reason-note").first()).toContainText("It says the keys move");
  } finally {
    await close();
  }
});

test("choose and say why: a wrong pick is wrong whatever the reason", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Taps harness" }).click();
    const card = win.getByTestId("tap-reason");
    await card.getByText("Every key is rehashed").click();
    await card.getByRole("textbox", { name: "Your reason" }).fill("Hashing spreads them.");
    await card.getByRole("button", { name: "Submit answer" }).click();
    await expect(card.getByTestId("grade")).toContainText("notYet");
    await expect(card.getByText("That is mod N, not a ring.")).toBeVisible();
  } finally {
    await close();
  }
});

test("write code: a highlighted editor that indents with Tab and lets the keyboard out with Esc then Tab; the feedback shows the code beside a reference", async () => {
  const { app, close } = await launch({ env: { JUKPO_DIAGNOSTICS: "1" } });
  try {
    const win = await app.firstWindow();
    await win.getByRole("button", { name: "Code harness" }).click();
    const harness = win.getByTestId("code-harness");
    await expect(harness.getByRole("heading", { name: "Write code \u00b7 Practice" })).toBeVisible();
    const submit = harness.getByRole("button", { name: "Submit answer" });
    await expect(submit).toBeDisabled();
    const editor = harness.getByRole("textbox", { name: "Your code" });
    await editor.click();
    await win.keyboard.type("def owner(ring, key):");
    // The language's highlighting arrives (its own chunk), and the code is in the mono face.
    await expect(harness.locator(".cm-content .tok-keyword").first()).toHaveText("def");
    await expect(harness.locator(".cm-content")).toHaveCSS("font-family", /Geist Mono|monospace/);
    await win.keyboard.press("Enter");
    // Python's indentation follows the colon; Tab adds one more level on the next line.
    await win.keyboard.type("for node in ring:");
    await win.keyboard.press("Enter");
    await win.keyboard.press("Tab");
    await win.keyboard.type("return node");
    const text = await harness.locator(".cm-content").innerText();
    expect(text).toMatch(/^def owner\(ring, key\):\n\s{4}for node in ring:\n\s{8,}return node/);
    await expect(submit).toBeEnabled();

    // Tab is not a trap: Esc, then Tab, moves to the next control (the guessing tick), and Shift+Tab comes back.
    await win.keyboard.press("Escape");
    await win.keyboard.press("Tab");
    await expect(harness.getByRole("checkbox", { name: "Mostly guessing" })).toBeFocused();
    await win.keyboard.press("Shift+Tab");
    await expect(editor).toBeFocused();
    // Tab in the editor indents again after the Esc was used up.
    await win.keyboard.type("\n");
    await win.keyboard.press("Tab");
    await win.keyboard.press("ControlOrMeta+Enter");

    // Grade yourself: the learner's code and the reference are side by side, highlighted.
    const marking = win.getByTestId("self-mark");
    await expect(marking.getByTestId("self-mark-yours")).toContainText("def owner(ring, key):");
    await expect(marking.getByTestId("self-mark-yours").locator(".tok-keyword").first()).toBeVisible();
    await expect(marking.getByTestId("self-mark-good")).toContainText("return ring[0]");
    await marking.getByRole("checkbox", { name: "returns the first node at or after the key" }).check();
    await marking.getByRole("button", { name: "Save my marks" }).click();
    await win.getByRole("button", { name: "Model agrees" }).click();
    const compare = win.getByTestId("code-compare");
    // The comparison is folded away until asked for.
    await expect(compare).not.toHaveAttribute("open", "");
    await compare.getByText("Compare the full answers").click();
    await expect(compare).toContainText("Your code");
    await expect(compare).toContainText("A reference solution");
    await expect(compare.locator(".tok-keyword").first()).toBeVisible();
  } finally {
    await close();
  }
});

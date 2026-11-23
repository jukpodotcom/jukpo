/** The question kinds beyond the four taps and the typed answer, each driven with the keyboard alone, in the diagnostics page's harnesses. */
import { expect, test } from "@playwright/test";
import { launch } from "./launch";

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
    await expect(label.getByTestId("label-diagram")).toContainText(/①/);
    await expect(label.getByTestId("label-diagram")).toContainText(/②/);
    const pair = async (blank: string, word: string) => {
      await label.getByRole("button", { name: new RegExp(`^${blank}`) }).focus();
      await win.keyboard.press("Enter");
      await label.getByRole("button", { name: new RegExp(`^${word}`) }).focus();
      await win.keyboard.press("Enter");
    };
    await pair("①", "Hash the key");
    await pair("②", "Take it mod N");
    const submit = label.getByRole("button", { name: "Submit answer" });
    await submit.focus();
    await win.keyboard.press("Enter");
    await expect(label.getByTestId("grade")).toContainText("notYet");
    await expect(label.getByText("Goes with: Walk clockwise")).toBeVisible();
  } finally {
    await close();
  }
});

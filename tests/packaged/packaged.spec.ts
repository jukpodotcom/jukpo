import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { recordNames, windowUp } from "../support/ui";
import { packagedExecutable } from "../support/exe";

test("the packaged app starts and shows the round trip", async () => {
  const executablePath = packagedExecutable();
  const { app, close } = await launch({ executablePath });
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    expect(await recordNames(win)).toEqual(["hello.txt", "jukpo-record.json", "notes"]);
    await win.screenshot({ path: "test-results/packaged.png" });
  } finally {
    await close();
  }
});

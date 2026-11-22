import { expect, test } from "@playwright/test";
import { launch } from "../e2e/launch";
import { packagedExecutable } from "./exe";

const executablePath = packagedExecutable();

test("the packaged app starts and shows the round trip", async () => {
  test.skip(!executablePath, "no packaged app in dist/ (run `npm run package:dir`)");
  const { app, close } = await launch({ executablePath });
  try {
    const win = await app.firstWindow();
    await expect(win.getByTestId("home-summary")).toHaveText("3 items: hello.txt, jukpo-record.json, notes/");
    await win.screenshot({ path: "test-results/packaged.png" });
  } finally {
    await close();
  }
});

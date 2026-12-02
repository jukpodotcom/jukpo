import { spawn } from "node:child_process";
import { expect, test } from "@playwright/test";
import { launch } from "../support/launch";
import { windowUp } from "../support/ui";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const electronPath = require("electron") as string;

test("a second launch for the same user does not start: it exits, and the first keeps its window", async () => {
  const { app, home, userData, close } = await launch();
  try {
    const win = await app.firstWindow();
    await windowUp(win);
    // The process is started here, so it is this test's to wait for and, if it hangs, to stop.
    const second = spawn(
      electronPath,
      [".", `--user-data-dir=${userData}`, ...(process.env["CI"] ? ["--no-sandbox"] : [])],
      { env: { ...process.env, JUKPO_HOME: home }, stdio: "ignore" },
    );
    const exited = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        second.kill();
        resolve(null);
      }, 15_000);
      second.on("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    expect(exited).toBe(0);
    expect(app.windows()).toHaveLength(1);
  } finally {
    await close();
  }
});

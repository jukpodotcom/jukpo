/**
 * The tutor's thinking once it has settled ("Thought for 12 s", closed and open), in both themes, into
 * test-results/screens/99-thinking-settled[-open]-<theme>.png. The real ThinkingNotes is drawn on a page of the
 * screens' own (fixtures/thinking-settled.tsx), served by Vite with the window's theme and opened in Electron at the
 * screens' size and scale, because the window shows this state only once the tutor's reply passes it on.
 */
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { _electron as electron, expect, test, type Page } from "@playwright/test";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { createServer, type ViteDevServer } from "vite";
import { THEMES, scaled } from "../support/screens";
import { scratchDir } from "../support/scratch";

const FIXTURES = resolve("tests/screens/fixtures");

/** One window, sandboxed, on the URL it is given: nothing of Jukpo's main process. */
const MAIN = `const { app, BrowserWindow } = require("electron");
app.whenReady().then(() =>
  new BrowserWindow({
    width: 1440,
    height: 900,
    webPreferences: { sandbox: true, contextIsolation: true },
  }).loadURL(process.env.FIXTURE_URL),
);
app.on("window-all-closed", () => app.quit());
`;

let server: ViteDevServer;
test.beforeAll(async () => {
  server = await createServer({
    root: FIXTURES,
    configFile: false,
    logLevel: "error",
    plugins: [react(), tailwind()],
    server: { host: "127.0.0.1", port: 0, fs: { allow: [resolve(".")] } },
  });
  await server.listen();
});
test.afterAll(async () => server?.close());

async function snap(win: Page, name: string, theme: string) {
  await win.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await win.screenshot({ path: `test-results/screens/${name}-${theme}.png` });
}

for (const [scheme, theme] of THEMES) {
  test(`the tutor's thinking, settled, in ${theme}`, async () => {
    const scratch = await scratchDir("jukpo-screens-settled-");
    const main = join(scratch, "main.cjs");
    await writeFile(main, MAIN);
    const url = `${server.resolvedUrls!.local[0]}thinking-settled.html`;
    const app = await electron.launch({
      args: [main, `--user-data-dir=${join(scratch, "data")}`],
      env: { ...process.env, FIXTURE_URL: url },
    });
    try {
      const win = await app.firstWindow();
      await scaled(app, win);
      await win.emulateMedia({ colorScheme: scheme });
      await win.reload();
      const toggle = win.getByTestId("thinking-toggle");
      await expect(toggle).toHaveText("Thought for 12 s");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(win.getByTestId("thinking-panel")).toBeHidden();
      await win.mouse.move(1400, 880);
      await snap(win, "99-thinking-settled", theme);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(win.getByTestId("thinking-panel")).toBeVisible();
      await win.mouse.move(1400, 880);
      await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await snap(win, "99-thinking-settled-open", theme);
    } finally {
      await app.close();
    }
  });
}

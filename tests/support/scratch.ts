/**
 * Throwaway folders for the Playwright suites. `scratchDir` makes one under the
 * system temp folder and removes it when the test process ends, so a test that
 * fails, times out or forgets to clean up no longer leaves its home in /tmp.
 * A test may still remove its own folder sooner; removing twice is harmless.
 */
import { mkdtemp } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made = new Set<string>();
let hooked = false;

export async function scratchDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  made.add(dir);
  if (!hooked) {
    hooked = true;
    process.on("exit", () => {
      for (const d of made) rmSync(d, { recursive: true, force: true });
    });
  }
  return dir;
}

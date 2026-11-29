// Runs the `main` e2e project as SHARDS parallel Playwright runs, each on its own virtual display (scripts/on-display.mjs).
// Why: one Xvfb is a single process that every worker's window draws through; on one display, 4 or 8 workers take the same
// wall time (about 9.5 min here), while two displays with 4 workers each take about 7.8 and three take 5.5 to 7.3, but with more load-sensitive flakes (timeouts in first-bank, round-end, rich). Two is the default.
// JUKPO_E2E_SHARDS overrides the count (1 = a single run, as before). Any extra arguments go to every shard.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const shards = Math.max(1, Number(process.env.JUKPO_E2E_SHARDS ?? 2));
const extra = process.argv.slice(2);

const runShard = (n) =>
  new Promise((resolve) => {
    const args = ["scripts/on-display.mjs", "npx", "playwright", "test", "--project=main", `--workers=${Math.floor(9 / shards)}`, ...(shards > 1 ? [`--shard=${n}/${shards}`, "--reporter=line"] : []), ...extra];
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    const tag = shards > 1 ? `[shard ${n}/${shards}] ` : "";
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on("line", (line) => console.log(tag + line));
    child.on("close", (code) => resolve(code ?? 1));
  });

const codes = await Promise.all(Array.from({ length: shards }, (_, i) => runShard(i + 1)));
process.exit(codes.every((c) => c === 0) ? 0 : 1);

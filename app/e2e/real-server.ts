// Playwright fixture spawning a real @jukpo/server process backed by embedded-postgres.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import path from "node:path";
import { test as base } from "@playwright/test";
import { startPostgres, type ThrowawayPostgres } from "../../server/src/throwaway-postgres";

export type RunningServer = {
  origin: string;
  setupCode: string;
  stop: () => Promise<void>;
  /** Starts the stopped Server again on the same address and database, as after an outage. */
  start: () => Promise<void>;
};

const serverEntry = path.resolve(import.meta.dirname, "../../server/dist/index.js");
const startupTimeoutMs = 15_000;

export const test = base.extend<{ startServer: () => Promise<RunningServer> }, { pg: ThrowawayPostgres }>({
  pg: [
    async ({}, use) => {
      const pg = await startPostgres();
      try {
        await use(pg);
      } finally {
        await pg.stop();
      }
    },
    { scope: "worker" },
  ],

  startServer: async ({ pg }, use) => {
    const started: RunningServer[] = [];
    try {
      await use(async () => {
        const server = await spawnServer(pg);
        started.push(server);
        return server;
      });
    } finally {
      await Promise.all(started.map((server) => server.stop()));
    }
  },
});

async function spawnServer(pg: ThrowawayPostgres): Promise<RunningServer> {
  const database = await pg.newDatabase();
  const port = await freePort();
  let child = await spawnOn(pg, database, port);
  const setupCode = child.setupCode;
  if (setupCode === undefined) {
    await stopChild(child.process);
    throw new Error("Server started listening without logging a setup code.");
  }
  return {
    origin: `http://127.0.0.1:${port}`,
    setupCode,
    stop: () => stopChild(child.process),
    async start() {
      if (child.process.exitCode === null && child.process.signalCode === null) return;
      child = await spawnOn(pg, database, port);
    },
  };
}

async function spawnOn(
  pg: ThrowawayPostgres,
  database: string,
  port: number,
): Promise<{ process: ChildProcess; setupCode: string | undefined }> {
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      PGHOST: "127.0.0.1",
      PGPORT: String(pg.port),
      PGUSER: pg.user,
      PGPASSWORD: pg.password,
      PGDATABASE: database,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    return { process: child, setupCode: await waitForReady(child) };
  } catch (error: unknown) {
    await stopChild(child);
    throw error;
  }
}

/** Resolves the setup code the Server logged, which a Server already set up has none of. */
function waitForReady(child: ChildProcess): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    let stderr = "";
    let code: string | undefined;

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Server did not become ready within ${startupTimeoutMs}ms: ${stderr}`));
    }, startupTimeoutMs);

    const onExit = (exitCode: number | null) => {
      cleanup();
      reject(new Error(`Server exited early (${exitCode}): ${stderr}`));
    };

    const onStderr = (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    };

    const onStdout = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim() === "") continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof parsed !== "object" || parsed === null) continue;
        const event = Reflect.get(parsed, "event");
        if (event === "setup_code") {
          const found = Reflect.get(parsed, "setupCode");
          if (typeof found === "string") code = found;
        }
        if (event === "server_listening") {
          cleanup();
          resolve(code);
          return;
        }
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      child.off("exit", onExit);
      child.stderr?.off("data", onStderr);
      child.stdout?.off("data", onStdout);
    };

    child.once("exit", onExit);
    child.stderr?.on("data", onStderr);
    child.stdout?.on("data", onStdout);
  });
}

function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const forceKill = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(forceKill);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(address)));
    });
  });
}

import { expect, it } from "vitest";
import { excerpt, Fault } from "./fault";
import { FakeChild, fakeLauncher } from "./fakes";
import { createLauncher, resolveShim } from "./launcher";

it("starts a program with no shell, in the folder it is given, and a process can be killed", async () => {
  const { launcher, spawned } = fakeLauncher();
  const proc = await launcher.start("/bin/tool", ["a", "b c"], "/work");
  expect(spawned[0]).toMatchObject({ program: "/bin/tool", args: ["a", "b c"], cwd: "/work" });
  proc.kill();
  expect(await proc.exited).toBeNull();
  expect(spawned[0]?.child.signals).toEqual(["SIGTERM"]);
  proc.kill(); // after the end: a no-op
  expect(spawned[0]?.child.signals).toEqual(["SIGTERM"]);
});

it("killAll leaves no process behind", async () => {
  const { launcher, spawned } = fakeLauncher();
  await launcher.start("a", [], "/w");
  await launcher.start("b", [], "/w");
  await launcher.killAll();
  expect(spawned.map((s) => s.child.signals)).toEqual([["SIGTERM"], ["SIGTERM"]]);
});

it("killAll insists with SIGKILL on a process that ignores SIGTERM, and waits for it to go", async () => {
  const { launcher, spawned } = fakeLauncher(({ program, child }) => {
    child.stubborn = program === "stuck";
  });
  await launcher.start("stuck", [], "/w");
  await launcher.start("polite", [], "/w");
  const started = Date.now();
  await launcher.killAll(50);
  expect(spawned[0]?.child.signals).toEqual(["SIGTERM", "SIGKILL"]);
  expect(spawned[1]?.child.signals).toEqual(["SIGTERM"]);
  expect(spawned[0]?.child.closed).toBe(true);
  expect(Date.now() - started).toBeLessThan(1000);
});

it(
  "killAll waits for a spawn still under way and ends that process too; a " +
    "start asked after it is refused and spawns nothing",
  async () => {
    let started!: () => void;
    const gate = new Promise<void>((resolve) => (started = resolve));
    const children: FakeChild[] = [];
    const launcher = createLauncher(() => {
      const child = new FakeChild(children.length === 0 ? gate : undefined);
      children.push(child);
      return child as never;
    });
    const starting = launcher.start("slow", [], "/w").catch((e: unknown) => e);
    const killing = launcher.killAll();
    started();
    await killing;
    expect(children[0]?.signals).toEqual(["SIGTERM"]);
    expect(children[0]?.closed).toBe(true);
    expect(String(await starting)).toMatch(/^Fault: STOPPED/);
    await expect(launcher.start("late", [], "/w")).rejects.toThrow(/^STOPPED: /);
    expect(children).toHaveLength(1);
  },
);

it("a process whose start is still under way when killAll gives up waiting is ended as soon as it starts", async () => {
  let started!: () => void;
  const gate = new Promise<void>((resolve) => (started = resolve));
  const child = new FakeChild(gate);
  const launcher = createLauncher(() => child as never);
  const starting = launcher.start("slow", [], "/w").catch((e: unknown) => e);
  await launcher.killAll(10);
  started();
  expect(String(await starting)).toMatch(/^Fault: STOPPED/);
  expect(child.signals).toEqual(["SIGTERM"]);
});

it("on Windows a kill ends the whole tree with taskkill, and the child itself is not signalled", async () => {
  const killed: number[] = [];
  const { launcher, spawned } = fakeLauncher(
    ({ child }) => {
      child.pid = 4242;
    },
    { platform: "win32", killTree: (pid) => killed.push(pid) },
  );
  const proc = await launcher.start("codex.exe", [], "C:\\w");
  proc.kill();
  expect(killed).toEqual([4242]);
  expect(spawned[0]?.child.signals).toEqual([]);
  proc.hardKill();
  expect(killed).toEqual([4242, 4242]);
});

it("a program that cannot start rejects with its errno and not its path", async () => {
  const error = await createLauncher()
    .start("/no/such/jukpo-tool", [], "/")
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Fault);
  expect((error as Fault).message).toBe("FAILED: Cannot start jukpo-tool: ENOENT");
});

it("excerpts are one line, short, and hide absolute paths but not addresses", () => {
  const text = "failed at /home/kay/.claude/x.json\n  and C:\\Users\\kay\\a.txt, see https://example.com/docs/a";
  expect(excerpt(text)).toBe("failed at <path> and <path>, see https://example.com/docs/a");
  expect(excerpt("x".repeat(500))).toHaveLength(301);
});

const SHIM =
  `@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nIF EXIST ` +
  `"%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET ` +
  `"_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title ` +
  `%COMSPEC% & "%_prog%"  ` +
  `"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n`;

it("an npm shim is run as node plus its script, never through cmd.exe", async () => {
  expect(resolveShim(SHIM, "C:\\npm", () => false)).toEqual({
    program: "node",
    script: "C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js",
  });
  expect(resolveShim(SHIM, "C:\\npm", () => true)?.program).toBe("C:\\npm\\node.exe");
  expect(resolveShim("@echo off\r\necho hi", "C:\\npm")).toBeNull();
  const { launcher, spawned } = fakeLauncher(() => undefined, {
    platform: "win32",
    readShim: () => SHIM,
    fileExists: () => false,
    env: { Path: "C:\\Windows" },
    home: "C:\\Users\\a",
  });
  await launcher.start("C:\\npm\\codex.cmd", ["app-server", "-c", "x=1"], "C:\\w");
  expect(spawned[0]?.program).toBe("node");
  expect(spawned[0]?.args).toEqual(["C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.js", "app-server", "-c", "x=1"]);
  const odd = createLauncher(undefined, { platform: "win32", readShim: () => "echo hi" });
  await expect(odd.start("C:\\npm\\x.cmd", [], "C:\\")).rejects.toThrow(/without a shell/);
});

it("a child gets the CLI's folder and the usual Node folders on its PATH", async () => {
  const seen: NodeJS.ProcessEnv[] = [];
  const real = createLauncher(
    (_p, _a, o) => {
      seen.push(o.env);
      return new FakeChild() as never;
    },
    { platform: "linux", env: { PATH: "/usr/bin", KEEP: "1" }, home: "/h" },
  );
  await real.start("/h/.nvm/versions/node/v22/bin/codex", [], "/w");
  expect(seen[0]?.["PATH"]?.startsWith("/h/.nvm/versions/node/v22/bin:/usr/bin:")).toBe(true);
  expect(seen[0]?.["KEEP"]).toBe("1");
});

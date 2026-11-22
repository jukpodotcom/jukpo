import { expect, it } from "vitest";
import { excerpt, Fault } from "./fault";
import { fakeLauncher } from "./fakes";
import { createLauncher } from "./launcher";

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
  const { launcher, spawned } = fakeLauncher(({ program, child }) => { child.stubborn = program === "stuck"; });
  await launcher.start("stuck", [], "/w");
  await launcher.start("polite", [], "/w");
  const started = Date.now();
  await launcher.killAll(50);
  expect(spawned[0]?.child.signals).toEqual(["SIGTERM", "SIGKILL"]);
  expect(spawned[1]?.child.signals).toEqual(["SIGTERM"]);
  expect(spawned[0]?.child.closed).toBe(true);
  expect(Date.now() - started).toBeLessThan(1000);
});

it("on Windows a kill ends the whole tree with taskkill, and the child itself is not signalled", async () => {
  const killed: number[] = [];
  const { launcher, spawned } = fakeLauncher(({ child }) => { child.pid = 4242; }, { platform: "win32", killTree: (pid) => killed.push(pid) });
  const proc = await launcher.start("codex.exe", [], "C:\\w");
  proc.kill();
  expect(killed).toEqual([4242]);
  expect(spawned[0]?.child.signals).toEqual([]);
  proc.hardKill();
  expect(killed).toEqual([4242, 4242]);
});

it("a program that cannot start rejects with its errno and not its path", async () => {
  const error = await createLauncher().start("/no/such/jukpo-tool", [], "/").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Fault);
  expect((error as Fault).message).toBe("FAILED: Cannot start jukpo-tool: ENOENT");
});

it("excerpts are one line, short, and hide absolute paths but not addresses", () => {
  const text = "failed at /home/kay/.claude/x.json\n  and C:\\Users\\kay\\a.txt, see https://example.com/docs/a";
  expect(excerpt(text)).toBe("failed at <path> and <path>, see https://example.com/docs/a");
  expect(excerpt("x".repeat(500))).toHaveLength(301);
});

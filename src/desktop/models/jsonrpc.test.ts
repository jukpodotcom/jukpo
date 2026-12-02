import { describe, expect, it, vi } from "vitest";
import { FakeChild, peer } from "./fakes";
import { Fault } from "./fault";
import { RpcError, RpcPeer } from "./jsonrpc";

const live = () => new AbortController().signal;
const connect = (name = "The agent") => {
  const child = new FakeChild();
  return { child, rpc: new RpcPeer(child, name) };
};

describe("JSON-RPC over a child's streams", () => {
  it("matches answers to requests by id, whatever order they come in, and skips log lines", async () => {
    const { child, rpc } = connect();
    const seen: unknown[] = [];
    peer(child, (m, io) => {
      seen.push(m.method);
      if (m.method === "one") setTimeout(() => io.reply(m.id, "first"), 20);
      else io.reply(m.id, "second");
    });
    child.stdout.write("starting up... not json\n");
    const [a, b] = await Promise.all([rpc.request("one", {}, live()), rpc.request("two", {}, live())]);
    expect([a, b]).toEqual(["first", "second"]);
    expect(seen).toEqual(["one", "two"]);
  });

  it("an error answer is an RpcError with its code and message", async () => {
    const { child, rpc } = connect();
    peer(child, (m, io) => io.fail(m.id, -32000, "Authentication required"));
    const error = await rpc.request("session/new", {}, live()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect(error).toMatchObject({ code: -32000, message: "Authentication required" });
  });

  it(
    "notifications go to onNotification; a request from the peer is answered by " + "onRequest, or 'not offered'",
    async () => {
      const { child, rpc } = connect();
      const notes: unknown[] = [];
      rpc.onNotification = (method, params) => notes.push([method, params]);
      rpc.onRequest = (method) => {
        if (method === "ask") return { ok: true };
        throw new RpcError(-32601, `${method} is not offered`);
      };
      const answers: Record<string, unknown>[] = [];
      peer(child, (m) => {
        if (m.method === undefined) answers.push(m as Record<string, unknown>);
      });
      child.say({ method: "update", params: { n: 1 } });
      child.say({ id: "x", method: "ask", params: {} });
      child.say({ id: 7, method: "terminal/create", params: {} });
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      expect(notes).toEqual([["update", { n: 1 }]]);
      expect(answers).toHaveLength(2);
      expect(answers).toEqual(
        expect.arrayContaining([
          { jsonrpc: "2.0", id: "x", result: { ok: true } },
          { jsonrpc: "2.0", id: 7, error: { code: -32601, message: "terminal/create is not offered" } },
        ]),
      );
    },
  );

  it("a request settles with the signal's reason when it aborts, and a late answer changes nothing", async () => {
    const { child, rpc } = connect();
    peer(child, () => undefined);
    const controller = new AbortController();
    const waiting = rpc.request("slow", {}, controller.signal);
    controller.abort(new Fault("TIMEOUT", "too slow"));
    await expect(waiting).rejects.toThrow("TIMEOUT: too slow");
    child.say({ id: 1, result: "late" });
    await expect(rpc.request("x", {}, AbortSignal.abort(new Fault("STOPPED", "Stopped.")))).rejects.toThrow("STOPPED");
  });

  it("a peer that leaves explains itself with its stderr, paths hidden, and pending requests fail", async () => {
    const { child, rpc } = connect("Codex");
    const waiting = rpc.request("initialize", {}, live());
    child.stderr.write("error: cannot open /home/kay/.codex/config.toml\n");
    child.end(1);
    const error = await waiting.catch((e: unknown) => e);
    expect((error as Fault).message).toBe("FAILED: Codex stopped without answering: error: cannot open <path>");
    expect(await rpc.gone).toBe(error);
  });
});

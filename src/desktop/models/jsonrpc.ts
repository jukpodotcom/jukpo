/**
 * JSON-RPC 2.0 over a child's standard input and output, one message per
 * line: the transport under Codex's app-server and Antigravity's ACP agent.
 *
 * Hides: framing, request ids, telling an answer from a notification from a
 * request from the peer, a log line on stdout that is not a message, and why
 * a peer that went away did (what it wrote on stderr, with paths hidden). It
 * knows no method: what a protocol's notifications mean and what its requests
 * are owed belong to the protocol, which sets `onNotification` and `onRequest`.
 *
 * Why this and not @agentclientprotocol/sdk: Codex needs the same transport
 * and is not ACP, so the module exists either way; the ACP client Jukpo needs
 * is four calls (initialize, session/new, session/prompt, session/cancel) with
 * every client capability refused, which the SDK's connection would only wrap
 * again, and it would be one more dependency in the main process.
 *
 * A caller may rely on: `request` settles exactly once: with the result, with
 * an `RpcError` for an error answer, with the signal's reason if it aborts
 * (the deadline and stop are one signal), or with the `gone` fault if the
 * peer ends first. A request from the peer that nobody handles is answered
 * "method not found".
 */
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { isObject } from "../../core/record/schema";
import { excerpt, Fault } from "./fault";

const NOT_OFFERED = -32601;

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "RpcError";
  }
}

type Json = Record<string, unknown>;

export class RpcPeer {
  onNotification: (method: string, params: unknown) => void = () => undefined;
  onRequest: (method: string, params: unknown) => unknown = (method) => {
    throw new RpcError(NOT_OFFERED, `${method} is not offered`);
  };
  /** Resolves when the peer's output ends: the fault that explains it. */
  readonly gone: Promise<Fault>;

  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();

  constructor(
    private readonly pipes: { stdin: Writable; stdout: Readable; stderr: Readable },
    name: string,
  ) {
    let said = "";
    pipes.stderr.on("data", (chunk: Buffer | string) => {
      said = (said + chunk.toString()).slice(-4000);
    });
    const stderrEnded = new Promise<void>((resolve) => {
      pipes.stderr.once("close", resolve);
      pipes.stderr.once("end", resolve);
    });
    const lines = createInterface({ input: pipes.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => this.receive(line));
    this.gone = new Promise<Fault>((resolve) => {
      lines.once("close", () => {
        void Promise.race([stderrEnded, new Promise((r) => setTimeout(r, 200).unref())]).then(() => {
          const why = excerpt(said);
          const fault = new Fault(
            "FAILED",
            why ? `${name} stopped without answering: ${why}` : `${name} stopped without answering.`,
          );
          for (const waiting of this.pending.values()) waiting.reject(fault);
          this.pending.clear();
          resolve(fault);
        });
      });
    });
  }

  /**
   * A promise that rejects with `gone`'s fault when the peer ends and never settles otherwise: one more thing for a
   * protocol to race its own outcome against.
   */
  dies(): Promise<never> {
    const dead = this.gone.then((fault): never => {
      throw fault;
    });
    dead.catch(() => undefined); // losing the race is not an unhandled rejection
    return dead;
  }

  request(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    if (signal.aborted) return Promise.reject(signal.reason);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => {
          signal.removeEventListener("abort", onAbort);
          resolve(v);
        },
        reject: (e) => {
          signal.removeEventListener("abort", onAbort);
          reject(e);
        },
      });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private send(message: Json): void {
    this.pipes.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // a log line on stdout
    }
    if (!isObject(message)) return;
    const { id, method } = message;
    if (typeof method === "string") {
      if (id === undefined || id === null) this.safely(() => this.onNotification(method, message["params"]));
      else void this.answerPeer(id, method, message["params"]);
      return;
    }
    if (typeof id !== "number") return;
    const waiting = this.pending.get(id);
    if (!waiting) return;
    this.pending.delete(id);
    const error = message["error"];
    if (isObject(error))
      waiting.reject(
        new RpcError(
          typeof error["code"] === "number" ? error["code"] : -32603,
          typeof error["message"] === "string" && error["message"] ? error["message"] : "it gave no reason",
          error["data"],
        ),
      );
    else waiting.resolve(message["result"] ?? null);
  }

  private async answerPeer(id: unknown, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.onRequest(method, params);
      this.send({ jsonrpc: "2.0", id, result: result ?? null });
    } catch (e) {
      const error =
        e instanceof RpcError ? { code: e.code, message: e.message } : { code: -32603, message: "internal error" };
      this.send({ jsonrpc: "2.0", id, error });
    }
  }

  private safely(run: () => void): void {
    try {
      run();
    } catch {
      // A protocol's handler settles its own promises; one that throws must not end the reading.
    }
  }
}

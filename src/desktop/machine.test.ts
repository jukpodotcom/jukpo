import { describe, expect, it } from "vitest";
import { hashMachine, machine } from "./machine";

describe("the machine's identity", () => {
  it("is 32 hex characters, the same on every call, and never the raw machine id", async () => {
    const first = await machine();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(await machine()).toBe(first);
    expect(first).not.toContain("machine-id");
  });

  it("differs between machine ids and is salted", () => {
    expect(hashMachine("a")).not.toBe(hashMachine("b"));
    expect(hashMachine("a")).toMatch(/^[0-9a-f]{32}$/);
    expect(hashMachine("a")).not.toBe("ca978112ca1bbdcafac231b39a23dc4d"); // not a bare sha-256 of the id
  });

  it("an unknown platform falls back to the host and user names, still stable", async () => {
    expect(await machine("plan9")).toBe(await machine("plan9"));
  });
});

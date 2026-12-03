import { describe, expect, it } from "vitest";
import { ASKS, TARGET_KINDS } from "../types";
import { CARRIERS, CHECK_ASKS, FITS, PRACTICE_ASKS, askFor, asksOf, carries, targetKindOf } from "./catalogue";
import { BANK_ROWS } from "../teaching/bank";

describe("the catalogue of question types", () => {
  it("is whole: every type has a mechanic and a rule in the bank prompt, every kind of content two types", () => {
    const contract = BANK_ROWS.map((row) => row.prompt.contract).join("\n");
    for (const asks of PRACTICE_ASKS) {
      expect(CARRIERS[asks].length, asks).toBeGreaterThan(0);
      expect(contract, asks).toContain(`- ${asks}: `);
    }
    for (const asks of ASKS) expect(CARRIERS[asks].length, asks).toBeGreaterThan(0);
    for (const kind of TARGET_KINDS) expect(FITS[kind].length, kind).toBeGreaterThanOrEqual(2);
    // The transfer case and the whole-idea question are on no kind of content: practice never asks them.
    expect(PRACTICE_ASKS).not.toContain("transfer");
    expect(PRACTICE_ASKS).not.toContain("whole");
  });

  it("never lets a why be a bare choice, nor a recall have options", () => {
    const choose = { form: "tap", shape: "choose" } as const;
    const reason = { ...choose, reason: "Because." };
    for (const asks of ["explain", "diagnose", "decide"] as const) {
      expect(carries(asks, choose), asks).toBe(false);
      expect(carries(asks, reason), asks).toBe(true);
    }
    expect(carries("recall", choose)).toBe(false);
    expect(carries("recall", { form: "fill", gaps: [{ kind: "text", accepted: ["a"] }] })).toBe(true);
    expect(carries("write", { form: "typed" })).toBe(false);
    expect(carries("write", { form: "typed", language: "python" })).toBe(true);
    expect(carries("teach", { form: "typed", language: "python" })).toBe(false);
  });

  it("lets a card's check be only a type the app can mark right after a card", () => {
    expect(CHECK_ASKS.every((asks) => CARRIERS[asks].some((m) => m !== "typed" && m !== "code"))).toBe(true);
  });

  it("narrows a word from disk to a type it knows, or none", () => {
    expect(asksOf("predict")).toBe("predict");
    expect(asksOf("apply")).toBeNull();
    expect(asksOf(undefined)).toBeNull();
  });

  it("narrows a target's kind from disk, taking an unknown one as the idea's usual kind", () => {
    expect(targetKindOf("distinction", "fact")).toBe("distinction");
    expect(targetKindOf("riddle", "fact")).toBe("term");
    expect(targetKindOf(undefined, "concept")).toBe("mechanism");
    expect(targetKindOf(3, "viewpoint")).toBe("tradeoff");
  });

  it("asks a target first its kind's best type, then the one its questions use least, best first", () => {
    expect(askFor("mechanism", [])).toBe("explain");
    expect(askFor("mechanism", ["explain"])).toBe("predict");
    expect(askFor("mechanism", ["explain", "predict", "diagnose", "critique"])).toBe("explain");
    expect(askFor("term", ["recall", "recall", "classify"])).toBe("teach");
  });
});

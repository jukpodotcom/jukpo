import { describe, expect, it } from "vitest";
import { calloutOf, calloutTypes, parseCalloutType } from "./callout";

describe("parseCalloutType", () => {
  it("reads every Obsidian type and alias, ignoring case, and nothing else", () => {
    for (const type of calloutTypes) expect(parseCalloutType(type.toUpperCase())).toBe(type);
    expect(["TLDR", "summary", "hint", "important", "check", "done", "help", "faq"].map(parseCalloutType)).toEqual([
      "abstract",
      "abstract",
      "tip",
      "tip",
      "success",
      "success",
      "question",
      "question",
    ]);
    expect(["caution", "attention", "fail", "missing", "error", "cite"].map(parseCalloutType)).toEqual([
      "warning",
      "warning",
      "failure",
      "failure",
      "danger",
      "quote",
    ]);
    expect(parseCalloutType("recipe")).toBeUndefined();
  });
});

describe("calloutOf", () => {
  it("reads a Callout's type, title, and fold, falling back to a plain Note", () => {
    expect(calloutOf({ calloutType: "bug", title: "Crash", fold: "closed" })).toEqual({
      type: "bug",
      title: "Crash",
      fold: "closed",
    });
    expect(calloutOf(undefined)).toEqual({ type: "note", title: "", fold: null });
    expect(calloutOf({ calloutType: "recipe", title: 3, fold: "sideways" })).toEqual({
      type: "note",
      title: "",
      fold: null,
    });
  });

  it("reads a Callout from before types by its emoji until a type replaces it", () => {
    const legacy = ["💡", "📌", "⚠️", "❗", "✅", "ℹ️", "🔥", "📝", "❤️", "🎉", "🦄"];
    expect(legacy.map((icon) => calloutOf({ icon }).type)).toEqual([
      "tip",
      "note",
      "warning",
      "danger",
      "success",
      "info",
      "danger",
      "note",
      "tip",
      "success",
      "note",
    ]);
    expect(calloutOf({ icon: "⚠️", calloutType: "note" }).type).toBe("warning");
    expect(calloutOf({ icon: null, calloutType: "quote" }).type).toBe("quote");
  });
});

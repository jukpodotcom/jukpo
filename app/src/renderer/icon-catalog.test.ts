import { describe, expect, it } from "vitest";
import { emojiIcons, lucideIconOf, lucideIcons, searchIconsPrioritized } from "./icon-catalog";

describe("icon-catalog", () => {
  it("resolves canonical Lucide icon names and aliases without duplicate entries", () => {
    const flask = lucideIconOf("flask-conical");
    expect(flask).toBeDefined();
    expect(flask?.kind).toBe("lucide");
    expect(flask?.node.length).toBeGreaterThan(0);

    // Aliases resolve to the same deduplicated icon choice.
    const home = lucideIconOf("home");
    const house = lucideIconOf("house");
    expect(home).toBeDefined();
    expect(house).toBe(home);

    const uniqueNames = new Set(lucideIcons.map((item) => item.name));
    expect(uniqueNames.size).toBe(lucideIcons.length);

    // Featured icons (including bar-chart3 and music/eighth-notes) stay pinned at the top of the catalog.
    const top40 = new Set(lucideIcons.slice(0, 40).map((item) => item.name));
    expect(top40.has("bar-chart3")).toBe(true);
    expect(top40.has(lucideIconOf("music")?.name ?? "")).toBe(true);
  });

  it("includes full Unicode emoji including flags and keycaps", () => {
    expect(emojiIcons.length).toBeGreaterThan(1500);
    expect(emojiIcons.some((item) => item.name === "🇺🇸")).toBe(true);
    expect(emojiIcons.some((item) => item.name === "1️⃣")).toBe(true);
  });

  it("prioritizes the active tab on search and supports multi-term and pasted emoji queries", () => {
    const defaultLucide = searchIconsPrioritized("", "lucide");
    expect(defaultLucide.every((item) => item.kind === "lucide")).toBe(true);

    const defaultEmoji = searchIconsPrioritized("", "emoji");
    expect(defaultEmoji.every((item) => item.kind === "emoji")).toBe(true);

    const lucideFirst = searchIconsPrioritized("star", "lucide");
    expect(lucideFirst[0]?.kind).toBe("lucide");
    expect(lucideFirst.some((item) => item.kind === "emoji")).toBe(true);

    const emojiFirst = searchIconsPrioritized("star", "emoji");
    expect(emojiFirst[0]?.kind).toBe("emoji");
    expect(emojiFirst.some((item) => item.kind === "lucide")).toBe(true);

    const multiTerm = searchIconsPrioritized("flask conical", "lucide");
    expect(multiTerm.some((item) => item.name === "flask-conical")).toBe(true);

    const pasted = searchIconsPrioritized("  🚀  ", "emoji");
    expect(pasted[0]?.name).toBe("🚀");
    expect(pasted.filter((item) => item.name === "🚀")).toHaveLength(1);
  });
});

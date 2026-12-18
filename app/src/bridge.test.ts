import { describe, expect, it } from "vitest";
import {
  formatLetterIcon,
  initialOf,
  isEmojiIcon,
  isItemIcon,
  isNewcomer,
  isNonEmptyBytes,
  isOptionalRecentPageFilter,
  isOptionalSpaceLook,
  isOrigin,
  isRecoveryWords,
  isServerSetup,
  isSpaceLookChange,
  isTreeItem,
  isUserChange,
  isWebAddress,
  isWorkspaceEvent,
  parseEmojiIcon,
  parseLetterIcon,
} from "./bridge";

const twelveWords = [
  "amber",
  "anchor",
  "apple",
  "arrow",
  "aspen",
  "basil",
  "beacon",
  "birch",
  "bramble",
  "breeze",
  "brook",
  "cabin",
];

describe("bridge validators", () => {
  it("accepts allowed server origins and rejects non-origins or insecure remote HTTP", () => {
    expect(isOrigin("https://notes.example.com")).toBe(true);
    expect(isOrigin("https://notes.example.com:8443")).toBe(true);
    expect(isOrigin("http://localhost:3000")).toBe(true);
    expect(isOrigin("http://127.0.0.1:4123")).toBe(true);
    expect(isOrigin("http://[::1]:4123")).toBe(true);

    expect(isOrigin("http://notes.example.com")).toBe(false);
    expect(isOrigin("https://notes.example.com/")).toBe(false);
    expect(isOrigin("https://notes.example.com/path")).toBe(false);
    expect(isOrigin("ftp://notes.example.com")).toBe(false);
    expect(isOrigin(123)).toBe(false);
  });

  it("accepts only the User changes an Admin can make", () => {
    for (const change of ["make-admin", "remove-admin", "disable", "enable", "delete", "restore"]) {
      expect(isUserChange(change)).toBe(true);
    }
    for (const value of ["admin", "Delete", "", null, undefined, 1, ["delete"]]) {
      expect(isUserChange(value)).toBe(false);
    }
  });

  it("allows only https:// URLs in isWebAddress", () => {
    expect(isWebAddress("https://github.com/jukpodotcom/jukpo")).toBe(true);
    expect(isWebAddress("http://github.com/jukpodotcom/jukpo")).toBe(false);
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("file:///etc/passwd")).toBe(false);
    expect(isWebAddress(42)).toBe(false);
  });

  it("validates 12-word recovery keys", () => {
    expect(isRecoveryWords(twelveWords)).toBe(true);
    expect(isRecoveryWords(twelveWords.slice(0, 11))).toBe(false);
    expect(isRecoveryWords([...twelveWords, "cedar"])).toBe(false);
    expect(isRecoveryWords(["", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(["two words", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(["123", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(["foo-bar", ...twelveWords.slice(1)])).toBe(false);
    expect(isRecoveryWords(twelveWords.join(" "))).toBe(false);
  });

  it("validates Newcomer and ServerSetup with exact keys", () => {
    const newcomer = {
      username: "ada",
      displayName: "Ada Lovelace",
      password: "correct horse battery staple",
      recoveryKey: twelveWords,
    };
    expect(isNewcomer(newcomer)).toBe(true);
    expect(isNewcomer({ ...newcomer, extra: true })).toBe(false);
    expect(isNewcomer({ ...newcomer, recoveryKey: twelveWords.slice(0, 5) })).toBe(false);
    expect(isNewcomer(null)).toBe(false);

    const setup = {
      setupCode: "SETUP-123",
      serverName: "Family Notes",
      admin: newcomer,
    };
    expect(isServerSetup(setup)).toBe(true);
    expect(isServerSetup({ ...setup, extra: "no" })).toBe(false);
    expect(isServerSetup({ ...setup, admin: { ...newcomer, username: 42 } })).toBe(false);
  });

  it("validates workspace items, space looks, icons, and workspace events", () => {
    expect(isTreeItem({ kind: "folder", id: "f1" })).toBe(true);
    expect(isTreeItem({ kind: "note", id: "n1" })).toBe(true);
    expect(isTreeItem({ kind: "space", id: "s1" })).toBe(false);
    expect(isTreeItem({ kind: "note", id: "" })).toBe(false);
    expect(isTreeItem({ kind: "note", id: "n1", extra: true })).toBe(false);

    expect(isEmojiIcon("🚀")).toBe(true);
    expect(isEmojiIcon("👨‍👩‍👧")).toBe(true);
    expect(isEmojiIcon("🇺🇸")).toBe(true);
    expect(isEmojiIcon("1️⃣")).toBe(true);
    expect(isEmojiIcon("#️⃣")).toBe(true);
    expect(isEmojiIcon("🚀🚀")).toBe(false);
    expect(isEmojiIcon("🇺🇸🇬🇧")).toBe(false);
    expect(isEmojiIcon("abc")).toBe(false);
    expect(parseEmojiIcon("  🌿  ")).toBe("🌿");
    expect(parseEmojiIcon("  🇺🇸  ")).toBe("🇺🇸");
    expect(parseEmojiIcon("not-emoji")).toBeNull();

    expect(formatLetterIcon("gg")).toBe("letter:GG");
    expect(formatLetterIcon("  a b c ")).toBe("letter:AB");
    expect(formatLetterIcon("ßa")).toBe("letter:SS");
    expect(formatLetterIcon(`a${"\u0301".repeat(30)}`)).toBeNull();
    expect(formatLetterIcon("   ")).toBeNull();
    expect(parseLetterIcon("letter:gg")).toBe("GG");
    expect(parseLetterIcon("letter:X")).toBe("X");
    expect(parseLetterIcon("letter:ß")).toBe("SS");
    expect(parseLetterIcon("letter:ßß")).toBeNull();
    expect(parseLetterIcon("letter:ABC")).toBeNull();
    expect(parseLetterIcon(`letter:A${"\u0301".repeat(30)}`)).toBeNull();
    expect(parseLetterIcon("book")).toBeNull();
    expect(initialOf("🌿 Garden", "S")).toBe("🌿");
    expect(initialOf("  research", "S")).toBe("R");
    expect(initialOf("   ", "S")).toBe("S");

    expect(isItemIcon("book")).toBe(true);
    expect(isItemIcon("folder-star")).toBe(true);
    expect(isItemIcon("🌿")).toBe(true);
    expect(isItemIcon("🇺🇸")).toBe(true);
    expect(isItemIcon("1️⃣")).toBe(true);
    expect(isItemIcon("letter:GG")).toBe(true);
    expect(isItemIcon("letter:TOO-LONG")).toBe(false);
    expect(isItemIcon("UPPER")).toBe(false);
    expect(isItemIcon("")).toBe(false);

    expect(isSpaceLookChange({ name: "Work", color: "delft", icon: "briefcase" })).toBe(true);
    expect(isSpaceLookChange({ color: null, icon: null })).toBe(true);
    expect(isSpaceLookChange({ color: "neon" })).toBe(false);
    expect(isSpaceLookChange({ extra: 1 })).toBe(false);

    expect(isOptionalSpaceLook(undefined)).toBe(true);
    expect(isOptionalSpaceLook({ color: "moss", icon: "🌿" })).toBe(true);
    expect(isOptionalSpaceLook({ name: "NotAllowedHere" })).toBe(false);

    expect(isOptionalRecentPageFilter(undefined)).toBe(true);
    expect(isOptionalRecentPageFilter("all")).toBe(true);
    expect(isOptionalRecentPageFilter("you")).toBe(true);
    expect(isOptionalRecentPageFilter("other")).toBe(true);
    expect(isOptionalRecentPageFilter("unknown")).toBe(false);
    expect(isOptionalRecentPageFilter("")).toBe(false);
    expect(isOptionalRecentPageFilter(1)).toBe(false);

    expect(isWorkspaceEvent({ kind: "catalog-changed" })).toBe(true);
    expect(isWorkspaceEvent({ kind: "space-changed", spaceId: "s1" })).toBe(true);
    expect(isWorkspaceEvent({ kind: "space-changed", spaceId: "" })).toBe(false);
    expect(isWorkspaceEvent({ kind: "catalog-changed", extra: 1 })).toBe(false);

    const update = new Uint8Array([1, 2, 3]);
    expect(isWorkspaceEvent({ kind: "note-updated", spaceId: "s1", noteId: "n1", update })).toBe(true);
    expect(isWorkspaceEvent({ kind: "note-updated", spaceId: "s1", noteId: "", update })).toBe(false);
    expect(isWorkspaceEvent({ kind: "note-updated", spaceId: "s1", noteId: "n1", update: new Uint8Array() })).toBe(
      false,
    );
    expect(isWorkspaceEvent({ kind: "note-updated", spaceId: "s1", noteId: "n1", update: [1, 2, 3] })).toBe(false);
    expect(isWorkspaceEvent({ kind: "note-updated", spaceId: "s1", noteId: "n1", update, extra: 1 })).toBe(false);
    expect(isWorkspaceEvent({ kind: "comments-changed", spaceId: "s1", noteId: "n1" })).toBe(true);
    expect(isWorkspaceEvent({ kind: "comments-changed", spaceId: "s1", noteId: "" })).toBe(false);
    expect(isWorkspaceEvent({ kind: "comments-changed", spaceId: "s1", noteId: "n1", update })).toBe(false);
  });

  it("accepts only non-empty byte arrays in isNonEmptyBytes", () => {
    expect(isNonEmptyBytes(new Uint8Array([0]))).toBe(true);
    expect(isNonEmptyBytes(new Uint8Array())).toBe(false);
    expect(isNonEmptyBytes([1, 2])).toBe(false);
    expect(isNonEmptyBytes(new Uint16Array([1]))).toBe(false);
    expect(isNonEmptyBytes(new ArrayBuffer(2))).toBe(false);
    expect(isNonEmptyBytes("bytes")).toBe(false);
  });
});

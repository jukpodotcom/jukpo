import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMobileFiles } from "./files";

type NativeFake = {
  platform: string;
  cache: Map<string, string>;
  shared: { title?: string; files?: string[] }[];
  shareError: Error | undefined;
};

/** Stand-ins for the Capacitor platform, the cache folder, and the share sheet. */
const native = vi.hoisted((): NativeFake => ({ platform: "ios", cache: new Map(), shared: [], shareError: undefined }));

vi.mock("@capacitor/core", () => ({ Capacitor: { getPlatform: () => native.platform } }));

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE" },
  Encoding: { UTF8: "utf8" },
  Filesystem: {
    async writeFile({ path, data, encoding }: { path: string; data: string; encoding?: string }) {
      if (encoding !== "utf8") throw new Error("Markdown must be written as UTF-8 text");
      native.cache.set(path, data);
      return { uri: `file:///CACHE/${path}` };
    },
    async rmdir({ path }: { path: string }) {
      for (const key of [...native.cache.keys()]) {
        if (key.startsWith(`${path}/`)) native.cache.delete(key);
      }
    },
  },
}));

vi.mock("@capacitor/share", () => ({
  Share: {
    async share(options: { title?: string; files?: string[] }) {
      native.shared.push(options);
      if (native.shareError !== undefined) throw native.shareError;
      return {};
    },
  },
}));

beforeEach(() => {
  native.platform = "ios";
  native.cache.clear();
  native.shared.length = 0;
  native.shareError = undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createMobileFiles().saveMarkdown", () => {
  it("hands one .md file to the share sheet, keeping only the latest export in the cache", async () => {
    const files = createMobileFiles();
    expect(await files.saveMarkdown("Ridge survey", "# Old")).toEqual({ kind: "saved" });
    expect(await files.saveMarkdown("Ridge survey.md", "# Ridge survey\n\nNotes")).toEqual({ kind: "saved" });

    expect([...native.cache.values()]).toEqual(["# Ridge survey\n\nNotes"]);
    const [path] = [...native.cache.keys()];
    expect(path).toMatch(/^exported\/[0-9a-f-]{36}\/Ridge survey\.md$/);
    expect(native.shared.at(-1)).toEqual({ title: "Ridge survey.md", files: [`file:///CACHE/${path}`] });
  });

  it("answers cancelled when the sheet is closed, and passes on any other failure", async () => {
    const files = createMobileFiles();
    native.shareError = new Error("Share canceled");
    expect(await files.saveMarkdown("Plan", "x")).toEqual({ kind: "cancelled" });
    native.shareError = new Error("No space left");
    await expect(files.saveMarkdown("Plan", "x")).rejects.toThrow("No space left");
  });

  it("downloads the file in a plain browser", async () => {
    native.platform = "web";
    const link = { href: "", download: "", click: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link });
    vi.stubGlobal("URL", { createObjectURL: () => "blob:export", revokeObjectURL: vi.fn() });

    expect(await createMobileFiles().saveMarkdown("Plan", "# Plan")).toEqual({ kind: "saved" });
    expect(link).toMatchObject({ href: "blob:export", download: "Plan.md" });
    expect(link.click).toHaveBeenCalledOnce();
    expect(native.shared).toEqual([]);
  });
});

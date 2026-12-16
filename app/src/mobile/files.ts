// Mobile FilesBridge: hands exported Markdown to the OS share sheet, whose "Save to Files" lets the User choose where
// it goes, as Desktop's save dialog does; a plain browser downloads it instead.
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import type { FilesBridge } from "../bridge";
import { safeMarkdownFilename } from "../safe-extensions";

/** The cache folder holding the one export most recently handed to the share sheet. */
const exportedPath = "exported";

export function createMobileFiles(): FilesBridge {
  return {
    async saveMarkdown(suggestedName, markdown) {
      const name = safeMarkdownFilename(suggestedName);
      if (Capacitor.getPlatform() === "web") {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
        return { kind: "saved" };
      }
      await Filesystem.rmdir({ path: exportedPath, directory: Directory.Cache, recursive: true }).catch(
        () => undefined,
      );
      const { uri } = await Filesystem.writeFile({
        path: `${exportedPath}/${crypto.randomUUID()}/${name}`,
        data: markdown,
        encoding: Encoding.UTF8,
        directory: Directory.Cache,
        recursive: true,
      });
      try {
        await Share.share({ title: name, files: [uri] });
        return { kind: "saved" };
      } catch (error: unknown) {
        if (isShareCancelled(error)) return { kind: "cancelled" };
        throw error;
      }
    },
  };
}

/** The share plugins reject with "Share canceled" when the person closes the sheet without choosing anything. */
export function isShareCancelled(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

// Mobile FilesBridge: hands exported Markdown to the OS share sheet, whose "Save to Files" lets the User choose where
// it goes, as Desktop's save dialog does; a plain browser downloads it instead.
import { Capacitor } from "@capacitor/core";
import { Encoding } from "@capacitor/filesystem";
import type { FilesBridge } from "../bridge";
import { safeMarkdownFilename } from "../safe-extensions";
import { downloadInBrowser, shareCopy } from "./share-sheet";

/** The cache folder holding the one export most recently handed to the share sheet. */
const exportedPath = "exported";

export function createMobileFiles(): FilesBridge {
  return {
    async saveMarkdown(suggestedName, markdown) {
      const name = safeMarkdownFilename(suggestedName);
      if (Capacitor.getPlatform() === "web") {
        downloadInBrowser(name, new Blob([markdown], { type: "text/markdown" }));
        return { kind: "saved" };
      }
      const outcome = await shareCopy(exportedPath, name, markdown, Encoding.UTF8);
      return outcome === "cancelled" ? { kind: "cancelled" } : { kind: "saved" };
    },
  };
}

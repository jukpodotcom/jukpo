// Hands a file to the OS share sheet on native Mobile, or triggers a download in a plain browser.
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

/** Writes `data` as the one file in `Cache/<folder>` and opens the OS share sheet for it. */
export async function shareCopy(
  folder: string,
  name: string,
  data: string,
  encoding?: Encoding,
): Promise<"shared" | "cancelled"> {
  await Filesystem.rmdir({ path: folder, directory: Directory.Cache, recursive: true }).catch(() => undefined);
  const { uri } = await Filesystem.writeFile({
    path: `${folder}/${crypto.randomUUID()}/${name}`,
    data,
    ...(encoding === undefined ? {} : { encoding }),
    directory: Directory.Cache,
    recursive: true,
  });
  try {
    await Share.share({ title: name, files: [uri] });
    return "shared";
  } catch (error: unknown) {
    if (isShareCancelled(error)) return "cancelled";
    throw error;
  }
}

/** Triggers a browser download for `blob` under `name`, revoking its object URL after the download starts. */
export function downloadInBrowser(name: string, blob: Blob): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** The share plugins reject with "Share canceled" when the person closes the sheet without choosing anything. */
function isShareCancelled(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

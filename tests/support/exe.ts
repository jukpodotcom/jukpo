/**
 * Where the unpacked packaged app is, for tests/packaged/ (launch.ts starts it when given its path).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The unpacked packaged app's executable for this platform (built by `npm run package:dir` or `package`). It is an
 * error for it not to be there: a release check that finds nothing to check has not passed, so the error names every
 * path looked in.
 */
export function packagedExecutable(): string {
  const dist = join(__dirname, "../../dist");
  const candidates =
    process.platform === "linux"
      ? [join(dist, "linux-unpacked", "jukpo")]
      : process.platform === "darwin"
        ? ["mac-arm64", "mac", "mac-universal"].map((d) => join(dist, d, "Jukpo.app", "Contents", "MacOS", "Jukpo"))
        : [join(dist, "win-unpacked", "Jukpo.exe")];
  const found = candidates.find(existsSync);
  if (!found)
    throw new Error(
      `No packaged app to test (run ` +
        `\`npm run package:dir\`). ` +
        `Looked for:\n` +
        `${candidates.map((c) => `  ${c}`).join("\n")}`,
    );
  return found;
}

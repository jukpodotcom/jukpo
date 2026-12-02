/**
 * Opening a sign-in page in the system browser, for the provider whose CLI
 * hands Jukpo an address (Codex). Only http(s) addresses are opened, and
 * never through a shell: on Windows `rundll32 url.dll,FileProtocolHandler`
 * (never `cmd /c start`, which would read `&` in an address as a second
 * command), `open` on macOS, `xdg-open` elsewhere. The address comes from a
 * provider's CLI in the main process, never from the renderer.
 */
import { spawn } from "node:child_process";

export function commandToOpen(platform: string, url: string): { program: string; args: string[] } | null {
  if (!/^https?:\/\//i.test(url)) return null;
  if (platform === "win32") return { program: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
  if (platform === "darwin") return { program: "open", args: [url] };
  return { program: "xdg-open", args: [url] };
}

export type OpenUrl = (url: string) => void;

export function createOpener(
  platform: string = process.platform,
  start: (program: string, args: string[]) => void = detached,
): OpenUrl {
  return (url) => {
    const command = commandToOpen(platform, url);
    if (command) start(command.program, command.args);
  };
}

function detached(program: string, args: string[]): void {
  const child = spawn(program, args, { stdio: "ignore", detached: true, shell: false, windowsHide: true });
  child.on("error", () => undefined);
  child.unref();
}

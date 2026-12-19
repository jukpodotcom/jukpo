// Keeps the phone's status bar legible over the page drawn beneath it: its clock and icons turn light over a dark
// background and dark over a light one, following theme and system changes. A plain browser has no status bar.
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";

/** The status bar style that reads over `background`, a computed CSS colour; `Default` when it cannot tell. */
export function statusBarStyleOver(background: string): Style {
  const channels = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(background);
  if (channels === null) return Style.Default;
  const [red, green, blue] = channels.slice(1).map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  if (red === undefined || green === undefined || blue === undefined) return Style.Default;
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  // Mid-grey, where light and dark text contrast equally.
  return luminance < 0.18 ? Style.Dark : Style.Light;
}

/** Restyles the status bar now and whenever the theme, its light/dark scheme, or the system's scheme changes. */
export function followPageBackground(): void {
  if (!Capacitor.isNativePlatform()) return;
  let shown: Style | undefined;
  const sync = (): void => {
    const style = statusBarStyleOver(getComputedStyle(document.body).backgroundColor);
    if (style === shown) return;
    shown = style;
    StatusBar.setStyle({ style }).catch(() => {
      shown = undefined;
    });
  };
  new MutationObserver(sync).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-scheme"],
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", sync);
  sync();
}

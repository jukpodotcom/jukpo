import "./theme.css";
import { mount } from "svelte";
import App from "./App.svelte";
// Loaded before mounting so the first frame already shows the chosen theme.
import "./theme-choice.svelte";

const visualViewport = window.visualViewport;
if (visualViewport !== null) {
  const syncKeyboardInset = (): void => {
    const inset = Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop);
    document.documentElement.style.setProperty("--keyboard-inset", `${Math.round(inset)}px`);
  };
  visualViewport.addEventListener("resize", syncKeyboardInset);
  visualViewport.addEventListener("scroll", syncKeyboardInset);
  syncKeyboardInset();
}

mount(App, { target: document.body });

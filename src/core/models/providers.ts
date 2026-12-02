/**
 * What Settings says about each model provider beyond its state: what it is
 * called, what it is, how to install and sign in to it on this computer, and
 * how its state reads. Pure.
 *
 * Responsible for the words and the facts a learner needs to get a provider
 * working, in one place: its name (the main process's messages use it too),
 * the vendor's install command for each family of operating system, the
 * install guide (which the main process opens by provider, never by an address
 * the renderer names, and names when a CLI is not installed), what the sign-in
 * button says, and the numbered steps for someone who has never used a terminal.
 *
 * Hides: how a state becomes a line (an off provider reads Off whatever was
 * last learned of it), and which steps apply to which state and system. The
 * list of providers and their order are the core's (`PROVIDER_IDS`); a provider
 * with no entry here still gets a row, named by its id.
 */
import type { PlanId, Platform, ProviderId, ProviderStatus } from "../port";

interface ProviderGuide {
  readonly name: string;
  /**
   * Whose models these are, for someone the product's name tells nothing: "Google Gemini". None for an address that may
   * be anyone's server.
   */
  readonly maker?: string;
  readonly about: string;
  /** One quiet line under `about` for a provider whose behaviour the learner should know before turning it on. */
  readonly caution?: string;
}

/**
 * For a plan, reached through the person's own CLI: what it is called in a sentence, how to install it, where to turn
 * when that fails, and the sign-in button's words.
 */
interface CliGuide {
  readonly name: string;
  /** Each word for word from the vendor's install docs: macOS and Linux (`unix`), Windows PowerShell (`windows`). */
  readonly install: { readonly unix: string; readonly windows: string };
  /** The vendor's install guide; opened by the main process (https only). */
  readonly guide: string;
  readonly signIn: string;
}

/** Each provider's guide: a plan's (`PLAN_IDS`) has its CLI's, and no other has one. */
export const GUIDES: {
  readonly [P in ProviderId]: ProviderGuide &
    (P extends PlanId ? { readonly cli: CliGuide } : { readonly cli?: never });
} = {
  antigravity: {
    name: "Antigravity",
    maker: "Google Gemini",
    about: "Your Google AI plan, through the Antigravity CLI (agy).",
    caution: "Antigravity is a coding agent: Jukpo cannot stop it using its own tools.",
    cli: {
      name: "The Antigravity CLI",
      install: {
        unix: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        windows: "irm https://antigravity.google/cli/install.ps1 | iex",
      },
      guide: "https://antigravity.google/docs/cli",
      signIn: "Sign in with Google",
    },
  },
  claude: {
    name: "Claude",
    maker: "Anthropic",
    about: "Your Claude plan, through Claude Code.",
    cli: {
      name: "Claude Code",
      install: {
        unix: "curl -fsSL https://claude.ai/install.sh | bash",
        windows: "irm https://claude.ai/install.ps1 | iex",
      },
      guide: "https://code.claude.com/docs/en/setup",
      signIn: "Sign in with Claude",
    },
  },
  codex: {
    name: "Codex",
    maker: "OpenAI",
    about: "Your ChatGPT plan, through the Codex CLI.",
    cli: {
      name: "The Codex CLI",
      install: {
        unix: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        windows: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
      },
      guide: "https://developers.openai.com/codex/cli",
      signIn: "Sign in with ChatGPT",
    },
  },
  openai: {
    name: "OpenAI-compatible",
    about:
      "Any server that speaks OpenAI's API: OpenAI, the Gemini API, OpenRouter, Anthropic's " +
      "compatible endpoint (https://api.anthropic.com/v1), Ollama and LM Studio.",
  },
};

/**
 * Whose models a provider's are, where a menu or a settings row says so: "Anthropic"; null when it has none to name.
 */
export const providerMaker = (id: ProviderId): string | null => GUIDES[id]?.maker ?? null;

/** A provider's name: "Claude". */
export const providerName = (id: ProviderId): string => GUIDES[id]?.name ?? String(id);

/** A link as a person reads it: no scheme. */
export const showLink = (url: string): string => url.replace(/^https?:\/\//, "");

export type Tone = "good" | "attention" | "error" | "muted";

/** How a state reads beside a provider's name: `text`, the `tone` of its dot, and `detail`, a second line, or null. */
export function statusLine(status: ProviderStatus): { text: string; tone: Tone; detail: string | null } {
  const detail = status.detail || null;
  switch (status.enabled ? status.state : "off") {
    case "available": {
      const count = status.models.length;
      const models = count === 0 ? "no models" : count === 1 ? "1 model" : `${count} models`;
      return {
        text: `Available · ${models}${status.account ? ` · ${status.account}` : ""}`,
        tone: "good",
        detail: null,
      };
    }
    case "not-installed":
      return { text: "Not installed", tone: "attention", detail: null };
    case "signed-out":
      return { text: "Not signed in", tone: "attention", detail: null };
    case "needs-setup":
      return { text: "Needs setup", tone: "attention", detail };
    case "error":
      return { text: "Error", tone: "error", detail };
    case "checking":
      return { text: "Checking…", tone: "muted", detail: null };
    default:
      return { text: "Off", tone: "muted", detail: null };
  }
}

/** The line an open plan's row says on what to do next, or null when its status line already says it all. */
export function planAdvice(status: ProviderStatus): string | null {
  const cli = GUIDES[status.id]?.cli;
  if (!cli) return null;
  if (!status.enabled) return "Turn it on to use it.";
  if (status.state === "not-installed") return `${cli.name} is not on this computer yet. To add it:`;
  if (status.state === "signed-out") return `${cli.name} is installed but not signed in. To sign in:`;
  if (status.state === "available") return "Replies count against that plan.";
  return null;
}

/**
 * One numbered step: what to do, and a `command` to be copied as it is. A `guide` step ends with the install guide's
 * link.
 */
interface Step {
  readonly text: string;
  readonly command?: string;
  readonly guide?: string;
}

const TERMINAL: Record<Platform, string> = {
  macos: "Open Terminal: press ⌘ Space, type Terminal and press Return.",
  windows: "Open PowerShell: press the Windows key, type PowerShell and press Enter.",
  linux: "Open a terminal: on most systems, press Ctrl+Alt+T.",
};

/** The install command for `platform`: PowerShell's on Windows, the shell's elsewhere. */
export const installCommand = (install: { unix: string; windows: string }, platform: Platform): string =>
  platform === "windows" ? install.windows : install.unix;

/**
 * The numbered steps under an open plan's advice, for someone who has never used a terminal. Empty when there is
 * nothing to do.
 */
export function connectSteps(status: ProviderStatus, platform: Platform): Step[] {
  const cli = GUIDES[status.id]?.cli;
  if (!cli || !status.enabled) return [];
  if (status.state === "not-installed") {
    const copy = platform === "macos" ? "⌘C" : "Ctrl+C";
    return [
      { text: TERMINAL[platform] },
      {
        text:
          `Copy the line below (the Copy button, or select it and press ${copy}). ` +
          `Paste it in that window (right-click, and choose Paste if a menu opens), then press Enter. ` +
          `It downloads and installs; this can take a minute.`,
        command: installCommand(cli.install, platform),
      },
      { text: "When it says it has finished, come back here and press Check again." },
      { text: "If it did not work, read the install guide.", guide: cli.guide },
    ];
  }
  if (status.state === "signed-out") {
    return [
      { text: `Press ${cli.signIn} below. Your browser opens.` },
      { text: "Sign in there with the account that has your plan, then come back here." },
    ];
  }
  return [];
}

/**
 * What `setProvider("openai", …)` takes from the two fields: both in one change, so an address change cannot forget a
 * key saved for the old one. An empty key field keeps the stored key.
 */
export function openaiChange(baseUrl: string, key: string): { baseUrl: string; apiKey?: string } {
  const apiKey = key.trim();
  return apiKey === "" ? { baseUrl: baseUrl.trim() } : { baseUrl: baseUrl.trim(), apiKey };
}

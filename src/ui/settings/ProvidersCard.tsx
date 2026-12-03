/**
 * The Providers card: a row for each provider with its state and a switch, opening onto what it is and what to do next:
 * the steps for this computer, or for an OpenAI-compatible server its address and key. What each row says is the core's
 * (providers.ts); the key goes to the main process in the same change as the address and never comes back (only
 * whether one is kept).
 */
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { learnerMessage, openaiChange, type ProviderId, type ProviderRow, type ProviderStatus } from "../../core";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Switch, TextInput } from "../components/Controls";
import { cx } from "../components/cx";
import { PROVIDER_ICONS } from "../work/provider-icons";
import { core, shell, usePlatform } from "../app/core";
import type { Providers } from "./useProviders";

const DOT: Record<ProviderRow["line"]["tone"], string> = {
  good: "bg-sage",
  attention: "bg-peach",
  error: "bg-danger",
  muted: "bg-edge",
};

export function ProvidersCard({ providers }: { providers: Providers }) {
  const [open, setOpen] = useState<ProviderId | null>(null);
  const platform = usePlatform();
  const rows = providers.statuses && core.providerRows(providers.statuses, providers.asking, platform);
  return (
    <Card sub title="Providers" help="Where replies come from. Turn on the ones you have.">
      {providers.failed !== null ? (
        <div role="alert" data-testid="providers-failed" className="px-4 py-3 text-body text-danger">
          {providers.failed}
        </div>
      ) : (
        providers.statuses === null && <div className="px-4 py-3 text-body text-faint">Looking for providers…</div>
      )}
      {rows?.map((row) => (
        <Row
          key={row.status.id}
          row={row}
          providers={providers}
          open={open === row.status.id}
          onToggle={() => setOpen(open === row.status.id ? null : row.status.id)}
        />
      ))}
    </Card>
  );
}

function Row({
  row,
  providers,
  open,
  onToggle,
}: {
  row: ProviderRow;
  providers: Providers;
  open: boolean;
  onToggle(): void;
}) {
  const { status, guide, line } = row;
  const Icon = PROVIDER_ICONS[status.id];
  const error = providers.errors[status.id];
  return (
    <div data-provider={status.id} data-state={status.enabled ? status.state : "off"}>
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${guide.name} details`}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          {open ? <ChevronDown className="size-3.5 text-faint" /> : <ChevronRight className="size-3.5 text-faint" />}
          <Icon className="size-4 shrink-0 text-soft" />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2.5">
              <span className="text-body font-medium">{guide.name}</span>
              {guide.maker && (
                <span className="text-tiny text-faint" data-testid={`maker-${status.id}`}>
                  {guide.maker}
                </span>
              )}
              <span className="flex items-center gap-1.5 text-tiny text-faint" data-testid={`status-${status.id}`}>
                <span className={cx("size-1.5 shrink-0 rounded-full", DOT[line.tone])} />
                <span className="truncate">{line.text}</span>
              </span>
            </span>
            {line.detail && (
              <span className={cx("block text-tiny", line.tone === "error" ? "text-danger" : "text-faint")}>
                {line.detail}
              </span>
            )}
          </span>
        </button>
        <Switch
          label={`Use ${guide.name}`}
          checked={status.enabled}
          onCheckedChange={(enabled) => void providers.patch(status.id, { enabled })}
        />
      </div>
      {open && (
        <div className="space-y-3 border-t border-line bg-recessed py-3 pl-[3.25rem] pr-4 text-body">
          <p className="text-soft">{guide.about}</p>
          {guide.caution && (
            <p className="text-tiny text-faint" data-testid={`caution-${status.id}`}>
              {guide.caution}
            </p>
          )}
          {row.plan ? (
            <PlanSteps plan={row.plan} status={status} providers={providers} />
          ) : (
            <ApiFields status={status} providers={providers} />
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function PlanSteps({
  plan,
  status,
  providers,
}: {
  plan: NonNullable<ProviderRow["plan"]>;
  status: ProviderStatus;
  providers: Providers;
}) {
  const { advice, steps } = plan;
  const [copied, setCopied] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const t = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  const attempt = async (run: () => Promise<void>, then?: () => void) => {
    setTrouble(null);
    try {
      await run();
      then?.();
    } catch (e) {
      setTrouble(learnerMessage(e));
    }
  };
  return (
    <div className="space-y-3">
      {advice && <p>{advice}</p>}
      {steps.length > 0 && (
        <ol className="list-decimal space-y-3 pl-5 marker:text-faint">
          {steps.map((step, i) => {
            const { command } = step;
            return (
              <li key={i}>
                <p>{step.text}</p>
                {command && (
                  <div className="mt-2 flex items-start gap-2">
                    <code
                      data-testid="install-command"
                      className={cx(
                        "min-w-0 flex-1 select-text break-all rounded-control border",
                        "border-line bg-recessed px-2.5 py-2 font-mono text-tiny",
                      )}
                    >
                      {command}
                    </code>
                    <Button
                      onClick={() =>
                        void attempt(
                          () => shell.copyInstallCommand(plan.id),
                          () => setCopied(command),
                        )
                      }
                      aria-label="Copy the install command"
                    >
                      {copied === command ? (
                        <Check className="size-3.5 text-sage-ink" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                      {copied === command ? "Copied" : "Copy"}
                    </Button>
                  </div>
                )}
                {step.guide && (
                  <button
                    type="button"
                    onClick={() => void attempt(() => shell.openGuide(plan.id))}
                    className="mt-1 inline-flex items-center gap-1 text-sage-ink underline-offset-2 hover:underline"
                  >
                    {step.guide}
                    <ExternalLink className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {trouble && (
        <p role="alert" className="text-danger">
          {trouble}
        </p>
      )}
      {status.enabled && (
        <div className="flex gap-2">
          {status.state === "signed-out" && (
            <Button
              variant="primary"
              disabled={providers.signingIn === status.id}
              onClick={() => void providers.signIn(plan.id)}
            >
              {providers.signingIn === status.id ? "Waiting for your browser…" : plan.signIn}
            </Button>
          )}
          <Button onClick={() => void providers.check([status.id])}>
            <RefreshCw className="size-3.5" />
            Check again
          </Button>
        </div>
      )}
    </div>
  );
}

function ApiFields({ status, providers }: { status: ProviderStatus; providers: Providers }) {
  const [url, setUrl] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const shownUrl = url ?? status.baseUrl ?? "";
  const dirty = url !== null || key.trim() !== "";
  const save = async () => {
    // The address and the key travel together: changing the address forgets a key saved for another one.
    await providers.patch("openai", openaiChange(shownUrl, key));
    setKey("");
    setUrl(null);
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="block">
        <span className="mb-1 block text-tiny font-medium text-soft">Base URL</span>
        <TextInput
          aria-label="Base URL"
          placeholder="https://api.openai.com/v1"
          value={shownUrl}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-tiny font-medium text-soft">API key</span>
        <TextInput
          aria-label="API key"
          type="password"
          autoComplete="off"
          placeholder={status.hasKey ? "Stored" : "API key (not needed for Ollama or LM Studio)"}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <p className="text-tiny text-faint">
        The key is kept on this computer and is never shown again.
        {status.hasKey && " Changing the address clears the saved key, unless you type a new one with it."}
      </p>
      <Button variant="primary" type="submit" disabled={!dirty || shownUrl.trim() === ""}>
        Save
      </Button>
    </form>
  );
}

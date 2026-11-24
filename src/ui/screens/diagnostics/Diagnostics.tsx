/**
 * The models diagnostics page: each provider's state and models, a choice of
 * model for the Standard tier, and a one-shot prompt box. For developers and
 * the live check; the window shows it only when the app was started
 * unpackaged with JUKPO_DIAGNOSTICS=1 (main.ts). It uses the core's `Models`
 * and nothing else, as every screen will.
 *
 * This folder is that page and the stand-in hosts it shows the question kinds in
 * (`TapHarness`, `FillHarness`, `TypedHarness` with `CodeHarness`); none of it is
 * ever in a normal window.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { PROVIDER_IDS, TIERS, toModelError, type Completion, type Models, type ProviderId, type ProviderStatus, type Tier } from "../../../core";

const label = (p: ProviderStatus) => [p.state, p.account].filter(Boolean).join(" · ");

export function Diagnostics({ models }: { models: Models }) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [checking, setChecking] = useState(true);
  const [tier, setTier] = useState<Tier>("standard");
  const [chosen, setChosen] = useState("");
  const [prompt, setPrompt] = useState("Say hello in three words.");
  const [reply, setReply] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef<Completion | null>(null);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setProviders(await models.providers(true));
    } catch (e) {
      setProblem(toModelError(e).message);
    } finally {
      setChecking(false);
    }
  }, [models]);

  useEffect(() => {
    let current = true;
    void models.providers(true).then(
      (found) => current && (setProviders(found), setChecking(false)),
      (e: unknown) => current && (setProblem(toModelError(e).message), setChecking(false)),
    );
    return () => {
      current = false;
    };
  }, [models]);

  const choose = async (value: string) => {
    setChosen(value);
    const [provider, ...rest] = value.split("|");
    const model = rest.join("|");
    const known = PROVIDER_IDS.find((id) => id === provider);
    await models.setTier(tier, known && model ? { provider: known as ProviderId, model } : null).catch((e: unknown) => setProblem(toModelError(e).message));
  };

  const ask = async () => {
    setReply("");
    setProblem(null);
    const call = models.askTier(tier, "", [{ role: "user", content: prompt }], { onText: (t) => setReply((r) => r + t) });
    running.current = call;
    try {
      setReply(await call.result);
    } catch (e) {
      const error = toModelError(e);
      setProblem(`${error.code}: ${error.message}`);
    } finally {
      running.current = null;
    }
  };

  return (
    <section data-testid="diagnostics">
      <h2>Models</h2>
      <button type="button" onClick={() => void check()} disabled={checking}>
        {checking ? "Checking…" : "Check providers"}
      </button>
      <ul data-testid="providers">
        {providers.map((p) => (
          <li key={p.id} data-provider={p.id} data-state={p.state}>
            {p.name}: {label(p)}
            {p.models.length > 0 && ` (${p.models.length} models)`}
            {p.detail && ` — ${p.detail}`}
          </li>
        ))}
      </ul>
      <label>
        Tier{" "}
        <select aria-label="Tier" value={tier} onChange={(e) => setTier(e.target.value as Tier)}>
          {TIERS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>{" "}
      <label>
        Model for the tier{" "}
        <select aria-label="Model for the tier" value={chosen} onChange={(e) => void choose(e.target.value)}>
          <option value="">(none)</option>
          {providers.flatMap((p) => p.models.map((m) => (
            <option key={`${p.id}|${m.id}`} value={`${p.id}|${m.id}`}>
              {p.name}: {m.name}
            </option>
          )))}
        </select>
      </label>
      <p>
        <textarea aria-label="Prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} cols={60} />
      </p>
      <button type="button" onClick={() => void ask()}>Ask</button>{" "}
      <button type="button" onClick={() => running.current?.stop()}>Stop</button>
      <pre data-testid="reply">{reply}</pre>
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}

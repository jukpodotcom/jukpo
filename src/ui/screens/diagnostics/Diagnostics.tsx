/**
 * The models diagnostics page: each provider's state and models, a choice of
 * model for the Standard tier, a one-shot prompt box, and this device's model
 * calls summed up per task (the call log: medians of time and tokens), so a
 * change to the learner's waits is judged on numbers. For developers and
 * the live check; the window shows it only when the app was started
 * unpackaged with JUKPO_DIAGNOSTICS=1 (main.ts). It uses the core's `ModelDiagnostics` and the
 * model settings (`modelSettings`), nothing else.
 *
 * This folder is that page and the stand-in hosts it shows the question kinds in
 * (`TapHarness`, `FillHarness`, `TypedHarness` with `CodeHarness`); none of it is
 * ever in a normal window.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  PROVIDER_IDS,
  TIERS,
  learnerMessage,
  type Completion,
  type ModelDiagnostics,
  type ProviderStatus,
  type TaskCalls,
  type Tier,
} from "../../../core";
import { modelSettings } from "../../app/core";

const label = (p: ProviderStatus) => [p.state, p.account].filter(Boolean).join(" · ");
const shown = (n: number | null, unit = "") => (n === null ? "–" : `${n}${unit}`);

/** This device's calls per task: how many, and the medians of those that ended with a reply. */
function Calls({ diagnostics }: { diagnostics: ModelDiagnostics }) {
  const [calls, setCalls] = useState<TaskCalls[] | null>(null);
  const load = useCallback(() => void diagnostics.calls().then(setCalls, () => setCalls([])), [diagnostics]);
  useEffect(load, [load]);
  return (
    <>
      <h2>Calls on this device</h2>
      <button type="button" onClick={load}>
        Refresh
      </button>
      <table data-testid="calls">
        <thead>
          <tr>
            <th>Task</th>
            <th>Calls</th>
            <th>OK</th>
            <th>Seconds</th>
            <th>First text</th>
            <th>Prompt tokens</th>
            <th>Cached</th>
            <th>Output tokens</th>
            <th>Output chars</th>
          </tr>
        </thead>
        <tbody>
          {(calls ?? []).map((c) => (
            <tr key={c.task} data-task={c.task}>
              <td>{c.task}</td>
              <td>{c.calls}</td>
              <td>{c.ok}</td>
              <td>{shown(c.seconds, " s")}</td>
              <td>{shown(c.firstTextSeconds, " s")}</td>
              <td>{shown(c.promptTokens)}</td>
              <td>{shown(c.cachedTokens)}</td>
              <td>{shown(c.outputTokens)}</td>
              <td>{shown(c.outputChars)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {calls?.length === 0 && <p>No calls logged yet.</p>}
    </>
  );
}

export function Diagnostics({ diagnostics }: { diagnostics: ModelDiagnostics }) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [checking, setChecking] = useState(true);
  const [tier, setTier] = useState<Tier>("standard");
  const [chosen, setChosen] = useState("");
  const [prompt, setPrompt] = useState("Say hello in three words.");
  const [reply, setReply] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef<Completion | null>(null);

  // The providers are looked at once the page opens (`checking` starts true), and again on "Check providers".
  const look = useCallback(
    () =>
      modelSettings
        .providers(true)
        .then(setProviders, (e: unknown) => setProblem(learnerMessage(e)))
        .finally(() => setChecking(false)),
    [],
  );
  useEffect(() => void look(), [look]);
  const check = () => {
    setChecking(true);
    void look();
  };

  const choose = async (value: string) => {
    setChosen(value);
    const [provider, ...rest] = value.split("|");
    const model = rest.join("|");
    const known = PROVIDER_IDS.find((id) => id === provider);
    await modelSettings
      .setTier(tier, known && model ? { provider: known, model } : null)
      .catch((e: unknown) => setProblem(learnerMessage(e)));
  };

  const ask = async () => {
    setReply("");
    setProblem(null);
    const call = diagnostics.askTier(tier, "", [{ role: "user", content: prompt }], {
      onText: (t) => setReply((r) => r + t),
    });
    running.current = call;
    try {
      setReply(await call.result);
    } catch (e) {
      setProblem(learnerMessage(e));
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
        <select
          aria-label="Tier"
          value={tier}
          onChange={(e) => {
            const next = TIERS.find((t) => t === e.currentTarget.value);
            if (next) setTier(next);
          }}
        >
          {TIERS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>{" "}
      <label>
        Model for the tier{" "}
        <select aria-label="Model for the tier" value={chosen} onChange={(e) => void choose(e.target.value)}>
          <option value="">(none)</option>
          {providers.flatMap((p) =>
            p.models.map((m) => (
              <option key={`${p.id}|${m.id}`} value={`${p.id}|${m.id}`}>
                {p.name}: {m.name}
              </option>
            )),
          )}
        </select>
      </label>
      <p>
        <textarea aria-label="Prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} cols={60} />
      </p>
      <button type="button" onClick={() => void ask()}>
        Ask
      </button>{" "}
      <button type="button" onClick={() => running.current?.stop()}>
        Stop
      </button>
      <pre data-testid="reply">{reply}</pre>
      {problem && <p role="alert">{problem}</p>}
      <Calls diagnostics={diagnostics} />
    </section>
  );
}

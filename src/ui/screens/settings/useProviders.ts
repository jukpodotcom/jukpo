/**
 * The providers' states for Settings. Asking a provider again is slow (its CLI
 * runs), so this shows what was last known at once and asks again behind
 * it; the rows being asked read "Checking…" until the answer. An answer to an
 * older ask than the latest is dropped. The states are the main process's: nothing here
 * works one out. When they cannot be had at all (the model settings cannot be read),
 * `failed` says why, in the learner's words, rather than looking for them forever.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { learnerMessage, PlanId, ProviderId, ProviderPatch, ProviderStatus } from "../../../core";
import { modelSettings } from "../../app/core";


export function useProviders() {
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  const [asking, setAsking] = useState<ReadonlySet<ProviderId>>(new Set());
  const [signingIn, setSigningIn] = useState<ProviderId | null>(null);
  const [errors, setErrors] = useState<Partial<Record<ProviderId, string>>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const latest = useRef(0);
  const mounted = useRef(true);

  /** Asks the providers again; until they answer, `ids` read Checking…. */
  const check = useCallback(async (ids?: readonly ProviderId[]) => {
    const request = ++latest.current;
    const current = () => mounted.current && request === latest.current;
    const unread = (e: unknown) => {
      if (current()) {
        setFailed(learnerMessage(e));
        setAsking(new Set());
      }
      return null;
    };
    const known = await modelSettings.providers().catch(unread);
    if (!known || !current()) return;
    setFailed(null);
    setStatuses(known);
    setAsking(new Set(ids ?? known.filter((s) => s.enabled).map((s) => s.id)));
    const answered = await modelSettings.providers(true).catch(unread);
    if (!answered || !current()) return;
    setStatuses(answered);
    setAsking(new Set());
  }, []);

  useEffect(() => {
    mounted.current = true;
    void check().catch(() => undefined);
    return () => {
      mounted.current = false;
    };
  }, [check]);

  const remember = (id: ProviderId, error: string | null) => setErrors((all) => ({ ...all, [id]: error ?? undefined }));

  return {
    statuses,
    failed,
    asking,
    signingIn,
    errors,
    check,
    async patch(id: ProviderId, patch: ProviderPatch) {
      remember(id, null);
      try {
        await modelSettings.setProvider(id, patch);
      } catch (e) {
        remember(id, learnerMessage(e));
      }
      await check([id]);
    },
    async signIn(id: PlanId) {
      remember(id, null);
      setSigningIn(id);
      try {
        await modelSettings.signIn(id);
      } catch (e) {
        remember(id, learnerMessage(e));
      }
      setSigningIn(null);
      await check([id]);
    },
  };
}

export type Providers = ReturnType<typeof useProviders>;

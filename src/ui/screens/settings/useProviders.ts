/**
 * The providers' states for Settings. Asking a provider again is slow (its CLI
 * runs), so this shows what the core last knew at once and asks again behind
 * it; the rows being asked read "Checking…" until the answer. An answer to an
 * older ask than the latest is dropped. The states are the core's: nothing here
 * works one out.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Platform, ProviderId, ProviderPatch, ProviderStatus } from "../../../core";
import { core, shell } from "../../app/core";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useProviders() {
  const [statuses, setStatuses] = useState<ProviderStatus[] | null>(null);
  const [asking, setAsking] = useState<ReadonlySet<ProviderId>>(new Set());
  const [signingIn, setSigningIn] = useState<ProviderId | null>(null);
  const [errors, setErrors] = useState<Partial<Record<ProviderId, string>>>({});
  const [platform, setPlatform] = useState<Platform>("linux");
  const latest = useRef(0);
  const mounted = useRef(true);

  /** Asks the providers again; until they answer, `ids` read Checking…. */
  const check = useCallback(async (ids?: readonly ProviderId[]) => {
    const request = ++latest.current;
    const known = await core.models.providers();
    if (!mounted.current || request !== latest.current) return;
    setStatuses(known);
    setAsking(new Set(ids ?? known.filter((s) => s.enabled).map((s) => s.id)));
    const answered = await core.models.providers(true);
    if (!mounted.current || request !== latest.current) return;
    setStatuses(answered);
    setAsking(new Set());
  }, []);

  useEffect(() => {
    mounted.current = true;
    void shell.about().then((a) => mounted.current && setPlatform(a.platform));
    void check().catch(() => undefined);
    return () => {
      mounted.current = false;
    };
  }, [check]);

  const remember = (id: ProviderId, error: string | null) => setErrors((all) => ({ ...all, [id]: error ?? undefined }));

  return {
    statuses,
    asking,
    signingIn,
    errors,
    platform,
    check,
    async patch(id: ProviderId, patch: ProviderPatch) {
      remember(id, null);
      try {
        await core.models.setProvider(id, patch);
      } catch (e) {
        remember(id, messageOf(e));
      }
      await check([id]);
    },
    async signIn(id: Exclude<ProviderId, "openai">) {
      remember(id, null);
      setSigningIn(id);
      try {
        await core.models.signIn(id);
      } catch (e) {
        remember(id, messageOf(e));
      }
      setSigningIn(null);
      await check([id]);
    },
  };
}

export type Providers = ReturnType<typeof useProviders>;

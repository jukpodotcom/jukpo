/**
 * Home and a Space's page: placeholders in this version, with navigation that
 * works (they say what is selected). The pages themselves are made later; what
 * the core hands them (the route, the Space) does not change.
 */
import { useEffect, useState } from "react";
import { core } from "../core";
import { useSnapshot } from "../workspace";

export function Home() {
  const snap = useSnapshot();
  const [summary, setSummary] = useState<string | null>(null);
  useEffect(() => {
    void core.homeSummary().then((s) => setSummary(s.text), () => setSummary(null));
  }, []);
  return (
    <Page title="Home">
      <p className="text-sm text-soft">{snap.status === "failed" ? "The record could not be opened. Choose another folder in Settings, or fix this one and start again." : snap.spaces.length === 0 ? "Make a Space from the sidebar to begin." : "Choose a Space in the sidebar."}</p>
      <p data-testid="home-summary" className="mt-6 text-xs text-faint">
        {summary ?? "Reading the record folder…"}
      </p>
    </Page>
  );
}

export function SpacePage() {
  const snap = useSnapshot();
  const route = snap.route;
  const space = route.page === "space" ? snap.spaces.find((s) => s.id === route.space) : undefined;
  if (!space) return <Page title="">{null}</Page>;
  return (
    <Page title={space.title} testId="space-title">
      <p className="text-sm text-soft">This Space’s page is coming.</p>
    </Page>
  );
}

function Page({ title, testId, children }: { title: string; testId?: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[var(--content-width)] px-8 py-10">
      <h1 data-testid={testId} className="mb-4 text-2xl font-semibold tracking-tight">
        {title}
      </h1>
      {children}
    </div>
  );
}

/**
 * Home and a Space's page: placeholders in this version, with navigation that
 * works (they say what is selected). The pages themselves are made later; what
 * the core hands them (the route, the Space) does not change.
 */
import { useSnapshot, useWorkspace } from "../workspace";

export function Home() {
  const snap = useSnapshot();
  const ws = useWorkspace();
  return (
    <Page title="Home">
      {snap.moveNotice && (
        <div role="status" data-testid="move-notice" className="mb-4 flex items-start gap-3 rounded-panel border border-line bg-panel p-3 text-sm">
          <p className="flex-1 text-soft">{snap.moveNotice}</p>
          <button
            type="button"
            className="text-sage-ink underline-offset-2 hover:underline"
            onClick={() => {
              ws.dismissMoveNotice();
              ws.setSettingsSection("storage");
              ws.go({ page: "settings" });
            }}
          >
            Open Storage
          </button>
          <button type="button" className="text-faint hover:text-ink" onClick={() => ws.dismissMoveNotice()}>
            Dismiss
          </button>
        </div>
      )}
      <p className="text-sm text-soft">{snap.status === "failed" ? "The record could not be opened. Choose another folder in Settings, or fix this one and start again." : snap.spaces.length === 0 ? "Make a Space from the sidebar to begin." : "Choose a Space in the sidebar."}</p>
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

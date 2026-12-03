/** About: the version, whether the app can update itself, the licence, and what the brand is and is not. */
import { useCallback, useEffect, useState } from "react";
import { Button } from "../components/Button";
import { Card, SettingRow } from "../components/Card";
import { core, shell } from "../app/core";
import { useAsync } from "../app/useAsync";

/** How updating stands, looked at again every couple of seconds while a look or a download is under way. */
function useUpdates() {
  const [looks, setLooks] = useState(0);
  const [line, setLine] = useAsync(() => core.updates.status(), [looks]);
  const moving = line?.moving ?? false;
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setLooks((n) => n + 1), 1500);
    return () => clearInterval(timer);
  }, [moving]);
  const check = useCallback(() => core.updates.check(setLine), [setLine]);
  return { line, check };
}

function Updates() {
  const { line, check } = useUpdates();
  if (!line) return <SettingRow title="Updates" />;
  return (
    <SettingRow title="Updates" help={line.help ?? undefined}>
      <span data-testid="update-status" className="text-body text-soft">
        {line.text}
      </span>
      {line.restartTo !== null && (
        <Button variant="primary" onClick={() => void core.updates.restart()}>
          Restart to update
        </Button>
      )}
      <Button disabled={line.checkDisabled !== null} title={line.checkDisabled ?? undefined} onClick={check}>
        Check for updates
      </Button>
    </SettingRow>
  );
}

export function About() {
  const [version, setVersion] = useState("…");
  useEffect(() => {
    void shell.about().then((a) => setVersion(a.version));
  }, []);
  return (
    <Card title="About">
      <SettingRow title="Jukpo" help="Learn anything, at your pace.">
        <span data-testid="version" className="text-body text-soft">
          Version {version}
        </span>
      </SettingRow>
      <Updates />
      <SettingRow title="Licence" help="The code is open source under the MIT licence." />
      <SettingRow
        title="The Jukpo name and logo"
        help={
          "The Jukpo name, logo, wordmark and app icons are all rights reserved, and are not covered " +
          "by the MIT licence."
        }
      />
    </Card>
  );
}

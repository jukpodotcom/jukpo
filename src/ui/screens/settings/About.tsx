/** About: the version, whether the app can update itself, the licence, and what the brand is and is not. */
import { useCallback, useEffect, useState } from "react";
import { updateLine } from "../../../core";
import { Button } from "../../components/Button";
import { Card, SettingRow } from "../../components/Card";
import { shell, updates } from "../../app/core";
import { useAsync } from "../../app/useAsync";

/** The updates status, looked at again every couple of seconds while a look or a download is under way. */
function useUpdates() {
  const [looks, setLooks] = useState(0);
  const [status, setStatus] = useAsync(() => updates.status(), [looks]);
  const moving = status !== null && updateLine(status).moving;
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setLooks((n) => n + 1), 1500);
    return () => clearInterval(timer);
  }, [moving]);
  const check = useCallback(() => {
    setStatus({ state: "checking" });
    void updates.check().then(setStatus, () => setStatus({ state: "failed" }));
  }, [setStatus]);
  return { status, check };
}

function Updates() {
  const { status, check } = useUpdates();
  if (!status) return <SettingRow title="Updates" />;
  const line = updateLine(status);
  return (
    <SettingRow title="Updates" help={line.checkDisabled && status.state === "off" ? line.checkDisabled : undefined}>
      <span data-testid="update-status" className="text-body text-soft">
        {line.text}
      </span>
      {line.restartTo !== null && (
        <Button variant="primary" onClick={() => void updates.restart()}>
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

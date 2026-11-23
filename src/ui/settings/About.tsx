/** About: the version, the licence, and what the brand is and is not. */
import { useEffect, useState } from "react";
import { Card, SettingRow } from "../components/Card";
import { shell } from "../core";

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
      <SettingRow title="Licence" help="The code is open source under the MIT licence." />
      <SettingRow title="The Jukpo name and logo" help="The Jukpo name, logo, wordmark and app icons are all rights reserved, and are not covered by the MIT licence." />
    </Card>
  );
}

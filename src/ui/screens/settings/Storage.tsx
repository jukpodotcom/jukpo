/**
 * Storage: where the learning record is kept. The folder picker is the main
 * process's (a fixed operation); the choice is used from the next start, and
 * this page says what that start will do with it, by the record folder's rules
 * (an empty folder is used, a record is used as it is, any other folder gets a
 * Jukpo folder inside it). It never holds a path it could hand back.
 */
import { FolderOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { learnerMessage, type StorageInfo } from "../../../core";
import { Button } from "../../components/Button";
import { Card, SettingRow } from "../../components/Card";
import { shell } from "../../app/core";

const HOW = {
  "uses-existing": "It already holds a record, which will be used as it is. The record in use now is not copied there.",
  copies: "It is empty, so your record will be copied into it.",
  "copies-into-jukpo": "It holds other files, so your record will be copied into a Jukpo folder inside it.",
  refused: "Jukpo cannot use it as it is now, so the record will stay where it is. Choose another folder, or cancel.",
} as const;

export function Storage() {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void shell.storage().then(setInfo, (e: unknown) => setError(learnerMessage(e)));
  }, []);
  const change = async () => {
    setError(null);
    try {
      const chosen = await shell.chooseRecordFolder();
      if (chosen) setInfo(chosen);
    } catch (e) {
      setError(learnerMessage(e));
    }
  };
  const cancel = async () => {
    setError(null);
    try {
      setInfo(await shell.cancelRecordFolder());
    } catch (e) {
      setError(learnerMessage(e));
    }
  };
  return (
    <Card
      title="Storage"
      help={
        "Your learning record is kept in one folder. Choose another: it is used the next time Jukpo " +
        "starts. The old folder is left as it was."
      }
    >
      <SettingRow title="Folder in use" help={<span data-testid="record-folder">{info?.inUse ?? "…"}</span>}>
        <Button onClick={() => void shell.openRecordFolder().catch((e: unknown) => setError(learnerMessage(e)))}>
          <FolderOpen className="size-3.5" />
          Open folder
        </Button>
        <Button disabled={info?.fixedBy != null} onClick={() => void change()}>
          Change…
        </Button>
      </SettingRow>
      {info?.fixedBy && (
        <SettingRow
          title="Set by JUKPO_HOME"
          help={
            `The record's place is fixed by the ${info.fixedBy} environment variable, ` +
            "so it cannot be changed here."
          }
          id="fixed"
        />
      )}
      {info?.problem && (
        <SettingRow
          title="Only a folder that holds a record"
          help={
            "The record cannot be opened, so there is nothing to copy. Choose a folder that already " +
            "holds your record, once it has finished syncing."
          }
        />
      )}
      {info?.next && (
        <SettingRow
          title="Used after a restart"
          help={
            <span data-testid="record-next">
              <span className="font-medium text-ink">{info.next.where}</span>. {HOW[info.next.how]}
            </span>
          }
        >
          <Button onClick={() => void cancel()}>Cancel change</Button>
        </SettingRow>
      )}
      {info?.notice && (
        <div role="status" data-testid="record-notice" className="px-4 py-3 text-body text-soft">
          {info.notice}
        </div>
      )}
      {(info?.problem || error) && (
        <div role="alert" className="px-4 py-3 text-body text-danger">
          {[info?.problem, error].filter(Boolean).join(" ")}
        </div>
      )}
    </Card>
  );
}

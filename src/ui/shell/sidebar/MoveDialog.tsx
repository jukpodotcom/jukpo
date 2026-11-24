/**
 * "Move to…": a searchable picker of folders for one Space. The rows are the
 * core's (`pickerRows`): "No folder" first when the Space is in one, folders A
 * to Z with the current one marked, and last a way to make a folder from what
 * was typed. Up and Down skip the current folder; Enter picks.
 */
import { Folder, FolderPlus, FolderOutput } from "lucide-react";
import { useMemo, useState } from "react";
import { choosable, pickerRows, stepRow, type PickerRow, type SpaceId } from "../../../core";
import { Dialog } from "../../components/Dialog";
import { TextInput } from "../../components/Controls";
import { cx } from "../../components/cx";
import { useSnapshot, useWorkspace } from "../../app/workspace";

/** `returnTo` is the Space that was being moved, kept by the sidebar after the dialog closes: the focus goes back to its row (found by id, so a rename or a move does not lose it). */
export function MoveDialog({ space, returnTo, onClose }: { space: SpaceId | null; returnTo: SpaceId | null; onClose(): void }) {
  const snap = useSnapshot();
  const title = snap.spaces.find((s) => s.id === space)?.title ?? "";
  return (
    <Dialog
      open={space !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Move to…"
      subtitle={title}
      place="top"
      className="w-[420px] h-[520px] max-h-[calc(100vh-96px)] max-w-[calc(100vw-2rem)]"
      // The menu that opened this is gone, so the focus goes to the Space's own row, wherever the move put it.
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        setTimeout(() => {
          // A folder just made is being named: that field takes the focus, not the row.
          if (document.querySelector("aside input")) return;
          if (returnTo) document.querySelector<HTMLElement>(`aside [data-space-id="${CSS.escape(returnTo)}"] button`)?.focus();
        }, 0);
      }}
    >
      {/* Mounted only while open, so each opening starts with an empty search. */}
      {space && <Picker space={space} onClose={onClose} />}
    </Dialog>
  );
}

function Picker({ space, onClose }: { space: SpaceId; onClose(): void }) {
  const snap = useSnapshot();
  const ws = useWorkspace();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(-1);
  const rows = useMemo(() => pickerRows(snap.sidebar.folders, space, query), [snap.sidebar.folders, space, query]);
  // The shaded row: the one chosen with the arrows, else the first that can be picked.
  const selected = rows[at] && choosable(rows[at]!) ? at : stepRow(rows, -1, 1);

  const choose = (row: PickerRow) => {
    if (!choosable(row)) return;
    ws.moveTo(space, row);
    onClose();
  };

  return (
    <div className="flex min-h-0 flex-col">
        <TextInput
          autoFocus
          aria-label="Search folders"
          placeholder="Find or create a folder"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setAt(stepRow(rows, selected, e.key === "ArrowDown" ? 1 : -1));
            } else if (e.key === "Enter" && rows[selected]) {
              e.preventDefault();
              choose(rows[selected]!);
            }
          }}
        />
        {snap.sidebar.folders.folders.length === 0 && query.trim() === "" && <p className="mt-2 px-1 text-small text-faint">No folders yet. Type a name to make one.</p>}
        <ul role="listbox" aria-label="Folders" className="mt-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {rows.map((row, i) => (
            <li
              key={row.kind === "folder" ? row.id : row.kind}
              role="option"
              aria-selected={i === selected}
              aria-disabled={!choosable(row)}
              onMouseDown={(e) => e.preventDefault() /* keep the keyboard in the search field */}
              onMouseMove={() => choosable(row) && setAt(i)}
              onClick={() => choose(row)}
              className={cx("flex h-8.5 shrink-0 items-center gap-2.5 rounded-menu px-2.5 text-body", choosable(row) ? "cursor-default" : "text-faint", i === selected && "bg-selected")}
            >
              {row.kind === "none" && <FolderOutput className="size-3.5 text-faint" />}
              {row.kind === "folder" && <Folder className="size-3.5 text-faint" />}
              {row.kind === "new" && <FolderPlus className="size-3.5 text-faint" />}
              <span className="flex-1 truncate">{row.kind === "none" ? "No folder" : row.kind === "folder" ? row.title : row.title ? `New folder “${row.title}”` : "New folder"}</span>
              {row.kind === "folder" && row.current && (
                <>
                  {" "}
                  <span aria-label="Current folder" className="text-tiny text-faint">
                    Current folder
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
    </div>
  );
}

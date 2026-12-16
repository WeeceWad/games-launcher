import { useEffect, useRef, useState } from "react";
import { FileCode2, Plus } from "lucide-react";
import { api, errorText, pickFile } from "../lib/api";
import { useStore } from "../store";
import { Button, Field, Modal, ModalHeader, Spinner, inputClass } from "./ui";

/** "Add a single game": pick an exe from anywhere, name it, done. */
export function AddGame() {
  const state = useStore((s) => s.addGame);
  const setAddGame = useStore((s) => s.setAddGame);
  return (
    <Modal open={state !== false} onClose={() => setAddGame(false)} className="w-[min(560px,92vw)]">
      {state !== false && <Body initialExe={state.exe} onClose={() => setAddGame(false)} />}
    </Modal>
  );
}

function Body({ initialExe, onClose }: { initialExe?: string; onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  const [exe, setExe] = useState("");
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const titleEdited = useRef(false);

  const choose = async (path: string) => {
    try {
      const s = await api.suggestManual(path);
      setExe(path);
      setFolder(s.folder);
      if (!titleEdited.current) setTitle(s.title);
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  useEffect(() => {
    if (initialExe) choose(initialExe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialExe]);

  const browse = async () => {
    const file = await pickFile({ title: "Choose the game's .exe or .cmd", name: "Programs and scripts", extensions: ["exe", "cmd"], defaultPath: folder || undefined });
    if (file) choose(file);
  };

  const add = async () => {
    setBusy(true);
    try {
      const id = await api.addGame(exe, title);
      onClose();
      useStore.getState().openDetail(id);
      toast(`Added ${title.trim() || "the game"}. Looking up its info…`);
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModalHeader title="Add a single game" subtitle="For a game that isn't inside one of your game folders" onClose={onClose} />
      <div className="space-y-5 p-6">
        <Field label="Game exe or script">
          <button
            type="button"
            onClick={browse}
            className="group flex w-full items-center gap-3 rounded-xl bg-white/[0.03] px-4 py-3.5 text-left ring-1 ring-inset ring-white/[0.08] transition-colors hover:bg-white/[0.06]"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-zinc-400 group-hover:text-white">
              <FileCode2 size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-[13.5px] ${exe ? "text-zinc-100" : "text-zinc-400"}`}>{exe ? exe.split("\\").pop() : "Choose the game's .exe or .cmd file"}</span>
              <span className="block truncate text-[12px] text-zinc-500">{exe || "You can also drag an .exe or .cmd onto the launcher window."}</span>
            </span>
            <span className="shrink-0 rounded-md bg-white/[0.07] px-2.5 py-1 text-[12.5px] font-medium text-zinc-200">Browse…</span>
          </button>
        </Field>
        <Field label="Name" hint="Used to find trailers, artwork and info. If the wrong game turns up, use Find match in the game's settings.">
          <input
            value={title}
            onChange={(e) => {
              titleEdited.current = true;
              setTitle(e.target.value);
            }}
            onKeyDown={(e) => e.key === "Enter" && exe && !busy && add()}
            placeholder="e.g. The Last of Us Part I"
            className={inputClass}
          />
        </Field>
        {folder && (
          <p className="truncate text-[12px] text-zinc-500" title={folder}>
            Game folder: <span className="text-zinc-300">{folder}</span>
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-white/[0.06] px-6 py-4">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!exe || busy} onClick={add} icon={busy ? <Spinner /> : <Plus size={15} />}>
          Add game
        </Button>
      </div>
    </>
  );
}

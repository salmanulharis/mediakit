import { BookmarkPlus } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import { attempt, go, loadPresets, toast } from "../lib/store";
import type { Operation, Stage } from "../lib/types";
import { Button, Modal } from "./kit";
import { TextBox } from "./shell";

/** Turns the current settings into a preset that works for other files. */
export function SavePreset({ operation, source, off }: { operation?: Operation; source: string; off?: string }) {
  const [got, setGot] = useState<{ stages: Stage[]; lost: string[] }>(), [name, setName] = useState("");
  const open = async () => { const c = operation && (await attempt(api.capturePreset(operation, source))); if (c) { setName(""); setGot(c); } };
  const save = async () => { const n = name.trim(); if (!n || !got) return; const p = await attempt(api.putPreset({ id: "", name: n, text: "", category: got.stages.length > 2 ? "Workflow" : operation?.op === "video" ? "Video" : "Sound", favourite: false, builtin: false, stages: got.stages, template: "" })); if (p) { setGot(undefined); void loadPresets(); toast(`${p.name} saved.`, "ok", { label: "View presets", run: () => go({ name: "presets" }) }); } };
  return <><Button kind="quiet" className="-ml-3" off={off} onClick={() => void open()}><BookmarkPlus size={14} aria-hidden />Save as preset</Button>
    {got && <Modal title="Save as preset" onClose={() => setGot(undefined)}><p className="mt-2 text-muted">Keeps these settings for other files. Tracks are chosen again for each file.</p>{got.lost.length > 0 && <p className="mt-2 text-muted">Belongs to this file only and is left out: {got.lost.join(", ")}.</p>}
      <form className="mt-4" onSubmit={(e) => { e.preventDefault(); void save(); }}><TextBox label="Name of the preset" placeholder="Name" value={name} onChange={(v) => setName(v.slice(0, 80))} /><div className="mt-5 flex justify-end gap-2"><Button onClick={() => setGot(undefined)}>Cancel</Button><Button kind="primary" type="submit" off={!name.trim() && "Enter a name."}>Save preset</Button></div></form></Modal>}</>;
}

import { Plus } from "lucide-react";
import { count, of, time } from "../lib/format";
import { pickFiles } from "../lib/store";
import type { AudioOpts, MediaFile } from "../lib/types";
import { Button, Disclosure, Field, Segmented, Select } from "../ui/kit";
import { Slider, Split, swap, useDraft } from "../ui/shell";
import { useHas } from "../ui/controls";
import { Rows } from "./Merge";
import { AUDIO, audioFields, CommandPreview, Footer, Head, isLossy, Summary, useExport, useFormats } from "./Operation";

interface Draft { order: string[]; between: "none" | "gap" | "fade"; gap: number; fade: number; audio: AudioOpts }
export function Join({ targets, skipped }: { targets: MediaFile[]; skipped: MediaFile[] }) {
  const [d, on] = useDraft<Draft>("join", () => ({ order: [], between: "none", gap: 1, fade: 2, audio: { ...AUDIO, format: "original" } })), has = useHas(), formats = useFormats();
  const rank = (f: MediaFile) => { const i = d.order.indexOf(f.path); return i < 0 ? 1e6 : i; }, files = [...targets].sort((a, b) => rank(a) - rank(b)), first = files[0]!, copy = d.audio.format === "original";
  const x = useExport("join:" + first.path, [{ f: first, operation: { op: "join", others: files.slice(1).map((f) => f.path), crossfade: d.between === "fade" ? d.fade : 0, gap: d.between === "gap" ? d.gap : 0, audio: d.audio } }]), plan = x.first, a = audioFields(d.audio, (p) => on({ audio: { ...d.audio, ...p } }), of(first, "audio")[0]!);
  const move = (from: number, to: number) => { if (to >= 0 && to < files.length) on({ order: swap(files.map((f) => f.path), from, to) }); };
  return <div className="flex h-full flex-col"><Split label="Settings" main={<div className="@container gutter min-w-0 flex-1 p-4 pr-1.5"><div className="mx-auto max-w-[920px]"><Head title="Join audio" text="They play one after another, from top to bottom." />
    <div className="mt-4 mb-2 flex items-center"><p className="mr-auto text-muted tabular-nums">{count(files.length, "file")}, {time(files.reduce((n, f) => n + (f.duration ?? 0), 0))} in total</p><Button onClick={() => void pickFiles()}><Plus size={15} aria-hidden />Add files</Button></div>
    <Rows files={files} move={move} />{skipped.length > 0 && <p className="mt-2 text-xs text-muted">{count(skipped.length, "file")} not included. This tool needs files with sound.</p>}
    <div className="mt-6">{files.length < 2 ? <p className="text-muted">Add at least one more file to join.</p> : <Summary plan={plan} problem={x.answers?.[0]?.error?.message} />}</div></div></div>}>
    <Field label="Between files"><Segmented label="Between files" value={d.between} onChange={(v) => on({ between: v as Draft["between"] })} options={[{ value: "none", label: "Nothing" }, { value: "gap", label: "Silence" }, ...(has("acrossfade") ? [] : [{ value: "fade", label: "Crossfade" }])]} /></Field>
    {d.between === "gap" && <Slider label="Silence" value={d.gap} neutral={1} min={0.1} max={30} step={0.1} unit="s" onChange={(gap) => on({ gap })} />}
    {d.between === "fade" && <Slider label="Crossfade" value={d.fade} neutral={2} min={0.1} max={15} step={0.1} unit="s" onChange={(fade) => on({ fade })} help="The end of one file fades out while the next fades in." />}
    <Field label="Format" hint={copy ? "Files of the same format are joined without re\u2011encoding, unless something goes between them." : undefined}><Select label="Format" value={d.audio.format} onChange={(format) => on({ audio: { ...d.audio, format } })} options={[{ value: "original", label: "Same as the first file" }, ...formats]} /></Field>
    {!copy && isLossy(d.audio.format) && a.quality}<div className="space-y-3 border-t border-line pt-3">{x.save}</div>
    <Disclosure title="Advanced" summary={copy ? "Command preview" : "Sample rate and channels"}>{!copy && a.advanced}{plan && <CommandPreview text={plan.command} />}</Disclosure></Split>
    <Footer wide op="join" {...x} n={1} plan={plan} /></div>;
}

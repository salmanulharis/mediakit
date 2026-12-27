import { FolderOpen } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, asError } from "../lib/api";
import { fileName, isText, of, streamDetail, trackName } from "../lib/format";
import { attempt, openOp, set, useStore } from "../lib/store";
import type { Burn, Font, MediaFile, Request, Style, SubDoc } from "../lib/types";
import { Color } from "../ui/controls";
import { Button, Disclosure, Field, NumberBox, Select, Switch } from "../ui/kit";
import { PanelTitle, Slider } from "../ui/shell";

export const STYLE: Style = { keep: false, font: "Segoe UI", size: 5.5, bold: false, color: "#ffffff", outlineColor: "#000000", outline: 5, shadow: 0, background: false, backgroundColor: "#000000", backgroundOpacity: 60, position: 2, marginV: 5, marginH: 5 };
/** Letters that need a font made for them. */
const MALAYALAM = /[\u0d00-\u0d7f]/, plain = (d: SubDoc) => d.cues.map((c) => c.text.replace(/<[^>]*>|\{[^}]*\}|\\[Nnh]/g, " ")).join(" ");

export function BurnPanel({ file: f, burn: b, onChange }: { file: MediaFile; burn: Burn | null; onChange: (b: Burn | null) => void }) {
  const files = useStore((s) => s.files), drafts = useStore((s) => s.drafts), [doc, setDoc] = useState<SubDoc>(), [fonts, setFonts] = useState<Font[]>(), [error, setError] = useState<string>();
  const inside = of(f, "subtitle"), outside = files.filter((x) => x.state === "ready" && isText(x)), id = (path: string, s: number | null) => `${s ?? ""}|${path}`;
  const cur = b && id(b.path, b.stream), picture = b?.stream != null && !!inside.find((s) => s.index === b.stream)?.image && b.path === f.path;
  // Changes made in the subtitle editor are used as they stand.
  const work = b ? (drafts[`subdoc:${id(b.path, b.stream)}`] as { now: { doc: SubDoc }; past: unknown[] } | undefined) : undefined, edited = work?.past.length ? work.now.doc : undefined;
  const put = (p: Partial<Style>) => b && onChange({ ...b, style: { ...b.style, ...p } }), seen = useRef("");
  const choose = (v: string) => { if (!v) return onChange(null); const [s, ...p] = v.split("|"), path = p.join("|"), codec = path === f.path && s ? inside.find((x) => x.index === +s)?.codec : files.find((x) => x.path === path)?.container; onChange({ path, stream: s ? +s : null, doc: null, style: { ...(b?.style ?? STYLE), keep: ["ass", "ssa"].includes(codec ?? "") } }); };
  const browse = async () => { const p = (await attempt(api.pick("subtitle")))?.[0]; if (p) onChange({ path: p, stream: null, doc: null, style: { ...(b?.style ?? STYLE), keep: /\.(ass|ssa)$/i.test(p) } }); };
  useEffect(() => { if (b && b.doc !== (edited ?? null)) onChange({ ...b, doc: edited ?? null }); }, [edited, cur]);
  useEffect(() => {
    if (!b || picture) { setDoc(undefined); return; }
    let live = true;
    setError(undefined);
    if (edited) setDoc(edited); else void api.subtitles(b.path, b.stream).then((d) => live && setDoc(d), (e) => { if (live) { setDoc(undefined); setError(asError(e).message); } });
    return () => { live = false; };
  }, [cur, edited, picture]);
  const newest = useRef({ b, put }); // The list of fonts comes later, when other settings may have changed.
  newest.current = { b, put };
  const text = useMemo(() => (doc ? [...new Set(plain(doc))].join("") : ""), [doc]);
  useEffect(() => {
    if (!text) return;
    let live = true;
    void api.fonts(text).then((l) => {
      if (!live) return;
      setFonts(l);
      // The first time, a font that has every letter is chosen.
      const b = newest.current.b; if (b && seen.current !== cur) { seen.current = cur!; const now = l.find((x) => x.name === b.style.font); if (!now || now.missing) { const good = (MALAYALAM.test(text) && l.find((x) => x.name === "Nirmala UI" && !x.missing)) || l.find((x) => x.name === "Segoe UI" && !x.missing) || l.find((x) => !x.missing); if (good) newest.current.put({ font: good.name }); } }
    });
    return () => { live = false; };
  }, [text]);
  const s = b?.style ?? STYLE, ass = !!doc && ["ass", "ssa"].includes(doc.format);
  return <><PanelTitle text="Burn in subtitles" reset={() => onChange(null)} off={!b} />
    <Field label="Subtitles"><Select label="Subtitles to burn in" value={cur ?? ""} onChange={choose} options={[{ value: "", label: "None" }, ...inside.map((x) => ({ value: id(f.path, x.index), label: trackName(f, x), hint: streamDetail(x) })), ...outside.map((x) => ({ value: id(x.path, null), label: x.name })), ...(b && !outside.some((x) => x.path === b.path) && b.path !== f.path ? [{ value: cur!, label: fileName(b.path) }] : [])]} /></Field>
    <div className="flex flex-wrap gap-2"><Button kind="quiet" className="-ml-3" onClick={() => void browse()}><FolderOpen size={14} aria-hidden />Choose a file</Button>{b && !picture && <Button kind="quiet" onClick={() => { if (files.some((x) => x.path === b.path)) { set({ selected: b.path }); openOp("text", "edit"); } }} off={files.some((x) => x.path === b.path) ? undefined : "Open this file first."}>Edit the text</Button>}</div>
    {error && <p role="alert" className="text-bad">{error}</p>}
    {!b ? <p className="text-muted">The words become part of the picture, so they show in every player and can't be turned off. The video has to be encoded again.</p> : <>
      {edited && <p className="text-xs text-muted">Uses your unsaved changes from the subtitle editor.</p>}
      {picture ? <p className="text-muted">These subtitles are pictures. They're drawn as they are, so font and colour can't be changed.</p> : <>
        {ass && <Field label="Original look" help="Uses the fonts, colours and positions stored in the subtitles."><Switch label="Keep the original look" checked={s.keep} onChange={(keep) => put({ keep })} /></Field>}
        {!s.keep && <><StyleFields style={s} put={put} fonts={fonts} base={STYLE.size}>
            <Field label="Margins" hint="Space at the top or bottom, then at the sides."><div className="flex gap-2"><NumberBox className="w-20" label="Margin at the top or bottom" value={s.marginV} min={0} max={45} step={1} unit="%" onChange={(marginV) => put({ marginV })} /><NumberBox className="w-20" label="Margin at the sides" value={s.marginH} min={0} max={45} step={1} unit="%" onChange={(marginH) => put({ marginH })} /></div></Field></StyleFields>
          <Field label="Position"><Position value={s.position} onChange={(position) => put({ position })} /></Field></>}</>}
      <p className="text-xs text-muted">While paused, the picture shows exactly what will be saved. During playback the subtitles are hidden.</p></>}</>;
}
/** Font, colours and outline of drawn text. Without a list of fonts it asks for one that suits the text. */
export function StyleFields({ style: s, put, fonts: given, text = "", base, children }: { style: Style; put: (p: Partial<Style>) => void; fonts?: Font[]; text?: string; base: number; children?: ReactNode }) {
  const [own, setOwn] = useState<Font[]>(), letters = useMemo(() => [...new Set(text)].sort().join(""), [text]), fonts = given ?? own, now = fonts?.find((x) => x.name === s.font), latest = useRef({ s, put });
  latest.current = { s, put }; // The answer comes later, when other settings may have changed.
  useEffect(() => {
    if (given || !letters) return;
    let live = true;
    const t = setTimeout(() => void api.fonts(letters).then((l) => { if (!live) return; setOwn(l); if (l.find((x) => x.name === latest.current.s.font)?.missing) { const good = (MALAYALAM.test(letters) && l.find((x) => x.name === "Nirmala UI" && !x.missing)) || l.find((x) => !x.missing); if (good) latest.current.put({ font: good.name }); } }, () => {}), 250);
    return () => { live = false; clearTimeout(t); };
  }, [letters, !!given]);
  return <><Field label="Font" hint={now?.missing ? <span className="text-warn">This font has no shape for {now.missing} of the letters used. They may look different or show as boxes.</span> : undefined}><Select label="Font" value={s.font} onChange={(font) => put({ font })} options={(fonts ?? [{ name: s.font, missing: 0 }]).map((x) => ({ value: x.name, label: x.name, hint: x.missing ? `Missing ${x.missing} of the letters used` : undefined }))} /></Field>
          <Slider label="Size" value={s.size} neutral={base} min={2} max={20} step={0.5} unit="%" onChange={(size) => put({ size })} help="Compared with the shorter side of the picture." />
          <Field label="Text colour"><Color label="Text colour" value={s.color} onChange={(color) => put({ color })} /></Field>
          <Field label="Bold"><Switch label="Bold" checked={s.bold} onChange={(bold) => put({ bold })} /></Field>
          <Disclosure bare title="Outline, shadow and margins"><Field label="Outline colour"><Color label="Outline colour" value={s.outlineColor} onChange={(outlineColor) => put({ outlineColor })} /></Field><Slider zero={STYLE.outline === 0 ? "None" : undefined} label="Outline" value={s.outline} neutral={STYLE.outline} min={0} max={20} step={0.5} unit="%" onChange={(outline) => put({ outline })} /><Slider zero="None" label="Shadow" value={s.shadow} min={0} max={20} step={0.5} unit="%" onChange={(shadow) => put({ shadow })} />
            <Field label="Box behind text"><Switch label="Box behind text" checked={s.background} onChange={(background) => put({ background })} /></Field>{s.background && <><Field label="Box colour"><Color label="Box colour" value={s.backgroundColor} onChange={(backgroundColor) => put({ backgroundColor })} /></Field><Slider label="Box strength" value={s.backgroundOpacity} neutral={60} min={0} max={100} step={5} unit="%" onChange={(backgroundOpacity) => put({ backgroundOpacity })} /></>}
            {children}</Disclosure></>;
}
const SPOTS = [[7, "Top left"], [8, "Top centre"], [9, "Top right"], [4, "Middle left"], [5, "Middle"], [6, "Middle right"], [1, "Bottom left"], [2, "Bottom centre"], [3, "Bottom right"]] as const;
export const Position = ({ value, onChange }: { value: number; onChange: (n: number) => void }) => <div role="radiogroup" aria-label="Position" className="grid w-24 grid-cols-3 gap-0.5 rounded-md border border-line-strong bg-well p-1">{SPOTS.map(([n, name]) => <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={name} data-tip={name} onClick={() => onChange(n)} className="flex h-5 items-center justify-center rounded-sm hover:bg-hover"><i className={value === n ? "h-1 w-4 rounded-full bg-accent" : "h-1 w-2 rounded-full bg-control/60"} /></button>)}</div>;

/** The finished frame, drawn by FFmpeg with the same settings as the export. */
export function Drawn({ request, at }: { request?: Request; at: number }) {
  const [img, setImg] = useState<string>(), [shown, setShown] = useState<string>(), [error, setError] = useState<string>(), sig = JSON.stringify([request?.operation, at]);
  useEffect(() => {
    if (!request) return;
    let live = true;
    const t = setTimeout(() => void api.drawn(request, at).then((u) => { if (live) { setImg(u); setShown(sig); setError(undefined); } }, (e) => { if (live && asError(e).message !== "Cancelled") setError(asError(e).message); }), 120);
    return () => { live = false; clearTimeout(t); };
  }, [sig]);
  return <>{shown !== sig && !error && <span className="absolute top-2 right-2 z-10 rounded-sm bg-black/70 px-2 py-0.5 text-xs text-white">Updating</span>}{img && <img src={img} alt="Finished picture" data-drawn={sig} draggable={false} className="absolute inset-0 h-full w-full bg-[#0c0c0f] object-contain" />}{error && <p role="alert" className="absolute bottom-3 rounded-md bg-black/75 px-3 py-1.5 text-xs text-white">{error}</p>}</>;
}

import type { Option } from "../ui/kit";
import { pickFolder } from "./store";
import { fileName } from "./format";

/** Options for a "Save to" menu. An empty value means next to the source file. */
export function folderOptions(current: string | null, preferred?: string | null): Option[] {
  const known = [...new Set([preferred, current].filter((x): x is string => !!x))];
  return [{ value: "", label: "Same folder as the original" }, ...known.map((f) => ({ value: f, label: fileName(f) || f, hint: f })), { value: "browse", label: "Choose a folder…" }];
}
export async function chooseFolder(v: string, done: (f: string | null) => void) {
  if (v !== "browse") return done(v || null);
  const f = await pickFolder();
  if (f) done(f);
}

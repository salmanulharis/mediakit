import { ACCEPT, importAndAdd, importLocal } from "./store";
import type { MediaFile } from "./types";
/** Opens the browser's own file picker. Files are read locally for basic details and never sent anywhere. */
export function pickFiles(then?: (f: MediaFile[]) => void, multiple = true) {
  const el = document.createElement("input");
  el.type = "file"; el.multiple = multiple; el.accept = ACCEPT;
  el.onchange = async () => { if (!el.files?.length) return; if (then) { const f = await importLocal(el.files); if (f.length) then(f); } else void importAndAdd(el.files); };
  el.click();
}

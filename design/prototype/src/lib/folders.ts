import type { Option } from "../ui/kit";
export const FOLDERS: Option[] = [
  { value: "source", label: "Same folder as the original" },
  { value: "C:\\Users\\You\\Videos\\MediaKit", label: "Videos\\MediaKit", hint: "C:\\Users\\You\\Videos\\MediaKit" },
  { value: "D:\\Exports", label: "D:\\Exports" },
  { value: "browse", label: "Choose a folder…", off: "Available in the desktop app. Browsers can't return folder paths." },
];

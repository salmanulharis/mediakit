//! Installed fonts, and whether they contain the letters a text needs.
use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
pub struct Font {
    pub name: String,
    /// Letters of the text this font doesn't have.
    pub missing: usize,
}

#[cfg(windows)]
pub fn list(text: &str) -> Vec<Font> {
    use std::collections::BTreeSet;
    use windows_sys::Win32::{Foundation::LPARAM, Graphics::Gdi::*};

    unsafe extern "system" fn each(
        f: *const LOGFONTW,
        _: *const TEXTMETRICW,
        kind: u32,
        out: LPARAM,
    ) -> i32 {
        let name = unsafe { &(*f).lfFaceName };
        let n = name.iter().position(|c| *c == 0).unwrap_or(name.len());
        let s = String::from_utf16_lossy(&name[..n]);
        // Bitmap fonts can't be used, and names with @ are the same fonts turned for vertical text.
        if kind & TRUETYPE_FONTTYPE != 0 && !s.starts_with('@') {
            unsafe { (*(out as *mut BTreeSet<String>)).insert(s) };
        }
        1
    }
    let letters: Vec<u16> = text
        .chars()
        .filter(|c| !c.is_whitespace() && !c.is_control() && !('\u{200b}'..='\u{200f}').contains(c))
        .collect::<BTreeSet<char>>()
        .into_iter()
        // This lookup covers the characters of nearly every language, but not emoji.
        .filter(|c| (*c as u32) < 0x10000)
        .map(|c| c as u32 as u16)
        .take(2000)
        .collect();
    let mut names = BTreeSet::<String>::new();
    let mut out = vec![];
    unsafe {
        let dc = CreateCompatibleDC(std::ptr::null_mut());
        if dc.is_null() {
            return out;
        }
        let mut f: LOGFONTW = std::mem::zeroed();
        f.lfCharSet = DEFAULT_CHARSET as _;
        EnumFontFamiliesExW(dc, &f, Some(each), &mut names as *mut _ as LPARAM, 0);
        for name in names {
            let mut missing = 0;
            if !letters.is_empty() {
                f.lfFaceName = [0; 32];
                for (i, c) in name.encode_utf16().take(31).enumerate() {
                    f.lfFaceName[i] = c;
                }
                let h = CreateFontIndirectW(&f);
                let old = SelectObject(dc, h as _);
                let mut g = vec![0u16; letters.len()];
                GetGlyphIndicesW(
                    dc,
                    letters.as_ptr(),
                    letters.len() as i32,
                    g.as_mut_ptr(),
                    1,
                );
                missing = g.iter().filter(|x| **x == 0xffff).count();
                SelectObject(dc, old);
                DeleteObject(h as _);
            }
            out.push(Font { name, missing });
        }
        DeleteDC(dc);
    }
    out
}
#[cfg(not(windows))]
pub fn list(_: &str) -> Vec<Font> {
    vec![]
}

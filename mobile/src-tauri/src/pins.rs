//! The certificates of your own PCs, for links that are encrypted on a home network.
//!
//! No company can vouch for an address such as 192.168.1.20, so Atlas signs its certificate itself, and a phone refuses such
//! a page. The app may open it all the same, but only with the very certificate that the PC proved to be its own, with the
//! code you typed (see look.rs). Any other certificate at that address stays refused.
//!
//! They are kept in pins.json, in the private folder of the app. MainActivity.kt reads the same file.
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use sha2::{Digest, Sha256};

static PINS: OnceLock<Pins> = OnceLock::new();

pub struct Pins {
    file: PathBuf,
    /// "192.168.1.20:47800" and the whole certificate (DER) as hexadecimal numbers.
    all: Mutex<BTreeMap<String, String>>,
}

impl Pins {
    fn read(file: PathBuf) -> Self {
        let all = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self { file, all: Mutex::new(all) }
    }
    /// None takes it away. False when it could not be written down: then the page can not be opened either.
    fn put(&self, pc: &str, certificate: Option<String>) -> bool {
        let mut all = self.all.lock().unwrap();
        match certificate {
            Some(c) => all.insert(pc.to_owned(), c),
            None => all.remove(pc),
        };
        // First beside it, so that a phone that turns off in between never leaves half a file.
        let beside = self.file.with_extension("new");
        let _ = self.file.parent().map(std::fs::create_dir_all);
        serde_json::to_vec(&*all).is_ok_and(|b| std::fs::write(&beside, b).and_then(|()| std::fs::rename(&beside, &self.file)).is_ok())
    }
}

pub fn start(dir: &Path) {
    let _ = PINS.set(Pins::read(dir.join("pins.json")));
}
pub fn get(pc: &str) -> Option<String> {
    PINS.get()?.all.lock().unwrap().get(pc).cloned()
}
pub fn put(pc: &str, certificate: Option<String>) -> bool {
    PINS.get().is_some_and(|p| p.put(pc, certificate))
}
/// Is this the certificate of that PC?
#[cfg(target_os = "ios")]
pub fn is_own(pc: &str, der: &[u8]) -> bool {
    !der.is_empty() && get(pc).is_some_and(|c| c == hex(der))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn unhex(text: &str) -> Option<Vec<u8>> {
    (text.is_ascii() && text.len().is_multiple_of(2))
        .then(|| (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect())?
}
/// Written the way the PC writes it: "AB:CD:...".
pub fn fingerprint(certificate: &str) -> Option<String> {
    let sum = Sha256::digest(unhex(certificate)?);
    Some(sum.iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_certificate_until_it_is_taken_away() {
        let file = std::env::temp_dir().join(format!("atlas-pins-{}", std::process::id())).join("pins.json");
        let pins = Pins::read(file.clone());
        assert!(pins.put("192.168.1.20:47800", Some("0a0b".into())));
        assert_eq!(Pins::read(file.clone()).all.lock().unwrap().get("192.168.1.20:47800").map(String::as_str), Some("0a0b"));
        assert!(pins.put("192.168.1.20:47800", None));
        assert!(Pins::read(file.clone()).all.lock().unwrap().is_empty());
        std::fs::write(&file, "{half").unwrap();
        assert!(Pins::read(file.clone()).all.lock().unwrap().is_empty());
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    #[test]
    fn reads_and_writes_numbers() {
        assert_eq!(unhex("0aff"), Some(vec![10, 255]));
        assert_eq!(hex(&[10, 255]), "0aff");
        for no in ["0", "zz", "é1"] {
            assert_eq!(unhex(no), None);
        }
        assert!(fingerprint("").unwrap().starts_with("E3:B0:C4:42:"));
    }
}

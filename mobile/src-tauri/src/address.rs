//! Which addresses the app will open: a PC on a private network, and nothing else.
use std::net::Ipv4Addr;

use tauri::Url;

/// The port Atlas uses unless its owner chose another (DEFAULT_PORT in src/core/door.ts).
const DEFAULT_PORT: u16 = 47800;

/// What was found in the text a person typed or pasted.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Found {
    pub address: String,
    /// The invitation code, when it was in the same text.
    pub code: Option<String>,
}

/// The same ranges as privateAddresses() in src/core/door.ts: home networks, VPNs and Tailscale.
fn is_private(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    ip.is_private() || (a == 100 && (64..128).contains(&b))
}

/// Reads "100.101.102.103:47800" exactly. Anything else is None.
pub fn exact(text: &str) -> Option<(Ipv4Addr, u16)> {
    let (ip, port) = text.split_once(':')?;
    let ip: Ipv4Addr = ip.parse().ok()?;
    let port: u16 = port.parse().ok()?;
    (is_private(ip) && port >= 1024).then_some((ip, port))
}

/// Finds the address, and the invitation code if there is one, in a link or in a whole message.
pub fn find(text: &str) -> Option<Found> {
    let text: String = text.chars().take(4000).collect();
    let address = text.split(|c: char| !(c.is_ascii_digit() || c == '.' || c == ':')).find_map(|word| {
        let word = word.trim_matches(|c| c == '.' || c == ':');
        if word.contains(':') {
            exact(word).map(|_| word.to_owned())
        } else {
            let whole = format!("{word}:{DEFAULT_PORT}");
            exact(&whole).map(|_| whole)
        }
    })?;
    let code = text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).find(|w| is_code(w)).map(str::to_ascii_uppercase);
    Some(Found { address, code })
}

/// Four groups of four, as newCode() in src/core/people.ts makes them, with MINE- before it for the owner's own phone.
pub fn is_code(word: &str) -> bool {
    let groups: Vec<&str> = word.split('-').collect();
    (groups.len() == 4 || (groups.len() == 5 && groups[0].eq_ignore_ascii_case("MINE")))
        && groups.iter().all(|g| g.len() == 4 && g.bytes().all(|b| b.is_ascii_alphanumeric()))
}

/// A code the way people type one: with or without dashes and spaces.
pub fn tidy_code(text: &str) -> Option<String> {
    let all: Vec<char> = text.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_uppercase()).take(40).collect();
    let code = all.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-");
    is_code(&code).then_some(code)
}

/// Is this page, or this file, on the PC that is open now? A PC with a certificate of its own is never opened without it.
pub fn is_on(url: &Url, pc: &str, encrypted: bool) -> bool {
    url.scheme() == if encrypted { "https" } else { "http" }
        && url.username().is_empty()
        && url.password().is_none()
        && exact(pc).is_some_and(|(ip, port)| url.host_str() == Some(ip.to_string().as_str()) && url.port_or_known_default() == Some(port))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_address_in_what_people_paste() {
        for text in [
            "http://100.101.102.103:47800/",
            "100.101.102.103",
            " 100.101.102.103:47800 ",
            "Open http://100.101.102.103:47800/.",
            "The link is 100.101.102.103.",
        ] {
            let found = find(text).unwrap_or_else(|| panic!("{text}"));
            assert_eq!(found.address, "100.101.102.103:47800", "{text}");
            assert_eq!(found.code, None);
        }
        assert_eq!(find("http://192.168.1.20:5000/").unwrap().address, "192.168.1.20:5000");
    }

    #[test]
    fn finds_the_code_beside_it() {
        let found = find("Link: http://10.0.0.5:47800/\nCode: abcd-EFGH-2345-wxyz.").unwrap();
        assert_eq!(found.code.as_deref(), Some("ABCD-EFGH-2345-WXYZ"));
        assert_eq!(find("10.0.0.5 ABCD-EFGH-2345").unwrap().code, None);
        assert_eq!(find("https://10.0.0.5:47800/ mine-abcd-efgh-2345-wxyz").unwrap().code.as_deref(), Some("MINE-ABCD-EFGH-2345-WXYZ"));
        assert_eq!(tidy_code(" abcd efgh2345-wxyz ").as_deref(), Some("ABCD-EFGH-2345-WXYZ"));
        assert_eq!(tidy_code("mineabcdefgh2345wxyz").as_deref(), Some("MINE-ABCD-EFGH-2345-WXYZ"));
        for no in ["", "abcd", "abcd-efgh-2345-wxyz-6789", "abcd-efgh-2345-wxy"] {
            assert_eq!(tidy_code(no), None, "{no}");
        }
    }

    #[test]
    fn refuses_everything_that_is_not_private() {
        for text in [
            "",
            "atlas",
            "8.8.8.8",
            "http://example.com/",
            "127.0.0.1",
            "0.0.0.0",
            "169.254.1.1",
            "172.32.0.1",
            "100.63.0.1",
            "100.128.0.1",
            "192.168.1.300",
            "192.168.1",
            "192.168.1.5:80",
            "192.168.1.5:99999",
            "1.2.3.4.5",
        ] {
            assert_eq!(find(text), None, "{text}");
        }
    }

    #[test]
    fn only_the_open_pc_counts() {
        let pc = "192.168.1.20:47800";
        let on = |u: &str| is_on(&Url::parse(u).unwrap(), pc, false);
        assert!(on("http://192.168.1.20:47800/"));
        assert!(on("http://192.168.1.20:47800/api/pictures/x.png"));
        for u in [
            "https://192.168.1.20:47800/",
            "http://192.168.1.20/",
            "http://192.168.1.21:47800/",
            "http://192.168.1.20:47800@example.com/",
            "http://me@192.168.1.20:47800/",
            "http://192.168.1.20.example.com:47800/",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ] {
            assert!(!on(u), "{u}");
        }
        // With a certificate of its own, only the encrypted page counts.
        let sealed = |u: &str| is_on(&Url::parse(u).unwrap(), pc, true);
        assert!(sealed("https://192.168.1.20:47800/"));
        assert!(!sealed("http://192.168.1.20:47800/") && !sealed("https://192.168.1.21:47800/") && !sealed("https://192.168.1.20/"));
    }
}

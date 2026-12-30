//! Looks whether an Atlas PC answers, before the app opens it, so that it can say in plain words what is wrong. For a link that
//! is encrypted with the PC's own certificate, it also finds out here which certificate that is.
//!
//! What is said here goes over the network in plain, so nothing of it is believed by itself. The PC proves its certificate with
//! the code that you typed: the code is never sent, only a name made from it, and a proof that nobody can make without it. The
//! other side of this is vouch() in src/core/door.ts, and the names and secrets are those of src/core/sealed.ts.
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use hmac::{Hmac, KeyInit, Mac};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{address, pins};

const PATIENCE: Duration = Duration::from_secs(6);
/// APP_NAME in src/core/app.ts.
const NAME: &str = "Atlas AI Command";
/// How every code for the owner's own phone begins (src/core/phones.ts). It is worth more than an invitation, so a page is
/// opened with it only when the PC has proven itself.
const OWN: &str = "MINE-";

/// "atlas", or why not: "address", "silent", "refused", "other", "code" (it is encrypted, and the code is needed to know the
/// PC), "proof" (the PC could not prove itself with that code), or "changed" (it is not the certificate it had).
pub fn look(pc: &str, code: Option<&str>) -> &'static str {
    let Some((ip, port)) = address::exact(pc) else {
        return "address";
    };
    let at = SocketAddr::from((ip, port));
    let hello = match ask(at, pc, "/api/hello") {
        Ok(answer) => match json(&answer).filter(|v| v["app"] == NAME) {
            Some(hello) => hello,
            None => return "other",
        },
        Err(e) if e.kind() == ErrorKind::ConnectionRefused => return "refused",
        Err(_) => return "silent",
    };
    let encrypted = hello["encrypted"] == true;
    let known = pins::get(pc);
    if let Some(code) = code {
        if !encrypted && known.is_none() && !code.starts_with(OWN) {
            return "atlas";
        }
        return match vouched(at, pc, code) {
            // The PC itself says that it uses no certificate here, for example because Tailscale encrypts.
            Some(c) if c.is_empty() => {
                if known.is_none() || pins::put(pc, None) {
                    "atlas"
                } else {
                    "proof"
                }
            }
            Some(c) if pins::put(pc, Some(c.clone())) => "atlas",
            _ => "proof",
        };
    }
    match known {
        Some(c) if encrypted && pins::fingerprint(&c).as_deref() == hello["certificate"].as_str() => "atlas",
        Some(_) => "changed", // also when it says that it does not encrypt any more: anybody could say that
        None if encrypted => "code",
        None => "atlas",
    }
}

fn mac(secret: &[u8], text: &str) -> Hmac<Sha256> {
    Hmac::<Sha256>::new_from_slice(secret).expect("any length will do").chain_update(text)
}
/// The name and the secret that belong to a code: sealFromCode() in src/core/sealed.ts.
fn seal(code: &str) -> (String, Vec<u8>) {
    let print = Sha256::digest(code.to_ascii_uppercase());
    let name = pins::hex(&mac(&print, "atlas sealed line: name").finalize().into_bytes());
    (name[..32].to_owned(), mac(&print, "atlas sealed line: secret").finalize().into_bytes().to_vec())
}
/// The certificate that the PC proved to be its own. Empty when it proved that it uses none.
fn proven(answer: &Value, secret: &[u8], nonce: &str, pc: &str) -> Option<String> {
    let certificate = answer["certificate"].as_str().filter(|c| c.len() < 8000)?;
    let proof = pins::unhex(answer["proof"].as_str()?)?;
    pins::unhex(certificate)?;
    mac(secret, &format!("atlas door certificate\n{nonce}\n{pc}\n{certificate}")).verify_slice(&proof).ok()?;
    Some(certificate.to_owned())
}
fn vouched(at: SocketAddr, pc: &str, code: &str) -> Option<String> {
    let (name, secret) = seal(code);
    let mut nonce = [0; 32];
    getrandom::fill(&mut nonce).ok()?;
    let nonce = pins::hex(&nonce);
    let answer = ask(at, pc, &format!("/api/vouch?name={name}&nonce={nonce}")).ok()?;
    proven(&json(&answer)?, &secret, &nonce, pc)
}

fn ask(at: SocketAddr, host: &str, path: &str) -> std::io::Result<Vec<u8>> {
    let mut line = TcpStream::connect_timeout(&at, PATIENCE)?;
    line.set_read_timeout(Some(PATIENCE))?;
    line.set_write_timeout(Some(PATIENCE))?;
    write!(line, "GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\nConnection: close\r\n\r\n")?;
    let mut answer = Vec::new();
    line.take(16 * 1024).read_to_end(&mut answer)?;
    Ok(answer)
}

/// What the PC says, when it says yes.
fn json(answer: &[u8]) -> Option<Value> {
    let text = String::from_utf8_lossy(answer);
    let (head, body) = text.split_once("\r\n\r\n")?;
    // The body may come in pieces, each with its length on a line before it.
    let json = body.get(body.find('{')?..=body.rfind('}')?)?;
    serde_json::from_str::<Value>(json).ok().filter(|_| head.starts_with("HTTP/1.1 200"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_atlas_from_something_else() {
        let hello = |answer: &[u8]| json(answer).filter(|v| v["app"] == NAME);
        assert!(hello(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2e\r\n{\"app\":\"Atlas AI Command\",\"signedIn\":false}\r\n0\r\n\r\n"
        )
        .is_some_and(|v| v["encrypted"].is_null()));
        assert!(hello(b"HTTP/1.1 200 OK\r\n\r\n{\"app\":\"Printer\"}").is_none());
        assert!(hello(b"HTTP/1.1 403 Forbidden\r\n\r\n{\"app\":\"Atlas AI Command\"}").is_none());
        assert!(hello(b"HTTP/1.1 200 OK\r\n\r\n<html>").is_none());
        assert!(hello(b"").is_none());
    }

    #[test]
    fn never_asks_a_public_address() {
        assert_eq!(look("8.8.8.8:47800", None), "address");
        assert_eq!(look("127.0.0.1:47800", Some("MINE-AAAA-BBBB-CCCC-DDDD")), "address");
    }

    /// The numbers were made by src/core/sealed.ts and vouch() in src/core/door.ts.
    #[test]
    fn believes_only_a_proof_made_with_the_code() {
        let (pc, nonce) = ("192.168.1.20:47800", "ab".repeat(32));
        let (name, secret) = seal("mine-AAAA-BBBB-CCCC-DDDD");
        assert_eq!(name, "beaac5950ee1a05309e4e14ca2c53f27");
        let good =
            serde_json::json!({ "certificate": "0a0b", "proof": "137f51f70eeb91482b673b568622b5ba37a6e470c303cb7ba2565b6fa71573dc" });
        assert_eq!(proven(&good, &secret, &nonce, pc).as_deref(), Some("0a0b"));
        let none = serde_json::json!({ "certificate": "", "proof": "e4b65045abd99ddf1674bde6fb4fe24ce38f834d29f6753dbefebbc0bfb981fc" });
        assert_eq!(proven(&none, &secret, &nonce, pc).as_deref(), Some(""));
        // Another certificate, "none" instead of one, another question, another PC, another code.
        for swapped in ["0a0c", ""] {
            assert_eq!(proven(&serde_json::json!({ "certificate": swapped, "proof": good["proof"] }), &secret, &nonce, pc), None);
        }
        assert_eq!(proven(&good, &secret, &"cd".repeat(32), pc), None);
        assert_eq!(proven(&good, &secret, &nonce, "192.168.1.21:47800"), None);
        assert_eq!(proven(&good, &seal("MINE-AAAA-BBBB-CCCC-DDDE").1, &nonce, pc), None);
        assert_eq!(proven(&serde_json::json!({ "certificate": "0a0b" }), &secret, &nonce, pc), None);
    }
}

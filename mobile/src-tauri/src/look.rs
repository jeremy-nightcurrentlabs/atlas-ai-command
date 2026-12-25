//! Looks whether an Atlas PC answers, before the app opens it, so that it can say in plain words what is wrong.
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use crate::address;

const PATIENCE: Duration = Duration::from_secs(6);
/// APP_NAME in src/core/app.ts.
const NAME: &str = "Atlas AI Command";

/// "atlas", or why not: "address", "silent", "refused", "other", or "encrypted": Atlas, but only for browsers that accept
/// its own certificate, which the web view of a phone does not.
pub fn look(pc: &str) -> &'static str {
    let Some((ip, port)) = address::exact(pc) else {
        return "address";
    };
    match ask(SocketAddr::from((ip, port)), pc) {
        Ok(answer) => match hello(&answer) {
            Some(hello) if hello["encrypted"] == true => "encrypted",
            Some(_) => "atlas",
            None => "other",
        },
        Err(e) if e.kind() == ErrorKind::ConnectionRefused => "refused",
        Err(_) => "silent",
    }
}

fn ask(at: SocketAddr, host: &str) -> std::io::Result<Vec<u8>> {
    let mut line = TcpStream::connect_timeout(&at, PATIENCE)?;
    line.set_read_timeout(Some(PATIENCE))?;
    line.set_write_timeout(Some(PATIENCE))?;
    write!(line, "GET /api/hello HTTP/1.1\r\nHost: {host}\r\nAccept: application/json\r\nConnection: close\r\n\r\n")?;
    let mut answer = Vec::new();
    line.take(16 * 1024).read_to_end(&mut answer)?;
    Ok(answer)
}

/// What Atlas says about itself, if it is Atlas.
fn hello(answer: &[u8]) -> Option<serde_json::Value> {
    let text = String::from_utf8_lossy(answer);
    let (head, body) = text.split_once("\r\n\r\n")?;
    // The body may come in pieces, each with its length on a line before it.
    let json = body.get(body.find('{')?..=body.rfind('}')?)?;
    serde_json::from_str::<serde_json::Value>(json).ok().filter(|v| head.starts_with("HTTP/1.1 200") && v["app"] == NAME)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_atlas_from_something_else() {
        assert!(hello(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2e\r\n{\"app\":\"Atlas AI Command\",\"signedIn\":false}\r\n0\r\n\r\n"
        )
        .is_some_and(|v| v["encrypted"].is_null()));
        assert!(hello(b"HTTP/1.1 200 OK\r\n\r\n{\"app\":\"Atlas AI Command\",\"signedIn\":false,\"encrypted\":true}")
            .is_some_and(|v| v["encrypted"] == true));
        assert!(hello(b"HTTP/1.1 200 OK\r\n\r\n{\"app\":\"Printer\"}").is_none());
        assert!(hello(b"HTTP/1.1 403 Forbidden\r\n\r\n{\"app\":\"Atlas AI Command\"}").is_none());
        assert!(hello(b"HTTP/1.1 200 OK\r\n\r\n<html>").is_none());
        assert!(hello(b"").is_none());
    }

    #[test]
    fn never_asks_a_public_address() {
        assert_eq!(look("8.8.8.8:47800"), "address");
        assert_eq!(look("127.0.0.1:47800"), "address");
    }
}

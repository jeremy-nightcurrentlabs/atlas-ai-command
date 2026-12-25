//! Looks whether an Atlas PC answers, before the app opens it, so that it can say in plain words what is wrong.
use std::io::{ErrorKind, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

use crate::address;

const PATIENCE: Duration = Duration::from_secs(6);
/// APP_NAME in src/core/app.ts.
const NAME: &str = "Atlas AI Command";

/// "atlas", or why not: "address", "silent", "refused", "other".
pub fn look(pc: &str) -> &'static str {
    let Some((ip, port)) = address::exact(pc) else {
        return "address";
    };
    match ask(SocketAddr::from((ip, port)), pc) {
        Ok(answer) if is_atlas(&answer) => "atlas",
        Ok(_) => "other",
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

fn is_atlas(answer: &[u8]) -> bool {
    let text = String::from_utf8_lossy(answer);
    let Some((head, body)) = text.split_once("\r\n\r\n") else {
        return false;
    };
    // The body may come in pieces, each with its length on a line before it.
    let Some(json) = body.find('{').and_then(|a| body.rfind('}').map(|b| &body[a..=b])) else {
        return false;
    };
    head.starts_with("HTTP/1.1 200") && serde_json::from_str::<serde_json::Value>(json).is_ok_and(|v| v["app"] == NAME)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_atlas_from_something_else() {
        assert!(is_atlas(
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2e\r\n{\"app\":\"Atlas AI Command\",\"signedIn\":false}\r\n0\r\n\r\n"
        ));
        assert!(!is_atlas(b"HTTP/1.1 200 OK\r\n\r\n{\"app\":\"Printer\"}"));
        assert!(!is_atlas(b"HTTP/1.1 403 Forbidden\r\n\r\n{\"app\":\"Atlas AI Command\"}"));
        assert!(!is_atlas(b"HTTP/1.1 200 OK\r\n\r\n<html>"));
        assert!(!is_atlas(b""));
    }

    #[test]
    fn never_asks_a_public_address() {
        assert_eq!(look("8.8.8.8:47800"), "address");
        assert_eq!(look("127.0.0.1:47800"), "address");
    }
}

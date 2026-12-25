//! For test/try-app.mjs only: lets the trial press the buttons of the app on an iPhone simulator, where there is no other way.
//! It is built in only with `--features trial`. The apps that are given out are built without it.
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::sync::mpsc;
use std::time::Duration;

use tauri::WebviewWindow;

/// Reads one script a line (as a JSON string) from this computer, runs it in the page, and writes back what it gave.
pub fn listen(window: WebviewWindow) {
    let Some(port) = std::env::var("ATLAS_TRIAL").ok().and_then(|p| p.parse::<u16>().ok()) else {
        return;
    };
    std::thread::spawn(move || -> std::io::Result<()> {
        let mut out = TcpStream::connect(("127.0.0.1", port))?;
        for line in BufReader::new(out.try_clone()?).lines() {
            let script: String = serde_json::from_str(&line?).unwrap_or_default();
            let (give, get) = mpsc::channel();
            let _ = window.eval_with_callback(script, move |value| {
                let _ = give.send(value);
            });
            let value = get.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
            writeln!(out, "{}", serde_json::json!(value))?;
        }
        Ok(())
    });
}

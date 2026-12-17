// Diagnostic probe for the Windows SMTC watcher.
// Run with: cargo run --manifest-path windows/src-tauri/Cargo.toml --example smtc_probe
// Prints one JSON line with the best current media session (or an error).

fn main() {
    match notchlyrics_tauri_lib::media::probe_once() {
        Ok(Some(state)) => {
            let json = serde_json::to_string(&state).unwrap_or_else(|_| "{}".to_string());
            println!("{}", json);
        }
        Ok(None) => println!("{{\"sessions\":0}}"),
        Err(err) => {
            let escaped = err.replace('\\', "\\\\").replace('"', "\\'");
            println!("{{\"error\":\"{}\"}}", escaped);
        }
    }
}

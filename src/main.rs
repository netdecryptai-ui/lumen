//! Lumen — a localhost system care dashboard for Windows.
//!
//! Running `Lumen.exe` starts a loopback-only HTTP server, opens the default
//! browser at `http://127.0.0.1:<port>` and shuts down cleanly when the UI asks
//! it to. Everything (UI, monitor, cleaner, specs) ships inside this binary.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cleaner;
mod metrics;
mod specs;
mod win;

use cleaner::Cleaner;
use metrics::Metrics;
use serde_json::{json, Value};
use specs::SpecStore;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tiny_http::{Header, Method, Request, Response, Server};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_BODY_BYTES: u64 = 16 * 1024 * 1024;
const INDEX_HTML: &str = include_str!("web/index.html");
const APP_CSS: &str = include_str!("web/app.css");
const APP_JS: &str = include_str!("web/app.js");

const CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

struct AppState {
    token: String,
    port: u16,
    started_unix: u64,
    metrics: Arc<RwLock<Metrics>>,
    specs: Arc<SpecStore>,
    cleaner: Arc<Cleaner>,
    shutdown: AtomicBool,
}

struct Args {
    port: Option<u16>,
    no_open: bool,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args {
        port: None,
        no_open: false,
    };
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--no-open" => args.no_open = true,
            "--port" => {
                let raw = it.next().ok_or("--port needs a number, e.g. --port 4173")?;
                let p: u16 = raw.parse().map_err(|_| format!("Invalid port: {raw}"))?;
                args.port = Some(p);
            }
            "--help" | "-h" => {
                println!(
                    "Lumen {VERSION} — localhost PC cleaner, monitor and specs dashboard\n\n\
                     USAGE:\n  Lumen.exe [--port <port>] [--no-open]\n\n\
                     OPTIONS:\n  --port <port>   Use a specific localhost port (default: first free port from 4173)\n  --no-open       Start the server without opening the browser\n  -h, --help      Show this help\n  -V, --version   Show version"
                );
                std::process::exit(0);
            }
            "-V" | "--version" => {
                println!("Lumen {VERSION}");
                std::process::exit(0);
            }
            other => {
                if let Some(rest) = other.strip_prefix("--port=") {
                    let p: u16 = rest.parse().map_err(|_| format!("Invalid port: {rest}"))?;
                    args.port = Some(p);
                } else {
                    return Err(format!("Unknown argument: {other}"));
                }
            }
        }
    }
    Ok(args)
}

fn main() {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("Lumen: {e}");
            std::process::exit(2);
        }
    };

    win::com_init();

    let (server, port) = match acquire_server(args.port) {
        Acquire::Bound(server, port) => (server, port),
        Acquire::AlreadyRunning(port) => {
            let url = format!("http://127.0.0.1:{port}/");
            if !args.no_open {
                win::open_browser(&url);
            }
            return;
        }
        Acquire::Failed(message) => {
            eprintln!("Lumen: {message}");
            std::process::exit(1);
        }
    };

    let url = format!("http://127.0.0.1:{port}/");
    let metrics = metrics::spawn_sampler();
    let specs = SpecStore::new();
    let cleaner = Cleaner::new();
    let state = AppState {
        token: win::random_token(),
        port,
        started_unix: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
        metrics,
        specs,
        cleaner,
        shutdown: AtomicBool::new(false),
    };

    eprintln!("Lumen {VERSION} is running at {url}");
    eprintln!("Bound to 127.0.0.1 only. Close this window or use Quit in the app to stop.");

    if !args.no_open {
        win::open_browser(&url);
    }

    while !state.shutdown.load(Ordering::SeqCst) {
        match server.recv_timeout(Duration::from_millis(200)) {
            Ok(Some(request)) => handle_request(request, &state),
            Ok(None) => continue,
            Err(e) => {
                eprintln!("Lumen server error: {e}");
                break;
            }
        }
    }
}

/* ------------------------------------------------------------------ */
/* Port selection / single-instance detection                           */
/* ------------------------------------------------------------------ */

enum Acquire {
    Bound(Server, u16),
    AlreadyRunning(u16),
    Failed(String),
}

fn acquire_server(explicit: Option<u16>) -> Acquire {
    if let Some(port) = explicit {
        return match Server::http(("127.0.0.1", port)) {
            Ok(server) => {
                let actual = bound_port(&server, port);
                Acquire::Bound(server, actual)
            }
            Err(_) if probe_existing_lumen(port) => Acquire::AlreadyRunning(port),
            Err(e) => Acquire::Failed(format!("Port {port} is not available ({e}). Try another --port.")),
        };
    }

    for port in 4173..=4195u16 {
        match Server::http(("127.0.0.1", port)) {
            Ok(server) => return Acquire::Bound(server, port),
            Err(_) => {
                if probe_existing_lumen(port) {
                    return Acquire::AlreadyRunning(port);
                }
            }
        }
    }

    // Every preferred port is taken by something else: let the OS choose.
    match Server::http(("127.0.0.1", 0)) {
        Ok(server) => {
            let port = bound_port(&server, 4173);
            Acquire::Bound(server, port)
        }
        Err(e) => Acquire::Failed(format!("Could not bind a localhost port ({e}).")),
    }
}

fn bound_port(server: &Server, fallback: u16) -> u16 {
    server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .unwrap_or(fallback)
}

/// Checks whether an already-running Lumen instance owns this port, so
/// launching the exe twice simply focuses the existing dashboard.
fn probe_existing_lumen(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(350)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(350)));
    let req = format!(
        "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut response = String::new();
    let _ = stream.take(4096).read_to_string(&mut response);
    response.contains("\"app\":\"lumen\"")
}

/* ------------------------------------------------------------------ */
/* HTTP plumbing                                                        */
/* ------------------------------------------------------------------ */

fn header<'a>(request: &'a Request, name: &str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case(name))
        .map(|h| h.value.as_str())
}

fn make_header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid static header")
}

fn send_bytes(request: Request, status: u16, content_type: &'static str, body: Vec<u8>, cache: &'static str) -> bool {
    let mut response = Response::from_data(body)
        .with_status_code(status)
        .with_header(make_header("Content-Type", content_type))
        .with_header(make_header("Cache-Control", cache))
        .with_header(make_header("X-Content-Type-Options", "nosniff"))
        .with_header(make_header("Referrer-Policy", "no-referrer"))
        .with_header(make_header("X-Frame-Options", "DENY"))
        .with_header(make_header("Cross-Origin-Resource-Policy", "same-origin"));
    if content_type.starts_with("text/html") {
        response = response.with_header(make_header("Content-Security-Policy", CSP));
    }
    request.respond(response).is_ok()
}

fn send_json(request: Request, status: u16, value: &Value) {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{\"error\":\"serialization failed\"}".to_vec());
    let _ = send_bytes(request, status, "application/json; charset=utf-8", body, "no-store");
}

fn send_error(request: Request, status: u16, message: impl Into<String>) {
    send_json(request, status, &json!({ "error": message.into() }));
}

fn read_json(request: &mut Request) -> Result<Value, String> {
    let mut body = String::new();
    let mut reader = request.as_reader().take(MAX_BODY_BYTES + 1);
    reader
        .read_to_string(&mut body)
        .map_err(|_| "Could not read the request body.".to_string())?;
    if body.len() as u64 > MAX_BODY_BYTES {
        return Err("Request body is too large.".into());
    }
    if body.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str::<Value>(&body).map_err(|_| "Request body must be valid JSON.".to_string())
}

fn read_paths(body: &Value) -> Result<Vec<String>, String> {
    let arr = body
        .get("paths")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Expected a 'paths' array.".to_string())?;
    if arr.is_empty() {
        return Err("No items were selected.".into());
    }
    if arr.len() > 60_000 {
        return Err("Too many items in one request.".into());
    }
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let s = item
            .as_str()
            .ok_or_else(|| "Every item in 'paths' must be a string.".to_string())?;
        if s.is_empty() || s.len() > 4096 {
            return Err("One of the selected paths is not valid.".into());
        }
        out.push(s.to_string());
    }
    Ok(out)
}

fn handle_request(mut request: Request, state: &AppState) {
    let method = request.method().clone();
    let url = request.url().to_string();
    let path = url.split('?').next().unwrap_or("/").to_string();

    // Reject DNS-rebinding / non-loopback Host headers.
    match header(&request, "Host") {
        Some(host) => {
            let host_only = host.split(':').next().unwrap_or("").trim().to_ascii_lowercase();
            if host_only != "127.0.0.1" && host_only != "localhost" {
                send_error(request, 403, "Lumen only accepts requests addressed to 127.0.0.1 or localhost.");
                return;
            }
        }
        None => {
            send_error(request, 403, "Missing Host header.");
            return;
        }
    }

    if method == Method::Options {
        send_error(request, 403, "Cross-origin requests are not allowed.");
        return;
    }
    if method != Method::Get && method != Method::Post {
        send_error(request, 405, "Method not allowed.");
        return;
    }

    // Public health endpoint is used for single-instance detection; no data.
    if method == Method::Get && path == "/api/health" {
        send_json(
            request,
            200,
            &json!({ "ok": true, "app": "lumen", "version": VERSION }),
        );
        return;
    }

    // Every other API call needs the per-launch session token that is embedded
    // into the HTML document. Cross-origin pages can neither read the token nor
    // send the custom header (preflights are rejected above).
    if path.starts_with("/api/") {
        let supplied = header(&request, "X-Lumen-Token").unwrap_or("");
        if supplied.as_bytes() != state.token.as_bytes() {
            send_error(request, 401, "Unauthorized. Reload the Lumen page to get a fresh session.");
            return;
        }
    }

    // API mutations must be JSON. Besides matching what the UI sends, this
    // blocks "simple" cross-site form/text posts that skip CORS preflights.
    if method == Method::Post && path.starts_with("/api/") {
        let content_type = header(&request, "Content-Type").unwrap_or("");
        let mime = content_type.split(';').next().unwrap_or("").trim();
        if !mime.eq_ignore_ascii_case("application/json") {
            send_error(request, 415, "Requests to the Lumen API must use application/json.");
            return;
        }
    }

    match (method.clone(), path.as_str()) {
        (Method::Get, "/") => {
            let html = INDEX_HTML.replace("__LUMEN_TOKEN__", &state.token);
            let _ = send_bytes(request, 200, "text/html; charset=utf-8", html.into_bytes(), "no-store");
        }
        (Method::Get, "/assets/app.css") => {
            let _ = send_bytes(request, 200, "text/css; charset=utf-8", APP_CSS.as_bytes().to_vec(), "no-store");
        }
        (Method::Get, "/assets/app.js") => {
            let _ = send_bytes(
                request,
                200,
                "application/javascript; charset=utf-8",
                APP_JS.as_bytes().to_vec(),
                "no-store",
            );
        }
        (Method::Get, "/favicon.ico") => {
            let _ = send_bytes(request, 204, "image/x-icon", Vec::new(), "public, max-age=3600");
        }
        (Method::Get, "/api/bootstrap") => {
            send_json(request, 200, &bootstrap_json(state));
        }
        (Method::Get, "/api/metrics") => {
            let value = match state.metrics.read() {
                Ok(m) => serde_json::to_value(&*m).unwrap_or_else(|_| json!({})),
                Err(_) => json!({}),
            };
            send_json(request, 200, &value);
        }
        (Method::Get, "/api/specs") => {
            send_json(request, 200, &state.specs.status_json());
        }
        (Method::Post, "/api/specs/refresh") => {
            state.specs.refresh();
            send_json(request, 200, &json!({ "ok": true, "status": "loading" }));
        }
        (Method::Post, "/api/scan/start") => {
            let body = match read_json(&mut request) {
                Ok(b) => b,
                Err(e) => return send_error(request, 400, e),
            };
            let root = body.get("root").and_then(|v| v.as_str()).unwrap_or("");
            match state.cleaner.start_scan(root) {
                Ok(v) => send_json(request, 200, &v),
                Err(e) => send_error(request, 400, e),
            }
        }
        (Method::Get, "/api/scan/status") => {
            let v = state.cleaner.scan_status();
            let code = if v.get("status").and_then(|s| s.as_str()) == Some("error") { 500 } else { 200 };
            send_json(request, code, &v);
        }
        (Method::Post, "/api/scan/cancel") => {
            send_json(request, 200, &state.cleaner.cancel_scan());
        }
        (Method::Post, "/api/files/delete") => {
            let body = match read_json(&mut request) {
                Ok(b) => b,
                Err(e) => return send_error(request, 400, e),
            };
            let paths = match read_paths(&body) {
                Ok(p) => p,
                Err(e) => return send_error(request, 400, e),
            };
            let report = state.cleaner.recycle_files(&paths);
            send_json(request, 200, &serde_json::to_value(report).unwrap_or_default());
        }
        (Method::Post, "/api/junk/scan") => {
            // Drain body (if any) so the connection stays healthy.
            let _ = read_json(&mut request);
            let result = state.cleaner.scan_junk();
            send_json(request, 200, &serde_json::to_value(result).unwrap_or_default());
        }
        (Method::Post, "/api/junk/clean") => {
            let body = match read_json(&mut request) {
                Ok(b) => b,
                Err(e) => return send_error(request, 400, e),
            };
            let paths = match read_paths(&body) {
                Ok(p) => p,
                Err(e) => return send_error(request, 400, e),
            };
            let report = state.cleaner.clean_junk(&paths);
            send_json(request, 200, &serde_json::to_value(report).unwrap_or_default());
        }
        (Method::Post, "/api/recycle/empty") => {
            let _ = read_json(&mut request);
            match win::empty_recycle_bin() {
                Ok(()) => send_json(request, 200, &json!({ "ok": true })),
                Err(e) => send_error(request, 500, e),
            }
        }
        (Method::Post, "/api/folders/pick") => {
            let _ = read_json(&mut request);
            match cleaner::pick_folder() {
                Ok(path) => send_json(request, 200, &json!({ "path": path })),
                Err(e) => send_error(request, 500, e),
            }
        }
        (Method::Post, "/api/processes/kill") => {
            let body = match read_json(&mut request) {
                Ok(b) => b,
                Err(e) => return send_error(request, 400, e),
            };
            let pid = body.get("pid").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let name = body
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if let Err((code, msg)) = check_kill_allowed(pid, &name) {
                return send_error(request, code, msg);
            }
            match win::kill_process(pid) {
                Ok(()) => send_json(request, 200, &json!({ "ok": true, "pid": pid })),
                Err(e) => send_error(request, 500, e),
            }
        }
        (Method::Post, "/api/shutdown") => {
            let _ = read_json(&mut request);
            state.shutdown.store(true, Ordering::SeqCst);
            send_json(request, 200, &json!({ "ok": true }));
        }
        (_, "/api/bootstrap" | "/api/metrics" | "/api/specs" | "/api/scan/status")
            if method == Method::Post =>
        {
            send_error(request, 405, "Use GET for this endpoint.");
        }
        (_, p) if p.starts_with("/api/") => {
            send_error(request, 404, "Unknown API endpoint.");
        }
        _ => {
            send_error(request, 404, "Not found.");
        }
    }
}

fn check_kill_allowed(pid: u32, name: &str) -> Result<(), (u16, String)> {
    if pid <= 8 || pid == std::process::id() {
        return Err((403, "Lumen will not end this process.".into()));
    }
    const PROTECTED: &[&str] = &[
        "system",
        "system idle process",
        "registry",
        "memory compression",
        "secure system",
        "smss.exe",
        "csrss.exe",
        "wininit.exe",
        "services.exe",
        "lsass.exe",
        "winlogon.exe",
        "fontdrvhost.exe",
        "dwm.exe",
        "svchost.exe",
        "msmpeng.exe",
        "nissrv.exe",
        "securityhealthservice.exe",
        "wudfhost.exe",
        "lumen.exe",
    ];
    if PROTECTED.contains(&name) {
        return Err((403, "This is a protected Windows or Lumen process and cannot be ended here.".into()));
    }
    Ok(())
}

fn path_if_dir(path: &std::path::Path) -> Option<String> {
    if path.is_dir() {
        Some(path.to_string_lossy().into_owned())
    } else {
        None
    }
}

fn bootstrap_json(state: &AppState) -> Value {
    let mut roots: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();

    let mut add = |id: &str, label: &str, icon: &str, path: String| {
        if seen.iter().any(|p| p.eq_ignore_ascii_case(&path)) {
            return;
        }
        seen.push(path.clone());
        roots.push(json!({ "id": id, "label": label, "icon": icon, "path": path }));
    };

    if let Ok(home) = std::env::var("USERPROFILE") {
        let home_path = std::path::PathBuf::from(&home);
        let known = [
            ("downloads", "Downloads", "download", "Downloads"),
            ("desktop", "Desktop", "monitor", "Desktop"),
            ("documents", "Documents", "file", "Documents"),
            ("videos", "Videos", "video", "Videos"),
            ("pictures", "Pictures", "image", "Pictures"),
            ("music", "Music", "music", "Music"),
        ];
        for (id, label, icon, sub) in known {
            if let Some(p) = path_if_dir(&home_path.join(sub)) {
                add(id, label, icon, p);
            }
        }
        // Home comes after the friendly media folders.
        add("home", "Home", "home", home);
    }

    // Fixed drives as quick scan locations.
    if let Ok(disks) = sysinfo::Disks::new_with_refreshed_list() {
        let mut fixed: Vec<(String, String)> = disks
            .iter()
            .filter(|d| d.total_space() > 0 && !d.is_removable())
            .map(|d| {
                let mount = d.mount_point().to_string_lossy().into_owned();
                let label = format!("Local Disk ({})", mount.trim_end_matches(['\\', '/']));
                (mount, label)
            })
            .collect();
        fixed.sort_by(|a, b| a.0.cmp(&b.0));
        for (mount, label) in fixed {
            add(
                &format!("drive-{}", mount.replace([':', '\\', '/'], "")),
                &label,
                "hard-drive",
                mount,
            );
        }
    }

    let default_root = roots
        .iter()
        .find(|r| r.get("id").and_then(|v| v.as_str()) == Some("downloads"))
        .or_else(|| roots.first())
        .and_then(|r| r.get("path").and_then(|v| v.as_str()))
        .unwrap_or("")
        .to_string();

    json!({
        "app": "lumen",
        "version": VERSION,
        "port": state.port,
        "started_unix": state.started_unix,
        "hostname": std::env::var("COMPUTERNAME").unwrap_or_else(|_| "This PC".into()),
        "user": std::env::var("USERNAME").unwrap_or_else(|_| "there".into()),
        "home": std::env::var("USERPROFILE").unwrap_or_default(),
        "default_root": default_root,
        "roots": roots,
        "refresh_ms": 1000
    })
}

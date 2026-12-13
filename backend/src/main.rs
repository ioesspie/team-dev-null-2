mod live_api;
mod mcp;
mod model;
mod sim;
mod vision;
mod ws;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use tokio::sync::Notify;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};

use crate::model::FestivalLayout;
use crate::vision::PhotoImportRequest;
use crate::ws::{spawn_sim_loop, ws_handler, AppState};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let state = AppState::new(FestivalLayout::bottleneck_demo());

    // Optional stdio MCP mode: `cargo run -- --mcp-stdio`
    if args.iter().any(|a| a == "--mcp-stdio") {
        mcp::run_mcp_stdio(state).await;
        return;
    }

    spawn_sim_loop(state.clone());

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let web_root = resolve_web_root();
    let auto_open = !args.iter().any(|a| a == "--no-open")
        && (args.iter().any(|a| a == "--open") || is_macos_app_bundle() || web_root.is_some());

    let shutdown_notify = Arc::new(Notify::new());
    let shutdown_for_route = shutdown_notify.clone();

    let mut app = Router::new()
        .route("/api/health", get(health))
        .route(
            "/api/shutdown",
            post(move || {
                let notify = shutdown_for_route.clone();
                async move {
                    notify.notify_one();
                    Json(json!({ "status": "shutting_down" }))
                }
            }),
        )
        .route("/api/layout", get(get_layout))
        .route("/api/mcp/info", get(mcp_info))
        .route("/api/import-photo", post(import_photo_handler))
        .route("/ws/sim", get(ws_handler))
        .route("/mcp", post(mcp::mcp_http_handler))
        // Live Ops & Business Ads API backed by live SimEngine
        .route("/venue", get(live_api::get_venue))
        .route("/timeline", get(live_api::get_timeline))
        .route("/timeline/summary", get(live_api::get_timeline_summary))
        .route("/density", get(live_api::get_density))
        .route("/density/predict-median", get(live_api::get_density_predict_median))
        .route("/zones", get(live_api::get_zones))
        .route("/alerts", get(live_api::get_alerts))
        .route("/incident", post(live_api::post_incident))
        .route("/route", get(live_api::get_route))
        .route("/ads", get(live_api::get_ads));

    if let Some(ref root) = web_root {
        let live_dir = root.join("live");
        let builder_dir = root.join("builder");
        if live_dir.is_dir() {
            let live_service =
                ServeDir::new(&live_dir).fallback(ServeFile::new(live_dir.join("index.html")));
            app = app.nest_service("/live", live_service);
        }
        if builder_dir.is_dir() {
            let builder_service =
                ServeDir::new(&builder_dir).fallback(ServeFile::new(builder_dir.join("index.html")));
            app = app.fallback_service(builder_service);
        }
    }

    let app = app
        .layer(DefaultBodyLimit::max(25 * 1024 * 1024))
        .layer(cors)
        .with_state(state);

    let addr = "0.0.0.0:3001";
    println!("TIDEWATCH Desktop Studio listening on http://localhost:3001");
    if web_root.is_some() {
        println!("  Builder / Sim: http://localhost:3001/");
        println!("  Live Ops:      http://localhost:3001/live");
    }
    println!("  WebSocket:     ws://localhost:3001/ws/sim");
    println!("  MCP HTTP:      http://localhost:3001/mcp");
    println!("  Photo Import:  http://localhost:3001/api/import-photo");

    // Always clear any existing process (IPv4 or IPv6) holding port 3001 before binding
    if std::net::TcpStream::connect_timeout(
        &"127.0.0.1:3001".parse().unwrap(),
        std::time::Duration::from_millis(120),
    )
    .is_ok()
        || std::net::TcpStream::connect_timeout(
            &"[::1]:3001".parse().unwrap(),
            std::time::Duration::from_millis(120),
        )
        .is_ok()
    {
        eprintln!("Port 3001 is already in use. Killing existing listener on :3001...");
        request_existing_shutdown();
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        force_free_port(3001);
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    }

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(err) => {
            eprintln!("Port 3001 still busy ({err}). Force-clearing :3001...");
            force_free_port(3001);
            let mut rebound = None;
            for _ in 0..20 {
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                if let Ok(l) = tokio::net::TcpListener::bind(addr).await {
                    rebound = Some(l);
                    break;
                }
            }
            match rebound {
                Some(l) => l,
                None => {
                    eprintln!("Port 3001 remained busy after cleanup. Opening http://localhost:3001/...");
                    if web_root.is_some() {
                        maybe_spawn_statistics_server();
                    }
                    if auto_open {
                        open_browser("http://localhost:3001/");
                    }
                    return;
                }
            }
        }
    };

    if web_root.is_some() {
        maybe_spawn_statistics_server();
    }

    if auto_open {
        let url = "http://localhost:3001/";
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
            open_browser(url);
        });
    }
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_notify.notified().await;
        })
        .await
        .unwrap();
}

fn request_existing_shutdown() {
    use std::io::Write;
    if let Ok(mut stream) = std::net::TcpStream::connect_timeout(
        &"127.0.0.1:3001".parse().unwrap(),
        std::time::Duration::from_millis(300),
    ) {
        let _ = stream.set_write_timeout(Some(std::time::Duration::from_millis(300)));
        let _ = stream.write_all(
            b"POST /api/shutdown HTTP/1.1\r\nHost: 127.0.0.1:3001\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
    }
}

fn force_free_port(port: u16) {
    let my_pid = std::process::id();
    #[cfg(unix)]
    {
        let port_arg = format!("-iTCP:{port}");
        for lsof_bin in ["/usr/sbin/lsof", "/usr/bin/lsof", "lsof"] {
            if let Ok(out) = std::process::Command::new(lsof_bin)
                .args(["-t", "-sTCP:LISTEN", &port_arg])
                .output()
            {
                if out.status.success() {
                    let text = String::from_utf8_lossy(&out.stdout);
                    for line in text.lines() {
                        if let Ok(pid) = line.trim().parse::<u32>() {
                            if pid != my_pid {
                                let _ = std::process::Command::new("/bin/kill")
                                    .args(["-9", &pid.to_string()])
                                    .status();
                            }
                        }
                    }
                    return;
                }
            }
        }
        // Fallback on minimal Linux containers without lsof
        let _ = std::process::Command::new("fuser")
            .args(["-k", "-9", &format!("{port}/tcp")])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
    #[cfg(target_os = "windows")]
    {
        let ps = format!(
            "Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object {{ if ($_.OwningProcess -ne {my_pid}) {{ Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }} }}"
        );
        let _ = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &ps])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

fn resolve_statistics_root() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let direct = dir.join("statistics");
            if direct.is_dir() {
                return Some(direct);
            }
            let mac_res = dir.join("../Resources/statistics");
            if mac_res.is_dir() {
                return Some(mac_res);
            }
        }
    }
    None
}

fn resolve_writable_app_data_dir() -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Tidewatch");
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local).join("Tidewatch");
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            return PathBuf::from(profile).join(".tidewatch");
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.is_empty() {
                return PathBuf::from(xdg).join("tidewatch");
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("tidewatch");
        }
    }
    std::env::temp_dir().join("tidewatch-data")
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    if let Ok(entries) = std::fs::read_dir(src) {
        let _ = std::fs::create_dir_all(dst);
        for entry in entries.flatten() {
            let src_path = entry.path();
            let dst_path = dst.join(entry.file_name());
            if src_path.is_dir() {
                copy_dir_recursive(&src_path, &dst_path);
            } else if !dst_path.exists() {
                let _ = std::fs::copy(&src_path, &dst_path);
            }
        }
    }
}

fn venv_has_required_packages(venv_py: &Path) -> bool {
    if !venv_py.is_file() {
        return false;
    }
    std::process::Command::new(venv_py)
        .args(["-c", "import uvicorn, fastapi, pydantic, numpy"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn open_log_stdio(log_path: &Path) -> std::process::Stdio {
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)
        .map(std::process::Stdio::from)
        .unwrap_or_else(|_| std::process::Stdio::null())
}

fn maybe_spawn_statistics_server() {
    let Some(stats_dir) = resolve_statistics_root() else {
        return;
    };
    // Kill any stale server holding :8000 so we always launch our up-to-date Safety AI backend
    if std::net::TcpStream::connect("127.0.0.1:8000").is_ok() {
        force_free_port(8000);
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    std::thread::spawn(move || {
        // Always put .venv & runtime_data in a writable user data directory
        // (macOS App Translocation mounts .app bundles read-only!).
        let app_data = resolve_writable_app_data_dir();
        let _ = std::fs::create_dir_all(&app_data);
        let log_path = app_data.join("stats-server.log");

        let runtime_data_dir = app_data.join("runtime_data");
        let bundled_runtime = stats_dir.join("runtime_data");
        if bundled_runtime.is_dir() {
            copy_dir_recursive(&bundled_runtime, &runtime_data_dir);
        } else {
            let _ = std::fs::create_dir_all(&runtime_data_dir);
        }

        let venv_dir = app_data.join(".venv");
        #[cfg(target_os = "windows")]
        let venv_py = venv_dir.join("Scripts").join("python.exe");
        #[cfg(not(target_os = "windows"))]
        let venv_py = venv_dir.join("bin").join("python");

        let req_file = stats_dir.join("requirements.txt");

        // Write a tiny sitecustomize.py shim in app_data/py_shim so pip never crashes
        // on macOS builds where Homebrew Python has a libexpat mismatch / empty platform.mac_ver().
        let shim_dir = app_data.join("py_shim");
        let _ = std::fs::create_dir_all(&shim_dir);
        let _ = std::fs::write(
            shim_dir.join("sitecustomize.py"),
            concat!(
                "import platform, sys, types\n",
                "try:\n",
                "    import pyexpat\n",
                "except ImportError:\n",
                "    m = types.ModuleType('pyexpat')\n",
                "    m.ExpatError = Exception\n",
                "    m.error = Exception\n",
                "    m.errors = types.ModuleType('pyexpat.errors')\n",
                "    m.model = types.ModuleType('pyexpat.model')\n",
                "    m.ParserCreate = lambda *a, **k: None\n",
                "    sys.modules['pyexpat'] = m\n",
                "    platform.mac_ver = lambda *a, **k: ('15.0', ('', '', ''), platform.machine())\n",
                "if hasattr(platform, 'mac_ver') and not platform.mac_ver()[0]:\n",
                "    platform.mac_ver = lambda *a, **k: ('15.0', ('', '', ''), platform.machine())\n",
            ),
        );

        if !venv_has_required_packages(&venv_py) {
            // If a venv exists but is missing packages, try installing first before recreating
            if venv_py.is_file() && req_file.is_file() {
                let _ = std::process::Command::new(&venv_py)
                    .args(["-m", "pip", "install", "--disable-pip-version-check", "-q", "-r"])
                    .arg(&req_file)
                    .env("PYTHONPATH", &shim_dir)
                    .stdout(open_log_stdio(&log_path))
                    .stderr(open_log_stdio(&log_path))
                    .status();
            }

            if !venv_has_required_packages(&venv_py) {
                // Prefer stable Python 3.13/3.12/3.11 with binary wheels before generic python3
                // (Homebrew's python3 can be bleeding-edge 3.15 without wheels).
                let candidates: &[&str] = if cfg!(target_os = "windows") {
                    &["py", "python", "python3"]
                } else {
                    &[
                        "/opt/homebrew/bin/python3.13",
                        "/opt/homebrew/bin/python3.12",
                        "/opt/homebrew/bin/python3.11",
                        "/opt/homebrew/bin/python3.10",
                        "/usr/local/bin/python3.13",
                        "/usr/local/bin/python3.12",
                        "/usr/local/bin/python3.11",
                        "python3.13",
                        "python3.12",
                        "python3.11",
                        "/opt/homebrew/bin/python3",
                        "/usr/local/bin/python3",
                        "python3",
                        "/usr/bin/python3",
                    ]
                };

                for py in candidates {
                    let _ = std::fs::remove_dir_all(&venv_dir);
                    let std_ok = std::process::Command::new(py)
                        .arg("-m")
                        .arg("venv")
                        .arg(&venv_dir)
                        .stdout(open_log_stdio(&log_path))
                        .stderr(open_log_stdio(&log_path))
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false);

                    if std_ok && venv_py.is_file() && req_file.is_file() {
                        let _ = std::process::Command::new(&venv_py)
                            .args(["-m", "pip", "install", "--disable-pip-version-check", "-q", "-r"])
                            .arg(&req_file)
                            .env("PYTHONPATH", &shim_dir)
                            .stdout(open_log_stdio(&log_path))
                            .stderr(open_log_stdio(&log_path))
                            .status();
                        if venv_has_required_packages(&venv_py) {
                            break;
                        }
                    }

                    // Fallback: create venv --without-pip (avoids ensurepip crashing under macOS 26
                    // when Homebrew Python has a libexpat mismatch) and install directly into
                    // the venv's site-packages via host python's `pip install --target`.
                    let _ = std::fs::remove_dir_all(&venv_dir);
                    let nopip_ok = std::process::Command::new(py)
                        .args(["-m", "venv", "--without-pip"])
                        .arg(&venv_dir)
                        .stdout(open_log_stdio(&log_path))
                        .stderr(open_log_stdio(&log_path))
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false);

                    if nopip_ok && venv_py.is_file() && req_file.is_file() {
                        let site_out = std::process::Command::new(&venv_py)
                            .args(["-c", "import sysconfig; print(sysconfig.get_path('purelib'))"])
                            .output();
                        if let Ok(out) = site_out {
                            let site_dir = String::from_utf8_lossy(&out.stdout).trim().to_string();
                            if !site_dir.is_empty() {
                                let _ = std::process::Command::new(py)
                                    .args(["-m", "pip", "install", "--target", &site_dir, "--disable-pip-version-check", "-q", "-r"])
                                    .arg(&req_file)
                                    .env("PYTHONPATH", &shim_dir)
                                    .stdout(open_log_stdio(&log_path))
                                    .stderr(open_log_stdio(&log_path))
                                    .status();
                                if venv_has_required_packages(&venv_py) {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }

        if venv_has_required_packages(&venv_py) {
            let _ = std::process::Command::new(&venv_py)
                .args([
                    "-m",
                    "uvicorn",
                    "backend.main:app",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "8000",
                ])
                .current_dir(&stats_dir)
                .env("RUNTIME_DATA_DIR", &runtime_data_dir)
                .stdout(open_log_stdio(&log_path))
                .stderr(open_log_stdio(&log_path))
                .spawn();
        }
    });
}

fn is_macos_app_bundle() -> bool {
    if let Ok(exe) = std::env::current_exe() {
        let s = exe.to_string_lossy();
        return s.contains(".app/Contents/MacOS/");
    }
    false
}

fn resolve_web_root() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let direct = dir.join("web");
            if direct.is_dir() {
                return Some(direct);
            }
            // macOS .app bundle: Contents/MacOS/Tidewatch -> Contents/Resources/web
            let mac_res = dir.join("../Resources/web");
            if mac_res.is_dir() {
                return Some(mac_res);
            }
        }
    }
    let cwd_web = PathBuf::from("web");
    if cwd_web.is_dir() {
        return Some(cwd_web);
    }
    None
}

fn open_browser(url: &str) {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

async fn health(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "service": "tidewatch-backend",
        "active_sessions": state.active_session_count(),
        "max_sessions": ws::MAX_CONCURRENT_SESSIONS,
    }))
}

async fn get_layout(State(state): State<AppState>) -> Json<FestivalLayout> {
    let session = state.active_session();
    let eng = session.engine.lock().unwrap();
    Json(eng.layout.clone())
}

async fn mcp_info() -> Json<Value> {
    Json(json!({
        "mcp_http_url": "http://localhost:3001/mcp",
        "stdio_command": "cargo run --manifest-path backend/Cargo.toml -- --mcp-stdio",
        "env_api_key_configured": vision::has_env_api_key(),
        "default_model": vision::DEFAULT_GEMINI_MODEL,
        "tools": mcp::tool_definitions(),
    }))
}

async fn import_photo_handler(
    State(state): State<AppState>,
    Json(req): Json<PhotoImportRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let apply = req.apply;
    match vision::import_scheme_from_image(req).await {
        Ok(result) => {
            if apply {
                let session = state.active_session();
                {
                    let mut eng = session.engine.lock().unwrap();
                    eng.load_layout(result.layout.clone());
                }
                session.broadcast_layout_and_snapshot();
            }
            Ok(Json(json!({
                "applied": apply,
                "name": result.name,
                "summary": result.summary,
                "model": result.model,
                "layout": result.layout,
            })))
        }
        Err(msg) => Err((StatusCode::BAD_REQUEST, Json(json!({ "error": msg })))),
    }
}

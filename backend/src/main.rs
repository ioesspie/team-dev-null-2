mod live_api;
mod mcp;
mod model;
mod sim;
mod vision;
mod ws;

use std::path::PathBuf;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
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

    let auto_open = args.iter().any(|a| a == "--open") || is_macos_app_bundle();
    let web_root = resolve_web_root();

    let mut app = Router::new()
        .route("/api/health", get(health))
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

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    if auto_open {
        let url = "http://localhost:3001/";
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
            open_browser(url);
        });
    }
    axum::serve(listener, app).await.unwrap();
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

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok", "service": "tidewatch-backend" }))
}

async fn get_layout(State(state): State<AppState>) -> Json<FestivalLayout> {
    let eng = state.engine.lock().unwrap();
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
                {
                    let mut eng = state.engine.lock().unwrap();
                    eng.load_layout(result.layout.clone());
                }
                state.broadcast_layout_and_snapshot();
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

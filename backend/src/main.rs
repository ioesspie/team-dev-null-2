mod live_api;
mod mcp;
mod model;
mod sim;
mod ws;

use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use tower_http::cors::{Any, CorsLayer};

use crate::model::FestivalLayout;
use crate::ws::{spawn_sim_loop, ws_handler, AppState};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let state = AppState::new(FestivalLayout::bottleneck_demo());

    // Optional stdio MCP mode: `cargo run -- --mcp-stdio`
    if args.iter().any(|a| a == "--mcp-stdio") {
        mcp::run_mcp_stdio(state);
        return;
    }

    spawn_sim_loop(state.clone());

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/api/health", get(health))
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
        .route("/ads", get(live_api::get_ads))
        .layer(cors)
        .with_state(state);

    let addr = "0.0.0.0:3001";
    println!("TIDEWATCH Rust backend listening on http://{addr}");
    println!("  WebSocket: ws://localhost:3001/ws/sim");
    println!("  MCP HTTP:  http://localhost:3001/mcp");

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok", "service": "tidewatch-backend" }))
}

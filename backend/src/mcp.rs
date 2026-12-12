use axum::extract::State;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::model::{AdSpot, Fence, FestivalLayout, Guard, Stage};
use crate::sim::SimEngine;
use crate::ws::AppState;

#[derive(Debug, Deserialize)]
pub struct JsonRpcRequest {
    #[allow(dead_code)]
    pub jsonrpc: Option<String>,
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Serialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: &'static str,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize)]
pub struct JsonRpcError {
    pub code: i32,
    pub message: String,
}

impl JsonRpcResponse {
    fn ok(id: Value, result: Value) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: Some(result),
            error: None,
        }
    }

    fn err(id: Value, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0",
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message: message.into(),
            }),
        }
    }
}

/// Streamable HTTP MCP endpoint (`POST /mcp`).
pub async fn mcp_http_handler(
    State(state): State<AppState>,
    Json(req): Json<JsonRpcRequest>,
) -> Json<JsonRpcResponse> {
    Json(handle_mcp_request(&state, req))
}

/// Run MCP server over stdin/stdout (`--mcp-stdio`).
pub fn run_mcp_stdio(state: AppState) {
    use std::io::{self, BufRead, Write};
    let stdin = io::stdin();
    let mut stdout = io::stdout();

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        match serde_json::from_str::<JsonRpcRequest>(trimmed) {
            Ok(req) => {
                // Notifications have no `id` and expect no response
                if req.id.is_none() {
                    continue;
                }
                let resp = handle_mcp_request(&state, req);
                if let Ok(out) = serde_json::to_string(&resp) {
                    let _ = writeln!(stdout, "{out}");
                    let _ = stdout.flush();
                }
            }
            Err(e) => {
                let resp = JsonRpcResponse::err(Value::Null, -32700, format!("Parse error: {e}"));
                if let Ok(out) = serde_json::to_string(&resp) {
                    let _ = writeln!(stdout, "{out}");
                    let _ = stdout.flush();
                }
            }
        }
    }
}

pub fn handle_mcp_request(state: &AppState, req: JsonRpcRequest) -> JsonRpcResponse {
    let id = req.id.unwrap_or(Value::Null);
    match req.method.as_str() {
        "initialize" => JsonRpcResponse::ok(
            id,
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": {
                    "tools": {},
                    "resources": {}
                },
                "serverInfo": {
                    "name": "tidewatch-mcp",
                    "version": "0.1.0"
                }
            }),
        ),
        "notifications/initialized" => JsonRpcResponse::ok(id, json!({})),
        "tools/list" => JsonRpcResponse::ok(id, json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let name = req.params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match call_tool(state, name, args) {
                Ok(text) => JsonRpcResponse::ok(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": text }]
                    }),
                ),
                Err(msg) => JsonRpcResponse::ok(
                    id,
                    json!({
                        "isError": true,
                        "content": [{ "type": "text", "text": msg }]
                    }),
                ),
            }
        }
        "resources/list" => JsonRpcResponse::ok(
            id,
            json!({
                "resources": [
                    {
                        "uri": "hackstage://layout",
                        "name": "Active Festival Layout",
                        "mimeType": "application/json"
                    },
                    {
                        "uri": "hackstage://telemetry",
                        "name": "Live Crowd Telemetry & Injury Hotspots",
                        "mimeType": "application/json"
                    }
                ]
            }),
        ),
        "resources/read" => {
            let uri = req.params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
            let eng = state.engine.lock().unwrap();
            let text = match uri {
                "hackstage://layout" => serde_json::to_string_pretty(&eng.layout).unwrap(),
                "hackstage://telemetry" => serde_json::to_string_pretty(&eng.telemetry()).unwrap(),
                _ => return JsonRpcResponse::err(id, -32602, format!("Unknown resource: {uri}")),
            };
            JsonRpcResponse::ok(
                id,
                json!({
                    "contents": [{
                        "uri": uri,
                        "mimeType": "application/json",
                        "text": text
                    }]
                }),
            )
        }
        other => JsonRpcResponse::err(id, -32601, format!("Method not found: {other}")),
    }
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "get_layout",
            "description": "Return the current festival schematic JSON (stages, fences, guards, ad spots, gates, config).",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "set_layout",
            "description": "Replace the active festival schematic and sync it to connected UI clients.",
            "inputSchema": {
                "type": "object",
                "properties": { "layout": { "type": "object" } },
                "required": ["layout"]
            }
        },
        {
            "name": "add_stage",
            "description": "Add a stage (main, second, or tent) to the festival schematic.",
            "inputSchema": {
                "type": "object",
                "properties": { "stage": { "type": "object" } },
                "required": ["stage"]
            }
        },
        {
            "name": "add_fence",
            "description": "Add a fence barrier polyline to the festival schematic.",
            "inputSchema": {
                "type": "object",
                "properties": { "fence": { "type": "object" } },
                "required": ["fence"]
            }
        },
        {
            "name": "add_guard",
            "description": "Place a guard (throttle or redirect mode) to regulate crowd flow.",
            "inputSchema": {
                "type": "object",
                "properties": { "guard": { "type": "object" } },
                "required": ["guard"]
            }
        },
        {
            "name": "add_ad_spot",
            "description": "Place an advertised spot (attractor zone) to divert crowds and free congested space.",
            "inputSchema": {
                "type": "object",
                "properties": { "ad_spot": { "type": "object" } },
                "required": ["ad_spot"]
            }
        },
        {
            "name": "update_ad_spot",
            "description": "Toggle an advertised spot on/off or change its pull_strength (0.0..1.0).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string" },
                    "active": { "type": "boolean" },
                    "pull_strength": { "type": "number" }
                },
                "required": ["id"]
            }
        },
        {
            "name": "remove_entity",
            "description": "Remove any stage, fence, guard, ad_spot, or gate by its id.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        },
        {
            "name": "get_telemetry",
            "description": "Get current live telemetry: injured count, peak density, injury hotspots, safety score, and ad-spot diversions.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "run_sim_snapshot",
            "description": "Run a fast headless simulation of the active layout for N seconds and return injury/density telemetry without disrupting the live session.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "seconds": { "type": "number", "default": 15.0 }
                }
            }
        }
    ])
}

fn call_tool(state: &AppState, name: &str, args: Value) -> Result<String, String> {
    match name {
        "get_layout" => {
            let eng = state.engine.lock().unwrap();
            serde_json::to_string_pretty(&eng.layout).map_err(|e| e.to_string())
        }
        "set_layout" => {
            let layout: FestivalLayout = serde_json::from_value(
                args.get("layout").cloned().ok_or("Missing `layout`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = state.engine.lock().unwrap();
                eng.load_layout(layout);
            }
            state.broadcast_layout_and_snapshot();
            Ok("Layout updated and synced.".into())
        }
        "add_stage" => {
            let stage: Stage = serde_json::from_value(
                args.get("stage").cloned().ok_or("Missing `stage`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = state.engine.lock().unwrap();
                eng.layout.stages.push(stage);
                eng.rebuild_navigation();
            }
            state.broadcast_layout_and_snapshot();
            Ok("Stage added.".into())
        }
        "add_fence" => {
            let fence: Fence = serde_json::from_value(
                args.get("fence").cloned().ok_or("Missing `fence`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = state.engine.lock().unwrap();
                eng.layout.fences.push(fence);
                eng.rebuild_navigation();
            }
            state.broadcast_layout_and_snapshot();
            Ok("Fence added.".into())
        }
        "add_guard" => {
            let guard: Guard = serde_json::from_value(
                args.get("guard").cloned().ok_or("Missing `guard`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = state.engine.lock().unwrap();
                eng.layout.guards.push(guard);
            }
            state.broadcast_layout_and_snapshot();
            Ok("Guard added.".into())
        }
        "add_ad_spot" => {
            let ad: AdSpot = serde_json::from_value(
                args.get("ad_spot").cloned().ok_or("Missing `ad_spot`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = state.engine.lock().unwrap();
                eng.layout.ad_spots.push(ad);
                eng.rebuild_navigation();
            }
            state.broadcast_layout_and_snapshot();
            Ok("Advertised spot added.".into())
        }
        "update_ad_spot" => {
            let id = args.get("id").and_then(|v| v.as_str()).ok_or("Missing `id`")?;
            let active = args.get("active").and_then(|v| v.as_bool());
            let pull = args
                .get("pull_strength")
                .and_then(|v| v.as_f64())
                .map(|v| v as f32);
            {
                let mut eng = state.engine.lock().unwrap();
                eng.update_ad_spot(id, active, pull);
            }
            state.broadcast_layout_and_snapshot();
            Ok(format!("Updated ad spot `{id}`."))
        }
        "remove_entity" => {
            let id = args.get("id").and_then(|v| v.as_str()).ok_or("Missing `id`")?;
            {
                let mut eng = state.engine.lock().unwrap();
                eng.layout.stages.retain(|s| s.id != id);
                eng.layout.fences.retain(|f| f.id != id);
                eng.layout.guards.retain(|g| g.id != id);
                eng.layout.ad_spots.retain(|a| a.id != id);
                eng.layout.gates.retain(|g| g.id != id);
                eng.rebuild_navigation();
            }
            state.broadcast_layout_and_snapshot();
            Ok(format!("Removed entity `{id}` (if present)."))
        }
        "get_telemetry" => {
            let eng = state.engine.lock().unwrap();
            serde_json::to_string_pretty(&eng.telemetry()).map_err(|e| e.to_string())
        }
        "run_sim_snapshot" => {
            let seconds = args
                .get("seconds")
                .and_then(|v| v.as_f64())
                .unwrap_or(15.0)
                .clamp(1.0, 60.0) as f32;
            let layout = {
                let eng = state.engine.lock().unwrap();
                eng.layout.clone()
            };
            let mut sim = SimEngine::new(layout);
            let steps = (seconds * 30.0).round() as usize;
            for _ in 0..steps {
                sim.step(1.0 / 30.0);
            }
            serde_json::to_string_pretty(&sim.telemetry()).map_err(|e| e.to_string())
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

use axum::extract::State;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::model::{AdSpot, Fence, FestivalLayout, Gate, Guard, LandParcel, Road, Stage};
use crate::sim::SimEngine;
use crate::vision::{self, PhotoImportRequest};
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
    Json(handle_mcp_request(&state, req).await)
}

/// Run MCP server over stdin/stdout (`--mcp-stdio`).
pub async fn run_mcp_stdio(state: AppState) {
    use tokio::io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader};

    let mut lines = BufReader::new(io::stdin()).lines();
    let mut stdout = io::stdout();

    while let Ok(Some(line)) = lines.next_line().await {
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
                let resp = handle_mcp_request(&state, req).await;
                if let Ok(out) = serde_json::to_string(&resp) {
                    let _ = stdout.write_all(out.as_bytes()).await;
                    let _ = stdout.write_all(b"\n").await;
                    let _ = stdout.flush().await;
                }
            }
            Err(e) => {
                let resp = JsonRpcResponse::err(Value::Null, -32700, format!("Parse error: {e}"));
                if let Ok(out) = serde_json::to_string(&resp) {
                    let _ = stdout.write_all(out.as_bytes()).await;
                    let _ = stdout.write_all(b"\n").await;
                    let _ = stdout.flush().await;
                }
            }
        }
    }
}

pub async fn handle_mcp_request(state: &AppState, req: JsonRpcRequest) -> JsonRpcResponse {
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
                    "version": "0.2.0"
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
            match call_tool(state, name, args).await {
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
            let session = state.active_session();
            let eng = session.engine.lock().unwrap();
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

pub fn tool_definitions() -> Value {
    json!([
        {
            "name": "import_scheme_from_image",
            "description": "Analyze a photo or schematic image of a festival map using Google Gemini Vision and generate a full FestivalLayout (stages, fences, roads, attractions, guards, medics, spawn/exit gates), optionally loading it live into the app.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "image_base64": { "type": "string", "description": "Base64-encoded image (or data:image/...;base64,... URI)." },
                    "image_path": { "type": "string", "description": "Local path to an image file on disk (alternative to image_base64)." },
                    "mime_type": { "type": "string", "description": "Image MIME type, e.g. image/png or image/jpeg (auto-detected if omitted)." },
                    "api_key": { "type": "string", "description": "Optional Gemini API key override (falls back to GEMINI_API_KEY env var)." },
                    "model": { "type": "string", "description": "Gemini model name (default: gemini-3.5-flash-lite)." },
                    "width_m": { "type": "number", "description": "Target site width in meters (default: 180)." },
                    "height_m": { "type": "number", "description": "Target site height in meters (default: 120)." },
                    "notes": { "type": "string", "description": "Optional hints about the layout (e.g. stage names, entrance locations)." },
                    "name": { "type": "string", "description": "Optional scheme title." },
                    "apply": { "type": "boolean", "default": true, "description": "Load the generated layout into the live app immediately." }
                }
            }
        },
        {
            "name": "get_layout",
            "description": "Return the current festival schematic JSON (stages, fences, roads, guards, ad spots, gates, lands, config).",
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
            "description": "Add a stage (main, second, tent, or vip) to the festival schematic.",
            "inputSchema": {
                "type": "object",
                "properties": { "stage": { "type": "object" } },
                "required": ["stage"]
            }
        },
        {
            "name": "add_fence",
            "description": "Add a fence, queue, or VIP queue barrier polyline to the festival schematic.",
            "inputSchema": {
                "type": "object",
                "properties": { "fence": { "type": "object" } },
                "required": ["fence"]
            }
        },
        {
            "name": "add_road",
            "description": "Add a walkway or road polyline to the festival schematic.",
            "inputSchema": {
                "type": "object",
                "properties": { "road": { "type": "object" } },
                "required": ["road"]
            }
        },
        {
            "name": "add_gate",
            "description": "Add a spawn point, entrance, VIP entrance, queue gate, or exit gate.",
            "inputSchema": {
                "type": "object",
                "properties": { "gate": { "type": "object" } },
                "required": ["gate"]
            }
        },
        {
            "name": "add_land",
            "description": "Add a buildable land parcel polygon to the festival schematic.",
            "inputSchema": {
                "type": "object",
                "properties": { "land": { "type": "object" } },
                "required": ["land"]
            }
        },
        {
            "name": "add_guard",
            "description": "Place a security guard or medic (security, medic_alarm, medic_patrol, medic_static).",
            "inputSchema": {
                "type": "object",
                "properties": { "guard": { "type": "object" } },
                "required": ["guard"]
            }
        },
        {
            "name": "add_ad_spot",
            "description": "Place an advertised spot or fun attraction (ad, ferris, arcade, food, chill, custom) to divert crowds.",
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
            "description": "Remove any stage, fence, road, guard, ad_spot, gate, or land by its id.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        },
        {
            "name": "get_telemetry",
            "description": "Get current live telemetry: injured count, peak density, injury hotspots, safety score, enjoyment, and ad-spot diversions.",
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

async fn call_tool(state: &AppState, name: &str, args: Value) -> Result<String, String> {
    let session = state.active_session();
    match name {
        "import_scheme_from_image" => {
            let req: PhotoImportRequest =
                serde_json::from_value(args).map_err(|e| format!("Invalid arguments: {e}"))?;
            let apply = req.apply;
            let result = vision::import_scheme_from_image(req).await?;
            if apply {
                {
                    let mut eng = session.engine.lock().unwrap();
                    eng.load_layout(result.layout.clone());
                }
                session.broadcast_layout_and_snapshot();
            }
            serde_json::to_string_pretty(&json!({
                "applied": apply,
                "name": result.name,
                "summary": result.summary,
                "model": result.model,
                "counts": {
                    "stages": result.layout.stages.len(),
                    "fences": result.layout.fences.len(),
                    "roads": result.layout.roads.len(),
                    "guards": result.layout.guards.len(),
                    "ad_spots": result.layout.ad_spots.len(),
                    "gates": result.layout.gates.len(),
                },
                "layout": result.layout,
            }))
            .map_err(|e| e.to_string())
        }
        "get_layout" => {
            let eng = session.engine.lock().unwrap();
            serde_json::to_string_pretty(&eng.layout).map_err(|e| e.to_string())
        }
        "set_layout" => {
            let layout: FestivalLayout = serde_json::from_value(
                args.get("layout").cloned().ok_or("Missing `layout`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.load_layout(layout);
            }
            session.broadcast_layout_and_snapshot();
            Ok("Layout updated and synced.".into())
        }
        "add_stage" => {
            let stage: Stage = serde_json::from_value(
                args.get("stage").cloned().ok_or("Missing `stage`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.stages.push(stage);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
            Ok("Stage added.".into())
        }
        "add_fence" => {
            let fence: Fence = serde_json::from_value(
                args.get("fence").cloned().ok_or("Missing `fence`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.fences.push(fence);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
            Ok("Fence added.".into())
        }
        "add_road" => {
            let road: Road = serde_json::from_value(
                args.get("road").cloned().ok_or("Missing `road`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.roads.push(road);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
            Ok("Road added.".into())
        }
        "add_gate" => {
            let gate: Gate = serde_json::from_value(
                args.get("gate").cloned().ok_or("Missing `gate`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.gates.push(gate);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
            Ok("Gate added.".into())
        }
        "add_land" => {
            let land: LandParcel = serde_json::from_value(
                args.get("land").cloned().ok_or("Missing `land`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.lands.push(land);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
            Ok("Land parcel added.".into())
        }
        "add_guard" => {
            let guard: Guard = serde_json::from_value(
                args.get("guard").cloned().ok_or("Missing `guard`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.guards.push(guard);
            }
            session.broadcast_layout_and_snapshot();
            Ok("Guard added.".into())
        }
        "add_ad_spot" => {
            let ad: AdSpot = serde_json::from_value(
                args.get("ad_spot").cloned().ok_or("Missing `ad_spot`")?,
            )
            .map_err(|e| e.to_string())?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.ad_spots.push(ad);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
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
                let mut eng = session.engine.lock().unwrap();
                eng.update_ad_spot(id, active, pull);
            }
            session.broadcast_layout_and_snapshot();
            Ok(format!("Updated ad spot `{id}`."))
        }
        "remove_entity" => {
            let id = args.get("id").and_then(|v| v.as_str()).ok_or("Missing `id`")?;
            {
                let mut eng = session.engine.lock().unwrap();
                eng.layout.stages.retain(|s| s.id != id);
                eng.layout.fences.retain(|f| f.id != id);
                eng.layout.roads.retain(|r| r.id != id);
                eng.layout.guards.retain(|g| g.id != id);
                eng.layout.ad_spots.retain(|a| a.id != id);
                eng.layout.gates.retain(|g| g.id != id);
                eng.layout.lands.retain(|l| l.id != id);
                eng.rebuild_navigation();
            }
            session.broadcast_layout_and_snapshot();
            Ok(format!("Removed entity `{id}` (if present)."))
        }
        "get_telemetry" => {
            let eng = session.engine.lock().unwrap();
            serde_json::to_string_pretty(&eng.telemetry()).map_err(|e| e.to_string())
        }
        "run_sim_snapshot" => {
            let seconds = args
                .get("seconds")
                .and_then(|v| v.as_f64())
                .unwrap_or(15.0)
                .clamp(1.0, 60.0) as f32;
            let layout = {
                let eng = session.engine.lock().unwrap();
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

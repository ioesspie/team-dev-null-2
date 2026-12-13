use std::collections::HashSet;
use std::path::Path;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::model::{FestivalLayout, LandParcel, Vec2};

pub const DEFAULT_GEMINI_MODEL: &str = "gemini-3.5-flash-lite";

#[derive(Debug, Clone, Deserialize)]
pub struct PhotoImportRequest {
    /// Base64-encoded image bytes (raw base64 or `data:image/...;base64,...` data URI)
    pub image_base64: Option<String>,
    /// Optional local file path (convenient for MCP stdio / local clients)
    pub image_path: Option<String>,
    /// Optional MIME type (e.g. "image/png", "image/jpeg", "image/webp")
    pub mime_type: Option<String>,
    /// Optional Gemini API key. Falls back to `GEMINI_API_KEY` environment variable.
    pub api_key: Option<String>,
    /// Optional Gemini model name (defaults to `gemini-3.5-flash-lite`)
    pub model: Option<String>,
    /// Optional target site width in meters (default 180)
    pub width_m: Option<f32>,
    /// Optional target site height in meters (default 120)
    pub height_m: Option<f32>,
    /// Optional natural-language hints to guide extraction
    pub notes: Option<String>,
    /// Optional scheme name override
    pub name: Option<String>,
    /// Whether to immediately load into the live engine and broadcast to connected UI clients
    #[serde(default = "default_true")]
    pub apply: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
pub struct PhotoImportResult {
    pub name: String,
    pub summary: String,
    pub model: String,
    pub layout: FestivalLayout,
}

#[derive(Debug, Deserialize)]
struct GeminiWrappedOutput {
    name: Option<String>,
    summary: Option<String>,
    layout: Option<FestivalLayout>,
}

pub fn has_env_api_key() -> bool {
    std::env::var("GEMINI_API_KEY")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
}

fn resolve_api_key(override_key: Option<&str>) -> Result<String, String> {
    if let Some(k) = override_key {
        let trimmed = k.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if let Ok(env_k) = std::env::var("GEMINI_API_KEY") {
        let trimmed = env_k.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    Err(
        "Missing Gemini API key. Provide `api_key` in the request or set the `GEMINI_API_KEY` environment variable on the backend."
            .into(),
    )
}

fn resolve_image(req: &PhotoImportRequest) -> Result<(String, String), String> {
    if let Some(raw) = req.image_base64.as_deref() {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            if let Some(rest) = trimmed.strip_prefix("data:") {
                if let Some((meta, data)) = rest.split_once(',') {
                    let mime = meta
                        .split(';')
                        .next()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("image/png")
                        .to_string();
                    return Ok((mime, data.trim().to_string()));
                }
            }
            let mime = req
                .mime_type
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "image/png".into());
            return Ok((mime, trimmed.to_string()));
        }
    }

    if let Some(path_str) = req.image_path.as_deref() {
        let path = Path::new(path_str.trim());
        let bytes = std::fs::read(path)
            .map_err(|e| format!("Failed to read image file `{}`: {e}", path.display()))?;
        let mime = req
            .mime_type
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| guess_mime_from_path(path).into());
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        return Ok((mime, b64));
    }

    Err("Missing image input: provide either `image_base64` or `image_path`.".into())
}

fn guess_mime_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        _ => "image/png",
    }
}

fn build_prompt(width_m: f32, height_m: f32, notes: Option<&str>) -> String {
    let notes_section = notes
        .map(|n| n.trim())
        .filter(|n| !n.is_empty())
        .map(|n| format!("\nUSER HINTS / CONTEXT:\n{n}\n"))
        .unwrap_or_default();

    format!(
        r##"You are an expert festival architect and CAD blueprint digitizer for TIDEWATCH / HACKSTAGE.
Convert the provided festival map, schematic, or hand-drawn sketch photo into a clean, simulation-ready FestivalLayout JSON object.

COORDINATE SYSTEM (CRITICAL — READ CAREFULLY):
- World dimensions: width = {width_m} meters, height = {height_m} meters.
- Origin (0, 0) is at the BOTTOM-LEFT corner of the image.
- X increases LEFT -> RIGHT (0 to {width_m}).
- Y increases BOTTOM -> TOP (0 to {height_m}). This is Y-UP!
  * Top of the photo => y close to {height_m}.
  * Bottom of the photo => y close to 0.
- For stages, (x, y) is the BOTTOM-LEFT corner of the stage rectangle, extending to (x + width, y + height).
- For guards, ad_spots, and gates, (x, y) is the CENTER point.

OUTPUT FORMAT:
Return ONLY valid JSON matching this exact top-level structure:
{{
  "name": "Short descriptive festival name",
  "summary": "1-2 sentence summary of what was extracted from the image",
  "layout": {{
    "width": {width_m},
    "height": {height_m},
    "site_boundary": [{{"x": 0, "y": 0}}, ...],
    "lands": [
      {{"id": "land-1", "name": "Main Grounds", "points": [{{"x": 0, "y": 0}}, ...]}}
    ],
    "zones": [
      {{
        "id": "zone-1",
        "name": "Main Stage Lawn",
        "color": "#22c55e",
        "opacity": 0.2,
        "points": [{{"x": 10, "y": 10}}, {{"x": 60, "y": 10}}, {{"x": 60, "y": 65}}, {{"x": 10, "y": 65}}]
      }}
    ],
    "stages": [
      {{
        "id": "stage-1",
        "name": "Main Stage",
        "kind": "main" | "second" | "tent" | "vip",
        "shape": "rect" | "rounded" | "arc" | "octagon",
        "x": 140,
        "y": 80,
        "width": 20,
        "height": 26,
        "rotation": 0,
        "corner_radius": 2,
        "capacity": 1800,
        "popularity": 1.0,
        "active": true
      }}
    ],
    "fences": [
      {{
        "id": "fence-1",
        "points": [{{"x": 50, "y": 20}}, {{"x": 80, "y": 40}}],
        "vip": false,
        "kind": "fence" | "queue" | "vip_queue"
      }}
    ],
    "roads": [
      {{
        "id": "road-1",
        "name": "Main Walkway",
        "width": 8,
        "points": [{{"x": 15, "y": 60}}, {{"x": 120, "y": 60}}]
      }}
    ],
    "guards": [
      {{
        "id": "guard-1",
        "name": "Entry Marshal",
        "x": 40,
        "y": 60,
        "radius": 9,
        "mode": "throttle" | "redirect",
        "redirect_angle": 0,
        "queue_capacity": 16,
        "mobile": false,
        "role": "security" | "medic_alarm" | "medic_patrol" | "medic_static"
      }}
    ],
    "ad_spots": [
      {{
        "id": "ad-1",
        "name": "Food Court",
        "kind": "ad" | "ferris" | "arcade" | "food" | "chill" | "custom",
        "x": 70,
        "y": 35,
        "radius": 14,
        "pull_strength": 0.65,
        "dwell_seconds": 10,
        "capacity": 16,
        "active": true
      }}
    ],
    "gates": [
      {{
        "id": "gate-1",
        "name": "Main Entrance",
        "kind": "spawn" | "parking" | "entrance" | "vip_entrance" | "exit" | "queue",
        "x": 12,
        "y": 60,
        "width": 10,
        "rotation": 0,
        "spawn_rate": 35
      }}
    ],
    "config": {{
      "target_crowd_size": 1500,
      "difficult_ratio": 0.3,
      "vip_ratio": 0.1,
      "injury_density_threshold": 4.5,
      "injury_exposure_seconds": 2.5,
      "speed_multiplier": 1.0,
      "scenario": "normal"
    }}
  }}
}}

MAPPING RULES (FOLLOW STRICTLY FOR HIGH SPATIAL FIDELITY):
1. IGNORE SIDEBAR LEGENDS / BORDERS FOR COORDINATES: If the image has a sidebar legend (e.g. "STAGES / AMENITIES" on the right or bottom), map `[0, {width_m}] x [0, {height_m}]` strictly to the MAP REGION ONLY — never include the legend area in the coordinate space!
2. CROSS-REFERENCE EVERY LEGEND ITEM: Read every lettered/numbered legend entry (e.g. A, B, C, D, E, F, Q, R, S, VIP, Medical, Lidl, etc.), locate its exact marker on the map, and place it at its true relative `(x, y)` proportion of the map region. Do NOT skip any stage or music spot listed in the legend!
3. NO OVERLAPPING STAGES & TRUE ORIENTATION: Ensure stages do not overlap each other. Match each stage's actual width/height aspect ratio and rotation (e.g. diagonal stages along a perimeter should have non-zero `rotation` in radians).
4. COLORED ZONES (`zones`): Create 3–8 polygon `zones` for major distinct areas visible on the map (e.g. Main Lawn, VIP Deck/Zone, Food & Drinks, Chill/Beach, Sponsor Zones, Comedy/Arena) using matching hex colors (`#22c55e`, `#a855f7`, `#f59e0b`, `#38bdf8`, `#ec4899`) and `opacity: 0.18`.
5. REALISTIC WALKWAY NETWORK (`roads`): Trace the actual visible paths, plazas, and connecting boulevards as 4–8 multi-point `roads` (`width: 5..10`) connecting entrances, stages, central plazas, and exits. NEVER output just a generic `+` cross!
6. Trace the outer perimeter / site shape into `site_boundary` (counter-clockwise polygon) and mirror it in `lands[0]`.
7. Map food courts, bars, beer gardens -> `ad_spots` with `kind: "food"`.
   Map Ferris wheels, amusement rides -> `ad_spots` with `kind: "ferris"`.
   Map gaming, arcade, sports -> `ad_spots` with `kind: "arcade"`.
   Map chill zones, beaches, lounges, playgrounds, shade -> `ad_spots` with `kind: "chill"`.
   Map sponsors (e.g. Lidl, brand zones), merch, music spots, info booths -> `ad_spots` with `kind: "ad"`.
8. Map fences, barriers, walls, VIP perimeters -> `fences` (use `vip: true` for VIP barriers, `kind: "queue"` or `"vip_queue"` for fast-lane / entry checkpoints). Keep corridors wide enough (>= 6m) for crowds to walk through.
9. Map parking lots -> `gates` with `kind: "parking"` (width 14..26, `spawn_rate` 15..45). Map entrances / fast lanes -> `gates` with `kind: "spawn"` (with `spawn_rate` 25..55). Map exits / emergency exits -> `gates` with `kind: "exit"`. Always include at least one `spawn` gate and one `exit` gate inside the site boundary!
10. Map first-aid / medical tents (`+` icons) -> `guards` with `role: "medic_static"` (plus optionally one `"medic_alarm"`). Map security / checkpoints -> `guards` with `role: "security"`.
11. Keep every coordinate strictly inside `[0, {width_m}] x [0, {height_m}]` and ensure unique string `id`s on all items.
{notes_section}"##
    )
}

fn strip_code_fences(raw: &str) -> &str {
    let s = raw.trim();
    if let Some(rest) = s.strip_prefix("```") {
        let rest = rest
            .strip_prefix("json")
            .or_else(|| rest.strip_prefix("JSON"))
            .unwrap_or(rest)
            .trim_start();
        if let Some(inner) = rest.strip_suffix("```") {
            return inner.trim();
        }
        return rest.trim();
    }
    s
}

fn sanitize_layout(mut layout: FestivalLayout, fallback_w: f32, fallback_h: f32) -> FestivalLayout {
    layout.width = if layout.width.is_finite() && layout.width >= 40.0 {
        layout.width.min(500.0)
    } else {
        fallback_w.clamp(40.0, 500.0)
    };
    layout.height = if layout.height.is_finite() && layout.height >= 40.0 {
        layout.height.min(500.0)
    } else {
        fallback_h.clamp(40.0, 500.0)
    };

    let w = layout.width;
    let h = layout.height;

    let clamp_pt = |p: &mut Vec2| {
        if !p.x.is_finite() {
            p.x = w * 0.5;
        }
        if !p.y.is_finite() {
            p.y = h * 0.5;
        }
        p.x = p.x.clamp(0.0, w);
        p.y = p.y.clamp(0.0, h);
    };

    if layout.site_boundary.len() < 3 {
        layout.site_boundary = vec![
            Vec2::new(0.0, 0.0),
            Vec2::new(w, 0.0),
            Vec2::new(w, h),
            Vec2::new(0.0, h),
        ];
    } else {
        for p in &mut layout.site_boundary {
            clamp_pt(p);
        }
    }

    if layout.lands.is_empty() {
        layout.lands.push(LandParcel {
            id: "land-1".into(),
            name: "Festival Grounds".into(),
            points: layout.site_boundary.clone(),
        });
    } else {
        for (i, land) in layout.lands.iter_mut().enumerate() {
            if land.id.trim().is_empty() {
                land.id = format!("land-{}", i + 1);
            }
            if land.name.trim().is_empty() {
                land.name = format!("Land {}", i + 1);
            }
            for p in &mut land.points {
                clamp_pt(p);
            }
        }
    }

    let mut seen_ids = HashSet::new();
    let mut ensure_unique = |id: &mut String, prefix: &str, idx: usize| {
        if id.trim().is_empty() || !seen_ids.insert(id.clone()) {
            let mut n = idx + 1;
            loop {
                let candidate = format!("{prefix}-{n}");
                if seen_ids.insert(candidate.clone()) {
                    *id = candidate;
                    break;
                }
                n += 1;
            }
        }
    };

    for (i, s) in layout.stages.iter_mut().enumerate() {
        ensure_unique(&mut s.id, "stage", i);
        if s.name.trim().is_empty() {
            s.name = format!("Stage {}", i + 1);
        }
        s.width = if s.width.is_finite() { s.width.clamp(6.0, w * 0.6) } else { 16.0 };
        s.height = if s.height.is_finite() { s.height.clamp(6.0, h * 0.6) } else { 20.0 };
        s.x = if s.x.is_finite() { s.x.clamp(1.0, (w - s.width - 1.0).max(1.0)) } else { w * 0.5 };
        s.y = if s.y.is_finite() { s.y.clamp(1.0, (h - s.height - 1.0).max(1.0)) } else { h * 0.5 };
        s.capacity = s.capacity.clamp(50, 10000);
        s.popularity = if s.popularity.is_finite() { s.popularity.clamp(0.1, 1.5) } else { 0.8 };
    }

    layout.fences.retain(|f| f.points.len() >= 2);
    for (i, f) in layout.fences.iter_mut().enumerate() {
        ensure_unique(&mut f.id, "fence", i);
        for p in &mut f.points {
            clamp_pt(p);
        }
    }

    layout.roads.retain(|r| r.points.len() >= 2);
    for (i, r) in layout.roads.iter_mut().enumerate() {
        ensure_unique(&mut r.id, "road", i);
        if r.name.trim().is_empty() {
            r.name = format!("Walkway {}", i + 1);
        }
        r.width = if r.width.is_finite() { r.width.clamp(3.0, 24.0) } else { 7.0 };
        for p in &mut r.points {
            clamp_pt(p);
        }
    }

    for (i, g) in layout.guards.iter_mut().enumerate() {
        ensure_unique(&mut g.id, "guard", i);
        if g.name.trim().is_empty() {
            g.name = format!("Staff {}", i + 1);
        }
        g.x = if g.x.is_finite() { g.x.clamp(2.0, w - 2.0) } else { w * 0.5 };
        g.y = if g.y.is_finite() { g.y.clamp(2.0, h - 2.0) } else { h * 0.5 };
        g.radius = if g.radius.is_finite() { g.radius.clamp(4.0, 25.0) } else { 9.0 };
        for p in &mut g.patrol_route {
            clamp_pt(p);
        }
    }

    for (i, a) in layout.ad_spots.iter_mut().enumerate() {
        ensure_unique(&mut a.id, "ad", i);
        if a.name.trim().is_empty() {
            a.name = format!("Attraction {}", i + 1);
        }
        a.x = if a.x.is_finite() { a.x.clamp(2.0, w - 2.0) } else { w * 0.5 };
        a.y = if a.y.is_finite() { a.y.clamp(2.0, h - 2.0) } else { h * 0.5 };
        a.radius = if a.radius.is_finite() { a.radius.clamp(6.0, 35.0) } else { 14.0 };
        a.pull_strength = if a.pull_strength.is_finite() {
            a.pull_strength.clamp(0.1, 1.0)
        } else {
            0.65
        };
        a.dwell_seconds = if a.dwell_seconds.is_finite() {
            a.dwell_seconds.clamp(3.0, 45.0)
        } else {
            10.0
        };
    }

    for (i, g) in layout.gates.iter_mut().enumerate() {
        ensure_unique(&mut g.id, "gate", i);
        if g.name.trim().is_empty() {
            g.name = format!("Gate {}", i + 1);
        }
        g.x = if g.x.is_finite() { g.x.clamp(2.0, w - 2.0) } else { 10.0 };
        g.y = if g.y.is_finite() { g.y.clamp(2.0, h - 2.0) } else { h * 0.5 };
        g.width = if g.width.is_finite() { g.width.clamp(4.0, 24.0) } else { 10.0 };
        g.spawn_rate = if g.spawn_rate.is_finite() {
            g.spawn_rate.clamp(0.0, 120.0)
        } else {
            30.0
        };
    }

    layout.config.target_crowd_size = layout.config.target_crowd_size.clamp(50, 5000);
    layout.config.difficult_ratio = layout.config.difficult_ratio.clamp(0.0, 1.0);
    layout.config.vip_ratio = layout.config.vip_ratio.clamp(0.0, 0.4);
    layout.config.speed_multiplier = layout.config.speed_multiplier.clamp(0.5, 16.0);

    layout
}

pub async fn import_scheme_from_image(req: PhotoImportRequest) -> Result<PhotoImportResult, String> {
    let api_key = resolve_api_key(req.api_key.as_deref())?;
    let (mime_type, image_b64) = resolve_image(&req)?;

    let model = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_GEMINI_MODEL)
        .to_string();

    let width_m = req.width_m.unwrap_or(180.0).clamp(40.0, 500.0);
    let height_m = req.height_m.unwrap_or(120.0).clamp(40.0, 500.0);
    let prompt = build_prompt(width_m, height_m, req.notes.as_deref());

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    );

    let body = json!({
        "contents": [{
            "role": "user",
            "parts": [
                { "text": prompt },
                {
                    "inline_data": {
                        "mime_type": mime_type,
                        "data": image_b64
                    }
                }
            ]
        }],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json"
        }
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let resp = client
        .post(&url)
        .header("x-goog-api-key", &api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Gemini API network error: {e}"))?;

    let status = resp.status();
    let resp_text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read Gemini API response: {e}"))?;

    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&resp_text)
            .ok()
            .and_then(|v| {
                v.get("error")
                    .and_then(|e| e.get("message"))
                    .and_then(|m| m.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or(resp_text);
        return Err(format!("Gemini API error ({status}): {detail}"));
    }

    let parsed_resp: Value = serde_json::from_str(&resp_text)
        .map_err(|e| format!("Invalid JSON from Gemini API: {e}"))?;

    let text = parsed_resp
        .pointer("/candidates/0/content/parts/0/text")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Gemini response did not contain any generated text.".to_string())?;

    let cleaned = strip_code_fences(text);

    // Accept either `{ name, summary, layout }` wrapper or direct `FestivalLayout`
    let (extracted_name, summary, raw_layout) =
        if let Ok(wrapped) = serde_json::from_str::<GeminiWrappedOutput>(cleaned) {
            if let Some(layout) = wrapped.layout {
                (
                    wrapped.name.unwrap_or_else(|| "Imported Festival Scheme".into()),
                    wrapped
                        .summary
                        .unwrap_or_else(|| "Generated festival schematic from photo.".into()),
                    layout,
                )
            } else {
                let direct: FestivalLayout = serde_json::from_str(cleaned)
                    .map_err(|e| format!("Failed to parse FestivalLayout JSON from Gemini: {e}"))?;
                (
                    "Imported Festival Scheme".into(),
                    "Generated festival schematic from photo.".into(),
                    direct,
                )
            }
        } else {
            let direct: FestivalLayout = serde_json::from_str(cleaned)
                .map_err(|e| format!("Failed to parse FestivalLayout JSON from Gemini: {e}"))?;
            (
                "Imported Festival Scheme".into(),
                "Generated festival schematic from photo.".into(),
                direct,
            )
        };

    let layout = sanitize_layout(raw_layout, width_m, height_m);
    let final_name = req
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or(extracted_name);

    Ok(PhotoImportResult {
        name: final_name,
        summary,
        model,
        layout,
    })
}

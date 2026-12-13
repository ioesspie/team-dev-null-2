use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, VecDeque};
use std::sync::Arc;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::model::{AdSpotKind, StageKind};
use crate::sim::grid::point_in_polygon;
use crate::sim::SimEngine;
use crate::ws::AppState;

const SAMPLE_INTERVAL_SEC: f32 = 1.0;
const MAX_HISTORY_FRAMES: usize = 300;
const CRITICAL_DENSITY_PPM2: f32 = 5.0;
const HIGH_DENSITY_PPM2: f32 = 4.0;
const WARN_DENSITY_PPM2: f32 = 2.0;

// ─── API Contract DTOs (matching dashboard/src/types/contracts.ts) ───────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZoneDefinitionDto {
    pub id: String,
    pub name: String,
    #[serde(rename = "shortName", skip_serializing_if = "Option::is_none")]
    pub short_name: Option<String>,
    pub category: String,
    pub polygon: Vec<[f32; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_pos: Option<[f32; 2]>,
    pub area_m2: f32,
    pub capacity: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmergencyEntryDto {
    pub id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub road_access: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MedicalPostDto {
    pub id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmergencyCorridorDto {
    pub id: String,
    pub name: String,
    pub path: Vec<[f32; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width_cells: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmergencyDto {
    pub entries: Vec<EmergencyEntryDto>,
    pub medical_posts: Vec<MedicalPostDto>,
    pub corridors: Vec<EmergencyCorridorDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CameraDefinitionDto {
    pub id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading_deg: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fov_deg: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub range_cells: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VenueDto {
    pub id: String,
    pub name: String,
    pub subtitle: String,
    pub version: u64,
    pub width: usize,
    pub height: usize,
    pub cell_m: f32,
    pub walkable_mask: Vec<u8>,
    pub zones: Vec<ZoneDefinitionDto>,
    pub emergency: EmergencyDto,
    pub cameras: Vec<CameraDefinitionDto>,
    pub gates_open_min: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelineSparkPointDto {
    pub t: f64,
    #[serde(rename = "peakPpm2")]
    pub peak_ppm2: f32,
    #[serde(rename = "totalAttendance")]
    pub total_attendance: usize,
    #[serde(rename = "alertCount")]
    pub alert_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DensityResponseDto {
    pub t: f64,
    pub width: usize,
    pub height: usize,
    pub units: &'static str,
    pub data: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZoneMetricsDto {
    pub zone_id: String,
    pub count: usize,
    pub ppm2: f32,
    pub level: String,
    pub inflow: f32,
    pub outflow: f32,
    pub dwell_person_min: f32,
    pub forecast_10min: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AlertItemDto {
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zone_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub corridor_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cells: Option<Vec<[f32; 2]>>,
    pub severity: String,
    pub message: String,
    pub action: String,
    pub t: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forecast_min: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus: Option<[f32; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteAlternativeDto {
    pub id: String,
    pub label: String,
    pub entry_id: String,
    pub entry_name: String,
    pub path: Vec<[f32; 2]>,
    pub length_m: f32,
    pub eta_s: f32,
    pub max_ppm2_on_path: f32,
    pub valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub invalid_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteResponseDto {
    pub incident: IncidentPointDto,
    pub t: f64,
    pub entry_id: String,
    pub entry_name: String,
    pub path: Vec<[f32; 2]>,
    pub length_m: f32,
    pub eta_s: f32,
    pub max_ppm2_on_path: f32,
    pub valid: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub invalid_reason: Option<String>,
    pub alternatives: Vec<RouteAlternativeDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IncidentPointDto {
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdZoneMetricsDto {
    pub zone_id: String,
    pub zone_name: String,
    pub category: String,
    pub person_minutes: f32,
    pub share: f32,
    pub price_index: f32,
    pub price_eur: f32,
    pub avg_ppm2: f32,
    pub peak_ppm2: f32,
}

// ─── Rolling History Buffer ──────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct LiveSnapshot {
    pub t: f64,
    pub width: usize,
    pub height: usize,
    pub density: Vec<f32>,
    pub peak_ppm2: f32,
    pub total_attendance: usize,
    pub zones: Vec<ZoneMetricsDto>,
    pub alerts: Vec<AlertItemDto>,
}

#[derive(Debug, Clone)]
pub struct CachedZone {
    pub poly_vec2: Vec<crate::model::Vec2>,
    pub center: [f32; 2],
    pub cells: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct CachedVenue {
    pub version: u64,
    pub width: usize,
    pub height: usize,
    pub venue: VenueDto,
    pub zones: Vec<CachedZone>,
    /// CSR row offsets of length `width * height + 1` into `cell_zone_entries`.
    pub cell_zone_offsets: Vec<u32>,
    /// Packed zone entries per cell: `zi | 0x8000` = strictly interior (O(1) hit),
    /// `zi` (without `0x8000`) = boundary cell (run exact `point_in_polygon`).
    pub cell_zone_entries: Vec<u16>,
}

fn segment_hits_box(a: crate::model::Vec2, b: crate::model::Vec2, x0: f32, x1: f32, y0: f32, y1: f32) -> bool {
    if a.x.max(b.x) < x0 || a.x.min(b.x) > x1 || a.y.max(b.y) < y0 || a.y.min(b.y) > y1 {
        return false;
    }
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let mut t0 = 0.0f32;
    let mut t1 = 1.0f32;
    let mut clip = |p: f32, q: f32| -> bool {
        if p.abs() < 1e-8 {
            return q >= 0.0;
        }
        let r = q / p;
        if p < 0.0 {
            if r > t1 {
                return false;
            }
            if r > t0 {
                t0 = r;
            }
        } else {
            if r < t0 {
                return false;
            }
            if r < t1 {
                t1 = r;
            }
        }
        true
    };
    clip(-dx, a.x - x0) && clip(dx, x1 - a.x) && clip(-dy, a.y - y0) && clip(dy, y1 - a.y)
}

fn poly_edges_hit_cell(poly: &[crate::model::Vec2], c: usize, r: usize) -> bool {
    let x0 = c as f32 - 0.01;
    let x1 = c as f32 + 1.01;
    let y0 = r as f32 - 0.01;
    let y1 = r as f32 + 1.01;
    let n = poly.len();
    for i in 0..n {
        if segment_hits_box(poly[i], poly[(i + 1) % n], x0, x1, y0, y1) {
            return true;
        }
    }
    false
}

impl CachedVenue {
    pub fn build(eng: &SimEngine, version: u64) -> Self {
        let venue = build_venue(eng, version);
        let width = venue.width;
        let height = venue.height;
        let total_cells = width * height;
        let mut per_cell: Vec<Vec<u16>> = vec![Vec::new(); total_cells];
        let mut zones = Vec::with_capacity(venue.zones.len());

        for (zi, zd) in venue.zones.iter().enumerate() {
            let poly_vec2: Vec<crate::model::Vec2> = zd
                .polygon
                .iter()
                .map(|p| crate::model::Vec2::new(p[0], p[1]))
                .collect();

            let mut min_x = width as f32;
            let mut max_x = 0.0f32;
            let mut min_y = height as f32;
            let mut max_y = 0.0f32;
            for p in &zd.polygon {
                min_x = min_x.min(p[0]);
                max_x = max_x.max(p[0]);
                min_y = min_y.min(p[1]);
                max_y = max_y.max(p[1]);
            }
            let center = zd
                .label_pos
                .unwrap_or([(min_x + max_x) * 0.5, (min_y + max_y) * 0.5]);

            let mut cells = Vec::new();
            if width > 0 && height > 0 && !poly_vec2.is_empty() && zi < 0x7FFF {
                let c0 = (min_x.floor().max(0.0) as usize).min(width - 1);
                let c1 = (max_x.ceil().max(0.0) as usize).min(width - 1);
                let r0 = (min_y.floor().max(0.0) as usize).min(height - 1);
                let r1 = (max_y.ceil().max(0.0) as usize).min(height - 1);
                for r in r0..=r1 {
                    for c in c0..=c1 {
                        let idx = r * width + c;
                        let center_in = point_in_polygon(c as f32 + 0.5, r as f32 + 0.5, &poly_vec2);
                        if center_in {
                            cells.push(idx as u32);
                        }
                        if poly_edges_hit_cell(&poly_vec2, c, r) {
                            per_cell[idx].push(zi as u16);
                        } else if center_in {
                            per_cell[idx].push((zi as u16) | 0x8000);
                        }
                    }
                }
            }

            zones.push(CachedZone {
                poly_vec2,
                center,
                cells,
            });
        }

        let total_entries: usize = per_cell.iter().map(|v| v.len()).sum();
        let mut cell_zone_offsets = Vec::with_capacity(total_cells + 1);
        let mut cell_zone_entries = Vec::with_capacity(total_entries);
        cell_zone_offsets.push(0);
        for list in per_cell {
            cell_zone_entries.extend_from_slice(&list);
            cell_zone_offsets.push(cell_zone_entries.len() as u32);
        }

        Self {
            version,
            width,
            height,
            venue,
            zones,
            cell_zone_offsets,
            cell_zone_entries,
        }
    }
}

#[derive(Debug, Default)]
pub struct LiveHistory {
    pub frames: VecDeque<LiveSnapshot>,
    pub last_sample_t: f32,
    pub cached_venue: Option<Arc<CachedVenue>>,
}

impl LiveHistory {
    pub fn new() -> Self {
        Self {
            frames: VecDeque::with_capacity(MAX_HISTORY_FRAMES),
            last_sample_t: -10.0,
            cached_venue: None,
        }
    }

    pub fn clear(&mut self) {
        self.frames.clear();
        self.last_sample_t = -10.0;
        self.cached_venue = None;
    }

    pub fn venue_cached(&mut self, eng: &SimEngine, version: u64) -> Arc<CachedVenue> {
        let w = eng.nav_grid.cols;
        let h = eng.nav_grid.rows;
        if let Some(cv) = &self.cached_venue {
            if cv.version == version && cv.width == w && cv.height == h {
                return Arc::clone(cv);
            }
        }
        let built = Arc::new(CachedVenue::build(eng, version));
        self.cached_venue = Some(Arc::clone(&built));
        built
    }

    pub fn maybe_record(&mut self, eng: &SimEngine, version: u64) {
        let should_record = self.frames.is_empty()
            || (eng.sim_time_sec - self.last_sample_t) >= SAMPLE_INTERVAL_SEC;
        if !should_record {
            return;
        }
        let cv = self.venue_cached(eng, version);
        let snap = capture_snapshot_cached(eng, &cv, self.frames.back());
        self.last_sample_t = eng.sim_time_sec;
        if let Some(last) = self.frames.back_mut() {
            if (last.t - snap.t).abs() < 0.01 {
                *last = snap;
                return;
            }
        }
        self.frames.push_back(snap);
        while self.frames.len() > MAX_HISTORY_FRAMES {
            self.frames.pop_front();
        }
    }

    pub fn nearest(&self, target_t: Option<f64>) -> Option<&LiveSnapshot> {
        let Some(t) = target_t else {
            return self.frames.back();
        };
        self.frames.iter().min_by(|a, b| {
            let da = (a.t - t).abs();
            let db = (b.t - t).abs();
            da.partial_cmp(&db).unwrap_or(Ordering::Equal)
        })
    }
}

// ─── Geometry & Snapshot Builders ────────────────────────────────────────────

fn world_to_grid(eng: &SimEngine, wx: f32, wy: f32) -> [f32; 2] {
    let g = &eng.nav_grid;
    let gx = ((wx - g.origin_x) / g.cell_size).clamp(0.0, (g.cols.saturating_sub(1)) as f32);
    let gy = ((wy - g.origin_y) / g.cell_size).clamp(0.0, (g.rows.saturating_sub(1)) as f32);
    [gx, gy]
}

fn find_nearest_walkable(eng: &SimEngine, gx: f32, gy: f32) -> Option<(usize, usize)> {
    let g = &eng.nav_grid;
    let sc = (gx.round() as isize).clamp(0, g.cols as isize - 1);
    let sr = (gy.round() as isize).clamp(0, g.rows as isize - 1);
    if !g.is_blocked(sc as usize, sr as usize) {
        return Some((sc as usize, sr as usize));
    }
    let max_rad = 16isize;
    for rad in 1..=max_rad {
        for dr in -rad..=rad {
            for dc in -rad..=rad {
                if dr.abs() != rad && dc.abs() != rad {
                    continue;
                }
                let nc = sc + dc;
                let nr = sr + dr;
                if nc >= 0
                    && nc < g.cols as isize
                    && nr >= 0
                    && nr < g.rows as isize
                    && !g.is_blocked(nc as usize, nr as usize)
                {
                    return Some((nc as usize, nr as usize));
                }
            }
        }
    }
    None
}

fn rect_polygon_clamped(x0: f32, y0: f32, x1: f32, y1: f32, w: usize, h: usize) -> Vec<[f32; 2]> {
    let max_x = (w.saturating_sub(1)) as f32;
    let max_y = (h.saturating_sub(1)) as f32;
    let ax = x0.clamp(0.0, max_x);
    let ay = y0.clamp(0.0, max_y);
    let bx = x1.clamp(0.0, max_x);
    let by = y1.clamp(0.0, max_y);
    vec![[ax, ay], [bx, ay], [bx, by], [ax, by]]
}

fn octagon_polygon_clamped(cx: f32, cy: f32, radius: f32, w: usize, h: usize) -> Vec<[f32; 2]> {
    let max_x = (w.saturating_sub(1)) as f32;
    let max_y = (h.saturating_sub(1)) as f32;
    let mut pts = Vec::with_capacity(8);
    for i in 0..8 {
        let ang = (i as f32) * std::f32::consts::TAU / 8.0;
        let px = (cx + radius * ang.cos()).clamp(0.0, max_x);
        let py = (cy + radius * ang.sin()).clamp(0.0, max_y);
        pts.push([px, py]);
    }
    pts
}

fn polygon_area(poly: &[[f32; 2]], cell_m: f32) -> f32 {
    if poly.len() < 3 {
        return 25.0;
    }
    let mut sum = 0.0f32;
    for i in 0..poly.len() {
        let j = (i + 1) % poly.len();
        sum += poly[i][0] * poly[j][1] - poly[j][0] * poly[i][1];
    }
    (sum.abs() * 0.5 * cell_m * cell_m).max(20.0)
}

pub fn build_venue(eng: &SimEngine, version: u64) -> VenueDto {
    let g = &eng.nav_grid;
    let width = g.cols;
    let height = g.rows;
    let cell_m = g.cell_size;
    let walkable_mask: Vec<u8> = g.blocked.iter().map(|&b| if b { 0 } else { 1 }).collect();

    let mut zones = Vec::new();

    // 1. Stages (expanded by viewing apron so standing audience is inside the zone)
    for stage in &eng.layout.stages {
        let [gx0, gy0] = world_to_grid(eng, stage.x - 10.0, stage.y - 8.0);
        let [gx1, gy1] = world_to_grid(
            eng,
            stage.x + stage.width + 10.0,
            stage.y + stage.height + 8.0,
        );
        let poly = rect_polygon_clamped(gx0, gy0, gx1, gy1, width, height);
        let [lx, ly] = world_to_grid(eng, stage.x + stage.width * 0.5, stage.y + stage.height * 0.5);
        let category = match stage.kind {
            StageKind::Vip => "vip",
            _ => "stage",
        };
        let stage_footprint_m2 = stage.width * stage.height;
        let area_m2 = (polygon_area(&poly, cell_m) - stage_footprint_m2).max(40.0);
        zones.push(ZoneDefinitionDto {
            id: stage.id.clone(),
            name: stage.name.clone(),
            short_name: Some(stage.name.clone()),
            category: category.to_string(),
            polygon: poly,
            label_pos: Some([lx, ly]),
            area_m2,
            capacity: stage.capacity.max(100),
        });
    }

    // 2. Ad Spots & Attractions
    for ad in &eng.layout.ad_spots {
        let [cx, cy] = world_to_grid(eng, ad.x, ad.y);
        let r_cells = (ad.radius.clamp(6.0, 16.0)) / cell_m;
        let poly = octagon_polygon_clamped(cx, cy, r_cells, width, height);
        let category = match ad.kind {
            AdSpotKind::Food => "food",
            AdSpotKind::Chill => "bar",
            AdSpotKind::Ferris | AdSpotKind::Arcade => "plaza",
            AdSpotKind::Ad | AdSpotKind::Custom => "other",
        };
        let area_m2 = polygon_area(&poly, cell_m);
        zones.push(ZoneDefinitionDto {
            id: ad.id.clone(),
            name: ad.name.clone(),
            short_name: Some(ad.name.clone()),
            category: category.to_string(),
            polygon: poly,
            label_pos: Some([cx, cy]),
            area_m2,
            capacity: (ad.effective_capacity() as u32).max(20),
        });
    }

    // 3. Gates (Entrances / Exits / Queues)
    for gate in &eng.layout.gates {
        let half_w = (gate.width * 0.5).max(4.0);
        let [gx0, gy0] = world_to_grid(eng, gate.x - half_w, gate.y - 5.0);
        let [gx1, gy1] = world_to_grid(eng, gate.x + half_w, gate.y + 5.0);
        let poly = rect_polygon_clamped(gx0, gy0, gx1, gy1, width, height);
        let [lx, ly] = world_to_grid(eng, gate.x, gate.y);
        let area_m2 = polygon_area(&poly, cell_m);
        zones.push(ZoneDefinitionDto {
            id: gate.id.clone(),
            name: gate.name.clone(),
            short_name: Some(gate.name.clone()),
            category: "gate".to_string(),
            polygon: poly,
            label_pos: Some([lx, ly]),
            area_m2,
            capacity: 250,
        });
    }

    // 3b. Named interior zones (colored CAD zones from simulator)
    for z in &eng.layout.zones {
        if z.points.len() < 3 {
            continue;
        }
        let poly: Vec<[f32; 2]> = z
            .points
            .iter()
            .map(|p| world_to_grid(eng, p.x, p.y))
            .collect();
        let n = poly.len() as f32;
        let lx = poly.iter().map(|p| p[0]).sum::<f32>() / n;
        let ly = poly.iter().map(|p| p[1]).sum::<f32>() / n;
        let lower = z.name.to_ascii_lowercase();
        let category = if lower.contains("vip") {
            "vip"
        } else if lower.contains("beach") || lower.contains("coast") {
            "beach"
        } else if lower.contains("food") {
            "food"
        } else if lower.contains("bar") || lower.contains("beer") {
            "bar"
        } else {
            "plaza"
        };
        let area_m2 = polygon_area(&poly, cell_m);
        zones.push(ZoneDefinitionDto {
            id: z.id.clone(),
            name: z.name.clone(),
            short_name: Some(z.name.clone()),
            category: category.to_string(),
            polygon: poly,
            label_pos: Some([lx, ly]),
            area_m2,
            capacity: ((area_m2 * 1.5).round() as u32).max(80),
        });
    }

    // 4. Emergency Entries (gates snapped to walkable cells)
    let mut entries = Vec::new();
    for gate in &eng.layout.gates {
        let [gx, gy] = world_to_grid(eng, gate.x, gate.y);
        if let Some((wc, wr)) = find_nearest_walkable(eng, gx, gy) {
            entries.push(EmergencyEntryDto {
                id: gate.id.clone(),
                name: gate.name.clone(),
                x: wc as f32,
                y: wr as f32,
                road_access: Some("Simulator Gate Access".to_string()),
            });
        }
    }
    if entries.is_empty() {
        // Fallback: first walkable cell near perimeter
        if let Some((wc, wr)) = find_nearest_walkable(eng, 2.0, (height as f32) * 0.5) {
            entries.push(EmergencyEntryDto {
                id: "entry-perimeter".to_string(),
                name: "Perimeter Access".to_string(),
                x: wc as f32,
                y: wr as f32,
                road_access: Some("Perimeter".to_string()),
            });
        }
    }

    // 5. Medical Posts (from Medic guards)
    let mut medical_posts = Vec::new();
    for guard in &eng.layout.guards {
        if guard.role.is_medic() {
            let [gx, gy] = world_to_grid(eng, guard.x, guard.y);
            medical_posts.push(MedicalPostDto {
                id: guard.id.clone(),
                name: guard.name.clone(),
                x: gx,
                y: gy,
            });
        }
    }

    // 6. Emergency Corridors (from Roads)
    let mut corridors = Vec::new();
    for road in &eng.layout.roads {
        if road.points.len() >= 2 {
            let path: Vec<[f32; 2]> = road
                .points
                .iter()
                .map(|p| world_to_grid(eng, p.x, p.y))
                .collect();
            corridors.push(EmergencyCorridorDto {
                id: road.id.clone(),
                name: road.name.clone(),
                path,
                width_cells: Some((road.width / cell_m).max(2.0)),
            });
        }
    }

    // 7. Virtual overview cameras at first few gates/stages
    let mut cameras = Vec::new();
    for (idx, gate) in eng.layout.gates.iter().take(2).enumerate() {
        let [gx, gy] = world_to_grid(eng, gate.x, gate.y);
        cameras.push(CameraDefinitionDto {
            id: format!("cam-gate-{}", idx + 1),
            name: format!("{} Cam", gate.name),
            x: gx,
            y: gy,
            heading_deg: Some(0.0),
            fov_deg: Some(75.0),
            range_cells: Some(28.0),
        });
    }

    let venue_name = eng
        .layout
        .lands
        .first()
        .map(|l| l.name.clone())
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| "Live Rust Simulator Venue".to_string());

    VenueDto {
        id: format!("sim-live-v{version}"),
        name: venue_name,
        subtitle: format!(
            "{}×{}m · Live Rust Physics Engine",
            (width as f32 * cell_m).round() as i32,
            (height as f32 * cell_m).round() as i32
        ),
        version,
        width,
        height,
        cell_m,
        walkable_mask,
        zones,
        emergency: EmergencyDto {
            entries,
            medical_posts,
            corridors,
        },
        cameras,
        gates_open_min: 14 * 60,
    }
}

/// Build a mass-conserving smooth `ppl/m²` density grid aligned 1:1 with `eng.nav_grid`.
/// Uses sparse active-cell lists so empty open grounds cost zero kernel or hotspot work.
fn build_density_grid(eng: &SimEngine) -> (Vec<f32>, f32, Option<(usize, usize, f32)>) {
    let g = &eng.nav_grid;
    let w = g.cols;
    let h = g.rows;
    let n = w * h;
    if n == 0 {
        return (Vec::new(), 0.0, None);
    }
    let inv_cs = 1.0 / g.cell_size;
    let inv_area = 1.0 / (g.cell_size * g.cell_size).max(0.25);

    let mut raw = vec![0.0f32; n];
    let mut occupied = Vec::with_capacity(eng.agents.len().min(n));
    let max_c = (w - 1) as f32;
    let max_r = (h - 1) as f32;
    for agent in &eng.agents {
        if agent.exited {
            continue;
        }
        let c = ((agent.pos.x - g.origin_x) * inv_cs).floor().clamp(0.0, max_c) as usize;
        let r = ((agent.pos.y - g.origin_y) * inv_cs).floor().clamp(0.0, max_r) as usize;
        let idx = r * w + c;
        if raw[idx] == 0.0 {
            occupied.push(idx);
        }
        raw[idx] += inv_area;
    }

    // Light 3x3 walkable-aware smoothing kernel scattered only from occupied cells
    let mut smooth = vec![0.0f32; n];
    let mut touched_smooth = Vec::with_capacity((occupied.len() * 6).min(n));
    const KERNEL: [(isize, isize, f32); 9] = [
        (0, 0, 0.40),
        (-1, 0, 0.10),
        (1, 0, 0.10),
        (0, -1, 0.10),
        (0, 1, 0.10),
        (-1, -1, 0.05),
        (1, -1, 0.05),
        (-1, 1, 0.05),
        (1, 1, 0.05),
    ];

    for &idx in &occupied {
        let val = raw[idx];
        let c = idx % w;
        let r = idx / w;
        let mut weight_sum = 0.0f32;
        for &(dc, dr, kw) in &KERNEL {
            let nc = c as isize + dc;
            let nr = r as isize + dr;
            if nc >= 0 && nc < w as isize && nr >= 0 && nr < h as isize {
                let nidx = nr as usize * w + nc as usize;
                if !g.blocked[nidx] || (dc == 0 && dr == 0) {
                    weight_sum += kw;
                }
            }
        }
        if weight_sum <= 0.0 {
            if smooth[idx] == 0.0 {
                touched_smooth.push(idx);
            }
            smooth[idx] += val;
            continue;
        }
        let scale = val / weight_sum;
        for &(dc, dr, kw) in &KERNEL {
            let nc = c as isize + dc;
            let nr = r as isize + dr;
            if nc >= 0 && nc < w as isize && nr >= 0 && nr < h as isize {
                let nidx = nr as usize * w + nc as usize;
                if !g.blocked[nidx] || (dc == 0 && dr == 0) {
                    if smooth[nidx] == 0.0 {
                        touched_smooth.push(nidx);
                    }
                    smooth[nidx] += scale * kw;
                }
            }
        }
    }

    let mut peak = 0.0f32;
    let mut best_hotspot: Option<(usize, usize, f32)> = None;
    for &idx in &touched_smooth {
        let d = smooth[idx];
        if d > peak {
            peak = d;
        }
        if d >= HIGH_DENSITY_PPM2 && best_hotspot.map(|b| d > b.2).unwrap_or(true) {
            best_hotspot = Some((idx % w, idx / w, d));
        }
    }
    (smooth, peak, best_hotspot)
}

fn classify_level(ppm2: f32) -> &'static str {
    if ppm2 >= CRITICAL_DENSITY_PPM2 {
        "critical"
    } else if ppm2 >= HIGH_DENSITY_PPM2 {
        "high"
    } else if ppm2 >= WARN_DENSITY_PPM2 {
        "warning"
    } else {
        "safe"
    }
}

pub fn capture_snapshot(
    eng: &SimEngine,
    version: u64,
    prev: Option<&LiveSnapshot>,
) -> LiveSnapshot {
    let cv = CachedVenue::build(eng, version);
    capture_snapshot_cached(eng, &cv, prev)
}

pub fn capture_snapshot_cached(
    eng: &SimEngine,
    cv: &CachedVenue,
    prev: Option<&LiveSnapshot>,
) -> LiveSnapshot {
    let venue = &cv.venue;
    let (density, grid_peak, best_hotspot) = build_density_grid(eng);
    let peak_ppm2 = grid_peak.max(eng.peak_density);
    let t = eng.sim_time_sec.round() as f64;

    let nz = venue.zones.len();
    let mut zone_counts = vec![0usize; nz];
    let mut zone_inflow = vec![0.0f32; nz];
    let mut zone_outflow = vec![0.0f32; nz];

    // Single O(N) pass over agents using CSR cell-zone acceleration!
    let mut total_attendance = 0usize;
    let g = &eng.nav_grid;
    let inv_cs = 1.0 / g.cell_size;
    let max_gx = (g.cols.saturating_sub(1)) as f32;
    let max_gy = (g.rows.saturating_sub(1)) as f32;
    let w = venue.width;
    let h = venue.height;

    if w > 0 && h > 0 && cv.cell_zone_offsets.len() == w * h + 1 {
        for a in &eng.agents {
            if a.exited {
                continue;
            }
            total_attendance += 1;
            let gx = ((a.pos.x - g.origin_x) * inv_cs).clamp(0.0, max_gx);
            let gy = ((a.pos.y - g.origin_y) * inv_cs).clamp(0.0, max_gy);
            let c = (gx.floor() as usize).min(w - 1);
            let r = (gy.floor() as usize).min(h - 1);
            let cell_idx = r * w + c;
            let start = cv.cell_zone_offsets[cell_idx] as usize;
            let end = cv.cell_zone_offsets[cell_idx + 1] as usize;
            for &entry in &cv.cell_zone_entries[start..end] {
                let zi = (entry & 0x7FFF) as usize;
                let inside = if (entry & 0x8000) != 0 {
                    true
                } else {
                    point_in_polygon(gx, gy, &cv.zones[zi].poly_vec2)
                };
                if inside {
                    zone_counts[zi] += 1;
                    let [cx, cy] = cv.zones[zi].center;
                    let dot = (cx - gx) * a.vel.x + (cy - gy) * a.vel.y;
                    if dot > 0.15 {
                        zone_inflow[zi] += 1.0;
                    } else if dot < -0.15 {
                        zone_outflow[zi] += 1.0;
                    }
                }
            }
        }
    } else {
        total_attendance = eng.agents.iter().filter(|a| !a.exited).count();
    }

    let dt_min = prev
        .map(|p| ((t - p.t).max(0.0) as f32) / 60.0)
        .unwrap_or(1.0 / 60.0);

    let mut zones_metrics = Vec::with_capacity(nz);
    let mut alerts = Vec::new();

    for (zi, zd) in venue.zones.iter().enumerate() {
        let cz = &cv.zones[zi];
        let [cx, cy] = cz.center;
        let count = zone_counts[zi];
        let inflow = zone_inflow[zi];
        let outflow = zone_outflow[zi];

        // O(zone_cells) local peak lookup using precomputed rasterized polygon cells
        let mut local_peak = 0.0f32;
        for &cell_idx in &cz.cells {
            let d = density[cell_idx as usize];
            if d > local_peak {
                local_peak = d;
            }
        }

        let avg_ppm2 = count as f32 / zd.area_m2.max(20.0);
        let ppm2 = avg_ppm2.max(local_peak * 0.85);
        let level = classify_level(ppm2);

        let prev_dwell = prev
            .and_then(|p| {
                p.zones
                    .get(zi)
                    .filter(|z| z.zone_id == zd.id)
                    .or_else(|| p.zones.iter().find(|z| z.zone_id == zd.id))
            })
            .map(|z| z.dwell_person_min)
            .unwrap_or(0.0);
        let dwell_person_min = prev_dwell + count as f32 * dt_min;

        let net_flow_ratio = if count > 0 {
            ((inflow - outflow) / count as f32).clamp(-0.35, 0.45)
        } else {
            0.0
        };
        let forecast_10min = (ppm2 * (1.0 + net_flow_ratio)).clamp(0.0, 7.5);

        zones_metrics.push(ZoneMetricsDto {
            zone_id: zd.id.clone(),
            count,
            ppm2: (ppm2 * 100.0).round() / 100.0,
            level: level.to_string(),
            inflow: (inflow * 6.0).round(),
            outflow: (outflow * 6.0).round(),
            dwell_person_min: (dwell_person_min * 10.0).round() / 10.0,
            forecast_10min: (forecast_10min * 100.0).round() / 100.0,
        });

        if ppm2 >= WARN_DENSITY_PPM2 {
            let (kind, severity, msg, action) = if ppm2 >= CRITICAL_DENSITY_PPM2 {
                (
                    "crush_risk",
                    "critical",
                    format!(
                        "Critical crush density ({:.1} ppl/m²) in {}.",
                        ppm2, zd.name
                    ),
                    "Activate diversion ad spots, open overflow barriers & deploy medics."
                        .to_string(),
                )
            } else if ppm2 >= HIGH_DENSITY_PPM2 {
                (
                    "bottleneck",
                    "high",
                    format!("High crowd density ({:.1} ppl/m²) in {}.", ppm2, zd.name),
                    "Throttle inflow with redirect stewards and promote alternate zones."
                        .to_string(),
                )
            } else {
                (
                    "bottleneck",
                    "medium",
                    format!(
                        "Elevated crowd buildup ({:.1} ppl/m²) in {}.",
                        ppm2, zd.name
                    ),
                    "Monitor inflow rate and prepare queue metering.".to_string(),
                )
            };

            alerts.push(AlertItemDto {
                id: format!("alert-zone-{}-{}", zd.id, t as i64),
                kind: kind.to_string(),
                zone_id: Some(zd.id.clone()),
                corridor_id: None,
                cells: None,
                severity: severity.to_string(),
                message: msg,
                action,
                t,
                forecast_min: Some(10.0),
                focus: Some([cx, cy]),
            });
        }
    }

    if let Some((hc, hr, hd)) = best_hotspot {
        let already_covered = alerts.iter().any(|a| {
            a.focus
                .map(|[fx, fy]| (fx - hc as f32).hypot(fy - hr as f32) < 12.0)
                .unwrap_or(false)
        });
        if !already_covered {
            let is_crit = hd >= CRITICAL_DENSITY_PPM2;
            alerts.push(AlertItemDto {
                id: format!("alert-hotspot-{}-{}-{}", hc, hr, t as i64),
                kind: if is_crit {
                    "crush_risk".to_string()
                } else {
                    "corridor_blocked".to_string()
                },
                zone_id: None,
                corridor_id: Some("corridor-choke".to_string()),
                cells: Some(vec![[hc as f32, hr as f32]]),
                severity: if is_crit {
                    "critical".to_string()
                } else {
                    "high".to_string()
                },
                message: format!(
                    "{} corridor choke ({:.1} ppl/m²) at ({}m, {}m).",
                    if is_crit { "Critical" } else { "High-density" },
                    hd,
                    (hc as f32 * venue.cell_m).round() as i32,
                    (hr as f32 * venue.cell_m).round() as i32
                ),
                action: "Widen fence corridor, add a Redirect guard, or activate a Sponsor Ad Spot."
                    .to_string(),
                t,
                forecast_min: Some(5.0),
                focus: Some([hc as f32, hr as f32]),
            });
        }
    }

    // Sort alerts by severity descending
    alerts.sort_by_key(|a| match a.severity.as_str() {
        "critical" => 0,
        "high" => 1,
        "medium" => 2,
        _ => 3,
    });

    LiveSnapshot {
        t,
        width: venue.width,
        height: venue.height,
        density,
        peak_ppm2: (peak_ppm2 * 100.0).round() / 100.0,
        total_attendance,
        zones: zones_metrics,
        alerts,
    }
}

// ─── Crowd-Avoiding A* Emergency Router ──────────────────────────────────────

#[derive(Copy, Clone, PartialEq)]
struct AStarNode {
    f_score: f32,
    idx: usize,
}

impl Eq for AStarNode {}

impl Ord for AStarNode {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .f_score
            .partial_cmp(&self.f_score)
            .unwrap_or(Ordering::Equal)
    }
}

impl PartialOrd for AStarNode {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

struct ComputedPath {
    path: Vec<[f32; 2]>,
    length_m: f32,
    eta_s: f32,
    max_ppm2: f32,
    valid: bool,
    invalid_reason: Option<String>,
}

fn compute_crowd_avoiding_path(
    eng: &SimEngine,
    density: &[f32],
    start: (usize, usize),
    goal: (usize, usize),
) -> ComputedPath {
    let g = &eng.nav_grid;
    let w = g.cols;
    let h = g.rows;
    let n = w * h;
    let cell_m = g.cell_size;

    let start_idx = start.1 * w + start.0;
    let goal_idx = goal.1 * w + goal.0;

    if g.blocked[goal_idx] {
        return ComputedPath {
            path: vec![],
            length_m: 0.0,
            eta_s: 0.0,
            max_ppm2: 0.0,
            valid: false,
            invalid_reason: Some("Incident location is on a non-walkable cell.".to_string()),
        };
    }

    if density[goal_idx] >= CRITICAL_DENSITY_PPM2 {
        return ComputedPath {
            path: vec![],
            length_m: 0.0,
            eta_s: 0.0,
            max_ppm2: density[goal_idx],
            valid: false,
            invalid_reason: Some(format!(
                "Incident location is inside critical crush density ({:.1} ppl/m² ≥ 5.0 ppl/m²).",
                density[goal_idx]
            )),
        };
    }

    if start_idx == goal_idx {
        return ComputedPath {
            path: vec![
                [start.0 as f32, start.1 as f32],
                [goal.0 as f32, goal.1 as f32],
            ],
            length_m: 0.0,
            eta_s: 1.0,
            max_ppm2: density[start_idx],
            valid: true,
            invalid_reason: None,
        };
    }

    let mut g_score = vec![f32::INFINITY; n];
    let mut came_from = vec![usize::MAX; n];
    let mut open = BinaryHeap::new();

    g_score[start_idx] = 0.0;
    let h0 = ((goal.0 as f32 - start.0 as f32).hypot(goal.1 as f32 - start.1 as f32)) * cell_m;
    open.push(AStarNode {
        f_score: h0,
        idx: start_idx,
    });

    const DIRS: [(isize, isize, f32); 8] = [
        (1, 0, 1.0),
        (-1, 0, 1.0),
        (0, 1, 1.0),
        (0, -1, 1.0),
        (1, 1, std::f32::consts::SQRT_2),
        (1, -1, std::f32::consts::SQRT_2),
        (-1, 1, std::f32::consts::SQRT_2),
        (-1, -1, std::f32::consts::SQRT_2),
    ];

    let mut found = false;
    while let Some(AStarNode { idx, .. }) = open.pop() {
        if idx == goal_idx {
            found = true;
            break;
        }
        let cx = idx % w;
        let cy = idx / w;
        let cur_g = g_score[idx];

        for &(dc, dr, step_len) in &DIRS {
            let nx = cx as isize + dc;
            let ny = cy as isize + dr;
            if nx < 0 || nx >= w as isize || ny < 0 || ny >= h as isize {
                continue;
            }
            let nux = nx as usize;
            let nuy = ny as usize;
            let nidx = nuy * w + nux;

            if g.blocked[nidx] {
                continue;
            }
            // Prevent diagonal corner-cutting through walls/fences
            if dc != 0 && dr != 0 {
                if g.blocked[cy * w + nux] || g.blocked[nuy * w + cx] {
                    continue;
                }
            }
            let d = density[nidx];
            if d >= CRITICAL_DENSITY_PPM2 {
                continue;
            }

            let crowd_mult = if d >= HIGH_DENSITY_PPM2 {
                6.5
            } else if d >= WARN_DENSITY_PPM2 {
                2.6
            } else {
                1.0 + d * 0.45
            };
            let road_mult = if g.is_road[nidx] { 0.8 } else { 1.0 };
            let step_cost = step_len * cell_m * crowd_mult * road_mult;
            let tentative_g = cur_g + step_cost;

            if tentative_g < g_score[nidx] {
                came_from[nidx] = idx;
                g_score[nidx] = tentative_g;
                let h_est =
                    ((goal.0 as f32 - nux as f32).hypot(goal.1 as f32 - nuy as f32)) * cell_m;
                open.push(AStarNode {
                    f_score: tentative_g + h_est,
                    idx: nidx,
                });
            }
        }
    }

    if !found {
        return ComputedPath {
            path: vec![],
            length_m: 0.0,
            eta_s: 0.0,
            max_ppm2: CRITICAL_DENSITY_PPM2,
            valid: false,
            invalid_reason: Some(
                "No passable crowd-avoiding corridor exists (blocked by barriers or ≥ 5.0 ppl/m²)."
                    .to_string(),
            ),
        };
    }

    let mut rev_path = Vec::new();
    let mut cur = goal_idx;
    while cur != usize::MAX {
        rev_path.push([((cur % w) as f32), ((cur / w) as f32)]);
        if cur == start_idx {
            break;
        }
        cur = came_from[cur];
    }
    rev_path.reverse();

    let mut length_m = 0.0f32;
    let mut eta_s = 0.0f32;
    let mut max_ppm2 = 0.0f32;

    for i in 0..rev_path.len() {
        let px = rev_path[i][0] as usize;
        let py = rev_path[i][1] as usize;
        let d = density[py * w + px];
        if d > max_ppm2 {
            max_ppm2 = d;
        }
        if i > 0 {
            let seg_m = (rev_path[i][0] - rev_path[i - 1][0])
                .hypot(rev_path[i][1] - rev_path[i - 1][1])
                * cell_m;
            length_m += seg_m;
            // Emergency responder speed slows down in denser crowds (3.4 m/s open -> 1.1 m/s dense)
            let speed_mps = (3.4 - d * 0.55).clamp(1.1, 3.4);
            eta_s += seg_m / speed_mps;
        }
    }

    ComputedPath {
        path: rev_path,
        length_m: (length_m * 10.0).round() / 10.0,
        eta_s: (eta_s * 10.0).round() / 10.0,
        max_ppm2: (max_ppm2 * 100.0).round() / 100.0,
        valid: true,
        invalid_reason: None,
    }
}

fn solve_emergency_routes(
    eng: &SimEngine,
    version: u64,
    density: &[f32],
    x: f32,
    y: f32,
    t: f64,
    preferred_entry_id: Option<&str>,
) -> RouteResponseDto {
    let venue = build_venue(eng, version);
    let gx = (x.round() as isize).clamp(0, venue.width as isize - 1) as usize;
    let gy = (y.round() as isize).clamp(0, venue.height as isize - 1) as usize;

    let mut results: Vec<(EmergencyEntryDto, ComputedPath)> = venue
        .emergency
        .entries
        .iter()
        .map(|entry| {
            let sx = (entry.x.round() as isize).clamp(0, venue.width as isize - 1) as usize;
            let sy = (entry.y.round() as isize).clamp(0, venue.height as isize - 1) as usize;
            let res = compute_crowd_avoiding_path(eng, density, (sx, sy), (gx, gy));
            (entry.clone(), res)
        })
        .collect();

    // Sort: preferred entry first if requested, otherwise valid routes by fastest ETA
    results.sort_by(|a, b| {
        if let Some(pref) = preferred_entry_id {
            let a_pref = a.0.id == pref;
            let b_pref = b.0.id == pref;
            if a_pref != b_pref {
                return if a_pref { Ordering::Less } else { Ordering::Greater };
            }
        }
        match (a.1.valid, b.1.valid) {
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
            (true, true) => a.1.eta_s.partial_cmp(&b.1.eta_s).unwrap_or(Ordering::Equal),
            (false, false) => Ordering::Equal,
        }
    });

    if results.is_empty() {
        return RouteResponseDto {
            incident: IncidentPointDto { x, y },
            t,
            entry_id: "entry_none".to_string(),
            entry_name: "No Emergency Entry".to_string(),
            path: vec![],
            length_m: 0.0,
            eta_s: 0.0,
            max_ppm2_on_path: 0.0,
            valid: false,
            invalid_reason: Some("Venue has no declared emergency entry points.".to_string()),
            alternatives: vec![],
        };
    }

    let (primary_entry, primary_path) = results.remove(0);
    let alternatives: Vec<RouteAlternativeDto> = results
        .into_iter()
        .enumerate()
        .map(|(i, (entry, res))| RouteAlternativeDto {
            id: format!("alt-{}", i + 1),
            label: format!("Via {}", entry.name),
            entry_id: entry.id,
            entry_name: entry.name,
            path: res.path,
            length_m: res.length_m,
            eta_s: res.eta_s,
            max_ppm2_on_path: res.max_ppm2,
            valid: res.valid,
            invalid_reason: res.invalid_reason,
        })
        .collect();

    RouteResponseDto {
        incident: IncidentPointDto { x, y },
        t,
        entry_id: primary_entry.id,
        entry_name: primary_entry.name,
        path: primary_path.path,
        length_m: primary_path.length_m,
        eta_s: primary_path.eta_s,
        max_ppm2_on_path: primary_path.max_ppm2,
        valid: primary_path.valid,
        invalid_reason: primary_path.invalid_reason,
        alternatives,
    }
}

// ─── HTTP Handlers ───────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct TimeQuery {
    pub t: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct RouteQuery {
    pub from: Option<String>,
    pub to: Option<String>,
    pub t: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct IncidentBody {
    pub x: f32,
    pub y: f32,
    pub t: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct AdsQuery {
    pub from: Option<f64>,
    pub to: Option<f64>,
}

/// Ensure at least one snapshot exists in history (for paused t=0 state) and get nearest.
fn get_or_capture_snapshot(state: &AppState, requested_t: Option<f64>) -> LiveSnapshot {
    let session = state.active_session();
    let version = session.venue_version();
    {
        let hist = session.live_history.lock().unwrap();
        if let Some(snap) = hist.nearest(requested_t) {
            return snap.clone();
        }
    }
    let eng = session.engine.lock().unwrap();
    let mut hist = session.live_history.lock().unwrap();
    let cv = hist.venue_cached(&eng, version);
    capture_snapshot_cached(&eng, &cv, None)
}

pub async fn get_venue(State(state): State<AppState>) -> Json<VenueDto> {
    let session = state.active_session();
    let version = session.venue_version();
    {
        let hist = session.live_history.lock().unwrap();
        if let Some(cv) = &hist.cached_venue {
            if cv.version == version {
                return Json(cv.venue.clone());
            }
        }
    }
    let eng = session.engine.lock().unwrap();
    let mut hist = session.live_history.lock().unwrap();
    let cv = hist.venue_cached(&eng, version);
    Json(cv.venue.clone())
}

pub async fn get_timeline(State(state): State<AppState>) -> Json<Vec<f64>> {
    let session = state.active_session();
    let hist = session.live_history.lock().unwrap();
    if hist.frames.is_empty() {
        return Json(vec![0.0]);
    }
    let ts: Vec<f64> = hist.frames.iter().map(|f| f.t).collect();
    Json(ts)
}

pub async fn get_timeline_summary(State(state): State<AppState>) -> Json<Vec<TimelineSparkPointDto>> {
    let session = state.active_session();
    let hist = session.live_history.lock().unwrap();
    if hist.frames.is_empty() {
        drop(hist);
        let version = session.venue_version();
        let eng = session.engine.lock().unwrap();
        let snap = capture_snapshot(&eng, version, None);
        return Json(vec![TimelineSparkPointDto {
            t: snap.t,
            peak_ppm2: snap.peak_ppm2,
            total_attendance: snap.total_attendance,
            alert_count: snap.alerts.len(),
        }]);
    }
    let summary = hist
        .frames
        .iter()
        .map(|f| TimelineSparkPointDto {
            t: f.t,
            peak_ppm2: f.peak_ppm2,
            total_attendance: f.total_attendance,
            alert_count: f.alerts.len(),
        })
        .collect();
    Json(summary)
}

pub async fn get_density(
    State(state): State<AppState>,
    Query(q): Query<TimeQuery>,
) -> Json<DensityResponseDto> {
    let snap = get_or_capture_snapshot(&state, q.t);
    // Echo requested timestamp when provided so dashboard decoder never flags minor live-head drift
    let response_t = q.t.unwrap_or(snap.t);
    Json(DensityResponseDto {
        t: response_t,
        width: snap.width,
        height: snap.height,
        units: "ppm2",
        data: snap.density,
    })
}

/// Crowd forecast: runs parallel off-thread peak-evening rollouts of both Normal mode
/// and Exploration mode on the current layout and returns their per-cell median density.
pub async fn get_density_predict_median(
    State(state): State<AppState>,
) -> Json<DensityResponseDto> {
    let session = state.active_session();
    let (base_layout, base_t) = {
        let eng = session.engine.lock().unwrap();
        (eng.layout.clone(), eng.sim_time_sec)
    };

    let result = tokio::task::spawn_blocking(move || {
        let target_crowd = base_layout.config.target_crowd_size.clamp(1200, 1800);

        let mut normal_layout = base_layout.clone();
        normal_layout.config.exploration_mode = false;
        normal_layout.config.target_crowd_size = target_crowd;

        let mut explore_layout = base_layout;
        explore_layout.config.exploration_mode = true;
        explore_layout.config.target_crowd_size = target_crowd;

        let dt = 0.35f32;
        let steps = 440usize; // ~154s simulated time so crowds fill stages, corridors & attractions
        let peak_start_sec = 2160.0f32; // 21:00 evening peak ramp (high arrival curve & attendance)

        let ((dens_n, w_n, h_n), (dens_e, _, _)) = std::thread::scope(|s| {
            let h_normal = s.spawn(|| {
                let mut eng = SimEngine::with_seed(normal_layout, 1337);
                eng.sim_time_sec = peak_start_sec;
                for _ in 0..steps {
                    eng.step(dt);
                }
                let (dens, _, _) = build_density_grid(&eng);
                (dens, eng.nav_grid.cols, eng.nav_grid.rows)
            });

            let h_explore = s.spawn(|| {
                let mut eng = SimEngine::with_seed(explore_layout, 1337);
                eng.sim_time_sec = peak_start_sec;
                for _ in 0..steps {
                    eng.step(dt);
                }
                let (dens, _, _) = build_density_grid(&eng);
                (dens, eng.nav_grid.cols, eng.nav_grid.rows)
            });

            (h_normal.join().unwrap(), h_explore.join().unwrap())
        });

        let len = dens_n.len().min(dens_e.len());
        let mut median = Vec::with_capacity(len);
        for i in 0..len {
            median.push((dens_n[i] + dens_e[i]) * 0.5);
        }
        DensityResponseDto {
            t: base_t as f64,
            width: w_n,
            height: h_n,
            units: "ppm2",
            data: median,
        }
    })
    .await;

    match result {
        Ok(dto) => Json(dto),
        Err(_) => {
            let snap = get_or_capture_snapshot(&state, None);
            Json(DensityResponseDto {
                t: snap.t,
                width: snap.width,
                height: snap.height,
                units: "ppm2",
                data: snap.density,
            })
        }
    }
}

pub async fn get_zones(
    State(state): State<AppState>,
    Query(q): Query<TimeQuery>,
) -> Json<Vec<ZoneMetricsDto>> {
    let snap = get_or_capture_snapshot(&state, q.t);
    Json(snap.zones)
}

pub async fn get_alerts(
    State(state): State<AppState>,
    Query(q): Query<TimeQuery>,
) -> Json<Vec<AlertItemDto>> {
    let snap = get_or_capture_snapshot(&state, q.t);
    Json(snap.alerts)
}

pub async fn post_incident(
    State(state): State<AppState>,
    Json(body): Json<IncidentBody>,
) -> Json<RouteResponseDto> {
    let snap = get_or_capture_snapshot(&state, body.t);
    let session = state.active_session();
    let version = session.venue_version();
    let eng = session.engine.lock().unwrap();
    let response_t = body.t.unwrap_or(snap.t);
    let route = solve_emergency_routes(
        &eng,
        version,
        &snap.density,
        body.x,
        body.y,
        response_t,
        None,
    );
    Json(route)
}

pub async fn get_route(
    State(state): State<AppState>,
    Query(q): Query<RouteQuery>,
) -> Result<Json<RouteResponseDto>, (StatusCode, String)> {
    let to_str = q
        .to
        .as_deref()
        .ok_or((StatusCode::BAD_REQUEST, "Missing `to=x,y` query parameter.".to_string()))?;
    let parts: Vec<&str> = to_str.split(',').collect();
    if parts.len() != 2 {
        return Err((
            StatusCode::BAD_REQUEST,
            "Invalid `to` format; expected `x,y`.".to_string(),
        ));
    }
    let x: f32 = parts[0]
        .trim()
        .parse()
        .map_err(|_| (StatusCode::BAD_REQUEST, "Invalid x coordinate.".to_string()))?;
    let y: f32 = parts[1]
        .trim()
        .parse()
        .map_err(|_| (StatusCode::BAD_REQUEST, "Invalid y coordinate.".to_string()))?;

    let snap = get_or_capture_snapshot(&state, q.t);
    let session = state.active_session();
    let version = session.venue_version();
    let eng = session.engine.lock().unwrap();
    let response_t = q.t.unwrap_or(snap.t);
    let route = solve_emergency_routes(
        &eng,
        version,
        &snap.density,
        x,
        y,
        response_t,
        q.from.as_deref(),
    );
    Ok(Json(route))
}

pub async fn get_ads(
    State(state): State<AppState>,
    Query(q): Query<AdsQuery>,
) -> Json<Vec<AdZoneMetricsDto>> {
    let session = state.active_session();
    let version = session.venue_version();
    let venue = {
        let hist = session.live_history.lock().unwrap();
        if let Some(cv) = &hist.cached_venue {
            if cv.version == version {
                Some(cv.venue.clone())
            } else {
                None
            }
        } else {
            None
        }
    }
    .unwrap_or_else(|| {
        let eng = session.engine.lock().unwrap();
        let mut hist = session.live_history.lock().unwrap();
        hist.venue_cached(&eng, version).venue.clone()
    });

    let snapshots: Vec<LiveSnapshot> = {
        let hist = session.live_history.lock().unwrap();
        let from_t = q.from.unwrap_or(0.0);
        let to_t = q.to.unwrap_or(f64::INFINITY);
        let filtered: Vec<LiveSnapshot> = hist
            .frames
            .iter()
            .filter(|f| f.t >= from_t && f.t <= to_t)
            .cloned()
            .collect();
        if !filtered.is_empty() {
            filtered
        } else if !hist.frames.is_empty() {
            // If requested preset window (e.g. 21:15–22:15) is outside short live sim duration,
            // fall back to all recorded live frames so Business Ads always reflects real sim data.
            hist.frames.iter().cloned().collect()
        } else {
            drop(hist);
            let eng = session.engine.lock().unwrap();
            vec![capture_snapshot(&eng, version, None)]
        }
    };

    let mut pm_by_zone: HashMap<&str, f32> = HashMap::new();
    let mut sum_ppm2_by_zone: HashMap<&str, f32> = HashMap::new();
    let mut peak_ppm2_by_zone: HashMap<&str, f32> = HashMap::new();
    let mut samples_by_zone: HashMap<&str, usize> = HashMap::new();

    for (i, snap) in snapshots.iter().enumerate() {
        let dt_sec = if i + 1 < snapshots.len() {
            (snapshots[i + 1].t - snap.t).max(1.0) as f32
        } else {
            SAMPLE_INTERVAL_SEC
        };
        let dt_min = dt_sec / 60.0;
        for zm in &snap.zones {
            *pm_by_zone.entry(zm.zone_id.as_str()).or_insert(0.0) += zm.count as f32 * dt_min;
            *sum_ppm2_by_zone.entry(zm.zone_id.as_str()).or_insert(0.0) += zm.ppm2;
            let pk = peak_ppm2_by_zone.entry(zm.zone_id.as_str()).or_insert(0.0);
            if zm.ppm2 > *pk {
                *pk = zm.ppm2;
            }
            *samples_by_zone.entry(zm.zone_id.as_str()).or_insert(0) += 1;
        }
    }

    let total_pm: f32 = pm_by_zone.values().sum();
    let zone_count = venue.zones.len().max(1) as f32;
    let avg_pm = (total_pm / zone_count).max(1.0);

    let mut out = Vec::with_capacity(venue.zones.len());
    for zd in &venue.zones {
        let raw_pm = *pm_by_zone.get(zd.id.as_str()).unwrap_or(&0.0);
        let samples = (*samples_by_zone.get(zd.id.as_str()).unwrap_or(&1)).max(1) as f32;
        let avg_ppm2 = *sum_ppm2_by_zone.get(zd.id.as_str()).unwrap_or(&0.0) / samples;
        let peak_ppm2 = *peak_ppm2_by_zone.get(zd.id.as_str()).unwrap_or(&0.0);
        let share = if total_pm > 0.001 {
            raw_pm / total_pm
        } else {
            1.0 / zone_count
        };

        let cat_mult = match zd.category.as_str() {
            "vip" => 1.35,
            "stage" => 1.25,
            "bar" | "food" => 1.15,
            "plaza" => 1.10,
            "gate" => 1.00,
            _ => 0.95,
        };
        let rel = if total_pm > 0.001 {
            (raw_pm / avg_pm).clamp(0.45, 3.0)
        } else {
            1.0
        };
        let price_index = ((rel * cat_mult) * 100.0).round() / 100.0;
        let price_eur = ((price_index * 2200.0) + (raw_pm * 12.5)).round();

        out.push(AdZoneMetricsDto {
            zone_id: zd.id.clone(),
            zone_name: zd.name.clone(),
            category: zd.category.clone(),
            person_minutes: (raw_pm * 10.0).round() / 10.0,
            share: (share * 10000.0).round() / 10000.0,
            price_index,
            price_eur,
            avg_ppm2: (avg_ppm2 * 100.0).round() / 100.0,
            peak_ppm2: (peak_ppm2 * 100.0).round() / 100.0,
        });
    }

    Json(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::FestivalLayout;

    #[test]
    fn live_venue_and_snapshot_match_contracts() {
        let layout = FestivalLayout::bottleneck_demo();
        let mut eng = SimEngine::with_seed(layout, 42);
        for _ in 0..150 {
            eng.step(1.0 / 30.0);
        }
        let venue = build_venue(&eng, 3);
        assert_eq!(venue.version, 3);
        assert_eq!(venue.walkable_mask.len(), venue.width * venue.height);
        assert!(!venue.zones.is_empty());
        assert!(!venue.emergency.entries.is_empty());

        let snap = capture_snapshot(&eng, 3, None);
        assert_eq!(snap.density.len(), venue.width * venue.height);
        assert_eq!(snap.zones.len(), venue.zones.len());
    }

    #[test]
    fn emergency_router_finds_valid_crowd_avoiding_path() {
        let layout = FestivalLayout::bottleneck_demo();
        let eng = SimEngine::with_seed(layout, 7);
        let venue = build_venue(&eng, 1);
        let density = vec![0.2f32; venue.width * venue.height];
        let route = solve_emergency_routes(&eng, 1, &density, 85.0, 40.0, 10.0, None);
        assert!(route.valid, "expected valid route, got {:?}", route.invalid_reason);
        assert!(route.path.len() >= 2);
        assert!(route.length_m > 0.0);
        assert!(route.eta_s > 0.0);
        // Every waypoint must be walkable
        for pt in &route.path {
            let cx = pt[0].round() as usize;
            let cy = pt[1].round() as usize;
            assert_eq!(venue.walkable_mask[cy * venue.width + cx], 1);
        }
    }
}


use std::collections::VecDeque;

use crate::model::{FenceKind, FestivalLayout, GateKind, StageShape, Vec2};

const OBS_TILE_M: f32 = 8.0;
const OBS_TILE_PAD_M: f32 = 2.6;

#[derive(Debug, Clone, Copy)]
pub struct OrientedBox {
    pub cx: f32,
    pub cy: f32,
    pub half_w: f32,
    pub half_h: f32,
    pub cos_r: f32,
    pub sin_r: f32,
    /// Per-quadrant corner radii: [TL(-x,+y), TR(+x,+y), BR(+x,-y), BL(-x,-y)]
    pub corner_radii: [f32; 4],
}

impl OrientedBox {
    #[inline]
    pub fn corner_radius_at(&self, lx: f32, ly: f32) -> f32 {
        let idx = match (lx >= 0.0, ly >= 0.0) {
            (false, true) => 0,  // TL
            (true, true) => 1,   // TR
            (true, false) => 2,  // BR
            (false, false) => 3, // BL
        };
        self.corner_radii[idx]
    }
}

#[derive(Debug, Clone)]
pub enum StageObstacle {
    RoundedBox(OrientedBox),
    Polygon {
        pts: Vec<Vec2>,
        min_x: f32,
        max_x: f32,
        min_y: f32,
        max_y: f32,
    },
}

impl StageObstacle {
    /// Build exact obstacle geometry matching the frontend's `traceStagePath` for all stage shapes.
    pub fn from_stage(s: &crate::model::Stage) -> Self {
        let cx = s.x + s.width * 0.5;
        let cy = s.y + s.height * 0.5;
        let half_w = s.width * 0.5;
        let half_h = s.height * 0.5;
        let cos_r = s.rotation.cos();
        let sin_r = s.rotation.sin();
        let to_world =
            |lx: f32, ly: f32| Vec2::new(cx + lx * cos_r - ly * sin_r, cy + lx * sin_r + ly * cos_r);

        if s.custom_points.len() >= 3 {
            let pts: Vec<Vec2> = s.custom_points.iter().map(|p| to_world(p.x, p.y)).collect();
            return Self::from_polygon(pts);
        }

        match s.shape {
            StageShape::Octagon => {
                let c = s.width.min(s.height) * 0.28;
                let local = [
                    (-half_w + c, half_h),
                    (half_w - c, half_h),
                    (half_w, half_h - c),
                    (half_w, -half_h + c),
                    (half_w - c, -half_h),
                    (-half_w + c, -half_h),
                    (-half_w, -half_h + c),
                    (-half_w, half_h - c),
                ];
                let pts = local.iter().map(|&(lx, ly)| to_world(lx, ly)).collect();
                Self::from_polygon(pts)
            }
            StageShape::Arc => {
                // Exact match for frontend's Amphitheater Arch quadratic Bezier curve
                let arch = (s.width * 0.45).min(s.height * 0.45);
                let mut pts = Vec::with_capacity(16);
                pts.push(to_world(half_w, half_h));
                pts.push(to_world(-half_w + arch, half_h));
                // Quadratic Bezier: P0=(-half_w+arch, half_h), P1=(-half_w - arch*0.55, 0), P2=(-half_w+arch, -half_h)
                let p0x = -half_w + arch;
                let p0y = half_h;
                let p1x = -half_w - arch * 0.55;
                let p1y = 0.0;
                let p2x = -half_w + arch;
                let p2y = -half_h;
                let segs = 12;
                for i in 1..=segs {
                    let t = i as f32 / segs as f32;
                    let mt = 1.0 - t;
                    let lx = mt * mt * p0x + 2.0 * mt * t * p1x + t * t * p2x;
                    let ly = mt * mt * p0y + 2.0 * mt * t * p1y + t * t * p2y;
                    pts.push(to_world(lx, ly));
                }
                pts.push(to_world(half_w, -half_h));
                Self::from_polygon(pts)
            }
            StageShape::Rect | StageShape::Rounded => {
                let max_r = half_w.min(half_h);
                let base_r = s.corner_radius.max(0.0);
                let corner_radii = [
                    s.corner_radii.first().copied().unwrap_or(base_r).clamp(0.0, max_r),
                    s.corner_radii.get(1).copied().unwrap_or(base_r).clamp(0.0, max_r),
                    s.corner_radii.get(2).copied().unwrap_or(base_r).clamp(0.0, max_r),
                    s.corner_radii.get(3).copied().unwrap_or(base_r).clamp(0.0, max_r),
                ];
                StageObstacle::RoundedBox(OrientedBox {
                    cx,
                    cy,
                    half_w,
                    half_h,
                    cos_r,
                    sin_r,
                    corner_radii,
                })
            }
        }
    }

    fn from_polygon(pts: Vec<Vec2>) -> Self {
        let mut min_x = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_y = f32::NEG_INFINITY;
        for p in &pts {
            min_x = min_x.min(p.x);
            max_x = max_x.max(p.x);
            min_y = min_y.min(p.y);
            max_y = max_y.max(p.y);
        }
        StageObstacle::Polygon {
            pts,
            min_x,
            max_x,
            min_y,
            max_y,
        }
    }

    /// Returns true if world point `(wx, wy)` is inside the stage OR within `pad` meters of its surface.
    pub fn contains_world_padded(&self, wx: f32, wy: f32, pad: f32) -> bool {
        match self {
            StageObstacle::RoundedBox(obb) => {
                let dx = wx - obb.cx;
                let dy = wy - obb.cy;
                let lx = dx * obb.cos_r + dy * obb.sin_r;
                let ly = -dx * obb.sin_r + dy * obb.cos_r;
                let r = obb.corner_radius_at(lx, ly);
                let iw = (obb.half_w - r).max(0.0);
                let ih = (obb.half_h - r).max(0.0);
                let ex = (lx.abs() - iw).max(0.0);
                let ey = (ly.abs() - ih).max(0.0);
                let rad = r + pad;
                ex * ex + ey * ey <= rad * rad
            }
            StageObstacle::Polygon {
                pts,
                min_x,
                max_x,
                min_y,
                max_y,
            } => {
                if wx < *min_x - pad || wx > *max_x + pad || wy < *min_y - pad || wy > *max_y + pad {
                    return false;
                }
                if point_in_polygon(wx, wy, pts) {
                    return true;
                }
                if pad <= 0.0 {
                    return false;
                }
                let p = Vec2::new(wx, wy);
                for i in 0..pts.len() {
                    if dist_to_seg(p, pts[i], pts[(i + 1) % pts.len()]) <= pad {
                        return true;
                    }
                }
                false
            }
        }
    }

    pub fn bounds(&self) -> (f32, f32, f32, f32) {
        match self {
            StageObstacle::RoundedBox(obb) => {
                let r = (obb.half_w * obb.half_w + obb.half_h * obb.half_h).sqrt();
                (obb.cx - r, obb.cx + r, obb.cy - r, obb.cy + r)
            }
            StageObstacle::Polygon {
                min_x,
                max_x,
                min_y,
                max_y,
                ..
            } => (*min_x, *max_x, *min_y, *max_y),
        }
    }
}

#[derive(Debug, Clone, Default)]
struct ObstacleTile {
    fences: Vec<u32>,
    borders: Vec<u32>,
    stages: Vec<u16>,
}

impl ObstacleTile {
    #[inline]
    fn is_empty(&self, include_borders: bool) -> bool {
        self.fences.is_empty()
            && self.stages.is_empty()
            && (!include_borders || self.borders.is_empty())
    }
}

#[derive(Debug, Clone)]
pub struct NavGrid {
    pub origin_x: f32,
    pub origin_y: f32,
    pub world_w: f32,
    pub world_h: f32,
    pub cols: usize,
    pub rows: usize,
    pub cell_size: f32,
    inv_cell_size: f32,
    pub blocked: Vec<bool>,
    pub is_road: Vec<bool>,
    /// Approximate Euclidean distance (meters) from cell center to nearest blocked cell/wall.
    pub wall_dist: Vec<f32>,
    /// 8-connected walkable component ID (0 = blocked, 1..=K = connected component).
    pub component_id: Vec<u16>,
    pub fence_segments: Vec<(Vec2, Vec2)>,
    pub land_border_segments: Vec<(Vec2, Vec2)>,
    pub stage_boxes: Vec<StageObstacle>,
    obs_cols: usize,
    obs_rows: usize,
    inv_obs_tile: f32,
    obs_tiles: Vec<ObstacleTile>,
}

impl NavGrid {
    pub fn from_layout(layout: &FestivalLayout, cell_size: f32) -> Self {
        Self::from_layout_with_vip(layout, cell_size, false)
    }

    /// Build obstacle grid. When `allow_vip_pass` is true, VIP fences are passable (for VIP attendees).
    pub fn from_layout_with_vip(
        layout: &FestivalLayout,
        cell_size: f32,
        allow_vip_pass: bool,
    ) -> Self {
        let (origin_x, origin_y, world_w, world_h) = layout.world_bounds();
        let cols = (world_w / cell_size).ceil().max(1.0) as usize;
        let rows = (world_h / cell_size).ceil().max(1.0) as usize;
        let total = cols * rows;
        let mut blocked = vec![false; total];
        let mut is_road = vec![false; total];

        // Rasterize roads (walkways preferred over grass; never block placement or movement)
        for road in &layout.roads {
            for (ei, pair) in road.points.windows(2).enumerate() {
                let edge_w = road.edge_widths.get(ei).copied().unwrap_or(road.width);
                let half_w = (edge_w * 0.5).max(1.2);
                let half_w_sq = half_w * half_w;
                let a = pair[0];
                let b = pair[1];
                let min_x = a.x.min(b.x) - half_w;
                let max_x = a.x.max(b.x) + half_w;
                let min_y = a.y.min(b.y) - half_w;
                let max_y = a.y.max(b.y) + half_w;
                let min_c = (((min_x - origin_x) / cell_size).floor().max(0.0) as usize).min(cols - 1);
                let max_c = (((max_x - origin_x) / cell_size).ceil().max(0.0) as usize).min(cols);
                let min_r = (((min_y - origin_y) / cell_size).floor().max(0.0) as usize).min(rows - 1);
                let max_r = (((max_y - origin_y) / cell_size).ceil().max(0.0) as usize).min(rows);
                for r in min_r..max_r {
                    let wy = origin_y + (r as f32 + 0.5) * cell_size;
                    for c in min_c..max_c {
                        let wx = origin_x + (c as f32 + 0.5) * cell_size;
                        if dist_to_seg_sq(Vec2::new(wx, wy), a, b) <= half_w_sq {
                            is_road[r * cols + c] = true;
                        }
                    }
                }
            }
        }

        // Rasterize stage footprints with 0.55m clearance inflation
        let stage_clearance_pad = 0.55f32;
        let mut stage_boxes = Vec::with_capacity(layout.stages.len());
        for s in &layout.stages {
            let obs = StageObstacle::from_stage(s);
            let (b_min_x, b_max_x, b_min_y, b_max_y) = obs.bounds();
            let min_c = (((b_min_x - stage_clearance_pad - origin_x) / cell_size).floor().max(0.0) as usize)
                .min(cols - 1);
            let max_c =
                (((b_max_x + stage_clearance_pad - origin_x) / cell_size).ceil().max(0.0) as usize).min(cols);
            let min_r = (((b_min_y - stage_clearance_pad - origin_y) / cell_size).floor().max(0.0) as usize)
                .min(rows - 1);
            let max_r_idx =
                (((b_max_y + stage_clearance_pad - origin_y) / cell_size).ceil().max(0.0) as usize).min(rows);
            for r in min_r..max_r_idx {
                let wy = origin_y + (r as f32 + 0.5) * cell_size;
                for c in min_c..max_c {
                    let wx = origin_x + (c as f32 + 0.5) * cell_size;
                    if obs.contains_world_padded(wx, wy, stage_clearance_pad) {
                        blocked[r * cols + c] = true;
                    }
                }
            }
            stage_boxes.push(obs);
        }

        // Rasterize fences as solid lines; Queue / VIP Queue edges act as passable filtering gates!
        let mut fence_segments = Vec::new();
        for fence in &layout.fences {
            match fence.kind {
                FenceKind::Queue => continue,
                FenceKind::VipQueue => {
                    if allow_vip_pass {
                        continue;
                    }
                    for pair in fence.points.windows(2) {
                        let a = pair[0];
                        let b = pair[1];
                        fence_segments.push((a, b));
                        rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, b);
                    }
                }
                FenceKind::Fence => {
                    if fence.vip && allow_vip_pass {
                        continue;
                    }
                    for pair in fence.points.windows(2) {
                        let a = pair[0];
                        let b = pair[1];
                        fence_segments.push((a, b));
                        rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, b);
                    }
                }
            }
        }

        // Carve open interior of passable Queue / VIP Queue edges
        for fence in &layout.fences {
            let passable = match fence.kind {
                FenceKind::Queue => true,
                FenceKind::VipQueue => allow_vip_pass,
                FenceKind::Fence => false,
            };
            if !passable {
                continue;
            }
            for pair in fence.points.windows(2) {
                let a = pair[0];
                let b = pair[1];
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                let len = (dx * dx + dy * dy).sqrt();
                if len < 0.5 {
                    continue;
                }
                let steps = (len / (cell_size * 0.4)).ceil().max(1.0) as usize;
                for s in 1..steps {
                    let t = s as f32 / steps as f32;
                    let px = a.x + dx * t;
                    let py = a.y + dy * t;
                    let c = ((px - origin_x) / cell_size).floor() as isize;
                    let r = ((py - origin_y) / cell_size).floor() as isize;
                    if c >= 0 && c < cols as isize && r >= 0 && r < rows as isize {
                        blocked[r as usize * cols + c as usize] = false;
                    }
                }
            }
        }

        // Queue / Entrance / VIP Queue fence-like gates
        for gate in &layout.gates {
            let half_w = (gate.width * 0.5).max(2.0);
            let dir_x = -gate.rotation.sin();
            let dir_y = gate.rotation.cos();
            let a = Vec2::new(gate.x - dir_x * half_w, gate.y - dir_y * half_w);
            let b = Vec2::new(gate.x + dir_x * half_w, gate.y + dir_y * half_w);

            match gate.kind {
                GateKind::VipEntrance => {
                    if !allow_vip_pass {
                        fence_segments.push((a, b));
                        rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, b);
                    } else {
                        let gap_half = (half_w * 0.45).clamp(1.6, 3.0);
                        let ga = Vec2::new(gate.x - dir_x * gap_half, gate.y - dir_y * gap_half);
                        let gb = Vec2::new(gate.x + dir_x * gap_half, gate.y + dir_y * gap_half);
                        let carve_r = gap_half + 1.2;
                        let min_c =
                            (((gate.x - carve_r - origin_x) / cell_size).floor().max(0.0) as usize).min(cols - 1);
                        let max_c =
                            (((gate.x + carve_r - origin_x) / cell_size).ceil().max(0.0) as usize).min(cols);
                        let min_r =
                            (((gate.y - carve_r - origin_y) / cell_size).floor().max(0.0) as usize).min(rows - 1);
                        let max_r =
                            (((gate.y + carve_r - origin_y) / cell_size).ceil().max(0.0) as usize).min(rows);
                        for r in min_r..max_r {
                            let wy = origin_y + (r as f32 + 0.5) * cell_size;
                            for c in min_c..max_c {
                                let wx = origin_x + (c as f32 + 0.5) * cell_size;
                                if dist_to_seg_sq(Vec2::new(wx, wy), ga, gb) <= 1.6 * 1.6 {
                                    blocked[r * cols + c] = false;
                                }
                            }
                        }
                        fence_segments.retain(|&(fa, fb)| {
                            let mid = Vec2::new((fa.x + fb.x) * 0.5, (fa.y + fb.y) * 0.5);
                            dist_to_seg(mid, ga, gb) > 1.8
                                && dist_to_seg(Vec2::new(gate.x, gate.y), fa, fb) > 1.8
                        });
                        if half_w > gap_half + 0.6 {
                            fence_segments.push((a, ga));
                            fence_segments.push((gb, b));
                            rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, ga);
                            rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, gb, b);
                        }
                    }
                }
                GateKind::Entrance | GateKind::Queue => {
                    let gap_half = (half_w * 0.62).clamp(2.4, 4.2);
                    let ga = Vec2::new(gate.x - dir_x * gap_half, gate.y - dir_y * gap_half);
                    let gb = Vec2::new(gate.x + dir_x * gap_half, gate.y + dir_y * gap_half);
                    if half_w > gap_half + 0.6 {
                        fence_segments.push((a, ga));
                        fence_segments.push((gb, b));
                        rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, ga);
                        rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, gb, b);
                    }
                }
                GateKind::Exit | GateKind::Spawn | GateKind::Parking => {}
            }
        }

        // Collect active land polygons with precomputed AABBs for fast rejection
        let land_polys: Vec<&[Vec2]> = if !layout.lands.is_empty() {
            layout
                .lands
                .iter()
                .filter(|l| l.points.len() >= 3)
                .map(|l| l.points.as_slice())
                .collect()
        } else if layout.site_boundary.len() >= 3 {
            vec![layout.site_boundary.as_slice()]
        } else {
            Vec::new()
        };

        let mut land_border_segments = Vec::new();
        if !land_polys.is_empty() {
            let poly_aabbs: Vec<(f32, f32, f32, f32)> = land_polys
                .iter()
                .map(|poly| {
                    let mut x0 = f32::INFINITY;
                    let mut x1 = f32::NEG_INFINITY;
                    let mut y0 = f32::INFINITY;
                    let mut y1 = f32::NEG_INFINITY;
                    for p in *poly {
                        x0 = x0.min(p.x);
                        x1 = x1.max(p.x);
                        y0 = y0.min(p.y);
                        y1 = y1.max(p.y);
                    }
                    (x0, x1, y0, y1)
                })
                .collect();

            for r in 0..rows {
                let wy = origin_y + (r as f32 + 0.5) * cell_size;
                for c in 0..cols {
                    let wx = origin_x + (c as f32 + 0.5) * cell_size;
                    let mut inside_any = false;
                    for (pi, poly) in land_polys.iter().enumerate() {
                        let (x0, x1, y0, y1) = poly_aabbs[pi];
                        if wx >= x0 && wx <= x1 && wy >= y0 && wy <= y1 && point_in_polygon(wx, wy, poly) {
                            inside_any = true;
                            break;
                        }
                    }
                    if !inside_any {
                        blocked[r * cols + c] = true;
                    }
                }
            }
            for poly in &land_polys {
                for i in 0..poly.len() {
                    let a = poly[i];
                    let b = poly[(i + 1) % poly.len()];
                    land_border_segments.push((a, b));
                }
            }
        }

        // Precompute 2-pass chamfer obstacle distance field (`wall_dist`) in meters
        let mut wall_dist = vec![1e6f32; total];
        for r in 0..rows {
            for c in 0..cols {
                let idx = r * cols + c;
                if blocked[idx] || c == 0 || r == 0 || c + 1 == cols || r + 1 == rows {
                    wall_dist[idx] = 0.0;
                }
            }
        }
        let d_card = cell_size;
        let d_diag = cell_size * 1.4142135;
        for r in 0..rows {
            for c in 0..cols {
                let idx = r * cols + c;
                let mut best = wall_dist[idx];
                if best == 0.0 {
                    continue;
                }
                if c > 0 {
                    best = best.min(wall_dist[idx - 1] + d_card);
                }
                if r > 0 {
                    best = best.min(wall_dist[idx - cols] + d_card);
                    if c > 0 {
                        best = best.min(wall_dist[idx - cols - 1] + d_diag);
                    }
                    if c + 1 < cols {
                        best = best.min(wall_dist[idx - cols + 1] + d_diag);
                    }
                }
                wall_dist[idx] = best;
            }
        }
        for r in (0..rows).rev() {
            for c in (0..cols).rev() {
                let idx = r * cols + c;
                let mut best = wall_dist[idx];
                if best == 0.0 {
                    continue;
                }
                if c + 1 < cols {
                    best = best.min(wall_dist[idx + 1] + d_card);
                }
                if r + 1 < rows {
                    best = best.min(wall_dist[idx + cols] + d_card);
                    if c + 1 < cols {
                        best = best.min(wall_dist[idx + cols + 1] + d_diag);
                    }
                    if c > 0 {
                        best = best.min(wall_dist[idx + cols - 1] + d_diag);
                    }
                }
                wall_dist[idx] = best;
            }
        }

        // Precompute 8-connected walkable components (matching A* / FlowField corner-cutting rules)
        let mut component_id = vec![0u16; total];
        let mut next_comp: u16 = 1;
        let mut queue: VecDeque<usize> = VecDeque::with_capacity(512);
        const COMP_OFFSETS: [(isize, isize); 8] = [
            (-1, 0),
            (1, 0),
            (0, -1),
            (0, 1),
            (-1, -1),
            (1, -1),
            (-1, 1),
            (1, 1),
        ];
        for start_idx in 0..total {
            if blocked[start_idx] || component_id[start_idx] != 0 {
                continue;
            }
            let cid = next_comp;
            next_comp = next_comp.saturating_add(1).max(1);
            component_id[start_idx] = cid;
            queue.push_back(start_idx);
            while let Some(cur) = queue.pop_front() {
                let c = cur % cols;
                let r = cur / cols;
                for &(dc, dr) in &COMP_OFFSETS {
                    let nc = c as isize + dc;
                    let nr = r as isize + dr;
                    if nc < 0 || nr < 0 || nc >= cols as isize || nr >= rows as isize {
                        continue;
                    }
                    let nc = nc as usize;
                    let nr = nr as usize;
                    let nidx = nr * cols + nc;
                    if blocked[nidx] || component_id[nidx] != 0 {
                        continue;
                    }
                    if dc != 0 && dr != 0 && (blocked[r * cols + nc] || blocked[nr * cols + c]) {
                        continue;
                    }
                    component_id[nidx] = cid;
                    queue.push_back(nidx);
                }
            }
        }

        // Precompute coarse spatial obstacle lookup grid (`OBS_TILE_M = 8m`, padded by `OBS_TILE_PAD_M = 2.6m`)
        // so `resolve_obstacles_swept` skips open-ground agents in O(1) and only checks local obstacles near walls.
        let obs_cols = (world_w / OBS_TILE_M).ceil().max(1.0) as usize;
        let obs_rows = (world_h / OBS_TILE_M).ceil().max(1.0) as usize;
        let inv_obs_tile = 1.0 / OBS_TILE_M;
        let mut obs_tiles = vec![ObstacleTile::default(); obs_cols * obs_rows];

        let tile_range = |x0: f32, x1: f32, y0: f32, y1: f32| -> (usize, usize, usize, usize) {
            let c0 = (((x0 - OBS_TILE_PAD_M - origin_x) * inv_obs_tile)
                .floor()
                .max(0.0) as usize)
                .min(obs_cols - 1);
            let c1 = (((x1 + OBS_TILE_PAD_M - origin_x) * inv_obs_tile)
                .floor()
                .max(0.0) as usize)
                .min(obs_cols - 1);
            let r0 = (((y0 - OBS_TILE_PAD_M - origin_y) * inv_obs_tile)
                .floor()
                .max(0.0) as usize)
                .min(obs_rows - 1);
            let r1 = (((y1 + OBS_TILE_PAD_M - origin_y) * inv_obs_tile)
                .floor()
                .max(0.0) as usize)
                .min(obs_rows - 1);
            (c0, c1, r0, r1)
        };

        for (fi, &(a, b)) in fence_segments.iter().enumerate() {
            let (c0, c1, r0, r1) = tile_range(a.x.min(b.x), a.x.max(b.x), a.y.min(b.y), a.y.max(b.y));
            for tr in r0..=r1 {
                for tc in c0..=c1 {
                    obs_tiles[tr * obs_cols + tc].fences.push(fi as u32);
                }
            }
        }
        for (bi, &(a, b)) in land_border_segments.iter().enumerate() {
            let (c0, c1, r0, r1) = tile_range(a.x.min(b.x), a.x.max(b.x), a.y.min(b.y), a.y.max(b.y));
            for tr in r0..=r1 {
                for tc in c0..=c1 {
                    obs_tiles[tr * obs_cols + tc].borders.push(bi as u32);
                }
            }
        }
        for (si, stage_obs) in stage_boxes.iter().enumerate() {
            let (x0, x1, y0, y1) = stage_obs.bounds();
            let (c0, c1, r0, r1) = tile_range(x0, x1, y0, y1);
            for tr in r0..=r1 {
                for tc in c0..=c1 {
                    obs_tiles[tr * obs_cols + tc].stages.push(si as u16);
                }
            }
        }

        Self {
            origin_x,
            origin_y,
            world_w,
            world_h,
            cols,
            rows,
            cell_size,
            inv_cell_size: 1.0 / cell_size,
            blocked,
            is_road,
            wall_dist,
            component_id,
            fence_segments,
            land_border_segments,
            stage_boxes,
            obs_cols,
            obs_rows,
            inv_obs_tile,
            obs_tiles,
        }
    }

    #[inline]
    pub fn is_blocked(&self, c: usize, r: usize) -> bool {
        if c >= self.cols || r >= self.rows {
            return true;
        }
        self.blocked[r * self.cols + c]
    }

    #[inline]
    pub fn is_blocked_world(&self, x: f32, y: f32) -> bool {
        let c = ((x - self.origin_x) * self.inv_cell_size).floor() as isize;
        let r = ((y - self.origin_y) * self.inv_cell_size).floor() as isize;
        if c < 0 || r < 0 || (c as usize) >= self.cols || (r as usize) >= self.rows {
            return true;
        }
        self.blocked[r as usize * self.cols + c as usize]
    }

    #[inline]
    pub fn wall_dist_cell(&self, c: usize, r: usize) -> f32 {
        if c >= self.cols || r >= self.rows {
            return 0.0;
        }
        self.wall_dist[r * self.cols + c]
    }

    #[inline]
    pub fn wall_dist_world(&self, x: f32, y: f32) -> f32 {
        let c = ((x - self.origin_x) * self.inv_cell_size).floor() as isize;
        let r = ((y - self.origin_y) * self.inv_cell_size).floor() as isize;
        if c < 0 || r < 0 || (c as usize) >= self.cols || (r as usize) >= self.rows {
            return 0.0;
        }
        self.wall_dist[r as usize * self.cols + c as usize]
    }

    /// Smooth unit gradient pointing away from nearby walls/obstacles when within `max_range` meters.
    #[inline]
    pub fn wall_clearance_gradient(&self, x: f32, y: f32, max_range: f32) -> (f32, Vec2) {
        let c = ((x - self.origin_x) * self.inv_cell_size).floor() as isize;
        let r = ((y - self.origin_y) * self.inv_cell_size).floor() as isize;
        if c <= 0 || r <= 0 || c + 1 >= self.cols as isize || r + 1 >= self.rows as isize {
            return (0.0, Vec2::new(0.0, 0.0));
        }
        let cu = c as usize;
        let ru = r as usize;
        let d = self.wall_dist[ru * self.cols + cu];
        if d <= 0.0 || d >= max_range {
            return (d, Vec2::new(0.0, 0.0));
        }
        let gx = self.wall_dist[ru * self.cols + (cu + 1)] - self.wall_dist[ru * self.cols + (cu - 1)];
        let gy = self.wall_dist[(ru + 1) * self.cols + cu] - self.wall_dist[(ru - 1) * self.cols + cu];
        (d, Vec2::new(gx, gy).normalized())
    }

    #[inline]
    pub fn component_of_cell(&self, c: usize, r: usize) -> u16 {
        if c >= self.cols || r >= self.rows {
            return 0;
        }
        self.component_id[r * self.cols + c]
    }

    #[inline]
    pub fn component_at_world(&self, x: f32, y: f32) -> u16 {
        let c = ((x - self.origin_x) * self.inv_cell_size).floor() as isize;
        let r = ((y - self.origin_y) * self.inv_cell_size).floor() as isize;
        if c < 0 || r < 0 || (c as usize) >= self.cols || (r as usize) >= self.rows {
            return 0;
        }
        self.component_id[r as usize * self.cols + c as usize]
    }

    /// Find a nearby open, walkable world position to reposition a stuck attendee.
    pub fn find_reposition_spot(
        &self,
        pos: Vec2,
        preferred_dir: Vec2,
        min_radius_cells: usize,
        max_radius_cells: usize,
    ) -> Option<Vec2> {
        let base_c = ((pos.x - self.origin_x) * self.inv_cell_size).floor() as isize;
        let base_r = ((pos.y - self.origin_y) * self.inv_cell_size).floor() as isize;
        let pref = preferred_dir.normalized();
        let has_pref = pref.length() > 0.1;

        for ring in min_radius_cells.max(1)..=max_radius_cells {
            let ri = ring as isize;
            let mut best: Option<(f32, Vec2)> = None;

            for dr in -ri..=ri {
                for dc in -ri..=ri {
                    if dc.abs() != ri && dr.abs() != ri {
                        continue;
                    }
                    let c = base_c + dc;
                    let r = base_r + dr;
                    if c < 0 || r < 0 || (c as usize) >= self.cols || (r as usize) >= self.rows {
                        continue;
                    }
                    let cu = c as usize;
                    let ru = r as usize;
                    if self.is_blocked(cu, ru) {
                        continue;
                    }

                    let mut open_neighbors = 0u8;
                    for ndr in -1isize..=1 {
                        for ndc in -1isize..=1 {
                            if ndc == 0 && ndr == 0 {
                                continue;
                            }
                            let nc = c + ndc;
                            let nr = r + ndr;
                            if nc >= 0
                                && nr >= 0
                                && (nc as usize) < self.cols
                                && (nr as usize) < self.rows
                                && !self.is_blocked(nc as usize, nr as usize)
                            {
                                open_neighbors += 1;
                            }
                        }
                    }
                    if open_neighbors < 3 {
                        continue;
                    }

                    let wx = self.origin_x + (cu as f32 + 0.5) * self.cell_size;
                    let wy = self.origin_y + (ru as f32 + 0.5) * self.cell_size;
                    let dx = wx - pos.x;
                    let dy = wy - pos.y;
                    let dist = (dx * dx + dy * dy).sqrt().max(1e-4);
                    let dir_align = if has_pref {
                        (dx / dist) * pref.x + (dy / dist) * pref.y
                    } else {
                        0.0
                    };
                    let score = open_neighbors as f32 * 0.6 + dir_align * 1.4 - dist * 0.12;
                    if best.map_or(true, |(b, _)| score > b) {
                        best = Some((score, Vec2::new(wx, wy)));
                    }
                }
            }

            if let Some((_, spot)) = best {
                return Some(spot);
            }
        }
        None
    }

    #[inline]
    pub fn is_road_cell(&self, c: usize, r: usize) -> bool {
        if c >= self.cols || r >= self.rows {
            return false;
        }
        self.is_road[r * self.cols + c]
    }

    #[inline]
    pub fn is_road_world(&self, x: f32, y: f32) -> bool {
        let c = ((x - self.origin_x) * self.inv_cell_size).floor() as isize;
        let r = ((y - self.origin_y) * self.inv_cell_size).floor() as isize;
        if c < 0 || r < 0 || (c as usize) >= self.cols || (r as usize) >= self.rows {
            return false;
        }
        self.is_road[r as usize * self.cols + c as usize]
    }

    #[cfg(test)]
    #[inline]
    pub fn world_to_cell(&self, x: f32, y: f32) -> (usize, usize) {
        let c = ((x - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.rows - 1) as f32) as usize;
        (c, r)
    }

    /// Push a circular agent out of world bounds, land borders, fence segments, and stage bodies.
    pub fn resolve_obstacles(&self, pos: &mut Vec2, radius: f32) -> f32 {
        self.resolve_obstacles_inner(None, pos, radius, true)
    }

    /// Swept version of `resolve_obstacles` preventing fence/border tunneling.
    pub fn resolve_obstacles_swept(&self, prev_pos: Vec2, pos: &mut Vec2, radius: f32) -> f32 {
        self.resolve_obstacles_inner(Some(prev_pos), pos, radius, true)
    }

    /// Swept version of `resolve_obstacles` letting exiting agents cross land borders & world bounds.
    pub fn resolve_obstacles_swept_allow_exit(
        &self,
        prev_pos: Vec2,
        pos: &mut Vec2,
        radius: f32,
    ) -> f32 {
        self.resolve_obstacles_inner(Some(prev_pos), pos, radius, false)
    }

    /// Returns true if the straight line from `from` to `to` crosses any solid fence segment.
    pub fn segment_crosses_fence(&self, from: Vec2, to: Vec2) -> bool {
        let min_x = from.x.min(to.x);
        let max_x = from.x.max(to.x);
        let min_y = from.y.min(to.y);
        let max_y = from.y.max(to.y);
        for &(a, b) in &self.fence_segments {
            if a.x.max(b.x) < min_x
                || a.x.min(b.x) > max_x
                || a.y.max(b.y) < min_y
                || a.y.min(b.y) > max_y
            {
                continue;
            }
            if segments_intersect(from, to, a, b) {
                return true;
            }
        }
        false
    }

    fn resolve_obstacles_inner(
        &self,
        prev_pos: Option<Vec2>,
        pos: &mut Vec2,
        radius: f32,
        clip_bounds: bool,
    ) -> f32 {
        let mut contact_pressure = 0.0f32;

        if clip_bounds {
            let margin = radius + 0.5;
            let min_x = self.origin_x + margin;
            let max_x = self.origin_x + self.world_w - margin;
            let min_y = self.origin_y + margin;
            let max_y = self.origin_y + self.world_h - margin;
            if pos.x < min_x {
                contact_pressure += min_x - pos.x;
                pos.x = min_x;
            } else if pos.x > max_x {
                contact_pressure += pos.x - max_x;
                pos.x = max_x;
            }
            if pos.y < min_y {
                contact_pressure += min_y - pos.y;
                pos.y = min_y;
            } else if pos.y > max_y {
                contact_pressure += pos.y - max_y;
                pos.y = max_y;
            }
        }

        // Fast spatial tile lookup: when step length <= 1.8m and radius <= 0.5m,
        // `OBS_TILE_PAD_M = 2.6m` guarantees every reachable obstacle is indexed in `pos`'s tile!
        let short_step = match prev_pos {
            Some(prev) => {
                let dx = pos.x - prev.x;
                let dy = pos.y - prev.y;
                dx * dx + dy * dy <= 1.8 * 1.8
            }
            None => true,
        };

        let local_tile: Option<&ObstacleTile> = if short_step && radius <= 0.55 {
            let tc = ((pos.x - self.origin_x) * self.inv_obs_tile)
                .floor()
                .clamp(0.0, (self.obs_cols - 1) as f32) as usize;
            let tr = ((pos.y - self.origin_y) * self.inv_obs_tile)
                .floor()
                .clamp(0.0, (self.obs_rows - 1) as f32) as usize;
            let tile = &self.obs_tiles[tr * self.obs_cols + tc];
            if tile.is_empty(clip_bounds) {
                return contact_pressure;
            }
            Some(tile)
        } else {
            None
        };

        let fence_min_dist = radius + 0.35;
        let fence_min_dist_sq = fence_min_dist * fence_min_dist;

        if let Some(prev) = prev_pos {
            let move_min_x = prev.x.min(pos.x);
            let move_max_x = prev.x.max(pos.x);
            let move_min_y = prev.y.min(pos.y);
            let move_max_y = prev.y.max(pos.y);

            let mut check_crossing = |a: Vec2, b: Vec2| {
                if a.x.max(b.x) < move_min_x
                    || a.x.min(b.x) > move_max_x
                    || a.y.max(b.y) < move_min_y
                    || a.y.min(b.y) > move_max_y
                {
                    return;
                }
                if segments_intersect(prev, *pos, a, b) {
                    let closest_prev = closest_point_on_segment(prev, a, b);
                    let dx = prev.x - closest_prev.x;
                    let dy = prev.y - closest_prev.y;
                    let d = (dx * dx + dy * dy).sqrt();
                    let (nx, ny) = if d > 1e-4 {
                        (dx / d, dy / d)
                    } else {
                        let seg = Vec2::new(b.x - a.x, b.y - a.y).normalized();
                        (-seg.y, seg.x)
                    };
                    let closest_cur = closest_point_on_segment(*pos, a, b);
                    pos.x = closest_cur.x + nx * (fence_min_dist + 0.04);
                    pos.y = closest_cur.y + ny * (fence_min_dist + 0.04);
                    contact_pressure += 0.4;
                }
            };

            if let Some(tile) = local_tile {
                for &fi in &tile.fences {
                    let (a, b) = self.fence_segments[fi as usize];
                    check_crossing(a, b);
                }
                if clip_bounds {
                    for &bi in &tile.borders {
                        let (a, b) = self.land_border_segments[bi as usize];
                        check_crossing(a, b);
                    }
                }
            } else {
                for &(a, b) in &self.fence_segments {
                    check_crossing(a, b);
                }
                if clip_bounds {
                    for &(a, b) in &self.land_border_segments {
                        check_crossing(a, b);
                    }
                }
            }
        }

        // Fence & border segment push-out
        let mut resolve_seg = |a: Vec2, b: Vec2| {
            if pos.x < a.x.min(b.x) - fence_min_dist
                || pos.x > a.x.max(b.x) + fence_min_dist
                || pos.y < a.y.min(b.y) - fence_min_dist
                || pos.y > a.y.max(b.y) + fence_min_dist
            {
                return;
            }
            let closest = closest_point_on_segment(*pos, a, b);
            let dx = pos.x - closest.x;
            let dy = pos.y - closest.y;
            let dist_sq = dx * dx + dy * dy;
            if dist_sq < fence_min_dist_sq {
                let dist = dist_sq.sqrt();
                let (nx, ny) = if dist > 1e-4 {
                    (dx / dist, dy / dist)
                } else {
                    let seg = Vec2::new(b.x - a.x, b.y - a.y).normalized();
                    (-seg.y, seg.x)
                };
                let overlap = fence_min_dist - dist;
                pos.x += nx * overlap;
                pos.y += ny * overlap;
                contact_pressure += overlap;
            }
        };

        if let Some(tile) = local_tile {
            for &fi in &tile.fences {
                let (a, b) = self.fence_segments[fi as usize];
                resolve_seg(a, b);
            }
            if clip_bounds {
                for &bi in &tile.borders {
                    let (a, b) = self.land_border_segments[bi as usize];
                    resolve_seg(a, b);
                }
            }
        } else {
            for &(a, b) in &self.fence_segments {
                resolve_seg(a, b);
            }
            if clip_bounds {
                for &(a, b) in &self.land_border_segments {
                    resolve_seg(a, b);
                }
            }
        }

        // Stage obstacles
        let has_stages = match local_tile {
            Some(t) => !t.stages.is_empty(),
            None => !self.stage_boxes.is_empty(),
        };
        if has_stages {
            for pass in 0..2 {
                let mut hit_stage = false;
                let mut resolve_one_stage = |obs: &StageObstacle| {
                    match obs {
                        StageObstacle::RoundedBox(obb) => {
                            let dx = pos.x - obb.cx;
                            let dy = pos.y - obb.cy;
                            let mut lx = dx * obb.cos_r + dy * obb.sin_r;
                            let mut ly = -dx * obb.sin_r + dy * obb.cos_r;

                            let cr = obb.corner_radius_at(lx, ly);
                            let iw = (obb.half_w - cr).max(0.0);
                            let ih = (obb.half_h - cr).max(0.0);
                            let clamped_x = lx.clamp(-iw, iw);
                            let clamped_y = ly.clamp(-ih, ih);
                            let diff_x = lx - clamped_x;
                            let diff_y = ly - clamped_y;
                            let dist_sq = diff_x * diff_x + diff_y * diff_y;
                            let min_dist = cr + radius;

                            if dist_sq < min_dist * min_dist {
                                hit_stage = true;
                                if dist_sq > 1e-6 {
                                    let dist = dist_sq.sqrt();
                                    let overlap = min_dist - dist;
                                    lx += (diff_x / dist) * overlap;
                                    ly += (diff_y / dist) * overlap;
                                    contact_pressure += overlap;
                                } else {
                                    let pen_x = obb.half_w - lx.abs();
                                    let pen_y = obb.half_h - ly.abs();
                                    if pen_x < pen_y {
                                        lx = if lx >= 0.0 {
                                            obb.half_w + radius
                                        } else {
                                            -obb.half_w - radius
                                        };
                                    } else {
                                        ly = if ly >= 0.0 {
                                            obb.half_h + radius
                                        } else {
                                            -obb.half_h - radius
                                        };
                                    }
                                    contact_pressure += radius;
                                }
                                pos.x = obb.cx + lx * obb.cos_r - ly * obb.sin_r;
                                pos.y = obb.cy + lx * obb.sin_r + ly * obb.cos_r;
                            }
                        }
                        StageObstacle::Polygon {
                            pts,
                            min_x,
                            max_x,
                            min_y,
                            max_y,
                        } => {
                            if pos.x < *min_x - radius
                                || pos.x > *max_x + radius
                                || pos.y < *min_y - radius
                                || pos.y > *max_y + radius
                            {
                                return;
                            }
                            let inside = point_in_polygon(pos.x, pos.y, pts);
                            let mut best_dist_sq = f32::INFINITY;
                            let mut best_closest = *pos;
                            let mut best_seg_a = pts[0];
                            let mut best_seg_b = pts[1];
                            for i in 0..pts.len() {
                                let a = pts[i];
                                let b = pts[(i + 1) % pts.len()];
                                let c = closest_point_on_segment(*pos, a, b);
                                let dx = pos.x - c.x;
                                let dy = pos.y - c.y;
                                let d2 = dx * dx + dy * dy;
                                if d2 < best_dist_sq {
                                    best_dist_sq = d2;
                                    best_closest = c;
                                    best_seg_a = a;
                                    best_seg_b = b;
                                }
                            }
                            let best_dist = best_dist_sq.sqrt();
                            if inside {
                                hit_stage = true;
                                let dx = best_closest.x - pos.x;
                                let dy = best_closest.y - pos.y;
                                let (nx, ny) = if best_dist > 1e-4 {
                                    (dx / best_dist, dy / best_dist)
                                } else {
                                    let seg = Vec2::new(
                                        best_seg_b.x - best_seg_a.x,
                                        best_seg_b.y - best_seg_a.y,
                                    )
                                    .normalized();
                                    (-seg.y, seg.x)
                                };
                                let push = best_dist + radius;
                                pos.x += nx * push;
                                pos.y += ny * push;
                                contact_pressure += push;
                            } else if best_dist < radius {
                                hit_stage = true;
                                let dx = pos.x - best_closest.x;
                                let dy = pos.y - best_closest.y;
                                let (nx, ny) = if best_dist > 1e-4 {
                                    (dx / best_dist, dy / best_dist)
                                } else {
                                    let seg = Vec2::new(
                                        best_seg_b.x - best_seg_a.x,
                                        best_seg_b.y - best_seg_a.y,
                                    )
                                    .normalized();
                                    (-seg.y, seg.x)
                                };
                                let overlap = radius - best_dist;
                                pos.x += nx * overlap;
                                pos.y += ny * overlap;
                                contact_pressure += overlap;
                            }
                        }
                    }
                };

                if let Some(tile) = local_tile {
                    for &si in &tile.stages {
                        resolve_one_stage(&self.stage_boxes[si as usize]);
                    }
                } else {
                    for obs in &self.stage_boxes {
                        resolve_one_stage(obs);
                    }
                }
                if !hit_stage || pass == 1 {
                    break;
                }
            }
        }

        contact_pressure
    }
}

fn rasterize_segment(
    blocked: &mut [bool],
    cols: usize,
    rows: usize,
    origin_x: f32,
    origin_y: f32,
    cell_size: f32,
    a: Vec2,
    b: Vec2,
) {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let dist = (dx * dx + dy * dy).sqrt();
    let steps = (dist / (cell_size * 0.35)).ceil().max(1.0) as usize;
    for i in 0..=steps {
        let t = i as f32 / steps as f32;
        let px = a.x + dx * t;
        let py = a.y + dy * t;
        let c = ((px - origin_x) / cell_size).floor() as isize;
        let r = ((py - origin_y) / cell_size).floor() as isize;
        if c >= 0 && c < cols as isize && r >= 0 && r < rows as isize {
            blocked[r as usize * cols + c as usize] = true;
        }
    }
}

#[inline]
pub fn dist_to_seg_sq(p: Vec2, a: Vec2, b: Vec2) -> f32 {
    let c = closest_point_on_segment(p, a, b);
    let dx = p.x - c.x;
    let dy = p.y - c.y;
    dx * dx + dy * dy
}

#[inline]
pub fn dist_to_seg(p: Vec2, a: Vec2, b: Vec2) -> f32 {
    dist_to_seg_sq(p, a, b).sqrt()
}

#[inline]
fn closest_point_on_segment(p: Vec2, a: Vec2, b: Vec2) -> Vec2 {
    let abx = b.x - a.x;
    let aby = b.y - a.y;
    let ab_len_sq = abx * abx + aby * aby;
    if ab_len_sq < 1e-6 {
        return a;
    }
    let t = (((p.x - a.x) * abx + (p.y - a.y) * aby) / ab_len_sq).clamp(0.0, 1.0);
    Vec2::new(a.x + abx * t, a.y + aby * t)
}

#[inline]
pub fn point_in_polygon(x: f32, y: f32, poly: &[Vec2]) -> bool {
    let mut inside = false;
    let n = poly.len();
    let mut j = n - 1;
    for i in 0..n {
        let xi = poly[i].x;
        let yi = poly[i].y;
        let xj = poly[j].x;
        let yj = poly[j].y;
        let intersect = ((yi > y) != (yj > y))
            && (x < (xj - xi) * (y - yi) / ((yj - yi) + 1e-7) + xi);
        if intersect {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// Fast 2D segment-segment intersection test used to prevent agents from tunneling across fences.
#[inline]
pub fn segments_intersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2) -> bool {
    let orient = |p: Vec2, q: Vec2, r: Vec2| -> f32 {
        (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    };
    let o1 = orient(a, b, c);
    let o2 = orient(a, b, d);
    let o3 = orient(c, d, a);
    let o4 = orient(c, d, b);
    (o1 * o2 < 0.0) && (o3 * o4 < 0.0)
}

use std::cmp::Reverse;
use std::collections::BinaryHeap;

use crate::model::Vec2;
use crate::sim::grid::NavGrid;

#[derive(Debug, Clone)]
pub struct FlowField {
    pub origin_x: f32,
    pub origin_y: f32,
    pub cols: usize,
    pub rows: usize,
    pub cell_size: f32,
    inv_cell_size: f32,
    pub distances: Vec<f32>,
    pub dirs: Vec<Vec2>,
    /// True when the cell and its 4 cardinal neighbors are all open walkable cells (safe for bilinear blend).
    interior: Vec<bool>,
}

impl FlowField {
    /// Compute an 8-neighbor Dijkstra distance field using an O(V) ring-buffer bucket queue,
    /// then derive smooth any-angle gradient direction vectors (with wall-safe corner clamping).
    pub fn build(grid: &NavGrid, goals: &[(usize, usize)]) -> Self {
        let cols = grid.cols;
        let rows = grid.rows;
        let total = cols * rows;
        let mut distances = vec![f32::INFINITY; total];

        // Dial ring-buffer queue with quantized cost scale = 200 (max step delta = 283 < 512).
        const RING_SIZE: usize = 512;
        const RING_MASK: usize = RING_SIZE - 1;
        const SCALE: f32 = 200.0;
        let mut buckets: Vec<Vec<u32>> = vec![Vec::new(); RING_SIZE];
        let mut remaining: usize = 0;

        for &(gc, gr) in goals {
            if gc < cols && gr < rows && !grid.is_blocked(gc, gr) {
                let idx = gr * cols + gc;
                if distances[idx] > 0.0 {
                    distances[idx] = 0.0;
                    buckets[0].push(idx as u32);
                    remaining += 1;
                }
            }
        }

        const OFFSETS: [(isize, isize, f32); 8] = [
            (-1, 0, 1.0),
            (1, 0, 1.0),
            (0, -1, 1.0),
            (0, 1, 1.0),
            (-1, -1, 1.4142135),
            (1, -1, 1.4142135),
            (-1, 1, 1.4142135),
            (1, 1, 1.4142135),
        ];

        let mut cur_key: usize = 0;
        while remaining > 0 {
            let b_idx = cur_key & RING_MASK;
            if buckets[b_idx].is_empty() {
                cur_key += 1;
                continue;
            }
            // Swap out current bucket slice so we can push to other buckets without borrow conflicts
            let mut batch = std::mem::take(&mut buckets[b_idx]);
            remaining -= batch.len();

            for &u in &batch {
                let idx = u as usize;
                let cur_dist = distances[idx];
                if (cur_key as f32) > cur_dist * SCALE + 1.5 {
                    continue;
                }
                let c = idx % cols;
                let r = idx / cols;

                for &(dc, dr, step) in &OFFSETS {
                    let nc = c as isize + dc;
                    let nr = r as isize + dr;
                    if nc < 0 || nr < 0 || nc >= cols as isize || nr >= rows as isize {
                        continue;
                    }
                    let nc = nc as usize;
                    let nr = nr as usize;
                    if grid.is_blocked(nc, nr) {
                        continue;
                    }
                    // Prevent corner-cutting diagonally through blocked cells
                    if dc != 0 && dr != 0 && (grid.is_blocked(nc, r) || grid.is_blocked(c, nr)) {
                        continue;
                    }
                    let nidx = nr * cols + nc;
                    let terrain_mult = if grid.is_road_cell(nc, nr) { 0.45 } else { 1.0 };
                    let ndist = cur_dist + step * terrain_mult;
                    if ndist + 1e-4 < distances[nidx] {
                        distances[nidx] = ndist;
                        let nkey = ((ndist * SCALE).round() as usize).max(cur_key + 1);
                        buckets[nkey & RING_MASK].push(nidx as u32);
                        remaining += 1;
                    }
                }
            }

            batch.clear();
            // Return recycled buffer capacity if the bucket is still empty
            if buckets[b_idx].is_empty() {
                buckets[b_idx] = batch;
                cur_key += 1;
            }
        }

        let mut dirs = vec![Vec2::new(0.0, 0.0); total];
        let mut interior = vec![false; total];

        for r in 0..rows {
            for c in 0..cols {
                let idx = r * cols + c;
                let d0 = distances[idx];
                if grid.is_blocked(c, r) || !d0.is_finite() {
                    continue;
                }

                let mut best_dist = d0;
                let mut best_vec = Vec2::new(0.0, 0.0);
                for &(dc, dr, _) in &OFFSETS {
                    let nc = c as isize + dc;
                    let nr = r as isize + dr;
                    if nc < 0 || nr < 0 || nc >= cols as isize || nr >= rows as isize {
                        continue;
                    }
                    let nc = nc as usize;
                    let nr = nr as usize;
                    if grid.is_blocked(nc, nr) {
                        continue;
                    }
                    if dc != 0 && dr != 0 && (grid.is_blocked(nc, r) || grid.is_blocked(c, nr)) {
                        continue;
                    }
                    let nd = distances[nr * cols + nc];
                    if nd < best_dist {
                        best_dist = nd;
                        best_vec = Vec2::new(dc as f32, dr as f32).normalized();
                    }
                }

                // In wide open areas away from narrow corridors/funnels, blend smooth finite-difference
                // gradient so crowds curve naturally at any angle without altering tight bottleneck physics.
                let is_open_interior = c > 0
                    && r > 0
                    && c + 1 < cols
                    && r + 1 < rows
                    && grid.wall_dist_cell(c, r) >= grid.cell_size * 3.5;

                if is_open_interior && (best_vec.x != 0.0 || best_vec.y != 0.0) {
                    let dl = distances[idx - 1];
                    let dr_v = distances[idx + 1];
                    let dd = distances[idx - cols];
                    let du = distances[idx + cols];
                    let l_val = if dl.is_finite() { dl } else { d0 };
                    let r_val = if dr_v.is_finite() { dr_v } else { d0 };
                    let d_val = if dd.is_finite() { dd } else { d0 };
                    let u_val = if du.is_finite() { du } else { d0 };
                    let grad = Vec2::new(l_val - r_val, d_val - u_val).normalized();
                    if grad.x * best_vec.x + grad.y * best_vec.y > 0.25 {
                        dirs[idx] = Vec2::new(
                            grad.x * 0.78 + best_vec.x * 0.22,
                            grad.y * 0.78 + best_vec.y * 0.22,
                        )
                        .normalized();
                        interior[idx] = true;
                        continue;
                    }
                }

                dirs[idx] = best_vec;
            }
        }

        Self {
            origin_x: grid.origin_x,
            origin_y: grid.origin_y,
            cols,
            rows,
            cell_size: grid.cell_size,
            inv_cell_size: 1.0 / grid.cell_size,
            distances,
            dirs,
            interior,
        }
    }

    #[inline]
    pub fn sample_dir(&self, x: f32, y: f32) -> Vec2 {
        let fx = (x - self.origin_x) * self.inv_cell_size;
        let fy = (y - self.origin_y) * self.inv_cell_size;
        let c = fx.floor().clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = fy.floor().clamp(0.0, (self.rows - 1) as f32) as usize;
        let idx = r * self.cols + c;

        // Smooth bilinear interpolation in open interior regions for silky continuous trajectories
        if self.interior[idx] {
            let sx = fx - 0.5;
            let sy = fy - 0.5;
            let c0 = sx.floor();
            let r0 = sy.floor();
            if c0 >= 0.0 && r0 >= 0.0 {
                let c0u = c0 as usize;
                let r0u = r0 as usize;
                if c0u + 1 < self.cols && r0u + 1 < self.rows {
                    let i00 = r0u * self.cols + c0u;
                    let i10 = i00 + 1;
                    let i01 = i00 + self.cols;
                    let i11 = i01 + 1;
                    let d00 = self.dirs[i00];
                    let d10 = self.dirs[i10];
                    let d01 = self.dirs[i01];
                    let d11 = self.dirs[i11];
                    if (d00.x != 0.0 || d00.y != 0.0)
                        && (d10.x != 0.0 || d10.y != 0.0)
                        && (d01.x != 0.0 || d01.y != 0.0)
                        && (d11.x != 0.0 || d11.y != 0.0)
                    {
                        let tx = sx - c0;
                        let ty = sy - r0;
                        let bx0 = d00.x + (d10.x - d00.x) * tx;
                        let by0 = d00.y + (d10.y - d00.y) * tx;
                        let bx1 = d01.x + (d11.x - d01.x) * tx;
                        let by1 = d01.y + (d11.y - d01.y) * tx;
                        let out = Vec2::new(bx0 + (bx1 - bx0) * ty, by0 + (by1 - by0) * ty).normalized();
                        if out.x != 0.0 || out.y != 0.0 {
                            return out;
                        }
                    }
                }
            }
        }

        let d = self.dirs[idx];
        if d.x != 0.0 || d.y != 0.0 {
            return d;
        }
        // Fallback: if standing on a blocked/inflated edge cell, steer toward the nearest walkable cell (rings 1..=3)
        if !self.distances[idx].is_finite() {
            for ring in 1isize..=3 {
                let mut best_dist = f32::INFINITY;
                let mut best_vec = Vec2::new(0.0, 0.0);
                for dr in -ring..=ring {
                    for dc in -ring..=ring {
                        if dr.abs() != ring && dc.abs() != ring {
                            continue;
                        }
                        let nc = c as isize + dc;
                        let nr = r as isize + dr;
                        if nc < 0 || nr < 0 || nc >= self.cols as isize || nr >= self.rows as isize {
                            continue;
                        }
                        let nd = self.distances[nr as usize * self.cols + nc as usize];
                        if nd < best_dist {
                            best_dist = nd;
                            best_vec = Vec2::new(dc as f32, dr as f32).normalized();
                        }
                    }
                }
                if best_dist.is_finite() {
                    return best_vec;
                }
            }
        }
        d
    }

    #[inline]
    pub fn sample_dist(&self, x: f32, y: f32) -> f32 {
        let c = ((x - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.rows - 1) as f32) as usize;
        self.distances[r * self.cols + c] * self.cell_size
    }
}

/// Reusable zero-allocation A* workspace using generation stamping (`seen_gen`) so searches
/// touch O(expanded_nodes) memory instead of allocating/zeroing O(cols * rows) per query.
#[derive(Debug, Clone, Default)]
pub struct AStarScratch {
    seen_gen: Vec<u32>,
    g_score: Vec<f32>,
    came_from: Vec<u32>,
    cur_gen: u32,
    heap: BinaryHeap<Reverse<(u32, u32)>>,
    path_cells: Vec<Vec2>,
}

impl AStarScratch {
    pub fn new() -> Self {
        Self {
            seen_gen: Vec::new(),
            g_score: Vec::new(),
            came_from: Vec::new(),
            cur_gen: 1,
            heap: BinaryHeap::with_capacity(512),
            path_cells: Vec::with_capacity(128),
        }
    }

    #[inline]
    fn prepare(&mut self, total: usize) -> u32 {
        if self.seen_gen.len() < total {
            self.seen_gen.resize(total, 0);
            self.g_score.resize(total, f32::INFINITY);
            self.came_from.resize(total, u32::MAX);
        }
        self.cur_gen = self.cur_gen.wrapping_add(1);
        if self.cur_gen == 0 {
            self.seen_gen.fill(0);
            self.cur_gen = 1;
        }
        self.heap.clear();
        self.path_cells.clear();
        self.cur_gen
    }

    /// Compute the next smooth, collision-free shortest-path waypoint from `start` to `goal`
    /// with zero per-call heap allocations and O(1) connected-component unreachable rejection.
    pub fn shortest_path_waypoint(
        &mut self,
        grid: &NavGrid,
        start: Vec2,
        goal: Vec2,
        max_expansions: usize,
    ) -> Option<Vec2> {
        if has_line_of_sight(grid, start, goal) {
            return Some(goal);
        }
        let (sc, sr) = nearest_walkable_cell(grid, start.x, start.y, 4)?;
        let (gc, gr) = nearest_walkable_cell(grid, goal.x, goal.y, 5)?;
        if sc == gc && sr == gr {
            return Some(goal);
        }

        // O(1) exact reachability check: reject goals sealed inside disconnected barrier pockets immediately!
        let start_comp = grid.component_of_cell(sc, sr);
        let goal_comp = grid.component_of_cell(gc, gr);
        if start_comp == 0 || goal_comp == 0 || start_comp != goal_comp {
            return None;
        }

        let cols = grid.cols;
        let rows = grid.rows;
        let total = cols * rows;
        let start_idx = sr * cols + sc;
        let goal_idx = gr * cols + gc;

        let gen = self.prepare(total);

        let heuristic = |c: usize, r: usize| -> f32 {
            let dx = (c as f32 - gc as f32).abs();
            let dy = (r as f32 - gr as f32).abs();
            dx.min(dy) * 1.4142135 + (dx - dy).abs()
        };

        self.seen_gen[start_idx] = gen;
        self.g_score[start_idx] = 0.0;
        self.came_from[start_idx] = u32::MAX;
        let h0 = heuristic(sc, sr);
        self.heap.push(Reverse(((h0 * 1000.0) as u32, start_idx as u32)));

        const OFFSETS: [(isize, isize, f32); 8] = [
            (-1, 0, 1.0),
            (1, 0, 1.0),
            (0, -1, 1.0),
            (0, 1, 1.0),
            (-1, -1, 1.4142135),
            (1, -1, 1.4142135),
            (-1, 1, 1.4142135),
            (1, 1, 1.4142135),
        ];

        let mut best_idx = start_idx;
        let mut best_h = h0;
        let mut expansions = 0usize;

        while let Some(Reverse((_, cur_u32))) = self.heap.pop() {
            let cur = cur_u32 as usize;
            if cur == goal_idx {
                best_idx = goal_idx;
                break;
            }
            expansions += 1;
            if expansions > max_expansions {
                break;
            }
            let c = cur % cols;
            let r = cur / cols;
            let cur_g = self.g_score[cur];

            for &(dc, dr, step) in &OFFSETS {
                let nc = c as isize + dc;
                let nr = r as isize + dr;
                if nc < 0 || nr < 0 || nc >= cols as isize || nr >= rows as isize {
                    continue;
                }
                let nc = nc as usize;
                let nr = nr as usize;
                if grid.is_blocked(nc, nr) {
                    continue;
                }
                if dc != 0 && dr != 0 && (grid.is_blocked(nc, r) || grid.is_blocked(c, nr)) {
                    continue;
                }
                let nidx = nr * cols + nc;
                let terrain_mult = if grid.is_road_cell(nc, nr) { 0.45 } else { 1.0 };
                let tentative_g = cur_g + step * terrain_mult;
                let prev_g = if self.seen_gen[nidx] == gen {
                    self.g_score[nidx]
                } else {
                    f32::INFINITY
                };
                if tentative_g + 1e-4 < prev_g {
                    self.seen_gen[nidx] = gen;
                    self.g_score[nidx] = tentative_g;
                    self.came_from[nidx] = cur as u32;
                    let h = heuristic(nc, nr);
                    if h < best_h {
                        best_h = h;
                        best_idx = nidx;
                    }
                    let f = ((tentative_g + h) * 1000.0).round() as u32;
                    self.heap.push(Reverse((f, nidx as u32)));
                }
            }
        }

        if best_idx == start_idx {
            return None;
        }

        let mut cur = best_idx;
        while cur != start_idx && cur != u32::MAX as usize {
            let c = cur % cols;
            let r = cur / cols;
            self.path_cells.push(Vec2::new(
                grid.origin_x + (c as f32 + 0.5) * grid.cell_size,
                grid.origin_y + (r as f32 + 0.5) * grid.cell_size,
            ));
            let prev = self.came_from[cur];
            if prev == u32::MAX {
                break;
            }
            cur = prev as usize;
        }
        if self.path_cells.is_empty() {
            return None;
        }
        self.path_cells.reverse();

        // String-pulling: pick the furthest path point with direct collision-free line of sight from `start`
        let mut chosen = self.path_cells[0];
        for &pt in self.path_cells.iter().skip(1).take(16) {
            if has_line_of_sight(grid, start, pt) {
                chosen = pt;
            } else {
                break;
            }
        }
        Some(chosen)
    }
}

/// Collect walkable cells in a ring or disk around a target point.
pub fn goal_cells_disk(grid: &NavGrid, cx: f32, cy: f32, radius: f32) -> Vec<(usize, usize)> {
    let mut goals = Vec::new();
    let min_c = ((cx - radius - grid.origin_x) / grid.cell_size).floor().max(0.0) as usize;
    let max_c = (((cx + radius - grid.origin_x) / grid.cell_size).ceil().max(0.0) as usize)
        .min(grid.cols.saturating_sub(1));
    let min_r = ((cy - radius - grid.origin_y) / grid.cell_size).floor().max(0.0) as usize;
    let max_r = (((cy + radius - grid.origin_y) / grid.cell_size).ceil().max(0.0) as usize)
        .min(grid.rows.saturating_sub(1));
    let r_sq = radius * radius;

    for r in min_r..=max_r {
        for c in min_c..=max_c {
            if grid.is_blocked(c, r) {
                continue;
            }
            let wx = grid.origin_x + (c as f32 + 0.5) * grid.cell_size;
            let wy = grid.origin_y + (r as f32 + 0.5) * grid.cell_size;
            let dx = wx - cx;
            let dy = wy - cy;
            if dx * dx + dy * dy <= r_sq {
                goals.push((c, r));
            }
        }
    }
    goals
}

/// Collect walkable audience cells immediately bordering a stage footprint.
pub fn goal_cells_around_stage(
    grid: &NavGrid,
    sx: f32,
    sy: f32,
    sw: f32,
    sh: f32,
    margin: f32,
) -> Vec<(usize, usize)> {
    let mut goals = Vec::new();
    let min_c = ((sx - margin - grid.origin_x) / grid.cell_size).floor().max(0.0) as usize;
    let max_c = (((sx + sw + margin - grid.origin_x) / grid.cell_size).ceil().max(0.0) as usize)
        .min(grid.cols.saturating_sub(1));
    let min_r = ((sy - margin - grid.origin_y) / grid.cell_size).floor().max(0.0) as usize;
    let max_r = (((sy + sh + margin - grid.origin_y) / grid.cell_size).ceil().max(0.0) as usize)
        .min(grid.rows.saturating_sub(1));

    for r in min_r..=max_r {
        for c in min_c..=max_c {
            if !grid.is_blocked(c, r) {
                goals.push((c, r));
            }
        }
    }
    goals
}

/// Fast thick-corridor grid line-of-sight check: returns true iff every sampled point
/// (and ±0.55m perpendicular clearance) along the segment from `a` to `b` is walkable on `grid`.
/// Accelerates open-space steps in O(1) via precomputed `wall_dist`.
pub fn has_line_of_sight(grid: &NavGrid, a: Vec2, b: Vec2) -> bool {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let dist_sq = dx * dx + dy * dy;
    if dist_sq <= 1e-6 {
        return true;
    }
    let dist = dist_sq.sqrt();
    let inv_dist = 1.0 / dist;
    let nx = -dy * inv_dist;
    let ny = dx * inv_dist;
    let clearance = 0.55f32;
    let step = (grid.cell_size * 0.4).max(0.25);
    let steps = (dist / step).ceil().max(1.0) as usize;
    let inv_cs = 1.0 / grid.cell_size;
    let safe_wall_dist = grid.cell_size * 1.45;

    let cell_blocked = |px: f32, py: f32| -> bool {
        let c = ((px - grid.origin_x) * inv_cs).floor() as isize;
        let r = ((py - grid.origin_y) * inv_cs).floor() as isize;
        c < 0
            || r < 0
            || (c as usize) >= grid.cols
            || (r as usize) >= grid.rows
            || grid.is_blocked(c as usize, r as usize)
    };

    let inv_steps = 1.0 / steps as f32;
    for i in 1..steps {
        let t = i as f32 * inv_steps;
        let px = a.x + dx * t;
        let py = a.y + dy * t;
        let c = ((px - grid.origin_x) * inv_cs).floor() as isize;
        let r = ((py - grid.origin_y) * inv_cs).floor() as isize;
        if c < 0 || r < 0 || (c as usize) >= grid.cols || (r as usize) >= grid.rows {
            return false;
        }
        let cu = c as usize;
        let ru = r as usize;
        if grid.is_blocked(cu, ru) {
            return false;
        }
        // Fast path: if center cell's obstacle distance >= 1.45 cells, ±0.55m offsets are guaranteed open!
        if grid.wall_dist_cell(cu, ru) >= safe_wall_dist {
            continue;
        }
        if cell_blocked(px + nx * clearance, py + ny * clearance)
            || cell_blocked(px - nx * clearance, py - ny * clearance)
        {
            return false;
        }
    }
    true
}

/// Snap a world coordinate to the nearest walkable cell within `max_ring` cells.
pub fn nearest_walkable_cell(
    grid: &NavGrid,
    wx: f32,
    wy: f32,
    max_ring: isize,
) -> Option<(usize, usize)> {
    let base_c = ((wx - grid.origin_x) / grid.cell_size)
        .floor()
        .clamp(0.0, (grid.cols.saturating_sub(1)) as f32) as isize;
    let base_r = ((wy - grid.origin_y) / grid.cell_size)
        .floor()
        .clamp(0.0, (grid.rows.saturating_sub(1)) as f32) as isize;

    if !grid.is_blocked(base_c as usize, base_r as usize) {
        return Some((base_c as usize, base_r as usize));
    }

    for ring in 1..=max_ring {
        let mut best: Option<(usize, usize, f32)> = None;
        for dr in -ring..=ring {
            for dc in -ring..=ring {
                if dr.abs() != ring && dc.abs() != ring {
                    continue;
                }
                let nc = base_c + dc;
                let nr = base_r + dr;
                if nc < 0 || nr < 0 || nc >= grid.cols as isize || nr >= grid.rows as isize {
                    continue;
                }
                if grid.is_blocked(nc as usize, nr as usize) {
                    continue;
                }
                let cx = grid.origin_x + (nc as f32 + 0.5) * grid.cell_size;
                let cy = grid.origin_y + (nr as f32 + 0.5) * grid.cell_size;
                let d2 = (cx - wx).powi(2) + (cy - wy).powi(2);
                if best.map(|(_, _, bd)| d2 < bd).unwrap_or(true) {
                    best = Some((nc as usize, nr as usize, d2));
                }
            }
        }
        if let Some((c, r, _)) = best {
            return Some((c, r));
        }
    }
    None
}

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
    pub distances: Vec<f32>,
    pub dirs: Vec<Vec2>,
}

impl FlowField {
    /// Compute an 8-neighbor Dijkstra/BFS-like distance field from a set of goal cells,
    /// then derive smooth unit direction vectors pointing down the distance gradient.
    pub fn build(grid: &NavGrid, goals: &[(usize, usize)]) -> Self {
        let cols = grid.cols;
        let rows = grid.rows;
        let total = cols * rows;
        let mut distances = vec![f32::INFINITY; total];
        let mut heap: BinaryHeap<Reverse<(u32, usize, usize)>> = BinaryHeap::with_capacity(total / 2);

        for &(gc, gr) in goals {
            if gc < cols && gr < rows && !grid.is_blocked(gc, gr) {
                let idx = gr * cols + gc;
                if distances[idx] > 0.0 {
                    distances[idx] = 0.0;
                    heap.push(Reverse((0, gc, gr)));
                }
            }
        }

        // 8-connected neighbors with Euclidean step cost (roads preferred at 0.45x cost over grass)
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

        while let Some(Reverse((q_cost, c, r))) = heap.pop() {
            let cur_dist = distances[r * cols + c];
            if (q_cost as f32) * 0.001 > cur_dist + 1e-3 {
                continue;
            }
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
                if dc != 0 && dr != 0 {
                    if grid.is_blocked(nc, r) || grid.is_blocked(c, nr) {
                        continue;
                    }
                }
                let nidx = nr * cols + nc;
                let terrain_mult = if grid.is_road_cell(nc, nr) { 0.45 } else { 1.0 };
                let ndist = cur_dist + step * terrain_mult;
                if ndist + 1e-4 < distances[nidx] {
                    distances[nidx] = ndist;
                    let key = (ndist * 1000.0).round() as u32;
                    heap.push(Reverse((key, nc, nr)));
                }
            }
        }

        let mut dirs = vec![Vec2::new(0.0, 0.0); total];
        for r in 0..rows {
            for c in 0..cols {
                let idx = r * cols + c;
                if grid.is_blocked(c, r) || !distances[idx].is_finite() {
                    continue;
                }
                let mut best_dist = distances[idx];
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
                dirs[idx] = best_vec;
            }
        }

        Self {
            origin_x: grid.origin_x,
            origin_y: grid.origin_y,
            cols,
            rows,
            cell_size: grid.cell_size,
            distances,
            dirs,
        }
    }

    #[inline]
    pub fn sample_dir(&self, x: f32, y: f32) -> Vec2 {
        let c = ((x - self.origin_x) / self.cell_size).floor().clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) / self.cell_size).floor().clamp(0.0, (self.rows - 1) as f32) as usize;
        let d = self.dirs[r * self.cols + c];
        if d.x != 0.0 || d.y != 0.0 {
            return d;
        }
        // Fallback: if standing on a blocked/inflated edge cell, steer toward the nearest walkable cell (rings 1..=3)
        if !self.distances[r * self.cols + c].is_finite() {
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
        let c = ((x - self.origin_x) / self.cell_size).floor().clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) / self.cell_size).floor().clamp(0.0, (self.rows - 1) as f32) as usize;
        self.distances[r * self.cols + c] * self.cell_size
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
/// Prevents string-pulling from cutting tightly across fence tips or stage corners.
pub fn has_line_of_sight(grid: &NavGrid, a: Vec2, b: Vec2) -> bool {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let dist = (dx * dx + dy * dy).sqrt();
    if dist <= 1e-3 {
        return true;
    }
    let nx = -dy / dist;
    let ny = dx / dist;
    let clearance = 0.55f32;
    let step = (grid.cell_size * 0.4).max(0.25);
    let steps = (dist / step).ceil().max(1.0) as usize;
    let cell_blocked = |px: f32, py: f32| -> bool {
        let c = ((px - grid.origin_x) / grid.cell_size).floor() as isize;
        let r = ((py - grid.origin_y) / grid.cell_size).floor() as isize;
        c < 0
            || r < 0
            || (c as usize) >= grid.cols
            || (r as usize) >= grid.rows
            || grid.is_blocked(c as usize, r as usize)
    };
    for i in 1..steps {
        let t = i as f32 / steps as f32;
        let px = a.x + dx * t;
        let py = a.y + dy * t;
        if cell_blocked(px, py)
            || cell_blocked(px + nx * clearance, py + ny * clearance)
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

/// Compute the next smooth, collision-free shortest-path waypoint from `start` to `goal`
/// using 8-connected A* on `NavGrid` (with road preference, no diagonal corner-cutting,
/// and line-of-sight string-pulling).
pub fn shortest_path_waypoint(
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

    let cols = grid.cols;
    let rows = grid.rows;
    let total = cols * rows;
    let start_idx = sr * cols + sc;
    let goal_idx = gr * cols + gc;

    let mut g_score = vec![f32::INFINITY; total];
    let mut came_from = vec![u32::MAX; total];
    let mut heap: BinaryHeap<Reverse<(u32, usize)>> = BinaryHeap::with_capacity(256);

    let heuristic = |c: usize, r: usize| -> f32 {
        let dx = (c as f32 - gc as f32).abs();
        let dy = (r as f32 - gr as f32).abs();
        // Octile distance (focused A* search around long fences/stages in ~100 expansions)
        dx.min(dy) * 1.4142135 + (dx - dy).abs()
    };

    g_score[start_idx] = 0.0;
    heap.push(Reverse(((heuristic(sc, sr) * 1000.0) as u32, start_idx)));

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
    let mut best_h = heuristic(sc, sr);
    let mut expansions = 0usize;

    while let Some(Reverse((_, cur))) = heap.pop() {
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
        let cur_g = g_score[cur];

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
            if tentative_g + 1e-4 < g_score[nidx] {
                g_score[nidx] = tentative_g;
                came_from[nidx] = cur as u32;
                let h = heuristic(nc, nr);
                if h < best_h {
                    best_h = h;
                    best_idx = nidx;
                }
                let f = ((tentative_g + h) * 1000.0).round() as u32;
                heap.push(Reverse((f, nidx)));
            }
        }
    }

    if best_idx == start_idx {
        return None;
    }

    // Reconstruct path from start -> best_idx
    let mut path_cells: Vec<Vec2> = Vec::with_capacity(64);
    let mut cur = best_idx;
    while cur != start_idx && cur != u32::MAX as usize {
        let c = cur % cols;
        let r = cur / cols;
        path_cells.push(Vec2::new(
            grid.origin_x + (c as f32 + 0.5) * grid.cell_size,
            grid.origin_y + (r as f32 + 0.5) * grid.cell_size,
        ));
        let prev = came_from[cur];
        if prev == u32::MAX {
            break;
        }
        cur = prev as usize;
    }
    if path_cells.is_empty() {
        return None;
    }
    path_cells.reverse();

    // String-pulling: pick the furthest path point with direct collision-free line of sight from `start`
    let mut chosen = path_cells[0];
    for &pt in path_cells.iter().skip(1).take(14) {
        if has_line_of_sight(grid, start, pt) {
            chosen = pt;
        } else {
            break;
        }
    }
    Some(chosen)
}

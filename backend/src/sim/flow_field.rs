use std::collections::VecDeque;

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
        let mut queue = VecDeque::with_capacity(total / 2);

        for &(gc, gr) in goals {
            if gc < cols && gr < rows && !grid.is_blocked(gc, gr) {
                let idx = gr * cols + gc;
                if distances[idx] > 0.0 {
                    distances[idx] = 0.0;
                    queue.push_back((gc, gr));
                }
            }
        }

        // 8-connected neighbors with Euclidean step cost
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

        while let Some((c, r)) = queue.pop_front() {
            let cur_dist = distances[r * cols + c];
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
                let ndist = cur_dist + step;
                if ndist + 1e-4 < distances[nidx] {
                    distances[nidx] = ndist;
                    queue.push_back((nc, nr));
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
        self.dirs[r * self.cols + c]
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

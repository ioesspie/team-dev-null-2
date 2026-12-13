use crate::model::{InjuryHotspot, Vec2};

/// Tracks 2m x 2m crowd density (people / m^2), live crowd flow velocity, and injury hotspot cells.
/// Uses sparse `occupied_cells` tracking so per-tick clearing and density finalization run in
/// O(occupied_cells) instead of O(cols * rows) on large festival maps.
#[derive(Debug, Clone)]
pub struct DensityTracker {
    pub origin_x: f32,
    pub origin_y: f32,
    pub cols: usize,
    pub rows: usize,
    pub cell_size: f32,
    inv_cell_size: f32,
    pub counts: Vec<u16>,
    pub densities: Vec<f32>,
    pub vel_sum_x: Vec<f32>,
    pub vel_sum_y: Vec<f32>,
    pub avg_vel_x: Vec<f32>,
    pub avg_vel_y: Vec<f32>,
    occupied_cells: Vec<usize>,
    pub injury_counts: Vec<u32>,
    pub injury_peak_density: Vec<f32>,
}

impl DensityTracker {
    pub fn new(origin_x: f32, origin_y: f32, world_w: f32, world_h: f32, cell_size: f32) -> Self {
        let cols = (world_w / cell_size).ceil().max(1.0) as usize;
        let rows = (world_h / cell_size).ceil().max(1.0) as usize;
        let n = cols * rows;
        Self {
            origin_x,
            origin_y,
            cols,
            rows,
            cell_size,
            inv_cell_size: 1.0 / cell_size,
            counts: vec![0; n],
            densities: vec![0.0; n],
            vel_sum_x: vec![0.0; n],
            vel_sum_y: vec![0.0; n],
            avg_vel_x: vec![0.0; n],
            avg_vel_y: vec![0.0; n],
            occupied_cells: Vec::with_capacity(2048),
            injury_counts: vec![0; n],
            injury_peak_density: vec![0.0; n],
        }
    }

    #[inline]
    pub fn clear_frame(&mut self) {
        for &idx in &self.occupied_cells {
            self.counts[idx] = 0;
            self.densities[idx] = 0.0;
            self.vel_sum_x[idx] = 0.0;
            self.vel_sum_y[idx] = 0.0;
            self.avg_vel_x[idx] = 0.0;
            self.avg_vel_y[idx] = 0.0;
        }
        self.occupied_cells.clear();
    }

    #[inline]
    pub fn cell_index(&self, x: f32, y: f32) -> usize {
        let c = ((x - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.rows - 1) as f32) as usize;
        r * self.cols + c
    }

    #[inline]
    pub fn add_agent_with_vel(&mut self, x: f32, y: f32, vx: f32, vy: f32) {
        let idx = self.cell_index(x, y);
        let prev = self.counts[idx];
        if prev == 0 {
            self.occupied_cells.push(idx);
        }
        self.counts[idx] = prev.saturating_add(1);
        self.vel_sum_x[idx] += vx;
        self.vel_sum_y[idx] += vy;
    }

    /// Convert raw cell counts into people per square meter, compute average cell flow velocity,
    /// and return peak density.
    pub fn finalize_densities(&mut self) -> f32 {
        let inv_area = 1.0 / (self.cell_size * self.cell_size);
        let mut peak = 0.0f32;
        for &idx in &self.occupied_cells {
            let cnt = self.counts[idx] as f32;
            let d = cnt * inv_area;
            self.densities[idx] = d;
            let inv_cnt = 1.0 / cnt.max(1.0);
            self.avg_vel_x[idx] = self.vel_sum_x[idx] * inv_cnt;
            self.avg_vel_y[idx] = self.vel_sum_y[idx] * inv_cnt;
            if d > peak {
                peak = d;
            }
        }
        peak
    }

    #[inline]
    pub fn density_at(&self, x: f32, y: f32) -> f32 {
        self.densities[self.cell_index(x, y)]
    }

    #[inline]
    pub fn flow_vel_at(&self, x: f32, y: f32) -> Vec2 {
        let idx = self.cell_index(x, y);
        Vec2::new(self.avg_vel_x[idx], self.avg_vel_y[idx])
    }

    pub fn record_injury(&mut self, x: f32, y: f32, local_density: f32) {
        let idx = self.cell_index(x, y);
        self.injury_counts[idx] = self.injury_counts[idx].saturating_add(1);
        if local_density > self.injury_peak_density[idx] {
            self.injury_peak_density[idx] = local_density;
        }
    }

    /// Encode density cells into u8 bytes (`density * 32.0`, clamped 0..=255).
    pub fn encode_heatmap_bytes(&self, out: &mut Vec<u8>) {
        out.reserve(self.densities.len());
        for &d in &self.densities {
            let v = (d * 32.0).round().clamp(0.0, 255.0) as u8;
            out.push(v);
        }
    }

    /// Return aggregated injury hotspot locations sorted by severity.
    pub fn injury_hotspots(&self) -> Vec<InjuryHotspot> {
        let mut list = Vec::new();
        for r in 0..self.rows {
            for c in 0..self.cols {
                let idx = r * self.cols + c;
                let count = self.injury_counts[idx];
                if count > 0 {
                    list.push(InjuryHotspot {
                        x: self.origin_x + (c as f32 + 0.5) * self.cell_size,
                        y: self.origin_y + (r as f32 + 0.5) * self.cell_size,
                        count,
                        peak_density: (self.injury_peak_density[idx] * 10.0).round() / 10.0,
                    });
                }
            }
        }
        list.sort_by(|a, b| b.count.cmp(&a.count));
        list.truncate(25);
        list
    }
}

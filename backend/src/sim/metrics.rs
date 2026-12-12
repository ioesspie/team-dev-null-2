use crate::model::InjuryHotspot;

/// Tracks 2m x 2m crowd density (people / m^2) and injury hotspot cells.
#[derive(Debug, Clone)]
pub struct DensityTracker {
    pub origin_x: f32,
    pub origin_y: f32,
    pub cols: usize,
    pub rows: usize,
    pub cell_size: f32,
    pub counts: Vec<u16>,
    pub densities: Vec<f32>,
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
            counts: vec![0; n],
            densities: vec![0.0; n],
            injury_counts: vec![0; n],
            injury_peak_density: vec![0.0; n],
        }
    }

    pub fn clear_frame(&mut self) {
        self.counts.fill(0);
    }

    #[inline]
    pub fn cell_index(&self, x: f32, y: f32) -> usize {
        let c = ((x - self.origin_x) / self.cell_size).floor().clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) / self.cell_size).floor().clamp(0.0, (self.rows - 1) as f32) as usize;
        r * self.cols + c
    }

    #[inline]
    pub fn add_agent(&mut self, x: f32, y: f32) {
        let idx = self.cell_index(x, y);
        self.counts[idx] = self.counts[idx].saturating_add(1);
    }

    /// Convert raw cell counts into people per square meter and return peak density.
    pub fn finalize_densities(&mut self) -> f32 {
        let area = self.cell_size * self.cell_size;
        let mut peak = 0.0f32;
        for i in 0..self.counts.len() {
            let d = self.counts[i] as f32 / area;
            self.densities[i] = d;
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

/// Fast O(N) 2D spatial hash grid for pairwise crowd repulsion queries.
#[derive(Debug, Clone)]
pub struct SpatialHash {
    pub origin_x: f32,
    pub origin_y: f32,
    pub cols: usize,
    pub rows: usize,
    pub cell_size: f32,
    buckets: Vec<Vec<usize>>,
}

impl SpatialHash {
    pub fn new(origin_x: f32, origin_y: f32, world_w: f32, world_h: f32, cell_size: f32) -> Self {
        let cols = (world_w / cell_size).ceil().max(1.0) as usize;
        let rows = (world_h / cell_size).ceil().max(1.0) as usize;
        Self {
            origin_x,
            origin_y,
            cols,
            rows,
            cell_size,
            buckets: vec![Vec::new(); cols * rows],
        }
    }

    pub fn clear(&mut self) {
        for b in &mut self.buckets {
            b.clear();
        }
    }

    #[inline]
    pub fn insert(&mut self, idx: usize, x: f32, y: f32) {
        let c = ((x - self.origin_x) / self.cell_size).floor().clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) / self.cell_size).floor().clamp(0.0, (self.rows - 1) as f32) as usize;
        self.buckets[r * self.cols + c].push(idx);
    }

    #[inline]
    pub fn for_each_neighbor<F: FnMut(usize)>(&self, x: f32, y: f32, mut f: F) {
        let cx = ((x - self.origin_x) / self.cell_size).floor().clamp(0.0, (self.cols - 1) as f32) as isize;
        let cy = ((y - self.origin_y) / self.cell_size).floor().clamp(0.0, (self.rows - 1) as f32) as isize;
        for dr in -1..=1 {
            let nr = cy + dr;
            if nr < 0 || nr >= self.rows as isize {
                continue;
            }
            for dc in -1..=1 {
                let nc = cx + dc;
                if nc < 0 || nc >= self.cols as isize {
                    continue;
                }
                for &idx in &self.buckets[nr as usize * self.cols + nc as usize] {
                    f(idx);
                }
            }
        }
    }
}

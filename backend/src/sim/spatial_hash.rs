/// Zero-allocation O(N) 2D spatial hash grid using a flat intrusive linked list (`head` + `next`).
/// Only cells touched during the current frame are cleared, making `clear()` O(occupied_cells)
/// instead of O(cols * rows) and eliminating thousands of per-bucket `Vec` pointer chases.
#[derive(Debug, Clone)]
pub struct SpatialHash {
    pub origin_x: f32,
    pub origin_y: f32,
    pub cols: usize,
    pub rows: usize,
    inv_cell_size: f32,
    head: Vec<i32>,
    next: Vec<i32>,
    touched: Vec<usize>,
}

impl SpatialHash {
    pub fn new(origin_x: f32, origin_y: f32, world_w: f32, world_h: f32, cell_size: f32) -> Self {
        let cols = (world_w / cell_size).ceil().max(1.0) as usize;
        let rows = (world_h / cell_size).ceil().max(1.0) as usize;
        let n_cells = cols * rows;
        Self {
            origin_x,
            origin_y,
            cols,
            rows,
            inv_cell_size: 1.0 / cell_size,
            head: vec![-1; n_cells],
            next: Vec::with_capacity(4096),
            touched: Vec::with_capacity(2048),
        }
    }

    #[inline]
    pub fn clear(&mut self) {
        for &cell in &self.touched {
            self.head[cell] = -1;
        }
        self.touched.clear();
        self.next.clear();
    }

    #[inline]
    pub fn prepare(&mut self, agent_capacity: usize) {
        self.clear();
        if self.next.len() < agent_capacity {
            self.next.resize(agent_capacity, -1);
        }
    }

    #[inline]
    pub fn insert(&mut self, idx: usize, x: f32, y: f32) {
        if idx >= self.next.len() {
            self.next.resize(idx + 1, -1);
        }
        let c = ((x - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.rows - 1) as f32) as usize;
        let cell = r * self.cols + c;
        let prev_head = self.head[cell];
        if prev_head < 0 {
            self.touched.push(cell);
        }
        self.next[idx] = prev_head;
        self.head[cell] = idx as i32;
    }

    #[inline]
    pub fn for_each_neighbor<F: FnMut(usize)>(&self, x: f32, y: f32, mut f: F) {
        let cx = ((x - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.cols - 1) as f32) as isize;
        let cy = ((y - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, (self.rows - 1) as f32) as isize;
        let r_min = (cy - 1).max(0) as usize;
        let r_max = (cy + 1).min(self.rows as isize - 1) as usize;
        let c_min = (cx - 1).max(0) as usize;
        let c_max = (cx + 1).min(self.cols as isize - 1) as usize;

        for nr in r_min..=r_max {
            let row_off = nr * self.cols;
            for nc in c_min..=c_max {
                let mut cur = self.head[row_off + nc];
                while cur >= 0 {
                    let u = cur as usize;
                    f(u);
                    cur = self.next[u];
                }
            }
        }
    }

    /// Query all inserted indices in cells overlapping `[x - radius, x + radius] x [y - radius, y + radius]`.
    #[inline]
    pub fn for_each_in_radius<F: FnMut(usize)>(&self, x: f32, y: f32, radius: f32, mut f: F) {
        if self.cols == 0 || self.rows == 0 {
            return;
        }
        let max_c = (self.cols - 1) as f32;
        let max_r = (self.rows - 1) as f32;
        let c_min = ((x - radius - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, max_c) as usize;
        let c_max = ((x + radius - self.origin_x) * self.inv_cell_size)
            .floor()
            .clamp(0.0, max_c) as usize;
        let r_min = ((y - radius - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, max_r) as usize;
        let r_max = ((y + radius - self.origin_y) * self.inv_cell_size)
            .floor()
            .clamp(0.0, max_r) as usize;

        for nr in r_min..=r_max {
            let row_off = nr * self.cols;
            for nc in c_min..=c_max {
                let mut cur = self.head[row_off + nc];
                while cur >= 0 {
                    let u = cur as usize;
                    f(u);
                    cur = self.next[u];
                }
            }
        }
    }
}

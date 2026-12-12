use crate::model::{FestivalLayout, GateKind, Vec2};

#[derive(Debug, Clone, Copy)]
pub struct OrientedBox {
    pub cx: f32,
    pub cy: f32,
    pub half_w: f32,
    pub half_h: f32,
    pub cos_r: f32,
    pub sin_r: f32,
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
    pub blocked: Vec<bool>,
    pub fence_segments: Vec<(Vec2, Vec2)>,
    pub stage_boxes: Vec<OrientedBox>,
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
        let mut blocked = vec![false; cols * rows];

        // Rasterize rotated stage footprints as solid obstacles
        let mut stage_boxes = Vec::with_capacity(layout.stages.len());
        for s in &layout.stages {
            let cx = s.x + s.width * 0.5;
            let cy = s.y + s.height * 0.5;
            let half_w = s.width * 0.5;
            let half_h = s.height * 0.5;
            let obb = OrientedBox {
                cx,
                cy,
                half_w,
                half_h,
                cos_r: s.rotation.cos(),
                sin_r: s.rotation.sin(),
            };
            stage_boxes.push(obb);

            let bound_r = (half_w * half_w + half_h * half_h).sqrt();
            let min_c = (((cx - bound_r - origin_x) / cell_size).floor().max(0.0) as usize).min(cols - 1);
            let max_c = (((cx + bound_r - origin_x) / cell_size).ceil().max(0.0) as usize).min(cols);
            let min_r = (((cy - bound_r - origin_y) / cell_size).floor().max(0.0) as usize).min(rows - 1);
            let max_r = (((cy + bound_r - origin_y) / cell_size).ceil().max(0.0) as usize).min(rows);
            for r in min_r..max_r {
                let wy = origin_y + (r as f32 + 0.5) * cell_size;
                for c in min_c..max_c {
                    let wx = origin_x + (c as f32 + 0.5) * cell_size;
                    let dx = wx - cx;
                    let dy = wy - cy;
                    let lx = dx * obb.cos_r + dy * obb.sin_r;
                    let ly = -dx * obb.sin_r + dy * obb.cos_r;
                    if lx.abs() <= half_w && ly.abs() <= half_h {
                        blocked[r * cols + c] = true;
                    }
                }
            }
        }

        // Rasterize fences as solid lines
        let mut fence_segments = Vec::new();
        for fence in &layout.fences {
            for pair in fence.points.windows(2) {
                let a = pair[0];
                let b = pair[1];
                fence_segments.push((a, b));
                rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, b);
            }
        }

        // VIP Entrance gates:
        // - For General Admission (`allow_vip_pass == false`): solid barrier across the gate width!
        // - For VIP attendees (`allow_vip_pass == true`): carves an open passable doorway (even through fences)!
        for gate in &layout.gates {
            if gate.kind != GateKind::VipEntrance {
                continue;
            }
            let half_w = (gate.width * 0.5).max(2.0);
            let dir_x = -gate.rotation.sin();
            let dir_y = gate.rotation.cos();
            let a = Vec2::new(gate.x - dir_x * half_w, gate.y - dir_y * half_w);
            let b = Vec2::new(gate.x + dir_x * half_w, gate.y + dir_y * half_w);

            if !allow_vip_pass {
                // Block GA attendees from entering through the VIP entrance
                fence_segments.push((a, b));
                rasterize_segment(&mut blocked, cols, rows, origin_x, origin_y, cell_size, a, b);
            } else {
                // Carve an open doorway on the VIP nav grid so VIPs can walk right through!
                let carve_r = half_w + 1.2;
                let min_c = (((gate.x - carve_r - origin_x) / cell_size).floor().max(0.0) as usize).min(cols - 1);
                let max_c = (((gate.x + carve_r - origin_x) / cell_size).ceil().max(0.0) as usize).min(cols);
                let min_r = (((gate.y - carve_r - origin_y) / cell_size).floor().max(0.0) as usize).min(rows - 1);
                let max_r = (((gate.y + carve_r - origin_y) / cell_size).ceil().max(0.0) as usize).min(rows);
                for r in min_r..max_r {
                    let wy = origin_y + (r as f32 + 0.5) * cell_size;
                    for c in min_c..max_c {
                        let wx = origin_x + (c as f32 + 0.5) * cell_size;
                        if dist_to_seg(Vec2::new(wx, wy), a, b) <= 1.6 {
                            blocked[r * cols + c] = false;
                        }
                    }
                }
                // Also remove fence segments that overlap the VIP doorway for VIP physics
                fence_segments.retain(|&(fa, fb)| {
                    let mid = Vec2::new((fa.x + fb.x) * 0.5, (fa.y + fb.y) * 0.5);
                    dist_to_seg(mid, a, b) > 1.8 && dist_to_seg(Vec2::new(gate.x, gate.y), fa, fb) > 1.8
                });
            }
        }

        // Collect active land polygons (multiple `lands` if present, else fallback to `site_boundary`)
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

        // Block cells outside ALL land parcels & add perimeter walls for each land parcel
        if !land_polys.is_empty() {
            for r in 0..rows {
                let wy = origin_y + (r as f32 + 0.5) * cell_size;
                for c in 0..cols {
                    let wx = origin_x + (c as f32 + 0.5) * cell_size;
                    let inside_any = land_polys.iter().any(|poly| point_in_polygon(wx, wy, poly));
                    if !inside_any {
                        blocked[r * cols + c] = true;
                    }
                }
            }
            for poly in &land_polys {
                for i in 0..poly.len() {
                    let a = poly[i];
                    let b = poly[(i + 1) % poly.len()];
                    fence_segments.push((a, b));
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
            blocked,
            fence_segments,
            stage_boxes,
        }
    }

    #[inline]
    pub fn is_blocked(&self, c: usize, r: usize) -> bool {
        if c >= self.cols || r >= self.rows {
            return true;
        }
        self.blocked[r * self.cols + c]
    }

    #[cfg(test)]
    #[inline]
    pub fn world_to_cell(&self, x: f32, y: f32) -> (usize, usize) {
        let c = ((x - self.origin_x) / self.cell_size).floor().clamp(0.0, (self.cols - 1) as f32) as usize;
        let r = ((y - self.origin_y) / self.cell_size).floor().clamp(0.0, (self.rows - 1) as f32) as usize;
        (c, r)
    }

    /// Push a circular agent out of any fence segments and stage bodies.
    /// Returns the total wall contact force magnitude (useful for crush stress).
    pub fn resolve_obstacles(&self, pos: &mut Vec2, radius: f32) -> f32 {
        let mut contact_pressure = 0.0f32;

        // World bounds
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

        // Fence segments (thickness 0.35m)
        let fence_min_dist = radius + 0.35;
        let fence_min_dist_sq = fence_min_dist * fence_min_dist;
        for &(a, b) in &self.fence_segments {
            let closest = closest_point_on_segment(*pos, a, b);
            let dx = pos.x - closest.x;
            let dy = pos.y - closest.y;
            let dist_sq = dx * dx + dy * dy;
            if dist_sq < fence_min_dist_sq {
                let dist = dist_sq.sqrt();
                let (nx, ny) = if dist > 1e-4 {
                    (dx / dist, dy / dist)
                } else {
                    // Fallback perpendicular to segment
                    let seg = Vec2::new(b.x - a.x, b.y - a.y).normalized();
                    (-seg.y, seg.x)
                };
                let overlap = fence_min_dist - dist;
                pos.x += nx * overlap;
                pos.y += ny * overlap;
                contact_pressure += overlap;
            }
        }

        // Oriented (rotated) stage boxes
        for obb in &self.stage_boxes {
            let dx = pos.x - obb.cx;
            let dy = pos.y - obb.cy;
            let mut lx = dx * obb.cos_r + dy * obb.sin_r;
            let mut ly = -dx * obb.sin_r + dy * obb.cos_r;

            let clamped_x = lx.clamp(-obb.half_w, obb.half_w);
            let clamped_y = ly.clamp(-obb.half_h, obb.half_h);
            let diff_x = lx - clamped_x;
            let diff_y = ly - clamped_y;
            let dist_sq = diff_x * diff_x + diff_y * diff_y;

            if dist_sq < radius * radius {
                if dist_sq > 1e-6 {
                    let dist = dist_sq.sqrt();
                    let overlap = radius - dist;
                    lx += (diff_x / dist) * overlap;
                    ly += (diff_y / dist) * overlap;
                    contact_pressure += overlap;
                } else {
                    let pen_x = obb.half_w - lx.abs();
                    let pen_y = obb.half_h - ly.abs();
                    if pen_x < pen_y {
                        lx = if lx >= 0.0 { obb.half_w + radius } else { -obb.half_w - radius };
                    } else {
                        ly = if ly >= 0.0 { obb.half_h + radius } else { -obb.half_h - radius };
                    }
                    contact_pressure += radius;
                }
                // Transform back to world coordinates
                pos.x = obb.cx + lx * obb.cos_r - ly * obb.sin_r;
                pos.y = obb.cy + lx * obb.sin_r + ly * obb.cos_r;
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
fn dist_to_seg(p: Vec2, a: Vec2, b: Vec2) -> f32 {
    let c = closest_point_on_segment(p, a, b);
    ((p.x - c.x) * (p.x - c.x) + (p.y - c.y) * (p.y - c.y)).sqrt()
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

fn point_in_polygon(x: f32, y: f32, poly: &[Vec2]) -> bool {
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

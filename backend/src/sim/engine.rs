use std::collections::HashMap;

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::model::{
    AdSpotKind, EntityCount, FenceKind, FestivalLayout, FestivalScenario, GateKind, GuardMode,
    GuardRole, IncidentMarker, StageKind, TelemetrySnapshot, Vec2,
};
use crate::sim::flow_field::{
    goal_cells_around_stage, goal_cells_disk, has_line_of_sight, shortest_path_waypoint, FlowField,
};
use crate::sim::grid::{dist_to_seg, point_in_polygon, NavGrid};
use crate::sim::metrics::DensityTracker;
use crate::sim::spatial_hash::SpatialHash;

const AGENT_RADIUS: f32 = 0.32;
const NAV_CELL_SIZE: f32 = 1.0;
const DENSITY_CELL_SIZE: f32 = 2.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AgentGoal {
    GateQueue(usize),
    CheckpointQueue(usize),
    FenceQueue(usize),
    Stage(usize),
    AdSpot(usize),
    Explore(Vec2),
    Exit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentState {
    Walking = 0,
    AtAdSpot = 1,
    AtRisk = 2,
    Injured = 3,
    Evacuating = 4,
    Queuing = 5,
    CalmingDown = 6,
}

#[derive(Debug, Clone)]
pub struct ActiveIncident {
    pub pos: Vec2,
    pub kind: &'static str,
    pub radius: f32,
    pub remaining: f32,
}

#[derive(Debug, Clone)]
pub struct Agent {
    pub pos: Vec2,
    pub vel: Vec2,
    pub goal: AgentGoal,
    pub state: AgentState,
    /// 0.0 = very easygoing, 1.0 = very difficult
    pub personality: f32,
    pub desired_speed: f32,
    pub push_aggression: f32,
    pub guard_compliance: f32,
    pub ad_receptiveness: f32,
    pub crush_stress: f32,
    pub dwell_timer: f32,
    pub ad_cooldown: f32,
    pub queue_cooldown: f32,
    pub queue_slot: u32,
    pub group_id: u32,
    pub wander_phase: f32,
    pub heading_bias: f32,
    pub interest_timer: f32,
    pub last_bored_ad: Option<usize>,
    pub pause_timer: f32,
    pub stuck_timer: f32,
    pub nav_waypoint: Option<Vec2>,
    pub nav_repath_timer: f32,
    /// 0.0 = rowdy (enjoys packed crowds), 1.0 = peaceful (prefers calm open spaces)
    pub peace_index: f32,
    /// 0.0 = miserable (may leave early), 1.0 = having a great time
    pub enjoyment: f32,
    pub is_vip: bool,
    pub exited: bool,
    /// Attractions: true once the attendee reached the attraction and joined its line
    pub ad_joined: bool,
    /// Attractions: seconds spent waiting in line (drives balking when the wait is too long)
    pub ad_wait: f32,
}

impl Agent {
    pub fn is_difficult(&self) -> bool {
        self.personality >= 0.66
    }

    pub fn is_easygoing(&self) -> bool {
        self.personality < 0.34
    }
}

/// Per-guard navigation memory: cached A* waypoint + progress tracking for stuck detection.
#[derive(Debug, Clone, Copy)]
pub struct GuardNav {
    target: Vec2,
    waypoint: Option<Vec2>,
    repath: f32,
    best_dist: f32,
    stall_timer: f32,
}

impl Default for GuardNav {
    fn default() -> Self {
        Self {
            target: Vec2::new(f32::NAN, f32::NAN),
            waypoint: None,
            repath: 0.0,
            best_dist: f32::INFINITY,
            stall_timer: 0.0,
        }
    }
}

impl GuardNav {
    /// Track progress toward `target`; returns seconds without meaningful progress.
    fn track_progress(&mut self, gpos: Vec2, target: Vec2, dt: f32) -> f32 {
        let moved_target = !self.target.x.is_finite() || (self.target.x - target.x).hypot(self.target.y - target.y) > 2.0;
        let d = (target.x - gpos.x).hypot(target.y - gpos.y);
        if moved_target {
            self.target = target;
            self.waypoint = None;
            self.repath = 0.0;
            self.best_dist = d;
            self.stall_timer = 0.0;
        } else if d < self.best_dist - 0.5 {
            self.best_dist = d;
            self.stall_timer = 0.0;
        } else {
            self.stall_timer += dt;
        }
        self.stall_timer
    }
}

/// Move a staff member (guard / medic) toward `target`.
/// Prefers a precomputed flow field (guaranteed path, never stuck in dead ends), then cached
/// full-grid A*, and always walks straight when there is a clear line of sight.
fn staff_move(
    grid: &NavGrid,
    nav: &mut GuardNav,
    field: Option<&FlowField>,
    gpos: &mut Vec2,
    target: Vec2,
    speed: f32,
    dt: f32,
) {
    let direct = (target.x - gpos.x).hypot(target.y - gpos.y);
    if direct <= 1e-4 {
        return;
    }
    nav.repath -= dt;
    let steer = if has_line_of_sight(grid, *gpos, target) {
        nav.waypoint = None;
        target
    } else if let Some(ff) = field.filter(|f| f.sample_dist(gpos.x, gpos.y).is_finite()) {
        let d = ff.sample_dir(gpos.x, gpos.y);
        if d.x == 0.0 && d.y == 0.0 {
            target
        } else {
            // Steer toward the centre of the next downhill cell (avoids grinding on fence corners)
            let c = ((gpos.x - grid.origin_x) / grid.cell_size).floor() + d.x.signum() * (d.x.abs() > 0.3) as i32 as f32;
            let r = ((gpos.y - grid.origin_y) / grid.cell_size).floor() + d.y.signum() * (d.y.abs() > 0.3) as i32 as f32;
            Vec2::new(
                grid.origin_x + (c + 0.5) * grid.cell_size,
                grid.origin_y + (r + 0.5) * grid.cell_size,
            )
        }
    } else {
        let need = nav.repath <= 0.0
            || nav
                .waypoint
                .map(|w| (w.x - gpos.x).hypot(w.y - gpos.y) < 0.6)
                .unwrap_or(true);
        if need {
            nav.waypoint = shortest_path_waypoint(grid, *gpos, target, grid.cols * grid.rows);
            nav.repath = 0.6;
        }
        nav.waypoint.unwrap_or(target)
    };
    let to_x = steer.x - gpos.x;
    let to_y = steer.y - gpos.y;
    let dist = (to_x * to_x + to_y * to_y).sqrt();
    if dist <= 1e-4 {
        return;
    }
    let step = (speed * dt).min(dist.max(0.05)).min(direct);
    gpos.x += to_x / dist * step;
    gpos.y += to_y / dist * step;
    grid.resolve_obstacles(gpos, AGENT_RADIUS * 1.25);
}

pub struct SimEngine {
    pub layout: FestivalLayout,
    pub nav_grid: NavGrid,
    pub vip_nav_grid: NavGrid,
    pub stage_fields: Vec<FlowField>,
    pub vip_stage_fields: Vec<FlowField>,
    pub ad_fields: Vec<FlowField>,
    pub exit_field: Option<FlowField>,
    pub walkable_cells: Vec<Vec2>,
    pub border_spawn_points: Vec<Vec2>,
    pub spatial_hash: SpatialHash,
    pub density: DensityTracker,
    pub agents: Vec<Agent>,
    /// Live dynamic positions of guards (patrolling & moving toward nearby bottlenecks)
    pub guard_positions: Vec<Vec2>,
    guard_route_indices: Vec<usize>,
    guard_route_forward: Vec<bool>,
    /// Stable `queue_slot` ticket of the injured patient currently carried (Alarm/Patrol) or treated (Static)
    medic_carrying_ticket: Vec<Option<u32>>,
    guard_wander_targets: Vec<Option<Vec2>>,
    /// Flow field toward each Static Medic post (indexed by guard index; None for other roles).
    /// Built on the staff grid so medics can always find the way back to a first-aid tent.
    medic_post_fields: Vec<Option<FlowField>>,
    guard_nav: Vec<GuardNav>,
    /// Patient a medic gave up on because it could not reach them: (ticket, seconds left)
    medic_skip: Vec<Option<(u32, f32)>>,
    /// Seconds a carrying medic has made no progress toward a post
    medic_carry_stall: Vec<f32>,
    /// Attractions: people being served right now / waiting in line / still walking there
    ad_served: Vec<usize>,
    ad_waiting: Vec<usize>,
    ad_incoming: Vec<usize>,
    /// People currently heading to / watching each stage
    stage_load: Vec<usize>,

    pub tick: u64,
    pub sim_time_sec: f32,
    pub current_day: u32,
    day_spawned: usize,
    pub running: bool,
    pub evacuating: bool,
    pub panic_epicenter: Option<Vec2>,
    scenario_timer: f32,
    pub incidents: Vec<ActiveIncident>,
    pub early_leavers: usize,
    incident_cooldown: f32,

    pub peak_density: f32,
    pub injured_count: usize,
    pub treated_count: usize,
    pub at_risk_count: usize,
    pub queued_count: usize,
    pub ad_spot_visits: usize,
    pub ad_spot_visits_easygoing: usize,
    pub ad_spot_visits_difficult: usize,

    spawn_accumulators: Vec<f32>,
    fence_spawn_accumulators: Vec<f32>,
    border_spawn_accumulator: f32,
    gate_service_accumulators: Vec<f32>,
    fence_service_accumulators: Vec<f32>,
    gate_entry_counts: Vec<usize>,
    fence_entry_counts: Vec<usize>,
    next_queue_ticket: u32,
    next_group_id: u32,
    spawn_group_id: u32,
    spawn_group_remaining: usize,
    spawn_group_anchor: Option<Vec2>,
    spawn_group_goal: Option<AgentGoal>,
    rng: StdRng,
}

impl SimEngine {
    pub fn new(layout: FestivalLayout) -> Self {
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(42);
        Self::with_seed(layout, seed)
    }

    pub fn with_seed(layout: FestivalLayout, seed: u64) -> Self {
        let nav_grid = NavGrid::from_layout(&layout, NAV_CELL_SIZE);
        let vip_nav_grid = NavGrid::from_layout_with_vip(&layout, NAV_CELL_SIZE, true);
        let spatial_hash = SpatialHash::new(
            nav_grid.origin_x,
            nav_grid.origin_y,
            nav_grid.world_w,
            nav_grid.world_h,
            2.6,
        );
        let density = DensityTracker::new(
            nav_grid.origin_x,
            nav_grid.origin_y,
            nav_grid.world_w,
            nav_grid.world_h,
            DENSITY_CELL_SIZE,
        );
        let spawn_accumulators = vec![0.0; layout.gates.len()];
        let fence_spawn_accumulators = vec![0.0; layout.fences.len()];
        let gate_service_accumulators = vec![0.0; layout.gates.len()];
        let fence_service_accumulators = vec![0.0; layout.fences.len()];
        let gate_entry_counts = vec![0; layout.gates.len()];
        let fence_entry_counts = vec![0; layout.fences.len()];
        let guard_positions: Vec<Vec2> = layout.guards.iter().map(|g| Vec2::new(g.x, g.y)).collect();
        let guard_route_indices = vec![1usize; layout.guards.len()];
        let guard_route_forward = vec![true; layout.guards.len()];
        let medic_carrying_ticket = vec![None; layout.guards.len()];
        let guard_wander_targets = vec![None; layout.guards.len()];

        let mut engine = Self {
            layout,
            nav_grid,
            vip_nav_grid,
            stage_fields: Vec::new(),
            vip_stage_fields: Vec::new(),
            ad_fields: Vec::new(),
            exit_field: None,
            walkable_cells: Vec::new(),
            border_spawn_points: Vec::new(),
            spatial_hash,
            density,
            agents: Vec::new(),
            guard_positions,
            guard_route_indices,
            guard_route_forward,
            medic_carrying_ticket,
            guard_wander_targets,
            medic_post_fields: Vec::new(),
            guard_nav: Vec::new(),
            medic_skip: Vec::new(),
            medic_carry_stall: Vec::new(),
            ad_served: Vec::new(),
            ad_waiting: Vec::new(),
            ad_incoming: Vec::new(),
            stage_load: Vec::new(),
            tick: 0,
            sim_time_sec: 0.0,
            current_day: 1,
            day_spawned: 0,
            running: false,
            evacuating: false,
            panic_epicenter: None,
            scenario_timer: 0.0,
            incidents: Vec::new(),
            early_leavers: 0,
            incident_cooldown: 22.0,
            peak_density: 0.0,
            injured_count: 0,
            treated_count: 0,
            at_risk_count: 0,
            queued_count: 0,
            ad_spot_visits: 0,
            ad_spot_visits_easygoing: 0,
            ad_spot_visits_difficult: 0,
            spawn_accumulators,
            fence_spawn_accumulators,
            border_spawn_accumulator: 0.0,
            gate_service_accumulators,
            fence_service_accumulators,
            gate_entry_counts,
            fence_entry_counts,
            next_queue_ticket: 1,
            next_group_id: 1,
            spawn_group_id: 0,
            spawn_group_remaining: 0,
            spawn_group_anchor: None,
            spawn_group_goal: None,
            rng: StdRng::seed_from_u64(seed),
        };
        engine.rebuild_navigation();
        engine
    }

    pub fn load_layout(&mut self, layout: FestivalLayout) {
        self.layout = layout;
        self.reset();
    }

    pub fn reset(&mut self) {
        self.agents.clear();
        self.tick = 0;
        self.sim_time_sec = 0.0;
        self.current_day = 1;
        self.day_spawned = 0;
        self.evacuating = false;
        self.panic_epicenter = None;
        self.scenario_timer = 0.0;
        self.incidents.clear();
        self.early_leavers = 0;
        self.incident_cooldown = 22.0;
        self.peak_density = 0.0;
        self.injured_count = 0;
        self.treated_count = 0;
        self.at_risk_count = 0;
        self.queued_count = 0;
        self.ad_spot_visits = 0;
        self.ad_spot_visits_easygoing = 0;
        self.ad_spot_visits_difficult = 0;
        self.spawn_accumulators = vec![0.0; self.layout.gates.len()];
        self.fence_spawn_accumulators = vec![0.0; self.layout.fences.len()];
        self.border_spawn_accumulator = 0.0;
        self.gate_service_accumulators = vec![0.0; self.layout.gates.len()];
        self.fence_service_accumulators = vec![0.0; self.layout.fences.len()];
        self.gate_entry_counts = vec![0; self.layout.gates.len()];
        self.fence_entry_counts = vec![0; self.layout.fences.len()];
        self.guard_positions = self.layout.guards.iter().map(|g| Vec2::new(g.x, g.y)).collect();
        self.guard_route_indices = vec![1usize; self.layout.guards.len()];
        self.guard_route_forward = vec![true; self.layout.guards.len()];
        self.medic_carrying_ticket = vec![None; self.layout.guards.len()];
        self.guard_wander_targets = vec![None; self.layout.guards.len()];
        self.guard_nav = vec![GuardNav::default(); self.layout.guards.len()];
        self.medic_skip = vec![None; self.layout.guards.len()];
        self.medic_carry_stall = vec![0.0; self.layout.guards.len()];
        self.next_queue_ticket = 1;
        self.next_group_id = 1;
        self.spawn_group_id = 0;
        self.spawn_group_remaining = 0;
        self.spawn_group_anchor = None;
        self.spawn_group_goal = None;
        self.rebuild_navigation();
        self.spatial_hash = SpatialHash::new(
            self.nav_grid.origin_x,
            self.nav_grid.origin_y,
            self.nav_grid.world_w,
            self.nav_grid.world_h,
            2.6,
        );
        self.density = DensityTracker::new(
            self.nav_grid.origin_x,
            self.nav_grid.origin_y,
            self.nav_grid.world_w,
            self.nav_grid.world_h,
            DENSITY_CELL_SIZE,
        );
    }

    pub fn rebuild_navigation(&mut self) {
        self.nav_grid = NavGrid::from_layout(&self.layout, NAV_CELL_SIZE);
        self.vip_nav_grid = NavGrid::from_layout_with_vip(&self.layout, NAV_CELL_SIZE, true);

        // Stage audience flow fields (GA grid blocks VIP fences; VIP grid passes through VIP fences)
        self.stage_fields = self
            .layout
            .stages
            .iter()
            .map(|s| {
                let goals = goal_cells_around_stage(&self.nav_grid, s.x, s.y, s.width, s.height, 6.5);
                FlowField::build(&self.nav_grid, &goals)
            })
            .collect();

        self.vip_stage_fields = self
            .layout
            .stages
            .iter()
            .map(|s| {
                let goals = goal_cells_around_stage(&self.vip_nav_grid, s.x, s.y, s.width, s.height, 6.5);
                FlowField::build(&self.vip_nav_grid, &goals)
            })
            .collect();

        // Advertised spot flow fields
        self.ad_fields = self
            .layout
            .ad_spots
            .iter()
            .map(|a| {
                let goals = goal_cells_disk(&self.nav_grid, a.x, a.y, (a.radius * 0.35).max(3.0));
                FlowField::build(&self.nav_grid, &goals)
            })
            .collect();

        // Exit flow field (all exit gates and parking lots combined, fallback to entrance gates)
        let mut exit_goals = Vec::new();
        for g in &self.layout.gates {
            if matches!(g.kind, GateKind::Exit | GateKind::Parking) {
                exit_goals.extend(goal_cells_disk(&self.nav_grid, g.x, g.y, (g.width * 0.5).max(2.5)));
            }
        }
        if exit_goals.is_empty() {
            for g in &self.layout.gates {
                exit_goals.extend(goal_cells_disk(&self.nav_grid, g.x, g.y, (g.width * 0.5).max(2.5)));
            }
        }
        self.exit_field = if exit_goals.is_empty() {
            None
        } else {
            Some(FlowField::build(&self.nav_grid, &exit_goals))
        };

        // Staff route fields toward every Static Medic (first-aid post). Staff may pass VIP fences.
        self.medic_post_fields = self
            .layout
            .guards
            .iter()
            .map(|g| {
                if g.role != GuardRole::MedicStatic {
                    return None;
                }
                let mut goals = goal_cells_disk(&self.vip_nav_grid, g.x, g.y, 3.0);
                if goals.is_empty() {
                    // Post dropped inside an obstacle: use the nearest walkable cells instead
                    goals = goal_cells_disk(&self.vip_nav_grid, g.x, g.y, 6.0);
                }
                if goals.is_empty() {
                    return None;
                }
                Some(FlowField::build(&self.vip_nav_grid, &goals))
            })
            .collect();

        // Cache walkable cell centers for fast O(1) Exploration Mode wandering targets
        self.walkable_cells.clear();
        for r in 0..self.nav_grid.rows {
            for c in 0..self.nav_grid.cols {
                if !self.nav_grid.is_blocked(c, r) {
                    let wx = self.nav_grid.origin_x + (c as f32 + 0.5) * self.nav_grid.cell_size;
                    let wy = self.nav_grid.origin_y + (r as f32 + 0.5) * self.nav_grid.cell_size;
                    self.walkable_cells.push(Vec2::new(wx, wy));
                }
            }
        }

        // Cache walkable spawn points along the borders/perimeter of the land parcel(s)
        self.border_spawn_points.clear();
        let mut land_polys: Vec<Vec<Vec2>> = if !self.layout.lands.is_empty() {
            self.layout
                .lands
                .iter()
                .filter(|l| l.points.len() >= 3)
                .map(|l| l.points.clone())
                .collect()
        } else if self.layout.site_boundary.len() >= 3 {
            vec![self.layout.site_boundary.clone()]
        } else {
            let ox = self.nav_grid.origin_x;
            let oy = self.nav_grid.origin_y;
            let w = self.nav_grid.world_w;
            let h = self.nav_grid.world_h;
            vec![vec![
                Vec2::new(ox, oy),
                Vec2::new(ox + w, oy),
                Vec2::new(ox + w, oy + h),
                Vec2::new(ox, oy + h),
            ]]
        };

        let mut all_border_pts = Vec::new();
        for poly in land_polys.drain(..) {
            for i in 0..poly.len() {
                let a = poly[i];
                let b = poly[(i + 1) % poly.len()];
                let dx = b.x - a.x;
                let dy = b.y - a.y;
                let len = (dx * dx + dy * dy).sqrt();
                if len < 1.0 {
                    continue;
                }
                let nx = -dy / len;
                let ny = dx / len;
                let steps = (len / 3.0).ceil().max(1.0) as usize;
                for s in 0..steps {
                    let t = (s as f32 + 0.5) / steps as f32;
                    let px = a.x + dx * t;
                    let py = a.y + dy * t;
                    // Nudge inward by 1.5m into the land polygon
                    let cand1 = Vec2::new(px + nx * 1.5, py + ny * 1.5);
                    let cand2 = Vec2::new(px - nx * 1.5, py - ny * 1.5);
                    let chosen = if point_in_polygon(cand1.x, cand1.y, &poly) {
                        Some(cand1)
                    } else if point_in_polygon(cand2.x, cand2.y, &poly) {
                        Some(cand2)
                    } else {
                        None
                    };
                    if let Some(p) = chosen {
                        let c = ((p.x - self.nav_grid.origin_x) / self.nav_grid.cell_size).floor() as isize;
                        let r = ((p.y - self.nav_grid.origin_y) / self.nav_grid.cell_size).floor() as isize;
                        if c >= 0
                            && r >= 0
                            && (c as usize) < self.nav_grid.cols
                            && (r as usize) < self.nav_grid.rows
                            && !self.nav_grid.is_blocked(c as usize, r as usize)
                        {
                            all_border_pts.push(p);
                        }
                    }
                }
            }
        }
        // Prefer border points that can reach at least one stage (e.g. through Queue openings)
        if !self.stage_fields.is_empty() {
            let reachable: Vec<Vec2> = all_border_pts
                .iter()
                .copied()
                .filter(|p| self.stage_fields.iter().any(|ff| ff.sample_dist(p.x, p.y).is_finite()))
                .collect();
            if !reachable.is_empty() {
                self.border_spawn_points = reachable;
            } else {
                self.border_spawn_points = all_border_pts;
            }
        } else {
            self.border_spawn_points = all_border_pts;
        }
    }

    /// Update an advertised spot live without resetting the crowd.
    pub fn update_ad_spot(&mut self, id: &str, active: Option<bool>, pull_strength: Option<f32>) {
        if let Some(ad) = self.layout.ad_spots.iter_mut().find(|a| a.id == id) {
            if let Some(act) = active {
                ad.active = act;
            }
            if let Some(pull) = pull_strength {
                ad.pull_strength = pull.clamp(0.0, 1.0);
            }
        }
    }

    /// Toggle a stage live without resetting the crowd; reassigns agents if needed.
    pub fn toggle_stage(&mut self, id: &str, active: bool) {
        if let Some(stage) = self.layout.stages.iter_mut().find(|s| s.id == id) {
            stage.active = active;
        }
        let active_indices: Vec<usize> = self
            .layout
            .stages
            .iter()
            .enumerate()
            .filter(|(_, s)| s.active)
            .map(|(i, _)| i)
            .collect();
        if active_indices.is_empty() {
            return;
        }
        for agent in &mut self.agents {
            if agent.state == AgentState::Injured {
                continue;
            }
            if let AgentGoal::Stage(idx) = agent.goal {
                if !self.layout.stages.get(idx).map(|s| s.active).unwrap_or(false) {
                    let pick = active_indices[self.rng.gen_range(0..active_indices.len())];
                    agent.goal = AgentGoal::Stage(pick);
                    agent.dwell_timer = 0.0;
                }
            }
        }
    }

    pub fn set_evacuating(&mut self, evacuating: bool) {
        self.evacuating = evacuating;
        if evacuating {
            for agent in &mut self.agents {
                if agent.state != AgentState::Injured {
                    agent.goal = AgentGoal::Exit;
                    agent.state = AgentState::Evacuating;
                    agent.dwell_timer = 0.0;
                }
            }
        } else {
            for i in 0..self.agents.len() {
                if self.agents[i].state != AgentState::Injured {
                    let is_vip = self.agents[i].is_vip;
                    let goal = self.pick_next_goal(is_vip);
                    self.agents[i].goal = goal;
                    self.agents[i].state = AgentState::Walking;
                }
            }
        }
    }

    pub fn set_exploration_mode(&mut self, enabled: bool) {
        self.layout.config.exploration_mode = enabled;
        if self.evacuating {
            return;
        }
        for i in 0..self.agents.len() {
            if self.agents[i].exited || self.agents[i].state == AgentState::Injured {
                continue;
            }
            if matches!(self.agents[i].goal, AgentGoal::GateQueue(_) | AgentGoal::FenceQueue(_)) {
                continue;
            }
            if enabled {
                if self.rng.gen::<f32>() < 0.82 {
                    let target = self.pick_explore_target();
                    self.agents[i].goal = AgentGoal::Explore(target);
                    self.agents[i].dwell_timer = 0.0;
                    self.agents[i].state = AgentState::Walking;
                }
            } else if matches!(self.agents[i].goal, AgentGoal::Explore(_)) {
                let is_vip = self.agents[i].is_vip;
                let goal = self.pick_stage_goal(is_vip);
                self.agents[i].goal = goal;
                self.agents[i].dwell_timer = 0.0;
                self.agents[i].state = AgentState::Walking;
            }
        }
    }

    pub fn set_scenario(&mut self, scenario: FestivalScenario) {
        self.layout.config.scenario = scenario;
        self.scenario_timer = 0.0;
        self.panic_epicenter = None;
        if self.evacuating {
            return;
        }

        match scenario {
            FestivalScenario::Normal => {}
            FestivalScenario::HeadlinerRush => {
                // ~80% of mobile crowd surges toward the primary Main Stage
                let main_idx = self
                    .layout
                    .stages
                    .iter()
                    .position(|s| s.active && s.kind == StageKind::Main)
                    .or_else(|| self.layout.stages.iter().position(|s| s.active));
                if let Some(idx) = main_idx {
                    for a in &mut self.agents {
                        if a.exited
                            || a.state == AgentState::Injured
                            || matches!(a.goal, AgentGoal::GateQueue(_) | AgentGoal::FenceQueue(_))
                        {
                            continue;
                        }
                        if self.rng.gen::<f32>() < 0.80 {
                            a.goal = AgentGoal::Stage(idx);
                            a.dwell_timer = 0.0;
                            a.state = AgentState::Walking;
                        }
                    }
                }
            }
            FestivalScenario::WeatherStorm => {
                // Seek shelter under covered Tent stages (or VIP/any stage canopy)
                let shelter_indices: Vec<usize> = self
                    .layout
                    .stages
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| s.active && s.kind == StageKind::Tent)
                    .map(|(i, _)| i)
                    .collect();
                for i in 0..self.agents.len() {
                    if self.agents[i].exited
                        || self.agents[i].state == AgentState::Injured
                        || matches!(
                            self.agents[i].goal,
                            AgentGoal::GateQueue(_) | AgentGoal::FenceQueue(_)
                        )
                    {
                        continue;
                    }
                    if self.rng.gen::<f32>() < 0.75 {
                        if !shelter_indices.is_empty() {
                            let pick = shelter_indices[self.rng.gen_range(0..shelter_indices.len())];
                            self.agents[i].goal = AgentGoal::Stage(pick);
                        } else if !self.layout.stages.is_empty() {
                            let is_vip = self.agents[i].is_vip;
                            let g = self.pick_stage_goal(is_vip);
                            self.agents[i].goal = g;
                        }
                        self.agents[i].dwell_timer = 0.0;
                        self.agents[i].state = AgentState::Walking;
                    }
                }
            }
            FestivalScenario::StageChangeover => {
                self.trigger_stage_changeover_wave();
            }
            FestivalScenario::PanicStampede => {
                // Place panic epicenter at densest crowd hotspot (or world center)
                let mut best_d = 0.0f32;
                let mut epicenter = Vec2::new(
                    self.nav_grid.origin_x + self.nav_grid.world_w * 0.5,
                    self.nav_grid.origin_y + self.nav_grid.world_h * 0.5,
                );
                for r in 0..self.density.rows {
                    for c in 0..self.density.cols {
                        let d = self.density.densities[r * self.density.cols + c];
                        if d > best_d {
                            best_d = d;
                            epicenter = Vec2::new(
                                self.density.origin_x + (c as f32 + 0.5) * self.density.cell_size,
                                self.density.origin_y + (r as f32 + 0.5) * self.density.cell_size,
                            );
                        }
                    }
                }
                self.panic_epicenter = Some(epicenter);
            }
            FestivalScenario::Heatwave => {
                // Pull a wave of attendees toward active hydration / advertised chill spots
                let active_ads: Vec<usize> = self
                    .layout
                    .ad_spots
                    .iter()
                    .enumerate()
                    .filter(|(_, a)| a.active)
                    .map(|(i, _)| i)
                    .collect();
                if !active_ads.is_empty() {
                    for i in 0..self.agents.len() {
                        if self.agents[i].exited
                            || self.agents[i].state == AgentState::Injured
                            || matches!(
                                self.agents[i].goal,
                                AgentGoal::GateQueue(_) | AgentGoal::FenceQueue(_)
                            )
                        {
                            continue;
                        }
                        if self.rng.gen::<f32>() < 0.35 {
                            // Heat makes people want water/shade, but they still avoid the longest lines
                            let ad_idx = self
                                .pick_attraction(i, None, false)
                                .unwrap_or(active_ads[self.rng.gen_range(0..active_ads.len())]);
                            self.assign_ad_goal(i, ad_idx, 1.3);
                        }
                    }
                }
            }
            FestivalScenario::VipSpillover => {}
        }
    }

    /// Trigger a live "problematic people" event (fight, shoving, or disturbance)
    /// at a difficult/low-peace attendee's location (or densest hotspot).
    pub fn trigger_random_incident(&mut self) {
        let mut pos = Vec2::new(
            self.nav_grid.origin_x + self.nav_grid.world_w * 0.5,
            self.nav_grid.origin_y + self.nav_grid.world_h * 0.5,
        );
        let difficult_indices: Vec<usize> = self
            .agents
            .iter()
            .enumerate()
            .filter(|(_, a)| !a.exited && a.state != AgentState::Injured && a.peace_index < 0.4)
            .map(|(i, _)| i)
            .collect();
        if !difficult_indices.is_empty() {
            let pick = difficult_indices[self.rng.gen_range(0..difficult_indices.len())];
            pos = self.agents[pick].pos;
        } else if !self.agents.is_empty() {
            let pick = self.rng.gen_range(0..self.agents.len());
            pos = self.agents[pick].pos;
        }

        let kinds = ["FIGHT", "SHOVING", "DISTURBANCE"];
        let kind = kinds[self.rng.gen_range(0..kinds.len())];
        if self.incidents.len() >= 4 {
            self.incidents.remove(0);
        }
        self.incidents.push(ActiveIncident {
            pos,
            kind,
            radius: 11.5,
            remaining: 18.0,
        });
    }

    fn trigger_stage_changeover_wave(&mut self) {
        let stage_count = self.layout.stages.len();
        if stage_count >= 2 {
            for i in 0..self.agents.len() {
                if self.agents[i].exited || self.agents[i].state == AgentState::Injured {
                    continue;
                }
                if let AgentGoal::Stage(cur_idx) = self.agents[i].goal {
                    let is_vip = self.agents[i].is_vip;
                    for step in 1..stage_count {
                        let cand = (cur_idx + step) % stage_count;
                        let st = &self.layout.stages[cand];
                        if st.active && (is_vip || st.kind != StageKind::Vip) {
                            self.agents[i].goal = AgentGoal::Stage(cand);
                            self.agents[i].dwell_timer = 0.0;
                            self.agents[i].state = AgentState::Walking;
                            break;
                        }
                    }
                }
            }
        } else if !self.walkable_cells.is_empty() {
            // Single-stage fallback: swap half between stage and exploration walkways
            for i in 0..self.agents.len() {
                if self.agents[i].exited || self.agents[i].state == AgentState::Injured {
                    continue;
                }
                if matches!(self.agents[i].goal, AgentGoal::Stage(_)) && self.rng.gen::<f32>() < 0.5 {
                    let target = self.pick_explore_target();
                    self.agents[i].goal = AgentGoal::Explore(target);
                } else if matches!(self.agents[i].goal, AgentGoal::Explore(_)) {
                    let is_vip = self.agents[i].is_vip;
                    let g = self.pick_stage_goal(is_vip);
                    self.agents[i].goal = g;
                }
            }
        }
    }

    fn pick_explore_target(&mut self) -> Vec2 {
        if !self.walkable_cells.is_empty() {
            let idx = self.rng.gen_range(0..self.walkable_cells.len());
            return self.walkable_cells[idx];
        }
        Vec2::new(
            self.nav_grid.origin_x + self.nav_grid.world_w * 0.5,
            self.nav_grid.origin_y + self.nav_grid.world_h * 0.5,
        )
    }

    fn pick_next_goal(&mut self, is_vip: bool) -> AgentGoal {
        match self.layout.config.scenario {
            FestivalScenario::HeadlinerRush => {
                if self.rng.gen::<f32>() < 0.80 {
                    if let Some(idx) = self
                        .layout
                        .stages
                        .iter()
                        .position(|s| s.active && s.kind == StageKind::Main)
                    {
                        return AgentGoal::Stage(idx);
                    }
                }
            }
            FestivalScenario::WeatherStorm => {
                let tents: Vec<usize> = self
                    .layout
                    .stages
                    .iter()
                    .enumerate()
                    .filter(|(_, s)| s.active && s.kind == StageKind::Tent)
                    .map(|(i, _)| i)
                    .collect();
                if !tents.is_empty() && self.rng.gen::<f32>() < 0.75 {
                    return AgentGoal::Stage(tents[self.rng.gen_range(0..tents.len())]);
                }
            }
            _ => {}
        }
        if self.layout.config.exploration_mode && self.rng.gen::<f32>() < 0.78 {
            return AgentGoal::Explore(self.pick_explore_target());
        }
        self.pick_stage_goal(is_vip)
    }

    fn pick_stage_goal(&mut self, is_vip: bool) -> AgentGoal {
        let mut total_weight = 0.0f32;
        let mut candidates = Vec::new();
        for (i, s) in self.layout.stages.iter().enumerate() {
            if !s.active {
                continue;
            }
            // General admission attendees cannot target VIP-only stages
            if s.kind == StageKind::Vip && !is_vip {
                continue;
            }
            // VIP attendees strongly prefer VIP stages when present
            let vip_boost = if is_vip && s.kind == StageKind::Vip { 3.5 } else { 1.0 };
            // Packed stages lose appeal: past ~75% of capacity people start picking other stages
            let load = self.stage_load.get(i).copied().unwrap_or(0) as f32;
            let occ = load / (s.capacity.max(1) as f32);
            let crowd_factor = if occ < 0.75 { 1.0 } else { (1.0 - (occ - 0.75) * 2.5).max(0.05) };
            let w = s.popularity.max(0.1) * vip_boost * crowd_factor;
            total_weight += w;
            candidates.push((i, total_weight));
        }
        if candidates.is_empty() {
            if let Some((idx, _)) = self
                .layout
                .stages
                .iter()
                .enumerate()
                .find(|(_, s)| is_vip || s.kind != StageKind::Vip)
            {
                return AgentGoal::Stage(idx);
            }
            return AgentGoal::Exit;
        }
        let r = self.rng.gen_range(0.0..total_weight);
        for &(idx, cum) in &candidates {
            if r <= cum {
                return AgentGoal::Stage(idx);
            }
        }
        AgentGoal::Stage(candidates[0].0)
    }

    /// Estimated seconds someone deciding *now* would wait before being served at attraction `ai`.
    pub fn ad_expected_wait(&self, ai: usize) -> f32 {
        let Some(ad) = self.layout.ad_spots.get(ai) else {
            return f32::INFINITY;
        };
        let cap = ad.effective_capacity().max(1) as f32;
        let served = self.ad_served.get(ai).copied().unwrap_or(0) as f32;
        let waiting = self.ad_waiting.get(ai).copied().unwrap_or(0) as f32;
        let incoming = self.ad_incoming.get(ai).copied().unwrap_or(0) as f32;
        let ahead = served + waiting + incoming;
        ((ahead - cap + 1.0).max(0.0) / cap) * ad.dwell_seconds.max(2.0)
    }

    /// How much a person still wants an attraction given its current line (1 = no line, -> 0 = huge line).
    /// Patient (easygoing) people tolerate longer lines; long rides are worth a longer wait.
    fn queue_appeal(wait: f32, personality: f32, dwell: f32) -> f32 {
        if !wait.is_finite() {
            return 0.0;
        }
        let tolerance = (10.0 + (1.0 - personality) * 25.0) * (1.0 + dwell.max(2.0) / 60.0);
        let x = wait / tolerance;
        1.0 / (1.0 + x * x)
    }

    /// Real attractions close the line once it gets very long.
    pub fn ad_line_full(&self, ai: usize) -> bool {
        let Some(ad) = self.layout.ad_spots.get(ai) else {
            return true;
        };
        let cap = ad.effective_capacity().max(1);
        let queued = self.ad_waiting.get(ai).copied().unwrap_or(0) + self.ad_incoming.get(ai).copied().unwrap_or(0);
        queued >= (cap * 4).max(12)
    }

    fn ad_appeal_for(&self, ai: usize, personality: f32) -> f32 {
        if self.ad_line_full(ai) {
            return 0.0;
        }
        let dwell = self.layout.ad_spots.get(ai).map(|a| a.dwell_seconds).unwrap_or(8.0);
        Self::queue_appeal(self.ad_expected_wait(ai), personality, dwell)
    }

    /// Send attendee `idx` to attraction `ad_idx` (they walk there, join the line, wait, get served).
    fn assign_ad_goal(&mut self, idx: usize, ad_idx: usize, dwell_mult: f32) {
        let dwell = self.layout.ad_spots[ad_idx].dwell_seconds.max(2.0);
        let ticket = self.next_queue_ticket;
        self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
        let a = &mut self.agents[idx];
        a.goal = AgentGoal::AdSpot(ad_idx);
        a.queue_slot = ticket;
        a.dwell_timer = dwell * dwell_mult;
        a.state = AgentState::AtAdSpot;
        a.ad_joined = false;
        a.ad_wait = 0.0;
        if let Some(c) = self.ad_incoming.get_mut(ad_idx) {
            *c += 1;
        }
    }

    /// Returns how strongly an attraction appeals to a specific attendee archetype:
    /// - Beer Hall / Bar / Pub -> strongly attracts rowdy / difficult attendees
    /// - Arcade / Karting / Adrenaline rides -> attracts high-energy / bold attendees
    /// - Chill / Hype Play / Art / Museum -> strongly attracts peaceful / easygoing attendees
    /// - Ferris Wheel -> appeals most to relaxed / peaceful & VIP attendees
    /// - VIP / Luxury / Brand zones -> extra pull on VIP attendees
    fn attraction_affinity(ad: &crate::model::AdSpot, personality: f32, peace_index: f32, is_vip: bool) -> f32 {
        let n = ad.name.to_ascii_lowercase();
        let t = ad.custom_type.to_ascii_lowercase();
        let has = |kw: &str| n.contains(kw) || t.contains(kw);

        let is_beer = has("beer") || has("berăria") || has("beraria") || has("bar") || has("pub") || has("drink");
        let is_adrenaline = has("kart") || has("adrenaline") || has("bungee") || has("extreme") || has("zip") || has("thrill");
        let is_culture_chill = has("museum") || has("art") || has("mina") || has("chill") || has("hype") || has("lounge");
        let is_vip_brand = has("vip") || has("luxury") || has("champagne") || has("brand");

        let base = if is_beer {
            // Rowdy / difficult crowd flocks to the Beer Hall
            0.50 + 1.55 * personality
        } else if is_adrenaline || ad.kind == AdSpotKind::Arcade {
            // Energetic / bolder attendees love Karting, VR & Arcade
            0.60 + 1.25 * personality
        } else if ad.kind == AdSpotKind::Chill || is_culture_chill {
            // Peaceful / easygoing crowd flocks to Chill, Hype Play & Immersive Art
            0.45 + 1.55 * peace_index
        } else if ad.kind == AdSpotKind::Ferris {
            // Relaxed & scenic crowd loves the Ferris Wheel
            0.65 + 1.15 * peace_index
        } else if ad.kind == AdSpotKind::Food {
            // Broad food court appeal
            0.85 + 0.30 * peace_index
        } else {
            1.0
        };

        let vip_mult = if is_vip_brand {
            if is_vip { 2.1 } else { 0.8 }
        } else if ad.kind == AdSpotKind::Ferris && is_vip {
            1.25
        } else {
            1.0
        };

        base * vip_mult
    }

    #[cfg(test)]
    pub fn pick_attraction_pub(&mut self, idx: usize) -> Option<usize> {
        self.pick_attraction(idx, None, false)
    }

    /// Weighted attraction choice: pull strength x crowd-type affinity x line-length appeal.
    /// Returns None when every line looks too long (the person does something else instead).
    fn pick_attraction(&mut self, idx: usize, exclude: Option<usize>, fun_only: bool) -> Option<usize> {
        let personality = self.agents[idx].personality;
        let peace_index = self.agents[idx].peace_index;
        let is_vip = self.agents[idx].is_vip;
        let receptive = self.agents[idx].ad_receptiveness;
        let mut cands: Vec<(usize, f32)> = Vec::new();
        let mut total = 0.0f32;
        for (i, ad) in self.layout.ad_spots.iter().enumerate() {
            if !ad.active || Some(i) == exclude || (fun_only && ad.kind == AdSpotKind::Ad) {
                continue;
            }
            let interest = if ad.kind == AdSpotKind::Ad { receptive } else { receptive.max(0.45) };
            let affinity = Self::attraction_affinity(ad, personality, peace_index, is_vip);
            let w = ad.pull_strength.max(0.05) * interest * affinity * self.ad_appeal_for(i, personality);
            if w > 0.0 {
                total += w;
                cands.push((i, total));
            }
        }
        // "Nothing worth queuing for" option
        let outside = 0.12;
        if cands.is_empty() || total < 1e-4 {
            return None;
        }
        let r = self.rng.gen_range(0.0..(total + outside));
        cands.iter().find(|&&(_, cum)| r <= cum).map(|&(i, _)| i)
    }

    /// Build a freshly arrived attendee with a random personality.
    fn make_agent(&mut self, pos: Vec2, goal: AgentGoal, is_vip: bool, group_id: u32) -> Agent {
        let personality = self.spawn_personality();
        let ticket = self.next_queue_ticket;
        self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
        Agent {
            pos,
            vel: Vec2::new(0.0, 0.0),
            goal,
            state: AgentState::Walking,
            personality,
            desired_speed: 1.65 + personality * 1.15,
            push_aggression: 0.55 + personality * 1.35,
            guard_compliance: 1.0 - personality * 0.72,
            ad_receptiveness: (1.0 - personality * 0.88).max(0.08),
            crush_stress: 0.0,
            dwell_timer: 0.0,
            ad_cooldown: 0.0,
            queue_cooldown: 0.0,
            queue_slot: ticket,
            group_id,
            wander_phase: self.rng.gen_range(0.0..std::f32::consts::TAU),
            heading_bias: self.rng.gen_range(-0.24..=0.24),
            interest_timer: self.rng.gen_range(20.0..=55.0),
            last_bored_ad: None,
            pause_timer: 0.0,
            stuck_timer: 0.0,
            nav_waypoint: None,
            nav_repath_timer: 0.0,
            peace_index: (1.0 - personality + self.rng.gen_range(-0.18..=0.18)).clamp(0.0, 1.0),
            enjoyment: self.rng.gen_range(0.75..=0.90),
            is_vip,
            exited: false,
            ad_joined: false,
            ad_wait: 0.0,
        }
    }

    fn spawn_personality(&mut self) -> f32 {
        // Skew distribution according to difficult_ratio (0.0..1.0)
        let ratio = self.layout.config.difficult_ratio.clamp(0.0, 1.0);
        let u: f32 = self.rng.gen();
        if u < ratio {
            // Difficult attendee (0.66..1.0)
            self.rng.gen_range(0.66..=1.0)
        } else {
            // Split remaining between Easygoing (0.0..0.34) and Average (0.34..0.66)
            let v: f32 = self.rng.gen();
            if v < 0.6 {
                self.rng.gen_range(0.0..0.34)
            } else {
                self.rng.gen_range(0.34..0.66)
            }
        }
    }

    /// 1-based festival day counter (Day 1, Day 2, Day 3, ...).
    /// Each festival day runs 19.0 festival hours (12:00 noon -> 07:00 AM next morning)
    /// at 0.25 festival minutes per sim second (4 sim seconds = 1 festival minute at 1x).
    pub fn festival_day(&self) -> u32 {
        let elapsed_hours = (self.sim_time_sec * 0.25) / 60.0;
        (elapsed_hours / 19.0).floor() as u32 + 1
    }

    /// Current hour within the active festival day, cycling from 12.0 (12:00 noon) to 31.0 (07:00 AM):
    ///   12:00 - 16:00 -> Early doors & afternoon wave (people enter earlier)
    ///   19:00 - 22:30 -> 10 PM Peak headliner surge (biggest crowd)
    ///   02:00 - 07:00 -> Late leaving hours & closing (people leave later), then rolls over to Day N+1 12:00
    pub fn festival_hour(&self) -> f32 {
        let elapsed_hours = (self.sim_time_sec * 0.25) / 60.0;
        12.0 + (elapsed_hours % 19.0)
    }

    /// Realistic arrival curve:
    /// - 12:00 - 16:00: early entry & afternoon wave
    /// - ~22:00 (10 PM): much larger headliner / night surge peaks
    /// - 02:00+: arrivals stop for late-night leaving hours
    pub fn arrival_multiplier(&self) -> f32 {
        let h = self.festival_hour();
        if h < 13.0 {
            // 12:00 - 13:00 Early Doors: 22% -> 48%
            0.22 + (h - 12.0) * 0.26
        } else if h < 16.5 {
            // 13:00 - 16:30 Afternoon Wave: 48% -> 85%
            0.48 + ((h - 13.0) / 3.5) * 0.37
        } else if h < 19.0 {
            // 16:30 - 19:00 Early Evening Lull: 85% -> 62%
            0.85 - ((h - 16.5) / 2.5) * 0.23
        } else if h < 22.0 {
            // 19:00 - 22:00 Ramp into 10 PM Peak Surge: 62% -> 145%
            0.62 + ((h - 19.0) / 3.0) * 0.83
        } else if h < 24.5 {
            // 22:00 - 00:30 Peak Night tapering: 145% -> 65%
            1.45 - ((h - 22.0) / 2.5) * 0.80
        } else if h < 26.0 {
            // 00:30 - 02:00 Late arrivals ending: 65% -> 0%
            (0.65 * ((26.0 - h) / 1.5)).max(0.0)
        } else {
            // 02:00+ Leaving hours — no new arrivals
            0.0
        }
    }

    /// Fraction of `target_crowd_size` allowed to arrive by the current festival hour,
    /// so people enter earlier (from noon/afternoon) and the biggest wave arrives around 10 PM.
    pub fn attendance_target_fraction(&self) -> f32 {
        let h = self.festival_hour();
        if h < 14.0 {
            0.38 + ((h - 12.0) / 2.0) * 0.12
        } else if h < 18.0 {
            // Afternoon wave builds up to ~60% of total capacity
            0.50 + ((h - 14.0) / 4.0) * 0.10
        } else if h < 20.0 {
            // Evening build: 60% -> 72%
            0.60 + ((h - 18.0) / 2.0) * 0.12
        } else if h < 22.25 {
            // 10 PM surge fills the remaining crowd up to 100%
            0.72 + ((h - 20.0) / 2.25) * 0.28
        } else {
            1.0
        }
    }

    pub fn festival_time_and_phase(&self) -> (String, String) {
        let day = self.festival_day();
        let h = self.festival_hour();
        let total_mins = (h * 60.0).floor() as u32;
        let hh = (total_mins / 60) % 24;
        let mm = total_mins % 60;
        let clock = format!("Day {day} · {hh:02}:{mm:02}");
        let phase = if h < 13.5 {
            "Early Entry"
        } else if h < 17.5 {
            "Afternoon Wave"
        } else if h < 20.0 {
            "Evening Ramp"
        } else if h < 24.0 {
            "10 PM Peak"
        } else if h < 26.0 {
            "Late Night"
        } else if h < 29.5 {
            "Leaving Hours"
        } else {
            "Closing"
        };
        (clock, phase.to_string())
    }

    /// Normal closing-hour departures: people stay later into the night; starting at 02:00 AM,
    /// attendees gradually decide to head home through the exits/parking, ramping through 03:30–07:00 AM
    /// so the grounds clear cleanly before the next festival day opens at 12:00 noon.
    fn apply_scheduled_departures(&mut self, dt: f32) {
        if self.evacuating {
            return;
        }
        let h = self.festival_hour();
        if h < 26.0 {
            return;
        }
        let base_leave_rate = if h < 27.5 {
            // 02:00 - 03:30: early departures begin streaming out
            0.05
        } else if h < 29.0 {
            // 03:30 - 05:00: main leaving wave
            0.16
        } else if h < 30.0 {
            // 05:00 - 06:00: heavy late-night departure
            0.45
        } else {
            // 06:00 - 07:00: closing curfew — everyone heads to exits
            2.0
        };

        for a in &mut self.agents {
            if a.exited || a.state == AgentState::Injured || matches!(a.goal, AgentGoal::Exit) {
                continue;
            }
            // Peaceful attendees tend to head home slightly earlier; rowdy night-owls stay later
            let personality_weight = 0.65 + 0.70 * a.peace_index;
            if self.rng.gen::<f32>() < base_leave_rate * personality_weight * dt {
                a.goal = AgentGoal::Exit;
                a.state = AgentState::Walking;
                a.dwell_timer = 0.0;
                a.ad_joined = false;
                a.ad_wait = 0.0;
            }
        }
    }

    fn spawn_agents(&mut self, dt: f32) {
        if self.evacuating {
            return;
        }
        let curve = self.arrival_multiplier();
        if curve <= 0.01 {
            return;
        }
        let target = ((self.layout.config.target_crowd_size as f32) * self.attendance_target_fraction())
            .ceil() as usize;
        let max_active = self.layout.config.target_crowd_size;
        let mut active_now = self.agents.iter().filter(|a| !a.exited).count();
        if self.day_spawned >= target || active_now >= max_active {
            return;
        }

        let gate_count = self.layout.gates.len();
        if self.spawn_accumulators.len() != gate_count {
            self.spawn_accumulators = vec![0.0; gate_count];
            self.gate_service_accumulators = vec![0.0; gate_count];
        }

        // 0. User-placed Spawn Points & Parking Lots take priority: attendees arrive only where placed.
        let spawn_gates: Vec<usize> = (0..gate_count)
            .filter(|&gi| {
                matches!(self.layout.gates[gi].kind, GateKind::Spawn | GateKind::Parking)
                    && self.layout.gates[gi].spawn_rate > 0.0
            })
            .collect();
        if !spawn_gates.is_empty() {
            let base_vip = self.layout.config.vip_ratio.clamp(0.0, 0.25);
            let vip_prob = if self.layout.config.scenario == FestivalScenario::VipSpillover {
                (base_vip * 2.2).clamp(0.12, 0.35)
            } else {
                base_vip
            };
            for gi in spawn_gates {
                if self.day_spawned >= target || active_now >= max_active {
                    break;
                }
                let gate = self.layout.gates[gi].clone();
                self.spawn_accumulators[gi] += gate.spawn_rate * curve * dt;
                let to_spawn = self.spawn_accumulators[gi].floor() as usize;
                if to_spawn == 0 {
                    continue;
                }
                self.spawn_accumulators[gi] -= to_spawn as f32;
                // Spread arrivals along the spawn point's width (perpendicular to its facing)
                let half_w = (gate.width * 0.5).max(1.0);
                let along = Vec2::new(-gate.rotation.sin(), gate.rotation.cos());
                let mut group_left = 0usize;
                let mut group_id = 0u32;
                let mut group_anchor = Vec2::new(gate.x, gate.y);
                let mut group_goal = AgentGoal::Exit;
                for _ in 0..to_spawn {
                    if self.day_spawned >= target || active_now >= max_active {
                        break;
                    }
                    let is_vip = self.rng.gen::<f32>() < vip_prob;
                    if group_left == 0 {
                        if self.rng.gen::<f32>() < 0.78 {
                            group_id = self.next_group_id;
                            self.next_group_id = self.next_group_id.wrapping_add(1).max(1);
                            group_left = self.rng.gen_range(2..=4);
                        } else {
                            group_id = 0;
                            group_left = 1;
                        }
                        let u = self.rng.gen_range(-1.0f32..=1.0);
                        group_anchor = Vec2::new(gate.x + along.x * u * half_w, gate.y + along.y * u * half_w);
                        group_goal = self.pick_next_goal(is_vip);
                    }
                    group_left -= 1;
                    let spread = if group_id > 0 { 1.0 } else { 0.5 };
                    let mut pos = Vec2::new(
                        group_anchor.x + self.rng.gen_range(-spread..=spread),
                        group_anchor.y + self.rng.gen_range(-spread..=spread),
                    );
                    if is_vip {
                        self.vip_nav_grid.resolve_obstacles(&mut pos, AGENT_RADIUS);
                    } else {
                        self.nav_grid.resolve_obstacles(&mut pos, AGENT_RADIUS);
                    }
                    let agent = self.make_agent(pos, group_goal, is_vip, group_id);
                    self.agents.push(agent);
                    self.day_spawned += 1;
                    active_now += 1;
                    if let Some(c) = self.gate_entry_counts.get_mut(gi) {
                        *c += 1;
                    }
                }
            }
            return;
        }

        // 1. Spawn from the borders of the land parcel(s) when using Queue / VIP Queue edges
        //    or when no legacy entrance gates are present.
        let has_fence_queues = self
            .layout
            .fences
            .iter()
            .any(|f| matches!(f.kind, FenceKind::Queue | FenceKind::VipQueue) && f.points.len() >= 2);
        let has_legacy_spawn_gates = self.layout.gates.iter().any(|g| {
            (g.kind == GateKind::Entrance || g.kind == GateKind::VipEntrance) && g.spawn_rate > 0.1
        });

        if (has_fence_queues || !has_legacy_spawn_gates) && !self.border_spawn_points.is_empty() {
            let base_rate = 45.0f32;
            self.border_spawn_accumulator += base_rate * curve * dt;
            let to_spawn = self.border_spawn_accumulator.floor() as usize;
            if to_spawn > 0 {
                self.border_spawn_accumulator -= to_spawn as f32;
                let min_x = self.nav_grid.origin_x + 1.0;
                let max_x = self.nav_grid.origin_x + self.nav_grid.world_w - 1.0;
                let min_y = self.nav_grid.origin_y + 1.0;
                let max_y = self.nav_grid.origin_y + self.nav_grid.world_h - 1.0;
                let base_vip = self.layout.config.vip_ratio.clamp(0.0, 0.25);
                let vip_prob = if self.layout.config.scenario == FestivalScenario::VipSpillover {
                    (base_vip * 2.2).clamp(0.12, 0.35)
                } else {
                    base_vip
                };

                for _ in 0..to_spawn {
                    if self.day_spawned >= target || active_now >= max_active {
                        break;
                    }
                    let is_vip = self.rng.gen::<f32>() < vip_prob;
                    if self.spawn_group_remaining == 0 {
                        // ~78% arrive in friend groups of 2..=5, ~22% arrive solo
                        let in_group = self.rng.gen::<f32>() < 0.78;
                        if in_group {
                            let gid = self.next_group_id;
                            self.next_group_id = self.next_group_id.wrapping_add(1).max(1);
                            self.spawn_group_id = gid;
                            self.spawn_group_remaining = self.rng.gen_range(2..=4);
                        } else {
                            self.spawn_group_id = 0;
                            self.spawn_group_remaining = 1;
                        }
                        let bp = self.border_spawn_points[self.rng.gen_range(0..self.border_spawn_points.len())];
                        self.spawn_group_anchor = Some(bp);
                        self.spawn_group_goal = Some(self.pick_next_goal(is_vip));
                    }
                    self.spawn_group_remaining = self.spawn_group_remaining.saturating_sub(1);
                    let group_id = self.spawn_group_id;
                    let bp = self.spawn_group_anchor.unwrap_or_else(|| {
                        self.border_spawn_points[self.rng.gen_range(0..self.border_spawn_points.len())]
                    });
                    let spread = if group_id > 0 { 1.15 } else { 0.55 };
                    let jx = self.rng.gen_range(-spread..=spread);
                    let jy = self.rng.gen_range(-spread..=spread);
                    let mut pos = Vec2::new((bp.x + jx).clamp(min_x, max_x), (bp.y + jy).clamp(min_y, max_y));
                    self.nav_grid.resolve_obstacles(&mut pos, AGENT_RADIUS);

                    let personality = self.spawn_personality();
                    let desired_speed = 1.65 + personality * 1.15;
                    let push_aggression = 0.55 + personality * 1.35;
                    let guard_compliance = 1.0 - personality * 0.72;
                    let ad_receptiveness = (1.0 - personality * 0.88).max(0.08);
                    let goal = self.spawn_group_goal.unwrap_or_else(|| self.pick_next_goal(is_vip));
                    let ticket = self.next_queue_ticket;
                    self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
                    let wander_phase = self.rng.gen_range(0.0..std::f32::consts::TAU);
                    let heading_bias = self.rng.gen_range(-0.24..=0.24);
                    let interest_timer = self.rng.gen_range(20.0..=55.0);
                    let peace_index = (1.0 - personality + self.rng.gen_range(-0.18..=0.18)).clamp(0.0, 1.0);
                    let enjoyment = self.rng.gen_range(0.75..=0.90);

                    self.agents.push(Agent {
                        pos,
                        vel: Vec2::new(0.0, 0.0),
                        goal,
                        state: AgentState::Walking,
                        personality,
                        desired_speed,
                        push_aggression,
                        guard_compliance,
                        ad_receptiveness,
                        crush_stress: 0.0,
                        dwell_timer: 0.0,
                        ad_cooldown: 0.0,
                        queue_cooldown: 0.0,
                        queue_slot: ticket,
                        group_id,
                        wander_phase,
                        heading_bias,
                        interest_timer,
                        last_bored_ad: None,
                        pause_timer: 0.0,
                        stuck_timer: 0.0,
                        nav_waypoint: None,
                        nav_repath_timer: 0.0,
                        peace_index,
                        enjoyment,
                        is_vip,
                        exited: false,
                        ad_joined: false,
                        ad_wait: 0.0,
                    });
                    self.day_spawned += 1;
                    active_now += 1;
                }
            }
            return;
        }

        // 2. Legacy entrance-gate spawning (for legacy layouts/tests without Queue edges)
        for gi in 0..gate_count {
            if self.day_spawned >= target || active_now >= max_active {
                break;
            }
            let gate = self.layout.gates[gi].clone();
            let is_vip_gate = gate.kind == GateKind::VipEntrance;
            if gate.kind != GateKind::Entrance && !is_vip_gate {
                continue;
            }
            if is_vip_gate && gate.spawn_rate <= 0.1 {
                // Internal VIP checkpoint (does not spawn new people, just controls access)
                continue;
            }
            let rate = if is_vip_gate {
                gate.spawn_rate * self.layout.config.vip_ratio.clamp(0.0, 0.25) * 3.0
            } else {
                gate.spawn_rate.max(1.0)
            };
            self.spawn_accumulators[gi] += rate * curve * dt;
            let to_spawn = self.spawn_accumulators[gi].floor() as usize;
            if to_spawn == 0 {
                continue;
            }
            self.spawn_accumulators[gi] -= to_spawn as f32;

            // Count how many are currently queued at this gate to place newcomers at the tail
            let cur_queued = self
                .agents
                .iter()
                .filter(|a| !a.exited && a.goal == AgentGoal::GateQueue(gi))
                .count();

            for offset in 0..to_spawn {
                if self.day_spawned >= target || active_now >= max_active {
                    break;
                }
                let slot_in_line = cur_queued + offset;
                let lanes = (gate.width / 1.8).floor().max(2.0) as usize;
                let lane = slot_in_line % lanes;
                let row = slot_in_line / lanes;

                // Queue extends outward (behind the gate, away from world center)
                let center_x = self.nav_grid.origin_x + self.nav_grid.world_w * 0.5;
                let dir_x = if gate.x < center_x { -1.0 } else { 1.0 };
                let lane_offset = (lane as f32 - (lanes as f32 - 1.0) * 0.5) * 1.65;
                let jitter = self.rng.gen_range(-0.35..=0.35);

                let min_x = self.nav_grid.origin_x + 1.2;
                let max_x = self.nav_grid.origin_x + self.nav_grid.world_w - 1.2;
                let min_y = self.nav_grid.origin_y + 1.2;
                let max_y = self.nav_grid.origin_y + self.nav_grid.world_h - 1.2;

                let mut pos = Vec2::new(
                    (gate.x + dir_x * (1.4 + row as f32 * 1.45) + jitter).clamp(min_x, max_x),
                    (gate.y + lane_offset + jitter).clamp(min_y, max_y),
                );
                self.nav_grid.resolve_obstacles(&mut pos, AGENT_RADIUS);

                let personality = self.spawn_personality();
                // Easygoing (0.0) -> slower, gentle push, patient in queues, obeys guards & ads
                // Difficult (1.0) -> faster, aggressive push, impatient in queues, resists guards & ads
                let desired_speed = 1.65 + personality * 1.15; // 1.65 .. 2.80 m/s
                let push_aggression = 0.55 + personality * 1.35; // 0.55 .. 1.90
                let guard_compliance = 1.0 - personality * 0.72; // 1.00 .. 0.28
                let ad_receptiveness = (1.0 - personality * 0.88).max(0.08); // 1.00 .. 0.12

                let ticket = self.next_queue_ticket;
                self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
                let base_vip = self.layout.config.vip_ratio.clamp(0.0, 0.25);
                let vip_prob = if self.layout.config.scenario == FestivalScenario::VipSpillover {
                    (base_vip * 2.2).clamp(0.12, 0.35)
                } else {
                    base_vip
                };
                let is_vip = if is_vip_gate {
                    true
                } else {
                    self.rng.gen::<f32>() < vip_prob
                };

                if self.spawn_group_remaining == 0 {
                    if self.rng.gen::<f32>() < 0.78 {
                        let gid = self.next_group_id;
                        self.next_group_id = self.next_group_id.wrapping_add(1).max(1);
                        self.spawn_group_id = gid;
                        self.spawn_group_remaining = self.rng.gen_range(2..=4);
                    } else {
                        self.spawn_group_id = 0;
                        self.spawn_group_remaining = 1;
                    }
                }
                self.spawn_group_remaining = self.spawn_group_remaining.saturating_sub(1);
                let group_id = self.spawn_group_id;
                let wander_phase = self.rng.gen_range(0.0..std::f32::consts::TAU);
                let heading_bias = self.rng.gen_range(-0.24..=0.24);
                let interest_timer = self.rng.gen_range(20.0..=55.0);
                let peace_index = (1.0 - personality + self.rng.gen_range(-0.18..=0.18)).clamp(0.0, 1.0);
                let enjoyment = self.rng.gen_range(0.75..=0.90);

                self.agents.push(Agent {
                    pos,
                    vel: Vec2::new(0.0, 0.0),
                    goal: AgentGoal::GateQueue(gi),
                    state: AgentState::Queuing,
                    personality,
                    desired_speed,
                    push_aggression,
                    guard_compliance,
                    ad_receptiveness,
                    crush_stress: 0.0,
                    dwell_timer: 0.0,
                    ad_cooldown: 0.0,
                    queue_cooldown: 0.0,
                    queue_slot: ticket,
                    group_id,
                    wander_phase,
                    heading_bias,
                    interest_timer,
                    last_bored_ad: None,
                    pause_timer: 0.0,
                    stuck_timer: 0.0,
                    nav_waypoint: None,
                    nav_repath_timer: 0.0,
                    peace_index,
                    enjoyment,
                    is_vip,
                    exited: false,
                    ad_joined: false,
                    ad_wait: 0.0,
                });
                self.day_spawned += 1;
                active_now += 1;
            }
        }
    }

    /// Process entrance gate security queues: admit the front attendees in FIFO order
    /// at a realistic ticket/security check throughput rate.
    fn process_gate_queues(&mut self, dt: f32) {
        let gate_count = self.layout.gates.len();
        if self.gate_service_accumulators.len() != gate_count {
            self.gate_service_accumulators = vec![0.0; gate_count];
        }
        if self.gate_entry_counts.len() != gate_count {
            self.gate_entry_counts = vec![0; gate_count];
        }

        let mut admitted_indices: Vec<(usize, bool)> = Vec::new();
        for gi in 0..gate_count {
            let gate = &self.layout.gates[gi];
            let is_checkpoint = gate.kind == GateKind::Queue
                || ((gate.kind == GateKind::Entrance || gate.kind == GateKind::VipEntrance)
                    && gate.spawn_rate <= 0.1);
            if gate.kind != GateKind::Entrance && gate.kind != GateKind::VipEntrance && !is_checkpoint {
                continue;
            }
            // Queue checkpoints admit strictly 1 person at a time; entrances scale with width
            let throughput = if is_checkpoint {
                if gate.spawn_rate > 0.05 {
                    gate.spawn_rate.clamp(0.4, 3.0)
                } else {
                    1.25
                }
            } else {
                (gate.width * 2.2).clamp(2.0, 32.0)
            };
            self.gate_service_accumulators[gi] += throughput * dt;
            let ready = self.gate_service_accumulators[gi].floor() as usize;
            if ready == 0 {
                continue;
            }

            // Collect indices currently queued at this gate sorted by FIFO ticket
            let mut queued: Vec<(u32, usize)> = self
                .agents
                .iter()
                .enumerate()
                .filter(|(_, a)| {
                    !a.exited
                        && a.state != AgentState::Injured
                        && if is_checkpoint {
                            a.goal == AgentGoal::CheckpointQueue(gi)
                        } else {
                            a.goal == AgentGoal::GateQueue(gi)
                        }
                })
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();

            if queued.is_empty() {
                self.gate_service_accumulators[gi] = self.gate_service_accumulators[gi].min(1.0);
                continue;
            }

            queued.sort_unstable_by_key(|&(ticket, _)| ticket);
            let admit_n = if is_checkpoint {
                1usize.min(ready).min(queued.len())
            } else {
                ready.min(queued.len())
            };
            self.gate_service_accumulators[gi] -= admit_n as f32;
            self.gate_entry_counts[gi] += admit_n;

            for &(_, idx) in queued.iter().take(admit_n) {
                admitted_indices.push((idx, is_checkpoint));
            }
        }

        for (idx, is_checkpoint) in admitted_indices {
            let is_vip = self.agents[idx].is_vip;
            let goal = self.pick_next_goal(is_vip);
            self.agents[idx].goal = goal;
            self.agents[idx].state = AgentState::Walking;
            if is_checkpoint {
                self.agents[idx].queue_cooldown = 16.0;
            }
        }

        // Process node-to-node FenceKind::Queue / VipQueue edges (orderly FIFO filtering)
        let fence_count = self.layout.fences.len();
        if self.fence_service_accumulators.len() != fence_count {
            self.fence_service_accumulators = vec![0.0; fence_count];
        }
        if self.fence_entry_counts.len() != fence_count {
            self.fence_entry_counts = vec![0; fence_count];
        }
        let mut fence_admitted: Vec<(usize, Vec2, Vec2, Vec2, f32)> = Vec::new();
        for fi in 0..fence_count {
            let fence = &self.layout.fences[fi];
            if !matches!(fence.kind, FenceKind::Queue | FenceKind::VipQueue) || fence.points.len() < 2 {
                continue;
            }
            let Some((mid, tangent, out_n, edge_len)) = self.fence_queue_frame(fi) else {
                continue;
            };
            let usable_span = (edge_len - 2.6).max(0.0);
            let lanes = ((usable_span / 1.45).floor() as usize + 1).clamp(1, 10);
            let throughput = (edge_len * 0.9).clamp(1.5, 18.0);
            self.fence_service_accumulators[fi] += throughput * dt;
            let ready = self.fence_service_accumulators[fi].floor() as usize;
            if ready == 0 {
                continue;
            }
            let mut queued: Vec<(u32, usize)> = self
                .agents
                .iter()
                .enumerate()
                .filter(|(_, a)| !a.exited && a.state != AgentState::Injured && a.goal == AgentGoal::FenceQueue(fi))
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();
            if queued.is_empty() {
                self.fence_service_accumulators[fi] = self.fence_service_accumulators[fi].min(1.0);
                continue;
            }
            queued.sort_unstable_by_key(|&(t, _)| t);
            let admit_n = lanes.min(ready).min(queued.len());
            self.fence_service_accumulators[fi] -= admit_n as f32;
            self.fence_entry_counts[fi] += admit_n;
            for &(_, idx) in queued.iter().take(admit_n) {
                fence_admitted.push((idx, mid, tangent, out_n, usable_span * 0.5));
            }
        }
        for (idx, mid, tangent, out_n, usable_half) in fence_admitted {
            let is_vip = self.agents[idx].is_vip;
            let goal = self.pick_next_goal(is_vip);
            let a = &mut self.agents[idx];
            a.goal = goal;
            a.state = AgentState::Walking;
            a.queue_cooldown = 16.0;
            // Project onto the safe middle span of the edge and step cleanly through the open gap
            // (prevents ever clipping into the endpoint fence posts / nodes!)
            let rel_x = a.pos.x - mid.x;
            let rel_y = a.pos.y - mid.y;
            let along = (rel_x * tangent.x + rel_y * tangent.y).clamp(-usable_half, usable_half);
            a.pos.x = mid.x + tangent.x * along - out_n.x * 1.1;
            a.pos.y = mid.y + tangent.y * along - out_n.y * 1.1;
        }
    }

    /// Returns `(midpoint, unit_tangent, outward_normal, length)` for a Queue / VIP Queue fence edge.
    /// `outward_normal` points away from the average stage center (the approach/queueing side).
    fn fence_queue_frame(&self, fi: usize) -> Option<(Vec2, Vec2, Vec2, f32)> {
        let fence = self.layout.fences.get(fi)?;
        if fence.points.len() < 2 {
            return None;
        }
        let a = fence.points[0];
        let b = fence.points[fence.points.len() - 1];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let len = (dx * dx + dy * dy).sqrt().max(0.5);
        let mid = Vec2::new((a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
        let tangent = Vec2::new(dx / len, dy / len);
        let mut nx = -tangent.y;
        let mut ny = tangent.x;

        let (ref_x, ref_y) = if !self.layout.stages.is_empty() {
            let n = self.layout.stages.len() as f32;
            let sx: f32 = self.layout.stages.iter().map(|s| s.x + s.width * 0.5).sum();
            let sy: f32 = self.layout.stages.iter().map(|s| s.y + s.height * 0.5).sum();
            (sx / n, sy / n)
        } else {
            (
                self.nav_grid.origin_x + self.nav_grid.world_w * 0.5,
                self.nav_grid.origin_y + self.nav_grid.world_h * 0.5,
            )
        };
        if (mid.x - ref_x) * nx + (mid.y - ref_y) * ny < 0.0 {
            nx = -nx;
            ny = -ny;
        }
        Some((mid, tangent, Vec2::new(nx, ny), len))
    }

    /// Advance the simulation by one tick (`dt` in seconds, typically 1/30s).
    pub fn step(&mut self, dt: f32) {
        self.tick += 1;
        self.sim_time_sec += dt;
        self.scenario_timer += dt;

        // Multi-day rollover: after closing at 04:00 AM, advance to the next festival day (15:30),
        // prune exited attendees from yesterday, and reset daily arrival counters for a fresh crowd!
        let day_now = self.festival_day();
        if day_now > self.current_day {
            self.current_day = day_now;
            self.day_spawned = 0;
            self.agents.retain(|a| !a.exited);
            self.spawn_accumulators.fill(0.0);
            self.border_spawn_accumulator = 0.0;
            self.spawn_group_remaining = 0;
        }

        // Update active problematic-people incidents (guards nearby calm them 3.5x faster!)
        for inc in &mut self.incidents {
            let guard_near = self.guard_positions.iter().enumerate().any(|(gi, gp)| {
                let gr = self.layout.guards.get(gi).map(|g| g.radius).unwrap_or(10.0) + 3.0;
                (gp.x - inc.pos.x).hypot(gp.y - inc.pos.y) <= gr
            });
            inc.remaining -= dt * if guard_near { 3.5 } else { 1.0 };
        }
        self.incidents.retain(|inc| inc.remaining > 0.0);

        // Organic problematic-people events sparked by rowdy attendees in crowded pockets
        if !self.evacuating && self.incidents.len() < 3 && self.agents.len() >= 40 {
            self.incident_cooldown -= dt;
            if self.incident_cooldown <= 0.0 {
                self.incident_cooldown = self.rng.gen_range(24.0..=44.0);
                let rowdy_in_crowd: Vec<Vec2> = self
                    .agents
                    .iter()
                    .filter(|a| {
                        !a.exited
                            && a.state != AgentState::Injured
                            && a.peace_index < 0.30
                            && self.density.density_at(a.pos.x, a.pos.y) >= 1.8
                    })
                    .map(|a| a.pos)
                    .collect();
                if !rowdy_in_crowd.is_empty() {
                    let pos = rowdy_in_crowd[self.rng.gen_range(0..rowdy_in_crowd.len())];
                    let kinds = ["FIGHT", "SHOVING", "DISTURBANCE"];
                    let kind = kinds[self.rng.gen_range(0..kinds.len())];
                    self.incidents.push(ActiveIncident {
                        pos,
                        kind,
                        radius: 11.5,
                        remaining: 18.0,
                    });
                }
            }
        }

        // Periodic scenario triggers (e.g., Stage Changeover counter-flow waves every 22s)
        if !self.evacuating {
            match self.layout.config.scenario {
                FestivalScenario::StageChangeover if self.scenario_timer >= 22.0 => {
                    self.scenario_timer = 0.0;
                    self.trigger_stage_changeover_wave();
                }
                FestivalScenario::PanicStampede if self.panic_epicenter.is_none() => {
                    self.panic_epicenter = Some(Vec2::new(
                        self.nav_grid.origin_x + self.nav_grid.world_w * 0.5,
                        self.nav_grid.origin_y + self.nav_grid.world_h * 0.5,
                    ));
                }
                _ => {}
            }
        }

        self.spawn_agents(dt);
        self.apply_scheduled_departures(dt);
        if !self.evacuating {
            self.process_gate_queues(dt);
        }

        // Precompute ordered queue positions for GateQueues and AdSpot service lines
        let mut gate_queue_rank: HashMap<usize, (usize, usize)> = HashMap::new();
        for gi in 0..self.layout.gates.len() {
            let mut list: Vec<(u32, usize)> = self
                .agents
                .iter()
                .enumerate()
                .filter(|(_, a)| !a.exited && a.goal == AgentGoal::GateQueue(gi))
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();
            list.sort_unstable_by_key(|&(t, _)| t);
            for (rank, &(_, idx)) in list.iter().enumerate() {
                gate_queue_rank.insert(idx, (gi, rank));
            }
        }

        let mut checkpoint_queue_rank: HashMap<usize, (usize, usize)> = HashMap::new();
        for gi in 0..self.layout.gates.len() {
            let gk = self.layout.gates[gi].kind;
            let is_cp = gk == GateKind::Queue
                || ((gk == GateKind::Entrance || gk == GateKind::VipEntrance)
                    && self.layout.gates[gi].spawn_rate <= 0.1);
            if !is_cp {
                continue;
            }
            let mut list: Vec<(u32, usize)> = self
                .agents
                .iter()
                .enumerate()
                .filter(|(_, a)| !a.exited && a.goal == AgentGoal::CheckpointQueue(gi))
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();
            list.sort_unstable_by_key(|&(t, _)| t);
            for (rank, &(_, idx)) in list.iter().enumerate() {
                checkpoint_queue_rank.insert(idx, (gi, rank));
            }
        }

        let mut fence_frames: Vec<Option<(Vec2, Vec2, Vec2, f32)>> = Vec::with_capacity(self.layout.fences.len());
        for fi in 0..self.layout.fences.len() {
            if matches!(self.layout.fences[fi].kind, FenceKind::Queue | FenceKind::VipQueue) {
                fence_frames.push(self.fence_queue_frame(fi));
            } else {
                fence_frames.push(None);
            }
        }

        let mut fence_queue_rank: HashMap<usize, (usize, usize)> = HashMap::new();
        let mut fence_queue_counts: Vec<usize> = vec![0; self.layout.fences.len()];
        let mut fence_queue_caps: Vec<usize> = vec![0; self.layout.fences.len()];
        for fi in 0..self.layout.fences.len() {
            if !matches!(self.layout.fences[fi].kind, FenceKind::Queue | FenceKind::VipQueue) {
                continue;
            }
            let edge_len = fence_frames
                .get(fi)
                .and_then(|&v| v)
                .map(|(_, _, _, l)| l)
                .unwrap_or(5.0);
            // Queue capacity scales directly with gate length (default 5m -> 15 capacity)
            fence_queue_caps[fi] = (edge_len * 3.0).round().max(5.0) as usize;
            let mut list: Vec<(u32, usize)> = self
                .agents
                .iter()
                .enumerate()
                .filter(|(_, a)| !a.exited && a.goal == AgentGoal::FenceQueue(fi))
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();
            list.sort_unstable_by_key(|&(t, _)| t);
            fence_queue_counts[fi] = list.len();
            for (rank, &(_, idx)) in list.iter().enumerate() {
                fence_queue_rank.insert(idx, (fi, rank));
            }
        }

        // Attraction lines: only people who have arrived and joined are ranked (first come, first served).
        // Rank < capacity = being served; the rest wait in a snaking line.
        let n_ads = self.layout.ad_spots.len();
        let mut ad_queue_rank: HashMap<usize, (usize, usize)> = HashMap::new();
        self.ad_served = vec![0; n_ads];
        self.ad_waiting = vec![0; n_ads];
        self.ad_incoming = vec![0; n_ads];
        for ai in 0..n_ads {
            let cap = self.layout.ad_spots[ai].effective_capacity().max(1);
            let mut list: Vec<(u32, usize)> = Vec::new();
            for (idx, a) in self.agents.iter().enumerate() {
                if a.exited || a.goal != AgentGoal::AdSpot(ai) {
                    continue;
                }
                if a.ad_joined {
                    list.push((a.queue_slot, idx));
                } else {
                    self.ad_incoming[ai] += 1;
                }
            }
            list.sort_unstable_by_key(|&(t, _)| t);
            self.ad_served[ai] = list.len().min(cap);
            self.ad_waiting[ai] = list.len().saturating_sub(cap);
            for (rank, &(_, idx)) in list.iter().enumerate() {
                ad_queue_rank.insert(idx, (ai, rank));
            }
        }
        let ad_wait_est: Vec<f32> = (0..n_ads).map(|ai| self.ad_expected_wait(ai)).collect();
        let mut ad_line_full: Vec<bool> = (0..n_ads).map(|ai| self.ad_line_full(ai)).collect();
        let ad_line_room: Vec<usize> = (0..n_ads)
            .map(|ai| {
                let cap = self.layout.ad_spots[ai].effective_capacity().max(1);
                let limit = (cap * 4).max(12) + cap;
                limit.saturating_sub(self.ad_served[ai] + self.ad_waiting[ai] + self.ad_incoming[ai])
            })
            .collect();
        let mut ad_diverted_now: Vec<usize> = vec![0; n_ads];
        let mut ad_joins: Vec<usize> = Vec::new();

        let mut stage_load = vec![0usize; self.layout.stages.len()];
        for a in &self.agents {
            if let AgentGoal::Stage(si) = a.goal {
                if let Some(c) = stage_load.get_mut(si) {
                    *c += 1;
                }
            }
        }
        self.stage_load = stage_load;

        // Dynamic Guard Patrol & Hotspot Response:
        // Guards move smoothly toward the densest / highest-stress crowd pocket within 2.2x radius
        // of their assigned post, or return to patrol around their home post when calm.
        let n_guards = self.layout.guards.len();
        if self.guard_positions.len() != n_guards {
            self.guard_positions = self.layout.guards.iter().map(|g| Vec2::new(g.x, g.y)).collect();
            self.guard_route_indices = vec![1usize; n_guards];
            self.guard_route_forward = vec![true; n_guards];
            self.medic_carrying_ticket = vec![None; n_guards];
        }
        if self.medic_carrying_ticket.len() != n_guards {
            self.medic_carrying_ticket = vec![None; n_guards];
        }
        if self.guard_wander_targets.len() != n_guards {
            self.guard_wander_targets = vec![None; n_guards];
        }
        if self.guard_nav.len() != n_guards {
            self.guard_nav = vec![GuardNav::default(); n_guards];
        }
        if self.medic_skip.len() != n_guards {
            self.medic_skip = vec![None; n_guards];
        }
        if self.medic_carry_stall.len() != n_guards {
            self.medic_carry_stall = vec![0.0; n_guards];
        }
        if self.medic_post_fields.len() != n_guards {
            self.rebuild_navigation();
        }
        // Expire "can't reach this patient" memories so medics retry later
        for slot in &mut self.medic_skip {
            if let Some((t, left)) = *slot {
                let left = left - dt;
                *slot = if left > 0.0 { Some((t, left)) } else { None };
            }
        }

        // Deferred medic actions so we don't fight borrows inside the guard loop
        let mut medic_treated: Vec<(usize, usize)> = Vec::new(); // (guard_idx, agent_idx)
        let mut medic_carry_move: Vec<(usize, Vec2)> = Vec::new(); // (agent_idx, new_pos)
        let mut medic_handoffs: Vec<(usize, usize, u32)> = Vec::new(); // (from_gi, to_static_gi, ticket)
        let mut medic_pickups: Vec<(usize, u32)> = Vec::new(); // (gi, ticket)

        // Precompute static medic indices for fast nearest-free-static lookup
        let static_medic_indices: Vec<usize> = self
            .layout
            .guards
            .iter()
            .enumerate()
            .filter(|(_, g)| g.role == GuardRole::MedicStatic)
            .map(|(i, _)| i)
            .collect();

        // Map ticket -> agent_idx for O(1) patient lookup
        let ticket_to_agent: HashMap<u32, usize> = self
            .agents
            .iter()
            .enumerate()
            .filter(|(_, a)| !a.exited && a.state == AgentState::Injured)
            .map(|(idx, a)| (a.queue_slot, idx))
            .collect();

        // Clear any stale tickets whose patient is no longer injured
        for slot in &mut self.medic_carrying_ticket {
            if let Some(t) = *slot {
                if !ticket_to_agent.contains_key(&t) {
                    *slot = None;
                }
            }
        }

        // Track tickets already claimed by any medic (so 2 medics don't grab the same patient)
        let mut claimed_tickets: std::collections::HashSet<u32> = self
            .medic_carrying_ticket
            .iter()
            .filter_map(|&t| t)
            .collect();

        // Staff (security + medics) are allowed through VIP fences and VIP queues
        let staff_grid = &self.vip_nav_grid;

        for (gi, g) in self.layout.guards.iter().enumerate() {
            // 1. STATIC MEDIC (First-Aid Post): stays fixed, treats 1 patient at a time
            if g.role == GuardRole::MedicStatic {
                let post = Vec2::new(g.x, g.y);
                self.guard_positions[gi] = post;
                if let Some(t) = self.medic_carrying_ticket[gi] {
                    if let Some(&p_idx) = ticket_to_agent.get(&t) {
                        medic_carry_move.push((p_idx, Vec2::new(post.x + 0.5, post.y)));
                        medic_treated.push((gi, p_idx));
                    }
                } else {
                    // Free static medic: accept any unclaimed injured attendee right next to the post
                    for (idx, a) in self.agents.iter().enumerate() {
                        if a.exited || a.state != AgentState::Injured || claimed_tickets.contains(&a.queue_slot) {
                            continue;
                        }
                        if (a.pos.x - post.x).hypot(a.pos.y - post.y) <= 3.2 {
                            claimed_tickets.insert(a.queue_slot);
                            medic_pickups.push((gi, a.queue_slot));
                            medic_treated.push((gi, idx));
                            break;
                        }
                    }
                }
                continue;
            }

            // 2. ALARM MEDIC & PATROL MEDIC: pick up 1 injured patient at a time and bring to nearest free Static Medic!
            if matches!(g.role, GuardRole::MedicAlarm | GuardRole::MedicPatrol) {
                let mut gpos = self.guard_positions[gi];

                // Case A: Already carrying a patient -> transport to the nearest REACHABLE free Static Medic
                if let Some(t) = self.medic_carrying_ticket[gi] {
                    if let Some(&p_idx) = ticket_to_agent.get(&t) {
                        // Rank posts by real walking distance (flow field), not straight-line distance,
                        // and skip posts that cannot be reached at all (walled off).
                        let mut best_free_static: Option<(usize, f32)> = None;
                        let mut best_any_static: Option<(usize, f32)> = None;
                        for &si in &static_medic_indices {
                            let sp = Vec2::new(self.layout.guards[si].x, self.layout.guards[si].y);
                            let walk = match self.medic_post_fields.get(si).and_then(|f| f.as_ref()) {
                                Some(ff) => {
                                    let d = ff.sample_dist(gpos.x, gpos.y);
                                    if d.is_finite() {
                                        d
                                    } else if has_line_of_sight(staff_grid, gpos, sp) {
                                        (sp.x - gpos.x).hypot(sp.y - gpos.y)
                                    } else {
                                        continue;
                                    }
                                }
                                None => (sp.x - gpos.x).hypot(sp.y - gpos.y),
                            };
                            if best_any_static.map(|(_, bd)| walk < bd).unwrap_or(true) {
                                best_any_static = Some((si, walk));
                            }
                            let busy = self.medic_carrying_ticket[si].is_some()
                                || medic_handoffs.iter().any(|&(_, to_si, _)| to_si == si);
                            if !busy && best_free_static.map(|(_, bd)| walk < bd).unwrap_or(true) {
                                best_free_static = Some((si, walk));
                            }
                        }

                        let stall = &mut self.medic_carry_stall[gi];
                        if let Some((si, _)) = best_free_static {
                            let sp = Vec2::new(self.layout.guards[si].x, self.layout.guards[si].y);
                            let dist = (sp.x - gpos.x).hypot(sp.y - gpos.y);
                            let field = self.medic_post_fields.get(si).and_then(|f| f.as_ref());
                            let at_post = dist <= 3.2
                                || field.map(|ff| ff.sample_dist(gpos.x, gpos.y) <= 0.01).unwrap_or(false);
                            if at_post {
                                *stall = 0.0;
                                medic_handoffs.push((gi, si, t));
                                medic_carry_move.push((p_idx, Vec2::new(sp.x + 0.5, sp.y)));
                            } else {
                                let before = gpos;
                                staff_move(staff_grid, &mut self.guard_nav[gi], field, &mut gpos, sp, 3.3, dt);
                                if (gpos.x - before.x).hypot(gpos.y - before.y) < 0.02 {
                                    *stall += dt;
                                } else {
                                    *stall = 0.0;
                                }
                                medic_carry_move.push((p_idx, Vec2::new(gpos.x + 0.45, gpos.y)));
                            }
                        } else if let Some((si, _)) = best_any_static {
                            // All reachable posts are busy -> wait next to the nearest one
                            *stall = 0.0;
                            let sp = Vec2::new(self.layout.guards[si].x, self.layout.guards[si].y);
                            if (sp.x - gpos.x).hypot(sp.y - gpos.y) > 3.6 {
                                let field = self.medic_post_fields.get(si).and_then(|f| f.as_ref());
                                staff_move(staff_grid, &mut self.guard_nav[gi], field, &mut gpos, sp, 3.1, dt);
                            }
                            medic_carry_move.push((p_idx, Vec2::new(gpos.x + 0.45, gpos.y)));
                        } else {
                            // No reachable Static Medic on the map -> stabilise the patient where they are
                            medic_treated.push((gi, p_idx));
                        }
                        // Safety net: never carry a patient around forever. After 8s of zero movement,
                        // the medic treats the patient on the spot.
                        if self.medic_carry_stall[gi] > 8.0 {
                            self.medic_carry_stall[gi] = 0.0;
                            medic_treated.push((gi, p_idx));
                        }
                        self.guard_positions[gi] = gpos;
                        continue;
                    }
                }
                self.medic_carry_stall[gi] = 0.0;

                // Case B: Not carrying a patient -> search for unclaimed injured attendee strictly within proximity!
                // Patrol Medics ONLY pick up injured within their control radius (g.radius).
                // Alarm Medics ALSO only pick up injured within g.radius (or inside an active alarm/incident).
                let search_r = g.radius.max(3.0);
                let search_r_sq = search_r * search_r;
                let skip_ticket = self.medic_skip[gi].map(|(t, _)| t);
                let mut nearest_injured: Option<(usize, f32)> = None;
                for (idx, a) in self.agents.iter().enumerate() {
                    if a.exited
                        || a.state != AgentState::Injured
                        || claimed_tickets.contains(&a.queue_slot)
                        || skip_ticket == Some(a.queue_slot)
                    {
                        continue;
                    }
                    let d_sq = (a.pos.x - gpos.x).powi(2) + (a.pos.y - gpos.y).powi(2);
                    let in_proximity = d_sq <= search_r_sq;
                    let at_active_alarm = g.role == GuardRole::MedicAlarm
                        && self.incidents.iter().any(|inc| {
                            let ir = (inc.radius + 4.0).max(8.0);
                            (a.pos.x - inc.pos.x).powi(2) + (a.pos.y - inc.pos.y).powi(2) <= ir * ir
                        });
                    if (in_proximity || at_active_alarm)
                        && nearest_injured.map(|(_, best)| d_sq < best).unwrap_or(true)
                    {
                        nearest_injured = Some((idx, d_sq));
                    }
                }

                if let Some((inj_idx, d_sq)) = nearest_injured {
                    let target = self.agents[inj_idx].pos;
                    let ticket = self.agents[inj_idx].queue_slot;
                    let dist = d_sq.sqrt();
                    // Claim right away so a second medic doesn't race for the same patient
                    claimed_tickets.insert(ticket);
                    if dist <= 2.3 {
                        medic_pickups.push((gi, ticket));
                    } else if g.mobile {
                        let speed = if g.role == GuardRole::MedicAlarm { 3.8 } else { 3.4 };
                        staff_move(staff_grid, &mut self.guard_nav[gi], None, &mut gpos, target, speed, dt);
                        // Patient unreachable (e.g. walled in)? give up for 25s and let someone else try
                        if self.guard_nav[gi].track_progress(gpos, target, dt) > 7.0 {
                            self.medic_skip[gi] = Some((ticket, 25.0));
                            self.guard_nav[gi] = GuardNav::default();
                        }
                    }
                    self.guard_positions[gi] = gpos;
                    continue;
                }

                // Alarm Medic with no injured: respond to active problematic-people alarms/incidents!
                if g.role == GuardRole::MedicAlarm && g.mobile && !self.incidents.is_empty() {
                    let mut best_inc: Option<(Vec2, f32)> = None;
                    for inc in &self.incidents {
                        let d = (inc.pos.x - gpos.x).hypot(inc.pos.y - gpos.y);
                        if best_inc.map(|(_, bd)| d < bd).unwrap_or(true) {
                            best_inc = Some((inc.pos, d));
                        }
                    }
                    if let Some((ipos, d)) = best_inc {
                        if d > 3.0 {
                            staff_move(staff_grid, &mut self.guard_nav[gi], None, &mut gpos, ipos, 3.6, dt);
                        }
                        self.guard_positions[gi] = gpos;
                        continue;
                    }
                }
                // Otherwise fall through to custom patrol route or calm home orbit
            }

            // Static guards stay locked at their assigned post
            if !g.mobile {
                self.guard_positions[gi] = Vec2::new(g.x, g.y);
                continue;
            }

            let mut gpos = self.guard_positions[gi];

            // Custom Patrol Route: follow [home, ...patrol_route] smoothly (loop if closed, ping-pong if open)
            if !g.patrol_route.is_empty() {
                let home = Vec2::new(g.x, g.y);
                let mut waypoints = Vec::with_capacity(g.patrol_route.len() + 1);
                waypoints.push(home);
                waypoints.extend_from_slice(&g.patrol_route);

                let last_wp = waypoints[waypoints.len() - 1];
                let is_loop = waypoints.len() >= 3
                    && ((last_wp.x - home.x).hypot(last_wp.y - home.y) <= 1.5);
                let effective_len = if is_loop {
                    waypoints.len() - 1
                } else {
                    waypoints.len()
                };

                let mut wp_idx = self.guard_route_indices[gi].min(effective_len - 1);
                let mut forward = self.guard_route_forward[gi];
                let target = waypoints[wp_idx];

                let to_x = target.x - gpos.x;
                let to_y = target.y - gpos.y;
                let dist = (to_x * to_x + to_y * to_y).sqrt();
                let guard_speed = 3.2;
                // Waypoint unreachable (inside a stage / fenced off)? skip it after 6s instead of freezing
                let stalled = self.guard_nav[gi].track_progress(gpos, target, dt) > 6.0;
                if dist <= 0.45 || stalled {
                    if stalled {
                        self.guard_nav[gi] = GuardNav::default();
                    }
                    if is_loop {
                        wp_idx = (wp_idx + 1) % effective_len;
                    } else if forward {
                        if wp_idx + 1 < effective_len {
                            wp_idx += 1;
                        } else {
                            forward = false;
                            wp_idx = effective_len.saturating_sub(2);
                        }
                    } else if wp_idx > 0 {
                        wp_idx -= 1;
                    } else {
                        forward = true;
                        wp_idx = 1.min(effective_len - 1);
                    }
                    self.guard_route_indices[gi] = wp_idx;
                    self.guard_route_forward[gi] = forward;
                } else {
                    staff_move(staff_grid, &mut self.guard_nav[gi], None, &mut gpos, target, guard_speed, dt);
                }
                self.guard_positions[gi] = gpos;
                continue;
            }

            // Alarm Medics with no custom patrol route roam randomly across the festival grounds
            if g.role == GuardRole::MedicAlarm {
                let stalled = self.guard_nav[gi].stall_timer > 5.0;
                let target = match self.guard_wander_targets[gi] {
                    Some(t) if !stalled && (t.x - gpos.x).hypot(t.y - gpos.y) > 1.8 => t,
                    _ => {
                        let mut next_t = Vec2::new(g.x, g.y);
                        if !self.walkable_cells.is_empty() {
                            for _ in 0..24 {
                                let cand = self.walkable_cells[self.rng.gen_range(0..self.walkable_cells.len())];
                                if (cand.x - gpos.x).hypot(cand.y - gpos.y) > 4.0 {
                                    next_t = cand;
                                    break;
                                }
                            }
                        }
                        self.guard_nav[gi] = GuardNav::default();
                        self.guard_wander_targets[gi] = Some(next_t);
                        next_t
                    }
                };
                self.guard_nav[gi].track_progress(gpos, target, dt);
                staff_move(staff_grid, &mut self.guard_nav[gi], None, &mut gpos, target, 2.7, dt);
                self.guard_positions[gi] = gpos;
                continue;
            }

            let patrol_r = (g.radius * 2.2).max(16.0);
            let patrol_r_sq = patrol_r * patrol_r;

            let mut best_score = 0.0f32;
            let mut target = Vec2::new(g.x, g.y);

            // Scan density cells within patrol range for congestion hotspots
            for r in 0..self.density.rows {
                let wy = self.density.origin_y + (r as f32 + 0.5) * self.density.cell_size;
                let dy = wy - g.y;
                if dy * dy > patrol_r_sq {
                    continue;
                }
                for c in 0..self.density.cols {
                    let d = self.density.densities[r * self.density.cols + c];
                    if d < 1.5 {
                        continue;
                    }
                    let wx = self.density.origin_x + (c as f32 + 0.5) * self.density.cell_size;
                    let dx = wx - g.x;
                    let dist_sq = dx * dx + dy * dy;
                    if dist_sq <= patrol_r_sq {
                        let score = d / (1.0 + dist_sq.sqrt() * 0.08);
                        if score > best_score {
                            best_score = score;
                            target = Vec2::new(wx, wy);
                        }
                    }
                }
            }

            // Gentle patrol figure-eight around home post when no hotspot is nearby
            if best_score < 0.01 {
                let phase = self.sim_time_sec * 0.65 + gi as f32 * 1.7;
                let orbit = (g.radius * 0.35).min(3.5);
                target = Vec2::new(g.x + phase.cos() * orbit, g.y + (phase * 0.5).sin() * orbit);
            }

            let to_x = target.x - gpos.x;
            let to_y = target.y - gpos.y;
            let dist = (to_x * to_x + to_y * to_y).sqrt();
            if dist > 0.25 {
                staff_move(staff_grid, &mut self.guard_nav[gi], None, &mut gpos, target, 2.4, dt);
            }
            self.guard_positions[gi] = gpos;
        }

        // Apply deferred medic pickups, patient transport, handoffs to Static Medics, and treatment
        for (gi, ticket) in medic_pickups {
            self.medic_carrying_ticket[gi] = Some(ticket);
        }
        for (from_gi, to_static_gi, ticket) in medic_handoffs {
            self.medic_carrying_ticket[from_gi] = None;
            self.medic_carrying_ticket[to_static_gi] = Some(ticket);
        }
        for (p_idx, new_pos) in medic_carry_move {
            if !self.agents[p_idx].exited && self.agents[p_idx].state == AgentState::Injured {
                self.agents[p_idx].pos = new_pos;
            }
        }
        for (gi, inj_idx) in medic_treated {
            if self.agents[inj_idx].exited || self.agents[inj_idx].state != AgentState::Injured {
                continue;
            }
            self.agents[inj_idx].crush_stress = (self.agents[inj_idx].crush_stress - 0.36 * dt).max(0.0);
            if self.agents[inj_idx].crush_stress <= 0.25 {
                let calm_spot = self.pick_explore_target();
                self.agents[inj_idx].state = AgentState::CalmingDown;
                self.agents[inj_idx].goal = AgentGoal::Explore(calm_spot);
                self.agents[inj_idx].enjoyment = self.agents[inj_idx].enjoyment.max(0.45);
                self.medic_carrying_ticket[gi] = None;
                self.treated_count += 1;
            }
        }

        // Guard Safe-Queue Assignment: each dynamic security guard keeps the closest 10..=20 attendees in range
        // in an orderly, safe metered queue (protected from crush stress & injuries).
        let mut guard_safe_queued: Vec<bool> = vec![false; self.agents.len()];
        for (gi, g) in self.layout.guards.iter().enumerate() {
            if g.role.is_medic() {
                continue;
            }
            let gpos = self.guard_positions[gi];
            let r_sq = g.radius * g.radius;
            let cap = g.queue_capacity.clamp(1, 30);
            let mut in_range: Vec<(f32, usize)> = Vec::new();
            for (idx, a) in self.agents.iter().enumerate() {
                if a.exited || a.state == AgentState::Injured {
                    continue;
                }
                let dx = a.pos.x - gpos.x;
                let dy = a.pos.y - gpos.y;
                let d_sq = dx * dx + dy * dy;
                if d_sq <= r_sq {
                    in_range.push((d_sq, idx));
                }
            }
            in_range.sort_by(|a, b| a.0.total_cmp(&b.0));
            for &(_, idx) in in_range.iter().take(cap) {
                guard_safe_queued[idx] = true;
            }
        }

        // 1. Rebuild spatial hash and density grid
        self.spatial_hash.clear();
        self.density.clear_frame();
        for (i, a) in self.agents.iter().enumerate() {
            if !a.exited {
                self.spatial_hash.insert(i, a.pos.x, a.pos.y);
                self.density.add_agent(a.pos.x, a.pos.y);
            }
        }
        self.peak_density = self.density.finalize_densities();

        // 1b. Precompute friend-group centroids & average velocities (grouped by (group_id, goal_key))
        // so friends heading to the same destination stay clustered without fighting different stage goals
        let mut group_stats: HashMap<(u32, usize), (f32, f32, f32, f32, usize)> = HashMap::new();
        for a in &self.agents {
            if !a.exited && a.group_id > 0 && a.state != AgentState::Injured {
                let gkey = match a.goal {
                    AgentGoal::Stage(s) => s + 1,
                    AgentGoal::Explore(_) => 10_000,
                    _ => 0,
                };
                if gkey > 0 {
                    let entry = group_stats.entry((a.group_id, gkey)).or_insert((0.0, 0.0, 0.0, 0.0, 0));
                    entry.0 += a.pos.x;
                    entry.1 += a.pos.y;
                    entry.2 += a.vel.x;
                    entry.3 += a.vel.y;
                    entry.4 += 1;
                }
            }
        }

        let n = self.agents.len();
        let mut forces = vec![Vec2::new(0.0, 0.0); n];
        let mut contact_pressures = vec![0.0f32; n];
        let mut speed_caps = vec![f32::INFINITY; n];

        let scenario = self.layout.config.scenario;
        let is_exploring_mode = self.layout.config.exploration_mode;
        let crush_sep = AGENT_RADIUS * 2.05;
        let min_sep = AGENT_RADIUS * 2.05;
        let scenario_space_mult = match scenario {
            FestivalScenario::HeadlinerRush => 0.72,
            FestivalScenario::WeatherStorm => 0.82,
            FestivalScenario::StageChangeover => 0.85,
            FestivalScenario::Heatwave => 1.15,
            _ => 1.0,
        };
        let personal_space = if is_exploring_mode {
            AGENT_RADIUS * 8.1
        } else {
            AGENT_RADIUS * 6.0
        } * scenario_space_mult;
        let personal_space_sq = personal_space * personal_space;

        // 2. Pairwise social-force repulsion + contact pressure
        for i in 0..n {
            let a = &self.agents[i];
            if a.exited {
                continue;
            }
            let ax = a.pos.x;
            let ay = a.pos.y;
            let mut hard_fx = 0.0f32;
            let mut hard_fy = 0.0f32;
            let mut soft_fx = 0.0f32;
            let mut soft_fy = 0.0f32;
            let mut pressure = 0.0f32;
            let mut nearby_count = 0usize;

            self.spatial_hash.for_each_neighbor(ax, ay, |j| {
                if i == j {
                    return;
                }
                let b = &self.agents[j];
                if b.exited {
                    return;
                }
                let dx = ax - b.pos.x;
                let dy = ay - b.pos.y;
                let dist_sq = dx * dx + dy * dy;
                if dist_sq >= personal_space_sq {
                    return;
                }
                nearby_count += 1;
                let dist = dist_sq.sqrt();
                let (nx, ny) = if dist > 1e-4 {
                    (dx / dist, dy / dist)
                } else {
                    // Deterministic opposite-direction separation so stacked agents always split apart
                    let angle = ((i.wrapping_mul(2654435761) ^ j.wrapping_mul(2246822519)) % 360)
                        as f32
                        * std::f32::consts::PI
                        / 180.0;
                    let sign = if i < j { 1.0 } else { -1.0 };
                    (angle.cos() * sign, angle.sin() * sign)
                };

                if dist < min_sep {
                    // Firm separation push — difficult neighbors push harder!
                    let overlap = min_sep - dist;
                    let push = overlap * 16.0 * b.push_aggression;
                    hard_fx += nx * push;
                    hard_fy += ny * push;
                    if dist < crush_sep {
                        pressure += (crush_sep - dist) * b.push_aggression;
                    }
                } else {
                    // Broad personal space avoidance — friends stand closer together than strangers!
                    let comfort = 1.0 - (dist - min_sep) / (personal_space - min_sep);
                    let yield_factor = 1.5 - a.personality * 1.25;
                    let mode_boost = if is_exploring_mode { 1.45 } else { 1.0 };
                    let friend_scale = if a.group_id > 0 && a.group_id == b.group_id {
                        0.38
                    } else {
                        1.0
                    };
                    let rep = comfort * 3.6 * yield_factor * mode_boost * friend_scale;
                    soft_fx += nx * rep;
                    soft_fy += ny * rep;
                }
            });

            // Overcrowding boost: when too many people cluster in the same spot, boost soft personal-space spread
            if nearby_count >= 5 && !matches!(a.goal, AgentGoal::GateQueue(_) | AgentGoal::FenceQueue(_)) {
                let excess = (nearby_count - 4) as f32;
                let patience = (1.0 - a.personality * 1.35).max(0.0);
                let crowd_scale = 1.0 + (excess * 0.25 * patience).min(1.6);
                soft_fx *= crowd_scale;
                soft_fy *= crowd_scale;
            }

            let mut fx = hard_fx + soft_fx;
            let mut fy = hard_fy + soft_fy;

            // Friend-group cohesion & pace alignment: keep friend groups naturally clustered while walking
            if a.group_id > 0
                && a.state != AgentState::Injured
                && !self.evacuating
                && !matches!(
                    a.goal,
                    AgentGoal::GateQueue(_) | AgentGoal::CheckpointQueue(_) | AgentGoal::FenceQueue(_)
                )
            {
                let gkey = match a.goal {
                    AgentGoal::Stage(s) => s + 1,
                    AgentGoal::Explore(_) => 10_000,
                    _ => 0,
                };
                if gkey > 0 {
                    if let Some(&(sx, sy, svx, svy, cnt)) = group_stats.get(&(a.group_id, gkey)) {
                        if cnt >= 2 {
                            let inv = 1.0 / cnt as f32;
                            let gcx = sx * inv;
                            let gcy = sy * inv;
                            let gvx = svx * inv;
                            let gvy = svy * inv;
                            let gdx = gcx - ax;
                            let gdy = gcy - ay;
                            let gdist = (gdx * gdx + gdy * gdy).sqrt();
                            if gdist > 1.6 && gdist < 10.0 {
                                let pull = ((gdist - 1.6) * 0.75).min(2.2);
                                fx += (gdx / gdist) * pull;
                                fy += (gdy / gdist) * pull;
                            }
                            // Gentle velocity alignment so friends walk at a matching pace
                            fx += (gvx - a.vel.x) * 0.22;
                            fy += (gvy - a.vel.y) * 0.22;
                        }
                    }
                }
            }

            // Density-gradient dispersal: steer away from packed pockets toward emptier neighboring space
            let here_d = self.density.density_at(ax, ay);
            let disperse_thresh = if is_exploring_mode { 1.15 } else { 2.2 };
            if here_d > disperse_thresh
                && a.state != AgentState::Injured
                && !self.evacuating
                && !matches!(a.goal, AgentGoal::GateQueue(_) | AgentGoal::FenceQueue(_))
            {
                let step = DENSITY_CELL_SIZE;
                let gx = self.density.density_at(ax - step, ay) - self.density.density_at(ax + step, ay);
                let gy = self.density.density_at(ax, ay - step) - self.density.density_at(ax, ay + step);
                let g_len = (gx * gx + gy * gy).sqrt();
                if g_len > 0.05 {
                    let patience = if is_exploring_mode {
                        (1.25 - a.personality * 0.65).max(0.5)
                    } else {
                        (1.0 - a.personality * 1.4).max(0.0)
                    };
                    let mult = if is_exploring_mode { 2.0 } else { 1.6 };
                    let cap = if is_exploring_mode { 4.2 } else { 3.5 };
                    let spread_strength = ((here_d - disperse_thresh) * mult).min(cap) * patience;
                    fx += (gx / g_len) * spread_strength;
                    fy += (gy / g_len) * spread_strength;
                }
            }

            forces[i] = Vec2::new(fx, fy);
            contact_pressures[i] = pressure;
        }

        // 3. Flow-field driving force, guard influence, ad-spot diversion, and injury updates
        let injury_density_thresh = self.layout.config.injury_density_threshold.max(1.5);
        let injury_exposure = self.layout.config.injury_exposure_seconds.max(0.5);
        let mut at_risk = 0usize;
        let mut queued_total = 0usize;
        let mut newly_injured = Vec::new();
        let mut new_stage_goals = Vec::new();
        let mut bored_stage_agents: Vec<(usize, usize)> = Vec::new();
        let mut bored_ad_agents: Vec<(usize, usize)> = Vec::new();
        let mut early_leave_agents: Vec<usize> = Vec::new();
        let mut peace_retreat_agents: Vec<usize> = Vec::new();
        let mut ad_diversions: Vec<(usize, usize, bool, bool)> = Vec::new();
        let mut queue_captures: Vec<(usize, usize)> = Vec::new();
        let mut fence_queue_captures: Vec<(usize, usize)> = Vec::new();

        for i in 0..n {
            let a = &mut self.agents[i];
            if a.exited {
                continue;
            }
            if a.state == AgentState::Injured {
                a.vel = Vec2::new(0.0, 0.0);
                continue;
            }

            if a.ad_cooldown > 0.0 {
                a.ad_cooldown = (a.ad_cooldown - dt).max(0.0);
            }
            if a.queue_cooldown > 0.0 {
                a.queue_cooldown = (a.queue_cooldown - dt).max(0.0);
            }
            // Advance organic wander phase smoothly for natural imperfect human pathing
            a.wander_phase = (a.wander_phase + dt * (0.65 + (a.queue_slot % 7) as f32 * 0.08)) % std::f32::consts::TAU;

            // Capture passing attendees into internal Queue / VIP Queue checkpoints (when spawn_rate == 0 or GateKind::Queue)
            if !self.evacuating
                && matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::Explore(_))
                && a.queue_cooldown <= 0.0
            {
                for (gi, gate) in self.layout.gates.iter().enumerate() {
                    let is_internal_queue = gate.kind == GateKind::Queue
                        || (gate.kind == GateKind::Entrance && gate.spawn_rate <= 0.1)
                        || (gate.kind == GateKind::VipEntrance && gate.spawn_rate <= 0.1 && a.is_vip);
                    if !is_internal_queue {
                        continue;
                    }
                    let cap_r = (gate.width * 0.55).max(4.0);
                    let dx = a.pos.x - gate.x;
                    let dy = a.pos.y - gate.y;
                    if dx * dx + dy * dy <= cap_r * cap_r {
                        queue_captures.push((i, gi));
                        break;
                    }
                }
                // Capture passing attendees into node-to-node Queue / VIP Queue edges
                let already_captured = queue_captures.last().map(|&(idx, _)| idx == i).unwrap_or(false);
                if !already_captured {
                    for (fi, fence) in self.layout.fences.iter().enumerate() {
                        let eligible = match fence.kind {
                            FenceKind::Queue => true,
                            FenceKind::VipQueue => a.is_vip,
                            FenceKind::Fence => false,
                        };
                        if !eligible || fence.points.len() < 2 {
                            continue;
                        }
                        let mut near_edge = false;
                        for pair in fence.points.windows(2) {
                            if dist_to_seg(a.pos, pair[0], pair[1]) <= 3.2 {
                                near_edge = true;
                                break;
                            }
                        }
                        if near_edge {
                            if fence_queue_counts[fi] < fence_queue_caps[fi] {
                                fence_queue_counts[fi] += 1;
                                fence_queue_captures.push((i, fi));
                            } else {
                                // Queue gate is at length-based capacity: hold outside until space opens
                                speed_caps[i] = speed_caps[i].min(0.45);
                            }
                            break;
                        }
                    }
                }
            }

            let local_density = self.density.density_at(a.pos.x, a.pos.y);

            // Enjoyment Index update based on each person's peace_index vs local crowding & incidents!
            // Peaceful people (peace_index -> 1.0) prefer calm space (~0.7 ppl/m²) and dislike crowds;
            // Rowdy people (peace_index -> 0.0) enjoy high-energy packed crowds (~3.4 ppl/m²)!
            let ideal_density = (1.0 - a.peace_index) * 3.1 + 0.4;
            if local_density > ideal_density + 0.65 {
                let excess = local_density - (ideal_density + 0.65);
                let drain = excess * (0.006 + a.peace_index * 0.015) * dt;
                a.enjoyment = (a.enjoyment - drain).max(0.0);
            } else if matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::AdSpot(_)) {
                // Enjoying a show, advertised booth, or fun activity within their comfort zone boosts enjoyment.
                // At attractions only people actually being served get the fun; people in line get a little bored.
                let (boost, stress_relief) = match a.goal {
                    AgentGoal::AdSpot(ad_idx) => {
                        let cap = self.layout.ad_spots.get(ad_idx).map(|s| s.effective_capacity()).unwrap_or(1);
                        let served = ad_queue_rank.get(&i).map(|&(_, r)| r < cap).unwrap_or(false);
                        match self.layout.ad_spots.get(ad_idx) {
                            Some(spot) if served => {
                                let relief = match spot.kind {
                                    AdSpotKind::Ferris => 0.08,
                                    AdSpotKind::Arcade => 0.05,
                                    AdSpotKind::Food => 0.14,
                                    AdSpotKind::Chill => 0.22,
                                    AdSpotKind::Custom => 0.08,
                                    AdSpotKind::Ad => 0.04,
                                };
                                (spot.effective_fun(), relief)
                            }
                            Some(_) if a.ad_joined => (-0.004, 0.0),
                            _ => (0.004, 0.0),
                        }
                    }
                    _ => (0.022, 0.0),
                };
                a.enjoyment = (a.enjoyment + boost * dt).clamp(0.0, 1.0);
                if stress_relief > 0.0 {
                    a.crush_stress = (a.crush_stress - stress_relief * dt).max(0.0);
                }
            } else {
                a.enjoyment = (a.enjoyment + 0.010 * dt).min(1.0);
            }

            // Problematic people incidents: drain peaceful attendees' enjoyment and push them away
            for inc in &self.incidents {
                let idx_x = a.pos.x - inc.pos.x;
                let idx_y = a.pos.y - inc.pos.y;
                let idist = (idx_x * idx_x + idx_y * idx_y).sqrt();
                if idist < inc.radius {
                    let proximity = 1.0 - idist / inc.radius;
                    if a.peace_index > 0.42 {
                        a.enjoyment = (a.enjoyment - 0.075 * a.peace_index * proximity * dt).max(0.0);
                        if idist > 0.2 {
                            forces[i].x += (idx_x / idist) * (3.2 * a.peace_index * proximity);
                            forces[i].y += (idx_y / idist) * (3.2 * a.peace_index * proximity);
                        }
                    } else if idist > 0.2 {
                        // Rowdy/low-peace attendees shove outward harder inside the disruption
                        forces[i].x += (idx_x / idist) * (1.2 * proximity);
                        forces[i].y += (idx_y / idist) * (1.2 * proximity);
                    }
                }
            }

            // If enjoyment drops too low, peaceful people retreat to calmer areas or leave the festival early!
            if !self.evacuating
                && !matches!(
                    a.goal,
                    AgentGoal::Exit | AgentGoal::GateQueue(_) | AgentGoal::CheckpointQueue(_) | AgentGoal::FenceQueue(_)
                )
            {
                if a.enjoyment < 0.14 {
                    early_leave_agents.push(i);
                } else if a.enjoyment < 0.30
                    && a.peace_index > 0.55
                    && local_density > ideal_density + 0.9
                    && matches!(a.goal, AgentGoal::Stage(_))
                {
                    peace_retreat_agents.push(i);
                }
            }

            // Check Advertised Spot diversion when walking toward a stage or exploring
            if !self.evacuating
                && matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::Explore(_))
                && a.ad_cooldown <= 0.0
            {
                let congestion_boost = if local_density > 2.5 { 1.45 } else { 1.0 };
                for (ad_idx, ad) in self.layout.ad_spots.iter().enumerate() {
                    if !ad.active || ad.pull_strength <= 0.01 || a.last_bored_ad == Some(ad_idx) {
                        continue;
                    }
                    let dx = a.pos.x - ad.x;
                    let dy = a.pos.y - ad.y;
                    if dx * dx + dy * dy <= ad.radius * ad.radius {
                        let scenario_ad_mult = match scenario {
                            FestivalScenario::Heatwave => 2.3,
                            FestivalScenario::HeadlinerRush => 0.45,
                            FestivalScenario::WeatherStorm => 0.35,
                            FestivalScenario::PanicStampede => 0.15,
                            _ => 1.0,
                        };
                        // Fun activities (Ferris Wheel, Arcade, Food, Chill) appeal broadly even to difficult attendees,
                        // modulated by crowd-type affinity (e.g. Beer Hall -> rowdy, Chill/Art -> peaceful, VIP -> VIPs).
                        let base_receptive = match ad.kind {
                            AdSpotKind::Ad => a.ad_receptiveness,
                            AdSpotKind::Chill => (a.ad_receptiveness * 0.5 + a.peace_index * 0.6).clamp(0.25, 1.0),
                            _ => a.ad_receptiveness.max(0.45),
                        };
                        let affinity = Self::attraction_affinity(ad, a.personality, a.peace_index, a.is_vip);
                        let receptiveness = (base_receptive * affinity).clamp(0.05, 1.8);
                        // A long line makes the attraction much less tempting
                        if ad_line_full.get(ad_idx).copied().unwrap_or(false) {
                            continue;
                        }
                        let line_appeal =
                            Self::queue_appeal(ad_wait_est.get(ad_idx).copied().unwrap_or(0.0), a.personality, ad.dwell_seconds);
                        // Decision is re-rolled every tick, so square the appeal to keep it a "one look" choice
                        let line_appeal = line_appeal * line_appeal;
                        // Per-second diversion probability scaled by pull_strength * receptiveness * scenario * line
                        let prob = (ad.pull_strength
                            * line_appeal
                            * receptiveness
                            * congestion_boost
                            * scenario_ad_mult
                            * 1.4
                            * dt)
                            .clamp(0.0, 0.85);
                        if self.rng.gen::<f32>() < prob {
                            ad_diversions.push((i, ad_idx, a.is_easygoing(), a.is_difficult()));
                            ad_diverted_now[ad_idx] += 1;
                            if ad_diverted_now[ad_idx] >= ad_line_room[ad_idx] {
                                ad_line_full[ad_idx] = true;
                            }
                            break;
                        }
                    }
                }
            }

            // Compute desired velocity from current goal (including ordered Gate & AdSpot queues)
            let mut is_queuing_now = false;
            let mut desired_dir = match a.goal {
                AgentGoal::GateQueue(gi) => {
                    is_queuing_now = true;
                    if let Some(gate) = self.layout.gates.get(gi) {
                        let rank = gate_queue_rank.get(&i).map(|&(_, r)| r).unwrap_or(0);
                        let lanes = (gate.width / 1.8).floor().max(2.0) as usize;
                        let lane = rank % lanes;
                        let row = rank / lanes;
                        let center_x = self.nav_grid.origin_x + self.nav_grid.world_w * 0.5;
                        let dir_x = if gate.x < center_x { -1.0 } else { 1.0 };
                        // Difficult attendees creep closer & try to squeeze ahead in line
                        let spacing = 1.45 - a.personality * 0.30;
                        let lane_offset = (lane as f32 - (lanes as f32 - 1.0) * 0.5) * 1.65;
                        let min_x = self.nav_grid.origin_x + 1.2;
                        let max_x = self.nav_grid.origin_x + self.nav_grid.world_w - 1.2;
                        let min_y = self.nav_grid.origin_y + 1.2;
                        let max_y = self.nav_grid.origin_y + self.nav_grid.world_h - 1.2;
                        let target_x = (gate.x + dir_x * (0.6 + row as f32 * spacing)).clamp(min_x, max_x);
                        let target_y = (gate.y + lane_offset).clamp(min_y, max_y);
                        let dx = target_x - a.pos.x;
                        let dy = target_y - a.pos.y;
                        let dist = (dx * dx + dy * dy).sqrt();
                        if dist < 0.35 {
                            Vec2::new(0.0, 0.0)
                        } else {
                            speed_caps[i] = speed_caps[i].min(1.1 + a.personality * 0.6);
                            Vec2::new(dx / dist, dy / dist)
                        }
                    } else {
                        Vec2::new(0.0, 0.0)
                    }
                }
                AgentGoal::CheckpointQueue(gi) => {
                    is_queuing_now = true;
                    if let Some(gate) = self.layout.gates.get(gi) {
                        let rank = checkpoint_queue_rank.get(&i).map(|&(_, r)| r).unwrap_or(0);
                        // Single-file line (1 person wide) behind the queue gate along -normal
                        let back_x = -gate.rotation.cos();
                        let back_y = -gate.rotation.sin();
                        let spacing = 1.25 - a.personality * 0.2;
                        let min_x = self.nav_grid.origin_x + 1.2;
                        let max_x = self.nav_grid.origin_x + self.nav_grid.world_w - 1.2;
                        let min_y = self.nav_grid.origin_y + 1.2;
                        let max_y = self.nav_grid.origin_y + self.nav_grid.world_h - 1.2;
                        let target_x = (gate.x + back_x * (0.5 + rank as f32 * spacing)).clamp(min_x, max_x);
                        let target_y = (gate.y + back_y * (0.5 + rank as f32 * spacing)).clamp(min_y, max_y);
                        let dx = target_x - a.pos.x;
                        let dy = target_y - a.pos.y;
                        let dist = (dx * dx + dy * dy).sqrt();
                        if dist < 0.35 {
                            Vec2::new(0.0, 0.0)
                        } else {
                            speed_caps[i] = speed_caps[i].min(1.15);
                            Vec2::new(dx / dist, dy / dist)
                        }
                    } else {
                        Vec2::new(0.0, 0.0)
                    }
                }
                AgentGoal::FenceQueue(fi) => {
                    is_queuing_now = true;
                    if let Some((mid, tangent, out_n, edge_len)) = fence_frames.get(fi).and_then(|&v| v) {
                        let rank = fence_queue_rank.get(&i).map(|&(_, r)| r).unwrap_or(0);
                        // Fill from the MIDDLE of the edge outward, keeping clear margin from both endpoint nodes
                        let usable_span = (edge_len - 2.6).max(0.0);
                        let lanes = ((usable_span / 1.45).floor() as usize + 1).clamp(1, 10);
                        let lane = rank % lanes;
                        let row = rank / lanes;
                        let signed_slot = if lane == 0 {
                            0.0
                        } else {
                            let mag = ((lane + 1) / 2) as f32;
                            if lane % 2 == 1 { mag } else { -mag }
                        };
                        let lane_step = if lanes > 1 { usable_span / (lanes as f32) } else { 0.0 };
                        let lane_offset = (signed_slot * lane_step).clamp(-usable_span * 0.5, usable_span * 0.5);
                        let spacing = 1.25 - a.personality * 0.18;
                        let min_x = self.nav_grid.origin_x + 1.0;
                        let max_x = self.nav_grid.origin_x + self.nav_grid.world_w - 1.0;
                        let min_y = self.nav_grid.origin_y + 1.0;
                        let max_y = self.nav_grid.origin_y + self.nav_grid.world_h - 1.0;
                        let target_x = (mid.x + tangent.x * lane_offset + out_n.x * (0.95 + row as f32 * spacing))
                            .clamp(min_x, max_x);
                        let target_y = (mid.y + tangent.y * lane_offset + out_n.y * (0.95 + row as f32 * spacing))
                            .clamp(min_y, max_y);
                        let dx = target_x - a.pos.x;
                        let dy = target_y - a.pos.y;
                        let dist = (dx * dx + dy * dy).sqrt();
                        if dist < 0.35 {
                            Vec2::new(0.0, 0.0)
                        } else {
                            speed_caps[i] = speed_caps[i].min(1.25);
                            Vec2::new(dx / dist, dy / dist)
                        }
                    } else {
                        Vec2::new(0.0, 0.0)
                    }
                }
                AgentGoal::Stage(idx) => {
                    let fields = if a.is_vip {
                        &self.vip_stage_fields
                    } else {
                        &self.stage_fields
                    };
                    if let Some(ff) = fields.get(idx) {
                        let dist = ff.sample_dist(a.pos.x, a.pos.y);
                        if let Some(st) = self.layout.stages.get(idx) {
                            let scx = st.x + st.width * 0.5;
                            let scy = st.y + st.height * 0.5;
                            let half_w = st.width * 0.5;
                            let half_h = st.height * 0.5;
                            let rx = a.pos.x - scx;
                            let ry = a.pos.y - scy;
                            let rlen = (rx * rx + ry * ry).sqrt().max(0.1);

                            // Deterministic per-group (or per-solo) 360° angle + depth around the stage!
                            // Rowdy fans stand closer (2..7m), peaceful fans spread out wider (8..18m)
                            let seed_id = if a.group_id > 0 { a.group_id } else { a.queue_slot };
                            let h1 = seed_id.wrapping_mul(2654435761);
                            let h2 = seed_id.wrapping_mul(2246822519);
                            let pref_ang = ((h1 % 360) as f32) * std::f32::consts::PI / 180.0;
                            let depth_jitter = ((h2 % 100) as f32) / 100.0;
                            let pref_depth = 2.0 + a.peace_index * 11.5 + depth_jitter * 5.5;

                            let mut target_x = (scx + pref_ang.cos() * (half_w + pref_depth))
                                .clamp(self.nav_grid.origin_x + 1.5, self.nav_grid.origin_x + self.nav_grid.world_w - 1.5);
                            let mut target_y = (scy + pref_ang.sin() * (half_h + pref_depth))
                                .clamp(self.nav_grid.origin_y + 1.5, self.nav_grid.origin_y + self.nav_grid.world_h - 1.5);
                            let tc = ((target_x - self.nav_grid.origin_x) / self.nav_grid.cell_size)
                                .floor()
                                .clamp(0.0, (self.nav_grid.cols - 1) as f32) as usize;
                            let tr = ((target_y - self.nav_grid.origin_y) / self.nav_grid.cell_size)
                                .floor()
                                .clamp(0.0, (self.nav_grid.rows - 1) as f32) as usize;
                            if self.nav_grid.is_blocked(tc, tr) {
                                // If outer viewing spot is blocked by a fence/border, pull closer to stage perimeter
                                target_x = (scx + pref_ang.cos() * (half_w + 3.5))
                                    .clamp(self.nav_grid.origin_x + 1.5, self.nav_grid.origin_x + self.nav_grid.world_w - 1.5);
                                target_y = (scy + pref_ang.sin() * (half_h + 3.5))
                                    .clamp(self.nav_grid.origin_y + 1.5, self.nav_grid.origin_y + self.nav_grid.world_h - 1.5);
                            }
                            let to_tx = target_x - a.pos.x;
                            let to_ty = target_y - a.pos.y;
                            let to_target_dist = (to_tx * to_tx + to_ty * to_ty).sqrt();

                            let stage_outer_r = half_w.max(half_h) + pref_depth + 6.0;
                            // Attendees watching a stage gradually get bored of it over time (even if packed slightly outside their exact spot)
                            if !self.evacuating && rlen < stage_outer_r {
                                let bore_rate = if scenario == FestivalScenario::HeadlinerRush { 0.35 } else { 1.0 };
                                a.interest_timer -= dt * bore_rate;
                                if a.interest_timer <= 0.0 {
                                    bored_stage_agents.push((i, idx));
                                }
                            }
                            let target_vec = Vec2::new(target_x, target_y);
                            let grid = if a.is_vip { &self.vip_nav_grid } else { &self.nav_grid };
                            let clear_to_spot = has_line_of_sight(grid, a.pos, target_vec);
                            if a.stuck_timer < 0.8 && rlen < stage_outer_r && dist < pref_depth + 10.0 {
                                let cur_ang = ry.atan2(rx);
                                let mut ang_diff = (pref_ang - cur_ang) % std::f32::consts::TAU;
                                if ang_diff > std::f32::consts::PI {
                                    ang_diff -= std::f32::consts::TAU;
                                } else if ang_diff < -std::f32::consts::PI {
                                    ang_diff += std::f32::consts::TAU;
                                }

                                if ang_diff.abs() > 0.65 && !clear_to_spot {
                                    // Shortest collision-free path around the stage / fences to reach the viewing spot
                                    a.nav_repath_timer = (a.nav_repath_timer - dt).max(0.0);
                                    let need_repath = a.nav_repath_timer <= 0.0
                                        || a.nav_waypoint
                                            .map(|wp| (wp.x - a.pos.x).hypot(wp.y - a.pos.y) < 1.35)
                                            .unwrap_or(true);
                                    if need_repath {
                                        a.nav_waypoint = shortest_path_waypoint(grid, a.pos, target_vec, 1500);
                                        a.nav_repath_timer = 0.75;
                                    }
                                    speed_caps[i] = speed_caps[i].min(1.75);
                                    if let Some(wp) = a.nav_waypoint {
                                        Vec2::new(wp.x - a.pos.x, wp.y - a.pos.y).normalized()
                                    } else {
                                        ff.sample_dir(a.pos.x, a.pos.y)
                                    }
                                } else if to_target_dist > 2.2 {
                                    // Walk smoothly to their personal 360° spot (using shortest collision-free path if blocked)
                                    speed_caps[i] = speed_caps[i].min(1.55);
                                    if clear_to_spot {
                                        a.nav_waypoint = None;
                                        Vec2::new(to_tx / to_target_dist, to_ty / to_target_dist)
                                    } else {
                                        a.nav_repath_timer = (a.nav_repath_timer - dt).max(0.0);
                                        let need_repath = a.nav_repath_timer <= 0.0
                                            || a.nav_waypoint
                                                .map(|wp| (wp.x - a.pos.x).hypot(wp.y - a.pos.y) < 1.35)
                                                .unwrap_or(true);
                                        if need_repath {
                                            a.nav_waypoint = shortest_path_waypoint(grid, a.pos, target_vec, 1500);
                                            a.nav_repath_timer = 0.75;
                                        }
                                        if let Some(wp) = a.nav_waypoint {
                                            Vec2::new(wp.x - a.pos.x, wp.y - a.pos.y).normalized()
                                        } else {
                                            ff.sample_dir(a.pos.x, a.pos.y)
                                        }
                                    }
                                } else {
                                    // Settled in the audience around the stage
                                    Vec2::new(0.0, 0.0)
                                }
                            } else {
                                // Still approaching from across the festival grounds via flow field
                                let mut dir = ff.sample_dir(a.pos.x, a.pos.y);
                                if a.is_easygoing() && dist < 18.0 && dir.length() > 0.2 {
                                    let ahead_d = self.density.density_at(a.pos.x + dir.x * 3.0, a.pos.y + dir.y * 3.0);
                                    if ahead_d > 2.2 {
                                        let ca = 0.6428f32;
                                        let sa = 0.7660f32;
                                        let lx = dir.x * ca - dir.y * sa;
                                        let ly = dir.x * sa + dir.y * ca;
                                        let rx2 = dir.x * ca + dir.y * sa;
                                        let ry2 = -dir.x * sa + dir.y * ca;
                                        let ld = self.density.density_at(a.pos.x + lx * 3.0, a.pos.y + ly * 3.0);
                                        let rd = self.density.density_at(a.pos.x + rx2 * 3.0, a.pos.y + ry2 * 3.0);
                                        if ld < rd && ld + 0.7 < ahead_d {
                                            dir = Vec2::new(dir.x * 0.72 + lx * 0.28, dir.y * 0.72 + ly * 0.28).normalized();
                                        } else if rd + 0.7 < ahead_d {
                                            dir = Vec2::new(dir.x * 0.72 + rx2 * 0.28, dir.y * 0.72 + ry2 * 0.28).normalized();
                                        }
                                    }
                                }
                                dir
                            }
                        } else {
                            Vec2::new(0.0, 0.0)
                        }
                    } else {
                        Vec2::new(0.0, 0.0)
                    }
                }
                AgentGoal::AdSpot(idx) => {
                    if let Some(ad) = self.layout.ad_spots.get(idx) {
                        if !ad.active {
                            new_stage_goals.push(i);
                            Vec2::new(0.0, 0.0)
                        } else {
                            // Realistic attraction: `capacity` people are served at once (inside the footprint),
                            // everyone else waits in a 2-wide snaking line that grows toward the crowd.
                            let cap = ad.effective_capacity().max(1);
                            let inner_r = (ad.radius * 0.45).clamp(2.0, 9.0);
                            let ox = self.nav_grid.origin_x;
                            let oy = self.nav_grid.origin_y;
                            let ww = self.nav_grid.world_w;
                            let wh = self.nav_grid.world_h;
                            let to_c = Vec2::new(ox + ww * 0.5 - ad.x, oy + wh * 0.5 - ad.y);
                            let e = if to_c.length() > 1.0 { to_c.normalized() } else { Vec2::new(1.0, 0.0) };
                            let perp = Vec2::new(-e.y, e.x);
                            let line_slot = |q: usize| -> Vec2 {
                                let row = q / 2;
                                let lane = (q % 2) as f32;
                                let seg = row / 12;
                                let within = row % 12;
                                let step = if seg % 2 == 0 { within } else { 11 - within } as f32;
                                let along = inner_r + 1.4 + step * 0.85;
                                let lateral = seg as f32 * 1.9 + lane * 0.8 - 0.4;
                                Vec2::new(
                                    (ad.x + e.x * along + perp.x * lateral).clamp(ox + 1.0, ox + ww - 1.0),
                                    (ad.y + e.y * along + perp.y * lateral).clamp(oy + 1.0, oy + wh - 1.0),
                                )
                            };
                            let dist_to_center = (ad.x - a.pos.x).hypot(ad.y - a.pos.y);
                            let rank = if a.ad_joined { ad_queue_rank.get(&i).map(|&(_, r)| r) } else { None };

                            let (slot, served) = match rank {
                                Some(r) if r < cap => {
                                    // Spread the people being served over the attraction footprint (sunflower pattern)
                                    let k = r as f32;
                                    let rr = inner_r * ((k + 0.5) / cap as f32).sqrt() * 0.9;
                                    let th = k * 2.399_963;
                                    (Vec2::new(ad.x + th.cos() * rr, ad.y + th.sin() * rr), true)
                                }
                                Some(r) => (line_slot(r - cap), false),
                                None => {
                                    // Still walking there: head for the end of the line (or straight in if free)
                                    let waiting = self.ad_waiting.get(idx).copied().unwrap_or(0);
                                    let served_now = self.ad_served.get(idx).copied().unwrap_or(0);
                                    let tail = if served_now < cap && waiting == 0 {
                                        Vec2::new(ad.x, ad.y)
                                    } else {
                                        line_slot(waiting)
                                    };
                                    let near_tail = (tail.x - a.pos.x).hypot(tail.y - a.pos.y) < 2.2;
                                    if near_tail || dist_to_center <= inner_r + 1.5 {
                                        ad_joins.push(i);
                                    }
                                    (tail, false)
                                }
                            };

                            let dx = slot.x - a.pos.x;
                            let dy = slot.y - a.pos.y;
                            let dist = (dx * dx + dy * dy).sqrt();

                            if served {
                                // Ride / meal / show time only counts while actually inside
                                if dist < 2.5 || dist_to_center <= inner_r + 0.8 {
                                    a.dwell_timer -= dt;
                                }
                                if a.dwell_timer <= 0.0 {
                                    a.ad_cooldown = if ad.kind == AdSpotKind::Ad { 42.0 } else { 30.0 };
                                    a.last_bored_ad = Some(idx);
                                    bored_ad_agents.push((i, idx));
                                }
                            } else if a.ad_joined {
                                is_queuing_now = true;
                                a.ad_wait += dt;
                                // Balk: impatient people give up on a line that isn't moving fast enough
                                let patience = (25.0 + (1.0 - a.personality) * 55.0) * (1.0 + ad.dwell_seconds.max(2.0) / 30.0);
                                if a.ad_wait > patience {
                                    a.ad_cooldown = 25.0;
                                    a.last_bored_ad = Some(idx);
                                    a.enjoyment = (a.enjoyment - 0.05).max(0.0);
                                    bored_ad_agents.push((i, idx));
                                }
                            } else if a.vel.length() < 0.15 && dist_to_center > ad.radius + 10.0 {
                                // Can't get there (blocked) for a long time -> give up
                                a.ad_wait += dt;
                                if a.ad_wait > 20.0 {
                                    a.last_bored_ad = Some(idx);
                                    bored_ad_agents.push((i, idx));
                                }
                            }

                            if dist < 2.2 || (a.ad_joined && has_line_of_sight(&self.nav_grid, a.pos, slot) && dist < 8.0) {
                                if dist < 0.4 {
                                    Vec2::new(0.0, 0.0)
                                } else {
                                    speed_caps[i] = speed_caps[i].min(if served { 1.0 } else { 0.9 });
                                    Vec2::new(dx / dist, dy / dist)
                                }
                            } else if dist_to_center > ad.radius + 4.0 {
                                if let Some(ff) = self.ad_fields.get(idx) {
                                    ff.sample_dir(a.pos.x, a.pos.y)
                                } else {
                                    Vec2::new(dx / dist, dy / dist)
                                }
                            } else {
                                Vec2::new(dx / dist, dy / dist)
                            }
                        }
                    } else {
                        new_stage_goals.push(i);
                        Vec2::new(0.0, 0.0)
                    }
                }
                AgentGoal::Explore(target) => {
                    let dx = target.x - a.pos.x;
                    let dy = target.y - a.pos.y;
                    let dist = (dx * dx + dy * dy).sqrt();
                    if dist < 2.2 {
                        // Pause briefly to look around, then pick a new exploration spot
                        if a.dwell_timer <= 0.0 {
                            a.dwell_timer = self.rng.gen_range(2.0..=5.5);
                        } else {
                            a.dwell_timer -= dt;
                            if a.dwell_timer <= 0.0 {
                                new_stage_goals.push(i);
                            }
                        }
                        Vec2::new(0.0, 0.0)
                    } else {
                        // Occasionally pick a fresh target if blocked by a fence/wall
                        if a.vel.length() < 0.18 {
                            a.dwell_timer += dt;
                            if a.dwell_timer > 1.6 {
                                a.dwell_timer = 0.0;
                                new_stage_goals.push(i);
                            }
                        } else {
                            a.dwell_timer = 0.0;
                        }
                        speed_caps[i] = speed_caps[i].min(1.35 + a.personality * 0.45);
                        let grid = if a.is_vip { &self.vip_nav_grid } else { &self.nav_grid };
                        a.nav_repath_timer = (a.nav_repath_timer - dt).max(0.0);
                        let steer_pt = if has_line_of_sight(grid, a.pos, target) {
                            a.nav_waypoint = None;
                            Some(target)
                        } else {
                            let need_repath = a.nav_repath_timer <= 0.0
                                || a.nav_waypoint
                                    .map(|wp| {
                                        (wp.x - a.pos.x).hypot(wp.y - a.pos.y) < 1.35
                                            || !has_line_of_sight(grid, a.pos, wp)
                                    })
                                    .unwrap_or(true);
                            if need_repath {
                                a.nav_waypoint = shortest_path_waypoint(grid, a.pos, target, 1500);
                                a.nav_repath_timer = 0.85;
                            }
                            a.nav_waypoint
                        };
                        if let Some(wp) = steer_pt {
                            let mut dir = Vec2::new(wp.x - a.pos.x, wp.y - a.pos.y).normalized();
                            // Gently steer around dense crowd pockets when path ahead is clear
                            let ahead_d = self.density.density_at(a.pos.x + dir.x * 3.0, a.pos.y + dir.y * 3.0);
                            if ahead_d > 1.5 {
                                let ca = 0.5f32; // cos(60 deg)
                                let sa = 0.8660f32; // sin(60 deg)
                                let lx = dir.x * ca - dir.y * sa;
                                let ly = dir.x * sa + dir.y * ca;
                                let rx = dir.x * ca + dir.y * sa;
                                let ry = -dir.x * sa + dir.y * ca;
                                let lc = ((a.pos.x + lx * 2.0 - grid.origin_x) / grid.cell_size).floor().clamp(0.0, (grid.cols - 1) as f32) as usize;
                                let lr = ((a.pos.y + ly * 2.0 - grid.origin_y) / grid.cell_size).floor().clamp(0.0, (grid.rows - 1) as f32) as usize;
                                let rc = ((a.pos.x + rx * 2.0 - grid.origin_x) / grid.cell_size).floor().clamp(0.0, (grid.cols - 1) as f32) as usize;
                                let rr = ((a.pos.y + ry * 2.0 - grid.origin_y) / grid.cell_size).floor().clamp(0.0, (grid.rows - 1) as f32) as usize;
                                let l_score = if grid.is_blocked(lc, lr) { 99.0 } else { self.density.density_at(a.pos.x + lx * 3.0, a.pos.y + ly * 3.0) };
                                let r_score = if grid.is_blocked(rc, rr) { 99.0 } else { self.density.density_at(a.pos.x + rx * 3.0, a.pos.y + ry * 3.0) };
                                if l_score < r_score && l_score < 50.0 {
                                    dir = Vec2::new(lx, ly);
                                } else if r_score < 50.0 {
                                    dir = Vec2::new(rx, ry);
                                }
                            }
                            dir
                        } else {
                            // Exploration point is unreachable behind a closed barrier -> pick a new reachable goal
                            a.nav_waypoint = None;
                            new_stage_goals.push(i);
                            Vec2::new(0.0, 0.0)
                        }
                    }
                }
                AgentGoal::Exit => {
                    // Exits let people walk straight out of bounds!
                    let out_of_bounds = a.pos.x <= self.nav_grid.origin_x + 0.6
                        || a.pos.x >= self.nav_grid.origin_x + self.nav_grid.world_w - 0.6
                        || a.pos.y <= self.nav_grid.origin_y + 0.6
                        || a.pos.y >= self.nav_grid.origin_y + self.nav_grid.world_h - 0.6;
                    let has_exit_gates = self
                        .layout
                        .gates
                        .iter()
                        .any(|g| matches!(g.kind, GateKind::Exit | GateKind::Parking));
                    let near_exit = self.layout.gates.iter().any(|g| {
                        // Without any Exit/Parking gate, people leave through the spawn point they came from
                        (matches!(g.kind, GateKind::Exit | GateKind::Parking)
                            || (g.kind == GateKind::Spawn && !has_exit_gates))
                            && (a.pos.x - g.x).hypot(a.pos.y - g.y) <= (g.width * 0.5).max(2.6)
                    });
                    if out_of_bounds || near_exit {
                        a.exited = true;
                        continue;
                    }
                    if let Some(ff) = &self.exit_field {
                        let dist = ff.sample_dist(a.pos.x, a.pos.y);
                        if dist < 2.2 {
                            // Push directly outward across the nearest map edge
                            let d_left = (a.pos.x - self.nav_grid.origin_x).abs();
                            let d_right = (self.nav_grid.origin_x + self.nav_grid.world_w - a.pos.x).abs();
                            let d_bottom = (a.pos.y - self.nav_grid.origin_y).abs();
                            let d_top = (self.nav_grid.origin_y + self.nav_grid.world_h - a.pos.y).abs();
                            let m = d_left.min(d_right).min(d_bottom).min(d_top);
                            if m == d_left {
                                Vec2::new(-1.0, 0.0)
                            } else if m == d_right {
                                Vec2::new(1.0, 0.0)
                            } else if m == d_bottom {
                                Vec2::new(0.0, -1.0)
                            } else {
                                Vec2::new(0.0, 1.0)
                            }
                        } else {
                            ff.sample_dir(a.pos.x, a.pos.y)
                        }
                    } else {
                        Vec2::new(-1.0, 0.0)
                    }
                }
            };

            // Apply Guard & Queue Safe-Order Protection (keeps queues orderly and injury-free!)
            let in_guard_safe_queue = guard_safe_queued[i];
            let in_orderly_queue = in_guard_safe_queue
                || matches!(
                    a.goal,
                    AgentGoal::GateQueue(_) | AgentGoal::CheckpointQueue(_) | AgentGoal::FenceQueue(_)
                );
            if in_orderly_queue {
                is_queuing_now = true;
                if in_guard_safe_queue {
                    speed_caps[i] = speed_caps[i].min(0.85 + (1.0 - a.guard_compliance) * 0.45);
                }
                // Damp jostling forces so queued attendees stay neatly in order
                forces[i].x *= 0.55;
                forces[i].y *= 0.55;
            }

            // Scenario-specific panic stampede radial flee behavior
            let mut in_panic_zone = false;
            if scenario == FestivalScenario::PanicStampede && !self.evacuating {
                if let Some(epi) = self.panic_epicenter {
                    let pdx = a.pos.x - epi.x;
                    let pdy = a.pos.y - epi.y;
                    let pdist = (pdx * pdx + pdy * pdy).sqrt();
                    if pdist < 30.0 {
                        in_panic_zone = true;
                        let flee = if pdist > 0.2 {
                            Vec2::new(pdx / pdist, pdy / pdist)
                        } else {
                            Vec2::new(1.0, 0.0)
                        };
                        let panic_weight = (1.0 - pdist / 30.0).clamp(0.35, 0.95);
                        desired_dir = Vec2::new(
                            desired_dir.x * (1.0 - panic_weight) + flee.x * panic_weight,
                            desired_dir.y * (1.0 - panic_weight) + flee.y * panic_weight,
                        )
                        .normalized();
                    }
                }
            }

            let mut near_medic = false;
            for (gi, g) in self.layout.guards.iter().enumerate() {
                let gpos = self.guard_positions[gi];
                let dx = a.pos.x - gpos.x;
                let dy = a.pos.y - gpos.y;
                let dist_sq = dx * dx + dy * dy;
                if dist_sq <= g.radius * g.radius {
                    if g.role.is_medic() {
                        near_medic = true;
                        continue;
                    }
                    let falloff = 1.0 - (dist_sq.sqrt() / g.radius.max(0.1)) * 0.4;
                    let panic_compliance = if in_panic_zone { 0.45 } else { 1.0 };
                    let influence = a.guard_compliance * falloff * panic_compliance;
                    match g.mode {
                        GuardMode::Throttle => {
                            let cap = 0.55 + (1.0 - influence) * 1.4;
                            if cap < speed_caps[i] {
                                speed_caps[i] = cap;
                            }
                        }
                        GuardMode::Redirect => {
                            let rdir = Vec2::new(g.redirect_angle.cos(), g.redirect_angle.sin());
                            let weight = 0.85 * influence;
                            desired_dir = Vec2::new(
                                desired_dir.x * (1.0 - weight) + rdir.x * weight,
                                desired_dir.y * (1.0 - weight) + rdir.y * weight,
                            )
                            .normalized();
                        }
                    }
                }
            }

            // Occasional natural stationary hangout (chatting, checking phone, resting on a spot)
            if !self.evacuating
                && !in_orderly_queue
                && !in_panic_zone
                && matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::Explore(_))
            {
                if a.pause_timer > 0.0 {
                    a.pause_timer = (a.pause_timer - dt).max(0.0);
                    desired_dir = Vec2::new(0.0, 0.0);
                } else if local_density < 2.2
                    && desired_dir.length() > 0.2
                    && self.rng.gen::<f32>() < 0.016 * dt
                {
                    a.pause_timer = self.rng.gen_range(3.0..=8.5);
                    desired_dir = Vec2::new(0.0, 0.0);
                }
            }

            // Organic imperfect steering: rotate desired_dir by a smooth wander + personal heading bias
            // (suppressed when stuck so flow-field / unstick recovery steers cleanly!)
            if !self.evacuating
                && !in_orderly_queue
                && a.stuck_timer < 0.8
                && matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::Explore(_))
                && desired_dir.length() > 0.15
            {
                let err_angle = a.heading_bias * 0.42
                    + a.wander_phase.sin() * 0.20
                    + (a.wander_phase * 0.43 + a.queue_slot as f32 * 0.37).cos() * 0.08;
                let ca = err_angle.cos();
                let sa = err_angle.sin();
                desired_dir = Vec2::new(
                    desired_dir.x * ca - desired_dir.y * sa,
                    desired_dir.x * sa + desired_dir.y * ca,
                );
            }

            // Anti-stuck sidestep: if an actively walking agent has been stalling, smoothly steer
            // toward an unblocked direction before escalating to a full reposition below.
            if !in_orderly_queue && desired_dir.length() > 0.25 && a.stuck_timer > 1.0 {
                let grid = if a.is_vip { &self.vip_nav_grid } else { &self.nav_grid };
                let sign = if (a.queue_slot + (self.tick as u32 / 45)) % 2 == 0 { 1.0 } else { -1.0 };
                const ANGLES: [f32; 6] = [1.05, -1.05, 1.85, -1.85, 2.55, -2.55];
                for &ang in &ANGLES {
                    let a_rad = ang * sign;
                    let ca = a_rad.cos();
                    let sa = a_rad.sin();
                    let sx = desired_dir.x * ca - desired_dir.y * sa;
                    let sy = desired_dir.x * sa + desired_dir.y * ca;
                    if !grid.is_blocked_world(a.pos.x + sx * 1.4, a.pos.y + sy * 1.4) {
                        desired_dir = Vec2::new(sx, sy);
                        break;
                    }
                }
                a.nav_waypoint = None;
            }

            // Intermediate "Calming Down" stage (between normal and injured):
            // Attendees with elevated crush_stress actively step away from dense pockets & pause to calm down!
            let is_calming = a.state == AgentState::CalmingDown && !self.evacuating && !in_orderly_queue;
            if is_calming {
                if local_density > 1.75 {
                    let step = DENSITY_CELL_SIZE;
                    let gx = self.density.density_at(a.pos.x - step, a.pos.y)
                        - self.density.density_at(a.pos.x + step, a.pos.y);
                    let gy = self.density.density_at(a.pos.x, a.pos.y - step)
                        - self.density.density_at(a.pos.x, a.pos.y + step);
                    let gl = (gx * gx + gy * gy).sqrt();
                    if gl > 0.05 {
                        desired_dir = Vec2::new(gx / gl, gy / gl);
                        speed_caps[i] = speed_caps[i].min(1.65);
                    }
                } else if a.crush_stress > 0.45 {
                    // Severely shaken in open space: pause briefly to catch breath and recover quickly
                    desired_dir = Vec2::new(0.0, 0.0);
                    speed_caps[i] = speed_caps[i].min(0.6);
                }
            }

            // Integrate velocity & position (modulated by active FestivalScenario, road boost & cadence)
            let cadence = 0.91 + 0.18 * (a.wander_phase * 0.7).sin();
            let road_boost = if self.nav_grid.is_road_world(a.pos.x, a.pos.y) {
                1.12
            } else {
                1.0
            };
            let scenario_speed_mult = if in_panic_zone {
                1.45
            } else {
                match scenario {
                    FestivalScenario::HeadlinerRush => 1.28,
                    FestivalScenario::WeatherStorm => 1.18,
                    FestivalScenario::StageChangeover => 1.12,
                    FestivalScenario::Heatwave => 0.82,
                    FestivalScenario::VipSpillover if a.is_difficult() => 1.15,
                    _ => 1.0,
                }
            };
            let target_speed =
                (a.desired_speed * scenario_speed_mult * cadence * road_boost).min(speed_caps[i]);
            let drive_x = (desired_dir.x * target_speed - a.vel.x) * 4.5;
            let drive_y = (desired_dir.y * target_speed - a.vel.y) * 4.5;

            a.vel.x += (drive_x + forces[i].x) * dt;
            a.vel.y += (drive_y + forces[i].y) * dt;

            let max_v = target_speed * 1.35;
            let v_len = a.vel.length();
            if v_len > max_v && v_len > 1e-4 {
                a.vel.x = (a.vel.x / v_len) * max_v;
                a.vel.y = (a.vel.y / v_len) * max_v;
            }

            let prev_pos = a.pos;
            a.pos.x += a.vel.x * dt;
            a.pos.y += a.vel.y * dt;

            let wall_pressure = if matches!(a.goal, AgentGoal::Exit) {
                // Evacuating/exiting attendees still collide with fences & stages,
                // while stepping freely across the land border to leave the map.
                if a.is_vip {
                    self.vip_nav_grid.resolve_obstacles_allow_exit(&mut a.pos, AGENT_RADIUS)
                } else {
                    self.nav_grid.resolve_obstacles_allow_exit(&mut a.pos, AGENT_RADIUS)
                }
            } else if a.is_vip {
                self.vip_nav_grid.resolve_obstacles(&mut a.pos, AGENT_RADIUS)
            } else {
                self.nav_grid.resolve_obstacles(&mut a.pos, AGENT_RADIUS)
            };

            // Stuck detection & automatic repositioning: track actual post-collision movement so
            // wall-jitter, trapped pockets, and corner snags are caught even when pre-collision velocity
            // is nonzero. Intentionally skips injured, queuing, dwelling, and high-density crush crowds.
            {
                let grid = if a.is_vip { &self.vip_nav_grid } else { &self.nav_grid };
                let actual_speed = (a.pos.x - prev_pos.x).hypot(a.pos.y - prev_pos.y) / dt.max(1e-4);
                let in_blocked_cell = !matches!(a.goal, AgentGoal::Exit)
                    && grid.is_blocked_world(a.pos.x, a.pos.y);
                let actively_walking = !in_orderly_queue
                    && !is_calming
                    && a.pause_timer <= 0.0
                    && a.state != AgentState::Injured
                    && a.state != AgentState::AtAdSpot
                    && desired_dir.length() > 0.25;
                let blocked_ahead = actively_walking
                    && grid.is_blocked_world(a.pos.x + desired_dir.x * 1.3, a.pos.y + desired_dir.y * 1.3);
                let in_crowd_crush = local_density >= injury_density_thresh * 0.72;

                if in_blocked_cell && a.state != AgentState::Injured {
                    a.stuck_timer += dt * 2.5;
                } else if actively_walking
                    && actual_speed < 0.22
                    && (blocked_ahead || wall_pressure > 0.05 || !in_crowd_crush)
                {
                    a.stuck_timer += dt;
                } else if actual_speed >= 0.30 || !actively_walking {
                    a.stuck_timer = (a.stuck_timer - dt * 2.0).max(0.0);
                }

                let should_reposition = (in_blocked_cell && a.stuck_timer >= 0.9)
                    || (actively_walking && a.stuck_timer >= 3.2 && !in_crowd_crush);
                if should_reposition {
                    let min_ring = if in_blocked_cell { 1 } else { 2 };
                    if let Some(spot) = grid.find_reposition_spot(a.pos, desired_dir, min_ring, 14) {
                        a.pos = spot;
                        a.vel = Vec2::new(desired_dir.x * 0.4, desired_dir.y * 0.4);
                        a.stuck_timer = 0.0;
                        a.nav_waypoint = None;
                        a.nav_repath_timer = 0.0;
                        if matches!(a.goal, AgentGoal::Explore(_)) {
                            new_stage_goals.push(i);
                        }
                    }
                }
            }

            // Crush stress & injury detection (orderly queues & guard safe queues prevent crush injuries!)
            let total_contact = contact_pressures[i] + wall_pressure * 1.5;
            let density_excess = (local_density - injury_density_thresh).max(0.0);
            let pressure_excess = (total_contact - 0.55).max(0.0);

            if in_orderly_queue {
                a.crush_stress = (a.crush_stress - 0.8 * dt).max(0.0);
            } else if near_medic {
                // Nearby Medic actively calms distressed attendees 2.5x faster
                a.crush_stress = (a.crush_stress - 0.85 * dt).max(0.0);
            } else if scenario == FestivalScenario::Heatwave && matches!(a.goal, AgentGoal::AdSpot(_)) {
                // Resting at a hydration/chill spot during a heatwave rapidly relieves heat stress
                a.crush_stress = (a.crush_stress - 1.2 * dt).max(0.0);
            } else if density_excess > 0.0 || pressure_excess > 0.35 {
                let scenario_stress_mult = if in_panic_zone {
                    1.25
                } else if scenario == FestivalScenario::Heatwave {
                    1.35
                } else if scenario == FestivalScenario::HeadlinerRush {
                    1.15
                } else {
                    1.0
                };
                let base = if density_excess > 0.0 { 1.0 } else { 0.45 };
                let stress_rate = (base + density_excess * 0.65 + pressure_excess * 0.85)
                    * scenario_stress_mult
                    / injury_exposure;
                a.crush_stress = (a.crush_stress + stress_rate * dt).min(1.0);
            } else {
                let calm_decay = if a.state == AgentState::CalmingDown { 0.55 } else { 0.35 };
                a.crush_stress = (a.crush_stress - calm_decay * dt).max(0.0);
            }

            if a.crush_stress >= 1.0 {
                a.state = AgentState::Injured;
                a.vel = Vec2::new(0.0, 0.0);
                newly_injured.push((a.pos.x, a.pos.y, local_density));
            } else if !in_orderly_queue
                && (a.crush_stress >= 0.35
                    || (a.state == AgentState::CalmingDown && a.crush_stress >= 0.15))
            {
                a.state = AgentState::CalmingDown;
                at_risk += 1;
            } else if !in_orderly_queue && local_density >= injury_density_thresh * 0.85 {
                a.state = AgentState::AtRisk;
                at_risk += 1;
            } else if self.evacuating {
                a.state = AgentState::Evacuating;
            } else if is_queuing_now {
                a.state = AgentState::Queuing;
                queued_total += 1;
            } else if matches!(a.goal, AgentGoal::AdSpot(_)) {
                a.state = AgentState::AtAdSpot;
            } else {
                a.state = AgentState::Walking;
            }
        }

        // Apply deferred single-file Queue Checkpoint captures
        for (idx, gi) in queue_captures {
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            let ticket = self.next_queue_ticket;
            self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
            self.agents[idx].goal = AgentGoal::CheckpointQueue(gi);
            self.agents[idx].queue_slot = ticket;
            self.agents[idx].state = AgentState::Queuing;
        }

        // Apply deferred node-to-node FenceQueue captures
        for (idx, fi) in fence_queue_captures {
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            let ticket = self.next_queue_ticket;
            self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
            self.agents[idx].goal = AgentGoal::FenceQueue(fi);
            self.agents[idx].queue_slot = ticket;
            self.agents[idx].state = AgentState::Queuing;
        }

        // People who reached an attraction join its line (ticket = arrival order)
        for idx in ad_joins {
            if self.agents[idx].exited || self.agents[idx].state == AgentState::Injured {
                continue;
            }
            let ticket = self.next_queue_ticket;
            self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
            let a = &mut self.agents[idx];
            a.ad_joined = true;
            a.queue_slot = ticket;
            a.ad_wait = 0.0;
        }

        // Apply deferred ad-spot diversions
        for (idx, ad_idx, easy, diff) in ad_diversions {
            // Someone who got hurt this very tick must not wander off to an attraction
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            let mult = self.rng.gen_range(0.75..=1.25);
            self.assign_ad_goal(idx, ad_idx, mult);
            self.ad_spot_visits += 1;
            if easy {
                self.ad_spot_visits_easygoing += 1;
            } else if diff {
                self.ad_spot_visits_difficult += 1;
            }
        }

        // Reassign agents that finished dwelling at an ad spot or exploration waypoint
        for idx in new_stage_goals {
            let is_vip = self.agents[idx].is_vip;
            let goal = self.pick_next_goal(is_vip);
            self.agents[idx].goal = goal;
            self.agents[idx].dwell_timer = 0.0;
            self.agents[idx].interest_timer = self.rng.gen_range(22.0..=58.0);
            if self.agents[idx].state != AgentState::Injured {
                self.agents[idx].state = AgentState::Walking;
            }
        }

        // Apply early leavers (people whose enjoyment dropped too low decide to leave the festival)
        for idx in early_leave_agents {
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            self.agents[idx].goal = AgentGoal::Exit;
            self.agents[idx].state = AgentState::Walking;
            self.early_leavers += 1;
        }

        // Apply peaceful crowd retreats (peaceful people leave overcrowded stages for calmer spots)
        for idx in peace_retreat_agents {
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            if matches!(self.agents[idx].goal, AgentGoal::Exit) {
                continue;
            }
            let target = self.pick_explore_target();
            self.agents[idx].goal = AgentGoal::Explore(target);
            self.agents[idx].dwell_timer = 0.0;
            self.agents[idx].state = AgentState::Walking;
        }

        // Reassign agents that got bored at a stage to another stage, ad spot, or exploration
        for (idx, prev_stage) in bored_stage_agents {
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            let is_vip = self.agents[idx].is_vip;
            self.agents[idx].interest_timer = self.rng.gen_range(22.0..=58.0);
            let other_stages: Vec<usize> = self
                .layout
                .stages
                .iter()
                .enumerate()
                .filter(|&(i, s)| i != prev_stage && s.active && (is_vip || s.kind != StageKind::Vip))
                .map(|(i, _)| i)
                .collect();
            let u: f32 = self.rng.gen();
            let ad_chance = 0.55 + 0.35 * self.agents[idx].ad_receptiveness;
            let last_ad = self.agents[idx].last_bored_ad;
            let picked_ad = if u >= 0.50 && u < ad_chance {
                self.pick_attraction(idx, last_ad, false)
            } else {
                None
            };
            if !other_stages.is_empty() && u < 0.50 {
                let pick = other_stages[self.rng.gen_range(0..other_stages.len())];
                self.agents[idx].goal = AgentGoal::Stage(pick);
                self.agents[idx].state = AgentState::Walking;
            } else if let Some(ad_idx) = picked_ad {
                let is_fun = self.layout.ad_spots[ad_idx].kind != AdSpotKind::Ad;
                if is_fun || self.rng.gen::<f32>() < self.agents[idx].ad_receptiveness {
                    let mult = self.rng.gen_range(0.75..=1.25);
                    self.assign_ad_goal(idx, ad_idx, mult);
                } else {
                    let target = self.pick_explore_target();
                    self.agents[idx].goal = AgentGoal::Explore(target);
                    self.agents[idx].dwell_timer = 0.0;
                    self.agents[idx].state = AgentState::Walking;
                }
            } else {
                let target = self.pick_explore_target();
                self.agents[idx].goal = AgentGoal::Explore(target);
                self.agents[idx].dwell_timer = 0.0;
                self.agents[idx].state = AgentState::Walking;
            }
        }

        // Reassign agents that got bored at an Advertised Spot or Fun Activity to a Stage,
        // another Fun Activity / AdSpot, or Exploration (never immediately back to the same one!)
        for (idx, prev_ad) in bored_ad_agents {
            if self.agents[idx].state == AgentState::Injured || self.agents[idx].exited {
                continue;
            }
            let is_vip = self.agents[idx].is_vip;
            self.agents[idx].interest_timer = self.rng.gen_range(22.0..=55.0);
            let u: f32 = self.rng.gen();
            // Someone who just balked at a long line is more likely to try another attraction
            let balked = self.agents[idx].ad_joined && self.agents[idx].dwell_timer > 0.0;

            // Beer Hall / Bar effect: attendees who finish drinking at a beer hall / bar
            // have a higher chance of becoming aggressive/rowdy OR simply deciding to head home!
            if !balked {
                let is_beer_hall = self.layout.ad_spots.get(prev_ad).map_or(false, |ad| {
                    let n = ad.name.to_ascii_lowercase();
                    let t = ad.custom_type.to_ascii_lowercase();
                    n.contains("beer")
                        || n.contains("berăria")
                        || n.contains("beraria")
                        || n.contains("bar")
                        || n.contains("pub")
                        || n.contains("drink")
                        || t.contains("beer")
                        || t.contains("bar")
                        || t.contains("pub")
                });
                if is_beer_hall {
                    let beer_roll: f32 = self.rng.gen();
                    if beer_roll < 0.35 {
                        let a = &mut self.agents[idx];
                        a.personality = (a.personality + 0.32).min(1.0);
                        a.push_aggression = (a.push_aggression + 0.45).min(2.2);
                        a.peace_index = (a.peace_index - 0.38).max(0.0);
                        a.guard_compliance = (a.guard_compliance - 0.25).max(0.12);
                        a.desired_speed = (a.desired_speed + 0.22).min(3.1);
                    } else if beer_roll < 0.59 {
                        let a = &mut self.agents[idx];
                        a.ad_joined = false;
                        a.dwell_timer = 0.0;
                        a.goal = AgentGoal::Exit;
                        a.state = AgentState::Walking;
                        continue;
                    }
                }
            }

            let next = if u < if balked { 0.55 } else { 0.25 } {
                self.pick_attraction(idx, Some(prev_ad), true)
            } else {
                None
            };
            self.agents[idx].ad_joined = false;
            if let Some(next_ad) = next {
                let mult = self.rng.gen_range(0.75..=1.25);
                self.assign_ad_goal(idx, next_ad, mult);
            } else {
                let goal = self.pick_next_goal(is_vip);
                self.agents[idx].goal = goal;
                self.agents[idx].dwell_timer = 0.0;
                self.agents[idx].state = AgentState::Walking;
            }
        }

        // Record injury hotspots
        for (ix, iy, d) in newly_injured {
            self.injured_count += 1;
            self.density.record_injury(ix, iy, d);
        }

        self.at_risk_count = at_risk;
        self.queued_count = queued_total;

        // Remove any attendees who exited off the map
        self.agents.retain(|a| !a.exited);
    }

    /// Encode compact binary frame for WebSocket streaming:
    /// Header (16 bytes): agent_count(u32), hm_cols(u16), hm_rows(u16), sim_time(f32), flags(u32)
    /// Agents (10 bytes each): x(f32), y(f32), state(u8), personality(u8)
    /// Heatmap (hm_cols * hm_rows bytes): u8
    pub fn encode_binary_frame(&self) -> Vec<u8> {
        let agent_count = self.agents.len() as u32;
        let hm_cols = self.density.cols as u16;
        let hm_rows = self.density.rows as u16;
        let hm_len = self.density.densities.len();

        let mut buf = Vec::with_capacity(16 + self.agents.len() * 10 + hm_len);
        buf.extend_from_slice(&agent_count.to_le_bytes());
        buf.extend_from_slice(&hm_cols.to_le_bytes());
        buf.extend_from_slice(&hm_rows.to_le_bytes());
        buf.extend_from_slice(&self.sim_time_sec.to_le_bytes());

        let mut flags = 0u32;
        if self.running {
            flags |= 1;
        }
        if self.evacuating {
            flags |= 2;
        }
        buf.extend_from_slice(&flags.to_le_bytes());

        for a in &self.agents {
            buf.extend_from_slice(&a.pos.x.to_le_bytes());
            buf.extend_from_slice(&a.pos.y.to_le_bytes());
            let state_byte = (a.state as u8) | if a.is_vip { 0x80 } else { 0 };
            buf.push(state_byte);
            buf.push((a.personality * 255.0).round().clamp(0.0, 255.0) as u8);
        }

        self.density.encode_heatmap_bytes(&mut buf);

        // Trailing dynamic guard positions: guard_count(u16) + [x(f32), y(f32)] * guard_count
        let guard_count = self.guard_positions.len() as u16;
        buf.extend_from_slice(&guard_count.to_le_bytes());
        for gp in &self.guard_positions {
            buf.extend_from_slice(&gp.x.to_le_bytes());
            buf.extend_from_slice(&gp.y.to_le_bytes());
        }
        buf
    }

    pub fn telemetry(&self) -> TelemetrySnapshot {
        let mut stage_map: HashMap<usize, usize> = HashMap::new();
        let mut ad_map: HashMap<usize, usize> = HashMap::new();
        let mut currently_at_ad = 0usize;

        for a in &self.agents {
            match a.goal {
                AgentGoal::Stage(i) => *stage_map.entry(i).or_insert(0) += 1,
                AgentGoal::AdSpot(i) => {
                    *ad_map.entry(i).or_insert(0) += 1;
                    currently_at_ad += 1;
                }
                AgentGoal::GateQueue(_)
                | AgentGoal::CheckpointQueue(_)
                | AgentGoal::FenceQueue(_)
                | AgentGoal::Explore(_)
                | AgentGoal::Exit => {}
            }
        }

        let stage_counts = self
            .layout
            .stages
            .iter()
            .enumerate()
            .map(|(i, s)| EntityCount {
                id: s.id.clone(),
                name: s.name.clone(),
                count: *stage_map.get(&i).unwrap_or(&0),
                queued: 0,
                capacity: s.capacity as usize,
                wait_sec: 0.0,
            })
            .collect();

        let ad_spot_counts = self
            .layout
            .ad_spots
            .iter()
            .enumerate()
            .map(|(i, a)| EntityCount {
                id: a.id.clone(),
                name: a.name.clone(),
                // `count` = people inside being served right now
                count: self.ad_served.get(i).copied().unwrap_or_else(|| *ad_map.get(&i).unwrap_or(&0)),
                queued: self.ad_waiting.get(i).copied().unwrap_or(0),
                capacity: a.effective_capacity(),
                wait_sec: {
                    let w = self.ad_expected_wait(i);
                    if w.is_finite() { (w * 10.0).round() / 10.0 } else { 0.0 }
                },
            })
            .collect();

        let mut entrance_counts = Vec::new();
        for (fi, f) in self.layout.fences.iter().enumerate() {
            if matches!(f.kind, FenceKind::Queue | FenceKind::VipQueue) {
                entrance_counts.push(EntityCount {
                    id: f.id.clone(),
                    name: if f.kind == FenceKind::VipQueue {
                        "VIP Queue".into()
                    } else {
                        "Queue".into()
                    },
                    count: self.fence_entry_counts.get(fi).copied().unwrap_or(0),
                    queued: 0,
                    capacity: 0,
                    wait_sec: 0.0,
                });
            }
        }
        for (gi, g) in self.layout.gates.iter().enumerate() {
            if matches!(
                g.kind,
                GateKind::Entrance | GateKind::VipEntrance | GateKind::Queue | GateKind::Spawn | GateKind::Parking
            ) {
                entrance_counts.push(EntityCount {
                    id: g.id.clone(),
                    name: g.name.clone(),
                    count: self.gate_entry_counts.get(gi).copied().unwrap_or(0),
                    queued: 0,
                    capacity: 0,
                    wait_sec: 0.0,
                });
            }
        }

        // Safety score 0..=100 penalized by injuries, peak density, and at-risk ratio
        let injury_penalty = (self.injured_count as f32 * 4.5).min(65.0);
        let density_penalty = ((self.peak_density - 2.5).max(0.0) * 6.0).min(25.0);
        let risk_ratio = if self.agents.is_empty() {
            0.0
        } else {
            self.at_risk_count as f32 / self.agents.len() as f32
        };
        let risk_penalty = (risk_ratio * 35.0).min(20.0);
        let safety_score = (100.0 - injury_penalty - density_penalty - risk_penalty)
            .round()
            .clamp(0.0, 100.0) as u8;

        let (festival_time, festival_phase) = self.festival_time_and_phase();
        let arrival_rate_pct = (self.arrival_multiplier() * 100.0).round() as u16;

        let enjoyment_index = if self.agents.is_empty() {
            80u8
        } else {
            let sum: f32 = self.agents.iter().map(|a| a.enjoyment).sum();
            ((sum / self.agents.len() as f32) * 100.0)
                .round()
                .clamp(0.0, 100.0) as u8
        };
        let incident_markers: Vec<IncidentMarker> = self
            .incidents
            .iter()
            .map(|inc| IncidentMarker {
                x: (inc.pos.x * 10.0).round() / 10.0,
                y: (inc.pos.y * 10.0).round() / 10.0,
                kind: inc.kind.to_string(),
                radius: inc.radius,
            })
            .collect();

        TelemetrySnapshot {
            tick: self.tick,
            sim_time_sec: (self.sim_time_sec * 10.0).round() / 10.0,
            festival_time,
            festival_phase,
            arrival_rate_pct,
            world_origin_x: self.nav_grid.origin_x,
            world_origin_y: self.nav_grid.origin_y,
            world_width: self.nav_grid.world_w,
            world_height: self.nav_grid.world_h,
            running: self.running,
            evacuating: self.evacuating,
            exploration_mode: self.layout.config.exploration_mode,
            scenario: self.layout.config.scenario,
            total_agents: self.agents.len(),
            vip_count: self.agents.iter().filter(|a| a.is_vip).count(),
            queued_count: self.queued_count,
            injured_count: self.injured_count,
            treated_count: self.treated_count,
            at_risk_count: self.at_risk_count,
            peak_density: (self.peak_density * 10.0).round() / 10.0,
            ad_spot_visits: self.ad_spot_visits,
            ad_spot_visits_easygoing: self.ad_spot_visits_easygoing,
            ad_spot_visits_difficult: self.ad_spot_visits_difficult,
            currently_at_ad_spots: currently_at_ad,
            safety_score,
            enjoyment_index,
            early_leavers: self.early_leavers,
            active_incidents: self.incidents.len(),
            incident_markers,
            injury_hotspots: self.density.injury_hotspots(),
            stage_counts,
            ad_spot_counts,
            entrance_counts,
        }
    }
}

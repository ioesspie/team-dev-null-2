use std::collections::HashMap;

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::model::{
    EntityCount, FestivalLayout, GateKind, GuardMode, TelemetrySnapshot, Vec2,
};
use crate::sim::flow_field::{goal_cells_around_stage, goal_cells_disk, FlowField};
use crate::sim::grid::NavGrid;
use crate::sim::metrics::DensityTracker;
use crate::sim::spatial_hash::SpatialHash;

const AGENT_RADIUS: f32 = 0.32;
const NAV_CELL_SIZE: f32 = 1.0;
const DENSITY_CELL_SIZE: f32 = 2.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentGoal {
    GateQueue(usize),
    Stage(usize),
    AdSpot(usize),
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
    pub queue_slot: u32,
    pub exited: bool,
}

impl Agent {
    pub fn is_difficult(&self) -> bool {
        self.personality >= 0.66
    }

    pub fn is_easygoing(&self) -> bool {
        self.personality < 0.34
    }
}

pub struct SimEngine {
    pub layout: FestivalLayout,
    pub nav_grid: NavGrid,
    pub stage_fields: Vec<FlowField>,
    pub ad_fields: Vec<FlowField>,
    pub exit_field: Option<FlowField>,
    pub spatial_hash: SpatialHash,
    pub density: DensityTracker,
    pub agents: Vec<Agent>,

    pub tick: u64,
    pub sim_time_sec: f32,
    pub running: bool,
    pub evacuating: bool,

    pub peak_density: f32,
    pub injured_count: usize,
    pub at_risk_count: usize,
    pub queued_count: usize,
    pub ad_spot_visits: usize,
    pub ad_spot_visits_easygoing: usize,
    pub ad_spot_visits_difficult: usize,

    spawn_accumulators: Vec<f32>,
    gate_service_accumulators: Vec<f32>,
    next_queue_ticket: u32,
    rng: StdRng,
}

impl SimEngine {
    pub fn new(layout: FestivalLayout) -> Self {
        Self::with_seed(layout, 42)
    }

    pub fn with_seed(layout: FestivalLayout, seed: u64) -> Self {
        let nav_grid = NavGrid::from_layout(&layout, NAV_CELL_SIZE);
        let spatial_hash = SpatialHash::new(
            nav_grid.origin_x,
            nav_grid.origin_y,
            nav_grid.world_w,
            nav_grid.world_h,
            2.0,
        );
        let density = DensityTracker::new(
            nav_grid.origin_x,
            nav_grid.origin_y,
            nav_grid.world_w,
            nav_grid.world_h,
            DENSITY_CELL_SIZE,
        );
        let spawn_accumulators = vec![0.0; layout.gates.len()];
        let gate_service_accumulators = vec![0.0; layout.gates.len()];

        let mut engine = Self {
            layout,
            nav_grid,
            stage_fields: Vec::new(),
            ad_fields: Vec::new(),
            exit_field: None,
            spatial_hash,
            density,
            agents: Vec::new(),
            tick: 0,
            sim_time_sec: 0.0,
            running: false,
            evacuating: false,
            peak_density: 0.0,
            injured_count: 0,
            at_risk_count: 0,
            queued_count: 0,
            ad_spot_visits: 0,
            ad_spot_visits_easygoing: 0,
            ad_spot_visits_difficult: 0,
            spawn_accumulators,
            gate_service_accumulators,
            next_queue_ticket: 1,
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
        self.evacuating = false;
        self.peak_density = 0.0;
        self.injured_count = 0;
        self.at_risk_count = 0;
        self.queued_count = 0;
        self.ad_spot_visits = 0;
        self.ad_spot_visits_easygoing = 0;
        self.ad_spot_visits_difficult = 0;
        self.spawn_accumulators = vec![0.0; self.layout.gates.len()];
        self.gate_service_accumulators = vec![0.0; self.layout.gates.len()];
        self.next_queue_ticket = 1;
        self.rebuild_navigation();
        self.spatial_hash = SpatialHash::new(
            self.nav_grid.origin_x,
            self.nav_grid.origin_y,
            self.nav_grid.world_w,
            self.nav_grid.world_h,
            2.0,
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

        // Stage audience flow fields
        self.stage_fields = self
            .layout
            .stages
            .iter()
            .map(|s| {
                let goals = goal_cells_around_stage(&self.nav_grid, s.x, s.y, s.width, s.height, 4.5);
                FlowField::build(&self.nav_grid, &goals)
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

        // Exit flow field (all exit gates combined, fallback to entrance gates)
        let mut exit_goals = Vec::new();
        for g in &self.layout.gates {
            if g.kind == GateKind::Exit {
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
                    let goal = self.pick_stage_goal();
                    self.agents[i].goal = goal;
                    self.agents[i].state = AgentState::Walking;
                }
            }
        }
    }

    fn pick_stage_goal(&mut self) -> AgentGoal {
        let mut total_weight = 0.0f32;
        let mut candidates = Vec::new();
        for (i, s) in self.layout.stages.iter().enumerate() {
            if s.active {
                let w = s.popularity.max(0.1);
                total_weight += w;
                candidates.push((i, total_weight));
            }
        }
        if candidates.is_empty() {
            if !self.layout.stages.is_empty() {
                return AgentGoal::Stage(0);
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

    /// Festival day clock starting at 14:00 (2:00 PM).
    /// 1 sim second = 4 festival minutes (so 60s = 4 hours: 14:00 -> 18:00 headliner rush).
    pub fn festival_hour(&self) -> f32 {
        14.0 + (self.sim_time_sec * 4.0) / 60.0
    }

    /// Realistic arrival curve: slow trickle in early hours, ramping smoothly into headliner rush.
    pub fn arrival_multiplier(&self) -> f32 {
        let h = self.festival_hour();
        if h < 15.0 {
            // 14:00 - 15:00 Early doors: 18% -> 30%
            0.18 + (h - 14.0) * 0.12
        } else if h < 17.0 {
            // 15:00 - 17:00 Afternoon warm-up: 30% -> 80%
            0.30 + ((h - 15.0) / 2.0) * 0.50
        } else if h < 19.5 {
            // 17:00 - 19:30 Headliner rush: 80% -> 140% peak
            0.80 + ((h - 17.0) / 2.5) * 0.60
        } else if h < 21.5 {
            // 19:30 - 21:30 Peak tapering down: 140% -> 40%
            1.40 - ((h - 19.5) / 2.0) * 1.0
        } else {
            // Late night trickle
            0.25
        }
    }

    pub fn festival_time_and_phase(&self) -> (String, String) {
        let h = self.festival_hour();
        let total_mins = (h * 60.0).floor() as u32;
        let hh = (total_mins / 60) % 24;
        let mm = total_mins % 60;
        let clock = format!("{hh:02}:{mm:02}");
        let phase = if h < 15.0 {
            "Early Doors"
        } else if h < 17.0 {
            "Afternoon Ramp"
        } else if h < 20.0 {
            "Headliner Rush"
        } else {
            "Late Night"
        };
        (clock, phase.to_string())
    }

    fn spawn_agents(&mut self, dt: f32) {
        if self.evacuating {
            return;
        }
        let target = self.layout.config.target_crowd_size;
        if self.agents.len() >= target {
            return;
        }

        let gate_count = self.layout.gates.len();
        if self.spawn_accumulators.len() != gate_count {
            self.spawn_accumulators = vec![0.0; gate_count];
            self.gate_service_accumulators = vec![0.0; gate_count];
        }

        let curve = self.arrival_multiplier();

        for gi in 0..gate_count {
            if self.agents.len() >= target {
                break;
            }
            let gate = self.layout.gates[gi].clone();
            if gate.kind != GateKind::Entrance {
                continue;
            }
            self.spawn_accumulators[gi] += gate.spawn_rate.max(1.0) * curve * dt;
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
                if self.agents.len() >= target {
                    break;
                }
                let slot_in_line = cur_queued + offset;
                let lanes = (gate.width / 1.8).floor().max(2.0) as usize;
                let lane = slot_in_line % lanes;
                let row = slot_in_line / lanes;

                // Queue extends outward (behind the gate, away from world center)
                let center_x = self.nav_grid.origin_x + self.nav_grid.world_w * 0.5;
                let dir_x = if gate.x < center_x { -1.0 } else { 1.0 };
                let lane_offset = (lane as f32 - (lanes as f32 - 1.0) * 0.5) * 1.15;
                let jitter = self.rng.gen_range(-0.25..=0.25);

                let min_x = self.nav_grid.origin_x + 1.2;
                let max_x = self.nav_grid.origin_x + self.nav_grid.world_w - 1.2;
                let min_y = self.nav_grid.origin_y + 1.2;
                let max_y = self.nav_grid.origin_y + self.nav_grid.world_h - 1.2;

                let mut pos = Vec2::new(
                    (gate.x + dir_x * (1.2 + row as f32 * 0.95) + jitter).clamp(min_x, max_x),
                    (gate.y + lane_offset + jitter).clamp(min_y, max_y),
                );
                self.nav_grid.resolve_obstacles(&mut pos, AGENT_RADIUS);

                let personality = self.spawn_personality();
                // Easygoing (0.0) -> slower, gentle push, patient in queues, obeys guards & ads
                // Difficult (1.0) -> faster, aggressive push, impatient in queues, resists guards & ads
                let desired_speed = 1.65 + personality * 1.15; // 1.65 .. 2.80 m/s
                let push_aggression = 0.55 + personality * 1.35; // 0.55 .. 1.90
                let guard_compliance = 1.0 - personality * 0.72; // 1.00 .. 0.28
                let ad_receptiveness = 1.0 - personality * 0.78; // 1.00 .. 0.22

                let ticket = self.next_queue_ticket;
                self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);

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
                    queue_slot: ticket,
                    exited: false,
                });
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

        let mut admitted_indices: Vec<usize> = Vec::new();
        for gi in 0..gate_count {
            let gate = &self.layout.gates[gi];
            if gate.kind != GateKind::Entrance {
                continue;
            }
            // Ticket/security throughput scales with gate width (~2.2 ppl/sec per meter of gate)
            let throughput = (gate.width * 2.2).clamp(6.0, 32.0);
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
                        && a.goal == AgentGoal::GateQueue(gi)
                })
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();

            if queued.is_empty() {
                self.gate_service_accumulators[gi] = self.gate_service_accumulators[gi].min(1.0);
                continue;
            }

            queued.sort_unstable_by_key(|&(ticket, _)| ticket);
            let admit_n = ready.min(queued.len());
            self.gate_service_accumulators[gi] -= admit_n as f32;

            for &(_, idx) in queued.iter().take(admit_n) {
                admitted_indices.push(idx);
            }
        }

        for idx in admitted_indices {
            let goal = self.pick_stage_goal();
            self.agents[idx].goal = goal;
            self.agents[idx].state = AgentState::Walking;
        }
    }

    /// Advance the simulation by one tick (`dt` in seconds, typically 1/30s).
    pub fn step(&mut self, dt: f32) {
        self.tick += 1;
        self.sim_time_sec += dt;

        self.spawn_agents(dt);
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

        let mut ad_queue_rank: HashMap<usize, (usize, usize)> = HashMap::new();
        for ai in 0..self.layout.ad_spots.len() {
            let mut list: Vec<(u32, usize)> = self
                .agents
                .iter()
                .enumerate()
                .filter(|(_, a)| !a.exited && a.goal == AgentGoal::AdSpot(ai))
                .map(|(idx, a)| (a.queue_slot, idx))
                .collect();
            list.sort_unstable_by_key(|&(t, _)| t);
            for (rank, &(_, idx)) in list.iter().enumerate() {
                ad_queue_rank.insert(idx, (ai, rank));
            }
        }

        // Guard Safe-Queue Assignment: each guard keeps the closest 10..=20 attendees in range
        // in an orderly, safe metered queue (protected from crush stress & injuries).
        let mut guard_safe_queued: Vec<bool> = vec![false; self.agents.len()];
        for g in &self.layout.guards {
            let r_sq = g.radius * g.radius;
            let cap = g.queue_capacity.clamp(10, 20);
            let mut in_range: Vec<(f32, usize)> = Vec::new();
            for (idx, a) in self.agents.iter().enumerate() {
                if a.exited || a.state == AgentState::Injured {
                    continue;
                }
                let dx = a.pos.x - g.x;
                let dy = a.pos.y - g.y;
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

        let n = self.agents.len();
        let mut forces = vec![Vec2::new(0.0, 0.0); n];
        let mut contact_pressures = vec![0.0f32; n];
        let mut speed_caps = vec![f32::INFINITY; n];

        let min_sep = AGENT_RADIUS * 2.05;
        let personal_space = AGENT_RADIUS * 3.2;
        let personal_space_sq = personal_space * personal_space;

        // 2. Pairwise social-force repulsion + contact pressure
        for i in 0..n {
            let a = &self.agents[i];
            if a.exited {
                continue;
            }
            let ax = a.pos.x;
            let ay = a.pos.y;
            let mut fx = 0.0f32;
            let mut fy = 0.0f32;
            let mut pressure = 0.0f32;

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
                let dist = dist_sq.sqrt();
                let (nx, ny) = if dist > 1e-4 {
                    (dx / dist, dy / dist)
                } else {
                    (1.0, 0.0)
                };

                if dist < min_sep {
                    // Physical body contact push — difficult neighbors push harder!
                    let overlap = min_sep - dist;
                    let push = overlap * 18.0 * b.push_aggression;
                    fx += nx * push;
                    fy += ny * push;
                    pressure += overlap * b.push_aggression;
                } else {
                    // Soft personal space avoidance — easygoing agents keep more personal space
                    let comfort = 1.0 - (dist - min_sep) / (personal_space - min_sep);
                    let yield_factor = 1.35 - a.personality * 0.7;
                    let rep = comfort * 2.4 * yield_factor;
                    fx += nx * rep;
                    fy += ny * rep;
                }
            });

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
        let mut ad_diversions: Vec<(usize, usize, bool, bool)> = Vec::new();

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

            let local_density = self.density.density_at(a.pos.x, a.pos.y);

            // Check Advertised Spot diversion when walking toward a stage
            if !self.evacuating && matches!(a.goal, AgentGoal::Stage(_)) && a.ad_cooldown <= 0.0 {
                let congestion_boost = if local_density > 2.5 { 1.45 } else { 1.0 };
                for (ad_idx, ad) in self.layout.ad_spots.iter().enumerate() {
                    if !ad.active || ad.pull_strength <= 0.01 {
                        continue;
                    }
                    let dx = a.pos.x - ad.x;
                    let dy = a.pos.y - ad.y;
                    if dx * dx + dy * dy <= ad.radius * ad.radius {
                        // Per-second diversion probability scaled by pull_strength * personality receptiveness
                        let prob = (ad.pull_strength * a.ad_receptiveness * congestion_boost * 1.4 * dt)
                            .clamp(0.0, 0.85);
                        if self.rng.gen::<f32>() < prob {
                            ad_diversions.push((i, ad_idx, a.is_easygoing(), a.is_difficult()));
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
                        let spacing = 0.95 - a.personality * 0.25;
                        let lane_offset = (lane as f32 - (lanes as f32 - 1.0) * 0.5) * 1.15;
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
                AgentGoal::Stage(idx) => {
                    if let Some(ff) = self.stage_fields.get(idx) {
                        let dist = ff.sample_dist(a.pos.x, a.pos.y);
                        if dist < 2.2 {
                            Vec2::new(0.0, 0.0)
                        } else {
                            ff.sample_dir(a.pos.x, a.pos.y)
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
                            // Form a neat service queue line/arc around the advertised booth
                            let rank = ad_queue_rank.get(&i).map(|&(_, r)| r).unwrap_or(0);
                            let booths = 4usize;
                            let lane = rank % booths;
                            let row = rank / booths;
                            let angle = -1.2 + (lane as f32 / (booths - 1) as f32) * 2.4;
                            let q_dist = 2.4 + row as f32 * (0.95 - a.personality * 0.2);
                            let slot_x = (ad.x + angle.cos() * q_dist)
                                .clamp(self.nav_grid.origin_x + 1.5, self.nav_grid.origin_x + self.nav_grid.world_w - 1.5);
                            let slot_y = (ad.y + angle.sin() * q_dist)
                                .clamp(self.nav_grid.origin_y + 1.5, self.nav_grid.origin_y + self.nav_grid.world_h - 1.5);

                            let dx = slot_x - a.pos.x;
                            let dy = slot_y - a.pos.y;
                            let dist = (dx * dx + dy * dy).sqrt();

                            if dist < 2.2 {
                                if row > 0 {
                                    is_queuing_now = true;
                                }
                                // Front-row attendees get served faster; back rows wait in line
                                let service_rate = if row == 0 { 1.0 } else { 0.45 };
                                a.dwell_timer -= dt * service_rate;
                                if a.dwell_timer <= 0.0 {
                                    a.ad_cooldown = 18.0;
                                    new_stage_goals.push(i);
                                }
                                if dist < 0.45 {
                                    Vec2::new(0.0, 0.0)
                                } else {
                                    speed_caps[i] = speed_caps[i].min(1.0);
                                    Vec2::new(dx / dist, dy / dist)
                                }
                            } else if let Some(ff) = self.ad_fields.get(idx) {
                                ff.sample_dir(a.pos.x, a.pos.y)
                            } else {
                                Vec2::new(dx / dist, dy / dist)
                            }
                        }
                    } else {
                        new_stage_goals.push(i);
                        Vec2::new(0.0, 0.0)
                    }
                }
                AgentGoal::Exit => {
                    if let Some(ff) = &self.exit_field {
                        let dist = ff.sample_dist(a.pos.x, a.pos.y);
                        if dist < 2.5 {
                            a.exited = true;
                            continue;
                        }
                        ff.sample_dir(a.pos.x, a.pos.y)
                    } else {
                        Vec2::new(0.0, 0.0)
                    }
                }
            };

            // Apply Guard Safe-Queue & Steering (closest 10..=20 people in range are kept in a safe queue)
            let in_guard_safe_queue = guard_safe_queued[i];
            if in_guard_safe_queue {
                is_queuing_now = true;
                // Smoothly meter speed & damp jostling forces so the guard's queue stays calm and safe
                speed_caps[i] = speed_caps[i].min(0.85 + (1.0 - a.guard_compliance) * 0.45);
                forces[i].x *= 0.45;
                forces[i].y *= 0.45;
            }

            for g in &self.layout.guards {
                let dx = a.pos.x - g.x;
                let dy = a.pos.y - g.y;
                let dist_sq = dx * dx + dy * dy;
                if dist_sq <= g.radius * g.radius {
                    let falloff = 1.0 - (dist_sq.sqrt() / g.radius.max(0.1)) * 0.4;
                    let influence = a.guard_compliance * falloff;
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

            // Integrate velocity & position
            let target_speed = a.desired_speed.min(speed_caps[i]);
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

            a.pos.x += a.vel.x * dt;
            a.pos.y += a.vel.y * dt;

            let wall_pressure = self.nav_grid.resolve_obstacles(&mut a.pos, AGENT_RADIUS);

            // Crush stress & injury detection (attendees in a guard's safe 10-20 queue are protected!)
            let total_contact = contact_pressures[i] + wall_pressure * 1.5;
            let density_excess = (local_density - injury_density_thresh).max(0.0);
            let pressure_excess = (total_contact - 0.55).max(0.0);

            if in_guard_safe_queue {
                // Guard actively keeps closest 10-20 people in a safe metered queue
                a.crush_stress = (a.crush_stress - 0.8 * dt).max(0.0);
            } else if density_excess > 0.0 || pressure_excess > 0.35 {
                let base = if density_excess > 0.0 { 1.0 } else { 0.45 };
                let stress_rate = (base + density_excess * 0.65 + pressure_excess * 0.85) / injury_exposure;
                a.crush_stress = (a.crush_stress + stress_rate * dt).min(1.0);
            } else {
                a.crush_stress = (a.crush_stress - 0.35 * dt).max(0.0);
            }

            if a.crush_stress >= 1.0 {
                a.state = AgentState::Injured;
                a.vel = Vec2::new(0.0, 0.0);
                newly_injured.push((a.pos.x, a.pos.y, local_density));
            } else if !in_guard_safe_queue
                && (a.crush_stress >= 0.35 || local_density >= injury_density_thresh * 0.85)
            {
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

        // Apply deferred ad-spot diversions
        for (idx, ad_idx, easy, diff) in ad_diversions {
            let dwell = self.layout.ad_spots[ad_idx].dwell_seconds.max(2.0);
            let ticket = self.next_queue_ticket;
            self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
            self.agents[idx].goal = AgentGoal::AdSpot(ad_idx);
            self.agents[idx].queue_slot = ticket;
            self.agents[idx].dwell_timer = dwell * self.rng.gen_range(0.75..=1.25);
            self.agents[idx].state = AgentState::AtAdSpot;
            self.ad_spot_visits += 1;
            if easy {
                self.ad_spot_visits_easygoing += 1;
            } else if diff {
                self.ad_spot_visits_difficult += 1;
            }
        }

        // Reassign agents that finished dwelling at an ad spot
        for idx in new_stage_goals {
            let goal = self.pick_stage_goal();
            self.agents[idx].goal = goal;
            if self.agents[idx].state != AgentState::Injured {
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

        // Remove exited agents during evacuation
        if self.evacuating {
            self.agents.retain(|a| !a.exited);
        }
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
            buf.push(a.state as u8);
            buf.push((a.personality * 255.0).round().clamp(0.0, 255.0) as u8);
        }

        self.density.encode_heatmap_bytes(&mut buf);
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
                AgentGoal::GateQueue(_) | AgentGoal::Exit => {}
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
                count: *ad_map.get(&i).unwrap_or(&0),
            })
            .collect();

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
            total_agents: self.agents.len(),
            queued_count: self.queued_count,
            injured_count: self.injured_count,
            at_risk_count: self.at_risk_count,
            peak_density: (self.peak_density * 10.0).round() / 10.0,
            ad_spot_visits: self.ad_spot_visits,
            ad_spot_visits_easygoing: self.ad_spot_visits_easygoing,
            ad_spot_visits_difficult: self.ad_spot_visits_difficult,
            currently_at_ad_spots: currently_at_ad,
            safety_score,
            injury_hotspots: self.density.injury_hotspots(),
            stage_counts,
            ad_spot_counts,
        }
    }
}

use std::collections::HashMap;

use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use crate::model::{
    EntityCount, FestivalLayout, GateKind, GuardMode, StageKind, TelemetrySnapshot, Vec2,
};
use crate::sim::flow_field::{goal_cells_around_stage, goal_cells_disk, FlowField};
use crate::sim::grid::NavGrid;
use crate::sim::metrics::DensityTracker;
use crate::sim::spatial_hash::SpatialHash;

const AGENT_RADIUS: f32 = 0.32;
const NAV_CELL_SIZE: f32 = 1.0;
const DENSITY_CELL_SIZE: f32 = 2.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AgentGoal {
    GateQueue(usize),
    CheckpointQueue(usize),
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
    pub is_vip: bool,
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
    pub vip_nav_grid: NavGrid,
    pub stage_fields: Vec<FlowField>,
    pub vip_stage_fields: Vec<FlowField>,
    pub ad_fields: Vec<FlowField>,
    pub exit_field: Option<FlowField>,
    pub walkable_cells: Vec<Vec2>,
    pub spatial_hash: SpatialHash,
    pub density: DensityTracker,
    pub agents: Vec<Agent>,
    /// Live dynamic positions of guards (patrolling & moving toward nearby bottlenecks)
    pub guard_positions: Vec<Vec2>,
    guard_route_indices: Vec<usize>,
    guard_route_forward: Vec<bool>,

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
        let gate_service_accumulators = vec![0.0; layout.gates.len()];
        let guard_positions: Vec<Vec2> = layout.guards.iter().map(|g| Vec2::new(g.x, g.y)).collect();
        let guard_route_indices = vec![1usize; layout.guards.len()];
        let guard_route_forward = vec![true; layout.guards.len()];

        let mut engine = Self {
            layout,
            nav_grid,
            vip_nav_grid,
            stage_fields: Vec::new(),
            vip_stage_fields: Vec::new(),
            ad_fields: Vec::new(),
            exit_field: None,
            walkable_cells: Vec::new(),
            spatial_hash,
            density,
            agents: Vec::new(),
            guard_positions,
            guard_route_indices,
            guard_route_forward,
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
        self.guard_positions = self.layout.guards.iter().map(|g| Vec2::new(g.x, g.y)).collect();
        self.guard_route_indices = vec![1usize; self.layout.guards.len()];
        self.guard_route_forward = vec![true; self.layout.guards.len()];
        self.next_queue_ticket = 1;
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
            if matches!(self.agents[i].goal, AgentGoal::GateQueue(_)) {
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
            let w = s.popularity.max(0.1) * vip_boost;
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
            let is_vip_gate = gate.kind == GateKind::VipEntrance;
            if gate.kind != GateKind::Entrance && !is_vip_gate {
                continue;
            }
            if is_vip_gate && gate.spawn_rate <= 0.1 {
                // Internal VIP checkpoint (does not spawn new people, just controls access)
                continue;
            }
            let rate = if is_vip_gate {
                gate.spawn_rate * self.layout.config.vip_ratio.clamp(0.05, 0.15) * 3.0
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
                let ad_receptiveness = 1.0 - personality * 0.78; // 1.00 .. 0.22

                let ticket = self.next_queue_ticket;
                self.next_queue_ticket = self.next_queue_ticket.wrapping_add(1);
                let vip_prob = self.layout.config.vip_ratio.clamp(0.05, 0.15);
                let is_vip = if is_vip_gate {
                    true
                } else {
                    self.rng.gen::<f32>() < vip_prob
                };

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
                    is_vip,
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

        let mut admitted_indices: Vec<(usize, bool)> = Vec::new();
        for gi in 0..gate_count {
            let gate = &self.layout.gates[gi];
            let is_checkpoint = gate.kind == GateKind::Queue;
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
                (gate.width * 2.2).clamp(6.0, 32.0)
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

        let mut checkpoint_queue_rank: HashMap<usize, (usize, usize)> = HashMap::new();
        for gi in 0..self.layout.gates.len() {
            if self.layout.gates[gi].kind != GateKind::Queue {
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

        // Dynamic Guard Patrol & Hotspot Response:
        // Guards move smoothly toward the densest / highest-stress crowd pocket within 2.2x radius
        // of their assigned post, or return to patrol around their home post when calm.
        if self.guard_positions.len() != self.layout.guards.len() {
            self.guard_positions = self.layout.guards.iter().map(|g| Vec2::new(g.x, g.y)).collect();
            self.guard_route_indices = vec![1usize; self.layout.guards.len()];
            self.guard_route_forward = vec![true; self.layout.guards.len()];
        }
        for (gi, g) in self.layout.guards.iter().enumerate() {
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
                if dist <= 0.45 {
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
                    let step = (guard_speed * dt).min(dist);
                    gpos.x += (to_x / dist) * step;
                    gpos.y += (to_y / dist) * step;
                }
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
                let guard_speed = 2.4;
                let step = (guard_speed * dt).min(dist);
                gpos.x += (to_x / dist) * step;
                gpos.y += (to_y / dist) * step;
                self.nav_grid.resolve_obstacles(&mut gpos, AGENT_RADIUS * 1.2);
            }
            self.guard_positions[gi] = gpos;
        }

        // Guard Safe-Queue Assignment: each dynamic guard keeps the closest 10..=20 attendees in range
        // in an orderly, safe metered queue (protected from crush stress & injuries).
        let mut guard_safe_queued: Vec<bool> = vec![false; self.agents.len()];
        for (gi, g) in self.layout.guards.iter().enumerate() {
            let gpos = self.guard_positions[gi];
            let r_sq = g.radius * g.radius;
            let cap = g.queue_capacity.clamp(10, 20);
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

        let n = self.agents.len();
        let mut forces = vec![Vec2::new(0.0, 0.0); n];
        let mut contact_pressures = vec![0.0f32; n];
        let mut speed_caps = vec![f32::INFINITY; n];

        let is_exploring_mode = self.layout.config.exploration_mode;
        let crush_sep = AGENT_RADIUS * 2.05;
        let min_sep = AGENT_RADIUS * 2.05;
        let personal_space = if is_exploring_mode {
            AGENT_RADIUS * 8.1
        } else {
            AGENT_RADIUS * 6.0
        };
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
                    // Broad personal space avoidance — people stay comfortably separated in open space
                    let comfort = 1.0 - (dist - min_sep) / (personal_space - min_sep);
                    let yield_factor = 1.5 - a.personality * 1.25;
                    let mode_boost = if is_exploring_mode { 1.45 } else { 1.0 };
                    let rep = comfort * 3.6 * yield_factor * mode_boost;
                    soft_fx += nx * rep;
                    soft_fy += ny * rep;
                }
            });

            // Overcrowding boost: when too many people cluster in the same spot, boost soft personal-space spread
            if nearby_count >= 5 && !matches!(a.goal, AgentGoal::GateQueue(_)) {
                let excess = (nearby_count - 4) as f32;
                let patience = (1.0 - a.personality * 1.35).max(0.0);
                let crowd_scale = 1.0 + (excess * 0.25 * patience).min(1.6);
                soft_fx *= crowd_scale;
                soft_fy *= crowd_scale;
            }

            let mut fx = hard_fx + soft_fx;
            let mut fy = hard_fy + soft_fy;

            // Density-gradient dispersal: steer away from packed pockets toward emptier neighboring space
            let here_d = self.density.density_at(ax, ay);
            let disperse_thresh = if is_exploring_mode { 1.15 } else { 2.2 };
            if here_d > disperse_thresh
                && a.state != AgentState::Injured
                && !self.evacuating
                && !matches!(a.goal, AgentGoal::GateQueue(_))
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
        let mut ad_diversions: Vec<(usize, usize, bool, bool)> = Vec::new();
        let mut queue_captures: Vec<(usize, usize)> = Vec::new();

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

            // Capture passing attendees into single-file Queue Checkpoints (1 person at a time)
            if !self.evacuating
                && matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::Explore(_))
                && a.queue_cooldown <= 0.0
            {
                for (gi, gate) in self.layout.gates.iter().enumerate() {
                    if gate.kind != GateKind::Queue {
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
            }

            let local_density = self.density.density_at(a.pos.x, a.pos.y);

            // Check Advertised Spot diversion when walking toward a stage or exploring
            if !self.evacuating
                && matches!(a.goal, AgentGoal::Stage(_) | AgentGoal::Explore(_))
                && a.ad_cooldown <= 0.0
            {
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
                AgentGoal::Stage(idx) => {
                    let fields = if a.is_vip {
                        &self.vip_stage_fields
                    } else {
                        &self.stage_fields
                    };
                    if let Some(ff) = fields.get(idx) {
                        let dist = ff.sample_dist(a.pos.x, a.pos.y);
                        let settle_dist = 5.2 - a.personality * 2.8;
                        if dist < settle_dist + 2.5 && local_density > 1.55 && !a.is_difficult() {
                            // Wrap around the stage toward whichever side (CW vs CCW) has more open space!
                            if let Some(st) = self.layout.stages.get(idx) {
                                let scx = st.x + st.width * 0.5;
                                let scy = st.y + st.height * 0.5;
                                let rx = a.pos.x - scx;
                                let ry = a.pos.y - scy;
                                let rlen = (rx * rx + ry * ry).sqrt().max(0.1);
                                let tx = -ry / rlen;
                                let ty = rx / rlen;
                                let d_ccw = self.density.density_at(a.pos.x + tx * 3.5, a.pos.y + ty * 3.5);
                                let d_cw = self.density.density_at(a.pos.x - tx * 3.5, a.pos.y - ty * 3.5);
                                let pref_sign = if (d_ccw - d_cw).abs() > 0.2 {
                                    if d_ccw < d_cw { 1.0 } else { -1.0 }
                                } else if a.queue_slot % 2 == 0 {
                                    1.0
                                } else {
                                    -1.0
                                };
                                speed_caps[i] = speed_caps[i].min(1.45);
                                let out_bias = if dist < 1.8 { 0.15 } else { 0.0 };
                                Vec2::new(
                                    tx * pref_sign + (rx / rlen) * out_bias,
                                    ty * pref_sign + (ry / rlen) * out_bias,
                                )
                                .normalized()
                            } else {
                                Vec2::new(0.0, 0.0)
                            }
                        } else if dist < settle_dist {
                            Vec2::new(0.0, 0.0)
                        } else if dist < 8.5 && local_density > 2.5 && a.is_easygoing() {
                            let dir = ff.sample_dir(a.pos.x, a.pos.y);
                            Vec2::new(dir.x * 0.4, dir.y * 0.4)
                        } else {
                            let mut dir = ff.sample_dir(a.pos.x, a.pos.y);
                            // Smart lookahead: sidestep dense crowd pockets ahead toward a clearer side
                            if a.is_easygoing() && dist < 18.0 && dir.length() > 0.2 {
                                let ahead_d = self.density.density_at(a.pos.x + dir.x * 3.0, a.pos.y + dir.y * 3.0);
                                if ahead_d > 2.2 {
                                    let ca = 0.6428f32; // cos(50 deg)
                                    let sa = 0.7660f32; // sin(50 deg)
                                    let lx = dir.x * ca - dir.y * sa;
                                    let ly = dir.x * sa + dir.y * ca;
                                    let rx = dir.x * ca + dir.y * sa;
                                    let ry = -dir.x * sa + dir.y * ca;
                                    let ld = self.density.density_at(a.pos.x + lx * 3.0, a.pos.y + ly * 3.0);
                                    let rd = self.density.density_at(a.pos.x + rx * 3.0, a.pos.y + ry * 3.0);
                                    if ld < rd && ld + 0.7 < ahead_d {
                                        dir = Vec2::new(dir.x * 0.72 + lx * 0.28, dir.y * 0.72 + ly * 0.28).normalized();
                                    } else if rd + 0.7 < ahead_d {
                                        dir = Vec2::new(dir.x * 0.72 + rx * 0.28, dir.y * 0.72 + ry * 0.28).normalized();
                                    }
                                }
                            }
                            dir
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
                            let q_dist = 3.0 + row as f32 * (1.45 - a.personality * 0.25);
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
                        let mut dir = Vec2::new(dx / dist, dy / dist);
                        // Smart obstacle & crowd avoidance while exploring: steer smoothly around stages, fences & crowds
                        let grid = if a.is_vip { &self.vip_nav_grid } else { &self.nav_grid };
                        let ahead_x = a.pos.x + dir.x * 2.0;
                        let ahead_y = a.pos.y + dir.y * 2.0;
                        let ac = ((ahead_x - grid.origin_x) / grid.cell_size).floor().clamp(0.0, (grid.cols - 1) as f32) as usize;
                        let ar = ((ahead_y - grid.origin_y) / grid.cell_size).floor().clamp(0.0, (grid.rows - 1) as f32) as usize;
                        let ahead_blocked = grid.is_blocked(ac, ar);
                        let ahead_d = self.density.density_at(a.pos.x + dir.x * 3.0, a.pos.y + dir.y * 3.0);
                        if ahead_blocked || ahead_d > 1.3 {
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

            for (gi, g) in self.layout.guards.iter().enumerate() {
                let gpos = self.guard_positions[gi];
                let dx = a.pos.x - gpos.x;
                let dy = a.pos.y - gpos.y;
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

            let wall_pressure = if a.is_vip {
                self.vip_nav_grid.resolve_obstacles(&mut a.pos, AGENT_RADIUS)
            } else {
                self.nav_grid.resolve_obstacles(&mut a.pos, AGENT_RADIUS)
            };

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

        // Reassign agents that finished dwelling at an ad spot or exploration waypoint
        for idx in new_stage_goals {
            let is_vip = self.agents[idx].is_vip;
            let goal = self.pick_next_goal(is_vip);
            self.agents[idx].goal = goal;
            self.agents[idx].dwell_timer = 0.0;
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
            exploration_mode: self.layout.config.exploration_mode,
            total_agents: self.agents.len(),
            vip_count: self.agents.iter().filter(|a| a.is_vip).count(),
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

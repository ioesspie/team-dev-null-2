use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Vec2 {
    pub x: f32,
    pub y: f32,
}

impl Vec2 {
    pub fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }

    pub fn length(self) -> f32 {
        (self.x * self.x + self.y * self.y).sqrt()
    }

    pub fn normalized(self) -> Self {
        let len = self.length();
        if len > 1e-5 {
            Self {
                x: self.x / len,
                y: self.y / len,
            }
        } else {
            Self { x: 0.0, y: 0.0 }
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StageKind {
    Main,
    Second,
    Tent,
    Vip,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum StageShape {
    #[default]
    Rect,
    Rounded,
    Arc,
    Octagon,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Stage {
    pub id: String,
    pub name: String,
    pub kind: StageKind,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub rotation: f32,
    #[serde(default)]
    pub corner_radius: f32,
    #[serde(default)]
    pub corner_radii: Vec<f32>,
    #[serde(default)]
    pub custom_points: Vec<Vec2>,
    #[serde(default)]
    pub shape: StageShape,
    #[serde(default = "default_stage_capacity")]
    pub capacity: u32,
    #[serde(default = "default_popularity")]
    pub popularity: f32,
    #[serde(default = "default_true")]
    pub active: bool,
}

fn default_stage_capacity() -> u32 {
    800
}

fn default_popularity() -> f32 {
    1.0
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum FenceKind {
    #[default]
    Fence,
    Queue,
    VipQueue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fence {
    pub id: String,
    pub points: Vec<Vec2>,
    #[serde(default)]
    pub vip: bool,
    #[serde(default)]
    pub kind: FenceKind,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GuardMode {
    Throttle,
    Redirect,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum GuardRole {
    #[default]
    Security,
    /// Legacy alias + Alarm Medic: responds to alarms/injured across the grounds and brings them to a Static Medic
    #[serde(alias = "medic")]
    MedicAlarm,
    /// Patrol Medic: follows patrol route and brings injured people in proximity to a Static Medic
    MedicPatrol,
    /// Static Medic (First-Aid Post): stays fixed and treats patients brought in one at a time
    MedicStatic,
}

impl GuardRole {
    #[inline]
    pub fn is_medic(self) -> bool {
        matches!(self, Self::MedicAlarm | Self::MedicPatrol | Self::MedicStatic)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Guard {
    pub id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
    #[serde(default = "default_guard_radius")]
    pub radius: f32,
    pub mode: GuardMode,
    /// Direction in radians for Redirect mode (or facing orientation)
    #[serde(default)]
    pub redirect_angle: f32,
    /// Number of closest attendees in range kept in a safe, metered queue (10..=20)
    #[serde(default = "default_guard_queue_capacity")]
    pub queue_capacity: usize,
    /// true = patrols & responds dynamically to hotspots; false = stays fixed at assigned post
    #[serde(default = "default_true")]
    pub mobile: bool,
    /// Optional custom patrol waypoints (guard walks home -> wp[0] -> wp[1] -> ...)
    #[serde(default)]
    pub patrol_route: Vec<Vec2>,
    /// Security guard (default) or Medic (seeks out and treats injured attendees)
    #[serde(default)]
    pub role: GuardRole,
}

fn default_guard_radius() -> f32 {
    8.0
}

fn default_guard_queue_capacity() -> usize {
    16
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AdSpotKind {
    Ad,
    Ferris,
    Arcade,
    Food,
    Chill,
    /// User-defined attraction (name, capacity, ride time, colour set in the editor)
    Custom,
}

impl AdSpotKind {
    /// Realistic default number of people served at the same time.
    pub fn default_capacity(self) -> u32 {
        match self {
            Self::Ad => 10,
            Self::Ferris => 24,
            Self::Arcade => 12,
            Self::Food => 8,
            Self::Chill => 30,
            Self::Custom => 12,
        }
    }

    /// Default enjoyment gained per second while being served.
    pub fn default_fun(self) -> f32 {
        match self {
            Self::Ferris => 0.075,
            Self::Arcade => 0.065,
            Self::Food => 0.055,
            Self::Chill => 0.060,
            Self::Custom => 0.065,
            Self::Ad => 0.032,
        }
    }
}

impl Default for AdSpotKind {
    fn default() -> Self {
        Self::Ad
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdSpot {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: AdSpotKind,
    pub x: f32,
    pub y: f32,
    #[serde(default = "default_ad_radius")]
    pub radius: f32,
    #[serde(default)]
    pub rotation: f32,
    /// 0.0..1.0 attraction pull strength
    #[serde(default = "default_pull_strength")]
    pub pull_strength: f32,
    #[serde(default = "default_dwell_seconds")]
    pub dwell_seconds: f32,
    #[serde(default = "default_true")]
    pub active: bool,
    /// People served at the same time (0 = realistic default for the kind)
    #[serde(default)]
    pub capacity: u32,
    /// Custom attraction type label shown in the editor (e.g. "Bungee Jump")
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub custom_type: String,
    /// Optional display colour (#rrggbb) for custom attractions
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub color: String,
    /// Enjoyment gained per second while being served (0 = default for the kind)
    #[serde(default)]
    pub fun: f32,
}

impl AdSpot {
    pub fn effective_capacity(&self) -> usize {
        if self.capacity > 0 {
            self.capacity as usize
        } else {
            self.kind.default_capacity() as usize
        }
    }

    pub fn effective_fun(&self) -> f32 {
        if self.fun > 0.0 {
            self.fun
        } else {
            self.kind.default_fun()
        }
    }
}

fn default_ad_radius() -> f32 {
    14.0
}

fn default_pull_strength() -> f32 {
    0.7
}

fn default_dwell_seconds() -> f32 {
    8.0
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GateKind {
    Entrance,
    VipEntrance,
    Exit,
    Queue,
    /// Spawn point: where attendees arrive on the map (spawn_rate = people/sec at peak)
    Spawn,
    /// Parking lot: attendees arrive from parked cars and return here to leave at closing hours
    Parking,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Gate {
    pub id: String,
    pub name: String,
    pub kind: GateKind,
    pub x: f32,
    pub y: f32,
    #[serde(default = "default_gate_width")]
    pub width: f32,
    #[serde(default)]
    pub rotation: f32,
    /// Agents per second spawned at Entrance gates
    #[serde(default = "default_spawn_rate")]
    pub spawn_rate: f32,
}

fn default_gate_width() -> f32 {
    6.0
}

fn default_spawn_rate() -> f32 {
    35.0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FestivalScenario {
    #[default]
    Normal,
    HeadlinerRush,
    WeatherStorm,
    StageChangeover,
    PanicStampede,
    Heatwave,
    VipSpillover,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SimConfig {
    #[serde(default = "default_crowd_size")]
    pub target_crowd_size: usize,
    /// 0.0 = mostly easygoing, 1.0 = mostly difficult
    #[serde(default = "default_difficult_ratio")]
    pub difficult_ratio: f32,
    /// Fraction of attendees with VIP access (0.05..=0.15, default 0.10)
    #[serde(default = "default_vip_ratio")]
    pub vip_ratio: f32,
    /// Density in people/m^2 above which crush stress builds
    #[serde(default = "default_injury_density")]
    pub injury_density_threshold: f32,
    /// Seconds of sustained high pressure before an injury occurs
    #[serde(default = "default_injury_exposure")]
    pub injury_exposure_seconds: f32,
    #[serde(default = "default_speed_multiplier")]
    pub speed_multiplier: f32,
    /// When true, attendees roam and explore the whole festival grounds instead of all rushing stages
    #[serde(default)]
    pub exploration_mode: bool,
    /// Active festival crowd scenario controlling NPC behaviors
    #[serde(default)]
    pub scenario: FestivalScenario,
}

fn default_crowd_size() -> usize {
    1200
}

fn default_difficult_ratio() -> f32 {
    0.3
}

fn default_vip_ratio() -> f32 {
    0.10
}

fn default_injury_density() -> f32 {
    4.5
}

fn default_injury_exposure() -> f32 {
    2.5
}

fn default_speed_multiplier() -> f32 {
    1.0
}

fn default_enjoyment_index() -> u8 {
    80
}

impl Default for SimConfig {
    fn default() -> Self {
        Self {
            target_crowd_size: default_crowd_size(),
            difficult_ratio: default_difficult_ratio(),
            vip_ratio: default_vip_ratio(),
            injury_density_threshold: default_injury_density(),
            injury_exposure_seconds: default_injury_exposure(),
            speed_multiplier: default_speed_multiplier(),
            exploration_mode: false,
            scenario: FestivalScenario::Normal,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Road {
    pub id: String,
    #[serde(default = "default_road_name")]
    pub name: String,
    pub points: Vec<Vec2>,
    #[serde(default = "default_road_width")]
    pub width: f32,
    /// Optional per-edge width override (edge_widths[i] = width of segment points[i] -> points[i+1])
    #[serde(default)]
    pub edge_widths: Vec<f32>,
}

fn default_road_name() -> String {
    "Road".into()
}

fn default_road_width() -> f32 {
    6.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LandParcel {
    pub id: String,
    pub name: String,
    pub points: Vec<Vec2>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Zone {
    pub id: String,
    pub name: String,
    #[serde(default = "default_zone_color")]
    pub color: String,
    pub points: Vec<Vec2>,
    #[serde(default = "default_zone_opacity")]
    pub opacity: f32,
}

fn default_zone_color() -> String {
    "#38bdf8".into()
}

fn default_zone_opacity() -> f32 {
    0.16
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FestivalLayout {
    #[serde(default = "default_world_width")]
    pub width: f32,
    #[serde(default = "default_world_height")]
    pub height: f32,
    /// Legacy single land parcel polygon (kept for backwards compatibility).
    #[serde(default)]
    pub site_boundary: Vec<Vec2>,
    /// Multiple independent buildable land parcels.
    #[serde(default)]
    pub lands: Vec<LandParcel>,
    /// Named, colored interior zones inside the land boundary.
    #[serde(default)]
    pub zones: Vec<Zone>,
    #[serde(default)]
    pub stages: Vec<Stage>,
    #[serde(default)]
    pub fences: Vec<Fence>,
    #[serde(default)]
    pub roads: Vec<Road>,
    #[serde(default)]
    pub guards: Vec<Guard>,
    #[serde(default)]
    pub ad_spots: Vec<AdSpot>,
    #[serde(default)]
    pub gates: Vec<Gate>,
    #[serde(default)]
    pub config: SimConfig,
}

fn default_world_width() -> f32 {
    120.0
}

fn default_world_height() -> f32 {
    80.0
}

impl Default for FestivalLayout {
    fn default() -> Self {
        Self::bottleneck_demo()
    }
}

impl FestivalLayout {
    /// Compute world bounding box `(origin_x, origin_y, width, height)` enclosing
    /// the custom land boundary (if any) and all placed entities across any quadrant.
    pub fn world_bounds(&self) -> (f32, f32, f32, f32) {
        let mut min_x = f32::INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut max_y = f32::NEG_INFINITY;

        let mut include = |x: f32, y: f32| {
            if x < min_x { min_x = x; }
            if y < min_y { min_y = y; }
            if x > max_x { max_x = x; }
            if y > max_y { max_y = y; }
        };

        for p in &self.site_boundary {
            include(p.x, p.y);
        }
        for land in &self.lands {
            for p in &land.points {
                include(p.x, p.y);
            }
        }
        for s in &self.stages {
            include(s.x, s.y);
            include(s.x + s.width, s.y + s.height);
        }
        for f in &self.fences {
            for p in &f.points {
                include(p.x, p.y);
            }
        }
        for g in &self.guards {
            include(g.x - g.radius, g.y - g.radius);
            include(g.x + g.radius, g.y + g.radius);
        }
        for a in &self.ad_spots {
            include(a.x - a.radius, a.y - a.radius);
            include(a.x + a.radius, a.y + a.radius);
        }
        for g in &self.gates {
            include(g.x - g.width, g.y - g.width);
            include(g.x + g.width, g.y + g.width);
        }

        if !min_x.is_finite() {
            return (0.0, 0.0, self.width.max(40.0), self.height.max(40.0));
        }

        // If everything fits inside default 0..width x 0..height, keep clean (0,0) origin
        if min_x >= 0.0 && min_y >= 0.0 && max_x <= self.width && max_y <= self.height {
            return (0.0, 0.0, self.width.max(40.0), self.height.max(40.0));
        }

        let pad = 6.0;
        let ox = (min_x - pad).floor();
        let oy = (min_y - pad).floor();
        let w = ((max_x + pad) - ox).ceil().max(40.0);
        let h = ((max_y + pad) - oy).ceil().max(40.0);
        (ox, oy, w, h)
    }

    /// Starter preset: narrow corridor into a Main Stage that creates crush risk
    /// until the user activates the Advertised Spot or places a Redirect Guard.
    pub fn bottleneck_demo() -> Self {
        Self {
            width: 120.0,
            height: 80.0,
            site_boundary: vec![
                Vec2::new(0.0, 0.0),
                Vec2::new(120.0, 0.0),
                Vec2::new(120.0, 80.0),
                Vec2::new(0.0, 80.0),
            ],
            lands: vec![LandParcel {
                id: "land-1".into(),
                name: "Main Grounds".into(),
                points: vec![
                    Vec2::new(0.0, 0.0),
                    Vec2::new(120.0, 0.0),
                    Vec2::new(120.0, 80.0),
                    Vec2::new(0.0, 80.0),
                ],
            }],
            zones: vec![],
            stages: vec![Stage {
                id: "stage-main".into(),
                name: "Main Stage".into(),
                kind: StageKind::Main,
                x: 96.0,
                y: 26.0,
                width: 16.0,
                height: 28.0,
                rotation: 0.0,
                corner_radius: 0.0,
                corner_radii: vec![],
                custom_points: vec![],
                shape: StageShape::Rect,
                capacity: 1500,
                popularity: 1.0,
                active: true,
            }],
            fences: vec![
                Fence {
                    id: "fence-top".into(),
                    points: vec![
                        Vec2::new(42.0, 6.0),
                        Vec2::new(56.0, 37.0),
                        Vec2::new(66.0, 37.0),
                    ],
                    vip: false,
                    kind: FenceKind::Fence,
                },
                Fence {
                    id: "fence-bottom".into(),
                    points: vec![
                        Vec2::new(42.0, 74.0),
                        Vec2::new(56.0, 43.0),
                        Vec2::new(66.0, 43.0),
                    ],
                    vip: false,
                    kind: FenceKind::Fence,
                },
            ],
            roads: vec![],
            guards: vec![],
            ad_spots: vec![AdSpot {
                id: "ad-promo".into(),
                name: "Sponsor Chill & Free Water".into(),
                kind: AdSpotKind::Ad,
                x: 34.0,
                y: 20.0,
                radius: 24.0,
                rotation: 0.0,
                pull_strength: 0.75,
                dwell_seconds: 10.0,
                active: false,
                capacity: 0,
                custom_type: String::new(),
                color: String::new(),
                fun: 0.0,
            }],
            gates: vec![
                Gate {
                    id: "gate-in-1".into(),
                    name: "West Entrance".into(),
                    kind: GateKind::Entrance,
                    x: 8.0,
                    y: 40.0,
                    width: 10.0,
                    rotation: 0.0,
                    spawn_rate: 45.0,
                },
                Gate {
                    id: "gate-out-1".into(),
                    name: "South Exit".into(),
                    kind: GateKind::Exit,
                    x: 80.0,
                    y: 74.0,
                    width: 10.0,
                    rotation: 0.0,
                    spawn_rate: 0.0,
                },
            ],
            config: SimConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IncidentMarker {
    pub x: f32,
    pub y: f32,
    pub kind: String,
    pub radius: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InjuryHotspot {
    pub x: f32,
    pub y: f32,
    pub count: u32,
    pub peak_density: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntityCount {
    pub id: String,
    pub name: String,
    pub count: usize,
    /// Attractions: people waiting in line (not yet being served)
    #[serde(default)]
    pub queued: usize,
    /// Attractions/stages: capacity
    #[serde(default)]
    pub capacity: usize,
    /// Attractions: estimated wait in seconds for someone joining the line now
    #[serde(default)]
    pub wait_sec: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetrySnapshot {
    pub tick: u64,
    pub sim_time_sec: f32,
    pub festival_time: String,
    pub festival_phase: String,
    pub arrival_rate_pct: u16,
    pub world_origin_x: f32,
    pub world_origin_y: f32,
    pub world_width: f32,
    pub world_height: f32,
    pub running: bool,
    pub evacuating: bool,
    pub exploration_mode: bool,
    #[serde(default)]
    pub scenario: FestivalScenario,
    pub total_agents: usize,
    pub vip_count: usize,
    pub queued_count: usize,
    pub injured_count: usize,
    #[serde(default)]
    pub treated_count: usize,
    pub at_risk_count: usize,
    pub peak_density: f32,
    pub ad_spot_visits: usize,
    pub ad_spot_visits_easygoing: usize,
    pub ad_spot_visits_difficult: usize,
    pub currently_at_ad_spots: usize,
    pub safety_score: u8,
    #[serde(default = "default_enjoyment_index")]
    pub enjoyment_index: u8,
    #[serde(default)]
    pub early_leavers: usize,
    #[serde(default)]
    pub active_incidents: usize,
    #[serde(default)]
    pub incident_markers: Vec<IncidentMarker>,
    pub injury_hotspots: Vec<InjuryHotspot>,
    pub stage_counts: Vec<EntityCount>,
    pub ad_spot_counts: Vec<EntityCount>,
    #[serde(default)]
    pub entrance_counts: Vec<EntityCount>,
}

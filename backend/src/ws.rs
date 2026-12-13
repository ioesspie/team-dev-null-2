use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, watch};

use crate::live_api::LiveHistory;
use crate::model::{FestivalLayout, FestivalScenario, SimConfig, TelemetrySnapshot};
use crate::sim::SimEngine;

pub const MAX_CONCURRENT_SESSIONS: usize = 3;
const SESSION_IDLE_GRACE: Duration = Duration::from_secs(15);

#[derive(Clone)]
pub struct SimSession {
    pub engine: Arc<Mutex<SimEngine>>,
    pub broadcast_tx: broadcast::Sender<ServerBroadcast>,
    pub live_history: Arc<Mutex<LiveHistory>>,
    pub venue_version: Arc<AtomicU64>,
}

struct ManagedSession {
    session: SimSession,
    active_connections: usize,
    last_disconnect: Option<Instant>,
    last_touched: Instant,
    stop_tx: watch::Sender<bool>,
}

#[derive(Clone)]
pub struct AppState {
    pub default_session: SimSession,
    sessions: Arc<Mutex<HashMap<String, ManagedSession>>>,
}

#[derive(Debug, Deserialize, Default)]
pub struct WsQuery {
    pub session: Option<String>,
}

#[derive(Clone, Debug)]
pub enum ServerBroadcast {
    BinaryFrame(Bytes),
    JsonMessage(String),
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientCommand {
    LoadLayout {
        layout: FestivalLayout,
    },
    Start,
    Pause,
    Reset,
    SetSpeed {
        multiplier: f32,
    },
    UpdateAdSpot {
        id: String,
        active: Option<bool>,
        pull_strength: Option<f32>,
    },
    ToggleStage {
        id: String,
        active: bool,
    },
    SetEvacuating {
        evacuating: bool,
    },
    SetExplorationMode {
        enabled: bool,
    },
    SetScenario {
        scenario: FestivalScenario,
    },
    TriggerIncident,
    UpdateConfig {
        config: SimConfig,
    },
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerJsonEvent {
    Telemetry {
        data: TelemetrySnapshot,
    },
    LayoutSync {
        layout: FestivalLayout,
    },
    SessionLimitReached {
        active_sessions: usize,
        max_sessions: usize,
        message: String,
    },
}

impl SimSession {
    pub fn new(layout: FestivalLayout) -> Self {
        let (broadcast_tx, _) = broadcast::channel(64);
        let engine = SimEngine::new(layout);
        let mut history = LiveHistory::new();
        history.maybe_record(&engine, 1);
        Self {
            engine: Arc::new(Mutex::new(engine)),
            broadcast_tx,
            live_history: Arc::new(Mutex::new(history)),
            venue_version: Arc::new(AtomicU64::new(1)),
        }
    }

    pub fn venue_version(&self) -> u64 {
        self.venue_version.load(Ordering::Relaxed)
    }

    pub fn bump_venue_version_and_reset_history(&self) {
        let ver = self.venue_version.fetch_add(1, Ordering::Relaxed) + 1;
        let eng = self.engine.lock().unwrap();
        let mut hist = self.live_history.lock().unwrap();
        hist.clear();
        hist.maybe_record(&eng, ver);
    }

    pub fn reset_history(&self) {
        let ver = self.venue_version();
        let eng = self.engine.lock().unwrap();
        let mut hist = self.live_history.lock().unwrap();
        hist.clear();
        hist.maybe_record(&eng, ver);
    }

    pub fn broadcast_layout_and_snapshot(&self) {
        self.bump_venue_version_and_reset_history();
        let (layout_json, telemetry_json, frame_bytes) = {
            let eng = self.engine.lock().unwrap();
            let l = serde_json::to_string(&ServerJsonEvent::LayoutSync {
                layout: eng.layout.clone(),
            })
            .unwrap();
            let t = serde_json::to_string(&ServerJsonEvent::Telemetry {
                data: eng.telemetry(),
            })
            .unwrap();
            let f = Bytes::from(eng.encode_binary_frame());
            (l, t, f)
        };
        let _ = self.broadcast_tx.send(ServerBroadcast::JsonMessage(layout_json));
        let _ = self.broadcast_tx.send(ServerBroadcast::JsonMessage(telemetry_json));
        let _ = self.broadcast_tx.send(ServerBroadcast::BinaryFrame(frame_bytes));
    }
}

impl AppState {
    pub fn new(layout: FestivalLayout) -> Self {
        Self {
            default_session: SimSession::new(layout),
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Returns the most recently active simulation session, or falls back to `default_session`.
    pub fn active_session(&self) -> SimSession {
        let map = self.sessions.lock().unwrap();
        map.values()
            .max_by_key(|m| (m.active_connections > 0, m.last_touched))
            .map(|m| m.session.clone())
            .unwrap_or_else(|| self.default_session.clone())
    }

    pub fn active_session_count(&self) -> usize {
        let map = self.sessions.lock().unwrap();
        map.values().filter(|m| m.active_connections > 0).count()
    }

    fn acquire_session(&self, session_id: &str) -> Result<SimSession, usize> {
        let mut map = self.sessions.lock().unwrap();
        let now = Instant::now();

        // Prune expired disconnected sessions first
        let expired: Vec<String> = map
            .iter()
            .filter(|(_, m)| {
                m.active_connections == 0
                    && m.last_disconnect
                        .map(|t| now.duration_since(t) >= SESSION_IDLE_GRACE)
                        .unwrap_or(false)
            })
            .map(|(k, _)| k.clone())
            .collect();
        for key in expired {
            if let Some(removed) = map.remove(&key) {
                let _ = removed.stop_tx.send(true);
            }
        }

        // Reattach to existing session if present
        if let Some(existing) = map.get_mut(session_id) {
            existing.active_connections += 1;
            existing.last_disconnect = None;
            existing.last_touched = now;
            return Ok(existing.session.clone());
        }

        // If at capacity, immediately evict the oldest disconnected grace-period session (if any)
        if map.len() >= MAX_CONCURRENT_SESSIONS {
            let idle_victim = map
                .iter()
                .filter(|(_, m)| m.active_connections == 0)
                .min_by_key(|(_, m)| m.last_disconnect.unwrap_or(m.last_touched))
                .map(|(k, _)| k.clone());
            if let Some(victim_key) = idle_victim {
                if let Some(removed) = map.remove(&victim_key) {
                    let _ = removed.stop_tx.send(true);
                }
            }
        }

        if map.len() >= MAX_CONCURRENT_SESSIONS {
            return Err(map.len());
        }

        let session = SimSession::new(FestivalLayout::bottleneck_demo());
        let (stop_tx, stop_rx) = watch::channel(false);
        spawn_session_loop(session.clone(), stop_rx);

        map.insert(
            session_id.to_string(),
            ManagedSession {
                session: session.clone(),
                active_connections: 1,
                last_disconnect: None,
                last_touched: now,
                stop_tx,
            },
        );
        Ok(session)
    }

    fn release_session(&self, session_id: &str) {
        let mut map = self.sessions.lock().unwrap();
        if let Some(entry) = map.get_mut(session_id) {
            entry.active_connections = entry.active_connections.saturating_sub(1);
            entry.last_touched = Instant::now();
            if entry.active_connections == 0 {
                entry.last_disconnect = Some(Instant::now());
                if let Ok(mut eng) = entry.session.engine.lock() {
                    eng.running = false;
                }
            }
        }
    }
}

/// Spawns the background loop for the default session + periodic idle session reaper.
pub fn spawn_sim_loop(state: AppState) {
    let (_tx, rx) = watch::channel(false);
    spawn_session_loop(state.default_session.clone(), rx);

    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        loop {
            interval.tick().await;
            let now = Instant::now();
            let mut map = state.sessions.lock().unwrap();
            let expired: Vec<String> = map
                .iter()
                .filter(|(_, m)| {
                    m.active_connections == 0
                        && m.last_disconnect
                            .map(|t| now.duration_since(t) >= SESSION_IDLE_GRACE)
                            .unwrap_or(false)
                })
                .map(|(k, _)| k.clone())
                .collect();
            for key in expired {
                if let Some(removed) = map.remove(&key) {
                    let _ = removed.stop_tx.send(true);
                }
            }
        }
    });
}

/// Spawns the 30 Hz background simulation ticker loop for an individual `SimSession`.
fn spawn_session_loop(session: SimSession, mut stop_rx: watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(33));
        // Skip missed ticks instead of bursting back-to-back so 8x/16x never starves WebSocket frames
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut telemetry_counter: u32 = 0;

        loop {
            tokio::select! {
                _ = stop_rx.changed() => {
                    if *stop_rx.borrow() {
                        break;
                    }
                }
                _ = interval.tick() => {
                    let tick_start = Instant::now();
                    let mut frame_to_send: Option<Bytes> = None;
                    let mut telemetry_to_send: Option<String> = None;

                    {
                        let mut eng = session.engine.lock().unwrap();
                        if eng.running {
                            let mult = eng.layout.config.speed_multiplier.clamp(0.5, 16.0);
                            // Finer substepping (up to 8 substeps at 16x -> dt <= 0.067s) kept fluid by 22ms frame budget
                            let substeps = (mult / 2.0).ceil().clamp(1.0, 8.0) as usize;
                            let dt = (1.0 / 30.0) * (mult / substeps as f32);
                            for step_idx in 0..substeps {
                                eng.step(dt);
                                if step_idx > 0 && tick_start.elapsed() >= Duration::from_millis(22) {
                                    break;
                                }
                            }
                            {
                                let ver = session.venue_version();
                                let mut hist = session.live_history.lock().unwrap();
                                hist.maybe_record(&eng, ver);
                            }
                            frame_to_send = Some(Bytes::from(eng.encode_binary_frame()));
                            telemetry_counter += 1;
                            if telemetry_counter >= 5 {
                                telemetry_counter = 0;
                                if let Ok(json) = serde_json::to_string(&ServerJsonEvent::Telemetry {
                                    data: eng.telemetry(),
                                }) {
                                    telemetry_to_send = Some(json);
                                }
                            }
                        }
                    }

                    if let Some(frame) = frame_to_send {
                        let _ = session.broadcast_tx.send(ServerBroadcast::BinaryFrame(frame));
                    }
                    if let Some(json) = telemetry_to_send {
                        let _ = session.broadcast_tx.send(ServerBroadcast::JsonMessage(json));
                    }
                }
            }
        }
    });
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<WsQuery>,
    State(state): State<AppState>,
) -> impl IntoResponse {
    let session_id = query
        .session
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .unwrap_or_else(|| "default".to_string());
    ws.on_upgrade(move |socket| handle_socket(socket, state, session_id))
}

async fn handle_socket(mut socket: WebSocket, state: AppState, session_id: String) {
    let session = match state.acquire_session(&session_id) {
        Ok(s) => s,
        Err(active_sessions) => {
            let msg = serde_json::to_string(&ServerJsonEvent::SessionLimitReached {
                active_sessions,
                max_sessions: MAX_CONCURRENT_SESSIONS,
                message: format!(
                    "All {} concurrent simulation slots are currently in use. Please wait for a slot to open.",
                    MAX_CONCURRENT_SESSIONS
                ),
            })
            .unwrap();
            let _ = socket.send(Message::Text(msg.into())).await;
            let _ = socket.close().await;
            return;
        }
    };

    let (mut sender, mut receiver) = socket.split();
    let mut rx = session.broadcast_tx.subscribe();

    // Send initial telemetry & frame on connect (do NOT overwrite client's saved layout with LayoutSync;
    // LayoutSync is only broadcast when external MCP tools edit the layout).
    let (init_tel, init_frame) = {
        let eng = session.engine.lock().unwrap();
        let t = serde_json::to_string(&ServerJsonEvent::Telemetry {
            data: eng.telemetry(),
        })
        .unwrap();
        let f = Bytes::from(eng.encode_binary_frame());
        (t, f)
    };
    let _ = sender.send(Message::Text(init_tel.into())).await;
    let _ = sender.send(Message::Binary(init_frame)).await;

    let mut send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            let ws_msg = match msg {
                ServerBroadcast::BinaryFrame(bytes) => Message::Binary(bytes),
                ServerBroadcast::JsonMessage(text) => Message::Text(text.into()),
            };
            if sender.send(ws_msg).await.is_err() {
                break;
            }
        }
    });

    let session_in = session.clone();
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            if let Message::Text(text) = msg {
                if let Ok(cmd) = serde_json::from_str::<ClientCommand>(&text) {
                    handle_command(&session_in, cmd);
                }
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    }

    state.release_session(&session_id);
}

fn handle_command(session: &SimSession, cmd: ClientCommand) {
    let mut emit_snapshot = false;
    let mut layout_changed = false;
    let mut did_reset = false;
    {
        let mut eng = session.engine.lock().unwrap();
        match cmd {
            ClientCommand::LoadLayout { layout } => {
                let was_running = eng.running;
                eng.load_layout(layout);
                eng.running = was_running;
                emit_snapshot = true;
                layout_changed = true;
            }
            ClientCommand::Start => {
                eng.running = true;
                emit_snapshot = true;
            }
            ClientCommand::Pause => {
                eng.running = false;
                emit_snapshot = true;
            }
            ClientCommand::Reset => {
                eng.running = false;
                eng.reset();
                emit_snapshot = true;
                did_reset = true;
            }
            ClientCommand::SetSpeed { multiplier } => {
                eng.layout.config.speed_multiplier = multiplier.clamp(0.5, 16.0);
            }
            ClientCommand::UpdateAdSpot {
                id,
                active,
                pull_strength,
            } => {
                eng.update_ad_spot(&id, active, pull_strength);
                emit_snapshot = true;
            }
            ClientCommand::ToggleStage { id, active } => {
                eng.toggle_stage(&id, active);
                emit_snapshot = true;
            }
            ClientCommand::SetEvacuating { evacuating } => {
                eng.set_evacuating(evacuating);
                emit_snapshot = true;
            }
            ClientCommand::SetExplorationMode { enabled } => {
                eng.set_exploration_mode(enabled);
                emit_snapshot = true;
            }
            ClientCommand::SetScenario { scenario } => {
                eng.set_scenario(scenario);
                emit_snapshot = true;
            }
            ClientCommand::TriggerIncident => {
                eng.trigger_random_incident();
                emit_snapshot = true;
            }
            ClientCommand::UpdateConfig { config } => {
                let prev_explore = eng.layout.config.exploration_mode;
                let next_explore = config.exploration_mode;
                let prev_scenario = eng.layout.config.scenario;
                let next_scenario = config.scenario;
                eng.layout.config = config;
                if prev_explore != next_explore {
                    eng.set_exploration_mode(next_explore);
                }
                if prev_scenario != next_scenario {
                    eng.set_scenario(next_scenario);
                }
                emit_snapshot = true;
            }
        }
    }

    if layout_changed {
        session.bump_venue_version_and_reset_history();
    } else if did_reset {
        session.reset_history();
    }

    if emit_snapshot {
        let (tel, frame) = {
            let eng = session.engine.lock().unwrap();
            let t = serde_json::to_string(&ServerJsonEvent::Telemetry {
                data: eng.telemetry(),
            })
            .unwrap();
            let f = Bytes::from(eng.encode_binary_frame());
            (t, f)
        };
        let _ = session.broadcast_tx.send(ServerBroadcast::JsonMessage(tel));
        let _ = session.broadcast_tx.send(ServerBroadcast::BinaryFrame(frame));
    }
}

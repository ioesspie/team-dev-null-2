use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::IntoResponse;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::live_api::LiveHistory;
use crate::model::{FestivalLayout, FestivalScenario, SimConfig, TelemetrySnapshot};
use crate::sim::SimEngine;

#[derive(Clone)]
pub struct AppState {
    pub engine: Arc<Mutex<SimEngine>>,
    pub broadcast_tx: broadcast::Sender<ServerBroadcast>,
    pub live_history: Arc<Mutex<LiveHistory>>,
    pub venue_version: Arc<AtomicU64>,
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
    Telemetry { data: TelemetrySnapshot },
    LayoutSync { layout: FestivalLayout },
}

impl AppState {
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

/// Spawns the 30 Hz background simulation ticker loop.
pub fn spawn_sim_loop(state: AppState) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(33));
        // Skip missed ticks instead of bursting back-to-back so 8x/16x never starves WebSocket frames
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut telemetry_counter: u32 = 0;

        loop {
            interval.tick().await;
            let tick_start = Instant::now();
            let mut frame_to_send: Option<Bytes> = None;
            let mut telemetry_to_send: Option<String> = None;

            {
                let mut eng = state.engine.lock().unwrap();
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
                        let ver = state.venue_version();
                        let mut hist = state.live_history.lock().unwrap();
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
                let _ = state.broadcast_tx.send(ServerBroadcast::BinaryFrame(frame));
            }
            if let Some(json) = telemetry_to_send {
                let _ = state.broadcast_tx.send(ServerBroadcast::JsonMessage(json));
            }
        }
    });
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = state.broadcast_tx.subscribe();

    // Send initial telemetry & frame on connect (do NOT overwrite client's saved layout with LayoutSync;
    // LayoutSync is only broadcast when external MCP tools edit the layout).
    let (init_tel, init_frame) = {
        let eng = state.engine.lock().unwrap();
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

    let state_in = state.clone();
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            if let Message::Text(text) = msg {
                if let Ok(cmd) = serde_json::from_str::<ClientCommand>(&text) {
                    handle_command(&state_in, cmd);
                }
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    }
}

fn handle_command(state: &AppState, cmd: ClientCommand) {
    let mut emit_snapshot = false;
    let mut layout_changed = false;
    let mut did_reset = false;
    {
        let mut eng = state.engine.lock().unwrap();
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
        state.bump_venue_version_and_reset_history();
    } else if did_reset {
        state.reset_history();
    }

    if emit_snapshot {
        let (tel, frame) = {
            let eng = state.engine.lock().unwrap();
            let t = serde_json::to_string(&ServerJsonEvent::Telemetry {
                data: eng.telemetry(),
            })
            .unwrap();
            let f = Bytes::from(eng.encode_binary_frame());
            (t, f)
        };
        let _ = state.broadcast_tx.send(ServerBroadcast::JsonMessage(tel));
        let _ = state.broadcast_tx.send(ServerBroadcast::BinaryFrame(frame));
    }
}

pub mod engine;
pub mod flow_field;
pub mod grid;
pub mod metrics;
pub mod spatial_hash;

pub use engine::SimEngine;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{FestivalLayout, Guard, GuardMode};

    #[test]
    fn flow_field_routes_around_fence() {
        let layout = FestivalLayout::bottleneck_demo();
        let engine = SimEngine::new(layout);
        // Cell inside top fence barrier should be blocked
        let (c, r) = engine.nav_grid.world_to_cell(60.0, 37.0);
        assert!(engine.nav_grid.is_blocked(c, r));
        // Walkable cell near entrance should have finite distance to Main Stage
        let dist = engine.stage_fields[0].sample_dist(10.0, 40.0);
        assert!(dist.is_finite() && dist > 50.0);
    }

    #[test]
    fn bottleneck_triggers_high_density_and_injuries() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 900;
        layout.config.difficult_ratio = 0.7;
        layout.config.injury_density_threshold = 3.5;
        layout.config.injury_exposure_seconds = 1.5;

        let mut engine = SimEngine::with_seed(layout, 7);
        let mut max_density = 0.0f32;
        // Run into the afternoon/headliner wave so the bottleneck builds realistic pressure
        for _ in 0..1200 {
            engine.step(1.0 / 30.0);
            if engine.peak_density > max_density {
                max_density = engine.peak_density;
            }
        }
        assert!(max_density > 3.5, "expected bottleneck density > 3.5, got {max_density}");
        assert!(
            engine.injured_count > 0,
            "expected injuries in unmitigated bottleneck"
        );
    }

    #[test]
    fn ad_spot_and_guard_divert_crowd_and_free_space() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 700;
        layout.config.difficult_ratio = 0.15; // mostly easygoing
        layout.ad_spots[0].active = true;
        layout.ad_spots[0].pull_strength = 0.9;
        layout.guards.push(Guard {
            id: "g-1".into(),
            name: "Choke Redirect".into(),
            x: 42.0,
            y: 38.0,
            radius: 12.0,
            mode: GuardMode::Redirect,
            redirect_angle: -1.3, // push north toward ad spot
            queue_capacity: 16,
            mobile: true,
            patrol_route: Vec::new(),
            role: crate::model::GuardRole::Security,
        });

        let mut engine = SimEngine::with_seed(layout, 11);
        for _ in 0..900 {
            engine.step(1.0 / 30.0);
        }
        assert!(
            engine.ad_spot_visits > 30,
            "expected active ad spot to divert attendees, got {}",
            engine.ad_spot_visits
        );
    }

    #[test]
    fn difficult_crowd_diverts_less_than_easygoing_crowd() {
        let mut easy_layout = FestivalLayout::bottleneck_demo();
        easy_layout.config.target_crowd_size = 500;
        easy_layout.config.difficult_ratio = 0.05;
        easy_layout.ad_spots[0].active = true;
        easy_layout.ad_spots[0].y = 32.0; // closer to walkway

        let mut diff_layout = easy_layout.clone();
        diff_layout.config.difficult_ratio = 0.95;

        let mut easy_sim = SimEngine::with_seed(easy_layout, 99);
        let mut diff_sim = SimEngine::with_seed(diff_layout, 99);
        for _ in 0..900 {
            easy_sim.step(1.0 / 30.0);
            diff_sim.step(1.0 / 30.0);
        }
        assert!(
            easy_sim.ad_spot_visits > diff_sim.ad_spot_visits,
            "easygoing ({}) should divert more than difficult ({})",
            easy_sim.ad_spot_visits,
            diff_sim.ad_spot_visits
        );
    }

    #[test]
    fn early_hours_have_slower_arrivals_and_queues_form() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 1500;
        let mut engine = SimEngine::with_seed(layout, 5);

        let early_mult = engine.arrival_multiplier();
        assert!(early_mult < 0.35, "expected low early arrival multiplier, got {early_mult}");

        // Advance 45 sim seconds (14:00 -> 17:00 Headliner Rush)
        let mut saw_queue = false;
        for _ in 0..1350 {
            engine.step(1.0 / 30.0);
            if engine.queued_count > 0 {
                saw_queue = true;
            }
        }
        let rush_mult = engine.arrival_multiplier();
        assert!(
            rush_mult > early_mult * 2.5,
            "expected headliner rush ({rush_mult}) to be much higher than early hours ({early_mult})"
        );
        assert!(saw_queue, "expected realistic queues to form at gates/booths");
    }

    #[test]
    fn agents_move_across_all_four_quadrants() {
        use crate::model::{Gate, GateKind, LandParcel, Stage, StageKind, StageShape, Vec2};
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.fences.clear();
        layout.ad_spots.clear();
        layout.guards.clear();
        layout.lands = vec![LandParcel {
            id: "land-4q".into(),
            name: "Centered Grounds".into(),
            points: vec![
                Vec2::new(-60.0, -40.0),
                Vec2::new(60.0, -40.0),
                Vec2::new(60.0, 40.0),
                Vec2::new(-60.0, 40.0),
            ],
        }];
        layout.site_boundary = layout.lands[0].points.clone();
        layout.gates = vec![Gate {
            id: "g-in".into(),
            name: "NW Gate".into(),
            kind: GateKind::Entrance,
            x: -45.0,
            y: -25.0,
            width: 10.0,
            rotation: 0.0,
            spawn_rate: 50.0,
        }];
        layout.stages = vec![
            Stage {
                id: "s-se".into(),
                name: "SE Stage".into(),
                kind: StageKind::Main,
                x: 25.0,
                y: 10.0,
                width: 14.0,
                height: 20.0,
                rotation: 0.0,
                corner_radius: 0.0,
                corner_radii: vec![],
                custom_points: vec![],
                shape: StageShape::Rect,
                capacity: 1000,
                popularity: 1.0,
                active: true,
            },
            Stage {
                id: "s-ne".into(),
                name: "NE Stage".into(),
                kind: StageKind::Second,
                x: 25.0,
                y: -30.0,
                width: 14.0,
                height: 16.0,
                rotation: 0.0,
                corner_radius: 0.0,
                corner_radii: vec![],
                custom_points: vec![],
                shape: StageShape::Rect,
                capacity: 1000,
                popularity: 1.0,
                active: true,
            },
        ];
        layout.config.target_crowd_size = 300;

        let mut engine = SimEngine::with_seed(layout, 123);
        for _ in 0..900 {
            engine.step(1.0 / 30.0);
        }
        let has_neg_x = engine.agents.iter().any(|a| a.pos.x < -5.0);
        let has_pos_x = engine.agents.iter().any(|a| a.pos.x > 5.0);
        let has_neg_y = engine.agents.iter().any(|a| a.pos.y < -5.0);
        let has_pos_y = engine.agents.iter().any(|a| a.pos.y > 5.0);
        assert!(has_neg_x && has_pos_x && has_neg_y && has_pos_y,
            "expected agents across all 4 quadrants: -x={has_neg_x}, +x={has_pos_x}, -y={has_neg_y}, +y={has_pos_y}");
    }

    #[test]
    fn guard_follows_custom_patrol_route() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.guards.push(Guard {
            id: "g-patrol".into(),
            name: "Patrol 1".into(),
            x: 20.0,
            y: 20.0,
            radius: 10.0,
            mode: GuardMode::Redirect,
            redirect_angle: 0.0,
            queue_capacity: 16,
            mobile: true,
            patrol_route: vec![crate::model::Vec2::new(35.0, 20.0), crate::model::Vec2::new(35.0, 35.0)],
            role: crate::model::GuardRole::Security,
        });
        let mut engine = SimEngine::with_seed(layout, 42);
        let mut reached_wp1 = false;
        let mut reached_wp2 = false;
        for _ in 0..600 {
            engine.step(1.0 / 30.0);
            let p = engine.guard_positions[0];
            if (p.x - 35.0).hypot(p.y - 20.0) < 1.2 {
                reached_wp1 = true;
            }
            if (p.x - 35.0).hypot(p.y - 35.0) < 1.2 {
                reached_wp2 = true;
            }
        }
        assert!(reached_wp1 && reached_wp2, "guard should visit all custom patrol waypoints");
    }

    #[test]
    fn exploration_mode_spreads_crowd_across_grounds() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 400;
        layout.config.exploration_mode = true;

        let mut engine = SimEngine::with_seed(layout, 99);
        for _ in 0..750 {
            engine.step(1.0 / 30.0);
        }
        let exploring_count = engine
            .agents
            .iter()
            .filter(|a| matches!(a.goal, crate::sim::engine::AgentGoal::Explore(_)))
            .count();
        assert!(exploring_count > 50, "expected exploring agents, got {exploring_count}");
        assert!(engine.telemetry().exploration_mode, "telemetry should report exploration_mode=true");
    }

    #[test]
    fn queue_gate_meters_crowd_one_at_a_time() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 200;
        layout.gates.push(crate::model::Gate {
            id: "q-1".into(),
            name: "Single-File Queue".into(),
            kind: crate::model::GateKind::Queue,
            x: 30.0,
            y: 40.0,
            width: 6.0,
            rotation: 0.0,
            spawn_rate: 1.25,
        });

        let mut engine = SimEngine::with_seed(layout, 77);
        let mut saw_checkpoint_queue = false;
        let mut saw_passed_through = false;
        for _ in 0..700 {
            engine.step(1.0 / 30.0);
            if engine
                .agents
                .iter()
                .any(|a| matches!(a.goal, crate::sim::engine::AgentGoal::CheckpointQueue(_)))
            {
                saw_checkpoint_queue = true;
            }
            if engine.agents.iter().any(|a| a.queue_cooldown > 0.0) {
                saw_passed_through = true;
            }
        }
        assert!(saw_checkpoint_queue, "expected agents to line up at single-file queue gate");
        assert!(saw_passed_through, "expected agents to be admitted one at a time through queue gate");
    }

    #[test]
    fn border_spawning_and_node_to_node_queue_edge_filters_crowd() {
        use crate::model::{Fence, FenceKind, Vec2};
        let mut layout = FestivalLayout::bottleneck_demo();
        // Remove legacy entrance gates so people spawn from the land borders
        layout.gates.retain(|g| g.kind == crate::model::GateKind::Exit);
        // Add a node-to-node green Queue edge bridging the gap between the two fences
        layout.fences.push(Fence {
            id: "queue-edge-1".into(),
            points: vec![Vec2::new(56.0, 37.0), Vec2::new(56.0, 43.0)],
            vip: false,
            kind: FenceKind::Queue,
        });
        layout.config.target_crowd_size = 180;

        let mut engine = SimEngine::with_seed(layout, 55);
        assert!(
            !engine.border_spawn_points.is_empty(),
            "expected walkable border spawn points along land perimeter"
        );
        let mut saw_fence_queue = false;
        let mut saw_filtered_through = false;
        for _ in 0..800 {
            engine.step(1.0 / 30.0);
            if engine
                .agents
                .iter()
                .any(|a| matches!(a.goal, crate::sim::engine::AgentGoal::FenceQueue(_)))
            {
                saw_fence_queue = true;
            }
            if engine.agents.iter().any(|a| a.queue_cooldown > 0.0) {
                saw_filtered_through = true;
            }
        }
        assert!(engine.agents.len() > 50, "expected attendees to spawn from land borders");
        assert!(saw_fence_queue, "expected attendees to queue at node-to-node Queue edge");
        assert!(saw_filtered_through, "expected attendees to filter cleanly through Queue edge");
        let snap = engine.telemetry();
        let q_entry = snap
            .entrance_counts
            .iter()
            .find(|e| e.id == "queue-edge-1")
            .expect("expected entrance_counts to include queue-edge-1");
        assert!(q_entry.count > 0, "expected positive entrance count through queue-edge-1");
    }

    #[test]
    fn festival_scenarios_modify_npc_behaviors() {
        use crate::model::FestivalScenario;
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 120;
        let mut engine = SimEngine::with_seed(layout, 42);
        for _ in 0..180 {
            engine.step(1.0 / 30.0);
        }

        // 1. PanicStampede should establish a panic epicenter and report scenario in telemetry
        engine.set_scenario(FestivalScenario::PanicStampede);
        assert!(engine.panic_epicenter.is_some(), "expected panic epicenter on PanicStampede");
        assert_eq!(engine.telemetry().scenario, FestivalScenario::PanicStampede);
        for _ in 0..60 {
            engine.step(1.0 / 30.0);
        }

        // 2. Heatwave, WeatherStorm, HeadlinerRush, StageChangeover, VipSpillover all run cleanly
        for sc in [
            FestivalScenario::HeadlinerRush,
            FestivalScenario::WeatherStorm,
            FestivalScenario::StageChangeover,
            FestivalScenario::Heatwave,
            FestivalScenario::VipSpillover,
            FestivalScenario::Normal,
        ] {
            engine.set_scenario(sc);
            assert_eq!(engine.telemetry().scenario, sc);
            for _ in 0..45 {
                engine.step(1.0 / 30.0);
            }
        }
    }

    #[test]
    fn npcs_form_friend_groups_with_natural_wander() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.gates.retain(|g| g.kind == crate::model::GateKind::Exit);
        layout.config.target_crowd_size = 120;
        let mut engine = SimEngine::with_seed(layout, 77);
        for _ in 0..240 {
            engine.step(1.0 / 30.0);
        }
        let grouped = engine.agents.iter().filter(|a| a.group_id > 0).count();
        let varied_bias = engine.agents.iter().any(|a| a.heading_bias.abs() > 0.05);
        assert!(grouped > 30, "expected majority of attendees to spawn in friend groups, got {grouped}");
        assert!(varied_bias, "expected non-zero organic heading bias across attendees");
    }

    #[test]
    fn flow_field_prefers_road_over_grass() {
        use crate::model::{Road, Vec2};
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.fences.clear();
        // Add a road arching slightly north from (15, 40) -> (55, 52) -> (90, 40)
        layout.roads.push(Road {
            id: "road-1".into(),
            name: "Main Walkway".into(),
            points: vec![
                Vec2::new(15.0, 40.0),
                Vec2::new(55.0, 52.0),
                Vec2::new(90.0, 40.0),
            ],
            width: 6.0,
        });
        let engine = SimEngine::with_seed(layout, 42);
        assert!(engine.nav_grid.is_road_world(55.0, 52.0), "expected road cell to be marked");
        assert!(!engine.nav_grid.is_road_world(55.0, 15.0), "expected grass cell to not be road");
        // Road-weighted distance along road should be significantly lower than straight grass
        let dist_on_road = engine.stage_fields[0].sample_dist(55.0, 52.0);
        let dist_on_grass = engine.stage_fields[0].sample_dist(55.0, 28.0);
        assert!(
            dist_on_road < dist_on_grass,
            "expected road path ({dist_on_road}) to be preferred over symmetric grass ({dist_on_grass})"
        );
    }

    #[test]
    fn enjoyment_index_and_problematic_incidents_work() {
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 150;
        let mut engine = SimEngine::with_seed(layout, 42);
        for _ in 0..180 {
            engine.step(1.0 / 30.0);
        }
        engine.trigger_random_incident();
        let snap = engine.telemetry();
        assert_eq!(snap.active_incidents, 1, "expected 1 active problematic-people incident");
        assert_eq!(snap.incident_markers.len(), 1);
        assert!(snap.enjoyment_index <= 100 && snap.enjoyment_index > 0);
        for _ in 0..90 {
            engine.step(1.0 / 30.0);
        }
    }

    #[test]
    fn medic_finds_and_treats_injured_attendee() {
        use crate::model::{Guard, GuardMode, GuardRole, Vec2};
        let mut layout = FestivalLayout::bottleneck_demo();
        layout.config.target_crowd_size = 10;
        layout.guards.push(Guard {
            id: "med-1".into(),
            name: "Medic 1".into(),
            x: 30.0,
            y: 40.0,
            radius: 12.0,
            mode: GuardMode::Throttle,
            redirect_angle: 0.0,
            queue_capacity: 16,
            mobile: true,
            patrol_route: vec![Vec2::new(45.0, 40.0)],
            role: GuardRole::Medic,
        });
        let mut engine = SimEngine::with_seed(layout, 42);
        for _ in 0..90 {
            engine.step(1.0 / 30.0);
        }
        assert!(!engine.agents.is_empty());
        // Place an injured attendee 8m from the medic
        engine.agents[0].pos = Vec2::new(38.0, 40.0);
        engine.agents[0].crush_stress = 1.0;
        engine.agents[0].state = crate::sim::engine::AgentState::Injured;

        for _ in 0..240 {
            engine.step(1.0 / 30.0);
        }
        assert!(
            engine.treated_count >= 1,
            "expected medic to rush to and treat the injured attendee, got treated={}",
            engine.treated_count
        );
    }

    #[test]
    fn nav_grid_respects_rounded_stage_corners() {
        let mut layout = FestivalLayout::bottleneck_demo();
        // Give Main Stage (x=96..112, y=26..54) a large 7m corner radius
        layout.stages[0].corner_radius = 7.0;
        let engine = SimEngine::with_seed(layout, 42);
        // Very tip of the sharp bounding corner (96.5, 26.5) should now be WALKABLE (not blocked)!
        let (c_corner, r_corner) = engine.nav_grid.world_to_cell(96.5, 26.5);
        assert!(
            !engine.nav_grid.is_blocked(c_corner, r_corner),
            "expected rounded stage corner cell to be walkable"
        );
        // Center of the stage (104.0, 40.0) should still be solidly blocked
        let (c_mid, r_mid) = engine.nav_grid.world_to_cell(104.0, 40.0);
        assert!(engine.nav_grid.is_blocked(c_mid, r_mid), "expected stage center to stay blocked");
    }
}

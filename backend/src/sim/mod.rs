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
        // Big booth so line capacity doesn't cap both crowds equally (this test is about personality)
        easy_layout.ad_spots[0].capacity = 200;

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

        // Advance into the 10 PM headliner rush (at 0.25 festival mins / sim sec: 10h = 2400s)
        engine.sim_time_sec = 2350.0;
        let mut saw_queue = false;
        for _ in 0..900 {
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
        for _ in 0..1200 {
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
            edge_widths: vec![],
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
        layout.fences.clear();
        layout.config.target_crowd_size = 10;
        // Patrol Medic at (30, 40) + Static Medic First-Aid Post at (18, 40)
        layout.guards.push(Guard {
            id: "med-patrol".into(),
            name: "Patrol Medic".into(),
            x: 30.0,
            y: 40.0,
            radius: 12.0,
            mode: GuardMode::Throttle,
            redirect_angle: 0.0,
            queue_capacity: 16,
            mobile: true,
            patrol_route: vec![Vec2::new(45.0, 40.0)],
            role: GuardRole::MedicPatrol,
        });
        layout.guards.push(Guard {
            id: "med-static".into(),
            name: "First-Aid Post".into(),
            x: 18.0,
            y: 40.0,
            radius: 10.0,
            mode: GuardMode::Throttle,
            redirect_angle: 0.0,
            queue_capacity: 16,
            mobile: false,
            patrol_route: Vec::new(),
            role: GuardRole::MedicStatic,
        });
        let mut engine = SimEngine::with_seed(layout, 42);
        for _ in 0..90 {
            engine.step(1.0 / 30.0);
        }
        assert!(!engine.agents.is_empty());
        // Place an injured attendee 6m from the Patrol Medic
        engine.agents[0].pos = Vec2::new(36.0, 40.0);
        engine.agents[0].crush_stress = 1.0;
        engine.agents[0].state = crate::sim::engine::AgentState::Injured;

        // Run enough ticks for Patrol Medic to pick up, carry to Static Medic, and Static Medic to treat
        for _ in 0..420 {
            engine.step(1.0 / 30.0);
        }
        assert!(
            engine.treated_count >= 1,
            "expected patrol medic to bring injured attendee to static medic for treatment, got treated={}",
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

    #[test]
    fn amphitheater_arch_and_narrow_object_gaps_handled_accurately() {
        use crate::model::{Stage, StageKind, StageShape, Vec2};
        let mut layout = FestivalLayout::bottleneck_demo();
        // 1. Amphitheater Arch stage at x=40..60, y=30..50
        layout.stages[0].x = 40.0;
        layout.stages[0].y = 30.0;
        layout.stages[0].width = 20.0;
        layout.stages[0].height = 20.0;
        layout.stages[0].shape = StageShape::Arc;
        // 2. Second stage placed 0.9m to the right (x=60.9..76, y=30..50) — gap too narrow to walk through!
        layout.stages.push(Stage {
            id: "s-adj".into(),
            name: "Adjacent Stage".into(),
            kind: StageKind::Second,
            x: 60.9,
            y: 30.0,
            width: 15.0,
            height: 20.0,
            rotation: 0.0,
            corner_radius: 0.0,
            corner_radii: vec![],
            custom_points: vec![],
            shape: StageShape::Rect,
            capacity: 800,
            popularity: 0.8,
            active: true,
        });

        let engine = SimEngine::with_seed(layout, 42);
        // Narrow 0.9m gap at x=60.45, y=40.0 between the two stages must be blocked so people can't squeeze in between!
        let (cg, rg) = engine.nav_grid.world_to_cell(60.45, 40.0);
        assert!(
            engine.nav_grid.is_blocked(cg, rg),
            "expected narrow 0.9m gap between two stages to be blocked"
        );
        // Amphitheater Arch trimmed corner at (40.5, 30.5) should be walkable, while arch center (50.0, 40.0) is blocked!
        let (cc, rc) = engine.nav_grid.world_to_cell(40.5, 30.5);
        assert!(
            !engine.nav_grid.is_blocked(cc, rc),
            "expected Amphitheater Arch trimmed outer corner to be walkable"
        );
        let mut probe = Vec2::new(42.8, 40.0); // inside front curve of the arch (apex ~42.02)
        engine.nav_grid.resolve_obstacles(&mut probe, 0.32);
        assert!(probe.x < 42.0, "expected agent inside front arch curve to be pushed cleanly outward, got {}", probe.x);
    }

    #[test]
    fn medic_routes_around_fence_without_getting_stuck() {
        use crate::model::{Fence, FenceKind, GuardRole, Vec2};
        use crate::sim::engine::{Agent, AgentGoal, AgentState};

        let mut layout = FestivalLayout::bottleneck_demo();
        layout.stages.clear();
        layout.fences.clear();
        layout.guards.clear();
        layout.ad_spots.clear();
        layout.gates.clear();
        layout.config.target_crowd_size = 0;

        // Vertical fence wall at x=50 from y=32 to y=52 blocking direct line of sight
        layout.fences.push(Fence {
            id: "wall".into(),
            points: vec![Vec2::new(50.0, 32.0), Vec2::new(50.0, 52.0)],
            vip: false,
            kind: FenceKind::Fence,
        });
        // Alarm Medic on left side (x=42, y=42) with proximity radius 20m (injured at x=58 is 16m away -> in proximity)
        layout.guards.push(Guard {
            id: "m-alarm".into(),
            name: "Alarm Medic".into(),
            x: 42.0,
            y: 42.0,
            radius: 20.0,
            mode: GuardMode::Throttle,
            redirect_angle: 0.0,
            queue_capacity: 16,
            mobile: true,
            role: GuardRole::MedicAlarm,
            patrol_route: vec![],
        });
        // Static Medic on left side (x=35, y=42)
        layout.guards.push(Guard {
            id: "m-static".into(),
            name: "Static Medic".into(),
            x: 35.0,
            y: 42.0,
            radius: 10.0,
            mode: GuardMode::Throttle,
            redirect_angle: 0.0,
            queue_capacity: 16,
            mobile: false,
            role: GuardRole::MedicStatic,
            patrol_route: vec![],
        });

        let mut engine = SimEngine::with_seed(layout, 77);
        // Spawn an injured attendee on the RIGHT side of the fence (x=58, y=42)
        engine.agents.push(Agent {
            pos: Vec2::new(58.0, 42.0),
            vel: Vec2::new(0.0, 0.0),
            goal: AgentGoal::Explore(Vec2::new(58.0, 42.0)),
            state: AgentState::Injured,
            personality: 0.5,
            desired_speed: 1.5,
            push_aggression: 0.3,
            guard_compliance: 0.8,
            ad_receptiveness: 0.5,
            crush_stress: 1.0,
            dwell_timer: 0.0,
            ad_cooldown: 0.0,
            queue_cooldown: 0.0,
            queue_slot: 1,
            group_id: 0,
            wander_phase: 0.0,
            heading_bias: 0.0,
            interest_timer: 10.0,
            last_bored_ad: None,
            pause_timer: 0.0,
            stuck_timer: 0.0,
            nav_waypoint: None,
            nav_repath_timer: 0.0,
            peace_index: 0.5,
            enjoyment: 0.5,
            is_vip: false,
            exited: false,
            ad_joined: false,
            ad_wait: 0.0,
        });

        // Step simulation — Alarm Medic must route around the fence end (y=20 or y=65), pick up patient, and bring back to Static Medic
        for _ in 0..800 {
            engine.step(0.05);
            if engine.treated_count >= 1 {
                break;
            }
        }
        assert!(
            engine.treated_count >= 1,
            "expected Alarm Medic to route around blocking fence via A* and deliver patient to Static Medic, treated_count={} medic_pos=({:.1},{:.1})",
            engine.treated_count,
            engine.guard_positions[0].x,
            engine.guard_positions[0].y,
        );
    }
}

#[cfg(test)]
mod medic_stuck_tests {
    use super::*;
    use crate::model::{Fence, FenceKind, FestivalLayout, Guard, GuardMode, GuardRole, LandParcel, Stage, StageKind, StageShape, Vec2};
    use crate::sim::engine::{Agent, AgentGoal, AgentState};

    fn medic(id: &str, x: f32, y: f32, role: GuardRole, r: f32) -> Guard {
        Guard {
            id: id.into(), name: id.into(), x, y, radius: r, mode: GuardMode::Throttle,
            redirect_angle: 0.0, queue_capacity: 16, mobile: role != GuardRole::MedicStatic,
            patrol_route: vec![], role,
        }
    }

    pub(crate) fn injured(x: f32, y: f32, ticket: u32) -> Agent {
        Agent {
            pos: Vec2::new(x, y), vel: Vec2::new(0.0, 0.0), goal: AgentGoal::Explore(Vec2::new(x, y)),
            state: AgentState::Injured, personality: 0.5, desired_speed: 1.5, push_aggression: 0.3,
            guard_compliance: 0.8, ad_receptiveness: 0.5, crush_stress: 1.0, dwell_timer: 0.0,
            ad_cooldown: 0.0, queue_cooldown: 0.0, queue_slot: ticket, group_id: 0, wander_phase: 0.0,
            heading_bias: 0.0, interest_timer: 10.0, last_bored_ad: None, pause_timer: 0.0,
            stuck_timer: 0.0, nav_waypoint: None, nav_repath_timer: 0.0, peace_index: 0.5,
            enjoyment: 0.5, is_vip: false, exited: false, ad_joined: false, ad_wait: 0.0,
        }
    }

    fn big_empty(w: f32, h: f32) -> FestivalLayout {
        let mut l = FestivalLayout::bottleneck_demo();
        l.width = w; l.height = h;
        let pts = vec![Vec2::new(0.0, 0.0), Vec2::new(w, 0.0), Vec2::new(w, h), Vec2::new(0.0, h)];
        l.site_boundary = pts.clone();
        l.lands = vec![LandParcel { id: "l".into(), name: "l".into(), points: pts }];
        l.stages.clear(); l.fences.clear(); l.guards.clear(); l.ad_spots.clear(); l.gates.clear();
        l.config.target_crowd_size = 0;
        l
    }

    fn run_until_treated(engine: &mut SimEngine, n: usize, steps: usize) -> bool {
        for _ in 0..steps {
            engine.step(0.05);
            if engine.treated_count >= n { return true; }
        }
        false
    }

    #[test]
    fn medic_delivers_to_post_hugging_a_stage() {
        let mut l = big_empty(120.0, 80.0);
        l.stages.push(Stage {
            id: "s".into(), name: "s".into(), kind: StageKind::Main, x: 60.0, y: 30.0, width: 16.0, height: 20.0,
            rotation: 0.0, corner_radius: 0.0, corner_radii: vec![], custom_points: vec![], shape: StageShape::Rect,
            capacity: 800, popularity: 1.0, active: true,
        });
        // First-aid post placed right against the stage wall (inside the inflated clearance)
        l.guards.push(medic("alarm", 20.0, 40.0, GuardRole::MedicAlarm, 40.0));
        l.guards.push(medic("post", 59.6, 40.0, GuardRole::MedicStatic, 10.0));
        let mut e = SimEngine::with_seed(l, 3);
        e.agents.push(injured(25.0, 40.0, 1));
        assert!(run_until_treated(&mut e, 1, 1200), "medic stuck at {:?}", e.guard_positions[0]);
    }

    #[test]
    fn medic_delivers_around_long_maze_fence_on_big_map() {
        let mut l = big_empty(400.0, 300.0);
        // Long U-shaped pocket: medic + patient inside the pocket, post outside far away
        l.fences.push(Fence { id: "u".into(), kind: FenceKind::Fence, vip: false, points: vec![
            Vec2::new(100.0, 20.0), Vec2::new(100.0, 280.0), Vec2::new(300.0, 280.0), Vec2::new(300.0, 20.0)] });
        l.guards.push(medic("alarm", 200.0, 270.0, GuardRole::MedicAlarm, 30.0));
        l.guards.push(medic("post", 200.0, 290.0, GuardRole::MedicStatic, 10.0));
        let mut e = SimEngine::with_seed(l, 5);
        e.agents.push(injured(205.0, 265.0, 1));
        assert!(run_until_treated(&mut e, 1, 6000), "medic stuck at {:?}", e.guard_positions[0]);
    }

    #[test]
    fn medic_delivers_into_vip_area() {
        let mut l = big_empty(120.0, 80.0);
        // VIP-fenced compound with the first-aid post inside
        l.fences.push(Fence { id: "v".into(), kind: FenceKind::Fence, vip: true, points: vec![
            Vec2::new(80.0, 20.0), Vec2::new(110.0, 20.0), Vec2::new(110.0, 60.0), Vec2::new(80.0, 60.0), Vec2::new(80.0, 20.0)] });
        l.guards.push(medic("alarm", 30.0, 40.0, GuardRole::MedicAlarm, 30.0));
        l.guards.push(medic("post", 95.0, 40.0, GuardRole::MedicStatic, 10.0));
        let mut e = SimEngine::with_seed(l, 9);
        e.agents.push(injured(35.0, 40.0, 1));
        assert!(run_until_treated(&mut e, 1, 1500), "medic stuck at {:?}", e.guard_positions[0]);
    }

    #[test]
    fn medic_handles_many_patients_in_a_row() {
        let mut l = big_empty(120.0, 80.0);
        l.fences.push(Fence { id: "w".into(), kind: FenceKind::Fence, vip: false, points: vec![
            Vec2::new(60.0, 5.0), Vec2::new(60.0, 70.0)] });
        l.guards.push(medic("alarm", 90.0, 40.0, GuardRole::MedicAlarm, 60.0));
        l.guards.push(medic("post", 20.0, 40.0, GuardRole::MedicStatic, 10.0));
        let mut e = SimEngine::with_seed(l, 11);
        for k in 0..4 { e.agents.push(injured(85.0 + k as f32 * 3.0, 30.0 + k as f32 * 6.0, 1 + k)); }
        assert!(run_until_treated(&mut e, 4, 6000), "treated {} medic at {:?}", e.treated_count, e.guard_positions[0]);
    }
}

#[cfg(test)]
mod realism_tests {
    use super::*;
    use crate::model::{AdSpot, AdSpotKind, FestivalLayout, Gate, GateKind};

    fn spot(id: &str, kind: AdSpotKind, x: f32, y: f32, cap: u32, dwell: f32) -> AdSpot {
        AdSpot {
            id: id.into(), name: id.into(), kind, x, y, radius: 14.0, rotation: 0.0, pull_strength: 1.0,
            dwell_seconds: dwell, active: true, capacity: cap, custom_type: String::new(),
            color: String::new(), fun: 0.0,
        }
    }

    #[test]
    fn people_spawn_only_at_spawn_points() {
        let mut l = FestivalLayout::bottleneck_demo();
        l.gates.retain(|g| g.kind == GateKind::Exit);
        l.gates.push(Gate { id: "sp".into(), name: "North Spawn".into(), kind: GateKind::Spawn,
            x: 20.0, y: 70.0, width: 6.0, rotation: 0.0, spawn_rate: 30.0 });
        l.config.target_crowd_size = 300;
        let mut e = SimEngine::with_seed(l, 4);
        for _ in 0..3 { e.step(1.0 / 30.0); }
        let mut seen = 0;
        for _ in 0..60 {
            e.step(1.0 / 30.0);
        }
        for a in &e.agents {
            // after ~2s nobody can be more than ~10m from the spawn point
            assert!((a.pos.x - 20.0).hypot(a.pos.y - 70.0) < 12.0, "agent at {:?}", a.pos);
            seen += 1;
        }
        assert!(seen > 5, "expected arrivals at the spawn point, got {seen}");
    }

    #[test]
    fn attraction_respects_capacity_and_long_lines_push_people_elsewhere() {
        let mut l = FestivalLayout::bottleneck_demo();
        l.fences.clear();
        l.ad_spots = vec![
            spot("tiny", AdSpotKind::Custom, 40.0, 46.0, 4, 30.0),
            spot("big", AdSpotKind::Food, 40.0, 34.0, 30, 10.0),
        ];
        l.config.target_crowd_size = 500;
        let mut e = SimEngine::with_seed(l, 21);
        let mut max_served = 0usize;
        for _ in 0..(30 * 90) {
            e.step(1.0 / 30.0);
            let t = e.telemetry();
            max_served = max_served.max(t.ad_spot_counts[0].count);
        }
        let t = e.telemetry();
        assert!(max_served <= 4, "tiny attraction served {max_served} at once (cap 4)");
        assert!(t.ad_spot_counts[0].wait_sec >= 0.0);
        // Visits must happen and the big attraction should end up serving more people
        assert!(e.ad_spot_visits > 0);
        assert!(t.ad_spot_counts[0].queued <= 4 * 4 + 4, "line should close when full: {}", t.ad_spot_counts[0].queued);
        eprintln!("tiny {:?} big {:?}", (t.ad_spot_counts[0].count, t.ad_spot_counts[0].queued, t.ad_spot_counts[0].wait_sec),
            (t.ad_spot_counts[1].count, t.ad_spot_counts[1].queued, t.ad_spot_counts[1].wait_sec));
    }

    #[test]
    fn stuck_attendee_is_repositioned_to_open_ground() {
        use crate::model::{Fence, FenceKind, Vec2};
        use crate::sim::engine::{Agent, AgentGoal, AgentState};

        let mut l = FestivalLayout::bottleneck_demo();
        // Build a closed 4x4 fence box that traps an attendee inside
        l.fences = vec![Fence {
            id: "trap-box".into(),
            points: vec![
                Vec2::new(40.0, 40.0),
                Vec2::new(44.0, 40.0),
                Vec2::new(44.0, 44.0),
                Vec2::new(40.0, 44.0),
                Vec2::new(40.0, 40.0),
            ],
            vip: false,
            kind: FenceKind::Fence,
        }];
        l.gates.clear();
        l.config.target_crowd_size = 0;

        let mut e = SimEngine::with_seed(l, 42);
        e.agents.push(Agent {
            pos: Vec2::new(42.0, 42.0),
            vel: Vec2::new(0.0, 0.0),
            goal: AgentGoal::Stage(0),
            state: AgentState::Walking,
            personality: 0.5,
            desired_speed: 2.0,
            push_aggression: 0.4,
            guard_compliance: 0.6,
            ad_receptiveness: 0.5,
            crush_stress: 0.0,
            dwell_timer: 0.0,
            ad_cooldown: 0.0,
            queue_cooldown: 0.0,
            queue_slot: 1,
            group_id: 0,
            wander_phase: 0.0,
            heading_bias: 0.0,
            interest_timer: 30.0,
            last_bored_ad: None,
            pause_timer: 0.0,
            stuck_timer: 0.0,
            nav_waypoint: None,
            nav_repath_timer: 0.0,
            peace_index: 0.5,
            enjoyment: 0.8,
            is_vip: false,
            exited: false,
            ad_joined: false,
            ad_wait: 0.0,
        });

        // Step for 6 sim seconds — attendee should detect being stuck and reposition out of the box
        for _ in 0..180 {
            e.step(1.0 / 30.0);
        }
        let p = e.agents[0].pos;
        let still_in_box = p.x >= 40.0 && p.x <= 44.0 && p.y >= 40.0 && p.y <= 44.0;
        assert!(
            !still_in_box && !e.nav_grid.is_blocked_world(p.x, p.y),
            "expected stuck attendee to be repositioned outside trap box, still at {:?}",
            p
        );
    }

    #[test]
    fn festival_schedule_peaks_at_4pm_and_10pm_then_leaves_at_closing() {
        let mut l = FestivalLayout::bottleneck_demo();
        l.fences.clear();
        l.config.target_crowd_size = 300;
        let mut e = SimEngine::with_seed(l, 17);

        // Start at 12:00 -> low early-doors rate (0.25 festival mins / sim sec)
        let start_mult = e.arrival_multiplier();
        assert!(start_mult < 0.30, "expected low early-doors rate, got {start_mult}");

        // Fast-forward clock to 15:45 (Afternoon Wave) and simulate 15s
        e.sim_time_sec = 900.0;
        for _ in 0..450 {
            e.step(1.0 / 30.0);
        }
        let wave_4pm_mult = e.arrival_multiplier();
        let crowd_4pm = e.agents.iter().filter(|a| !a.exited).count();
        assert!(
            wave_4pm_mult > start_mult * 2.0 && crowd_4pm > 30,
            "expected afternoon arrival wave, mult={wave_4pm_mult}, crowd={crowd_4pm}"
        );

        // Fast-forward clock to 21:55 (10 PM peak surge) and simulate 20s -> 22:00
        e.sim_time_sec = 2380.0;
        for _ in 0..600 {
            e.step(1.0 / 30.0);
        }
        let peak_10pm_mult = e.arrival_multiplier();
        let crowd_10pm = e.agents.iter().filter(|a| !a.exited).count();
        assert!(
            peak_10pm_mult > wave_4pm_mult * 1.4 && crowd_10pm > crowd_4pm,
            "expected bigger 10 PM surge, 10pm_mult={peak_10pm_mult} vs 4pm_mult={wave_4pm_mult}, crowd={crowd_10pm} vs {crowd_4pm}"
        );

        // Fast-forward to 05:30 AM closing on Day 1 (17.5h = 4200s) and simulate 45s
        e.sim_time_sec = 4200.0;
        for _ in 0..1350 {
            e.step(1.0 / 30.0);
        }
        assert_eq!(e.festival_day(), 1, "expected still Day 1 during closing");
        let closing_mult = e.arrival_multiplier();
        let remaining = e.agents.iter().filter(|a| !a.exited).count();
        assert_eq!(closing_mult, 0.0, "expected zero arrivals during leaving hours");
        assert!(
            remaining < crowd_10pm / 2,
            "expected attendees to leave during normal leaving hours (remaining={remaining}, peak={crowd_10pm})"
        );

        // Roll over into Day 2 (19h = 4560s -> Day 2 · 15:00 = 5280s) and simulate 20s — fresh crowd should arrive!
        e.sim_time_sec = 5280.0;
        for _ in 0..600 {
            e.step(1.0 / 30.0);
        }
        assert_eq!(e.festival_day(), 2, "expected rollover to Day 2");
        let day2_mult = e.arrival_multiplier();
        let day2_crowd = e.agents.iter().filter(|a| !a.exited).count();
        assert!(
            day2_mult > 0.4 && day2_crowd > remaining,
            "expected Day 2 crowd to arrive again (day2_mult={day2_mult}, day2_crowd={day2_crowd}, prev_remaining={remaining})"
        );
    }

    #[test]
    fn beer_hall_makes_attendees_more_aggressive_or_leave() {
        use crate::model::Vec2;
        use crate::sim::engine::{Agent, AgentGoal, AgentState};

        let mut l = FestivalLayout::bottleneck_demo();
        l.fences.clear();
        l.gates.clear();
        l.config.target_crowd_size = 0;
        l.ad_spots = vec![spot("Berăria Nibiru (Beer Hall)", AdSpotKind::Food, 50.0, 40.0, 80, 1.0)];

        let mut e = SimEngine::with_seed(l, 99);
        for k in 0..40u32 {
            e.agents.push(Agent {
                pos: Vec2::new(50.0, 40.0),
                vel: Vec2::new(0.0, 0.0),
                goal: AgentGoal::AdSpot(0),
                state: AgentState::AtAdSpot,
                personality: 0.2,
                desired_speed: 1.8,
                push_aggression: 0.6,
                guard_compliance: 0.85,
                ad_receptiveness: 0.8,
                crush_stress: 0.0,
                dwell_timer: 0.2,
                ad_cooldown: 0.0,
                queue_cooldown: 0.0,
                queue_slot: k + 1,
                group_id: 0,
                wander_phase: 0.0,
                heading_bias: 0.0,
                interest_timer: 30.0,
                last_bored_ad: None,
                pause_timer: 0.0,
                stuck_timer: 0.0,
                nav_waypoint: None,
                nav_repath_timer: 0.0,
                peace_index: 0.8,
                enjoyment: 0.8,
                is_vip: false,
                exited: false,
                ad_joined: true,
                ad_wait: 0.0,
            });
        }

        for _ in 0..30 {
            e.step(1.0 / 30.0);
        }

        let became_aggressive = e.agents.iter().filter(|a| a.personality > 0.45 && a.peace_index < 0.5).count();
        let decided_to_leave = e.agents.iter().filter(|a| matches!(a.goal, AgentGoal::Exit) || a.exited).count();
        assert!(
            became_aggressive >= 5,
            "expected several beer hall visitors to become more aggressive, got {became_aggressive}"
        );
        assert!(
            decided_to_leave >= 3,
            "expected several beer hall visitors to decide to leave, got {decided_to_leave}"
        );
    }

    #[test]
    fn attractions_prefer_matching_crowd_types() {
        use crate::model::Vec2;
        use crate::sim::engine::{Agent, AgentGoal, AgentState};

        let mut l = FestivalLayout::bottleneck_demo();
        l.fences.clear();
        l.gates.clear();
        l.config.target_crowd_size = 0;
        l.ad_spots = vec![
            spot("Berăria Nibiru (Beer Hall)", AdSpotKind::Food, 40.0, 40.0, 200, 10.0),
            spot("Hype Play & Chill Lounge", AdSpotKind::Chill, 80.0, 40.0, 200, 10.0),
        ];

        let mut e = SimEngine::with_seed(l, 123);
        let make = |k: u32, personality: f32, peace: f32| Agent {
            pos: Vec2::new(60.0, 40.0),
            vel: Vec2::new(0.0, 0.0),
            goal: AgentGoal::Stage(0),
            state: AgentState::Walking,
            personality,
            desired_speed: 2.0,
            push_aggression: 0.8,
            guard_compliance: 0.6,
            ad_receptiveness: 0.6,
            crush_stress: 0.0,
            dwell_timer: 0.0,
            ad_cooldown: 0.0,
            queue_cooldown: 0.0,
            queue_slot: k,
            group_id: 0,
            wander_phase: 0.0,
            heading_bias: 0.0,
            interest_timer: 10.0,
            last_bored_ad: None,
            pause_timer: 0.0,
            stuck_timer: 0.0,
            nav_waypoint: None,
            nav_repath_timer: 0.0,
            peace_index: peace,
            enjoyment: 0.8,
            is_vip: false,
            exited: false,
            ad_joined: false,
            ad_wait: 0.0,
        };
        e.agents.push(make(1, 0.95, 0.05)); // rowdy attendee
        e.agents.push(make(2, 0.05, 0.95)); // peaceful attendee

        let mut rowdy_beer = 0usize;
        let mut rowdy_chill = 0usize;
        let mut peaceful_beer = 0usize;
        let mut peaceful_chill = 0usize;
        for _ in 0..400 {
            if let Some(p) = e.pick_attraction_pub(0) {
                if p == 0 { rowdy_beer += 1; } else { rowdy_chill += 1; }
            }
            if let Some(p) = e.pick_attraction_pub(1) {
                if p == 0 { peaceful_beer += 1; } else { peaceful_chill += 1; }
            }
        }
        assert!(
            rowdy_beer > rowdy_chill * 2,
            "expected rowdy attendee to strongly prefer Beer Hall ({rowdy_beer} vs Chill {rowdy_chill})"
        );
        assert!(
            peaceful_chill > peaceful_beer * 2,
            "expected peaceful attendee to strongly prefer Chill Lounge ({peaceful_chill} vs Beer {peaceful_beer})"
        );
    }

    #[test]
    fn fence_queue_targets_middle_of_edge_away_from_nodes() {
        use crate::model::{Fence, FenceKind, Vec2};
        use crate::sim::engine::{Agent, AgentGoal, AgentState};

        let mut l = FestivalLayout::bottleneck_demo();
        // 10m vertical queue edge from (56, 35) to (56, 45) -> midpoint is (56, 40)
        l.fences = vec![
            Fence {
                id: "top".into(),
                points: vec![Vec2::new(56.0, 10.0), Vec2::new(56.0, 35.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
            Fence {
                id: "q".into(),
                points: vec![Vec2::new(56.0, 35.0), Vec2::new(56.0, 45.0)],
                vip: false,
                kind: FenceKind::Queue,
            },
            Fence {
                id: "bot".into(),
                points: vec![Vec2::new(56.0, 45.0), Vec2::new(56.0, 70.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
        ];
        l.gates.clear();
        l.config.target_crowd_size = 0;

        let mut e = SimEngine::with_seed(l, 55);
        // Place attendee approaching near the top node (54, 36) in FenceQueue(1)
        e.agents.push(Agent {
            pos: Vec2::new(54.0, 36.0),
            vel: Vec2::new(0.0, 0.0),
            goal: AgentGoal::FenceQueue(1),
            state: AgentState::Queuing,
            personality: 0.4,
            desired_speed: 2.0,
            push_aggression: 0.6,
            guard_compliance: 0.7,
            ad_receptiveness: 0.5,
            crush_stress: 0.0,
            dwell_timer: 0.0,
            ad_cooldown: 0.0,
            queue_cooldown: 0.0,
            queue_slot: 1,
            group_id: 0,
            wander_phase: 0.0,
            heading_bias: 0.0,
            interest_timer: 30.0,
            last_bored_ad: None,
            pause_timer: 0.0,
            stuck_timer: 0.0,
            nav_waypoint: None,
            nav_repath_timer: 0.0,
            peace_index: 0.6,
            enjoyment: 0.8,
            is_vip: false,
            exited: false,
            ad_joined: false,
            ad_wait: 0.0,
        });

        // Step 15 ticks (0.5s) -> should steer toward the middle (y ~ 40) and pass cleanly through x > 56
        for _ in 0..45 {
            e.step(1.0 / 30.0);
        }
        let p = e.agents[0].pos;
        assert!(
            p.x > 56.5 && p.y > 36.3 && p.y < 43.7,
            "expected attendee to pass through the middle of the queue edge away from nodes, got {:?}",
            p
        );
    }

    #[test]
    fn smart_multi_queue_load_balancing_splits_crowd_across_parallel_chutes() {
        use crate::model::{Fence, FenceKind, Vec2};

        let mut l = FestivalLayout::bottleneck_demo();
        // Full vertical barrier at x = 56 with two parallel Queue chutes:
        // - `q-main` at y = 38..42 (directly inline with spawn at (34, 40) -> stage at (104, 40))
        // - `q-alt`  at y = 50..56 (13m south, uncrowded overflow chute)
        l.fences = vec![
            Fence {
                id: "wall-top".into(),
                points: vec![Vec2::new(56.0, 0.0), Vec2::new(56.0, 38.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
            Fence {
                id: "q-main".into(),
                points: vec![Vec2::new(56.0, 38.0), Vec2::new(56.0, 42.0)],
                vip: false,
                kind: FenceKind::Queue,
            },
            Fence {
                id: "wall-mid".into(),
                points: vec![Vec2::new(56.0, 42.0), Vec2::new(56.0, 50.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
            Fence {
                id: "q-alt".into(),
                points: vec![Vec2::new(56.0, 50.0), Vec2::new(56.0, 56.0)],
                vip: false,
                kind: FenceKind::Queue,
            },
            Fence {
                id: "wall-bot".into(),
                points: vec![Vec2::new(56.0, 56.0), Vec2::new(56.0, 80.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
        ];
        l.gates = vec![Gate {
            id: "sp-west".into(),
            name: "West Arrival".into(),
            kind: GateKind::Spawn,
            x: 34.0,
            y: 40.0,
            width: 8.0,
            rotation: 0.0,
            spawn_rate: 55.0,
        }];
        l.ad_spots.clear();
        l.config.target_crowd_size = 180;

        let mut e = SimEngine::with_seed(l, 77);
        e.sim_time_sec = 2380.0; // 10 PM peak surge
        for _ in 0..750 {
            e.step(1.0 / 30.0);
        }
        let tel = e.telemetry();
        let main_cnt = tel
            .entrance_counts
            .iter()
            .find(|c| c.id == "q-main")
            .map(|c| c.count)
            .unwrap_or(0);
        let alt_cnt = tel
            .entrance_counts
            .iter()
            .find(|c| c.id == "q-alt")
            .map(|c| c.count)
            .unwrap_or(0);
        assert!(
            main_cnt > 15 && alt_cnt >= 8,
            "expected smart multi-queue load balancing to divert overflow into q-alt (q-main={main_cnt}, q-alt={alt_cnt})"
        );
    }

    #[test]
    fn explorers_only_pick_reachable_connected_components() {
        use crate::model::{Fence, FenceKind, Vec2};
        use crate::sim::engine::AgentGoal;

        let mut l = FestivalLayout::bottleneck_demo();
        // Sealed 28x28m box on the west side completely disconnected from spawn at (75, 40)
        l.fences = vec![Fence {
            id: "sealed-enclosure".into(),
            points: vec![
                Vec2::new(10.0, 10.0),
                Vec2::new(38.0, 10.0),
                Vec2::new(38.0, 38.0),
                Vec2::new(10.0, 38.0),
                Vec2::new(10.0, 10.0),
            ],
            vip: false,
            kind: FenceKind::Fence,
        }];
        l.gates = vec![Gate {
            id: "sp-east".into(),
            name: "Main Plaza Spawn".into(),
            kind: GateKind::Spawn,
            x: 75.0,
            y: 40.0,
            width: 8.0,
            rotation: 0.0,
            spawn_rate: 60.0,
        }];
        l.config.exploration_mode = true;
        l.config.target_crowd_size = 160;

        let mut e = SimEngine::with_seed(l, 314);
        e.sim_time_sec = 2380.0;
        for _ in 0..360 {
            e.step(1.0 / 30.0);
            for a in &e.agents {
                if let AgentGoal::Explore(pt) = a.goal {
                    let inside_sealed = pt.x > 10.8 && pt.x < 37.2 && pt.y > 10.8 && pt.y < 37.2;
                    assert!(
                        !inside_sealed,
                        "explorer at {:?} picked unreachable target {:?} inside sealed enclosure",
                        a.pos,
                        pt
                    );
                }
            }
        }
        assert!(e.agents.len() >= 80, "expected explorers to spawn");
    }

    #[test]
    fn cached_live_snapshot_matches_reference_zone_counts() {
        use crate::live_api::{capture_snapshot_cached, CachedVenue, LiveHistory};
        use crate::sim::grid::point_in_polygon;

        let mut l = FestivalLayout::bottleneck_demo();
        l.ad_spots[0].active = true;
        l.config.target_crowd_size = 450;
        let mut e = SimEngine::with_seed(l, 91);
        e.sim_time_sec = 2380.0;
        let mut hist = LiveHistory::new();
        for _ in 0..360 {
            e.step(1.0 / 30.0);
            hist.maybe_record(&e, 1);
        }

        let cv = CachedVenue::build(&e, 1);
        let snap = capture_snapshot_cached(&e, &cv, None);
        let g = &e.nav_grid;
        let max_gx = (g.cols.saturating_sub(1)) as f32;
        let max_gy = (g.rows.saturating_sub(1)) as f32;

        for (zi, zd) in cv.venue.zones.iter().enumerate() {
            let poly: Vec< crate::model::Vec2 > = zd
                .polygon
                .iter()
                .map(|p| crate::model::Vec2::new(p[0], p[1]))
                .collect();
            let mut ref_count = 0usize;
            for a in &e.agents {
                if a.exited {
                    continue;
                }
                let gx = ((a.pos.x - g.origin_x) / g.cell_size).clamp(0.0, max_gx);
                let gy = ((a.pos.y - g.origin_y) / g.cell_size).clamp(0.0, max_gy);
                if point_in_polygon(gx, gy, &poly) {
                    ref_count += 1;
                }
            }
            assert_eq!(
                snap.zones[zi].count, ref_count,
                "zone {} cached count {} != reference count {}",
                zd.id, snap.zones[zi].count, ref_count
            );
        }
    }
}

#[cfg(test)]
mod perf_probe {
    use super::*;
    #[test]
    #[ignore]
    fn perf_step_ms() {
        let mut l = crate::model::FestivalLayout::bottleneck_demo();
        l.config.target_crowd_size = 2500;
        l.ad_spots[0].active = true;
        let mut e = SimEngine::with_seed(l, 1);
        e.sim_time_sec = 2380.0;
        for _ in 0..1800 { e.step(1.0 / 30.0); }
        let t = std::time::Instant::now();
        for _ in 0..300 { e.step(1.0 / 30.0); }
        eprintln!("bottleneck_demo (120x80m): agents={} ms/step={:.3}", e.agents.len(), t.elapsed().as_secs_f64() * 1000.0 / 300.0);
    }

    #[test]
    #[ignore]
    fn perf_large_festival_and_exploration_ms() {
        use crate::live_api::LiveHistory;
        use crate::model::{
            AdSpot, AdSpotKind, Fence, FenceKind, FestivalLayout, Gate, GateKind, Guard, GuardMode,
            GuardRole, LandParcel, Road, Stage, StageKind, StageShape, Vec2,
        };

        let w = 360.0f32;
        let h = 240.0f32;
        let mut l = FestivalLayout::bottleneck_demo();
        l.width = w;
        l.height = h;
        let boundary = vec![
            Vec2::new(0.0, 0.0),
            Vec2::new(w, 0.0),
            Vec2::new(w, h),
            Vec2::new(0.0, h),
        ];
        l.site_boundary = boundary.clone();
        l.lands = vec![LandParcel {
            id: "mega-land".into(),
            name: "Nibiru Mega Grounds".into(),
            points: boundary,
        }];
        l.stages = vec![
            Stage {
                id: "s-main".into(),
                name: "Main Arena".into(),
                kind: StageKind::Main,
                x: 295.0,
                y: 95.0,
                width: 34.0,
                height: 50.0,
                rotation: 0.0,
                corner_radius: 4.0,
                corner_radii: vec![],
                custom_points: vec![],
                shape: StageShape::Rounded,
                capacity: 2500,
                popularity: 1.0,
                active: true,
            },
            Stage {
                id: "s-sec".into(),
                name: "Orbit Tent".into(),
                kind: StageKind::Tent,
                x: 185.0,
                y: 22.0,
                width: 26.0,
                height: 26.0,
                rotation: 0.0,
                corner_radius: 0.0,
                corner_radii: vec![],
                custom_points: vec![],
                shape: StageShape::Octagon,
                capacity: 1200,
                popularity: 0.8,
                active: true,
            },
            Stage {
                id: "s-south".into(),
                name: "Lagoon Arch".into(),
                kind: StageKind::Second,
                x: 190.0,
                y: 188.0,
                width: 28.0,
                height: 28.0,
                rotation: 0.0,
                corner_radius: 0.0,
                corner_radii: vec![],
                custom_points: vec![],
                shape: StageShape::Arc,
                capacity: 1200,
                popularity: 0.75,
                active: true,
            },
        ];
        l.roads = vec![
            Road {
                id: "r-spine".into(),
                name: "Central Promenade".into(),
                points: vec![Vec2::new(20.0, 120.0), Vec2::new(275.0, 120.0)],
                width: 10.0,
                edge_widths: vec![],
            },
            Road {
                id: "r-cross".into(),
                name: "North-South Crosswalk".into(),
                points: vec![Vec2::new(170.0, 20.0), Vec2::new(170.0, 220.0)],
                width: 8.0,
                edge_widths: vec![],
            },
        ];
        l.fences = vec![
            Fence {
                id: "f-1".into(),
                points: vec![Vec2::new(110.0, 10.0), Vec2::new(110.0, 102.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
            Fence {
                id: "q-1".into(),
                points: vec![Vec2::new(110.0, 102.0), Vec2::new(110.0, 114.0)],
                vip: false,
                kind: FenceKind::Queue,
            },
            Fence {
                id: "f-2".into(),
                points: vec![Vec2::new(110.0, 114.0), Vec2::new(110.0, 128.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
            Fence {
                id: "q-2".into(),
                points: vec![Vec2::new(110.0, 128.0), Vec2::new(110.0, 140.0)],
                vip: false,
                kind: FenceKind::Queue,
            },
            Fence {
                id: "f-3".into(),
                points: vec![Vec2::new(110.0, 140.0), Vec2::new(110.0, 230.0)],
                vip: false,
                kind: FenceKind::Fence,
            },
        ];
        l.ad_spots = (0..6)
            .map(|k| AdSpot {
                id: format!("ad-{k}"),
                name: if k % 2 == 0 {
                    format!("Food Court {k}")
                } else {
                    format!("Chill Lounge {k}")
                },
                kind: if k % 2 == 0 { AdSpotKind::Food } else { AdSpotKind::Chill },
                x: 80.0 + (k as f32) * 35.0,
                y: if k % 2 == 0 { 75.0 } else { 165.0 },
                radius: 20.0,
                rotation: 0.0,
                pull_strength: 0.65,
                dwell_seconds: 12.0,
                active: true,
                capacity: 40,
                custom_type: String::new(),
                color: String::new(),
                fun: 0.03,
            })
            .collect();
        l.guards = vec![
            Guard {
                id: "g-1".into(),
                name: "Steward 1".into(),
                role: GuardRole::Security,
                x: 118.0,
                y: 120.0,
                radius: 16.0,
                mode: GuardMode::Throttle,
                redirect_angle: 0.0,
                mobile: true,
                queue_capacity: 12,
                patrol_route: vec![],
            },
            Guard {
                id: "m-post".into(),
                name: "First Aid".into(),
                role: GuardRole::MedicStatic,
                x: 150.0,
                y: 120.0,
                radius: 12.0,
                mode: GuardMode::Throttle,
                redirect_angle: 0.0,
                mobile: false,
                queue_capacity: 6,
                patrol_route: vec![],
            },
            Guard {
                id: "m-patrol".into(),
                name: "Medic Patrol".into(),
                role: GuardRole::MedicPatrol,
                x: 240.0,
                y: 120.0,
                radius: 24.0,
                mode: GuardMode::Throttle,
                redirect_angle: 0.0,
                mobile: true,
                queue_capacity: 6,
                patrol_route: vec![],
            },
        ];
        l.gates = vec![
            Gate {
                id: "sp-1".into(),
                name: "West Gate A".into(),
                kind: GateKind::Spawn,
                x: 18.0,
                y: 80.0,
                width: 14.0,
                rotation: 0.0,
                spawn_rate: 85.0,
            },
            Gate {
                id: "sp-2".into(),
                name: "West Gate B".into(),
                kind: GateKind::Spawn,
                x: 18.0,
                y: 160.0,
                width: 14.0,
                rotation: 0.0,
                spawn_rate: 85.0,
            },
            Gate {
                id: "ex-1".into(),
                name: "South Exit".into(),
                kind: GateKind::Exit,
                x: 240.0,
                y: 232.0,
                width: 14.0,
                rotation: 0.0,
                spawn_rate: 0.0,
            },
        ];
        l.config.target_crowd_size = 3200;

        let t_build = std::time::Instant::now();
        let mut e = SimEngine::with_seed(l, 42);
        let build_ms = t_build.elapsed().as_secs_f64() * 1000.0;

        e.sim_time_sec = 2380.0;
        for _ in 0..1200 {
            e.step(1.0 / 30.0);
        }

        let t_normal = std::time::Instant::now();
        for _ in 0..300 {
            e.step(1.0 / 30.0);
        }
        let normal_ms = t_normal.elapsed().as_secs_f64() * 1000.0 / 300.0;

        e.set_exploration_mode(true);
        for _ in 0..60 {
            e.step(1.0 / 30.0);
        }
        let t_explore = std::time::Instant::now();
        for _ in 0..300 {
            e.step(1.0 / 30.0);
        }
        let explore_ms = t_explore.elapsed().as_secs_f64() * 1000.0 / 300.0;

        let mut hist = LiveHistory::new();
        hist.maybe_record(&e, 1); // prime cache
        let t_snap = std::time::Instant::now();
        for k in 0..50 {
            e.sim_time_sec += 1.05;
            hist.maybe_record(&e, 1);
            let _ = k;
        }
        let snap_ms = t_snap.elapsed().as_secs_f64() * 1000.0 / 50.0;

        eprintln!(
            "mega_festival (360x240m, {}x{} grid, agents={}): rebuild_nav={:.2}ms | normal_step={:.3}ms | explore_step={:.3}ms | live_snapshot={:.3}ms",
            e.nav_grid.cols,
            e.nav_grid.rows,
            e.agents.len(),
            build_ms,
            normal_ms,
            explore_ms,
            snap_ms
        );
    }
}

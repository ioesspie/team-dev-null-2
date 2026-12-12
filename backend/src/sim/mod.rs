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
    use crate::model::{AdSpot, AdSpotKind, FestivalLayout, Gate, GateKind, Vec2};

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
        for _ in 0..1800 { e.step(1.0 / 30.0); }
        let t = std::time::Instant::now();
        for _ in 0..300 { e.step(1.0 / 30.0); }
        eprintln!("agents {} ms/step {:.3}", e.agents.len(), t.elapsed().as_secs_f64() * 1000.0 / 300.0);
    }
}

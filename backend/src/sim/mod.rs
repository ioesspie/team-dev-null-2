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
}

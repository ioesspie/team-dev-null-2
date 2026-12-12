# Festival Crowd Scenarios & NPC Behavioral Catalog

This document outlines **7 real-world festival crowd scenarios** modeled in **HACKSTAGE / TIDEWATCH**, their operational risks, and the concrete NPC behavioral mechanics implemented in the simulation engine (`backend/src/sim/engine.rs`).

---

## 1. Normal Festival Flow (`normal`)
- **Real-world cause:** Steady festival operations following the natural doors-open → afternoon ramp → headliner rush → late-night arrival curve.
- **Crowd risk:** Localized bottlenecks around narrow corridors or unmonitored stage fronts.
- **NPC behaviors:**
  - Balanced walking speeds (`1.65–2.80 m/s`), personal space (`6.0 × radius`), and personality-weighted compliance with guards and advertised spots.
  - Natural stage wrap-around, density-gradient dispersal, and orderly FIFO queueing at Queue / VIP Queue edges.

---

## 2. Headliner Surge / Main Stage Rush (`headliner_rush`)
- **Real-world cause:** A surprise guest or headliner starts on the Main Stage; thousands of attendees drop what they are doing and surge toward a single deck at once.
- **Crowd risk:** Severe front-of-house crowd crush, rapid density spikes (`> 4.5 ppl/m²`), and barrier pinning.
- **NPC behaviors:**
  - ~80% of walking/exploring attendees immediately retarget the primary active Main Stage.
  - Movement speed increases (`1.28×`), personal-space buffer tightens (`0.72×`), and forward push aggression rises (`1.3×`).
  - Reduced ad-spot diversion (`0.45×`) as attendees ignore side attractions to reach the headliner.

---

## 3. Sudden Weather Storm / Heavy Downpour (`weather_storm`)
- **Real-world cause:** A sudden rainstorm or lightning warning hits an outdoor festival grounds.
- **Crowd risk:** Dangerous overcrowding inside covered DJ/Tent canopies and sudden rushes toward exits/shelters on slippery terrain.
- **NPC behaviors:**
  - ~75% of exposed attendees immediately seek cover at **Tent** stages (or nearest sheltered canopy / VIP deck); if no sheltered stage exists, a portion heads toward exits.
  - Attendees jog briskly (`1.18×` speed) out of open areas and tighten spacing (`0.82×`) under cover.
  - Ad-spot dwell drops sharply (`0.35×` attraction) as people abandon open-air booths.

---

## 4. Stage Set Changeover / Cross-Flow Wave (`stage_changeover`)
- **Real-world cause:** One stage finishes its set right as another stage begins, causing two massive crowds to pass each other in opposite directions along the same walkways.
- **Crowd risk:** Bidirectional counter-flow gridlock, shoulder-to-shoulder friction, and sudden deadlocks at pinch points.
- **NPC behaviors:**
  - Attendees at Stage `i` periodically swap to Stage `(i + 1) % N` (every ~22 seconds), generating continuous opposing cross-flow streams.
  - Slightly elevated walking pace (`1.12×`) and moderate crowding tolerance (`0.85×` personal space) as crowds weave past each other.

---

## 5. Security Incident / Localized Panic Stampede (`panic_stampede`)
- **Real-world cause:** A sudden loud bang, pyrotechnic malfunction, or security scare triggers localized panic in a dense pocket of the crowd.
- **Crowd risk:** High-velocity radial stampede, trampling against fences/barriers, and chain-reaction crush injuries.
- **NPC behaviors:**
  - An incident epicenter spawns at the current densest crowd hotspot (or grounds center).
  - Attendees within `30m` of the epicenter experience strong radial flee acceleration away from the hazard at sprint speed (`1.45×`), heightened push aggression (`1.55×`), and sharply reduced guard compliance (`0.45×`) until they escape the panic zone.
  - Crush stress accumulates faster (`1.25×`) when fleeing attendees slam into solid barriers or dense pockets.

---

## 6. Heatwave / Dehydration Water Rush (`heatwave`)
- **Real-world cause:** Extreme afternoon heat and sun exposure during multi-hour sets.
- **Crowd risk:** Heat exhaustion, fainting/medical incidents at lower crowd densities, and heavy queuing at water/shade stations.
- **NPC behaviors:**
  - Walking speed slows (`0.82×`) due to heat fatigue while attendees try to keep wider personal space (`1.15×`).
  - Heat-amplified crush/fatigue stress (`1.35×`) triggers medical/injury risk earlier unless attendees are in an orderly shaded queue or resting.
  - Strong attraction (`2.3×` receptiveness) toward **Advertised Spots / Hydration & Chill Zones**, where attendees recover stress while dwelling.

---

## 7. VIP / Backstage Spillover (`vip_spillover`)
- **Real-world cause:** High VIP arrival wave combined with impatient general-admission fans pressing against VIP fences and access chutes.
- **Crowd risk:** Pressure buildup along VIP perimeter barriers and congestion at VIP Queue gates.
- **NPC behaviors:**
  - VIP spawn share rises (`2.2×`) while difficult attendees become faster (`1.15×`) and more assertive (`1.3×` push) near stage/VIP approaches.
  - Tests whether **VIP Queue** edges cleanly filter VIPs while solid VIP barriers hold back general admission without causing injuries.

'use strict';
// When a work place on the island is lit. Used by the window; kept free of 3D so it can be tested.
const FADE = 0.5, STAY = 2; // seconds

/** Who has arrived at a place. Someone still walking is not there, and the two who never leave their seat never are. */
const agentsAt = (people, place) => [...people].filter((p) => p.place === place && !p.path.length && !p.fixed);

/** Brightness from 0 to 1: fades in, stays fully lit for a while even after a short visit, then fades out. */
class Presence {
  constructor() { this.level = 0; this.on = false; this.lit = 0; }
  step(here, dt) {
    if (here && !this.on) { this.on = true; this.lit = 0; }
    else if (!here && this.on && this.lit >= STAY) this.on = false;
    if (this.on && this.level === 1) this.lit += dt;
    this.level = Math.min(1, Math.max(0, this.level + (this.on ? dt : -dt) / FADE));
    return this.level;
  }
}

module.exports = { FADE, STAY, Presence, agentsAt };

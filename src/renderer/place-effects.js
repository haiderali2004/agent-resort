// What each work place does while an agent is there. world.js says who is where; this only shows it.
// With fewer animations set, nothing here moves: each place just has a steady light.
import * as THREE from 'three';
import { Presence, agentsAt } from '../main/presence.js';
import { mesh, box, cyl, group, PLACES, SLOTS } from './world.js';

const TAU = Math.PI * 2, LAMP = new THREE.Vector3(3.7, 3.7, 2.8); // beside the front desk, on the side the camera sees
const plain = (color, o = {}) => new THREE.MeshBasicMaterial({ color, transparent: true, toneMapped: false, ...o });
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** A disc of light, strong in the middle and gone at the edge. A higher `full` keeps more of it strong. */
function glow(color, r, full = 1.3) {
  const g = new THREE.RingGeometry(0, r, 40, 6), at = g.attributes.position, n = at.count, c = new THREE.Color(color), a = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b, Math.max(0, 1 - (Math.hypot(at.getX(i), at.getY(i)) / r) ** full)], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(a, 4));
  const m = new THREE.Mesh(g, plain('#ffffff', { vertexColors: true, opacity: 0, depthWrite: false })); m.visible = false; return m;
}
const shine = (m, k) => { m.visible = k > 0; m.material.opacity = k; };

export class PlaceEffects {
  /** `buildings` are the five groups from world.js. Each faces +z, and the agents stand in front of it at z 3.8. */
  constructor(world, buildings) {
    this.world = world; this.still = false;
    this.places = Object.keys(PLACES).map((id) => ({ id, on: new Presence(), who: [] }));
    const part = (id, name) => { const out = []; buildings[id].traverse((o) => { if (o.userData[name] !== undefined) out.push(o); }); return out; };
    const floor = (id, color, r, z = 4.2, full) => { const m = glow(color, r, full); m.rotation.x = -Math.PI / 2; m.position.set(0, 0.1, z); buildings[id].add(m); return m; };
    const loose = (id, items) => { const g = group(...items); g.visible = false; g.traverse((o) => { o.castShadow = o.receiveShadow = false; }); buildings[id].add(g); return g; };

    this.shelves = part('library', 'inside')[0]; this.libraryFloor = floor('library', '#ffb547', 5);
    this.pages = loose('library', times(5, () => group(mesh(new THREE.BoxGeometry(0.46, 0.6, 0.03), '#fffdf2', 0, 0, 0, { emissive: '#ffe9b8', emissiveIntensity: 0.45 }),...[0.16, 0.02, -0.12].map((y) => box(0.3, 0.045, 0.04, '#5b7f78', 0, y, 0)))));

    this.door = part('workshop', 'inside')[0]; this.workshopFloor = floor('workshop', '#ff9d3c', 5);
    this.inside = glow('#fff0b0', 1.7, 0.9); this.inside.scale.y = 0.62; this.inside.position.set(0, 1.1, 1.8); buildings.workshop.add(this.inside); // a lamp deep in the room
    const spark =new THREE.OctahedronGeometry(0.085), hot = plain('#fff0a0');
    this.sparks = loose('workshop', times(SLOTS.length * 6, () => new THREE.Mesh(spark, hot)));

    [this.gear] = part('engine', 'gear'); this.screens = part('engine', 'blink');
    this.smoke = loose('engine', times(6, () => new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), plain('#eef2f4', { depthWrite: false }))));

    [this.lantern] = part('gazebo', 'lamp'); this.gazeboFloor = floor('gazebo', '#ffe27a', 4.6);
    this.dots = loose('gazebo', times(10, (i) => new THREE.Mesh(new THREE.SphereGeometry(0.1 + (i % 3) * 0.035, 12, 8), plain('#fff6c4', { depthWrite: false }))));

    this.bulb = mesh(new THREE.SphereGeometry(0.6, 20, 16), '#c98a2b', LAMP.x, LAMP.y, LAMP.z, { flatShading: false, emissive: '#ffa200', emissiveIntensity: 0 });
    buildings.desk.add(cyl(0.1, 0.15, LAMP.y, '#8c6040', LAMP.x, LAMP.y / 2, LAMP.z, 8), cyl(0.08, 0.34, 0.2, '#2f7f86', LAMP.x, LAMP.y + 0.62, LAMP.z, 12), this.bulb);
    this.deskFloor = floor('desk', '#ff8c00', 6.4, 4.4, 2); this.deskFloor.position.x = 1.4;
    // Two discs that always face the camera: a wide amber one, and a pale one in front of the bulb.
    this.halo = glow('#ff8a00', 3, 2.2); this.core = glow('#fff6c8', 1.5, 2);
    buildings.desk.updateMatrixWorld(true); for (const m of [this.halo, this.core]) { m.position.copy(LAMP).applyMatrix4(buildings.desk.matrixWorld); m.material.depthTest = false; world.scene.add(m); } this.core.renderOrder = 1;
  }

  setStill(on) { this.still = on; }

  step(dt, t) {
    for (const p of this.places) {
      const here = agentsAt(this.world.people.values(), p.id); if (here.length) p.who = here.map((a) => ({ x: SLOTS[a.slot], phase: a.phase }));
      const k = p.on.step(here.length > 0, dt); this[p.id](k * k * (3 - 2 * k), dt, t, p.who);
    }
  }
  _moving(g, k) { g.visible = k > 0 && !this.still; return g.visible; }

  library(k, dt, t) {
    this.shelves.material.emissiveIntensity = k * 0.95; shine(this.libraryFloor, k * 0.6);
    if (this._moving(this.pages, k)) this.pages.children.forEach((o, i) => {
      const c = (t * 0.11 + i * 0.37) % 1; // up from the shelves, then gone
      o.position.set(-2.5 + i * 1.25 + Math.sin(t * 0.9 + i * 2) * 0.3, 1.7 + c * 3, 2.75 + (i % 2) * 0.5);
      o.rotation.set(Math.sin(t * 0.8 + i) * 0.35 - 0.2, Math.sin(t * 0.6 + i * 1.7) * 0.5 - 0.8, Math.sin(t * 0.7 + i * 2.3) * 0.35); o.scale.setScalar(Math.max(0.001, Math.sqrt(Math.sin(c * Math.PI)) * 1.15 * k)); // turned a little to the camera
    });
  }

  workshop(k, dt, t, who) {
    this.door.material.emissiveIntensity = k * 0.6; shine(this.inside, k);shine(this.workshopFloor, k * 0.55);
    if (this._moving(this.sparks, k)) this.sparks.children.forEach((o, i) => {
      const a = who[Math.floor(i / 6)], n = i % 6; o.visible = !!a; if (!a) return;
      const c = ((((t + a.phase) * 7) / TAU + 0.25) % 1) / 0.7; // starts as this agent's hammer comes down
      o.visible = c < 1; const turn = n * 2.4 + a.phase, out = c * (0.5 + (n % 3) * 0.22);
      o.position.set(a.x + 0.45 + Math.cos(turn) * out, 1.15 + c * (2.1 + (n % 2) * 0.7) - c * c * 2.3, 4.75 + Math.sin(turn) * out); o.scale.setScalar(Math.max(0.001, (1 - c * 0.7) * k));
    });
  }

  engine(k, dt, t) {
    if (!this.still) this.gear.rotation.y += dt * 2 * k;
    for (const s of this.screens) s.material.emissiveIntensity = 0.3 + k * (this.still ? 1 : 1 + 0.25 * Math.sin(t * 4 + s.userData.blink * 2));
    if (this._moving(this.smoke, k)) this.smoke.children.forEach((o, i) => {
      const left = i % 2, c = (t * 0.3 + i / 6) % 1;
      o.position.set((left ? 0.7 : 1.8) + Math.sin(c * 3 + i) * 0.22 + c * 0.35, (left ? 4.35 : 4.8) + c * 1.7, -0.4); o.scale.setScalar(0.5 + c * 0.8); o.material.opacity = Math.min(1, c * 6) * (1 - c) * 0.85 * k;
    });
  }

  gazebo(k, dt, t) {
    this.lantern.position.y = 2.1 + (this.still ? 0 : Math.sin(t * 1.5) * 0.12 * k); this.lantern.material.emissiveIntensity = 0.4 + k * (this.still ? 0.8 : 0.8 + Math.sin(t * 2.2) * 0.2); shine(this.gazeboFloor, k * 0.5);
    if (this._moving(this.dots, k)) this.dots.children.forEach((o, i) => {
      const a = i * 2.4 + t * 0.22, r = 1.7 + (i % 4) * 0.55;
      o.position.set(Math.cos(a) * r, 2.5 + (i % 5) * 0.42 + Math.sin(t * 0.8 + i * 1.3) * 0.25, 3.9 + Math.sin(a) * r * 0.5); o.material.opacity = k * (0.7 + 0.25 * Math.sin(t * 1.1 + i));
    });
  }

  /** The strongest one: someone is waiting for the user's OK. */
  desk(k, dt, t) {
    const beat = k * (this.still ? 0.9 : 0.75 + 0.25 * Math.sin(t * 3));
    // Big enough to notice from across the island, small enough not to cover the agent up close.
    const far = Math.min(1, Math.max(0, (this.world.camera.position.distanceTo(this.halo.position) - 12) / 26));
    this.bulb.material.emissiveIntensity = beat * 1.8; shine(this.deskFloor, beat * (0.6 + 0.4 * far)); shine(this.halo, beat * (0.75 + 0.25 * far)); shine(this.core, beat);
    for (const m of [this.halo, this.core]) { m.scale.setScalar((0.42 + 0.58 * far) * (this.still ? 1 : 0.7 + beat * 0.35)); m.quaternion.copy(this.world.camera.quaternion); }
  }
}

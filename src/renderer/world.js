// The island. Knows places, paths and characters; knows nothing about tasks.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Delivery, ITEMS, nearBins } from './delivery.js';
import { PlaceEffects } from './place-effects.js';
import { seatPlan } from '../main/departments.js';
import { QueueKeeper, nearKeeper } from './queue-keeper.js';

const RING = 11.5, DESK_R = 17.2, SIDE = 3.9;
export const SLOTS = [-0.8, 0.8, -2.4, 2.4];
const CORNER = new THREE.Vector3(14.4, 0, 14.2), CORNER_FACE = -0.3; // the log keeper's spot, facing the camera and the island
const deg = (d) => (d * Math.PI) / 180;
export const PLACES = {
  library:  { angle: deg(192), title: 'Library' },
  gazebo:   { angle: deg(231), title: 'Thinking spot' },
  workshop: { angle: deg(270), title: 'Workshop' },
  engine:   { angle: deg(309), title: 'Engine room' },
  desk:     { angle: deg(348), title: 'Front desk' },
};
const BINS_R = 16.3, BINS_T = -7.8, BINS_FACE = Math.PI + 0.12; // where someone stands to look in the file bins; not a work place, so no sign or lights
// Chairs in the order they fill up: 12 around the pool, then 12 on the front lawn looking out to sea.
const SEATS = [
  ...[240, 270, 300, 210, 330, 180, 0, 150, 30, 120, 60, 90].map((d) => ({ a: deg(d), r: 8.6, turn: 0 })),
  ...[96, 84, 108, 72, 120, 60, 132, 48, 144, 36, 156, 24].map((d) => ({ a: deg(d), r: 15.6, turn: Math.PI })),
];

// The same chairs from left to right, so a department can sit side by side.
const ROWS = { pool: { r: 8.6, half: 15, d: Array.from({ length: 12 }, (_, i) => 120 + i * 30), from: 6.95, to: 10.35 }, lawn: { r: 15.6, half: 6, d: Array.from({ length: 12 }, (_, i) => 156 - i * 12), from: 13.7, to: 17.3 } };
const chairNo = (row, i) => SEATS.findIndex((s) => s.r === ROWS[row].r && Math.abs(Math.cos(s.a - deg(ROWS[row].d[i])) - 1) < 1e-6);

const mats = new Map();
const mat = (color, o = {}) => {
  const k = color + JSON.stringify(o);
  if (!mats.has(k)) mats.set(k, new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...o }));
  return mats.get(k);
};
export const mesh = (geo, color, x = 0, y = 0, z = 0, o) => {
  const m = new THREE.Mesh(geo, mat(color, o)); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; return m;
};
export const box = (w, h, d, c, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), c, x, y, z);
export const cyl = (r1, r2, h, c, x, y, z, s = 10) => mesh(new THREE.CylinderGeometry(r1, r2, h, s), c, x, y, z);
export const group = (...kids) => { const g = new THREE.Group(); g.add(...kids); return g; };
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const polar = (a, r, y = 0) => new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
/** A point `r` out along a place's direction and `t` sideways. */
export const spot = (a, r, t = 0) => new THREE.Vector3(Math.cos(a) * r - Math.sin(a) * t, 0, Math.sin(a) * r + Math.cos(a) * t);
const faceCentre = (a) => Math.atan2(-Math.cos(a), -Math.sin(a));

function palm(h = 4) {
  const g = new THREE.Group(); const lean = 0.12 + rnd() * 0.12;
  for (let i = 0; i < 5; i++) g.add(cyl(0.17 - i * 0.012, 0.21 - i * 0.012, h / 5 + 0.05, i % 2 ? '#a9784f' : '#b98659', lean * i * i * 0.18, (h / 5) * (i + 0.5), 0, 7));
  const top = new THREE.Group(); top.position.set(lean * 3.1, h, 0);
  for (let i = 0; i < 8; i++) {
    const leaf = mesh(new THREE.ConeGeometry(0.36, 2.3, 4), i % 2 ? '#3f9d5d' : '#55b56c'); leaf.scale.z = 0.22;
    leaf.rotation.z = -2.05; leaf.position.set(0.95, -0.14, 0);
    const arm = group(leaf); arm.rotation.y = (i / 8) * Math.PI * 2; top.add(arm);
  }
  for (let i = 0; i < 3; i++) top.add(mesh(new THREE.IcosahedronGeometry(0.15), '#6b4429', Math.cos(i * 2) * 0.22, -0.18, Math.sin(i * 2) * 0.22));
  g.add(top); g.rotation.y = rnd() * 6; g.userData.top = top; return g;
}

const thatch = (r, h, y, sides = 4) => { const m = mesh(new THREE.ConeGeometry(r, h, sides), '#d9a856', 0, y, 0); m.rotation.y = Math.PI / 4; return m; };

// Each building faces +z, toward the pool. Its bench stands in front of it.
const BUILD = {
  library() {
    const g = group(box(7, 3.2, 3.6, '#f7efe0', 0, 1.6, 0), box(7.5, 0.35, 4.1, '#2f7f86', 0, 3.35, 0), box(6, 0.3, 3, '#3b959c', 0, 3.65, 0));
    const back = mesh(new THREE.BoxGeometry(5.7, 2.5, 0.04), '#f7efe0', 0, 1.6, 1.81, { emissive: '#ffae3d', emissiveIntensity: 0 }); back.userData.inside = true; g.add(back); // lights up behind the books
    const colours = ['#ff7a59', '#f5b82e', '#3aa6a0', '#5b6fc0', '#e4577b'];
    for (const y of [0.75, 1.55, 2.35]) {
      g.add(box(5.6, 0.1, 0.55, '#a9784f', 0, y - 0.32, 1.95));
      for (let i = 0; i < 17; i++) if (rnd() > 0.12) g.add(box(0.2 + rnd() * 0.06, 0.38 + rnd() * 0.16, 0.36, colours[Math.floor(rnd() * 5)], -2.6 + i * 0.32, y - 0.02, 1.95));
    }
    return g;
  },
  gazebo() {
    const g = group(cyl(2.6, 2.7, 0.25, '#e9d2a4', 0, 0.12, 0, 6), thatch(3.3, 1.7, 3.7, 6));
    for (let i = 0; i < 6; i++) g.add(cyl(0.1, 0.1, 2.8, '#a9784f', Math.cos(i * Math.PI / 3) * 2.2, 1.5, Math.sin(i * Math.PI / 3) * 2.2, 6));
    const lamp = mesh(new THREE.IcosahedronGeometry(0.45, 1), '#ffd34d', 0, 2.1, 0, { emissive: '#ffb400', emissiveIntensity: 0.7 });
    lamp.userData.lamp = true; g.add(lamp); return g;
  },
  workshop() {
    const door = mesh(new THREE.BoxGeometry(3.6, 2.2, 0.2), '#7a3f2c', 0, 1.1, 1.68, { emissive: '#ffa02e', emissiveIntensity: 0 }); door.userData.inside = true;
    const g = group(box(6.4, 2.9, 3.4, '#ffb08a', 0, 1.45, 0), door);
    for (const s of [-1, 1]) { const r = box(3.9, 0.3, 4, '#e0603f', s * 1.62, 3.45, 0); r.rotation.z = -s * 0.42; g.add(r); }
    for (let i = 0; i < 4; i++) g.add(box(0.18, 0.18, 2.4, i % 2 ? '#c99660' : '#b98659', 2.6, 0.12 + i * 0.19, 2.4));
    g.add(box(0.9, 0.9, 0.9, '#c99660', -2.6, 0.45, 2.3), box(0.6, 0.6, 0.6, '#d9a856', -2.6, 1.2, 2.3)); return g;
  },
  engine() {
    const g = group(box(6, 3, 3.4, '#6d86a8', 0, 1.5, 0), box(6.4, 0.3, 3.8, '#4b6384', 0, 3.1, 0), cyl(0.45, 0.5, 1.7, '#e9eef5', 1.8, 3.9, -0.4), cyl(0.35, 0.4, 1.2, '#e9eef5', 0.7, 3.7, -0.4));
    for (let i = 0; i < 3; i++) { const l = mesh(new THREE.BoxGeometry(1.2, 0.8, 0.12), '#16324a', -1.8 + i * 1.8, 1.8, 1.74, { emissive: ['#39d0a0', '#ffb400', '#4cb5ff'][i], emissiveIntensity: 0.65 }); l.userData.blink = i; g.add(l); }
    const gear = group(cyl(0.7, 0.7, 0.2, '#f5b82e', 0, 0, 0, 12)); for (let i = 0; i < 8; i++) { const t = box(0.24, 0.2, 0.3, '#f5b82e', Math.cos(i * Math.PI / 4) * 0.8, 0, Math.sin(i * Math.PI / 4) * 0.8); t.rotation.y = -i * Math.PI / 4; gear.add(t); }
    gear.rotation.x = Math.PI / 2; gear.position.set(-2, 3.9, 0.9); gear.userData.gear = true; g.add(gear); return g;
  },
  desk() {
    const g = group(thatch(4.2, 1.9, 4.1), box(5, 0.2, 3.4, '#e9d2a4', 0, 0.1, 0), box(4.6, 2.4, 0.2, '#fff6e6', 0, 1.4, -1.5));
    for (const x of [-2.2, 2.2]) for (const z of [-1.5, 1.5]) g.add(cyl(0.12, 0.12, 3.2, '#a9784f', x, 1.6, z, 7));
    for (let i = 0; i < 8; i++) g.add(mesh(new THREE.TorusGeometry(0.1, 0.03, 5, 8), '#f5b82e', -1.5 + (i % 4), i < 4 ? 2.1 : 1.5, -1.36)); return g;
  },
};
const BENCH = {
  library: () => group(box(1.7, 0.12, 0.8, '#a9784f', 0, 0.86, 0), box(0.12, 0.85, 0.7, '#8c6040', -0.7, 0.42, 0), box(0.12, 0.85, 0.7, '#8c6040', 0.7, 0.42, 0), box(0.5, 0.06, 0.4, '#fff', 0, 0.95, 0), box(0.35, 0.2, 0.3, '#e4577b', 0.55, 1.02, 0)),
  gazebo: () => group(cyl(0.4, 0.5, 0.45, '#c9c2b4', 0, 0.22, 0, 7)),
  workshop: () => group(box(1.8, 0.16, 0.85, '#c99660', 0, 0.84, 0), box(0.16, 0.8, 0.7, '#a9784f', -0.7, 0.4, 0), box(0.16, 0.8, 0.7, '#a9784f', 0.7, 0.4, 0), box(0.7, 0.14, 0.4, '#ffd9a0', 0, 0.98, 0)),
  engine: () => { const s = box(1.5, 0.12, 0.7, '#e9eef5', 0, 1, 0); s.rotation.x = 0.3; return group(box(1.5, 0.95, 0.5, '#4b6384', 0, 0.47, 0), s, mesh(new THREE.SphereGeometry(0.1, 8, 6), '#e0603f', -0.4, 1.12, 0.05), mesh(new THREE.SphereGeometry(0.1, 8, 6), '#39d0a0', 0, 1.12, 0.05), mesh(new THREE.SphereGeometry(0.1, 8, 6), '#f5b82e', 0.4, 1.12, 0.05)); },
  desk: () => group(box(2, 0.95, 0.6, '#2f7f86', 0, 0.47, 0), box(2.2, 0.12, 0.8, '#fff6e6', 0, 1, 0), mesh(new THREE.SphereGeometry(0.14, 10, 6, 0, 7, 0, 1.6), '#f5b82e', 0.6, 1.06, 0)),
};

// The pool chair, and the parts of a character that touch it. Both are drawn from these numbers, and so is the resting pose.
const CHAIR = { w: 0.95, seat: { y: 0.36, z: 0.2, h: 0.14, d: 1.7 }, back: { y: 0.66, z: -0.98, h: 0.12, d: 0.95, tilt: 0.85 } };
const SIZE = 1.22, TORSO = { r: 0.33, len: 0.42, y: 0.95, flat: 0.8 }, LEG = { y: 0.5, r: 0.12 }, SHOE = { r: 0.14, y: -0.42, z: 0.06, h: 0.7, l: 1.4 };
const SIT = 1.8; // how fast someone sits down and stands up, over the last step beside the chair

/** Lying back in the chair: the back against the backrest, the hips down on the seat, then the legs lowered until the heels touch. */
const REST = (() => {
  const { seat, back } = CHAIR, bx = back.tilt - Math.PI / 2, c = Math.cos(bx), s = Math.sin(bx), top = seat.y + seat.h / 2;
  // The rounded lower end of the torso: its middle is this high over the seat and this far in front of the backrest.
  const low = TORSO.y - TORSO.len / 2, up = Math.hypot(TORSO.r * c, TORSO.r * TORSO.flat * s) * SIZE, off = TORSO.r * TORSO.flat * SIZE + back.h / 2;
  const hipY = top + up, hipZ = back.z + (off - (hipY - back.y) * Math.cos(back.tilt)) / Math.sin(back.tilt);
  const y = hipY / SIZE - low * c, z = hipZ / SIZE - low * s, legUp = y + LEG.y * c - top / SIZE;
  const heel = (a) => legUp + SHOE.y * Math.cos(a) - SHOE.z * Math.sin(a) - Math.hypot(SHOE.r * SHOE.h * Math.cos(a), SHOE.r * SHOE.l * Math.sin(a)); // height of the heel over the seat
  let flat = -1.2, high = -2; for (let i = 0; i < 30; i++) { const a = (flat + high) / 2; if (heel(a) > 0) high = a; else flat = a; }
  return { y, z, bx, lL: flat - bx, lR: flat - bx, aL: -2.7, aR: -2.7, aLz: 0.5, aRz: -0.5, hx: 0.12, hy: 0 };
})();

export function character(a) {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const shirt = a.color, skin = a.skin, soft = { flatShading: false };
  const torso = mesh(new THREE.CapsuleGeometry(TORSO.r, TORSO.len, 5, 14), shirt, 0, TORSO.y, 0, soft); torso.scale.z = TORSO.flat;
  const head = new THREE.Group(); head.position.y = 1.68;
  head.add(mesh(new THREE.SphereGeometry(0.38, 20, 16), skin, 0, 0, 0, soft));
  const hair = mesh(new THREE.SphereGeometry(0.405, 20, 12, 0, 7, 0, 1.55), a.hair, 0, 0.03, -0.035, soft); hair.rotation.x = -0.28; head.add(hair);
  const eyes = new THREE.Group(); for (const x of [-0.13, 0.13]) eyes.add(mesh(new THREE.SphereGeometry(0.05, 8, 8), '#1d1a1a', x, 0.02, 0.35, soft)); head.add(eyes);
  const smile = mesh(new THREE.TorusGeometry(0.09, 0.018, 6, 10, Math.PI), '#7c2f2a', 0, -0.1, 0.345, soft); smile.rotation.z = Math.PI; head.add(smile);
  if (a.hat === 'hardhat') head.add(mesh(new THREE.SphereGeometry(0.44, 18, 10, 0, 7, 0, 1.45), '#ffd34d', 0, 0.09, 0, soft), cyl(0.52, 0.52, 0.05, '#ffd34d', 0, 0.14, 0.05, 18));
  if (a.hat === 'beret') { const b = mesh(new THREE.SphereGeometry(0.44, 18, 10), '#d63f5e', 0.08, 0.32, -0.03, soft); b.scale.y = 0.36; b.rotation.z = -0.25; head.add(b, cyl(0.025, 0.025, 0.14, '#d63f5e', 0.12, 0.5, -0.03, 6)); }
  if (a.hat === 'cap') { const brim = box(0.46, 0.04, 0.34, '#4b3aa8', 0, 0.17, 0.46); head.add(mesh(new THREE.SphereGeometry(0.43, 18, 10, 0, 7, 0, 1.45), '#5f4cc4', 0, 0.09, 0, soft), brim); }
  if (a.hat === 'crown') { head.add(cyl(0.34, 0.31, 0.16, '#ffc93c', 0, 0.36, 0, 16)); for (let i = 0; i < 7; i++) { const w = (i / 7) * Math.PI * 2; head.add(mesh(new THREE.ConeGeometry(0.08, 0.2, 5), '#ffc93c', Math.cos(w) * 0.3, 0.52, Math.sin(w) * 0.3)); } head.add(mesh(new THREE.SphereGeometry(0.05, 8, 6), '#e4577b', 0, 0.37, 0.33)); }
  if (a.hat === 'headset') { const band = mesh(new THREE.TorusGeometry(0.42, 0.045, 8, 20, Math.PI), '#26343c', 0, 0.02, 0, soft); head.add(band); for (const x of [-0.41, 0.41]) { const ear = cyl(0.14, 0.14, 0.1, '#26343c', x, 0, 0, 14); ear.rotation.z = Math.PI / 2; head.add(ear); } const mic = cyl(0.02, 0.02, 0.26, '#26343c', 0.32, -0.13, 0.2, 6); mic.rotation.x = 1.2; head.add(mic); }
  if (a.hat === 'explorer') head.add(cyl(0.64, 0.64, 0.05, '#e9d2a4', 0, 0.18, 0, 20), mesh(new THREE.SphereGeometry(0.4, 18, 10, 0, 7, 0, 1.5), '#e9d2a4', 0, 0.18, 0, soft), cyl(0.405, 0.405, 0.08, '#2f7f86', 0, 0.24, 0, 20));
  const limb = (x, y, len, r, c, end) => { const p = new THREE.Group(); p.position.set(x, y, 0); p.add(mesh(new THREE.CapsuleGeometry(r, len, 4, 8), c, 0, -len / 2, 0, soft), end); return p; };
  const hand = () => mesh(new THREE.SphereGeometry(0.105, 10, 8), skin, 0, -0.5, 0, soft);
  const shoe = () => { const s = mesh(new THREE.SphereGeometry(SHOE.r, 10, 8), '#fff', 0, SHOE.y, SHOE.z, soft); s.scale.set(1, SHOE.h, SHOE.l); return s; };
  const armL = limb(-0.4, 1.24, 0.36, 0.09, shirt, hand()), armR = limb(0.4, 1.24, 0.36, 0.09, shirt, hand());
  const legL = limb(-0.16, LEG.y, 0.3, LEG.r, '#2d4356', shoe()), legR = limb(0.16, LEG.y, 0.3, LEG.r, '#2d4356', shoe());
  const hammer = group(cyl(0.035, 0.035, 0.5, '#a9784f', 0, 0, 0, 6), box(0.32, 0.15, 0.15, '#8a97a5', 0, 0.26, 0)); hammer.position.set(0, -0.52, 0.18); hammer.rotation.x = Math.PI / 2; armR.add(hammer);
  const book = group(box(0.3, 0.03, 0.4, '#fff', -0.15, 0, 0), box(0.3, 0.03, 0.4, '#fff', 0.15, 0, 0), box(0.64, 0.02, 0.44, '#5b6fc0', 0, -0.03, 0)); book.position.set(0, 1.12, 0.52); book.rotation.x = 0.55;
  for (const o of [smile, ...eyes.children]) o.castShadow = false; // too small to see, and there can be 24 of us
  body.add(torso, head, armL, armR, legL, legR, book);
  const hit = new THREE.Mesh(new THREE.CapsuleGeometry(0.75, 1.3, 4, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 1.1; hit.userData.agentId = a.id; root.add(hit);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.07; ring.visible = false; root.add(ring);
  return { root, body, head, eyes, armL, armR, legL, legR, hammer, book, hit, ring };
}

export class World {
  constructor(canvas, agents) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.NeutralToneMapping; this.renderer.toneMappingExposure = 0.92;
    const s = (this.scene = new THREE.Scene());
    s.background = new THREE.Color('#a9e0e6'); s.fog = new THREE.Fog('#a9e0e6', 62, 125);
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.5, 220);
    this.home = { pos: new THREE.Vector3(0, 27, 41), target: new THREE.Vector3(0, 0, -2.6) };
    this.camera.position.copy(this.home.pos);
    const c = (this.controls = new OrbitControls(this.camera, canvas));
    c.target.copy(this.home.target); c.enableDamping = true; c.maxPolarAngle = 1.36; c.minDistance = 9; c.maxDistance = 62; c.maxTargetRadius = 18; c.update();
    c.addEventListener('start', () => { this.follow = null; this.returning = false; });

    s.add(new THREE.HemisphereLight('#eafcff', '#e8c98f', 1.45));
    const sun = new THREE.DirectionalLight('#fff0d0', 2.7); sun.position.set(-20, 34, 20); sun.castShadow = true;
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, far: 90 }); sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; s.add(sun);

    this.anim = []; this._island(); this.time = 0;
    this.people = new Map();
    agents.forEach((a) => this.add(a));
    this.delivery = new Delivery(this); this.keeper = new QueueKeeper(this);
    this.ray = new THREE.Raycaster();
    this.resize();
  }

  /** Bring someone to the island, or redraw them where they stand when their look changes. */
  add(a) {
    const old = this.people.get(a.id), m = character(a);
    m.root.scale.setScalar(SIZE);
    let p = old; const fixed = a.lead ? 'duck' : a.keeper ? 'corner' : null;
    if (old) { m.root.position.copy(old.m.root.position); m.root.rotation.copy(old.m.root.rotation); m.ring.visible = old.m.ring.visible; this._drop(old); }
    else {
      const used = new Set([...this.people.values()].map((x) => x.seat));
      const seat = fixed ? -1 : Math.max(0, SEATS.findIndex((_, i) => !used.has(i))), sit = SEATS[seat] || { a: 0, r: 0, turn: 0 };
      this.count = (this.count || 0) + 1;
      p = { id: a.id, fixed, i: this.count, seat, sit, chairAt: polar(sit.a, sit.r), slot: 0, place: 'pool', target: 'pool', path: [], visited: [], dwell: 0, phase: this.count * 1.7, blink: 1 + this.count };
      m.root.position.copy(polar(sit.a, sit.r)); m.root.rotation.y = faceCentre(sit.a) + sit.turn;
      this.people.set(a.id, p);
    }
    this._unload(p); p.m = m; p.look = a.color + a.hat; p.chair = fixed === 'corner' ? this._office(a.color) : fixed ? [] : this._lounger(p.sit, a.color);
    if (fixed === 'corner') { m.root.position.copy(CORNER); m.root.rotation.y = CORNER_FACE; }
    this.scene.add(m.root);
  }
  remove(id) { const p = this.people.get(id); if (!p) return; this._drop(p); this.people.delete(id); if (this.follow === id) this.overview(); }
  _drop(p) {
    if (p.fixed === 'corner') this.drones = [];
    for (const o of [p.m.root, ...p.chair]) { this.scene.remove(o); o.traverse((n) => n.geometry?.dispose()); }
    p.m.hit.material.dispose(); p.m.ring.material.dispose();
  }

  /** Seat each department together on its own mat. `teams`: [{ id, color, agents: [ids] }]. Cheap to call when nothing changed. */
  seat(teams) {
    const list = teams.map((t) => ({ ...t, agents: t.agents.filter((id) => this.people.has(id) && !this.people.get(id).fixed) })), key = JSON.stringify(list); if (key === this.seated) return; this.seated = key;
    for (const m of this.mats || []) { this.scene.remove(m); m.geometry.dispose(); } this.mats = []; this.areas = [];
    const plan = seatPlan(list.map((t) => t.agents.length), list.map((t) => this.sides?.[t.id])); this.sides = Object.fromEntries(plan.map((g) => [list[g.team].id, g.row])); this._standBack(plan.some((g) => g.row === 'lawn'));
    for (const g of plan) {
      const team = list[g.team], R = ROWS[g.row], a = deg(R.d[g.from]), b = deg(R.d[g.from + g.size - 1]), edge = deg(R.half) - 0.22 / R.r, lo = Math.min(a, b) - edge, len = Math.abs(b - a) + edge * 2;
      const arc = (r1, r2, color, y) => { const m = mesh(new THREE.RingGeometry(r1, r2, Math.ceil(len * 12) + 2, 1, -lo - len, len), color, 0, y, 0); m.rotation.x = -Math.PI / 2; m.castShadow = false; this.scene.add(m); this.mats.push(m); };
      arc(R.from, R.to, `#${new THREE.Color(team.color).lerp(new THREE.Color('#ffffff'), 0.35).getHexString()}`, 0.045); arc(R.to - 0.32, R.to, team.color, 0.055); arc(R.from, R.from + 0.18, team.color, 0.055);
      const mid = lo + len / 2, front = Math.sin(mid) > 0.3;
      this.areas.push({ id: team.id, mid, row: g.row, size: g.size, at: polar(mid, g.row === 'lawn' ? R.to + 0.5 : front ? R.to + 0.35 : R.from - 0.4, 0.1) });
      for (let i = 0; i < g.size; i++) this._give(this.people.get(team.agents[g.first + i]), chairNo(g.row, g.from + i));
    }
  }
  /** With people on the front lawn the camera stands further back, so the cards at the bottom do not cover them. */
  _standBack(lawn) {
    if (!this.home || this.wide === lawn) return; this.wide = lawn;
    this.home.pos.set(0, lawn ? 32 : 27, lawn ? 48 : 41); this.home.target.set(0, 0, lawn ? 0.8 : -2.6); if (!this.follow && !this.view) this.returning = true; this.resize();
  }
  /** Another chair for someone. Whoever is resting or walking home is simply there; whoever is at work goes to it later. */
  _give(p, seat) {
    if (p.seat === seat) return;
    p.seat = seat; p.sit = SEATS[seat]; p.chairAt = polar(p.sit.a, p.sit.r);
    for (const o of p.chair) { this.scene.remove(o); o.traverse((n) => n.geometry?.dispose()); } p.chair = this._lounger(p.sit, p.look.slice(0, 7));
    const home = p.path.length ? p.heading === 'pool' : p.place === 'pool';
    if (home) { p.path = []; p.visited = []; p.place = p.heading = 'pool'; p.m.root.position.copy(p.chairAt); p.posed = null; }
    else if (p.path[0]?.k === 'out' && p.place === 'pool') { p.path = p.path.filter((w) => w.k !== 'out'); p.m.root.position.copy(polar(p.sit.a, RING)); }
  }
  /** Fly to a department's place. */
  visit(id) {
    const g = this.areas?.filter((x) => x.id === id).sort((a, b) => b.size - a.size)[0]; if (!g) return false; this.follow = null;
    const lawn = g.row === 'lawn', far = Math.min(!lawn && Math.sin(g.mid) > 0.3 ? 14 : 30, (lawn ? 10 : 11) + g.size * (lawn ? 1.1 : 1.7)), target = polar(g.mid, ROWS[g.row].r, 0.8), out = lawn ? new THREE.Vector3(Math.cos(g.mid), 0, Math.sin(g.mid)) : new THREE.Vector3(-Math.cos(g.mid), 0, -Math.sin(g.mid) + 0.5);
    this.view = { target, pos: target.clone().add(out.normalize().multiplyScalar(far).setY(far * 0.62)) }; this.returning = true; return true;
  }

  _island() {
    const s = this.scene;
    const sea = new THREE.Mesh(new THREE.CircleGeometry(170, 48), new THREE.MeshStandardMaterial({ color: '#35b3c1', roughness: 0.35 })); sea.rotation.x = -Math.PI / 2; sea.position.y = -0.95; s.add(sea);
    const blob = (r, y, h, c, wob) => {
      const g = new THREE.CylinderGeometry(r, r + 1.6, h, 56, 1), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 + wob * (Math.sin(a * 3 + 1) + 0.6 * Math.sin(a * 5)); p.setX(i, x * k); p.setZ(i, z * k); }
      g.computeVertexNormals(); const m = mesh(g, c, 0, y - h / 2, 0); m.castShadow = false; s.add(m); return m;
    };
    blob(30, -0.82, 0.1, '#7fd6d6', 0.035); blob(27.6, -0.25, 1, '#f6e2b3', 0.03); blob(24.4, 0, 0.6, '#7cc465', 0.022);
    const flat = (geo, c, y) => { const m = mesh(geo, c, 0, y, 0); m.rotation.x = -Math.PI / 2; m.castShadow = false; s.add(m); return m; };
    flat(new THREE.CircleGeometry(10, 56), '#f8ecd2', 0.02); flat(new THREE.RingGeometry(RING - 0.95, RING + 0.95, 64), '#f0d59c', 0.03);
    flat(new THREE.CircleGeometry(6.1, 48), '#fffaf0', 0.05);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(5.5, 48), new THREE.MeshStandardMaterial({ color: '#2fc4d6', roughness: 0.15, metalness: 0.1 })); pool.rotation.x = -Math.PI / 2; pool.position.y = 0.08; pool.receiveShadow = true; s.add(pool);
    const ripples = [0, 1, 2].map((i) => { const r = new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 40), new THREE.MeshBasicMaterial({ color: '#fff', transparent: true })); r.rotation.x = -Math.PI / 2; r.position.set(1, 0.1, -0.6); s.add(r); return r; });
    const duck = group(mesh(new THREE.TorusGeometry(0.62, 0.26, 10, 18), '#ffd34d', 0, 0, 0, { flatShading: false }), mesh(new THREE.SphereGeometry(0.3, 12, 10), '#ffd34d', 0.66, 0, 0.55, { flatShading: false }), mesh(new THREE.ConeGeometry(0.1, 0.24, 6), '#ff7a59', 0.98, 0, 0.55)); duck.rotation.x = -Math.PI / 2; const duckG = group(duck); duckG.position.y = 0.25; s.add(duckG);
    this.anim.push((t) => { ripples.forEach((r, i) => { const k = (t * 0.22 + i / 3) % 1; r.scale.setScalar(0.4 + k * 3.6); r.material.opacity = (1 - k) * 0.55; }); 
      // With a rider the duck grows, stays nearer the middle and keeps its beak toward the camera.
      const rider = [...this.people.values()].find((p) => p.fixed === 'duck'), r = rider ? 1.9 : 3, face = Math.sin(t * 0.21) * 0.45;
      duckG.scale.setScalar(rider ? 2.1 : 1); duckG.position.set(Math.cos(t * 0.13) * r, (rider ? 0.42 : 0.25) + Math.sin(t * 1.6) * (rider ? 0.07 : 0.04), Math.sin(t * 0.13) * r);
      duckG.rotation.y = rider ? face - Math.PI / 2 : -t * 0.13; duckG.rotation.z = Math.sin(t * 1.3) * 0.04;
      if (rider) { rider.m.root.position.copy(duckG.position); rider.m.root.rotation.y = face; } });

    this.signs = []; const buildings = {};
    for (const [id, p] of Object.entries(PLACES)) {
      const b = BUILD[id](); b.position.copy(spot(p.angle, 21)); b.rotation.y = faceCentre(p.angle); s.add(b);
      const path = box(8, 0.05, SIDE * 2 + 1.1, '#f0d59c', 0, 0.01, 0); path.position.copy(spot(p.angle, 15.9, 0)).setY(0.015); path.rotation.y = -p.angle; path.castShadow = false; s.add(path);
      for (const t of SLOTS) { const k = BENCH[id](); k.position.copy(spot(p.angle, id === 'gazebo' ? DESK_R + 0.95 : DESK_R - 1, t)); k.rotation.y = faceCentre(p.angle); s.add(k); }
      buildings[id] = b;
      this.signs.push({ id, title: p.title, at: spot(p.angle, 21).setY({ desk: 5.7, gazebo: 5.3, engine: 5.9 }[id] || 5.2) });
    }
    this.effects = new PlaceEffects(this, buildings);
    // Greenery stays clear of buildings and paths.
    const used = Object.values(PLACES).map((p) => p.angle);
    const clear = (a, gap) => used.every((u) => Math.abs(Math.atan2(Math.sin(a - u), Math.cos(a - u))) > gap);
    const palms = [];
    for (let i = 0; i < 34; i++) { const a = deg(i * 10.6 + rnd() * 4), r = i % 3 ? 22.8 + rnd() * 2.6 : 15.5 + rnd() * 3; if (!clear(a, r > 22 ? 0.23 : 0.36)) continue; if (Math.sin(a) > 0.2 && r < 22) continue; if (Math.sin(a) > 0.55 && (r < 22 || Math.abs(Math.cos(a)) < 0.75)) continue; const p = palm(3.4 + rnd() * 1.9); p.position.copy(polar(a, r)); if (p.position.distanceTo(CORNER) < 6 || nearBins(p.position) || nearKeeper(p.position)) continue; s.add(p); palms.push(p); }
    this.anim.push((t) => palms.forEach((p, i) => { p.userData.top.rotation.z = Math.sin(t * 0.9 + i) * 0.05; }));
    for (let i = 0; i < 46; i++) { const a = rnd() * 6.283, r = 14 + rnd() * 9; if ((Math.sin(a) > 0.3 && r < 19) || polar(a, r).distanceTo(CORNER) < 4.6) continue; if (!clear(a, 0.3)) continue; const b = mesh(new THREE.IcosahedronGeometry(0.35 + rnd() * 0.4), ['#5fb866', '#4aa65a', '#74c776'][i % 3]); b.position.copy(polar(a, r, 0.2)); if (nearBins(b.position) || nearKeeper(b.position)) continue; s.add(b); if (i % 2) { const f = mesh(new THREE.IcosahedronGeometry(0.13), ['#ff7a9a', '#fff', '#ffd34d'][i % 3]); f.position.copy(polar(a + 0.02, r - 0.35, 0.65)); s.add(f); } }
    // Dock and boat at the front of the island.
    const da = deg(74), dock = new THREE.Group();
    for (let i = 0; i < 9; i++) dock.add(box(2, 0.12, 0.62, i % 2 ? '#c99660' : '#b98659', 0, 0, i * 0.7)); for (const x of [-0.95, 0.95]) for (const z of [0.4, 2.9, 5.4]) dock.add(cyl(0.11, 0.11, 1.8, '#8c6040', x, -0.4, z, 7));
    dock.position.copy(polar(da, 25.4, -0.12)); dock.rotation.y = Math.PI / 2 - da; s.add(dock);
    const hull = mesh(new THREE.CapsuleGeometry(0.75, 2, 4, 10), '#ff7a59'); hull.rotation.x = Math.PI / 2; hull.scale.set(1, 1, 0.55);
    const sail = mesh(new THREE.ConeGeometry(1.2, 3, 3), '#fff', 0, 2.4, 0); sail.scale.z = 0.08; sail.rotation.y = Math.PI / 2;
    const boat = group(hull, cyl(0.06, 0.06, 3.6, '#8c6040', 0, 1.9, 0, 6), sail); boat.position.copy(polar(deg(65), 31.5, -0.75)); s.add(boat);
    this.anim.push((t) => { boat.position.y = -0.7 + Math.sin(t * 1.1) * 0.1; boat.rotation.set(Math.sin(t * 0.8) * 0.04, 0.7, Math.sin(t * 1.1) * 0.06); });
    const clouds = [0, 1, 2, 3].map((i) => { const c = new THREE.Group(); for (let k = 0; k < 4; k++) { const m = mesh(new THREE.IcosahedronGeometry(1.4 + rnd() * 1.3, 1), '#ffffff', k * 1.9 - 3, rnd(), rnd() * 1.5); m.castShadow = false; c.add(m); } c.position.set(-40 + i * 26, 12 + i * 1.4, -48 - i * 4); s.add(c); return c; });
    this.anim.push((t) => clouds.forEach((c, i) => { c.position.x = ((i * 28 + t * 0.5) % 120) - 60; }));
  }

  _lounger({ a, r, turn }, colour) {
    const { w, seat: s, back: b } = CHAIR, back = box(w, b.h, b.d, colour, 0, b.y, b.z); back.rotation.x = b.tilt;
    const g = group(box(w, s.h, s.d, '#fff', 0, s.y, s.z), back, box(0.1, 0.35, 0.1, '#a9784f', -0.38, 0.17, 0.9), box(0.1, 0.35, 0.1, '#a9784f', 0.38, 0.17, 0.9), box(0.1, 0.35, 0.1, '#a9784f', -0.38, 0.17, -0.5), box(0.1, 0.35, 0.1, '#a9784f', 0.38, 0.17, -0.5));
    g.position.copy(polar(a, r)); g.rotation.y = faceCentre(a) + turn; this.scene.add(g);
    const u = group(cyl(0.05, 0.05, 2.6, '#fff', 0, 1.3, 0, 6)); for (let i = 0; i < 8; i++) { const m = mesh(new THREE.ConeGeometry(1.35, 0.6, 3, 1, false, i * Math.PI / 4, Math.PI / 4), i % 2 ? '#fff' : colour, 0, 2.7, 0, { side: THREE.DoubleSide }); u.add(m); }
    u.position.copy(spot(a, turn ? r - 0.6 : r + 0.6, 1.5)); this.scene.add(u);
    return [g, u];
  }

  /** For people who asked their computer for less motion. */
  setStill(on) { this.still = on; if (on) for (const p of this.people.values()) this._unload(p); this.effects.setStill(on); this.delivery.setStill(on); this.keeper.setStill(on); }

  // Paths: slot -> side of the bench -> ring road -> side of the next bench -> slot.
  _inPath(p, place) {
    if (place === 'pool') { const { a, r } = p.sit; return [polar(a, RING), spot(a, r > RING ? RING + 1 : RING - 1, -1), spot(a, r, -1), polar(a, r)].map((v) => ({ v, k: 'in' })); }
    if (place === 'bins') return [11.2, BINS_R + SLOTS[p.slot]].map((r) => ({ v: spot(PLACES.library.angle, r, BINS_T), k: 'in' }));
    const a = PLACES[place].angle, t = SLOTS[p.slot], side = -SIDE;
    return [{ v: spot(a, RING, side), k: 'in' }, { v: spot(a, DESK_R, side), k: 'in' }, { v: spot(a, DESK_R, t), k: 'in' }];
  }
  _ringTo(from, to) {
    const a = Math.atan2(from.z, from.x); let d = Math.atan2(to.z, to.x) - a; d = Math.atan2(Math.sin(d), Math.cos(d));
    const n = Math.max(1, Math.ceil(Math.abs(d) / 0.16)), out = [];
    for (let i = 0; i < n; i++) out.push({ v: polar(a + (d * i) / n, RING), k: 'ring' });
    return out;
  }

  /** Send someone to a place. Safe to call every update, also mid-walk. */
  go(id, place) { const f = this.people.get(id); if (f?.fixed) { f.mood = place; return; } const p = this.people.get(id); if (p && (place === 'pool' || place === 'bins' || PLACES[place])) p[p.load ? 'next' : 'target'] = place; }

  /** Take a small file to the workshop, and only then go on to wherever the work is by now. */
  carry(id, kind) {
    const p = this.people.get(id); if (!p || p.fixed || this.still) return; this._unload(p);
    p.load = ITEMS[kind](); p.load.position.set(0.74, 1.2, 0.34); /* at the side, so the body never hides it */ p.m.body.add(p.load); p.next = p.target; p.target = 'workshop'; p.dwell = 0;
  }
  _unload(p) { if (!p.load) return; p.load.removeFromParent(); p.load.traverse((o) => o.geometry?.dispose()); p.load = null; p.target = p.next; }

  _replan(p) {
    if (p.target === p.heading) return;
    if (!p.path.length && p.place === p.target) { p.heading = p.target; return; }
    let out;
    if (!p.path.length) out = this._inPath(p, p.place).reverse().slice(1).map((w) => ({ ...w, k: 'out' }));
    else if (p.path[0].k === 'out') out = p.path.filter((w) => w.k === 'out');
    else if (p.path[0].k === 'in') out = p.visited.slice().reverse().map((w) => ({ ...w, k: 'out' }));
    else out = [];
    // Take a bench spot nobody else is using or walking to.
    const taken = new Set([...this.people.values()].filter((q) => q !== p && !q.fixed && (q.heading || q.place) === p.target).map((q) => q.slot));
    p.slot = Math.max(0, SLOTS.findIndex((_, i) => !taken.has(i)));
    const start = out.length ? out[out.length - 1].v : p.m.root.position, into = this._inPath(p, p.target);
    p.path = [...out, ...this._ringTo(start, into[0].v), ...into]; p.visited = []; p.heading = p.target;
  }

  step(dt) {
    this.time += dt; const t = this.time;
    for (const f of this.anim) f(t);
    for (const p of this.people.values()) this._person(p, dt, t);
    this.effects.step(dt, t); this._fly(dt, t); this.delivery.step(dt, t); this.keeper.step(dt, t);
    if (this.follow) {
      const p = this.people.get(this.follow), k = 1 - Math.exp(-dt * 3.2);
      this.tmp ??= new THREE.Vector3(); const goal = this.tmp.copy(p.m.root.position).setY(1.2);
      this.controls.target.lerp(goal, k);
      this.camera.position.lerp(goal.clone().add(this._viewFrom(p)), k);
    } else if (this.returning) {
      const k = 1 - Math.exp(-dt * 3.2); const v = this.view || this.home; this.controls.target.lerp(v.target, k); this.camera.position.lerp(v.pos, k);
      if (this.camera.position.distanceTo(v.pos) < 0.2) this.returning = false;
    }
    this.controls.update();
  }

  /** Stand between the pool and the character so buildings never hide their face. */
  _viewFrom(p) {
    if (p.fixed) return new THREE.Vector3(p.fixed === 'corner' ? -1.5 : 0, 5.2, p.fixed === 'corner' ? 12 : 11);
    if (p.place === 'bins' && !p.path.length) return new THREE.Vector3(6.5, 5.2, 8.5);
    const a = p.path.length ? null : p.place === 'pool' ? p.sit.a : PLACES[p.place].angle;
    const v = a === null ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a) + 0.5).normalize();
    if (a !== null && p.place === 'pool' && p.sit.turn) v.set(Math.cos(a), 0, Math.sin(a)); // lawn chairs face the sea
    return v.multiplyScalar(11).setY(4.6);
  }

  /** The two who never leave their seat: the instructor on the duck and the log keeper in his corner. */
  _seated(p, dt, t) {
    const { m } = p, s = t + p.phase, mood = p.mood || 'pool', busy = mood !== 'pool';
    const q = { y: -0.12, aL: -0.5, aR: -0.5, aLz: -0.5, aRz: 0.5, l: -1.35, hx: 0, hy: Math.sin(s * 0.5) * 0.35 };
    if (p.fixed === 'corner') { q.y = 0.12; q.l = -1.45; q.aL = q.aR = -1.05; q.aLz = 0.22; q.aRz = -0.22; q.hx = 0.12; if (busy || this.drones?.some((d) => d.job)) { q.aL += Math.sin(s * 10) * 0.14; q.aR -= Math.sin(s * 10) * 0.14; } }
    else if (busy) { q.aR = -2.1 + Math.sin(s * 3.2) * 0.6; q.aL = -1.5 + Math.cos(s * 3.2) * 0.5; q.aRz = 0.35; q.aLz = -0.35; } // conducting
    if (mood === 'desk') { q.aR = -2.9; q.aRz = 0.35 + Math.sin(s * 9) * 0.4; }
    const k = Math.min(1, dt * 12), e = (o, key, v) => { o[key] += (v - o[key]) * k; };
    e(m.body.position, 'y', q.y); e(m.armL.rotation, 'x', q.aL); e(m.armR.rotation, 'x', q.aR); e(m.armL.rotation, 'z', q.aLz); e(m.armR.rotation, 'z', q.aRz);
    e(m.legL.rotation, 'x', q.l); e(m.legR.rotation, 'x', q.l); e(m.legL.rotation, 'z', p.fixed === 'duck' ? -0.45 : -0.08); e(m.legR.rotation, 'z', p.fixed === 'duck' ? 0.45 : 0.08); e(m.head.rotation, 'x', q.hx); e(m.head.rotation, 'y', q.hy);
    m.hammer.visible = m.book.visible = false;
    p.blink -= dt; if (p.blink < 0) p.blink = 3.4; m.eyes.scale.y = p.blink < 0.12 ? 0.1 : 1;
  }

  /** The log keeper's corner: armchair, desk with screens, shelves of logs and three drones. */
  _office(colour) {
    const dark = '#33454f', g = group(cyl(3.6, 3.8, 0.16, '#e9d2a4', 0, 0.08, 0.3, 28),
      box(1.5, 0.5, 1.2, colour, 0, 0.42, -0.05), box(1.5, 1.7, 0.3, colour, 0, 1.15, -0.75), box(0.26, 0.4, 1.2, dark, -0.82, 0.85, -0.05), box(0.26, 0.4, 1.2, dark, 0.82, 0.85, -0.05),
      box(2.6, 0.12, 0.7, '#f7f2e6', 0, 0.86, 1.55), box(0.12, 0.85, 0.6, dark, -1.15, 0.43, 1.55), box(0.12, 0.85, 0.6, dark, 1.15, 0.43, 1.55));
    // Low screens tilted at him, so his face stays in view.
    for (const x of [-0.8, 0.8]) { const scr = mesh(new THREE.BoxGeometry(0.75, 0.42, 0.06), '#12343b', x, 1.12, 1.7, { emissive: '#39d0a0', emissiveIntensity: 0.5 }); scr.rotation.set(0.35, x > 0 ? 0.35 : -0.35, 0); g.add(scr); }
    for (const y of [0.35, 1.05, 1.75]) { g.add(box(1.5, 0.08, 0.6, '#a9784f', -2.4, y, -1.3)); for (let i = 0; i < 4; i++) g.add(box(0.26, 0.42, 0.4, ['#ff7a59', '#f5b82e', '#5fa8e0', '#fff'][(i + Math.round(y)) % 4], -2.9 + i * 0.34, y + 0.26, -1.3)); }
    g.add(cyl(0.05, 0.07, 3.4, dark, 2.4, 1.7, -1.3, 6)); const dish = mesh(new THREE.SphereGeometry(0.6, 14, 8, 0, 7, 0, 1.1), '#fff', 2.4, 3.5, -1.3, { side: THREE.DoubleSide }); dish.rotation.x = 2.4; g.add(dish);
    g.position.copy(CORNER); g.rotation.y = CORNER_FACE; this.scene.add(g);
    this.drones = [0, 1, 2].map((i) => {
      const rotors = [], d = group(mesh(new THREE.SphereGeometry(0.3, 14, 10), '#f4f7f8', 0, 0, 0, { flatShading: false }), mesh(new THREE.SphereGeometry(0.11, 10, 8), '#12343b', 0, -0.02, 0.25, { emissive: '#39d0ff', emissiveIntensity: 1 }));
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const arm = box(0.42, 0.05, 0.07, dark, x * 0.26, 0.04, z * 0.26); arm.rotation.y = -x * z * Math.PI / 4; const r = box(0.5, 0.02, 0.06, colour, x * 0.42, 0.12, z * 0.42); rotors.push(r); d.add(arm, r); }
      const paper = mesh(new THREE.BoxGeometry(0.42, 0.52, 0.05), '#fffbe8', 0, -0.52, 0, { emissive: '#ffd34d', emissiveIntensity: 0.55 }); paper.visible = false; d.add(paper);
      const pad = CORNER.clone().add(new THREE.Vector3([-2.7, 2.9, 1.9][i], [2.6, 2.3, 3.4][i], [0.9, 0.6, -0.6][i])); d.position.copy(pad); d.scale.setScalar(1.25); this.scene.add(d);
      return { d, rotors, paper, pad, job: null, i };
    });
    return [g, ...this.drones.map((x) => x.d)];
  }

  /** Send a drone to someone and back with their log. */
  fetch(id) { if (!this.drones?.length || !this.people.has(id)) return; this.orders ??= []; if (this.orders.length < 8) this.orders.push(id); }

  _fly(dt, t) {
    const v = (this.v3 ??= new THREE.Vector3());
    for (const o of this.drones || []) {
      for (const r of o.rotors) r.rotation.y += dt * 38;
      if (!o.job && this.orders?.length) o.job = { id: this.orders.shift(), leg: 'out', wait: 0 };
      const j = o.job, who = j && this.people.get(j.id);
      if (j?.leg === 'out' && !who) j.leg = 'back';
      v.copy(o.pad).y += Math.sin(t * 2 + o.i * 2) * 0.12;
      if (j?.leg === 'out') v.copy(who.m.root.position).add(new THREE.Vector3(0.9, 3.1, 0.5));
      const flat = Math.hypot(v.x - o.d.position.x, v.z - o.d.position.z), far = o.d.position.distanceTo(v);
      if (flat > 3) v.y = Math.max(v.y, 6.4 + o.i * 0.5); // cruise above roofs and umbrellas
      const step = Math.min(1, (dt * (j ? 10 : 3)) / Math.max(0.001, o.d.position.distanceTo(v)));
      if (flat > 0.3) { let turn = Math.atan2(v.x - o.d.position.x, v.z - o.d.position.z) - o.d.rotation.y; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); o.d.rotation.y += turn * Math.min(1, dt * 6); }
      o.d.position.lerp(v, step); o.d.rotation.x += ((flat > 1 ? 0.28 : 0) - o.d.rotation.x) * Math.min(1, dt * 5);
      if (j && far < 0.35) { j.wait += dt; if (j.wait > 0.7) { if (j.leg === 'out') { j.leg = 'back'; j.wait = 0; o.paper.visible = true; } else { o.paper.visible = false; o.job = null; } } }
    }
  }

  _person(p, dt, t) {
    const { m } = p, pos = m.root.position;
    if (p.fixed) { this._seated(p, dt, t); return; }
    p.dwell -= dt;
    if (p.path.length || p.dwell <= 0) this._replan(p);
    let walking = p.path.length > 0, face = null; const toChair = () => Math.hypot(pos.x - p.chairAt.x, pos.z - p.chairAt.z);
    if (walking) {
      let left = p.path.length, move = dt * (!this.still && toChair() < 0.99 ? SIT : left > 14 ? 7.5 : 5.6);
      while (move > 0 && p.path.length) {
        const w = p.path[0], dx = w.v.x - pos.x, dz = w.v.z - pos.z, d = Math.hypot(dx, dz);
        if (d <= move) { pos.x = w.v.x; pos.z = w.v.z; move -= d; p.path.shift(); if (w.k === 'in') p.visited.push(w); }
        else { pos.x += (dx / d) * move; pos.z += (dz / d) * move; face = Math.atan2(dx, dz); move = 0; }
      }
      if (!p.path.length) { p.place = p.heading; p.visited = []; p.dwell = p.place === 'pool' ? 0 : 1.6; walking = false; }
    }
    const place = walking ? null : p.place; if (place === 'workshop') this._unload(p);
    if (!walking) face = place === 'pool' ? faceCentre(p.sit.a) + p.sit.turn : place === 'bins' ? BINS_FACE : faceCentre(PLACES[place].angle);
    // From standing beside the chair (0) to lying in it (1), by how far the last step is done.
    const u = this.still ? +(place === 'pool') : Math.max(0, 1 - toChair()), lie = u * u * (3 - 2 * u), snap = p.posed !== m || (this.still && lie !== p.lie); p.posed = m; p.lie = lie;
    if (lie) face = faceCentre(p.sit.a) + p.sit.turn;
    if (snap && face !== null) m.root.rotation.y = face;
    if (face !== null) { let d = face - m.root.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); m.root.rotation.y += d * Math.min(1, dt * 10); }

    // Pose targets, eased so every change of activity blends.
    const q = { y: 0, z: 0, bx: 0, aL: 0, aR: 0, aLz: -0.12, aRz: 0.12, lL: 0, lR: 0, hx: 0, hy: 0 }, s = t * 1 + p.phase;
    if (walking) { const w = Math.sin(s * 11); q.aL = w * 0.8; q.aR = -w * 0.8; q.lL = -w * 0.85; q.lR = w * 0.85; q.y = Math.abs(Math.cos(s * 11)) * 0.09; q.bx = 0.08; }
    else if (place === 'workshop') { const h = Math.sin(s * 7); q.aR = -1.35 - h * 0.65; q.aL = -0.95; q.bx = 0.12 + h * 0.04; q.hx = 0.22; }
    else if (place === 'library') { q.aL = -1.05; q.aR = -1.05; q.aLz = 0.28; q.aRz = -0.28; q.hx = 0.3; q.hy = Math.sin(s * 1.6) * 0.22; }
    else if (place === 'engine') { q.aL = -1.15 + Math.sin(s * 9) * 0.18; q.aR = -1.15 - Math.sin(s * 9) * 0.18; q.hx = 0.18; q.hy = Math.sin(s * 1.2) * 0.3; }
    else if (place === 'gazebo') { q.aR = -2.15; q.aRz = -0.42; q.aL = -0.7; q.aLz = 0.5; q.hx = -0.12; q.hy = Math.sin(s * 0.8) * 0.3; q.y = Math.sin(s * 2) * 0.015; }
    else if (place === 'desk') { q.aR = -2.9; q.aRz = 0.35 + Math.sin(s * 9) * 0.38; q.aL = -0.3; q.y = Math.abs(Math.sin(s * 4.5)) * 0.14; q.hy = Math.sin(s * 2) * 0.12; }
    else if (place === 'bins') { q.bx = 0.22; q.hx = 0.3; q.aR = -1.5 + Math.sin(s * 5) * 0.25; q.aL = -1.3 - Math.sin(s * 5) * 0.25; q.hy = Math.sin(s * 1.4) * 0.2; }
    if (p.load) { q.aL = q.aR = -1.2; q.aLz = 0.3; q.aRz = -0.3; }
    // In the chair only the head and arms move, so the hips and heels stay down. On the way in or out the legs go up first, over the edge.
    if (lie) { for (const key of Object.keys(REST)) q[key] += (REST[key] - q[key]) * (key === 'lL' || key === 'lR' ? Math.min(1, lie * 4) : lie); q.y += Math.sin(Math.PI * Math.sqrt(lie)) * 0.42; q.hx += Math.sin(s * 0.9) * 0.05 * lie; q.aL += Math.sin(s * 1.4) * 0.06 * lie; }
    const k = snap ? 1 : Math.min(1, dt * (lie ? 30 : 14)), e = (o, key, v) => { o[key] += (v - o[key]) * k; };
    e(m.body.position, 'y', q.y); e(m.body.position, 'z', q.z); e(m.body.rotation, 'x', q.bx);
    e(m.armL.rotation, 'x', q.aL); e(m.armR.rotation, 'x', q.aR); e(m.armL.rotation, 'z', q.aLz); e(m.armR.rotation, 'z', q.aRz);
    e(m.legL.rotation, 'x', q.lL); e(m.legR.rotation, 'x', q.lR); e(m.head.rotation, 'x', q.hx); e(m.head.rotation, 'y', q.hy);
    m.hammer.visible = place === 'workshop'; m.book.visible = place === 'library';
    p.blink -= dt; if (p.blink < 0) p.blink = 2.5 + (p.i + 1) * 0.9; m.eyes.scale.y = p.blink < 0.12 ? 0.1 : 1;
  }

  select(id, follow) { for (const p of this.people.values()) p.m.ring.visible = p.id === id; if (follow && id) { this.follow = id; this.returning = false; } }
  overview() { this.view = null; this.follow = null; this.returning = true; }
  whereIs(id) { return this.people.get(id)?.m.root.position; }
  /** What is under the pointer: { agent }, { bin } or { queue }, whichever is in front. */
  pick(x, y) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera);
    const who = this.ray.intersectObjects([...this.people.values()].map((p) => p.m.hit), false)[0], bin = this.delivery.pick(this.ray), queue = this.keeper.pick(this.ray);
    if (queue && !(who?.distance < queue.distance) && !(bin?.distance < queue.distance)) return { queue: true };
    return bin && !(who?.distance < bin.distance) ? { bin: bin.object.userData.binId } : { agent: who?.object.userData.agentId };
  }
  /** The whole island as it looks now, whatever the camera is doing. Returns a picture as a data address. */
  photo() {
    const c = this.camera, pos = c.position.clone(), turn = c.quaternion.clone();
    c.position.copy(this.home.pos); c.lookAt(this.home.target); c.updateMatrixWorld(); this.render();
    const png = this.renderer.domElement.toDataURL('image/png'); c.position.copy(pos); c.quaternion.copy(turn); c.updateMatrixWorld(); this.render(); return png;
  }
  /** Where a point over someone's head (or a sign) lands on screen. */
  project(v) { const r = this.renderer.domElement, q = v.clone().project(this.camera); return { x: ((q.x + 1) / 2) * r.clientWidth, y: ((1 - q.y) / 2) * r.clientHeight, on: q.z < 1 && Math.abs(q.x) < 1.05 && Math.abs(q.y) < 1.05 }; }
  headOf(id) { const p = this.people.get(id); if (p.fixed) return p.m.root.position.clone().setY(p.m.root.position.y + 3); return p.m.root.position.clone().setY(p.place === 'pool' && !p.path.length ? 2.4 : 3.2); }
  resize() { const c = this.renderer.domElement, w = c.parentElement.clientWidth, h = c.parentElement.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; /* wide enough for the whole island in any window */ this.camera.fov = Math.min(48, Math.max(this.wide ? 32 : 36, 2 * Math.atan((this.wide ? 0.45 : 0.52) * h / w) * 180 / Math.PI)); this.camera.updateProjectionMatrix(); }
  render() { this.renderer.render(this.scene, this.camera); }
}

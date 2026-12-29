// File bins beside the library, and the pigeons that carry finished files to them.
// Only pictures of the record: app.js decides what was made, this shows it arriving.
import * as THREE from 'three';
import { BINS } from '../main/file-kinds.js';
import { agentsAt } from '../main/presence.js';
import { mesh, box, cyl, group, spot, PLACES } from './world.js';

const T = -6, GAP = 1.44; // a row along the library's left wall, clear of its path
const binAt = (i) => spot(PLACES.library.angle, 12.7 + (BINS.length - 1 - i) * GAP, T);
const soft = { flatShading: false };

/** True where a plant would stand in the bins or hide them. */
export const nearBins = (v) => { for (let i = 0; i < BINS.length; i++) { const b = binAt(i); if (Math.hypot(v.x - b.x, v.z - b.z) < 2.2 || (Math.abs(v.x - b.x) < 1.6 && v.z > b.z && v.z - b.z < 6)) return true; } return false; };

function iconFace(bin) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#fffdf6'; g.beginPath(); g.roundRect(4, 4, 120, 120, 26); g.fill();
  g.translate(16, 16); g.scale(4, 4); g.lineWidth = 2; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#12343b'; g.stroke(new Path2D(bin.icon));
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), new THREE.MeshBasicMaterial({ map, transparent: true, toneMapped: false }));
}

export const ITEMS = {
  pictures: () => group(box(0.56, 0.48, 0.05, '#ffffff', 0, 0, 0), box(0.44, 0.34, 0.06, '#6cc3ea', 0, 0.02, 0.005), box(0.44, 0.12, 0.07, '#5fb866', 0, -0.09, 0.005)),
  videos: () => { const g = group(box(0.74, 0.42, 0.05, '#26343c', 0, 0, 0), box(0.42, 0.24, 0.06, '#b9a9ff', 0, 0, 0.005)); for (const x of [-0.3, 0.3]) for (const y of [-0.12, 0, 0.12]) g.add(box(0.07, 0.07, 0.06, '#ffffff', x, y, 0.005)); return g; },
  audio: () => { const g = group(box(0.07, 0.5, 0.07, '#12343b', -0.1, 0.05, 0), box(0.07, 0.5, 0.07, '#12343b', 0.24, 0.1, 0), box(0.41, 0.12, 0.07, '#12343b', 0.07, 0.32, 0)); for (const [x, y] of [[-0.19, -0.2], [0.15, -0.15]]) { const n = mesh(new THREE.SphereGeometry(0.13, 12, 8), '#f5b82e', x, y, 0, soft); n.scale.y = 0.75; g.add(n); } return g; },
  websites: () => group(box(0.7, 0.5, 0.05, '#ffffff', 0, 0, 0), box(0.7, 0.13, 0.06, '#4aa8e0', 0, 0.19, 0.005), box(0.3, 0.2, 0.06, '#ffd34d', -0.14, -0.05, 0.005), box(0.18, 0.2, 0.06, '#cfe4ea', 0.18, -0.05, 0.005)),
  documents: () => { const g = group(box(0.44, 0.58, 0.05, '#fffdf2', 0, 0, 0)); for (const y of [0.16, 0.05, -0.06, -0.17]) g.add(box(y < -0.1 ? 0.18 : 0.3, 0.035, 0.06, '#5b7f78', y < -0.1 ? -0.06 : 0, y, 0.005)); return g; },
  other: () => group(box(0.44, 0.4, 0.4, '#c99660', 0, 0, 0), box(0.1, 0.41, 0.41, '#f0d59c', 0, 0, 0)),
};

function pigeon(i) {
  const [body, wing, neck] = [['#9fb0bd', '#7f93a3', '#4d8f86'], ['#e9eef0', '#cdd7dc', '#b9a6c9'], ['#8794a8', '#66748a', '#7a5f9a']][i];
  const b = mesh(new THREE.SphereGeometry(0.34, 16, 12), body, 0, 0, 0, soft); b.scale.set(0.8, 0.78, 1.35);
  const tail = box(0.34, 0.05, 0.5, wing, 0, 0.03, -0.62); tail.rotation.x = 0.12;
  const beak = mesh(new THREE.ConeGeometry(0.055, 0.17, 6), '#f0a53c', 0, 0.27, 0.72); beak.rotation.x = Math.PI / 2;
  const g = group(b, tail, beak, mesh(new THREE.SphereGeometry(0.2, 14, 10), neck, 0, 0.15, 0.37, soft), mesh(new THREE.SphereGeometry(0.18, 14, 10), body, 0, 0.31, 0.49, soft));
  for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.035, 6, 6), '#1d1a1a', s * 0.14, 0.35, 0.58, soft), cyl(0.025, 0.025, 0.24, '#e4736a', s * 0.11, -0.33, -0.02, 5));
  const wings = [-1, 1].map((s) => {
    const tip = group(box(0.55, 0.04, 0.4, wing, s * 0.27, 0, -0.06)); tip.position.x = s * 0.52;
    const w = group(box(0.55, 0.06, 0.56, body, s * 0.27, 0, 0), tip); w.position.set(s * 0.16, 0.13, 0.02); g.add(w); return { w, tip, s };
  });
  const hold = new THREE.Group(); hold.position.y = -0.72; g.add(hold);
  g.traverse((o) => { o.raycast = () => {}; }); // never in the way of a click
  g.scale.setScalar(1.3); return { g, wings, hold };
}

export class Delivery {
  constructor(world) {
    this.world = world; this.queue = []; this.falling = []; this.still = false; this.onArrive = () => {};
    this.bins = BINS.map((b, i) => {
      const lid = group(box(1.3, 0.12, 1.14, b.color, 0, 0, 0.55), box(0.42, 0.09, 0.14, '#fffdf6', 0, 0.09, 0.95)); lid.position.set(0, 1.42, -0.55);
      const can = group(box(1.16, 1.28, 1, b.color, 0, 0.74, 0), box(1.24, 0.14, 1.08, '#fffdf6', 0, 0.12, 0)), face = iconFace(b); face.position.set(0, 0.8, 0.512); can.add(face, lid);
      // Their own copies of the colours, so one bin can light up alone.
      const own = new Map(); can.traverse((o) => { if (o.material && o !== face) { if (!own.has(o.material)) own.set(o.material, o.material.clone()); o.material = own.get(o.material); } });
      const hit = new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.9, 1.3), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.9; hit.userData.binId = b.id;
      const g = group(can, hit); g.position.copy(binAt(i)); g.rotation.y = 0.12; world.scene.add(g);
      return { id: b.id, g, can, lid, hit, mats: [...own.values()], at: g.position, open: 0, bump: 9, hot: false };
    });
    this.birds = [0, 1, 2].map((i) => {
      const p = pigeon(i), b = { ...p, i, job: null, turn: 0, flap: i * 2.1, goal: new THREE.Vector3() };
      this._roam(b, 0); p.g.position.copy(b.goal); world.scene.add(p.g); return b;
    });
  }

  /** Someone finished with files: one pigeon takes them all, even if it has to wait for a free one. */
  send(agentId, files) { this.queue.push({ agentId, files: files.slice() }); }
  hover(id) { for (const b of this.bins) if (b.hot !== (b.id === id)) { b.hot = !b.hot; for (const m of b.mats) { m.emissive.set(b.hot ? m.color : '#000000'); m.emissiveIntensity = 0.45; } } }
  bump(id) { this.bins.find((b) => b.id === id).bump = 0; }
  /** For people who asked their computer for less motion: birds sit on the library roof. */
  setStill(on) {
    this.still = on; if (!on) return;
    for (const j of [...this.birds.map((b) => b.job), ...this.queue]) if (j) for (const f of j.files) this.onArrive(f);
    for (const f of this.falling) { f.item.removeFromParent(); this._free(f.item); }
    this.queue = []; this.falling = [];
    for (const b of this.birds) { b.job = null; this._empty(b); }
  }

  /** Three slow loops of different sizes and speeds, so they never fly in step. */
  _roam(b, t) {
    const [x, y, z, rx, rz, w, k, h] = [[-3, 10.2, -7, 13, 6, 0.17, 1.9, 0], [6, 11.8, -11, 12, 5, -0.13, 2.3, 2.4], [-1, 9.2, -3, 17, 7, 0.105, 1.6, 4.4]][b.i], a = t * w + h;
    b.goal.set(x + Math.cos(a) * rx, y + Math.sin(a * k + h) * 1.1, z + Math.sin(a * 2 + h) * rz * 0.45 + Math.sin(a) * rz * 0.7);
  }

  _free(o) { o.traverse((n) => n.geometry?.dispose()); }
  _empty(b) { for (const c of [...b.hold.children]) { b.hold.remove(c); this._free(c); } }
  _load(b) {
    const kinds = [...new Set(b.job.files.map((f) => f.bin))].sort((p, q) => this._x(q) - this._x(p)); b.job.stops = kinds;
    kinds.forEach((k, i) => { const it = ITEMS[k](); it.userData.bin = k; it.scale.setScalar(kinds.length > 1 ? 0.85 : 1.05); it.position.set((i - (kinds.length - 1) / 2) * 0.42, i % 2 ? -0.18 : 0, i * 0.05); it.rotation.z = (i % 2 ? -1 : 1) * 0.1; b.hold.add(it); });
  }
  _x(id) { return this.bins.find((b) => b.id === id).at.x; }

  _drop(b) {
    const id = b.job.stops.shift(), bin = this.bins.find((x) => x.id === id), item = b.hold.children.find((c) => c.userData.bin === id), files = b.job.files.filter((f) => f.bin === id);
    b.job.files = b.job.files.filter((f) => f.bin !== id); this.world.scene.attach(item); this.falling.push({ item, bin, files, k: 0, from: item.position.clone(), size: item.scale.x });
  }

  step(dt, t) {
    const v = (this.v ??= new THREE.Vector3());
    while (this.queue.length && !this.still) { // the nearest free pigeon goes first
      const free = this.birds.filter((b) => !b.job); if (!free.length) break;
      const j = this.queue.shift(), at = this.world.whereIs(j.agentId) || this.bins[0].at;
      free.sort((a, b) => a.g.position.distanceTo(at) - b.g.position.distanceTo(at))[0].job = { ...j, leg: 'out', wait: 0, last: at.clone() };
    }
    for (const b of this.birds) this._bird(b, dt, t, v);
    for (const f of [...this.falling]) {
      f.k += dt / 0.42; f.bin.open = 1; const k = Math.min(1, f.k);
      f.item.position.lerpVectors(f.from, v.copy(f.bin.at).setY(0.9), k * k); f.item.rotation.y += dt * 5; f.item.scale.setScalar(f.size * (1 - 0.45 * k));
      if (k === 1) { this.world.scene.remove(f.item); this._free(f.item); this.falling.splice(this.falling.indexOf(f), 1); f.bin.bump = 0; for (const x of f.files) this.onArrive(x); }
    }
    // Someone looking for a file has the lid in front of them open.
    const looking = this.still ? [] : agentsAt(this.world.people.values(), 'bins').map((p) => { const at = p.m.root.position; return this.bins.reduce((a, b) => (at.distanceTo(b.at) < at.distanceTo(a.at) ? b : a)); });
    for (const b of this.bins) {
      const want = b.open; b.open = looking.includes(b) || this.birds.some((p) => p.job?.leg === 'in' && p.job.stops[0] === b.id && p.g.position.distanceTo(b.at) < 6) ? 1 : 0;
      b.lid.rotation.x += (-(Math.max(want, b.open) * 1.75 + (b.hot ? 0.28 : 0)) - b.lid.rotation.x) * Math.min(1, dt * 9);
      b.bump += dt; const q = this.still ? 0 : Math.exp(-b.bump * 5) * Math.sin(b.bump * 22) * 0.2; b.can.scale.set(1 + q, 1 - q, 1 + q);
    }
  }

  _bird(b, dt, t, v) {
    const pos = b.g.position, j = b.job;
    if (this.still) { v.copy(spot(PLACES.library.angle, 21, -1.4 + b.i * 1.3)).setY(4.25); pos.copy(v); b.g.rotation.set(0, 1.2 + b.i * 0.35, 0); for (const { w, tip, s } of b.wings) { w.rotation.z = -s * 1.35; tip.rotation.z = 0; } return; }
    if (j?.leg === 'out') { const at = this.world.whereIs(j.agentId); if (at) j.last.copy(at); v.copy(j.last); v.x -= 0.95; v.y += 3; v.z += 0.6; }
    else if (j) { v.copy(this.bins.find((x) => x.id === j.stops[0]).at); v.y = 3.5; }
    else { this._roam(b, t); v.copy(b.goal); }
    const far = pos.distanceTo(v), flat = Math.hypot(v.x - pos.x, v.z - pos.z);
    if (j && flat > 3.4) v.y = Math.max(v.y, 6.6 + b.i * 0.7); // above roofs and umbrellas, then down
    const dx = v.x - pos.x, dy = v.y - pos.y, dz = v.z - pos.z, d = Math.hypot(dx, dy, dz) || 1, want = j ? Math.min(11, 2.5 + d * 3) : Math.min(9, 1 + d * 1.6);
    b.speed = (b.speed ?? 2) + (want - (b.speed ?? 2)) * Math.min(1, dt * 4);
    const go = Math.min(d, b.speed * dt); pos.x += (dx / d) * go; pos.y += (dy / d) * go; pos.z += (dz / d) * go;
    let turn = 0; if (flat > 0.35) { turn = Math.atan2(dx, dz) - b.g.rotation.y; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); b.g.rotation.y += turn * Math.min(1, dt * 5); }
    b.g.rotation.z += (Math.max(-0.5, Math.min(0.5, -turn * 0.6)) - b.g.rotation.z) * Math.min(1, dt * 4);
    b.g.rotation.x += ((flat > 1 ? Math.max(-0.3, Math.min(0.3, -dy * 0.06)) : -0.25) - b.g.rotation.x) * Math.min(1, dt * 4);
    // Hard flapping when working or climbing, with short glides in the sky.
    const glide = !j && Math.sin(t * 0.7 + b.i * 2.3) > 0.45; b.flap += dt * (j ? 19 : 11 + b.i); b.amp = (b.amp ?? 1) + ((glide ? 0.1 : 1) - (b.amp ?? 1)) * Math.min(1, dt * 5);
    for (const { w, tip, s } of b.wings) { w.rotation.z = s * (0.18 + Math.sin(b.flap) * 0.75 * b.amp); tip.rotation.z = s * Math.sin(b.flap - 0.9) * 0.5 * b.amp; }
    b.hold.rotation.x = Math.sin(t * 5 + b.i) * 0.12;
    if (!j || far > 0.45) return;
    j.wait += dt; if (j.wait < 0.4) return; j.wait = 0;
    if (j.leg === 'out') { this._load(b); j.leg = 'in'; } else { this._drop(b); if (!j.stops.length) b.job = null; }
  }

  pick(ray) { return ray.intersectObjects(this.bins.map((b) => b.hit), false)[0]; }
}

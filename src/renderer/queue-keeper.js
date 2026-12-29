// The Queue keeper at his table on the front lawn. Only a picture of the queue: engine.js decides what waits and what starts.
// He is not an agent: he is not on the roster, uses no model and takes no seat.
import * as THREE from 'three';
import { box, character, cyl, group, mesh } from './world.js';

const AT = new THREE.Vector3(-14.4, 0, 13.6), FACE = 0.38, SLIPS = 10, FLIGHT = 1.4;
/** True where a plant would stand at his table or hide it. */
export const nearKeeper = (v) => Math.hypot(v.x - AT.x, v.z - AT.z) < 4.2 || (Math.abs(v.x - AT.x) < 2.6 && v.z > AT.z && v.z - AT.z < 8);

const slip = () => { const g = group(box(0.4, 0.03, 0.54, '#fffdf2', 0, 0, 0), box(0.26, 0.035, 0.05, '#5b7f78', 0, 0.002, -0.12), box(0.26, 0.035, 0.05, '#5b7f78', 0, 0.002, 0), box(0.16, 0.035, 0.05, '#2fa65a', -0.05, 0.002, 0.13)); g.traverse((o) => { o.raycast = () => {}; }); return g; };

export class QueueKeeper {
  constructor(world) {
    this.world = world; this.still = false; this.ids = []; this.flights = []; this.hot = false;
    const wood = '#a9784f', dark = '#8c6040', g = (this.g = group(
      box(3.3, 0.14, 1.6, wood, 0, 1, 0.55), ...[[-1.5, -0.1], [1.5, -0.1], [-1.5, 1.2], [1.5, 1.2]].map(([x, z]) => box(0.16, 0.95, 0.16, dark, x, 0.48, z)),
      box(2.7, 0.06, 1.36, '#2f7f86', 0, 1.1, 0.58), box(2.7, 0.16, 0.07, '#3b959c', 0, 1.17, -0.08), box(2.7, 0.16, 0.07, '#3b959c', 0, 1.17, 1.24), box(0.07, 0.16, 1.36, '#3b959c', -1.33, 1.17, 0.58), box(0.07, 0.16, 1.36, '#3b959c', 1.33, 1.17, 0.58)));
    g.position.copy(AT); g.rotation.y = FACE;

    // The sign: a board on a post, with the number painted on.
    const c = document.createElement('canvas'); c.width = 128; c.height = 96; this.ink = c.getContext('2d');
    this.paint = new THREE.CanvasTexture(c); this.paint.colorSpace = THREE.SRGBColorSpace; this.paint.anisotropy = 8;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.9), new THREE.MeshBasicMaterial({ map: this.paint, toneMapped: false })); face.position.set(2.35, 1.75, 0.67);
    g.add(cyl(0.07, 0.09, 1.5, dark, 2.35, 0.75, 0.5, 7), box(1.36, 1.06, 0.12, wood, 2.35, 1.75, 0.6), face);

    const m = (this.m = character({ id: '', color: '#e9eef0', skin: '#d9a27c', hair: '#4a3a2a', hat: 'none' })); m.hammer.visible = m.book.visible = false; m.root.remove(m.hit, m.ring);
    const visor = { flatShading: false, transparent: true, opacity: 0.88 };
    const brim = mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 24, 1, false, -Math.PI / 2, Math.PI), '#2fb35f', 0, 0.22, 0.14, visor); brim.rotation.x = -0.22; m.head.add(cyl(0.42, 0.425, 0.13, '#1f8a47', 0, 0.2, 0, 22), brim);
    m.body.add(box(0.42, 0.5, 0.06, '#2f7f86', 0, 0.95, 0.26)); // waistcoat
    m.root.scale.setScalar(1.22); m.root.position.set(0, 0.02, -0.95); /* shoes on the grass */ m.armL.rotation.set(-1.05, 0, 0.16); m.armR.rotation.set(-1.05, 0, -0.16); g.add(m.root);

    this.slips = Array.from({ length: SLIPS }, (_, i) => { const s = slip(); s.position.set(-1.02 + (i % 5) * 0.51, 1.15, 0.27 + Math.floor(i / 5) * 0.62); s.rotation.y = ((i * 7) % 5 - 2) * 0.05; s.visible = false; g.add(s); return s; });
    this.hit = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.6, 3.4), new THREE.MeshBasicMaterial({ visible: false })); this.hit.position.set(0.5, 1.7, 0.1); g.add(this.hit);
    world.scene.add(g); g.updateMatrixWorld(true); this.top = AT.clone().setY(3.75); this._sign(0);
  }

  _sign(n) {
    const x = this.ink; x.fillStyle = n ? '#ffd34d' : '#fff8e6'; x.fillRect(0, 0, 128, 96);
    x.fillStyle = '#12343b'; x.font = '600 74px Fredoka, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(n > 99 ? '99+' : String(n), 64, 52, 116); this.paint.needsUpdate = true;
  }

  /** `ids` are the tasks on the table, next one first. `started` tells which agent a task went to, or nothing if it was cancelled. */
  show(ids, started) {
    if (ids.join() === this.ids.join()) return;
    this.ids.forEach((id, i) => { const to = !ids.includes(id) && started(id); if (to && !this.still) this._send(Math.min(i, SLIPS - 1), to); });
    if (ids.length !== this.ids.length) this._sign(ids.length);
    this.ids = ids; this.slips.forEach((s, i) => { s.visible = i < ids.length; });
  }
  _send(i, to) {
    const s = slip(); this.slips[i].getWorldPosition(s.position); s.rotation.y = FACE; this.world.scene.add(s);
    this.flights.push({ s, to, k: 0, from: s.position.clone(), goal: s.position.clone() });
  }
  _land(f) { this.world.scene.remove(f.s); f.s.traverse((o) => o.geometry?.dispose()); }

  setStill(on) { this.still = on; if (on) { this.flights.forEach((f) => this._land(f)); this.flights = []; this.m.head.rotation.set(0.12, 0, 0); this.m.armR.rotation.x = -1.05; } }

  step(dt, t) {
    if (this.still) return;
    this.m.head.rotation.set(0.14 + Math.sin(t * 0.9) * 0.08, Math.sin(t * 0.45) * 0.3, 0);
    this.m.armR.rotation.x = -1.05 + (this.ids.length ? Math.sin(t * 5) * 0.09 : 0); // jotting things down
    this.m.eyes.scale.y = t % 3.7 < 0.12 ? 0.1 : 1;
    this.flights = this.flights.filter((f) => {
      f.k = Math.min(1, f.k + dt / FLIGHT); const at = this.world.whereIs(f.to); if (at) f.goal.copy(at).setY(at.y + 2);
      const e = f.k * f.k * (3 - 2 * f.k); f.s.position.lerpVectors(f.from, f.goal, e); f.s.position.y += Math.sin(e * Math.PI) * 4.5;
      f.s.rotation.set(0.9 * Math.sin(e * Math.PI), f.s.rotation.y + dt * 4, 0); f.s.scale.setScalar(1.5 - 0.7 * e);
      if (f.k === 1) this._land(f); return f.k < 1;
    });
  }

  pick(ray) { return ray.intersectObject(this.hit, false)[0]; }
}

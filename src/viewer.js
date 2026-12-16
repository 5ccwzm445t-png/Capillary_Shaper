// Capillary Shaper – three.js viewers (explanation stage and the result viewer)
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export const COLORS = {
  bg: 0x07111f, body: 0x3f86e0, bodyDark: 0x1d4f93, edge: 0x9cc7ff, cap: 0x8fc1ff,
  ghost: 0x6fa8ff, before: 0x4d9bff, after: 0xff4b5c, grid: 0x15304f,
};

export function geometryFrom(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.vertices, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
  g.setIndex(new THREE.BufferAttribute(m.triangles, 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}
export function linesFrom(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.lines, 3));
  return g;
}

// Model coordinates: X capillary, Y thickness (+Y sensor side), Z up.
const VIEWS = {
  front: { dir: [0, 1, 0], up: [0, 0, 1] },
  back: { dir: [0, -1, 0], up: [0, 0, 1] },
  top: { dir: [0, 0, 1], up: [0, 1, 0] },
  side: { dir: [1, 0, 0], up: [0, 0, 1] },
  iso: { dir: [-0.55, 0.72, 0.42], up: [0, 0, 1] },
};

export class Viewer {
  constructor(host, { preserve = false, grid = false } = {}) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: preserve, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(COLORS.bg, 1);
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.5, 5000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.addEventListener("change", () => this.request());
    const hemi = new THREE.HemisphereLight(0xdbe9ff, 0x0b1830, 1.25);
    hemi.position.set(0, 0, 1);
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(-80, 140, 160);
    const rim = new THREE.DirectionalLight(0x8fbaff, 0.7); rim.position.set(120, -90, 40);
    this.scene.add(hemi, key, rim);
    this.camera.add(new THREE.PointLight(0xffffff, 0.0));
    this.scene.add(this.camera);
    this.groups = {};
    this.xray = false;
    this.clipPlanes = [];
    this.radius = 60;
    this.animators = new Set();
    this._raf = null; this._dirty = true;
    this.loop = this.loop.bind(this);
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    this.resize();
    this.request();
  }
  resize() {
    const w = this.host.clientWidth || 300, h = this.host.clientHeight || 200;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + "px"; this.renderer.domElement.style.height = h + "px";
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.request();
  }
  request() { this._dirty = true; if (!this._raf) this._raf = requestAnimationFrame(this.loop); }
  loop(t) {
    this._raf = null;
    const moving = this.controls.update();
    let anim = false;
    for (const a of this.animators) anim = a(t) || anim;
    if (this._dirty || moving || anim) { this.renderer.render(this.scene, this.camera); this._dirty = false; }
    if (moving || anim) this._raf = requestAnimationFrame(this.loop);
  }
  clear(name) {
    const g = this.groups[name];
    if (!g) return;
    this.scene.remove(g);
    g.traverse((o) => { o.geometry?.dispose?.(); if (o.material) [].concat(o.material).forEach((m) => m.dispose()); });
    delete this.groups[name];
    this.request();
  }
  // add a solid: mesh + edges; style: {color, opacity, edges, edgeColor, clip, caps}
  add(name, m, style = {}) {
    this.clear(name);
    const g = new THREE.Group();
    const geo = geometryFrom(m);
    const op = style.opacity ?? 1, transparent = op < 1;
    const mat = new THREE.MeshStandardMaterial({
      color: style.color ?? COLORS.body, metalness: 0.05, roughness: 0.55, transparent, opacity: op,
      depthWrite: !transparent, side: THREE.FrontSide, clippingPlanes: style.clip ? this.clipPlanes : null,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.meshData = m; mesh.renderOrder = style.order ?? 0;
    g.add(mesh);
    if (style.caps !== false && !transparent) {
      // back faces seen through a section plane look like a solid cut face
      const back = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: style.capColor ?? COLORS.cap, side: THREE.BackSide, clippingPlanes: style.clip ? this.clipPlanes : null }));
      g.add(back);
    }
    if (style.edges !== false && m.lines && m.lines.length) {
      const lm = new THREE.LineBasicMaterial({ color: style.edgeColor ?? COLORS.edge, transparent: true, opacity: style.edgeOpacity ?? 0.55, clippingPlanes: style.clip ? this.clipPlanes : null, depthWrite: false });
      const ls = new THREE.LineSegments(linesFrom(m), lm); ls.renderOrder = (style.order ?? 0) + 1;
      g.add(ls);
    }
    g.userData.style = style;
    this.groups[name] = g;
    this.scene.add(g);
    if (this.xray && style.xray !== false) this.applyXray(g, true);
    this.request();
    return g;
  }
  // see-through mode: solids become glassy so internal channels show through the walls
  setXray(on) {
    this.xray = on;
    for (const g of Object.values(this.groups)) if (g.userData.style?.xray !== false) this.applyXray(g, on);
    this.request();
  }
  applyXray(g, on) {
    const st = g.userData.style || {};
    for (const o of g.children) {
      if (o.isMesh && o.material.side === THREE.BackSide) { o.visible = !on; continue; }
      if (o.isMesh) {
        const op = st.opacity ?? 1;
        o.material.transparent = on || op < 1; o.material.opacity = on ? 0.26 : op;
        o.material.depthWrite = !o.material.transparent; o.material.side = on ? THREE.DoubleSide : THREE.FrontSide;
        o.material.needsUpdate = true;
      } else if (o.isLineSegments) {
        o.material.opacity = on ? 0.9 : st.edgeOpacity ?? 0.55;
      }
    }
  }
  setClip(axis, value = 0, flip = false) {
    this.clipPlanes.length = 0;
    if (axis) {
      const n = { x: [-1, 0, 0], y: [0, -1, 0], z: [0, 0, -1] }[axis].map((v) => (flip ? -v : v));
      this.clipPlanes.push(new THREE.Plane(new THREE.Vector3(...n), flip ? -value : value));
    }
    this.request();
  }
  bounds(names) {
    const box = new THREE.Box3();
    for (const n of names || Object.keys(this.groups)) if (this.groups[n]) box.expandByObject(this.groups[n]);
    return box;
  }
  view(name = "iso", names, pad = 1.15) {
    const v = VIEWS[name] || VIEWS.iso;
    const box = this.bounds(names);
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    this.radius = r;
    const d = new THREE.Vector3(...v.dir).normalize();
    const up0 = new THREE.Vector3(...v.up);
    const right = new THREE.Vector3().crossVectors(up0, d).normalize(), up = new THREE.Vector3().crossVectors(d, right).normalize();
    let w = 0, h = 0, depth = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const q = new THREE.Vector3(x, y, z).sub(c);
      w = Math.max(w, Math.abs(q.dot(right))); h = Math.max(h, Math.abs(q.dot(up))); depth = Math.max(depth, Math.abs(q.dot(d)));
    }
    const tv = Math.tan((this.camera.fov * Math.PI) / 360);
    const dist = Math.max(h / tv, w / (tv * this.camera.aspect)) * pad + depth;
    this.camera.up.copy(up0);
    this.camera.position.copy(c).addScaledVector(d, dist);
    this.camera.near = dist / 50; this.camera.far = dist * 20; this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.update();
    this.request();
  }
  pick(ev, names) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(p, this.camera);
    const objs = [];
    for (const n of names) this.groups[n]?.children.forEach((o) => { if (o.isMesh && o.visible) objs.push(o); });
    const hits = rc.intersectObjects(objs, false).filter((h) => this.clipPlanes.every((pl) => pl.distanceToPoint(h.point) >= -1e-6));
    return hits[0] || null;
  }
  screenshot(bg) {
    const prev = this.renderer.getClearColor(new THREE.Color()).getHex();
    if (bg !== undefined) this.renderer.setClearColor(bg, 1);
    const scale = 2, w = this.host.clientWidth, h = this.host.clientHeight;
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(w, h, false);
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL("image/png");
    this.renderer.setClearColor(prev, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.resize();
    return url;
  }
}

// Fallback when WebGL is unavailable: the page keeps working (form, CAD engine, exports), only the 3D views show a note.
export function makeViewer(host, opts) {
  try { return new Viewer(host, opts); }
  catch (e) {
    const note = document.createElement("div");
    note.className = "nogl";
    note.textContent = "3D view unavailable: this browser could not start WebGL. Everything else works – parameters, checks, blueprint and all exports.";
    host.append(note);
    const box = new THREE.Box3();
    return {
      failed: true, groups: {}, animators: new Set(), radius: 60, clipPlanes: [],
      scene: { add() {}, remove() {} }, controls: { _moved: false }, renderer: { domElement: host },
      add() {}, clear() {}, view() {}, setXray() {}, setClip() {}, request() {}, bounds: () => box, pick: () => null, screenshot: () => null,
    };
  }
}

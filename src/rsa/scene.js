// scene.js -- the lab bench in 3D, in metres and at real size:
//   4 x Mac mini (M4 Pro, 127 x 127 x 50 mm) -- node-0 is the machine every MPI number was measured on,
//   an 8-port 10 GbE desktop switch on a shelf behind them (cluster topology),
//   a 1U GPU server (the Colab VM: Xeon host + NVIDIA Tesla T4, low-profile 168 x 69 mm card on a riser).
// Inside: the M4 Pro die (8 P-cores, 4 E-cores, GPU, Neural Engine, SLC), the TU104 die of the T4 (6 GPCs x 8 SMs,
// 40 enabled, 64 FP32 lanes per SM, 8 GDDR6 chips). update() colours every core / SM / lane / LED from the schedule.
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {CSS2DRenderer, CSS2DObject} from 'three/addons/renderers/CSS2DRenderer.js';
import {buildRoom, ROOM} from './room.js';
import {tr} from './lang.js';

const V3 = THREE.Vector3;
export const COL = {
  compute: new THREE.Color('#ff6a1a'),
  hit: new THREE.Color('#17c27a'),
  poll: new THREE.Color('#e3a008'),
  comm: new THREE.Color('#2f7bff'),
  copy: new THREE.Color('#2f7bff'),
  kernel: new THREE.Color('#ff6a1a'),
  wait: new THREE.Color('#8d96a6'),
  idle: new THREE.Color('#2a2f38'),
  off: new THREE.Color('#14161a'),
};

function rngf(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// a dark PCB with copper traces and vias
function pcbTex(seed, base = '#14261e', trace = '#2f5c45') {
  return canvasTex(1024, 1024, (g, w, h) => {
    const r = rngf(seed);
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = trace;
    g.lineCap = 'round';
    for (let i = 0; i < 420; i++) {
      g.lineWidth = 1 + r() * 3;
      let x = r() * w, y = r() * h;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 4; k++) {
        if (r() < 0.5) x += (r() - 0.5) * 260; else y += (r() - 0.5) * 260;
        g.lineTo(x, y);
        if (r() < 0.4) { x += 40 * (r() < 0.5 ? 1 : -1); y += 40 * (r() < 0.5 ? 1 : -1); g.lineTo(x, y); }
      }
      g.stroke();
    }
    g.fillStyle = '#b08a3c';
    for (let i = 0; i < 900; i++) { g.beginPath(); g.arc(r() * w, r() * h, 1.6 + r() * 2, 0, 7); g.fill(); }
  });
}

const label = (text, cls = '') => {
  const d = document.createElement('div');
  d.className = `lbl ${cls}`;
  d.innerHTML = text;
  return new CSS2DObject(d);
};

export function createScene(canvas, labelHost) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const css = new CSS2DRenderer();
  css.domElement.className = 'labels';
  labelHost.appendChild(css.domElement);

  const scene = new THREE.Scene();
  scene.background = canvasTex(8, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#f4f5f7');
    gr.addColorStop(0.6, '#e8eaee');
    gr.addColorStop(1, '#dfe2e7');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.001, 40);
  camera.position.set(0.15, 0.75, 1.55);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.zoomToCursor = true;
  controls.minDistance = 0.006;
  controls.maxDistance = 3.9;           // the clamps below keep the camera inside the room
  controls.minPolarAngle = 0.55;        // never through the ceiling
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.target.set(0.02, 0.05, 0);

  // key light: daylight through the window of the left wall; fill: the ceiling panels
  const sun = new THREE.DirectionalLight('#fff6ea', 2.3);
  sun.position.set(-3.0, 2.1, 0.9);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {left: -1.6, right: 1.6, top: 1.4, bottom: -1.4, near: 0.5, far: 8});
  const fill = new THREE.DirectionalLight('#ffffff', 0.9);
  fill.position.set(0.6, 3, 1.5);
  scene.add(fill);
  for (const [x, z] of [[-1.6, -0.2], [1.6, -0.2], [0, 1.9]]) {
    const pl = new THREE.PointLight('#fffaf2', 1.4, 6, 1.6);
    pl.position.set(x, ROOM.ceil - 0.15, z);
    scene.add(pl);
  }
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.002;
  scene.add(sun, new THREE.HemisphereLight('#ffffff', '#b9b2a6', 0.5));

  // the lab around the bench: room, oak desk (top at y = 0), monitor, rack, window... (room.js)
  const ROOMX = buildRoom(scene);
  const desk = ROOMX.desk;

  const M = {
    alu: new THREE.MeshPhysicalMaterial({color: '#c8cbd0', metalness: 1, roughness: 0.42, envMapIntensity: 0.6}),
    aluX: new THREE.MeshPhysicalMaterial({color: '#c8cbd0', metalness: 0.6, roughness: 0.3, transparent: true, opacity: 0.1, depthWrite: false}),
    dark: new THREE.MeshStandardMaterial({color: '#23262b', roughness: 0.55, metalness: 0.3}),
    black: new THREE.MeshStandardMaterial({color: '#0e0f11', roughness: 0.6}),
    steel: new THREE.MeshStandardMaterial({color: '#aeb3ba', roughness: 0.5, metalness: 0.85}),
    steelX: new THREE.MeshStandardMaterial({color: '#aeb3ba', roughness: 0.5, metalness: 0.6, transparent: true, opacity: 0.08, depthWrite: false}),
    gold: new THREE.MeshStandardMaterial({color: '#c9a24a', roughness: 0.35, metalness: 1}),
    sub: new THREE.MeshStandardMaterial({color: '#3d4a3a', roughness: 0.6}),
    si: new THREE.MeshPhysicalMaterial({color: '#4a5262', roughness: 0.25, metalness: 0.5, clearcoat: 0.6}),
    mem: new THREE.MeshStandardMaterial({color: '#16181b', roughness: 0.45}),
    cable: new THREE.MeshStandardMaterial({color: '#2b5fd9', roughness: 0.55}),
    plug: new THREE.MeshPhysicalMaterial({color: '#dfe6ee', roughness: 0.2, transmission: 0.3, transparent: true, opacity: 0.85}),
  };

  const pickables = [];   // meshes with userData.toggle
  const labels = [];      // {obj, minD, maxD, at: Vector3}
  const addLabel = (parent, text, pos, cls, minD = 0, maxD = 99) => {
    const l = label(text, cls);
    l.position.copy(pos);
    parent.add(l);
    labels.push({obj: l, minD, maxD});
    return l;
  };

  // ---------------------------------------------------------------------------------------------- M4 Pro die
  const dieTex = canvasTex(1024, 720, (g, w, h) => {
    g.fillStyle = '#2b313c';
    g.fillRect(0, 0, w, h);
    const r = rngf(7);
    for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(160,180,210,${0.03 + r() * 0.05})`; g.fillRect(r() * w, r() * h, 2 + r() * 10, 1 + r() * 3); }
    const box = (x, y, bw, bh, c, t) => {
      g.fillStyle = c; g.fillRect(x, y, bw, bh);
      g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 2; g.strokeRect(x, y, bw, bh);
      if (t) { g.fillStyle = 'rgba(235,240,248,0.85)'; g.font = '600 26px Inter, sans-serif'; g.fillText(t, x + 12, y + 34); }
    };
    box(20, 20, 470, 330, '#353d4b', tr('P-cluster · 8 cores', 'cluster P · 8 cœurs'));
    box(510, 20, 230, 330, '#323a47', tr('E-cluster · 4', 'cluster E · 4'));
    box(760, 20, 244, 330, '#3a3346', 'Neural Engine');
    box(20, 370, 600, 330, '#2f3a40', tr('GPU · 16 cores', 'GPU · 16 cœurs'));
    box(640, 370, 364, 150, '#3a3f35', 'SLC');
    box(640, 540, 364, 160, '#363a44', tr('media · display · I/O', 'média · écran · E/S'));
    // GPU core grid
    for (let i = 0; i < 16; i++) { g.fillStyle = '#3b4a52'; g.fillRect(40 + (i % 8) * 72, 420 + Math.floor(i / 8) * 135, 60, 120); }
  });
  function buildSoC() {
    const soc = new THREE.Group();
    const sub = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.0012, 0.036), M.sub);
    sub.castShadow = true;
    soc.add(sub);
    const die = new THREE.Mesh(new THREE.BoxGeometry(0.0205, 0.0008, 0.0144), [M.si, M.si, new THREE.MeshPhysicalMaterial({map: dieTex, roughness: 0.3, metalness: 0.4, clearcoat: 0.7}), M.si, M.si, M.si]);
    die.position.y = 0.001;
    soc.add(die);
    for (const sx of [-1, 1]) {
      const mem = new THREE.Mesh(new RoundedBoxGeometry(0.0085, 0.0012, 0.028, 2, 0.0004), M.mem);
      mem.position.set(sx * 0.0165, 0.0012, 0);
      soc.add(mem);
    }
    // core tiles on the die (map texture coords: die is 0.0205 x 0.0144 for 1024 x 720 px)
    const px = (x, y) => new V3(-0.01025 + (x / 1024) * 0.0205, 0.00145, -0.0072 + (y / 720) * 0.0144);
    const cores = [];
    const coreGeo = new RoundedBoxGeometry(0.0019, 0.0003, 0.0023, 2, 0.00008);
    for (let i = 0; i < 12; i++) {
      const E = i >= 8;
      const cx = E ? 535 + (i - 8 - Math.floor((i - 8) / 2) * 2) * 105 : 45 + (i % 4) * 112;
      const cy = E ? 70 + Math.floor((i - 8) / 2) * 140 : 70 + Math.floor(i / 4) * 140;
      const m = new THREE.Mesh(coreGeo, new THREE.MeshStandardMaterial({color: '#3d4554', roughness: 0.4, metalness: 0.3, emissive: '#000000'}));
      m.position.copy(px(cx + 50, cy + 75));
      if (E) m.scale.set(0.8, 1, 0.8);
      soc.add(m);
      cores.push(m);
    }
    return {soc, cores};
  }

  // ---------------------------------------------------------------------------------------------- Mac mini
  const minis = [];
  const miniGeo = new RoundedBoxGeometry(0.127, 0.05, 0.127, 6, 0.012);
  const boardTex = pcbTex(11);
  function buildMini(i, x) {
    const g = new THREE.Group();
    g.position.set(x, 0, 0.12);
    const shell = new THREE.Mesh(miniGeo, M.alu);
    shell.position.y = 0.025 + 0.002;
    shell.castShadow = true;
    shell.receiveShadow = true;
    g.add(shell);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.002, 48), M.black);
    foot.position.y = 0.001;
    g.add(foot);
    // front: 2 USB-C, headphone jack, power LED
    for (let k = 0; k < 2; k++) {
      const p = new THREE.Mesh(new RoundedBoxGeometry(0.0085, 0.0032, 0.002, 2, 0.0012), M.black);
      p.position.set(-0.035 + k * 0.014, 0.016, 0.0636);
      g.add(p);
    }
    const jack = new THREE.Mesh(new THREE.CylinderGeometry(0.0018, 0.0018, 0.002, 16), M.black);
    jack.rotation.x = Math.PI / 2;
    jack.position.set(-0.006, 0.016, 0.0636);
    g.add(jack);
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.0011, 16), new THREE.MeshBasicMaterial({color: '#333'}));
    led.position.set(0.052, 0.016, 0.0637);
    g.add(led);
    // back: power button (real one is under the back-left corner), Ethernet, HDMI, Thunderbolt
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.003, 32), new THREE.MeshStandardMaterial({color: '#9aa0a8', metalness: 0.9, roughness: 0.3}));
    btn.rotation.x = Math.PI / 2;
    btn.position.set(0.045, 0.012, -0.0645);
    btn.userData.toggle = {kind: 'power', id: `node${i}`};
    g.add(btn);
    pickables.push(btn);
    const eth = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.012, 0.004), M.black);
    eth.position.set(0.01, 0.017, -0.0638);
    g.add(eth);
    for (let k = 0; k < 4; k++) {
      const p = new THREE.Mesh(new RoundedBoxGeometry(0.0085, 0.0032, 0.002, 2, 0.0012), M.black);
      p.position.set(-0.05 + k * 0.012, 0.017, -0.0638);
      g.add(p);
    }
    // inside: logic board, fan, SoC
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.0016, 0.112), new THREE.MeshStandardMaterial({map: boardTex, roughness: 0.6}));
    board.position.y = 0.012;
    g.add(board);
    const fan = new THREE.Group();
    const fanRing = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 48, 1, true), M.dark);
    fan.add(fanRing);
    const blades = new THREE.Group();
    for (let b = 0; b < 21; b++) {
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.010, 0.0008), M.dark);
      bl.position.set(Math.cos((b / 21) * 6.283) * 0.026, 0, Math.sin((b / 21) * 6.283) * 0.026);
      bl.rotation.y = -(b / 21) * 6.283 + 0.6;
      blades.add(bl);
    }
    fan.add(blades);
    fan.position.set(0, 0.031, -0.018);
    g.add(fan);
    const {soc, cores} = buildSoC();
    soc.position.set(0, 0.0135, 0.026);
    g.add(soc);
    scene.add(g);
    addLabel(g, i === 0 ? tr('<b>node-0</b><i>M4 Pro · measured</i>', '<b>node-0</b><i>M4 Pro · mesuré</i>') : `<b>node-${i}</b>`, new V3(0, 0.075, 0), 'node', 0.25, 3.0);
    addLabel(soc, tr('M4 Pro die', 'puce M4 Pro'), new V3(0, 0.003, -0.011), 'part', 0.02, 0.35);
    addLabel(soc, tr('P-cores', 'cœurs P'), new V3(-0.006, 0.0025, -0.0085), 'tiny', 0.005, 0.07);
    addLabel(soc, tr('E-cores', 'cœurs E'), new V3(0.002, 0.0025, -0.0085), 'tiny', 0.005, 0.07);
    addLabel(soc, tr('unified memory', 'mémoire unifiée'), new V3(0.0165, 0.0025, 0.0155), 'tiny', 0.005, 0.07);
    addLabel(g, tr('⏻ power', '⏻ marche/arrêt'), new V3(0.045, 0.012, -0.072), 'switch', 0.05, 0.5);
    const coreLabels = cores.map((c) => {
      const l = addLabel(soc, '', c.position.clone().add(new V3(0, 0.0006, 0)), 'core', 0.0, 0.045);
      return l;
    });
    const mini = {g, shell, led, btn, fan: blades, cores, coreLabels, soc, ethPos: () => g.localToWorld(new V3(0.01, 0.017, -0.066))};
    minis.push(mini);
    return mini;
  }
  for (let i = 0; i < 4; i++) buildMini(i, -0.75 + i * 0.16);

  // ---------------------------------------------------------------------------------------------- 10 GbE switch
  const sw = new THREE.Group();
  sw.position.set(-0.51, 0.0, -0.13);
  const shelf = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.012, 0.16, 2, 0.003), new THREE.MeshStandardMaterial({color: '#f2f3f5', roughness: 0.7}));
  shelf.position.y = 0.074;
  shelf.castShadow = true;
  shelf.receiveShadow = true;
  sw.add(shelf);
  for (const sx of [-0.29, 0.29]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.074, 0.14), shelf.material);
    leg.position.set(sx, 0.037, 0);
    leg.castShadow = true;
    sw.add(leg);
  }
  const swBody = new THREE.Mesh(new RoundedBoxGeometry(0.21, 0.03, 0.13, 3, 0.003), new THREE.MeshStandardMaterial({color: '#30343b', roughness: 0.45, metalness: 0.6}));
  swBody.position.y = 0.08 + 0.015;
  swBody.castShadow = true;
  sw.add(swBody);
  const swFace = canvasTex(1024, 150, (g, w, h) => {
    g.fillStyle = '#25282e'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c8ccd3'; g.font = '600 28px Inter, sans-serif'; g.fillText(tr('10GbE · 8-PORT', '10GbE · 8 PORTS'), 24, 48);
    g.fillStyle = '#8a909a'; g.font = '22px JetBrains Mono, monospace';
    for (let k = 0; k < 8; k++) g.fillText(String(k + 1), 300 + k * 86 + 26, 138);
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.205, 0.03), new THREE.MeshStandardMaterial({map: swFace, roughness: 0.5}));
  face.position.set(0, 0.095, 0.0652);
  sw.add(face);
  const ports = [];
  for (let k = 0; k < 8; k++) {
    const px = -0.1025 + (300 + k * 86 + 40) / 1024 * 0.205;
    const hole = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.010, 0.002), M.black);
    hole.position.set(px, 0.093, 0.0655);
    sw.add(hole);
    const mk = (dx) => {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.0022, 0.0014, 0.001), new THREE.MeshBasicMaterial({color: '#222'}));
      l.position.set(px + dx, 0.1, 0.0662);
      sw.add(l);
      return l;
    };
    ports.push({x: px, link: mk(-0.004), act: mk(0.004), world: () => sw.localToWorld(new V3(px, 0.093, 0.072))});
  }
  const rocker = new THREE.Mesh(new RoundedBoxGeometry(0.012, 0.008, 0.006, 2, 0.0015), new THREE.MeshStandardMaterial({color: '#c3352b', roughness: 0.4}));
  rocker.position.set(0.112, 0.095, 0.02);
  rocker.userData.toggle = {kind: 'power', id: 'switch'};
  sw.add(rocker);
  pickables.push(rocker);
  addLabel(sw, tr('<b>10 GbE switch</b><i>8 ports · cluster links</i>', '<b>commutateur 10 GbE</b><i>8 ports · liens du cluster</i>'), new V3(0, 0.135, 0), 'node', 0.25, 99);
  addLabel(sw, tr('⏻ power', '⏻ marche/arrêt'), new V3(0.125, 0.105, 0.02), 'switch', 0.05, 0.6);
  scene.add(sw);

  // Ethernet cables: mini back -> switch port k (k = node)
  const cables = [];
  for (let i = 0; i < 4; i++) {
    const a = minis[i].ethPos();
    const b = ports[i].world();
    const curve = new THREE.CatmullRomCurve3([
      a, a.clone().add(new V3(0, 0, -0.02)), a.clone().add(new V3(0, 0.0, -0.06)),
      new V3((a.x + b.x) / 2, 0.06, (a.z + b.z) / 2 + 0.06), b.clone().add(new V3(0, -0.01, 0.05)), b.clone().add(new V3(0, 0, 0.012)),
    ]);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.0024, 10, false), M.cable);
    tube.castShadow = true;
    scene.add(tube);
    const plug = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.009, 0.016), M.plug);
    plug.position.copy(b.clone().add(new V3(0, 0, 0.004)));
    plug.userData.toggle = {kind: 'link', id: i};
    scene.add(plug);
    pickables.push(plug);
    cables.push({curve, tube, plug, home: plug.position.clone()});
  }

  // ---------------------------------------------------------------------------------------------- 1U GPU server
  const srv = new THREE.Group();
  srv.position.set(0.5, 0, -0.06);
  const SW_ = 0.44, SH = 0.044, SD = 0.62;
  const stand = new THREE.Mesh(new RoundedBoxGeometry(SW_ + 0.04, 0.03, SD + 0.02, 2, 0.004), new THREE.MeshStandardMaterial({color: '#f2f3f5', roughness: 0.7}));
  stand.position.y = 0.015;
  stand.castShadow = stand.receiveShadow = true;
  srv.add(stand);
  const base = new THREE.Group();
  base.position.y = 0.03;
  srv.add(base);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(SW_, 0.002, SD), M.steel);
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  base.add(floor);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.002, SH, SD), M.steel);
    side.position.set((sx * SW_) / 2, SH / 2, 0);
    side.castShadow = true;
    base.add(side);
  }
  const rear = new THREE.Mesh(new THREE.BoxGeometry(SW_, SH, 0.002), M.steel);
  rear.position.set(0, SH / 2, -SD / 2);
  base.add(rear);
  const bezelTex = canvasTex(1024, 110, (g, w, h) => {
    g.fillStyle = '#16181c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#262a31';
    for (let x = 180; x < 860; x += 14) for (let y = 14; y < 96; y += 14) { g.beginPath(); g.arc(x, y, 4.2, 0, 7); g.fill(); }
    g.fillStyle = '#b9bec6'; g.font = '600 24px Inter, sans-serif'; g.fillText(tr('GPU NODE', 'NŒUD GPU'), 30, 44);
    g.fillStyle = '#7d838d'; g.font = '18px JetBrains Mono, monospace'; g.fillText('Xeon · Tesla T4', 30, 76);
  });
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(SW_ + 0.006, SH, 0.006), [M.black, M.black, M.black, M.black, new THREE.MeshStandardMaterial({map: bezelTex, roughness: 0.55}), M.black]);
  bezel.position.set(0, SH / 2, SD / 2);
  bezel.castShadow = true;
  base.add(bezel);
  const srvBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.003, 24), new THREE.MeshStandardMaterial({color: '#3a3f47', metalness: 0.7, roughness: 0.3, emissive: '#000'}));
  srvBtn.rotation.x = Math.PI / 2;
  srvBtn.position.set(0.19, SH / 2, SD / 2 + 0.004);
  srvBtn.userData.toggle = {kind: 'power', id: 'gpu'};
  base.add(srvBtn);
  pickables.push(srvBtn);
  const srvLed = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 16), new THREE.MeshBasicMaterial({color: '#222'}));
  srvLed.position.set(0.205, SH / 2, SD / 2 + 0.0035);
  base.add(srvLed);
  const lid = new THREE.Mesh(new THREE.BoxGeometry(SW_, 0.0016, SD - 0.006), M.steel);
  lid.position.set(0, SH, -0.003);
  lid.castShadow = true;
  base.add(lid);
  // fan wall
  const fans = [];
  for (let k = 0; k < 6; k++) {
    const f = new THREE.Group();
    const fr = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.028), M.dark);
    f.add(fr);
    const rot = new THREE.Group();
    for (let b = 0; b < 7; b++) {
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.004, 0.001), M.black);
      bl.position.set(Math.cos((b / 7) * 6.283) * 0.009, Math.sin((b / 7) * 6.283) * 0.009, 0.0145);
      bl.rotation.z = (b / 7) * 6.283;
      rot.add(bl);
    }
    f.add(rot);
    f.position.set(-0.18 + k * 0.072, 0.022, 0.15);
    base.add(f);
    fans.push(rot);
  }
  // two Xeon sockets with heatsinks + DIMMs
  const xeons = [];
  for (const sx of [-0.1, 0.06]) {
    const hs = new THREE.Group();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.004, 0.09), M.steel);
    hs.add(plate);
    for (let f = 0; f < 22; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.0008, 0.026, 0.09), M.steel);
      fin.position.set(-0.039 + f * 0.0037, 0.015, 0);
      hs.add(fin);
    }
    hs.position.set(sx, 0.008, 0.03);
    base.add(hs);
    xeons.push(hs);
    for (let d = 0; d < 6; d++) {
      for (const side of [-1, 1]) {
        const dimm = new THREE.Mesh(new THREE.BoxGeometry(0.0012, 0.03, 0.13), new THREE.MeshStandardMaterial({color: '#1f3b2c', roughness: 0.6}));
        dimm.position.set(sx + side * (0.05 + d * 0.006), 0.017, 0.03);
        base.add(dimm);
      }
    }
  }
  const mobo = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.0016, 0.42), new THREE.MeshStandardMaterial({map: pcbTex(23, '#13221b', '#2a5240'), roughness: 0.6}));
  mobo.position.set(0, 0.003, -0.06);
  base.add(mobo);
  const psu = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.04, 0.2), M.dark);
  psu.position.set(-0.17, 0.021, -0.2);
  base.add(psu);
  // PCIe riser + T4 lying flat (1U)
  const riser = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.022, 0.006), new THREE.MeshStandardMaterial({color: '#14251c'}));
  riser.position.set(0.09, 0.013, -0.215);
  base.add(riser);
  const t4 = new THREE.Group();
  t4.position.set(0.09, 0.025, -0.24);
  base.add(t4);
  const t4pcb = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.0016, 0.069), new THREE.MeshStandardMaterial({map: pcbTex(31, '#101814', '#22392c'), roughness: 0.55}));
  t4pcb.rotation.y = Math.PI / 2;
  t4.add(t4pcb);
  const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0018, 0.07), M.gold);
  fingers.position.set(0, 0, 0.03);
  fingers.rotation.y = Math.PI / 2;
  t4.add(fingers);
  const shroudTex = canvasTex(1024, 420, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#2b2f35'); gr.addColorStop(1, '#1b1e22');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    for (let x = 0; x < w; x += 18) g.fillRect(x, 0, 7, h);
    g.fillStyle = '#7dbb2a'; g.fillRect(0, h - 26, w, 8);
    g.fillStyle = '#e8ebef'; g.font = '700 64px Inter, sans-serif'; g.fillText('TESLA T4', 60, 120);
    g.fillStyle = '#9aa1ab'; g.font = '30px JetBrains Mono, monospace'; g.fillText(tr('16 GB GDDR6 · 70 W · passive', '16 Go GDDR6 · 70 W · passif'), 60, 175);
  });
  const shroudMat = new THREE.MeshStandardMaterial({map: shroudTex, roughness: 0.5, metalness: 0.6});
  const shroudX = new THREE.MeshStandardMaterial({color: '#2b2f35', transparent: true, opacity: 0.1, depthWrite: false});
  const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.069 - 0.004, 0.013, 0.152), [shroudMat, shroudMat, shroudMat, shroudMat, shroudMat, shroudMat]);
  shroud.position.y = 0.0075;
  t4.add(shroud);
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.02, 0.001), M.steel);
  bracket.position.set(0, 0.006, -0.085);
  t4.add(bracket);
  // TU104 package, die, SMs, lanes; 8 GDDR6 chips
  const gpu = new THREE.Group();
  gpu.position.set(0, 0.0012, 0.01);
  t4.add(gpu);
  const gsub = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.0012, 0.04), M.sub);
  gpu.add(gsub);
  const DIE = 0.0234;
  const gdie = new THREE.Mesh(new THREE.BoxGeometry(DIE, 0.0007, DIE), M.si);
  gdie.position.y = 0.0009;
  gpu.add(gdie);
  // 8 GDDR6 chips (8 x 2 GB) on three sides of the package, as on the T4 board
  const chipPos = [[-0.0275, -0.014], [-0.0275, 0], [-0.0275, 0.014], [0.0275, -0.014], [0.0275, 0], [0.0275, 0.014], [-0.007, 0.0285], [0.007, 0.0285]];
  for (const [x, z] of chipPos) {
    const c = new THREE.Mesh(new RoundedBoxGeometry(0.010, 0.0011, 0.012, 1, 0.0003), M.mem);
    c.position.set(x, 0.0, z);
    gpu.add(c);
  }
  const smTiles = [];
  const smGeo = new RoundedBoxGeometry(1, 1, 1, 1, 0.05);
  const L2 = new THREE.Mesh(new THREE.BoxGeometry(DIE * 0.92, 0.0002, DIE * 0.1), new THREE.MeshStandardMaterial({color: '#3a4a3c', roughness: 0.4}));
  L2.position.set(0, 0.00135, 0);
  gpu.add(L2);
  // 6 GPCs: 3 columns x 2 rows (above / below the L2), 8 SMs each as 4 x 2; 8 SMs fused off -> 40
  const smW = (DIE * 0.92) / 12, smD = (DIE * 0.42) / 4;
  const disabled = new Set([7, 15, 22, 30, 33, 38, 41, 47]);
  let smIdx = 0;
  const lanePos = [];
  for (let gr = 0; gr < 2; gr++) {
    for (let gc = 0; gc < 3; gc++) {
      for (let s = 0; s < 8; s++) {
        const col = gc * 4 + (s % 4), row = Math.floor(s / 4);
        const x = -DIE * 0.46 + (col + 0.5) * smW;
        const z = (gr === 0 ? -1 : 1) * (DIE * 0.05 + (row + 0.5) * smD);
        const off = disabled.has(smIdx);
        const m = new THREE.Mesh(smGeo, new THREE.MeshStandardMaterial({color: off ? '#262a30' : '#3e4756', roughness: 0.4, metalness: 0.3, emissive: '#000'}));
        m.scale.set(smW * 0.9, 0.0002, smD * 0.9);
        m.position.set(x, 0.00135, z);
        gpu.add(m);
        smTiles.push({mesh: m, off, x, z});
        if (!off) for (let ln = 0; ln < 64; ln++) lanePos.push([x - smW * 0.38 + (ln % 16) * (smW * 0.76 / 15), z - smD * 0.32 + Math.floor(ln / 16) * (smD * 0.64 / 3)]);
        smIdx++;
      }
    }
  }
  const active = smTiles.filter((s) => !s.off);
  const lanes = new THREE.InstancedMesh(new THREE.BoxGeometry(smW * 0.034, 0.00012, smD * 0.12), new THREE.MeshBasicMaterial({color: '#ffffff', toneMapped: false}), lanePos.length);
  const mtx = new THREE.Matrix4();
  lanePos.forEach(([x, z], i) => { mtx.makeTranslation(x, 0.00152, z); lanes.setMatrixAt(i, mtx); lanes.setColorAt(i, COL.idle); });
  gpu.add(lanes);
  addLabel(srv, tr('<b>GPU node</b><i>Colab VM · Xeon 2.0 GHz · Tesla T4</i>', '<b>nœud GPU</b><i>VM Colab · Xeon 2.0 GHz · Tesla T4</i>'), new V3(0, 0.12, 0), 'node', 0.3, 99);
  addLabel(t4, 'Tesla T4 · TU104', new V3(0, 0.022, 0.0), 'part', 0.05, 0.6);
  addLabel(gpu, tr('TU104 die · 40 SMs', 'puce TU104 · 40 SM'), new V3(0, 0.002, -0.0145), 'part', 0.015, 0.2);
  addLabel(gpu, tr('L2 cache 4 MB', 'cache L2 4 Mo'), new V3(0, 0.0018, 0.0), 'tiny', 0.004, 0.045);
  addLabel(gpu, tr('GDDR6 · 8 × 2 GB', 'GDDR6 · 8 × 2 Go'), new V3(0.0275, 0.0016, 0.022), 'tiny', 0.01, 0.09);
  addLabel(base, tr('Xeon host', 'hôte Xeon'), new V3(-0.1, 0.05, 0.03), 'part', 0.08, 0.7);
  addLabel(base, tr('PCIe 3.0 x16 riser', 'riser PCIe 3.0 x16'), new V3(0.09, 0.04, -0.2), 'part', 0.06, 0.45);
  addLabel(base, tr('⏻ power', '⏻ marche/arrêt'), new V3(0.19, SH + 0.012, SD / 2 + 0.01), 'switch', 0.06, 0.8);
  scene.add(srv);
  for (let k = 0; k < active.length; k++) if (k % 8 === 0) addLabel(gpu, `SM ${k}`, new V3(active[k].x, 0.0018, active[k].z), 'tiny', 0.0, 0.03);
  scene.traverse((o) => { if (o.isMesh && o !== desk && !o.material.transparent) o.castShadow = o.castShadow || false; });

  // ---------------------------------------------------------------------------------------------- packets
  const MAXP = 500;
  const pk = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshBasicMaterial({color: '#ffffff', toneMapped: false}), MAXP);
  pk.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pk.frustumCulled = false;
  for (let i = 0; i < MAXP; i++) pk.setColorAt(i, COL.comm);
  scene.add(pk);
  const trailMat = new THREE.LineBasicMaterial({color: '#2f7bff', transparent: true, opacity: 0.35});
  const trails = new THREE.Group();
  scene.add(trails);

  // world position of a lane (rank -> core tile; cuda lanes -> Xeon, riser, die)
  const wp = new V3();
  function laneWorld(L, lane) {
    if (L.id === 'host') return xeons[0].localToWorld(new V3(0, 0.03, 0));
    if (L.id === 'pcie') return riser.localToWorld(new V3(0, 0.012, 0));
    if (L.id === 'gpu') return gdie.localToWorld(new V3(0, 0.001, 0));
    return minis[L.node].cores[L.core].getWorldPosition(wp).clone();
  }
  const pathCache = new Map();
  function pathFor(S, a, b) {
    const key = `${S.topo}:${S.impl}:${a}:${b}:${S.lanes.length}`;
    if (pathCache.has(key)) return pathCache.get(key);
    const A = S.lanes[a], B = S.lanes[b];
    const pa = laneWorld(A, a), pb = laneWorld(B, b);
    let pts, scale;
    if (S.impl === 'cuda') {
      const host = laneWorld(S.lanes[0]), r = laneWorld(S.lanes[1]), g = laneWorld(S.lanes[2]);
      const fwd = [host, host.clone().add(new V3(0, 0.02, -0.1)), r.clone().add(new V3(0, 0.01, 0.02)), r, g.clone().add(new V3(0, 0.02, 0.02)), g];
      pts = a === 0 ? fwd : fwd.slice().reverse();
      scale = 0.0035;
    } else if (A.node === B.node) {
      const mid = pa.clone().lerp(pb, 0.5).add(new V3(0, 0.002 + pa.distanceTo(pb) * 0.35, 0));
      pts = [pa, mid, pb];
      scale = 0.00045;
    } else {
      const ca = cables[A.node].curve.getPoints(16), cb = cables[B.node].curve.getPoints(16).reverse();
      const sa = ports[A.node].world(), sb = ports[B.node].world();
      pts = [pa, pa.clone().add(new V3(0, 0.02, 0)), ...ca, sa.clone().add(new V3(0, 0.005, -0.03)), sb.clone().add(new V3(0, 0.005, -0.03)), ...cb, pb.clone().add(new V3(0, 0.02, 0)), pb];
      scale = 0.0032;
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const res = {curve, scale};
    pathCache.set(key, res);
    return res;
  }

  // ---------------------------------------------------------------------------------------------- state
  const hw = {power: {node0: true, node1: false, node2: false, node3: false, switch: false, gpu: true}, links: [true, true, true, true], xray: true};
  const tmpC = new THREE.Color();
  const dummy = new THREE.Object3D();

  function setXray(on) {
    hw.xray = on;
    for (const m of minis) m.shell.material = on ? M.aluX : M.alu;
    lid.material = on ? M.steelX : M.steel;
    shroud.material = on ? [shroudX, shroudX, shroudX, shroudX, shroudX, shroudX] : [shroudMat, shroudMat, shroudMat, shroudMat, shroudMat, shroudMat];
    for (const m of minis) m.shell.castShadow = !on;
  }
  setXray(true);

  function setHardware(h) {
    Object.assign(hw.power, h.power || {});
    if (h.links) hw.links = h.links.slice();
    if (h.xray !== undefined && h.xray !== hw.xray) setXray(h.xray);
    cables.forEach((c, i) => {
      c.plug.position.copy(c.home).add(new V3(0, 0, hw.links[i] ? 0 : 0.022));
      c.tube.material = hw.links[i] ? M.cable : new THREE.MeshStandardMaterial({color: '#9aa3b2', roughness: 0.6});
    });
  }

  // which machine element each lane drives, and its state at time t
  function update(S, t, wall) {
    ROOMX.update(wall);
    // idle look
    for (let n = 0; n < 4; n++) {
      const on = hw.power[`node${n}`];
      minis[n].led.material.color.set(on ? '#f5f7fa' : '#2a2c30');
      minis[n].fan.rotation.y += on ? 0.08 : 0;
      minis[n].cores.forEach((c, i) => {
        c.material.emissive.copy(COL.off);
        c.material.color.set(on ? (i >= 8 ? '#454e5e' : '#4a5466') : '#2b3038');
        minis[n].coreLabels[i].element.textContent = '';
      });
    }
    const swOn = hw.power.switch;
    rocker.rotation.x = swOn ? -0.25 : 0.25;
    rocker.material.emissive.set(swOn ? '#5a120d' : '#000');
    ports.forEach((p, i) => {
      p.link.material.color.set(swOn && hw.links[i] && hw.power[`node${i}`] ? '#21d07a' : '#22252a');
      p.act.material.color.set('#22252a');
    });
    const gOn = hw.power.gpu;
    srvLed.material.color.set(gOn ? '#3d8bff' : '#222');
    fans.forEach((f) => (f.rotation.z += gOn ? 0.5 : 0));
    for (const s of smTiles) s.mesh.material.emissive.copy(COL.off);
    for (let i = 0; i < lanePos.length; i++) lanes.setColorAt(i, gOn ? COL.idle : COL.off);

    let nPk = 0;
    trails.clear();
    if (S) {
      // lanes -> cores / GPU
      S.lanes.forEach((L, i) => {
        const seg = S.stateAt(i, t);
        const type = seg ? seg.type : 'idle';
        if (L.id === 'gpu' || L.id === 'host' || L.id === 'pcie') return;
        const core = minis[L.node].cores[L.core];
        const col = COL[type] || COL.idle;
        const k = type === 'compute' || type === 'hit' ? 0.95 : type === 'poll' ? 0.55 : type === 'comm' ? 1.1 : type === 'wait' ? 0.25 : 0;
        core.material.emissive.copy(col).multiplyScalar(k * (0.85 + 0.15 * Math.sin(wall * 9 + i)));
        if (type !== 'idle') core.material.color.copy(col).lerp(tmpC.set('#3d4554'), 0.35);
        minis[L.node].coreLabels[L.core].element.textContent = `r${i}`;
      });
      if (S.impl === 'cuda') {
        const kern = S.kernelAt(t);
        if (kern) {
          const nA = active.length;
          let li = 0;
          for (let s = 0; s < nA; s++) {
            const blocks = Math.floor(kern.blocks / nA) + (s < kern.blocks % nA ? 1 : 0);
            const occ = Math.min(1, (blocks * kern.tpb) / 1024);
            const lit = Math.round(occ * 64 + (blocks > 0 ? Math.min(64, kern.tpb) * 0 : 0));
            const on = blocks > 0 ? Math.max(lit, Math.min(64, blocks * kern.tpb)) : 0;
            active[s].mesh.material.emissive.copy(COL.compute).multiplyScalar(blocks ? 0.03 + 0.07 * occ : 0);
            for (let ln = 0; ln < 64; ln++, li++) {
              const flick = 0.6 + 0.4 * Math.sin(wall * 23 + li * 1.7);
              if (ln < on) lanes.setColorAt(li, tmpC.copy(COL.compute).multiplyScalar(0.75 * flick));
            }
          }
        }
      }
      lanes.instanceColor.needsUpdate = true;
      // packets
      const win = S.msgs;
      for (let m = 0; m < win.length && nPk < MAXP; m++) {
        const msg = win[m];
        if (t < msg.t0 || t > msg.t1) continue;
        const f = (t - msg.t0) / Math.max(1e-12, msg.t1 - msg.t0);
        const {curve, scale} = pathFor(S, msg.a, msg.b);
        curve.getPointAt(Math.min(1, Math.max(0, f)), dummy.position);
        const sz = scale * (msg.kind === 'data' ? 1.25 : msg.kind === 'result' ? 1.1 : 0.8);
        dummy.scale.setScalar(sz);
        dummy.updateMatrix();
        pk.setMatrixAt(nPk, dummy.matrix);
        pk.setColorAt(nPk, msg.kind === 'result' ? COL.hit : msg.kind === 'data' ? COL.comm : tmpC.set('#7fb0ff'));
        // switch port activity
        const A = S.lanes[msg.a], B = S.lanes[msg.b];
        if (A && B && A.node !== B.node && A.node < 4 && B.node < 4) {
          ports[A.node].act.material.color.set('#ffb020');
          ports[B.node].act.material.color.set('#ffb020');
        }
        if (nPk < 60 && msg.bytes > 64) {
          const g = new THREE.BufferGeometry().setFromPoints(curve.getPoints(40));
          trails.add(new THREE.Line(g, trailMat));
        }
        nPk++;
      }
    }
    pk.count = nPk;
    pk.instanceMatrix.needsUpdate = true;
    if (pk.instanceColor) pk.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------------------------- camera views
  const VIEWS = {
    lab: {t: [0.35, 0.3, -0.5], p: [-1.35, 1.75, 2.75], fov: 52},
    overview: {t: [-0.06, 0.2, -0.35], p: [0.1, 1.45, 2.75]},
    cluster: {t: [-0.5, 0.04, 0.0], p: [-0.36, 0.52, 1.02]},
    die: {t: () => minis[0].soc.localToWorld(new V3(0, 0.0015, 0)), off: [0.004, 0.03, 0.034]},
    switch: {t: () => sw.localToWorld(new V3(0, 0.095, 0.06)), off: [0.03, 0.06, 0.24]},
    server: {t: [0.5, 0.04, -0.08], p: [0.66, 0.62, 0.62]},
    t4: {t: () => t4.localToWorld(new V3(0, 0.005, 0)), off: [0.03, 0.17, 0.13]},
    gpudie: {t: () => gdie.localToWorld(new V3(0, 0.0012, 0)), off: [0.002, 0.03, 0.022]},
    sm: {t: () => gpu.localToWorld(new V3(active[2].x, 0.0014, active[2].z)), off: [0.0005, 0.0055, 0.0042]},
  };
  let fly = null;
  function flyTo(name, dur = 1.6) {
    const v = VIEWS[name];
    if (!v) return;
    const tgt = typeof v.t === 'function' ? v.t() : new V3(...v.t);
    const pos = v.p ? new V3(...v.p) : tgt.clone().add(new V3(...v.off));
    fly = {t0: performance.now(), dur: dur * 1000, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: tgt, toP: pos, fromF: camera.fov, toF: v.fov || 32};
  }
  const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

  // ---------------------------------------------------------------------------------------------- loop helpers
  const size = {w: 1, h: 1};
  const inset = {l: 0, r: 0, t: 0, b: 0};
  // the panels cover the edges of the canvas: shift the projection so the orbit target sits in the middle of the
  // free area between them (setViewOffset moves the principal point, the 3D view itself stays full screen)
  function applyInset() {
    const cx = (inset.l + size.w - inset.r) / 2, cy = (inset.t + size.h - inset.b) / 2;
    camera.setViewOffset(size.w, size.h, -(cx - size.w / 2), -(cy - size.h / 2), size.w, size.h);
  }
  function setInsets(o) { Object.assign(inset, o); applyInset(); }
  function resize(w, h) {
    size.w = w; size.h = h;
    renderer.setSize(w, h, false);
    css.setSize(w, h);
    camera.aspect = w / h;
    applyInset();
    camera.updateProjectionMatrix();
  }
  function render() {
    if (fly) {
      const f = Math.min(1, (performance.now() - fly.t0) / fly.dur), e = ease(f);
      controls.target.lerpVectors(fly.fromT, fly.toT, e);
      camera.position.lerpVectors(fly.fromP, fly.toP, e);
      if (fly.toF) camera.fov = fly.fromF + (fly.toF - fly.fromF) * e;
      if (f >= 1) fly = null;
    }
    controls.update();
    // keep the camera between the walls
    camera.position.x = Math.min(ROOM.right - 0.15, Math.max(ROOM.left + 0.15, camera.position.x));
    camera.position.z = Math.min(ROOM.front - 0.15, Math.max(ROOM.back + 0.15, camera.position.z));
    camera.position.y = Math.min(ROOM.ceil - 0.1, camera.position.y);
    const d = camera.position.distanceTo(controls.target);
    camera.near = Math.max(0.0002, Math.min(0.05, d / 120));
    camera.far = Math.max(12, d * 60);
    camera.updateProjectionMatrix();
    for (const l of labels) {
      const show = d >= l.minD && d <= l.maxD;
      l.obj.visible = show;
    }
    renderer.render(scene, camera);
    css.render(scene, camera);
  }
  const ray = new THREE.Raycaster();
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v, camera);
    const hit = ray.intersectObjects(pickables, false)[0];
    return hit ? hit.object.userData.toggle : null;
  }
  function hover(ev) {
    const tog = pick(ev);
    renderer.domElement.style.cursor = tog ? 'pointer' : '';
    return tog;
  }
  // focus a point under the cursor (double click): orbit around it and move closer
  function focusAt(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v, camera);
    const hits = ray.intersectObjects(scene.children, true).filter((h) => h.object.isMesh && h.object !== desk && h.object.material && !h.object.material.transparent);
    if (!hits.length) return;
    const p = hits[0].point;
    const dir = camera.position.clone().sub(controls.target);
    fly = {t0: performance.now(), dur: 900, fromT: controls.target.clone(), fromP: camera.position.clone(), toT: p.clone(), toP: p.clone().add(dir.multiplyScalar(0.4))};
  }
  return {renderer, scene, camera, controls, setInsets, setScreen: ROOMX.setScreen, setHardware, update, render, resize, flyTo, pick, hover, focusAt, hw, VIEWS};
}

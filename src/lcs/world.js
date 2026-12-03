// The machine room: renderer, studio light, raised floor, post-processing, and the three machines placed in it
// (MPI cluster rack on the left, score-matrix board in the middle, GPU server on the right). Message packets
// travel the real cables and the PCIe lanes. Quality tiers trade pixel ratio, MSAA, AO and shadow size.
import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {Pass} from 'three/addons/postprocessing/Pass.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {buildBoard} from './board.js';
import {buildGPU} from './gpu.js';
import {canvasTex, COL} from './mats.js';
import {buildRack} from './rack.js';
import {buildRoom} from './room.js';
import MEAS from './measured.json';
import {MSG} from './sched.js';
import {tr} from './lang.js';

export const RACK_X = -1.8;
export const GPU_X = 1.8;

export const QUALITY = {
  hd: {label: 'HD', pr: 2.5, samples: 8, ao: true, shadow: 4096},
  high: {label: tr('High', 'Haute'), pr: 2, samples: 4, ao: true, shadow: 2048},
  fast: {label: tr('Fast', 'Rapide'), pr: 1, samples: 2, ao: false, shadow: 1024},
};

export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance'});
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = canvasTex(4, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#f4f5f7');
    gr.addColorStop(0.6, '#e8eaee');
    gr.addColorStop(1, '#dfe2e6');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });
  scene.fog = new THREE.Fog('#e6e8ec', 16, 40);
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.004, 60);

  // studio environment for the metal to reflect
  {
    const env = new THREE.Scene();
    env.background = new THREE.Color('#d7d9dd');
    const sb = (w, h, pos, k) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(1, 1, 1).multiplyScalar(k), side: THREE.DoubleSide}));
      m.position.copy(pos);
      m.lookAt(0, 0, 0);
      env.add(m);
    };
    sb(14, 14, new THREE.Vector3(0, 14, 2), 2.4);
    sb(3, 14, new THREE.Vector3(-13, 4, 6), 3.0);
    sb(3, 14, new THREE.Vector3(13, 4, -4), 2.0);
    sb(20, 2.5, new THREE.Vector3(0, 2, 14), 1.5);
    const gnd = new THREE.Mesh(new THREE.CircleGeometry(40, 32), new THREE.MeshBasicMaterial({color: '#bfc2c7', side: THREE.DoubleSide}));
    gnd.rotation.x = -Math.PI / 2;
    gnd.position.y = -2;
    env.add(gnd);
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(env, 0.02).texture;
    scene.environmentIntensity = 0.9;
    pm.dispose();
  }
  const sun = new THREE.DirectionalLight('#ffffff', 2.1);
  sun.position.set(-2.5, 6, 4);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, {left: -3.4, right: 3.4, top: 2.6, bottom: -2.2, near: 1, far: 16});
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.004;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight('#ffffff', '#cdd0d5', 0.8));
  const fill = new THREE.DirectionalLight('#eef3ff', 0.6);
  fill.position.set(4, 3, 5);
  scene.add(fill);

  // raised floor, 60 cm tiles
  const floorTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#e3e5e9';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#d9dce1';
    g.fillRect(0, 0, w, 4);
    g.fillRect(0, 0, 4, h);
    g.globalAlpha = 0.25;
    g.fillStyle = '#c4c8ce';
    for (let k = 0; k < 2400; k++) g.fillRect((k * 977) % w, (k * 613) % h, 2, 2);
    g.globalAlpha = 1;
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(40 / 0.6, 40 / 0.6);
  floorTex.anisotropy = 16;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({map: floorTex, roughness: 0.75, metalness: 0}));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  // perforated tiles in front of the machines (cold aisle)
  const perf = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#d9dce1';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#b8bcc3';
    for (let y = 12; y < h; y += 14) for (let x = 12; x < w; x += 14) g.fillRect(x, y, 6, 6);
  });
  for (const x of [RACK_X, GPU_X]) {
    const t = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshStandardMaterial({map: perf, roughness: 0.7, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2}));
    t.rotation.x = -Math.PI / 2;
    t.position.set(x, 0.0015, 0.9);
    t.receiveShadow = true;
    scene.add(t);
  }

  const room = buildRoom(MEAS);
  scene.add(room.root);
  const rack = buildRack();
  rack.root.position.set(RACK_X, 0, 0);
  scene.add(rack.root);
  const gpu = buildGPU();
  gpu.root.position.set(GPU_X, 0, 0);
  scene.add(gpu.root);
  const board = buildBoard();
  board.root.position.set(0, 0, 0.25);
  scene.add(board.root);

  // ---------------------------------------------------------------- packets
  const glowTex = canvasTex(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,255,255,.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });
  const POOL = 64;
  const packets = [];
  const pg = new THREE.SphereGeometry(1, 14, 10);
  for (let k = 0; k < POOL; k++) {
    const core = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({color: '#ffffff', toneMapped: false}));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({map: glowTex, color: COL.accent, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending}));
    core.add(halo);
    core.visible = false;
    scene.add(core);
    packets.push({core, halo});
  }
  const kindColor = {[MSG.HALO]: COL.accent, [MSG.TOKEN]: COL.trace, [MSG.GATHER]: COL.comm, [MSG.BCAST]: COL.comm, [MSG.H2D]: COL.comm, [MSG.D2H]: '#7a5af5'};
  const tmp = new THREE.Vector3();
  const WHITE = new THREE.Color('#ffffff');
  /** list: [{kind, from, to, u}] -> placed on cables / PCIe. Returns per-port activity for the switch LEDs. */
  function setPackets(list) {
    const link = new Float32Array(8);
    let k = 0;
    for (const p of list) {
      if (k >= POOL) break;
      const pk = packets[k++];
      if (p.kind === MSG.H2D || p.kind === MSG.D2H) {
        gpu.pcieAt(p.kind === MSG.H2D ? 1 - p.u : p.u, tmp);
        tmp.add(gpu.root.position);
        pk.core.scale.setScalar(0.0045);
        pk.halo.scale.setScalar(7);
      } else {
        rack.route(p.from, p.to, p.u, tmp);
        tmp.add(rack.root.position);
        pk.core.scale.setScalar(0.0036);
        pk.halo.scale.setScalar(5);
        if (p.u < 0.5) link[p.from] = 1;
        else link[p.to] = 1;
      }
      pk.core.position.copy(tmp);
      pk.halo.material.color.set(kindColor[p.kind] || COL.accent).multiplyScalar(1.2);
      pk.core.material.color.set(kindColor[p.kind] || COL.accent).lerp(WHITE, 0.45).multiplyScalar(4);
      pk.core.visible = true;
    }
    for (; k < POOL; k++) packets[k].core.visible = false;
    return link;
  }

  // ---------------------------------------------------------------- post
  const target = new THREE.WebGLRenderTarget(4, 4, {type: THREE.HalfFloatType, samples: 4});
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, 4, 4);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 0.7;
  gtao.updateGtaoMaterial({radius: 0.08, distanceExponent: 1.4, thickness: 0.5, scale: 1.0, samples: 12, distanceFallOff: 1.0, screenSpaceRadius: false});
  gtao.updatePdMaterial({lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 12});
  // the matrix cells are shaped in their vertex shader; GTAO's normal pass would draw them as unit boxes
  class Toggle extends Pass {
    constructor(fn) {
      super();
      this.needsSwap = false;
      this.fn = fn;
    }
    render() {
      this.fn();
    }
  }
  const cellsVisible = (v) => board.root.children.forEach((c) => c.isInstancedMesh && (c.visible = v));
  const hideCells = new Toggle(() => cellsVisible(false));
  const showCells = new Toggle(() => cellsVisible(true));
  composer.addPass(hideCells);
  composer.addPass(gtao);
  composer.addPass(showCells);
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.5, 0.3, 2.6);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const size = {w: 1, h: 1, pr: 1};
  let quality = QUALITY.high;
  const resize = (w, h) => {
    size.w = w;
    size.h = h;
    const pr = Math.min(quality.pr, Math.max(1, devicePixelRatio || 1) * (quality === QUALITY.hd ? 1.5 : 1));
    size.pr = pr;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    camera.aspect = w / h;
    applyShift();
  };
  // the 3D view is centred in the space the panels leave free
  const shift = {x: 0, y: 0};
  const applyShift = () => {
    camera.setViewOffset(size.w, size.h, -shift.x, -shift.y, size.w, size.h);
    camera.updateProjectionMatrix();
  };
  const setShift = (x, y) => {
    if (Math.abs(x - shift.x) < 0.5 && Math.abs(y - shift.y) < 0.5) return;
    shift.x = x;
    shift.y = y;
    applyShift();
  };
  const setQuality = (q) => {
    quality = q;
    for (const t of [composer.renderTarget1, composer.renderTarget2]) {
      t.samples = q.samples;
      t.dispose();
    }
    gtao.enabled = q.ao;
    hideCells.enabled = showCells.enabled = q.ao;
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    resize(size.w, size.h);
  };

  const v = new THREE.Vector3();
  const project = (p) => {
    v.copy(p).project(camera);
    return {x: (v.x * 0.5 + 0.5) * size.w, y: (-v.y * 0.5 + 0.5) * size.h, ok: v.z < 1 && v.z > -1};
  };

  /** Renders one frame at w x h pixels into a PNG data URL (snapshot). */
  const snapshot = (w, h) => {
    const prev = {w: size.w, h: size.h, pr: size.pr};
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(1);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    composer.render();
    const url = renderer.domElement.toDataURL('image/png');
    size.w = prev.w;
    size.h = prev.h;
    resize(prev.w, prev.h);
    return url;
  };

  return {renderer, scene, camera, composer, rack, gpu, board, room, resize, setQuality, setShift, shift, setPackets, project, snapshot, size, get quality() {
    return quality;
  }};
}

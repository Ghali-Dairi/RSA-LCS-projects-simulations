// Materials, colours and small geometry helpers shared by every part of the machine room.
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

// one accent: the thing that is computing right now
export const COL = {
  accent: '#ffad1f',
  trace: '#e0218a',
  wait: '#e5484d',
  comm: '#2f80ed',
  idle: '#3fae5a',
  off: '#3a3f46',
  ghost: '#d5d9df',
  ink: '#16191d',
};
export const RANK_COLORS = ['#2f6fdb', '#14a39a', '#7a5af5', '#3fa34d', '#d0573f', '#1fa2d6', '#a0783c', '#5c6b7a'];
const golden = 0.618033988749895;
export const smColor = (s) => '#' + new THREE.Color().setHSL((0.58 + s * golden) % 1, 0.58, 0.5).getHexString();
export const unitColor = (mode, u) => (mode === 'cuda' ? smColor(u) : RANK_COLORS[u % RANK_COLORS.length]);

const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({color, metalness, roughness, ...extra});
export const M = {
  frame: std('#2a2e35', 0.55, 0.42),
  panel: std('#34383f', 0.4, 0.55),
  chassis: std('#596069', 0.55, 0.4),
  chassisLight: std('#9aa1aa', 0.6, 0.38),
  silver: std('#c9cdd3', 0.75, 0.3),
  dark: std('#1c1e22', 0.3, 0.6),
  port: std('#08090a', 0.2, 0.9),
  pcb: std('#1f5a3a', 0.1, 0.55),
  pcbDark: std('#17291f', 0.15, 0.6),
  gold: std('#d2ac4f', 1, 0.32),
  copper: std('#b87333', 1, 0.35),
  alu: std('#bfc4cb', 0.85, 0.35),
  plastic: std('#2b2d31', 0.05, 0.5),
  rubber: std('#16171a', 0, 0.85),
  die: std('#7d838d', 0.95, 0.18),
  substrate: std('#2c3a35', 0.2, 0.5),
  table: std('#e6e8eb', 0.05, 0.6),
  tableEdge: std('#3a3f47', 0.5, 0.45),
  slate: std('#262a31', 0.2, 0.7),
  fan: std('#222428', 0.1, 0.55),
};

export function led(color = COL.off) {
  return new THREE.MeshBasicMaterial({color, toneMapped: false});
}

export function box(w, h, d, mat, x = 0, y = 0, z = 0, parent = null, r = 0) {
  const g = r > 0 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}

export function cyl(r, h, mat, x = 0, y = 0, z = 0, parent = null, seg = 24) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}

/** A canvas texture. draw(ctx, w, h) paints it. */
export function canvasTex(w, h, draw, {anisotropy = 8} = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

/** A flat label plane (text on transparent), size in metres for the height; width follows the text. */
export function textPlane(text, {h = 0.03, color = COL.ink, weight = 700, font = 'Inter', bg = null, pad = 0.25, align = 'center'} = {}) {
  const px = 128;
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = `${weight} ${px}px ${font}`;
  const tw = Math.ceil(probe.measureText(text).width + px * pad * 2);
  const th = Math.ceil(px * 1.35);
  const tex = canvasTex(tw, th, (g, w, hh) => {
    if (bg) {
      g.fillStyle = bg;
      roundRect(g, 0, 0, w, hh, hh * 0.22);
      g.fill();
    }
    g.font = `${weight} ${px}px ${font}`;
    g.fillStyle = color;
    g.textBaseline = 'middle';
    g.textAlign = align;
    g.fillText(text, align === 'center' ? w / 2 : px * pad, hh / 2 + px * 0.04);
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry((h * tw) / th, h), new THREE.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false, toneMapped: false}));
  mesh.userData.aspect = tw / th;
  return mesh;
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Brushed-metal / powder-coat style fill for bezels. */
export function brushed(g, w, h, a = '#4a5058', b = '#3a3f46') {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, a);
  gr.addColorStop(0.5, b);
  gr.addColorStop(1, a);
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 0.06;
  for (let i = 0; i < h; i += 2) {
    g.fillStyle = i % 4 ? '#ffffff' : '#000000';
    g.fillRect(0, i, w, 1);
  }
  g.globalAlpha = 1;
}

/** Honeycomb vent pattern in a rectangle. */
export function honeycomb(g, x0, y0, w, h, r = 5, color = '#16181b') {
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();
  g.fillStyle = color;
  const dx = r * 1.8;
  const dy = r * 1.56;
  for (let row = 0, y = y0; y < y0 + h + r; row++, y += dy) {
    for (let x = x0 + (row % 2 ? dx / 2 : 0); x < x0 + w + r; x += dx) {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k + Math.PI / 6;
        g.lineTo(x + Math.cos(a) * r * 0.78, y + Math.sin(a) * r * 0.78);
      }
      g.closePath();
      g.fill();
    }
  }
  g.restore();
}

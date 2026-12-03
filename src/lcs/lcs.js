// The LCS itself, exactly as the C programs compute it (src/common/lcs_common.h, src/seq/lcs_seq.c):
// the same portable 64-bit LCG for random inputs, the same recurrence, the same traceback tie rule
// (L[i-1][j] >= L[i][j-1] -> go up) and the same FNV-1a hash. So a run here prints the hash the C
// binaries print for the same -m -n -s, which is how the simulator proves it runs the real problem.
//
// Small inputs (<= 160 x 160) are solved cell by cell and every cell is displayed.
// Large inputs (up to 40000 x 40000) are solved in a Web Worker: one pass keeps a checkpoint row
// every K rows and samples the matrix on the display grid, a second pass recomputes one band of
// K rows at a time to walk the real traceback path. Memory stays O(n * m / K).

const M64 = (1n << 64n) - 1n;

/** lcs_generate(len, alphabet, seed) from lcs_common.h, bit for bit. */
export function genSeq(len, alphabet, seed) {
  const s = BigInt(alphabet.length);
  let x = (BigInt(seed) * 2862933555777941757n + 3037000493n) & M64;
  let out = '';
  for (let i = 0; i < len; i++) {
    x = (x * 6364136223846793005n + 1442695040888963407n) & M64;
    out += alphabet[Number((x >> 33n) % s)];
  }
  return out;
}

/** Y uses seed * 7919 + 1 (lcs_make_inputs). Unsigned long arithmetic on 64 bits. */
export const seedY = (seed) => ((BigInt(seed) * 7919n + 1n) & M64).toString();

/** lcs_hash: FNV-1a 32 bit, printed as 8 hex digits. */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i) & 0xff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export const GMAX = 160; // display grid side

// The body of the solver. It runs in the page for small inputs and as a Worker for large ones,
// so it is written as plain source with no imports.
const SOLVER = `
function solve(X, Y, Gi, Gj, report) {
  const m = X.length, n = Y.length;
  const x = new Uint8Array(m), y = new Uint8Array(n);
  for (let i = 0; i < m; i++) x[i] = X.charCodeAt(i);
  for (let j = 0; j < n; j++) y[j] = Y.charCodeAt(j);
  // display grid: cell (gi,gj) covers rows ra[gi]+1..ra[gi+1], cols ca[gj]+1..ca[gj+1]
  const ra = new Int32Array(Gi + 1), ca = new Int32Array(Gj + 1);
  for (let g = 0; g <= Gi; g++) ra[g] = Math.round(g * m / Gi);
  for (let g = 0; g <= Gj; g++) ca[g] = Math.round(g * n / Gj);
  const vals = new Uint16Array(Gi * Gj);        // L at the bottom-right real cell of each display cell
  const K = Math.max(1, Math.ceil(m / Gi));      // checkpoint every K rows
  const nck = Math.floor(m / K) + 1;
  const ck = new Array(nck);                     // checkpoint rows 0, K, 2K, ...
  let up = new Uint16Array(n + 1), cur = new Uint16Array(n + 1);
  ck[0] = up.slice();
  let gi = 0;
  const t0 = Date.now();
  for (let i = 1; i <= m; i++) {
    const xi = x[i - 1];
    cur[0] = 0;
    for (let j = 1; j <= n; j++) {
      if (xi === y[j - 1]) cur[j] = up[j - 1] + 1;
      else { const a = up[j], b = cur[j - 1]; cur[j] = a >= b ? a : b; }
    }
    while (gi < Gi && ra[gi + 1] === i) {
      for (let g = 0; g < Gj; g++) vals[gi * Gj + g] = cur[ca[g + 1]];
      gi++;
    }
    if (i % K === 0) ck[i / K] = cur.slice();
    const t = up; up = cur; cur = t;
    if (report && (i & 255) === 0) report(0.5 * i / m);
  }
  const length = up[n];
  // pass 2: traceback, one band of K rows at a time, recomputed from its checkpoint
  const pi = [], pj = [];                        // every position the path visits (i, j)
  let S = [];
  let i = m, j = n;
  const band = new Array(K + 1);
  for (let r = 0; r <= K; r++) band[r] = new Uint16Array(n + 1);
  let done = 0;
  while (i > 0 && j > 0) {
    const b = Math.floor((i - 1) / K), i0 = b * K;   // rows i0..i0+K are rebuilt from checkpoint b
    band[0].set(ck[b]);
    const top = Math.min(m, i0 + K);
    for (let r = i0 + 1; r <= top; r++) {
      const u = band[r - i0 - 1], c = band[r - i0], xi = x[r - 1];
      c[0] = 0;
      for (let jj = 1; jj <= n; jj++) {
        if (xi === y[jj - 1]) c[jj] = u[jj - 1] + 1;
        else { const a = u[jj], bb = c[jj - 1]; c[jj] = a >= bb ? a : bb; }
      }
    }
    while (i > i0 && j > 0) {
      pi.push(i); pj.push(j);
      if (x[i - 1] === y[j - 1]) { S.push(X[i - 1]); i--; j--; }
      else if (band[i - 1 - i0][j] >= band[i - i0][j - 1]) i--;
      else j--;
    }
    done = m - i;
    if (report) report(0.5 + 0.5 * done / m);
  }
  pi.push(i); pj.push(j);
  const lcs = S.reverse().join('');
  return {m, n, Gi, Gj, ra, ca, vals, length, lcs, pi: Int32Array.from(pi), pj: Int32Array.from(pj), ms: Date.now() - t0};
}
`;

// eslint-disable-next-line no-new-func
const solveLocal = new Function(SOLVER + '; return solve;')();

/** Solves X vs Y. Resolves to the solution; onProgress(0..1) while a worker runs. */
export function solveLCS(X, Y, onProgress) {
  const Gi = Math.min(GMAX, X.length);
  const Gj = Math.min(GMAX, Y.length);
  if (X.length * Y.length <= 400000) return Promise.resolve(solveLocal(X, Y, Gi, Gj, null));
  const src = SOLVER + `
onmessage = (e) => {
  const {X, Y, Gi, Gj} = e.data;
  const r = solve(X, Y, Gi, Gj, (p) => postMessage({progress: p}));
  postMessage({result: r}, [r.vals.buffer, r.pi.buffer, r.pj.buffer, r.ra.buffer, r.ca.buffer]);
};`;
  return new Promise((resolve, reject) => {
    let w;
    try {
      w = new Worker(URL.createObjectURL(new Blob([src], {type: 'text/javascript'})));
    } catch (err) {
      // no worker (very locked-down browser): solve on the main thread
      resolve(solveLocal(X, Y, Gi, Gj, null));
      return;
    }
    w.onmessage = (e) => {
      if (e.data.progress !== undefined) onProgress?.(e.data.progress);
      else {
        w.terminate();
        resolve(e.data.result);
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(e);
    };
    w.postMessage({X, Y, Gi, Gj});
  });
}

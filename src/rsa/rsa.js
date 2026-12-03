// rsa.js -- the actual RSA arithmetic of the C programs, re-done with BigInt so the simulator shows the same numbers
// as ./bin/rsa_seq, ./bin/rsa_mpi and ./bin/rsa_cuda for the same seed:
//   splitmix64 generator, random_start (top two bits set, odd), sieve by odd d < 2000, Miller-Rabin with the first
//   20 primes as bases, s = r^-1 mod phi, the semiprime generator of the "factor" command.
// No three.js here: the scene and the schedule read these results.
import {tr} from './lang.js';

const M64 = (1n << 64n) - 1n;

export function splitmix(seed) {
  let s = BigInt.asUintN(64, BigInt(seed));
  return () => {
    s = (s + 0x9E3779B97F4A7C15n) & M64;
    let z = s;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64;
    return z ^ (z >> 31n);
  };
}

export function modpow(b, e, m) {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

export function egcd(a, b) {
  let [r0, r1, s0, s1, t0, t1] = [a, b, 1n, 0n, 0n, 1n];
  const steps = [];
  while (r1 !== 0n) {
    const q = r0 / r1;
    steps.push(`${r0} = ${q}·${r1} + ${r0 - q * r1}`);
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return {g: r0, u: s0, v: t0, steps};
}

export function modinv(a, m) {
  const {g, u} = egcd(((a % m) + m) % m, m);
  if (g !== 1n) return null;
  return ((u % m) + m) % m;
}

const SMALL = [];
for (let d = 3; d < 2000; d += 2) SMALL.push(d);
const BASES = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n, 53n, 59n, 61n, 67n, 71n];

// random_start() of rsa_app.h: pl 32-bit limbs filled two at a time from the generator
function randomStart(pl, rng) {
  const limbs = new Array(pl).fill(0n);
  for (let i = 0; i < pl; i += 2) {
    const x = rng();
    limbs[i] = x & 0xFFFFFFFFn;
    if (i + 1 < pl) limbs[i + 1] = x >> 32n;
  }
  limbs[pl - 1] |= 0xC0000000n;
  limbs[0] |= 1n;
  let n = 0n;
  for (let i = pl - 1; i >= 0; i--) n = (n << 32n) | limbs[i];
  return n;
}

// Miller-Rabin exactly like bn.h: returns {prime, rounds} where rounds = exponentiations done before the verdict
export function millerRabin(n) {
  const nm1 = n - 1n;
  let d = nm1, s = 0;
  while (!(d & 1n)) { d >>= 1n; s++; }
  let rounds = 0;
  for (const a of BASES) {
    if (a >= nm1) break;
    rounds++;
    let x = modpow(a, d, n);
    if (x === 1n || x === nm1) continue;
    let witness = true;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === nm1) { witness = false; break; }
    }
    if (witness) return {prime: false, rounds};
  }
  return {prime: true, rounds};
}

// Every candidate start + 2k for k < count: sieve verdict (and the divisor that killed it), then Miller-Rabin for
// the survivors. Residues are updated incrementally, so 2000 candidates cost a few ms before the MR tests.
export function scanCandidates(start, count) {
  const res = SMALL.map((d) => Number(start % BigInt(d)));
  const out = [];
  for (let k = 0; k < count; k++) {
    let killer = 0;
    for (let i = 0; i < SMALL.length; i++) {
      if (res[i] === 0) { killer = SMALL[i]; break; }
    }
    for (let i = 0; i < SMALL.length; i++) { res[i] += 2; if (res[i] >= SMALL[i]) res[i] -= SMALL[i]; }
    out.push({k, killer, prime: false, rounds: 0, mr: false});
  }
  return out;
}

export function finishMR(start, cands, upto) {
  for (const c of cands) {
    if (c.k >= upto) break;
    if (c.killer || c.mr) continue;
    const r = millerRabin(start + 2n * BigInt(c.k));
    c.mr = true;
    c.prime = r.prime;
    c.rounds = r.rounds;
  }
}

// One prime search: the candidate table and the index of the smallest prime (what all three programs return).
function primeSearch(start) {
  let count = 512;
  for (;;) {
    const cands = scanCandidates(start, count);
    for (const c of cands) {
      if (c.killer) continue;
      const r = millerRabin(start + 2n * BigInt(c.k));
      c.mr = true; c.prime = r.prime; c.rounds = r.rounds;
      if (r.prime) {
        // keep a margin of candidates after the prime: the MPI master and the GPU batches look past it
        const all = scanCandidates(start, c.k + 2048);
        for (let i = 0; i <= c.k; i++) Object.assign(all[i], cands[i]);
        return {start, k: c.k, prime: start + 2n * BigInt(c.k), cands: all};
      }
    }
    count *= 2;
  }
}

// rsa_keygen(): same generator seeding, p then q, retry if p == q or gcd(r, phi) != 1
export function keygen(bits, seed, e = 65537n) {
  const pl = bits / 64;
  const rng = splitmix((BigInt(seed) * 0x100000001B3n + 12345n) & M64);
  for (let attempt = 0; attempt < 50; attempt++) {
    const P = primeSearch(randomStart(pl, rng));
    const Q = primeSearch(randomStart(pl, rng));
    if (P.prime === Q.prime) continue;
    const n = P.prime * Q.prime;
    const phi = (P.prime - 1n) * (Q.prime - 1n);
    const d = modinv(e, phi);
    if (d === null) continue;
    return {bits, seed, e, P, Q, p: P.prime, q: Q.prime, n, phi, d};
  }
  throw new Error('keygen failed');
}

// cmd_factor(): the semiprime of `bits` bits built from seed (rng = seed*7+3), so m matches the C program
export function isPrime64(n) {
  if (n < 2n) return false;
  const b = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];
  for (const p of b) { if (n === p) return true; if (n % p === 0n) return false; }
  let d = n - 1n, s = 0;
  while (!(d & 1n)) { d >>= 1n; s++; }
  for (const a of b) {
    let x = modpow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let w = true;
    for (let r = 1; r < s && w; r++) { x = (x * x) % n; if (x === n - 1n) w = false; }
    if (w) return false;
  }
  return true;
}

export function semiprime(bits, seed) {
  const rng = splitmix((BigInt(seed) * 7n + 3n) & M64);
  const hb = BigInt(Math.floor(bits / 2));
  let p0 = 0n, q0 = 0n;
  for (let which = 0; which < 2; which++) {
    let x;
    do {
      x = rng() >> (64n - hb);
      x |= (1n << (hb - 1n)) | (1n << (hb - 2n)) | 1n;
    } while (!isPrime64(x) || (which && x === p0));
    if (which) q0 = x; else p0 = x;
  }
  const m = p0 * q0;
  return {m, p: p0 < q0 ? p0 : q0, q: p0 < q0 ? q0 : p0, bits: m.toString(2).length};
}

// The course scenarios, computed (not typed in)
export function courseHello() {
  const p = 29n, q = 37n, m = p * q, phi = (p - 1n) * (q - 1n), r = 71n;
  const s = modinv(r, phi);
  const digits = [...'HELLO'].map((c) => c.charCodeAt(0)).join('');
  const blocks = [];
  for (let i = 0; i < digits.length; i += 3) blocks.push(BigInt(digits.slice(i, i + 3).padEnd(3, '0')));
  const cipher = blocks.map((b) => modpow(b, r, m));
  const back = cipher.map((c) => modpow(c, s + phi, m));
  const e2 = egcd(4090n, 453n); // course page 3: "Essayer avec p = 4090 et q = 453"
  return {name: 'HELLO', p, q, m, phi, r, s, sCourse: s + phi, plain: 'HELLO', digits, blocks, cipher, back, width: 3,
    euclid: egcd(phi, r).steps, euclid2: {steps: e2.steps, u: e2.u, v: e2.v}};
}

export function courseAlice() {
  const p = 53n, q = 97n, m = p * q, phi = (p - 1n) * (q - 1n), r = 7n;
  const s = modinv(r, phi);
  const digits = [...'JEVOUSAIME'].map((c) => String(c.charCodeAt(0) - 64).padStart(2, '0')).join('');
  const padded = digits.padStart(Math.ceil(digits.length / 3) * 3, '0');
  const blocks = [];
  for (let i = 0; i < padded.length; i += 3) blocks.push(BigInt(padded.slice(i, i + 3)));
  const cipher = blocks.map((b) => modpow(b, r, m));
  const back = cipher.map((c) => modpow(c, s, m));
  return {name: 'JEVOUSAIME', p, q, m, phi, r, s, sCourse: s, plain: 'JEVOUSAIME', digits, blocks, cipher, back, width: 4,
    euclid: egcd(phi, r).steps};
}

// your own key and message: the same method as Exercise 1 (ASCII codes, blocks of digits(m) − 1 digits)
export const MSG_OK = /^[A-Z0-9 ]+$/;
export function checkCustom(p, q, r, text) {
  const big = (v) => (/^\d+$/.test(String(v).trim()) ? BigInt(String(v).trim()) : null);
  const P = big(p), Q = big(q), Rr = big(r);
  if (P === null || Q === null || Rr === null) return tr('p, q and r must be whole numbers.', 'p, q et r doivent être des nombres entiers.');
  if (P > 1000000n || Q > 1000000n) return tr('Keep p and q below 1 000 000 so every step stays readable.', 'Gardez p et q inférieurs à 1 000 000 pour que chaque étape reste lisible.');
  if (!isPrime64(P)) return tr(`p = ${P} is not prime (${smallestFactor(P)} divides it).`, `p = ${P} n'est pas premier (divisible par ${smallestFactor(P)}).`);
  if (!isPrime64(Q)) return tr(`q = ${Q} is not prime (${smallestFactor(Q)} divides it).`, `q = ${Q} n'est pas premier (divisible par ${smallestFactor(Q)}).`);
  if (P === Q) return tr('p and q must be two different primes.', 'p et q doivent être deux nombres premiers distincts.');
  if (P * Q < 100n) return tr('m = p·q must be at least 100 (blocks of at least 2 digits).', "m = p·q doit valoir au moins 100 (blocs d'au moins 2 chiffres).");
  const phi = (P - 1n) * (Q - 1n);
  if (Rr <= 1n || Rr >= phi) return tr(`r must be between 2 and φ(m) − 1 = ${phi - 1n}.`, `r doit être compris entre 2 et φ(m) − 1 = ${phi - 1n}.`);
  if (egcd(phi, Rr).g !== 1n) return tr(`r = ${Rr} shares the factor ${egcd(phi, Rr).g} with φ(m) = ${phi}: it has no inverse. Try another r (an odd prime that does not divide φ).`,
    `r = ${Rr} a le facteur ${egcd(phi, Rr).g} en commun avec φ(m) = ${phi} : il n'a pas d'inverse. Essayez un autre r (un nombre premier impair qui ne divise pas φ).`);
  const T = String(text || '').toUpperCase();
  if (!T.trim()) return tr('Type a message.', 'Saisissez un message.');
  if (!MSG_OK.test(T)) return tr('The message may use the letters A–Z, digits and spaces.', 'Le message ne peut contenir que les lettres A–Z, des chiffres et des espaces.');
  if (T.length > 24) return tr('Keep the message to 24 characters.', 'Le message est limité à 24 caractères.');
  return null;
}
function smallestFactor(n) {
  if (n < 2n) return n;
  for (let d = 2n; d * d <= n; d++) if (n % d === 0n) return d;
  return n;
}
export function courseCustom(p, q, r, text) {
  p = BigInt(p);
  q = BigInt(q);
  r = BigInt(r);
  const m = p * q, phi = (p - 1n) * (q - 1n);
  const s = modinv(r, phi);
  const plain = String(text).toUpperCase();
  const codes = [...plain].map((c) => c.charCodeAt(0));
  const digits = codes.map((c) => String(c).padStart(2, '0')).join('');
  const bw = String(m).length - 1;               // a block of bw digits is always smaller than m
  const blocks = [];
  for (let i = 0; i < digits.length; i += bw) blocks.push(BigInt(digits.slice(i, i + bw).padEnd(bw, '0')));
  const cipher = blocks.map((b) => modpow(b, r, m));
  const back = cipher.map((c) => modpow(c, s, m));
  const digitsBack = back.map((b) => String(b).padStart(bw, '0')).join('').slice(0, digits.length);
  const decoded = (digitsBack.match(/../g) || []).map((x) => String.fromCharCode(+x)).join('');
  const e = egcd(phi, r);
  return {name: plain, p, q, m, phi, r, s, sCourse: s, plain, codes, digits, blocks, cipher, back, width: String(m).length, bw, decoded,
    euclid: e.steps, euclidUV: {u: e.u, v: e.v}};
}

export const hex = (n, max = 0) => {
  const h = n.toString(16);
  return max && h.length > max ? `${h.slice(0, max / 2)}…${h.slice(-max / 2 + 1)}` : h;
};

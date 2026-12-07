// Deterministic PRNG (mulberry32). Same seed => same stream on every machine,
// which is what makes the mock dataset and all generated outputs reproducible.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randRange(rng, min, max) {
  return min + rng() * (max - min);
}

export function randLog(rng, min, max) {
  return Math.exp(randRange(rng, Math.log(min), Math.log(max)));
}

export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

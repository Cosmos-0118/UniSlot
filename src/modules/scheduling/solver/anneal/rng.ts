/**
 * Platform-independent arithmetic for the annealer. Only IEEE-754 basic operations and 32-bit integer
 * maths are used (never Math.exp / Math.log), so a seed reproduces the same timetable on every machine.
 */

const LN2 = 0.6931471805599453

/** exp(-x) for x ≥ 0, relative error ≈ 1e-15. */
export function expNeg(x: number): number {
  if (x <= 0) return 1
  if (x > 700) return 0
  const k = Math.floor(x / LN2)
  const r = x - k * LN2
  let term = 1
  let sum = 1
  for (let i = 1; i <= 14; i++) {
    term *= -r / i
    sum += term
  }
  return sum * pow2neg(k)
}

const POW2_VIEW = new DataView(new ArrayBuffer(8))

/** Exactly 2^-k for 0 ≤ k ≤ 1022, built from the IEEE-754 exponent bits (no libm). */
function pow2neg(k: number): number {
  POW2_VIEW.setUint32(0, ((1023 - Math.min(k, 1022)) << 20) >>> 0)
  POW2_VIEW.setUint32(4, 0)
  return POW2_VIEW.getFloat64(0)
}

/** Natural logarithm for x > 0 from argument reduction plus an atanh series. */
export function ln(x: number): number {
  if (!(x > 0)) throw new RangeError('ln requires a positive argument')
  let e = 0
  while (x >= 2) {
    x *= 0.5
    e++
  }
  while (x < 1) {
    x *= 2
    e--
  }
  const z = (x - 1) / (x + 1)
  const z2 = z * z
  let term = z
  let sum = 0
  for (let k = 1; k <= 41; k += 2) {
    sum += term / k
    term *= z2
  }
  return 2 * sum + e * LN2
}

/** from·(to/from)^g, g ∈ [0,1], using only the deterministic exp/ln above. */
export function geometric(from: number, to: number, g: number): number {
  if (g <= 0) return from
  if (g >= 1) return to
  return from >= to ? from * expNeg(g * ln(from / to)) : from / expNeg(g * ln(to / from))
}

/** SplitMix32 — expands one seed into independent generator states. */
export function splitMix32(state: number): { next: () => number } {
  let s = state >>> 0
  return {
    next(): number {
      s = (s + 0x9e3779b9) >>> 0
      let z = s
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b)
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35)
      return (z ^ (z >>> 16)) >>> 0
    },
  }
}

/** Per-chain seed derived from the master seed and the chain index (independent of thread layout). */
export function chainSeed(master: number, chain: number): number {
  const sm = splitMix32((master >>> 0) ^ Math.imul(chain + 1, 0x9e3779b1))
  sm.next()
  return sm.next()
}

/** xoshiro128** — small, fast and fully specified. */
export class Xoshiro128 {
  private s0: number
  private s1: number
  private s2: number
  private s3: number

  constructor(seed: number) {
    const sm = splitMix32(seed)
    this.s0 = sm.next()
    this.s1 = sm.next()
    this.s2 = sm.next()
    this.s3 = sm.next()
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 1
  }

  /** Uniform unsigned 32-bit integer. */
  next32(): number {
    const s1 = this.s1
    const m = Math.imul(s1, 5)
    const result = Math.imul((m << 7) | (m >>> 25), 9) >>> 0
    const t = s1 << 9
    this.s2 ^= this.s0
    this.s3 ^= s1
    this.s1 ^= this.s2
    this.s0 ^= this.s3
    this.s2 ^= t
    this.s3 = (this.s3 << 11) | (this.s3 >>> 21)
    return result
  }

  /** Uniform integer in [0, bound) by multiply-shift (exact in doubles for bound < 2^21). */
  below(bound: number): number {
    return Math.floor((this.next32() * bound) / 4294967296)
  }
}

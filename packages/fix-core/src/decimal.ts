/**
 * Exact decimal arithmetic for prices and quantities. Values are bigint units at a
 * power-of-ten scale, so nothing in matching or order state touches binary floats.
 */
const DECIMAL_RE = /^([+-]?)(\d*)(?:\.(\d*))?$/;
const pow10 = (n: number): bigint => 10n ** BigInt(n);

export type Rounding = "down" | "up" | "half-up";

export class Decimal {
  readonly units: bigint;
  readonly scale: number;

  private constructor(units: bigint, scale: number) {
    this.units = units;
    this.scale = scale;
  }

  static readonly ZERO = new Decimal(0n, 0);

  static tryParse(input: string): Decimal | null {
    const m = DECIMAL_RE.exec(input);
    if (!m || (!m[2] && !m[3])) return null;
    const frac = m[3] ?? "";
    const units = BigInt((m[2] ?? "") + frac || "0");
    return new Decimal(m[1] === "-" ? -units : units, frac.length);
  }

  /** Accepts a decimal string, a bigint, or a safe integer. Fractional JS numbers are refused on purpose. */
  static of(input: string | bigint | number | Decimal): Decimal {
    if (input instanceof Decimal) return input;
    if (typeof input === "bigint") return new Decimal(input, 0);
    if (typeof input === "number") {
      if (!Number.isSafeInteger(input)) throw new TypeError(`Decimal.of(number) needs a safe integer, got ${input}`);
      return new Decimal(BigInt(input), 0);
    }
    const d = Decimal.tryParse(input);
    if (!d) throw new TypeError(`Invalid decimal: "${input}"`);
    return d;
  }

  static fromUnits(units: bigint, scale: number): Decimal {
    return new Decimal(units, scale);
  }

  private at(scale: number): bigint {
    return this.units * pow10(scale - this.scale);
  }

  add(o: Decimal): Decimal {
    const s = Math.max(this.scale, o.scale);
    return new Decimal(this.at(s) + o.at(s), s);
  }
  sub(o: Decimal): Decimal {
    const s = Math.max(this.scale, o.scale);
    return new Decimal(this.at(s) - o.at(s), s);
  }
  mul(o: Decimal): Decimal {
    return new Decimal(this.units * o.units, this.scale + o.scale);
  }
  div(o: Decimal, scale: number, rounding: Rounding = "half-up"): Decimal {
    if (o.units === 0n) throw new RangeError("Division by zero");
    let num = this.units;
    let den = o.units;
    const shift = scale - this.scale + o.scale;
    if (shift >= 0) num *= pow10(shift);
    else den *= pow10(-shift);
    return new Decimal(divRound(num, den, rounding), scale);
  }
  neg(): Decimal {
    return new Decimal(-this.units, this.scale);
  }
  abs(): Decimal {
    return this.units < 0n ? this.neg() : this;
  }
  cmp(o: Decimal): -1 | 0 | 1 {
    const s = Math.max(this.scale, o.scale);
    const a = this.at(s);
    const b = o.at(s);
    return a < b ? -1 : a > b ? 1 : 0;
  }
  eq(o: Decimal): boolean {
    return this.cmp(o) === 0;
  }
  lt(o: Decimal): boolean {
    return this.cmp(o) < 0;
  }
  lte(o: Decimal): boolean {
    return this.cmp(o) <= 0;
  }
  gt(o: Decimal): boolean {
    return this.cmp(o) > 0;
  }
  gte(o: Decimal): boolean {
    return this.cmp(o) >= 0;
  }
  isZero(): boolean {
    return this.units === 0n;
  }
  sign(): -1 | 0 | 1 {
    return this.units < 0n ? -1 : this.units > 0n ? 1 : 0;
  }
  /** Rounds to a fixed number of decimals ("down" is toward zero, "up" away from zero). */
  round(scale: number, rounding: Rounding = "half-up"): Decimal {
    if (scale >= this.scale) return new Decimal(this.at(scale), scale);
    return new Decimal(divRound(this.units, pow10(this.scale - scale), rounding), scale);
  }
  isMultipleOf(step: Decimal): boolean {
    if (step.isZero()) return false;
    const s = Math.max(this.scale, step.scale);
    return this.at(s) % step.at(s) === 0n;
  }
  /** Snaps to a multiple of `step`, e.g. a tick or lot size. */
  toStep(step: Decimal, rounding: Rounding = "half-up"): Decimal {
    return this.div(step, 0, rounding).mul(step);
  }
  static min(a: Decimal, b: Decimal): Decimal {
    return a.lte(b) ? a : b;
  }
  static max(a: Decimal, b: Decimal): Decimal {
    return a.gte(b) ? a : b;
  }
  /** Keeps the scale it was built with: "1.0850" stays "1.0850". */
  toString(): string {
    const neg = this.units < 0n;
    const digits = (neg ? -this.units : this.units).toString().padStart(this.scale + 1, "0");
    const int = this.scale ? digits.slice(0, -this.scale) : digits;
    return (neg ? "-" : "") + int + (this.scale ? "." + digits.slice(-this.scale) : "");
  }
  /** Shortest form: "400000.00" becomes "400000". */
  toPlain(): string {
    const s = this.toString();
    return this.scale ? s.replace(/\.?0+$/, "") : s;
  }
  toJSON(): string {
    return this.toString();
  }
  /** For charts and display only. */
  toNumber(): number {
    return Number(this.toString());
  }
}

function divRound(num: bigint, den: bigint, rounding: Rounding): bigint {
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const q = num / den;
  const r = num % den;
  if (r === 0n || rounding === "down") return q;
  const away = num < 0n ? -1n : 1n;
  if (rounding === "up") return q + away;
  return (r < 0n ? -r : r) * 2n >= den ? q + away : q;
}

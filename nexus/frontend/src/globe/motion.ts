export const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

type Easing = (t: number) => number;
export const easeInOut: Easing = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOut: Easing = (t) => 1 - (1 - t) ** 3;

// A number that moves to a new value over time. The owner calls `step` once per frame.
export class Tween {
  value: number;
  private from: number;
  private to: number;
  private start = 0;
  private duration = 0;
  private easing: Easing = easeInOut;

  constructor(value: number) {
    this.value = this.from = this.to = value;
  }

  get target() {
    return this.to;
  }

  go(to: number, durationMs: number, easing: Easing = easeInOut) {
    this.from = this.value;
    this.to = to;
    this.start = performance.now();
    this.duration = durationMs;
    this.easing = easing;
    if (durationMs <= 0) this.value = to;
  }

  set(value: number) {
    this.go(value, 0);
  }

  step(now: number) {
    if (this.value === this.to) return;
    const t = this.duration > 0 ? clamp((now - this.start) / this.duration, 0, 1) : 1;
    this.value = t === 1 ? this.to : mix(this.from, this.to, this.easing(t));
  }
}

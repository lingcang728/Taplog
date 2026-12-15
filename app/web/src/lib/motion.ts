/**
 * One set of springs for the whole app, the same as MotionKit in the team's macOS player:
 * each kind of change has a perceived duration and a bounce, as in SwiftUI's Spring(duration:bounce:).
 *
 * Motion's own `visualDuration` maps duration differently, so the springs are handed over as
 * stiffness and damping worked out with Apple's formula. The curves then match MotionKit's.
 */
export const TOKENS = {
  microInteraction: [0.18, 0],
  control: [0.3, 0.04],
  layout: [0.46, 0.06],
  navigation: [0.56, 0.05],
  gestureSettle: [0.4, 0.14],
  emphasis: [0.4, 0.18],
  contentReplacement: [0.24, 0],
  backgroundTransition: [0.68, 0],
} as const;
export type Token = keyof typeof TOKENS;

export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A token tuned for one place, as MotionKit's phaseSpec(for:duration:bounce:) does. */
export interface Tune {
  duration?: number;
  bounce?: number;
}

/**
 * Tunings for this app, after the team player's (pop-outs on the control spring, items 45 ms apart,
 * folding back without bounce at 0.7 of the time; panes on emphasis / navigation).
 * The bounce is kept just under what the eye reads as a bounce: enough that the motion carries its speed
 * and settles like a real object, not enough to see it swing back.
 */
export const POP: [Token, Tune] = ["control", { bounce: 0.1 }];
export const POP_BACK: [Token, Tune] = ["control", { duration: 0.21, bounce: 0 }];
export const STAGGER = 0.045;
export const PANE_OPEN: [Token, Tune] = ["emphasis", { duration: 0.46, bounce: 0.08 }];
export const PANE_CLOSE: [Token, Tune] = ["navigation", { duration: 0.34, bounce: 0 }];
export const ARRIVE: [Token, Tune] = ["navigation", { duration: 0.5, bounce: 0.06 }];

function constants(token: Token, tune: Tune = {}) {
  const d = tune.duration ?? TOKENS[token][0];
  const bounce = tune.bounce ?? TOKENS[token][1];
  const stiffness = (2 * Math.PI / d) ** 2;
  const damping = bounce >= 0 ? (4 * Math.PI * (1 - bounce)) / d : (4 * Math.PI) / (d * (1 + bounce));
  return { stiffness, damping, mass: 1 };
}

/** A Motion transition for one token. With reduced motion, a short fade-like tween, as MotionKit does. */
export function spring(token: Token | [Token, Tune], delay = 0) {
  if (reduced()) return { duration: 0.15, ease: "linear" as const, delay };
  const [t, tune] = Array.isArray(token) ? token : [token, {}];
  return { type: "spring" as const, ...constants(t, tune), delay };
}

/**
 * A spring for values we draw ourselves (the overview lines, the time handle). Changing the target in
 * the middle keeps the current speed, so a quick change of mind bends the motion instead of restarting it.
 */
export class Spring {
  velocity = 0;
  private k: number;
  private c: number;
  constructor(public value: number, public target = value, token: Token | [Token, Tune] = "layout") {
    const [t, tune] = Array.isArray(token) ? token : [token, {}];
    ({ stiffness: this.k, damping: this.c } = constants(t, tune));
  }
  set(target: number, jump = false) {
    this.target = target;
    if (jump || reduced()) (this.value = target), (this.velocity = 0);
  }
  /** Advance by dt seconds. Returns true while still moving. */
  step(dt: number): boolean {
    const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = Math.min(dt, 0.064) / steps;
    for (let i = 0; i < steps; i++) {
      const a = -this.k * (this.value - this.target) - this.c * this.velocity;
      this.velocity += a * h;
      this.value += this.velocity * h;
    }
    const moving = Math.abs(this.value - this.target) > 0.002 * Math.max(1, Math.abs(this.target)) || Math.abs(this.velocity) > 0.01;
    if (!moving) (this.value = this.target), (this.velocity = 0);
    return moving;
  }
}

/**
 * Sample a spring's 0→1 curve at 60 Hz until it settles. Shared by CSS `linear()` easings and
 * multi-axis WAAPI keyframe paths (e.g. zoom open/close).
 */
export function springSamples(token: Token | [Token, Tune]): { points: number[]; duration: number } {
  if (reduced()) return { points: [0, 1], duration: 150 };
  const [t, tune] = Array.isArray(token) ? token : [token, {}];
  const { stiffness: k, damping: c } = constants(t, tune);
  let x = 0;
  let v = 0;
  const points = [0];
  let time = 0;
  while (time < 3) {
    for (let i = 0; i < 4; i++) {
      const a = -k * (x - 1) - c * v;
      v += a / 240;
      x += v / 240;
    }
    time += 1 / 60;
    points.push(x);
    if (Math.abs(1 - x) < 0.001 && Math.abs(v) < 0.02) break;
  }
  points[points.length - 1] = 1;
  return { points, duration: Math.round(time * 1000) };
}

/**
 * A spring as a CSS easing (linear() through the spring's own curve) and its duration, for animations
 * the browser runs by itself with element.animate. Such animations keep going while the page is busy.
 */
export function springCss(token: Token | [Token, Tune]): { easing: string; duration: number } {
  if (reduced()) return { easing: "linear", duration: 150 };
  const { points, duration } = springSamples(token);
  return { easing: `linear(${points.map((n) => +n.toFixed(4)).join(", ")})`, duration };
}

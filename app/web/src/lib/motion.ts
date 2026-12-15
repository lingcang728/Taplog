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

function constants(token: Token) {
  const [d, bounce] = TOKENS[token];
  const stiffness = (2 * Math.PI / d) ** 2;
  const damping = bounce >= 0 ? (4 * Math.PI * (1 - bounce)) / d : (4 * Math.PI) / (d * (1 + bounce));
  return { stiffness, damping, mass: 1 };
}

/** A Motion transition for one token. With reduced motion, a short fade-like tween, as MotionKit does. */
export function spring(token: Token, delay = 0) {
  if (reduced()) return { duration: 0.15, ease: "linear" as const, delay };
  return { type: "spring" as const, ...constants(token), delay };
}

/**
 * A spring for values we draw ourselves (the overview lines, the time handle). Changing the target in
 * the middle keeps the current speed, so a quick change of mind bends the motion instead of restarting it.
 */
export class Spring {
  velocity = 0;
  private k: number;
  private c: number;
  constructor(public value: number, public target = value, token: Token = "layout") {
    ({ stiffness: this.k, damping: this.c } = constants(token));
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

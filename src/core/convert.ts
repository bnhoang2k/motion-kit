export interface Physics {
  mass: 1;
  stiffness: number;
  damping: number;
  dampingRatio: number;
  /** Undamped angular frequency, rad/s. */
  w0: number;
}

const MIN_DAMPING = 0.05;

/**
 * Motion's mapping from (visualDuration, bounce) to a spring.
 * Source: motion-dom src/animation/generators/spring.ts (main @ 790a654).
 * Exact for bounce from 0 to just under 1, which covers motion-kit's 0 to 0.4 (UI feels) and 0 to 0.8 (film feels).
 */
export function toPhysics(visualDuration: number, bounce: number): Physics {
  if (bounce < 0) throw new RangeError("bounce must be 0 or more, got " + bounce);
  // 0 would give an infinite frequency, and infinity times 0 is NaN at the first instant of the move.
  if (!(Number.isFinite(visualDuration) && visualDuration > 0)) {
    throw new RangeError("visualDuration must be a finite number above 0, got " + visualDuration);
  }
  const w0 = (2 * Math.PI) / (1.2 * visualDuration);
  const dampingRatio = Math.max(1 - bounce, MIN_DAMPING);
  const stiffness = w0 * w0;
  return { mass: 1, stiffness, damping: 2 * dampingRatio * Math.sqrt(stiffness), dampingRatio, w0 };
}

/** The inverse of toPhysics, for presets written as stiffness and damping (mass 1). */
export function fromPhysics(stiffness: number, damping: number): { visualDuration: number; bounce: number } {
  const w0 = Math.sqrt(stiffness);
  if (damping > 2 * w0 + 1e-9) {
    const ratio = damping / (2 * w0);
    throw new RangeError(
      "overdamped spring (damping ratio " + ratio.toFixed(3) + " > 1) is outside motion-kit's bounce range (0 to 0.4, or 0.8 on a film feel)",
    );
  }
  return { visualDuration: (2 * Math.PI) / (1.2 * w0), bounce: Math.max(0, 1 - damping / (2 * w0)) };
}

/** SwiftUI's duration is the undamped period, 2π/w0, so it is 1.2 × Motion's visualDuration. */
export const fromAppleDuration = (duration: number): number => duration / 1.2;
export const toAppleDuration = (visualDuration: number): number => visualDuration * 1.2;

export type RotationPhase = "idle" | "rotating";

export interface FocusDeckState {
  hasMultipleTasks: boolean;
  canRotate: boolean;
}

export interface DeckCardTransform {
  tx: number;
  ty: number;
  rot: number;
  scale: number;
  zIndex: number;
}

export function getFocusDeckState(params: {
  queuedCount: number;
  busy: boolean;
  isRotating: boolean;
}): FocusDeckState {
  const hasMultipleTasks = params.queuedCount >= 2;
  return {
    hasMultipleTasks,
    canRotate: hasMultipleTasks && !params.busy && !params.isRotating,
  };
}

/**
 * Computes progressive transform and stacking order for every activity in the active queue.
 * Index 0 is always the upright front card; indices 1..N-1 fan outward behind with
 * progressively reduced scale and bounded spacing so any queue size remains visible.
 */
export function computeDeckCardTransform(
  index: number,
  total: number
): DeckCardTransform {
  if (total <= 1 || index <= 0) {
    return {
      tx: 0,
      ty: 0,
      rot: 0,
      scale: 1,
      zIndex: Math.max(10, total + 10),
    };
  }

  const behindCount = total - 1;
  const progress = index / behindCount; // (0, 1]
  const side = index % 2 === 1 ? -1 : 1;

  // Progressively shrink scale down to at least 0.82 as queue grows
  const maxScaleDrop = Math.min(0.18, behindCount * 0.018);
  const scale = Number((1 - progress * maxScaleDrop).toFixed(4));

  // Progressive vertical lift so every stacked card's top arc peeks cleanly within bounds
  const maxLiftY = Math.min(34, 12 + behindCount * 3.2);
  const ty = Number((-(8 + progress * maxLiftY)).toFixed(2));

  // Alternating horizontal fan that stays compact as queue grows
  const lateralReach = Math.max(14, 28 - progress * Math.min(13, behindCount * 1.6));
  const tx = Number((side * lateralReach).toFixed(2));

  // Alternating fan angle
  const angle = Math.max(3.5, 7 - progress * Math.min(3, behindCount * 0.35));
  const rot = Number((side * angle).toFixed(2));

  return {
    tx,
    ty,
    rot,
    scale,
    zIndex: total + 10 - index,
  };
}

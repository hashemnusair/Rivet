// Wheel events have no gesture-end flag. Track time from the last accepted
// step separately from the quiet gap between events, so continued scrolling
// can advance even when the device never pauses.
export function createJourneyWheel() {
  let lastEvent = -Infinity;
  let lastStep = -Infinity;
  let direction = 0;
  let previous = 0;
  let peak = 0;
  let distance = 0;
  let steadyDistance = 0;

  return function shouldStep(delta: number, now: number) {
    const gap = now - lastEvent;
    const elapsed = now - lastStep;
    const magnitude = Math.abs(delta);
    const sign = Math.sign(delta);
    lastEvent = now;

    if (gap >= 140 || sign !== direction) {
      direction = sign;
      lastStep = -Infinity;
      previous = peak = distance = steadyDistance = 0;
    }
    distance += magnitude;
    // Continued pressure can settle at a much lower speed than the initial
    // flick. Discard the distance accumulated during rapid deceleration.
    steadyDistance = magnitude < previous * 0.8 ? 0 : steadyDistance + magnitude;

    // A detented wheel repeats the same large delta. A fresh trackpad
    // stroke accelerates again after the previous stroke has tapered off.
    const tick = gap >= 45 && magnitude >= 32 && magnitude === previous;
    const renewed = elapsed >= 90 && previous < peak * 0.6 && magnitude >= Math.max(6, previous * 1.5);
    const sustained = elapsed >= 360 && steadyDistance >= 48 && magnitude >= previous;
    const first = lastStep === -Infinity && distance >= 4;
    previous = magnitude;
    peak = Math.max(peak, magnitude);
    if (!first && !tick && !renewed && !sustained) return false;

    lastStep = now;
    peak = magnitude;
    distance = steadyDistance = 0;
    return true;
  };
}

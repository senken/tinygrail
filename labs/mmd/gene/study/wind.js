import * as T from "three";

// Shared by hair (head space) and fabric (pattern space). Direction is
// relative to the screen. Distances are converted to the same wind field.
export function windField() {
  const axis = new T.Vector3(),
    up = new T.Vector3(),
    across = new T.Vector3();
  let gust, strength, time;
  return {
    orient(inverse, options) {
      const a = T.MathUtils.degToRad(options.direction);
      axis.set(Math.cos(a), 0, -Math.sin(a)).transformDirection(inverse);
      up.set(0, 1, 0).transformDirection(inverse);
      across.crossVectors(axis, up);
      strength = options.wind;
      gust = options.gust;
    },
    sample(seconds) {
      time = seconds;
    },
    // Delay the wave at free ends. Nearby sheets see related pressures.
    apply(velocity, point, weight, impulse, scale = 1) {
      const phase = time - (point.dot(axis) * scale) / 1450 - weight * 0.16;
      const ripple = Math.sin(6.1 * phase + point.y * scale * 0.003);
      const pressure = 1 + gust * (0.55 * Math.sin(2.6 * phase) + 0.32 * ripple);
      const force = impulse * strength * weight;
      velocity
        .addScaledVector(axis, force * pressure)
        .addScaledVector(up, force * (0.14 + gust * 0.23 * ripple))
        .addScaledVector(across, force * gust * 0.21 * Math.sin(4.4 * phase));
    },
  };
}

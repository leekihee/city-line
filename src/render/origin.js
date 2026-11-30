// Floating origin. The line runs forever along +Z, so everything is drawn relative to a point that jumps
// forward in 1024 m steps (which every world-space texture tile divides, so nothing visibly moves).
import { ORIGIN_STEP } from '../world/config.js';

export function createOrigin() {
  const anchored = new Map();   // Object3D -> true world z
  const listeners = [];
  let z = 0;

  function place(object, trueZ) {
    object.position.z = trueZ - z;
    object.updateMatrix();
    object.updateMatrixWorld(true);
  }

  return {
    get z() { return z; },
    /** Keep `object` at true world depth `trueZ`. Returns the object. */
    anchor(object, trueZ) {
      anchored.set(object, trueZ);
      place(object, trueZ);
      return object;
    },
    release(object) { anchored.delete(object); },
    onShift(fn) { listeners.push(fn); },
    update(focusZ) {
      const next = Math.floor(focusZ / ORIGIN_STEP) * ORIGIN_STEP;
      if (next === z) return false;
      const delta = next - z;
      z = next;
      for (const [object, trueZ] of anchored) place(object, trueZ);
      for (const fn of listeners) fn(z, delta);
      return true;
    },
  };
}

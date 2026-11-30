// One call builds the whole deterministic world description.
import { createNoise } from '../core/noise.js';
import { createLayout } from './layout.js';
import { createRoad } from './road.js';
import { SEED } from './config.js';

export function createWorld(seed = SEED) {
  const noise = createNoise(seed);
  const layout = createLayout(seed);
  const road = createRoad(layout, noise);
  return { seed, noise, layout, road };
}

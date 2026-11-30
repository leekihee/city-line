// Every global uniform lives in the render group. Plain uniform() values read by scene.fogNode or by
// static meshes are uploaded once and then freeze (verified on r187), so always create globals with g().
import { uniform, renderGroup } from 'three/tsl';

export const g = (value) => uniform(value).setGroup(renderGroup);

export const LAYER = {
  MAIN: 0,
  NO_REFLECT: 1,   // skipped by the lake mirror (grass, particles, water itself, interiors)
};

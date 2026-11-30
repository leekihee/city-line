// World-wide constants shared by every system. Metres throughout; Z is the direction of travel.
import { deg } from '../core/math.js';

export const SEED = 2046;
export const CHUNK_LEN = 160;            // metres of boulevard per streamed chunk
export const ORIGIN_STEP = 1024;         // floating origin snaps by this; world-space patterns tile in a divisor of it
export const LAYOUT_BEGIN_Z = -3000;
export const START_Z = 600;

// One sun drives sky, light, shadows and haze. Azimuth from +Z (direction of travel) toward +X.
// Low and a little to the left of the way ahead, so it pours down the cross streets and rakes the avenue.
export const SUN_AZIMUTH = deg(34);
export const SUN_DIR_XZ = [Math.sin(SUN_AZIMUTH), Math.cos(SUN_AZIMUTH)];

// The boulevard cross-section, as lateral offsets u from the centre line (+u toward +X).
// Traffic keeps to the right, which for travel along +Z is the -X side.
export const LANE_W = 3.4;
export const LANES = 3;                              // each way
export const MEDIAN = 0.5;                           // half-width of the double yellow line strip
export const ROAD_HALF = MEDIAN + LANES * LANE_W;    // kerb line
export const KERB_H = 0.16;
export const WALK_W = 6.5;                           // pavement width
export const WALK_OUT = ROAD_HALF + WALK_W;          // back of the pavement
export const LOT_START = WALK_OUT + 1.5;             // nearest building line
export const CITY_HALF_W = 420;                      // streamed blocks reach this far each side
export const FAR_HALF_W = 1800;                      // distant skyline band

/** Lane centre for lane i (0 = nearest the centre) on side dir (+1 = our way, -1 = oncoming). */
export const laneU = (i, dir) => -dir * (MEDIAN + LANE_W * (i + 0.5));

export const LAMP_SPACING = 32;          // street lamps along each kerb (staggered side to side)
export const LAMP_U = ROAD_HALF + 0.7;
export const TREE_SPACING = 9;
export const TREE_U = ROAD_HALF + 2.0;

export const CROSS_HALF = 8.5;           // half-width of a cross street's carriageway
export const RIVER_DECK_Y = 0;           // the bridge deck stays level with the avenue
export const RIVER_WATER_Y = -9;

import { MAPS } from '../../shared/constants/maps.ts';
import {
  PLAYER_EYE_STAND,
  buildBarrierColliders,
  getRampSurfaceY,
  raycastWorld,
} from '../../shared/physics/collision.ts';
import type {
  AABBCollider,
  ActiveAbilityObject,
  BotDifficulty,
  MapId,
  MapSpec,
} from '../../shared/types/game.ts';

export interface NavWaypoint {
  id: string;
  x: number;
  z: number;
  neighbors: string[];
  tag?: 'atk_spawn' | 'def_spawn' | 'site_a' | 'site_b' | 'mid' | 'choke_a' | 'choke_b';
}

export interface BotDifficultyProfile {
  difficulty: BotDifficulty;
  reactionMs: number;
  aimJitterRad: number;
  headshotChance: number;
  burstMin: number;
  burstMax: number;
  fireCooldownScale: number;
  utilityChance: number;
  strafeStrength: number;
  fovCos: number;
  turnSpeedScale: number;
}

export const BOT_DIFFICULTY_PROFILES: Record<BotDifficulty, BotDifficultyProfile> = {
  easy: {
    difficulty: 'easy',
    reactionMs: 1600,
    aimJitterRad: 0.42,
    headshotChance: 0.005,
    burstMin: 1,
    burstMax: 2,
    fireCooldownScale: 4.8,
    utilityChance: 0.02,
    strafeStrength: 0.08,
    fovCos: 0.65,
    turnSpeedScale: 2.8,
  },
  medium: {
    difficulty: 'medium',
    reactionMs: 1150,
    aimJitterRad: 0.28,
    headshotChance: 0.02,
    burstMin: 1,
    burstMax: 3,
    fireCooldownScale: 3.2,
    utilityChance: 0.1,
    strafeStrength: 0.2,
    fovCos: 0.45,
    turnSpeedScale: 4.5,
  },
  hard: {
    difficulty: 'hard',
    reactionMs: 780,
    aimJitterRad: 0.16,
    headshotChance: 0.05,
    burstMin: 2,
    burstMax: 4,
    fireCooldownScale: 2.1,
    utilityChance: 0.25,
    strafeStrength: 0.35,
    fovCos: 0.25,
    turnSpeedScale: 6.5,
  },
};

export const BOT_CALLSIGNS: string[] = [
  'Specter',
  'Riptide',
  'Kodiak',
  'Vesper',
  'Talon',
  'Cobalt',
  'Cipher',
  'Stryker',
  'Orion',
  'Zephyr',
  'Atlas',
  'Mirage',
];

function makeBaseWaypoints(aSiteZ: number, bSiteZ: number): NavWaypoint[] {
  return [
    { id: 'atk_c', x: 0, z: 29, neighbors: ['atk_w', 'atk_e', 'atk_a_far', 'atk_b_far'], tag: 'atk_spawn' },
    { id: 'atk_w', x: -6.5, z: 22.5, neighbors: ['atk_c', 'mid_s_w', 'atk_a_far'] },
    { id: 'atk_e', x: 6.5, z: 22.5, neighbors: ['atk_c', 'mid_s_e', 'atk_b_far'] },
    { id: 'atk_a_far', x: -24, z: 24, neighbors: ['atk_c', 'atk_w', 'a_main_s'] },
    { id: 'a_main_s', x: -25.5, z: 13, neighbors: ['atk_a_far', 'a_portal'], tag: 'choke_a' },
    { id: 'a_portal', x: -25.5, z: 6, neighbors: ['a_main_s', 'a_entry'] },
    { id: 'a_entry', x: -24.5, z: -1, neighbors: ['a_portal', 'a_site_e', 'a_site_n', 'a_link_s'] },
    { id: 'a_link_s', x: -18, z: -5.5, neighbors: ['a_entry', 'a_site_e', 'mid_a_link'] },
    { id: 'a_site_e', x: -22.5, z: -10, neighbors: ['a_entry', 'a_link_s', 'a_site_n'], tag: 'site_a' },
    { id: 'a_site_n', x: -25.5, z: Math.min(-15.5, aSiteZ - 5.5), neighbors: ['a_entry', 'a_site_e', 'def_a'] },
    { id: 'def_a', x: -21, z: -25, neighbors: ['a_site_n', 'def_w'] },
    { id: 'mid_s_w', x: -6.5, z: 11.5, neighbors: ['atk_w', 'mid_c_w', 'mid_s_e'], tag: 'mid' },
    { id: 'mid_s_e', x: 6.5, z: 11.5, neighbors: ['atk_e', 'mid_c_e', 'mid_s_w'], tag: 'mid' },
    { id: 'mid_c_w', x: -6.5, z: -1, neighbors: ['mid_s_w', 'mid_a_link', 'mid_n_w'], tag: 'mid' },
    { id: 'mid_c_e', x: 6.5, z: -1, neighbors: ['mid_s_e', 'mid_b_link', 'mid_n_e'], tag: 'mid' },
    { id: 'mid_a_link', x: -9.5, z: -5.5, neighbors: ['mid_c_w', 'a_link_s', 'mid_n_w'] },
    { id: 'mid_b_link', x: 9.5, z: -5.5, neighbors: ['mid_c_e', 'b_link_s', 'mid_n_e'] },
    { id: 'mid_n_w', x: -6.5, z: -14, neighbors: ['mid_c_w', 'mid_a_link', 'def_w', 'mid_n_e'] },
    { id: 'mid_n_e', x: 6.5, z: -14, neighbors: ['mid_c_e', 'mid_b_link', 'def_e', 'mid_n_w'] },
    { id: 'atk_b_far', x: 24, z: 24, neighbors: ['atk_c', 'atk_e', 'b_main_s'] },
    { id: 'b_main_s', x: 26, z: 13.5, neighbors: ['atk_b_far', 'b_portal'], tag: 'choke_b' },
    { id: 'b_portal', x: 26.5, z: 6.8, neighbors: ['b_main_s', 'b_entry'] },
    { id: 'b_entry', x: 25.5, z: -1, neighbors: ['b_portal', 'b_site_w', 'b_site_n', 'b_link_s'] },
    { id: 'b_link_s', x: 18, z: -5.5, neighbors: ['b_entry', 'b_site_w', 'mid_b_link'] },
    { id: 'b_site_w', x: 22.5, z: -10, neighbors: ['b_entry', 'b_link_s', 'b_site_n'], tag: 'site_b' },
    { id: 'b_site_n', x: 25.5, z: Math.min(-15.5, bSiteZ - 5), neighbors: ['b_entry', 'b_site_w', 'def_b'] },
    { id: 'def_b', x: 21, z: -25, neighbors: ['b_site_n', 'def_e'] },
    { id: 'def_w', x: -7, z: -26, neighbors: ['def_c', 'mid_n_w', 'def_a'], tag: 'def_spawn' },
    { id: 'def_e', x: 7, z: -26, neighbors: ['def_c', 'mid_n_e', 'def_b'], tag: 'def_spawn' },
    { id: 'def_c', x: 0, z: -29, neighbors: ['def_w', 'def_e'], tag: 'def_spawn' },
  ];
}

export const MAP_NAV_GRAPHS: Record<MapId, NavWaypoint[]> = {
  helios_foundry: makeBaseWaypoints(-10, -10),
  vespera_quay: makeBaseWaypoints(-9.5, -10.5),
  kharak_array: makeBaseWaypoints(-10.5, -11),
};

// ============================================================================
// High-Precision Baked 2D NavGrid + A* + String-Pulling + Cover Finder
// ============================================================================

const CELL_SIZE = 1.0;
const WALL_MARGIN = 0.56; // Slightly larger than PLAYER_RADIUS (0.42) to keep bots off wall edges
const STEP_HEIGHT_MAX = 0.62;

export interface NavPoint {
  x: number;
  z: number;
}

interface NavGrid {
  mapId: MapId;
  minX: number;
  minZ: number;
  cols: number;
  rows: number;
  walkable: Uint8Array;
  floorY: Float32Array;
  clearance: Uint8Array;
  roamPoints: NavPoint[];
}

const NAV_GRID_CACHE = new Map<MapId, NavGrid>();

// Reusable A* scratch buffers (single-threaded server tick, zero per-query allocations)
const MAX_CELLS = 85 * 75;
const astarG = new Float32Array(MAX_CELLS);
const astarParent = new Int32Array(MAX_CELLS);
const astarState = new Uint8Array(MAX_CELLS); // 0=unvisited, 1=open, 2=closed
const heapIdx = new Int32Array(MAX_CELLS);
const heapF = new Float32Array(MAX_CELLS);
let heapSize = 0;

function heapPush(cell: number, f: number): void {
  let i = heapSize++;
  heapIdx[i] = cell;
  heapF[i] = f;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heapF[p] <= heapF[i]) break;
    const ti = heapIdx[p];
    const tf = heapF[p];
    heapIdx[p] = heapIdx[i];
    heapF[p] = heapF[i];
    heapIdx[i] = ti;
    heapF[i] = tf;
    i = p;
  }
}

function heapPop(): number {
  const top = heapIdx[0];
  heapSize--;
  if (heapSize > 0) {
    heapIdx[0] = heapIdx[heapSize];
    heapF[0] = heapF[heapSize];
    let i = 0;
    while (true) {
      const l = i * 2 + 1;
      const r = l + 1;
      let smallest = i;
      if (l < heapSize && heapF[l] < heapF[smallest]) smallest = l;
      if (r < heapSize && heapF[r] < heapF[smallest]) smallest = r;
      if (smallest === i) break;
      const ti = heapIdx[i];
      const tf = heapF[i];
      heapIdx[i] = heapIdx[smallest];
      heapF[i] = heapF[smallest];
      heapIdx[smallest] = ti;
      heapF[smallest] = tf;
      i = smallest;
    }
  }
  return top;
}

function boxesTouchOrOverlapXZ(a: AABBCollider, b: AABBCollider, pad = 0.6): boolean {
  return (
    a.minX - pad <= b.maxX &&
    a.maxX + pad >= b.minX &&
    a.minZ - pad <= b.maxZ &&
    a.maxZ + pad >= b.minZ
  );
}

function buildNavGrid(map: MapSpec): NavGrid {
  const cols = Math.round((map.bounds.maxX - map.bounds.minX) / CELL_SIZE);
  const rows = Math.round((map.bounds.maxZ - map.bounds.minZ) / CELL_SIZE);
  const total = cols * rows;

  const walkable = new Uint8Array(total);
  const floorY = new Float32Array(total);
  const clearance = new Uint8Array(total);

  const ramps = map.colliders.filter((c) => c.isRamp);
  // Only large platforms connected to a ramp are walkable elevated surfaces
  const platforms = map.colliders.filter(
    (c) =>
      !c.isRamp &&
      c.minY <= 0.1 &&
      c.maxY >= 0.8 &&
      c.maxY <= 2.6 &&
      ramps.some((r) => boxesTouchOrOverlapXZ(c, r, 0.75))
  );
  const platformIds = new Set(platforms.map((p) => p.id));

  for (let gz = 0; gz < rows; gz++) {
    const wz = map.bounds.minZ + (gz + 0.5) * CELL_SIZE;
    for (let gx = 0; gx < cols; gx++) {
      const wx = map.bounds.minX + (gx + 0.5) * CELL_SIZE;
      const idx = gz * cols + gx;

      if (
        wx < map.bounds.minX + WALL_MARGIN ||
        wx > map.bounds.maxX - WALL_MARGIN ||
        wz < map.bounds.minZ + WALL_MARGIN ||
        wz > map.bounds.maxZ - WALL_MARGIN
      ) {
        walkable[idx] = 0;
        continue;
      }

      // 1. Check ramps & walkable elevated platforms for floor elevation
      let cellFloor = 0;
      let onRamp = false;
      for (const r of ramps) {
        const ry = getRampSurfaceY(r, wx, wz);
        if (ry !== null && ry > cellFloor) {
          cellFloor = ry;
          onRamp = true;
        }
      }
      if (!onRamp) {
        for (const plat of platforms) {
          if (wx >= plat.minX && wx <= plat.maxX && wz >= plat.minZ && wz <= plat.maxZ) {
            if (plat.maxY > cellFloor) cellFloor = plat.maxY;
          }
        }
      }
      floorY[idx] = cellFloor;

      // 2. Check static colliders blocking this cell at cellFloor height
      let blocked = false;
      for (const c of map.colliders) {
        if (c.isRamp) continue;
        // Overhead lintel/ceiling high enough to walk underneath
        if (c.minY >= cellFloor + 1.65) continue;
        // Surface we are standing on or below our step tolerance
        if (c.maxY <= cellFloor + 0.45) continue;
        // Smooth transition from top of ramp onto its connected platform
        if (onRamp && platformIds.has(c.id) && Math.abs(cellFloor - c.maxY) <= 0.65) {
          continue;
        }

        if (
          wx >= c.minX - WALL_MARGIN &&
          wx <= c.maxX + WALL_MARGIN &&
          wz >= c.minZ - WALL_MARGIN &&
          wz <= c.maxZ + WALL_MARGIN
        ) {
          blocked = true;
          break;
        }
      }
      walkable[idx] = blocked ? 0 : 1;
    }
  }

  // 3. Compute wall clearance distance (0..4) using multi-source BFS
  const q = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;
  clearance.fill(255);
  for (let i = 0; i < total; i++) {
    if (walkable[i] === 0) {
      clearance[i] = 0;
      q[qTail++] = i;
    }
  }
  while (qHead < qTail) {
    const cur = q[qHead++];
    const cVal = clearance[cur];
    if (cVal >= 4) continue;
    const gx = cur % cols;
    const gz = (cur / cols) | 0;
    const nextVal = cVal + 1;
    if (gx > 0 && clearance[cur - 1] > nextVal) {
      clearance[cur - 1] = nextVal;
      q[qTail++] = cur - 1;
    }
    if (gx + 1 < cols && clearance[cur + 1] > nextVal) {
      clearance[cur + 1] = nextVal;
      q[qTail++] = cur + 1;
    }
    if (gz > 0 && clearance[cur - cols] > nextVal) {
      clearance[cur - cols] = nextVal;
      q[qTail++] = cur - cols;
    }
    if (gz + 1 < rows && clearance[cur + cols] > nextVal) {
      clearance[cur + cols] = nextVal;
      q[qTail++] = cur + cols;
    }
  }

  // 4. Sample distributed walkable tactical roam points (minimum 6.5m spacing, good clearance)
  const roamPoints: NavPoint[] = [];
  for (let gz = 4; gz < rows - 4; gz += 4) {
    for (let gx = 4; gx < cols - 4; gx += 4) {
      const idx = gz * cols + gx;
      if (walkable[idx] === 0 || clearance[idx] < 2) continue;
      const wx = map.bounds.minX + (gx + 0.5) * CELL_SIZE;
      const wz = map.bounds.minZ + (gz + 0.5) * CELL_SIZE;
      let tooClose = false;
      for (const rp of roamPoints) {
        if ((rp.x - wx) * (rp.x - wx) + (rp.z - wz) * (rp.z - wz) < 38) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        roamPoints.push({ x: wx, z: wz });
      }
    }
  }

  return {
    mapId: map.id,
    minX: map.bounds.minX,
    minZ: map.bounds.minZ,
    cols,
    rows,
    walkable,
    floorY,
    clearance,
    roamPoints,
  };
}

export function getNavGrid(mapId: MapId): NavGrid {
  let grid = NAV_GRID_CACHE.get(mapId);
  if (!grid) {
    const map = MAPS[mapId] ?? MAPS.helios_foundry;
    grid = buildNavGrid(map);
    NAV_GRID_CACHE.set(mapId, grid);
  }
  return grid;
}

function worldToCell(grid: NavGrid, x: number, z: number): { gx: number; gz: number } {
  const gx = Math.max(0, Math.min(grid.cols - 1, Math.floor((x - grid.minX) / CELL_SIZE)));
  const gz = Math.max(0, Math.min(grid.rows - 1, Math.floor((z - grid.minZ) / CELL_SIZE)));
  return { gx, gz };
}

function cellToWorld(grid: NavGrid, gx: number, gz: number): NavPoint {
  return {
    x: grid.minX + (gx + 0.5) * CELL_SIZE,
    z: grid.minZ + (gz + 0.5) * CELL_SIZE,
  };
}

function isBlockedByDynamic(
  wx: number,
  wz: number,
  cellY: number,
  dynamicBlocks: AABBCollider[]
): boolean {
  for (const b of dynamicBlocks) {
    if (b.minY >= cellY + 1.65 || b.maxY <= cellY + 0.45) continue;
    if (
      wx >= b.minX - WALL_MARGIN &&
      wx <= b.maxX + WALL_MARGIN &&
      wz >= b.minZ - WALL_MARGIN &&
      wz <= b.maxZ + WALL_MARGIN
    ) {
      return true;
    }
  }
  return false;
}

function findNearestWalkableCell(
  grid: NavGrid,
  x: number,
  z: number,
  dynamicBlocks: AABBCollider[] = [],
  refY?: number
): number {
  const { gx: cx, gz: cz } = worldToCell(grid, x, z);
  const startIdx = cz * grid.cols + cx;
  if (
    grid.walkable[startIdx] === 1 &&
    (refY === undefined || Math.abs(grid.floorY[startIdx] - refY) <= STEP_HEIGHT_MAX) &&
    !isBlockedByDynamic(x, z, grid.floorY[startIdx], dynamicBlocks)
  ) {
    return startIdx;
  }

  let bestIdx = -1;
  let bestScore = Infinity;
  for (let r = 1; r <= 14; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nx >= grid.cols || nz < 0 || nz >= grid.rows) continue;
        const nIdx = nz * grid.cols + nx;
        if (grid.walkable[nIdx] === 0) continue;
        const wp = cellToWorld(grid, nx, nz);
        if (isBlockedByDynamic(wp.x, wp.z, grid.floorY[nIdx], dynamicBlocks)) continue;
        const dy = refY !== undefined ? Math.abs(grid.floorY[nIdx] - refY) : 0;
        const yPenalty = dy > STEP_HEIGHT_MAX ? 1000 + dy * 20 : dy * 2;
        const score = dx * dx + dz * dz + yPenalty;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = nIdx;
        }
      }
    }
    if (bestIdx !== -1 && bestScore < 1000) return bestIdx;
  }
  return bestIdx !== -1 ? bestIdx : startIdx;
}

export function findNearestWalkablePoint(
  mapId: MapId,
  x: number,
  z: number,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false,
  refY?: number
): NavPoint {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  const dynamicBlocks = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
  const idx = findNearestWalkableCell(grid, x, z, dynamicBlocks, refY);
  return cellToWorld(grid, idx % grid.cols, (idx / grid.cols) | 0);
}

export function isPointWalkable(
  mapId: MapId,
  x: number,
  z: number,
  currentY = 0,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false
): boolean {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  if (
    x < map.bounds.minX + WALL_MARGIN ||
    x > map.bounds.maxX - WALL_MARGIN ||
    z < map.bounds.minZ + WALL_MARGIN ||
    z > map.bounds.maxZ - WALL_MARGIN
  ) {
    return false;
  }
  const { gx, gz } = worldToCell(grid, x, z);
  const idx = gz * grid.cols + gx;
  if (grid.walkable[idx] === 0) return false;
  if (Math.abs(grid.floorY[idx] - currentY) > STEP_HEIGHT_MAX) return false;
  if (abilities.length > 0 || buyBarriersActive) {
    const dynamicBlocks = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
    if (isBlockedByDynamic(x, z, grid.floorY[idx], dynamicBlocks)) return false;
  }
  return true;
}

export function hasWalkableLineOfSight(
  grid: NavGrid,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  dynamicBlocks: AABBCollider[] = []
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.5) return true;
  const steps = Math.ceil(dist / 0.45);
  const startCell = worldToCell(grid, ax, az);
  let prevY = grid.floorY[startCell.gz * grid.cols + startCell.gx];

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = ax + dx * t;
    const pz = az + dz * t;
    const { gx, gz } = worldToCell(grid, px, pz);
    const idx = gz * grid.cols + gx;
    if (grid.walkable[idx] === 0) return false;
    const curY = grid.floorY[idx];
    if (Math.abs(curY - prevY) > STEP_HEIGHT_MAX) return false;
    prevY = curY;
    if (dynamicBlocks.length > 0 && isBlockedByDynamic(px, pz, curY, dynamicBlocks)) {
      return false;
    }
  }
  return true;
}

const DIRS_8: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1.4142],
  [1, -1, 1.4142],
  [-1, 1, 1.4142],
  [-1, -1, 1.4142],
];

export function computeNavPath(
  mapId: MapId,
  fromX: number,
  fromY: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false
): NavPoint[] {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  const dynamicBlocks = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);

  const startIdx = findNearestWalkableCell(grid, fromX, fromZ, dynamicBlocks, fromY);
  const goalIdx = findNearestWalkableCell(grid, targetX, targetZ, dynamicBlocks);
  const goalWorld = cellToWorld(grid, goalIdx % grid.cols, (goalIdx / grid.cols) | 0);

  if (startIdx === goalIdx) {
    return [goalWorld];
  }

  // Fast direct-line shortcut if completely clear
  if (hasWalkableLineOfSight(grid, fromX, fromZ, goalWorld.x, goalWorld.z, dynamicBlocks)) {
    return [goalWorld];
  }

  const total = grid.cols * grid.rows;
  astarState.fill(0, 0, total);
  astarParent.fill(-1, 0, total);
  heapSize = 0;

  const goalGx = goalIdx % grid.cols;
  const goalGz = (goalIdx / grid.cols) | 0;

  astarG[startIdx] = 0;
  astarState[startIdx] = 1;
  heapPush(startIdx, Math.hypot(goalGx - (startIdx % grid.cols), goalGz - ((startIdx / grid.cols) | 0)));

  let reachedIdx = startIdx;
  let bestHeuristic = Infinity;
  let expansions = 0;
  const maxExpansions = total;

  while (heapSize > 0 && expansions < maxExpansions) {
    const cur = heapPop();
    if (astarState[cur] === 2) continue;
    astarState[cur] = 2;
    expansions++;

    if (cur === goalIdx) {
      reachedIdx = cur;
      break;
    }

    const cx = cur % grid.cols;
    const cz = (cur / grid.cols) | 0;
    const hCur = Math.hypot(goalGx - cx, goalGz - cz);
    if (hCur < bestHeuristic) {
      bestHeuristic = hCur;
      reachedIdx = cur;
    }

    const curY = grid.floorY[cur];
    const curG = astarG[cur];

    for (let d = 0; d < 8; d++) {
      const [dx, dz, stepCost] = DIRS_8[d];
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nx >= grid.cols || nz < 0 || nz >= grid.rows) continue;
      const nIdx = nz * grid.cols + nx;
      if (astarState[nIdx] === 2 || grid.walkable[nIdx] === 0) continue;

      const ny = grid.floorY[nIdx];
      if (Math.abs(ny - curY) > STEP_HEIGHT_MAX) continue;

      // Prevent corner clipping on diagonal steps
      if (dx !== 0 && dz !== 0) {
        const adj1 = cz * grid.cols + nx;
        const adj2 = nz * grid.cols + cx;
        if (
          grid.walkable[adj1] === 0 ||
          grid.walkable[adj2] === 0 ||
          Math.abs(grid.floorY[adj1] - curY) > STEP_HEIGHT_MAX ||
          Math.abs(grid.floorY[adj2] - curY) > STEP_HEIGHT_MAX
        ) {
          continue;
        }
      }

      if (dynamicBlocks.length > 0) {
        const nw = cellToWorld(grid, nx, nz);
        if (isBlockedByDynamic(nw.x, nw.z, ny, dynamicBlocks)) continue;
      }

      // Slightly discourage hugging walls so bots naturally navigate lane centers
      const wallPenalty = grid.clearance[nIdx] <= 1 ? 0.38 : 0;
      const ng = curG + stepCost + wallPenalty;

      if (astarState[nIdx] === 0 || ng < astarG[nIdx]) {
        astarG[nIdx] = ng;
        astarParent[nIdx] = cur;
        astarState[nIdx] = 1;
        const h = Math.hypot(goalGx - nx, goalGz - nz);
        heapPush(nIdx, ng + h * 1.05);
      }
    }
  }

  if (reachedIdx === startIdx) {
    return [goalWorld];
  }

  // Reconstruct raw path
  const raw: NavPoint[] = [];
  let trace = reachedIdx;
  while (trace !== -1 && trace !== startIdx) {
    raw.push(cellToWorld(grid, trace % grid.cols, (trace / grid.cols) | 0));
    trace = astarParent[trace];
  }
  raw.reverse();
  if (raw.length === 0) return [goalWorld];

  // String-pull / smooth path using walkable line-of-sight
  const smoothed: NavPoint[] = [];
  let anchorX = fromX;
  let anchorZ = fromZ;
  let i = 0;
  while (i < raw.length) {
    let furthest = i;
    // Look ahead up to 14 waypoints for clean smooth diagonal runs
    const limit = Math.min(raw.length - 1, i + 14);
    for (let j = limit; j > i; j--) {
      if (hasWalkableLineOfSight(grid, anchorX, anchorZ, raw[j].x, raw[j].z, dynamicBlocks)) {
        furthest = j;
        break;
      }
    }
    const chosen = raw[furthest];
    smoothed.push(chosen);
    anchorX = chosen.x;
    anchorZ = chosen.z;
    i = furthest + 1;
  }

  return smoothed;
}

export function hasGridLineOfSight(
  mapId: MapId,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false
): boolean {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  const dynamicBlocks =
    abilities.length > 0 || buyBarriersActive
      ? buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive)
      : [];
  return hasWalkableLineOfSight(grid, ax, az, bx, bz, dynamicBlocks);
}

export function pickTacticalRoamPoint(
  mapId: MapId,
  botX: number,
  botZ: number,
  minDist = 10,
  maxDist = 42,
  forwardDirX = 0,
  forwardDirZ = 0
): NavPoint {
  const grid = getNavGrid(mapId);
  const candidates = grid.roamPoints;
  if (candidates.length === 0) return { x: 0, z: 0 };

  const hasDir = Math.hypot(forwardDirX, forwardDirZ) > 0.2;
  const forwardPool: NavPoint[] = [];
  const inRange: NavPoint[] = [];

  for (const pt of candidates) {
    const dx = pt.x - botX;
    const dz = pt.z - botZ;
    const d = Math.hypot(dx, dz);
    if (d >= minDist && d <= maxDist) {
      inRange.push(pt);
      if (hasDir) {
        const dot = (dx / d) * forwardDirX + (dz / d) * forwardDirZ;
        if (dot >= -0.1) {
          forwardPool.push(pt);
        }
      }
    }
  }

  const pool =
    forwardPool.length >= 3 ? forwardPool : inRange.length > 0 ? inRange : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function pickFlankPoint(
  mapId: MapId,
  botX: number,
  botY: number,
  botZ: number,
  threatX: number,
  threatZ: number,
  sideSign: 1 | -1,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false
): NavPoint | null {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  const dynamicBlocks = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);

  const toX = threatX - botX;
  const toZ = threatZ - botZ;
  const dist = Math.hypot(toX, toZ);
  if (dist < 4) return null;
  const dirX = toX / dist;
  const dirZ = toZ / dist;
  const rightX = -dirZ;
  const rightZ = dirX;

  const tryOffsets: Array<[number, number]> = [
    [sideSign * 11, Math.min(12, dist * 0.6)],
    [sideSign * 8, Math.min(8, dist * 0.4)],
    [-sideSign * 11, Math.min(12, dist * 0.6)],
    [-sideSign * 8, Math.min(8, dist * 0.4)],
  ];

  for (const [lat, fwd] of tryOffsets) {
    const rx = botX + dirX * fwd + rightX * lat;
    const rz = botZ + dirZ * fwd + rightZ * lat;
    const cellIdx = findNearestWalkableCell(grid, rx, rz, dynamicBlocks, botY);
    const pt = cellToWorld(grid, cellIdx % grid.cols, (cellIdx / grid.cols) | 0);
    if (Math.hypot(pt.x - botX, pt.z - botZ) >= 4.5) {
      return pt;
    }
  }
  return null;
}

export function pickRetreatPoint(
  mapId: MapId,
  botX: number,
  botY: number,
  botZ: number,
  threatX: number,
  threatZ: number,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false
): NavPoint | null {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  const dynamicBlocks = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
  const candidates = grid.roamPoints;
  if (candidates.length === 0) return null;

  const awayX = botX - threatX;
  const awayZ = botZ - threatZ;
  const awayLen = Math.hypot(awayX, awayZ) || 1;
  const dirAwayX = awayX / awayLen;
  const dirAwayZ = awayZ / awayLen;

  let best: NavPoint | null = null;
  let bestScore = -Infinity;

  for (const pt of candidates) {
    const dx = pt.x - botX;
    const dz = pt.z - botZ;
    const d = Math.hypot(dx, dz);
    if (d < 6 || d > 22) continue;

    const { gx, gz } = worldToCell(grid, pt.x, pt.z);
    const idx = gz * grid.cols + gx;
    if (Math.abs(grid.floorY[idx] - botY) > 1.5) continue;
    if (isBlockedByDynamic(pt.x, pt.z, grid.floorY[idx], dynamicBlocks)) continue;

    const dot = (dx / d) * dirAwayX + (dz / d) * dirAwayZ;
    if (dot < 0.15) continue;

    const score = dot * 25 - d * 0.65 + (grid.clearance[idx] <= 2 ? 3 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = pt;
    }
  }

  return best;
}

export function findBestCoverPoint(
  mapId: MapId,
  botX: number,
  botY: number,
  botZ: number,
  threatX: number,
  threatY: number,
  threatZ: number,
  abilities: ActiveAbilityObject[],
  buyBarriersActive: boolean,
  occupiedPositions: Array<{ x: number; z: number }>
): NavPoint | null {
  const grid = getNavGrid(mapId);
  const map = MAPS[mapId] ?? MAPS.helios_foundry;
  const dynamicBlocks = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
  const { gx: bgx, gz: bgz } = worldToCell(grid, botX, botZ);

  const toThreatX = threatX - botX;
  const toThreatZ = threatZ - botZ;
  const threatDist = Math.hypot(toThreatX, toThreatZ) || 1;
  const dirToThreatX = toThreatX / threatDist;
  const dirToThreatZ = toThreatZ / threatDist;
  const threatEye = { x: threatX, y: threatY + PLAYER_EYE_STAND, z: threatZ };

  let bestPoint: NavPoint | null = null;
  let bestScore = -Infinity;

  // Sample rings around bot from 2m out to 13m out (stride 2m for fast evaluation)
  for (let dz = -13; dz <= 13; dz += 2) {
    for (let dx = -13; dx <= 13; dx += 2) {
      const distSq = dx * dx + dz * dz;
      if (distSq < 4 || distSq > 169) continue;

      const gx = bgx + dx;
      const gz = bgz + dz;
      if (gx < 1 || gx >= grid.cols - 1 || gz < 1 || gz >= grid.rows - 1) continue;

      const idx = gz * grid.cols + gx;
      if (grid.walkable[idx] === 0) continue;
      const cy = grid.floorY[idx];
      if (Math.abs(cy - botY) > 1.3) continue;

      const wx = grid.minX + (gx + 0.5) * CELL_SIZE;
      const wz = grid.minZ + (gz + 0.5) * CELL_SIZE;
      if (isBlockedByDynamic(wx, wz, cy, dynamicBlocks)) continue;

      // Avoid running straight into the threat to reach "cover"
      const stepDist = Math.sqrt(distSq);
      const stepDirX = (wx - botX) / stepDist;
      const stepDirZ = (wz - botZ) / stepDist;
      const towardThreatDot = stepDirX * dirToThreatX + stepDirZ * dirToThreatZ;
      if (towardThreatDot > 0.65 && stepDist > 4) continue;

      // Must actually break line of sight to the threat's eyes
      const coverEye = { x: wx, y: cy + 1.32, z: wz };
      const toThreatFromCoverX = threatEye.x - coverEye.x;
      const toThreatFromCoverY = threatEye.y - coverEye.y;
      const toThreatFromCoverZ = threatEye.z - coverEye.z;
      const coverToThreatDist = Math.hypot(toThreatFromCoverX, toThreatFromCoverY, toThreatFromCoverZ) || 1;
      const rayDir = {
        x: toThreatFromCoverX / coverToThreatDist,
        y: toThreatFromCoverY / coverToThreatDist,
        z: toThreatFromCoverZ / coverToThreatDist,
      };
      const blockedHit = raycastWorld(
        coverEye,
        rayDir,
        coverToThreatDist - 0.35,
        map,
        abilities,
        buyBarriersActive
      );
      if (!blockedHit) continue;

      // Ensure bot can actually reach the cover cell without a massive detour
      let score = 40;
      score -= stepDist * 2.1; // Prefer nearby cover
      score -= towardThreatDot * 10; // Prefer lateral or retreat cover
      if (grid.clearance[idx] === 1) score += 5.5; // Right beside cover wall/crate
      if (hasWalkableLineOfSight(grid, botX, botZ, wx, wz, dynamicBlocks)) {
        score += 12; // Directly reachable in one smooth move!
      }

      // Avoid stacking onto another bot's position
      for (const occ of occupiedPositions) {
        const od = Math.hypot(occ.x - wx, occ.z - wz);
        if (od < 1.8) score -= (1.8 - od) * 14;
      }

      if (score > bestScore) {
        bestScore = score;
        bestPoint = { x: wx, z: wz };
      }
    }
  }

  return bestPoint;
}

export function findNearestWaypoint(mapId: MapId, x: number, z: number): NavWaypoint {
  const nodes = MAP_NAV_GRAPHS[mapId] ?? MAP_NAV_GRAPHS.helios_foundry;
  let best = nodes[0];
  let bestD = Infinity;
  for (const n of nodes) {
    const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

export function findNextWaypoint(
  mapId: MapId,
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number
): NavWaypoint | null {
  const path = computeNavPath(mapId, fromX, 0, fromZ, targetX, targetZ);
  if (path.length === 0) return null;
  return {
    id: 'nav_step',
    x: path[0].x,
    z: path[0].z,
    neighbors: [],
  };
}

import type { AABBCollider, ActiveAbilityObject, BuyBarrierBox, MapSpec, PlayerNetState } from '../types/game.ts';

export const PLAYER_RADIUS = 0.42;
export const PLAYER_HEIGHT_STAND = 1.82;
export const PLAYER_HEIGHT_CROUCH = 1.28;
export const PLAYER_EYE_STAND = 1.56;
export const PLAYER_EYE_CROUCH = 1.08;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WorldRayHit {
  distance: number;
  point: Vec3;
  colliderId: string;
  penetrable?: boolean;
}

export interface PenetrationRayResult {
  solidHit: WorldRayHit | null;
  penetrableHits: WorldRayHit[];
  /** Returns damage multiplier (0 if blocked before distance `targetDist`, 1 if unobstructed, or attenuated 0.35..0.75 for wallbangs). */
  getMultiplierAtDistance: (targetDist: number, wallPenetration: number) => number;
}

export interface PlayerRayHit {
  distance: number;
  point: Vec3;
  zone: 'head' | 'body' | 'leg';
}

export function getRampSurfaceY(c: AABBCollider, x: number, z: number): number | null {
  if (!c.isRamp) return null;
  if (x < c.minX - PLAYER_RADIUS || x > c.maxX + PLAYER_RADIUS || z < c.minZ - PLAYER_RADIUS || z > c.maxZ + PLAYER_RADIUS) {
    return null;
  }
  const h = c.maxY - c.minY;
  let t = 0;
  if (c.rampAxis === 'z') {
    const span = Math.max(0.01, c.maxZ - c.minZ);
    const clampedZ = Math.max(c.minZ, Math.min(c.maxZ, z));
    t = c.rampDir === -1 ? (c.maxZ - clampedZ) / span : (clampedZ - c.minZ) / span;
  } else {
    const span = Math.max(0.01, c.maxX - c.minX);
    const clampedX = Math.max(c.minX, Math.min(c.maxX, x));
    t = c.rampDir === -1 ? (c.maxX - clampedX) / span : (clampedX - c.minX) / span;
  }
  return c.minY + t * h;
}

const EMPTY_COLLIDERS: AABBCollider[] = [];

export function buildBarrierColliders(
  abilities: ActiveAbilityObject[],
  buyBarriers: BuyBarrierBox[] = [],
  buyBarriersActive = false
): AABBCollider[] {
  let hasWall = false;
  for (let i = 0; i < abilities.length; i++) {
    const ab = abilities[i];
    if (ab.effectType === 'wall' && ab.hp > 0) {
      hasWall = true;
      break;
    }
  }
  if (!hasWall && (!buyBarriersActive || buyBarriers.length === 0)) {
    return EMPTY_COLLIDERS;
  }
  const out: AABBCollider[] = [];
  for (const ab of abilities) {
    if (ab.effectType !== 'wall' || ab.hp <= 0) continue;
    const isXAligned = Math.abs(Math.sin(ab.yaw)) < 0.707;
    const halfW = isXAligned ? ab.radius * 0.65 : 0.45;
    const halfD = isXAligned ? 0.45 : ab.radius * 0.65;
    out.push({
      id: `wall_${ab.id}`,
      minX: ab.x - halfW,
      minY: ab.y,
      minZ: ab.z - halfD,
      maxX: ab.x + halfW,
      maxY: ab.y + 3.1,
      maxZ: ab.z + halfD,
      material: 'barrier',
    });
  }
  if (buyBarriersActive) {
    for (const bb of buyBarriers) {
      out.push({
        id: `buy_${bb.id}`,
        minX: bb.minX,
        minY: bb.minY,
        minZ: bb.minZ,
        maxX: bb.maxX,
        maxY: bb.maxY,
        maxZ: bb.maxZ,
        material: 'barrier',
      });
    }
  }
  return out;
}

export function getFloorYAt(
  x: number,
  yRef: number,
  z: number,
  map: MapSpec,
  abilities: ActiveAbilityObject[] = [],
  buyBarriersActive = false
): number {
  let best = 0;
  const maxStep = Math.max(0.5, yRef + 0.55);
  const check = (colliders: AABBCollider[]) => {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.isRamp) {
        const rampY = getRampSurfaceY(c, x, z);
        if (rampY !== null && rampY <= maxStep && rampY > best) {
          best = rampY;
        }
        continue;
      }
      if (x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ) {
        if (c.maxY <= maxStep && c.maxY > best) {
          best = c.maxY;
        }
      }
    }
  };
  check(map.colliders);
  const barriers = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
  if (barriers.length > 0) check(barriers);
  return best;
}

export function resolvePlayerPhysics(
  pos: Vec3,
  vel: Vec3,
  dt: number,
  map: MapSpec,
  crouching: boolean,
  abilities: ActiveAbilityObject[],
  buyBarriersActive = false,
  wasGrounded = false
): { grounded: boolean; collidedWall: boolean } {
  const stepDt = Math.min(dt, 0.05);
  const playerHeight = crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT_STAND;
  const barriers = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
  const staticColliders = map.colliders;
  let collidedWall = false;

  // Integrate horizontal position first
  pos.x += vel.x * stepDt;
  pos.z += vel.z * stepDt;

  // Clamp inside arena bounds and clip outward velocity
  const minBoundX = map.bounds.minX + PLAYER_RADIUS;
  const maxBoundX = map.bounds.maxX - PLAYER_RADIUS;
  const minBoundZ = map.bounds.minZ + PLAYER_RADIUS;
  const maxBoundZ = map.bounds.maxZ - PLAYER_RADIUS;
  if (pos.x <= minBoundX) {
    pos.x = minBoundX;
    if (vel.x < 0) vel.x = 0;
    collidedWall = true;
  } else if (pos.x >= maxBoundX) {
    pos.x = maxBoundX;
    if (vel.x > 0) vel.x = 0;
    collidedWall = true;
  }
  if (pos.z <= minBoundZ) {
    pos.z = minBoundZ;
    if (vel.z < 0) vel.z = 0;
    collidedWall = true;
  } else if (pos.z >= maxBoundZ) {
    pos.z = maxBoundZ;
    if (vel.z > 0) vel.z = 0;
    collidedWall = true;
  }

  const checkFloor = (colliders: AABBCollider[], curFloorY: number): number => {
    let best = curFloorY;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.isRamp) {
        const rampY = getRampSurfaceY(c, pos.x, pos.z);
        if (rampY !== null && rampY <= pos.y + 0.52 && rampY > best) {
          best = rampY;
        }
        continue;
      }
      if (
        pos.x + PLAYER_RADIUS > c.minX &&
        pos.x - PLAYER_RADIUS < c.maxX &&
        pos.z + PLAYER_RADIUS > c.minZ &&
        pos.z - PLAYER_RADIUS < c.maxZ
      ) {
        if (c.maxY <= pos.y + 0.48 && c.maxY > best) {
          best = c.maxY;
        }
      }
    }
    return best;
  };

  // Determine highest walkable floor beneath player (with 0.48m step-up tolerance)
  let floorY = checkFloor(barriers, checkFloor(staticColliders, 0));

  const clipVelocityAlongNormal = (nx: number, nz: number) => {
    const vn = vel.x * nx + vel.z * nz;
    if (vn < 0) {
      vel.x -= nx * vn;
      vel.z -= nz * vn;
    }
  };

  const pushOut = (colliders: AABBCollider[]) => {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.isRamp) continue;
      if (pos.y + 0.45 >= c.maxY) continue;
      if (pos.y + playerHeight <= c.minY) continue;

      const closestX = Math.max(c.minX, Math.min(pos.x, c.maxX));
      const closestZ = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
        collidedWall = true;
        if (distSq > 0.00001) {
          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const nz = dz / dist;
          const overlap = PLAYER_RADIUS - dist;
          pos.x += nx * overlap;
          pos.z += nz * overlap;
          clipVelocityAlongNormal(nx, nz);
        } else {
          // Inside box: push out along shallowest axis
          const penLeft = Math.abs(pos.x - c.minX);
          const penRight = Math.abs(c.maxX - pos.x);
          const penTop = Math.abs(pos.z - c.minZ);
          const penBottom = Math.abs(c.maxZ - pos.z);
          const minPen = Math.min(penLeft, penRight, penTop, penBottom);
          if (minPen === penLeft) {
            pos.x = c.minX - PLAYER_RADIUS;
            clipVelocityAlongNormal(-1, 0);
          } else if (minPen === penRight) {
            pos.x = c.maxX + PLAYER_RADIUS;
            clipVelocityAlongNormal(1, 0);
          } else if (minPen === penTop) {
            pos.z = c.minZ - PLAYER_RADIUS;
            clipVelocityAlongNormal(0, -1);
          } else {
            pos.z = c.maxZ + PLAYER_RADIUS;
            clipVelocityAlongNormal(0, 1);
          }
        }
      }
    }
  };

  // Horizontal circle-vs-AABB collision for blocks taller than step-up height
  for (let pass = 0; pass < 2; pass++) {
    pushOut(staticColliders);
    if (barriers.length > 0) pushOut(barriers);
  }

  // Re-evaluate floorY after horizontal push-out
  floorY = checkFloor(barriers, checkFloor(staticColliders, 0));

  // Keep player smoothly glued to descending ramps/stairs when previously grounded and not jumping
  const preStepDrop = pos.y - floorY;
  const stickToSlope = wasGrounded && vel.y <= 0 && preStepDrop > 0 && preStepDrop <= 0.24;

  // Vertical gravity & ground snap
  vel.y -= 23.5 * stepDt;
  pos.y += vel.y * stepDt;

  let grounded = false;
  if (pos.y <= floorY || stickToSlope) {
    pos.y = floorY;
    if (vel.y < 0) vel.y = 0;
    grounded = true;
  }

  return { grounded, collidedWall };
}

export function rayIntersectsAABB(
  origin: Vec3,
  dir: Vec3,
  box: AABBCollider,
  maxDist: number
): number | null {
  let tmin = 0;
  let tmax = maxDist;

  const axes: Array<['x' | 'y' | 'z', number, number]> = [
    ['x', box.minX, box.maxX],
    ['y', box.minY, box.maxY],
    ['z', box.minZ, box.maxZ],
  ];

  for (const [axis, bMin, bMax] of axes) {
    const o = origin[axis];
    const d = dir[axis];
    if (Math.abs(d) < 1e-8) {
      if (o < bMin || o > bMax) return null;
    } else {
      let t1 = (bMin - o) / d;
      let t2 = (bMax - o) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin >= 0 && tmin <= maxDist ? tmin : null;
}

export function raycastWorld(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  map: MapSpec,
  abilities: ActiveAbilityObject[],
  buyBarriersActive = false
): WorldRayHit | null {
  let closestDist = maxDist;
  let hitId: string | null = null;
  let hitPenetrable = false;

  // Floor plane intersection (y = 0)
  if (dir.y < -1e-6 && origin.y > 0) {
    const tFloor = -origin.y / dir.y;
    if (tFloor > 0 && tFloor < closestDist) {
      closestDist = tFloor;
      hitId = 'floor';
    }
  }

  const barriers = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);
  for (let i = 0; i < map.colliders.length; i++) {
    const c = map.colliders[i];
    if (c.isRamp) continue;
    const t = rayIntersectsAABB(origin, dir, c, closestDist);
    if (t !== null && t < closestDist) {
      closestDist = t;
      hitId = c.id;
      hitPenetrable = Boolean(c.penetrable);
    }
  }
  for (let i = 0; i < barriers.length; i++) {
    const c = barriers[i];
    if (c.isRamp) continue;
    const t = rayIntersectsAABB(origin, dir, c, closestDist);
    if (t !== null && t < closestDist) {
      closestDist = t;
      hitId = c.id;
      hitPenetrable = Boolean(c.penetrable);
    }
  }

  if (!hitId) return null;
  return {
    distance: closestDist,
    point: {
      x: origin.x + dir.x * closestDist,
      y: origin.y + dir.y * closestDist,
      z: origin.z + dir.z * closestDist,
    },
    colliderId: hitId,
    penetrable: hitPenetrable,
  };
}

export function raycastWorldPenetration(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  map: MapSpec,
  abilities: ActiveAbilityObject[],
  buyBarriersActive = false
): PenetrationRayResult {
  let solidDist = maxDist;
  let solidId: string | null = null;
  const penetrableHits: WorldRayHit[] = [];

  if (dir.y < -1e-6 && origin.y > 0) {
    const tFloor = -origin.y / dir.y;
    if (tFloor > 0 && tFloor < solidDist) {
      solidDist = tFloor;
      solidId = 'floor';
    }
  }

  const barriers = buildBarrierColliders(abilities, map.buyBarriers ?? [], buyBarriersActive);

  // First find closest impenetrable collider
  for (let i = 0; i < map.colliders.length; i++) {
    const c = map.colliders[i];
    if (c.isRamp || c.penetrable) continue;
    const t = rayIntersectsAABB(origin, dir, c, solidDist);
    if (t !== null && t < solidDist) {
      solidDist = t;
      solidId = c.id;
    }
  }
  for (let i = 0; i < barriers.length; i++) {
    const c = barriers[i];
    if (c.isRamp || c.penetrable) continue;
    const t = rayIntersectsAABB(origin, dir, c, solidDist);
    if (t !== null && t < solidDist) {
      solidDist = t;
      solidId = c.id;
    }
  }

  // Collect any penetrable hits strictly closer than solid wall
  for (let i = 0; i < map.colliders.length; i++) {
    const c = map.colliders[i];
    if (c.isRamp || !c.penetrable) continue;
    const t = rayIntersectsAABB(origin, dir, c, solidDist);
    if (t !== null && t < solidDist) {
      penetrableHits.push({
        distance: t,
        point: {
          x: origin.x + dir.x * t,
          y: origin.y + dir.y * t,
          z: origin.z + dir.z * t,
        },
        colliderId: c.id,
        penetrable: true,
      });
    }
  }
  for (let i = 0; i < barriers.length; i++) {
    const c = barriers[i];
    if (c.isRamp || !c.penetrable) continue;
    const t = rayIntersectsAABB(origin, dir, c, solidDist);
    if (t !== null && t < solidDist) {
      penetrableHits.push({
        distance: t,
        point: {
          x: origin.x + dir.x * t,
          y: origin.y + dir.y * t,
          z: origin.z + dir.z * t,
        },
        colliderId: c.id,
        penetrable: true,
      });
    }
  }

  penetrableHits.sort((a, b) => a.distance - b.distance);

  const solidHit: WorldRayHit | null = solidId
    ? {
        distance: solidDist,
        point: {
          x: origin.x + dir.x * solidDist,
          y: origin.y + dir.y * solidDist,
          z: origin.z + dir.z * solidDist,
        },
        colliderId: solidId,
        penetrable: false,
      }
    : null;

  return {
    solidHit,
    penetrableHits,
    getMultiplierAtDistance(targetDist: number, wallPenetration: number): number {
      if (solidHit && targetDist > solidHit.distance) return 0;
      let count = 0;
      for (const ph of penetrableHits) {
        if (ph.distance < targetDist) count++;
      }
      if (count === 0) return 1;
      if (wallPenetration < 0.35 || count > 2) return 0;
      // Scale damage by weapon wallPenetration (0.45..0.9 -> 0.42..0.78 per wall)
      const perLayer = Math.max(0.35, Math.min(0.8, 0.25 + wallPenetration * 0.55));
      return Math.pow(perLayer, count);
    },
  };
}

function raySphereIntersect(origin: Vec3, dir: Vec3, center: Vec3, radius: number, maxDist: number): number | null {
  const ocX = origin.x - center.x;
  const ocY = origin.y - center.y;
  const ocZ = origin.z - center.z;
  const b = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
  const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t >= 0 && t <= maxDist) return t;
  return null;
}

export function raycastPlayerHitbox(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  target: Pick<PlayerNetState, 'x' | 'y' | 'z' | 'crouching'>
): PlayerRayHit | null {
  const eyeOffset = target.crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND;
  const bodyTop = target.crouching ? 1.05 : 1.44;

  // 1. Check Head sphere first
  const headCenter = { x: target.x, y: target.y + eyeOffset + 0.04, z: target.z };
  const headHit = raySphereIntersect(origin, dir, headCenter, 0.23, maxDist);

  // 2. Check Body/Legs via tight AABB aligned with player torso
  const bodyBox: AABBCollider = {
    id: 'player_body',
    minX: target.x - 0.36,
    minY: target.y + 0.02,
    minZ: target.z - 0.36,
    maxX: target.x + 0.36,
    maxY: target.y + bodyTop,
    maxZ: target.z + 0.36,
    material: 'concrete',
  };
  const bodyHit = rayIntersectsAABB(origin, dir, bodyBox, maxDist);

  if (headHit !== null && (bodyHit === null || headHit <= bodyHit + 0.08)) {
    return {
      distance: headHit,
      point: {
        x: origin.x + dir.x * headHit,
        y: origin.y + dir.y * headHit,
        z: origin.z + dir.z * headHit,
      },
      zone: 'head',
    };
  }

  if (bodyHit !== null) {
    const hitY = origin.y + dir.y * bodyHit;
    const relY = hitY - target.y;
    const zone: 'body' | 'leg' = relY < 0.58 ? 'leg' : 'body';
    return {
      distance: bodyHit,
      point: {
        x: origin.x + dir.x * bodyHit,
        y: hitY,
        z: origin.z + dir.z * bodyHit,
      },
      zone,
    };
  }

  return null;
}

export function raycastSphereTarget(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  tx: number,
  ty: number,
  tz: number
): PlayerRayHit | null {
  const headHit = raySphereIntersect(origin, dir, { x: tx, y: ty + 1.58, z: tz }, 0.24, maxDist);
  const bodyBox: AABBCollider = {
    id: 'target_body',
    minX: tx - 0.35,
    minY: ty + 0.2,
    minZ: tz - 0.28,
    maxX: tx + 0.35,
    maxY: ty + 1.4,
    maxZ: tz + 0.28,
    material: 'metal',
  };
  const bodyHit = rayIntersectsAABB(origin, dir, bodyBox, maxDist);

  if (headHit !== null && (bodyHit === null || headHit <= bodyHit + 0.08)) {
    return {
      distance: headHit,
      point: { x: origin.x + dir.x * headHit, y: origin.y + dir.y * headHit, z: origin.z + dir.z * headHit },
      zone: 'head',
    };
  }
  if (bodyHit !== null) {
    return {
      distance: bodyHit,
      point: { x: origin.x + dir.x * bodyHit, y: origin.y + dir.y * bodyHit, z: origin.z + dir.z * bodyHit },
      zone: 'body',
    };
  }
  return null;
}

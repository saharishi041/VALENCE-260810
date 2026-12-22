import { AGENT_BY_ID, AGENTS } from '../../shared/constants/agents.ts';
import { WEAPONS } from '../../shared/constants/weapons.ts';
import {
  PLAYER_EYE_CROUCH,
  PLAYER_EYE_STAND,
  raycastWorld,
  resolvePlayerPhysics,
} from '../../shared/physics/collision.ts';
import type {
  AbilitySlot,
  BotDifficulty,
  PlayerNetState,
  TeamId,
  WeaponId,
} from '../../shared/types/game.ts';
import {
  BOT_DIFFICULTY_PROFILES,
  type NavPoint,
  computeNavPath,
  findBestCoverPoint,
  findNearestWalkablePoint,
  hasGridLineOfSight,
  isPointWalkable,
  pickFlankPoint,
  pickRetreatPoint,
  pickTacticalRoamPoint,
} from './BotNavigation.ts';

export interface BotRoomHost {
  roomId: string;
  mode: string;
  mapId: 'helios_foundry' | 'vespera_quay' | 'kharak_array';
  map: import('../../shared/types/game.ts').MapSpec;
  phase: string;
  roundNumber: number;
  botDifficulty: BotDifficulty;
  corePlanted: boolean;
  corePos: { x: number; y: number; z: number } | null;
  coreCarrierId: string | null;
  coreDroppedPos: { x: number; y: number; z: number } | null;
  plantingPlayerId: string | null;
  defusingPlayerId: string | null;
  abilities: import('../../shared/types/game.ts').ActiveAbilityObject[];
  players: Map<string, PlayerNetState & { lastShotAt: number; reloadEndsAt: number; lastValidMoveAt: number }>;
  getActiveWeaponId(p: PlayerNetState): WeaponId;
  lockAgent(playerId: string, agentId: string): boolean;
  handleBuy(
    playerId: string,
    payload: { itemType: 'weapon' | 'armor_light' | 'armor_heavy' | 'ability'; weaponId?: WeaponId; abilitySlot?: AbilitySlot }
  ): void;
  handleReload(playerId: string): void;
  handleFire(
    playerId: string,
    payload: {
      originX: number;
      originY: number;
      originZ: number;
      dirX: number;
      dirY: number;
      dirZ: number;
      ads: boolean;
      clientTime: number;
    }
  ): unknown;
  handleUseAbility(
    playerId: string,
    payload: { slot: AbilitySlot; targetX: number; targetY: number; targetZ: number; dirX: number; dirY: number; dirZ: number }
  ): void;
  handleCoreAction(
    playerId: string,
    action: 'plant' | 'plant_start' | 'plant_stop' | 'defuse_start' | 'defuse_stop'
  ): void;
}

type TacticalMoveState = 'NAVIGATE' | 'ENGAGE' | 'SEEK_COVER' | 'HOLD_COVER' | 'CHASE' | 'RETREAT';

interface BotBrain {
  targetSite: 'A' | 'B';
  roamTarget: NavPoint | null;
  roamExpiresAt: number;
  roamDirX: number;
  roamDirZ: number;
  roamPauseUntil: number;
  firstSeenEnemyAt: Map<string, number>;
  burstRemaining: number;
  burstPauseUntil: number;
  strafeDir: 1 | -1;
  strafeSwitchAt: number;
  strafePauseUntil: number;
  radialBias: number;
  radialSwitchAt: number;
  duelStartedAt: number;
  repositionUntil: number;
  lastBuyRound: number;
  draftLockAt: number;
  lastAbilityAt: number;

  // Navigation & Pathfinding
  path: NavPoint[];
  pathIdx: number;
  pathGoal: NavPoint | null;
  nextRepathAt: number;
  avoidDir: 1 | -1;

  // Stuck detection
  stuckWindowPos: NavPoint;
  stuckWindowAt: number;
  stuckStrikes: number;

  // Organic personality & tactical state
  tacticalState: TacticalMoveState;
  speedPersonality: number;
  aggression: number;
  crouchHabit: number;
  grounded: boolean;

  // Natural glance (non-periodic)
  glanceTarget: number;
  glanceCurrent: number;
  glanceSwitchAt: number;

  // Threat memory, cover, dodging & human reaction delays
  lastThreatPos: { x: number; y: number; z: number } | null;
  lastThreatSeenAt: number;
  lastDamagedAt: number;
  pendingReactAt: number;
  pendingReactThreat: { x: number; y: number; z: number } | null;
  chaseTarget: NavPoint | null;
  chaseExpiresAt: number;
  coverTarget: NavPoint | null;
  coverSearchCooldownAt: number;
  holdCoverUntil: number;
  dodgeUntil: number;
  dodgeDirX: number;
  dodgeDirZ: number;
  crouchUntil: number;
  nextCrouchAllowedAt: number;
  nextJumpAllowedAt: number;
  personalOffset: NavPoint;
}

export class BotController {
  private brains = new Map<string, BotBrain>();

  removeBrain(botId: string): void {
    this.brains.delete(botId);
  }

  clear(): void {
    this.brains.clear();
  }

  private getBrain(botId: string, now: number): BotBrain {
    let b = this.brains.get(botId);
    if (!b) {
      const angle = Math.random() * Math.PI * 2;
      b = {
        targetSite: Math.random() < 0.5 ? 'A' : 'B',
        roamTarget: null,
        roamExpiresAt: 0,
        roamDirX: 0,
        roamDirZ: 0,
        roamPauseUntil: 0,
        firstSeenEnemyAt: new Map(),
        burstRemaining: 3,
        burstPauseUntil: 0,
        strafeDir: Math.random() < 0.5 ? 1 : -1,
        strafeSwitchAt: now + 550 + Math.random() * 650,
        strafePauseUntil: 0,
        radialBias: (Math.random() - 0.5) * 0.3,
        radialSwitchAt: now + 800 + Math.random() * 900,
        duelStartedAt: 0,
        repositionUntil: 0,
        lastBuyRound: -1,
        draftLockAt: now + 900 + Math.random() * 1800,
        lastAbilityAt: 0,

        path: [],
        pathIdx: 0,
        pathGoal: null,
        nextRepathAt: now + Math.random() * 350,
        avoidDir: Math.random() < 0.5 ? 1 : -1,

        stuckWindowPos: { x: 0, z: 0 },
        stuckWindowAt: now,
        stuckStrikes: 0,

        tacticalState: 'NAVIGATE',
        speedPersonality: 0.93 + Math.random() * 0.12,
        aggression: 0.25 + Math.random() * 0.65,
        crouchHabit: 0.14 + Math.random() * 0.28,
        grounded: true,

        glanceTarget: 0,
        glanceCurrent: 0,
        glanceSwitchAt: now + 1200 + Math.random() * 1400,

        lastThreatPos: null,
        lastThreatSeenAt: 0,
        lastDamagedAt: 0,
        pendingReactAt: 0,
        pendingReactThreat: null,
        chaseTarget: null,
        chaseExpiresAt: 0,
        coverTarget: null,
        coverSearchCooldownAt: 0,
        holdCoverUntil: 0,
        dodgeUntil: 0,
        dodgeDirX: 0,
        dodgeDirZ: 0,
        crouchUntil: 0,
        nextCrouchAllowedAt: 0,
        nextJumpAllowedAt: now + 3000,
        personalOffset: { x: Math.cos(angle) * 1.6, z: Math.sin(angle) * 1.6 },
      };
      this.brains.set(botId, b);
    }
    return b;
  }

  private resetTransientCombatState(b: BotBrain, now: number): void {
    b.path = [];
    b.pathIdx = 0;
    b.pathGoal = null;
    b.roamTarget = null;
    b.roamExpiresAt = 0;
    b.roamPauseUntil = 0;
    b.chaseTarget = null;
    b.chaseExpiresAt = 0;
    b.coverTarget = null;
    b.holdCoverUntil = 0;
    b.lastThreatPos = null;
    b.lastThreatSeenAt = 0;
    b.lastDamagedAt = 0;
    b.pendingReactAt = 0;
    b.pendingReactThreat = null;
    b.dodgeUntil = 0;
    b.crouchUntil = 0;
    b.duelStartedAt = 0;
    b.repositionUntil = 0;
    b.stuckStrikes = 0;
    b.stuckWindowAt = now;
    b.firstSeenEnemyAt.clear();
    b.tacticalState = 'NAVIGATE';
  }

  onPlayerDamaged(
    botId: string,
    attackerX: number,
    attackerY: number,
    attackerZ: number,
    now: number
  ): void {
    const brain = this.brains.get(botId);
    if (!brain) return;
    brain.lastDamagedAt = now;
    brain.lastThreatPos = { x: attackerX, y: attackerY, z: attackerZ };
    brain.lastThreatSeenAt = now;

    // Schedule human-like reaction delay (160..300ms) before evasive movement/cover
    if (brain.pendingReactAt <= now) {
      brain.pendingReactAt = now + 160 + Math.random() * 140;
      brain.pendingReactThreat = { x: attackerX, y: attackerY, z: attackerZ };
    }
  }

  onWeaponFired(
    shooterId: string,
    shooterTeam: string,
    mode: string,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    players: Iterable<PlayerNetState>,
    now: number
  ): void {
    for (const p of players) {
      if (!p.isBot || !p.alive || p.id === shooterId) continue;
      if (mode !== 'deathmatch' && p.team === shooterTeam) continue;

      const vx = p.x - ox;
      const vy = p.y + 1.0 - oy;
      const vz = p.z - oz;
      const proj = vx * dx + vy * dy + vz * dz;
      if (proj < 1.0 || proj > maxDist) continue;

      const cx = ox + dx * proj - p.x;
      const cy = oy + dy * proj - (p.y + 1.0);
      const cz = oz + dz * proj - p.z;
      const distToShotSq = cx * cx + cy * cy + cz * cz;

      if (distToShotSq <= 2.4 * 2.4) {
        const brain = this.brains.get(p.id);
        if (!brain) continue;
        if (brain.pendingReactAt <= now && now > brain.dodgeUntil + 1200) {
          brain.pendingReactAt = now + 180 + Math.random() * 160;
          brain.pendingReactThreat = { x: ox, y: Math.max(0, oy - 1.4), z: oz };
        }
        if (now - brain.lastThreatSeenAt > 1400) {
          brain.lastThreatPos = { x: ox, y: Math.max(0, oy - 1.4), z: oz };
          brain.lastThreatSeenAt = now;
        }
      }
    }
  }

  resetRoundDecisions(roundNum: number, now: number): void {
    const teamRollSite: 'A' | 'B' = Math.random() < 0.5 ? 'A' : 'B';
    for (const b of this.brains.values()) {
      b.targetSite = Math.random() < 0.8 ? teamRollSite : teamRollSite === 'A' ? 'B' : 'A';
      b.lastBuyRound = -1;
      b.draftLockAt = now + 800 + Math.random() * 1500;
      this.resetTransientCombatState(b, now);
      void roundNum;
    }
  }

  tick(room: BotRoomHost, dt: number, now: number): void {
    const profile = BOT_DIFFICULTY_PROFILES[room.botDifficulty] ?? BOT_DIFFICULTY_PROFILES.medium;
    const buyBarriersActive = room.phase === 'BUY';

    const alivePlayers: Array<PlayerNetState & { lastShotAt: number; reloadEndsAt: number; lastValidMoveAt: number }> = [];
    const humanTeams = new Set<TeamId>();
    for (const p of room.players.values()) {
      if (p.alive) alivePlayers.push(p);
      if (!p.isBot && p.team !== 'NONE') {
        humanTeams.add(p.team);
      }
    }

    for (const bot of room.players.values()) {
      if (!bot.isBot) continue;
      const isHumanTeammate =
        room.mode !== 'deathmatch' && bot.team !== 'NONE' && humanTeams.has(bot.team);
      const brain = this.getBrain(bot.id, now);

      // 1. Agent Draft Auto-Lock
      if (room.phase === 'DRAFT') {
        if (!bot.lockedAgent && now >= brain.draftLockAt) {
          const taken = new Set(
            [...room.players.values()]
              .filter((o) => o.id !== bot.id && o.team === bot.team && o.lockedAgent)
              .map((o) => o.agentId)
          );
          const candidate = AGENTS.find((a) => !taken.has(a.id)) ?? AGENTS[0];
          room.lockAgent(bot.id, candidate.id);
        }
        continue;
      }

      if (!bot.alive || room.phase === 'WAITING' || room.phase === 'POST_ROUND' || room.phase === 'MATCH_END') {
        this.resetTransientCombatState(brain, now);
        continue;
      }

      // 2. Buy Phase Economy Purchasing
      if (room.phase === 'BUY' && brain.lastBuyRound !== room.roundNumber) {
        brain.lastBuyRound = room.roundNumber;
        this.performBuy(room, bot);
      }

      // 3. Reload Check
      const activeWeapon = WEAPONS[room.getActiveWeaponId(bot)];
      if (activeWeapon.magSize > 0 && bot.ammoInMag <= 0 && bot.reserveAmmo > 0 && !bot.reloading) {
        room.handleReload(bot.id);
      }

      // 4. Find visible enemies (preserves exact sight/reaction rules)
      const eyeY = bot.y + (bot.crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND);
      const eyeOrigin = { x: bot.x, y: eyeY, z: bot.z };
      let targetEnemy: PlayerNetState | null = null;
      let targetDist = Infinity;

      const fwdX = -Math.sin(bot.yaw);
      const fwdZ = -Math.cos(bot.yaw);

      for (const other of alivePlayers) {
        if (other.id === bot.id) continue;
        if (room.mode !== 'deathmatch' && other.team === bot.team) continue;

        const dx = other.x - bot.x;
        const dy = other.y + 1.1 - eyeY;
        const dz = other.z - bot.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 68) continue;

        // Respect Nyx Phase Shroud stealth unless revealed or point-blank
        if (other.cloakedUntil > now && other.revealedUntil <= now && dist > 2.8) {
          brain.firstSeenEnemyAt.delete(other.id);
          continue;
        }

        const horiz = Math.hypot(dx, dz) || 1;
        const dot = (dx / horiz) * fwdX + (dz / horiz) * fwdZ;
        const dir = { x: dx / dist, y: dy / dist, z: dz / dist };

        const losHit = raycastWorld(eyeOrigin, dir, dist - 0.3, room.map, room.abilities, buyBarriersActive);
        if (losHit) {
          brain.firstSeenEnemyAt.delete(other.id);
          continue;
        }

        // Respect active smoke domes blocking sightlines unless enemy is revealed
        if (other.revealedUntil <= now && dist > 2.5) {
          let blockedBySmoke = false;
          for (const ab of room.abilities) {
            if (ab.effectType !== 'smoke') continue;
            const abDx = ab.x - bot.x;
            const abDz = ab.z - bot.z;
            const segX = other.x - bot.x;
            const segZ = other.z - bot.z;
            const segLenSq = segX * segX + segZ * segZ || 1;
            const t = Math.max(0, Math.min(1, (abDx * segX + abDz * segZ) / segLenSq));
            const closestX = bot.x + segX * t;
            const closestZ = bot.z + segZ * t;
            if (Math.hypot(ab.x - closestX, ab.z - closestZ) <= ab.radius * 0.9) {
              blockedBySmoke = true;
              break;
            }
          }
          if (blockedBySmoke) {
            brain.firstSeenEnemyAt.delete(other.id);
            continue;
          }
        }

        const noticed = dot >= profile.fovCos || dist < 11 || other.revealedUntil > now;
        if (!noticed) continue;

        if (!brain.firstSeenEnemyAt.has(other.id)) {
          brain.firstSeenEnemyAt.set(other.id, now);
        }

        if (dist < targetDist) {
          targetDist = dist;
          targetEnemy = other;
        }
      }

      for (const seenId of brain.firstSeenEnemyAt.keys()) {
        const other = room.players.get(seenId);
        if (!other || !other.alive) brain.firstSeenEnemyAt.delete(seenId);
      }

      if (targetEnemy) {
        brain.lastThreatPos = { x: targetEnemy.x, y: targetEnemy.y, z: targetEnemy.z };
        brain.lastThreatSeenAt = now;
        brain.chaseTarget = null;
        if (brain.duelStartedAt === 0) {
          brain.duelStartedAt = now;
        }
      } else {
        brain.duelStartedAt = 0;
      }

      // 5. Process Human Reaction Delay for Incoming Fire / Dodges / Reposition
      const flashed = bot.flashedUntil > now;
      if (brain.pendingReactAt > 0 && now >= brain.pendingReactAt && !flashed) {
        const threat = brain.pendingReactThreat ?? brain.lastThreatPos;
        brain.pendingReactAt = 0;
        brain.pendingReactThreat = null;

        if (threat) {
          brain.strafeDir = brain.strafeDir === 1 ? -1 : 1;
          brain.strafeSwitchAt = now + 520 + Math.random() * 580;

          const toThreatX = threat.x - bot.x;
          const toThreatZ = threat.z - bot.z;
          const tLen = Math.hypot(toThreatX, toThreatZ) || 1;
          const perpX = (-toThreatZ / tLen) * brain.strafeDir;
          const perpZ = (toThreatX / tLen) * brain.strafeDir;
          const retreatBias = bot.hp < 50 ? -0.45 : -0.15;
          const dX = perpX + (toThreatX / tLen) * retreatBias;
          const dZ = perpZ + (toThreatZ / tLen) * retreatBias;
          const dLen = Math.hypot(dX, dZ) || 1;
          brain.dodgeDirX = dX / dLen;
          brain.dodgeDirZ = dZ / dLen;
          brain.dodgeUntil = now + 320 + Math.random() * 240;

          if (Math.random() < brain.crouchHabit && now >= brain.nextCrouchAllowedAt) {
            brain.crouchUntil = now + 260 + Math.random() * 240;
            brain.nextCrouchAllowedAt = now + 2800 + Math.random() * 2000;
          } else if (
            brain.grounded &&
            Math.hypot(toThreatX, toThreatZ) < 12 &&
            Math.random() < 0.05 &&
            now >= brain.nextJumpAllowedAt &&
            room.phase !== 'BUY'
          ) {
            bot.vy = 5.9;
            brain.grounded = false;
            brain.nextJumpAllowedAt = now + 5500 + Math.random() * 3500;
          }
        }
      }

      // 6. Determine Tactical Movement Objective, Cover, Retreat & Flanking
      let moveDest: NavPoint | null = null;
      let holdForObjective = false;
      const recentlyThreatened = brain.lastThreatPos !== null && now - brain.lastThreatSeenAt < 4500;
      const underFire = now - brain.lastDamagedAt < 2600;

      // Trigger mid-duel tactical reposition if fighting in the open for > 2.2s
      if (
        targetEnemy &&
        brain.duelStartedAt > 0 &&
        now - brain.duelStartedAt > 2400 &&
        now > brain.repositionUntil + 3500 &&
        Math.random() < 0.45 * dt
      ) {
        brain.repositionUntil = now + 1100 + Math.random() * 600;
      }

      const shouldSeekCover =
        !flashed &&
        room.phase !== 'BUY' &&
        recentlyThreatened &&
        (bot.reloading ||
          (bot.hp < 40 && (underFire || Boolean(targetEnemy))) ||
          (bot.hp < 60 && underFire && brain.aggression < 0.55) ||
          now < brain.repositionUntil);

      if (shouldSeekCover && brain.lastThreatPos) {
        if (
          (!brain.coverTarget || Math.hypot(bot.x - brain.coverTarget.x, bot.z - brain.coverTarget.z) > 16) &&
          now >= brain.coverSearchCooldownAt
        ) {
          brain.coverSearchCooldownAt = now + 750;
          const occupied = alivePlayers
            .filter((o) => o.id !== bot.id)
            .map((o) => ({ x: o.x, z: o.z }));
          const foundCover = findBestCoverPoint(
            room.mapId,
            bot.x,
            bot.y,
            bot.z,
            brain.lastThreatPos.x,
            brain.lastThreatPos.y,
            brain.lastThreatPos.z,
            room.abilities,
            buyBarriersActive,
            occupied
          );
          if (foundCover) {
            brain.coverTarget = foundCover;
          } else if (bot.hp < 42 || bot.reloading) {
            // No adjacent cover box: pick an intelligent retreat position away from threat
            const retreat = pickRetreatPoint(
              room.mapId,
              bot.x,
              bot.y,
              bot.z,
              brain.lastThreatPos.x,
              brain.lastThreatPos.z,
              room.abilities,
              buyBarriersActive
            );
            if (retreat) {
              brain.coverTarget = retreat;
              brain.tacticalState = 'RETREAT';
            }
          }
        }

        if (brain.coverTarget) {
          const distToCover = Math.hypot(bot.x - brain.coverTarget.x, bot.z - brain.coverTarget.z);
          if (distToCover <= 1.25) {
            if (brain.tacticalState !== 'HOLD_COVER') {
              brain.tacticalState = 'HOLD_COVER';
              brain.holdCoverUntil = now + 650 + Math.random() * 750;
              holdForObjective = true;
            } else if (now < brain.holdCoverUntil || (bot.reloading && now < brain.holdCoverUntil + 1200)) {
              holdForObjective = true;
            } else {
              // Done holding cover — peek/flank instead of camping the same spot forever
              brain.coverTarget = null;
              brain.repositionUntil = 0;
              brain.coverSearchCooldownAt = now + 2400;
              brain.tacticalState = 'NAVIGATE';
            }
          } else {
            if (brain.tacticalState !== 'RETREAT') brain.tacticalState = 'SEEK_COVER';
            moveDest = brain.coverTarget;
          }
        }
      } else if (brain.tacticalState === 'HOLD_COVER') {
        if (now < brain.holdCoverUntil && (bot.reloading || (underFire && bot.hp < 50))) {
          holdForObjective = true;
        } else {
          brain.coverTarget = null;
          brain.tacticalState = 'NAVIGATE';
        }
      } else {
        brain.coverTarget = null;
      }

      // Standard mode objectives when not taking/holding cover
      if (!moveDest && !holdForObjective && brain.tacticalState !== 'HOLD_COVER') {
        if (room.mode === 'practice') {
          if (targetEnemy && targetDist < 18) {
            brain.tacticalState = 'ENGAGE';
            moveDest = findNearestWalkablePoint(
              room.mapId,
              targetEnemy.x + brain.personalOffset.x,
              Math.max(-14, Math.min(12, targetEnemy.z - 6)),
              room.abilities,
              buyBarriersActive
            );
          } else {
            brain.tacticalState = 'NAVIGATE';
            if (
              !brain.roamTarget ||
              now > brain.roamExpiresAt ||
              Math.hypot(bot.x - brain.roamTarget.x, bot.z - brain.roamTarget.z) < 1.8
            ) {
              const rawX = (Math.random() - 0.5) * 24;
              const rawZ = -10 + Math.random() * 20;
              brain.roamTarget = findNearestWalkablePoint(
                room.mapId,
                rawX,
                rawZ,
                room.abilities,
                buyBarriersActive
              );
              brain.roamExpiresAt = now + 3500 + Math.random() * 2500;
            }
            moveDest = brain.roamTarget;
          }
        } else if (room.mode === 'deathmatch' || room.mode === 'tdm') {
          if (targetEnemy && targetDist < 26) {
            brain.tacticalState = 'ENGAGE';
            moveDest = { x: targetEnemy.x, z: targetEnemy.z };
          } else if (
            brain.lastThreatPos &&
            now - brain.lastThreatSeenAt < 4000 &&
            bot.hp > 42 &&
            brain.aggression > 0.3
          ) {
            // Latched chase or flank target (never continuously rotates in circles)
            brain.tacticalState = 'CHASE';
            if (!brain.chaseTarget || now > brain.chaseExpiresAt) {
              const wantsFlank = Math.random() < 0.42;
              const flankPt = wantsFlank
                ? pickFlankPoint(
                    room.mapId,
                    bot.x,
                    bot.y,
                    bot.z,
                    brain.lastThreatPos.x,
                    brain.lastThreatPos.z,
                    brain.avoidDir,
                    room.abilities,
                    buyBarriersActive
                  )
                : null;
              brain.chaseTarget =
                flankPt ??
                findNearestWalkablePoint(
                  room.mapId,
                  brain.lastThreatPos.x,
                  brain.lastThreatPos.z,
                  room.abilities,
                  buyBarriersActive
                );
              brain.chaseExpiresAt = now + 2600 + Math.random() * 1200;
            }
            moveDest = brain.chaseTarget;
            if (Math.hypot(bot.x - brain.chaseTarget.x, bot.z - brain.chaseTarget.z) < 2.0) {
              brain.lastThreatPos = null;
              brain.chaseTarget = null;
            }
          } else {
            brain.tacticalState = 'NAVIGATE';
            if (
              !brain.roamTarget ||
              now > brain.roamExpiresAt ||
              Math.hypot(bot.x - brain.roamTarget.x, bot.z - brain.roamTarget.z) < 2.2
            ) {
              if (brain.roamTarget && Math.random() < 0.25 && now > brain.roamPauseUntil + 3000) {
                // Brief human angle-check pause on arrival before rotating onward
                brain.roamPauseUntil = now + 280 + Math.random() * 380;
              }
              const nextPt = pickTacticalRoamPoint(
                room.mapId,
                bot.x,
                bot.z,
                14,
                44,
                brain.roamDirX,
                brain.roamDirZ
              );
              const rdx = nextPt.x - bot.x;
              const rdz = nextPt.z - bot.z;
              const rLen = Math.hypot(rdx, rdz) || 1;
              brain.roamDirX = rdx / rLen;
              brain.roamDirZ = rdz / rLen;
              brain.roamTarget = nextPt;
              brain.roamExpiresAt = now + 6000 + Math.random() * 3500;
            }
            if (now < brain.roamPauseUntil) {
              holdForObjective = true;
            } else {
              moveDest = brain.roamTarget;
            }
          }
        } else {
          // Tactical 5v5 (Competitive / Unrated / Custom)
          if (room.phase === 'BUY') {
            brain.tacticalState = 'NAVIGATE';
            const stageX = brain.targetSite === 'A' ? -25 : 25;
            const stageZ = bot.team === 'ATTACKER' ? 18 : -19;
            moveDest = findNearestWalkablePoint(
              room.mapId,
              stageX + brain.personalOffset.x,
              stageZ + brain.personalOffset.z,
              room.abilities,
              buyBarriersActive
            );
          } else if (bot.team === 'ATTACKER') {
            if (room.corePlanted && room.corePos) {
              const dCore = Math.hypot(bot.x - room.corePos.x, bot.z - room.corePos.z);
              if (dCore > 9) {
                brain.tacticalState = 'NAVIGATE';
                moveDest = findNearestWalkablePoint(
                  room.mapId,
                  room.corePos.x + brain.personalOffset.x,
                  room.corePos.z + brain.personalOffset.z,
                  room.abilities,
                  buyBarriersActive
                );
              } else {
                holdForObjective = true;
              }
            } else if (!room.coreCarrierId && room.coreDroppedPos) {
              brain.tacticalState = 'NAVIGATE';
              moveDest = { x: room.coreDroppedPos.x, z: room.coreDroppedPos.z };
            } else {
              const site = room.map.bombSites.find((s) => s.id === brain.targetSite) ?? room.map.bombSites[0];
              const plantSpotX = site.id === 'A' ? site.x + 4.2 : site.x - 4.2;
              const plantSpotZ = site.z;
              const dSite = Math.hypot(bot.x - site.x, bot.z - site.z);
              if (bot.hasCore && dSite <= site.radius - 0.8 && (!targetEnemy || targetDist > 12)) {
                holdForObjective = true;
                if (room.plantingPlayerId !== bot.id) {
                  room.handleCoreAction(bot.id, 'plant_start');
                }
              } else {
                if (room.plantingPlayerId === bot.id) {
                  room.handleCoreAction(bot.id, 'plant_stop');
                }
                brain.tacticalState = targetEnemy ? 'ENGAGE' : 'NAVIGATE';
                moveDest = findNearestWalkablePoint(
                  room.mapId,
                  plantSpotX + (bot.hasCore ? 0 : brain.personalOffset.x),
                  plantSpotZ + (bot.hasCore ? 0 : brain.personalOffset.z),
                  room.abilities,
                  buyBarriersActive
                );
              }
            }
          } else {
            // DEFENDER
            if (room.corePlanted && room.corePos) {
              const dCore = Math.hypot(bot.x - room.corePos.x, bot.z - room.corePos.z);
              if (dCore <= 2.9 && (!targetEnemy || targetDist > 9)) {
                holdForObjective = true;
                if (room.defusingPlayerId !== bot.id) {
                  room.handleCoreAction(bot.id, 'defuse_start');
                }
              } else {
                if (room.defusingPlayerId === bot.id) {
                  room.handleCoreAction(bot.id, 'defuse_stop');
                }
                brain.tacticalState = 'NAVIGATE';
                moveDest = { x: room.corePos.x, z: room.corePos.z };
              }
            } else {
              const site = room.map.bombSites.find((s) => s.id === brain.targetSite) ?? room.map.bombSites[0];
              const holdX = (site.id === 'A' ? site.x + 4.5 : site.x - 4.5) + brain.personalOffset.x;
              const holdZ = site.z - 2.5 + brain.personalOffset.z;
              if (Math.hypot(bot.x - holdX, bot.z - holdZ) > 3.2) {
                brain.tacticalState = 'NAVIGATE';
                moveDest = findNearestWalkablePoint(room.mapId, holdX, holdZ, room.abilities, buyBarriersActive);
              } else {
                holdForObjective = true;
              }
            }
          }
        }
      }

      // 7. Recompute A* Path + Corner-Slicing Lookahead
      if (moveDest && !holdForObjective) {
        const goalChanged =
          !brain.pathGoal ||
          Math.hypot(moveDest.x - brain.pathGoal.x, moveDest.z - brain.pathGoal.z) > 2.6;
        if (goalChanged || brain.pathIdx >= brain.path.length || now >= brain.nextRepathAt) {
          brain.path = computeNavPath(
            room.mapId,
            bot.x,
            bot.y,
            bot.z,
            moveDest.x,
            moveDest.z,
            room.abilities,
            buyBarriersActive
          );
          brain.pathIdx = 0;
          brain.pathGoal = { x: moveDest.x, z: moveDest.z };
          brain.nextRepathAt = now + 420 + Math.random() * 240;
        }

        while (
          brain.pathIdx < brain.path.length - 1 &&
          (Math.hypot(brain.path[brain.pathIdx].x - bot.x, brain.path[brain.pathIdx].z - bot.z) < 1.25 ||
            (Math.hypot(brain.path[brain.pathIdx + 1].x - bot.x, brain.path[brain.pathIdx + 1].z - bot.z) < 9.5 &&
              hasGridLineOfSight(
                room.mapId,
                bot.x,
                bot.z,
                brain.path[brain.pathIdx + 1].x,
                brain.path[brain.pathIdx + 1].z,
                room.abilities,
                buyBarriersActive
              )))
        ) {
          brain.pathIdx++;
        }
      }

      // 8. Combat Aim, Utility & Firing (Preserves exact profile reaction/aim accuracy)
      const activeWaypoint =
        brain.pathIdx < brain.path.length ? brain.path[brain.pathIdx] : moveDest;

      if (targetEnemy && !flashed) {
        const seenSince = brain.firstSeenEnemyAt.get(targetEnemy.id) ?? now;
        const aimDx = targetEnemy.x - bot.x;
        const aimDz = targetEnemy.z - bot.z;
        const desiredYaw = Math.atan2(-aimDx, -aimDz);
        const turnRate = (profile.turnSpeedScale ?? 6) * (isHumanTeammate ? 0.72 : 1);
        bot.yaw = this.lerpAngle(bot.yaw, desiredYaw, Math.min(1, dt * turnRate));

        const headshotChance = isHumanTeammate ? 0 : profile.headshotChance;
        const aimHead = Math.random() < headshotChance;
        const targetAimY = targetEnemy.y + (aimHead ? 1.54 : 1.05);
        const horiz = Math.hypot(aimDx, aimDz) || 1;
        const desiredPitch = Math.atan2(targetAimY - eyeY, horiz);
        bot.pitch = bot.pitch + (desiredPitch - bot.pitch) * Math.min(1, dt * turnRate);

        if (
          room.phase !== 'BUY' &&
          now - brain.lastAbilityAt > 5500 &&
          Math.random() < profile.utilityChance * dt * 2.5
        ) {
          this.tryBotAbility(room, bot, targetEnemy, eyeOrigin, now);
          brain.lastAbilityAt = now;
        }

        const effectiveReactionMs = isHumanTeammate ? profile.reactionMs + 260 : profile.reactionMs;
        if (
          room.phase !== 'BUY' &&
          now - seenSince >= effectiveReactionMs &&
          now >= brain.burstPauseUntil &&
          !bot.reloading &&
          bot.ammoInMag > 0 &&
          room.plantingPlayerId !== bot.id &&
          room.defusingPlayerId !== bot.id
        ) {
          const effectiveCooldownScale = isHumanTeammate
            ? profile.fireCooldownScale * 1.45
            : profile.fireCooldownScale;
          const fireRateMs = (1000 / Math.max(0.5, activeWeapon.fireRateRps)) * effectiveCooldownScale;
          if (now - bot.lastShotAt >= fireRateMs) {
            const effectiveJitter = isHumanTeammate
              ? Math.max(0.58, profile.aimJitterRad * 2.15)
              : profile.aimJitterRad;
            const jitterX = (Math.random() - 0.5) * effectiveJitter;
            const jitterY = (Math.random() - 0.5) * effectiveJitter;
            const shotYaw = bot.yaw + jitterX;
            const shotPitch = bot.pitch + jitterY;
            const cosP = Math.cos(shotPitch);
            const dirX = -Math.sin(shotYaw) * cosP;
            const dirY = Math.sin(shotPitch);
            const dirZ = -Math.cos(shotYaw) * cosP;

            room.handleFire(bot.id, {
              originX: bot.x,
              originY: eyeY,
              originZ: bot.z,
              dirX,
              dirY,
              dirZ,
              ads: targetDist > 16,
              clientTime: now,
            });

            brain.burstRemaining--;
            if (brain.burstRemaining <= 0) {
              const burstMax = isHumanTeammate
                ? Math.max(profile.burstMin, profile.burstMax - 1)
                : profile.burstMax;
              brain.burstRemaining =
                profile.burstMin + Math.floor(Math.random() * (burstMax - profile.burstMin + 1));
              brain.burstPauseUntil = now + (isHumanTeammate ? 280 : 180) + Math.random() * 240;
            }
          }
        }
      } else if (brain.lastThreatPos && now - brain.lastThreatSeenAt < 2000 && !flashed) {
        const lookDx = brain.lastThreatPos.x - bot.x;
        const lookDz = brain.lastThreatPos.z - bot.z;
        const desiredYaw = Math.atan2(-lookDx, -lookDz);
        bot.yaw = this.lerpAngle(bot.yaw, desiredYaw, Math.min(1, dt * 6.0));
        bot.pitch = bot.pitch * (1 - Math.min(1, dt * 6));
      } else if (activeWaypoint) {
        // Pre-aim upcoming corner turn + natural non-periodic human glance
        let lookPt = activeWaypoint;
        if (
          brain.pathIdx < brain.path.length - 1 &&
          Math.hypot(activeWaypoint.x - bot.x, activeWaypoint.z - bot.z) < 2.2
        ) {
          lookPt = brain.path[brain.pathIdx + 1];
        }
        if (now >= brain.glanceSwitchAt) {
          brain.glanceTarget = (Math.random() - 0.5) * 0.46;
          brain.glanceSwitchAt = now + 1200 + Math.random() * 1700;
        }
        brain.glanceCurrent += (brain.glanceTarget - brain.glanceCurrent) * Math.min(1, dt * 3.2);
        const baseYaw = Math.atan2(-(lookPt.x - bot.x), -(lookPt.z - bot.z));
        bot.yaw = this.lerpAngle(bot.yaw, baseYaw + brain.glanceCurrent, Math.min(1, dt * 5.8));
        bot.pitch = bot.pitch * (1 - Math.min(1, dt * 6));
      }

      // 9. Organic Steering, Balanced Combat Strafing, Dodging & Obstacle Avoidance
      let desiredDirX = 0;
      let desiredDirZ = 0;
      const botInUmbraSmoke =
        bot.agentId === 'umbra' &&
        room.abilities.some((ab) => ab.effectType === 'smoke' && Math.hypot(bot.x - ab.x, bot.z - ab.z) <= ab.radius);
      const botPassiveSpeed = bot.agentId === 'kael' ? 1.1 : botInUmbraSmoke ? 1.2 : 1.0;
      const botOverdrive = bot.overdriveUntil > now ? 1.22 : 1.0;
      const botSlow = (bot.slowedUntil ?? 0) > now ? 0.68 : 1.0;
      const baseSpeed = 5.55 * activeWeapon.moveSpeedMultiplier * brain.speedPersonality * botPassiveSpeed * botOverdrive * botSlow;
      let targetSpeed = baseSpeed;

      const fightingInOpen =
        targetEnemy &&
        !flashed &&
        targetDist < 26 &&
        !holdForObjective &&
        brain.tacticalState !== 'SEEK_COVER' &&
        brain.tacticalState !== 'RETREAT';

      if (now < brain.dodgeUntil && !holdForObjective) {
        desiredDirX = brain.dodgeDirX;
        desiredDirZ = brain.dodgeDirZ;
        targetSpeed = baseSpeed * 1.06;
      } else if (fightingInOpen && targetEnemy) {
        // Deliberate, human-paced strafe intervals (avoids twitchy ADAD spam)
        if (now >= brain.strafeSwitchAt) {
          if (Math.random() < 0.28) {
            brain.strafePauseUntil = now + 150 + Math.random() * 170;
          }
          brain.strafeDir = brain.strafeDir === 1 ? -1 : 1;
          brain.strafeSwitchAt = now + 520 + Math.random() * 750;
        }
        if (now >= brain.radialSwitchAt) {
          brain.radialBias = (Math.random() - 0.5) * 0.48;
          brain.radialSwitchAt = now + 850 + Math.random() * 950;
        }

        const toEnemyX = targetEnemy.x - bot.x;
        const toEnemyZ = targetEnemy.z - bot.z;
        const toEnemyDist = Math.hypot(toEnemyX, toEnemyZ) || 1;
        const dirToEnemyX = toEnemyX / toEnemyDist;
        const dirToEnemyZ = toEnemyZ / toEnemyDist;
        const rightX = -dirToEnemyZ;
        const rightZ = dirToEnemyX;

        const isMicroPausing = now < brain.strafePauseUntil;
        const strafeScale = isMicroPausing
          ? 0.12
          : Math.max(0.32, Math.min(0.68, profile.strafeStrength * 1.8));
        let rad = brain.radialBias;
        if (toEnemyDist < 6.0) rad = -0.5;
        else if (toEnemyDist > 19) rad = 0.5;

        let candX = rightX * brain.strafeDir * strafeScale + dirToEnemyX * rad;
        let candZ = rightZ * brain.strafeDir * strafeScale + dirToEnemyZ * rad;
        const cLen = Math.hypot(candX, candZ) || 1;
        candX /= cLen;
        candZ /= cLen;

        if (
          !isPointWalkable(
            room.mapId,
            bot.x + candX * 1.15,
            bot.z + candZ * 1.15,
            bot.y,
            room.abilities,
            buyBarriersActive
          )
        ) {
          brain.strafeDir = brain.strafeDir === 1 ? -1 : 1;
          brain.strafeSwitchAt = now + 550 + Math.random() * 550;
          candX = rightX * brain.strafeDir * strafeScale + dirToEnemyX * 0.22;
          candZ = rightZ * brain.strafeDir * strafeScale + dirToEnemyZ * 0.22;
          const flipLen = Math.hypot(candX, candZ) || 1;
          candX /= flipLen;
          candZ /= flipLen;
          if (
            !isPointWalkable(
              room.mapId,
              bot.x + candX * 1.05,
              bot.z + candZ * 1.05,
              bot.y,
              room.abilities,
              buyBarriersActive
            )
          ) {
            if (activeWaypoint) {
              const wx = activeWaypoint.x - bot.x;
              const wz = activeWaypoint.z - bot.z;
              const wl = Math.hypot(wx, wz) || 1;
              candX = wx / wl;
              candZ = wz / wl;
            } else {
              candX = 0;
              candZ = 0;
            }
          }
        }

        desiredDirX = candX;
        desiredDirZ = candZ;
        targetSpeed = isMicroPausing ? baseSpeed * 0.35 : baseSpeed * 0.82;

        if (
          brain.grounded &&
          now >= brain.nextCrouchAllowedAt &&
          Math.random() < brain.crouchHabit * dt * 0.6
        ) {
          brain.crouchUntil = now + 240 + Math.random() * 240;
          brain.nextCrouchAllowedAt = now + 3000 + Math.random() * 2200;
        }
      } else if (activeWaypoint && !holdForObjective) {
        const dx = activeWaypoint.x - bot.x;
        const dz = activeWaypoint.z - bot.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.45) {
          desiredDirX = dx / dist;
          desiredDirZ = dz / dist;
          if (brain.pathIdx >= brain.path.length - 1 && dist < 1.9) {
            targetSpeed = baseSpeed * Math.max(0.4, dist / 1.9);
          }
          if (brain.tacticalState === 'SEEK_COVER' || brain.tacticalState === 'RETREAT') {
            targetSpeed = baseSpeed * 1.08;
          }
        }
      }

      // 10. Predictive Whisker Obstacle Avoidance + Bot-to-Bot Separation
      let sepX = 0;
      let sepZ = 0;
      for (const other of alivePlayers) {
        if (other.id === bot.id) continue;
        const dx = bot.x - other.x;
        const dz = bot.z - other.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 1.7) {
          const strength = ((1.7 - d) / 1.7) * 1.15;
          const nx = dx / d;
          const nz = dz / d;
          sepX += nx * strength;
          sepZ += nz * strength;
          sepX += -nz * brain.avoidDir * strength * 0.4;
          sepZ += nx * brain.avoidDir * strength * 0.4;
        }
      }

      const hasMoveIntent = Math.hypot(desiredDirX, desiredDirZ) > 0.05;
      if (hasMoveIntent) {
        const feelDist = 1.25;
        const cClear = isPointWalkable(
          room.mapId,
          bot.x + desiredDirX * feelDist,
          bot.z + desiredDirZ * feelDist,
          bot.y,
          room.abilities,
          buyBarriersActive
        );
        if (!cClear) {
          const sin35 = 0.5736;
          const cos35 = 0.8192;
          const lx = desiredDirX * cos35 - desiredDirZ * sin35;
          const lz = desiredDirX * sin35 + desiredDirZ * cos35;
          const rx = desiredDirX * cos35 + desiredDirZ * sin35;
          const rz = -desiredDirX * sin35 + desiredDirZ * cos35;

          const lClear = isPointWalkable(
            room.mapId,
            bot.x + lx * 1.35,
            bot.z + lz * 1.35,
            bot.y,
            room.abilities,
            buyBarriersActive
          );
          const rClear = isPointWalkable(
            room.mapId,
            bot.x + rx * 1.35,
            bot.z + rz * 1.35,
            bot.y,
            room.abilities,
            buyBarriersActive
          );

          if (lClear && !rClear) {
            desiredDirX = lx;
            desiredDirZ = lz;
          } else if (rClear && !lClear) {
            desiredDirX = rx;
            desiredDirZ = rz;
          } else if (lClear && rClear) {
            desiredDirX = brain.avoidDir === 1 ? lx : rx;
            desiredDirZ = brain.avoidDir === 1 ? lz : rz;
          } else {
            const perpX = -desiredDirZ * brain.avoidDir;
            const perpZ = desiredDirX * brain.avoidDir;
            desiredDirX = perpX;
            desiredDirZ = perpZ;
            brain.nextRepathAt = 0;
          }
        }
      }

      let finalDirX = desiredDirX + sepX * 0.65;
      let finalDirZ = desiredDirZ + sepZ * 0.65;
      const finalLen = Math.hypot(finalDirX, finalDirZ);

      const crouchingInCover = brain.tacticalState === 'HOLD_COVER' && now < brain.holdCoverUntil;
      bot.crouching =
        !holdForObjective && (now < brain.crouchUntil || crouchingInCover) && room.phase !== 'BUY';

      if (finalLen > 0.08 && (!holdForObjective || Math.hypot(sepX, sepZ) > 0.35)) {
        finalDirX /= finalLen;
        finalDirZ /= finalLen;
        const effectiveSpeed =
          (hasMoveIntent ? targetSpeed : baseSpeed * 0.5) * (bot.crouching ? 0.62 : 1.0);
        const desiredVx = finalDirX * effectiveSpeed;
        const desiredVz = finalDirZ * effectiveSpeed;

        // Smooth human acceleration / directional inertia
        const accelRate = brain.grounded ? 12.5 : 4.2;
        const alpha = 1 - Math.exp(-accelRate * dt);
        bot.vx += (desiredVx - bot.vx) * alpha;
        bot.vz += (desiredVz - bot.vz) * alpha;

        bot.sprinting =
          !targetEnemy &&
          !bot.crouching &&
          room.phase !== 'BUY' &&
          Math.hypot(bot.vx, bot.vz) > 3.6;
      } else {
        const decelRate = brain.grounded ? 11.5 : 2.0;
        const alpha = 1 - Math.exp(-decelRate * dt);
        bot.vx += (0 - bot.vx) * alpha;
        bot.vz += (0 - bot.vz) * alpha;
        if (Math.hypot(bot.vx, bot.vz) < 0.08) {
          bot.vx = 0;
          bot.vz = 0;
        }
        bot.sprinting = false;
      }

      // 11. Authoritative Physics Step
      const pos = { x: bot.x, y: bot.y, z: bot.z };
      const vel = { x: bot.vx, y: bot.vy, z: bot.vz };
      const phys = resolvePlayerPhysics(pos, vel, dt, room.map, bot.crouching, room.abilities, buyBarriersActive);
      brain.grounded = phys.grounded;

      // 12. Rolling Anti-Stuck Watchdog (650ms window)
      if (now - brain.stuckWindowAt >= 650) {
        const windowMoved = Math.hypot(pos.x - brain.stuckWindowPos.x, pos.z - brain.stuckWindowPos.z);
        const tryingToMove = hasMoveIntent && !holdForObjective && targetSpeed > 1.5;

        if (tryingToMove && windowMoved < 0.38) {
          brain.stuckStrikes++;
          brain.avoidDir = brain.avoidDir === 1 ? -1 : 1;
          brain.nextRepathAt = 0;

          if (brain.stuckStrikes >= 2) {
            brain.roamTarget = null;
            brain.chaseTarget = null;
            brain.coverTarget = null;
            brain.path = [];
            if (brain.grounded && now >= brain.nextJumpAllowedAt) {
              vel.y = 5.4;
              brain.grounded = false;
              brain.nextJumpAllowedAt = now + 2600;
            }
            const safe = findNearestWalkablePoint(
              room.mapId,
              pos.x,
              pos.z,
              room.abilities,
              buyBarriersActive
            );
            const sx = safe.x - pos.x;
            const sz = safe.z - pos.z;
            const sd = Math.hypot(sx, sz);
            if (sd > 0.2 && sd < 3.0) {
              vel.x = (sx / sd) * baseSpeed;
              vel.z = (sz / sd) * baseSpeed;
            }
            brain.stuckStrikes = 0;
          }
        } else {
          brain.stuckStrikes = 0;
        }

        brain.stuckWindowPos = { x: pos.x, z: pos.z };
        brain.stuckWindowAt = now;
      }

      bot.x = pos.x;
      bot.y = pos.y;
      bot.z = pos.z;
      bot.vx = vel.x;
      bot.vy = vel.y;
      bot.vz = vel.z;
      bot.lastValidMoveAt = now;
    }
  }

  private performBuy(room: BotRoomHost, bot: PlayerNetState): void {
    if (room.mode === 'deathmatch' || room.mode === 'tdm' || room.mode === 'practice') return;

    if (bot.credits >= 3900 && bot.armor < 50) {
      room.handleBuy(bot.id, { itemType: 'armor_heavy' });
    } else if (bot.credits >= 1500 && bot.armor < 25) {
      room.handleBuy(bot.id, { itemType: 'armor_light' });
    }

    if (!bot.primaryWeapon) {
      if (bot.credits >= 2900) {
        const rifle: WeaponId = Math.random() < 0.5 ? 'vanguard_ar' : 'eclipse_carbine';
        room.handleBuy(bot.id, { itemType: 'weapon', weaponId: rifle });
      } else if (bot.credits >= 1600) {
        room.handleBuy(bot.id, { itemType: 'weapon', weaponId: 'bastion_pdw' });
      } else if (bot.credits >= 1100) {
        room.handleBuy(bot.id, { itemType: 'weapon', weaponId: 'viper_c9' });
      } else if (bot.credits >= 500 && bot.secondaryWeapon === 'kestrel_9') {
        room.handleBuy(bot.id, { itemType: 'weapon', weaponId: 'hornet_auto' });
      }
    }

    for (const slot of ['Q', 'E', 'C'] as AbilitySlot[]) {
      if (bot.credits >= 250 && bot.abilityCharges[slot] === 0) {
        room.handleBuy(bot.id, { itemType: 'ability', abilitySlot: slot });
      }
    }
  }

  private tryBotAbility(
    room: BotRoomHost,
    bot: PlayerNetState,
    enemy: PlayerNetState,
    eyeOrigin: { x: number; y: number; z: number },
    now: number
  ): void {
    const agent = AGENT_BY_ID[bot.agentId];
    if (!agent) return;

    const dx = enemy.x - eyeOrigin.x;
    const dy = enemy.y + 1.0 - eyeOrigin.y;
    const dz = enemy.z - eyeOrigin.z;
    const len = Math.hypot(dx, dy, dz) || 1;

    for (const ab of agent.abilities) {
      if (ab.isUltimate) {
        if (bot.ultPoints < bot.ultRequired) continue;
      } else {
        if (bot.abilityCharges[ab.slot] <= 0 || bot.abilityCooldowns[ab.slot] > now) continue;
      }

      const wantOffensive =
        ab.effectType === 'flash' ||
        ab.effectType === 'molotov' ||
        ab.effectType === 'grenade' ||
        ab.effectType === 'recon' ||
        ab.effectType === 'smoke';
      const wantHeal = ab.effectType === 'heal' && bot.hp < 65;
      const wantBuff = ab.effectType === 'stim' || ab.effectType === 'overdrive';
      const wantTurret = ab.effectType === 'turret' || ab.effectType === 'wall';

      if (wantOffensive || wantHeal || wantBuff || wantTurret) {
        room.handleUseAbility(bot.id, {
          slot: ab.slot,
          targetX: enemy.x,
          targetY: enemy.y,
          targetZ: enemy.z,
          dirX: dx / len,
          dirY: dy / len,
          dirZ: dz / len,
        });
        return;
      }
    }
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }
}

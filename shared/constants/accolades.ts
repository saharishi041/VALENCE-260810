import type { GameModeId, PlayerNetState, PostMatchAccolade } from '../types/game.ts';

function compareNumberDesc(a: number, b: number): number {
  return b - a;
}

export function computeHeadshotPct(player: Pick<PlayerNetState, 'headshots' | 'kills'>): number {
  if (player.kills <= 0 || player.headshots <= 0) return 0;
  return Math.min(100, Math.round((player.headshots / player.kills) * 100));
}

/**
 * Selects up to 4 standout post-match accolades from real match performance metrics,
 * prioritizing Highest Headshot %, Most Assists, and Most Objective Captures when earned,
 * and filling remaining slots from Damage Leader, Elimination Leader, and Sharpest Efficiency.
 */
export function computePostMatchAccolades(
  players: PlayerNetState[],
  mode: GameModeId
): PostMatchAccolade[] {
  if (!players || players.length === 0) return [];

  const candidates: PostMatchAccolade[] = [];

  // 1. Highest Headshot %
  const hsEligible = players.filter((p) => p.kills > 0 && p.headshots > 0);
  if (hsEligible.length > 0) {
    const winner = [...hsEligible].sort((a, b) => {
      const pctDiff = compareNumberDesc(computeHeadshotPct(a), computeHeadshotPct(b));
      if (pctDiff !== 0) return pctDiff;
      const hsDiff = compareNumberDesc(a.headshots, b.headshots);
      if (hsDiff !== 0) return hsDiff;
      const killsDiff = compareNumberDesc(a.kills, b.kills);
      if (killsDiff !== 0) return killsDiff;
      return a.deaths - b.deaths;
    })[0];
    const pct = computeHeadshotPct(winner);
    candidates.push({
      id: 'highest_headshot_pct',
      title: 'Highest Headshot %',
      playerId: winner.id,
      playerName: winner.name,
      agentId: winner.agentId,
      team: winner.team,
      primaryStat: `${pct}%`,
      detailText: `${winner.headshots} HS · ${winner.kills} ${winner.kills === 1 ? 'kill' : 'kills'}`,
      isBot: winner.isBot,
    });
  }

  // 2. Most Assists
  const assistEligible = players.filter((p) => p.assists > 0);
  if (assistEligible.length > 0) {
    const winner = [...assistEligible].sort((a, b) => {
      const aDiff = compareNumberDesc(a.assists, b.assists);
      if (aDiff !== 0) return aDiff;
      const dmgDiff = compareNumberDesc(a.damageDealt, b.damageDealt);
      if (dmgDiff !== 0) return dmgDiff;
      return compareNumberDesc(a.kills, b.kills);
    })[0];
    candidates.push({
      id: 'most_assists',
      title: 'Most Assists',
      playerId: winner.id,
      playerName: winner.name,
      agentId: winner.agentId,
      team: winner.team,
      primaryStat: `${winner.assists}`,
      detailText: `${winner.assists === 1 ? '1 assist' : `${winner.assists} assists`} · ${winner.damageDealt.toLocaleString()} dmg`,
      isBot: winner.isBot,
    });
  }

  // 3. Most Objective Captures (Core plants & defuses)
  const objEligible = players.filter((p) => (p.objectiveCaptures ?? 0) > 0);
  if (objEligible.length > 0) {
    const winner = [...objEligible].sort((a, b) => {
      const oDiff = compareNumberDesc(a.objectiveCaptures ?? 0, b.objectiveCaptures ?? 0);
      if (oDiff !== 0) return oDiff;
      const kaDiff = compareNumberDesc(a.kills + a.assists, b.kills + b.assists);
      if (kaDiff !== 0) return kaDiff;
      return compareNumberDesc(a.damageDealt, b.damageDealt);
    })[0];
    const captures = winner.objectiveCaptures ?? 0;
    const modeContext = mode === 'competitive' || mode === 'unrated' ? 'Core objective' : 'objective';
    candidates.push({
      id: 'most_objective_captures',
      title: 'Most Objective Captures',
      playerId: winner.id,
      playerName: winner.name,
      agentId: winner.agentId,
      team: winner.team,
      primaryStat: `${captures}`,
      detailText: `${captures} ${modeContext}${captures === 1 ? '' : 's'} · ${winner.kills}K`,
      isBot: winner.isBot,
    });
  }

  // 4. Damage Leader
  const dmgEligible = players.filter((p) => p.damageDealt > 0);
  if (dmgEligible.length > 0) {
    const winner = [...dmgEligible].sort((a, b) => {
      const dmgDiff = compareNumberDesc(a.damageDealt, b.damageDealt);
      if (dmgDiff !== 0) return dmgDiff;
      return compareNumberDesc(a.kills, b.kills);
    })[0];
    candidates.push({
      id: 'damage_leader',
      title: 'Damage Leader',
      playerId: winner.id,
      playerName: winner.name,
      agentId: winner.agentId,
      team: winner.team,
      primaryStat: `${winner.damageDealt.toLocaleString()}`,
      detailText: `DMG dealt · ${winner.kills}/${winner.deaths}/${winner.assists}`,
      isBot: winner.isBot,
    });
  }

  // 5. Elimination Leader
  const killEligible = players.filter((p) => p.kills > 0);
  if (killEligible.length > 0) {
    const winner = [...killEligible].sort((a, b) => {
      const kDiff = compareNumberDesc(a.kills, b.kills);
      if (kDiff !== 0) return kDiff;
      const dDiff = a.deaths - b.deaths;
      if (dDiff !== 0) return dDiff;
      return compareNumberDesc(a.damageDealt, b.damageDealt);
    })[0];
    candidates.push({
      id: 'elimination_leader',
      title: 'Elimination Leader',
      playerId: winner.id,
      playerName: winner.name,
      agentId: winner.agentId,
      team: winner.team,
      primaryStat: `${winner.kills}`,
      detailText: `Eliminations · ${winner.kills}/${winner.deaths}/${winner.assists}`,
      isBot: winner.isBot,
    });
  }

  // 6. Sharpest Efficiency (Best K/D)
  if (killEligible.length > 0) {
    const winner = [...killEligible].sort((a, b) => {
      const ratioA = a.kills / Math.max(1, a.deaths);
      const ratioB = b.kills / Math.max(1, b.deaths);
      if (Math.abs(ratioB - ratioA) > 0.001) return ratioB - ratioA;
      const kDiff = compareNumberDesc(a.kills, b.kills);
      if (kDiff !== 0) return kDiff;
      return a.deaths - b.deaths;
    })[0];
    const ratio = winner.kills / Math.max(1, winner.deaths);
    candidates.push({
      id: 'best_kd',
      title: 'Sharpest Efficiency',
      playerId: winner.id,
      playerName: winner.name,
      agentId: winner.agentId,
      team: winner.team,
      primaryStat: `${ratio.toFixed(2)}`,
      detailText: `K/D ratio · ${winner.deaths} ${winner.deaths === 1 ? 'death' : 'deaths'}`,
      isBot: winner.isBot,
    });
  }

  return candidates.slice(0, 4);
}

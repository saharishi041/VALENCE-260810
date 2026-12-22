import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Crown,
  Flame,
  Handshake,
  RotateCcw,
  Shield,
  ShieldCheck,
  Swords,
  Target,
  Trophy,
} from 'lucide-react';
import { computeHeadshotPct, computePostMatchAccolades } from '../../../shared/constants/accolades.ts';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import { MAPS } from '../../../shared/constants/maps.ts';
import { getModeDisplayName } from '../../../shared/constants/progression.ts';
import type { AccoladeId, PlayerNetState, PostMatchAccolade, RoomMatchState, TeamId } from '../../../shared/types/game.ts';
import { soundEngine } from '../audio/SoundEngine.ts';
import { Showcase3D } from '../engine/Showcase3D.ts';

export interface MatchRewardSummary {
  coinsEarned: number;
  xpEarned: number;
  bonusReasons: string[];
  leveledUp: boolean;
  newLevel: number;
}

interface MatchEndModalProps {
  matchState: RoomMatchState;
  myId: string;
  lastMatchReward: MatchRewardSummary | null;
  onReturnToLobby: () => void;
}

type TeamOutcome = 'winner' | 'loser' | 'draw';

interface TeamScorecardGroup {
  id: TeamId;
  label: string;
  score: number;
  outcome: TeamOutcome;
  players: PlayerNetState[];
}

function computeCombatScore(p: PlayerNetState): number {
  return Math.round(p.kills * 100 + p.damageDealt * 0.25 + p.assists * 30);
}

function sortParticipants(players: PlayerNetState[]): PlayerNetState[] {
  return [...players].sort((a, b) => {
    const scoreDiff = computeCombatScore(b) - computeCombatScore(a);
    if (scoreDiff !== 0) return scoreDiff;
    const killDiff = b.kills - a.kills;
    if (killDiff !== 0) return killDiff;
    const deathDiff = a.deaths - b.deaths;
    if (deathDiff !== 0) return deathDiff;
    return a.name.localeCompare(b.name);
  });
}

function computeTeamAverageHsPct(players: PlayerNetState[]): number {
  const totalKills = players.reduce((sum, p) => sum + p.kills, 0);
  if (totalKills <= 0) return 0;
  const totalHeadshots = players.reduce((sum, p) => sum + p.headshots, 0);
  return Math.min(100, Math.round((totalHeadshots / totalKills) * 100));
}

function renderAccoladeIcon(id: AccoladeId, isMine: boolean) {
  const cls = `w-4 h-4 shrink-0 ${isMine ? 'text-[#00D1B2]' : 'text-amber-400'}`;
  switch (id) {
    case 'highest_headshot_pct':
      return <Crosshair className={cls} />;
    case 'most_assists':
      return <Handshake className={cls} />;
    case 'most_objective_captures':
      return <Target className={cls} />;
    case 'damage_leader':
      return <Flame className={cls} />;
    case 'elimination_leader':
      return <Swords className={cls} />;
    case 'best_kd':
      return <ShieldCheck className={cls} />;
  }
}

const CELEBRATION_SPARKS = [
  { tx: '-68px', ty: '-54px', color: '#FBBF24' },
  { tx: '72px', ty: '-48px', color: '#00D1B2' },
  { tx: '-86px', ty: '14px', color: '#FDE68A' },
  { tx: '88px', ty: '18px', color: '#FBBF24' },
  { tx: '-42px', ty: '-78px', color: '#00D1B2' },
  { tx: '46px', ty: '-74px', color: '#FDE68A' },
  { tx: '-54px', ty: '52px', color: '#FBBF24' },
  { tx: '58px', ty: '50px', color: '#38BDF8' },
];

export const MatchEndModal: React.FC<MatchEndModalProps> = ({
  matchState,
  myId,
  lastMatchReward,
  onReturnToLobby,
}) => {
  const showcaseMountRef = useRef<HTMLDivElement | null>(null);
  const showcaseRef = useRef<Showcase3D | null>(null);
  const [webglAvailable, setWebglAvailable] = useState(true);
  const [flareCycle, setFlareCycle] = useState(0);

  const me = matchState.players.find((p) => p.id === myId);
  const isDeathmatch = matchState.mode === 'deathmatch';

  const rankedPlayers = useMemo(
    () => sortParticipants(matchState.players),
    [matchState.players],
  );

  const mvp = useMemo(() => {
    if (matchState.mvpPlayerId) {
      const serverMvp = matchState.players.find((p) => p.id === matchState.mvpPlayerId);
      if (serverMvp) return serverMvp;
    }
    return rankedPlayers[0] ?? null;
  }, [matchState.mvpPlayerId, matchState.players, rankedPlayers]);

  const mvpAgent = mvp ? AGENT_BY_ID[mvp.agentId] ?? AGENT_BY_ID.kael : AGENT_BY_ID.kael;
  const mvpScore = mvp ? computeCombatScore(mvp) : 0;
  const isSelfMvp = Boolean(mvp && mvp.id === myId);

  const topDmKills = Math.max(0, ...matchState.players.map((p) => p.kills));
  const wonDm = isDeathmatch && Boolean(me && me.kills >= topDmKills && me.kills > 0);
  const headingText = isDeathmatch
    ? wonDm
      ? 'VICTORY'
      : 'MATCH COMPLETE'
    : matchState.winnerTeam === me?.team
      ? 'VICTORY'
      : matchState.winnerTeam === 'DRAW'
        ? 'DRAW'
        : 'DEFEAT';

  const isVictory = headingText === 'VICTORY';
  const mapName = MAPS[matchState.mapId]?.name ?? matchState.mapId;
  const modeLabel = getModeDisplayName(matchState.mode);

  const accolades: PostMatchAccolade[] = useMemo(() => {
    if (matchState.accolades && matchState.accolades.length > 0) {
      return matchState.accolades;
    }
    return computePostMatchAccolades(matchState.players, matchState.mode);
  }, [matchState.accolades, matchState.players, matchState.mode]);

  const accoladesByPlayer = useMemo(() => {
    const map = new Map<string, PostMatchAccolade[]>();
    for (const acc of accolades) {
      const existing = map.get(acc.playerId) ?? [];
      existing.push(acc);
      map.set(acc.playerId, existing);
    }
    return map;
  }, [accolades]);

  const teamScorecards = useMemo<TeamScorecardGroup[]>(() => {
    if (isDeathmatch) return [];

    const attackers = sortParticipants(matchState.players.filter((p) => p.team === 'ATTACKER'));
    const defenders = sortParticipants(matchState.players.filter((p) => p.team === 'DEFENDER'));
    const unassigned = sortParticipants(matchState.players.filter((p) => p.team !== 'ATTACKER' && p.team !== 'DEFENDER'));

    let resolvedWinner: 'ATTACKER' | 'DEFENDER' | 'DRAW' = 'DRAW';
    if (
      matchState.winnerTeam === 'ATTACKER' ||
      matchState.winnerTeam === 'DEFENDER' ||
      matchState.winnerTeam === 'DRAW'
    ) {
      resolvedWinner = matchState.winnerTeam;
    } else if (matchState.scoreAttacker > matchState.scoreDefender) {
      resolvedWinner = 'ATTACKER';
    } else if (matchState.scoreDefender > matchState.scoreAttacker) {
      resolvedWinner = 'DEFENDER';
    }

    const attackerGroup: TeamScorecardGroup = {
      id: 'ATTACKER',
      label: 'Attackers',
      score: matchState.scoreAttacker,
      outcome: resolvedWinner === 'ATTACKER' ? 'winner' : resolvedWinner === 'DRAW' ? 'draw' : 'loser',
      players: attackers,
    };

    const defenderGroup: TeamScorecardGroup = {
      id: 'DEFENDER',
      label: 'Defenders',
      score: matchState.scoreDefender,
      outcome: resolvedWinner === 'DEFENDER' ? 'winner' : resolvedWinner === 'DRAW' ? 'draw' : 'loser',
      players: defenders,
    };

    const ordered =
      resolvedWinner === 'DEFENDER'
        ? [defenderGroup, attackerGroup]
        : [attackerGroup, defenderGroup];

    if (unassigned.length > 0) {
      ordered.push({
        id: 'NONE',
        label: 'Unassigned',
        score: 0,
        outcome: 'draw',
        players: unassigned,
      });
    }

    return ordered;
  }, [isDeathmatch, matchState.players, matchState.winnerTeam, matchState.scoreAttacker, matchState.scoreDefender]);

  useEffect(() => {
    if (!mvp) return;
    const fanfareTimer = window.setTimeout(() => {
      soundEngine.playMvpFanfare(isSelfMvp);
    }, 220);

    if (!showcaseMountRef.current) {
      return () => window.clearTimeout(fanfareTimer);
    }

    const sc = new Showcase3D(showcaseMountRef.current);
    showcaseRef.current = sc;
    setWebglAvailable(sc.webglReady);
    if (sc.webglReady) {
      sc.showMvpAgent(mvp.agentId);
    }

    return () => {
      window.clearTimeout(fanfareTimer);
      sc.dispose();
      showcaseRef.current = null;
    };
  }, [mvp?.id, mvp?.agentId, isSelfMvp]);

  const handleReplayMvpZoom = () => {
    soundEngine.playUiClick();
    if (mvp) {
      soundEngine.playMvpFanfare(isSelfMvp);
      showcaseRef.current?.showMvpAgent(mvp.agentId);
      setFlareCycle((c) => c + 1);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-start sm:items-center justify-center bg-black/85 backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-end-heading"
    >
      <div className="mvp-stage-enter my-auto w-full max-w-6xl bg-[#0F141D] border border-white/15 rounded-lg overflow-hidden shadow-2xl">
        {/* Top Outcome Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-white/10 bg-[#121824]">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>{modeLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{mapName}</span>
              {matchState.lastRoundReason && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{matchState.lastRoundReason}</span>
                </>
              )}
            </div>
            <h2
              id="match-end-heading"
              className={`font-display text-3xl font-bold tracking-tight mt-0.5 ${
                isVictory ? 'text-[#00D1B2]' : headingText === 'DRAW' ? 'text-amber-300' : 'text-[#FF3B4E]'
              }`}
            >
              {headingText}
            </h2>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-[11px] text-slate-400">
                {isDeathmatch ? 'Top Eliminations' : 'Final Score'}
              </div>
              {isDeathmatch ? (
                <div className="font-mono-tabular text-2xl font-bold text-[#00D1B2]">
                  {topDmKills} K
                </div>
              ) : (
                <div className="font-mono-tabular text-2xl font-bold text-white flex items-center gap-2 justify-end">
                  <span className="text-xs font-sans font-medium text-slate-400">ATK</span>
                  <span className="text-[#FF3B4E]">{matchState.scoreAttacker}</span>
                  <span className="text-slate-500">—</span>
                  <span className="text-[#00D1B2]">{matchState.scoreDefender}</span>
                  <span className="text-xs font-sans font-medium text-slate-400">DEF</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Two-Column Content: MVP Celebration Stage + Personal & Team Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-6 items-stretch">
          {/* Left: Match MVP 3D Spotlight & Cinematic Zoom */}
          {mvp && (
            <div className="lg:col-span-5 relative rounded-lg bg-[#090C12] border border-amber-400/40 overflow-hidden flex flex-col justify-between min-h-[300px]">
              {/* Radial Spotlight Aura */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(251,191,36,0.22),rgba(0,209,178,0.08)_48%,transparent_75%)]"
              />

              {/* Diagonal Anamorphic Flare Sweep (re-triggers cleanly via key) */}
              <div
                key={`flare_${flareCycle}`}
                aria-hidden="true"
                className="mvp-flare-sweep pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 bg-gradient-to-r from-transparent via-amber-300/30 to-transparent"
              />

              {/* Celebration Particle Burst */}
              <div
                key={`sparks_${flareCycle}`}
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/3 -translate-x-1/2 -translate-y-1/2 z-10"
              >
                {CELEBRATION_SPARKS.map((sp, idx) => (
                  <span
                    key={idx}
                    className="mvp-spark-burst absolute block w-1.5 h-1.5 rounded-full"
                    style={
                      {
                        backgroundColor: sp.color,
                        '--tx': sp.tx,
                        '--ty': sp.ty,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>

              {/* 3D Operative Stage with Fallback */}
              <div className="relative flex-1 min-h-[235px]">
                <div ref={showcaseMountRef} className="w-full h-full min-h-[235px]" />

                {!webglAvailable && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#131A26] to-[#0B0E14]">
                    <div
                      className="w-20 h-20 rounded-full flex items-center justify-center border border-amber-400/50 mb-3"
                      style={{ backgroundColor: `${mvpAgent.accentColor}22` }}
                    >
                      <Crown className="w-10 h-10 text-amber-400" />
                    </div>
                    <div className="font-display text-xl font-bold text-white">{mvpAgent.name}</div>
                    <div className="text-xs text-slate-400 mt-1">{mvpAgent.title}</div>
                  </div>
                )}

                {/* Precision Corner Reticles */}
                <div aria-hidden="true" className="pointer-events-none absolute top-3 left-3 w-4 h-4 border-t-2 border-l-2 border-amber-400/70" />
                <div aria-hidden="true" className="pointer-events-none absolute top-3 right-3 w-4 h-4 border-t-2 border-r-2 border-amber-400/70" />

                {/* Top MVP Header Overlay */}
                <div className="mvp-crown-pop pointer-events-none absolute top-3 left-4 right-4 flex items-center justify-between gap-2 z-10">
                  <div className="flex items-center gap-1.5 text-amber-300 font-display text-xs font-bold tracking-wider uppercase">
                    <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>{isSelfMvp ? 'Your Match MVP' : 'Match MVP'}</span>
                  </div>
                  <span className="font-mono-tabular text-xs font-bold text-amber-200">
                    {mvpScore} PTS
                  </span>
                </div>

                {/* Bottom Contrast Scrim & MVP Identity */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#090C12] via-[#090C12]/80 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-4 z-10 flex items-end justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-display text-2xl font-bold text-white truncate">
                      {mvp.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-mono-tabular">
                      <span className="font-sans font-semibold text-amber-300">{mvpAgent.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{mvp.kills}K / {mvp.deaths}D / {mvp.assists}A</span>
                      <span aria-hidden="true">·</span>
                      <span>{computeHeadshotPct(mvp)}% HS</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleReplayMvpZoom}
                    title="Replay MVP Zoom"
                    className="shrink-0 p-2 rounded bg-[#151C28]/90 hover:bg-[#1E283A] border border-white/15 text-amber-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Right: Personal Performance, Earned Rewards & Team Summary */}
          <div className={`${mvp ? 'lg:col-span-7' : 'lg:col-span-12'} flex flex-col justify-between gap-4`}>
            <div className="space-y-4">
              {/* Personal Performance */}
              {me && (
                <div className="bg-[#141A26] border border-white/10 rounded-lg p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
                    <span>Your Performance</span>
                    <span className="font-mono-tabular text-slate-300">
                      Combat Score {computeCombatScore(me)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono-tabular">
                    <div>
                      <div className="text-[11px] text-slate-400">K / D / A</div>
                      <div className="text-lg font-bold text-white">
                        {me.kills} / {me.deaths} / {me.assists}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Headshot %</div>
                      <div className="text-lg font-bold text-white">
                        {computeHeadshotPct(me)}%{' '}
                        <span className="text-xs font-normal text-slate-400">
                          ({me.headshots})
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">Damage</div>
                      <div className="text-lg font-bold text-white">{me.damageDealt.toLocaleString()}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">
                        {(me.objectiveCaptures ?? 0) > 0 ? 'Captures' : 'Standing'}
                      </div>
                      <div className="text-lg font-bold text-white">
                        {(me.objectiveCaptures ?? 0) > 0
                          ? me.objectiveCaptures
                          : `#${Math.max(1, rankedPlayers.findIndex((p) => p.id === me.id) + 1)} / ${rankedPlayers.length}`}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Earned Rewards */}
              {lastMatchReward && (
                <div className="bg-[#121927] border border-amber-400/35 rounded-lg p-4 space-y-2.5">
                  <div className="flex items-center justify-around font-mono-tabular">
                    <div className="text-center">
                      <div className="text-[11px] text-slate-400">Valence Coins Earned</div>
                      <div className="text-xl font-bold text-amber-400">+{lastMatchReward.coinsEarned} VC</div>
                    </div>
                    <div className="h-8 w-px bg-white/10" />
                    <div className="text-center">
                      <div className="text-[11px] text-slate-400">Career XP</div>
                      <div className="text-xl font-bold text-[#00D1B2]">+{lastMatchReward.xpEarned} XP</div>
                    </div>
                    {lastMatchReward.leveledUp && (
                      <>
                        <div className="h-8 w-px bg-white/10" />
                        <div className="text-center">
                          <div className="text-[11px] text-slate-400">Level Up</div>
                          <div className="text-xl font-bold text-white">Lv {lastMatchReward.newLevel}</div>
                        </div>
                      </>
                    )}
                  </div>
                  {lastMatchReward.bonusReasons.length > 0 && (
                    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-2 border-t border-white/10 text-xs text-amber-300">
                      {lastMatchReward.bonusReasons.map((reason, idx) => (
                        <React.Fragment key={reason}>
                          {idx > 0 && <span aria-hidden="true" className="text-slate-600">·</span>}
                          <span>{reason}</span>
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Team Totals Overview (or FFA Top Standings) */}
              {!isDeathmatch && teamScorecards.length >= 2 && (
                <div className="bg-[#141A26] border border-white/10 rounded-lg p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
                    <span>Team Comparison</span>
                    <span>Score · K / D / A · HS%</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {teamScorecards.slice(0, 2).map((group) => {
                      const totalKills = group.players.reduce((sum, p) => sum + p.kills, 0);
                      const totalDeaths = group.players.reduce((sum, p) => sum + p.deaths, 0);
                      const totalAssists = group.players.reduce((sum, p) => sum + p.assists, 0);
                      const teamHs = computeTeamAverageHsPct(group.players);
                      const isWinnerGroup = group.outcome === 'winner';
                      const isDrawGroup = group.outcome === 'draw';
                      const isMyGroup = me?.team === group.id;
                      return (
                        <div
                          key={group.id}
                          className={`rounded-md border px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                            isWinnerGroup
                              ? 'bg-[#00D1B2]/10 border-[#00D1B2]/40'
                              : isDrawGroup
                                ? 'bg-amber-500/10 border-amber-400/35'
                                : 'bg-[#0E131D] border-white/10'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-white">
                              {isWinnerGroup && <Trophy className="w-3.5 h-3.5 text-[#00D1B2] shrink-0" />}
                              <span>{group.label}</span>
                              {isMyGroup && (
                                <span className="text-xs font-medium text-[#00D1B2]">(You)</span>
                              )}
                            </div>
                            <div
                              className={`text-xs font-medium mt-0.5 ${
                                isWinnerGroup
                                  ? 'text-[#00D1B2]'
                                  : isDrawGroup
                                    ? 'text-amber-300'
                                    : 'text-[#FF3B4E]/90'
                              }`}
                            >
                              {isWinnerGroup ? 'Winning Team' : isDrawGroup ? 'Draw' : 'Losing Team'}
                            </div>
                          </div>
                          <div className="text-right font-mono-tabular shrink-0">
                            <div className="text-base font-bold text-white">{group.score} PTS</div>
                            <div className="text-xs text-slate-300">
                              {totalKills}/{totalDeaths}/{totalAssists} · {teamHs}% HS
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Post-Match Accolades Showcase */}
        {accolades.length > 0 && (
          <div className="px-6 pb-5">
            <div className="bg-[#141A26] border border-white/10 rounded-lg p-4">
              <div className="flex items-center justify-between gap-4 mb-3">
                <h3 className="font-display text-sm font-semibold text-white tracking-tight">
                  Post-Match Accolades
                </h3>
                <span className="text-xs text-slate-400 font-mono-tabular">
                  {accolades.length} {accolades.length === 1 ? 'Honor' : 'Honors'} Awarded
                </span>
              </div>
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  accolades.length === 1
                    ? 'lg:grid-cols-1'
                    : accolades.length === 2
                      ? 'lg:grid-cols-2'
                      : accolades.length === 3
                        ? 'lg:grid-cols-3'
                        : 'lg:grid-cols-4'
                } gap-3`}
              >
                {accolades.map((acc) => {
                  const isMine = acc.playerId === myId;
                  const agentName = AGENT_BY_ID[acc.agentId]?.name ?? acc.agentId;
                  return (
                    <div
                      key={acc.id}
                      className={`rounded-md border px-3.5 py-3 flex flex-col justify-between gap-2.5 ${
                        isMine
                          ? 'bg-[#00D1B2]/10 border-[#00D1B2]/45'
                          : 'bg-[#0E131D] border-white/10'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {renderAccoladeIcon(acc.id, isMine)}
                          <span className="text-xs font-semibold text-slate-200 truncate">
                            {acc.title}
                          </span>
                        </div>
                        <span
                          className={`font-mono-tabular text-lg font-bold leading-none shrink-0 ${
                            isMine ? 'text-[#00D1B2]' : 'text-amber-300'
                          }`}
                        >
                          {acc.primaryStat}
                        </span>
                      </div>

                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-white min-w-0">
                          <span className="truncate">{acc.playerName}</span>
                          {isMine && (
                            <span className="text-xs font-semibold text-[#00D1B2] shrink-0">
                              · You
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 font-mono-tabular truncate">
                          <span className="font-sans text-slate-300">{agentName}</span>
                          <span aria-hidden="true" className="mx-1.5 text-slate-600">·</span>
                          <span>{acc.detailText}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Full Team-by-Team Match Scorecard */}
        {rankedPlayers.length > 0 && (
          <div className="px-6 pb-5">
            <div className="flex items-center justify-between gap-4 mb-3">
              <h3 className="font-display text-sm font-semibold text-white tracking-tight">
                {isDeathmatch ? 'Match Scorecard' : 'Team Scorecard'}
              </h3>
              <span className="text-xs text-slate-400 font-mono-tabular">
                {rankedPlayers.length} {rankedPlayers.length === 1 ? 'Participant' : 'Participants'}
              </span>
            </div>

            {isDeathmatch ? (
              <div className="bg-[#141A26] border border-white/10 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/10 bg-[#111622] text-[11px] font-medium text-slate-400">
                        <th className="py-2.5 pl-4 pr-2 font-medium w-10">#</th>
                        <th className="py-2.5 px-3 font-medium">Player</th>
                        <th className="py-2.5 px-3 font-medium text-right">Score</th>
                        <th className="py-2.5 px-3 font-medium text-right" title="Kills">K</th>
                        <th className="py-2.5 px-3 font-medium text-right" title="Deaths">D</th>
                        <th className="py-2.5 px-3 font-medium text-right" title="Assists">A</th>
                        <th className="py-2.5 px-3 font-medium text-right" title="Headshot Percentage">HS%</th>
                        <th className="py-2.5 pl-3 pr-4 font-medium text-right" title="Damage Dealt">DMG</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {rankedPlayers.map((p, index) => {
                        const isMe = p.id === myId;
                        const isRowMvp = mvp?.id === p.id;
                        const isDmLeader = topDmKills > 0 && p.kills === topDmKills;
                        const agentName = AGENT_BY_ID[p.agentId]?.name ?? p.agentId;
                        const hsPct = computeHeadshotPct(p);
                        const rowAccolades = accoladesByPlayer.get(p.id) ?? [];
                        return (
                          <tr
                            key={p.id}
                            className={
                              isMe
                                ? 'bg-[#00D1B2]/10'
                                : isDmLeader
                                  ? 'bg-amber-500/10'
                                  : 'hover:bg-white/[0.02]'
                            }
                          >
                            <td className="py-2.5 pl-4 pr-2 font-mono-tabular text-slate-400 font-semibold">
                              #{index + 1}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2 min-w-0">
                                {isDmLeader ? (
                                  <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                ) : isRowMvp ? (
                                  <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                ) : (
                                  <Shield className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`font-semibold ${isMe ? 'text-[#00D1B2]' : 'text-white'}`}>
                                      {p.name}
                                    </span>
                                    {isMe && <span className="text-[11px] font-semibold text-[#00D1B2]">(You)</span>}
                                    {isDmLeader && <span className="text-[11px] font-bold text-amber-300">Winner</span>}
                                    {isRowMvp && <span className="text-[11px] font-bold text-amber-300">MVP</span>}
                                  </div>
                                  <div className="text-[11px] text-slate-400 truncate">
                                    {agentName}
                                    {p.isBot ? ' · Bot' : ''}
                                    {rowAccolades.length > 0 ? ` · ${rowAccolades.map((a) => a.title).join(' · ')}` : ''}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-white whitespace-nowrap">
                              {computeCombatScore(p)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-100 whitespace-nowrap">
                              {p.kills}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                              {p.deaths}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                              {p.assists}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-200 whitespace-nowrap">
                              {hsPct}%
                            </td>
                            <td className="py-2.5 pl-3 pr-4 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                              {p.damageDealt.toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                {teamScorecards.map((group) => {
                  const isWinnerTeam = group.outcome === 'winner';
                  const isDrawTeam = group.outcome === 'draw';
                  const isMyTeam = me?.team === group.id;
                  const teamKills = group.players.reduce((sum, p) => sum + p.kills, 0);
                  const teamDeaths = group.players.reduce((sum, p) => sum + p.deaths, 0);
                  const teamAssists = group.players.reduce((sum, p) => sum + p.assists, 0);
                  const teamDamage = group.players.reduce((sum, p) => sum + p.damageDealt, 0);
                  const teamHsPct = computeTeamAverageHsPct(group.players);

                  return (
                    <div
                      key={group.id}
                      className={`rounded-lg border overflow-hidden ${
                        isWinnerTeam
                          ? 'bg-[#111924] border-[#00D1B2]/50'
                          : isDrawTeam
                            ? 'bg-[#141A26] border-amber-400/40'
                            : 'bg-[#121722] border-white/10'
                      }`}
                    >
                      {/* Team Banner Header */}
                      <div
                        className={`px-4 py-3 border-b flex items-center justify-between gap-3 ${
                          isWinnerTeam
                            ? 'bg-[#00D1B2]/12 border-[#00D1B2]/30'
                            : isDrawTeam
                              ? 'bg-amber-500/10 border-amber-400/25'
                              : 'bg-[#161C29] border-white/10'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isWinnerTeam ? (
                            <Trophy className="w-4 h-4 text-[#00D1B2] shrink-0" />
                          ) : (
                            <Shield className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-display text-sm font-bold text-white">
                                {group.label}
                              </span>
                              {isMyTeam && (
                                <span className="text-xs font-semibold text-[#00D1B2]">
                                  (Your Team)
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span
                            className={`text-xs font-bold tracking-wide uppercase ${
                              isWinnerTeam
                                ? 'text-[#00D1B2]'
                                : isDrawTeam
                                  ? 'text-amber-300'
                                  : 'text-[#FF3B4E]'
                            }`}
                          >
                            {isWinnerTeam ? 'Winner' : isDrawTeam ? 'Draw' : 'Defeated'}
                          </span>
                          {group.id !== 'NONE' && (
                            <span className="font-mono-tabular text-base font-bold text-white">
                              {group.score}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Team Roster Table */}
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-white/10 bg-[#0E131D] text-[11px] font-medium text-slate-400">
                              <th className="py-2 pl-4 pr-2 font-medium">Player</th>
                              <th className="py-2 px-2 font-medium text-right" title="Combat Score">PTS</th>
                              <th className="py-2 px-2 font-medium text-right" title="Kills">K</th>
                              <th className="py-2 px-2 font-medium text-right" title="Deaths">D</th>
                              <th className="py-2 px-2 font-medium text-right" title="Assists">A</th>
                              <th className="py-2 px-2 font-medium text-right" title="Headshot Percentage">HS%</th>
                              <th className="py-2 pl-2 pr-4 font-medium text-right" title="Damage Dealt">DMG</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/5">
                            {group.players.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="py-4 px-4 text-center text-slate-500">
                                  No participants recorded on this team.
                                </td>
                              </tr>
                            ) : (
                              group.players.map((p) => {
                                const isMe = p.id === myId;
                                const isRowMvp = mvp?.id === p.id;
                                const agentName = AGENT_BY_ID[p.agentId]?.name ?? p.agentId;
                                const hsPct = computeHeadshotPct(p);
                                const rowAccolades = accoladesByPlayer.get(p.id) ?? [];

                                return (
                                  <tr
                                    key={p.id}
                                    className={
                                      isMe
                                        ? 'bg-[#00D1B2]/12'
                                        : isRowMvp
                                          ? 'bg-amber-500/8'
                                          : 'hover:bg-white/[0.02]'
                                    }
                                  >
                                    <td className="py-2.5 pl-4 pr-2 max-w-[200px]">
                                      <div className="flex items-center gap-2 min-w-0">
                                        {isRowMvp ? (
                                          <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                        ) : (
                                          <Shield className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                        )}
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <span
                                              className={`font-semibold truncate ${
                                                isMe ? 'text-[#00D1B2]' : isRowMvp ? 'text-amber-200' : 'text-white'
                                              }`}
                                            >
                                              {p.name}
                                            </span>
                                            {isMe && (
                                              <span className="text-[11px] font-semibold text-[#00D1B2] shrink-0">
                                                (You)
                                              </span>
                                            )}
                                            {isRowMvp && (
                                              <span className="text-[11px] font-bold text-amber-300 shrink-0">
                                                MVP
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-[11px] text-slate-400 truncate">
                                            {agentName}
                                            {p.isBot ? ' · Bot' : ''}
                                            {rowAccolades.length > 0
                                              ? ` · ${rowAccolades.map((acc) => acc.title).join(' · ')}`
                                              : ''}
                                          </div>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono-tabular font-semibold text-white whitespace-nowrap">
                                      {computeCombatScore(p)}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-100 whitespace-nowrap">
                                      {p.kills}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                                      {p.deaths}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                                      {p.assists}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono-tabular text-slate-200 whitespace-nowrap">
                                      {hsPct}%
                                    </td>
                                    <td className="py-2.5 pl-2 pr-4 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                                      {p.damageDealt.toLocaleString()}
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                          {group.players.length > 0 && (
                            <tfoot>
                              <tr className="border-t border-white/10 bg-[#0E131D]/80 text-[11px] text-slate-300 font-mono-tabular">
                                <td className="py-2 pl-4 pr-2 font-sans font-semibold text-slate-400">
                                  Team Totals ({group.players.length})
                                </td>
                                <td className="py-2 px-2 text-right text-slate-500">—</td>
                                <td className="py-2 px-2 text-right font-semibold text-white">{teamKills}</td>
                                <td className="py-2 px-2 text-right">{teamDeaths}</td>
                                <td className="py-2 px-2 text-right">{teamAssists}</td>
                                <td className="py-2 px-2 text-right font-semibold text-slate-200">{teamHsPct}%</td>
                                <td className="py-2 pl-2 pr-4 text-right">{teamDamage.toLocaleString()}</td>
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Modal Footer Action */}
        <div className="px-6 pb-6 pt-1 flex items-center justify-end">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onReturnToLobby();
            }}
            className="w-full lg:w-auto min-w-[220px] py-3 px-6 rounded bg-[#00D1B2] hover:bg-[#19E2C4] text-[#0B0E14] text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Return to Lobby
          </button>
        </div>
      </div>
    </div>
  );
};

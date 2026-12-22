import React, { useEffect, useRef, useState } from 'react';
import { Check, Lock, Shield, Users } from 'lucide-react';
import { AGENTS } from '../../../shared/constants/agents.ts';
import { MAPS } from '../../../shared/constants/maps.ts';
import { STARTER_AGENT_IDS } from '../../../shared/constants/progression.ts';
import type { RoomMatchState } from '../../../shared/types/game.ts';
import { soundEngine } from '../audio/SoundEngine.ts';
import { Showcase3D } from '../engine/Showcase3D.ts';
import { multiplayerClient } from '../networking/MultiplayerClient.ts';

interface AgentDraftOverlayProps {
  matchState: RoomMatchState;
  myId: string;
  unlockedAgents?: string[];
  valenceCoins?: number;
  onUnlockAgent?: (agentId: string) => Promise<void> | void;
  onSelectAgent: (agentId: string) => void;
  onLeaveMatch: () => void;
}

export const AgentDraftOverlay: React.FC<AgentDraftOverlayProps> = ({
  matchState,
  myId,
  unlockedAgents,
  valenceCoins = 0,
  onUnlockAgent,
  onSelectAgent,
  onLeaveMatch,
}) => {
  const me = matchState.players.find((p) => p.id === myId);
  const [hoveredAgentId, setHoveredAgentId] = useState<string>(me?.agentId || 'kael');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const showcaseMountRef = useRef<HTMLDivElement | null>(null);
  const showcaseRef = useRef<Showcase3D | null>(null);

  const unlockedSet = new Set<string>([
    ...STARTER_AGENT_IDS,
    ...(unlockedAgents || []),
    ...(me?.agentId ? [me.agentId] : []),
  ]);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!showcaseMountRef.current) return;
    const sc = new Showcase3D(showcaseMountRef.current);
    showcaseRef.current = sc;
    sc.showAgent(hoveredAgentId);
    return () => {
      sc.dispose();
      showcaseRef.current = null;
    };
  }, []);

  useEffect(() => {
    showcaseRef.current?.showAgent(hoveredAgentId);
  }, [hoveredAgentId]);

  const remainingSec = Math.max(0, Math.ceil((matchState.phaseEndsAt - nowMs) / 1000));
  const selectedAgent = AGENTS.find((a) => a.id === hoveredAgentId) ?? AGENTS[0];
  const mapName = MAPS[matchState.mapId]?.name ?? matchState.mapId;

  const myTeamPlayers = matchState.players.filter((p) => p.team === me?.team);
  const enemyTeamPlayers = matchState.players.filter((p) => me?.team && p.team !== me.team && p.team !== 'NONE');

  const takenByLockedTeammate = (agentId: string) =>
    myTeamPlayers.some((p) => p.id !== myId && p.lockedAgent && p.agentId === agentId);

  const hoveredByTeammate = (agentId: string) =>
    myTeamPlayers.some((p) => p.id !== myId && !p.lockedAgent && p.agentId === agentId);

  const isLockedIn = Boolean(me?.lockedAgent);
  const isHoveredTaken = takenByLockedTeammate(hoveredAgentId);
  const isHoveredOwned = matchState.mode === 'practice' || unlockedSet.has(hoveredAgentId);
  const hoveredUnlockCost = selectedAgent.unlockCostCoins ?? 0;

  const handlePickAgent = (agentId: string) => {
    if (isLockedIn || takenByLockedTeammate(agentId)) return;
    soundEngine.playUiClick();
    setHoveredAgentId(agentId);
    if (matchState.mode === 'practice' || unlockedSet.has(agentId)) {
      multiplayerClient.selectAgent(agentId);
      onSelectAgent(agentId);
    }
  };

  const handleLockIn = () => {
    if (isLockedIn || isHoveredTaken || !isHoveredOwned) return;
    soundEngine.playUiClick();
    soundEngine.speakLine(selectedAgent.voiceLines.select);
    multiplayerClient.lockAgent(hoveredAgentId);
    onSelectAgent(hoveredAgentId);
  };

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-[#0B0E14]/95 text-[#F3F5F8] p-4 sm:p-6 overflow-y-auto">
      {/* Top Draft Header */}
      <div className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-3">
        <div>
          <div className="text-xs font-semibold text-[#00D1B2] uppercase tracking-wider flex flex-wrap items-center gap-2">
            <span>Tactical Agent Draft · {mapName}</span>
            {matchState.inviteCode && matchState.mode !== 'practice' && (
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(matchState.inviteCode).catch(() => {})}
                className="px-2 py-0.5 rounded bg-[#141A26] border border-[#00D1B2]/40 text-[10px] font-mono-tabular text-[#00D1B2] hover:bg-[#1B2536] cursor-pointer"
                title="Copy Room Invite Code"
              >
                Room Code: {matchState.inviteCode}
              </button>
            )}
          </div>
          <h2 className="font-display text-2xl font-bold text-white">
            {matchState.roomName} · {matchState.mode.toUpperCase()}
          </h2>
        </div>

        <div className="flex items-center gap-4">
          <div className="px-4 py-1.5 rounded bg-[#141A26] border border-[#FF3B4E]/50 text-center">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">Lock Timer</div>
            <div className="font-mono-tabular text-xl font-bold text-[#FF3B4E] leading-tight">
              {remainingSec}s
            </div>
          </div>
          <button
            type="button"
            onClick={onLeaveMatch}
            className="px-3 py-2 rounded bg-[#1B2332] hover:bg-[#273247] text-xs font-semibold text-white"
          >
            Abandon Draft
          </button>
        </div>
      </div>

      {/* Main 3-Column Draft Layout */}
      <div className="max-w-6xl w-full mx-auto flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 py-4 items-start">
        {/* Left: Squad Roster */}
        <div className="lg:col-span-4 space-y-3">
          <div className="bg-[#121722] border border-white/10 rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span
                className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                  me?.team === 'ATTACKER' ? 'text-[#FF3B4E]' : 'text-[#00D1B2]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Your Squad ({me?.team || 'SQUAD'})
              </span>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                {myTeamPlayers.filter((p) => p.lockedAgent).length}/{myTeamPlayers.length} Locked
              </span>
            </div>

            <div className="space-y-1.5">
              {myTeamPlayers.map((p) => {
                const ag = AGENTS.find((a) => a.id === p.agentId);
                return (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between px-3 py-2 rounded border text-xs ${
                      p.id === myId
                        ? 'bg-[#182232] border-[#00D1B2]/60'
                        : 'bg-[#0D121B] border-white/5'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-white">
                        {p.name} {p.id === myId ? '(You)' : ''}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {ag?.name ?? p.agentId} · {ag?.role}
                      </div>
                    </div>
                    {p.lockedAgent ? (
                      <span className="px-2 py-0.5 rounded bg-[#00D1B2]/20 text-[#00D1B2] text-[10px] font-bold flex items-center gap-1">
                        <Check className="w-3 h-3" /> LOCKED
                      </span>
                    ) : (
                      <span className="text-[10px] text-amber-400 font-semibold">Selecting...</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-[#121722] border border-white/10 rounded-lg p-3.5 flex items-center justify-between text-xs">
            <span className="text-slate-400 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#FF3B4E]" /> Opposing Squad
            </span>
            <span className="font-mono-tabular text-slate-200 font-semibold">
              {enemyTeamPlayers.filter((p) => p.lockedAgent).length}/{enemyTeamPlayers.length} Locked
            </span>
          </div>
        </div>

        {/* Center: Isolated 3D Agent Preview + Passive + Abilities */}
        <div className="lg:col-span-4 space-y-3">
          <div className="bg-[#121722] border border-white/10 rounded-lg p-3">
            <div className="relative w-full h-64 rounded bg-[#0B0E14] border border-white/5 overflow-hidden">
              <div ref={showcaseMountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
              <div className="pointer-events-none absolute bottom-2 right-2.5 text-[10px] font-mono-tabular uppercase tracking-wider text-slate-400">
                Drag to rotate
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: selectedAgent.accentColor }}>
                  {selectedAgent.role} · {selectedAgent.origin}
                </div>
                <div className="font-display text-2xl font-bold text-white">
                  {selectedAgent.name} — {selectedAgent.title}
                </div>
              </div>
            </div>
            <p className="text-xs text-slate-400 mt-1.5">{selectedAgent.backstory}</p>
            <div className="mt-2.5 p-2 rounded bg-[#0D121B] border border-[#00D1B2]/30 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#00D1B2] uppercase tracking-wider text-[10px]">
                  Passive · {selectedAgent.passive.name}
                </span>
                <span className="font-mono-tabular text-[10px] text-slate-400">
                  {selectedAgent.passive.shortTag}
                </span>
              </div>
              <div className="text-slate-300 mt-0.5 leading-snug">{selectedAgent.passive.description}</div>
            </div>
            <div className="grid grid-cols-2 gap-1.5 mt-2.5">
              {selectedAgent.abilities.map((ab) => (
                <div key={ab.slot} className="p-2 rounded bg-[#0D121B] border border-white/5 text-[11px]">
                  <div className="font-bold text-white truncate">
                    [{ab.slot}] {ab.name}
                  </div>
                  <div className="text-slate-400 line-clamp-2 text-[10px] mt-0.5 leading-snug">{ab.description}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: 8-Agent Selection Grid & Lock-In CTA */}
        <div className="lg:col-span-4 flex flex-col justify-between gap-4 bg-[#121722] border border-white/10 rounded-lg p-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                Select Unique Agent
              </span>
              <span className="text-xs font-mono-tabular font-bold text-amber-400">
                {valenceCoins} VC
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {AGENTS.map((ag) => {
                const lockedByOther = takenByLockedTeammate(ag.id);
                const hoveredByOther = hoveredByTeammate(ag.id);
                const selected = hoveredAgentId === ag.id;
                const isOwned = matchState.mode === 'practice' || unlockedSet.has(ag.id);
                const cost = ag.unlockCostCoins ?? 0;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    disabled={lockedByOther || isLockedIn}
                    onClick={() => handlePickAgent(ag.id)}
                    className={`p-3 rounded-lg border text-left transition-colors ${
                      lockedByOther
                        ? 'bg-[#0B0E14] border-white/5 opacity-45 cursor-not-allowed'
                        : selected
                          ? 'bg-[#192434] border-[#00D1B2]'
                          : 'bg-[#0E131C] border-white/10 hover:border-white/30'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display text-base font-bold text-white">{ag.name}</span>
                      {lockedByOther || !isOwned ? (
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: ag.accentColor }} />
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{ag.role}</div>
                    {lockedByOther && (
                      <div className="text-[10px] text-[#FF3B4E] mt-1 font-semibold">Taken</div>
                    )}
                    {!lockedByOther && !isOwned && (
                      <div className="text-[10px] text-amber-400 mt-1 font-mono-tabular font-semibold">
                        Unlock · {cost} VC
                      </div>
                    )}
                    {!lockedByOther && isOwned && hoveredByOther && (
                      <div className="text-[10px] text-amber-400 mt-1 font-semibold">Ally Hovering</div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {!isHoveredOwned && onUnlockAgent ? (
            <button
              type="button"
              disabled={valenceCoins < hoveredUnlockCost}
              onClick={async () => {
                soundEngine.playUiClick();
                await onUnlockAgent(hoveredAgentId);
                multiplayerClient.selectAgent(hoveredAgentId);
                onSelectAgent(hoveredAgentId);
              }}
              className="w-full py-3.5 rounded-lg text-sm font-bold tracking-wide transition-colors flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-[#0B0E14] shadow-lg cursor-pointer"
            >
              {valenceCoins >= hoveredUnlockCost
                ? `Unlock ${selectedAgent.name} for ${hoveredUnlockCost} VC`
                : `Need ${hoveredUnlockCost} VC to Unlock ${selectedAgent.name}`}
            </button>
          ) : (
            <button
              type="button"
              disabled={isLockedIn || isHoveredTaken}
              onClick={handleLockIn}
              className={`w-full py-3.5 rounded-lg text-sm font-bold tracking-wide transition-colors flex items-center justify-center gap-2 ${
                isLockedIn
                  ? 'bg-[#00D1B2]/20 border border-[#00D1B2] text-[#00D1B2]'
                  : 'bg-[#FF3B4E] hover:bg-[#E63244] disabled:opacity-45 text-white shadow-lg'
              }`}
            >
              {isLockedIn ? (
                <>
                  <Check className="w-4 h-4" /> Locked In ({selectedAgent.name})
                </>
              ) : (
                `Lock In ${selectedAgent.name}`
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

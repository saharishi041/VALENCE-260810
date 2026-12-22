import React from 'react';
import { ArrowDownToLine, HandHelping, Lock, Shield, X } from 'lucide-react';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import { STARTER_WEAPON_IDS } from '../../../shared/constants/progression.ts';
import { BUYABLE_WEAPONS, WEAPONS } from '../../../shared/constants/weapons.ts';
import type { PlayerNetState, RoomMatchState, WeaponCategory, WeaponId } from '../../../shared/types/game.ts';
import { soundEngine } from '../audio/SoundEngine.ts';
import { multiplayerClient } from '../networking/MultiplayerClient.ts';

interface BuyMenuModalProps {
  open: boolean;
  player: PlayerNetState | undefined;
  matchState: RoomMatchState | null;
  canBuyNow: boolean;
  unlockedWeapons?: WeaponId[];
  onClose: () => void;
}

const CATEGORIES: Array<{ key: WeaponCategory; label: string }> = [
  { key: 'pistol', label: 'Sidearms' },
  { key: 'smg', label: 'SMGs' },
  { key: 'rifle', label: 'Rifles' },
  { key: 'sniper', label: 'Snipers' },
  { key: 'shotgun', label: 'Shotguns' },
];

export const BuyMenuModal: React.FC<BuyMenuModalProps> = ({
  open,
  player,
  matchState,
  canBuyNow,
  unlockedWeapons,
  onClose,
}) => {
  if (!open) return null;

  const credits = player?.credits ?? 0;
  const agent = AGENT_BY_ID[player?.agentId ?? 'kael'] ?? AGENT_BY_ID.kael;
  const isPractice = matchState?.mode === 'practice';
  const ownedArsenalSet = new Set<WeaponId>([
    ...STARTER_WEAPON_IDS,
    ...(unlockedWeapons || []),
  ]);
  const teamRequests = (matchState?.buyRequests ?? []).filter(
    (r) => !player || player.team === 'NONE' || r.team === player.team
  );

  const buyWeapon = (weaponId: typeof BUYABLE_WEAPONS[number]['id']) => {
    if (!canBuyNow) return;
    soundEngine.playUiClick();
    multiplayerClient.buyItem({ itemType: 'weapon', weaponId });
  };

  const requestWeapon = (weaponId: typeof BUYABLE_WEAPONS[number]['id']) => {
    if (!canBuyNow) return;
    soundEngine.playUiClick();
    multiplayerClient.requestBuy(weaponId);
  };

  const fulfillRequest = (requesterId: string) => {
    if (!canBuyNow) return;
    soundEngine.playUiClick();
    multiplayerClient.fulfillBuy(requesterId);
  };

  const buyArmor = (kind: 'armor_light' | 'armor_heavy') => {
    if (!canBuyNow) return;
    soundEngine.playUiClick();
    multiplayerClient.buyItem({ itemType: kind });
  };

  const buyAbility = (slot: 'Q' | 'E' | 'C') => {
    if (!canBuyNow) return;
    soundEngine.playUiClick();
    multiplayerClient.buyItem({ itemType: 'ability', abilitySlot: slot });
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-5xl max-h-[90vh] overflow-y-auto bg-[#0F141D] border border-white/15 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h2 className="font-display text-xl font-bold text-white">Tactical Armory</h2>
            <p className="text-xs text-slate-400">
              {canBuyNow
                ? isPractice
                  ? 'Iron Sight Range — all Arsenal weapons unlocked for live trial'
                  : 'Match Valence Coins · Unlock additional weapons permanently in Lobby Arsenal'
                : 'Buy phase closed — wait for next round'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {player?.primaryWeapon && canBuyNow && (
              <button
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  multiplayerClient.dropWeapon();
                }}
                className="px-3 py-1.5 rounded bg-[#1B2332] hover:bg-[#253044] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
              >
                <ArrowDownToLine className="w-3.5 h-3.5 text-[#00D1B2]" />
                Drop {WEAPONS[player.primaryWeapon]?.name} (G)
              </button>
            )}
            <div className="font-mono-tabular text-lg font-bold text-amber-400">{credits} VC</div>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded bg-[#1B2332] hover:bg-[#253044] text-xs font-semibold text-white flex items-center gap-1"
            >
              <X className="w-4 h-4" /> Close
            </button>
          </div>
        </div>

        {/* Ally Buy Requests Bar */}
        {teamRequests.length > 0 && (
          <div className="bg-[#131B29] border border-[#00D1B2]/35 rounded-lg p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#00D1B2] flex items-center gap-1.5">
              <HandHelping className="w-3.5 h-3.5" /> Teammate Buy Requests
            </div>
            <div className="flex flex-wrap gap-2">
              {teamRequests.map((req) => {
                const weaponName = WEAPONS[req.weaponId]?.name ?? req.weaponId;
                const isMine = req.requesterId === player?.id;
                const canFund = canBuyNow && !isMine && credits >= req.cost;
                return (
                  <div
                    key={req.requesterId}
                    className="flex items-center gap-2.5 px-3 py-1.5 rounded bg-[#0B0E14] border border-white/10 text-xs"
                  >
                    <span className="font-semibold text-white">{req.requesterName}</span>
                    <span className="text-slate-400">requests</span>
                    <span className="font-bold text-[#00D1B2]">{weaponName}</span>
                    <span className="font-mono-tabular text-amber-400">({req.cost} VC)</span>
                    {!isMine ? (
                      <button
                        type="button"
                        disabled={!canFund}
                        onClick={() => fulfillRequest(req.requesterId)}
                        className="px-2.5 py-0.5 rounded bg-[#00D1B2] hover:bg-[#00BFA3] disabled:opacity-40 text-[#0B0E14] text-[11px] font-bold"
                      >
                        Fund
                      </button>
                    ) : (
                      <span className="text-[10px] text-amber-400 font-semibold">Pending</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {CATEGORIES.map((cat) => (
            <div key={cat.key} className="space-y-2">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider px-1">
                {cat.label}
              </div>
              {BUYABLE_WEAPONS.filter((w) => w.category === cat.key).map((w) => {
                const owned = player?.primaryWeapon === w.id || player?.secondaryWeapon === w.id;
                const arsenalUnlocked = isPractice || ownedArsenalSet.has(w.id);
                const affordable = arsenalUnlocked && credits >= w.cost && canBuyNow;
                const canRequest = arsenalUnlocked && canBuyNow && !owned && w.cost > 0;
                return (
                  <div
                    key={w.id}
                    className={`rounded border transition-colors ${
                      owned
                        ? 'bg-[#00D1B2]/15 border-[#00D1B2] text-white'
                        : affordable
                          ? 'bg-[#161C28] border-white/10 hover:border-[#00D1B2]/60 text-white'
                          : 'bg-[#12161F] border-white/5 text-slate-500'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!arsenalUnlocked || (!affordable && !owned)}
                      onClick={() => buyWeapon(w.id)}
                      className="w-full text-left p-2.5 disabled:cursor-not-allowed"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold flex items-center gap-1 truncate">
                          {!arsenalUnlocked && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                          {w.name}
                        </span>
                        <span className="font-mono-tabular text-xs text-amber-400 shrink-0">
                          {!arsenalUnlocked
                            ? `${w.unlockCostCoins ?? 0} VC`
                            : owned
                              ? 'Equipped'
                              : w.cost === 0
                                ? 'Free'
                                : `${w.cost} VC`}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400 font-mono-tabular">
                        {!arsenalUnlocked
                          ? 'Unlock in Lobby Arsenal'
                          : isPractice && !ownedArsenalSet.has(w.id)
                            ? `Range Trial · HS ${w.damageHead} · ${w.magSize}rd`
                            : `HS ${w.damageHead} · Body ${w.damageBody} · ${w.magSize}rd`}
                      </div>
                    </button>
                    {canRequest && (
                      <div className="px-2.5 pb-2 pt-0.5 flex justify-end border-t border-white/5">
                        <button
                          type="button"
                          onClick={() => requestWeapon(w.id)}
                          className="text-[10px] font-semibold text-[#00D1B2] hover:underline"
                        >
                          Request Buy
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <div className="pt-4 border-t border-white/10 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Armor */}
          <div>
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">Ballistic Armor</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={!canBuyNow || credits < 400 || (player?.armor ?? 0) >= 25}
                onClick={() => buyArmor('armor_light')}
                className="p-3 rounded bg-[#161C28] border border-white/10 hover:border-[#00D1B2]/60 disabled:opacity-50 text-left"
              >
                <div className="flex items-center justify-between text-xs font-bold text-white">
                  <span className="flex items-center gap-1.5"><Shield className="w-3.5 h-3.5 text-[#00D1B2]" /> Light Shield</span>
                  <span className="font-mono-tabular text-amber-400">400</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">25 Armor Points</div>
              </button>
              <button
                type="button"
                disabled={!canBuyNow || credits < 1000 || (player?.armor ?? 0) >= (player?.maxArmor ?? 50)}
                onClick={() => buyArmor('armor_heavy')}
                className="p-3 rounded bg-[#161C28] border border-white/10 hover:border-[#00D1B2]/60 disabled:opacity-50 text-left"
              >
                <div className="flex items-center justify-between text-xs font-bold text-white">
                  <span className="flex items-center gap-1.5"><Shield className="w-3.5 h-3.5 text-[#00D1B2]" /> Heavy Shield</span>
                  <span className="font-mono-tabular text-amber-400">1000</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">{player?.maxArmor ?? 50} Armor Points</div>
              </button>
            </div>
          </div>

          {/* Ability Charges */}
          <div>
            <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
              {agent.name} Tactical Utility
            </div>
            <div className="grid grid-cols-3 gap-2">
              {agent.abilities
                .filter((a) => !a.isUltimate)
                .map((ab) => {
                  const charges = player?.abilityCharges[ab.slot] ?? 0;
                  const full = charges >= ab.maxCharges;
                  return (
                    <button
                      key={ab.slot}
                      type="button"
                      disabled={!canBuyNow || full || credits < ab.cost}
                      onClick={() => buyAbility(ab.slot as 'Q' | 'E' | 'C')}
                      className="p-2.5 rounded bg-[#161C28] border border-white/10 hover:border-[#00D1B2]/60 disabled:opacity-50 text-left"
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-white">
                        <span>[{ab.slot}] {ab.name}</span>
                        <span className="font-mono-tabular text-amber-400">{ab.cost}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                        Charges: {charges}/{ab.maxCharges}
                      </div>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

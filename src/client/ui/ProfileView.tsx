import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Play,
  Search,
  Shield,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { AGENTS } from '../../../shared/constants/agents.ts';
import {
  OPERATIVE_TITLES,
  PROFILE_BANNERS,
  RANK_TIERS,
  WEAPON_SKINS,
  normalizePlayerCode,
  xpForNextLevel,
} from '../../../shared/constants/progression.ts';
import { BUYABLE_WEAPONS } from '../../../shared/constants/weapons.ts';
import type {
  FriendRecord,
  PlayerProfile,
  PublicOperativeCard,
  WeaponId,
} from '../../../shared/types/game.ts';
import type { ProfileUpdateInput } from '../firebase/firestoreService.ts';
import { soundEngine } from '../audio/SoundEngine.ts';

interface ProfileViewProps {
  profile: PlayerProfile;
  isSignedIn: boolean;
  friends: FriendRecord[];
  lookupState: {
    loading: boolean;
    result: PublicOperativeCard | null;
    searchedCode: string | null;
    error: string | null;
  };
  initialLookupCode?: string;
  shareOrigin?: string;
  onSaveProfile: (updates: ProfileUpdateInput) => Promise<void>;
  onLookupPlayerCode: (code: string) => void;
  onInvitePlayerByCode: (card: PublicOperativeCard) => void;
  onAddFriendFromCard: (card: PublicOperativeCard) => Promise<void>;
  onJoinFriendRoom?: (roomId: string, serverOrigin?: string) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  profile,
  isSignedIn,
  friends,
  lookupState,
  initialLookupCode,
  shareOrigin,
  onSaveProfile,
  onLookupPlayerCode,
  onInvitePlayerByCode,
  onAddFriendFromCard,
  onJoinFriendRoom,
}) => {
  const [username, setUsername] = useState(profile.username);
  const [bio, setBio] = useState(profile.bio || '');
  const [bannerId, setBannerId] = useState(profile.bannerId || 'cobalt_telemetry');
  const [titleId, setTitleId] = useState(profile.titleId || 'vanguard_initiate');
  const [showcaseAgentId, setShowcaseAgentId] = useState(
    profile.showcaseAgentId || profile.equippedAgent || 'kael'
  );
  const [showcaseWeaponId, setShowcaseWeaponId] = useState<WeaponId>(
    profile.showcaseWeaponId || 'vanguard_ar'
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const [codeInput, setCodeInput] = useState(initialLookupCode || '');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [addingFriendCode, setAddingFriendCode] = useState<string | null>(null);

  useEffect(() => {
    setUsername(profile.username);
    setBio(profile.bio || '');
    setBannerId(profile.bannerId || 'cobalt_telemetry');
    setTitleId(profile.titleId || 'vanguard_initiate');
    setShowcaseAgentId(profile.showcaseAgentId || profile.equippedAgent || 'kael');
    setShowcaseWeaponId(profile.showcaseWeaponId || 'vanguard_ar');
  }, [
    profile.username,
    profile.bio,
    profile.bannerId,
    profile.titleId,
    profile.showcaseAgentId,
    profile.equippedAgent,
    profile.showcaseWeaponId,
  ]);

  useEffect(() => {
    if (initialLookupCode) {
      setCodeInput(initialLookupCode);
    }
  }, [initialLookupCode]);

  const activeBanner = PROFILE_BANNERS.find((b) => b.id === bannerId) ?? PROFILE_BANNERS[1];
  const activeTitle = OPERATIVE_TITLES.find((t) => t.id === titleId) ?? OPERATIVE_TITLES[0];
  const showcaseAgent = AGENTS.find((a) => a.id === showcaseAgentId) ?? AGENTS[0];
  const showcaseWeapon =
    BUYABLE_WEAPONS.find((w) => w.id === showcaseWeaponId) ?? BUYABLE_WEAPONS[0];
  const showcaseSkinId = profile.equippedSkins[showcaseWeapon.id] || 'standard_matte';
  const showcaseSkin = WEAPON_SKINS.find((s) => s.id === showcaseSkinId) ?? WEAPON_SKINS[0];

  const rankColor = RANK_TIERS.find((r) => r.tier === profile.rankTier)?.color ?? '#CBD5E1';
  const nextXp = xpForNextLevel(profile.level);
  const kdRatio =
    profile.deaths > 0
      ? (profile.kills / profile.deaths).toFixed(2)
      : profile.kills.toFixed(2);
  const winRate =
    profile.matchesPlayed > 0
      ? `${Math.round((profile.wins / profile.matchesPlayed) * 100)}%`
      : '0%';
  const hsRate =
    profile.kills > 0
      ? `${Math.min(100, Math.round((profile.headshots / profile.kills) * 100))}%`
      : '0%';

  const handleCopyCode = () => {
    soundEngine.playUiClick();
    navigator.clipboard?.writeText(profile.playerCode).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyInviteLink = () => {
    soundEngine.playUiClick();
    const effectiveOrigin = shareOrigin || window.location.origin;
    const url = `${effectiveOrigin}/?partyInvite=${encodeURIComponent(profile.playerCode)}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleSubmitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    soundEngine.playUiClick();
    setSaving(true);
    try {
      await onSaveProfile({
        username,
        bio,
        bannerId,
        titleId,
        showcaseAgentId,
        showcaseWeaponId,
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } finally {
      setSaving(false);
    }
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = codeInput.trim();
    if (!trimmed) return;
    soundEngine.playUiClick();
    onLookupPlayerCode(trimmed);
  };

  const normalizedSelf = normalizePlayerCode(profile.playerCode);
  const lookedUp = lookupState.result;
  const isSelfResult = Boolean(
    lookedUp && normalizedSelf && lookedUp.playerCode === normalizedSelf
  );
  const alreadyFriend = Boolean(
    lookedUp &&
      friends.some(
        (f) =>
          f.playerCode === lookedUp.playerCode ||
          f.friendUid === lookedUp.uid ||
          f.username.toLowerCase() === lookedUp.username.toLowerCase()
      )
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT COLUMN: LIVE OPERATIVE CARD & PERMANENT PLAYER CODE */}
      <div className="lg:col-span-5 bg-[#121722]/95 border border-white/10 rounded-lg overflow-hidden">
        {/* Curated Tactical Banner */}
        <div
          className="relative px-5 pt-6 pb-5 border-b border-white/10"
          style={{ background: activeBanner.gradient }}
        >
          <div
            className="absolute inset-0 pointer-events-none opacity-60"
            style={{
              backgroundImage: `linear-gradient(to right, ${activeBanner.gridColor} 1px, transparent 1px), linear-gradient(to bottom, ${activeBanner.gridColor} 1px, transparent 1px)`,
              backgroundSize: '24px 24px',
            }}
          />
          <div className="relative z-10 flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className="w-14 h-14 rounded-lg flex items-center justify-center font-display text-2xl font-bold text-white border border-white/20 shrink-0 shadow-lg"
                style={{
                  background: `linear-gradient(145deg, ${showcaseAgent.primaryColor}, ${showcaseAgent.accentColor}44)`,
                }}
              >
                {(username || profile.username).slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-widest font-semibold text-slate-300 truncate">
                  {activeTitle.label}
                </div>
                <div className="font-display text-2xl font-bold text-white truncate">
                  {username || profile.username}
                </div>
                <div className="text-xs text-slate-300 flex items-center gap-2 mt-0.5">
                  <span style={{ color: rankColor }} className="font-semibold">
                    {profile.rankTier}
                  </span>
                  <span>·</span>
                  <span className="font-mono-tabular">{profile.rankPoints} RP</span>
                  <span>·</span>
                  <span className="font-mono-tabular">LVL {profile.level}</span>
                </div>
              </div>
            </div>
          </div>

          {/* XP Progress Bar */}
          <div className="relative z-10 mt-4">
            <div className="flex justify-between text-[11px] text-slate-300 font-mono-tabular mb-1">
              <span>{activeBanner.name}</span>
              <span>
                {profile.xp} / {nextXp} XP
              </span>
            </div>
            <div className="w-full h-1.5 bg-black/40 rounded overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${Math.min(100, Math.round((profile.xp / nextXp) * 100))}%`,
                  backgroundColor: activeBanner.accentHex,
                }}
              />
            </div>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Permanent Player Code Block */}
          <div className="bg-[#0B0E14] border border-[#00D1B2]/35 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Permanent Player Code
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Permanent whether you sign in or not — friends enter this to play with you
                </div>
              </div>
              <span className="text-[11px] font-medium text-slate-400">
                {isSignedIn ? 'Synced' : 'Saved on Device'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="font-mono-tabular text-2xl font-bold tracking-wider text-[#00D1B2] select-all">
                {profile.playerCode}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="px-3 py-1.5 rounded bg-[#182131] hover:bg-[#233046] border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#00D1B2]" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#00D1B2]" /> Copy Code
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCopyInviteLink}
                  className="px-3 py-1.5 rounded bg-[#00D1B2]/15 hover:bg-[#00D1B2]/25 border border-[#00D1B2]/40 text-xs font-semibold text-[#00D1B2] flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Link Copied
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" /> Invite Link
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Player Bio */}
          <div className="border-t border-white/10 pt-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Player Bio
            </div>
            <p className="text-xs text-slate-200 leading-relaxed min-h-[2.25rem]">
              {bio.trim()
                ? bio.trim()
                : 'No bio set yet. Add a short intro or preferred role below.'}
            </p>
          </div>

          {/* Showcase Agent & Weapon Skin */}
          <div className="border-t border-white/10 pt-4 grid grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-400 uppercase tracking-wider mb-1">
                Showcase Agent
              </div>
              <div className="font-display text-sm font-bold text-white flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: showcaseAgent.accentColor }}
                />
                <span>{showcaseAgent.name}</span>
              </div>
              <div className="text-[11px] text-slate-400">
                {showcaseAgent.role} · {showcaseAgent.title}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400 uppercase tracking-wider mb-1">
                Showcase Weapon
              </div>
              <div className="font-display text-sm font-bold text-white flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: showcaseSkin.accentHex }}
                />
                <span className="truncate">{showcaseWeapon.name}</span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {showcaseSkin.name}
              </div>
            </div>
          </div>

          {/* Career Combat Telemetry */}
          <div className="border-t border-white/10 pt-4 grid grid-cols-4 gap-2 text-center font-mono-tabular">
            <div className="py-2 bg-[#0E131C] rounded border border-white/5">
              <div className="text-[10px] text-slate-400 uppercase">K/D</div>
              <div className="text-sm font-bold text-white mt-0.5">{kdRatio}</div>
            </div>
            <div className="py-2 bg-[#0E131C] rounded border border-white/5">
              <div className="text-[10px] text-slate-400 uppercase">Win Rate</div>
              <div className="text-sm font-bold text-[#00D1B2] mt-0.5">{winRate}</div>
            </div>
            <div className="py-2 bg-[#0E131C] rounded border border-white/5">
              <div className="text-[10px] text-slate-400 uppercase">HS %</div>
              <div className="text-sm font-bold text-amber-400 mt-0.5">{hsRate}</div>
            </div>
            <div className="py-2 bg-[#0E131C] rounded border border-white/5">
              <div className="text-[10px] text-slate-400 uppercase">Matches</div>
              <div className="text-sm font-bold text-white mt-0.5">{profile.matchesPlayed}</div>
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: FRIEND CODE LOOKUP + PROFILE STUDIO */}
      <div className="lg:col-span-7 space-y-5">
        {/* Find & Invite Friend by Code */}
        <div className="bg-[#121722]/95 border border-white/10 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#00D1B2]" /> Find Friend & Invite by Player Code
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Enter any friend&apos;s <span className="font-mono-tabular text-slate-200">VAL-XXXXXX</span> code or paste their invite link.
              </p>
            </div>
          </div>

          <form onSubmit={handleLookupSubmit} className="flex flex-wrap sm:flex-nowrap gap-2">
            <input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Enter Player Code (e.g. VAL-4K9M2P)"
              maxLength={96}
              className="flex-1 bg-[#0B0E14] border border-white/15 rounded px-3 py-2 text-xs font-mono-tabular text-white focus:border-[#00D1B2] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!codeInput.trim() || lookupState.loading}
              className="px-4 py-2 rounded bg-[#00D1B2] hover:bg-[#00BFA3] disabled:opacity-50 text-[#0B0E14] text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              {lookupState.loading ? 'Searching...' : 'Lookup Code'}
            </button>
          </form>

          {lookupState.error && (
            <div className="px-3 py-2 rounded bg-[#1B1218] border border-[#FF3B4E]/40 text-xs text-slate-200">
              {lookupState.error}
            </div>
          )}

          {lookedUp && (
            <div className="rounded-lg border border-white/15 bg-[#0E131C] p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-11 h-11 rounded-lg flex items-center justify-center font-display text-base font-bold text-white border border-white/15 shrink-0"
                    style={{
                      background:
                        PROFILE_BANNERS.find((b) => b.id === lookedUp.bannerId)?.gradient ||
                        PROFILE_BANNERS[1].gradient,
                    }}
                  >
                    {lookedUp.username.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-display text-base font-bold text-white truncate">
                        {lookedUp.username}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-[#00D1B2]">
                        {lookedUp.playerCode}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                      <span>
                        {OPERATIVE_TITLES.find((t) => t.id === lookedUp.titleId)?.label ||
                          'Player'}
                      </span>
                      <span>·</span>
                      <span className="text-slate-200 font-semibold">
                        {lookedUp.rankTier} ({lookedUp.rankPoints} RP)
                      </span>
                      <span>·</span>
                      <span className="font-mono-tabular">LVL {lookedUp.level}</span>
                      <span>·</span>
                      <span className={lookedUp.online ? 'text-[#00D1B2] font-semibold' : 'text-slate-400'}>
                        {lookedUp.online
                          ? lookedUp.inRoom
                            ? `In ${lookedUp.roomMode ? lookedUp.roomMode.toUpperCase() : 'Match'}${lookedUp.roomInviteCode ? ` · ${lookedUp.roomInviteCode}` : ''}`
                            : 'Online in Lobby'
                          : 'Offline'}
                      </span>
                    </div>
                  </div>
                </div>

                {!isSelfResult && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {lookedUp.online && lookedUp.inRoom && lookedUp.joinable && lookedUp.roomId && onJoinFriendRoom && (
                      <button
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          onJoinFriendRoom(lookedUp.roomId!, lookedUp.serverOrigin);
                        }}
                        className="px-3 py-1.5 rounded bg-[#00D1B2] hover:bg-[#00BFA3] text-xs font-bold text-[#0B0E14] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" /> Join Match
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={alreadyFriend || addingFriendCode === lookedUp.playerCode}
                      onClick={async () => {
                        soundEngine.playUiClick();
                        setAddingFriendCode(lookedUp.playerCode);
                        try {
                          await onAddFriendFromCard(lookedUp);
                        } finally {
                          setAddingFriendCode(null);
                        }
                      }}
                      className={`px-3 py-1.5 rounded text-xs font-bold flex items-center gap-1.5 border ${
                        alreadyFriend
                          ? 'bg-[#132221] border-[#00D1B2]/40 text-[#00D1B2]'
                          : 'bg-[#1B2434] hover:bg-[#263349] border-white/15 text-white cursor-pointer'
                      }`}
                    >
                      {alreadyFriend ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" /> Friend Added
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" /> Add Friend
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onInvitePlayerByCode(lookedUp);
                      }}
                      className="px-3 py-1.5 rounded bg-[#FF3B4E] hover:bg-[#E63244] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" /> Invite to Play
                    </button>
                  </div>
                )}
              </div>

              {lookedUp.bio && (
                <div className="text-xs text-slate-300 border-t border-white/10 pt-2">
                  {lookedUp.bio}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Profile Studio Customization Form */}
        <form
          onSubmit={handleSubmitProfile}
          className="bg-[#121722]/95 border border-white/10 rounded-lg p-5 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#00D1B2]" /> Edit Profile
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Customize how friends see your profile card when looking up your player code.
              </p>
            </div>
            {savedNotice && (
              <span className="text-xs font-semibold text-[#00D1B2] flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> Saved
              </span>
            )}
          </div>

          <label className="block space-y-1 text-xs">
            <span className="text-slate-300 font-semibold">Player Name</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={24}
              required
              className="w-full bg-[#0B0E14] border border-white/15 rounded px-3 py-2 text-xs text-white focus:border-[#00D1B2] focus:outline-none"
            />
          </label>

          <label className="block space-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-300 font-semibold">Bio</span>
              <span className="font-mono-tabular text-slate-400">{bio.length}/140</span>
            </div>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 140))}
              maxLength={140}
              rows={2}
              placeholder="e.g. Casual matches or competitive squads"
              className="w-full bg-[#0B0E14] border border-white/15 rounded px-3 py-2 text-xs text-white focus:border-[#00D1B2] focus:outline-none resize-none"
            />
          </label>

          {/* Tactical Banner Picker */}
          <div className="space-y-2 text-xs">
            <div className="text-slate-300 font-semibold">Card Banner</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PROFILE_BANNERS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setBannerId(b.id);
                  }}
                  className={`p-2 rounded border text-left transition-colors cursor-pointer ${
                    bannerId === b.id
                      ? 'border-[#00D1B2] bg-[#16202C]'
                      : 'border-white/10 bg-[#0E131C] hover:border-white/25'
                  }`}
                >
                  <div
                    className="h-5 w-full rounded-sm mb-1.5 border border-white/10"
                    style={{ background: b.gradient }}
                  />
                  <div className="font-semibold text-white truncate">{b.name}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Title + Showcase Agent + Showcase Weapon */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="block space-y-1">
              <span className="text-slate-300 font-semibold">Player Title</span>
              <select
                value={titleId}
                onChange={(e) => setTitleId(e.target.value)}
                className="w-full bg-[#0B0E14] border border-white/15 rounded px-2.5 py-2 text-xs text-white focus:border-[#00D1B2] focus:outline-none"
              >
                {OPERATIVE_TITLES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-semibold">Showcase Agent</span>
              <select
                value={showcaseAgentId}
                onChange={(e) => setShowcaseAgentId(e.target.value)}
                className="w-full bg-[#0B0E14] border border-white/15 rounded px-2.5 py-2 text-xs text-white focus:border-[#00D1B2] focus:outline-none"
              >
                {AGENTS.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    {ag.name} ({ag.role})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-slate-300 font-semibold">Showcase Weapon</span>
              <select
                value={showcaseWeaponId}
                onChange={(e) => setShowcaseWeaponId(e.target.value as WeaponId)}
                className="w-full bg-[#0B0E14] border border-white/15 rounded px-2.5 py-2 text-xs text-white focus:border-[#00D1B2] focus:outline-none"
              >
                {BUYABLE_WEAPONS.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-white/10">
            <span className="text-[11px] text-slate-400">
              {isSignedIn
                ? 'Saved to your account & permanent player code.'
                : 'Saved on this device with your permanent player code.'}
            </span>
            <button
              type="submit"
              disabled={saving || username.trim().length < 2}
              className="px-5 py-2 rounded bg-[#00D1B2] hover:bg-[#00BFA3] disabled:opacity-50 text-[#0B0E14] text-xs font-bold cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

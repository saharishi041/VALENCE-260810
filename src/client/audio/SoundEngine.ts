import { WEAPONS } from '../../../shared/constants/weapons.ts';
import type {
  AbilityEffectType,
  GameSettings,
  WeaponCategory,
  WeaponId,
} from '../../../shared/types/game.ts';

export type AbilityKind =
  | 'recon'
  | 'heal'
  | 'shield'
  | 'orbital'
  | 'dash'
  | 'blink'
  | 'flash'
  | 'smoke'
  | 'turret'
  | 'grenade'
  | 'stim'
  | 'other';

export function mapEffectTypeToAbilityKind(effectType: AbilityEffectType): AbilityKind {
  switch (effectType) {
    case 'recon':
      return 'recon';
    case 'heal':
      return 'heal';
    case 'wall':
      return 'shield';
    case 'molotov':
      return 'orbital';
    case 'grenade':
      return 'grenade';
    case 'overdrive':
    case 'stim':
      return 'stim';
    case 'dash':
      return 'dash';
    case 'blink':
      return 'blink';
    case 'flash':
      return 'flash';
    case 'smoke':
      return 'smoke';
    case 'turret':
      return 'turret';
    default:
      return 'other';
  }
}

const MENU_MUSIC_URL = '/assets/aistudio/Valence_Protocol_-_usesuno.com_ef7e35f4.mp3';
const COMBAT_MUSIC_URL = '/assets/aistudio/Tactical_Overdrive_-_usesuno.com_fed85c80.mp3';
const COMBAT_MUSIC_MAX_GAIN = 0.14;

class SoundEngine {
  private ctx: AudioContext | null = null;
  private gunBus: DynamicsCompressorNode | null = null;
  private masterVolume = 0.75;
  private musicVolume = 0.45;
  private volume = 0.65;
  private muted = false;
  private voiceVolume = 0.8;
  private noiseBuffer: AudioBuffer | null = null;
  private warmNoiseBuffer: AudioBuffer | null = null;
  private blastCurve: Float32Array<ArrayBuffer> | null = null;
  private sampleBuffers: Record<string, AudioBuffer> = {};
  private rawBuffers: Record<string, ArrayBuffer> = {};
  private rawPrefetchStarted = false;
  private samplesLoading = false;
  private bgMusicEl: HTMLAudioElement | null = null;
  private combatMusicEl: HTMLAudioElement | null = null;
  private combatMusicSource: MediaElementAudioSourceNode | null = null;
  private combatMusicGain: GainNode | null = null;
  private activeMusicMode: 'none' | 'menu' | 'combat' = 'none';

  private getEffectiveMusicLevel(): number {
    if (this.muted) return 0;
    return Math.max(0, Math.min(1, this.masterVolume * this.musicVolume));
  }

  private getTargetCombatMusicGain(): number {
    return this.getEffectiveMusicLevel() * COMBAT_MUSIC_MAX_GAIN;
  }

  private updateMusicVolumes(): void {
    const musicLevel = this.getEffectiveMusicLevel();
    if (this.bgMusicEl) {
      this.bgMusicEl.volume = Math.min(1, musicLevel * 0.65);
      this.bgMusicEl.muted = this.muted;
      if (this.activeMusicMode === 'menu' && musicLevel > 0.005 && this.bgMusicEl.paused) {
        this.bgMusicEl.play().catch(() => {});
      }
    }
    if (this.combatMusicEl) {
      this.combatMusicEl.muted = this.muted;
      const targetGain = this.getTargetCombatMusicGain();
      if (this.combatMusicGain && this.ctx) {
        this.combatMusicEl.volume = 1;
        this.combatMusicGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.08);
      } else {
        this.combatMusicEl.volume = Math.min(COMBAT_MUSIC_MAX_GAIN, targetGain);
      }
      if (this.activeMusicMode === 'combat' && musicLevel > 0.005 && this.combatMusicEl.paused) {
        this.combatMusicEl.play().catch(() => {});
      }
    }
  }

  public configure(volume: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    this.updateMusicVolumes();
  }

  public applySettings(settings: GameSettings): void {
    this.masterVolume = Math.max(0, Math.min(1, settings.masterVolume));
    const sfx = Math.max(0, Math.min(1, settings.sfxVolume));
    this.musicVolume = Math.max(0, Math.min(1, settings.musicVolume));
    this.voiceVolume = Math.max(0, Math.min(1, settings.voiceVolume));
    this.configure(this.masterVolume * sfx, settings.muted);
    this.prefetchRawAudio();
  }

  private sliceNormalizeBuffer(
    ctx: AudioContext,
    decoded: AudioBuffer,
    startIdx: number,
    lengthSamples: number,
    fadeInSec = 0.0012,
    fadeOutSec = 0.065,
    targetRms = 0.3,
  ): AudioBuffer {
    const sr = decoded.sampleRate;
    const channels = decoded.numberOfChannels;
    const clampedStart = Math.max(0, Math.min(decoded.length - 1, startIdx));
    const sliceLen = Math.max(1, Math.min(decoded.length - clampedStart, lengthSamples));

    let peak = 0.001;
    let sumSq = 0;
    const rmsWindow = Math.min(sliceLen, Math.floor(0.22 * sr));
    const src0 = decoded.getChannelData(0);
    for (let i = 0; i < rmsWindow; i++) {
      const v = src0[clampedStart + i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, rmsWindow));

    for (let c = 0; c < channels; c++) {
      const srcData = decoded.getChannelData(c);
      for (let i = 0; i < sliceLen; i++) {
        const a = Math.abs(srcData[clampedStart + i]);
        if (a > peak) peak = a;
      }
    }

    const peakNorm = Math.min(3.5, 0.94 / peak);
    const rmsDrive = rms > 0.01 ? Math.min(2.6, Math.max(1.0, (targetRms / (rms * peakNorm)))) : 1.0;
    const drive = peakNorm * rmsDrive;
    const useSoftClip = drive * peak > 0.96;

    const fadeIn = Math.max(1, Math.floor(fadeInSec * sr));
    const fadeOut = Math.max(1, Math.min(Math.floor(sliceLen * 0.4), Math.floor(fadeOutSec * sr)));

    const slice = ctx.createBuffer(channels, sliceLen, sr);
    for (let c = 0; c < channels; c++) {
      const srcData = decoded.getChannelData(c);
      const dstData = slice.getChannelData(c);
      for (let i = 0; i < sliceLen; i++) {
        let env = 1;
        if (i < fadeIn) env = i / fadeIn;
        else if (i >= sliceLen - fadeOut) env = (sliceLen - i) / fadeOut;
        const scaled = srcData[clampedStart + i] * drive;
        const shaped = useSoftClip ? Math.tanh(scaled * 1.15) * 0.96 : scaled;
        dstData[i] = Math.max(-1, Math.min(1, shaped * env));
      }
    }
    return slice;
  }

  private extractWindowShot(
    ctx: AudioContext,
    decoded: AudioBuffer,
    minStartSec: number,
    maxStartSec: number,
    tailSec: number,
    thresholdRatio = 0.2,
    fadeOutSec = 0.075,
    targetRms = 0.3,
  ): AudioBuffer {
    const sr = decoded.sampleRate;
    const ch0 = decoded.getChannelData(0);
    const i0 = Math.max(0, Math.floor(minStartSec * sr));
    const i1 = Math.min(ch0.length, Math.floor(maxStartSec * sr));
    if (i1 <= i0) return decoded;

    let winMax = 0;
    for (let i = i0; i < i1; i++) {
      const a = Math.abs(ch0[i]);
      if (a > winMax) winMax = a;
    }
    if (winMax < 0.01) return decoded;

    const thresh = winMax * thresholdRatio;
    let onset = i0;
    for (let i = i0; i < i1; i++) {
      if (Math.abs(ch0[i]) >= thresh) {
        onset = i;
        break;
      }
    }

    const riseIdx = Math.max(i0, onset - Math.floor(0.002 * sr));
    const sliceLen = Math.min(decoded.length - riseIdx, Math.max(Math.floor(0.05 * sr), Math.floor(tailSec * sr)));
    return this.sliceNormalizeBuffer(ctx, decoded, riseIdx, sliceLen, 0.001, fadeOutSec, targetRms);
  }

  private static readonly WEAPON_SAMPLE_URLS: Record<string, string> = {
    lmg: '/assets/aistudio/dennish18-machine-gun-129929_cc7742c9.mp3',
    mgHeavy: '/assets/aistudio/freesound_community-machine-gun-71417_2fd7830e.mp3',
    rifle: '/assets/aistudio/sovetsky_rastov72-ak-47-sound-effect-267042_62411bed.mp3',
    sniper: '/assets/aistudio/freesound_community-single-gunshot-81062_2158f254.mp3',
    smg: '/assets/aistudio/dragon-studio-machine-gun-sfx-631486_353e9571.mp3',
    shotgun: '/assets/aistudio/dragon-studio-cinematic-shotgun-with-reload-467480_ba7fe263.mp3',
    pistol: '/assets/aistudio/freesound_community-single-pistol-gunshot-33-37187_b1e432f8.mp3',
    crack: '/assets/aistudio/freesound_community-dry-assault-rifle-automatic-47896_06f69819.mp3',
    report: '/assets/aistudio/freesound_community-gun-shots-91526_37007fdd.mp3',
    reload: '/assets/aistudio/dragon-studio-gun-reload-2-511308_c1acdf30.mp3',
    fallback: '/assets/aistudio/foisal72-gun-fire-346766_6d744d3c.mp3',
  };

  private prefetchRawAudio(): void {
    if (typeof window === 'undefined' || typeof fetch !== 'function' || this.rawPrefetchStarted) return;
    this.rawPrefetchStarted = true;
    void Promise.all(
      Object.entries(SoundEngine.WEAPON_SAMPLE_URLS).map(async ([key, url]) => {
        if (this.rawBuffers[key]) return;
        try {
          const res = await fetch(url);
          if (res.ok) {
            this.rawBuffers[key] = await res.arrayBuffer();
          }
        } catch {
          // Tolerate transient fetch failures
        }
      }),
    );
  }

  private async loadGunshotSample(ctx: AudioContext): Promise<void> {
    if (this.samplesLoading || Object.keys(this.sampleBuffers).length > 0) return;
    this.samplesLoading = true;

    try {
      const entries = Object.entries(SoundEngine.WEAPON_SAMPLE_URLS);
      const decodedMap: Record<string, AudioBuffer> = {};
      await Promise.all(
        entries.map(async ([key, url]) => {
          try {
            let raw = this.rawBuffers[key];
            if (!raw) {
              const res = await fetch(url);
              if (!res.ok) return;
              raw = await res.arrayBuffer();
              this.rawBuffers[key] = raw;
            }
            decodedMap[key] = await ctx.decodeAudioData(raw.slice(0));
          } catch {
            // Individual load error tolerated
          }
        }),
      );

      // Keep reload and smg completely untouched
      if (decodedMap.reload) this.sampleBuffers.reload = decodedMap.reload;
      if (decodedMap.smg) this.sampleBuffers.smg = decodedMap.smg;
      if (decodedMap.fallback) this.sampleBuffers.fallback = decodedMap.fallback;

      // Trim leading silence & RMS-balance non-SMG single shots for instant, realistic punch
      if (decodedMap.pistol) {
        this.sampleBuffers.pistol = this.extractWindowShot(ctx, decodedMap.pistol, 0.0, 0.35, 0.56, 0.14, 0.08, 0.32);
      }
      if (decodedMap.sniper) {
        this.sampleBuffers.sniper = this.extractWindowShot(ctx, decodedMap.sniper, 0.0, 0.35, 1.12, 0.14, 0.14, 0.34);
      }
      if (decodedMap.rifle) {
        this.sampleBuffers.rifle = this.extractWindowShot(ctx, decodedMap.rifle, 0.35, 0.55, 0.54, 0.22, 0.08, 0.34);
      }
      if (decodedMap.lmg) {
        this.sampleBuffers.lmg = this.extractWindowShot(ctx, decodedMap.lmg, 0.0, 0.085, 0.072, 0.25, 0.02, 0.34);
      }
      if (decodedMap.mgHeavy) {
        this.sampleBuffers.mgHeavy = this.extractWindowShot(ctx, decodedMap.mgHeavy, 2.18, 2.26, 0.2, 0.3, 0.055, 0.36);
      }
      if (decodedMap.shotgun) {
        // 0.00-0.30s is the pump-action rack; 0.60s+ is the actual 12G blast
        this.sampleBuffers.shotgun = this.extractWindowShot(ctx, decodedMap.shotgun, 0.45, 1.0, 1.15, 0.25, 0.14, 0.34);
        this.sampleBuffers.shotgun_pump = this.extractWindowShot(ctx, decodedMap.shotgun, 0.0, 0.34, 0.28, 0.2, 0.035, 0.3);
      }
      if (decodedMap.crack) {
        this.sampleBuffers.crack = this.extractWindowShot(ctx, decodedMap.crack, 4.7, 4.96, 0.15, 0.35, 0.04, 0.32);
      }
      if (decodedMap.report) {
        this.sampleBuffers.report = this.extractWindowShot(ctx, decodedMap.report, 0.82, 1.1, 0.42, 0.3, 0.07, 0.35);
      }
    } finally {
      this.samplesLoading = false;
    }
  }

  private createOrResumeAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -6;
      comp.knee.value = 10;
      comp.ratio.value = 4.0;
      comp.attack.value = 0.002;
      comp.release.value = 0.095;
      comp.connect(this.ctx.destination);
      this.gunBus = comp;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private ensureCombatMusicGraph(ctx: AudioContext): void {
    if (!this.combatMusicEl || this.combatMusicSource) return;
    try {
      const source = ctx.createMediaElementSource(this.combatMusicEl);

      // Gentle high-pass keeps kick/sub-bass out of footsteps and gunshot punch
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 95;
      highpass.Q.value = 0.55;

      // Smooth low-pass rolls off sharp synth highs so bullet cracks and hitmarkers cut through
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 1750;
      lowpass.Q.value = 0.5;

      // Subtle dip in the mid-presence awareness band for tactical footstep clarity
      const awarenessDip = ctx.createBiquadFilter();
      awarenessDip.type = 'peaking';
      awarenessDip.frequency.value = 2300;
      awarenessDip.Q.value = 0.8;
      awarenessDip.gain.value = -4.5;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(this.getTargetCombatMusicGain(), ctx.currentTime);

      source
        .connect(highpass)
        .connect(lowpass)
        .connect(awarenessDip)
        .connect(gain)
        .connect(ctx.destination);

      this.combatMusicSource = source;
      this.combatMusicGain = gain;
      this.combatMusicEl.volume = 1;
    } catch {
      this.combatMusicEl.volume = Math.min(COMBAT_MUSIC_MAX_GAIN, this.getTargetCombatMusicGain());
    }
  }

  private resumePendingMusic(): void {
    const musicLevel = this.getEffectiveMusicLevel();
    if (musicLevel <= 0.005) return;
    if (this.activeMusicMode === 'combat' && this.combatMusicEl) {
      if (this.ctx && !this.combatMusicSource) {
        this.ensureCombatMusicGraph(this.ctx);
      }
      if (this.combatMusicEl.paused) {
        this.combatMusicEl.play().catch(() => {});
      }
    } else if (this.activeMusicMode === 'menu' && this.bgMusicEl?.paused) {
      this.bgMusicEl.play().catch(() => {});
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.volume <= 0.01) return null;
    const ctx = this.createOrResumeAudioContext();
    if (!ctx) return null;
    this.resumePendingMusic();
    if (Object.keys(this.sampleBuffers).length === 0 && !this.samplesLoading) {
      void this.loadGunshotSample(ctx);
    }
    if (!this.noiseBuffer && this.ctx) {
      const len = Math.floor(this.ctx.sampleRate * 2.0);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      // Warm pink-weighted ballistic noise buffer for punchy muzzle blast & tails
      const wBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const wData = wBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.996 * b0 + white * 0.055;
        b1 = 0.975 * b1 + white * 0.12;
        b2 = 0.88 * b2 + white * 0.24;
        wData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.45) * 0.9));
      }
      this.warmNoiseBuffer = wBuf;
    }
    if (!this.blastCurve) {
      const samples = 512;
      const curve = new Float32Array(new ArrayBuffer(samples * 4));
      for (let i = 0; i < samples; i++) {
        const x = (i * 2) / samples - 1;
        // Slight asymmetric saturation mimics muzzle shockwave compression
        curve[i] = Math.tanh(x * 3.1 + (x > 0 ? 0.12 * x * x : 0));
      }
      this.blastCurve = curve;
    }
    return this.ctx;
  }

  private triggerMechClick(
    ctx: AudioContext,
    out: AudioNode,
    when: number,
    freq: number,
    q: number,
    gainAmt: number,
    durSec = 0.022,
  ): void {
    if (!this.noiseBuffer || gainAmt <= 0.002) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(freq, when);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, when);
    g.gain.linearRampToValueAtTime(gainAmt, when + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.001, when + durSec);
    src.connect(bp).connect(g).connect(out);
    src.start(when, Math.random() * 0.9);
    src.stop(when + durSec + 0.008);
  }

  private triggerSubPunch(
    ctx: AudioContext,
    out: AudioNode,
    now: number,
    startHz: number,
    endHz: number,
    durSec: number,
    gainAmt: number,
  ): void {
    if (gainAmt <= 0.005) return;
    const sub = ctx.createOscillator();
    const g = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(startHz, now);
    sub.frequency.exponentialRampToValueAtTime(Math.max(24, endHz), now + durSec);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gainAmt, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, now + durSec);
    sub.connect(g).connect(out);
    sub.start(now);
    sub.stop(now + durSec + 0.01);
  }

  private playSampleThroughChain(
    ctx: AudioContext,
    out: AudioNode,
    buf: AudioBuffer,
    now: number,
    rate: number,
    gainAmt: number,
    maxDur: number,
    opts?: {
      highpassHz?: number;
      lowpassHz?: number;
      peakHz?: number;
      peakGainDb?: number;
      peakQ?: number;
      tailHoldFrac?: number;
    },
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rate, now);

    let chain: AudioNode = src;
    if (opts?.highpassHz && opts.highpassHz > 25) {
      const hpf = ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.setValueAtTime(opts.highpassHz, now);
      chain.connect(hpf);
      chain = hpf;
    }
    if (opts?.peakHz && opts.peakGainDb) {
      const pk = ctx.createBiquadFilter();
      pk.type = 'peaking';
      pk.frequency.setValueAtTime(opts.peakHz, now);
      pk.Q.value = opts.peakQ ?? 1.1;
      pk.gain.value = opts.peakGainDb;
      chain.connect(pk);
      chain = pk;
    }
    if (opts?.lowpassHz && opts.lowpassHz < 19000) {
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(opts.lowpassHz, now);
      chain.connect(lpf);
      chain = lpf;
    }

    const dur = Math.max(0.06, Math.min(maxDur, buf.duration / rate));
    const holdFrac = opts?.tailHoldFrac ?? 0.55;
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.001, gainAmt), now);
    g.gain.setValueAtTime(Math.max(0.001, gainAmt), now + dur * holdFrac);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    chain.connect(g).connect(out);
    src.start(now);
    src.stop(now + dur + 0.03);
  }

  public playGunshot(
    category: WeaponCategory,
    distanceFactor = 1.0,
    pan = 0,
    weaponId?: WeaponId,
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || !this.warmNoiseBuffer) return;
    const dist = Math.max(0.08, Math.min(1, distanceFactor));
    const gainScale = this.volume * dist;
    const now = ctx.currentTime;
    const dest = this.gunBus ?? ctx.destination;

    let out: AudioNode = dest;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
      panner.connect(dest);
      out = panner;
    }

    const jitter = () => 0.93 + Math.random() * 0.14;
    const tightJitter = () => 0.96 + Math.random() * 0.08;
    const randStart = () => Math.random() * 1.1;
    const airBrightness = 0.4 + 0.6 * dist;

    // Melee: clearly audible ceramic-titanium blade slice + edge ring + wrist transient
    if (category === 'melee') {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 1.1;
      filter.frequency.setValueAtTime(3600 * tightJitter(), now);
      filter.frequency.exponentialRampToValueAtTime(620, now + 0.14);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.95 * gainScale, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      src.connect(filter).connect(g).connect(out);
      src.start(now, randStart());
      src.stop(now + 0.16);

      const edge = ctx.createBufferSource();
      edge.buffer = this.noiseBuffer;
      const hpf = ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.setValueAtTime(4200 * tightJitter(), now);
      const eg = ctx.createGain();
      eg.gain.setValueAtTime(0.001, now);
      eg.gain.linearRampToValueAtTime(0.38 * gainScale, now + 0.006);
      eg.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      edge.connect(hpf).connect(eg).connect(out);
      edge.start(now, randStart());
      edge.stop(now + 0.075);

      this.triggerSubPunch(ctx, out, now, 165 * jitter(), 52, 0.032, 0.28 * gainScale);
      return;
    }

    // Preserve SMG (viper_c9 / bastion_pdw) sound untouched
    if (category === 'smg') {
      const smgBuf = this.sampleBuffers['smg'] || this.sampleBuffers['rifle'] || this.sampleBuffers['fallback'];
      if (smgBuf) {
        const src = ctx.createBufferSource();
        src.buffer = smgBuf;
        const rate = 0.94 + Math.random() * 0.12;
        src.playbackRate.setValueAtTime(rate, now);
        const g = ctx.createGain();
        const shotGain = 0.88 * gainScale;
        g.gain.setValueAtTime(shotGain, now);
        const dur = Math.min(0.75, smgBuf.duration / rate);
        g.gain.setValueAtTime(shotGain, now + dur * 0.55);
        g.gain.exponentialRampToValueAtTime(0.001, now + dur);

        if (dist < 0.92) {
          const lpf = ctx.createBiquadFilter();
          lpf.type = 'lowpass';
          lpf.frequency.setValueAtTime(Math.max(1000, 12000 * (0.3 + 0.7 * dist)), now);
          src.connect(lpf).connect(g).connect(out);
        } else {
          src.connect(g).connect(out);
        }
        src.start(now);
        src.stop(now + dur + 0.04);
        return;
      }
    }

    const pistolBuf = this.sampleBuffers['pistol'];
    const rifleBuf = this.sampleBuffers['rifle'];
    const lmgBuf = this.sampleBuffers['lmg'];
    const mgHeavyBuf = this.sampleBuffers['mgHeavy'];
    const sniperBuf = this.sampleBuffers['sniper'];
    const shotgunBuf = this.sampleBuffers['shotgun'];
    const shotgunPumpBuf = this.sampleBuffers['shotgun_pump'];
    const crackBuf = this.sampleBuffers['crack'];
    const reportBuf = this.sampleBuffers['report'];

    const hasSampleCore = Boolean(
      pistolBuf || rifleBuf || lmgBuf || mgHeavyBuf || sniperBuf || shotgunBuf || reportBuf || this.sampleBuffers['fallback'],
    );

    if (hasSampleCore) {
      const distLowpass = (closeHz: number) => Math.max(1150, closeHz * (0.3 + 0.7 * dist));

      switch (weaponId) {
        case 'kestrel_9': {
          const core = pistolBuf || reportBuf || rifleBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 1.03 * tightJitter(), 1.18 * gainScale, 0.48, {
              highpassHz: 75,
              peakHz: 2450,
              peakGainDb: 4.0,
              peakQ: 1.0,
              lowpassHz: distLowpass(12000),
              tailHoldFrac: 0.44,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 1.12 * tightJitter(), 0.42 * gainScale, 0.095, {
              highpassHz: 1100,
              lowpassHz: distLowpass(10500),
              tailHoldFrac: 0.3,
            });
          }
          this.triggerSubPunch(ctx, out, now, 125 * jitter(), 46, 0.044, 0.38 * gainScale);
          if (dist > 0.32) this.triggerMechClick(ctx, out, now + 0.015, 4200 * jitter(), 2.2, 0.24 * gainScale, 0.02);
          return;
        }

        case 'hornet_auto': {
          const core = pistolBuf || reportBuf || rifleBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 1.18 * tightJitter(), 1.08 * gainScale, 0.22, {
              highpassHz: 115,
              peakHz: 3100,
              peakGainDb: 5.0,
              peakQ: 1.1,
              lowpassHz: distLowpass(13000),
              tailHoldFrac: 0.36,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 1.24 * tightJitter(), 0.46 * gainScale, 0.07, {
              highpassHz: 1400,
              lowpassHz: distLowpass(11500),
              tailHoldFrac: 0.25,
            });
          }
          this.triggerSubPunch(ctx, out, now, 146 * jitter(), 56, 0.034, 0.32 * gainScale);
          if (dist > 0.28) this.triggerMechClick(ctx, out, now + 0.01, 4600 * jitter(), 2.4, 0.26 * gainScale, 0.018);
          return;
        }

        case 'monarch_44': {
          const base = pistolBuf || rifleBuf;
          if (base) {
            this.playSampleThroughChain(ctx, out, base, now, 0.78 * tightJitter(), 1.22 * gainScale, 0.64, {
              highpassHz: 55,
              peakHz: 420,
              peakGainDb: 3.5,
              peakQ: 0.9,
              lowpassHz: distLowpass(9800),
              tailHoldFrac: 0.52,
            });
          }
          if (sniperBuf) {
            this.playSampleThroughChain(ctx, out, sniperBuf, now, 1.06 * tightJitter(), 0.78 * gainScale, 0.46, {
              highpassHz: 550,
              peakHz: 2150,
              peakGainDb: 4.0,
              peakQ: 1.0,
              lowpassHz: distLowpass(11000),
              tailHoldFrac: 0.38,
            });
          } else if (reportBuf) {
            this.playSampleThroughChain(ctx, out, reportBuf, now, 0.86 * tightJitter(), 0.78 * gainScale, 0.42, {
              highpassHz: 500,
              lowpassHz: distLowpass(10000),
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 0.94 * tightJitter(), 0.48 * gainScale, 0.11, {
              highpassHz: 950,
              lowpassHz: distLowpass(10500),
            });
          }
          this.triggerSubPunch(ctx, out, now, 118 * jitter(), 35, 0.068, 0.62 * gainScale);
          if (dist > 0.3) {
            this.triggerMechClick(ctx, out, now, 4200, 2.6, 0.24 * gainScale, 0.014);
            this.triggerMechClick(ctx, out, now + 0.024, 2850, 2.4, 0.22 * gainScale, 0.022);
          }
          return;
        }

        case 'eclipse_carbine': {
          const core = rifleBuf || reportBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 1.08 * tightJitter(), 1.24 * gainScale, 0.26, {
              highpassHz: 95,
              peakHz: 680,
              peakGainDb: 3.0,
              peakQ: 0.9,
              lowpassHz: distLowpass(3600),
              tailHoldFrac: 0.38,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 1.15 * tightJitter(), 0.48 * gainScale, 0.068, {
              highpassHz: 950,
              lowpassHz: distLowpass(4800),
              tailHoldFrac: 0.28,
            });
          }
          // Suppressed baffle punch + clearly audible pressurized gas hiss + metallic BCG cycle
          this.triggerSubPunch(ctx, out, now, 158 * jitter(), 52, 0.038, 0.52 * gainScale);
          const hiss = ctx.createBufferSource();
          hiss.buffer = this.noiseBuffer;
          const hissBp = ctx.createBiquadFilter();
          hissBp.type = 'bandpass';
          hissBp.Q.value = 0.85;
          hissBp.frequency.setValueAtTime(3200 * airBrightness * tightJitter(), now);
          hissBp.frequency.exponentialRampToValueAtTime(1100, now + 0.065);
          const hissG = ctx.createGain();
          hissG.gain.setValueAtTime(0.001, now);
          hissG.gain.linearRampToValueAtTime(0.52 * gainScale, now + 0.003);
          hissG.gain.exponentialRampToValueAtTime(0.001, now + 0.068);
          hiss.connect(hissBp).connect(hissG).connect(out);
          hiss.start(now, randStart());
          hiss.stop(now + 0.078);
          if (dist > 0.25) this.triggerMechClick(ctx, out, now + 0.01, 3850 * jitter(), 2.2, 0.32 * gainScale, 0.024);
          return;
        }

        case 'titan_lm': {
          const core = mgHeavyBuf || lmgBuf || reportBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 0.94 * tightJitter(), 1.2 * gainScale, 0.24, {
              highpassHz: 45,
              peakHz: 260,
              peakGainDb: 4.5,
              peakQ: 0.85,
              lowpassHz: distLowpass(9600),
              tailHoldFrac: 0.52,
            });
          }
          if (lmgBuf && core !== lmgBuf) {
            this.playSampleThroughChain(ctx, out, lmgBuf, now, 0.95 * tightJitter(), 0.72 * gainScale, 0.08, {
              highpassHz: 55,
              lowpassHz: distLowpass(7500),
              tailHoldFrac: 0.5,
            });
          }
          if (reportBuf) {
            this.playSampleThroughChain(ctx, out, reportBuf, now, 0.85 * tightJitter(), 0.92 * gainScale, 0.38, {
              highpassHz: 200,
              peakHz: 1650,
              peakGainDb: 4.0,
              peakQ: 1.0,
              lowpassHz: distLowpass(8800),
              tailHoldFrac: 0.44,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 0.92 * tightJitter(), 0.65 * gainScale, 0.12, {
              highpassHz: 900,
              lowpassHz: distLowpass(9200),
            });
          }
          this.triggerSubPunch(ctx, out, now, 106 * jitter(), 30, 0.07, 0.64 * gainScale);
          if (dist > 0.25) this.triggerMechClick(ctx, out, now + 0.015, 3350 * jitter(), 2.1, 0.28 * gainScale, 0.026);
          return;
        }

        case 'tempest_dmr': {
          const core = sniperBuf || reportBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 1.06 * tightJitter(), 1.28 * gainScale, 0.52, {
              highpassHz: 75,
              peakHz: 2500,
              peakGainDb: 5.0,
              peakQ: 1.05,
              lowpassHz: distLowpass(11500),
              tailHoldFrac: 0.46,
            });
          }
          if (reportBuf && core !== reportBuf) {
            this.playSampleThroughChain(ctx, out, reportBuf, now, 1.1 * tightJitter(), 0.42 * gainScale, 0.18, {
              highpassHz: 700,
              lowpassHz: distLowpass(10500),
              tailHoldFrac: 0.32,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 1.08 * tightJitter(), 0.58 * gainScale, 0.1, {
              highpassHz: 1100,
              lowpassHz: distLowpass(12000),
            });
          }
          this.triggerSubPunch(ctx, out, now, 118 * jitter(), 36, 0.056, 0.48 * gainScale);
          if (dist > 0.28) this.triggerMechClick(ctx, out, now + 0.014, 3900 * jitter(), 2.2, 0.24 * gainScale, 0.022);
          return;
        }

        case 'apex_amr': {
          const core = sniperBuf || reportBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 0.83 * tightJitter(), 1.44 * gainScale, 1.18, {
              highpassHz: 35,
              peakHz: 150,
              peakGainDb: 4.0,
              peakQ: 0.8,
              lowpassHz: distLowpass(8800),
              tailHoldFrac: 0.62,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 0.86 * tightJitter(), 0.68 * gainScale, 0.13, {
              highpassHz: 850,
              lowpassHz: distLowpass(10200),
            });
          }
          // Heavy anti-materiel shockwave + delayed bolt-action metallic cycle
          this.triggerSubPunch(ctx, out, now, 92 * jitter(), 26, 0.098, 0.78 * gainScale);
          if (dist > 0.4) {
            this.triggerMechClick(ctx, out, now + 0.38, 3600, 2.4, 0.24 * gainScale, 0.02);
            this.triggerMechClick(ctx, out, now + 0.455, 2400, 2.0, 0.22 * gainScale, 0.034);
            this.triggerMechClick(ctx, out, now + 0.545, 3250, 2.4, 0.26 * gainScale, 0.024);
          }
          return;
        }

        case 'breacher_12': {
          const core = shotgunBuf || reportBuf || sniperBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 0.94 * tightJitter(), 1.26 * gainScale, 0.92, {
              highpassHz: 36,
              peakHz: 185,
              peakGainDb: 3.5,
              peakQ: 0.85,
              lowpassHz: distLowpass(6800),
              tailHoldFrac: 0.58,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 0.95 * tightJitter(), 0.52 * gainScale, 0.09, {
              highpassHz: 1050,
              lowpassHz: distLowpass(7400),
            });
          }
          this.triggerSubPunch(ctx, out, now, 96 * jitter(), 30, 0.082, 0.68 * gainScale);
          if (dist > 0.35) {
            if (shotgunPumpBuf) {
              this.playSampleThroughChain(ctx, out, shotgunPumpBuf, now + 0.31, 1.02 * tightJitter(), 0.62 * gainScale, 0.28, {
                highpassHz: 320,
                lowpassHz: distLowpass(7200),
                tailHoldFrac: 0.75,
              });
            } else {
              this.triggerMechClick(ctx, out, now + 0.31, 2200, 2.0, 0.3 * gainScale, 0.036);
              this.triggerMechClick(ctx, out, now + 0.42, 2650, 2.1, 0.32 * gainScale, 0.036);
            }
          }
          return;
        }

        case 'cerberus_auto': {
          const core = shotgunBuf || reportBuf;
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 1.09 * tightJitter(), 1.18 * gainScale, 0.3, {
              highpassHz: 48,
              peakHz: 260,
              peakGainDb: 3.5,
              peakQ: 0.9,
              lowpassHz: distLowpass(7600),
              tailHoldFrac: 0.38,
            });
          }
          if (crackBuf) {
            this.playSampleThroughChain(ctx, out, crackBuf, now, 1.05 * tightJitter(), 0.58 * gainScale, 0.085, {
              highpassHz: 1100,
              lowpassHz: distLowpass(8800),
            });
          }
          this.triggerSubPunch(ctx, out, now, 108 * jitter(), 35, 0.058, 0.58 * gainScale);
          if (dist > 0.28) this.triggerMechClick(ctx, out, now + 0.015, 2900 * jitter(), 2.1, 0.28 * gainScale, 0.026);
          return;
        }

        case 'vanguard_ar':
        default: {
          if (category === 'pistol') {
            const core = pistolBuf || rifleBuf;
            if (core) {
              this.playSampleThroughChain(ctx, out, core, now, tightJitter(), 1.18 * gainScale, 0.45, {
                highpassHz: 70,
                lowpassHz: distLowpass(11500),
              });
            }
            this.triggerSubPunch(ctx, out, now, 128 * jitter(), 46, 0.044, 0.36 * gainScale);
            return;
          }
          if (category === 'sniper') {
            const core = sniperBuf || reportBuf;
            if (core) {
              this.playSampleThroughChain(ctx, out, core, now, 0.86 * tightJitter(), 1.32 * gainScale, 1.0, {
                lowpassHz: distLowpass(8000),
              });
            }
            this.triggerSubPunch(ctx, out, now, 98 * jitter(), 30, 0.08, 0.62 * gainScale);
            return;
          }
          if (category === 'shotgun') {
            const core = shotgunBuf || reportBuf;
            if (core) {
              this.playSampleThroughChain(ctx, out, core, now, 0.96 * tightJitter(), 1.24 * gainScale, 0.72, {
                lowpassHz: distLowpass(6800),
              });
            }
            this.triggerSubPunch(ctx, out, now, 96 * jitter(), 32, 0.07, 0.58 * gainScale);
            return;
          }

          // 7.62mm Assault Rifle (Vanguard AR-7) powered by uploaded AK-47 sample
          const core = rifleBuf || reportBuf || this.sampleBuffers['fallback'];
          if (core) {
            this.playSampleThroughChain(ctx, out, core, now, 0.98 + Math.random() * 0.06, 1.26 * gainScale, 0.48, {
              highpassHz: 48,
              peakHz: 2200,
              peakGainDb: 2.5,
              peakQ: 0.9,
              lowpassHz: distLowpass(13500),
              tailHoldFrac: 0.52,
            });
          }
          this.triggerSubPunch(ctx, out, now, 122 * jitter(), 40, 0.044, 0.28 * gainScale);
          if (dist > 0.28) this.triggerMechClick(ctx, out, now + 0.013, 3900 * jitter(), 2.3, 0.18 * gainScale, 0.02);
          return;
        }
      }
    }

    const isMagnum = weaponId === 'monarch_44';
    const isCarbine = weaponId === 'eclipse_carbine';
    const isDmr = weaponId === 'tempest_dmr';
    const isLmg = weaponId === 'titan_lm';
    const isAutoPistol = weaponId === 'hornet_auto';
    const isAutoShotgun = weaponId === 'cerberus_auto';

    // Synthesized ballistic fallback (used only before MP3 samples finish decoding)
    const punchStart =
      category === 'sniper'
        ? isDmr
          ? 122
          : 96
        : category === 'shotgun'
          ? 98
          : isMagnum
            ? 118
            : isAutoPistol
              ? 146
              : isLmg
                ? 110
                : 132;
    const punchDur =
      category === 'sniper'
        ? isDmr
          ? 0.052
          : 0.088
        : category === 'shotgun'
          ? isAutoShotgun
            ? 0.056
            : 0.075
          : isAutoPistol
            ? 0.032
            : 0.05;
    const punchLevel =
      category === 'sniper' ? 0.85 : category === 'shotgun' ? 0.82 : isMagnum || isLmg ? 0.72 : 0.58;
    this.triggerSubPunch(ctx, out, now, punchStart * jitter(), 34, punchDur, punchLevel * gainScale);

    // Compressed gunpowder muzzle blast (saturated warm noise bark)
    const blast = ctx.createBufferSource();
    blast.buffer = this.warmNoiseBuffer;
    const blastFilter = ctx.createBiquadFilter();
    blastFilter.type = 'lowpass';
    const blastTop =
      (category === 'sniper'
        ? 2400
        : category === 'shotgun'
          ? 2100
          : isCarbine
            ? 1650
            : category === 'smg'
              ? 2600
              : 2350) *
      airBrightness *
      jitter();
    const blastDur =
      category === 'sniper'
        ? isDmr
          ? 0.1
          : 0.16
        : category === 'shotgun'
          ? isAutoShotgun
            ? 0.09
            : 0.13
          : isMagnum
            ? 0.11
            : isCarbine || isAutoPistol
              ? 0.058
              : 0.084;
    blastFilter.frequency.setValueAtTime(blastTop, now);
    blastFilter.frequency.exponentialRampToValueAtTime(230, now + blastDur);

    const blastGain = ctx.createGain();
    const blastPeak =
      category === 'sniper'
        ? 0.88
        : category === 'shotgun'
          ? 0.84
          : isMagnum || isLmg
            ? 0.74
            : isCarbine
              ? 0.5
              : category === 'smg'
                ? 0.52
                : 0.66;
    blastGain.gain.setValueAtTime(0.001, now);
    blastGain.gain.linearRampToValueAtTime(blastPeak * gainScale, now + 0.0015);
    blastGain.gain.exponentialRampToValueAtTime(0.001, now + blastDur);

    if (this.blastCurve) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.blastCurve;
      blast.connect(blastFilter).connect(shaper).connect(blastGain).connect(out);
    } else {
      blast.connect(blastFilter).connect(blastGain).connect(out);
    }
    blast.start(now, randStart());
    blast.stop(now + blastDur + 0.015);

    // High-velocity supersonic crack
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.Q.value = category === 'sniper' ? 0.75 : 1.05;
    const crackFreq =
      (category === 'sniper' ? 2900 : category === 'smg' ? 3200 : isCarbine ? 2800 : 2550) *
      airBrightness *
      jitter();
    crackFilter.frequency.setValueAtTime(crackFreq, now);
    const crackDur =
      category === 'sniper' ? 0.042 : category === 'shotgun' ? 0.036 : isCarbine ? 0.02 : 0.028;
    const crackGain = ctx.createGain();
    const crackPeak =
      category === 'sniper'
        ? 0.72
        : category === 'shotgun'
          ? 0.58
          : isCarbine
            ? 0.28
            : category === 'pistol'
              ? 0.48
              : 0.54;
    crackGain.gain.setValueAtTime(crackPeak * dist * this.volume, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + crackDur);
    crack.connect(crackFilter).connect(crackGain).connect(out);
    crack.start(now, randStart());
    crack.stop(now + crackDur + 0.01);

    if (dist > 0.25) {
      this.triggerMechClick(
        ctx,
        out,
        now + 0.012,
        (category === 'sniper' ? 3400 : 4200) * jitter(),
        3.4,
        (isCarbine ? 0.16 : 0.11) * gainScale,
        0.022,
      );
    }

    // Concrete arena acoustic tail + subtle courtyard slapback reflection
    const tail = ctx.createBufferSource();
    tail.buffer = this.warmNoiseBuffer;
    const tailFilter = ctx.createBiquadFilter();
    tailFilter.type = 'lowpass';
    const tailDur =
      category === 'sniper'
        ? isDmr
          ? 0.3
          : 0.52
        : category === 'shotgun'
          ? isAutoShotgun
            ? 0.22
            : 0.38
          : isMagnum
            ? 0.32
            : isCarbine || isAutoPistol
              ? 0.14
              : 0.24;
    tailFilter.frequency.setValueAtTime((category === 'sniper' ? 1550 : 1180) * airBrightness, now);
    tailFilter.frequency.exponentialRampToValueAtTime(165, now + tailDur);

    const tailGain = ctx.createGain();
    const tailLevel =
      category === 'sniper'
        ? 0.34
        : category === 'shotgun'
          ? 0.28
          : isCarbine || category === 'smg'
            ? 0.13
            : 0.21;
    tailGain.gain.setValueAtTime(0.001, now);
    tailGain.gain.linearRampToValueAtTime(tailLevel * gainScale, now + 0.014);
    tailGain.gain.exponentialRampToValueAtTime(0.001, now + tailDur);
    tail.connect(tailFilter).connect(tailGain).connect(out);
    tail.start(now, randStart());
    tail.stop(now + tailDur + 0.02);
  }

  public playWeaponFire(weaponId: WeaponId, distanceAttenuation = 1, pan = 0): void {
    const w = WEAPONS[weaponId];
    this.playGunshot(w ? w.category : 'rifle', distanceAttenuation, pan, weaponId);
  }

  public playWeaponEquip(category?: WeaponCategory): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dest = ctx.destination;

    if (category === 'melee') {
      this.triggerMechClick(ctx, dest, now, 4800, 2.2, 0.34 * this.volume, 0.05);
      return;
    }
    if (category === 'sniper' || category === 'shotgun') {
      this.triggerMechClick(ctx, dest, now, 1850, 1.9, 0.38 * this.volume, 0.036);
      this.triggerMechClick(ctx, dest, now + 0.06, 2900, 2.1, 0.34 * this.volume, 0.026);
      return;
    }
    this.triggerMechClick(ctx, dest, now, 2600, 2.0, 0.34 * this.volume, 0.024);
    this.triggerMechClick(ctx, dest, now + 0.045, 3600, 2.2, 0.3 * this.volume, 0.02);
  }

  public playReload() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dest = this.gunBus ?? ctx.destination;

    const reloadBuf = this.sampleBuffers['reload'];
    if (reloadBuf) {
      const src = ctx.createBufferSource();
      src.buffer = reloadBuf;
      const g = ctx.createGain();
      g.gain.setValueAtTime(1.15 * this.volume, now);
      src.connect(g).connect(dest);
      src.start(now);
      src.stop(now + reloadBuf.duration);
      return;
    }

    [0, 0.22].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 520 : 780, now + offset);
      osc.frequency.exponentialRampToValueAtTime(220, now + offset + 0.04);
      g.gain.setValueAtTime(0.12 * this.volume, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.05);
      osc.connect(g).connect(dest);
      osc.start(now + offset);
      osc.stop(now + offset + 0.06);
    });
  }

  public playHitMarker(headshot: boolean, kill = false) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = headshot ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(headshot ? 1480 : 680, now);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 980 : 340, now + (headshot ? 0.09 : 0.05));
    g.gain.setValueAtTime((headshot ? 0.28 : 0.18) * this.volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (headshot ? 0.11 : 0.06));
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);

    if (kill) {
      const kOsc = ctx.createOscillator();
      const kG = ctx.createGain();
      kOsc.type = 'sine';
      kOsc.frequency.setValueAtTime(880, now + 0.04);
      kOsc.frequency.setValueAtTime(1180, now + 0.09);
      kG.gain.setValueAtTime(0.2 * this.volume, now + 0.04);
      kG.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      kOsc.connect(kG).connect(ctx.destination);
      kOsc.start(now + 0.04);
      kOsc.stop(now + 0.21);
    }
  }

  public playHitmarker(headshot: boolean, killed: boolean): void {
    this.playHitMarker(headshot, killed);
  }

  private lastSelfDeathCueAt = 0;
  private lastTeammateDeathCueAt = 0;

  public playDeathCue(isLocalPlayer: boolean): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const perfNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (isLocalPlayer) {
      if (perfNow - this.lastSelfDeathCueAt < 180) return;
      this.lastSelfDeathCueAt = perfNow;
    } else {
      if (perfNow - this.lastTeammateDeathCueAt < 180) return;
      this.lastTeammateDeathCueAt = perfNow;
    }

    const now = ctx.currentTime;

    if (isLocalPlayer) {
      // 1. Sub-bass impact drop on player elimination
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(128, now);
      subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.42);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.36 * this.volume, now + 0.012);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      subOsc.connect(subGain).connect(ctx.destination);
      subOsc.start(now);
      subOsc.stop(now + 0.47);

      // 2. Dark filtered visor-offline sweep
      const sweepOsc = ctx.createOscillator();
      const sweepFilter = ctx.createBiquadFilter();
      const sweepGain = ctx.createGain();
      sweepOsc.type = 'triangle';
      sweepOsc.frequency.setValueAtTime(360, now + 0.015);
      sweepOsc.frequency.exponentialRampToValueAtTime(92, now + 0.52);
      sweepFilter.type = 'lowpass';
      sweepFilter.Q.value = 2.2;
      sweepFilter.frequency.setValueAtTime(1150, now + 0.015);
      sweepFilter.frequency.exponentialRampToValueAtTime(190, now + 0.52);
      sweepGain.gain.setValueAtTime(0.001, now + 0.015);
      sweepGain.gain.linearRampToValueAtTime(0.22 * this.volume, now + 0.045);
      sweepGain.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
      sweepOsc.connect(sweepFilter).connect(sweepGain).connect(ctx.destination);
      sweepOsc.start(now + 0.015);
      sweepOsc.stop(now + 0.56);

      // 3. Soft tactical exhale noise tail
      if (this.warmNoiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.warmNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 1.25;
        bp.frequency.setValueAtTime(640, now);
        bp.frequency.exponentialRampToValueAtTime(160, now + 0.34);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime(0.16 * this.volume, now + 0.018);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        src.connect(bp).connect(ng).connect(ctx.destination);
        src.start(now);
        src.stop(now + 0.37);
      }
      return;
    }

    // Teammate eliminated: distinct tactical comms "ally down" squelch + descending minor drop
    if (this.noiseBuffer) {
      const squelch = ctx.createBufferSource();
      squelch.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1950, now);
      bp.Q.value = 2.6;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.055 * this.volume, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
      squelch.connect(bp).connect(sg).connect(ctx.destination);
      squelch.start(now);
      squelch.stop(now + 0.035);
    }

    const tone1 = ctx.createOscillator();
    const g1 = ctx.createGain();
    tone1.type = 'sine';
    tone1.frequency.setValueAtTime(587, now + 0.015);
    g1.gain.setValueAtTime(0.001, now + 0.015);
    g1.gain.linearRampToValueAtTime(0.11 * this.volume, now + 0.025);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.125);
    tone1.connect(g1).connect(ctx.destination);
    tone1.start(now + 0.015);
    tone1.stop(now + 0.135);

    const tone2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    tone2.type = 'sine';
    tone2.frequency.setValueAtTime(440, now + 0.11);
    tone2.frequency.exponentialRampToValueAtTime(392, now + 0.28);
    g2.gain.setValueAtTime(0.001, now + 0.11);
    g2.gain.linearRampToValueAtTime(0.125 * this.volume, now + 0.122);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    tone2.connect(g2).connect(ctx.destination);
    tone2.start(now + 0.11);
    tone2.stop(now + 0.31);
  }

  public playFootstep(sprinting: boolean, distanceFactor = 1.0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const gainScale = this.volume * Math.max(0.05, Math.min(1, distanceFactor));
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = sprinting ? 480 : 320;
    const g = ctx.createGain();
    g.gain.setValueAtTime((sprinting ? 0.09 : 0.045) * gainScale, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.08);
  }

  public playSpatialFootstep(sprinting: boolean, attenuation = 1, _pan = 0): void {
    this.playFootstep(sprinting, attenuation);
  }

  public playAbility(kind: AbilityKind = 'dash', distanceFactor = 1.0, pan = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gainScale = this.volume * Math.max(0.08, Math.min(1, distanceFactor));
    let dest: AudioNode = ctx.destination;
    if (Math.abs(pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
      panner.connect(ctx.destination);
      dest = panner;
    }

    if (kind === 'smoke' || kind === 'dash' || kind === 'blink') {
      if (this.noiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = kind === 'smoke' ? 0.9 : 1.5;
        bp.frequency.setValueAtTime(kind === 'smoke' ? 2200 : 1200, now);
        bp.frequency.exponentialRampToValueAtTime(kind === 'smoke' ? 420 : 280, now + (kind === 'smoke' ? 0.42 : 0.22));
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime((kind === 'smoke' ? 0.22 : 0.26) * gainScale, now + 0.02);
        ng.gain.exponentialRampToValueAtTime(0.001, now + (kind === 'smoke' ? 0.45 : 0.24));
        src.connect(bp).connect(ng).connect(dest);
        src.start(now);
        src.stop(now + 0.48);
      }
      if (kind === 'smoke') return;
    }

    if (kind === 'flash') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2400, now);
      osc.frequency.exponentialRampToValueAtTime(1100, now + 0.22);
      g.gain.setValueAtTime(0.2 * gainScale, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(g).connect(dest);
      osc.start(now);
      osc.stop(now + 0.25);
      return;
    }

    if (kind === 'grenade') {
      if (this.warmNoiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.warmNoiseBuffer;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(950, now);
        lp.frequency.exponentialRampToValueAtTime(90, now + 0.52);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.45 * gainScale, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
        src.connect(lp).connect(ng).connect(dest);
        src.start(now);
        src.stop(now + 0.56);
      }
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(115, now);
      sub.frequency.exponentialRampToValueAtTime(36, now + 0.36);
      sg.gain.setValueAtTime(0.32 * gainScale, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      sub.connect(sg).connect(dest);
      sub.start(now);
      sub.stop(now + 0.4);
      return;
    }

    if (kind === 'turret') {
      [560, 840].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        g.gain.setValueAtTime(0.16 * gainScale, now + idx * 0.08);
        g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.12);
        osc.connect(g).connect(dest);
        osc.start(now + idx * 0.08);
        osc.stop(now + idx * 0.08 + 0.14);
      });
      return;
    }

    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    if (kind === 'recon') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(1480, now + 0.28);
    } else if (kind === 'heal') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.35);
    } else if (kind === 'shield') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.25);
    } else if (kind === 'stim') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.28);
    } else if (kind === 'orbital') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(65, now + 0.48);
    } else if (kind === 'blink') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(860, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.18);
    } else if (kind === 'dash') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(920, now + 0.16);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.exponentialRampToValueAtTime(120, now + 0.3);
    }

    g.gain.setValueAtTime(0.22 * gainScale, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(g).connect(dest);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  public playSpatialAbility(effectType: AbilityEffectType, attenuation = 1, pan = 0): void {
    this.playAbility(mapEffectTypeToAbilityKind(effectType), attenuation, pan);
  }

  public playBombBeep(urgent = false) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(urgent ? 1280 : 960, now);
    g.gain.setValueAtTime(0.14 * this.volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playBombExplosion() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600, now);
    filter.frequency.exponentialRampToValueAtTime(60, now + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.65 * this.volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(now);
    src.stop(now + 1.0);
  }

  public playUiClick() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.035);
    g.gain.setValueAtTime(0.08 * this.volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  public playRoundStinger(win: boolean) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = win ? [440, 554, 659] : [330, 293, 246];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      g.gain.setValueAtTime(0.16 * this.volume, now + i * 0.11);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.25);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.28);
    });
  }

  public playRoundCue(kind: 'start' | 'plant' | 'win' | 'loss'): void {
    if (kind === 'plant') {
      this.playBombBeep(true);
    } else if (kind === 'loss') {
      this.playRoundStinger(false);
    } else {
      this.playRoundStinger(true);
    }
  }

  public playMvpFanfare(isSelf = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const chord = isSelf ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25, 880];
      chord.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = i === chord.length - 1 ? 'sine' : 'triangle';
        const startAt = now + i * 0.085;
        osc.frequency.setValueAtTime(freq, startAt);
        g.gain.setValueAtTime(0.001, startAt);
        g.gain.linearRampToValueAtTime((i === chord.length - 1 ? 0.14 : 0.11) * this.volume, startAt + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, startAt + 0.65);
        osc.connect(g).connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.7);
      });
    } catch {
      // Ignore audio scheduling errors
    }
  }

  public playNotificationChime(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const tones = [587.33, 880];
      tones.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const startAt = now + i * 0.095;
        osc.frequency.setValueAtTime(freq, startAt);
        g.gain.setValueAtTime(0.001, startAt);
        g.gain.linearRampToValueAtTime(0.14 * this.volume, startAt + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, startAt + 0.28);
        osc.connect(g).connect(ctx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.32);
      });
    } catch {
      // Ignore audio scheduling errors
    }
  }

  public startMenuAmbience(): void {
    if (typeof window === 'undefined') return;
    this.prefetchRawAudio();
    this.activeMusicMode = 'menu';
    this.stopCombatMusic(true);
    const musicLevel = this.getEffectiveMusicLevel();
    if (!this.bgMusicEl) {
      this.bgMusicEl = new Audio(MENU_MUSIC_URL);
      this.bgMusicEl.loop = true;
      this.bgMusicEl.preload = 'auto';
    }
    this.bgMusicEl.volume = Math.min(1, musicLevel * 0.65);
    this.bgMusicEl.muted = this.muted;
    if (musicLevel > 0.005) {
      this.bgMusicEl.play().catch(() => {});
    }
  }

  public stopMenuAmbience(preserveMode = false): void {
    if (!preserveMode && this.activeMusicMode === 'menu') {
      this.activeMusicMode = 'none';
    }
    if (this.bgMusicEl) {
      this.bgMusicEl.pause();
      this.bgMusicEl.currentTime = 0;
    }
  }

  public startCombatMusic(): void {
    if (typeof window === 'undefined') return;
    this.activeMusicMode = 'combat';
    this.stopMenuAmbience(true);

    const musicLevel = this.getEffectiveMusicLevel();
    if (!this.combatMusicEl) {
      this.combatMusicEl = new Audio(COMBAT_MUSIC_URL);
      this.combatMusicEl.loop = true;
      this.combatMusicEl.preload = 'auto';
    }

    const ctx = this.createOrResumeAudioContext();
    if (ctx) {
      if (Object.keys(this.sampleBuffers).length === 0 && !this.samplesLoading) {
        void this.loadGunshotSample(ctx);
      }
      this.ensureCombatMusicGraph(ctx);
      if (this.combatMusicGain) {
        const now = ctx.currentTime;
        this.combatMusicGain.gain.cancelScheduledValues(now);
        this.combatMusicGain.gain.setValueAtTime(0.0001, now);
        this.combatMusicGain.gain.linearRampToValueAtTime(this.getTargetCombatMusicGain(), now + 1.4);
      }
    } else {
      this.combatMusicEl.volume = Math.min(COMBAT_MUSIC_MAX_GAIN, this.getTargetCombatMusicGain());
    }

    this.combatMusicEl.muted = this.muted;
    this.combatMusicEl.currentTime = 0;
    if (musicLevel > 0.005) {
      this.combatMusicEl.play().catch(() => {});
    }
  }

  public stopCombatMusic(preserveMode = false): void {
    if (!preserveMode && this.activeMusicMode === 'combat') {
      this.activeMusicMode = 'none';
    }
    if (this.combatMusicEl) {
      this.combatMusicEl.pause();
      this.combatMusicEl.currentTime = 0;
    }
  }

  public speakLine(text: string): void {
    if (this.muted || this.voiceVolume <= 0.05) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.volume = Math.min(1, this.voiceVolume);
      utter.rate = 1.04;
      utter.pitch = 0.96;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore
    }
  }
}

export const soundEngine = new SoundEngine();

import type { PlayerNetState, TeamId } from '../../../shared/types/game.ts';
import { multiplayerClient, type RtcSignalPayload } from '../networking/MultiplayerClient.ts';

interface PeerEntry {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

export class VoiceChatManager {
  private localStream: MediaStream | null = null;
  private peers = new Map<string, PeerEntry>();
  private mutedPlayerIds = new Set<string>();
  private micEnabled = false;
  private pttActive = false;
  private openMic = false;
  private voiceVolume = 1;
  private myId = '';
  private myTeam: TeamId = 'NONE';
  private onStatusChange?: (status: { enabled: boolean; speaking: boolean; error?: string }) => void;

  setListener(cb: (status: { enabled: boolean; speaking: boolean; error?: string }) => void): void {
    this.onStatusChange = cb;
  }

  setVolume(vol: number): void {
    this.voiceVolume = Math.max(0, Math.min(1, vol));
    for (const entry of this.peers.values()) {
      entry.audioEl.volume = this.voiceVolume;
    }
  }

  isPlayerMuted(playerId: string): boolean {
    return this.mutedPlayerIds.has(playerId);
  }

  toggleMutePlayer(playerId: string): boolean {
    const nowMuted = !this.mutedPlayerIds.has(playerId);
    if (nowMuted) this.mutedPlayerIds.add(playerId);
    else this.mutedPlayerIds.delete(playerId);
    const peer = this.peers.get(playerId);
    if (peer) peer.audioEl.muted = nowMuted;
    return nowMuted;
  }

  async enableMicrophone(): Promise<boolean> {
    if (this.localStream) {
      this.micEnabled = true;
      this.updateTrackEnabled();
      return true;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this.onStatusChange?.({ enabled: false, speaking: false, error: 'Microphone unavailable in this browser' });
      return false;
    }
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      this.micEnabled = true;
      for (const peer of this.peers.values()) {
        for (const track of this.localStream.getTracks()) {
          peer.pc.addTrack(track, this.localStream);
        }
      }
      this.updateTrackEnabled();
      return true;
    } catch {
      this.micEnabled = false;
      this.onStatusChange?.({ enabled: false, speaking: false, error: 'Microphone permission denied' });
      return false;
    }
  }

  setOpenMic(open: boolean): void {
    this.openMic = open;
    if (open && !this.micEnabled) {
      void this.enableMicrophone();
    } else {
      this.updateTrackEnabled();
    }
  }

  setPttActive(active: boolean): void {
    this.pttActive = active;
    if (active && !this.micEnabled) {
      void this.enableMicrophone().then((ok) => {
        if (ok) this.updateTrackEnabled();
      });
      return;
    }
    this.updateTrackEnabled();
  }

  private updateTrackEnabled(): void {
    const speaking = this.micEnabled && (this.openMic || this.pttActive);
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = speaking;
      }
    }
    multiplayerClient.sendVoiceState(speaking);
    this.onStatusChange?.({ enabled: this.micEnabled, speaking });
  }

  syncTeamPeers(myId: string, myTeam: TeamId, players: PlayerNetState[]): void {
    this.myId = myId;
    this.myTeam = myTeam;

    if (!myId || myTeam === 'NONE') {
      this.closeAllPeers();
      return;
    }

    const teammateIds = new Set(
      players.filter((p) => p.id !== myId && p.team === myTeam).map((p) => p.id)
    );

    for (const [pid] of this.peers.entries()) {
      if (!teammateIds.has(pid)) {
        this.closePeer(pid);
      }
    }

    // Deterministic initiator: lexicographically smaller ID initiates offer when mic is ready
    if (!this.micEnabled) return;
    for (const pid of teammateIds) {
      if (!this.peers.has(pid) && myId < pid) {
        void this.createOfferForPeer(pid);
      }
    }
  }

  private createPeerConnection(targetId: string): PeerEntry {
    const existing = this.peers.get(targetId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.volume = this.voiceVolume;
    audioEl.muted = this.mutedPlayerIds.has(targetId);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        multiplayerClient.sendRtcSignal(targetId, 'ice', e.candidate);
      }
    };

    pc.ontrack = (e) => {
      if (e.streams[0]) {
        audioEl.srcObject = e.streams[0];
        void audioEl.play().catch(() => {});
      }
    };

    const entry = { pc, audioEl };
    this.peers.set(targetId, entry);
    return entry;
  }

  private async createOfferForPeer(targetId: string): Promise<void> {
    try {
      const { pc } = this.createPeerConnection(targetId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      multiplayerClient.sendRtcSignal(targetId, 'offer', offer);
    } catch {
      this.closePeer(targetId);
    }
  }

  async handleSignal(sig: RtcSignalPayload): Promise<void> {
    if (!this.myId || this.myTeam === 'NONE') return;
    try {
      const { pc } = this.createPeerConnection(sig.fromPlayerId);
      if (sig.signalType === 'offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(sig.data as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        multiplayerClient.sendRtcSignal(sig.fromPlayerId, 'answer', answer);
      } else if (sig.signalType === 'answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(sig.data as RTCSessionDescriptionInit));
      } else if (sig.signalType === 'ice' && sig.data) {
        await pc.addIceCandidate(new RTCIceCandidate(sig.data as RTCIceCandidateInit));
      }
    } catch {
      // Ignore stale ICE / SDP mismatch
    }
  }

  private closePeer(id: string): void {
    const entry = this.peers.get(id);
    if (!entry) return;
    entry.pc.close();
    entry.audioEl.srcObject = null;
    this.peers.delete(id);
  }

  private closeAllPeers(): void {
    for (const id of [...this.peers.keys()]) {
      this.closePeer(id);
    }
  }

  dispose(): void {
    this.closeAllPeers();
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) t.stop();
      this.localStream = null;
    }
    this.micEnabled = false;
    this.pttActive = false;
    this.openMic = false;
  }
}

export const voiceChatManager = new VoiceChatManager();

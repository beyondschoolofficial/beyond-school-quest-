import { Howl, Howler } from 'howler';

export type SfxName =
  | 'click'
  | 'correct'
  | 'combo'
  | 'wrong'
  | 'tick'
  | 'victory'
  | 'badge'
  | 'whoosh';

const SFX_PATHS: Record<SfxName, string> = {
  click: 'assets/audio/sfx_click.wav',
  correct: 'assets/audio/sfx_correct.wav',
  combo: 'assets/audio/sfx_combo.wav',
  wrong: 'assets/audio/sfx_wrong.wav',
  tick: 'assets/audio/sfx_tick.wav',
  victory: 'assets/audio/sfx_victory.wav',
  badge: 'assets/audio/sfx_badge.wav',
  whoosh: 'assets/audio/sfx_whoosh.wav',
};

export class AudioManager {
  private bgm: Howl | null = null;
  private sfx: Partial<Record<SfxName, Howl>> = {};
  private muted = false;
  private unlocked = false;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
    Howler.mute(initialMuted);
  }

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;

    this.bgm = new Howl({
      src: ['assets/audio/bgm_adventure.mp3'],
      loop: true,
      volume: 0.24,
      html5: false,
    });

    for (const [key, path] of Object.entries(SFX_PATHS) as [SfxName, string][]) {
      this.sfx[key] = new Howl({
        src: [path],
        volume: key === 'tick' ? 0.35 : key === 'click' ? 0.45 : 0.65,
      });
    }

    if (!this.muted) {
      this.bgm.play();
    }
  }

  play(name: SfxName): void {
    if (!this.unlocked) {
      this.unlock();
    }
    if (this.muted) return;
    this.sfx[name]?.play();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    Howler.mute(muted);
    if (!muted && this.unlocked && this.bgm && !this.bgm.playing()) {
      this.bgm.play();
    }
  }

  toggleMute(): boolean {
    if (!this.unlocked) this.unlock();
    this.setMuted(!this.muted);
    return this.muted;
  }
}

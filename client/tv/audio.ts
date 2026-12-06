// Sound on the TV (DESIGN.md 9): effects, announcer and music, each with its own volume
// (assets/audio.json). Phones stay silent.
//
// Browsers only allow sound after the user has interacted with the page (9.3): the OK press on the
// start screen calls unlock(). Until then everything is loaded but silent.
// Missing or broken files are skipped silently (8.2).

import { ASSETS } from '../common/assets.js';

export interface Volumes {
  sfx: number;
  announcer: number;
  music: number;
}

const DEFAULT_VOLUMES: Volumes = { sfx: 0.7, announcer: 1, music: 0.35 };
/** Effects: the same sound starts at most once per this many ms (4 players spawning at once). */
const SAME_SOUND_MS = 40;
const MUSIC_FADE_S = 0.6;

export class Audio {
  private readonly ctx: AudioContext | null;
  private readonly gains = new Map<keyof Volumes, GainNode>();
  private readonly sfx = new Map<string, AudioBuffer>();
  private readonly announcer = new Map<string, AudioBuffer>();
  private readonly lastPlayed = new Map<string, number>();
  private musicFiles: Record<string, string> = {};
  private readonly tracks = new Map<string, { el: HTMLAudioElement; gain: GainNode }>();
  private currentTrack: string | null = null;
  /** Music setting (3.7): when off, the track that should play is remembered but stays silent. */
  private musicOn = true;
  private wantedTrack: string | null = null;
  private announcerVoice: AudioBufferSourceNode | null = null;

  constructor() {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
    } catch {
      // No Web Audio: the game runs silent.
    }
    this.ctx = ctx;
    if (ctx) {
      for (const bus of ['sfx', 'announcer', 'music'] as const) {
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        this.gains.set(bus, gain);
      }
    }
  }

  /** True once the browser lets sound play (or there is no Web Audio to unlock). */
  get unlocked(): boolean {
    return !this.ctx || this.ctx.state === 'running';
  }

  /** The OK press (9.3): from now on, sound plays. Only works inside a user gesture; safe to call again. */
  unlock(): void {
    void this.ctx?.resume().catch(() => {});
    const track = this.currentTrack && this.tracks.get(this.currentTrack);
    if (track) void track.el.play().catch(() => {});
  }

  /** Loads the volumes, the effects and the announcer lines. Never fails: what can't load stays silent. */
  async load(): Promise<void> {
    const [volumes, sfxFiles, music] = await Promise.all([
      getJson<Partial<Volumes>>(`${ASSETS}audio.json`),
      getJson<Record<string, string>>(`${ASSETS}sfx/sfx.json`),
      getJson<Record<string, string>>(`${ASSETS}music/music.json`),
    ]);
    this.setVolumes({ ...DEFAULT_VOLUMES, ...volumes });
    this.musicFiles = music ?? {};
    // A track asked for before the list was loaded starts now.
    const wanted = this.wantedTrack;
    this.wantedTrack = this.currentTrack = null;
    if (wanted) this.music(wanted);
    await Promise.all([
      ...Object.entries(sfxFiles ?? {}).map(([name, file]) => this.decode(`${ASSETS}sfx/${file}`, this.sfx, name)),
      this.loadAnnouncer(),
    ]);
  }

  /** The announcer lines listed in assets/announcer/announcer.json (8.2). Events without a sound stay silent. */
  private async loadAnnouncer(): Promise<void> {
    const files = await getJson<Record<string, string>>(`${ASSETS}announcer/announcer.json`);
    await Promise.all(Object.entries(files ?? {}).map(([name, file]) => this.decode(`${ASSETS}announcer/${file}`, this.announcer, name)));
  }

  setVolumes(v: Volumes): void {
    for (const [bus, gain] of this.gains) gain.gain.value = clamp01(v[bus]);
  }

  /** Plays a sound effect by its name in sfx.json. */
  play(name: string): void {
    const buffer = this.sfx.get(name);
    if (!buffer || !this.ctx || this.ctx.state !== 'running') return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(name) ?? -Infinity) < SAME_SOUND_MS) return;
    this.lastPlayed.set(name, now);
    this.start(buffer, 'sfx');
  }

  /**
   * Plays an announcer line, cutting off the one before (only one at a time, 8.1).
   * Returns its length in seconds, or null if there is no sound for it. With play false (the
   * announcer is switched off) it only tells the length.
   */
  announce(event: string, play = true): number | null {
    const buffer = this.announcer.get(event);
    if (!buffer) return null;
    if (!play || !this.ctx || this.ctx.state !== 'running') return buffer.duration;
    try {
      this.announcerVoice?.stop();
    } catch {
      // already finished
    }
    this.announcerVoice = this.start(buffer, 'announcer');
    return buffer.duration;
  }

  /** Music on or off (3.7). Switching it back on starts the track that should be playing. */
  setMusicOn(on: boolean): void {
    if (on === this.musicOn) return;
    this.musicOn = on;
    const wanted = this.wantedTrack;
    if (on) this.music(wanted);
    else {
      this.fadeOutMusic(MUSIC_FADE_S);
      this.wantedTrack = wanted;
    }
  }

  /** Switches to a looping music track by its name in music.json (null: no music). */
  music(name: string | null): void {
    this.wantedTrack = name;
    if (!this.musicOn) return;
    if (name === this.currentTrack) return;
    if (this.currentTrack) this.fadeTrack(this.currentTrack, MUSIC_FADE_S);
    this.currentTrack = name;
    if (!name || !this.ctx) return;
    const track = this.track(name);
    if (!track) return;
    track.gain.gain.cancelScheduledValues(this.ctx.currentTime);
    track.gain.gain.value = 1;
    track.el.currentTime = 0;
    void track.el.play().catch(() => {}); // blocked until the OK press; unlock() starts it then
  }

  /** Fades the music out (at the end of a round, under the whistle and the fanfare, 9.2). */
  fadeOutMusic(seconds = 1.5): void {
    if (this.currentTrack) this.fadeTrack(this.currentTrack, seconds);
    this.currentTrack = null;
    this.wantedTrack = null;
  }

  private track(name: string): { el: HTMLAudioElement; gain: GainNode } | null {
    const existing = this.tracks.get(name);
    if (existing) return existing;
    const file = this.musicFiles[name];
    const bus = this.gains.get('music');
    if (!file || !this.ctx || !bus) return null;
    const el = new window.Audio(`${ASSETS}music/${file}`);
    el.loop = true;
    el.preload = 'auto';
    el.addEventListener('error', () => this.tracks.delete(name));
    const gain = this.ctx.createGain();
    this.ctx.createMediaElementSource(el).connect(gain);
    gain.connect(bus);
    const track = { el, gain };
    this.tracks.set(name, track);
    return track;
  }

  private fadeTrack(name: string, seconds: number): void {
    const track = this.tracks.get(name);
    if (!track || !this.ctx) return;
    const t = this.ctx.currentTime;
    track.gain.gain.cancelScheduledValues(t);
    track.gain.gain.setValueAtTime(track.gain.gain.value, t);
    track.gain.gain.linearRampToValueAtTime(0, t + seconds);
    setTimeout(() => {
      if (this.currentTrack !== name) track.el.pause();
    }, seconds * 1000 + 50);
  }

  private start(buffer: AudioBuffer, bus: keyof Volumes): AudioBufferSourceNode | null {
    const out = this.gains.get(bus);
    if (!this.ctx || !out) return null;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(out);
    source.start();
    return source;
  }

  private async decode(url: string, into: Map<string, AudioBuffer>, name: string): Promise<void> {
    if (!this.ctx) return;
    try {
      const res = await fetch(encodeURI(url));
      if (!res.ok) return;
      into.set(name, await this.ctx.decodeAudioData(await res.arrayBuffer()));
    } catch {
      // Missing or broken: skipped silently (8.2).
    }
  }
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

function clamp01(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.noiseBuffer = null;
    this.buffers = new Map();
    this.audioErrors = new Map();
    this.loadingStarted = false;
    this.loadingPromise = null;
    this.muted = false;
    this.musicEnabled = true;
    this.lobbyMusic = new Audio(this.assetUrl('assets/sfx/lobby_music.ogg'));
    this.lobbyMusic.loop = true;
    this.lobbyMusic.volume = 0.42;
    this.lobbyMusic.preload = 'auto';
    this.captureLaugh = new Audio(this.assetUrl('assets/capture_laugh.mp3'));
    this.captureLaugh.preload = 'auto';

    // Mobile browsers require audio to be unlocked by a real user gesture.
    this._unlockOnGesture = () => {
      this.unlock();
    };
    window.addEventListener('pointerdown', this._unlockOnGesture, { passive: true });
    window.addEventListener('keydown', this._unlockOnGesture);
  }

  assetUrl(path) {
    // Resolve from this module so the game also works when hosted in a subdirectory.
    return new URL(`../${path.replace(/^\/+/, '')}`, import.meta.url).href;
  }

  ensureCtx() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) {
        this.audioErrors.set('AudioContext', 'Web Audio API is not supported by this browser.');
        return null;
      }
      try {
        this.ctx = new AC();
      } catch (error) {
        this.audioErrors.set('AudioContext', error?.message || String(error));
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch((error) => {
        this.audioErrors.set('resume', error?.message || String(error));
      });
    }

    if (this.ctx && !this.noiseBuffer) {
      const len = Math.floor(this.ctx.sampleRate * 0.5);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }

    if (this.ctx && !this.loadingStarted) this.preload();
    return this.ctx;
  }

  async unlock() {
    if (this.muted) return false;
    const ctx = this.ensureCtx();
    if (!ctx) return false;
    try {
      // Invoke resume directly from the pointer/key gesture handler.
      if (ctx.state !== 'running') await ctx.resume();
      if (ctx.state === 'running') {
        window.removeEventListener('pointerdown', this._unlockOnGesture);
        window.removeEventListener('keydown', this._unlockOnGesture);
        this.preload();
        return true;
      }
    } catch (error) {
      this.audioErrors.set('resume', error?.message || String(error));
    }
    return false;
  }

  preload() {
    if (this.loadingPromise) return this.loadingPromise;
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve([]);

    const sfxList = {
      capture: 'assets/capture_laugh.mp3',
      funny1: 'assets/sfx/funny_1.ogg',
      funny2: 'assets/sfx/funny_2.ogg',
      funny3: 'assets/sfx/funny_3.wav',
      funny4: 'assets/sfx/funny_4.wav',
      funny5: 'assets/sfx/funny_5.wav',
      funny6: 'assets/sfx/funny_6.wav',
      funny7: 'assets/sfx/funny_7.wav',
      funny8: 'assets/sfx/funny_8.wav',
      funny9: 'assets/sfx/funny_9.wav',
      funny10: 'assets/sfx/funny_10.wav',
      diceShake: 'assets/sfx/dice_shake_1.ogg',
      diceThrow1: 'assets/sfx/dice_throw_1.ogg',
      diceThrow2: 'assets/sfx/dice_throw_2.ogg',
      chipsCollide: 'assets/sfx/chips_collide_1.ogg',
      woodHop1: 'assets/sfx/wood_hop_1.ogg',
      woodHop2: 'assets/sfx/wood_hop_2.ogg',
      uiClick: 'assets/sfx/ui_click.ogg',
      chime: 'assets/sfx/chime.ogg',
      powerGlass: 'assets/sfx/power_glass.ogg',
      frog: 'assets/sfx/critters/frog.ogg',
      cricket: 'assets/sfx/critters/cricket.ogg'
    };

    this.loadingStarted = true;
    this.loadingPromise = Promise.allSettled(
      Object.entries(sfxList).map(async ([key, path]) => {
        const response = await fetch(this.assetUrl(path), { cache: 'force-cache' });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${path}`);
        const encoded = await response.arrayBuffer();
        const decoded = await ctx.decodeAudioData(encoded.slice(0));
        this.buffers.set(key, decoded);
        this.audioErrors.delete(key);
        return key;
      })
    ).then((results) => {
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          const key = Object.keys(sfxList)[index];
          this.audioErrors.set(key, result.reason?.message || String(result.reason));
        }
      });
      return results;
    }).catch((error) => {
      this.audioErrors.set('preload', error?.message || String(error));
      return [];
    });

    return this.loadingPromise;
  }

  playBuffer(key, volume = 1.0, rate = 1.0, delay = 0) {
    if (this.muted) return false;
    const ctx = this.ensureCtx();
    if (!ctx) return false;
    const buf = this.buffers.get(key);
    if (!buf) return false;

    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const gain = ctx.createGain();
      const startAt = ctx.currentTime + Math.max(0, delay);
      gain.gain.setValueAtTime(Math.max(0, volume), startAt);
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(startAt);
      return true;
    } catch (error) {
      this.audioErrors.set(`play:${key}`, error?.message || String(error));
      return false;
    }
  }

  playCowrieHit(intensity = 1.0, delay = 0) {
    const key = Math.random() < 0.5 ? 'diceThrow1' : 'diceThrow2';
    const rate = 0.92 + Math.random() * 0.22;
    if (this.playBuffer(key, Math.min(1, 0.55 * intensity), rate, delay)) {
      this.playBuffer('chipsCollide', Math.min(0.6, 0.35 * intensity), 1.15, delay + 0.01);
      return;
    }
    // Procedural fallback
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2200, t);
    osc.frequency.exponentialRampToValueAtTime(1600, t + 0.05);
    gain.gain.setValueAtTime(0.14 * intensity, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  playThrowShake() {
    if (this.playBuffer('diceShake', 0.85, 1.05)) return;
    for (let i = 0; i < 3; i++) {
      this.playCowrieHit(0.45, i * 0.055);
    }
  }

  playHop() {
    const key = Math.random() < 0.5 ? 'woodHop1' : 'woodHop2';
    if (this.playBuffer(key, 0.78, 0.95 + Math.random() * 0.14)) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(135, t + 0.065);
    gain.gain.setValueAtTime(0.2, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.08);
  }

  playCapture(isInner = false) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    let pick = 'capture';
    if (!isInner) {
      const outerPool = [
        'funny1', 'funny2', 'funny3', 'funny4', 'funny5',
        'funny6', 'funny7', 'funny8', 'funny9', 'funny10'
      ].filter((k) => this.buffers.has(k));
      if (outerPool.length > 0) {
        pick = outerPool[Math.floor(Math.random() * outerPool.length)];
      }
    }

    if (!this.playBuffer(pick, pick === 'capture' ? 1.4 : 1.05, 1.0) && this.captureLaugh) {
      try {
        this.captureLaugh.currentTime = 0;
        this.captureLaugh.play().catch(() => {});
      } catch (_) {}
    }
    if (!ctx) return;
    const t = ctx.currentTime;
    const drum = ctx.createOscillator();
    const dGain = ctx.createGain();
    drum.type = 'sine';
    drum.frequency.setValueAtTime(155, t);
    drum.frequency.exponentialRampToValueAtTime(46, t + 0.24);
    dGain.gain.setValueAtTime(0.42, t);
    dGain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    drum.connect(dGain);
    dGain.connect(ctx.destination);
    drum.start(t);
    drum.stop(t + 0.3);
  }

  playIstoChime(isEight = false) {
    if (this.playBuffer('chime', 0.85, isEight ? 1.12 : 1.0)) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const notes = isEight ? [880, 1108.73, 1318.5, 1760] : [783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const t = ctx.currentTime + idx * 0.07;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.46);
    });
  }

  playPower(type) {
    if (this.playBuffer('powerGlass', 0.78, type === 'boost' ? 1.25 : 0.95)) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const freqs = type === 'shield' ? [523.25, 659.25, 783.99] : [440, 587.33, 880, 1174.66];
    freqs.forEach((f, i) => {
      const t = ctx.currentTime + i * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  playClick() {
    if (this.playBuffer('uiClick', 0.65, 1.0)) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(300, t + 0.025);
    g.gain.setValueAtTime(0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.035);
  }

  playFuseHiss(duration = 1.8) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (Math.random() < 0.12 ? 1.0 : 0.45);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3400, t);
    bp.frequency.linearRampToValueAtTime(6200, t + duration);
    bp.Q.setValueAtTime(1.6, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, t);
    g.gain.linearRampToValueAtTime(0.28, t + duration - 0.1);
    g.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(bp);
    bp.connect(g);
    g.connect(ctx.destination);
    src.start(t);
    src.stop(t + duration);
  }

  playBombBlast() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;

    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130, t);
    sub.frequency.exponentialRampToValueAtTime(26, t + 0.65);
    sGain.gain.setValueAtTime(0.65, t);
    sGain.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    sub.connect(sGain);
    sGain.connect(ctx.destination);
    sub.start(t);
    sub.stop(t + 0.75);

    const len = Math.floor(ctx.sampleRate * 0.9);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 0.85);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.55, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.88);
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(ctx.destination);
    src.start(t);
    src.stop(t + 0.9);
  }

  playWin() {
    this.playBuffer('chime', 0.95, 1.0);
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((freq, idx) => {
      const t = ctx.currentTime + idx * 0.1;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.56);
    });
  }

  // Real CC0 Lobby Menu Music (only for the Landing / Setup Page)
  startMusic() {
    if (this.muted || !this.musicEnabled || !this.lobbyMusic) return;
    this.lobbyMusic.play().catch(() => {});
  }

  stopMusic() {
    if (this.lobbyMusic) {
      this.lobbyMusic.pause();
    }
  }

  toggleMusic() {
    this.musicEnabled = !this.musicEnabled;
    if (this.musicEnabled && !this.muted) {
      this.startMusic();
    } else {
      this.stopMusic();
    }
    return this.musicEnabled;
  }

  playCritterSound(kind) {
    if (this.muted) return;
    if (kind === 'frog') {
      if (this.playBuffer('frog', 0.72, 1.0)) return;
    } else if (kind === 'cricket') {
      if (this.playBuffer('cricket', 0.65, 1.05)) return;
    }
    // Realistic Bee Buzz / Wing Flutter via WebAudio
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = kind === 'buzz' ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'buzz' ? 165 : 290, t);
    osc.frequency.linearRampToValueAtTime(kind === 'buzz' ? 210 : 180, t + 0.35);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.08, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.45);
  }

  playShoo() {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(980, t + 0.14);
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.17);
  }
}

export const sound = new SoundEngine();

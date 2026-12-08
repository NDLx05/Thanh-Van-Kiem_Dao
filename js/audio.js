(function (TK) {
  'use strict';

  function AudioEngine() {
    this.ctx = null;
    this.master = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.noiseBuffer = null;

    this.muted = false;
    this.bgmMuted = false;
    this.unlocked = false;

    this.flyOsc = null;
    this.flyGain = null;
    this.flyActive = false;

    this.currentBiome = 'town';
    this.inBossFight = false;
    this.bgmStep = 0;
    this.bgmTimer = 0;
    this._autoBound = false;
  }

  AudioEngine.prototype.unlock = function () {
    try {
      if (!this.ctx) {
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();

        var comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 6;

        this.master = this.ctx.createGain();
        this.master.gain.value = 0.72;

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = this.muted ? 0 : 0.68;

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = (this.muted || this.bgmMuted) ? 0 : 0.14;

        this.sfxGain.connect(this.master);
        this.bgmGain.connect(this.master);
        this.master.connect(comp);
        comp.connect(this.ctx.destination);

        // Shared noise buffer for crisp slashes/impacts
        var len = Math.floor(this.ctx.sampleRate * 0.55);
        var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        var data = buf.getChannelData(0);
        for (var i = 0; i < len; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buf;

        // Single controlled oscillator for Ngự Kiếm flight hum
        this.flyOsc = this.ctx.createOscillator();
        var flyFilter = this.ctx.createBiquadFilter();
        this.flyGain = this.ctx.createGain();
        this.flyOsc.type = 'triangle';
        this.flyOsc.frequency.value = 180;
        flyFilter.type = 'lowpass';
        flyFilter.frequency.value = 480;
        this.flyGain.gain.value = 0;
        this.flyOsc.connect(flyFilter);
        flyFilter.connect(this.flyGain);
        this.flyGain.connect(this.sfxGain);
        this.flyOsc.start();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(function () {});
      }
      this.unlocked = true;
    } catch (e) {
      // Safe no-op if audio blocked
    }
  };

  AudioEngine.prototype.bindAutoUnlock = function () {
    if (this._autoBound) return;
    this._autoBound = true;
    var self = this;
    var wake = function () {
      self.unlock();
    };
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('touchstart', wake, { passive: true });
    window.addEventListener('keydown', wake, { passive: true });
    document.addEventListener('visibilitychange', function () {
      if (!self.ctx) return;
      if (document.hidden) {
        self.setFlyingHum(false, false);
      } else if (self.ctx.state === 'suspended') {
        self.ctx.resume().catch(function () {});
      }
    });
  };

  AudioEngine.prototype.isMuted = function () { return this.muted; };
  AudioEngine.prototype.isBgmMuted = function () { return this.bgmMuted; };

  AudioEngine.prototype._syncGains = function () {
    if (!this.ctx) return;
    var now = this.ctx.currentTime;
    if (this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : 0.68, now, 0.02);
    }
    if (this.bgmGain) {
      this.bgmGain.gain.setTargetAtTime((this.muted || this.bgmMuted) ? 0 : 0.14, now, 0.04);
    }
  };

  AudioEngine.prototype.setMuted = function (val) {
    this.muted = !!val;
    this._syncGains();
    return this.muted;
  };

  AudioEngine.prototype.toggleMute = function () {
    return this.setMuted(!this.muted);
  };

  AudioEngine.prototype.setBgmMuted = function (val) {
    this.bgmMuted = !!val;
    this._syncGains();
    return this.bgmMuted;
  };

  AudioEngine.prototype.toggleBgm = function () {
    return this.setBgmMuted(!this.bgmMuted);
  };

  AudioEngine.prototype.setBiome = function (biomeId, inBossFight) {
    this.currentBiome = biomeId || 'town';
    this.inBossFight = !!inBossFight;
  };

  // Gentle pentatonic Xianxia ambience (zero busy blocking)
  var PENTATONIC_SCALES = {
    town:   [261.6, 293.7, 329.6, 392.0, 440.0, 523.3],
    bamboo: [293.7, 329.6, 392.0, 440.0, 523.3, 587.3],
    ice:    [329.6, 392.0, 440.0, 493.9, 587.3, 659.3],
    fire:   [220.0, 261.6, 293.7, 329.6, 392.0, 440.0],
    demon:  [196.0, 220.0, 261.6, 293.7, 329.6, 392.0]
  };
  var MELODY_PATTERN = [0, 2, 4, 3, 5, 2, 1, 3];

  AudioEngine.prototype.updateBgm = function (dt, isPlaying) {
    if (!this.ctx || !isPlaying || this.muted || this.bgmMuted || this.ctx.state !== 'running') return;
    this.bgmTimer -= dt;
    if (this.bgmTimer > 0) return;

    var interval = this.inBossFight ? 0.34 : 0.62;
    this.bgmTimer = interval;

    var scale = PENTATONIC_SCALES[this.currentBiome] || PENTATONIC_SCALES.town;
    var noteIdx = MELODY_PATTERN[this.bgmStep % MELODY_PATTERN.length];
    var freq = scale[noteIdx];
    this.bgmStep++;

    var t0 = this.ctx.currentTime;
    var osc = this.ctx.createOscillator();
    var g = this.ctx.createGain();
    osc.type = this.inBossFight ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.28, t0 + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + interval * 0.92);
    osc.connect(g);
    g.connect(this.bgmGain);
    osc.start(t0);
    osc.stop(t0 + interval);
  };

  AudioEngine.prototype.setFlyingHum = function (active, isTransformed) {
    if (!this.ctx || !this.flyGain || !this.flyOsc) return;
    if (active === this.flyActive && !active) return;
    this.flyActive = !!active;
    var now = this.ctx.currentTime;
    if (active && !this.muted) {
      this.flyOsc.frequency.setTargetAtTime(isTransformed ? 248 : 184, now, 0.05);
      this.flyGain.gain.setTargetAtTime(0.11, now, 0.05);
    } else {
      this.flyGain.gain.setTargetAtTime(0, now, 0.06);
    }
  };

  AudioEngine.prototype._tone = function (type, f0, f1, dur, vol, delay) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    var t0 = this.ctx.currentTime + (delay || 0);
    var osc = this.ctx.createOscillator();
    var g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, f1), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  };

  AudioEngine.prototype._noise = function (freq, q, dur, vol, delay) {
    if (!this.ctx || !this.noiseBuffer || this.muted || this.ctx.state !== 'running') return;
    var t0 = this.ctx.currentTime + (delay || 0);
    var src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    var filt = this.ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(freq, t0);
    filt.Q.value = q;
    var g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxGain);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  };

  AudioEngine.prototype.slash = function (step) {
    var base = step === 3 ? 620 : step === 2 ? 520 : 440;
    this._noise(1600 + (step || 1) * 320, 1.4, 0.1, 0.22);
    this._tone('triangle', base, 145, 0.1, 0.16);
  };

  AudioEngine.prototype.swordWave = function () {
    this._tone('sine', 960, 420, 0.2, 0.18);
    this._noise(2500, 1.8, 0.15, 0.14);
  };

  AudioEngine.prototype.hit = function (isCrit, isHeavy) {
    this._tone(isCrit ? 'sawtooth' : 'square', isCrit ? 225 : 165, 52, isHeavy ? 0.14 : 0.09, isCrit ? 0.22 : 0.17);
    this._noise(isCrit ? 1900 : 1100, 0.9, 0.08, 0.18);
    if (isCrit) this._tone('sine', 880, 1320, 0.09, 0.12, 0.01);
  };

  AudioEngine.prototype.dash = function () {
    this._noise(2200, 1.2, 0.13, 0.2);
    this._tone('sine', 540, 210, 0.12, 0.12);
  };

  AudioEngine.prototype.flyStart = function () {
    this._tone('sine', 330, 660, 0.16, 0.15);
    this._noise(2100, 1.6, 0.12, 0.1);
  };

  AudioEngine.prototype.flyLand = function () {
    this._tone('sine', 160, 65, 0.08, 0.12);
    this._noise(450, 1.2, 0.05, 0.08);
  };

  AudioEngine.prototype.pill = function () {
    this._tone('sine', 523, 659, 0.12, 0.16, 0);
    this._tone('sine', 659, 784, 0.14, 0.16, 0.07);
    this._tone('sine', 784, 1046, 0.22, 0.18, 0.14);
  };

  AudioEngine.prototype.emptyPill = function () {
    this._tone('square', 170, 120, 0.08, 0.14);
    this._tone('square', 140, 95, 0.09, 0.12, 0.08);
  };

  AudioEngine.prototype.qiDepleted = function () {
    this._tone('sawtooth', 300, 90, 0.28, 0.18);
  };

  AudioEngine.prototype.transform = function () {
    this._noise(1200, 0.7, 0.36, 0.24);
    this._tone('sawtooth', 220, 880, 0.34, 0.18);
    this._tone('sine', 523, 1046, 0.32, 0.18, 0.06);
    this._tone('triangle', 659, 1318, 0.35, 0.16, 0.12);
  };

  AudioEngine.prototype.exhaust = function () {
    this._tone('triangle', 290, 110, 0.32, 0.16);
  };

  AudioEngine.prototype.upgrade = function () {
    this._tone('sine', 587, 880, 0.11, 0.15, 0);
    this._tone('sine', 880, 1175, 0.18, 0.16, 0.08);
  };

  AudioEngine.prototype.realmBreakthrough = function () {
    this._tone('sine', 440, 880, 0.2, 0.18, 0);
    this._tone('triangle', 554, 1108, 0.22, 0.18, 0.08);
    this._tone('sine', 659, 1318, 0.28, 0.2, 0.16);
  };

  AudioEngine.prototype.pickup = function (shift) {
    var f = 740 + (shift || 0) * 75;
    this._tone('sine', f, f * 1.35, 0.08, 0.11);
  };

  AudioEngine.prototype.chest = function () {
    this._tone('triangle', 523, 784, 0.14, 0.18, 0);
    this._tone('triangle', 659, 1046, 0.24, 0.18, 0.1);
  };

  AudioEngine.prototype.waypointUnlock = function () {
    this._tone('sine', 392, 587, 0.16, 0.16, 0);
    this._tone('sine', 587, 987, 0.24, 0.16, 0.1);
  };

  AudioEngine.prototype.teleport = function () {
    this._tone('sine', 880, 330, 0.18, 0.16, 0);
    this._tone('sine', 440, 1175, 0.22, 0.16, 0.09);
  };

  AudioEngine.prototype.interact = function () {
    this._tone('triangle', 520, 740, 0.1, 0.14);
  };

  AudioEngine.prototype.mapToggle = function () {
    this._tone('sine', 460, 620, 0.08, 0.1);
  };

  AudioEngine.prototype.playerHurt = function () {
    this._tone('sawtooth', 190, 62, 0.18, 0.22);
    this._noise(700, 0.8, 0.12, 0.2);
  };

  AudioEngine.prototype.miniBossRoar = function () {
    this._tone('sawtooth', 150, 58, 0.42, 0.24);
    this._noise(520, 0.8, 0.3, 0.2);
  };

  AudioEngine.prototype.bossRoar = function () {
    this._tone('sawtooth', 120, 44, 0.55, 0.28);
    this._tone('square', 92, 38, 0.5, 0.16, 0.05);
    this._noise(420, 0.7, 0.45, 0.24);
  };

  AudioEngine.prototype.bossTelegraph = function (type) {
    if (type === 'sweep') this._tone('sawtooth', 320, 180, 0.2, 0.14);
    else if (type === 'dash') this._tone('square', 240, 460, 0.22, 0.14);
    else this._tone('sine', 440, 880, 0.25, 0.15);
  };

  AudioEngine.prototype.victory = function () {
    var notes = [523, 659, 784, 1046];
    for (var i = 0; i < notes.length; i++) {
      this._tone('triangle', notes[i], notes[i], 0.28, 0.18, i * 0.11);
    }
  };

  AudioEngine.prototype.defeat = function () {
    var notes = [330, 294, 247, 196];
    for (var i = 0; i < notes.length; i++) {
      this._tone('sawtooth', notes[i], notes[i] * 0.94, 0.28, 0.14, i * 0.14);
    }
  };

  TK.AudioEngine = AudioEngine;
})(window.TK = window.TK || {});

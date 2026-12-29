/* 童年照相馆 · 轻量合成音效（不依赖任何音频文件，离线可用） */
(function () {
  'use strict';

  const Sound = {
    enabled: true,
    ctx: null,

    init(enabled) {
      this.enabled = enabled !== false;
    },

    setEnabled(value) {
      this.enabled = !!value;
      if (this.enabled) this.unlock();
    },

    unlock() {
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          this.ctx = new AC();
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
      } catch (err) {
        this.ctx = null;
      }
    },

    tone(freq, dur, opts) {
      if (!this.enabled) return;
      this.unlock();
      if (!this.ctx) return;
      opts = opts || {};
      const ctx = this.ctx;
      const t0 = ctx.currentTime + (opts.delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const peak = opts.gain == null ? 0.07 : opts.gain;
      osc.type = opts.type || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (opts.to) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t0 + dur);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    },

    click() {
      this.tone(520, 0.06, { type: 'triangle', gain: 0.05 });
    },

    paper() {
      this.tone(260, 0.07, { type: 'triangle', gain: 0.045, to: 190 });
    },

    hint() {
      this.tone(660, 0.1, { type: 'sine', gain: 0.055 });
      this.tone(990, 0.16, { type: 'sine', gain: 0.045, delay: 0.07 });
    },

    start() {
      [392, 523.25, 659.25, 783.99].forEach((f, i) => {
        this.tone(f, 0.2, { type: 'triangle', gain: 0.065, delay: i * 0.075 });
      });
    },

    correct() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        this.tone(f, 0.22, { type: 'triangle', gain: 0.075, delay: i * 0.07 });
      });
      this.tone(1568, 0.3, { type: 'sine', gain: 0.04, delay: 0.3 });
    },

    wrong() {
      this.tone(240, 0.2, { type: 'sawtooth', gain: 0.035, to: 170 });
      this.tone(180, 0.28, { type: 'triangle', gain: 0.055, to: 120, delay: 0.14 });
    },

    reveal() {
      this.tone(130.8, 0.5, { type: 'triangle', gain: 0.05 });
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        this.tone(f, 0.2, { type: 'triangle', gain: 0.07, delay: 0.06 + i * 0.08 });
      });
      this.tone(1568, 0.28, { type: 'sine', gain: 0.038, delay: 0.4 });
    },

    tick() {
      this.tone(880, 0.045, { type: 'square', gain: 0.018 });
    },

    timeUp() {
      this.tone(440, 0.16, { type: 'triangle', gain: 0.07 });
      this.tone(349.2, 0.18, { type: 'triangle', gain: 0.07, delay: 0.16 });
      this.tone(261.6, 0.32, { type: 'triangle', gain: 0.075, delay: 0.33 });
    },

    finish() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1046.5, 1318.5];
      notes.forEach((f, i) => {
        this.tone(f, 0.24, { type: 'triangle', gain: 0.07, delay: i * 0.1 });
      });
      this.tone(1568, 0.55, { type: 'sine', gain: 0.05, delay: 0.7 });
    }
  };

  window.Sound = Sound;
})();

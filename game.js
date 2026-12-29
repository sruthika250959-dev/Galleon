/* =====================================================================
   GALLEON MANOMETER — 2D HTML5 Canvas Game
   Balance boiler steam pressure in the moving brass manometer band,
   dodge sea hazards, surf storm squalls, and sail as far as you can.
   ===================================================================== */

(() => {
  "use strict";

  // -------------------------------------------------------------------
  // Logical Coordinate System (16:9 single-screen layout)
  // -------------------------------------------------------------------
  const W = 1280;
  const H = 720;
  const HUD_H = 58;
  const DECK_Y = 504;          // Top edge of the lower brass instrument deck
  const SEA_BASE_Y = 392;      // Mean ocean waterline

  const STORAGE_KEY = "galleon_manometer_best_v1";

  const STATE = {
    TITLE: "title",
    PLAYING: "playing",
    PAUSED: "paused",
    GAMEOVER: "gameover",
  };

  // Weather/time-of-day phases cycled smoothly as distance grows
  const PHASES = [
    {
      name: "MORNING HARBOR",
      skyTop: [24, 68, 108],
      skyMid: [66, 134, 168],
      skyBot: [232, 184, 126],
      sunColor: "#ffe4a0",
      sunGlow: "rgba(255, 214, 120, 0.35)",
      cloudColor: "rgba(255, 244, 224, 0.72)",
      seaFar: [28, 96, 122],
      seaMid: [18, 72, 98],
      seaNear: [10, 44, 64],
      foam: "rgba(235, 250, 250, 0.65)",
      stars: 0,
      stormIntensity: 0.0,
    },
    {
      name: "TRADE WINDS",
      skyTop: [18, 86, 138],
      skyMid: [54, 148, 186],
      skyBot: [176, 226, 232],
      sunColor: "#fff6cf",
      sunGlow: "rgba(255, 245, 190, 0.32)",
      cloudColor: "rgba(245, 252, 255, 0.78)",
      seaFar: [18, 114, 138],
      seaMid: [12, 84, 110],
      seaNear: [7, 52, 74],
      foam: "rgba(232, 252, 255, 0.72)",
      stars: 0,
      stormIntensity: 0.2,
    },
    {
      name: "AMBER DUSK GALE",
      skyTop: [46, 32, 68],
      skyMid: [132, 68, 82],
      skyBot: [234, 142, 82],
      sunColor: "#ffb870",
      sunGlow: "rgba(255, 148, 74, 0.38)",
      cloudColor: "rgba(252, 196, 160, 0.48)",
      seaFar: [48, 62, 88],
      seaMid: [28, 42, 66],
      seaNear: [14, 24, 42],
      foam: "rgba(255, 224, 196, 0.52)",
      stars: 0.35,
      stormIntensity: 0.55,
    },
    {
      name: "MIDNIGHT TEMPEST",
      skyTop: [10, 18, 34],
      skyMid: [20, 42, 66],
      skyBot: [42, 82, 98],
      sunColor: "#d8ecf4",
      sunGlow: "rgba(160, 215, 235, 0.26)",
      cloudColor: "rgba(70, 96, 118, 0.58)",
      seaFar: [16, 46, 62],
      seaMid: [10, 32, 48],
      seaNear: [6, 18, 30],
      foam: "rgba(182, 228, 238, 0.46)",
      stars: 0.9,
      stormIntensity: 0.9,
    },
  ];

  // Interactive UI hitboxes in logical 1280x720 coordinates
  const UI = {
    // Top bar icon buttons
    muteBtn: { x: 1152, y: 12, w: 46, h: 34 },
    pauseBtn: { x: 1208, y: 12, w: 46, h: 34 },
    // Lower brass console buttons
    pumpBtn: { x: 64, y: 550, w: 196, h: 120 },
    ventBtn: { x: 282, y: 550, w: 196, h: 120 },
    reliefBtn: { x: 1030, y: 550, w: 196, h: 120 },
    // Overlay buttons
    startBtn: { x: W / 2 - 150, y: 388, w: 300, h: 58 },
    retryBtn: { x: W / 2 - 150, y: 422, w: 300, h: 56 },
    resumeBtn: { x: W / 2 - 135, y: 324, w: 270, h: 54 },
    restartBtn: { x: W / 2 - 135, y: 392, w: 270, h: 48 },
  };

  // -------------------------------------------------------------------
  // Math & Color Helpers
  // -------------------------------------------------------------------
  const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => Math.random() * (max - min) + min;
  const hitRect = (px, py, r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;

  function lerpRgb(c1, c2, t) {
    return `rgb(${Math.round(lerp(c1[0], c2[0], t))}, ${Math.round(lerp(c1[1], c2[1], t))}, ${Math.round(lerp(c1[2], c2[2], t))})`;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // -------------------------------------------------------------------
  // Procedural Web Audio Synthesizer (no external audio assets needed)
  // -------------------------------------------------------------------
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.noiseBuf = null;
      this.lastPumpAt = 0;
      this.lastVentAt = 0;
      this.lastWarnAt = 0;
    }

    unlock() {
      if (this.muted) return;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.createNoiseBuffer();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
    }

    createNoiseBuffer() {
      if (!this.ctx) return;
      const len = this.ctx.sampleRate * 1.2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = buf;
    }

    toggleMute() {
      this.muted = !this.muted;
      return this.muted;
    }

    playBell(freq = 660, duration = 0.75, gainAmt = 0.14) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc1.type = "triangle";
      osc2.type = "sine";
      osc1.frequency.setValueAtTime(freq, now);
      osc2.frequency.setValueAtTime(freq * 2.756, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(gainAmt, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + duration);
      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(this.ctx.destination);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + duration);
      osc2.stop(now + duration);
    }

    playPump(nowMs) {
      if (this.muted || !this.ctx || nowMs - this.lastPumpAt < 135) return;
      this.lastPumpAt = nowMs;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(92, now);
      osc.frequency.exponentialRampToValueAtTime(168, now + 0.08);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    }

    playVent(nowMs) {
      if (this.muted || !this.ctx || !this.noiseBuf || nowMs - this.lastVentAt < 110) return;
      this.lastVentAt = nowMs;
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(2400, now);
      filter.Q.setValueAtTime(2.0, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.13);
    }

    playRelief() {
      if (this.muted || !this.ctx || !this.noiseBuf) return;
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.setValueAtTime(1400, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);
      src.stop(now + 0.45);
      this.playBell(420, 0.35, 0.08);
    }

    playCoin(combo) {
      const pitch = 520 + Math.min(combo, 8) * 58;
      this.playBell(pitch, 0.28, 0.09);
    }

    playRepair() {
      this.playBell(440, 0.25, 0.08);
      setTimeout(() => this.playBell(660, 0.35, 0.09), 70);
    }

    playDamage() {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(135, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.28);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.32);

      if (this.noiseBuf) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuf;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(680, now);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.14, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        src.connect(filter);
        filter.connect(ng);
        ng.connect(this.ctx.destination);
        src.start(now);
        src.stop(now + 0.26);
      }
    }

    playWarning(nowMs, high) {
      if (this.muted || !this.ctx || nowMs - this.lastWarnAt < 340) return;
      this.lastWarnAt = nowMs;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(high ? 820 : 280, now);
      gain.gain.setValueAtTime(0.032, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.09);
    }

    playGameOver() {
      this.playBell(260, 0.9, 0.14);
      setTimeout(() => this.playBell(196, 1.1, 0.14), 220);
    }
  }

  // -------------------------------------------------------------------
  // Main Game Class
  // -------------------------------------------------------------------
  class GalleonManometer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.sound = new SoundEngine();

      this.state = STATE.TITLE;
      this.time = 0;
      this.lastTs = 0;
      this.hitstop = 0;
      this.shake = 0;

      // Saved records
      this.bestScore = 0;
      this.bestDist = 0;
      this.loadBest();

      // Input tracking
      this.keys = new Set();
      this.pointer = {
        active: false,
        x: 0,
        y: 0,
        mode: null, // "pump" | "vent" | "relief" | null
      };

      // Background scenery
      this.stars = Array.from({ length: 68 }, () => ({
        x: rand(0, W),
        y: rand(HUD_H + 8, SEA_BASE_Y - 68),
        r: rand(0.9, 2.2),
        twinkle: rand(0, Math.PI * 2),
      }));
      this.clouds = Array.from({ length: 9 }, () => ({
        x: rand(0, W),
        y: rand(HUD_H + 22, SEA_BASE_Y - 120),
        w: rand(100, 210),
        h: rand(34, 58),
        speed: rand(12, 32),
      }));
      this.islands = [
        { x: 240, w: 180, h: 68, lighthouse: true },
        { x: 820, w: 230, h: 52, lighthouse: false },
        { x: 1320, w: 170, h: 78, lighthouse: false },
      ];

      this.resetRun(true);
      this.setupDpr();
      this.bindEvents();
      this.lastTs = performance.now();
      requestAnimationFrame((ts) => this.loop(ts));
    }

    loadBest() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (typeof parsed.score === "number") this.bestScore = parsed.score;
        if (typeof parsed.dist === "number") this.bestDist = parsed.dist;
      } catch {
        // Ignore storage errors
      }
    }

    saveBest() {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ score: this.bestScore, dist: this.bestDist })
        );
      } catch {
        // Ignore storage errors
      }
    }

    setupDpr() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = W * dpr;
      this.canvas.height = H * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    resetRun(keepTitle = false) {
      if (!keepTitle) this.state = STATE.PLAYING;

      this.score = 0;
      this.distance = 0; // nautical leagues
      this.league = 1;
      this.hull = 4;
      this.maxHull = 4;
      this.invuln = 0;

      // Manometer pressure physics (0..100 PSI)
      this.pressure = 50;
      this.pressureVel = 0;
      this.displayPressure = 50; // spring-smoothed gauge needle/meniscus
      this.liquidSlosh = 0;

      // Moving sweet-spot target band
      this.targetCenter = 52;
      this.targetWidth = 26;
      this.targetGoal = 52;
      this.targetShiftTimer = 3.2;

      // Ambient barometric pressure drift (pushed by squalls/vortices)
      this.ambientForce = 0;
      this.ambientLabel = "STEADY TRADE WIND";
      this.calmTimer = 0; // granted by Aether Orb

      // Combo & trim stats
      this.inTrim = true;
      this.trimStreak = 0;
      this.trimTotalTime = 0;
      this.runTime = 0;
      this.maxCombo = 1;
      this.combo = 1;
      this.repairMeter = 0;

      // Relief valve cooldown
      this.reliefCooldown = 0;
      this.reliefMaxCooldown = 7.0;
      this.reliefFlash = 0;

      // Galleon physical position & visuals
      this.ship = {
        x: 340,
        y: SEA_BASE_Y - 12,
        targetX: 340,
        pitch: 0,
        sailBillow: 0.55,
        pumpAnim: 0,
        ventAnim: 0,
        wheelAngle: 0,
      };

      // World scroll & entities
      this.worldScroll = 0;
      this.speed = 230;
      this.spawnTimer = 1.1;
      this.frontTimer = 5.5;
      this.pickupTimer = 1.6;
      this.lightningFlash = 0;

      this.hazards = [];
      this.pickups = [];
      this.fronts = [];
      this.particles = [];
      this.texts = [];
      this.bubbles = Array.from({ length: 12 }, () => ({
        x: rand(0, 1),
        y: rand(0, 1),
        r: rand(1.4, 3.4),
        spd: rand(0.18, 0.45),
      }));

      this.isPumping = false;
      this.isVenting = false;
      this.newRecord = false;
    }

    startGame() {
      this.sound.unlock();
      this.resetRun(false);
      this.sound.playBell(587.3, 0.9, 0.14);
      this.addFloatingText(this.ship.x, this.ship.y - 95, "SET SAIL!", "#ffe194", 24);
    }

    togglePause() {
      if (this.state === STATE.PLAYING) {
        this.state = STATE.PAUSED;
      } else if (this.state === STATE.PAUSED) {
        this.state = STATE.PLAYING;
        this.lastTs = performance.now();
      }
    }

    // -----------------------------------------------------------------
    // Events
    // -----------------------------------------------------------------
    canvasCoords(evt) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: ((evt.clientX - rect.left) / rect.width) * W,
        y: ((evt.clientY - rect.top) / rect.height) * H,
      };
    }

    bindEvents() {
      window.addEventListener("resize", () => this.setupDpr());

      window.addEventListener("keydown", (e) => {
        const code = e.code;
        if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) {
          e.preventDefault();
        }
        this.sound.unlock();
        this.keys.add(code);

        if (code === "KeyM") {
          this.sound.toggleMute();
          return;
        }
        if (code === "KeyP" || code === "Escape") {
          if (this.state === STATE.PLAYING || this.state === STATE.PAUSED) {
            this.togglePause();
          }
          return;
        }
        if (code === "KeyE") {
          if (this.state === STATE.PLAYING) this.triggerRelief();
          return;
        }
        if (code === "Enter" || code === "Space") {
          if (this.state === STATE.TITLE || this.state === STATE.GAMEOVER) {
            this.startGame();
            return;
          }
        }
      });

      window.addEventListener("keyup", (e) => {
        this.keys.delete(e.code);
      });

      window.addEventListener("blur", () => {
        this.keys.clear();
        this.pointer.active = false;
        this.pointer.mode = null;
      });

      this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      this.canvas.addEventListener("pointerdown", (e) => {
        this.sound.unlock();
        this.canvas.focus({ preventScroll: true });
        const pt = this.canvasCoords(e);
        this.pointer.x = pt.x;
        this.pointer.y = pt.y;

        // Top HUD buttons always active
        if (hitRect(pt.x, pt.y, UI.muteBtn)) {
          this.sound.toggleMute();
          return;
        }
        if (hitRect(pt.x, pt.y, UI.pauseBtn)) {
          this.togglePause();
          return;
        }

        if (this.state === STATE.TITLE) {
          if (hitRect(pt.x, pt.y, UI.startBtn) || pt.y < DECK_Y) {
            this.startGame();
          }
          return;
        }

        if (this.state === STATE.GAMEOVER) {
          if (hitRect(pt.x, pt.y, UI.retryBtn)) {
            this.startGame();
          }
          return;
        }

        if (this.state === STATE.PAUSED) {
          if (hitRect(pt.x, pt.y, UI.resumeBtn)) {
            this.togglePause();
          } else if (hitRect(pt.x, pt.y, UI.restartBtn)) {
            this.startGame();
          }
          return;
        }

        // Playing: brass console buttons
        if (hitRect(pt.x, pt.y, UI.pumpBtn)) {
          this.pointer.active = true;
          this.pointer.mode = "pump";
          return;
        }
        if (hitRect(pt.x, pt.y, UI.ventBtn)) {
          this.pointer.active = true;
          this.pointer.mode = "vent";
          return;
        }
        if (hitRect(pt.x, pt.y, UI.reliefBtn)) {
          this.triggerRelief();
          return;
        }

        // Right-click anywhere vents, left-click on sea pumps pressure
        if (pt.y < DECK_Y) {
          this.pointer.active = true;
          this.pointer.mode = e.button === 2 ? "vent" : "pump";
        }
      });

      window.addEventListener("pointermove", (e) => {
        const pt = this.canvasCoords(e);
        this.pointer.x = pt.x;
        this.pointer.y = pt.y;
      });

      window.addEventListener("pointerup", () => {
        this.pointer.active = false;
        this.pointer.mode = null;
      });
    }

    // -----------------------------------------------------------------
    // Wave Surface Function
    // -----------------------------------------------------------------
    waveHeight(x, layer = 0) {
      const t = this.time;
      const storm = this.currentStorm();
      const amp = (layer === 0 ? 7 : layer === 1 ? 10 : 12) + storm * 7;
      if (layer === 0) {
        return (
          SEA_BASE_Y -
          16 +
          Math.sin(x * 0.0085 + t * 1.15) * amp * 0.65 +
          Math.cos(x * 0.017 + t * 0.72) * amp * 0.35
        );
      }
      if (layer === 1) {
        return (
          SEA_BASE_Y +
          2 +
          Math.sin(x * 0.0115 + t * 1.85 + 1.4) * amp * 0.7 +
          Math.sin(x * 0.024 - t * 1.05) * amp * 0.3
        );
      }
      return (
        SEA_BASE_Y +
        36 +
        Math.sin(x * 0.0145 + t * 2.5 + 3.1) * amp * 0.62 +
        Math.cos(x * 0.029 + t * 1.6) * amp * 0.38
      );
    }

    currentStorm() {
      const phaseIdx = (this.distance / 140) % PHASES.length;
      const a = PHASES[Math.floor(phaseIdx)];
      const b = PHASES[(Math.floor(phaseIdx) + 1) % PHASES.length];
      const f = phaseIdx - Math.floor(phaseIdx);
      return lerp(a.stormIntensity, b.stormIntensity, f);
    }

    getPalette() {
      const phaseIdx = (this.distance / 140) % PHASES.length;
      const i0 = Math.floor(phaseIdx);
      const i1 = (i0 + 1) % PHASES.length;
      const t = phaseIdx - i0;
      const p0 = PHASES[i0];
      const p1 = PHASES[i1];
      return {
        name: t < 0.5 ? p0.name : p1.name,
        skyTop: lerpRgb(p0.skyTop, p1.skyTop, t),
        skyMid: lerpRgb(p0.skyMid, p1.skyMid, t),
        skyBot: lerpRgb(p0.skyBot, p1.skyBot, t),
        seaFar: lerpRgb(p0.seaFar, p1.seaFar, t),
        seaMid: lerpRgb(p0.seaMid, p1.seaMid, t),
        seaNear: lerpRgb(p0.seaNear, p1.seaNear, t),
        sunColor: t < 0.5 ? p0.sunColor : p1.sunColor,
        sunGlow: t < 0.5 ? p0.sunGlow : p1.sunGlow,
        cloudColor: t < 0.5 ? p0.cloudColor : p1.cloudColor,
        foam: t < 0.5 ? p0.foam : p1.foam,
        stars: lerp(p0.stars, p1.stars, t),
        storm: lerp(p0.stormIntensity, p1.stormIntensity, t),
      };
    }

    // -----------------------------------------------------------------
    // Relief Valve Action
    // -----------------------------------------------------------------
    triggerRelief() {
      if (this.reliefCooldown > 0) return;
      this.reliefCooldown = this.reliefMaxCooldown;
      this.reliefFlash = 0.6;
      this.shake = Math.max(this.shake, 10);
      this.sound.playRelief();

      // Snap pressure gently back toward sweet spot
      const diff = this.targetCenter - this.pressure;
      this.pressure = clamp(this.pressure + diff * 0.72, 12, 88);
      this.pressureVel = 0;

      // Clear nearby hazards with a shockwave burst of steam!
      let cleared = 0;
      this.hazards = this.hazards.filter((h) => {
        const dist = Math.hypot(h.x - this.ship.x, h.y - this.ship.y);
        if (dist < 280) {
          cleared++;
          this.spawnBurst(h.x, h.y, "#e8f7f7", 14, 150);
          return false;
        }
        return true;
      });

      this.spawnBurst(this.ship.x + 12, this.ship.y - 68, "#f0ffff", 24, 210);
      if (cleared > 0) {
        const bonus = cleared * 120;
        this.score += bonus;
        this.addFloatingText(this.ship.x, this.ship.y - 115, `STEAM CLEAR +${bonus}`, "#d7fff7", 22);
      } else {
        this.addFloatingText(this.ship.x, this.ship.y - 115, "PRESSURE EQUALIZED!", "#d7fff7", 20);
      }
    }

    // -----------------------------------------------------------------
    // Particle & Text Helpers
    // -----------------------------------------------------------------
    spawnSteam(x, y, vx, vy, r = 6, color = "rgba(244,248,250,0.8)", life = 0.75) {
      if (this.particles.length > 220) return;
      this.particles.push({
        x, y, vx, vy, r, grow: 14, life, maxLife: life, color, kind: "steam",
      });
    }

    spawnBurst(x, y, color, count = 12, speed = 130) {
      for (let i = 0; i < count; i++) {
        if (this.particles.length > 240) break;
        const ang = rand(0, Math.PI * 2);
        const spd = rand(speed * 0.3, speed);
        this.particles.push({
          x, y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35,
          r: rand(2.2, 5.2),
          grow: -2,
          life: rand(0.32, 0.72),
          maxLife: 0.72,
          color,
          kind: "spark",
        });
      }
    }

    addFloatingText(x, y, text, color = "#ffe89e", size = 18) {
      this.texts.push({ x, y, text, color, size, life: 1.05, maxLife: 1.05 });
    }

    // -----------------------------------------------------------------
    // Damage & Game Over
    // -----------------------------------------------------------------
    damageShip(reason, knockbackPressure = null) {
      if (this.invuln > 0 || this.state !== STATE.PLAYING) return;
      this.hull -= 1;
      this.invuln = 1.65;
      this.hitstop = 0.065;
      this.shake = 14;
      this.combo = 1;
      this.trimStreak = 0;
      this.repairMeter = 0;

      this.sound.playDamage();
      this.spawnBurst(this.ship.x, this.ship.y - 30, "#ff9d47", 18, 190);
      this.spawnBurst(this.ship.x, this.ship.y - 25, "#fff4e0", 12, 130);
      this.addFloatingText(this.ship.x, this.ship.y - 105, reason, "#ff8b72", 22);

      if (knockbackPressure !== null) {
        this.pressure = knockbackPressure;
        this.pressureVel = 0;
      }

      if (this.hull <= 0) {
        this.state = STATE.GAMEOVER;
        this.sound.playGameOver();
        const intScore = Math.floor(this.score);
        const intDist = Math.floor(this.distance);
        if (intScore > this.bestScore) {
          this.bestScore = intScore;
          this.newRecord = true;
        }
        if (intDist > this.bestDist) {
          this.bestDist = intDist;
          this.newRecord = true;
        }
        this.saveBest();
      }
    }

    // -----------------------------------------------------------------
    // Main Simulation Update
    // -----------------------------------------------------------------
    update(dt, nowMs) {
      this.time += dt;

      // Always drift sky clouds and subtle waves for a live canvas
      for (const c of this.clouds) {
        c.x -= (c.speed + (this.state === STATE.PLAYING ? this.speed * 0.08 : 8)) * dt;
        if (c.x + c.w < -40) {
          c.x = W + rand(40, 180);
          c.y = rand(HUD_H + 22, SEA_BASE_Y - 125);
        }
      }

      if (this.state === STATE.TITLE) {
        // Gentle idle bobbing galleon on title screen
        this.distance += dt * 4;
        this.worldScroll += dt * 65;
        this.ship.x = W * 0.5 - 10 + Math.sin(this.time * 0.5) * 18;
        this.ship.y = this.waveHeight(this.ship.x, 1) - 18;
        this.ship.pitch = Math.cos(this.time * 1.45) * 0.06;
        this.ship.sailBillow = 0.65 + Math.sin(this.time * 1.8) * 0.1;
        this.pressure = 52 + Math.sin(this.time * 0.85) * 11;
        this.displayPressure = lerp(this.displayPressure, this.pressure, dt * 6);
        this.updateScenery(dt, 65);
        this.updateParticles(dt);
        if (Math.random() < dt * 7) {
          this.spawnSteam(this.ship.x + 12, this.ship.y - 68, -28, rand(-46, -24), 5, "rgba(245,245,242,0.55)", 0.9);
        }
        return;
      }

      if (this.state === STATE.PAUSED || this.state === STATE.GAMEOVER) {
        this.updateParticles(dt * 0.35);
        return;
      }

      // Hitstop freeze for tactile collision impact
      if (this.hitstop > 0) {
        this.hitstop -= dt;
        return;
      }

      this.runTime += dt;
      this.shake = Math.max(0, this.shake - dt * 28);
      this.invuln = Math.max(0, this.invuln - dt);
      this.reliefCooldown = Math.max(0, this.reliefCooldown - dt);
      this.reliefFlash = Math.max(0, this.reliefFlash - dt);
      this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.4);
      this.calmTimer = Math.max(0, this.calmTimer - dt);

      // 1. Controls
      const pumpKey = this.keys.has("KeyW") || this.keys.has("ArrowUp") || this.keys.has("Space");
      const ventKey = this.keys.has("KeyS") || this.keys.has("ArrowDown");
      const leftKey = this.keys.has("KeyA") || this.keys.has("ArrowLeft");
      const rightKey = this.keys.has("KeyD") || this.keys.has("ArrowRight");

      this.isPumping = pumpKey || (this.pointer.active && this.pointer.mode === "pump");
      this.isVenting = ventKey || (this.pointer.active && this.pointer.mode === "vent");

      if (leftKey) this.ship.targetX -= 320 * dt;
      if (rightKey) this.ship.targetX += 320 * dt;
      this.ship.targetX = clamp(this.ship.targetX, 170, 560);
      this.ship.x = lerp(this.ship.x, this.ship.targetX, clamp(dt * 8, 0, 1));

      // 2. Barometric Fronts & Target Sweet Spot
      const diffScale = 1 + Math.min(this.distance / 420, 1.15);
      this.targetShiftTimer -= dt;
      if (this.targetShiftTimer <= 0) {
        this.targetShiftTimer = rand(3.6, 5.8) / Math.min(diffScale, 1.45);
        this.targetGoal = rand(28, 74);
        this.targetWidth = this.calmTimer > 0 ? 34 : clamp(27 - (this.league - 1) * 1.4, 17, 27);
      }
      this.targetCenter = lerp(this.targetCenter, this.targetGoal, dt * 1.15);
      if (this.calmTimer > 0) {
        this.targetWidth = lerp(this.targetWidth, 34, dt * 2.5);
      }

      // Calculate ambient push from active barometric fronts
      let frontForce = 0;
      let label = this.calmTimer > 0 ? "AETHER CALM" : "STEADY TRADE WIND";
      for (const f of this.fronts) {
        f.x -= this.speed * 0.85 * dt;
        const dx = Math.abs(this.ship.x - f.x);
        if (dx < f.w * 0.56) {
          frontForce += f.force;
          label = f.type === "high" ? "HIGH-PRESSURE SQUALL ▲" : "LOW-PRESSURE VORTEX ▼";
        }
      }
      this.fronts = this.fronts.filter((f) => f.x + f.w > -80);

      // Gentle ambient barometric oscillation so pressure always feels alive
      const baseWaveForce =
        this.calmTimer > 0
          ? 0
          : Math.sin(this.time * 0.55) * 4.5 + Math.cos(this.time * 0.27) * 3.0;
      this.ambientForce = lerp(this.ambientForce, frontForce + baseWaveForce, dt * 3.2);
      this.ambientLabel = label;

      // 3. Boiler / Manometer Pressure Dynamics
      let accel = this.ambientForce * 1.05;
      // Natural slow boiler cooling drift toward mid-low pressure
      accel += (36 - this.pressure) * 0.16;

      if (this.isPumping) {
        accel += 78;
        this.ship.pumpAnim = Math.min(1, this.ship.pumpAnim + dt * 7);
        this.sound.playPump(nowMs);
        if (Math.random() < dt * 16) {
          this.spawnSteam(
            this.ship.x + 12,
            this.ship.y - 72,
            -this.speed * 0.35 + rand(-25, 25),
            rand(-75, -35),
            rand(4, 7),
            "rgba(255, 210, 148, 0.72)",
            0.55
          );
        }
      } else {
        this.ship.pumpAnim = Math.max(0, this.ship.pumpAnim - dt * 5);
      }

      if (this.isVenting) {
        accel -= 84;
        this.ship.ventAnim = Math.min(1, this.ship.ventAnim + dt * 8);
        this.sound.playVent(nowMs);
        if (Math.random() < dt * 24) {
          this.spawnSteam(
            this.ship.x - 16,
            this.ship.y - 44,
            -this.speed * 0.5 + rand(-50, 10),
            rand(-95, -20),
            rand(5, 9),
            "rgba(235, 252, 255, 0.85)",
            0.62
          );
        }
      } else {
        this.ship.ventAnim = Math.max(0, this.ship.ventAnim - dt * 5);
      }

      this.pressureVel += accel * dt;
      this.pressureVel *= Math.pow(0.08, dt); // tactile damping
      this.pressure = clamp(this.pressure + this.pressureVel * dt, 0, 100);

      // Spring-smoothed manometer liquid & needle
      const deltaP = this.pressure - this.displayPressure;
      this.displayPressure += deltaP * clamp(dt * 12, 0, 1);
      this.liquidSlosh = lerp(this.liquidSlosh, clamp(deltaP * 0.35 + this.ship.pitch * 30, -10, 10), dt * 8);

      // Warning chimes in danger zones
      if (this.pressure > 82 || this.pressure < 18) {
        this.sound.playWarning(nowMs, this.pressure > 82);
      }

      // Overpressure blowout or stall broach
      if (this.pressure >= 98.5) {
        this.damageShip("OVERPRESSURE BLOWOUT!", 64);
      } else if (this.pressure <= 1.5) {
        this.damageShip("BOILER STALL & BROACH!", 36);
      }

      // 4. Trim Band Check & Scoring
      const lowBand = this.targetCenter - this.targetWidth / 2;
      const highBand = this.targetCenter + this.targetWidth / 2;
      this.inTrim = this.pressure >= lowBand && this.pressure <= highBand;

      if (this.inTrim) {
        this.trimStreak += dt;
        this.trimTotalTime += dt;
        this.combo = Math.min(4, 1 + Math.floor(this.trimStreak / 3.2));
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        // Slow hull patch reward for sustained steady piloting
        if (this.hull < this.maxHull) {
          this.repairMeter += dt;
          if (this.repairMeter >= 18) {
            this.repairMeter = 0;
            this.hull++;
            this.sound.playRepair();
            this.addFloatingText(this.ship.x, this.ship.y - 108, "+1 HULL TRIMMED!", "#8ef2c0", 20);
          }
        }
      } else {
        this.trimStreak = Math.max(0, this.trimStreak - dt * 1.4);
        this.combo = Math.max(1, 1 + Math.floor(this.trimStreak / 3.2));
      }

      // Voyage speed scales with pressure & league progression
      const targetSpeed = 195 + this.pressure * 2.1 + (this.league - 1) * 18;
      this.speed = lerp(this.speed, targetSpeed, dt * 3);
      this.worldScroll += this.speed * dt;
      this.distance += (this.speed * dt) / 38;
      this.score += (this.speed * dt * 0.085) * this.combo;

      const newLeague = 1 + Math.floor(this.distance / 75);
      if (newLeague > this.league) {
        this.league = newLeague;
        this.sound.playBell(784, 0.8, 0.13);
        this.addFloatingText(W / 2, 165, `LEAGUE ${this.league} REACHED!`, "#ffe08c", 30);
      }

      // 5. Galleon Vertical Hydro-Lift & Orientation
      // Higher pressure lifts the galleon higher onto the swells/air; lower pressure tucks deeper in the trough!
      const waveY = this.waveHeight(this.ship.x, 1);
      const liftOffset = lerp(24, -108, this.pressure / 100);
      const desiredY = clamp(waveY + liftOffset, HUD_H + 88, DECK_Y - 46);
      this.ship.y = lerp(this.ship.y, desiredY, clamp(dt * 6.5, 0, 1));
      const slope = (this.waveHeight(this.ship.x + 28, 1) - this.waveHeight(this.ship.x - 28, 1)) / 56;
      const liftTilt = clamp(-this.pressureVel * 0.0045, -0.18, 0.18);
      this.ship.pitch = lerp(this.ship.pitch, slope * 0.75 + liftTilt, dt * 8);
      this.ship.sailBillow = lerp(this.ship.sailBillow, 0.35 + (this.pressure / 100) * 0.85, dt * 6);
      this.ship.wheelAngle += (this.isPumping ? 3.5 : this.isVenting ? -3.5 : 0.6) * dt;

      // Occasional wake spray when skimming waves
      if (this.ship.y > waveY - 24 && Math.random() < dt * 22) {
        this.spawnSteam(
          this.ship.x - 42 + rand(-18, 18),
          waveY + 2,
          -this.speed * 0.55 + rand(-30, 30),
          rand(-48, -12),
          rand(2.5, 5.5),
          "rgba(220, 248, 250, 0.78)",
          0.42
        );
      }
      // Subtle ambient smokestack puff
      if (Math.random() < dt * (4 + this.pressure * 0.08)) {
        this.spawnSteam(
          this.ship.x + 12,
          this.ship.y - 68,
          -this.speed * 0.4,
          rand(-50, -24),
          rand(4, 7),
          this.pressure > 80 ? "rgba(255, 130, 96, 0.65)" : "rgba(240, 242, 244, 0.48)",
          0.72
        );
      }

      // 6. Spawning Hazards, Barometric Fronts & Pickups
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnHazard();
        this.spawnTimer = Math.max(0.85, rand(1.35, 2.35) / Math.min(diffScale, 1.55));
      }

      this.pickupTimer -= dt;
      if (this.pickupTimer <= 0) {
        this.spawnPickup();
        this.pickupTimer = rand(1.25, 2.25);
      }

      this.frontTimer -= dt;
      if (this.frontTimer <= 0) {
        this.spawnFront();
        this.frontTimer = rand(7.5, 12.0);
      }

      // Occasional ambient storm lightning in dark weather
      if (this.currentStorm() > 0.65 && Math.random() < dt * 0.14) {
        this.lightningFlash = 0.55;
      }

      // 7. Update Entities & Collisions
      const shipBox = {
        x: this.ship.x - 42,
        y: this.ship.y - 34,
        w: 84,
        h: 50,
      };

      for (const h of this.hazards) {
        h.x -= this.speed * h.speedMult * dt;
        h.phase += dt * 3;
        if (h.kind === "mine") {
          h.y = this.waveHeight(h.x, 1) - 2 + Math.sin(h.phase) * 5;
        } else if (h.kind === "bird") {
          h.y = h.baseY + Math.sin(h.phase * 1.4) * 16;
        } else if (h.kind === "reef") {
          h.y = this.waveHeight(h.x, 2) - 4;
        } else if (h.kind === "buoy") {
          h.y = h.baseY + Math.sin(h.phase) * 12;
        }

        // Hit detection
        const hx = clamp(h.x, shipBox.x, shipBox.x + shipBox.w);
        const hy = clamp(h.y, shipBox.y, shipBox.y + shipBox.h);
        const d = Math.hypot(h.x - hx, h.y - hy);
        if (d < h.hitR) {
          h.dead = true;
          this.damageShip(h.label);
        }
      }
      this.hazards = this.hazards.filter((h) => !h.dead && h.x > -120);

      for (const p of this.pickups) {
        p.x -= this.speed * 0.96 * dt;
        p.phase += dt * 3.8;
        p.y = p.baseY + Math.sin(p.phase) * 9;

        const d = Math.hypot(p.x - this.ship.x, p.y - (this.ship.y - 16));
        if (d < p.r + 48) {
          p.dead = true;
          if (p.kind === "coin") {
            const pts = 75 * this.combo;
            this.score += pts;
            this.sound.playCoin(this.combo);
            this.spawnBurst(p.x, p.y, "#ffe184", 10, 110);
            this.addFloatingText(p.x, p.y - 16, `+${pts}`, "#ffe99e", 17);
          } else if (p.kind === "repair") {
            this.sound.playRepair();
            if (this.hull < this.maxHull) {
              this.hull++;
              this.addFloatingText(p.x, p.y - 18, "+1 HULL!", "#88f7be", 20);
            } else {
              this.score += 200;
              this.addFloatingText(p.x, p.y - 18, "FULL HULL +200", "#88f7be", 19);
            }
            this.spawnBurst(p.x, p.y, "#7bf0b8", 14, 130);
          } else if (p.kind === "aether") {
            this.calmTimer = 6.5;
            this.score += 150;
            this.sound.playBell(880, 0.55, 0.11);
            this.spawnBurst(p.x, p.y, "#84f0ff", 16, 150);
            this.addFloatingText(p.x, p.y - 22, "STEADY GAUGE!", "#9ef5ff", 21);
          }
        }
      }
      this.pickups = this.pickups.filter((p) => !p.dead && p.x > -80);

      // Update manometer glass bubbles
      for (const b of this.bubbles) {
        b.y -= b.spd * dt * (0.6 + this.pressure / 80);
        if (b.y < 0) {
          b.y = 1;
          b.x = rand(0.15, 0.85);
        }
      }

      this.updateScenery(dt, this.speed);
      this.updateParticles(dt);
    }

    updateScenery(dt, spd) {
      for (const isl of this.islands) {
        isl.x -= spd * 0.14 * dt;
        if (isl.x + isl.w < -100) {
          isl.x = W + rand(80, 320);
          isl.w = rand(140, 250);
          isl.h = rand(46, 86);
          isl.lighthouse = Math.random() < 0.45;
        }
      }
    }

    updateParticles(dt) {
      for (const p of this.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.r = Math.max(0.5, p.r + p.grow * dt);
        p.life -= dt;
      }
      this.particles = this.particles.filter((p) => p.life > 0);

      for (const t of this.texts) {
        t.y -= 36 * dt;
        t.life -= dt;
      }
      this.texts = this.texts.filter((t) => t.life > 0);
    }

    spawnHazard() {
      const roll = Math.random();
      if (roll < 0.34) {
        // Bobbing sea mine (dodge by lifting pressure high!)
        this.hazards.push({
          kind: "mine",
          x: W + 60,
          y: SEA_BASE_Y,
          baseY: SEA_BASE_Y,
          hitR: 22,
          speedMult: 1.0,
          phase: rand(0, 6.28),
          label: "NAVAL MINE!",
        });
      } else if (roll < 0.64) {
        // High sky storm gull / brass drone (dodge by venting low!)
        const by = rand(HUD_H + 115, SEA_BASE_Y - 82);
        this.hazards.push({
          kind: "bird",
          x: W + 60,
          y: by,
          baseY: by,
          hitR: 20,
          speedMult: 1.24,
          phase: rand(0, 6.28),
          label: "SKY SQUALL!",
        });
      } else if (roll < 0.85) {
        // Jagged reef spire rising on the foreground wave
        this.hazards.push({
          kind: "reef",
          x: W + 80,
          y: SEA_BASE_Y + 30,
          baseY: SEA_BASE_Y + 30,
          hitR: 24,
          speedMult: 1.0,
          phase: 0,
          label: "REEF IMPACT!",
        });
      } else {
        // Tethered floating storm balloon/lantern mid-band
        const by = rand(SEA_BASE_Y - 96, SEA_BASE_Y - 26);
        this.hazards.push({
          kind: "buoy",
          x: W + 60,
          y: by,
          baseY: by,
          hitR: 20,
          speedMult: 0.94,
          phase: rand(0, 6.28),
          label: "TESLA BUOY!",
        });
      }
    }

    spawnPickup() {
      const roll = Math.random();
      const by = rand(HUD_H + 125, SEA_BASE_Y - 6);
      if (roll < 0.72) {
        this.pickups.push({
          kind: "coin",
          x: W + 50,
          y: by,
          baseY: by,
          r: 15,
          phase: rand(0, 6.28),
        });
      } else if (roll < 0.87) {
        this.pickups.push({
          kind: "aether",
          x: W + 50,
          y: by,
          baseY: by,
          r: 17,
          phase: rand(0, 6.28),
        });
      } else {
        this.pickups.push({
          kind: "repair",
          x: W + 50,
          y: by,
          baseY: by,
          r: 17,
          phase: rand(0, 6.28),
        });
      }
    }

    spawnFront() {
      const isHigh = Math.random() < 0.5;
      this.fronts.push({
        type: isHigh ? "high" : "low",
        x: W + 190,
        w: rand(220, 310),
        force: isHigh ? 24 : -24,
      });
    }

    // -----------------------------------------------------------------
    // Loop
    // -----------------------------------------------------------------
    loop(ts) {
      const rawDt = (ts - this.lastTs) / 1000;
      this.lastTs = ts;
      const dt = Math.min(Math.max(rawDt, 0), 0.05);

      this.update(dt, ts);
      this.render();

      requestAnimationFrame((nextTs) => this.loop(nextTs));
    }

    // -----------------------------------------------------------------
    // Rendering
    // -----------------------------------------------------------------
    render() {
      const ctx = this.ctx;
      const pal = this.getPalette();

      ctx.save();

      // Screen shake on damage/relief
      if (this.shake > 0.2) {
        ctx.translate(rand(-this.shake, this.shake), rand(-this.shake, this.shake));
      }

      // 1. Sky & Celestial Body
      this.drawSky(ctx, pal);

      // 2. Distant Islands & Lighthouses
      this.drawIslands(ctx, pal);

      // 3. Barometric Front Columns (behind ship)
      this.drawFronts(ctx);

      // 4. Ocean Back & Mid Layers
      this.drawWaveLayer(ctx, 0, pal.seaFar, pal.foam, 0.35);
      this.drawWaveLayer(ctx, 1, pal.seaMid, pal.foam, 0.55);

      // 5. Pickups & Hazards
      this.drawPickups(ctx);
      this.drawHazards(ctx);

      // 6. The Galleon
      this.drawGalleon(ctx);

      // 7. Foreground Wave Layer
      this.drawWaveLayer(ctx, 2, pal.seaNear, pal.foam, 0.8);

      // 8. Particles & Floating Text
      this.drawParticles(ctx);

      // Lightning flash overlay
      if (this.lightningFlash > 0.01) {
        ctx.fillStyle = `rgba(220, 240, 255, ${this.lightningFlash * 0.45})`;
        ctx.fillRect(0, 0, W, DECK_Y);
      }

      ctx.restore();

      // 9. Single-Screen Instrument Deck (Brass Manometer Console)
      this.drawInstrumentDeck(ctx);

      // 10. Minimal Top HUD Strip
      this.drawTopHUD(ctx, pal);

      // 11. Floating State Overlays (Title / Paused / Game Over)
      if (this.state === STATE.TITLE) this.drawTitleOverlay(ctx);
      if (this.state === STATE.PAUSED) this.drawPauseOverlay(ctx);
      if (this.state === STATE.GAMEOVER) this.drawGameOverOverlay(ctx);
    }

    drawSky(ctx, pal) {
      const grad = ctx.createLinearGradient(0, HUD_H, 0, SEA_BASE_Y + 30);
      grad.addColorStop(0, pal.skyTop);
      grad.addColorStop(0.58, pal.skyMid);
      grad.addColorStop(1, pal.skyBot);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, DECK_Y);

      // Stars fade in during dusk/night
      if (pal.stars > 0.05) {
        for (const s of this.stars) {
          const a = pal.stars * (0.45 + 0.55 * Math.sin(this.time * 2.2 + s.twinkle));
          ctx.fillStyle = `rgba(255, 248, 224, ${a.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Sun / Moon with soft glow
      const sx = W * 0.78;
      const sy = 166;
      const halo = ctx.createRadialGradient(sx, sy, 14, sx, sy, 128);
      halo.addColorStop(0, pal.sunGlow);
      halo.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sx, sy, 128, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.sunColor;
      ctx.beginPath();
      ctx.arc(sx, sy, 34, 0, Math.PI * 2);
      ctx.fill();

      // Parallax clouds
      ctx.fillStyle = pal.cloudColor;
      for (const c of this.clouds) {
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, c.w * 0.36, c.h * 0.44, 0, 0, Math.PI * 2);
        ctx.ellipse(c.x - c.w * 0.24, c.y + 8, c.w * 0.26, c.h * 0.34, 0, 0, Math.PI * 2);
        ctx.ellipse(c.x + c.w * 0.24, c.y + 6, c.w * 0.28, c.h * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawIslands(ctx, pal) {
      ctx.save();
      for (const isl of this.islands) {
        const y = SEA_BASE_Y - 12;
        ctx.fillStyle = pal.storm > 0.55 ? "#162a34" : "#2d555e";
        ctx.beginPath();
        ctx.moveTo(isl.x, y + 8);
        ctx.quadraticCurveTo(isl.x + isl.w * 0.32, y - isl.h, isl.x + isl.w * 0.55, y - isl.h * 0.72);
        ctx.quadraticCurveTo(isl.x + isl.w * 0.78, y - isl.h * 0.92, isl.x + isl.w, y + 8);
        ctx.closePath();
        ctx.fill();

        if (isl.lighthouse) {
          const lx = isl.x + isl.w * 0.48;
          const ly = y - isl.h * 0.8;
          ctx.fillStyle = "#e8dfc8";
          ctx.fillRect(lx - 5, ly - 32, 10, 34);
          ctx.fillStyle = "#b84434";
          ctx.fillRect(lx - 5, ly - 22, 10, 8);
          ctx.fillStyle = "#ffdd88";
          ctx.beginPath();
          ctx.arc(lx, ly - 34, 4, 0, Math.PI * 2);
          ctx.fill();
          // Rotating beam
          const beamW = 80 + Math.sin(this.time * 2.2) * 50;
          ctx.fillStyle = "rgba(255, 232, 150, 0.14)";
          ctx.beginPath();
          ctx.moveTo(lx, ly - 34);
          ctx.lineTo(lx - beamW, ly - 52);
          ctx.lineTo(lx - beamW, ly - 16);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }

    drawFronts(ctx) {
      for (const f of this.fronts) {
        const isHigh = f.type === "high";
        const g = ctx.createLinearGradient(f.x - f.w / 2, 0, f.x + f.w / 2, 0);
        if (isHigh) {
          g.addColorStop(0, "rgba(255, 160, 62, 0)");
          g.addColorStop(0.5, "rgba(255, 160, 62, 0.22)");
          g.addColorStop(1, "rgba(255, 160, 62, 0)");
        } else {
          g.addColorStop(0, "rgba(74, 214, 224, 0)");
          g.addColorStop(0.5, "rgba(74, 214, 224, 0.22)");
          g.addColorStop(1, "rgba(74, 214, 224, 0)");
        }
        ctx.fillStyle = g;
        ctx.fillRect(f.x - f.w / 2, HUD_H, f.w, DECK_Y - HUD_H);

        // Directional wind chevron streaks
        ctx.strokeStyle = isHigh ? "rgba(255, 204, 128, 0.52)" : "rgba(138, 240, 248, 0.52)";
        ctx.lineWidth = 2;
        const dir = isHigh ? -1 : 1;
        for (let i = 0; i < 4; i++) {
          const cy = ((HUD_H + 60 + i * 90 + (this.time * 95 * dir)) % (DECK_Y - HUD_H - 40));
          const drawY = HUD_H + 20 + (cy < 0 ? cy + (DECK_Y - HUD_H - 40) : cy);
          ctx.beginPath();
          ctx.moveTo(f.x - 16, drawY + dir * -7);
          ctx.lineTo(f.x, drawY + dir * 7);
          ctx.lineTo(f.x + 16, drawY + dir * -7);
          ctx.stroke();
        }

        // Tag label
        ctx.font = "700 13px 'Trebuchet MS', sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = isHigh ? "#ffd596" : "#a6f6ff";
        ctx.fillText(isHigh ? "HIGH PSI ▲" : "LOW PSI ▼", f.x, HUD_H + 34);
      }
    }

    drawWaveLayer(ctx, layer, fillColor, foamColor, foamAlpha) {
      ctx.beginPath();
      ctx.moveTo(0, DECK_Y);
      for (let x = 0; x <= W; x += 24) {
        ctx.lineTo(x, this.waveHeight(x, layer));
      }
      ctx.lineTo(W, DECK_Y);
      ctx.closePath();
      ctx.fillStyle = fillColor;
      ctx.fill();

      // Whitecap crest line
      ctx.save();
      ctx.globalAlpha = foamAlpha;
      ctx.strokeStyle = foamColor;
      ctx.lineWidth = layer === 2 ? 3.5 : 2;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 24) {
        const y = this.waveHeight(x, layer);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    drawGalleon(ctx) {
      const s = this.ship;
      if (this.invuln > 0 && Math.floor(this.time * 14) % 2 === 0) {
        ctx.save();
        ctx.globalAlpha = 0.45;
      } else {
        ctx.save();
      }

      ctx.translate(s.x, s.y);
      ctx.rotate(s.pitch);

      // Soft steam/aether lift glow when flying high under pressure
      if (this.pressure > 60 || this.calmTimer > 0) {
        const liftA = this.calmTimer > 0 ? 0.35 : (this.pressure - 60) / 140;
        const glow = ctx.createRadialGradient(0, 18, 6, 0, 22, 62);
        glow.addColorStop(0, this.calmTimer > 0 ? `rgba(130, 248, 255, ${liftA})` : `rgba(255, 194, 108, ${liftA})`);
        glow.addColorStop(1, "rgba(255, 194, 108, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.ellipse(0, 22, 62, 26, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Relief shockwave ring
      if (this.reliefFlash > 0) {
        const p = 1 - this.reliefFlash / 0.6;
        ctx.strokeStyle = `rgba(220, 255, 248, ${(1 - p) * 0.85})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, -18, 42 + p * 230, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Rigging cables
      ctx.strokeStyle = "rgba(42, 26, 16, 0.72)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-26, -82);
      ctx.lineTo(68, -22);
      ctx.moveTo(16, -72);
      ctx.lineTo(-56, -24);
      ctx.moveTo(-26, -82);
      ctx.lineTo(-58, -22);
      ctx.stroke();

      // Rear Mast & Main Mast
      ctx.fillStyle = "#5c361d";
      ctx.fillRect(-30, -92, 6, 78);
      ctx.fillRect(10, -80, 6, 66);

      // Brass smokestack / boiler vent
      ctx.fillStyle = "#3a2d24";
      ctx.fillRect(10, -68, 12, 34);
      ctx.fillStyle = this.pressure > 82 ? "#e8543d" : "#d8a448";
      ctx.fillRect(8, -70, 16, 6);

      // Billowing Cloth Sails (respond directly to manometer pressure!)
      const b = s.sailBillow;
      const drawSail = (mx, topY, botY, width) => {
        ctx.fillStyle = "#f4e9d0";
        ctx.beginPath();
        ctx.moveTo(mx, topY);
        ctx.quadraticCurveTo(mx + width * b, (topY + botY) * 0.5, mx, botY);
        ctx.quadraticCurveTo(mx + width * 0.25 * b, (topY + botY) * 0.5, mx, topY);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#b89f74";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      };
      drawSail(-24, -84, -28, 44);
      drawSail(16, -72, -30, 32);

      // Red Pennant Flag waving at top mast
      ctx.fillStyle = this.inTrim ? "#38c69a" : "#d84836";
      ctx.beginPath();
      ctx.moveTo(-27, -92);
      ctx.lineTo(-52 - Math.sin(this.time * 10) * 4, -86);
      ctx.lineTo(-27, -80);
      ctx.closePath();
      ctx.fill();

      // Bowsprit
      ctx.strokeStyle = "#6c4223";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(42, -10);
      ctx.lineTo(74, -25);
      ctx.stroke();

      // Hull body (rich mahogany galleon silhouette)
      const hullGrad = ctx.createLinearGradient(0, -28, 0, 22);
      hullGrad.addColorStop(0, "#7b4826");
      hullGrad.addColorStop(0.55, "#593118");
      hullGrad.addColorStop(1, "#331a0c");
      ctx.fillStyle = hullGrad;
      ctx.beginPath();
      ctx.moveTo(-60, -26);
      ctx.lineTo(-42, -26);
      ctx.lineTo(-34, -14);
      ctx.lineTo(38, -14);
      ctx.lineTo(54, -20);
      ctx.quadraticCurveTo(46, 14, 18, 20);
      ctx.lineTo(-38, 20);
      ctx.quadraticCurveTo(-58, 12, -60, -26);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "#261208";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Brass Trim Band along Hull
      ctx.strokeStyle = this.inTrim ? "#ffe28a" : "#c89038";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-54, -4);
      ctx.lineTo(44, -6);
      ctx.stroke();

      // Gunports with warm boiler glow proportional to pressure
      const glowHue = this.pressure > 82 ? "#ff5238" : "#ffae42";
      for (let i = -28; i <= 26; i += 18) {
        ctx.fillStyle = "#1c0f08";
        ctx.fillRect(i - 4, 2, 8, 8);
        ctx.fillStyle = glowHue;
        ctx.globalAlpha = 0.25 + (this.pressure / 100) * 0.72;
        ctx.fillRect(i - 2, 4, 4, 4);
        ctx.globalAlpha = 1;
      }

      // Stern Lantern
      ctx.fillStyle = this.inTrim ? "#9effcf" : "#ffd87a";
      ctx.beginPath();
      ctx.arc(-56, -32, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Diegetic Mini Pressure Wheel on the deck
      ctx.save();
      ctx.translate(-8, -18);
      ctx.rotate(s.wheelAngle);
      ctx.strokeStyle = "#e0b052";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-8, 0); ctx.lineTo(8, 0);
      ctx.moveTo(0, -8); ctx.lineTo(0, 8);
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    }

    drawHazards(ctx) {
      for (const h of this.hazards) {
        ctx.save();
        ctx.translate(h.x, h.y);

        if (h.kind === "mine") {
          // Iron Naval Mine with red warning pulse
          ctx.fillStyle = "#2b323a";
          ctx.beginPath();
          ctx.arc(0, 0, 19, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#161a1e";
          ctx.lineWidth = 2.5;
          ctx.stroke();
          // Spikes
          for (let a = 0; a < 8; a++) {
            const ang = (a / 8) * Math.PI * 2 + this.time * 0.35;
            ctx.fillStyle = "#3f4954";
            ctx.beginPath();
            ctx.moveTo(Math.cos(ang - 0.16) * 16, Math.sin(ang - 0.16) * 16);
            ctx.lineTo(Math.cos(ang) * 27, Math.sin(ang) * 27);
            ctx.lineTo(Math.cos(ang + 0.16) * 16, Math.sin(ang + 0.16) * 16);
            ctx.closePath();
            ctx.fill();
          }
          const pulse = 0.55 + 0.45 * Math.sin(this.time * 8 + h.phase);
          ctx.fillStyle = `rgba(255, 76, 56, ${pulse})`;
          ctx.beginPath();
          ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (h.kind === "bird") {
          // Dark Storm Gull / Squall Drone
          const flap = Math.sin(this.time * 14 + h.phase) * 14;
          ctx.strokeStyle = "#1e2734";
          ctx.lineWidth = 5;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(-24, flap);
          ctx.quadraticCurveTo(-8, -12, 0, 0);
          ctx.quadraticCurveTo(8, -12, 24, flap);
          ctx.stroke();
          ctx.fillStyle = "#d95b43";
          ctx.beginPath();
          ctx.arc(0, 0, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffe58a";
          ctx.beginPath();
          ctx.moveTo(-7, -1); ctx.lineTo(-16, 2); ctx.lineTo(-7, 5); ctx.closePath(); ctx.fill();
        } else if (h.kind === "reef") {
          // Jagged Sea Crag
          ctx.fillStyle = "#2b3840";
          ctx.beginPath();
          ctx.moveTo(-28, 30);
          ctx.lineTo(-16, -24);
          ctx.lineTo(-4, -12);
          ctx.lineTo(8, -32);
          ctx.lineTo(24, -8);
          ctx.lineTo(30, 30);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = "rgba(210, 238, 242, 0.35)";
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (h.kind === "buoy") {
          // Floating Tesla Storm Buoy
          ctx.fillStyle = "#5c2a2a";
          ctx.beginPath();
          ctx.arc(0, 0, 17, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#d9a44a";
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.fillStyle = "#ffec7a";
          ctx.beginPath();
          ctx.arc(0, 0, 6 + Math.sin(this.time * 12) * 2, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }
    }

    drawPickups(ctx) {
      for (const p of this.pickups) {
        ctx.save();
        ctx.translate(p.x, p.y);
        const bob = 1 + Math.sin(this.time * 6 + p.phase) * 0.08;
        ctx.scale(bob, bob);

        if (p.kind === "coin") {
          // Brass Compass Coin
          ctx.fillStyle = "rgba(255, 224, 120, 0.25)";
          ctx.beginPath(); ctx.arc(0, 0, 21, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#f2c354";
          ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = "#8a5a14";
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.fillStyle = "#fff5cc";
          ctx.beginPath();
          ctx.moveTo(0, -7); ctx.lineTo(4, 0); ctx.lineTo(0, 7); ctx.lineTo(-4, 0);
          ctx.closePath(); ctx.fill();
        } else if (p.kind === "aether") {
          // Cyan Aether Orb (calms the manometer band!)
          ctx.fillStyle = "rgba(120, 240, 255, 0.28)";
          ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#5ee6f5";
          ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          // Repair Oak Crate
          ctx.fillStyle = "#6e4323";
          roundRectPath(ctx, -14, -14, 28, 28, 5);
          ctx.fill();
          ctx.strokeStyle = "#e0b052";
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.fillStyle = "#7cf2b4";
          ctx.fillRect(-3, -8, 6, 16);
          ctx.fillRect(-8, -3, 16, 6);
        }

        ctx.restore();
      }
    }

    drawParticles(ctx) {
      for (const p of this.particles) {
        const a = clamp(p.life / p.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const t of this.texts) {
        const a = clamp(t.life / t.maxLife, 0, 1);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.font = `800 ${t.size}px Georgia, serif`;
        ctx.textAlign = "center";
        ctx.strokeStyle = "rgba(12, 8, 4, 0.85)";
        ctx.lineWidth = 4;
        ctx.strokeText(t.text, t.x, t.y);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, t.x, t.y);
        ctx.restore();
      }
    }

    // -----------------------------------------------------------------
    // Lower Brass Instrument Deck & Signature Manometer Gauge
    // -----------------------------------------------------------------
    drawInstrumentDeck(ctx) {
      const h = H - DECK_Y;
      // Dark mahogany & riveted brass control panel
      const deckGrad = ctx.createLinearGradient(0, DECK_Y, 0, H);
      deckGrad.addColorStop(0, "#4a2e1a");
      deckGrad.addColorStop(0.08, "#2d1a0f");
      deckGrad.addColorStop(1, "#180d07");
      ctx.fillStyle = deckGrad;
      ctx.fillRect(0, DECK_Y, W, h);

      // Top brass rail separator
      const railGrad = ctx.createLinearGradient(0, DECK_Y, 0, DECK_Y + 12);
      railGrad.addColorStop(0, "#f5d78e");
      railGrad.addColorStop(0.5, "#b8822e");
      railGrad.addColorStop(1, "#4f3210");
      ctx.fillStyle = railGrad;
      ctx.fillRect(0, DECK_Y, W, 10);

      // Decorative rivets
      for (let rx = 28; rx < W; rx += 64) {
        ctx.fillStyle = "#d9ab56";
        ctx.beginPath(); ctx.arc(rx, DECK_Y + 20, 3, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(rx, H - 14, 3, 0, Math.PI * 2); ctx.fill();
      }

      // 1. Left Control Buttons: PUMP & VENT
      this.drawConsoleButton(
        ctx,
        UI.pumpBtn,
        "PUMP ▲",
        "W / ↑ / SPACE",
        this.isPumping,
        "#e08b36",
        "#6e3410"
      );
      this.drawConsoleButton(
        ctx,
        UI.ventBtn,
        "VENT ▼",
        "S / ↓ / R-CLICK",
        this.isVenting,
        "#46aeb8",
        "#15464c"
      );

      // 2. Centerpiece: Glass U-Tube Manometer + Horizontal Scale + Sweet Spot Band
      this.drawManometerCenter(ctx);

      // 3. Right Control: Emergency Relief Valve
      const ready = this.reliefCooldown <= 0;
      const cdFrac = clamp(this.reliefCooldown / this.reliefMaxCooldown, 0, 1);
      this.drawConsoleButton(
        ctx,
        UI.reliefBtn,
        ready ? "RELIEF" : `${this.reliefCooldown.toFixed(1)}s`,
        ready ? "KEY [E] · CLEAR" : "RECHARGING",
        this.reliefFlash > 0.25,
        ready ? "#47b59a" : "#5a5a5a",
        ready ? "#1c4a3e" : "#2e2e2e",
        cdFrac
      );
    }

    drawConsoleButton(ctx, r, title, sub, active, topCol, botCol, progress = 0) {
      ctx.save();
      const pressY = active ? 3 : 0;

      // Brass recess shadow
      ctx.fillStyle = "#120905";
      roundRectPath(ctx, r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16);
      ctx.fill();

      // Main button plate
      const g = ctx.createLinearGradient(0, r.y + pressY, 0, r.y + r.h + pressY);
      g.addColorStop(0, active ? "#ffe6a8" : topCol);
      g.addColorStop(1, botCol);
      ctx.fillStyle = g;
      roundRectPath(ctx, r.x, r.y + pressY, r.w, r.h - pressY, 12);
      ctx.fill();

      // Cooldown fill bar if provided
      if (progress > 0) {
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
        roundRectPath(ctx, r.x, r.y + pressY, r.w * progress, r.h - pressY, 12);
        ctx.fill();
      }

      ctx.strokeStyle = active ? "#fff2c6" : "#d9ab56";
      ctx.lineWidth = 3;
      roundRectPath(ctx, r.x, r.y + pressY, r.w, r.h - pressY, 12);
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = active ? "#2b1608" : "#fff4dc";
      ctx.font = "800 22px Georgia, serif";
      ctx.fillText(title, r.x + r.w / 2, r.y + pressY + 52);

      ctx.fillStyle = active ? "#472914" : "rgba(255, 240, 206, 0.82)";
      ctx.font = "700 13px 'Trebuchet MS', sans-serif";
      ctx.fillText(sub, r.x + r.w / 2, r.y + pressY + 84);
      ctx.restore();
    }

    drawManometerCenter(ctx) {
      const gx = 508;
      const gy = 532;
      const gw = 492;
      const gh = 156;

      // Brass instrument housing plate
      ctx.fillStyle = "#160d07";
      roundRectPath(ctx, gx - 6, gy - 6, gw + 12, gh + 12, 16);
      ctx.fill();
      const bg = ctx.createLinearGradient(0, gy, 0, gy + gh);
      bg.addColorStop(0, "#3d2817");
      bg.addColorStop(1, "#1e120a");
      ctx.fillStyle = bg;
      roundRectPath(ctx, gx, gy, gw, gh, 12);
      ctx.fill();
      ctx.strokeStyle = this.inTrim ? "#5ce0ad" : this.pressure > 82 || this.pressure < 18 ? "#ff684a" : "#d6a44b";
      ctx.lineWidth = 3;
      roundRectPath(ctx, gx, gy, gw, gh, 12);
      ctx.stroke();

      // Title + Ambient Barometer Status
      ctx.font = "800 13px Georgia, serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "#f2cf84";
      ctx.fillText("STEAM MANOMETER · ΔP", gx + 20, gy + 26);

      ctx.textAlign = "right";
      ctx.fillStyle = this.calmTimer > 0 ? "#88f4ff" : this.ambientForce > 9 ? "#ffb46a" : this.ambientForce < -9 ? "#82ebf5" : "#cfd6c4";
      ctx.font = "700 12px 'Trebuchet MS', sans-serif";
      ctx.fillText(this.ambientLabel, gx + gw - 20, gy + 26);

      // Horizontal Glass Manometer Tube
      const tx = gx + 24;
      const ty = gy + 48;
      const tw = gw - 166;
      const th = 42;

      // Tube dark interior
      ctx.fillStyle = "#0e1518";
      roundRectPath(ctx, tx, ty, tw, th, 21);
      ctx.fill();

      // Red danger caps on left (stall) and right (overpressure)
      ctx.fillStyle = "rgba(217, 68, 54, 0.35)";
      roundRectPath(ctx, tx, ty, tw * 0.16, th, 21);
      ctx.fill();
      roundRectPath(ctx, tx + tw * 0.84, ty, tw * 0.16, th, 21);
      ctx.fill();

      // Moving Green "TRIM" Sweet-Spot Band
      const bStart = clamp((this.targetCenter - this.targetWidth / 2) / 100, 0, 1);
      const bEnd = clamp((this.targetCenter + this.targetWidth / 2) / 100, 0, 1);
      const bandX = tx + tw * bStart;
      const bandW = tw * (bEnd - bStart);
      ctx.fillStyle = this.inTrim ? "rgba(72, 224, 162, 0.38)" : "rgba(72, 224, 162, 0.22)";
      ctx.fillRect(bandX, ty + 2, bandW, th - 4);
      ctx.strokeStyle = this.inTrim ? "#7affc8" : "#44ba8a";
      ctx.lineWidth = 2;
      ctx.strokeRect(bandX, ty + 2, bandW, th - 4);

      // Pressurized Mercury / Amber Liquid Column
      const fillFrac = clamp(this.displayPressure / 100, 0, 1);
      const fillW = Math.max(12, tw * fillFrac);
      const liqGrad = ctx.createLinearGradient(tx, ty, tx + fillW, ty);
      if (this.pressure > 82 || this.pressure < 18) {
        liqGrad.addColorStop(0, "#b83226");
        liqGrad.addColorStop(1, "#ff7854");
      } else if (this.inTrim) {
        liqGrad.addColorStop(0, "#1d856a");
        liqGrad.addColorStop(1, "#6df2c0");
      } else {
        liqGrad.addColorStop(0, "#9e621d");
        liqGrad.addColorStop(1, "#f7c45e");
      }
      ctx.save();
      roundRectPath(ctx, tx + 2, ty + 4, tw - 4, th - 8, 17);
      ctx.clip();
      ctx.fillStyle = liqGrad;
      ctx.fillRect(tx, ty + 4, fillW + this.liquidSlosh * 0.4, th - 8);

      // Rising micro-bubbles inside the manometer liquid
      ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
      for (const b of this.bubbles) {
        const bx = tx + b.x * fillW;
        const by = ty + 6 + b.y * (th - 12);
        ctx.beginPath();
        ctx.arc(bx, by, b.r * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Meniscus vertical indicator line + needle triangle
      const nx = tx + tw * fillFrac;
      ctx.fillStyle = "#fff8e0";
      ctx.fillRect(nx - 2, ty - 4, 4, th + 8);
      ctx.beginPath();
      ctx.moveTo(nx, ty - 2);
      ctx.lineTo(nx - 6, ty - 11);
      ctx.lineTo(nx + 6, ty - 11);
      ctx.closePath();
      ctx.fill();

      // Glass specular highlight
      ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
      roundRectPath(ctx, tx + 8, ty + 5, tw - 16, 10, 5);
      ctx.fill();

      // Outer brass tube rim
      ctx.strokeStyle = "#d9ab56";
      ctx.lineWidth = 2.5;
      roundRectPath(ctx, tx, ty, tw, th, 21);
      ctx.stroke();

      // Scale ticks (0..100 PSI)
      ctx.fillStyle = "#d8c49a";
      ctx.font = "700 11px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      for (let v = 0; v <= 100; v += 25) {
        const vx = tx + (tw * v) / 100;
        ctx.fillRect(vx - 1, ty + th + 3, 2, 6);
        ctx.fillText(String(v), vx, ty + th + 21);
      }

      // Trim Multiplier & Hint Strip
      ctx.textAlign = "left";
      ctx.font = "700 13px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = this.inTrim ? "#78ffcb" : "#e3d3ae";
      ctx.fillText(
        this.inTrim
          ? `● IN TRIM  ·  COMBO ×${this.combo}`
          : this.pressure > this.targetCenter
          ? "▲ TOO HIGH · VENT (S / ↓)"
          : "▼ TOO LOW · PUMP (W / ↑)",
        tx + 2,
        gy + gh - 18
      );

      // Right Circular Analog Dial Readout
      const dx = gx + gw - 74;
      const dy = gy + 90;
      const dr = 52;
      ctx.fillStyle = "#f2e7ca";
      ctx.beginPath(); ctx.arc(dx, dy, dr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#c9963c";
      ctx.lineWidth = 6;
      ctx.stroke();

      // Sweet-spot arc on circular dial
      const startA = Math.PI * 0.75;
      const sweep = Math.PI * 1.5;
      ctx.strokeStyle = "#2fa87d";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(dx, dy, dr - 11, startA + sweep * bStart, startA + sweep * bEnd);
      ctx.stroke();

      // Needle
      const nAng = startA + sweep * fillFrac;
      ctx.strokeStyle = "#8c2218";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + Math.cos(nAng) * (dr - 13), dy + Math.sin(nAng) * (dr - 13));
      ctx.stroke();

      ctx.fillStyle = "#3a2414";
      ctx.beginPath(); ctx.arc(dx, dy, 5, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = "#2d1a0d";
      ctx.font = "800 18px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText(Math.round(this.displayPressure), dx, dy + 28);
      ctx.font = "700 9px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#6e4c2a";
      ctx.fillText("PSI", dx, dy + 39);
    }

    // -----------------------------------------------------------------
    // Top Minimal HUD Strip
    // -----------------------------------------------------------------
    drawTopHUD(ctx, pal) {
      ctx.fillStyle = "rgba(16, 12, 10, 0.74)";
      ctx.fillRect(0, 0, W, HUD_H);
      ctx.fillStyle = "#c8943d";
      ctx.fillRect(0, HUD_H - 2, W, 2);

      // Left: Hull Integrity Shields
      ctx.font = "700 12px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#d9c294";
      ctx.textAlign = "left";
      ctx.fillText("HULL", 24, 24);
      for (let i = 0; i < this.maxHull; i++) {
        const px = 24 + i * 32;
        const intact = i < this.hull;
        ctx.fillStyle = intact ? "#e5a640" : "rgba(255,255,255,0.14)";
        roundRectPath(ctx, px, 30, 24, 14, 4);
        ctx.fill();
        ctx.strokeStyle = intact ? "#fff0be" : "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Score & Voyage Distance (tabular monospace numbers)
      ctx.font = "700 11px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#c7b286";
      ctx.fillText("SCORE", 184, 22);
      ctx.fillText("DISTANCE", 344, 22);
      ctx.fillText("BEST", 514, 22);

      ctx.font = "800 22px ui-monospace, Consolas, monospace";
      ctx.fillStyle = "#fff4d8";
      ctx.fillText(Math.floor(this.score).toLocaleString(), 184, 46);
      ctx.fillText(`${Math.floor(this.distance)} NM`, 344, 46);
      ctx.fillStyle = "#f0c869";
      ctx.fillText(Math.max(this.bestScore, Math.floor(this.score)).toLocaleString(), 514, 46);

      // Center-right: Current Weather Phase & League
      ctx.textAlign = "right";
      ctx.font = "700 11px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#b5d6dc";
      ctx.fillText(`LEAGUE ${this.league}  ·  ${pal.name}`, 1126, 26);

      ctx.font = "700 14px Georgia, serif";
      ctx.fillStyle = this.inTrim ? "#7affcb" : "#f2d28b";
      ctx.fillText(`TRIM ×${this.combo}  ·  A/D TRIM`, 1126, 46);

      // Sound & Pause mini brass buttons
      this.drawMiniIconBtn(ctx, UI.muteBtn, this.sound.muted ? "🔇" : "🔊");
      this.drawMiniIconBtn(ctx, UI.pauseBtn, this.state === STATE.PAUSED ? "▶" : "❚❚");
    }

    drawMiniIconBtn(ctx, r, glyph) {
      ctx.fillStyle = "#332013";
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 7);
      ctx.fill();
      ctx.strokeStyle = "#c9963e";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = "#f6e5be";
      ctx.font = "700 16px 'Segoe UI Symbol', 'Trebuchet MS', sans-serif";
      ctx.fillText(glyph, r.x + r.w / 2, r.y + 23);
    }

    // -----------------------------------------------------------------
    // Clean Diegetic Overlays (Title / Pause / Game Over)
    // -----------------------------------------------------------------
    drawTitleOverlay(ctx) {
      ctx.fillStyle = "rgba(8, 18, 26, 0.34)";
      ctx.fillRect(0, HUD_H, W, DECK_Y - HUD_H);

      // Brass nameplate card
      const cx = W / 2;
      const cw = 680;
      const ch = 310;
      const cx0 = cx - cw / 2;
      const cy0 = 152;

      ctx.fillStyle = "rgba(24, 15, 10, 0.86)";
      roundRectPath(ctx, cx0, cy0, cw, ch, 20);
      ctx.fill();
      ctx.strokeStyle = "#e0b158";
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "800 50px Georgia, serif";
      ctx.fillStyle = "#fae2a0";
      ctx.fillText("GALLEON MANOMETER", cx, cy0 + 82);

      ctx.font = "700 18px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#d9ecf0";
      ctx.fillText("Balance boiler steam pressure in the green trim band across shifting seas.", cx, cy0 + 124);

      ctx.font = "700 15px ui-monospace, Consolas, monospace";
      ctx.fillStyle = "#f0c97a";
      ctx.fillText("W / ↑ / SPACE : PUMP    ·    S / ↓ : VENT    ·    A / D : TRIM    ·    E : RELIEF", cx, cy0 + 168);

      ctx.font = "700 14px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#98e8cc";
      ctx.fillText("High pressure lifts you over mines · Low pressure ducks under sky squalls", cx, cy0 + 200);

      // Start button
      this.drawOverlayBtn(ctx, UI.startBtn, "LAUNCH VOYAGE", "#e3a43b", "#8a5216");
    }

    drawPauseOverlay(ctx) {
      ctx.fillStyle = "rgba(6, 12, 18, 0.56)";
      ctx.fillRect(0, 0, W, H);

      const cw = 420;
      const ch = 264;
      ctx.fillStyle = "rgba(26, 16, 10, 0.94)";
      roundRectPath(ctx, W / 2 - cw / 2, 224, cw, ch, 18);
      ctx.fill();
      ctx.strokeStyle = "#e0b158";
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "800 38px Georgia, serif";
      ctx.fillStyle = "#fae2a0";
      ctx.fillText("VOYAGE PAUSED", W / 2, 286);

      this.drawOverlayBtn(ctx, UI.resumeBtn, "RESUME", "#3db58e", "#195c47");
      this.drawOverlayBtn(ctx, UI.restartBtn, "RESTART VOYAGE", "#8d5824", "#4f2e10");
    }

    drawGameOverOverlay(ctx) {
      ctx.fillStyle = "rgba(8, 12, 18, 0.6)";
      ctx.fillRect(0, HUD_H, W, DECK_Y - HUD_H);

      const cw = 560;
      const ch = 368;
      const x0 = W / 2 - cw / 2;
      const y0 = 136;

      ctx.fillStyle = "rgba(24, 15, 10, 0.94)";
      roundRectPath(ctx, x0, y0, cw, ch, 20);
      ctx.fill();
      ctx.strokeStyle = this.newRecord ? "#7affcb" : "#e0b158";
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "800 40px Georgia, serif";
      ctx.fillStyle = "#ffb196";
      ctx.fillText("VOYAGE ENDED", W / 2, y0 + 62);

      if (this.newRecord) {
        ctx.font = "800 14px 'Trebuchet MS', sans-serif";
        ctx.fillStyle = "#7affcb";
        ctx.fillText("★ NEW CAPTAIN'S RECORD! ★", W / 2, y0 + 90);
      }

      const trimPct = this.runTime > 0 ? Math.round((this.trimTotalTime / this.runTime) * 100) : 0;
      const stats = [
        ["SCORE", Math.floor(this.score).toLocaleString()],
        ["BEST SCORE", this.bestScore.toLocaleString()],
        ["DISTANCE", `${Math.floor(this.distance)} NM`],
        ["TRIMMED", `${trimPct}%  (×${this.maxCombo})`],
      ];

      ctx.font = "700 13px 'Trebuchet MS', sans-serif";
      stats.forEach((row, i) => {
        const col = i % 2;
        const r = Math.floor(i / 2);
        const sx = W / 2 + (col === 0 ? -125 : 125);
        const sy = y0 + 138 + r * 72;
        ctx.fillStyle = "#c9b386";
        ctx.fillText(row[0], sx, sy);
        ctx.font = "800 26px ui-monospace, Consolas, monospace";
        ctx.fillStyle = "#fff2cf";
        ctx.fillText(row[1], sx, sy + 30);
        ctx.font = "700 13px 'Trebuchet MS', sans-serif";
      });

      this.drawOverlayBtn(ctx, UI.retryBtn, "SET SAIL AGAIN", "#e3a43b", "#8a5216");
    }

    drawOverlayBtn(ctx, r, label, topCol, botCol) {
      const hover = hitRect(this.pointer.x, this.pointer.y, r);
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, hover ? "#ffe296" : topCol);
      g.addColorStop(1, botCol);
      ctx.fillStyle = g;
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.strokeStyle = hover ? "#ffffff" : "#f5d78e";
      ctx.lineWidth = 2.8;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = hover ? "#2b1608" : "#fff7e2";
      ctx.font = "800 21px Georgia, serif";
      ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + 8);
    }
  }

  // Boot the game once DOM is ready
  const canvas = document.getElementById("gameCanvas");
  if (canvas) {
    new GalleonManometer(canvas);
  }
})();

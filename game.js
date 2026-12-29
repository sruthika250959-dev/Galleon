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

  // Underwater sunken-galleon depth zones cycled smoothly as distance grows
  const PHASES = [
    {
      name: "SUNLIT SHALLOWS",
      skyTop: [6, 48, 76],
      skyMid: [10, 92, 114],
      skyBot: [18, 142, 152],
      sunColor: "#9efbf4",
      sunGlow: "rgba(92, 242, 232, 0.34)",
      cloudColor: "rgba(114, 234, 232, 0.14)",
      seaFar: [8, 66, 86],
      seaMid: [6, 48, 66],
      seaNear: [4, 28, 42],
      foam: "rgba(128, 248, 242, 0.58)",
      stars: 0.45,
      stormIntensity: 0.0,
    },
    {
      name: "TEAL KELP TRENCH",
      skyTop: [4, 34, 58],
      skyMid: [8, 76, 94],
      skyBot: [14, 118, 128],
      sunColor: "#78f5ec",
      sunGlow: "rgba(56, 224, 214, 0.30)",
      cloudColor: "rgba(74, 210, 214, 0.12)",
      seaFar: [7, 54, 72],
      seaMid: [5, 38, 54],
      seaNear: [3, 22, 34],
      foam: "rgba(96, 242, 232, 0.52)",
      stars: 0.65,
      stormIntensity: 0.25,
    },
    {
      name: "TWILIGHT WRECKAGE",
      skyTop: [3, 20, 40],
      skyMid: [6, 48, 70],
      skyBot: [12, 86, 102],
      sunColor: "#54e4dc",
      sunGlow: "rgba(42, 204, 200, 0.26)",
      cloudColor: "rgba(62, 180, 194, 0.11)",
      seaFar: [5, 38, 56],
      seaMid: [4, 26, 40],
      seaNear: [2, 16, 28],
      foam: "rgba(82, 232, 226, 0.48)",
      stars: 0.85,
      stormIntensity: 0.55,
    },
    {
      name: "ABYSSAL DEPTHS",
      skyTop: [2, 12, 26],
      skyMid: [4, 32, 50],
      skyBot: [8, 62, 78],
      sunColor: "#42dcd4",
      sunGlow: "rgba(53, 224, 216, 0.24)",
      cloudColor: "rgba(53, 210, 214, 0.10)",
      seaFar: [4, 26, 42],
      seaMid: [3, 18, 30],
      seaNear: [2, 11, 20],
      foam: "rgba(72, 228, 220, 0.44)",
      stars: 1.0,
      stormIntensity: 0.88,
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
      // Multi-layer animated underwater bubbles (varied position, size, speed & sway)
      this.ambientBubbles = Array.from({ length: 54 }, (_, i) => this.createBubble(true, i));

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

      // Player Diver Character (explicit position, size, speed, realistic gravity & jump)
      this.player = {
        x: 340,              // Center X position in world
        y: DECK_Y - 12 - 34, // Start resting cleanly on the solid seabed deck
        width: 44,           // Bounding & sprite width (px)
        height: 68,          // Bounding & sprite height (px)
        speed: 320,          // Horizontal move speed (px/s)
        vx: 0,               // Horizontal velocity (px/s)
        vy: 0,               // Vertical velocity (px/s)
        gravity: 1180,       // Consistent downward gravity (px/s^2)
        fallGravityMult: 1.28, // Snappier natural fall curve past jump apex
        maxFallSpeed: 760,   // Terminal falling velocity (px/s)
        jumpStrength: -560,  // One-shot jump impulse (~133px peak height)
        coyoteTimer: 0,      // Tiny grace window after stepping off a ledge edge
        jumpBuffer: 0,       // Brief input buffer right before landing
        jumpsUsed: 0,        // Prevents any continuous/double jumping while airborne
        facing: 1,           // 1 = right, -1 = left
        grounded: true,      // True only when resting on a solid surface
        activePlatformId: null, // ID of wooden platform currently supporting player
        dropThroughTimer: 0, // Brief grace timer when dropping down through a plank ledge
        pitch: 0,            // Dynamic tilt
        swimCycle: 0,        // Animated leg/arm phase
        pumpAnim: 0,
        ventAnim: 0,
      };
      // Alias kept strictly in sync for any legacy references
      this.ship = this.player;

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
      this.addFloatingText(this.player.x, this.player.y - 58, "DIVE IN!", "#9efbf4", 24);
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
        // Trigger player jump on fresh Space or Up Arrow press during gameplay
        if ((code === "Space" || code === "ArrowUp") && !e.repeat && this.state === STATE.PLAYING) {
          this.player.jumpBuffer = 0.14;
          this.tryJump();
        }
      });

      window.addEventListener("keyup", (e) => {
        this.keys.delete(e.code);
        // Variable jump height cut when releasing jump early (never allows airborne re-jump)
        if (
          (e.code === "Space" || e.code === "ArrowUp") &&
          this.state === STATE.PLAYING &&
          this.player.vy < -220
        ) {
          this.player.vy *= 0.55;
        }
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
    // Solid Wooden Galleon Platforms (Single Source of Truth)
    // 4 reachable tiers inside each 1080px scrolling ship section:
    //   Tier 1 Cargo Deck:     DECK_Y - 82  (422)
    //   Tier 2 Gun Deck Beam:  DECK_Y - 162 (342)
    //   Tier 3 Rigging Walk:   DECK_Y - 242 (262)
    //   Tier 4 Captain Bridge: DECK_Y - 318 (186)
    // Step heights (76–82px) sit comfortably inside ~133px jump apex.
    // -----------------------------------------------------------------
    getSolidPlatforms() {
      const chunkW = 1080;
      const blueprint = [
        { ox: 20,  w: 176, y: DECK_Y - 82,  tier: 1, style: "cargo" },
        { ox: 215, w: 150, y: DECK_Y - 162, tier: 2, style: "beam" },
        { ox: 392, w: 142, y: DECK_Y - 242, tier: 3, style: "catwalk" },
        { ox: 425, w: 185, y: DECK_Y - 82,  tier: 1, style: "cargo" },
        { ox: 565, w: 162, y: DECK_Y - 318, tier: 4, style: "bridge" },
        { ox: 675, w: 148, y: DECK_Y - 162, tier: 2, style: "beam" },
        { ox: 855, w: 170, y: DECK_Y - 242, tier: 3, style: "catwalk" },
        { ox: 860, w: 168, y: DECK_Y - 82,  tier: 1, style: "cargo" },
      ];

      const scrollDist = this.worldScroll * 0.5;
      const scrollMod = scrollDist % chunkW;
      const startChunk = Math.floor(scrollDist / chunkW) - 1;
      const chunkCount = Math.ceil(W / chunkW) + 3;
      const plats = [];

      for (let c = 0; c < chunkCount; c++) {
        const chunkIdx = startChunk + c;
        const baseX = c * chunkW - scrollMod;
        for (let b = 0; b < blueprint.length; b++) {
          const bp = blueprint[b];
          const x = baseX + bp.ox;
          if (x + bp.w < -40 || x > W + 40) continue;
          plats.push({
            id: chunkIdx * 16 + b,
            idx: chunkIdx * 8 + b,
            x,
            y: bp.y,
            w: bp.w,
            h: 18,
            tier: bp.tier,
            style: bp.style,
          });
        }
      }
      return plats;
    }

    // -----------------------------------------------------------------
    // Player Jump Action (Space / Up Arrow — Solid Surfaces Only)
    // -----------------------------------------------------------------
    tryJump() {
      const p = this.player;
      // Strictly disallow jumping while airborne (one jump per solid landing)
      if ((p.grounded || p.coyoteTimer > 0) && p.jumpsUsed === 0) {
        p.vy = p.jumpStrength;
        p.grounded = false;
        p.coyoteTimer = 0;
        p.jumpBuffer = 0;
        p.jumpsUsed = 1;
        this.pressure = clamp(this.pressure + 4, 0, 100);
        this.sound.playPump(performance.now());
        this.spawnBurst(p.x, p.y + p.height * 0.48, "rgba(156, 255, 248, 0.85)", 9, 110);
      }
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

      // Clear nearby hazards with a shockwave burst of bubbles/steam!
      let cleared = 0;
      this.hazards = this.hazards.filter((h) => {
        const dist = Math.hypot(h.x - this.player.x, h.y - this.player.y);
        if (dist < 280) {
          cleared++;
          this.spawnBurst(h.x, h.y, "#e8f7f7", 14, 150);
          return false;
        }
        return true;
      });

      this.spawnBurst(this.player.x - this.player.facing * 14, this.player.y - 16, "#b8fffb", 24, 210);
      if (cleared > 0) {
        const bonus = cleared * 120;
        this.score += bonus;
        this.addFloatingText(this.player.x, this.player.y - 64, `SONAR CLEAR +${bonus}`, "#d7fff7", 22);
      } else {
        this.addFloatingText(this.player.x, this.player.y - 64, "PRESSURE EQUALIZED!", "#d7fff7", 20);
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
      this.spawnBurst(this.player.x, this.player.y, "#ff9d47", 18, 190);
      this.spawnBurst(this.player.x, this.player.y - 6, "#d4fffb", 12, 130);
      this.addFloatingText(this.player.x, this.player.y - 60, reason, "#ff8b72", 22);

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
        // Grounded diver walking steadily along the sunken seabed deck on title screen
        this.distance += dt * 4;
        this.worldScroll += dt * 65;
        this.player.x = W * 0.5 + Math.sin(this.time * 0.55) * 44;
        this.player.y = DECK_Y - 12 - this.player.height / 2;
        this.player.facing = 1;
        this.player.pitch = 0;
        this.player.swimCycle += dt * 6.8;
        this.player.grounded = true;
        this.pressure = 52 + Math.sin(this.time * 0.85) * 11;
        this.displayPressure = lerp(this.displayPressure, this.pressure, dt * 6);
        this.updateScenery(dt, 65);
        this.updateParticles(dt);
        if (Math.random() < dt * 7) {
          this.spawnSteam(this.player.x - 10, this.player.y - 22, -22, rand(-58, -28), 4.5, "rgba(182, 252, 248, 0.62)", 0.85);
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

      // 1. Controls (W / console pumps PSI; Space & ArrowUp jump strictly from solid surfaces)
      const pumpKey = this.keys.has("KeyW");
      const ventKey = this.keys.has("KeyS") || this.keys.has("ArrowDown");
      const leftKey = this.keys.has("KeyA") || this.keys.has("ArrowLeft");
      const rightKey = this.keys.has("KeyD") || this.keys.has("ArrowRight");

      this.isPumping = pumpKey || (this.pointer.active && this.pointer.mode === "pump");
      this.isVenting = ventKey || (this.pointer.active && this.pointer.mode === "vent");

      // Horizontal left/right movement using Arrow keys or A/D keys
      let moveDir = 0;
      if (leftKey) moveDir -= 1;
      if (rightKey) moveDir += 1;
      if (moveDir !== 0) {
        this.player.facing = moveDir;
      }
      const targetVx = moveDir * this.player.speed;
      this.player.vx = lerp(this.player.vx, targetVx, clamp(dt * 12, 0, 1));
      const minX = this.player.width / 2 + 10;
      const maxX = W - this.player.width / 2 - 10;
      this.player.x += this.player.vx * dt;
      if (this.player.x <= minX) {
        this.player.x = minX;
        if (this.player.vx < 0) this.player.vx = 0;
      } else if (this.player.x >= maxX) {
        this.player.x = maxX;
        if (this.player.vx > 0) this.player.vx = 0;
      }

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

      // Calculate ambient push from active hydro-current fronts
      let frontForce = 0;
      let label = this.calmTimer > 0 ? "AETHER CALM" : "STEADY DEEP CURRENT";
      for (const f of this.fronts) {
        f.x -= this.speed * 0.85 * dt;
        const dx = Math.abs(this.player.x - f.x);
        if (dx < f.w * 0.56) {
          frontForce += f.force;
          label = f.type === "high" ? "THERMAL UPDRAFT ▲" : "ABYSSAL DOWNDRAFT ▼";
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
        this.player.pumpAnim = Math.min(1, this.player.pumpAnim + dt * 7);
        this.sound.playPump(nowMs);
        if (Math.random() < dt * 18) {
          this.spawnSteam(
            this.player.x - this.player.facing * 14,
            this.player.y - 6,
            -this.speed * 0.28 + rand(-24, 24),
            rand(-95, -40),
            rand(3.5, 6.5),
            "rgba(162, 252, 248, 0.72)",
            0.55
          );
        }
      } else {
        this.player.pumpAnim = Math.max(0, this.player.pumpAnim - dt * 5);
      }

      if (this.isVenting) {
        accel -= 84;
        this.player.ventAnim = Math.min(1, this.player.ventAnim + dt * 8);
        this.sound.playVent(nowMs);
        if (Math.random() < dt * 24) {
          this.spawnSteam(
            this.player.x - this.player.facing * 12,
            this.player.y - 18,
            -this.speed * 0.4 + rand(-40, 12),
            rand(-105, -35),
            rand(4.5, 8.5),
            "rgba(220, 255, 252, 0.85)",
            0.62
          );
        }
      } else {
        this.player.ventAnim = Math.max(0, this.player.ventAnim - dt * 5);
      }

      this.pressureVel += accel * dt;
      this.pressureVel *= Math.pow(0.08, dt); // tactile damping
      this.pressure = clamp(this.pressure + this.pressureVel * dt, 0, 100);

      // Spring-smoothed manometer liquid & needle
      const deltaP = this.pressure - this.displayPressure;
      this.displayPressure += deltaP * clamp(dt * 12, 0, 1);
      this.liquidSlosh = lerp(this.liquidSlosh, clamp(deltaP * 0.35 + this.player.pitch * 30, -10, 10), dt * 8);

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
            this.addFloatingText(this.player.x, this.player.y - 62, "+1 HULL TRIMMED!", "#8ef2c0", 20);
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

      // 5. Realistic Platformer Gravity, Vertical Velocity & Solid Surface Collisions
      const p = this.player;
      const wasGrounded = p.grounded;
      const prevBottom = p.y + p.height / 2;

      p.jumpBuffer = Math.max(0, p.jumpBuffer - dt);
      p.dropThroughTimer = Math.max(0, p.dropThroughTimer - dt);
      p.coyoteTimer = wasGrounded ? 0.09 : Math.max(0, p.coyoteTimer - dt);

      // Purposefully drop down through raised wooden platforms with S / ArrowDown
      if (ventKey && wasGrounded && p.activePlatformId !== null) {
        p.dropThroughTimer = 0.22;
        p.grounded = false;
        p.activePlatformId = null;
        p.vy = Math.max(p.vy, 90);
      }

      // Buffered jump fires ONLY when grounded (or brief coyote grace) & jumpsUsed === 0
      if (p.jumpBuffer > 0 && (wasGrounded || p.coyoteTimer > 0) && p.jumpsUsed === 0) {
        this.tryJump();
      }

      // Consistent natural gravity (slightly stronger on descent for crisp, weighty arcs)
      const grav = p.vy > 0 ? p.gravity * p.fallGravityMult : p.gravity;
      // Optional crisp fast-fall when actively pressing Down / Vent while airborne
      const downAccel = !p.grounded && ventKey ? 520 : 0;
      p.vy += (grav + downAccel) * dt;
      // Clamp to realistic terminal fall speed
      p.vy = Math.min(p.vy, p.maxFallSpeed);
      p.y += p.vy * dt;

      // Top screen ceiling boundary
      const topLimit = HUD_H + p.height / 2 + 10;
      if (p.y < topLimit) {
        p.y = topLimit;
        if (p.vy < 0) p.vy = 0;
      }

      // Accurate swept vertical collision against all solid wooden galleon platforms
      const nextBottom = p.y + p.height / 2;
      const footHalfW = p.width * 0.36;
      const footLeft = p.x - footHalfW;
      const footRight = p.x + footHalfW;
      let landedOnSolid = false;
      let landedPlatform = null;

      if (p.vy >= 0 && p.dropThroughTimer <= 0) {
        const platforms = this.getSolidPlatforms();
        for (const plat of platforms) {
          const overlapsX = footRight > plat.x && footLeft < plat.x + plat.w;
          // Swept top-edge check prevents tunneling during fast falls
          const crossedTop = prevBottom <= plat.y + 8 && nextBottom >= plat.y;
          if (overlapsX && crossedTop) {
            // Choose the highest intersecting platform first
            if (!landedPlatform || plat.y < landedPlatform.y) {
              landedPlatform = plat;
            }
          }
        }
      }

      if (landedPlatform) {
        if (!wasGrounded && p.vy > 180) {
          this.spawnBurst(p.x, landedPlatform.y, "rgba(148, 255, 248, 0.78)", 7, 78);
        }
        p.y = landedPlatform.y - p.height / 2;
        p.vy = 0;
        landedOnSolid = true;
        p.activePlatformId = landedPlatform.id;
      } else {
        p.activePlatformId = null;
      }

      // Solid seabed deck floor boundary (always catches the falling player)
      const floorTop = DECK_Y - 12;
      if (!landedOnSolid && p.y + p.height / 2 >= floorTop) {
        if (!wasGrounded && p.vy > 180) {
          this.spawnBurst(p.x, floorTop - 2, "rgba(138, 248, 242, 0.72)", 7, 80);
        }
        p.y = floorTop - p.height / 2;
        p.vy = 0;
        landedOnSolid = true;
        p.activePlatformId = null;
      }

      p.grounded = landedOnSolid;
      if (landedOnSolid) {
        p.jumpsUsed = 0; // Reset jump ONLY after physically landing on a solid surface
      }

      // Dynamic pitch & limb animation cycle (ground stride vs airborne jump/fall pose)
      const targetPitch = p.grounded
        ? clamp(p.vx * 0.00028, -0.09, 0.09)
        : clamp(p.vy * 0.00045 * p.facing, -0.22, 0.22);
      p.pitch = lerp(p.pitch, targetPitch, dt * 10);
      const animRate = p.grounded ? (Math.abs(p.vx) > 25 ? 11 : 1.8) : 4.2;
      p.swimCycle += dt * animRate;

      // Occasional helmet air-valve bubbles
      if (Math.random() < dt * (4.5 + this.pressure * 0.08)) {
        this.spawnSteam(
          p.x - p.facing * 6,
          p.y - p.height * 0.44,
          -this.speed * 0.22 + rand(-18, 18),
          rand(-72, -32),
          rand(3.0, 5.5),
          this.pressure > 80 ? "rgba(255, 136, 108, 0.65)" : "rgba(196, 255, 252, 0.56)",
          0.74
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

      // 7. Update Entities & Collisions using player.width / player.height
      const playerBox = {
        x: this.player.x - this.player.width * 0.42,
        y: this.player.y - this.player.height * 0.44,
        w: this.player.width * 0.84,
        h: this.player.height * 0.88,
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

        // Hit detection against diver bounding box
        const hx = clamp(h.x, playerBox.x, playerBox.x + playerBox.w);
        const hy = clamp(h.y, playerBox.y, playerBox.y + playerBox.h);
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

        const d = Math.hypot(p.x - this.player.x, p.y - this.player.y);
        if (d < p.r + Math.max(this.player.width, this.player.height) * 0.56) {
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

    // -----------------------------------------------------------------
    // Animated Underwater Bubble System (Position, Size, Speed & Reset)
    // -----------------------------------------------------------------
    createBubble(randomY = false, index = 0) {
      // Three depth layers for rich size, speed, and parallax variation
      const roll = index > 0 ? (index % 10) / 10 : Math.random();
      let layer, r, speed, swayAmp, swayFreq, alpha, driftFactor;
      if (roll < 0.45) {
        layer = "far";
        r = rand(1.8, 3.6);
        speed = rand(22, 44);
        swayAmp = rand(3, 7);
        swayFreq = rand(1.4, 2.3);
        alpha = rand(0.28, 0.44);
        driftFactor = 0.04;
      } else if (roll < 0.82) {
        layer = "mid";
        r = rand(4.0, 7.2);
        speed = rand(46, 86);
        swayAmp = rand(6, 14);
        swayFreq = rand(1.8, 2.9);
        alpha = rand(0.42, 0.62);
        driftFactor = 0.08;
      } else {
        layer = "near";
        r = rand(7.5, 13.5);
        speed = rand(76, 130);
        swayAmp = rand(10, 22);
        swayFreq = rand(2.1, 3.4);
        alpha = rand(0.54, 0.76);
        driftFactor = 0.14;
      }

      const baseX = rand(12, W - 12);
      return {
        layer,
        baseX,
        x: baseX,
        y: randomY ? rand(HUD_H, DECK_Y) : DECK_Y + r + rand(4, 26),
        r,
        speed,
        swayAmp,
        swayFreq,
        alpha,
        driftFactor,
        wobble: rand(0, Math.PI * 2),
      };
    }

    resetBubble(b) {
      const fresh = this.createBubble(false);
      b.layer = fresh.layer;
      b.baseX = fresh.baseX;
      b.x = fresh.x;
      b.y = fresh.y;
      b.r = fresh.r;
      b.speed = fresh.speed;
      b.swayAmp = fresh.swayAmp;
      b.swayFreq = fresh.swayFreq;
      b.alpha = fresh.alpha;
      b.driftFactor = fresh.driftFactor;
      b.wobble = fresh.wobble;
    }

    updateUnderwaterBubbles(dt, spd) {
      for (const b of this.ambientBubbles) {
        // Move upward at individual speed and drift gently with current
        b.y -= b.speed * dt;
        b.baseX -= spd * b.driftFactor * dt;

        // Wrap horizontally across canvas width
        if (b.baseX < -b.r - 24) {
          b.baseX = W + b.r + rand(4, 20);
        } else if (b.baseX > W + b.r + 24) {
          b.baseX = -b.r - rand(4, 20);
        }

        // Smooth sinusoidal wobble
        b.x = b.baseX + Math.sin(this.time * b.swayFreq + b.wobble) * b.swayAmp;

        // Reset bubble at bottom once it leaves the top of the canvas playfield
        if (b.y + b.r < HUD_H) {
          this.resetBubble(b);
        }
      }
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
      this.updateUnderwaterBubbles(dt, spd);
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
        // Bioluminescent jellyfish drifting in upper currents (dodge by venting low!)
        const by = rand(HUD_H + 115, SEA_BASE_Y - 82);
        this.hazards.push({
          kind: "bird",
          x: W + 60,
          y: by,
          baseY: by,
          hitR: 20,
          speedMult: 1.24,
          phase: rand(0, 6.28),
          label: "JELLY STING!",
        });
      } else if (roll < 0.85) {
        // Jagged sunken reef / wreck timber rising on the foreground ridge
        this.hazards.push({
          kind: "reef",
          x: W + 80,
          y: SEA_BASE_Y + 30,
          baseY: SEA_BASE_Y + 30,
          hitR: 24,
          speedMult: 1.0,
          phase: 0,
          label: "SUNKEN REEF!",
        });
      } else {
        // Tethered abyssal thermal buoy mid-band
        const by = rand(SEA_BASE_Y - 96, SEA_BASE_Y - 26);
        this.hazards.push({
          kind: "buoy",
          x: W + 60,
          y: by,
          baseY: by,
          hitR: 20,
          speedMult: 0.94,
          phase: rand(0, 6.28),
          label: "ABYSSAL BUOY!",
        });
      }
    }

    spawnPickup() {
      const roll = Math.random();
      // Place pickups right above the 4 wooden platform heights to reward climbing!
      const tierHeights = [DECK_Y - 122, DECK_Y - 202, DECK_Y - 282, DECK_Y - 356];
      const by = tierHeights[Math.floor(Math.random() * tierHeights.length)];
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

      // 1. Deep Ocean Gradient Backdrop & Surface Refraction
      this.drawSky(ctx, pal);

      // 2. Distant Seabed Ridges, Sunken Wreck Ribs & Kelp Forest
      this.drawIslands(ctx, pal);

      // 3. Sunken Ship Interior Walls, Portholes, Chains & Hanging Lanterns
      this.drawSunkenShipWalls(ctx, pal);

      // 4. Hydro-Current Updraft/Downdraft Front Columns
      this.drawFronts(ctx);

      // 5. Submerged Silt & Mid-Water Ridge Layers
      this.drawWaveLayer(ctx, 0, pal.seaFar, pal.foam, 0.3);
      this.drawWaveLayer(ctx, 1, pal.seaMid, pal.foam, 0.45);

      // 6. Pickups & Hazards
      this.drawPickups(ctx);
      this.drawHazards(ctx);

      // 7. The Deep-Sea Diver Character
      this.drawDiver(ctx);

      // 8. Foreground Wave / Seabed Ridge + Platformer Deck Ledges
      this.drawWaveLayer(ctx, 2, pal.seaNear, pal.foam, 0.72);
      this.drawPlatformerLedges(ctx, pal);

      // 9. Atmospheric Underwater Lighting (God-rays, Caustics, Bubbles, Vignette)
      this.drawUnderwaterLighting(ctx, pal);

      // 10. Particles & Floating Text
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
      // Rich multi-stop underwater ocean gradient (bright aqua surface → teal mid → abyssal blue floor)
      const grad = ctx.createLinearGradient(0, HUD_H, 0, DECK_Y);
      grad.addColorStop(0, pal.skyBot);
      grad.addColorStop(0.28, pal.skyMid);
      grad.addColorStop(0.68, pal.skyTop);
      grad.addColorStop(1, "#020e1c");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, DECK_Y);

      // Luminous surface refraction window overhead
      const sx = W * 0.62 + Math.sin(this.time * 0.25) * 40;
      const sy = HUD_H - 18;
      const halo = ctx.createRadialGradient(sx, sy, 24, sx, sy, 420);
      halo.addColorStop(0, pal.sunGlow);
      halo.addColorStop(0.45, "rgba(42, 198, 198, 0.14)");
      halo.addColorStop(1, "rgba(6, 36, 56, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.ellipse(sx, sy + 20, 460, 210, 0, 0, Math.PI * 2);
      ctx.fill();

      // Secondary cooler teal backlight on left side for balanced platformer depth
      const leftGlow = ctx.createRadialGradient(W * 0.2, HUD_H + 55, 10, W * 0.2, HUD_H + 55, 290);
      leftGlow.addColorStop(0, "rgba(72, 232, 224, 0.16)");
      leftGlow.addColorStop(1, "rgba(6, 36, 56, 0)");
      ctx.fillStyle = leftGlow;
      ctx.fillRect(0, HUD_H, W * 0.55, DECK_Y - HUD_H);

      // Rippling water-surface shimmer line just beneath the HUD bar
      ctx.save();
      ctx.strokeStyle = "rgba(168, 255, 248, 0.28)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 20) {
        const y = HUD_H + 9 + Math.sin(x * 0.018 + this.time * 2.2) * 3.5 + Math.cos(x * 0.031 - this.time * 1.4) * 2;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Soft underwater silt clouds / mist banks
      ctx.fillStyle = pal.cloudColor;
      for (const c of this.clouds) {
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, c.w * 0.46, c.h * 0.34, 0, 0, Math.PI * 2);
        ctx.ellipse(c.x - c.w * 0.28, c.y + 6, c.w * 0.28, c.h * 0.24, 0, 0, Math.PI * 2);
        ctx.ellipse(c.x + c.w * 0.28, c.y + 5, c.w * 0.32, c.h * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle bioluminescent plankton motes suspended in the ocean
      for (const s of this.stars) {
        const a = (0.22 + 0.52 * pal.stars) * (0.4 + 0.6 * Math.sin(this.time * 2.1 + s.twinkle));
        ctx.fillStyle = `rgba(136, 252, 244, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(
          (s.x - this.time * 10 + W * 8) % W,
          s.y + Math.sin(this.time * 1.1 + s.twinkle) * 7,
          s.r,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    }

    drawIslands(ctx, pal) {
      // Distant abyssal seabed ridges, sunken ship rib-cages & swaying kelp forests
      ctx.save();
      for (const isl of this.islands) {
        const y = SEA_BASE_Y - 2;
        const ridgeGrad = ctx.createLinearGradient(0, y - isl.h, 0, y + 40);
        ridgeGrad.addColorStop(0, pal.storm > 0.5 ? "#08293b" : "#0b3b4e");
        ridgeGrad.addColorStop(1, "#031522");
        ctx.fillStyle = ridgeGrad;
        ctx.beginPath();
        ctx.moveTo(isl.x, y + 40);
        ctx.quadraticCurveTo(isl.x + isl.w * 0.3, y - isl.h * 0.92, isl.x + isl.w * 0.56, y - isl.h * 0.62);
        ctx.quadraticCurveTo(isl.x + isl.w * 0.8, y - isl.h * 0.88, isl.x + isl.w, y + 40);
        ctx.closePath();
        ctx.fill();

        // Atmospheric rim highlight along upper seabed ridge
        ctx.strokeStyle = "rgba(88, 224, 220, 0.16)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(isl.x, y + 40);
        ctx.quadraticCurveTo(isl.x + isl.w * 0.3, y - isl.h * 0.92, isl.x + isl.w * 0.56, y - isl.h * 0.62);
        ctx.quadraticCurveTo(isl.x + isl.w * 0.8, y - isl.h * 0.88, isl.x + isl.w, y + 40);
        ctx.stroke();

        // Tall swaying kelp silhouettes behind the ship walls
        ctx.strokeStyle = "rgba(18, 128, 134, 0.42)";
        ctx.lineWidth = 3.5;
        ctx.lineCap = "round";
        for (let k = 0; k < 4; k++) {
          const kx = isl.x + 22 + k * 38;
          const sway = Math.sin(this.time * 1.6 + k * 0.9 + isl.x * 0.01) * 11;
          const kh = 54 + (k % 2) * 32;
          ctx.beginPath();
          ctx.moveTo(kx, y + 10);
          ctx.quadraticCurveTo(kx + sway, y - kh * 0.5, kx - sway * 0.65, y - kh);
          ctx.stroke();
        }

        // Distant sunken galleon wreck with curved ribs & aqua lantern glow
        if (isl.lighthouse) {
          const lx = isl.x + isl.w * 0.5;
          const ly = y - isl.h * 0.54;
          ctx.save();
          ctx.translate(lx, ly);
          ctx.rotate(-0.15);
          ctx.fillStyle = "#062030";
          ctx.beginPath();
          ctx.moveTo(-48, -6);
          ctx.lineTo(44, -10);
          ctx.lineTo(32, 22);
          ctx.lineTo(-36, 22);
          ctx.closePath();
          ctx.fill();
          // Broken mast & cross-yard
          ctx.fillRect(-3, -64, 6, 60);
          ctx.fillRect(-22, -42, 44, 4);
          // Arching exposed hull ribs
          ctx.strokeStyle = "rgba(16, 76, 94, 0.65)";
          ctx.lineWidth = 3;
          for (let rx = -28; rx <= 28; rx += 14) {
            ctx.beginPath();
            ctx.moveTo(rx, 0);
            ctx.quadraticCurveTo(rx + 4, -22, rx - 3, -30);
            ctx.stroke();
          }
          // Glowing aqua portholes inside the far wreck
          const pulse = 0.5 + 0.5 * Math.sin(this.time * 2.4 + lx * 0.01);
          ctx.fillStyle = `rgba(114, 246, 236, ${pulse})`;
          ctx.beginPath();
          ctx.arc(16, 4, 4, 0, Math.PI * 2);
          ctx.arc(-6, 5, 3.4, 0, Math.PI * 2);
          ctx.arc(-22, 6, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    drawSunkenShipWalls(ctx, pal) {
      // Parallax sunken galleon interior wall bays (weathered planks, arched ribs, portholes, chains & lanterns)
      const bayW = 256;
      const scroll = (this.worldScroll * 0.24) % bayW;
      const startBay = Math.floor((this.worldScroll * 0.24) / bayW) - 1;
      const wallTop = HUD_H;
      const wallBot = DECK_Y - 12;

      ctx.save();

      // Subtle continuous back-wall transom shadow strip along upper ceiling & lower hull sill
      const topShadow = ctx.createLinearGradient(0, wallTop, 0, wallTop + 56);
      topShadow.addColorStop(0, "rgba(2, 14, 24, 0.88)");
      topShadow.addColorStop(1, "rgba(2, 14, 24, 0)");
      ctx.fillStyle = topShadow;
      ctx.fillRect(0, wallTop, W, 56);

      const bayCount = Math.ceil(W / bayW) + 3;
      for (let i = 0; i < bayCount; i++) {
        const bayIndex = startBay + i;
        const bx = i * bayW - scroll;
        const hasBreach = Math.abs(bayIndex) % 3 === 1; // Open ceiling breach lets ocean light pour in!

        // 1. Recessed translucent timber plank backing panels (lower half & outer ribs so ocean stays vivid!)
        if (!hasBreach) {
          const panelGrad = ctx.createLinearGradient(bx, wallTop + 20, bx, wallBot);
          panelGrad.addColorStop(0, "rgba(5, 28, 42, 0.62)");
          panelGrad.addColorStop(0.55, "rgba(6, 32, 46, 0.34)");
          panelGrad.addColorStop(1, "rgba(3, 18, 28, 0.72)");
          ctx.fillStyle = panelGrad;
          ctx.fillRect(bx + 18, wallTop, bayW - 36, 92);

          // Horizontal weathered plank seams along upper bulkhead
          ctx.strokeStyle = "rgba(32, 134, 144, 0.16)";
          ctx.lineWidth = 1.2;
          for (let py = wallTop + 18; py < wallTop + 92; py += 18) {
            ctx.beginPath();
            ctx.moveTo(bx + 18, py);
            ctx.lineTo(bx + bayW - 18, py);
            ctx.stroke();
          }

          // Arched ship porthole / gallery window centered in the upper bulkhead
          const px = bx + bayW * 0.5;
          const py = wallTop + 48;
          ctx.fillStyle = "rgba(86, 232, 226, 0.18)";
          ctx.beginPath();
          ctx.arc(px, py, 20, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#16626f";
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.strokeStyle = "rgba(114, 246, 236, 0.36)";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(px, py, 16, 0, Math.PI * 2);
          ctx.stroke();
          // Cross mullions inside porthole
          ctx.strokeStyle = "rgba(6, 34, 48, 0.8)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px - 18, py); ctx.lineTo(px + 18, py);
          ctx.moveTo(px, py - 18); ctx.lineTo(px, py + 18);
          ctx.stroke();
        } else {
          // Broken ceiling gap jagged planks framing an open skylight breach
          ctx.fillStyle = "#041c2c";
          ctx.beginPath();
          ctx.moveTo(bx + 18, wallTop);
          ctx.lineTo(bx + 68, wallTop);
          ctx.lineTo(bx + 54, wallTop + 34);
          ctx.lineTo(bx + 18, wallTop + 42);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(bx + bayW - 18, wallTop);
          ctx.lineTo(bx + bayW - 74, wallTop);
          ctx.lineTo(bx + bayW - 56, wallTop + 28);
          ctx.lineTo(bx + bayW - 18, wallTop + 48);
          ctx.closePath();
          ctx.fill();
        }

        // 2. Massive Curved Sunken-Ship Rib / Timber Pillar (with soft atmospheric contrast)
        const pillarGrad = ctx.createLinearGradient(bx, 0, bx + 34, 0);
        pillarGrad.addColorStop(0, "rgba(3, 16, 26, 0.86)");
        pillarGrad.addColorStop(0.5, "rgba(9, 46, 62, 0.72)");
        pillarGrad.addColorStop(1, "rgba(4, 22, 34, 0.84)");
        ctx.fillStyle = pillarGrad;
        ctx.beginPath();
        ctx.moveTo(bx, wallTop);
        ctx.lineTo(bx + 32, wallTop);
        ctx.quadraticCurveTo(bx + 20, (wallTop + wallBot) * 0.5, bx + 38, wallBot);
        ctx.lineTo(bx - 6, wallBot);
        ctx.quadraticCurveTo(bx - 4, (wallTop + wallBot) * 0.5, bx, wallTop);
        ctx.closePath();
        ctx.fill();

        // Crisp subtle aqua edge rim-light on rib facing the water light
        ctx.strokeStyle = pal.storm > 0.5 ? "rgba(72, 212, 214, 0.24)" : "rgba(114, 246, 236, 0.3)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(bx + 32, wallTop);
        ctx.quadraticCurveTo(bx + 20, (wallTop + wallBot) * 0.5, bx + 38, wallBot);
        ctx.stroke();

        // Verdigris iron collar straps & rivets across each rib
        for (const sy of [wallTop + 68, wallTop + 185, wallTop + 310]) {
          ctx.fillStyle = "rgba(18, 92, 102, 0.65)";
          ctx.fillRect(bx + 1, sy, 28, 8);
          ctx.fillStyle = "rgba(128, 248, 242, 0.48)";
          ctx.beginPath();
          ctx.arc(bx + 7, sy + 4, 1.8, 0, Math.PI * 2);
          ctx.arc(bx + 23, sy + 4, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }

        // Curved knee-braces supporting ceiling beams (classic wooden galleon arch)
        ctx.fillStyle = "rgba(5, 28, 42, 0.72)";
        ctx.beginPath();
        ctx.moveTo(bx + 30, wallTop);
        ctx.lineTo(bx + 88, wallTop);
        ctx.quadraticCurveTo(bx + 44, wallTop + 16, bx + 28, wallTop + 64);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(bx + 2, wallTop);
        ctx.lineTo(bx - 52, wallTop);
        ctx.quadraticCurveTo(bx - 12, wallTop + 14, bx, wallTop + 58);
        ctx.closePath();
        ctx.fill();

        // 3. Lower Wall Timber Plank Wainscot behind wave trough
        const lowWallY = SEA_BASE_Y + 4;
        ctx.fillStyle = "rgba(4, 24, 38, 0.48)";
        ctx.fillRect(bx + 24, lowWallY, bayW - 44, wallBot - lowWallY);
        ctx.strokeStyle = "rgba(62, 198, 200, 0.14)";
        ctx.lineWidth = 1;
        for (let py = lowWallY + 14; py < wallBot; py += 16) {
          ctx.beginPath();
          ctx.moveTo(bx + 24, py);
          ctx.lineTo(bx + bayW - 20, py);
          ctx.stroke();
        }

        // 4. Hanging Swaying Anchor Chain (alternating bays)
        if (Math.abs(bayIndex) % 2 === 0) {
          const cx = bx + bayW * 0.74;
          const sway = Math.sin(this.time * 1.15 + bayIndex) * 7;
          ctx.strokeStyle = "rgba(18, 72, 86, 0.75)";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(cx, wallTop);
          ctx.quadraticCurveTo(cx + sway, wallTop + 72, cx + sway * 1.6, wallTop + 132);
          ctx.stroke();
          // Chain links
          ctx.strokeStyle = "rgba(96, 228, 224, 0.34)";
          ctx.lineWidth = 1.5;
          for (let l = 12; l < 130; l += 14) {
            const t = l / 132;
            const lx = cx + sway * (t * 1.5);
            ctx.beginPath();
            ctx.ellipse(lx, wallTop + l, 3.2, 5.2, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        // 5. Swaying Sunken Deck Lantern casting soft aqua-gold underwater glow
        if (Math.abs(bayIndex) % 2 === 1) {
          const lx = bx + bayW * 0.5;
          const sway = Math.sin(this.time * 1.4 + bayIndex * 1.7) * 5;
          const ly = wallTop + 104;
          // Hanging rope
          ctx.strokeStyle = "rgba(16, 62, 76, 0.85)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(lx, wallTop);
          ctx.lineTo(lx + sway, ly - 10);
          ctx.stroke();
          // Volumetric lantern light pool
          const lGlow = ctx.createRadialGradient(lx + sway, ly, 4, lx + sway, ly, 92);
          lGlow.addColorStop(0, "rgba(128, 255, 246, 0.42)");
          lGlow.addColorStop(0.45, "rgba(38, 198, 198, 0.14)");
          lGlow.addColorStop(1, "rgba(12, 82, 98, 0)");
          ctx.fillStyle = lGlow;
          ctx.beginPath();
          ctx.arc(lx + sway, ly, 92, 0, Math.PI * 2);
          ctx.fill();
          // Lantern cage & bright core
          ctx.fillStyle = "#0a3c4a";
          roundRectPath(ctx, lx + sway - 7, ly - 10, 14, 20, 4);
          ctx.fill();
          ctx.strokeStyle = "#5eeae2";
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = "#d8fffc";
          ctx.beginPath();
          ctx.arc(lx + sway, ly, 4.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }

    drawPlatformerLedges(ctx, pal) {
      // Multi-height wooden sunken-galleon platforms drawn from getSolidPlatforms()
      const platforms = this.getSolidPlatforms();
      const activeId = this.player.activePlatformId;

      ctx.save();
      // Continuous solid seabed oak deck along DECK_Y - 12
      ctx.fillStyle = "#082936";
      ctx.fillRect(0, DECK_Y - 12, W, 14);
      ctx.fillStyle = pal.storm > 0.5 ? "rgba(82, 224, 218, 0.5)" : "rgba(128, 250, 242, 0.65)";
      ctx.fillRect(0, DECK_Y - 12, W, 3);

      for (const plat of platforms) {
        const { id, idx, x, y, w, h, tier, style } = plat;
        const standing = id === activeId;

        // 1. Structural Supports tailored to platform height inside the sunken galleon
        if (style === "cargo") {
          // Vertical timber pilings + diagonal cross-brace resting on seabed deck
          ctx.fillStyle = "#07212e";
          ctx.fillRect(x + 14, y + h - 3, 13, DECK_Y - y);
          ctx.fillRect(x + w - 27, y + h - 3, 13, DECK_Y - y);
          ctx.strokeStyle = "rgba(18, 86, 98, 0.6)";
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(x + 22, y + h - 1);
          ctx.lineTo(x + w - 22, DECK_Y - 10);
          ctx.stroke();
        } else if (style === "beam") {
          // Lower knee-brace wedges + slender side suspension ropes
          ctx.strokeStyle = "rgba(42, 108, 114, 0.52)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x + 16, y); ctx.lineTo(x + 16, HUD_H);
          ctx.moveTo(x + w - 16, y); ctx.lineTo(x + w - 16, HUD_H);
          ctx.stroke();
          ctx.fillStyle = "#092a38";
          ctx.beginPath();
          ctx.moveTo(x + 12, y + h); ctx.lineTo(x + 36, y + h); ctx.lineTo(x + 12, y + h + 22);
          ctx.closePath(); ctx.fill();
          ctx.beginPath();
          ctx.moveTo(x + w - 12, y + h); ctx.lineTo(x + w - 36, y + h); ctx.lineTo(x + w - 12, y + h + 22);
          ctx.closePath(); ctx.fill();
        } else {
          // Suspended rigging catwalk & captain's bridge held by twin hemp/chain ropes
          ctx.strokeStyle = style === "bridge" ? "rgba(148, 224, 218, 0.44)" : "rgba(56, 132, 136, 0.5)";
          ctx.lineWidth = style === "bridge" ? 2.6 : 2;
          ctx.beginPath();
          ctx.moveTo(x + 18, y); ctx.lineTo(x + 18, HUD_H);
          ctx.moveTo(x + w - 18, y); ctx.lineTo(x + w - 18, HUD_H);
          ctx.stroke();
        }

        // Subtle underside drop shadow for clear figure-ground separation
        ctx.fillStyle = "rgba(2, 10, 18, 0.48)";
        roundRectPath(ctx, x + 3, y + h - 2, w - 4, 8, 4);
        ctx.fill();

        // 2. Weathered Sunken-Oak Wooden Plank Body (warm-teal contrast against cool ocean)
        const pg = ctx.createLinearGradient(0, y, 0, y + h);
        if (standing) {
          pg.addColorStop(0, "#4c7d78");
          pg.addColorStop(0.42, "#24545e");
          pg.addColorStop(1, "#0b2836");
        } else {
          pg.addColorStop(0, tier >= 3 ? "#4b5c58" : "#3a5a5c");
          pg.addColorStop(0.42, "#1c3d47");
          pg.addColorStop(1, "#08202c");
        }
        ctx.fillStyle = pg;
        roundRectPath(ctx, x, y, w, h, 4);
        ctx.fill();

        // Horizontal wood-grain highlight lines
        ctx.strokeStyle = "rgba(168, 216, 212, 0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 6, y + 7); ctx.lineTo(x + w - 6, y + 7);
        ctx.moveTo(x + 10, y + 12); ctx.lineTo(x + w - 10, y + 12);
        ctx.stroke();

        // Individual plank seam joints
        ctx.strokeStyle = "rgba(3, 14, 22, 0.78)";
        ctx.lineWidth = 1.6;
        for (let sx = x + 30; sx < x + w - 8; sx += 30) {
          ctx.beginPath();
          ctx.moveTo(sx, y + 2);
          ctx.lineTo(sx, y + h - 1);
          ctx.stroke();
        }

        // Iron / verdigris end-cap brackets with glowing rivets
        ctx.fillStyle = "#0e3e4a";
        ctx.fillRect(x, y + 1, 9, h - 2);
        ctx.fillRect(x + w - 9, y + 1, 9, h - 2);
        ctx.fillStyle = standing ? "#c8fffb" : "#5be2da";
        ctx.beginPath();
        ctx.arc(x + 4.5, y + h * 0.52, 1.8, 0, Math.PI * 2);
        ctx.arc(x + w - 4.5, y + h * 0.52, 1.8, 0, Math.PI * 2);
        ctx.fill();

        // Captain's Bridge ornate railing posts (visual landmark on Tier 4!)
        if (style === "bridge") {
          ctx.strokeStyle = "rgba(182, 232, 228, 0.42)";
          ctx.lineWidth = 2;
          for (let rx = x + 16; rx < x + w - 10; rx += 32) {
            ctx.beginPath();
            ctx.moveTo(rx, y);
            ctx.lineTo(rx, y - 10);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.moveTo(x + 14, y - 10);
          ctx.lineTo(x + w - 14, y - 10);
          ctx.stroke();
        }

        // Crisp glowing aqua walkable top rim-light (brightens on exact diver contact!)
        ctx.fillStyle = standing
          ? "#d4fffc"
          : pal.storm > 0.5
          ? "rgba(104, 238, 230, 0.85)"
          : "rgba(156, 255, 248, 0.9)";
        ctx.fillRect(x + 4, y, w - 8, standing ? 4 : 3);

        // Subtle coral/moss tuft accent on edge
        if (idx % 2 === 0) {
          ctx.fillStyle = "rgba(58, 228, 218, 0.65)";
          ctx.beginPath();
          ctx.arc(x + 18, y - 2, 4, Math.PI, 0);
          ctx.arc(x + 24, y - 1, 3.2, Math.PI, 0);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    drawUnderwaterLighting(ctx, pal) {
      ctx.save();

      // 1. Volumetric Diagonal God-Rays piercing down through sunken hull breaches
      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < 5; i++) {
        const rx = 140 + i * 255 + Math.sin(this.time * 0.42 + i * 1.5) * 38;
        const rw = 64 + (i % 3) * 34;
        const alpha = (pal.storm > 0.5 ? 0.08 : 0.14) + Math.sin(this.time * 0.9 + i) * 0.03;
        const rg = ctx.createLinearGradient(rx, HUD_H, rx - 135, DECK_Y);
        rg.addColorStop(0, `rgba(148, 255, 248, ${alpha.toFixed(3)})`);
        rg.addColorStop(0.52, `rgba(42, 198, 204, ${(alpha * 0.4).toFixed(3)})`);
        rg.addColorStop(1, "rgba(18, 118, 134, 0)");
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.moveTo(rx, HUD_H);
        ctx.lineTo(rx + rw, HUD_H);
        ctx.lineTo(rx + rw - 165, DECK_Y);
        ctx.lineTo(rx - 165, DECK_Y);
        ctx.closePath();
        ctx.fill();
      }

      // 2. Dancing Aqua Water-Caustic Shimmer Ribbons near the seabed floor
      ctx.strokeStyle = pal.storm > 0.5 ? "rgba(86, 232, 226, 0.18)" : "rgba(138, 255, 248, 0.24)";
      ctx.lineWidth = 2.4;
      for (let c = 0; c < 3; c++) {
        const baseY = DECK_Y - 18 - c * 14;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 28) {
          const y = baseY + Math.sin(x * 0.015 + this.time * (1.6 + c * 0.4) + c * 2.1) * 6;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();

      // 3. Multi-Layer Animated Underwater Bubbles (varied size, speed & top-edge reset)
      this.drawUnderwaterBubbles(ctx);

      // 4. Soft Deep-Blue Framing Vignette so the illuminated center & hero pop crisply
      const vig = ctx.createRadialGradient(W * 0.5, (HUD_H + DECK_Y) * 0.48, 280, W * 0.5, (HUD_H + DECK_Y) * 0.5, 760);
      vig.addColorStop(0, "rgba(2, 12, 22, 0)");
      vig.addColorStop(1, "rgba(2, 10, 20, 0.46)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, HUD_H, W, DECK_Y - HUD_H);
    }

    drawUnderwaterBubbles(ctx) {
      ctx.save();
      // Clip bubbles cleanly inside the underwater canvas region above the console
      ctx.beginPath();
      ctx.rect(0, HUD_H, W, DECK_Y - HUD_H);
      ctx.clip();

      for (const b of this.ambientBubbles) {
        const stretch = 1 + Math.sin(this.time * b.swayFreq * 1.4 + b.wobble) * 0.06;
        const rx = b.r * (2 - stretch);
        const ry = b.r * stretch;

        // Soft fade right as bubble approaches the very top surface line
        const topFade = clamp((b.y - HUD_H + 10) / 36, 0, 1);
        const a = b.alpha * topFade;
        if (a <= 0.01) continue;

        ctx.save();
        ctx.translate(b.x, b.y);

        // Translucent glossy bubble fill
        const bg = ctx.createRadialGradient(-rx * 0.3, -ry * 0.32, rx * 0.08, 0, 0, b.r * 1.05);
        bg.addColorStop(0, `rgba(220, 255, 252, ${(a * 0.55).toFixed(3)})`);
        bg.addColorStop(0.55, `rgba(72, 228, 222, ${(a * 0.14).toFixed(3)})`);
        bg.addColorStop(1, `rgba(25, 168, 178, ${(a * 0.28).toFixed(3)})`);
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp aqua outer rim
        ctx.strokeStyle = `rgba(148, 255, 248, ${(a * 0.92).toFixed(3)})`;
        ctx.lineWidth = b.layer === "near" ? 1.6 : b.layer === "mid" ? 1.25 : 0.95;
        ctx.stroke();

        // Upper-left specular highlight arc on medium & large bubbles
        if (b.r >= 3.2) {
          ctx.strokeStyle = `rgba(235, 255, 254, ${(a * 0.95).toFixed(3)})`;
          ctx.lineWidth = b.layer === "near" ? 1.8 : 1.1;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.arc(0, 0, b.r * 0.64, Math.PI * 1.08, Math.PI * 1.52);
          ctx.stroke();
        }

        // Tiny bright pinpoint reflection
        ctx.fillStyle = `rgba(240, 255, 255, ${(a * 0.9).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(-rx * 0.34, -ry * 0.34, Math.max(0.7, b.r * 0.18), 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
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

    drawDiver(ctx) {
      const p = this.player;
      ctx.save();
      if (this.invuln > 0 && Math.floor(this.time * 14) % 2 === 0) {
        ctx.globalAlpha = 0.45;
      }

      ctx.translate(p.x, p.y);
      ctx.rotate(p.pitch);
      ctx.scale(p.facing, 1);

      // Soft contact shadow when walking on seabed floor
      if (p.grounded) {
        ctx.fillStyle = "rgba(2, 10, 20, 0.55)";
        ctx.beginPath();
        ctx.ellipse(0, p.height * 0.5 + 1, 22, 6, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft aqua/thermal thruster aura when pumping upward or under Aether Calm
      if (this.isPumping || this.pressure > 68 || this.calmTimer > 0) {
        const auraA = this.calmTimer > 0 ? 0.34 : this.isPumping ? 0.3 : (this.pressure - 68) / 140;
        const glow = ctx.createRadialGradient(-8, 12, 4, -8, 14, 48);
        glow.addColorStop(0, this.calmTimer > 0 ? `rgba(148, 255, 248, ${auraA})` : `rgba(62, 232, 224, ${auraA})`);
        glow.addColorStop(1, "rgba(62, 232, 224, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(-8, 14, 48, 0, Math.PI * 2);
        ctx.fill();
      }

      // Relief shockwave ring around diver
      if (this.reliefFlash > 0) {
        const prog = 1 - this.reliefFlash / 0.6;
        ctx.strokeStyle = `rgba(196, 255, 252, ${(1 - prog) * 0.85})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, 0, 30 + prog * 230, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Subtle forward helmet-lamp light cone illuminating sunken ship waters ahead
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const beam = ctx.createLinearGradient(18, -14, 155, -2);
      beam.addColorStop(0, "rgba(176, 255, 248, 0.28)");
      beam.addColorStop(0.5, "rgba(62, 224, 218, 0.08)");
      beam.addColorStop(1, "rgba(62, 224, 218, 0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(16, -20);
      ctx.lineTo(155, -48);
      ctx.lineTo(155, 24);
      ctx.lineTo(16, -6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      const swing = Math.sin(p.swimCycle);
      const kick = Math.cos(p.swimCycle);

      // Trailing curved air hose tethered behind the diving helmet
      ctx.strokeStyle = "rgba(18, 86, 98, 0.88)";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-14, -18);
      ctx.quadraticCurveTo(-36, -28 + swing * 4, -52, -8 + kick * 6);
      ctx.stroke();
      ctx.strokeStyle = "rgba(96, 232, 226, 0.35)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // 1. Back Arm (reaching slightly forward while swimming)
      ctx.save();
      ctx.translate(-2, -6);
      ctx.rotate(-0.25 + kick * 0.24);
      ctx.fillStyle = "#0a394c";
      roundRectPath(ctx, -4, -3, 18, 9, 4);
      ctx.fill();
      ctx.fillStyle = "#c9964a"; // Heavy cuff/glove
      ctx.beginPath();
      ctx.arc(14, 1.5, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Pressurized Twin Oxygen / Steam Backpack Tank with live PSI bar
      ctx.fillStyle = "#0a2f40";
      roundRectPath(ctx, -20, -10, 14, 28, 6);
      ctx.fill();
      ctx.strokeStyle = "#2ebbb8";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      // Top brass valve cap
      ctx.fillStyle = this.pressure > 82 ? "#ff6854" : "#d8a84e";
      ctx.fillRect(-16, -15, 7, 5);
      // Live mini manometer level indicator on backpack
      const barH = 18 * clamp(this.pressure / 100, 0.08, 1);
      ctx.fillStyle = "#041622";
      ctx.fillRect(-15, -5, 4, 18);
      ctx.fillStyle = this.pressure > 82 ? "#ff6854" : this.inTrim ? "#7afff4" : "#35d4ce";
      ctx.fillRect(-15, 13 - barH, 4, barH);

      // 3. Back & Front Legs with Heavy Diving Boots / Swim Flippers
      const drawLeg = (hipX, phase, dark) => {
        ctx.save();
        ctx.translate(hipX, 14);
        const legAng = p.grounded ? phase * 0.34 : 0.14 + phase * 0.28;
        ctx.rotate(legAng);
        // Suit thigh & calf
        ctx.fillStyle = dark ? "#072e40" : "#0e485c";
        roundRectPath(ctx, -5, 0, 10, 16, 4);
        ctx.fill();
        ctx.strokeStyle = "#198996";
        ctx.lineWidth = 1.1;
        ctx.stroke();
        // Weighted bronze-teal diving boot & flipper blade
        ctx.fillStyle = dark ? "#8c652e" : "#c89646";
        roundRectPath(ctx, -5, 14, 14, 7, 3);
        ctx.fill();
        ctx.fillStyle = dark ? "#11757c" : "#35e0d8";
        ctx.beginPath();
        ctx.moveTo(6, 15);
        ctx.lineTo(18, 17 + (p.grounded ? 0 : phase * 2));
        ctx.lineTo(16, 21);
        ctx.lineTo(5, 21);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };
      drawLeg(-4, -swing, true);
      drawLeg(4, swing, false);

      // 4. Underwater Pressure Suit Torso
      const suitGrad = ctx.createLinearGradient(-12, -10, 12, 16);
      suitGrad.addColorStop(0, "#155b70");
      suitGrad.addColorStop(0.6, "#0c3c4f");
      suitGrad.addColorStop(1, "#062130");
      ctx.fillStyle = suitGrad;
      roundRectPath(ctx, -11, -10, 22, 26, 8);
      ctx.fill();
      ctx.strokeStyle = this.inTrim ? "#72f6ec" : "#22a8ae";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Suit chest harness & aqua regulator emblem
      ctx.strokeStyle = "#d8a84e";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-7, -9); ctx.lineTo(-4, 12);
      ctx.moveTo(7, -9); ctx.lineTo(4, 12);
      ctx.stroke();
      ctx.fillStyle = "#c89646"; // Weighted belt
      ctx.fillRect(-11, 10, 22, 5);
      ctx.fillStyle = "#72f6ec"; // Glowing chest manometer core
      ctx.beginPath();
      ctx.arc(1, 1, 3.8, 0, Math.PI * 2);
      ctx.fill();

      // 5. Riveted Neck Collar
      ctx.fillStyle = "#b88438";
      roundRectPath(ctx, -13, -13, 26, 6, 3);
      ctx.fill();
      ctx.strokeStyle = "#f2cf84";
      ctx.lineWidth = 1;
      ctx.stroke();

      // 6. Vintage Brass/Bronze Diving Helmet (warm silhouette pops vividly against teal ocean!)
      const helmGrad = ctx.createRadialGradient(-4, -26, 2, 0, -22, 17);
      helmGrad.addColorStop(0, "#ffe4a6");
      helmGrad.addColorStop(0.55, "#c9923d");
      helmGrad.addColorStop(1, "#6b4719");
      ctx.fillStyle = helmGrad;
      ctx.beginPath();
      ctx.arc(0, -22, 15.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#2b1c0b";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Top exhaust knob & pulsing aqua beacon
      ctx.fillStyle = "#c89440";
      ctx.fillRect(-4, -40, 8, 5);
      ctx.fillStyle = this.pressure > 82 ? "#ff6854" : "#8efcf4";
      ctx.beginPath();
      ctx.arc(0, -41, 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Glowing Circular Aqua Glass Faceplate Visor
      const vx = 5.5;
      const vy = -22;
      const visorGrad = ctx.createRadialGradient(vx - 2, vy - 2, 1, vx, vy, 9);
      visorGrad.addColorStop(0, "#e6fffe");
      visorGrad.addColorStop(0.55, "#42ece2");
      visorGrad.addColorStop(1, "#0e5c6e");
      ctx.fillStyle = visorGrad;
      ctx.beginPath();
      ctx.arc(vx, vy, 8.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#f0cb7e";
      ctx.lineWidth = 2.1;
      ctx.stroke();

      // Protective brass cross-grille across visor
      ctx.strokeStyle = "rgba(74, 48, 16, 0.72)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(vx - 8, vy); ctx.lineTo(vx + 8, vy);
      ctx.moveTo(vx, vy - 8); ctx.lineTo(vx, vy + 8);
      ctx.stroke();

      // Crisp specular glint on helmet glass
      ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
      ctx.beginPath();
      ctx.arc(vx - 3, vy - 3.5, 2, 0, Math.PI * 2);
      ctx.fill();

      // 7. Front Arm holding mini glowing gauge/torch
      ctx.save();
      ctx.translate(2, -4);
      ctx.rotate(0.2 + swing * 0.22);
      ctx.fillStyle = "#125266";
      roundRectPath(ctx, -4, -3.5, 19, 8.5, 4);
      ctx.fill();
      ctx.strokeStyle = "#2ebbb8";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#d9ab56"; // Gauntlet glove
      ctx.beginPath();
      ctx.arc(15, 1, 4.6, 0, Math.PI * 2);
      ctx.fill();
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
          // Bioluminescent Jellyfish drifting in upper currents
          const pulse = Math.sin(this.time * 6 + h.phase);
          const bellW = 19 + pulse * 3;
          const bellH = 14 - pulse * 2;
          // Trailing stinging tentacles
          ctx.strokeStyle = "rgba(114, 246, 236, 0.75)";
          ctx.lineWidth = 2.2;
          for (let t = -12; t <= 12; t += 6) {
            ctx.beginPath();
            ctx.moveTo(t, 4);
            ctx.quadraticCurveTo(t + pulse * 6, 16, t - pulse * 4, 28);
            ctx.stroke();
          }
          // Glowing translucent bell
          const jg = ctx.createRadialGradient(0, -4, 2, 0, 0, bellW);
          jg.addColorStop(0, "rgba(255, 134, 152, 0.92)");
          jg.addColorStop(0.65, "rgba(218, 72, 108, 0.78)");
          jg.addColorStop(1, "rgba(56, 210, 214, 0.55)");
          ctx.fillStyle = jg;
          ctx.beginPath();
          ctx.ellipse(0, 0, bellW, bellH, 0, Math.PI, 0, false);
          ctx.quadraticCurveTo(0, 8, -bellW, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = "#8efcf4";
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else if (h.kind === "reef") {
          // Jagged Sunken Reef / Coral Crag
          ctx.fillStyle = "#0a3342";
          ctx.beginPath();
          ctx.moveTo(-28, 30);
          ctx.lineTo(-16, -24);
          ctx.lineTo(-4, -12);
          ctx.lineTo(8, -32);
          ctx.lineTo(24, -8);
          ctx.lineTo(30, 30);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = "rgba(92, 232, 224, 0.52)";
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (h.kind === "buoy") {
          // Tethered Abyssal Thermal Buoy
          ctx.fillStyle = "#0e3d4f";
          ctx.beginPath();
          ctx.arc(0, 0, 17, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#48e2da";
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.fillStyle = "#ff8566";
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
    // Lower Deep-Sea Teal & Aqua Manometer Console
    // -----------------------------------------------------------------
    drawInstrumentDeck(ctx) {
      const h = H - DECK_Y;
      // Dark abyssal blue & teal riveted console
      const deckGrad = ctx.createLinearGradient(0, DECK_Y, 0, H);
      deckGrad.addColorStop(0, "#0a3346");
      deckGrad.addColorStop(0.12, "#062133");
      deckGrad.addColorStop(1, "#030f1a");
      ctx.fillStyle = deckGrad;
      ctx.fillRect(0, DECK_Y, W, h);

      // Top glowing aqua-teal rail separator
      const railGrad = ctx.createLinearGradient(0, DECK_Y, 0, DECK_Y + 12);
      railGrad.addColorStop(0, "#72f6ec");
      railGrad.addColorStop(0.45, "#198996");
      railGrad.addColorStop(1, "#083040");
      ctx.fillStyle = railGrad;
      ctx.fillRect(0, DECK_Y, W, 9);

      // Decorative aqua-lit rivets
      for (let rx = 28; rx < W; rx += 64) {
        ctx.fillStyle = "#35e0d8";
        ctx.beginPath(); ctx.arc(rx, DECK_Y + 20, 2.8, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(rx, H - 14, 2.8, 0, Math.PI * 2); ctx.fill();
      }

      // 1. Left Control Buttons: PUMP & VENT
      this.drawConsoleButton(
        ctx,
        UI.pumpBtn,
        "PUMP ▲",
        "W / HOLD CLICK",
        this.isPumping,
        "#1aa3ad",
        "#0b4252"
      );
      this.drawConsoleButton(
        ctx,
        UI.ventBtn,
        "VENT ▼",
        "S / ↓ / R-CLICK",
        this.isVenting,
        "#187ca0",
        "#082b42"
      );

      // 2. Centerpiece: Glass Manometer Tube + Aqua Sweet Spot Band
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
        ready ? "#27b5ad" : "#2e4852",
        ready ? "#0b464a" : "#15252e",
        cdFrac
      );
    }

    drawConsoleButton(ctx, r, title, sub, active, topCol, botCol, progress = 0) {
      ctx.save();
      const pressY = active ? 3 : 0;

      // Recess shadow
      ctx.fillStyle = "#020a12";
      roundRectPath(ctx, r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16);
      ctx.fill();

      // Main glass-teal button plate
      const g = ctx.createLinearGradient(0, r.y + pressY, 0, r.y + r.h + pressY);
      g.addColorStop(0, active ? "#9efbf4" : topCol);
      g.addColorStop(1, active ? "#1a8f96" : botCol);
      ctx.fillStyle = g;
      roundRectPath(ctx, r.x, r.y + pressY, r.w, r.h - pressY, 12);
      ctx.fill();

      // Cooldown fill bar if provided
      if (progress > 0) {
        ctx.fillStyle = "rgba(2, 12, 20, 0.56)";
        roundRectPath(ctx, r.x, r.y + pressY, r.w * progress, r.h - pressY, 12);
        ctx.fill();
      }

      ctx.strokeStyle = active ? "#e0fffd" : "#4ee8e0";
      ctx.lineWidth = 2.6;
      roundRectPath(ctx, r.x, r.y + pressY, r.w, r.h - pressY, 12);
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = active ? "#04222c" : "#ebfffd";
      ctx.font = "800 22px Georgia, serif";
      ctx.fillText(title, r.x + r.w / 2, r.y + pressY + 52);

      ctx.fillStyle = active ? "#0a3c4a" : "rgba(182, 246, 244, 0.85)";
      ctx.font = "700 13px 'Trebuchet MS', sans-serif";
      ctx.fillText(sub, r.x + r.w / 2, r.y + pressY + 84);
      ctx.restore();
    }

    drawManometerCenter(ctx) {
      const gx = 508;
      const gy = 532;
      const gw = 492;
      const gh = 156;

      // Deep-sea instrument housing plate
      ctx.fillStyle = "#020b14";
      roundRectPath(ctx, gx - 6, gy - 6, gw + 12, gh + 12, 16);
      ctx.fill();
      const bg = ctx.createLinearGradient(0, gy, 0, gy + gh);
      bg.addColorStop(0, "#093345");
      bg.addColorStop(1, "#041826");
      ctx.fillStyle = bg;
      roundRectPath(ctx, gx, gy, gw, gh, 12);
      ctx.fill();
      ctx.strokeStyle = this.inTrim ? "#72f6ec" : this.pressure > 82 || this.pressure < 18 ? "#ff6854" : "#22a8ae";
      ctx.lineWidth = 3;
      roundRectPath(ctx, gx, gy, gw, gh, 12);
      ctx.stroke();

      // Title + Ambient Current Status
      ctx.font = "800 13px Georgia, serif";
      ctx.textAlign = "left";
      ctx.fillStyle = "#a6fff9";
      ctx.fillText("STEAM MANOMETER · ΔP", gx + 20, gy + 26);

      ctx.textAlign = "right";
      ctx.fillStyle = this.calmTimer > 0 ? "#b8fffb" : this.ambientForce > 9 ? "#ffd18c" : this.ambientForce < -9 ? "#72f6ec" : "#89c9ce";
      ctx.font = "700 12px 'Trebuchet MS', sans-serif";
      ctx.fillText(this.ambientLabel, gx + gw - 20, gy + 26);

      // Horizontal Glass Manometer Tube
      const tx = gx + 24;
      const ty = gy + 48;
      const tw = gw - 166;
      const th = 42;

      // Tube dark interior
      ctx.fillStyle = "#03101a";
      roundRectPath(ctx, tx, ty, tw, th, 21);
      ctx.fill();

      // Danger caps on left (stall) and right (overpressure)
      ctx.fillStyle = "rgba(255, 88, 72, 0.30)";
      roundRectPath(ctx, tx, ty, tw * 0.16, th, 21);
      ctx.fill();
      roundRectPath(ctx, tx + tw * 0.84, ty, tw * 0.16, th, 21);
      ctx.fill();

      // Moving Glowing Aqua "TRIM" Sweet-Spot Band
      const bStart = clamp((this.targetCenter - this.targetWidth / 2) / 100, 0, 1);
      const bEnd = clamp((this.targetCenter + this.targetWidth / 2) / 100, 0, 1);
      const bandX = tx + tw * bStart;
      const bandW = tw * (bEnd - bStart);
      ctx.fillStyle = this.inTrim ? "rgba(53, 224, 216, 0.38)" : "rgba(53, 224, 216, 0.20)";
      ctx.fillRect(bandX, ty + 2, bandW, th - 4);
      ctx.strokeStyle = this.inTrim ? "#a8fffa" : "#2bc9c4";
      ctx.lineWidth = 2;
      ctx.strokeRect(bandX, ty + 2, bandW, th - 4);

      // Pressurized Aqua/Teal Liquid Column
      const fillFrac = clamp(this.displayPressure / 100, 0, 1);
      const fillW = Math.max(12, tw * fillFrac);
      const liqGrad = ctx.createLinearGradient(tx, ty, tx + fillW, ty);
      if (this.pressure > 82 || this.pressure < 18) {
        liqGrad.addColorStop(0, "#a82d26");
        liqGrad.addColorStop(1, "#ff785e");
      } else if (this.inTrim) {
        liqGrad.addColorStop(0, "#0c6e78");
        liqGrad.addColorStop(1, "#72f6ec");
      } else {
        liqGrad.addColorStop(0, "#0a4c6e");
        liqGrad.addColorStop(1, "#32c4cf");
      }
      ctx.save();
      roundRectPath(ctx, tx + 2, ty + 4, tw - 4, th - 8, 17);
      ctx.clip();
      ctx.fillStyle = liqGrad;
      ctx.fillRect(tx, ty + 4, fillW + this.liquidSlosh * 0.4, th - 8);

      // Rising micro-bubbles inside the manometer liquid
      ctx.fillStyle = "rgba(220, 255, 252, 0.48)";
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
      ctx.fillStyle = "#e6fffe";
      ctx.fillRect(nx - 2, ty - 4, 4, th + 8);
      ctx.beginPath();
      ctx.moveTo(nx, ty - 2);
      ctx.lineTo(nx - 6, ty - 11);
      ctx.lineTo(nx + 6, ty - 11);
      ctx.closePath();
      ctx.fill();

      // Glass specular highlight
      ctx.fillStyle = "rgba(208, 255, 251, 0.16)";
      roundRectPath(ctx, tx + 8, ty + 5, tw - 16, 10, 5);
      ctx.fill();

      // Outer aqua-teal tube rim
      ctx.strokeStyle = "#48e2da";
      ctx.lineWidth = 2.4;
      roundRectPath(ctx, tx, ty, tw, th, 21);
      ctx.stroke();

      // Scale ticks (0..100 PSI)
      ctx.fillStyle = "#8bc8cc";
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
      ctx.fillStyle = this.inTrim ? "#88fff8" : "#9bd4d8";
      ctx.fillText(
        this.inTrim
          ? `● IN TRIM  ·  COMBO ×${this.combo}`
          : this.pressure > this.targetCenter
          ? "▲ TOO HIGH · VENT (S / ↓)"
          : "▼ TOO LOW · PUMP (W / CLICK)",
        tx + 2,
        gy + gh - 18
      );

      // Right Circular Analog Dial Readout
      const dx = gx + gw - 74;
      const dy = gy + 90;
      const dr = 52;
      ctx.fillStyle = "#041c2c";
      ctx.beginPath(); ctx.arc(dx, dy, dr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#35d4ce";
      ctx.lineWidth = 5;
      ctx.stroke();

      // Sweet-spot arc on circular dial
      const startA = Math.PI * 0.75;
      const sweep = Math.PI * 1.5;
      ctx.strokeStyle = "#5cf4ea";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(dx, dy, dr - 11, startA + sweep * bStart, startA + sweep * bEnd);
      ctx.stroke();

      // Needle
      const nAng = startA + sweep * fillFrac;
      ctx.strokeStyle = this.pressure > 82 || this.pressure < 18 ? "#ff6854" : "#e2fffd";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx + Math.cos(nAng) * (dr - 13), dy + Math.sin(nAng) * (dr - 13));
      ctx.stroke();

      ctx.fillStyle = "#35e0d8";
      ctx.beginPath(); ctx.arc(dx, dy, 5, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = "#e2fffd";
      ctx.font = "800 18px ui-monospace, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText(Math.round(this.displayPressure), dx, dy + 28);
      ctx.font = "700 9px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#76c4c8";
      ctx.fillText("PSI", dx, dy + 39);
    }

    // -----------------------------------------------------------------
    // Top Minimal HUD Strip
    // -----------------------------------------------------------------
    drawTopHUD(ctx, pal) {
      ctx.fillStyle = "rgba(3, 18, 30, 0.78)";
      ctx.fillRect(0, 0, W, HUD_H);
      ctx.fillStyle = "#22a8ae";
      ctx.fillRect(0, HUD_H - 2, W, 2);

      // Left: Hull Integrity Shields
      ctx.font = "700 12px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#8bc8cc";
      ctx.textAlign = "left";
      ctx.fillText("HULL", 24, 24);
      for (let i = 0; i < this.maxHull; i++) {
        const px = 24 + i * 32;
        const intact = i < this.hull;
        ctx.fillStyle = intact ? "#35e0d8" : "rgba(114, 246, 236, 0.12)";
        roundRectPath(ctx, px, 30, 24, 14, 4);
        ctx.fill();
        ctx.strokeStyle = intact ? "#d8fffc" : "rgba(114, 246, 236, 0.24)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // Score & Voyage Distance (tabular monospace numbers)
      ctx.font = "700 11px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#7cbcc2";
      ctx.fillText("SCORE", 184, 22);
      ctx.fillText("DEPTH RUN", 344, 22);
      ctx.fillText("BEST", 514, 22);

      ctx.font = "800 22px ui-monospace, Consolas, monospace";
      ctx.fillStyle = "#e8fffd";
      ctx.fillText(Math.floor(this.score).toLocaleString(), 184, 46);
      ctx.fillText(`${Math.floor(this.distance)} NM`, 344, 46);
      ctx.fillStyle = "#72f6ec";
      ctx.fillText(Math.max(this.bestScore, Math.floor(this.score)).toLocaleString(), 514, 46);

      // Center-right: Current Depth Zone & League
      ctx.textAlign = "right";
      ctx.font = "700 11px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#96d8dc";
      ctx.fillText(`LEAGUE ${this.league}  ·  ${pal.name}`, 1126, 26);

      ctx.font = "700 14px Georgia, serif";
      ctx.fillStyle = this.inTrim ? "#88fff8" : "#56d6d2";
      ctx.fillText(`TRIM ×${this.combo}  ·  A/D TRIM`, 1126, 46);

      // Sound & Pause mini aqua-teal buttons
      this.drawMiniIconBtn(ctx, UI.muteBtn, this.sound.muted ? "🔇" : "🔊");
      this.drawMiniIconBtn(ctx, UI.pauseBtn, this.state === STATE.PAUSED ? "▶" : "❚❚");
    }

    drawMiniIconBtn(ctx, r, glyph) {
      ctx.fillStyle = "#082d40";
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 7);
      ctx.fill();
      ctx.strokeStyle = "#35d4ce";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.fillStyle = "#e2fffd";
      ctx.font = "700 16px 'Segoe UI Symbol', 'Trebuchet MS', sans-serif";
      ctx.fillText(glyph, r.x + r.w / 2, r.y + 23);
    }

    // -----------------------------------------------------------------
    // Underwater Frosted Overlays (Title / Pause / Game Over)
    // -----------------------------------------------------------------
    drawTitleOverlay(ctx) {
      ctx.fillStyle = "rgba(2, 12, 22, 0.34)";
      ctx.fillRect(0, HUD_H, W, DECK_Y - HUD_H);

      const cx = W / 2;
      const cw = 640;
      const ch = 264;
      const cx0 = cx - cw / 2;
      const cy0 = 196;

      ctx.fillStyle = "rgba(4, 24, 38, 0.84)";
      roundRectPath(ctx, cx0, cy0, cw, ch, 20);
      ctx.fill();
      ctx.strokeStyle = "#3ee8e0";
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "800 38px Georgia, serif";
      ctx.fillStyle = "#d4fffb";
      ctx.fillText("READY TO DIVE", cx, cy0 + 68);

      ctx.font = "700 16px 'Trebuchet MS', sans-serif";
      ctx.fillStyle = "#96dce0";
      ctx.fillText("Navigate the sunken galleon trench by balancing steam PSI inside the aqua trim band.", cx, cy0 + 108);

      ctx.font = "700 14px ui-monospace, Consolas, monospace";
      ctx.fillStyle = "#72f6ec";
      ctx.fillText("JUMP ON SOLID LEDGES   ·   BALANCE BOILER PSI WITH W / S", cx, cy0 + 144);

      this.drawOverlayBtn(ctx, UI.startBtn, "LAUNCH EXPEDITION", "#1fb0b5", "#094858");
    }

    drawPauseOverlay(ctx) {
      ctx.fillStyle = "rgba(2, 10, 18, 0.58)";
      ctx.fillRect(0, 0, W, H);

      const cw = 420;
      const ch = 264;
      ctx.fillStyle = "rgba(4, 24, 38, 0.94)";
      roundRectPath(ctx, W / 2 - cw / 2, 224, cw, ch, 18);
      ctx.fill();
      ctx.strokeStyle = "#3ee8e0";
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "800 36px Georgia, serif";
      ctx.fillStyle = "#d4fffb";
      ctx.fillText("EXPEDITION PAUSED", W / 2, 286);

      this.drawOverlayBtn(ctx, UI.resumeBtn, "RESUME", "#22b8b2", "#0a4e5c");
      this.drawOverlayBtn(ctx, UI.restartBtn, "RESTART DIVE", "#156a82", "#083044");
    }

    drawGameOverOverlay(ctx) {
      ctx.fillStyle = "rgba(2, 10, 18, 0.62)";
      ctx.fillRect(0, HUD_H, W, DECK_Y - HUD_H);

      const cw = 560;
      const ch = 368;
      const x0 = W / 2 - cw / 2;
      const y0 = 136;

      ctx.fillStyle = "rgba(4, 24, 38, 0.94)";
      roundRectPath(ctx, x0, y0, cw, ch, 20);
      ctx.fill();
      ctx.strokeStyle = this.newRecord ? "#72f6ec" : "#2ebcb8";
      ctx.lineWidth = 3.2;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.font = "800 38px Georgia, serif";
      ctx.fillStyle = "#9efbf4";
      ctx.fillText("EXPEDITION ENDED", W / 2, y0 + 62);

      if (this.newRecord) {
        ctx.font = "800 14px 'Trebuchet MS', sans-serif";
        ctx.fillStyle = "#72f6ec";
        ctx.fillText("★ NEW ABYSSAL RECORD! ★", W / 2, y0 + 90);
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
        ctx.fillStyle = "#7ebec4";
        ctx.fillText(row[0], sx, sy);
        ctx.font = "800 26px ui-monospace, Consolas, monospace";
        ctx.fillStyle = "#e8fffd";
        ctx.fillText(row[1], sx, sy + 30);
        ctx.font = "700 13px 'Trebuchet MS', sans-serif";
      });

      this.drawOverlayBtn(ctx, UI.retryBtn, "DIVE AGAIN", "#1fb0b5", "#094858");
    }

    drawOverlayBtn(ctx, r, label, topCol, botCol) {
      const hover = hitRect(this.pointer.x, this.pointer.y, r);
      const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
      g.addColorStop(0, hover ? "#9efbf4" : topCol);
      g.addColorStop(1, hover ? "#178490" : botCol);
      ctx.fillStyle = g;
      roundRectPath(ctx, r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.strokeStyle = hover ? "#ffffff" : "#72f6ec";
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.fillStyle = hover ? "#04202b" : "#ebfffd";
      ctx.font = "800 20px Georgia, serif";
      ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + 7);
    }
  }

  // Boot the game once DOM is ready
  const canvas = document.getElementById("gameCanvas");
  if (canvas) {
    new GalleonManometer(canvas);
  }
})();

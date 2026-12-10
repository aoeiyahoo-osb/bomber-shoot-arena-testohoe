(() => {
  'use strict';

  /* ========================================================================
     CONSTANTS & CONFIGURATION
     ======================================================================== */
  const COLS = 15;
  const ROWS = 13;
  const TILE = 64;
  const CANVAS_W = COLS * TILE; // 960
  const CANVAS_H = ROWS * TILE; // 832

  const MAX_PLAYERS = 6;
  const START_HP = 3;
  const MAX_HP = 5;
  const MATCH_DURATION = 120; // 02:00
  const SUDDEN_DEATH_TIME = 40; // Triggers at 00:40 remaining
  const BOMB_FUSE = 2.5; // 2.5 seconds fuse
  const EXPLOSION_DURATION = 0.48;
  const INVULN_DURATION = 0.9;
  const SHOTGUN_DURATION = 12.0;

  const TILE_EMPTY = 0;
  const TILE_STONE = 1;
  const TILE_CRATE = 2;
  const TILE_SHRINK = 3;

  const PEER_PREFIX = 'bombershoot-v1-';
  const PEER_CONFIG = {
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    }
  };

  const COLOR_KEYS = ['red', 'blue', 'yellow', 'green', 'orange', 'purple'];
  const COLORS = {
    red:    { label: 'แดง',    en: 'RED',    main: '#e83b3b', dark: '#9c1b1b', light: '#ff7a70', accent: '#ffcf40', bullet: '#ff6644' },
    blue:   { label: 'น้ำเงิน', en: 'BLUE',   main: '#2e82ff', dark: '#1547a3', light: '#73b4ff', accent: '#6ef2ff', bullet: '#4ce4ff' },
    yellow: { label: 'เหลือง',  en: 'YELLOW', main: '#f5be2e', dark: '#b37a0b', light: '#ffe17a', accent: '#ff7326', bullet: '#ffe259' },
    green:  { label: 'เขียว',   en: 'GREEN',  main: '#3cc44f', dark: '#1f7a2c', light: '#7bf08a', accent: '#ff6392', bullet: '#6dff7d' },
    orange: { label: 'ส้ม',     en: 'ORANGE', main: '#ff7a22', dark: '#b54607', light: '#ffb266', accent: '#fff066', bullet: '#ffa33b' },
    purple: { label: 'ม่วง',    en: 'PURPLE', main: '#9b4dff', dark: '#5b20b0', light: '#c994ff', accent: '#4af2ff', bullet: '#d47dff' }
  };

  const POWERUP_TYPES = ['speed', 'range', 'firerate', 'heart', 'shotgun'];

  // 6 Symmetrical Safe Spawn Coordinates (odd col, odd row -> never stone)
  const SPAWN_POINTS = [
    { col: 1,  row: 1,  dir: 'right' },
    { col: 13, row: 11, dir: 'left'  },
    { col: 13, row: 1,  dir: 'left'  },
    { col: 1,  row: 11, dir: 'right' },
    { col: 7,  row: 1,  dir: 'down'  },
    { col: 7,  row: 11, dir: 'up'    }
  ];

  const DIR_VEC = {
    up:    { x: 0,  y: -1 },
    down:  { x: 0,  y: 1  },
    left:  { x: -1, y: 0  },
    right: { x: 1,  y: 0  }
  };

  /* ========================================================================
     SECURITY & SANITIZATION HELPERS
     ======================================================================== */
  function sanitizeName(raw) {
    if (typeof raw !== 'string') return 'PLAYER';
    // Keep ASCII letters, digits, Thai characters, space, underscore, hyphen
    const cleaned = raw
      .replace(/[^\u0E00-\u0E7FA-Za-z0-9 _-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 12);
    return cleaned.length > 0 ? cleaned : 'PLAYER';
  }

  function sanitizeColor(raw) {
    return typeof raw === 'string' && COLOR_KEYS.includes(raw) ? raw : COLOR_KEYS[0];
  }

  function normalizeRoomCode(raw) {
    if (typeof raw !== 'string') return '';
    const alnum = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (alnum.length !== 6) return '';
    return alnum.slice(0, 2) + '-' + alnum.slice(2, 6);
  }

  function codeToPeerId(formattedCode) {
    return PEER_PREFIX + formattedCode.replace(/-/g, '');
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    if (window.crypto && window.crypto.getRandomValues) {
      const buf = new Uint32Array(4);
      window.crypto.getRandomValues(buf);
      for (let i = 0; i < 4; i++) {
        suffix += chars[buf[i] % chars.length];
      }
    } else {
      for (let i = 0; i < 4; i++) {
        suffix += chars[Math.floor(Math.random() * chars.length)];
      }
    }
    return 'BM-' + suffix;
  }

  function clamp(v, min, max) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return min;
    return v < min ? min : v > max ? max : v;
  }

  function isValidDir(d) {
    return d === 'up' || d === 'down' || d === 'left' || d === 'right';
  }

  function tileIndex(col, row) {
    return row * COLS + col;
  }

  function inBounds(col, row) {
    return col >= 0 && col < COLS && row >= 0 && row < ROWS;
  }

  function roundedRectPath(g, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rad, y);
    g.arcTo(x + w, y, x + w, y + h, rad);
    g.arcTo(x + w, y + h, x, y + h, rad);
    g.arcTo(x, y + h, x, y, rad);
    g.arcTo(x, y, x + w, y, rad);
    g.closePath();
  }

  /* ========================================================================
     RETRO WEB AUDIO SYNTHESIZER (No external audio files needed)
     ======================================================================== */
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
    }

    unlock() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    play(name) {
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      try {
        switch (name) {
          case 'shoot':
            this._tone('square', 720, 220, 0.09, 0.08, now);
            break;
          case 'shotgun':
            this._tone('sawtooth', 420, 110, 0.14, 0.11, now);
            this._noise(0.11, 0.12, now);
            break;
          case 'bomb':
            this._tone('triangle', 220, 120, 0.08, 0.1, now);
            break;
          case 'explode':
            this._noise(0.32, 0.22, now);
            this._tone('sawtooth', 140, 38, 0.3, 0.16, now);
            break;
          case 'crateHit':
            this._tone('square', 240, 160, 0.05, 0.06, now);
            break;
          case 'crateBreak':
            this._noise(0.12, 0.1, now);
            this._tone('triangle', 190, 90, 0.1, 0.08, now);
            break;
          case 'pickup':
            this._tone('square', 520, 780, 0.08, 0.08, now);
            this._tone('square', 780, 1040, 0.1, 0.08, now + 0.07);
            break;
          case 'hurt':
            this._tone('sawtooth', 310, 110, 0.18, 0.13, now);
            break;
          case 'sdStart':
            this._tone('sawtooth', 440, 620, 0.18, 0.12, now);
            this._tone('sawtooth', 440, 620, 0.18, 0.12, now + 0.22);
            this._tone('sawtooth', 520, 760, 0.24, 0.14, now + 0.44);
            break;
          case 'sdSlam':
            this._tone('triangle', 130, 45, 0.14, 0.12, now);
            this._noise(0.08, 0.08, now);
            break;
          case 'win':
            this._tone('square', 523, 523, 0.1, 0.09, now);
            this._tone('square', 659, 659, 0.1, 0.09, now + 0.11);
            this._tone('square', 784, 784, 0.1, 0.09, now + 0.22);
            this._tone('square', 1046, 1046, 0.28, 0.11, now + 0.33);
            break;
          default:
            break;
        }
      } catch (_) {
        // Ignore audio scheduling errors
      }
    }

    _tone(type, f1, f2, dur, vol, start) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f1, start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f2), start + dur);
      gain.gain.setValueAtTime(vol, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.01);
    }

    _noise(dur, vol, start) {
      const sampleRate = this.ctx.sampleRate;
      const len = Math.max(1, Math.floor(sampleRate * dur));
      const buffer = this.ctx.createBuffer(1, len, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(start);
    }
  }

  /* ========================================================================
     CANVAS PIXEL-ART SPRITE CACHE & RENDERER (Inspired by mockup.png)
     ======================================================================== */
  class SpriteRenderer {
    constructor() {
      this.tiles = {};
      this.portraits = {};
      this.staticBg = null;
      this._buildTileSprites();
      this._buildStaticArenaBg();
      this._buildPortraits();
    }

    _makeCanvas(w, h) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    }

    _buildTileSprites() {
      // Grass Light & Grass Dark (checkerboard arena floor)
      this.tiles.grassLight = this._drawGrass('#63ad45', '#559c39', true);
      this.tiles.grassDark  = this._drawGrass('#4f9737', '#44862e', false);

      // Indestructible Stone Block (beveled with cross carving)
      this.tiles.stone = this._drawStoneBlock('#8f9bab', '#6e7a8a', '#b3bfd0', '#485260', false);

      // Sudden Death Heavy Shrinking Stone Block (darker iron-trimmed stone)
      this.tiles.shrink = this._drawStoneBlock('#687282', '#4a5261', '#8894a6', '#2c333d', true);

      // Wooden Crate (intact & cracked)
      this.tiles.crate = this._drawWoodenCrate(false);
      this.tiles.crateDamaged = this._drawWoodenCrate(true);

      // Wooden Barrel variant (intact & cracked)
      this.tiles.barrel = this._drawWoodenBarrel(false);
      this.tiles.barrelDamaged = this._drawWoodenBarrel(true);
    }

    _buildStaticArenaBg() {
      // Pre-render all 195 grass tiles + permanent border & pillar stone blocks into ONE canvas (huge mobile FPS boost!)
      const c = this._makeCanvas(CANVAS_W, CANVAS_H);
      const g = c.getContext('2d');
      for (let r = 0; r < ROWS; r++) {
        for (let cIdx = 0; cIdx < COLS; cIdx++) {
          const x = cIdx * TILE;
          const y = r * TILE;
          const grassSprite = (r + cIdx) % 2 === 0 ? this.tiles.grassLight : this.tiles.grassDark;
          g.drawImage(grassSprite, x, y);
          const isBorder = r === 0 || r === ROWS - 1 || cIdx === 0 || cIdx === COLS - 1;
          const isPillar = r % 2 === 0 && cIdx % 2 === 0;
          if (isBorder || isPillar) {
            g.drawImage(this.tiles.stone, x, y);
          }
        }
      }
      this.staticBg = c;
    }

    _drawGrass(base, tuft, hasExtraTuft) {
      const c = this._makeCanvas(TILE, TILE);
      const g = c.getContext('2d');
      g.fillStyle = base;
      g.fillRect(0, 0, TILE, TILE);

      // Subtle top/left soft pixel bevel
      g.fillStyle = 'rgba(255,255,255,0.05)';
      g.fillRect(0, 0, TILE, 2);
      g.fillRect(0, 0, 2, TILE);

      // Small pixel grass blades
      g.fillStyle = tuft;
      if (hasExtraTuft) {
        g.fillRect(12, 44, 3, 7);
        g.fillRect(16, 46, 3, 5);
        g.fillRect(46, 16, 3, 6);
      } else {
        g.fillRect(42, 42, 3, 6);
        g.fillRect(46, 44, 3, 4);
      }
      return c;
    }

    _drawStoneBlock(mid, dark, light, outline, isSuddenDeath) {
      const c = this._makeCanvas(TILE, TILE);
      const g = c.getContext('2d');

      // Outer dark border
      g.fillStyle = outline;
      g.fillRect(0, 0, TILE, TILE);

      // Main 3D stone body
      g.fillStyle = mid;
      g.fillRect(3, 3, TILE - 6, TILE - 6);

      // Top highlight & bottom shadow bevel
      g.fillStyle = light;
      g.fillRect(3, 3, TILE - 6, 7);
      g.fillRect(3, 3, 6, TILE - 10);

      g.fillStyle = dark;
      g.fillRect(3, TILE - 11, TILE - 6, 8);
      g.fillRect(TILE - 9, 9, 6, TILE - 12);

      // Inner recessed panel & carved cross motif (matching mockup.png)
      g.fillStyle = dark;
      g.fillRect(13, 12, TILE - 26, TILE - 28);
      g.fillStyle = light;
      g.fillRect(15, 14, TILE - 30, TILE - 32);
      g.fillStyle = mid;
      g.fillRect(18, 17, TILE - 36, TILE - 38);

      // Carved cross indentations
      g.fillStyle = dark;
      g.fillRect(TILE / 2 - 3, 14, 6, 8);
      g.fillRect(TILE / 2 - 3, TILE - 26, 6, 8);
      g.fillRect(15, TILE / 2 - 5, 8, 6);
      g.fillRect(TILE - 23, TILE / 2 - 5, 8, 6);

      if (isSuddenDeath) {
        // Red hazard rivets on corners for Sudden Death blocks
        g.fillStyle = '#ff5238';
        g.fillRect(7, 7, 5, 5);
        g.fillRect(TILE - 12, 7, 5, 5);
        g.fillRect(7, TILE - 16, 5, 5);
        g.fillRect(TILE - 12, TILE - 16, 5, 5);
      } else {
        // Subtle stone corner speckles
        g.fillStyle = 'rgba(0,0,0,0.16)';
        g.fillRect(8, 8, 3, 3);
        g.fillRect(TILE - 12, 8, 3, 3);
      }

      return c;
    }

    _drawWoodenCrate(damaged) {
      const c = this._makeCanvas(TILE, TILE);
      const g = c.getContext('2d');
      const pad = 4;

      // Ground drop shadow
      g.fillStyle = 'rgba(0, 0, 0, 0.25)';
      g.fillRect(pad + 2, TILE - 7, TILE - pad * 2, 6);

      // Dark outline
      g.fillStyle = '#381f0e';
      g.fillRect(pad, pad, TILE - pad * 2, TILE - pad * 2 - 2);

      // Outer wood frame
      g.fillStyle = '#b8763b';
      g.fillRect(pad + 3, pad + 3, TILE - pad * 2 - 6, TILE - pad * 2 - 8);

      // Top light edge & bottom shade
      g.fillStyle = '#d99852';
      g.fillRect(pad + 3, pad + 3, TILE - pad * 2 - 6, 5);
      g.fillStyle = '#874f21';
      g.fillRect(pad + 3, TILE - pad - 10, TILE - pad * 2 - 6, 5);

      // Recessed center slats
      g.fillStyle = '#9c5e28';
      g.fillRect(pad + 9, pad + 9, TILE - pad * 2 - 18, TILE - pad * 2 - 20);

      // Horizontal plank lines
      g.fillStyle = '#5e3415';
      g.fillRect(pad + 9, 24, TILE - pad * 2 - 18, 3);
      g.fillRect(pad + 9, 36, TILE - pad * 2 - 18, 3);

      // Plank highlights
      g.fillStyle = '#c48141';
      g.fillRect(pad + 10, 15, TILE - pad * 2 - 20, 3);
      g.fillRect(pad + 10, 27, TILE - pad * 2 - 20, 3);
      g.fillRect(pad + 10, 39, TILE - pad * 2 - 20, 3);

      // Corner nails
      g.fillStyle = '#472711';
      g.fillRect(pad + 5, pad + 5, 3, 3);
      g.fillRect(TILE - pad - 8, pad + 5, 3, 3);
      g.fillRect(pad + 5, TILE - pad - 12, 3, 3);
      g.fillRect(TILE - pad - 8, TILE - pad - 12, 3, 3);

      if (damaged) {
        // Jagged crack across crate
        g.strokeStyle = '#261206';
        g.lineWidth = 3.2;
        g.beginPath();
        g.moveTo(16, 12);
        g.lineTo(28, 25);
        g.lineTo(24, 34);
        g.lineTo(44, 48);
        g.stroke();

        g.strokeStyle = '#ffd59e';
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(18, 12);
        g.lineTo(30, 25);
        g.stroke();
      }

      return c;
    }

    _drawWoodenBarrel(damaged) {
      const c = this._makeCanvas(TILE, TILE);
      const g = c.getContext('2d');

      // Shadow
      g.fillStyle = 'rgba(0, 0, 0, 0.28)';
      g.beginPath();
      g.ellipse(TILE / 2, TILE - 8, 22, 7, 0, 0, Math.PI * 2);
      g.fill();

      // Barrel silhouette outline
      g.fillStyle = '#2d180a';
      roundedRectPath(g, 11, 7, TILE - 22, TILE - 15, 14);
      g.fill();

      // Main barrel wood
      g.fillStyle = '#a86732';
      roundedRectPath(g, 14, 10, TILE - 28, TILE - 21, 11);
      g.fill();

      // Vertical stave shading
      g.fillStyle = '#c98547';
      g.fillRect(21, 12, 8, TILE - 25);
      g.fillStyle = '#7e491f';
      g.fillRect(39, 12, 7, TILE - 25);

      // Vertical stave grooves
      g.fillStyle = '#4f2b11';
      g.fillRect(24, 13, 2, TILE - 27);
      g.fillRect(32, 11, 2, TILE - 23);
      g.fillRect(40, 13, 2, TILE - 27);

      // Barrel top lid
      g.fillStyle = '#d19254';
      g.beginPath();
      g.ellipse(TILE / 2, 15, 16, 5, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#3d210d';
      g.lineWidth = 2.5;
      g.stroke();

      // Two iron hoops
      g.fillStyle = '#5c6675';
      g.fillRect(13, 22, TILE - 26, 5);
      g.fillRect(13, 41, TILE - 26, 5);
      g.fillStyle = '#9aa6b8';
      g.fillRect(15, 23, TILE - 34, 2);
      g.fillRect(15, 42, TILE - 34, 2);

      if (damaged) {
        g.strokeStyle = '#241106';
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(22, 18);
        g.lineTo(34, 33);
        g.lineTo(29, 48);
        g.stroke();
      }

      return c;
    }

    _buildPortraits() {
      for (const colorKey of COLOR_KEYS) {
        const c = this._makeCanvas(48, 48);
        const g = c.getContext('2d');
        const col = COLORS[colorKey];

        // Framed portrait backdrop matching mockup.png HUD icons
        g.fillStyle = col.dark;
        g.fillRect(0, 0, 48, 48);
        g.fillStyle = col.main;
        g.fillRect(3, 3, 42, 42);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(3, 3, 42, 10);

        // Draw character bust centered
        g.save();
        g.translate(24, 30);
        g.scale(1.15, 1.15);
        this.drawCharacterHead(g, colorKey, 'down');
        g.restore();

        this.portraits[colorKey] = c.toDataURL('image/png');
      }
    }

    drawCharacterHead(g, colorKey, dir) {
      const col = COLORS[colorKey] || COLORS.red;

      // Head base
      g.fillStyle = '#181e28';
      roundedRectPath(g, -13, -15, 26, 23, 8);
      g.fill();

      // Helmet / hair base
      g.fillStyle = col.main;
      roundedRectPath(g, -11, -13, 22, 19, 6);
      g.fill();

      // Top highlight
      g.fillStyle = col.light;
      g.fillRect(-8, -12, 16, 4);

      // Face skin window (not shown when facing up)
      if (dir !== 'up') {
        const fx = dir === 'left' ? -10 : dir === 'right' ? -4 : -8;
        g.fillStyle = '#ffdbb5';
        roundedRectPath(g, fx, -6, 15, 10, 3);
        g.fill();

        // Eyes
        g.fillStyle = '#141820';
        if (dir === 'left') {
          g.fillRect(-8, -4, 3, 5);
          g.fillRect(-2, -4, 3, 5);
        } else if (dir === 'right') {
          g.fillRect(0, -4, 3, 5);
          g.fillRect(6, -4, 3, 5);
        } else {
          g.fillRect(-5, -4, 3, 5);
          g.fillRect(3, -4, 3, 5);
        }
      }

      // Unique headgear per color (matching mockup.png styles)
      if (colorKey === 'red') {
        // Aviator goggles + bobble antenna
        g.fillStyle = '#181e28';
        g.fillRect(-2, -20, 4, 6);
        g.fillStyle = col.accent;
        g.beginPath();
        g.arc(0, -20, 3.5, 0, Math.PI * 2);
        g.fill();
        if (dir !== 'up') {
          g.fillStyle = '#3b2416';
          g.fillRect(-10, -11, 20, 5);
          g.fillStyle = '#8ef5ff';
          g.fillRect(-8, -10, 6, 3);
          g.fillRect(2, -10, 6, 3);
        }
      } else if (colorKey === 'blue') {
        // Spiky hair spikes
        g.fillStyle = col.main;
        g.strokeStyle = '#141b26';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(-11, -10);
        g.lineTo(-14, -19);
        g.lineTo(-5, -14);
        g.lineTo(0, -21);
        g.lineTo(6, -14);
        g.lineTo(14, -18);
        g.lineTo(10, -10);
        g.closePath();
        g.fill();
        g.stroke();
      } else if (colorKey === 'yellow') {
        // Ninja headband + side tails
        g.fillStyle = col.accent;
        g.fillRect(-12, -11, 24, 4);
        g.fillStyle = '#fff5cc';
        g.fillRect(-4, -11, 8, 4);
        // Trailing cloth ribbon
        g.fillStyle = col.main;
        g.fillRect(-16, -10, 5, 3);
        g.fillRect(-17, -6, 4, 3);
      } else if (colorKey === 'green') {
        // Classic bomber helmet with pink/red antenna
        g.fillStyle = '#181e28';
        g.fillRect(2, -20, 3, 7);
        g.fillStyle = col.accent;
        g.beginPath();
        g.arc(4, -20, 4, 0, Math.PI * 2);
        g.fill();
      } else if (colorKey === 'orange') {
        // Ranger cap brim
        g.fillStyle = col.dark;
        g.fillRect(-12, -10, 24, 4);
        g.fillStyle = col.accent;
        g.fillRect(-3, -13, 6, 3);
      } else if (colorKey === 'purple') {
        // Cyber visor strip
        if (dir !== 'up') {
          g.fillStyle = '#121824';
          g.fillRect(-10, -6, 20, 6);
          g.fillStyle = col.accent;
          g.fillRect(-8, -5, 16, 4);
        }
      }
    }

    drawPlayer(g, p, isLocal, timeSec) {
      if (!p.alive) return;

      // Invulnerability blink
      if (p.inv > 0 && Math.floor(timeSec * 16) % 2 === 0) {
        g.save();
        g.globalAlpha = 0.45;
      } else {
        g.save();
      }

      const col = COLORS[p.color] || COLORS.red;
      const bob = p.walk > 0 ? Math.sin(p.walk * 16) * 2.5 : 0;
      const legSwing = p.walk > 0 ? Math.sin(p.walk * 16) * 5 : 0;

      g.translate(p.x, p.y);

      // Local player clarity ring
      if (isLocal) {
        g.strokeStyle = 'rgba(255, 224, 92, 0.85)';
        g.lineWidth = 2.5;
        g.beginPath();
        g.ellipse(0, 14, 21, 10, 0, 0, Math.PI * 2);
        g.stroke();
      }

      // Ground shadow
      g.fillStyle = 'rgba(0, 0, 0, 0.34)';
      g.beginPath();
      g.ellipse(0, 15, 16, 7, 0, 0, Math.PI * 2);
      g.fill();

      // Legs / boots
      g.fillStyle = '#181e28';
      g.fillRect(-10, 6 + legSwing * 0.4, 8, 11);
      g.fillRect(2, 6 - legSwing * 0.4, 8, 11);
      g.fillStyle = col.dark;
      g.fillRect(-9, 8 + legSwing * 0.4, 6, 7);
      g.fillRect(3, 8 - legSwing * 0.4, 6, 7);

      // Torso
      g.save();
      g.translate(0, bob);

      g.fillStyle = '#181e28';
      roundedRectPath(g, -12, -5, 24, 15, 5);
      g.fill();

      g.fillStyle = col.main;
      roundedRectPath(g, -10, -3, 20, 11, 4);
      g.fill();

      // Belt & buckle
      g.fillStyle = '#252e3b';
      g.fillRect(-10, 3, 20, 3);
      g.fillStyle = col.accent;
      g.fillRect(-3, 2.5, 6, 4);

      // Head
      g.save();
      g.translate(0, -10);
      this.drawCharacterHead(g, p.color, p.dir);
      g.restore();

      // Held Weapon (Pistol or Shotgun)
      this._drawWeapon(g, p.dir, p.sg > 0, p.mz > 0, col.bullet);

      g.restore(); // end bob

      // Shotgun active timer bar above head
      if (p.sg > 0) {
        const pct = clamp(p.sg / SHOTGUN_DURATION, 0, 1);
        g.fillStyle = 'rgba(14, 20, 29, 0.85)';
        g.fillRect(-18, -36, 36, 6);
        g.fillStyle = '#ff9929';
        g.fillRect(-17, -35, Math.round(34 * pct), 4);
      }

      // Compact Nameplate underneath
      g.font = '900 11px "Trebuchet MS", system-ui, sans-serif';
      g.textAlign = 'center';
      g.lineWidth = 3;
      g.strokeStyle = '#0d131c';
      g.strokeText(p.name, 0, 30);
      g.fillStyle = isLocal ? '#ffe570' : '#ffffff';
      g.fillText(p.name, 0, 30);

      g.restore();
    }

    _drawWeapon(g, dir, isShotgun, hasMuzzle, flashColor) {
      g.save();
      const v = DIR_VEC[dir] || DIR_VEC.right;
      const angle = Math.atan2(v.y, v.x);
      g.translate(v.x * 11, v.y * 8 + 1);
      g.rotate(angle);

      const len = isShotgun ? 18 : 13;
      const thick = isShotgun ? 8 : 6;

      // Gun outline & barrel
      g.fillStyle = '#151b24';
      g.fillRect(-2, -thick / 2 - 1, len + 3, thick + 2);
      g.fillStyle = isShotgun ? '#4c586b' : '#6c7c94';
      g.fillRect(-1, -thick / 2, len, thick);

      // Glowing tip
      g.fillStyle = isShotgun ? '#ff942e' : flashColor;
      g.fillRect(len - 4, -thick / 2 + 1, 4, thick - 2);

      // Muzzle flash
      if (hasMuzzle) {
        g.fillStyle = '#fff9c4';
        g.beginPath();
        g.moveTo(len + 1, 0);
        g.lineTo(len + 14, -7);
        g.lineTo(len + 10, 0);
        g.lineTo(len + 14, 7);
        g.closePath();
        g.fill();
      }

      g.restore();
    }

    drawBomb(g, b, timeSec) {
      const cx = (b.col + 0.5) * TILE;
      const cy = (b.row + 0.5) * TILE;
      const progress = 1 - clamp(b.fuse / BOMB_FUSE, 0, 1);
      const pulseSpeed = 6 + progress * 18;
      const scale = 1 + Math.sin(timeSec * pulseSpeed) * (0.05 + progress * 0.08);

      g.save();
      g.translate(cx, cy + 2);
      g.scale(scale, scale);

      // Shadow
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath();
      g.ellipse(0, 15, 17, 7, 0, 0, Math.PI * 2);
      g.fill();

      // Fuse cord
      g.strokeStyle = '#d9b98c';
      g.lineWidth = 3.5;
      g.beginPath();
      g.moveTo(4, -15);
      g.quadraticCurveTo(10, -25, 16, -21);
      g.stroke();

      // Fuse spark
      const sparkR = 5 + Math.sin(timeSec * 40) * 2;
      g.fillStyle = '#ff5722';
      g.beginPath();
      g.arc(16, -21, sparkR + 2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#fff59d';
      g.beginPath();
      g.arc(16, -21, sparkR * 0.55, 0, Math.PI * 2);
      g.fill();

      // Metallic cap
      g.fillStyle = '#536073';
      g.strokeStyle = '#141922';
      g.lineWidth = 2.5;
      g.fillRect(-6, -19, 12, 6);
      g.strokeRect(-6, -19, 12, 6);

      // Bomb iron sphere
      g.fillStyle = progress > 0.72 && Math.floor(timeSec * 18) % 2 === 0 ? '#5c2626' : '#2b3444';
      g.beginPath();
      g.arc(0, 0, 18, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 3.2;
      g.strokeStyle = '#11161f';
      g.stroke();

      // Glossy specular shine
      g.fillStyle = '#7c8ea8';
      g.beginPath();
      g.ellipse(-6, -6, 5, 3.5, -0.6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#d6e3f5';
      g.beginPath();
      g.arc(-8, -8, 1.8, 0, Math.PI * 2);
      g.fill();

      g.restore();
    }

    drawExplosion(g, ex, timeSec) {
      const alpha = clamp(ex.t / EXPLOSION_DURATION, 0, 1);
      const shrink = 0.72 + alpha * 0.28;

      g.save();
      for (const cell of ex.cells) {
        const cx = (cell.c + 0.5) * TILE;
        const cy = (cell.r + 0.5) * TILE;
        const wobble = Math.sin(timeSec * 36 + cell.c * 2 + cell.r * 3) * 3;

        // Outer red-orange flame halo
        g.globalAlpha = alpha * 0.9;
        g.fillStyle = '#ff3d14';
        const outer = TILE * 0.94 * shrink;
        roundedRectPath(g, cx - outer / 2, cy - outer / 2, outer, outer, 14);
        g.fill();

        // Mid orange fire core
        g.fillStyle = '#ff951c';
        const mid = (TILE * 0.68 + wobble) * shrink;
        roundedRectPath(g, cx - mid / 2, cy - mid / 2, mid, mid, 12);
        g.fill();

        // Hot white-yellow inner core
        g.fillStyle = '#fff5a8';
        const inner = (TILE * 0.36 + wobble * 0.5) * shrink;
        roundedRectPath(g, cx - inner / 2, cy - inner / 2, inner, inner, 8);
        g.fill();
      }
      g.restore();
    }

    drawBullet(g, bu) {
      const angle = Math.atan2(bu.vy, bu.vx);
      g.save();
      g.translate(bu.x, bu.y);
      g.rotate(angle);

      // Fast GPU-friendly layered energy bolt (no per-frame gradient allocations)
      g.globalAlpha = 0.35;
      g.fillStyle = bu.color || '#ffe259';
      g.beginPath();
      g.ellipse(-6, 0, bu.sg ? 15 : 19, bu.sg ? 6.5 : 6, 0, 0, Math.PI * 2);
      g.fill();

      g.globalAlpha = 0.92;
      g.beginPath();
      g.ellipse(-1, 0, bu.sg ? 10 : 13, bu.sg ? 4.2 : 3.8, 0, 0, Math.PI * 2);
      g.fill();

      // Bright bullet core
      g.globalAlpha = 1;
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.ellipse(4, 0, 5.5, 2.5, 0, 0, Math.PI * 2);
      g.fill();

      g.restore();
    }

    drawPowerUp(g, pu, timeSec) {
      const cx = (pu.col + 0.5) * TILE;
      const cy = (pu.row + 0.5) * TILE + Math.sin(timeSec * 5 + pu.col + pu.row) * 3.5;

      g.save();
      g.translate(cx, cy);

      // Soft pulsing floor glow
      const glowMap = {
        speed: 'rgba(255, 160, 50, 0.38)',
        range: 'rgba(255, 80, 35, 0.38)',
        firerate: 'rgba(65, 210, 255, 0.38)',
        heart: 'rgba(255, 65, 95, 0.4)',
        shotgun: 'rgba(255, 215, 64, 0.42)'
      };
      g.fillStyle = glowMap[pu.type] || 'rgba(255,255,255,0.3)';
      g.beginPath();
      g.arc(0, 0, 22 + Math.sin(timeSec * 6) * 2, 0, Math.PI * 2);
      g.fill();

      // Badge tile backing
      g.fillStyle = '#182230';
      roundedRectPath(g, -18, -18, 36, 36, 8);
      g.fill();
      g.strokeStyle = '#f5c542';
      g.lineWidth = 2.2;
      g.stroke();

      // Crisp pixel-style icon
      if (pu.type === 'speed') {
        // Winged sneaker (like mockup.png!)
        g.fillStyle = '#ff7b29';
        g.beginPath();
        g.moveTo(-11, 7);
        g.lineTo(12, 7);
        g.lineTo(12, 2);
        g.lineTo(3, -1);
        g.lineTo(-2, -9);
        g.lineTo(-10, -5);
        g.closePath();
        g.fill();
        g.fillStyle = '#ffffff';
        g.fillRect(-11, 6, 23, 4);
        // Little wing
        g.fillStyle = '#b8f3ff';
        g.fillRect(-14, -7, 7, 3);
        g.fillRect(-12, -3, 5, 3);
      } else if (pu.type === 'range') {
        // Fiery bomb range flame
        g.fillStyle = '#ff441f';
        g.beginPath();
        g.moveTo(0, -13);
        g.quadraticCurveTo(13, -1, 8, 11);
        g.quadraticCurveTo(0, 14, -8, 11);
        g.quadraticCurveTo(-13, -1, 0, -13);
        g.fill();
        g.fillStyle = '#ffe552';
        g.beginPath();
        g.arc(0, 4, 5.5, 0, Math.PI * 2);
        g.fill();
      } else if (pu.type === 'firerate') {
        // Rapid lightning / twin bullets
        g.fillStyle = '#4be3ff';
        g.beginPath();
        g.moveTo(3, -13);
        g.lineTo(-8, 1);
        g.lineTo(0, 1);
        g.lineTo(-3, 13);
        g.lineTo(9, -2);
        g.lineTo(1, -2);
        g.closePath();
        g.fill();
      } else if (pu.type === 'heart') {
        // Pixel Heart +1
        g.fillStyle = '#ff3b4e';
        g.beginPath();
        g.moveTo(0, 11);
        g.bezierCurveTo(-14, 2, -14, -11, -5, -11);
        g.bezierCurveTo(-1, -11, 0, -7, 0, -6);
        g.bezierCurveTo(0, -7, 1, -11, 5, -11);
        g.bezierCurveTo(14, -11, 14, 2, 0, 11);
        g.fill();
        g.fillStyle = '#ff9ea8';
        g.fillRect(-7, -7, 4, 4);
      } else if (pu.type === 'shotgun') {
        // 3-Way Shotgun blaster icon
        g.fillStyle = '#9db0c9';
        g.fillRect(-12, -3, 19, 6);
        g.fillStyle = '#ff9d2e';
        g.fillRect(5, -4, 6, 8);
        g.fillStyle = '#734222';
        g.fillRect(-13, 2, 7, 7);
        // 3 spread dots
        g.fillStyle = '#fff066';
        g.fillRect(11, -9, 3, 3);
        g.fillRect(12, -1, 3, 3);
        g.fillRect(11, 6, 3, 3);
      }

      g.restore();
    }

    drawWarningTile(g, wt, timeSec) {
      const x = wt.col * TILE;
      const y = wt.row * TILE;
      const pulse = 0.35 + Math.abs(Math.sin(timeSec * 16)) * 0.45;

      g.save();
      g.fillStyle = `rgba(255, 42, 24, ${pulse.toFixed(2)})`;
      g.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);

      g.strokeStyle = '#ffd54f';
      g.lineWidth = 3;
      g.strokeRect(x + 4, y + 4, TILE - 8, TILE - 8);

      // Diagonal hazard X
      g.strokeStyle = 'rgba(255, 240, 150, 0.85)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x + 14, y + 14);
      g.lineTo(x + TILE - 14, y + TILE - 14);
      g.moveTo(x + TILE - 14, y + 14);
      g.lineTo(x + 14, y + TILE - 14);
      g.stroke();
      g.restore();
    }
  }

  /* ========================================================================
     SUDDEN DEATH SPIRAL SEQUENCE GENERATOR
     ======================================================================== */
  function buildSpiralOrder() {
    const order = [];
    let left = 1;
    let right = COLS - 2;
    let top = 1;
    let bottom = ROWS - 2;

    while (left <= right && top <= bottom) {
      for (let c = left; c <= right; c++) order.push({ col: c, row: top });
      top++;
      for (let r = top; r <= bottom; r++) order.push({ col: right, row: r });
      right--;
      if (top <= bottom) {
        for (let c = right; c >= left; c--) order.push({ col: c, row: bottom });
        bottom--;
      }
      if (left <= right) {
        for (let r = bottom; r >= top; r--) order.push({ col: left, row: r });
        left++;
      }
    }

    // Filter out permanent interior stone pillars (even col & even row)
    // and leave the single very center tile (7, 6) last if needed
    return order.filter((t) => !(t.col % 2 === 0 && t.row % 2 === 0));
  }

  const SPIRAL_TILES = buildSpiralOrder();

  /* ========================================================================
     SAFE SVG HEART ELEMENT BUILDER (Zero innerHTML)
     ======================================================================== */
  function createHeartSvg(filled) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', 'hud-heart');
    svg.setAttribute('aria-hidden', 'true');

    const path = document.createElementNS(ns, 'path');
    path.setAttribute(
      'd',
      'M8 14.2L6.8 13.1C2.9 9.6 1 7.6 1 5.1 1 3 2.6 1.5 4.6 1.5c1.2 0 2.4.6 3.4 1.7 1-1.1 2.2-1.7 3.4-1.7 2 0 3.6 1.5 3.6 3.6 0 2.5-1.9 4.5-5.8 8L8 14.2z'
    );
    path.setAttribute('fill', filled ? '#ff3842' : '#4a5462');
    path.setAttribute('stroke', '#111722');
    path.setAttribute('stroke-width', '1.4');
    svg.appendChild(path);

    if (filled) {
      const shine = document.createElementNS(ns, 'rect');
      shine.setAttribute('x', '3.6');
      shine.setAttribute('y', '3.6');
      shine.setAttribute('width', '2.2');
      shine.setAttribute('height', '2.2');
      shine.setAttribute('rx', '0.6');
      shine.setAttribute('fill', '#ffa3a8');
      svg.appendChild(shine);
    }

    return svg;
  }

  /* ========================================================================
     MAIN APPLICATION CONTROLLER
     ======================================================================== */
  class BomberShootApp {
    constructor() {
      this.sound = new SoundEngine();
      this.sprites = new SpriteRenderer();

      // DOM References
      this.dom = {
        lobbyScreen: document.getElementById('lobby-screen'),
        gameScreen: document.getElementById('game-screen'),
        nameInput: document.getElementById('player-name-input'),
        colorPicker: document.getElementById('color-picker'),
        lobbyEntry: document.getElementById('lobby-entry'),
        lobbyRoom: document.getElementById('lobby-room'),
        roomCodeInput: document.getElementById('room-code-input'),
        btnCreateRoom: document.getElementById('btn-create-room'),
        btnJoinRoom: document.getElementById('btn-join-room'),
        displayRoomCode: document.getElementById('display-room-code'),
        btnCopyCode: document.getElementById('btn-copy-code'),
        connectionPill: document.getElementById('connection-pill'),
        playerCountPill: document.getElementById('player-count-pill'),
        rosterGrid: document.getElementById('roster-grid'),
        hostOnlyControls: document.getElementById('host-only-controls'),
        clientWaitMsg: document.getElementById('client-wait-msg'),
        btnAddBot: document.getElementById('btn-add-bot'),
        btnRemoveBot: document.getElementById('btn-remove-bot'),
        btnStartGame: document.getElementById('btn-start-game'),
        btnLeaveRoom: document.getElementById('btn-leave-room'),
        hudLeft: document.getElementById('hud-left'),
        hudRight: document.getElementById('hud-right'),
        hudTimer: document.getElementById('hud-timer'),
        hudAlive: document.getElementById('hud-alive'),
        btnFullscreen: document.getElementById('btn-fullscreen'),
        btnToggleTouch: document.getElementById('btn-toggle-touch'),
        btnToggleMute: document.getElementById('btn-toggle-mute'),
        canvas: document.getElementById('game-canvas'),
        sdBanner: document.getElementById('sudden-death-banner'),
        spectateBanner: document.getElementById('spectate-banner'),
        mobileControls: document.getElementById('mobile-controls'),
        joystickZone: document.getElementById('joystick-zone'),
        joystickBase: document.getElementById('joystick-base'),
        joystickKnob: document.getElementById('joystick-knob'),
        joyUp: document.querySelector('.joy-up'),
        joyDown: document.querySelector('.joy-down'),
        joyLeft: document.querySelector('.joy-left'),
        joyRight: document.querySelector('.joy-right'),
        btnFire: document.getElementById('btn-fire'),
        btnBomb: document.getElementById('btn-bomb'),
        gameoverOverlay: document.getElementById('gameover-overlay'),
        winnerAvatarCanvas: document.getElementById('winner-avatar-canvas'),
        winnerTitle: document.getElementById('winner-title'),
        winnerSubtitle: document.getElementById('winner-subtitle'),
        gameoverScoreboard: document.getElementById('gameover-scoreboard'),
        btnReturnLobby: document.getElementById('btn-return-lobby'),
        toastContainer: document.getElementById('toast-container')
      };

      this.ctx = this.dom.canvas.getContext('2d');
      this.ctx.imageSmoothingEnabled = false;

      // Local player profile
      this.localName = 'PLAYER';
      this.localColor = 'red';
      this.localId = null;

      // Networking state (PeerJS)
      this.role = null; // 'host' | 'client' | null
      this.peer = null;
      this.roomCode = '';
      this.hostConn = null; // For client
      this.clientConns = new Map(); // peerId -> { conn, playerId, lastPacketAt }
      this.retryCount = 0;

      // Lobby roster: [{ id, name, color, isHost, isBot }]
      this.roster = [];
      this.botCounter = 1;

      // Game State
      this.inGame = false;
      this.gameOverShown = false;
      this.finalStateSent = false;
      this.state = null; // Authoritative on host, synced snapshot on client
      this.clientInputs = new Map(); // playerId -> { mx, my, shootHeld, shootTap, bomb, aimDir }
      this.localInput = { mx: 0, my: 0, shootHeld: false, shootTap: false, bomb: false, aimDir: null };
      this.pendingOneShot = { shoot: false, bomb: false, aimDir: null };
      this.keys = new Set();

      // Virtual Joystick & Multi-Touch State
      this.touchEnabled = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
      this.joyTouchId = null;
      this.joyMouseActive = false;
      this.joyOrigin = { x: 0, y: 0 };
      this.joyVec = { x: 0, y: 0 };
      this.fireTouchIds = new Set();
      this.touchFireHeld = false;

      // Reliable control-packet tracking (over unreliable fast WebRTC channel)
      this.reliableSeq = 1;
      this.pendingAcks = new Map(); // key -> { timer, tries }
      this.eventSeq = 1;
      this.recentEvents = []; // Last 2 frames of events for loss resilience
      this.seenEventIds = new Set();

      // Visual FX (local particles & screen shake)
      this.particles = [];
      this.shakeTimer = 0;
      this.shakeIntensity = 0;
      this.lastHudKey = '';
      this.lastSyncSent = 0;
      this.lastInputSent = 0;
      this.lastFrameTime = performance.now();
      this.elapsedSec = 0;
      this.clientRenderPlayers = new Map(); // Smooth interpolation on client
      this.clientLocalPred = null; // Client-side local movement prediction { x, y, dir, walk }

      this._initUI();
      this._initControls();
      this._startLoop();
    }

    /* ----------------------------------------------------------------------
       UI INITIALIZATION & EVENTS
       ---------------------------------------------------------------------- */
    _initUI() {
      // Build color picker swatches
      this.dom.colorPicker.textContent = '';
      for (const colorKey of COLOR_KEYS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'color-swatch' + (colorKey === this.localColor ? ' selected' : '');
        btn.dataset.color = colorKey;
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', colorKey === this.localColor ? 'true' : 'false');

        const img = document.createElement('img');
        img.src = this.sprites.portraits[colorKey];
        img.alt = COLORS[colorKey].en;

        const lbl = document.createElement('span');
        lbl.textContent = COLORS[colorKey].label;

        btn.appendChild(img);
        btn.appendChild(lbl);
        btn.addEventListener('click', () => {
          this.sound.unlock();
          this._selectColor(colorKey);
        });
        this.dom.colorPicker.appendChild(btn);
      }

      // Nickname changes
      this.dom.nameInput.addEventListener('input', () => {
        this.localName = sanitizeName(this.dom.nameInput.value);
        this._syncProfileChange();
      });

      this.dom.nameInput.addEventListener('blur', () => {
        this.localName = sanitizeName(this.dom.nameInput.value);
        this.dom.nameInput.value = this.localName;
        this._syncProfileChange();
      });

      // Room code auto-format helper
      this.dom.roomCodeInput.addEventListener('input', () => {
        const cleaned = this.dom.roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 7);
        this.dom.roomCodeInput.value = cleaned;
      });

      this.dom.roomCodeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this._joinRoom();
        }
      });

      // Buttons
      this.dom.btnCreateRoom.addEventListener('click', () => {
        this.sound.unlock();
        this._createRoom();
      });

      this.dom.btnJoinRoom.addEventListener('click', () => {
        this.sound.unlock();
        this._joinRoom();
      });

      this.dom.btnCopyCode.addEventListener('click', () => {
        if (!this.roomCode) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(this.roomCode)
            .then(() => this.toast('คัดลอกรหัสห้อง ' + this.roomCode + ' แล้ว!', 'success'))
            .catch(() => this.toast('รหัสห้อง: ' + this.roomCode, 'info'));
        } else {
          this.toast('รหัสห้อง: ' + this.roomCode, 'info');
        }
      });

      this.dom.btnAddBot.addEventListener('click', () => {
        this.sound.unlock();
        this._addBot();
      });

      this.dom.btnRemoveBot.addEventListener('click', () => {
        this.sound.unlock();
        this._removeBot();
      });

      this.dom.btnStartGame.addEventListener('click', () => {
        this.sound.unlock();
        if (this.role === 'host') {
          this._hostStartMatch();
        }
      });

      this.dom.btnLeaveRoom.addEventListener('click', () => {
        this._leaveRoom();
      });

      this.dom.btnReturnLobby.addEventListener('click', () => {
        this.sound.unlock();
        if (this.role === 'host') {
          this._hostReturnToLobby();
        } else {
          this._leaveRoom();
        }
      });

      // Utility HUD buttons
      this._updateTouchControlsVisibility();
      if (this.dom.btnFullscreen) {
        this.dom.btnFullscreen.addEventListener('click', () => {
          this.sound.unlock();
          this._toggleFullscreen();
        });
      }

      this.dom.btnToggleTouch.addEventListener('click', () => {
        this.touchEnabled = !this.touchEnabled;
        this._updateTouchControlsVisibility();
      });

      this.dom.btnToggleMute.addEventListener('click', () => {
        this.sound.unlock();
        this.sound.muted = !this.sound.muted;
        this.dom.btnToggleMute.textContent = this.sound.muted ? '🔇' : '🔊';
      });
    }

    _enterFullscreenSafe() {
      try {
        const el = document.documentElement;
        if (!document.fullscreenElement && !document.webkitFullscreenElement) {
          const req = el.requestFullscreen || el.webkitRequestFullscreen;
          if (typeof req === 'function') {
            const p = req.call(el);
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        }
        if (screen.orientation && typeof screen.orientation.lock === 'function') {
          screen.orientation.lock('landscape').catch(() => {});
        }
      } catch (_) {
        // iOS Safari or restricted iframe gracefully ignores fullscreen API
      }
    }

    _toggleFullscreen() {
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          const exit = document.exitFullscreen || document.webkitExitFullscreen;
          if (typeof exit === 'function') {
            const p = exit.call(document);
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        } else {
          this._enterFullscreenSafe();
        }
      } catch (_) {}
    }

    _updateTouchControlsVisibility() {
      if (this.inGame && this.touchEnabled) {
        this.dom.mobileControls.classList.remove('hidden');
      } else {
        this.dom.mobileControls.classList.add('hidden');
      }
      this.dom.btnToggleTouch.classList.toggle('active', this.touchEnabled);
    }

    _selectColor(colorKey) {
      colorKey = sanitizeColor(colorKey);
      // If already in a room, check if another player took that color
      if (this.role && this.roster.some((r) => r.color === colorKey && r.id !== this.localId)) {
        this.toast('สีนี้มีเพื่อนเลือกแล้ว ลองเลือกสีอื่นนะ!', 'error');
        return;
      }
      this.localColor = colorKey;
      this._refreshColorSwatches();
      this._syncProfileChange();
    }

    _refreshColorSwatches() {
      const takenSet = new Set(
        this.roster.filter((r) => r.id !== this.localId).map((r) => r.color)
      );
      const buttons = this.dom.colorPicker.querySelectorAll('.color-swatch');
      for (const btn of buttons) {
        const c = btn.dataset.color;
        const selected = c === this.localColor;
        btn.classList.toggle('selected', selected);
        btn.classList.toggle('taken', takenSet.has(c));
        btn.setAttribute('aria-checked', selected ? 'true' : 'false');
      }
    }

    _syncProfileChange() {
      if (this.inGame) return;
      if (this.role === 'host') {
        const me = this.roster.find((r) => r.id === this.localId);
        if (me) {
          me.name = this.localName;
          me.color = this.localColor;
          this._renderRoster();
          this._broadcastLobby();
        }
      } else if (this.role === 'client' && this.hostConn && this.hostConn.open) {
        this.hostConn.send({
          type: 'profile',
          name: this.localName,
          color: this.localColor
        });
      }
    }

    toast(message, kind = 'info') {
      const el = document.createElement('div');
      el.className = 'toast' + (kind === 'error' ? ' toast-error' : kind === 'success' ? ' toast-success' : '');
      el.textContent = String(message);
      this.dom.toastContainer.appendChild(el);
      setTimeout(() => {
        el.remove();
      }, 3200);
    }

    _setConnectionStatus(text, kind) {
      this.dom.connectionPill.textContent = text;
      this.dom.connectionPill.className = 'status-pill ' +
        (kind === 'online' ? 'status-online' : kind === 'error' ? 'status-error' : 'status-connecting');
    }

    /* ----------------------------------------------------------------------
       CONTROLS (PC Keyboard + Mouse Click + Multi-touch Virtual Controls)
       ---------------------------------------------------------------------- */
    _initControls() {
      window.addEventListener('keydown', (e) => {
        if (!this.inGame) return;
        const code = e.code;
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter'].includes(code)) {
          e.preventDefault();
        }
        this.sound.unlock();
        if (!this.keys.has(code)) {
          if (code === 'Space') {
            this.pendingOneShot.bomb = true;
          }
          if (code === 'Enter' || code === 'KeyJ' || code === 'KeyF') {
            this.pendingOneShot.shoot = true;
          }
        }
        this.keys.add(code);
      });

      window.addEventListener('keyup', (e) => {
        this.keys.delete(e.code);
      });

      window.addEventListener('blur', () => {
        this.keys.clear();
        this.fireTouchIds.clear();
        this.touchFireHeld = false;
        this.dom.btnFire.classList.remove('pressed');
        this.dom.btnBomb.classList.remove('pressed');
        this._resetJoystick();
      });

      // Mouse click on canvas to aim & fire (PC)
      this.dom.canvas.addEventListener('mousedown', (e) => {
        if (!this.inGame || e.button !== 0) return;
        this.sound.unlock();

        const rect = this.dom.canvas.getBoundingClientRect();
        const cx = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
        const cy = ((e.clientY - rect.top) / rect.height) * CANVAS_H;

        const me = this._getLocalPlayerFromState();
        if (me && me.alive) {
          const px = this.clientLocalPred ? this.clientLocalPred.x : me.x;
          const py = this.clientLocalPred ? this.clientLocalPred.y : me.y;
          const dx = cx - px;
          const dy = cy - py;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
            if (Math.abs(dx) >= Math.abs(dy)) {
              this.pendingOneShot.aimDir = dx >= 0 ? 'right' : 'left';
            } else {
              this.pendingOneShot.aimDir = dy >= 0 ? 'down' : 'up';
            }
          }
        }
        this.pendingOneShot.shoot = true;
      });

      // ---- ROCK-SOLID MULTI-TOUCH VIRTUAL JOYSTICK (Floating Origin + Zero Stuck) ----
      const joyZone = this.dom.joystickZone;
      const maxRadius = 38;

      const startJoyAt = (clientX, clientY) => {
        const zoneRect = joyZone.getBoundingClientRect();
        const baseW = this.dom.joystickBase.offsetWidth || 112;
        const half = baseW / 2;
        // Floating center clamped inside joystick zone so it never clips off-screen
        const cx = clamp(clientX, zoneRect.left + half + 4, zoneRect.right - half - 4);
        const cy = clamp(clientY, zoneRect.top + half + 4, zoneRect.bottom - half - 4);
        this.joyOrigin.x = cx;
        this.joyOrigin.y = cy;

        // Position visual joystick base right under the user's thumb
        const relLeft = cx - zoneRect.left - half;
        const relTop = cy - zoneRect.top - half;
        this.dom.joystickBase.style.left = `${relLeft.toFixed(1)}px`;
        this.dom.joystickBase.style.top = `${relTop.toFixed(1)}px`;
        this.dom.joystickBase.style.bottom = 'auto';

        this._updateJoystick(clientX, clientY, maxRadius);
      };

      joyZone.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.sound.unlock();
        if (this.joyTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        this.joyTouchId = t.identifier;
        startJoyAt(t.clientX, t.clientY);
      }, { passive: false });

      joyZone.addEventListener('touchmove', (e) => {
        if (this.joyTouchId === null) return;
        e.preventDefault();
        for (let i = 0; i < e.touches.length; i++) {
          const t = e.touches[i];
          if (t.identifier === this.joyTouchId) {
            this._updateJoystick(t.clientX, t.clientY, maxRadius);
            return;
          }
        }
        // Safety guard: touch disappeared -> reset immediately so walking never sticks
        this._resetJoystick();
      }, { passive: false });

      const endJoyTouch = (e) => {
        if (this.joyTouchId === null) return;
        let stillActive = false;
        for (let i = 0; i < e.touches.length; i++) {
          if (e.touches[i].identifier === this.joyTouchId) {
            stillActive = true;
            break;
          }
        }
        if (!stillActive) {
          this._resetJoystick();
        }
      };
      joyZone.addEventListener('touchend', endJoyTouch, { passive: false });
      joyZone.addEventListener('touchcancel', endJoyTouch, { passive: false });

      // Mouse fallback for desktop virtual-joystick testing
      joyZone.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this.sound.unlock();
        this.joyMouseActive = true;
        startJoyAt(e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', (e) => {
        if (!this.joyMouseActive) return;
        this._updateJoystick(e.clientX, e.clientY, maxRadius);
      });
      window.addEventListener('mouseup', () => {
        if (!this.joyMouseActive) return;
        this.joyMouseActive = false;
        this._resetJoystick();
      });

      // ---- MULTI-TOUCH FIRE BUTTON ----
      this.dom.btnFire.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.sound.unlock();
        for (let i = 0; i < e.changedTouches.length; i++) {
          this.fireTouchIds.add(e.changedTouches[i].identifier);
        }
        this.dom.btnFire.classList.add('pressed');
        this.touchFireHeld = true;
        this.pendingOneShot.shoot = true;
      }, { passive: false });

      const endFireTouch = (e) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          this.fireTouchIds.delete(e.changedTouches[i].identifier);
        }
        if (this.fireTouchIds.size === 0) {
          this.dom.btnFire.classList.remove('pressed');
          this.touchFireHeld = false;
        }
      };
      this.dom.btnFire.addEventListener('touchend', endFireTouch, { passive: false });
      this.dom.btnFire.addEventListener('touchcancel', endFireTouch, { passive: false });

      this.dom.btnFire.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.sound.unlock();
        this.dom.btnFire.classList.add('pressed');
        this.touchFireHeld = true;
        this.pendingOneShot.shoot = true;
      });
      const endFireMouse = () => {
        if (this.fireTouchIds.size === 0) {
          this.dom.btnFire.classList.remove('pressed');
          this.touchFireHeld = false;
        }
      };
      this.dom.btnFire.addEventListener('mouseup', endFireMouse);
      this.dom.btnFire.addEventListener('mouseleave', endFireMouse);

      // ---- MULTI-TOUCH BOMB BUTTON ----
      this.dom.btnBomb.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.sound.unlock();
        this.dom.btnBomb.classList.add('pressed');
        this.pendingOneShot.bomb = true;
      }, { passive: false });

      const endBombTouch = (e) => {
        e.preventDefault();
        this.dom.btnBomb.classList.remove('pressed');
      };
      this.dom.btnBomb.addEventListener('touchend', endBombTouch, { passive: false });
      this.dom.btnBomb.addEventListener('touchcancel', endBombTouch, { passive: false });

      this.dom.btnBomb.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.sound.unlock();
        this.dom.btnBomb.classList.add('pressed');
        this.pendingOneShot.bomb = true;
      });
      this.dom.btnBomb.addEventListener('mouseup', () => this.dom.btnBomb.classList.remove('pressed'));
      this.dom.btnBomb.addEventListener('mouseleave', () => this.dom.btnBomb.classList.remove('pressed'));
    }

    _updateJoystick(clientX, clientY, maxRadius) {
      let dx = clientX - this.joyOrigin.x;
      let dy = clientY - this.joyOrigin.y;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      this.dom.joystickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;

      const deadzone = 8;
      if (dist < deadzone) {
        this.joyVec.x = 0;
        this.joyVec.y = 0;
        this._setJoyArrows(null);
      } else {
        // Normalize to full speed once past gentle thumb push so walking feels snappy on mobile!
        const mag = Math.min(1, (dist - deadzone) / (maxRadius * 0.45));
        this.joyVec.x = (dx / dist) * mag;
        this.joyVec.y = (dy / dist) * mag;
        const domDir = Math.abs(dx) >= Math.abs(dy)
          ? (dx > 0 ? 'right' : 'left')
          : (dy > 0 ? 'down' : 'up');
        this._setJoyArrows(domDir);
      }
    }

    _setJoyArrows(dir) {
      if (this.dom.joyUp) this.dom.joyUp.classList.toggle('active', dir === 'up');
      if (this.dom.joyDown) this.dom.joyDown.classList.toggle('active', dir === 'down');
      if (this.dom.joyLeft) this.dom.joyLeft.classList.toggle('active', dir === 'left');
      if (this.dom.joyRight) this.dom.joyRight.classList.toggle('active', dir === 'right');
    }

    _resetJoystick() {
      this.joyTouchId = null;
      this.joyMouseActive = false;
      this.joyVec.x = 0;
      this.joyVec.y = 0;
      this.dom.joystickKnob.style.transform = 'translate3d(0px, 0px, 0px)';
      // Restore joystick base neatly to default resting corner
      this.dom.joystickBase.style.left = '';
      this.dom.joystickBase.style.top = '';
      this.dom.joystickBase.style.bottom = '';
      this._setJoyArrows(null);
    }

    _sampleLocalInput() {
      let mx = 0;
      let my = 0;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;

      if (Math.abs(this.joyVec.x) > 0.05 || Math.abs(this.joyVec.y) > 0.05) {
        mx = this.joyVec.x;
        my = this.joyVec.y;
      }

      const len = Math.hypot(mx, my);
      if (len > 1) {
        mx /= len;
        my /= len;
      }

      const shootHeld =
        this.keys.has('Enter') ||
        this.keys.has('KeyJ') ||
        this.keys.has('KeyF') ||
        this.touchFireHeld;

      const input = {
        mx,
        my,
        shootHeld,
        shootTap: this.pendingOneShot.shoot,
        shoot: shootHeld || this.pendingOneShot.shoot,
        bomb: this.pendingOneShot.bomb,
        aimDir: this.pendingOneShot.aimDir
      };

      // Consume one-shot flags
      this.pendingOneShot.shoot = false;
      this.pendingOneShot.bomb = false;
      this.pendingOneShot.aimDir = null;

      return input;
    }

    _getLocalPlayerFromState() {
      if (!this.state || !this.state.players) return null;
      return this.state.players.find((p) => p.id === this.localId) || null;
    }

    /* ----------------------------------------------------------------------
       PEERJS NETWORKING (HOST & CLIENT)
       ---------------------------------------------------------------------- */
    _clearPendingAcks() {
      for (const item of this.pendingAcks.values()) {
        clearInterval(item.timer);
      }
      this.pendingAcks.clear();
    }

    _sendReliable(conn, payload) {
      if (!conn || !conn.open) return;
      const mid = this.reliableSeq++;
      const msg = Object.assign({}, payload, { mid });
      try { conn.send(msg); } catch (_) {}

      const key = `${conn.peer || 'host'}:${mid}`;
      let tries = 0;
      const timer = setInterval(() => {
        tries++;
        if (!conn.open || tries >= 8) {
          clearInterval(timer);
          this.pendingAcks.delete(key);
          return;
        }
        try { conn.send(msg); } catch (_) {}
      }, 350);
      this.pendingAcks.set(key, { timer });
    }

    _handleAck(peerKey, mid) {
      const key = `${peerKey}:${mid}`;
      const item = this.pendingAcks.get(key);
      if (item) {
        clearInterval(item.timer);
        this.pendingAcks.delete(key);
      }
    }

    _destroyPeer() {
      this._clearPendingAcks();
      for (const entry of this.clientConns.values()) {
        try { entry.conn.close(); } catch (_) {}
      }
      this.clientConns.clear();
      if (this.hostConn) {
        try { this.hostConn.close(); } catch (_) {}
        this.hostConn = null;
      }
      if (this.peer) {
        try { this.peer.destroy(); } catch (_) {}
        this.peer = null;
      }
    }

    _createRoom() {
      if (typeof window.Peer !== 'function') {
        this.toast('ไม่สามารถโหลด PeerJS ได้ กรุณาตรวจสอบอินเทอร์เน็ต', 'error');
        return;
      }

      this._destroyPeer();
      this.localName = sanitizeName(this.dom.nameInput.value);
      this.dom.nameInput.value = this.localName;

      this.role = 'host';
      this.retryCount = 0;
      this.roomCode = generateRoomCode();
      this.localId = 'host';
      this.roster = [{
        id: this.localId,
        name: this.localName,
        color: this.localColor,
        isHost: true,
        isBot: false
      }];

      this._showWaitingRoom();
      this._setConnectionStatus('OPENING ROOM...', 'connecting');
      this._openHostPeer();
    }

    _openHostPeer() {
      const peerId = codeToPeerId(this.roomCode);
      this.dom.displayRoomCode.textContent = this.roomCode;

      const peer = new window.Peer(peerId, PEER_CONFIG);
      this.peer = peer;

      peer.on('open', () => {
        if (this.peer !== peer) return;
        this._setConnectionStatus('ROOM READY', 'online');
        this.toast('สร้างห้อง ' + this.roomCode + ' สำเร็จ! แชร์รหัสให้เพื่อนได้เลย', 'success');
        this._renderRoster();
      });

      peer.on('connection', (conn) => {
        if (this.peer !== peer) return;
        this._handleIncomingClient(conn);
      });

      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        if (err && err.type === 'unavailable-id' && this.retryCount < 3) {
          this.retryCount++;
          this.roomCode = generateRoomCode();
          try { peer.destroy(); } catch (_) {}
          this._openHostPeer();
          return;
        }
        this._setConnectionStatus('NETWORK ERROR', 'error');
        this.toast('เกิดข้อผิดพลาดเน็ตเวิร์ก: ' + (err && err.type ? err.type : 'unknown'), 'error');
      });

      peer.on('disconnected', () => {
        if (this.peer !== peer) return;
        this._setConnectionStatus('RECONNECTING...', 'connecting');
        try { peer.reconnect(); } catch (_) {}
      });
    }

    _handleIncomingClient(conn) {
      conn.on('open', () => {
        if (this.inGame) {
          conn.send({ type: 'error', msg: 'เกมกำลังเล่นอยู่ กรุณารอรอบถัดไป' });
          setTimeout(() => conn.close(), 250);
          return;
        }
        if (this.roster.length >= MAX_PLAYERS) {
          conn.send({ type: 'error', msg: 'ห้องเต็มแล้ว (สูงสุด 6 คน)' });
          setTimeout(() => conn.close(), 250);
          return;
        }
      });

      conn.on('data', (data) => {
        if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;
        this._onHostReceive(conn, data);
      });

      conn.on('close', () => {
        this._onClientDisconnected(conn.peer);
      });

      conn.on('error', () => {
        this._onClientDisconnected(conn.peer);
      });
    }

    _pickFreeColor(preferred) {
      const used = new Set(this.roster.map((r) => r.color));
      if (preferred && COLOR_KEYS.includes(preferred) && !used.has(preferred)) {
        return preferred;
      }
      for (const c of COLOR_KEYS) {
        if (!used.has(c)) return c;
      }
      return COLOR_KEYS[0];
    }

    _onHostReceive(conn, data) {
      const peerId = conn.peer;

      if (data.type === 'ack' && typeof data.mid === 'number') {
        this._handleAck(peerId, data.mid);
        return;
      }

      if (typeof data.mid === 'number') {
        try { conn.send({ type: 'ack', mid: data.mid }); } catch (_) {}
      }

      if (data.type === 'join') {
        if (this.inGame) {
          this._sendReliable(conn, { type: 'error', msg: 'เกมเริ่มไปแล้ว กรุณารอจบรอบนี้' });
          setTimeout(() => conn.close(), 350);
          return;
        }
        if (this.clientConns.has(peerId)) {
          // Resend welcome in case previous welcome dropped
          const existing = this.clientConns.get(peerId);
          const member = this.roster.find((r) => r.id === existing.playerId);
          if (member) {
            this._sendReliable(conn, {
              type: 'welcome',
              playerId: member.id,
              roomCode: this.roomCode,
              color: member.color,
              roster: this.roster
            });
          }
          return;
        }
        if (this.roster.length >= MAX_PLAYERS) {
          this._sendReliable(conn, { type: 'error', msg: 'ห้องเต็มแล้ว (6/6 คน)' });
          setTimeout(() => conn.close(), 350);
          return;
        }

        const playerId = 'p_' + peerId.replace(/[^A-Za-z0-9]/g, '').slice(-10);
        const name = sanitizeName(data.name);
        const color = this._pickFreeColor(sanitizeColor(data.color));

        this.clientConns.set(peerId, { conn, playerId, lastPacketAt: performance.now() });
        this.roster.push({
          id: playerId,
          name,
          color,
          isHost: false,
          isBot: false
        });

        this._sendReliable(conn, {
          type: 'welcome',
          playerId,
          roomCode: this.roomCode,
          color,
          roster: this.roster
        });

        this.toast(name + ' เข้าร่วมห้องแล้ว!', 'success');
        this._renderRoster();
        this._broadcastLobby();
        return;
      }

      const entry = this.clientConns.get(peerId);
      if (!entry) return;

      if (data.type === 'profile' && !this.inGame) {
        const member = this.roster.find((r) => r.id === entry.playerId);
        if (!member) return;
        member.name = sanitizeName(data.name);
        const wantedColor = sanitizeColor(data.color);
        const takenByOther = this.roster.some((r) => r.color === wantedColor && r.id !== entry.playerId);
        if (!takenByOther) {
          member.color = wantedColor;
        }
        this._renderRoster();
        this._broadcastLobby();
        return;
      }

      if (data.type === 'input' && this.inGame) {
        // Basic rate-limit guard (never drop urgent shootTap/bomb presses)
        const now = performance.now();
        const isUrgent = Boolean(data.bomb) || Boolean(data.shootTap);
        if (!isUrgent && now - entry.lastPacketAt < 10) return;
        entry.lastPacketAt = now;

        const prev = this.clientInputs.get(entry.playerId) || {
          mx: 0,
          my: 0,
          shootHeld: false,
          shootTap: false,
          bomb: false,
          aimDir: null
        };
        const mx = clamp(Number(data.mx) || 0, -1, 1);
        const my = clamp(Number(data.my) || 0, -1, 1);
        const len = Math.hypot(mx, my);

        this.clientInputs.set(entry.playerId, {
          mx: len > 1 ? mx / len : mx,
          my: len > 1 ? my / len : my,
          shootHeld: Boolean(data.shootHeld),
          shootTap: Boolean(data.shootTap) || prev.shootTap,
          bomb: Boolean(data.bomb) || prev.bomb,
          aimDir: isValidDir(data.aimDir) ? data.aimDir : prev.aimDir
        });
      }
    }

    _onClientDisconnected(peerId) {
      const entry = this.clientConns.get(peerId);
      if (!entry) return;
      this.clientConns.delete(peerId);
      this.clientInputs.delete(entry.playerId);

      const member = this.roster.find((r) => r.id === entry.playerId);
      if (member) {
        this.toast(member.name + ' ออกจากห้องแล้ว', 'info');
      }
      this.roster = this.roster.filter((r) => r.id !== entry.playerId);

      if (this.inGame && this.state) {
        const gp = this.state.players.find((p) => p.id === entry.playerId);
        if (gp && gp.alive) {
          gp.alive = false;
          gp.hp = 0;
        }
      } else {
        this._renderRoster();
        this._broadcastLobby();
      }
    }

    _broadcast(payload) {
      for (const entry of this.clientConns.values()) {
        if (entry.conn && entry.conn.open) {
          try { entry.conn.send(payload); } catch (_) {}
        }
      }
    }

    _broadcastLobby() {
      const payload = {
        type: 'lobby',
        roomCode: this.roomCode,
        roster: this.roster
      };
      for (const entry of this.clientConns.values()) {
        if (entry.conn && entry.conn.open) {
          this._sendReliable(entry.conn, payload);
        }
      }
    }

    _joinRoom() {
      if (typeof window.Peer !== 'function') {
        this.toast('ไม่สามารถโหลด PeerJS ได้ กรุณาตรวจสอบอินเทอร์เน็ต', 'error');
        return;
      }

      const formatted = normalizeRoomCode(this.dom.roomCodeInput.value);
      if (!formatted) {
        this.toast('กรุณากรอกรหัสห้อง 6 ตัวอักษร เช่น BM-X9Y2', 'error');
        this.dom.roomCodeInput.focus();
        return;
      }

      this._destroyPeer();
      this.localName = sanitizeName(this.dom.nameInput.value);
      this.dom.nameInput.value = this.localName;

      this.role = 'client';
      this.roomCode = formatted;
      this.roster = [];
      this._showWaitingRoom();
      this.dom.displayRoomCode.textContent = formatted;
      this._setConnectionStatus('CONNECTING...', 'connecting');

      const peer = new window.Peer(undefined, PEER_CONFIG);
      this.peer = peer;

      const connectTimeout = setTimeout(() => {
        if (this.role === 'client' && (!this.hostConn || !this.hostConn.open)) {
          this.toast('เชื่อมต่อห้องไม่สำเร็จ ตรวจสอบรหัสห้องหรือสัญญาณเน็ต', 'error');
          this._leaveRoom();
        }
      }, 12000);

      peer.on('open', () => {
        if (this.peer !== peer) return;
        const targetId = codeToPeerId(formatted);
        // Unreliable unordered WebRTC channel eliminates 4G/5G head-of-line stutter!
        const conn = peer.connect(targetId, { reliable: false });
        this.hostConn = conn;

        conn.on('open', () => {
          clearTimeout(connectTimeout);
          this._sendReliable(conn, {
            type: 'join',
            name: this.localName,
            color: this.localColor
          });
        });

        conn.on('data', (data) => {
          if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;
          this._onClientReceive(data);
        });

        conn.on('close', () => {
          clearTimeout(connectTimeout);
          if (this.role === 'client') {
            this.toast('ขาดการเชื่อมต่อจาก Host แล้ว', 'error');
            this._leaveRoom();
          }
        });

        conn.on('error', () => {
          clearTimeout(connectTimeout);
          if (this.role === 'client') {
            this.toast('ไม่สามารถเชื่อมต่อกับห้องนี้ได้', 'error');
            this._leaveRoom();
          }
        });
      });

      peer.on('error', (err) => {
        clearTimeout(connectTimeout);
        if (this.peer !== peer) return;
        if (err && err.type === 'peer-unavailable') {
          this.toast('ไม่พบห้อง ' + formatted + ' กรุณาตรวจสอบรหัส', 'error');
        } else {
          this.toast('การเชื่อมต่อขัดข้อง: ' + (err && err.type ? err.type : 'error'), 'error');
        }
        this._leaveRoom();
      });
    }

    _onClientReceive(data) {
      if (data.type === 'ack' && typeof data.mid === 'number') {
        this._handleAck(this.hostConn ? this.hostConn.peer : 'host', data.mid);
        return;
      }

      if (typeof data.mid === 'number' && this.hostConn && this.hostConn.open) {
        try { this.hostConn.send({ type: 'ack', mid: data.mid }); } catch (_) {}
      }

      if (data.type === 'error') {
        this.toast(String(data.msg || 'ไม่สามารถเข้าห้องได้'), 'error');
        this._leaveRoom();
        return;
      }

      if (data.type === 'welcome') {
        const firstWelcome = !this.localId;
        this.localId = String(data.playerId || '');
        this.localColor = sanitizeColor(data.color);
        this.roomCode = normalizeRoomCode(data.roomCode) || this.roomCode;
        this.dom.displayRoomCode.textContent = this.roomCode;
        this._setConnectionStatus('CONNECTED', 'online');
        if (Array.isArray(data.roster)) {
          this.roster = this._validateRoster(data.roster);
        }
        this._renderRoster();
        if (firstWelcome) {
          this.toast('เข้าร่วมห้อง ' + this.roomCode + ' สำเร็จ!', 'success');
        }
        return;
      }

      if (data.type === 'lobby') {
        if (Array.isArray(data.roster)) {
          this.roster = this._validateRoster(data.roster);
          const me = this.roster.find((r) => r.id === this.localId);
          if (me) this.localColor = me.color;
        }
        if (this.inGame) {
          this._exitGameToLobby();
        }
        this._renderRoster();
        return;
      }

      if (data.type === 'start') {
        if (this.inGame) return; // Deduplicate retried start packet
        this.clientRenderPlayers.clear();
        this.clientLocalPred = null;
        this.seenEventIds.clear();
        this.particles = [];
        this.state = this._deserializeState(data.state);
        if (Array.isArray(data.variants) && data.variants.length === COLS * ROWS) {
          this.state.crateVariants = data.variants.map((v) => (v === 1 ? 1 : 0));
        }
        this._enterGameScreen();
        return;
      }

      if (data.type === 'state' && this.inGame) {
        const prevVariants = this.state ? this.state.crateVariants : null;
        const next = this._deserializeState(data.state);
        next.crateVariants = prevVariants || new Array(COLS * ROWS).fill(0);
        this.state = next;

        // Smooth reconciliation for client-side local player prediction
        const authMe = next.players.find((p) => p.id === this.localId);
        if (authMe && authMe.alive) {
          if (!this.clientLocalPred) {
            this.clientLocalPred = { x: authMe.x, y: authMe.y, dir: authMe.dir, walk: authMe.walk };
          } else {
            const err = Math.hypot(authMe.x - this.clientLocalPred.x, authMe.y - this.clientLocalPred.y);
            if (err > 56) {
              this.clientLocalPred.x = authMe.x;
              this.clientLocalPred.y = authMe.y;
            } else if (err > 2) {
              this.clientLocalPred.x += (authMe.x - this.clientLocalPred.x) * 0.22;
              this.clientLocalPred.y += (authMe.y - this.clientLocalPred.y) * 0.22;
            }
          }
        } else {
          this.clientLocalPred = null;
        }

        if (Array.isArray(data.events)) {
          const fresh = [];
          for (const ev of data.events) {
            if (!ev || typeof ev.eid !== 'number') {
              fresh.push(ev);
            } else if (!this.seenEventIds.has(ev.eid)) {
              this.seenEventIds.add(ev.eid);
              fresh.push(ev);
              if (this.seenEventIds.size > 200) {
                const first = this.seenEventIds.values().next().value;
                this.seenEventIds.delete(first);
              }
            }
          }
          if (fresh.length > 0) this._processEvents(fresh);
        }
        if (this.state.over && !this.gameOverShown) {
          this._showGameOverModal();
        }
      }
    }

    _validateRoster(rawList) {
      const out = [];
      for (const item of rawList.slice(0, MAX_PLAYERS)) {
        if (!item || typeof item !== 'object') continue;
        out.push({
          id: String(item.id || '').slice(0, 24),
          name: sanitizeName(item.name),
          color: sanitizeColor(item.color),
          isHost: Boolean(item.isHost),
          isBot: Boolean(item.isBot)
        });
      }
      return out;
    }

    /* ----------------------------------------------------------------------
       LOBBY ROOM MANAGEMENT & BOTS
       ---------------------------------------------------------------------- */
    _showWaitingRoom() {
      this.dom.lobbyEntry.classList.add('hidden');
      this.dom.lobbyRoom.classList.remove('hidden');

      const isHost = this.role === 'host';
      this.dom.hostOnlyControls.classList.toggle('hidden', !isHost);
      this.dom.clientWaitMsg.classList.toggle('hidden', isHost);
      this._renderRoster();
    }

    _leaveRoom() {
      this._destroyPeer();
      this.role = null;
      this.roomCode = '';
      this.localId = null;
      this.roster = [];
      this.inGame = false;
      this.state = null;
      this.particles = [];

      this.dom.gameScreen.classList.add('hidden');
      this.dom.gameoverOverlay.classList.add('hidden');
      this.dom.lobbyScreen.classList.remove('hidden');
      this.dom.lobbyRoom.classList.add('hidden');
      this.dom.lobbyEntry.classList.remove('hidden');
      document.body.classList.remove('in-game');
      this._refreshColorSwatches();
    }

    _addBot() {
      if (this.role !== 'host' || this.inGame) return;
      if (this.roster.length >= MAX_PLAYERS) {
        this.toast('ห้องเต็ม 6 คนแล้ว', 'error');
        return;
      }
      const color = this._pickFreeColor();
      const id = 'bot_' + (this.botCounter++);
      const botIndex = this.roster.filter((r) => r.isBot).length + 1;
      this.roster.push({
        id,
        name: 'BOT-' + botIndex,
        color,
        isHost: false,
        isBot: true
      });
      this._renderRoster();
      this._broadcastLobby();
    }

    _removeBot() {
      if (this.role !== 'host' || this.inGame) return;
      for (let i = this.roster.length - 1; i >= 0; i--) {
        if (this.roster[i].isBot) {
          this.roster.splice(i, 1);
          this._renderRoster();
          this._broadcastLobby();
          return;
        }
      }
    }

    _renderRoster() {
      this.dom.rosterGrid.textContent = '';
      this.dom.playerCountPill.textContent = `${this.roster.length} / ${MAX_PLAYERS} PLAYERS`;

      for (let i = 0; i < MAX_PLAYERS; i++) {
        const slotEl = document.createElement('div');
        const member = this.roster[i];

        if (!member) {
          slotEl.className = 'roster-slot empty';
          slotEl.textContent = `SLOT P${i + 1} — WAITING...`;
        } else {
          slotEl.className = 'roster-slot filled' + (member.id === this.localId ? ' is-self' : '');

          const img = document.createElement('img');
          img.className = 'roster-avatar';
          img.src = this.sprites.portraits[member.color];
          img.alt = member.color;

          const info = document.createElement('div');
          info.className = 'roster-info';

          const nameEl = document.createElement('div');
          nameEl.className = 'roster-name';
          nameEl.style.color = COLORS[member.color].light;
          nameEl.textContent = `P${i + 1}: ${member.name}`;

          const tags = document.createElement('div');
          tags.className = 'roster-tags';

          if (member.isHost) {
            const t = document.createElement('span');
            t.className = 'tag tag-host';
            t.textContent = 'HOST';
            tags.appendChild(t);
          }
          if (member.id === this.localId) {
            const t = document.createElement('span');
            t.className = 'tag tag-you';
            t.textContent = 'YOU';
            tags.appendChild(t);
          }
          if (member.isBot) {
            const t = document.createElement('span');
            t.className = 'tag tag-bot';
            t.textContent = 'CPU';
            tags.appendChild(t);
          }

          info.appendChild(nameEl);
          info.appendChild(tags);
          slotEl.appendChild(img);
          slotEl.appendChild(info);
        }

        this.dom.rosterGrid.appendChild(slotEl);
      }

      if (this.role === 'host') {
        const hasBot = this.roster.some((r) => r.isBot);
        this.dom.btnAddBot.disabled = this.roster.length >= MAX_PLAYERS;
        this.dom.btnRemoveBot.disabled = !hasBot;
        this.dom.btnStartGame.disabled = this.roster.length < 1;
      }

      this._refreshColorSwatches();
    }

    /* ----------------------------------------------------------------------
       MATCH SETUP (HOST AUTHORITATIVE)
       ---------------------------------------------------------------------- */
    _hostStartMatch() {
      if (this.role !== 'host') return;
      if (this.roster.length < 2) {
        this.toast('เริ่มโหมดฝึกซ้อม (1 คน) — กด + ADD BOT หรือชวนเพื่อนเพิ่มได้!', 'info');
      }

      this.clientInputs.clear();
      this.recentEvents = [];
      this.particles = [];
      this.state = this._createInitialGameState();

      // Reliably send start packet with static crate variants to all clients
      const startPayload = {
        type: 'start',
        state: this._serializeState(this.state),
        variants: this.state.crateVariants
      };
      for (const entry of this.clientConns.values()) {
        if (entry.conn && entry.conn.open) {
          this._sendReliable(entry.conn, startPayload);
        }
      }

      if (this.touchEnabled) {
        this._enterFullscreenSafe();
      }
      this._enterGameScreen();
    }

    _createInitialGameState() {
      const grid = new Array(COLS * ROWS).fill(TILE_EMPTY);
      const crateHp = new Array(COLS * ROWS).fill(0);
      const crateVariants = new Array(COLS * ROWS).fill(0);

      // Build outer walls and interior stone pillars
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const isBorder = r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1;
          const isPillar = r % 2 === 0 && c % 2 === 0;
          if (isBorder || isPillar) {
            grid[tileIndex(c, r)] = TILE_STONE;
          }
        }
      }

      // Reserve safe L-zones around all active spawn positions
      const safeTiles = new Set();
      for (let i = 0; i < this.roster.length; i++) {
        const sp = SPAWN_POINTS[i];
        safeTiles.add(tileIndex(sp.col, sp.row));
        const neighbors = [
          [sp.col + 1, sp.row],
          [sp.col - 1, sp.row],
          [sp.col, sp.row + 1],
          [sp.col, sp.row - 1]
        ];
        for (const [nc, nr] of neighbors) {
          if (inBounds(nc, nr) && grid[tileIndex(nc, nr)] === TILE_EMPTY) {
            safeTiles.add(tileIndex(nc, nr));
          }
        }
      }

      // Scatter destructible wooden crates & barrels
      for (let r = 1; r < ROWS - 1; r++) {
        for (let c = 1; c < COLS - 1; c++) {
          const idx = tileIndex(c, r);
          if (grid[idx] !== TILE_EMPTY || safeTiles.has(idx)) continue;
          if (Math.random() < 0.62) {
            grid[idx] = TILE_CRATE;
            crateHp[idx] = 2;
            crateVariants[idx] = Math.random() < 0.28 ? 1 : 0; // 28% wooden barrels like mockup.png
          }
        }
      }

      // Spawn players
      const players = this.roster.map((member, i) => {
        const sp = SPAWN_POINTS[i % SPAWN_POINTS.length];
        return {
          id: member.id,
          slot: i + 1,
          name: member.name,
          color: member.color,
          isBot: member.isBot,
          x: (sp.col + 0.5) * TILE,
          y: (sp.row + 0.5) * TILE,
          dir: sp.dir,
          hp: START_HP,
          alive: true,
          inv: 0,
          sg: 0,
          mz: 0,
          walk: 0,
          fireCd: 0,
          speedLv: 0,
          bombRange: 2,
          fireLv: 0,
          maxBombs: 2,
          kills: 0,
          botThink: 0,
          botDir: sp.dir
        };
      });

      return {
        grid,
        crateHp,
        crateVariants,
        players,
        bombs: [],
        explosions: [],
        bullets: [],
        powerups: [],
        warnings: [],
        timeLeft: MATCH_DURATION,
        suddenDeath: false,
        sdBannerTimer: 0,
        spiralIndex: 0,
        spiralTimer: 0.6,
        nextId: 1,
        over: false,
        winner: null,
        pendingEvents: []
      };
    }

    _enterGameScreen() {
      this.inGame = true;
      this.gameOverShown = false;
      this.finalStateSent = false;
      this.lastHudKey = '';
      document.body.classList.add('in-game');
      this.dom.lobbyScreen.classList.add('hidden');
      this.dom.gameoverOverlay.classList.add('hidden');
      this.dom.gameScreen.classList.remove('hidden');
      this.dom.sdBanner.classList.add('hidden');
      this.dom.spectateBanner.classList.add('hidden');
      this._updateTouchControlsVisibility();
      this._updateHUD(true);
    }

    _hostReturnToLobby() {
      this._exitGameToLobby();
      this._broadcastLobby();
    }

    _exitGameToLobby() {
      this.inGame = false;
      this.state = null;
      this.clientLocalPred = null;
      this.particles = [];
      this.keys.clear();
      this.fireTouchIds.clear();
      this.touchFireHeld = false;
      this._resetJoystick();
      document.body.classList.remove('in-game');
      this.dom.gameoverOverlay.classList.add('hidden');
      this.dom.gameScreen.classList.add('hidden');
      this.dom.mobileControls.classList.add('hidden');
      this.dom.lobbyScreen.classList.remove('hidden');
      this._renderRoster();
    }

    /* ----------------------------------------------------------------------
       GAME SIMULATION (HOST ONLY)
       ---------------------------------------------------------------------- */
    _stepHostSimulation(dt) {
      const st = this.state;
      if (!st || st.over) return;

      st.pendingEvents = [];

      // 1. Match Timer & Sudden Death Trigger
      st.timeLeft = Math.max(0, st.timeLeft - dt);
      if (!st.suddenDeath && st.timeLeft <= SUDDEN_DEATH_TIME) {
        st.suddenDeath = true;
        st.sdBannerTimer = 4.6;
        st.pendingEvents.push({ k: 'sdStart' });
      }
      if (st.sdBannerTimer > 0) {
        st.sdBannerTimer = Math.max(0, st.sdBannerTimer - dt);
      }

      // 2. Sudden Death Shrinking Arena
      if (st.suddenDeath) {
        this._updateSuddenDeath(dt);
      }

      // 3. Process Player Inputs & Movement
      const localInp = this._sampleLocalInput();
      for (const p of st.players) {
        if (!p.alive) continue;

        p.inv = Math.max(0, p.inv - dt);
        p.sg = Math.max(0, p.sg - dt);
        p.mz = Math.max(0, p.mz - dt);
        p.fireCd = Math.max(0, p.fireCd - dt);

        let inp;
        if (p.id === this.localId) {
          inp = localInp;
        } else if (p.isBot) {
          inp = this._computeBotInput(p, dt);
        } else {
          const stored = this.clientInputs.get(p.id);
          if (stored) {
            inp = {
              mx: stored.mx,
              my: stored.my,
              shoot: stored.shootHeld || stored.shootTap,
              bomb: stored.bomb,
              aimDir: stored.aimDir
            };
            // Consume one-shot client actions
            stored.shootTap = false;
            stored.bomb = false;
            stored.aimDir = null;
          } else {
            inp = { mx: 0, my: 0, shoot: false, bomb: false, aimDir: null };
          }
        }

        if (inp.aimDir && isValidDir(inp.aimDir)) {
          p.dir = inp.aimDir;
        }

        this._movePlayer(p, inp.mx, inp.my, dt);

        if (inp.bomb) {
          this._tryPlaceBomb(p);
        }
        if (inp.shoot && p.fireCd <= 0) {
          this._fireWeapon(p);
        }

        // Check Power-up Pickup
        this._checkPowerupPickup(p);
      }

      // 4. Update Bombs & Pass-Through Lists
      for (let i = st.bombs.length - 1; i >= 0; i--) {
        const b = st.bombs[i];
        b.fuse -= dt;

        // Remove players who walked clear of the bomb tile
        if (b.passIds && b.passIds.size > 0) {
          for (const pid of Array.from(b.passIds)) {
            const pl = st.players.find((x) => x.id === pid);
            if (!pl || !pl.alive || !this._playerOverlapsTile(pl, b.col, b.row)) {
              b.passIds.delete(pid);
            }
          }
        }

        if (b.fuse <= 0) {
          st.bombs.splice(i, 1);
          this._detonateBomb(b);
        }
      }

      // 5. Update Explosions
      for (let i = st.explosions.length - 1; i >= 0; i--) {
        const ex = st.explosions[i];
        ex.t -= dt;

        // Damage players touching active fire
        for (const p of st.players) {
          if (!p.alive || p.inv > 0) continue;
          const pCol = Math.floor(p.x / TILE);
          const pRow = Math.floor(p.y / TILE);
          if (ex.cells.some((c) => c.c === pCol && c.r === pRow)) {
            this._damagePlayer(p, 1, ex.ownerId);
          }
        }

        if (ex.t <= 0) {
          st.explosions.splice(i, 1);
        }
      }

      // 6. Update Bullets
      this._updateBullets(dt);

      // 7. Update Power-up Spawn Protection
      for (const pu of st.powerups) {
        if (pu.protect > 0) pu.protect = Math.max(0, pu.protect - dt);
      }

      // 8. Check Win Condition
      this._checkWinCondition();

      // 9. Trigger Local Particles & Audio on Host
      if (st.pendingEvents.length > 0) {
        this._processEvents(st.pendingEvents);
      }
    }

    _movePlayer(p, mx, my, dt) {
      const speed = 205 + (p.speedLv || 0) * 28;
      const mag = Math.hypot(mx, my);

      if (mag < 0.05) {
        p.walk = 0;
        return;
      }

      p.walk += dt;

      // Smart Bomberman Grid Corridor Glide:
      // Prevents diagonal virtual-joystick tilts from snagging on stone pillars!
      const absX = Math.abs(mx);
      const absY = Math.abs(my);
      const radius = TILE * 0.285;
      const stepDist = speed * Math.min(1, mag) * dt;
      const assistWindow = TILE * 0.48;

      const tryAxisX = (dirX, dist) => {
        const nextX = p.x + dirX * dist;
        if (!this._collidesSolid(p, nextX, p.y, radius)) {
          p.x = nextX;
          return true;
        }
        // Auto corner-glide vertically toward nearest open lane center
        const centerY = (Math.floor(p.y / TILE) + 0.5) * TILE;
        const diffY = centerY - p.y;
        if (Math.abs(diffY) > 0.5 && Math.abs(diffY) < assistWindow) {
          const nudge = Math.sign(diffY) * Math.min(Math.abs(diffY), dist);
          if (!this._collidesSolid(p, p.x, p.y + nudge, radius)) {
            p.y += nudge;
            if (!this._collidesSolid(p, p.x + dirX * dist * 0.65, p.y, radius)) {
              p.x += dirX * dist * 0.65;
            }
            return true;
          }
        }
        return false;
      };

      const tryAxisY = (dirY, dist) => {
        const nextY = p.y + dirY * dist;
        if (!this._collidesSolid(p, p.x, nextY, radius)) {
          p.y = nextY;
          return true;
        }
        // Auto corner-glide horizontally toward nearest open lane center
        const centerX = (Math.floor(p.x / TILE) + 0.5) * TILE;
        const diffX = centerX - p.x;
        if (Math.abs(diffX) > 0.5 && Math.abs(diffX) < assistWindow) {
          const nudge = Math.sign(diffX) * Math.min(Math.abs(diffX), dist);
          if (!this._collidesSolid(p, p.x + nudge, p.y, radius)) {
            p.x += nudge;
            if (!this._collidesSolid(p, p.x, p.y + dirY * dist * 0.65, radius)) {
              p.y += dirY * dist * 0.65;
            }
            return true;
          }
        }
        return false;
      };

      if (absX >= absY) {
        const signX = mx > 0 ? 1 : -1;
        p.dir = signX > 0 ? 'right' : 'left';
        const movedX = tryAxisX(signX, stepDist);
        // Only apply secondary Y axis if dominant X was blocked OR player is genuinely steering diagonally in open space
        if (!movedX && absY > 0.25) {
          const signY = my > 0 ? 1 : -1;
          if (tryAxisY(signY, stepDist)) {
            p.dir = signY > 0 ? 'down' : 'up';
          }
        } else if (movedX && absY > 0.42) {
          // Allow smooth diagonal movement ONLY when clearly unobstructed (never grind into pillar!)
          const sideStep = Math.sign(my) * stepDist * (absY / Math.max(0.01, mag));
          if (!this._collidesSolid(p, p.x, p.y + sideStep, radius)) {
            p.y += sideStep;
          }
        }
      } else {
        const signY = my > 0 ? 1 : -1;
        p.dir = signY > 0 ? 'down' : 'up';
        const movedY = tryAxisY(signY, stepDist);
        if (!movedY && absX > 0.25) {
          const signX = mx > 0 ? 1 : -1;
          if (tryAxisX(signX, stepDist)) {
            p.dir = signX > 0 ? 'right' : 'left';
          }
        } else if (movedY && absX > 0.42) {
          const sideStep = Math.sign(mx) * stepDist * (absX / Math.max(0.01, mag));
          if (!this._collidesSolid(p, p.x + sideStep, p.y, radius)) {
            p.x += sideStep;
          }
        }
      }

      // Hard clamp inside arena bounds
      p.x = clamp(p.x, TILE + radius, CANVAS_W - TILE - radius);
      p.y = clamp(p.y, TILE + radius, CANVAS_H - TILE - radius);
    }

    _playerOverlapsTile(p, col, row) {
      const r = TILE * 0.31;
      const minC = Math.floor((p.x - r) / TILE);
      const maxC = Math.floor((p.x + r) / TILE);
      const minR = Math.floor((p.y - r) / TILE);
      const maxR = Math.floor((p.y + r) / TILE);
      return col >= minC && col <= maxC && row >= minR && row <= maxR;
    }

    _collidesSolid(p, x, y, r) {
      const minC = Math.floor((x - r) / TILE);
      const maxC = Math.floor((x + r) / TILE);
      const minR = Math.floor((y - r) / TILE);
      const maxR = Math.floor((y + r) / TILE);

      for (let row = minR; row <= maxR; row++) {
        for (let col = minC; col <= maxC; col++) {
          if (!inBounds(col, row)) return true;
          const t = this.state.grid[tileIndex(col, row)];
          if (t !== TILE_EMPTY) return true;

          // Check solid bombs
          for (const b of this.state.bombs) {
            if (b.col === col && b.row === row) {
              if (b.passIds) {
                if (!b.passIds.has(p.id)) return true;
              } else if (!this._playerOverlapsTile(p, b.col, b.row)) {
                return true;
              }
            }
          }
        }
      }
      return false;
    }

    _tryPlaceBomb(p) {
      const st = this.state;
      const col = Math.floor(p.x / TILE);
      const row = Math.floor(p.y / TILE);
      if (!inBounds(col, row) || st.grid[tileIndex(col, row)] !== TILE_EMPTY) return;

      // Max active bombs per player
      const ownCount = st.bombs.filter((b) => b.ownerId === p.id).length;
      if (ownCount >= p.maxBombs) return;

      // Don't double-stack on same tile
      if (st.bombs.some((b) => b.col === col && b.row === row)) return;

      const passIds = new Set();
      for (const pl of st.players) {
        if (pl.alive && this._playerOverlapsTile(pl, col, row)) {
          passIds.add(pl.id);
        }
      }

      st.bombs.push({
        id: st.nextId++,
        col,
        row,
        fuse: BOMB_FUSE,
        range: p.bombRange,
        ownerId: p.id,
        passIds
      });

      st.pendingEvents.push({ k: 'bomb', x: (col + 0.5) * TILE, y: (row + 0.5) * TILE });
    }

    _detonateBomb(bomb) {
      const st = this.state;
      const cells = [{ c: bomb.col, r: bomb.row }];
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
      ];

      for (const [dc, dr] of dirs) {
        for (let step = 1; step <= bomb.range; step++) {
          const nc = bomb.col + dc * step;
          const nr = bomb.row + dr * step;
          if (!inBounds(nc, nr)) break;

          const idx = tileIndex(nc, nr);
          const tile = st.grid[idx];

          if (tile === TILE_STONE || tile === TILE_SHRINK) {
            break;
          }

          cells.push({ c: nc, r: nr });

          if (tile === TILE_CRATE) {
            this._destroyCrate(nc, nr);
            break; // Fire stops after breaking the crate
          }

          // Chain-detonate other bombs caught in blast
          for (const other of st.bombs) {
            if (other.col === nc && other.row === nr && other.fuse > 0.05) {
              other.fuse = 0.05;
            }
          }

          // Destroy unprotected powerups caught in blast
          for (let i = st.powerups.length - 1; i >= 0; i--) {
            const pu = st.powerups[i];
            if (pu.col === nc && pu.row === nr && pu.protect <= 0) {
              st.powerups.splice(i, 1);
            }
          }
        }
      }

      st.explosions.push({
        cells,
        t: EXPLOSION_DURATION,
        ownerId: bomb.ownerId
      });

      st.pendingEvents.push({
        k: 'explode',
        x: (bomb.col + 0.5) * TILE,
        y: (bomb.row + 0.5) * TILE
      });
    }

    _destroyCrate(col, row) {
      const st = this.state;
      const idx = tileIndex(col, row);
      st.grid[idx] = TILE_EMPTY;
      st.crateHp[idx] = 0;

      st.pendingEvents.push({
        k: 'crateBreak',
        x: (col + 0.5) * TILE,
        y: (row + 0.5) * TILE
      });

      // 44% chance to drop a random Power-up
      if (Math.random() < 0.44) {
        const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
        st.powerups.push({
          id: st.nextId++,
          col,
          row,
          type,
          protect: 0.55
        });
      }
    }

    _fireWeapon(p) {
      const st = this.state;
      const v = DIR_VEC[p.dir] || DIR_VEC.right;
      const baseAngle = Math.atan2(v.y, v.x);
      const isShotgun = p.sg > 0;
      const speed = 560 + p.fireLv * 45;
      const bulletColor = (COLORS[p.color] || COLORS.red).bullet;

      const angles = isShotgun
        ? [baseAngle - 0.24, baseAngle, baseAngle + 0.24]
        : [baseAngle];

      const spawnX = p.x + v.x * 22;
      const spawnY = p.y + v.y * 22;

      for (const ang of angles) {
        st.bullets.push({
          id: st.nextId++,
          ownerId: p.id,
          x: spawnX,
          y: spawnY,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          color: bulletColor,
          sg: isShotgun,
          life: isShotgun ? 0.55 : 1.15
        });
      }

      const baseCd = Math.max(0.18, 0.42 - p.fireLv * 0.06);
      p.fireCd = isShotgun ? baseCd + 0.1 : baseCd;
      p.mz = 0.09;

      st.pendingEvents.push({
        k: isShotgun ? 'shotgun' : 'shoot',
        x: spawnX,
        y: spawnY,
        color: bulletColor
      });
    }

    _updateBullets(dt) {
      const st = this.state;
      for (let i = st.bullets.length - 1; i >= 0; i--) {
        const bu = st.bullets[i];
        bu.life -= dt;
        bu.x += bu.vx * dt;
        bu.y += bu.vy * dt;

        if (bu.life <= 0) {
          st.bullets.splice(i, 1);
          continue;
        }

        const col = Math.floor(bu.x / TILE);
        const row = Math.floor(bu.y / TILE);
        if (!inBounds(col, row)) {
          st.bullets.splice(i, 1);
          continue;
        }

        const idx = tileIndex(col, row);
        const tile = st.grid[idx];

        // Wall / Crate collision
        if (tile === TILE_STONE || tile === TILE_SHRINK) {
          st.pendingEvents.push({ k: 'spark', x: bu.x, y: bu.y, color: bu.color });
          st.bullets.splice(i, 1);
          continue;
        }

        if (tile === TILE_CRATE) {
          st.crateHp[idx] = Math.max(0, (st.crateHp[idx] || 1) - 1);
          if (st.crateHp[idx] <= 0) {
            this._destroyCrate(col, row);
          } else {
            st.pendingEvents.push({ k: 'crateHit', x: bu.x, y: bu.y });
          }
          st.bullets.splice(i, 1);
          continue;
        }

        // Player collision
        let hit = false;
        for (const p of st.players) {
          if (!p.alive || p.id === bu.ownerId) continue;
          const dist = Math.hypot(p.x - bu.x, p.y - bu.y);
          if (dist < 22) {
            this._damagePlayer(p, 1, bu.ownerId);
            hit = true;
            break;
          }
        }
        if (hit) {
          st.bullets.splice(i, 1);
        }
      }
    }

    _damagePlayer(target, amount, attackerId) {
      if (!target.alive || target.inv > 0) return;

      target.hp = Math.max(0, target.hp - amount);
      target.inv = INVULN_DURATION;

      this.state.pendingEvents.push({
        k: 'hurt',
        x: target.x,
        y: target.y,
        color: (COLORS[target.color] || COLORS.red).main
      });

      if (target.hp <= 0) {
        target.alive = false;
        if (attackerId && attackerId !== target.id) {
          const attacker = this.state.players.find((p) => p.id === attackerId);
          if (attacker) attacker.kills++;
        }
      }
    }

    _checkPowerupPickup(p) {
      const st = this.state;
      for (let i = st.powerups.length - 1; i >= 0; i--) {
        const pu = st.powerups[i];
        const px = (pu.col + 0.5) * TILE;
        const py = (pu.row + 0.5) * TILE;
        if (Math.hypot(p.x - px, p.y - py) < 28) {
          switch (pu.type) {
            case 'speed':
              p.speedLv = Math.min(4, p.speedLv + 1);
              break;
            case 'range':
              p.bombRange = Math.min(6, p.bombRange + 1);
              break;
            case 'firerate':
              p.fireLv = Math.min(4, p.fireLv + 1);
              break;
            case 'heart':
              p.hp = Math.min(MAX_HP, p.hp + 1);
              break;
            case 'shotgun':
              p.sg = SHOTGUN_DURATION;
              break;
            default:
              break;
          }
          st.powerups.splice(i, 1);
          st.pendingEvents.push({ k: 'pickup', x: px, y: py, puType: pu.type });
        }
      }
    }

    _updateSuddenDeath(dt) {
      const st = this.state;

      // Queue next shrinking tile in spiral
      st.spiralTimer -= dt;
      if (st.spiralTimer <= 0 && st.spiralIndex < SPIRAL_TILES.length - 1) {
        st.spiralTimer = 0.62;
        const nextTile = SPIRAL_TILES[st.spiralIndex++];
        st.warnings.push({
          col: nextTile.col,
          row: nextTile.row,
          t: 0.85
        });
      }

      // Countdown warning tiles -> drop stone block!
      for (let i = st.warnings.length - 1; i >= 0; i--) {
        const w = st.warnings[i];
        w.t -= dt;
        if (w.t <= 0) {
          st.warnings.splice(i, 1);
          const idx = tileIndex(w.col, w.row);
          st.grid[idx] = TILE_SHRINK;
          st.crateHp[idx] = 0;

          // Clear bombs & powerups on crushed tile
          st.bombs = st.bombs.filter((b) => !(b.col === w.col && b.row === w.row));
          st.powerups = st.powerups.filter((pu) => !(pu.col === w.col && pu.row === w.row));

          // Crush any player standing on the tile
          for (const p of st.players) {
            if (!p.alive) continue;
            if (Math.floor(p.x / TILE) === w.col && Math.floor(p.y / TILE) === w.row) {
              p.hp = 0;
              p.alive = false;
              st.pendingEvents.push({ k: 'hurt', x: p.x, y: p.y, color: '#ff3b30' });
            }
          }

          st.pendingEvents.push({
            k: 'sdSlam',
            x: (w.col + 0.5) * TILE,
            y: (w.row + 0.5) * TILE
          });
        }
      }
    }

    _checkWinCondition() {
      const st = this.state;
      const alive = st.players.filter((p) => p.alive);
      const total = st.players.length;

      if (total > 1 && alive.length <= 1) {
        st.over = true;
        st.winner = alive.length === 1 ? alive[0].id : null;
        st.pendingEvents.push({ k: 'win' });
        this._showGameOverModal();
      } else if (total === 1 && alive.length === 0) {
        st.over = true;
        st.winner = null;
        this._showGameOverModal();
      } else if (st.timeLeft <= 0 && alive.length > 1) {
        // Time expired: highest HP (then kills) wins
        const sorted = alive.slice().sort((a, b) => (b.hp - a.hp) || (b.kills - a.kills));
        st.over = true;
        st.winner = sorted[0].id;
        st.pendingEvents.push({ k: 'win' });
        this._showGameOverModal();
      }
    }

    /* ----------------------------------------------------------------------
       SMART CPU BOT AI (Optional Host Bots in Lobby)
       ---------------------------------------------------------------------- */
    _computeBotInput(bot, dt) {
      const st = this.state;
      const bCol = Math.floor(bot.x / TILE);
      const bRow = Math.floor(bot.y / TILE);

      // Build danger map
      const danger = new Set();
      for (const ex of st.explosions) {
        for (const c of ex.cells) danger.add(tileIndex(c.c, c.r));
      }
      for (const w of st.warnings) {
        danger.add(tileIndex(w.col, w.row));
      }
      for (const bomb of st.bombs) {
        danger.add(tileIndex(bomb.col, bomb.row));
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let s = 1; s <= bomb.range; s++) {
            const nc = bomb.col + dc * s;
            const nr = bomb.row + dr * s;
            if (!inBounds(nc, nr)) break;
            const t = st.grid[tileIndex(nc, nr)];
            if (t === TILE_STONE || t === TILE_SHRINK) break;
            danger.add(tileIndex(nc, nr));
            if (t === TILE_CRATE) break;
          }
        }
      }

      const isTileWalkable = (c, r) => {
        if (!inBounds(c, r) || st.grid[tileIndex(c, r)] !== TILE_EMPTY) return false;
        return !st.bombs.some((b) => b.col === c && b.row === r && (!b.passIds || !b.passIds.has(bot.id)));
      };

      const inp = { mx: 0, my: 0, shoot: false, bomb: false, aimDir: null };

      // 1. If in danger, BFS toward nearest safe tile
      if (danger.has(tileIndex(bCol, bRow))) {
        const escapeDir = this._bfsDirection(bCol, bRow, (c, r) => !danger.has(tileIndex(c, r)), isTileWalkable);
        if (escapeDir) {
          const v = DIR_VEC[escapeDir];
          inp.mx = v.x;
          inp.my = v.y;
          bot.botDir = escapeDir;
          return inp;
        }
      }

      // 2. Check line-of-sight enemy to shoot!
      for (const target of st.players) {
        if (!target.alive || target.id === bot.id) continue;
        const tCol = Math.floor(target.x / TILE);
        const tRow = Math.floor(target.y / TILE);
        if (tCol === bCol && this._clearLine(bCol, bRow, tCol, tRow)) {
          inp.aimDir = tRow < bRow ? 'up' : 'down';
          inp.shoot = true;
          break;
        }
        if (tRow === bRow && this._clearLine(bCol, bRow, tCol, tRow)) {
          inp.aimDir = tCol < bCol ? 'left' : 'right';
          inp.shoot = true;
          break;
        }
      }

      // 3. Periodically pick navigation goal (powerup -> enemy -> wander)
      bot.botThink -= dt;
      if (bot.botThink <= 0) {
        bot.botThink = 0.25 + Math.random() * 0.2;

        // Seek nearby powerup
        let chosenDir = null;
        if (st.powerups.length > 0) {
          chosenDir = this._bfsDirection(
            bCol,
            bRow,
            (c, r) => st.powerups.some((pu) => pu.col === c && pu.row === r),
            (c, r) => isTileWalkable(c, r) && !danger.has(tileIndex(c, r))
          );
        }

        // Otherwise move toward a safe open neighbor or crate
        if (!chosenDir) {
          const dirs = ['up', 'down', 'left', 'right'].filter((d) => {
            const nc = bCol + DIR_VEC[d].x;
            const nr = bRow + DIR_VEC[d].y;
            return isTileWalkable(nc, nr) && !danger.has(tileIndex(nc, nr));
          });
          if (dirs.length > 0) {
            // Bias slightly toward center during sudden death
            if (st.suddenDeath) {
              dirs.sort((a, b) => {
                const da = Math.hypot(bCol + DIR_VEC[a].x - 7, bRow + DIR_VEC[a].y - 6);
                const db = Math.hypot(bCol + DIR_VEC[b].x - 7, bRow + DIR_VEC[b].y - 6);
                return da - db;
              });
              chosenDir = dirs[0];
            } else {
              chosenDir = dirs[Math.floor(Math.random() * dirs.length)];
            }
          }
        }

        if (chosenDir) bot.botDir = chosenDir;

        // Place bomb if adjacent to crate or enemy AND safe escape exists
        const adjCrate = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dc, dr]) => {
          const nc = bCol + dc;
          const nr = bRow + dr;
          return inBounds(nc, nr) && st.grid[tileIndex(nc, nr)] === TILE_CRATE;
        });

        const nearEnemy = st.players.some(
          (o) => o.alive && o.id !== bot.id && Math.hypot(o.x - bot.x, o.y - bot.y) < TILE * 2.1
        );

        if ((adjCrate || nearEnemy) && Math.random() < 0.35 && st.bombs.filter((b) => b.ownerId === bot.id).length === 0) {
          // Verify at least 2 walkable escape steps exist
          const escapeSteps = ['up', 'down', 'left', 'right'].filter((d) => {
            const nc = bCol + DIR_VEC[d].x;
            const nr = bRow + DIR_VEC[d].y;
            return isTileWalkable(nc, nr) && !danger.has(tileIndex(nc, nr));
          });
          if (escapeSteps.length >= 2) {
            inp.bomb = true;
          }
        }
      }

      if (bot.botDir) {
        const v = DIR_VEC[bot.botDir];
        const nextC = bCol + v.x;
        const nextR = bRow + v.y;
        if (!danger.has(tileIndex(nextC, nextR))) {
          inp.mx = v.x;
          inp.my = v.y;
        }
        // Shoot crate blocking path
        if (inBounds(nextC, nextR) && st.grid[tileIndex(nextC, nextR)] === TILE_CRATE && !inp.shoot) {
          inp.aimDir = bot.botDir;
          inp.shoot = true;
        }
      }

      return inp;
    }

    _clearLine(c1, r1, c2, r2) {
      const dc = Math.sign(c2 - c1);
      const dr = Math.sign(r2 - r1);
      let c = c1 + dc;
      let r = r1 + dr;
      while (c !== c2 || r !== r2) {
        if (!inBounds(c, r) || this.state.grid[tileIndex(c, r)] !== TILE_EMPTY) return false;
        c += dc;
        r += dr;
      }
      return true;
    }

    _bfsDirection(startC, startR, isGoal, canWalk) {
      const queue = [{ c: startC, r: startR, firstDir: null }];
      const visited = new Set([tileIndex(startC, startR)]);
      const dirs = ['up', 'down', 'left', 'right'];

      let steps = 0;
      while (queue.length > 0 && steps < 70) {
        steps++;
        const cur = queue.shift();
        if (cur.firstDir && isGoal(cur.c, cur.r)) {
          return cur.firstDir;
        }
        for (const d of dirs) {
          const nc = cur.c + DIR_VEC[d].x;
          const nr = cur.r + DIR_VEC[d].y;
          const idx = tileIndex(nc, nr);
          if (visited.has(idx) || !canWalk(nc, nr)) continue;
          visited.add(idx);
          queue.push({ c: nc, r: nr, firstDir: cur.firstDir || d });
        }
      }
      return null;
    }

    /* ----------------------------------------------------------------------
       NETWORK SERIALIZATION (COMPACT SNAPSHOTS)
       ---------------------------------------------------------------------- */
    _serializeState(st) {
      const damaged = [];
      for (let i = 0; i < st.grid.length; i++) {
        if (st.grid[i] === TILE_CRATE && st.crateHp[i] === 1) {
          damaged.push(i);
        }
      }

      return {
        g: st.grid,
        d: damaged,
        t: Math.round(st.timeLeft * 10) / 10,
        sd: st.suddenDeath,
        sdb: Math.round(st.sdBannerTimer * 10) / 10,
        over: st.over,
        win: st.winner,
        p: st.players.map((p) => ({
          id: p.id,
          s: p.slot,
          n: p.name,
          c: p.color,
          b: p.isBot,
          x: Math.round(p.x * 10) / 10,
          y: Math.round(p.y * 10) / 10,
          dir: p.dir,
          hp: p.hp,
          a: p.alive,
          inv: Math.round(p.inv * 100) / 100,
          sg: Math.round(p.sg * 10) / 10,
          mz: Math.round(p.mz * 100) / 100,
          w: Math.round(p.walk * 100) / 100,
          sl: p.speedLv || 0,
          k: p.kills
        })),
        bm: st.bombs.map((b) => ({
          c: b.col,
          r: b.row,
          f: Math.round(b.fuse * 100) / 100
        })),
        ex: st.explosions.map((e) => ({
          cells: e.cells,
          t: Math.round(e.t * 100) / 100
        })),
        bu: st.bullets.map((bu) => ({
          x: Math.round(bu.x),
          y: Math.round(bu.y),
          vx: Math.round(bu.vx),
          vy: Math.round(bu.vy),
          c: bu.color,
          sg: bu.sg
        })),
        pu: st.powerups.map((pu) => ({
          c: pu.col,
          r: pu.row,
          t: pu.type
        })),
        wt: st.warnings.map((w) => ({
          c: w.col,
          r: w.row,
          t: Math.round(w.t * 100) / 100
        }))
      };
    }

    _deserializeState(raw) {
      const grid = Array.isArray(raw.g) && raw.g.length === COLS * ROWS
        ? raw.g.map((v) => clamp(Number(v) || 0, 0, 3))
        : new Array(COLS * ROWS).fill(TILE_EMPTY);

      const crateHp = new Array(COLS * ROWS).fill(2);
      if (Array.isArray(raw.d)) {
        for (const idx of raw.d) {
          if (Number.isInteger(idx) && idx >= 0 && idx < crateHp.length) {
            crateHp[idx] = 1;
          }
        }
      }

      const players = Array.isArray(raw.p)
        ? raw.p.slice(0, MAX_PLAYERS).map((p) => ({
            id: String(p.id || ''),
            slot: clamp(Number(p.s) || 1, 1, MAX_PLAYERS),
            name: sanitizeName(p.n),
            color: sanitizeColor(p.c),
            isBot: Boolean(p.b),
            x: clamp(Number(p.x) || 0, 0, CANVAS_W),
            y: clamp(Number(p.y) || 0, 0, CANVAS_H),
            dir: isValidDir(p.dir) ? p.dir : 'down',
            hp: clamp(Number(p.hp) || 0, 0, MAX_HP),
            alive: Boolean(p.a),
            inv: Math.max(0, Number(p.inv) || 0),
            sg: Math.max(0, Number(p.sg) || 0),
            mz: Math.max(0, Number(p.mz) || 0),
            walk: Math.max(0, Number(p.w) || 0),
            speedLv: clamp(Number(p.sl) || 0, 0, 4),
            kills: Math.max(0, Number(p.k) || 0)
          }))
        : [];

      const bombs = Array.isArray(raw.bm)
        ? raw.bm.map((b) => ({
            col: clamp(Number(b.c) || 0, 0, COLS - 1),
            row: clamp(Number(b.r) || 0, 0, ROWS - 1),
            fuse: clamp(Number(b.f) || 0, 0, BOMB_FUSE)
          }))
        : [];

      const explosions = Array.isArray(raw.ex)
        ? raw.ex.map((e) => ({
            cells: Array.isArray(e.cells) ? e.cells : [],
            t: clamp(Number(e.t) || 0, 0, EXPLOSION_DURATION)
          }))
        : [];

      const bullets = Array.isArray(raw.bu)
        ? raw.bu.map((bu) => ({
            x: clamp(Number(bu.x) || 0, -50, CANVAS_W + 50),
            y: clamp(Number(bu.y) || 0, -50, CANVAS_H + 50),
            vx: Number(bu.vx) || 0,
            vy: Number(bu.vy) || 0,
            color: typeof bu.c === 'string' ? bu.c : '#ffe259',
            sg: Boolean(bu.sg)
          }))
        : [];

      const powerups = Array.isArray(raw.pu)
        ? raw.pu.map((pu) => ({
            col: clamp(Number(pu.c) || 0, 0, COLS - 1),
            row: clamp(Number(pu.r) || 0, 0, ROWS - 1),
            type: POWERUP_TYPES.includes(pu.t) ? pu.t : 'speed'
          }))
        : [];

      const warnings = Array.isArray(raw.wt)
        ? raw.wt.map((w) => ({
            col: clamp(Number(w.c) || 0, 0, COLS - 1),
            row: clamp(Number(w.r) || 0, 0, ROWS - 1),
            t: Math.max(0, Number(w.t) || 0)
          }))
        : [];

      return {
        grid,
        crateHp,
        crateVariants: new Array(COLS * ROWS).fill(0),
        players,
        bombs,
        explosions,
        bullets,
        powerups,
        warnings,
        timeLeft: Math.max(0, Number(raw.t) || 0),
        suddenDeath: Boolean(raw.sd),
        sdBannerTimer: Math.max(0, Number(raw.sdb) || 0),
        over: Boolean(raw.over),
        winner: raw.win ? String(raw.win) : null
      };
    }

    /* ----------------------------------------------------------------------
       LOCAL PARTICLES, SCREEN SHAKE & SFX EVENTS
       ---------------------------------------------------------------------- */
    _processEvents(events) {
      for (const ev of events) {
        if (!ev || typeof ev.k !== 'string') continue;
        switch (ev.k) {
          case 'shoot':
            this.sound.play('shoot');
            this._spawnBurst(ev.x, ev.y, 4, ev.color || '#fff080', 110, 0.18, 3);
            break;
          case 'shotgun':
            this.sound.play('shotgun');
            this._spawnBurst(ev.x, ev.y, 8, '#ff9d2e', 160, 0.22, 4);
            this._triggerShake(0.08, 3);
            break;
          case 'bomb':
            this.sound.play('bomb');
            break;
          case 'explode':
            this.sound.play('explode');
            this._spawnBurst(ev.x, ev.y, 18, '#ff7722', 230, 0.42, 6);
            this._spawnBurst(ev.x, ev.y, 10, '#fff27a', 170, 0.3, 4);
            this._triggerShake(0.22, 8);
            break;
          case 'crateHit':
            this.sound.play('crateHit');
            this._spawnBurst(ev.x, ev.y, 5, '#c48141', 120, 0.24, 4);
            break;
          case 'crateBreak':
            this.sound.play('crateBreak');
            this._spawnBurst(ev.x, ev.y, 14, '#b8763b', 190, 0.45, 6);
            this._spawnBurst(ev.x, ev.y, 6, '#7a451c', 140, 0.38, 5);
            break;
          case 'spark':
            this._spawnBurst(ev.x, ev.y, 6, ev.color || '#ffffff', 130, 0.2, 3);
            break;
          case 'pickup':
            this.sound.play('pickup');
            this._spawnBurst(ev.x, ev.y, 12, '#ffe866', 150, 0.38, 4);
            break;
          case 'hurt':
            this.sound.play('hurt');
            this._spawnBurst(ev.x, ev.y, 14, ev.color || '#ff4444', 200, 0.36, 5);
            this._triggerShake(0.14, 5);
            break;
          case 'sdStart':
            this.sound.play('sdStart');
            this._triggerShake(0.35, 7);
            break;
          case 'sdSlam':
            this.sound.play('sdSlam');
            this._spawnBurst(ev.x, ev.y, 10, '#9aa6b8', 150, 0.35, 5);
            this._triggerShake(0.1, 4);
            break;
          case 'win':
            this.sound.play('win');
            break;
          default:
            break;
        }
      }
    }

    _spawnBurst(x, y, count, color, speed, life, size) {
      if (this.particles.length > 260) return;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = speed * (0.35 + Math.random() * 0.75);
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          life,
          maxLife: life,
          color,
          size: size * (0.65 + Math.random() * 0.65)
        });
      }
    }

    _triggerShake(duration, intensity) {
      this.shakeTimer = Math.max(this.shakeTimer, duration);
      this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    }

    _updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life -= dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.92;
        pt.vy *= 0.92;
        if (pt.life <= 0) {
          this.particles.splice(i, 1);
        }
      }

      if (this.shakeTimer > 0) {
        this.shakeTimer = Math.max(0, this.shakeTimer - dt);
        if (this.shakeTimer === 0) this.shakeIntensity = 0;
      }
    }

    /* ----------------------------------------------------------------------
       HUD & GAME OVER MODAL
       ---------------------------------------------------------------------- */
    _updateHUD(force = false) {
      const st = this.state;
      if (!st) return;

      // Timer & Alive count
      const totalSec = Math.ceil(st.timeLeft);
      const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
      const secs = String(totalSec % 60).padStart(2, '0');
      this.dom.hudTimer.textContent = `${mins}:${secs}`;
      this.dom.hudTimer.classList.toggle('sudden-death', st.suddenDeath);

      const aliveCount = st.players.filter((p) => p.alive).length;
      this.dom.hudAlive.textContent = `${aliveCount}/${st.players.length} ALIVE`;

      // Sudden Death Banner
      this.dom.sdBanner.classList.toggle('hidden', !(st.suddenDeath && st.sdBannerTimer > 0));

      // Spectating Indicator
      const me = this._getLocalPlayerFromState();
      this.dom.spectateBanner.classList.toggle('hidden', !me || me.alive || st.over);

      // Rebuild player badges only when HP/alive/players change
      const hudKey = st.players.map((p) => `${p.id}:${p.hp}:${p.alive ? 1 : 0}`).join('|');
      if (!force && hudKey === this.lastHudKey) return;
      this.lastHudKey = hudKey;

      const hudBar = document.getElementById('hud-bar');
      if (hudBar) {
        hudBar.classList.toggle('compact-hud', st.players.length >= 5);
      }

      this.dom.hudLeft.textContent = '';
      this.dom.hudRight.textContent = '';

      const half = Math.ceil(st.players.length / 2);
      st.players.forEach((p, idx) => {
        const card = document.createElement('div');
        card.className = 'hud-player' +
          (p.id === this.localId ? ' is-self' : '') +
          (!p.alive ? ' is-dead' : '');

        const img = document.createElement('img');
        img.className = 'hud-avatar';
        img.src = this.sprites.portraits[p.color];
        img.alt = p.color;

        const meta = document.createElement('div');
        meta.className = 'hud-meta';

        const nameEl = document.createElement('div');
        nameEl.className = 'hud-name';
        nameEl.style.color = COLORS[p.color].light;
        nameEl.textContent = `P${p.slot}: ${p.name}`;

        const hearts = document.createElement('div');
        hearts.className = 'hud-hearts';
        const displayMax = Math.max(START_HP, p.hp);
        for (let h = 0; h < displayMax; h++) {
          hearts.appendChild(createHeartSvg(h < p.hp));
        }

        meta.appendChild(nameEl);
        meta.appendChild(hearts);
        card.appendChild(img);
        card.appendChild(meta);

        if (idx < half) {
          this.dom.hudLeft.appendChild(card);
        } else {
          this.dom.hudRight.appendChild(card);
        }
      });
    }

    _showGameOverModal() {
      const st = this.state;
      if (!st || this.gameOverShown) return;
      this.gameOverShown = true;

      const winner = st.winner ? st.players.find((p) => p.id === st.winner) : null;

      // Draw winner avatar on modal canvas
      const wCtx = this.dom.winnerAvatarCanvas.getContext('2d');
      wCtx.clearRect(0, 0, 96, 96);
      if (winner) {
        wCtx.save();
        wCtx.translate(48, 58);
        wCtx.scale(2.1, 2.1);
        this.sprites.drawCharacterHead(wCtx, winner.color, 'down');
        wCtx.restore();
        this.dom.winnerTitle.textContent = `P${winner.slot} ${winner.name} WINNER!`;
        this.dom.winnerSubtitle.textContent = 'CHAMPION OF THE ARENA';
      } else {
        this.dom.winnerTitle.textContent = 'DRAW GAME!';
        this.dom.winnerSubtitle.textContent = 'NO SURVIVORS REMAINING';
      }

      // Scoreboard rows
      this.dom.gameoverScoreboard.textContent = '';
      const ranked = st.players.slice().sort((a, b) => {
        if (a.id === st.winner) return -1;
        if (b.id === st.winner) return 1;
        return (Number(b.alive) - Number(a.alive)) || (b.kills - a.kills);
      });

      for (const p of ranked) {
        const row = document.createElement('div');
        row.className = 'score-row' + (p.id === st.winner ? ' is-winner' : '');

        const left = document.createElement('div');
        left.className = 'score-left';

        const dot = document.createElement('span');
        dot.className = 'score-dot';
        dot.style.background = COLORS[p.color].main;

        const name = document.createElement('span');
        name.textContent = `P${p.slot}: ${p.name}`;

        left.appendChild(dot);
        left.appendChild(name);

        const stats = document.createElement('span');
        stats.className = 'score-stats';
        stats.textContent = `KO: ${p.kills}  |  HP: ${p.hp}`;

        row.appendChild(left);
        row.appendChild(stats);
        this.dom.gameoverScoreboard.appendChild(row);
      }

      this.dom.btnReturnLobby.textContent = this.role === 'host'
        ? 'RETURN TO LOBBY'
        : 'LEAVE TO LOBBY';

      this.dom.gameoverOverlay.classList.remove('hidden');
    }

    /* ----------------------------------------------------------------------
       CANVAS 2D RENDERING
       ---------------------------------------------------------------------- */
    _renderGame(dt) {
      const st = this.state;
      if (!st) return;

      const g = this.ctx;
      g.save();
      g.clearRect(0, 0, CANVAS_W, CANVAS_H);

      // Apply micro screen shake
      if (this.shakeTimer > 0 && this.shakeIntensity > 0) {
        const sx = (Math.random() * 2 - 1) * this.shakeIntensity;
        const sy = (Math.random() * 2 - 1) * this.shakeIntensity;
        g.translate(sx, sy);
      }

      // 1. Arena Floor & Static Walls (1 single blit for 60 FPS on mobile!)
      g.drawImage(this.sprites.staticBg, 0, 0);

      // Draw ONLY dynamic tiles (crates & shrinking Sudden Death blocks)
      for (let r = 1; r < ROWS - 1; r++) {
        for (let c = 1; c < COLS - 1; c++) {
          const idx = tileIndex(c, r);
          const tile = st.grid[idx];
          if (tile === TILE_EMPTY || tile === TILE_STONE) continue;

          const x = c * TILE;
          const y = r * TILE;
          if (tile === TILE_SHRINK) {
            g.drawImage(this.sprites.tiles.shrink, x, y);
          } else if (tile === TILE_CRATE) {
            const isBarrel = st.crateVariants && st.crateVariants[idx] === 1;
            const damaged = st.crateHp[idx] === 1;
            const sprite = isBarrel
              ? (damaged ? this.sprites.tiles.barrelDamaged : this.sprites.tiles.barrel)
              : (damaged ? this.sprites.tiles.crateDamaged : this.sprites.tiles.crate);
            g.drawImage(sprite, x, y);
          }
        }
      }

      // 2. Sudden Death Warning Tiles
      for (const w of st.warnings) {
        this.sprites.drawWarningTile(g, w, this.elapsedSec);
      }

      // 3. Power-Ups
      for (const pu of st.powerups) {
        this.sprites.drawPowerUp(g, pu, this.elapsedSec);
      }

      // 4. Bombs
      for (const b of st.bombs) {
        this.sprites.drawBomb(g, b, this.elapsedSec);
      }

      // 5. Explosions
      for (const ex of st.explosions) {
        this.sprites.drawExplosion(g, ex, this.elapsedSec);
      }

      // 6. Players (sorted by Y for clean depth overlap; instant local prediction + smooth remote lerp on Client)
      const renderPlayers = st.players.map((p) => {
        if (this.role === 'client') {
          if (p.id === this.localId && p.alive && this.clientLocalPred) {
            return Object.assign({}, p, {
              x: this.clientLocalPred.x,
              y: this.clientLocalPred.y,
              dir: this.clientLocalPred.dir,
              walk: this.clientLocalPred.walk
            });
          }
          let rp = this.clientRenderPlayers.get(p.id);
          if (!rp) {
            rp = { x: p.x, y: p.y };
            this.clientRenderPlayers.set(p.id, rp);
          } else {
            const dist = Math.hypot(p.x - rp.x, p.y - rp.y);
            if (dist > 140) {
              rp.x = p.x;
              rp.y = p.y;
            } else {
              const lerpFactor = Math.min(1, dt * 20);
              rp.x += (p.x - rp.x) * lerpFactor;
              rp.y += (p.y - rp.y) * lerpFactor;
            }
          }
          return Object.assign({}, p, { x: rp.x, y: rp.y });
        }
        return p;
      });

      renderPlayers.sort((a, b) => a.y - b.y);
      for (const p of renderPlayers) {
        this.sprites.drawPlayer(g, p, p.id === this.localId, this.elapsedSec);
      }

      // 7. Bullets
      for (const bu of st.bullets) {
        this.sprites.drawBullet(g, bu);
      }

      // 8. Particles
      for (const pt of this.particles) {
        const alpha = clamp(pt.life / pt.maxLife, 0, 1);
        g.globalAlpha = alpha;
        g.fillStyle = pt.color;
        g.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      }
      g.globalAlpha = 1;

      g.restore();
    }

    /* ----------------------------------------------------------------------
       MAIN GAME LOOP (60 FPS)
       ---------------------------------------------------------------------- */
    _startLoop() {
      const tick = (now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
        this.lastFrameTime = now;
        this.elapsedSec += dt;

        if (this.inGame && this.state) {
          if (this.role === 'host') {
            this._stepHostSimulation(dt);

            // Attach monotonic eid to new events and keep for 2 snapshots so UDP loss never drops SFX/FX
            if (this.state.pendingEvents && this.state.pendingEvents.length > 0) {
              for (const ev of this.state.pendingEvents) {
                ev.eid = this.eventSeq++;
                this.recentEvents.push({ ev, ttl: 2 });
              }
              this.state.pendingEvents = [];
            }

            const sendOverNow = this.state.over && !this.finalStateSent;
            if (sendOverNow || (!this.state.over && (this.recentEvents.length > 0 || now - this.lastSyncSent >= 40))) {
              this.lastSyncSent = now;
              const eventsToSend = this.recentEvents.map((e) => e.ev);
              this.recentEvents = this.recentEvents
                .map((e) => ({ ev: e.ev, ttl: e.ttl - 1 }))
                .filter((e) => e.ttl > 0);

              if (sendOverNow) {
                this.finalStateSent = true;
                const finalPayload = {
                  type: 'state',
                  state: this._serializeState(this.state),
                  events: eventsToSend
                };
                for (const entry of this.clientConns.values()) {
                  if (entry.conn && entry.conn.open) {
                    this._sendReliable(entry.conn, finalPayload);
                  }
                }
              } else {
                this._broadcast({
                  type: 'state',
                  state: this._serializeState(this.state),
                  events: eventsToSend
                });
              }
            }
          } else if (this.role === 'client') {
            // Sample local input once per frame for instant Client-Side Movement Prediction (0ms lag!)
            const inp = this._sampleLocalInput();
            const authMe = this._getLocalPlayerFromState();
            if (authMe && authMe.alive && !this.state.over) {
              if (!this.clientLocalPred) {
                this.clientLocalPred = { x: authMe.x, y: authMe.y, dir: authMe.dir, walk: authMe.walk };
              }
              const predProxy = {
                id: authMe.id,
                x: this.clientLocalPred.x,
                y: this.clientLocalPred.y,
                dir: this.clientLocalPred.dir,
                walk: this.clientLocalPred.walk,
                speedLv: authMe.speedLv || 0
              };
              if (inp.aimDir && isValidDir(inp.aimDir)) predProxy.dir = inp.aimDir;
              this._movePlayer(predProxy, inp.mx, inp.my, dt);
              this.clientLocalPred.x = predProxy.x;
              this.clientLocalPred.y = predProxy.y;
              this.clientLocalPred.dir = predProxy.dir;
              this.clientLocalPred.walk = predProxy.walk;
            }

            // Send client inputs to Host at ~30 Hz (or immediately on shoot/bomb press)
            const hasUrgent = inp.shootTap || inp.bomb;
            if (hasUrgent || now - this.lastInputSent >= 33) {
              this.lastInputSent = now;
              if (this.hostConn && this.hostConn.open) {
                try {
                  this.hostConn.send({
                    type: 'input',
                    mx: Math.round(inp.mx * 100) / 100,
                    my: Math.round(inp.my * 100) / 100,
                    shootHeld: inp.shootHeld,
                    shootTap: inp.shootTap,
                    bomb: inp.bomb,
                    aimDir: inp.aimDir
                  });
                } catch (_) {}
              }
            }
          }

          this._updateParticles(dt);
          this._renderGame(dt);
          this._updateHUD(false);
        }

        window.requestAnimationFrame(tick);
      };

      window.requestAnimationFrame(tick);
    }
  }

  // Boot safely after DOM ready
  window.addEventListener('DOMContentLoaded', () => {
    new BomberShootApp();
  });
})();

import * as THREE from 'three';
import { KM_PER_UNIT } from '../utils/scale.js';
import { FpsMeter } from './fpsMeter.js';

/**
 * HUD — Celestial Survey / Field Almanac overlay.
 *
 * Styles live in src/style.css (all classes prefixed `hud-`).
 * Per-frame positioned markers only ever get their `transform` written from JS;
 * none of them has a CSS transition on transform.
 */

// ---------------------------------------------------------------------------
// Formatting & Constants
// ---------------------------------------------------------------------------

const STORAGE_UI_SCALE = 'solar.uiScale';
const STORAGE_SAFE_ZONE = 'solar.safeZone';
const STORAGE_COLOR_MODE = 'solar.colorMode';
const STORAGE_REDUCE_MOTION = 'solar.reduceMotion';

const ASSIST_ALTITUDE = 3; // 300 m (matches game.js)
const ASSIST_SPEED = 5;    // 500 m/s (matches game.js)

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function fmtDistance(units) {
  if (units == null || !Number.isFinite(units)) return '—';
  const d = units * KM_PER_UNIT;
  const a = Math.abs(d);
  if (a < 1) return `${nf0.format(d * 1000)} m`;
  if (a >= 1e9) return `${(d / 1e9).toFixed(2)}B km`;
  if (a >= 1e6) return `${(d / 1e6).toFixed(2)}M km`;
  if (a < 10) return `${nf1.format(d)} km`;
  if (a < 1000) return `${nf0.format(d)} km`;
  const step = a >= 100000 ? 1000 : a >= 10000 ? 100 : 10;
  return `${nf0.format(Math.round(d / step) * step)} km`;
}

function fmtSpeedNumber(units) {
  if (units == null || !Number.isFinite(units)) return '0';
  const s = units * KM_PER_UNIT;
  const a = Math.abs(s);
  if (a < 10) return nf1.format(s);
  return nf0.format(s);
}

function fmtSpeed(s) {
  return `${fmtSpeedNumber(s)} km/s`;
}

function fmtEta(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0 || sec > 3600) return null;
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}m ${r}s` : `${m}m`;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function hexCss(hex) {
  if (typeof hex !== 'number' || !Number.isFinite(hex)) return '#d9b66c';
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;
}

function spectralClass(type) {
  switch (type) {
    case 'Blue Giant': return 'B';
    case 'White Star': return 'A';
    case 'Yellow Dwarf': return 'G';
    case 'Orange Subgiant': return 'K';
    case 'Red Dwarf': return 'M';
    default: return '★';
  }
}

function estimateGravityG(radius) {
  // Matches OnFootController.gravity: SURFACE_GRAVITY = 0.098 u/s² = 9.8 m/s² = 1.0 g
  const r = Number(radius) || 1000;
  return clamp(r / 1000, 0.25, 1.6);
}

function generateRandomSeed() {
  const prefixes = [
    'ALPHA', 'CENTAURI', 'VEGA', 'ORION', 'KEPLER', 'CYGNUS',
    'SOLIS', 'DRACO', 'PEGASUS', 'ANDROMEDA', 'GLIESE', 'SIRIUS',
  ];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const num = Math.floor(Math.random() * 900) + 100;
  return `${prefix}-${num}`;
}

function readStorage(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v != null ? v : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    /* ignore */
  }
}

function prefersReducedMotion() {
  try {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Minimal Monoline SVG Glyphs (no emoji, colorblind-safe shapes)
// ---------------------------------------------------------------------------

const SVG_RETICLE = `
<svg viewBox="-14 -14 28 28" fill="none" stroke="#f2eee6" stroke-width="1.2" stroke-linecap="round">
  <circle r="1.2" fill="#f2eee6" stroke="none"/>
  <path d="M-12 0H-6M6 0H12M0 -10V-6M0 6V10"/>
</svg>`;

const SVG_FPM = `
<svg viewBox="-13 -13 26 26" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round">
  <circle r="4.8"/>
  <path d="M-5 0H-11M5 0H11M0 -5V-9.5"/>
</svg>`;

const SVG_ARROW = `
<svg viewBox="-11 -11 22 22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
  <path d="M-3 -6.5L4.5 0L-3 6.5"/>
</svg>`;

const SVG_GEAR = `
<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round">
  <circle cx="10" cy="10" r="2.7"/>
  <path d="M10 2.6v2.1M10 15.3v2.1M2.6 10h2.1M15.3 10h2.1M4.8 4.8l1.5 1.5M13.7 13.7l1.5 1.5M4.8 15.2l1.5-1.5M13.7 6.3l1.5-1.5"/>
</svg>`;

const SVG_CAMERA = `
<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round">
  <path d="M3 6.8h2.8l1.3-2h5.8l1.3 2H17v8.7H3z"/>
  <circle cx="10" cy="11.1" r="2.8"/>
</svg>`;

const SVG_ATLAS = `
<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3">
  <circle cx="10" cy="10" r="2"/>
  <ellipse cx="10" cy="10" rx="7.6" ry="3.2" transform="rotate(-18 10 10)"/>
  <circle cx="15.8" cy="7.5" r="1.15" fill="currentColor" stroke="none"/>
</svg>`;

const SVG_WARN = `
<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
  <path d="M8 2L14.2 13H1.8Z"/>
  <path d="M8 6.5v3.2" stroke-linecap="round"/>
  <circle cx="8" cy="11.5" r="0.6" fill="currentColor" stroke="none"/>
</svg>`;

function bodyGlyphSvg(kind, hasRings) {
  if (kind === 'star') {
    return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="8" cy="8" r="2.8" fill="currentColor" stroke="none"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4" stroke-linecap="round"/></svg>`;
  }
  if (kind === 'moon') {
    return `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="8" cy="8" r="3.4"/></svg>`;
  }
  if (hasRings) {
    return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="8" cy="8" r="3.2"/><ellipse cx="8" cy="8" rx="6.6" ry="2.2" transform="rotate(-18 8 8)"/></svg>`;
  }
  return `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><circle cx="8" cy="8" r="4.2"/><path d="M4.3 6.8c2 1 5.4 1 7.4 0" stroke-opacity="0.55"/></svg>`;
}

const HELP_GROUPS = [
  {
    title: 'Flight',
    rows: [
      [['Mouse'], 'Pitch and yaw — click view to capture, Esc to release'],
      [['A', 'D'], 'Yaw left / right'],
      [['Q', 'E'], 'Roll left / right'],
      [['W', 'S'], 'Throttle up / down (persistent)'],
      [['X'], 'Cut throttle to zero'],
      [['Space'], 'Afterburner boost'],
      [['Shift'], 'Brake'],
      [['C'], 'Toggle cruise drive (slows near bodies)'],
    ],
  },
  {
    title: 'Surface',
    rows: [
      [['G'], 'Land (within 300 m, under 500 m/s)'],
      [['W'], 'Take off when landed'],
      [['F'], 'Step out / board ship'],
      [['W', 'A', 'S', 'D'], 'Walk on surface'],
      [['Shift'], 'Run'],
      [['Space'], 'Jump / swim up'],
      [['N'], 'Ship headlight / lantern'],
    ],
  },
  {
    title: 'Atlas & Tools',
    rows: [
      [['L'], 'Open Celestial Atlas & live orrery'],
      [['T', 'Shift+T'], 'Next / previous target'],
      [['R'], 'Target body nearest reticle'],
      [['H'], 'Jump to a random star system'],
      [['P'], 'Photo Mode (free cam & PNG)'],
      [['O'], 'Settings, Scale & Accessibility'],
      [['U'], 'Mute / unmute audio'],
      [['F3'], 'FPS & frame-time graph'],
      [['F1', '?'], 'Open / close this manual'],
    ],
  },
];

function helpHtml() {
  return HELP_GROUPS.map((g, i) => `
    <div class="hud-help__group">
      <div class="hud-help__group-title"><span class="hud-help__no num">0${i + 1}</span>${g.title}</div>
      ${g.rows.map(([keys, desc]) => `
        <div class="hud-help__row">
          <div class="hud-help__keys">${keys.map((k) => `<kbd>${k}</kbd>`).join('<span>/</span>')}</div>
          <div>${desc}</div>
        </div>`).join('')}
    </div>`).join('');
}

const TEMPLATE = `
  <div class="hud-scrim hud-scrim--tl"></div>
  <div class="hud-scrim hud-scrim--tr"></div>
  <div class="hud-scrim hud-scrim--bl"></div>
  <div class="hud-scrim hud-scrim--br"></div>
  <div class="hud-impact" data-ref="impact"></div>

  <div class="hud-reticle">${SVG_RETICLE}</div>

  <div class="hud-mk hud-fpm" data-ref="fpm">${SVG_FPM}</div>
  <div class="hud-mk hud-tgt" data-ref="tgtBox">
    <span class="hud-tgt__c hud-tgt__c--tl"></span>
    <span class="hud-tgt__c hud-tgt__c--tr"></span>
    <span class="hud-tgt__c hud-tgt__c--bl"></span>
    <span class="hud-tgt__c hud-tgt__c--br"></span>
    <span class="hud-tgt__ring"></span>
    <span class="hud-tgt__dot"></span>
  </div>
  <div class="hud-mk hud-tgt-label" data-ref="tgtLabel">
    <div class="hud-tgt-label__name" data-ref="tgtLabelName"></div>
    <div class="hud-tgt-label__meta num" data-ref="tgtLabelMeta"></div>
  </div>
  <div class="hud-mk hud-off__arrow" data-ref="offArrow">${SVG_ARROW}</div>
  <div class="hud-mk hud-off__label num" data-ref="offLabel"><b data-ref="offLabelName"></b> <span data-ref="offLabelDist"></span></div>

  <div class="hud-mk hud-ship-mk" data-ref="shipMarker">
    <span class="hud-ship-mk__diamond" aria-hidden="true"></span>
    <span class="num" data-ref="shipMarkerDist">Ship</span>
  </div>
  <div class="hud-mk hud-ship-arrow" data-ref="shipArrow">${SVG_ARROW}</div>

  <header class="hud-sys">
    <div class="hud-sys__name" data-ref="sysName">—</div>
  </header>

  <nav class="hud-nav hud-interactive" data-ref="nav" aria-label="Instruments">
    <button class="hud-nav__item hud-btn--atlas" data-ref="btnAtlas" type="button" title="Celestial Atlas &amp; Orrery (L)"><span>Atlas</span></button>
    <button class="hud-nav__item hud-btn--jump" data-ref="btnJump" type="button" title="Jump to a random system (H)"><span>Jump</span></button>
    <span class="hud-nav__sep" aria-hidden="true"></span>
    <button class="hud-btn hud-btn--icon" data-ref="btnPhoto" type="button" title="Photo Mode (P)" aria-label="Photo Mode">${SVG_CAMERA}</button>
    <button class="hud-btn hud-btn--icon" data-ref="btnSettings" title="Settings (O)" aria-label="Settings">${SVG_GEAR}</button>
    <button class="hud-btn hud-btn--icon hud-btn--glyph" data-ref="btnHelp" type="button" title="Flight Manual (F1)" aria-label="Controls">?</button>
  </nav>

  <div class="hud-toasts" data-ref="toasts" role="status" aria-live="polite"></div>

  <div class="hud-hyper" data-ref="hyper">
    <div class="label hud-hyper__kicker">Transit</div>
    <div class="hud-hyper__title" data-ref="hyperTitle"></div>
    <div class="hud-hyper__sub num" data-ref="hyperSub"></div>
    <div class="hud-bar hud-bar--hyper"><div class="hud-bar__fill" data-ref="hyperFill"></div></div>
  </div>

  <section class="hud-flight" aria-label="Flight instruments">
    <div class="hud-flight__status">
      <div class="hud-speed">
        <span class="hud-speed__val num" data-ref="speedVal">0</span>
        <span class="hud-speed__unit">km/s</span>
      </div>
      <span class="hud-mode is-hidden" data-ref="mode">
        <i class="hud-mode__shape" aria-hidden="true"></i>
        <span data-ref="modeText">Normal</span>
        <span class="hud-mini-bar is-hidden" data-ref="spoolBar"><i data-ref="spoolFill"></i></span>
      </span>
    </div>
    <div class="hud-throttle">
      <div class="hud-bar">
        <div class="hud-bar__fill" data-ref="throttleFill"></div>
        <div class="hud-bar__tick" data-ref="speedTick"></div>
      </div>
    </div>
    <div class="hud-flight__extras">
      <span class="hud-boost is-hidden" data-ref="boost">
        <span class="label">Boost</span>
        <span class="hud-mini-bar hud-mini-bar--seg"><i data-ref="boostFill"></i></span>
        <span class="num" data-ref="boostText">Ready</span>
      </span>
      <span class="hud-cap is-hidden" data-ref="capWrap">
        <span class="label">Cap</span>
        <span class="num" data-ref="maxSpeed">—</span>
      </span>
      <span class="hud-thr is-hidden" data-ref="thrWrap">
        <span class="label">Thr</span>
        <span class="num" data-ref="throttleVal">0%</span>
      </span>
    </div>
  </section>

  <section class="hud-foot-readout" aria-label="Surface telemetry">
    <div class="hud-foot__line">
      <span class="hud-foot__stance" data-ref="footStance">
        <span data-ref="footStanceText"></span>
      </span>
      <span class="hud-foot__meta num" data-ref="footShipDist"></span>
    </div>
    <div class="hud-foot__sub num">
      <span data-ref="footWorld"></span>
      <span data-ref="footGravity"></span>
      <span data-ref="footPhase"></span>
      <span class="is-hidden" data-ref="footSpeedWrap"><span data-ref="footSpeedVal">0.0</span> m/s</span>
    </div>
  </section>

  <div class="hud-center-band">
    <div class="hud-prox" data-ref="prox">
      <div class="hud-prox__main">
        <span class="label">AGL</span>
        <span class="hud-prox__val num" data-ref="proxVal"></span>
        <span class="hud-prox__phase is-hidden" data-ref="proxPhase"></span>
        <span class="hud-prox__body is-hidden" data-ref="proxBody"></span>
      </div>
      <div class="hud-prox__checks" data-ref="proxChecks">
        <span class="hud-check" data-ref="chkAlt"><span class="hud-check__mark" data-ref="chkAltMark">·</span>Alt ≤ 300 m</span>
        <span class="hud-check" data-ref="chkSpd"><span class="hud-check__mark" data-ref="chkSpdMark">·</span>Spd ≤ 500 m/s</span>
      </div>
    </div>
    <div class="hud-prompt" data-ref="prompt"></div>
  </div>

  <section class="hud-target" data-ref="targetPanel" aria-label="Active target">
    <div class="hud-target__compact" data-ref="tgtBody">
      <div class="hud-target__name" data-ref="tgtName"></div>
      <div class="hud-target__subline num">
        <span data-ref="tgtDist"></span>
        <span class="is-hidden" data-ref="tgtEtaRow">· ETA <span data-ref="tgtEta"></span></span>
        <span class="hud-target__nav">
          <button class="hud-btn hud-btn--icon hud-btn--sm" data-ref="btnPrev" type="button" title="Previous target (Shift+T)" aria-label="Previous target">‹</button>
          <button class="hud-btn hud-btn--icon hud-btn--sm" data-ref="btnNext" type="button" title="Next target (T)" aria-label="Next target">›</button>
        </span>
      </div>
    </div>
    <div class="hud-target__empty" data-ref="tgtEmpty">No target · <kbd>T</kbd></div>
  </section>

  <aside class="hud-list hud-card hud-interactive" data-ref="list" aria-label="Celestial Atlas">
    <div class="hud-list__head">
      <div>
        <div class="hud-list__kicker">
          <span class="hud-star-pip" data-ref="sysStarPip" aria-hidden="true"></span>
          <span data-ref="sysClass">System</span>
        </div>
        <div class="hud-list__title" data-ref="atlasTitle">Atlas</div>
        <div class="hud-list__sub">
          <span data-ref="sysMeta"></span>
          <button class="hud-sys__seed num" data-ref="sysSeed" type="button" title="Copy system seed"></button>
        </div>
      </div>
      <button class="hud-btn hud-btn--icon hud-btn--sm" data-ref="btnListClose" type="button" title="Close Atlas (Esc)" aria-label="Close Atlas">×</button>
    </div>
    <div class="hud-orrery">
      <canvas class="hud-orrery__canvas" width="348" height="164"></canvas>
      <div class="hud-orrery__legend">
        <span data-ref="listCount"></span>
        <span data-ref="orreryScale">Orrery · Ecliptic</span>
      </div>
    </div>
    <div class="hud-atlas-detail" data-ref="atlasDetail">
      <div class="hud-atlas-detail__head">
        <span class="hud-atlas-detail__name" data-ref="atlasDetailName">—</span>
        <span class="hud-atlas-detail__idx num" data-ref="tgtIndex"></span>
      </div>
      <div class="hud-atlas-detail__type" data-ref="tgtType"></div>
      <div class="hud-atlas-detail__metrics num">
        <span data-ref="atlasDetailDist">—</span>
        <span class="ephem-dot" aria-hidden="true">·</span>
        <span data-ref="tgtClosingLabel">Relative</span>
        <span data-ref="tgtClosing">—</span>
      </div>
      <div class="hud-target__ephem num" data-ref="tgtEphem"></div>
    </div>
    <div class="hud-list__body" data-ref="listBody" role="listbox" aria-label="System bodies"></div>
    <div class="hud-list__foot">
      <button class="hud-btn hud-btn--quiet is-hidden" data-ref="btnList" type="button">Atlas</button>
      <span>Click orbit or use <kbd>↑</kbd><kbd>↓</kbd></span>
      <kbd>Esc</kbd>
    </div>
  </aside>

  <div class="hud-settings hud-interactive" data-ref="settingsModal" style="display:none">
    <div class="hud-settings__card hud-card" role="dialog" aria-modal="true" aria-label="Settings">
      <div class="hud-settings__head">
        <span class="hud-settings__title">Settings</span>
        <button class="hud-btn" data-ref="btnSettingsClose" type="button">Close <kbd>Esc</kbd></button>
      </div>
      <div class="hud-settings__body">
        <div class="hud-settings__section">
          <div class="hud-settings__label">Audio</div>
          <div class="hud-settings__row">
            <span>Sound &amp; ambience <kbd>U</kbd></span>
            <button class="hud-btn" data-ref="btnAudioToggle" type="button">
              <span class="hud-status-glyph" data-ref="settingsAudioIcon" aria-hidden="true"></span>
              <span data-ref="settingsAudioLabel">Mute Audio</span>
            </button>
          </div>
        </div>

        <div class="hud-settings__section">
          <div class="hud-settings__label">Graphics</div>
          <div class="hud-seg">
            <button class="hud-btn hud-settings__qbtn" data-ref="btnQualityLow" type="button">Low</button>
            <button class="hud-btn hud-settings__qbtn is-active" data-ref="btnQualityMed" type="button">Medium</button>
            <button class="hud-btn hud-settings__qbtn" data-ref="btnQualityHigh" type="button">High</button>
          </div>
          <div class="hud-settings__desc" data-ref="qualityDesc">Balanced visual fidelity and frame rate (1.5x resolution, 10 atmo steps, 600 dust particles).</div>
          <div class="hud-settings__row">
            <span>FPS counter <kbd>F3</kbd></span>
            <button class="hud-btn" data-ref="btnFpsToggle" type="button">Off</button>
          </div>
        </div>

        <div class="hud-settings__section">
          <div class="hud-settings__label">Display &amp; Accessibility</div>
          <div class="hud-settings__row">
            <span>UI scale</span>
            <div class="hud-seg hud-seg--4">
              <button class="hud-btn" data-ref="btnScale85" type="button">85%</button>
              <button class="hud-btn is-active" data-ref="btnScale100" type="button">100%</button>
              <button class="hud-btn" data-ref="btnScale115" type="button">115%</button>
              <button class="hud-btn" data-ref="btnScale130" type="button">130%</button>
            </div>
          </div>
          <div class="hud-settings__row">
            <span>Safe margin</span>
            <div class="hud-seg">
              <button class="hud-btn" data-ref="btnSafe0" type="button">0%</button>
              <button class="hud-btn is-active" data-ref="btnSafe3" type="button">3.5%</button>
              <button class="hud-btn" data-ref="btnSafe5" type="button">5%</button>
            </div>
          </div>
          <div class="hud-settings__row">
            <span>Color palette</span>
            <div class="hud-seg hud-seg--2">
              <button class="hud-btn is-active" data-ref="btnPalStd" type="button">Standard</button>
              <button class="hud-btn" data-ref="btnPalCb" type="button">Colorblind</button>
            </div>
          </div>
          <div class="hud-settings__row">
            <span>Reduce motion</span>
            <button class="hud-btn" data-ref="btnMotionToggle" type="button">Off</button>
          </div>
        </div>

        <div class="hud-settings__section">
          <div class="hud-settings__label">Hyperspace Seed</div>
          <div class="hud-settings__row hud-settings__row--stack">
            <span class="hud-settings__hint">Every seed charts a unique star system. Enter one to revisit it.</span>
            <div class="hud-settings__seed">
              <input class="hud-input" data-ref="seedInput" type="text" placeholder="ORION-482" spellcheck="false" autocomplete="off" maxlength="40" aria-label="System seed" />
              <button class="hud-btn hud-btn--primary" data-ref="btnSeededJump" type="button" title="Jump to specified seed">Jump</button>
            </div>
          </div>
        </div>
      </div>
      <div class="hud-settings__foot">
        <button class="hud-btn hud-btn--primary" data-ref="btnSettingsDone" type="button">Done</button>
      </div>
    </div>
  </div>

  <div class="hud-hint" data-ref="hint">Click view to fly</div>

  <div class="hud-help" data-ref="help">
    <div class="hud-help__card hud-card" role="dialog" aria-modal="true" aria-label="Flight Manual">
      <div class="hud-help__head">
        <div>
          <div class="label">Galactic Cruise · Almanac Reference</div>
          <div class="hud-help__title">Flight manual</div>
        </div>
        <button class="hud-btn" data-ref="btnHelpClose" type="button">Close <kbd>Esc</kbd></button>
      </div>
      <div class="hud-help__grid">${helpHtml()}</div>
      <div class="hud-help__foot">
        <span>Open anytime with <kbd>F1</kbd> or <kbd>?</kbd>. Click the viewport after closing to take the controls.</span>
        <span class="num" data-ref="helpSystemMeta"></span>
      </div>
    </div>
  </div>
`;

// Marker geometry
const MIN_TARGET_R = 14;
const BRACKET_THRESHOLD = 10;
const BRACKET_PAD = 6;
const EDGE_INSET_X = 64;
const EDGE_INSET_Y = 72;

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

export class HUD {
  constructor(container, callbacks = {}) {
    this.container = container || document.body;
    this.callbacks = callbacks || {};

    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = TEMPLATE;
    this.container.appendChild(this.root);

    this.el = {};
    this.root.querySelectorAll('[data-ref]').forEach((n) => {
      this.el[n.dataset.ref] = n;
    });
    this.orreryCanvas = this.root.querySelector('.hud-orrery__canvas') || null;
    this.orreryCtx = this.orreryCanvas?.getContext?.('2d') || null;

    // State
    this._cache = new Map();
    this._helpOpen = false;
    this._listOpen = false;
    this._settingsOpen = false;
    this._mode = 'flight';
    this._targetList = [];
    this._listItems = new Map();
    this._listDistEls = new Map();
    this._selectedId = undefined;
    this._impactLevel = 0;
    this._impactTime = 0;
    this._toastTimers = new Set();
    this._lastToastText = '';
    this._lastToastTime = 0;
    this._bodyMeta = new Map();
    this._currentSeed = '';
    this._orreryHits = [];
    this._lastOrreryDraw = 0;
    this._lastListDistUpdate = 0;

    // Accessibility / display preferences
    this._uiScale = parseFloat(readStorage(STORAGE_UI_SCALE, '1')) || 1;
    this._safeZone = parseFloat(readStorage(STORAGE_SAFE_ZONE, '3.5'));
    if (!Number.isFinite(this._safeZone)) this._safeZone = 3.5;
    this._colorMode = readStorage(STORAGE_COLOR_MODE, 'std') === 'cb' ? 'cb' : 'std';
    const savedMotion = readStorage(STORAGE_REDUCE_MOTION, null);
    this._reduceMotion = savedMotion != null ? savedMotion === '1' : prefersReducedMotion();

    // Scratch
    this._v = new THREE.Vector3();
    this._cam = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._ndc = new THREE.Vector3();

    this.fpsMeter = new FpsMeter(this.root);
    this._syncFpsButton();
    this._applyDisplayPrefs();
    this._bindEvents();
  }

  // -------------------------------------------------------------------------
  // Preferences & Accessibility
  // -------------------------------------------------------------------------

  _applyDisplayPrefs() {
    const scale = clamp(this._uiScale, 0.8, 1.35);
    const safe = clamp(this._safeZone, 0, 8);
    const rootStyle = this.root.style;
    if (rootStyle?.setProperty) {
      rootStyle.setProperty('--ui-scale', String(scale));
      rootStyle.setProperty('--safe-x', `${safe}vw`);
      rootStyle.setProperty('--safe-y', `${safe}vh`);
    }
    const docStyle = typeof document !== 'undefined' ? document.documentElement?.style : null;
    if (docStyle?.setProperty) {
      docStyle.setProperty('--ui-scale', String(scale));
      docStyle.setProperty('--safe-x', `${safe}vw`);
      docStyle.setProperty('--safe-y', `${safe}vh`);
    }

    const palette = this._colorMode === 'cb' ? 'cb' : 'std';
    this.root.dataset.palette = palette;
    if (typeof document !== 'undefined' && document.documentElement?.dataset) {
      document.documentElement.dataset.palette = palette;
    }

    const rm = this._reduceMotion ? '1' : '0';
    this.root.dataset.reducedMotion = rm;
    if (typeof document !== 'undefined' && document.documentElement?.dataset) {
      document.documentElement.dataset.reducedMotion = rm;
    }

    // Sync active buttons
    const scaleMap = {
      0.85: this.el.btnScale85,
      1: this.el.btnScale100,
      1.15: this.el.btnScale115,
      1.3: this.el.btnScale130,
    };
    for (const [k, btn] of Object.entries(scaleMap)) {
      btn?.classList.toggle('is-active', Math.abs(scale - Number(k)) < 0.03);
    }

    const safeMap = { 0: this.el.btnSafe0, 3.5: this.el.btnSafe3, 5: this.el.btnSafe5 };
    for (const [k, btn] of Object.entries(safeMap)) {
      btn?.classList.toggle('is-active', Math.abs(safe - Number(k)) < 0.25);
    }

    this.el.btnPalStd?.classList.toggle('is-active', palette === 'std');
    this.el.btnPalCb?.classList.toggle('is-active', palette === 'cb');

    if (this.el.btnMotionToggle) {
      this.el.btnMotionToggle.textContent = this._reduceMotion ? 'On' : 'Off';
      this.el.btnMotionToggle.classList.toggle('is-active', this._reduceMotion);
    }
  }

  setUiScale(scale) {
    this._uiScale = clamp(Number(scale) || 1, 0.85, 1.3);
    writeStorage(STORAGE_UI_SCALE, this._uiScale);
    this._applyDisplayPrefs();
  }

  setSafeZone(pct) {
    this._safeZone = clamp(Number(pct) || 0, 0, 8);
    writeStorage(STORAGE_SAFE_ZONE, this._safeZone);
    this._applyDisplayPrefs();
  }

  setColorMode(mode) {
    this._colorMode = mode === 'cb' ? 'cb' : 'std';
    writeStorage(STORAGE_COLOR_MODE, this._colorMode);
    this._applyDisplayPrefs();
    if (this._listOpen) this._lastOrreryDraw = 0;
  }

  toggleReduceMotion() {
    this._reduceMotion = !this._reduceMotion;
    writeStorage(STORAGE_REDUCE_MOTION, this._reduceMotion ? '1' : '0');
    this._applyDisplayPrefs();
  }

  toggleFps() {
    const on = this.fpsMeter.toggle();
    this._syncFpsButton();
    this.showNotification?.(on ? 'FPS Counter On' : 'FPS Counter Off', 1200);
  }

  _syncFpsButton() {
    const btn = this.el.btnFpsToggle;
    if (!btn) return;
    const on = this.fpsMeter.enabled;
    btn.textContent = on ? 'On' : 'Off';
    btn.classList.toggle('is-active', on);
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  _bindEvents() {
    const e = this.el;

    const stop = (ev) => ev.stopPropagation();
    this._stopTargets = [e.nav, e.targetPanel, e.list, e.help, e.settingsModal, e.sysSeed];
    for (const n of this._stopTargets) {
      if (n) {
        n.addEventListener('mousedown', stop);
        n.addEventListener('pointerdown', stop);
        n.addEventListener('click', stop);
      }
    }

    e.btnJump.addEventListener('click', () => this._triggerJump(true));
    e.btnRandom?.addEventListener('click', () => this._triggerJump(true));
    e.btnSeededJump?.addEventListener('click', () => {
      this._triggerJump(false);
      this._setSettings(false);
    });
    e.btnAtlas?.addEventListener('click', () => this._setList(!this._listOpen));
    e.btnListClose?.addEventListener('click', () => this._setList(false));
    e.btnSettings?.addEventListener('click', () => this.toggleSettings());
    e.btnSettingsClose?.addEventListener('click', () => this._setSettings(false));
    e.btnSettingsDone?.addEventListener('click', () => this._setSettings(false));
    e.settingsModal?.addEventListener('click', (ev) => {
      if (ev.target === e.settingsModal) this._setSettings(false);
    });

    e.btnQuality?.addEventListener('click', () => this.callbacks.onCycleQuality?.());
    e.btnQualityLow?.addEventListener('click', () => this.callbacks.onSetQuality?.('Low'));
    e.btnQualityMed?.addEventListener('click', () => this.callbacks.onSetQuality?.('Medium'));
    e.btnQualityHigh?.addEventListener('click', () => this.callbacks.onSetQuality?.('High'));
    e.btnFpsToggle?.addEventListener('click', () => this.toggleFps());
    e.btnPhoto?.addEventListener('click', () => this.callbacks.onTogglePhotoMode?.());

    // Accessibility / display buttons
    e.btnScale85?.addEventListener('click', () => this.setUiScale(0.85));
    e.btnScale100?.addEventListener('click', () => this.setUiScale(1));
    e.btnScale115?.addEventListener('click', () => this.setUiScale(1.15));
    e.btnScale130?.addEventListener('click', () => this.setUiScale(1.3));
    e.btnSafe0?.addEventListener('click', () => this.setSafeZone(0));
    e.btnSafe3?.addEventListener('click', () => this.setSafeZone(3.5));
    e.btnSafe5?.addEventListener('click', () => this.setSafeZone(5));
    e.btnPalStd?.addEventListener('click', () => this.setColorMode('std'));
    e.btnPalCb?.addEventListener('click', () => this.setColorMode('cb'));
    e.btnMotionToggle?.addEventListener('click', () => this.toggleReduceMotion());

    e.sysSeed?.addEventListener('click', () => {
      if (!this._currentSeed) return;
      try {
        navigator.clipboard?.writeText?.(this._currentSeed)?.catch?.(() => {});
      } catch {
        /* clipboard unavailable */
      }
      this.showNotification(`Seed copied: ${this._currentSeed}`, 1600);
    });

    e.btnAudioToggle?.addEventListener('click', () => {
      if (typeof this.callbacks.onToggleAudio === 'function') {
        const muted = this.callbacks.onToggleAudio();
        this.setAudioMuted(muted);
      }
    });
    e.btnHelp.addEventListener('click', () => this._setHelp(!this._helpOpen));
    e.btnHelpClose.addEventListener('click', () => this._setHelp(false));
    e.help.addEventListener('click', (ev) => {
      if (ev.target === e.help) this._setHelp(false);
    });
    e.btnPrev.addEventListener('click', () => this.callbacks.onTargetPrev?.());
    e.btnNext.addEventListener('click', () => this.callbacks.onTargetNext?.());
    e.btnList.addEventListener('click', () => this._setList(!this._listOpen));

    e.listBody.addEventListener('click', (ev) => {
      const item = ev.target.closest?.('[data-id]');
      if (!item) return;
      const id = this._listIdFromAttr(item.dataset.id);
      this.callbacks.onTargetSelect?.(id);
    });

    // Click-to-select directly on the live Orrery canvas
    this.orreryCanvas?.addEventListener?.('click', (ev) => {
      ev.stopPropagation();
      const rect = this.orreryCanvas.getBoundingClientRect?.();
      if (!rect || !rect.width || !rect.height) return;
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      let bestId = null;
      let bestD = 18;
      for (const h of this._orreryHits) {
        const d = Math.hypot(x - h.x, y - h.y);
        if (d < bestD) {
          bestD = d;
          bestId = h.id;
        }
      }
      if (bestId != null) this.callbacks.onTargetSelect?.(bestId);
    });

    e.seedInput?.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        this._triggerJump(false);
        this._setSettings(false);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        e.seedInput.blur();
        this._setSettings(false);
      }
    });

    this._onKeyDown = (ev) => this._handleKey(ev);
    window.addEventListener('keydown', this._onKeyDown);
  }

  _isTyping() {
    const a = document.activeElement;
    if (!a) return false;
    const tag = a.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || a.isContentEditable;
  }

  _handleKey(ev) {
    if (ev.key === 'Escape') {
      if (this._isTyping()) {
        document.activeElement.blur();
        ev.preventDefault();
        return;
      }
      if (this._helpOpen || this._listOpen || this._settingsOpen) {
        this._setHelp(false);
        this._setList(false);
        this._setSettings(false);
        ev.preventDefault();
      }
      return;
    }
    if (this._isTyping()) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

    if (this._listOpen && !this._helpOpen && !this._settingsOpen) {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        this.callbacks.onTargetNext?.();
        return;
      }
      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        this.callbacks.onTargetPrev?.();
        return;
      }
    }

    if (ev.code === 'F3') {
      ev.preventDefault();
      if (!ev.repeat) this.toggleFps();
      return;
    }

    if (ev.code === 'F1' || ev.key === 'F1' || ev.key === '?') {
      ev.preventDefault();
      if (!ev.repeat) this._setHelp(!this._helpOpen);
      return;
    }

    switch (ev.code) {
      case 'KeyT':
        ev.preventDefault();
        if (ev.repeat) return;
        if (ev.shiftKey) this.callbacks.onTargetPrev?.();
        else this.callbacks.onTargetNext?.();
        break;
      case 'KeyP':
        ev.preventDefault();
        if (!ev.repeat) this.callbacks.onTogglePhotoMode?.();
        break;
      case 'KeyO':
        ev.preventDefault();
        if (!ev.repeat) this.toggleSettings();
        break;
      case 'KeyH':
        ev.preventDefault();
        if (!ev.repeat) this._triggerJump(true);
        break;
      case 'KeyL':
        ev.preventDefault();
        if (!ev.repeat) this._setList(!this._listOpen);
        break;
      default:
        break;
    }
  }

  _triggerJump(forceRandom) {
    let seed = null;
    if (!forceRandom && this.el.seedInput) {
      const typed = this.el.seedInput.value?.trim();
      if (typed) seed = typed.toUpperCase();
    }
    if (!seed) {
      seed = generateRandomSeed();
    }
    if (this.el.seedInput) {
      this.el.seedInput.value = '';
      this.el.seedInput.blur();
    }
    this.callbacks.onJump?.(seed);
  }

  _setHelp(open) {
    this._helpOpen = !!open;
    this.el.help.classList.toggle('is-open', this._helpOpen);
    if (this._helpOpen && document.pointerLockElement) document.exitPointerLock?.();
  }

  _setList(open) {
    this._listOpen = !!open;
    this.el.list.classList.toggle('is-open', this._listOpen);
    this.el.btnList?.classList.toggle('is-active', this._listOpen);
    this.el.btnAtlas?.classList.toggle('is-active', this._listOpen);
    if (this._listOpen) {
      this._lastOrreryDraw = 0;
      this._lastListDistUpdate = 0;
      this._scrollSelectedIntoView();
    }
  }

  setQualityLabel(label) {
    this._currentQuality = label;
    const descMap = {
      Low: 'Max performance for laptops and integrated GPUs (1.0x resolution, 6 atmo steps, conservative terrain LOD).',
      Medium: 'Balanced visual fidelity and smooth frame rate (1.5x resolution, 10 atmo steps, 600 dust particles).',
      High: 'Full resolution and deepest terrain detail (2.0x resolution, 16 atmo steps, 1000 dust particles).',
    };
    if (this.el?.qualityDesc && descMap[label]) {
      this.el.qualityDesc.textContent = descMap[label];
    }
    const qMap = {
      Low: this.el?.btnQualityLow,
      Medium: this.el?.btnQualityMed,
      High: this.el?.btnQualityHigh,
    };
    for (const [lvl, btn] of Object.entries(qMap)) {
      btn?.classList.toggle('is-active', lvl.toLowerCase() === String(label).toLowerCase());
    }
  }

  toggleSettings() {
    this._setSettings(!this._settingsOpen);
  }

  _setSettings(open) {
    this._settingsOpen = !!open;
    if (this.el?.settingsModal) {
      this.el.settingsModal.style.display = this._settingsOpen ? 'flex' : 'none';
      this.el.btnSettings?.classList.toggle('is-active', this._settingsOpen);
    }
    if (this._settingsOpen && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  // -------------------------------------------------------------------------
  // DOM write helpers (skip unchanged values)
  // -------------------------------------------------------------------------

  _text(key, value) {
    if (!this.el[key] || this._cache.get(key) === value) return;
    this._cache.set(key, value);
    this.el[key].textContent = value;
  }

  _html(key, value) {
    const k = `${key}:html`;
    if (!this.el[key] || this._cache.get(k) === value) return;
    this._cache.set(k, value);
    this.el[key].innerHTML = value;
  }

  _cls(key, cls, on) {
    const k = `${key}.${cls}`;
    if (!this.el[key] || this._cache.get(k) === on) return;
    this._cache.set(k, on);
    this.el[key].classList.toggle(cls, on);
  }

  _style(key, prop, value) {
    const k = `${key}:${prop}`;
    if (!this.el[key] || this._cache.get(k) === value) return;
    this._cache.set(k, value);
    this.el[key].style[prop] = value;
  }

  _pct(key, frac) {
    this._style(key, 'width', `${(clamp(frac || 0, 0, 1) * 100).toFixed(1)}%`);
  }

  // -------------------------------------------------------------------------
  // System metadata indexing (for ephemeris & Atlas)
  // -------------------------------------------------------------------------

  _ensureSystemMeta(sd) {
    if (!sd || this._indexedSystem === sd) return;
    this._indexedSystem = sd;
    this._bodyMeta.clear();

    if (sd.star) {
      this._bodyMeta.set('star', {
        kind: 'star',
        type: sd.star.type || 'Star',
        variant: `${spectralClass(sd.star.type)}-class`,
        radius: sd.star.radius,
        hasRings: false,
        hasTerrain: false,
        color: sd.star.color,
      });
    }

    const planets = sd.planets || [];
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      const tp = p.terrainProfile;
      this._bodyMeta.set(`planet_${i}`, {
        kind: 'planet',
        type: p.type,
        variant: tp?.variant || null,
        radius: p.radius,
        hasRings: !!p.hasRings,
        hasTerrain: !!tp?.hasTerrain,
        atmosphere: tp?.atmosphere || null,
        seaSurface: tp?.seaSurface || 'basin',
        semiMajorAxis: p.semiMajorAxis,
        color: p.color,
      });

      const moons = p.moons || [];
      for (let m = 0; m < moons.length; m++) {
        const mn = moons[m];
        const mtp = mn.terrainProfile;
        this._bodyMeta.set(`moon_${i}_${m}`, {
          kind: 'moon',
          type: 'Moon',
          variant: mtp?.variant || null,
          radius: mn.radius,
          hasRings: false,
          hasTerrain: !!mtp?.hasTerrain,
          atmosphere: mtp?.atmosphere || null,
          seaSurface: mtp?.seaSurface || 'basin',
          parentId: `planet_${i}`,
          color: mn.color,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  update(telemetry, targeting, hyperspaceState, systemData, camera, orreryBodies = null) {
    if (!this.root) return;
    const t = telemetry || {};
    const hs = hyperspaceState || {};
    const W = window.innerWidth;
    const H = window.innerHeight;

    const hyperState = hs.state || 'IDLE';
    const inJump = hyperState === 'WARPING' || hyperState === 'ARRIVING';

    this._ensureSystemMeta(systemData);
    this._updateSystem(systemData);

    const isCruising = t.mode === 'cruise';
    this.root.classList.toggle('is-cruising', isCruising);

    if (this._mode === 'foot') {
      this._updateFootReadout(t);
    } else {
      this._updateFlight(t);
    }

    this._updateProximity(inJump ? null : t.nearest, t, targeting?.id);
    this._updateTargetPanel(targeting);
    this._updateHyper(hs, hyperState);

    const unlocked = t.pointerLocked === false && !this._helpOpen && !this._settingsOpen && !this._listOpen && !inJump;
    this.root.classList.toggle('is-unlocked', unlocked);
    this._cls('hint', 'is-on', unlocked);
    if (unlocked) {
      this._text('hint', this._mode === 'foot' ? 'Click view to look' : 'Click view to fly');
    }

    this._updateMarkers(t, targeting, camera, W, H, inJump);
    this._updateImpact();

    if (this._listOpen && orreryBodies) {
      const now = performance.now();
      const origin = t.shipPos || camera?.position;
      if (now - this._lastListDistUpdate > 240) {
        this._lastListDistUpdate = now;
        this._updateListDistances(orreryBodies, origin);
      }
      if (now - this._lastOrreryDraw > 66) {
        this._lastOrreryDraw = now;
        this._drawOrrery(systemData, orreryBodies, origin, targeting?.id);
      }
    }
  }

  /**
   * Short action prompt above the bottom center (e.g. "G  Land"); null hides it.
   */
  setPrompt(text, warn = false) {
    const key = `${text}|${warn}`;
    if (this._promptKey === key) return;
    this._promptKey = key;
    const el = this.el.prompt;
    el.textContent = '';
    if (text) {
      if (warn) {
        const iconWrap = document.createElement('span');
        iconWrap.className = 'hud-prompt__warn-icon';
        iconWrap.innerHTML = SVG_WARN;
        el.appendChild(iconWrap);
      }
      const parts = text.split(/\s{2,}/);
      for (let i = 0; i < parts.length; i++) {
        const span = document.createElement(i % 2 === 0 && parts[i].length <= 2 ? 'kbd' : 'span');
        span.textContent = parts[i];
        el.appendChild(span);
      }
    }
    el.classList.toggle('is-on', !!text);
    el.classList.toggle('is-warn', !!warn);
  }

  showHelp() {
    this._setHelp(true);
  }

  /** flight | landing | landed | foot */
  setMode(mode) {
    if (this._mode === mode) return;
    this._mode = mode;
    this.root.classList.toggle('is-foot', mode === 'foot');
    this.root.classList.toggle('is-landed', mode === 'landed' || mode === 'landing');
  }

  setTargetList(list, systemData = null) {
    if (systemData) this._ensureSystemMeta(systemData);
    this._targetList = Array.isArray(list) ? list : [];
    this._listItems.clear();
    this._listDistEls.clear();
    const body = this.el.listBody;
    body.textContent = '';
    const frag = typeof document.createDocumentFragment === 'function'
      ? document.createDocumentFragment()
      : null;

    for (const item of this._targetList) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hud-list__item${item.depth ? ' is-depth-1' : ''}`;
      btn.dataset.id = String(item.id);
      const meta = this._bodyMeta.get(item.id);
      const kind = meta?.kind || (item.id === 'star' ? 'star' : item.depth ? 'moon' : 'planet');
      const sub = meta?.variant ? `${item.type ?? ''} · ${meta.variant}` : String(item.type ?? '');
      const distId = `dist_${item.id}`;
      btn.innerHTML = `
        <span class="hud-list__glyph">${bodyGlyphSvg(kind, meta?.hasRings)}</span>
        <span class="hud-list__info">
          <span class="hud-list__name">${escapeHtml(item.name ?? '')}</span>
          <span class="hud-list__type">${escapeHtml(sub)}</span>
        </span>
        <span class="hud-list__dist num" data-dist-id="${escapeHtml(distId)}">—</span>
      `;
      if (frag) frag.appendChild(btn);
      else body.appendChild(btn);
      this._listItems.set(String(item.id), btn);
      const distEl = btn.querySelector?.(`[data-dist-id]`);
      if (distEl) this._listDistEls.set(String(item.id), distEl);
    }
    if (frag) body.appendChild(frag);
    this._text('listCount', `${this._targetList.length} bodies`);
    const sel = this._selectedId;
    this._selectedId = undefined;
    this._markSelected(sel);
  }

  showNotification(message, durationMs = 2800) {
    if (!this.root) return;
    const text = String(message ?? '');
    const now = performance.now();
    // Deduplicate identical spam within 900ms
    if (text === this._lastToastText && now - this._lastToastTime < 900) return;
    this._lastToastText = text;
    this._lastToastTime = now;

    const toasts = this.el.toasts;
    while (toasts.children.length >= 3) toasts.firstChild.remove();
    const n = document.createElement('div');
    n.className = 'hud-toast';
    n.textContent = text;
    toasts.appendChild(n);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => n.classList.add('is-on'));
    } else {
      n.classList.add('is-on');
    }
    const hide = setTimeout(() => {
      this._toastTimers.delete(hide);
      n.classList.remove('is-on');
      const rm = setTimeout(() => {
        this._toastTimers.delete(rm);
        n.remove?.();
      }, 180);
      this._toastTimers.add(rm);
    }, Math.max(500, durationMs));
    this._toastTimers.add(hide);
  }

  flashImpact(strength = 1) {
    const s = clamp(Number(strength) || 0, 0, 1);
    const now = performance.now();
    const current = this._currentImpact(now);
    const cap = this._reduceMotion ? 0.4 : 1.0;
    this._impactLevel = Math.max(current, (0.25 + 0.75 * s) * cap);
    this._impactTime = now;
    if (this.el) this.el.impact.style.opacity = this._impactLevel.toFixed(3);
  }

  setAudioMuted(muted) {
    this._audioMuted = muted;
    this.el?.btnAudioToggle?.classList.toggle('is-warn', !!muted);
    this.el?.settingsAudioIcon?.classList.toggle('is-off', !!muted);
    if (this.el?.settingsAudioLabel) {
      this.el.settingsAudioLabel.textContent = muted ? 'Unmute Audio' : 'Mute Audio';
    }
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    for (const id of this._toastTimers) clearTimeout(id);
    this._toastTimers.clear();
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    this.root = null;
    this.el = null;
    this._cache.clear();
    this._listItems.clear();
    this._listDistEls.clear();
  }

  // -------------------------------------------------------------------------
  // Sections
  // -------------------------------------------------------------------------

  _updateSystem(sd) {
    if (!sd) return;
    const sysName = String(sd.name || 'Unknown system');
    this._text('sysName', sysName);
    this._text('atlasTitle', sysName);

    const star = sd.star;
    if (star) {
      const cls = spectralClass(star.type);
      this._text('sysClass', `${cls} · ${star.type || 'Star'}`);
      const c = hexCss(star.color);
      this._style('sysStarPip', 'background', c);
      this._style('sysStarPip', 'boxShadow', `0 0 8px ${c}`);
    }

    const planets = Array.isArray(sd.planets) ? sd.planets : [];
    const moonTotal = planets.reduce((sum, p) => sum + (p.moons?.length || 0), 0);
    const parts = [`${planets.length} ${planets.length === 1 ? 'planet' : 'planets'}`];
    if (moonTotal > 0) parts.push(`${moonTotal} ${moonTotal === 1 ? 'moon' : 'moons'}`);
    if (sd.asteroidBelt) parts.push('Belt');
    const summary = parts.join(' · ');
    this._text('sysMeta', summary);
    this._text('helpSystemMeta', `${sd.name} · ${summary}`);

    const seed = sd.seed != null ? String(sd.seed).toUpperCase() : '';
    this._currentSeed = seed;
    this._text('sysSeed', seed ? `Seed ${seed}` : '');
  }

  _updateFlight(t) {
    const speed = Number(t.speed) || 0;
    this._text('speedVal', fmtSpeedNumber(speed));

    const throttle = clamp(Number(t.throttle) || 0, 0, 1);
    this._text('throttleVal', `${Math.round(throttle * 100)}%`);
    this._pct('throttleFill', throttle);

    const maxSpeed = Number(t.maxSpeed) || 0;
    const frac = maxSpeed > 0 ? clamp(speed / maxSpeed, 0, 1) : 0;
    this._style('speedTick', 'left', `${(frac * 100).toFixed(1)}%`);
    this._text('maxSpeed', maxSpeed > 0 ? fmtSpeed(maxSpeed) : '—');

    const spool = clamp(Number(t.cruiseSpool) || 0, 0, 1);
    const cruise = t.mode === 'cruise';
    const spooling = spool > 0 && spool < 1;
    const showMode = cruise || spooling || this._mode === 'landed' || this._mode === 'landing';
    let modeText = 'Normal';
    if (this._mode === 'landed') modeText = 'Landed';
    else if (this._mode === 'landing') modeText = 'Landing';
    else if (spooling) modeText = `Spool ${Math.round(spool * 100)}%`;
    else if (cruise) modeText = 'Cruise';
    this._text('modeText', modeText);
    this._cls('mode', 'is-hidden', !showMode);
    this._cls('mode', 'is-cruise', cruise || spooling);
    this._cls('spoolBar', 'is-hidden', !spooling);
    if (spooling) this._pct('spoolFill', spool);

    // Contextual extras: only reveal boost while active/recharging, cap during cruise, throttle when actively set
    const bp = clamp(Number(t.boostPercent) || 0, 0, 100);
    const showBoost = !!t.isBoosting || bp < 99.5;
    let boostText;
    if (t.isBoosting) boostText = 'Active';
    else if (bp >= 99.5) boostText = 'Ready';
    else boostText = `${Math.round(bp)}%`;
    this._text('boostText', boostText);
    this._cls('boost', 'is-hidden', !showBoost);
    this._cls('boost', 'is-active', !!t.isBoosting);
    this._pct('boostFill', bp / 100);

    this._cls('capWrap', 'is-hidden', !cruise);
    this._cls('thrWrap', 'is-hidden', throttle <= 0.01 && !cruise);
  }

  _updateFootReadout(t) {
    const speedMs = (Number(t.speed) || 0) * KM_PER_UNIT * 1000;
    this._text('footSpeedVal', speedMs < 10 ? nf1.format(speedMs) : nf0.format(speedMs));
    this._cls('footSpeedWrap', 'is-hidden', speedMs < 0.25);

    const f = t.foot || {};
    this._text('footWorld', f.bodyName ? `${f.bodyName}${f.variant ? ` · ${f.variant}` : ''}` : 'Surface');

    let stance = '';
    let warn = false;
    if (f.inLava) { stance = 'Lava crust'; warn = true; }
    else if (f.swimming) stance = 'Swimming';
    else if (!f.grounded) stance = 'Airborne';
    else if (f.running && speedMs > 0.5) stance = 'Running';
    this._text('footStanceText', stance);
    this._cls('footStance', 'is-hidden', !stance);
    this._cls('footStance', 'is-warn', warn);

    const g = Number.isFinite(f.gravityG) ? `${f.gravityG.toFixed(2)} g` : '';
    this._text('footGravity', g);
    this._text('footPhase', f.sunPhase || '');
    this._text('footShipDist', Number.isFinite(f.shipDist) ? `Ship ${fmtDistance(f.shipDist)}` : '');
  }

  _updateProximity(nearest, t, targetId = null) {
    const r = nearest ? Number(nearest.radius) : 0;
    const alt = nearest ? Number(nearest.altitude) : Infinity;
    // Only appear during actual approach / low-altitude flight (never duplicate calm orbit)
    const lowThreshold = Math.max(ASSIST_ALTITUDE * 8, r * 0.25);
    const show = !!nearest && r > 0 && Number.isFinite(alt) && alt < lowThreshold && this._mode !== 'foot';
    this._cls('prox', 'is-on', show);
    if (!show) return;

    this._text('proxVal', fmtDistance(Math.max(0, alt)));
    const sameAsTarget = nearest.name && targetId && this.el.tgtName?.textContent === nearest.name;
    this._cls('proxBody', 'is-hidden', !!sameAsTarget || !nearest.name);
    if (nearest.name) this._text('proxBody', nearest.name);
    this._cls('prox', 'is-warn', alt < r * 0.08 && this._mode === 'flight');

    const phase = nearest.sunPhase;
    this._cls('proxPhase', 'is-hidden', !phase);
    if (phase) this._text('proxPhase', phase);

    const showChecks = this._mode === 'flight' && !!nearest.hasTerrain && alt < Math.max(ASSIST_ALTITUDE * 5, r * 0.14);
    this._cls('proxChecks', 'is-on', showChecks);
    if (showChecks) {
      const spd = Number(t.speed) || 0;
      const altOk = alt <= ASSIST_ALTITUDE;
      const spdOk = spd <= ASSIST_SPEED;
      this._cls('chkAlt', 'is-ok', altOk);
      this._cls('chkSpd', 'is-ok', spdOk);
      this._text('chkAltMark', altOk ? '✓' : '·');
      this._text('chkSpdMark', spdOk ? '✓' : '·');
    }
  }

  _updateTargetPanel(tg) {
    const has = !!tg;
    this._cls('tgtBody', 'is-hidden', !has);
    this._cls('tgtEmpty', 'is-hidden', has);
    this._cls('atlasDetail', 'is-hidden', !has);
    this._markSelected(has ? tg.id : null);
    if (!has) {
      this._text('tgtIndex', '');
      return;
    }

    const total = Number(tg.totalTargets) || 0;
    const idx = Number.isFinite(tg.index) ? tg.index + 1 : 0;
    this._text('tgtIndex', total ? `${String(idx).padStart(2, '0')} / ${String(total).padStart(2, '0')}` : '');
    const name = String(tg.name ?? '');
    this._text('tgtName', name);
    this._text('atlasDetailName', name);

    const meta = this._bodyMeta.get(tg.id);
    const typeParts = [String(tg.type ?? '')];
    if (meta?.variant) typeParts.push(meta.variant);
    this._text('tgtType', typeParts.filter(Boolean).join(' · '));

    const dist = fmtDistance(tg.distance);
    this._text('tgtDist', dist);
    this._text('atlasDetailDist', dist);

    const cs = Number(tg.closingSpeed) || 0;
    const receding = cs < -0.05;
    const closing = cs > 0.05;
    this._text('tgtClosingLabel', receding ? 'Receding ↑' : closing ? 'Closing ↓' : 'Relative');
    this._text('tgtClosing', fmtSpeed(Math.abs(cs)));

    const eta = tg.isApproaching ? fmtEta(tg.eta) : null;
    this._cls('tgtEtaRow', 'is-hidden', !eta);
    if (eta) this._text('tgtEta', eta);

    // Physical ephemeris strip (Layer 2 data pulled directly from systemData)
    const facts = [];
    const rKm = (Number(tg.radius) || 0) * KM_PER_UNIT;
    if (rKm > 0) facts.push(`R ${rKm < 10 ? nf1.format(rKm) : nf0.format(rKm)} km`);
    if (meta) {
      if (meta.kind !== 'star') {
        facts.push(`${estimateGravityG(meta.radius).toFixed(2)} g`);
      }
      if (meta.atmosphere) facts.push(`Atm ${meta.atmosphere.density.toFixed(1)}`);
      else if (meta.kind !== 'star' && meta.hasTerrain) facts.push('Vacuum');
      if (meta.hasRings) facts.push('Rings');
      if (meta.seaSurface === 'water') facts.push('Ocean');
      else if (meta.seaSurface === 'lava') facts.push('Lava');
      if (meta.kind === 'star') facts.push('Star');
      else if (!meta.hasTerrain) facts.push('No surface');
      else facts.push('Landable');
    }
    this._html(
      'tgtEphem',
      facts.map((f) => `<span class="ephem-item">${escapeHtml(f)}</span>`).join('<span class="ephem-dot" aria-hidden="true">·</span>')
    );
  }

  _markSelected(id) {
    const key = id == null ? null : String(id);
    if (this._selectedId === key) return;
    const prev = this._selectedId != null ? this._listItems.get(this._selectedId) : null;
    if (prev) {
      prev.classList.remove('is-selected');
      prev.setAttribute?.('aria-selected', 'false');
    }
    this._selectedId = key;
    const next = key != null ? this._listItems.get(key) : null;
    if (next) {
      next.classList.add('is-selected');
      next.setAttribute?.('aria-selected', 'true');
      if (this._listOpen) this._scrollSelectedIntoView();
    }
  }

  _scrollSelectedIntoView() {
    const n = this._selectedId != null ? this._listItems.get(this._selectedId) : null;
    n?.scrollIntoView?.({ block: 'nearest' });
  }

  _listIdFromAttr(attr) {
    for (const item of this._targetList) {
      if (String(item.id) === attr) return item.id;
    }
    return attr;
  }

  _updateListDistances(bodies, origin) {
    if (!origin || typeof origin.distanceTo !== 'function' || !Array.isArray(bodies)) return;
    for (const b of bodies) {
      const el = this._listDistEls.get(String(b.id));
      if (!el || !b.position) continue;
      const d = Math.max(0, origin.distanceTo(b.position) - (b.radius || 0));
      el.textContent = fmtDistance(d);
    }
  }

  // -------------------------------------------------------------------------
  // Live 2D Orbital Orrery (inside Celestial Atlas)
  // -------------------------------------------------------------------------

  _drawOrrery(sd, bodies, shipPos, selectedId) {
    const ctx = this.orreryCtx;
    const canvas = this.orreryCanvas;
    if (!ctx || !canvas || !sd) return;

    // Match Retina / HiDPI display resolution for hairline orbital ellipses
    const rect = canvas.getBoundingClientRect?.();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = rect?.width > 0 ? Math.round(rect.width) : 348;
    const cssH = rect?.height > 0 ? Math.round(rect.height) : 170;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    const w = cssW;
    const h = cssH;
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.clearRect(0, 0, w, h);

    // Subtle polar hairlines
    ctx.strokeStyle = 'rgba(242, 238, 230, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(w, cy);
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, h);
    ctx.stroke();

    const planets = sd.planets || [];
    let maxR = sd.star?.radius ? sd.star.radius * 4 : 40000;
    for (const p of planets) {
      const ap = p.semiMajorAxis * (1 + (p.eccentricity || 0));
      if (ap > maxR) maxR = ap;
    }
    if (sd.asteroidBelt?.outerRadius > maxR) maxR = sd.asteroidBelt.outerRadius;
    if (shipPos) {
      const shipDist = Math.hypot(shipPos.x, shipPos.z);
      if (shipDist > maxR) maxR = shipDist;
    }
    const pad = 16;
    const scale = Math.min(cx - pad, cy - pad) / (maxR * 1.06);

    const cb = this._colorMode === 'cb';
    const accent = cb ? '#ff9f2e' : '#e8633a';
    const brass = cb ? '#5eb8ff' : '#d9b66c';

    // Asteroid belt band
    if (sd.asteroidBelt) {
      const rIn = sd.asteroidBelt.innerRadius * scale;
      const rOut = sd.asteroidBelt.outerRadius * scale;
      ctx.save();
      ctx.strokeStyle = 'rgba(242, 238, 230, 0.09)';
      ctx.lineWidth = Math.max(1, rOut - rIn);
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.arc(cx, cy, (rIn + rOut) * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Selected parent planet id (highlight orbit for selected planet or its moon)
    const selMeta = this._bodyMeta.get(selectedId);
    const activeOrbitId = selMeta?.kind === 'moon' ? selMeta.parentId : selectedId;

    // Orbital ellipses
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      const a = p.semiMajorAxis;
      const e = p.eccentricity || 0;
      const l = a * (1 - e * e);
      const isActive = `planet_${i}` === activeOrbitId;
      ctx.strokeStyle = isActive ? accent : 'rgba(242, 238, 230, 0.16)';
      ctx.lineWidth = isActive ? 1.25 : 1;
      ctx.beginPath();
      const segs = 72;
      for (let s = 0; s <= segs; s++) {
        const th = (s / segs) * Math.PI * 2;
        const r = l / (1 + e * Math.cos(th));
        const px = cx + r * Math.cos(th) * scale;
        const py = cy + r * Math.sin(th) * scale;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    this._orreryHits = [];

    // Star at origin
    const starColor = hexCss(sd.star?.color);
    ctx.fillStyle = starColor;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    this._orreryHits.push({ id: 'star', x: cx, y: cy });
    if (selectedId === 'star') {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Planets (skip moons as separate colliding dots unless selected)
    for (const b of bodies) {
      if (b.kind === 'star' || !b.position) continue;
      if (b.kind === 'moon' && b.id !== selectedId) continue;
      const px = cx + b.position.x * scale;
      const py = cy + b.position.z * scale;
      const meta = this._bodyMeta.get(b.id);
      const isSel = b.id === selectedId;
      const dotR = b.kind === 'moon' ? 2.2 : b.type === 'Gas Giant' ? 4.2 : 3.0;

      if (meta?.hasRings) {
        ctx.strokeStyle = 'rgba(242, 238, 230, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(px, py, dotR + 3, dotR * 0.55, -0.35, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = isSel ? accent : (b.kind === 'moon' ? brass : hexCss(meta?.color));
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fill();

      if (isSel) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(px, py, dotR + 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      this._orreryHits.push({ id: b.id, x: px, y: py });
    }

    // Ship position indicator (ivory diamond)
    if (shipPos) {
      const sx = cx + shipPos.x * scale;
      const sy = cy + shipPos.z * scale;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#f2eee6';
      ctx.strokeStyle = '#07090c';
      ctx.lineWidth = 1;
      ctx.fillRect(-3, -3, 6, 6);
      ctx.strokeRect(-3, -3, 6, 6);
      ctx.restore();
    }

    this._text('orreryScale', `Radius ${fmtDistance(maxR)}`);
  }

  _updateHyper(hs, state) {
    const on = state !== 'IDLE';
    this._cls('hyper', 'is-on', on);
    if (!on) return;
    let title = 'Hyperspace';
    if (state === 'CHARGING') title = 'Charging drive';
    else if (state === 'WARPING') title = 'In transit';
    else if (state === 'ARRIVING') title = 'Emergence';
    this._text('hyperTitle', title);
    const seed = hs.targetSeed != null ? String(hs.targetSeed).toUpperCase() : '';
    const pct = Math.round(clamp(Number(hs.overallProgress) || 0, 0, 1) * 100);
    this._text('hyperSub', seed ? `${seed} · ${pct}%` : `${pct}%`);
    this._pct('hyperFill', Number(hs.overallProgress) || 0);
  }

  _updateImpact() {
    if (this._impactLevel <= 0) return;
    const v = this._currentImpact(performance.now());
    if (v <= 0.005) {
      this._impactLevel = 0;
      this.el.impact.style.opacity = '0';
      return;
    }
    this.el.impact.style.opacity = v.toFixed(3);
  }

  _currentImpact(now) {
    if (this._impactLevel <= 0) return 0;
    const dt = (now - this._impactTime) / 1000;
    return this._impactLevel * Math.exp(-dt / 0.22);
  }

  // -------------------------------------------------------------------------
  // World-space optical markers
  // -------------------------------------------------------------------------

  _show(key, on) {
    this._cls(key, 'is-on', on);
  }

  _hideMarkers() {
    this._show('fpm', false);
    this._show('tgtBox', false);
    this._show('tgtLabel', false);
    this._show('offArrow', false);
    this._show('offLabel', false);
    this._show('shipMarker', false);
    this._show('shipArrow', false);
  }

  _project(world, camera, W, H) {
    this._cam.copy(world).applyMatrix4(camera.matrixWorldInverse);
    if (this._cam.z >= -1e-6) return false;
    this._ndc.copy(this._cam).applyMatrix4(camera.projectionMatrix);
    this._ndc.x = (this._ndc.x + 1) * 0.5 * W;
    this._ndc.y = (1 - this._ndc.y) * 0.5 * H;
    return true;
  }

  _updateShipBeacon(t, camera, W, H) {
    const shipWorldPos = this._mode === 'foot' ? t.foot?.shipWorldPos : null;
    if (!shipWorldPos || !camera?.matrixWorldInverse) {
      this._show('shipMarker', false);
      this._show('shipArrow', false);
      return;
    }

    const dist = Number.isFinite(t.foot?.shipDist) ? t.foot.shipDist : camera.position.distanceTo(shipWorldPos);
    const label = `Ship · ${fmtDistance(dist)}`;

    const cs = this._cam.copy(shipWorldPos).applyMatrix4(camera.matrixWorldInverse);
    let onScreen = false;
    let sx = 0;
    let sy = 0;
    if (cs.z < -1e-6) {
      this._ndc.copy(cs).applyMatrix4(camera.projectionMatrix);
      sx = (this._ndc.x + 1) * 0.5 * W;
      sy = (1 - this._ndc.y) * 0.5 * H;
      onScreen = sx >= 24 && sx <= W - 24 && sy >= 24 && sy <= H - 24;
    }

    if (onScreen) {
      this._show('shipArrow', false);
      this._text('shipMarkerDist', label);
      this.el.shipMarker.style.transform = `translate3d(${sx.toFixed(1)}px, ${(sy - 18).toFixed(1)}px, 0) translate(-50%, -100%)`;
      this._show('shipMarker', true);
      return;
    }

    let dx = cs.x;
    let dy = -cs.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) { dx = 0; dy = 1; } else { dx /= len; dy /= len; }
    const hw = Math.max(20, Math.min(W * 0.5 - EDGE_INSET_X, W * 0.34));
    const hh = Math.max(20, Math.min(H * 0.5 - EDGE_INSET_Y, H * 0.34));
    const k = 1 / Math.hypot(dx / hw, dy / hh);
    const px = W * 0.5 + dx * k;
    const py = H * 0.5 + dy * k;
    const ang = Math.atan2(dy, dx);

    this.el.shipArrow.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${ang.toFixed(4)}rad)`;
    this._show('shipArrow', true);
    this._text('shipMarkerDist', label);
    this.el.shipMarker.style.transform = `translate3d(${(px - dx * 48).toFixed(1)}px, ${(py - dy * 24).toFixed(1)}px, 0) translate(-50%, -50%)`;
    this._show('shipMarker', true);
  }

  _updateMarkers(t, tg, camera, W, H, suppress) {
    if (!camera || suppress || !camera.matrixWorldInverse) {
      this._hideMarkers();
      return;
    }

    camera.updateMatrixWorld();
    this._camPos.setFromMatrixPosition(camera.matrixWorld);

    // On-foot parked ship beacon
    this._updateShipBeacon(t, camera, W, H);

    // Flight-path marker (prograde velocity)
    const vel = t.velocity;
    const speed = Number.isFinite(t.speed) ? t.speed : vel ? vel.length() : 0;
    let fpmOn = false;
    if (this._mode === 'flight' && vel && speed >= 1 && vel.lengthSq() > 1e-12) {
      this._v.copy(vel).normalize().multiplyScalar(1000).add(this._camPos);
      if (this._project(this._v, camera, W, H)) {
        const x = this._ndc.x;
        const y = this._ndc.y;
        if (x > -20 && x < W + 20 && y > -20 && y < H + 20) {
          fpmOn = true;
          this.el.fpm.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        }
      }
    }
    this._show('fpm', fpmOn);

    // Target reticle / brackets
    const pos = tg && tg.position;
    if (!pos) {
      this._show('tgtBox', false);
      this._show('tgtLabel', false);
      this._show('offArrow', false);
      this._show('offLabel', false);
      return;
    }

    const cs = this._cam.copy(pos).applyMatrix4(camera.matrixWorldInverse);
    const cx = cs.x;
    const cy = cs.y;
    const cz = cs.z;
    const centerDist = Math.sqrt(cx * cx + cy * cy + cz * cz);

    let onScreen = false;
    let sx = 0;
    let sy = 0;
    if (cz < -1e-6) {
      this._ndc.copy(cs).applyMatrix4(camera.projectionMatrix);
      sx = (this._ndc.x + 1) * 0.5 * W;
      sy = (1 - this._ndc.y) * 0.5 * H;
      onScreen = sx >= 0 && sx <= W && sy >= 0 && sy <= H;
    }

    const distText = fmtDistance(tg.distance);
    const eta = tg.isApproaching ? fmtEta(tg.eta) : null;

    if (onScreen) {
      this._show('offArrow', false);
      this._show('offLabel', false);

      const fov = Number.isFinite(camera.fov) ? camera.fov : 60;
      const tanHalf = Math.tan(THREE.MathUtils.degToRad(fov) * 0.5);
      const radius = Number(tg.radius) || 0;
      const ratio = centerDist > 1e-6 ? radius / centerDist : 1;
      const maxR = Math.min(W, H) * 0.4;
      let bodyR;
      if (ratio >= 0.999) bodyR = maxR;
      else bodyR = (Math.tan(Math.asin(ratio)) / tanHalf) * (H * 0.5);

      const small = bodyR < BRACKET_THRESHOLD;
      const huge = bodyR > Math.min(W, H) * 0.25;
      const r = small ? MIN_TARGET_R : clamp(bodyR + BRACKET_PAD, MIN_TARGET_R, maxR);
      const rr = Math.round(r);
      this._cls('tgtBox', 'is-small', small);
      if (!huge) {
        if (this._cache.get('tgtR') !== rr) {
          this._cache.set('tgtR', rr);
          const box = this.el.tgtBox;
          box.style.width = `${rr * 2}px`;
          box.style.height = `${rr * 2}px`;
          box.style.setProperty('--arm', `${Math.round(clamp(rr * 0.28, 6, 18))}px`);
        }
        this.el.tgtBox.style.transform = `translate3d(${(sx - rr).toFixed(1)}px, ${(sy - rr).toFixed(1)}px, 0)`;
      }
      this._show('tgtBox', !huge);

      // Don't repeat the body name floating over a planet that already fills the view
      if (huge) {
        this._show('tgtLabel', false);
        return;
      }

      this._text('tgtLabelName', String(tg.name ?? ''));
      this._text('tgtLabelMeta', eta ? `${distText} · ${eta}` : distText);
      const gap = 12;
      const labelW = 190;
      const anchorR = huge ? Math.min(bodyR, Math.min(W, H) * 0.34) : rr;
      const flipLeft = sx + anchorR + gap + labelW > W - 16;
      this._cls('tgtLabel', 'is-left', flipLeft);
      let lx = flipLeft ? sx - anchorR - gap : sx + anchorR + gap;
      lx = flipLeft ? clamp(lx, labelW + 16, W - 16) : clamp(lx, 16, W - labelW - 16);
      const ly = clamp(sy, 68, H - 180);
      this.el.tgtLabel.style.transform = flipLeft
        ? `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(-100%, -50%)`
        : `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(0, -50%)`;
      this._show('tgtLabel', true);
      return;
    }

    this._show('tgtBox', false);
    this._show('tgtLabel', false);

    let dx = cx;
    let dy = -cy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      dx = 0;
      dy = 1;
    } else {
      dx /= len;
      dy /= len;
    }

    const hw = Math.max(20, Math.min(W * 0.5 - EDGE_INSET_X, W * 0.3));
    const hh = Math.max(20, Math.min(H * 0.5 - EDGE_INSET_Y, H * 0.32));
    const k = 1 / Math.hypot(dx / hw, dy / hh);
    const px = W * 0.5 + dx * k;
    const py = H * 0.5 + dy * k;
    const ang = Math.atan2(dy, dx);

    this.el.offArrow.style.transform =
      `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${ang.toFixed(4)}rad)`;
    this._show('offArrow', true);

    this._text('offLabelName', String(tg.name ?? ''));
    this._text('offLabelDist', distText);
    const inward = 34 + Math.abs(dx) * 52;
    const lx = px - dx * inward;
    const ly = py - dy * 28;
    this.el.offLabel.style.transform =
      `translate3d(${lx.toFixed(1)}px, ${ly.toFixed(1)}px, 0) translate(-50%, -50%)`;
    this._show('offLabel', true);
  }
}

export default HUD;

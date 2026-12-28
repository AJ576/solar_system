/**
 * FpsMeter — restrained optical performance readout.
 *
 * Measures the real display cadence in its own requestAnimationFrame loop.
 * Uses redundant text labels alongside color ("SMOOTH" / "FAIR" / "LOW")
 * so status is never conveyed by color alone.
 */

const STORAGE_KEY = 'solar.showFps';
const HISTORY = 120;          // frames kept for the graph / stats
const TEXT_INTERVAL = 250;    // ms between text refreshes
const GRAPH_MAX_MS = 50;      // graph top = 50ms (20 FPS)

export class FpsMeter {
  constructor(container) {
    this.el = document.createElement('div');
    this.el.className = 'hud-fps';
    this.el.style.display = 'none';
    this.el.innerHTML = `
      <div class="hud-fps__row">
        <span class="hud-fps__value num" data-fps>--</span>
        <span class="hud-fps__unit">FPS</span>
        <span class="hud-fps__tag" data-tag>--</span>
      </div>
      <div class="hud-fps__meta num" data-meta>-- ms · 1% low --</div>
      <canvas class="hud-fps__graph" width="${HISTORY}" height="26"></canvas>
    `;
    container.appendChild(this.el);

    this.fpsEl = this.el.querySelector('[data-fps]');
    this.tagEl = this.el.querySelector('[data-tag]');
    this.metaEl = this.el.querySelector('[data-meta]');
    this.canvas = this.el.querySelector('canvas');
    this.ctx = this.canvas?.getContext?.('2d') || null;

    this.times = new Float32Array(HISTORY);
    this.index = 0;
    this.count = 0;
    this.last = 0;
    this.lastText = 0;
    this.frames = 0;
    this.rafId = 0;
    this._tick = this._tick.bind(this);

    let saved = false;
    try { saved = localStorage.getItem(STORAGE_KEY) === '1'; } catch { /* storage unavailable */ }
    this.enabled = false;
    this.setEnabled(saved);
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setEnabled(on) {
    on = !!on;
    try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    if (on === this.enabled) return;
    this.enabled = on;
    this.el.style.display = on ? 'block' : 'none';
    if (on) {
      this.count = 0;
      this.index = 0;
      this.frames = 0;
      this.last = performance.now();
      this.lastText = this.last;
      if (typeof requestAnimationFrame === 'function') {
        this.rafId = requestAnimationFrame(this._tick);
      }
    } else if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
  }

  _tick(now) {
    if (!this.enabled) return;
    this.rafId = requestAnimationFrame(this._tick);

    const dt = now - this.last;
    this.last = now;
    if (dt <= 0 || dt > 1000) return;

    this.times[this.index] = dt;
    this.index = (this.index + 1) % HISTORY;
    if (this.count < HISTORY) this.count++;
    this.frames++;

    const sinceText = now - this.lastText;
    if (sinceText >= TEXT_INTERVAL) {
      this._updateText(this.frames * 1000 / sinceText);
      this.frames = 0;
      this.lastText = now;
    }
    this._drawGraph();
  }

  _updateText(fps) {
    const n = this.count;
    let sum = 0;
    const sorted = Array.from(this.times.subarray(0, n)).sort((a, b) => b - a);
    for (let i = 0; i < n; i++) sum += sorted[i];
    const avgMs = sum / n;
    const k = Math.max(1, Math.floor(n * 0.01));
    let worst = 0;
    for (let i = 0; i < k; i++) worst += sorted[i];
    const low = 1000 / (worst / k);

    this.fpsEl.textContent = Math.round(fps);
    this.metaEl.textContent = `${avgMs.toFixed(1)} ms · 1% low ${Math.round(low)}`;

    const level = fps >= 50 ? 'good' : fps >= 30 ? 'ok' : 'bad';
    this.el.dataset.level = level;
    if (this.tagEl) {
      this.tagEl.textContent = level === 'good' ? 'SMOOTH' : level === 'ok' ? 'FAIR' : 'LOW';
    }
  }

  _drawGraph() {
    if (!this.ctx || !this.canvas) return;
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle 60 / 30 FPS etched guide lines
    ctx.fillStyle = 'rgba(242, 238, 230, 0.16)';
    for (const ms of [1000 / 60, 1000 / 30]) {
      const y = Math.round(h - (ms / GRAPH_MAX_MS) * h) + 0.5;
      ctx.fillRect(0, y, w, 1);
    }

    const cb = this.el.closest?.('.hud')?.dataset?.palette === 'cb';
    const cGood = cb ? '#f2eee6' : '#f2eee6';
    const cOk = cb ? '#5cb8ff' : '#d9b66c';
    const cBad = cb ? '#ff9130' : '#e8633a';

    const n = this.count;
    const start = (this.index - n + HISTORY) % HISTORY;
    for (let i = 0; i < n; i++) {
      const ms = this.times[(start + i) % HISTORY];
      const bh = Math.max(1, Math.min(h, (ms / GRAPH_MAX_MS) * h));
      ctx.fillStyle = ms <= 20 ? cGood : ms <= 34 ? cOk : cBad;
      ctx.fillRect(w - n + i, h - bh, 1, bh);
    }
  }
}

/* =====================================================================
   에어산출 PRO — 인터랙티브 도면 뷰어 (Canvas 2D)
   줌 · 팬 · 전체맞춤 · 그리드 · 치수선 · 라벨 · 레이어/그룹 하이라이트 · 두 점 실측
   ===================================================================== */
import { bulgeArc, ltStyle } from './dxf.js?v=5';
import { drawDesign } from './design.js?v=5';

const BG = '#0B1220';
const GRID = 'rgba(56,189,248,0.07)';
const GRID_STRONG = 'rgba(56,189,248,0.16)';

function lum(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0.5;
  const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
function lift(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#CBD5E1';
  let n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const L = lum(hex);
  if (L < 0.28) { const f = 0.62; r = Math.round(r + (255 - r) * f); g = Math.round(g + (255 - g) * f); b = Math.round(b + (255 - b) * f); }
  return `rgb(${r},${g},${b})`;
}

export class CadViewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.prims = [];
    this.mode = 'layer';
    this.highlight = null;       // group key
    this.opt = { grid: true, dims: true, labels: true };
    this.view = { scale: 1, cx: 0, cy: 0 };
    this.bbox = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
    this.pickMode = false;
    this.hidden = new Set();
    this.pickPts = [];
    this.onPick = null;
    this.onClick = null;          // 일반 클릭(설계 도구)
    this.design = null;           // { items:[...] }
    this.designResult = null;     // computeRouting 결과
    this.designMode = false;      // 설계 탭에서 원본 도면 가라앉춤
    this.selDesignId = null;
    this.overlayMode = 'ac';      // v4.0 — 'ac' | 'vent' | 'sleeve' | 'none'
    this.overlayDraw = null;      // v4.0 — vent/sleeve 캔버스 오버레이 콜백
    this.pointers = new Map();
    this._pinch = null;
    this._dragging = false;
    this._moved = false;
    this.w = 300; this.h = 300;

    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const r = canvas.getBoundingClientRect();
      const px = ev.clientX - r.left, py = ev.clientY - r.top;
      this.zoomAt(px, py, Math.exp(-ev.deltaY * 0.0015));
    }, { passive: false });

    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
      if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId);
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pointers.size === 1) { this._dragging = true; this._moved = false; this._last = { x: ev.clientX, y: ev.clientY }; }
      if (this.pointers.size === 2) { this._pinch = this._pinchInfo(); this._dragging = false; }
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!this.pointers.has(ev.pointerId)) return;
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (this.pointers.size === 2 && this._pinch) {
        const pin = this._pinchInfo();
        if (pin.dist > 0 && this._pinch.dist > 0) {
          const r = canvas.getBoundingClientRect();
          const mx = pin.mx - r.left, my = pin.my - r.top;
          this.zoomAt(mx, my, pin.dist / this._pinch.dist);
          this.panBy(pin.mx - this._pinch.mx, pin.my - this._pinch.my);
          this.draw();
        }
        this._pinch = pin; return;
      }
      if (this._dragging) {
        const dx = ev.clientX - this._last.x, dy = ev.clientY - this._last.y;
        if (Math.abs(dx) + Math.abs(dy) > 0) this._moved = true;
        this._last = { x: ev.clientX, y: ev.clientY };
        this.panBy(dx, dy); this.draw();
      }
    });
    const up = (ev) => {
      this.pointers.delete(ev.pointerId);
      if (this.pointers.size < 2) this._pinch = null;
      if (this._dragging && this.pointers.size === 0) {
        this._dragging = false;
        if (!this._moved) {
          const r = canvas.getBoundingClientRect();
          const p = this.screenToWorld(ev.clientX - r.left, ev.clientY - r.top);
          if (this.pickMode) {
            this.pickPts.push(p); if (this.pickPts.length > 2) this.pickPts = [p];
            if (this.onPick) this.onPick(this.pickPts.slice());
            this.draw();
          } else if (this.onClick) {
            this.onClick(p, ev);
          }
        }
      }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('dblclick', () => this.fit());

    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(canvas.parentElement || canvas);
    }
    this.resize();
  }

  _pinchInfo() {
    const [a, b] = [...this.pointers.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  resize() {
    const host = this.canvas.parentElement || this.canvas;
    const w = Math.max(120, host.clientWidth), h = Math.max(120, host.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.w === w && this.h === h && this._dpr === dpr) return;
    this.w = w; this.h = h; this._dpr = dpr;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    if (this.prims.length) this.draw();
  }

  setData(prims) {
    this.prims = prims || [];
    this.pickPts = [];
    this.computeBBox();
    this.fit();
  }

  computeBBox() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const acc = (x, y) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const p of this.prims) {
      if (p.type === 'line') { acc(p.x1, p.y1); acc(p.x2, p.y2); }
      else if (p.type === 'poly') for (const q of p.pts) acc(q.x, q.y);
      else if (p.type === 'circle' || p.type === 'arc') { acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
      else if (p.type === 'text') acc(p.x, p.y);
      else if (p.type === 'dim') { acc(p.x1, p.y1); acc(p.x2, p.y2); acc(p.dx, p.dy); }
    }
    if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 1000; y1 = 1000; }
    if (x1 - x0 < 1e-6) { x1 = x0 + 1000; } if (y1 - y0 < 1e-6) { y1 = y0 + 1000; }
    this.bbox = { x0, y0, x1, y1 };
  }

  fit() {
    this.resize();
    const b = this.bbox, w = this.w, h = this.h;
    const pad = 26;
    const sx = (w - pad * 2) / (b.x1 - b.x0), sy = (h - pad * 2) / (b.y1 - b.y0);
    this.view.scale = Math.max(1e-9, Math.min(sx, sy));
    this.view.cx = (b.x0 + b.x1) / 2; this.view.cy = (b.y0 + b.y1) / 2;
    this.draw();
  }

  worldToScreen(x, y) { return { x: (x - this.view.cx) * this.view.scale + this.w / 2, y: this.h / 2 - (y - this.view.cy) * this.view.scale }; }
  screenToWorld(px, py) { return { x: (px - this.w / 2) / this.view.scale + this.view.cx, y: (this.h / 2 - py) / this.view.scale + this.view.cy }; }

  zoomAt(px, py, factor) {
    const before = this.screenToWorld(px, py);
    this.view.scale = Math.max(1e-7, Math.min(1e7, this.view.scale * factor));
    const after = this.screenToWorld(px, py);
    this.view.cx += before.x - after.x; this.view.cy += before.y - after.y;
  }
  zoom(factor) { this.zoomAt(this.w / 2, this.h / 2, factor); this.draw(); }
  panBy(dx, dy) { this.view.cx -= dx / this.view.scale; this.view.cy += dy / this.view.scale; }

  setHighlight(key) { this.highlight = key || null; this.draw(); }
  setHidden(set) { this.hidden = set || new Set(); this.draw(); }
  setMode(mode) { this.mode = mode; this.draw(); }
  setOption(k, v) { this.opt[k] = v; this.draw(); }
  setPickMode(on) { this.pickMode = !!on; if (!on) this.pickPts = []; this.draw(); }
  setDesign(design, result) { this.design = design || null; this.designResult = result || null; this.draw(); }
  setDesignMode(on) { this.designMode = !!on; this.draw(); }
  setDesignSel(id) { this.selDesignId = id || null; this.draw(); }
  setOverlayMode(m) { this.overlayMode = m || 'ac'; this.draw(); }

  primKey(p) {
    if (this.mode === 'color') return 'C:' + p.ck;
    if (this.mode === 'linetype') return 'T:' + p.lt;
    return 'L:' + p.layer;
  }

  draw() {
    const ctx = this.ctx, w = this.w, h = this.h, dpr = this._dpr || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG; ctx.fillRect(0, 0, w, h);

    if (this.opt.grid) this.drawGrid(ctx, w, h);

    // 좌표 변환 헬퍼
    const S = this.view.scale, cx = this.view.cx, cy = this.view.cy;
    const sx = (x) => (x - cx) * S + w / 2, sy = (y) => h / 2 - (y - cy) * S;

    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // 치수선
    if (this.opt.dims) {
      for (const p of this.prims) {
        if (p.type !== 'dim') continue;
        if (this.hidden && this.hidden.has(this.primKey(p))) continue;
        const dimmed = this.highlight && this.primKey(p) !== this.highlight;
        const a = this.worldToScreen(p.x1, p.y1), b = this.worldToScreen(p.x2, p.y2);
        const dx = sx(p.dx), dy = sy(p.dy);
        ctx.save();
        ctx.strokeStyle = dimmed ? 'rgba(148,163,184,0.22)' : '#7DD3FC';
        ctx.fillStyle = dimmed ? 'rgba(148,163,184,0.3)' : '#BAE6FD';
        ctx.globalAlpha = dimmed ? 0.5 : 0.9;
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        // 치수선 (dim line point 를 지나는 수평/수직)
        const horiz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
        ctx.beginPath();
        if (horiz) { ctx.moveTo(a.x, dy); ctx.lineTo(b.x, dy); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x, dy - (dy < a.y ? 6 : -6)); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, dy - (dy < b.y ? 6 : -6)); }
        else { ctx.moveTo(dx, a.y); ctx.lineTo(dx, b.y); ctx.moveTo(a.x, a.y); ctx.lineTo(dx, a.y); ctx.moveTo(b.x, b.y); ctx.lineTo(dx, b.y); }
        ctx.stroke();
        // 눈금
        const tick = (px, py) => { ctx.beginPath(); if (horiz) { ctx.moveTo(px - 4, py + 4); ctx.lineTo(px + 4, py - 4); } else { ctx.moveTo(px - 4, py - 4); ctx.lineTo(px + 4, py + 4); } ctx.stroke(); };
        if (horiz) { tick(a.x, dy); tick(b.x, dy); } else { tick(dx, a.y); tick(dx, b.y); }
        // 텍스트
        const lenUnits = Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
        let label = (p.text && p.text !== '<>' && p.text !== '') ? p.text : String(Math.round(lenUnits * 10) / 10);
        ctx.font = '600 11px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const mx = horiz ? (a.x + b.x) / 2 : dx + 4, my = horiz ? dy - 9 : (a.y + b.y) / 2;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(11,18,32,0.82)'; ctx.fillRect(mx - tw / 2 - 4, my - 7, tw + 8, 14);
        ctx.fillStyle = dimmed ? 'rgba(148,163,184,0.4)' : '#BAE6FD';
        ctx.fillText(label, mx, my);
        ctx.restore();
      }
    }

    // 엔티티
    for (const p of this.prims) {
      if (p.type === 'dim') continue;
      if (p.type === 'text' && !this.opt.labels) continue;
      if (this.hidden && this.hidden.has(this.primKey(p))) continue;
      const hi = !this.highlight || this.primKey(p) === this.highlight;
      const baseAlpha = this.designMode ? 0.6 : 1;
      ctx.globalAlpha = (this.highlight ? (hi ? 1 : 0.14) : 1) * baseAlpha;
      const col = hi && this.highlight ? lift(p.hex) : lift(p.hex);
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.lineWidth = hi && this.highlight ? 2.4 : 1.15;
      if (p.type === 'line') {
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(sx(p.x1), sy(p.y1)); ctx.lineTo(sx(p.x2), sy(p.y2)); ctx.stroke();
      } else if (p.type === 'poly') {
        const st = ltStyle(p.lt);
        ctx.setLineDash(st.dash ? st.dash.map(v => Math.max(1.5, v * 1.1)) : []);
        ctx.beginPath();
        let started = false;
        const pts = p.pts || [];
        for (let i = 0; i < pts.length; i++) {
          const q = { x: sx(pts[i].x), y: sy(pts[i].y) };
          if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
          const nx = (i < pts.length - 1) ? pts[i + 1] : (p.closed ? pts[0] : null);
          if (pts[i].bulge && nx) {
            // 화면 좌표계(상하 반전)에서는 bulge 부호가 반대
            const arcPts = bulgeArc({ x: pts[i].x, y: pts[i].y }, { x: nx.x, y: nx.y }, -pts[i].bulge);
            for (const ap of arcPts) ctx.lineTo(sx(ap.x), sy(ap.y));
          }
        }
        if (p.closed) ctx.closePath();
        ctx.stroke(); ctx.setLineDash([]);
      } else if (p.type === 'circle') {
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(sx(p.cx), sy(p.cy), Math.max(0.5, p.r * S), 0, Math.PI * 2); ctx.stroke();
      } else if (p.type === 'arc') {
        ctx.setLineDash([]);
        const a0 = -p.a0 * Math.PI / 180, a1 = -p.a1 * Math.PI / 180;
        ctx.beginPath(); ctx.arc(sx(p.cx), sy(p.cy), Math.max(0.5, p.r * S), a0, a1, true); ctx.stroke();
      } else if (p.type === 'text') {
        const fs = Math.max(7, Math.min(44, p.h * S));
        if (p.h * S < 4.5 && !this.highlight) continue;
        ctx.save();
        ctx.translate(sx(p.x), sy(p.y)); ctx.rotate(-(p.rot || 0) * Math.PI / 180);
        ctx.font = `600 ${fs}px system-ui, 'Malgun Gothic', sans-serif`;
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(p.text, 0, 0);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;

    // 실측(두 점) 표시
    if (this.pickPts && this.pickPts.length) {
      ctx.save();
      ctx.strokeStyle = '#FACC15'; ctx.fillStyle = '#FACC15'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      const pts = this.pickPts.map(p => ({ x: sx(p.x), y: sy(p.y) }));
      if (pts.length === 2) { ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.stroke(); }
      ctx.setLineDash([]);
      for (const q of pts) { ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#0B1220'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.strokeStyle = '#FACC15'; ctx.lineWidth = 2; }
      ctx.restore();
    }

    // 설계 오버레이 (자동 배관 설계 · v4.0 환기/슬리브)
    if (this.design) {
      const tf = { scale: S, sx, sy, w: this.w, h: this.h };
      const narrow = this.w < 560;
      if (this.overlayMode === 'ac') {
        try { drawDesign(ctx, tf, this.design, this.designResult, { selId: this.selDesignId, minSymPx: narrow ? 20 : 24, fontPx: narrow ? 8.4 : 10.5, pillPx: narrow ? 8 : 9 }); } catch (e) { /* 렌더 오류로 도면 표시가 막히지 않게 */ }
      }
      if (this.overlayDraw) {
        try { this.overlayDraw(ctx, tf, this, { narrow, fontPx: narrow ? 8.4 : 10.5 }); } catch (e) { /* */ }
      }
    }

    // 스케일 바
    this.drawScaleBar(ctx, w, h);
  }

  drawGrid(ctx, w, h) {
    const S = this.view.scale;
    let step = Math.pow(10, Math.floor(Math.log10(90 / S)));
    for (const m of [1, 2, 5, 10]) { if (step * m * S >= 46) { step = step * m; break; } }
    const a = this.screenToWorld(0, h), b = this.screenToWorld(w, 0);
    ctx.save(); ctx.lineWidth = 1;
    const x0 = Math.floor(a.x / step) * step, x1 = Math.ceil(b.x / step) * step;
    const y0 = Math.floor(a.y / step) * step, y1 = Math.ceil(b.y / step) * step;
    const guard = 400;
    let n = 0;
    ctx.beginPath();
    for (let x = x0; x <= x1 && n < guard; x += step, n++) {
      const px = Math.round((x - this.view.cx) * S + w / 2) + 0.5;
      ctx.moveTo(px, 0); ctx.lineTo(px, h);
    }
    n = 0;
    for (let y = y0; y <= y1 && n < guard; y += step, n++) {
      const py = Math.round(h / 2 - (y - this.view.cy) * S) + 0.5;
      ctx.moveTo(0, py); ctx.lineTo(w, py);
    }
    ctx.strokeStyle = GRID; ctx.stroke();
    // 주 그리드 (5배)
    ctx.beginPath();
    const step5 = step * 5; n = 0;
    for (let x = Math.floor(a.x / step5) * step5; x <= b.x && n < guard; x += step5, n++) { const px = Math.round((x - this.view.cx) * S + w / 2) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, h); }
    n = 0;
    for (let y = Math.floor(a.y / step5) * step5; y <= b.y && n < guard; y += step5, n++) { const py = Math.round(h / 2 - (y - this.view.cy) * S) + 0.5; ctx.moveTo(0, py); ctx.lineTo(w, py); }
    ctx.strokeStyle = GRID_STRONG; ctx.stroke();
    ctx.restore();
  }

  drawScaleBar(ctx, w, h) {
    const S = this.view.scale;
    const targetPx = 70;
    let worldLen = targetPx / S;
    const p = Math.pow(10, Math.floor(Math.log10(worldLen)));
    let nice = 0;
    for (const m of [5, 2, 1]) { if (p * m <= worldLen) { nice = p * m; break; } }
    if (!nice) nice = p;
    const px = nice * S;
    const x0 = 12, y0 = h - 16;
    ctx.save();
    ctx.strokeStyle = '#38BDF8'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + px, y0); ctx.moveTo(x0, y0 - 5); ctx.lineTo(x0, y0 + 5); ctx.moveTo(x0 + px, y0 - 5); ctx.lineTo(x0 + px, y0 + 5); ctx.stroke();
    ctx.font = '600 10.5px system-ui, sans-serif'; ctx.fillStyle = '#7DD3FC'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${Math.round(nice * 1000) / 1000} 도면단위`, x0 + px + 6, y0 + 5);
    ctx.restore();
  }
}

/* =====================================================================
   에어산출 PRO v3.1 — 화이트 탑뷰 제품 디자인 (Product Top-View Symbols)
   · 100% 자체 제작 무로고(Unbranded) 벡터/Canvas 심볼 — 특정 제조사 로고·상표 미사용
   · 평면 배치 캔버스 · 설계 도면 PNG(2400×1600) · 계통도/배선도 미니 SVG · 도구 버튼 아이콘 공용
   · 대상: 4WAY 카세트 · 2WAY 카세트 · 1WAY 카세트 · 원형(360) 카세트 · 덕트형 · 벽걸이 · 실외기 ODU
   ===================================================================== */

const TAU = Math.PI * 2;

/* ─────────────── 공통 헬퍼 (Canvas) ─────────────── */
function rrp(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
function lg(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const s of stops) g.addColorStop(s[0], s[1]);
  return g;
}
function shadowOn(ctx, sel, d) {
  if (sel) { ctx.shadowColor = 'rgba(56,189,248,0.95)'; ctx.shadowBlur = Math.max(12, d * 0.36); ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }
  else { ctx.shadowColor = 'rgba(2,6,14,0.66)'; ctx.shadowBlur = Math.max(5, d * 0.14); ctx.shadowOffsetX = 0; ctx.shadowOffsetY = Math.max(2, d * 0.055); }
}
function shadowOff(ctx) { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }

const WHITE = [[0, '#FFFFFF'], [0.42, '#F2F5F9'], [1, '#C9D1DD']];
const WHITE_SOFT = [[0, '#FFFFFF'], [1, '#E4E9F0']];
const METAL = [[0, '#F6F8FB'], [0.45, '#D5DCE6'], [1, '#9FAABA']];
const DARK_SLOT = [[0, '#59636F'], [0.5, '#333B47'], [1, '#1B212A']];
const DARK_SLOT_REV = [[0, '#1B212A'], [0.5, '#333B47'], [1, '#59636F']];

/* ─────────────── 4WAY 카세트 (정사각 · 중앙 도트매트릭스 흡입 그릴 · 4면 토출) ─────────────── */
function draw4way(ctx, cx, cy, w, h, o) {
  const R = Math.min(w, h) / 2;
  const x0 = cx - w / 2, y0 = cy - h / 2;
  const lw = Math.max(0.8, Math.min(2.2, R * 0.022));
  const fine = R >= 22;

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, x0, y0, w, h, R * 0.26);
  ctx.fillStyle = lg(ctx, cx, y0, cx, y0 + h, WHITE);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(116,128,146,0.62)'; ctx.lineWidth = lw; ctx.stroke();

  /* 내부 승강 패널 */
  const inset = R * 0.30;
  rrp(ctx, x0 + inset, y0 + inset, w - inset * 2, h - inset * 2, R * 0.11);
  ctx.fillStyle = lg(ctx, cx, y0 + inset, cx, y0 + h - inset, WHITE_SOFT);
  ctx.fill();
  ctx.strokeStyle = 'rgba(132,144,162,0.8)'; ctx.lineWidth = Math.max(0.7, R * 0.016); ctx.stroke();

  if (fine) {
    /* 코너 이음선 (외곽 모서리 → 내부 패널 모서리) */
    ctx.strokeStyle = 'rgba(132,144,162,0.9)'; ctx.lineWidth = Math.max(0.7, R * 0.015);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * (w / 2 - lw), cy + sy * (h / 2 - lw));
      ctx.lineTo(cx + sx * (w / 2 - inset), cy + sy * (h / 2 - inset));
      ctx.stroke();
    }
    /* 변 중앙 이음선 (외곽 → 내부 패널) */
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * w / 2, cy + dy * h / 2);
      ctx.lineTo(cx + dx * (w / 2 - inset), cy + dy * (h / 2 - inset));
      ctx.stroke();
    }
  }

  /* 4면 토출 블레이드 (어두운 슬롯 + 베인) */
  const gapC = R * 0.85;                 // 외곽(1.0R)과 내부 패널(0.70R) 사이 중심
  const slT = Math.max(1.6, R * 0.115);  // 슬롯 두께
  const slL = R * 1.04;                  // 슬롯 길이
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const hx = dx === 0 ? cx - slL / 2 : cx + dx * gapC - slT / 2;
    const hy = dy === 0 ? cy - slL / 2 : cy + dy * gapC - slT / 2;
    const sw = dx === 0 ? slL : slT, sh = dy === 0 ? slL : slT;
    rrp(ctx, hx, hy, sw, sh, slT * 0.42);
    ctx.fillStyle = dy < 0 ? lg(ctx, cx, hy, cx, hy + sh, DARK_SLOT) : dy > 0 ? lg(ctx, cx, hy, cx, hy + sh, DARK_SLOT_REV) : lg(ctx, hx, cy, hx + sw, cy, dx < 0 ? DARK_SLOT : DARK_SLOT_REV);
    ctx.fill();
    if (fine) {
      /* 베인 2개 */
      ctx.strokeStyle = 'rgba(200,210,224,0.45)'; ctx.lineWidth = Math.max(0.6, slT * 0.12);
      ctx.beginPath();
      if (dx === 0) for (const t of [1 / 3, 2 / 3]) { const yy = hy + sh * t; ctx.moveTo(hx + sw * 0.14, yy); ctx.lineTo(hx + sw * 0.86, yy); }
      else for (const t of [1 / 3, 2 / 3]) { const xx = hx + sw * t; ctx.moveTo(xx, hy + sh * 0.14); ctx.lineTo(xx, hy + sh * 0.86); }
      ctx.stroke();
    }
  }

  /* 중앙 흡입 그릴 (도트 매트릭스) */
  const g = R * 1.04;
  const gx = cx - g / 2, gy = cy - g / 2;
  rrp(ctx, gx, gy, g, g, R * 0.07);
  ctx.fillStyle = lg(ctx, cx, gy, cx, gy + g, [[0, '#262D38'], [1, '#10151C']]);
  ctx.fill();
  ctx.save(); rrp(ctx, gx, gy, g, g, R * 0.07); ctx.clip();
  const n = Math.max(4, Math.min(10, Math.round(R / 4.2)));
  const lwGrid = Math.max(0.7, (g / n) * 0.20);
  ctx.strokeStyle = 'rgba(236,241,247,0.93)'; ctx.lineWidth = lwGrid;
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const t = gy + g * i / n;
    ctx.moveTo(gx + g * i / n, gy); ctx.lineTo(gx + g * i / n, gy + g);
    ctx.moveTo(gx, t); ctx.lineTo(gx + g, t);
  }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(12,17,24,0.9)'; ctx.lineWidth = Math.max(0.8, R * 0.022);
  rrp(ctx, gx, gy, g, g, R * 0.07); ctx.stroke();
}

/* ─────────────── 2WAY 카세트 (직사각 · 중앙 와이드 가로 슬릿 흡입 · 상·하 2면 토출) ─────────────── */
function draw2way(ctx, cx, cy, w, h, o) {
  const R = h / 2;
  const x0 = cx - w / 2, y0 = cy - h / 2;
  const lw = Math.max(0.8, Math.min(2.2, R * 0.032));
  const fine = R >= 20;

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, x0, y0, w, h, h * 0.17);
  ctx.fillStyle = lg(ctx, cx, y0, cx, y0 + h, WHITE);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(116,128,146,0.62)'; ctx.lineWidth = lw; ctx.stroke();

  /* 내부 승강 패널 외곽선 */
  rrp(ctx, x0 + w * 0.05, y0 + h * 0.085, w * 0.90, h * 0.83, h * 0.10);
  ctx.strokeStyle = 'rgba(150,162,180,0.75)'; ctx.lineWidth = Math.max(0.7, R * 0.018); ctx.stroke();

  /* 상·하 2면 토출 블레이드 밴드 */
  const bandW = w * 0.86, bandH = h * 0.125;
  for (const sy of [-1, 1]) {
    const by = cy + sy * h * 0.325 - bandH / 2;
    rrp(ctx, cx - bandW / 2, by, bandW, bandH, bandH * 0.30);
    ctx.fillStyle = lg(ctx, cx, by, cx, by + bandH, sy < 0 ? DARK_SLOT : DARK_SLOT_REV);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.30)'; ctx.lineWidth = Math.max(0.6, bandH * 0.08);
    ctx.beginPath(); ctx.moveTo(cx - bandW / 2 + bandH * 0.9, cy + sy * h * 0.325); ctx.lineTo(cx + bandW / 2 - bandH * 0.9, cy + sy * h * 0.325); ctx.stroke();
  }

  /* 중앙 와이드 가로 슬릿 흡입 그릴 (3분할 · 수평 슬랫) */
  const gx = cx - w * 0.415, gy = cy - h * 0.145, gw = w * 0.83, gh = h * 0.29;
  rrp(ctx, gx, gy, gw, gh, h * 0.035);
  ctx.fillStyle = lg(ctx, cx, gy, cx, gy + gh, [[0, '#252C37'], [1, '#12171E']]);
  ctx.fill();
  ctx.save(); rrp(ctx, gx, gy, gw, gh, h * 0.035); ctx.clip();
  const rows = Math.max(3, Math.min(8, Math.round(R / 5.5)));
  ctx.strokeStyle = 'rgba(232,238,246,0.92)'; ctx.lineWidth = Math.max(0.7, (gh / rows) * 0.20);
  ctx.beginPath();
  for (let i = 1; i < rows; i++) { const yy = gy + gh * i / rows; ctx.moveTo(gx, yy); ctx.lineTo(gx + gw, yy); }
  ctx.stroke();
  if (fine) {
    ctx.strokeStyle = 'rgba(236,241,248,0.96)'; ctx.lineWidth = Math.max(1, w * 0.0075);
    ctx.beginPath();
    for (const t of [1 / 3, 2 / 3]) { ctx.moveTo(gx + gw * t, gy); ctx.lineTo(gx + gw * t, gy + gh); }
    ctx.stroke();
  }
  ctx.restore();
  rrp(ctx, gx, gy, gw, gh, h * 0.035);
  ctx.strokeStyle = 'rgba(176,188,204,0.92)'; ctx.lineWidth = Math.max(0.8, R * 0.024); ctx.stroke();

  /* 우하단 인디케이터 도트 */
  if (fine) {
    ctx.fillStyle = 'rgba(148,163,184,0.9)';
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(cx + w * 0.40 + i * h * 0.05, cy + h * 0.42, Math.max(0.8, h * 0.014), 0, TAU); ctx.fill(); }
  }
}

/* ─────────────── 원형(360) 카세트 (화이트 라운드 사각 베이스 · 블랙 링 · 삼각 패턴 원형 그릴) ─────────────── */
function drawRound(ctx, cx, cy, w, h, o) {
  const R = Math.min(w, h) / 2;
  const lw = Math.max(0.8, Math.min(2.2, R * 0.024));
  const fine = R >= 22;

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, cx - w / 2, cy - h / 2, w, h, R * 0.24);
  ctx.fillStyle = lg(ctx, cx, cy - R, cx, cy + R, WHITE);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(116,128,146,0.62)'; ctx.lineWidth = lw; ctx.stroke();

  /* 베이스 코너 이음선 */
  if (fine) {
    ctx.strokeStyle = 'rgba(140,152,170,0.85)'; ctx.lineWidth = Math.max(0.7, R * 0.014);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * (w / 2 - lw), cy + sy * (h / 2 - lw));
      ctx.lineTo(cx + sx * R * 0.80, cy + sy * R * 0.80);
      ctx.stroke();
    }
  }

  /* 블랙 링 토출구 */
  const ringR = R * 0.845, ringW = R * 0.115;
  ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, TAU);
  ctx.lineWidth = ringW;
  ctx.strokeStyle = lg(ctx, cx - R, cy - R, cx + R, cy + R, [[0, '#414B5B'], [0.45, '#171C24'], [1, '#0B0F14']]);
  ctx.stroke();
  /* 링 하이라이트 */
  ctx.beginPath(); ctx.arc(cx, cy, ringR + ringW * 0.30, Math.PI * 1.06, Math.PI * 1.66);
  ctx.lineWidth = Math.max(0.8, ringW * 0.16); ctx.strokeStyle = 'rgba(196,210,230,0.55)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, ringR + ringW * 0.30, Math.PI * 0.10, Math.PI * 0.62);
  ctx.strokeStyle = 'rgba(196,210,230,0.22)'; ctx.stroke();

  /* 내부 화이트 디스크 */
  ctx.beginPath(); ctx.arc(cx, cy, ringR - ringW * 0.52, 0, TAU);
  ctx.fillStyle = lg(ctx, cx, cy - ringR, cx, cy + ringR, [[0, '#FFFFFF'], [1, '#E1E6EE']]);
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,132,150,0.6)'; ctx.lineWidth = Math.max(0.7, R * 0.013); ctx.stroke();

  /* 중앙 삼각(트라이앵귤러) 패턴 원형 흡입 그릴 */
  const gr = R * 0.575;
  ctx.beginPath(); ctx.arc(cx, cy, gr, 0, TAU);
  ctx.fillStyle = '#1D232D'; ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, gr, 0, TAU); ctx.clip();
  if (R >= 16) {
    const sp = gr / (R >= 30 ? 5.6 : 4.6);
    const L = gr * 1.5;
    ctx.strokeStyle = 'rgba(238,243,249,0.94)'; ctx.lineWidth = Math.max(0.7, gr * 0.034);
    ctx.beginPath();
    for (let k = -12; k <= 12; k++) {
      /* 수평 */
      ctx.moveTo(cx - gr * 1.1, cy + k * sp); ctx.lineTo(cx + gr * 1.1, cy + k * sp);
      /* +60° */
      const ax = cx - 0.866 * k * sp, ay = cy + 0.5 * k * sp;
      ctx.moveTo(ax - 0.5 * L, ay - 0.866 * L); ctx.lineTo(ax + 0.5 * L, ay + 0.866 * L);
      /* 120° */
      const bx = cx - 0.866 * k * sp, by = cy - 0.5 * k * sp;
      ctx.moveTo(bx - 0.5 * L, by + 0.866 * L); ctx.lineTo(bx + 0.5 * L, by - 0.866 * L);
    }
    ctx.stroke();
  } else {
    ctx.strokeStyle = 'rgba(238,243,249,0.9)'; ctx.lineWidth = Math.max(0.8, gr * 0.08);
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) { ctx.moveTo(cx - gr, cy + i * gr * 0.36); ctx.lineTo(cx + gr, cy + i * gr * 0.36); }
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, gr, 0, TAU);
  ctx.strokeStyle = 'rgba(120,132,150,0.6)'; ctx.lineWidth = Math.max(0.7, R * 0.014); ctx.stroke();

  /* 상단 기준점 (블랙 마커) */
  ctx.beginPath(); ctx.arc(cx, cy - ringR, ringW * 0.30, 0, TAU); ctx.fillStyle = '#0D1117'; ctx.fill();
}

/* ─────────────── 1WAY 카세트 (슬림 직사각 · 상단 패널 · 하단 루버 흡입 그릴) ─────────────── */
function draw1way(ctx, cx, cy, w, h, o) {
  const R = h / 2;
  const x0 = cx - w / 2, y0 = cy - h / 2;
  const lw = Math.max(0.8, Math.min(2.2, R * 0.05));
  const fine = R >= 14;

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, x0, y0, w, h, h * 0.22);
  ctx.fillStyle = lg(ctx, cx, y0, cx, y0 + h, WHITE);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(116,128,146,0.62)'; ctx.lineWidth = lw; ctx.stroke();

  /* 상단 인셋 패널 */
  rrp(ctx, cx - w * 0.27, cy - h * 0.395, w * 0.54, h * 0.26, h * 0.075);
  ctx.fillStyle = '#FAFCFE'; ctx.fill();
  ctx.strokeStyle = 'rgba(160,172,188,0.85)'; ctx.lineWidth = Math.max(0.7, R * 0.032); ctx.stroke();

  /* 하단 루버 흡입 그릴 */
  const lx = cx - w * 0.425, ly = cy - h * 0.02, lw2 = w * 0.85, lh = h * 0.44;
  rrp(ctx, lx, ly, lw2, lh, h * 0.085);
  ctx.fillStyle = lg(ctx, cx, ly, cx, ly + lh, [[0, '#F7F9FC'], [1, '#E4E9F0']]);
  ctx.fill();
  ctx.strokeStyle = 'rgba(158,170,186,0.9)'; ctx.lineWidth = Math.max(0.7, R * 0.032); ctx.stroke();
  ctx.save(); rrp(ctx, lx, ly, lw2, lh, h * 0.085); ctx.clip();
  const n = Math.max(4, Math.min(8, Math.round(R / 3.4)));
  for (let i = 0; i < n; i++) {
    const syy = ly + lh * (i + 0.5) / n;
    const th = lh / n * 0.56;
    rrp(ctx, lx + lw2 * 0.045, syy - th / 2, lw2 * 0.91, th, th / 2);
    ctx.fillStyle = lg(ctx, cx, syy - th / 2, cx, syy + th / 2, [[0, '#949FAF'], [0.5, '#4C5664'], [1, '#232A34']]);
    ctx.fill();
  }
  if (fine) {
    ctx.strokeStyle = 'rgba(242,246,251,0.85)'; ctx.lineWidth = Math.max(0.6, w * 0.006);
    ctx.beginPath();
    for (const t of [0.25, 0.5, 0.75]) { ctx.moveTo(lx + lw2 * t, ly + lh * 0.08); ctx.lineTo(lx + lw2 * t, ly + lh * 0.92); }
    ctx.stroke();
  }
  ctx.restore();

  /* 좌상단 LED 도트 */
  if (fine) {
    ctx.fillStyle = 'rgba(148,163,184,0.9)';
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(cx - w * 0.44 + i * h * 0.055, cy - h * 0.36, Math.max(0.7, h * 0.015), 0, TAU); ctx.fill(); }
  }
}

/* ─────────────── 덕트형 (화이트/실버 메탈릭 · 양단 덕트 칼라 · 중앙 필터 그릴) ─────────────── */
function drawDuct(ctx, cx, cy, w, h, o) {
  const R = h / 2;
  const x0 = cx - w / 2, y0 = cy - h / 2;
  const lw = Math.max(0.8, Math.min(2.2, R * 0.04));
  const fine = R >= 14;

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, x0, y0, w, h, h * 0.09);
  ctx.fillStyle = lg(ctx, cx, y0, cx, y0 + h, METAL);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(110,122,140,0.7)'; ctx.lineWidth = lw; ctx.stroke();

  /* 양단 덕트 칼라 */
  for (const sx of [-1, 1]) {
    const cw = w * 0.115;
    const cx0 = sx < 0 ? x0 + w * 0.012 : x0 + w - w * 0.012 - cw;
    rrp(ctx, cx0, cy - h * 0.33, cw, h * 0.66, h * 0.03);
    ctx.fillStyle = lg(ctx, cx0, cy, cx0 + cw, cy, [[0, '#B9C3D1'], [0.5, '#8E9AAC'], [1, '#6C788A']]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(70,82,98,0.7)'; ctx.lineWidth = Math.max(0.6, R * 0.03); ctx.stroke();
    if (fine) {
      ctx.strokeStyle = 'rgba(240,244,249,0.5)'; ctx.lineWidth = Math.max(0.6, R * 0.025);
      ctx.beginPath(); ctx.moveTo(cx0 + cw * 0.5, cy - h * 0.28); ctx.lineTo(cx0 + cw * 0.5, cy + h * 0.28); ctx.stroke();
    }
  }

  /* 중앙 서비스 패널 */
  rrp(ctx, cx - w * 0.30, cy - h * 0.40, w * 0.60, h * 0.80, h * 0.05);
  ctx.fillStyle = lg(ctx, cx, cy - h * 0.4, cx, cy + h * 0.4, [[0, '#FFFFFF'], [1, '#E8EDF3']]);
  ctx.fill();
  ctx.strokeStyle = 'rgba(150,162,180,0.85)'; ctx.lineWidth = Math.max(0.7, R * 0.035); ctx.stroke();

  /* 중앙 필터 그릴 (수직 슬래트) */
  const gx = cx - w * 0.155, gy = cy - h * 0.27, gw = w * 0.31, gh = h * 0.54;
  rrp(ctx, gx, gy, gw, gh, h * 0.03);
  ctx.fillStyle = lg(ctx, gx, cy, gx + gw, cy, [[0, '#262D38'], [1, '#12171E']]);
  ctx.fill();
  ctx.save(); rrp(ctx, gx, gy, gw, gh, h * 0.03); ctx.clip();
  const n = Math.max(4, Math.min(9, Math.round(w / 26)));
  ctx.strokeStyle = 'rgba(232,238,246,0.9)'; ctx.lineWidth = Math.max(0.7, (gw / n) * 0.20);
  ctx.beginPath();
  for (let i = 1; i < n; i++) { const xx = gx + gw * i / n; ctx.moveTo(xx, gy); ctx.lineTo(xx, gy + gh); }
  ctx.stroke();
  ctx.restore();

  /* 상·하 토출 슬롯 */
  for (const sy of [-1, 1]) {
    rrp(ctx, cx - w * 0.24, cy + sy * h * 0.455 - h * 0.045, w * 0.48, h * 0.09, h * 0.04);
    ctx.fillStyle = DARK_SLOT; ctx.fill();
  }
}

/* ─────────────── 벽걸이 (슬림 화이트 바디 · 상단 토출 · 전면 루버) ─────────────── */
function drawWall(ctx, cx, cy, w, h, o) {
  const R = h / 2;
  const x0 = cx - w / 2, y0 = cy - h / 2;
  const lw = Math.max(0.8, Math.min(2.0, R * 0.06));

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, x0, y0, w, h, h * 0.24);
  ctx.fillStyle = lg(ctx, cx, y0, cx, y0 + h, WHITE);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(116,128,146,0.62)'; ctx.lineWidth = lw; ctx.stroke();

  /* 상단 토출 슬롯 */
  rrp(ctx, cx - w * 0.44, cy - h * 0.42, w * 0.88, h * 0.17, h * 0.06);
  ctx.fillStyle = DARK_SLOT; ctx.fill();

  /* 전면 패널 + 루버 */
  rrp(ctx, cx - w * 0.42, cy - h * 0.13, w * 0.84, h * 0.50, h * 0.12);
  ctx.fillStyle = '#F8FAFD'; ctx.fill();
  ctx.strokeStyle = 'rgba(158,170,186,0.85)'; ctx.lineWidth = Math.max(0.7, R * 0.04); ctx.stroke();
  ctx.strokeStyle = 'rgba(120,132,150,0.65)'; ctx.lineWidth = Math.max(0.7, R * 0.035);
  ctx.beginPath();
  for (let i = 1; i <= 3; i++) { const yy = cy - h * 0.13 + h * 0.50 * i / 4; ctx.moveTo(cx - w * 0.36, yy); ctx.lineTo(cx + w * 0.30, yy); }
  ctx.stroke();
  ctx.beginPath(); ctx.arc(cx + w * 0.355, cy + h * 0.12, Math.max(1, h * 0.055), 0, TAU); ctx.fillStyle = 'rgba(125,211,252,0.9)'; ctx.fill();
}

/* ─────────────── 실외기 ODU (실버 메탈릭 · 듀얼 팬 그릴 · 루버 핀) ─────────────── */
function drawOdu(ctx, cx, cy, w, h, o) {
  const R = Math.min(w, h) / 2;
  const x0 = cx - w / 2, y0 = cy - h / 2;
  const lw = Math.max(1, Math.min(2.6, R * 0.03));
  const fine = R >= 16;
  const vert = h > w;

  shadowOn(ctx, o.sel, R * 2);
  rrp(ctx, x0, y0, w, h, R * 0.08);
  ctx.fillStyle = lg(ctx, cx, y0, cx, y0 + h, o.sel ? [[0, '#F2F8FF'], [0.5, '#C8DAEE'], [1, '#86A0BA']] : METAL);
  ctx.fill();
  shadowOff(ctx);
  ctx.strokeStyle = 'rgba(84,98,118,0.8)'; ctx.lineWidth = lw; ctx.stroke();

  /* 내부 패널 라인 */
  rrp(ctx, x0 + w * 0.035, y0 + h * 0.055, w * 0.93, h * 0.89, R * 0.05);
  ctx.strokeStyle = 'rgba(96,110,130,0.55)'; ctx.lineWidth = Math.max(0.7, R * 0.02); ctx.stroke();

  /* 듀얼 팬 (긴 축 방향) */
  const fr = Math.min(w, h) * 0.335;
  const f1 = vert ? { x: cx, y: cy - h * 0.235 } : { x: cx - w * 0.235, y: cy };
  const f2 = vert ? { x: cx, y: cy + h * 0.235 } : { x: cx + w * 0.235, y: cy };
  for (const f of [f1, f2]) {
    ctx.beginPath(); ctx.arc(f.x, f.y, fr, 0, TAU);
    ctx.fillStyle = lg(ctx, f.x, f.y - fr, f.x, f.y + fr, [[0, '#3E4856'], [1, '#12171E']]);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,72,88,0.9)'; ctx.lineWidth = Math.max(0.8, fr * 0.05); ctx.stroke();
    /* 팬 블레이드 */
    if (fine) {
      ctx.save(); ctx.beginPath(); ctx.arc(f.x, f.y, fr * 0.94, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(196,208,224,0.34)';
      for (let i = 0; i < 7; i++) {
        ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(i * TAU / 7);
        ctx.beginPath(); ctx.ellipse(fr * 0.52, fr * 0.10, fr * 0.36, fr * 0.115, 0.42, 0, TAU); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }
    /* 가드 링 */
    ctx.strokeStyle = 'rgba(214,224,238,0.78)'; ctx.lineWidth = Math.max(0.7, fr * 0.045);
    for (const rf of [0.97, 0.68, 0.40]) { ctx.beginPath(); ctx.arc(f.x, f.y, fr * rf, 0, TAU); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(f.x, f.y, fr * 0.16, 0, TAU); ctx.fillStyle = '#DCE4EF'; ctx.fill();
    ctx.strokeStyle = 'rgba(80,94,112,0.8)'; ctx.lineWidth = Math.max(0.6, fr * 0.03); ctx.stroke();
  }

  /* 코너 볼트 */
  if (fine) {
    ctx.fillStyle = 'rgba(84,98,118,0.75)';
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath(); ctx.arc(cx + sx * w * 0.435, cy + sy * h * 0.415, Math.max(0.9, R * 0.028), 0, TAU); ctx.fill();
    }
  }
  /* 긴 변 토출 루버 (외곽 짧은 쪽 반대편) */
  if (fine) {
    ctx.strokeStyle = 'rgba(96,110,130,0.55)'; ctx.lineWidth = Math.max(0.6, R * 0.018);
    ctx.beginPath();
    if (!vert) for (let i = 0; i < 6; i++) { const yy = cy - h * 0.30 + i * h * 0.12; ctx.moveTo(x0 + w * 0.045, yy); ctx.lineTo(x0 + w * 0.075, yy); }
    else for (let i = 0; i < 6; i++) { const xx = cx - w * 0.30 + i * w * 0.12; ctx.moveTo(xx, y0 + h * 0.045); ctx.lineTo(xx, y0 + h * 0.075); }
    ctx.stroke();
  }
}

/* ─────────────── 공용 진입점: 화이트 탑뷰 제품 심볼 (Canvas) ─────────────── */
export function drawProductTop(ctx, o) {
  const { type, cx, cy, w, h } = o;
  if (!(w > 0) || !(h > 0)) return;
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (type === 'round') drawRound(ctx, cx, cy, w, h, o);
  else if (type === '2way') draw2way(ctx, cx, cy, w, h, o);
  else if (type === '1way') draw1way(ctx, cx, cy, w, h, o);
  else if (type === 'duct') drawDuct(ctx, cx, cy, w, h, o);
  else if (type === 'wall') drawWall(ctx, cx, cy, w, h, o);
  else if (type === 'odu') drawOdu(ctx, cx, cy, w, h, o);
  else draw4way(ctx, cx, cy, w, h, o);
  ctx.restore();
  /* 선택 시 시안 글로우 외곽선 */
  if (o.sel) {
    ctx.save();
    ctx.strokeStyle = 'rgba(125,211,252,0.95)'; ctx.lineWidth = Math.max(1.6, Math.min(w, h) * 0.035);
    ctx.shadowColor = 'rgba(56,189,248,0.9)'; ctx.shadowBlur = Math.max(10, Math.min(w, h) * 0.22);
    if (type === 'round') { ctx.beginPath(); ctx.arc(cx, cy, Math.min(w, h) / 2 + 2, 0, TAU); ctx.stroke(); }
    else rrp(ctx, cx - w / 2 - 2, cy - h / 2 - 2, w + 4, h + 4, Math.min(w, h) * (type === '1way' || type === 'wall' ? 0.24 : type === '2way' ? 0.17 : 0.1)); ctx.stroke();
    ctx.restore();
  }
}

/* ─────────────── 기류 토출 화살표 (파란색) ─────────────── */
export function drawAirflow(ctx, o) {
  const { type, cx, cy, w, h } = o;
  if (!['4way', '2way', '1way', 'round'].includes(type)) return;
  const fs = o.fs || 10;
  const gap = Math.max(2.2, fs * 0.26);
  const len = Math.max(4.2, Math.min(fs * 1.05, Math.min(w, h) * 0.30));
  ctx.save();
  ctx.strokeStyle = 'rgba(96,165,250,0.92)'; ctx.lineWidth = Math.max(1.3, fs * 0.20);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const chev = (x, y, dx, dy) => {
    const px = -dy, py = dx;
    ctx.beginPath();
    ctx.moveTo(x - dx * len * 0.55 + px * len * 0.60, y - dy * len * 0.55 + py * len * 0.60);
    ctx.lineTo(x + dx * len * 0.45, y + dy * len * 0.45);
    ctx.lineTo(x - dx * len * 0.55 - px * len * 0.60, y - dy * len * 0.55 - py * len * 0.60);
    ctx.stroke();
  };
  if (type === '4way') {
    const hw = w / 2 + gap + len / 2, hh = h / 2 + gap + len / 2;
    const d = Math.min(w, h) * 0.19;
    for (const t of [-d, d]) {
      chev(cx + t, cy - hh, 0, -1); chev(cx + t, cy + hh, 0, 1);
      chev(cx - hw, cy + t, -1, 0); chev(cx + hw, cy + t, 1, 0);
    }
  } else if (type === '2way') {
    const hh = h / 2 + gap + len / 2;
    for (const t of [-0.30, 0, 0.30]) {
      chev(cx + t * w, cy - hh, 0, -1); chev(cx + t * w, cy + hh, 0, 1);
    }
  } else if (type === '1way') {
    const hh = h / 2 + gap + len / 2;
    for (const t of [-0.32, 0, 0.32]) chev(cx + t * w, cy + hh, 0, 1);
  } else if (type === 'round') {
    const r = Math.min(w, h) / 2 + gap + len * 0.55;
    for (let i = 0; i < 8; i++) {
      const a = i * TAU / 8 + Math.PI / 8;
      chev(cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a), Math.sin(a));
    }
  }
  ctx.restore();
}

/* =====================================================================
   미니 SVG 아이콘 (계통도/배선도 박스 내장 · 도구 버튼 · 스케줄용)
   — id 없는 플랫 벡터(무로고), viewBox 좌표계 기준
   ===================================================================== */
function glyphInner(type) {
  const W = '#F4F7FB', S = '#A9B5C6', D = '#1F2530', M = '#7D8998';
  switch (type) {
    case '2way': return {
      vb: [72, 36],
      body: `<rect x="1.5" y="3" width="69" height="30" rx="5.5" fill="${W}" stroke="${S}" stroke-width="1.6"/>`
        + `<rect x="8" y="6.2" width="56" height="4.6" rx="2.2" fill="#3A4351"/>`
        + `<rect x="8" y="25.2" width="56" height="4.6" rx="2.2" fill="#3A4351"/>`
        + `<rect x="9" y="12.4" width="54" height="11.2" rx="1.8" fill="#1F2530"/>`
        + `<path d="M9.6 15.2H62.4 M9.6 18H62.4 M9.6 20.8H62.4 M27 12.4V23.6 M45 12.4V23.6" stroke="#E8EEF6" stroke-width="0.95"/>`
    };
    case '1way': return {
      vb: [72, 28],
      body: `<rect x="1.5" y="3" width="69" height="22" rx="5" fill="${W}" stroke="${S}" stroke-width="1.6"/>`
        + `<rect x="16" y="5.2" width="40" height="5" rx="1.6" fill="#FFFFFF" stroke="#C3CDDA" stroke-width="0.9"/>`
        + `<rect x="7.5" y="12" width="57" height="10.2" rx="2.4" fill="#E9EEF5" stroke="#B9C4D2" stroke-width="0.9"/>`
        + `<path d="M10.5 14.4H61.5 M10.5 16.9H61.5 M10.5 19.4H61.5" stroke="#4F5967" stroke-width="1.35" stroke-linecap="round"/>`
    };
    case 'round': return {
      vb: [64, 64],
      body: `<rect x="3" y="3" width="58" height="58" rx="13" fill="${W}" stroke="${S}" stroke-width="1.6"/>`
        + `<circle cx="32" cy="32" r="24.5" fill="none" stroke="#141920" stroke-width="4.6"/>`
        + `<circle cx="32" cy="32" r="20.8" fill="#FFFFFF" stroke="#B9C4D2" stroke-width="0.8"/>`
        + `<circle cx="32" cy="32" r="14.6" fill="#1D232D"/>`
        + `<path d="M19.2 26.4H44.8 M17.8 32H46.2 M19.2 37.6H44.8 M25.4 20.6L38.6 43.4 M38.6 20.6L25.4 43.4 M21.4 23.2L42.6 40.8 M42.6 23.2L21.4 40.8" stroke="#EEF3F9" stroke-width="1.25"/>`
        + `<circle cx="32" cy="7.5" r="1.5" fill="#0D1117"/>`
    };
    case 'duct': return {
      vb: [72, 40],
      body: `<rect x="2" y="4" width="68" height="32" rx="3.5" fill="#E3E8F0" stroke="${S}" stroke-width="1.5"/>`
        + `<rect x="3.2" y="10" width="8" height="20" rx="1.5" fill="${M}"/><rect x="60.8" y="10" width="8" height="20" rx="1.5" fill="${M}"/>`
        + `<rect x="15" y="7.5" width="42" height="25" rx="2.5" fill="#FBFCFE" stroke="#B3BFCE" stroke-width="1.1"/>`
        + `<rect x="26" y="11.5" width="20" height="17" rx="1.5" fill="${D}"/>`
        + `<path d="M30 11.5V28.5 M34 11.5V28.5 M38 11.5V28.5 M42 11.5V28.5" stroke="#E8EEF6" stroke-width="0.95"/>`
    };
    case 'wall': return {
      vb: [72, 26],
      body: `<rect x="2" y="3" width="68" height="20" rx="5" fill="${W}" stroke="${S}" stroke-width="1.6"/>`
        + `<rect x="6" y="5.2" width="60" height="4" rx="1.6" fill="#3A4351"/>`
        + `<rect x="8" y="11" width="52" height="9" rx="2.4" fill="#FAFCFE" stroke="#B9C4D2" stroke-width="0.9"/>`
        + `<path d="M12 13.6H52 M12 15.8H52 M12 18H52" stroke="#8A96A6" stroke-width="0.8"/><circle cx="62.5" cy="15.5" r="1.4" fill="#7DD3FC"/>`
    };
    case 'odu': return {
      vb: [72, 40],
      body: `<rect x="2" y="5" width="68" height="30" rx="3.5" fill="#DCE3EC" stroke="#8E9AAC" stroke-width="1.5"/>`
        + `<rect x="4.5" y="7.5" width="63" height="25" rx="2.5" fill="none" stroke="#A9B5C6" stroke-width="0.9"/>`
        + `<circle cx="21.5" cy="20" r="9.4" fill="#232A35" stroke="#8E9AAC" stroke-width="0.9"/><circle cx="21.5" cy="20" r="5.6" fill="none" stroke="#D6E0EC" stroke-width="0.9"/><circle cx="21.5" cy="20" r="1.6" fill="#DCE4EF"/>`
        + `<circle cx="50.5" cy="20" r="9.4" fill="#232A35" stroke="#8E9AAC" stroke-width="0.9"/><circle cx="50.5" cy="20" r="5.6" fill="none" stroke="#D6E0EC" stroke-width="0.9"/><circle cx="50.5" cy="20" r="1.6" fill="#DCE4EF"/>`
        + `<path d="M17 17L25.5 23M26 17L17.5 23M46 17L54.5 23M55 17L46.5 23" stroke="#C8D4E2" stroke-width="0.9"/>`
    };
    case '4way':
    default: return {
      vb: [64, 64],
      body: `<rect x="3" y="3" width="58" height="58" rx="13" fill="${W}" stroke="${S}" stroke-width="1.6"/>`
        + `<rect x="12" y="12" width="40" height="40" rx="7" fill="#FFFFFF" stroke="#B9C4D2" stroke-width="1.1"/>`
        + `<path d="M4.5 4.5L12 12 M59.5 4.5L52 12 M59.5 59.5L52 52 M4.5 59.5L12 52 M32 4V12 M32 60V52 M4 32H12 M60 32H52" stroke="#B9C4D2" stroke-width="1"/>`
        + `<rect x="20" y="5.6" width="24" height="4.2" rx="2" fill="#2C3440"/><rect x="20" y="54.2" width="24" height="4.2" rx="2" fill="#2C3440"/>`
        + `<rect x="5.6" y="20" width="4.2" height="24" rx="2" fill="#2C3440"/><rect x="54.2" y="20" width="4.2" height="24" rx="2" fill="#2C3440"/>`
        + `<rect x="16.5" y="16.5" width="31" height="31" rx="3" fill="#1C222B"/>`
        + `<path d="M22 16.5V47.5 M27.2 16.5V47.5 M32.4 16.5V47.5 M37.6 16.5V47.5 M42.8 16.5V47.5 M16.5 22H47.5 M16.5 27.2H47.5 M16.5 32.4H47.5 M16.5 37.6H47.5 M16.5 42.8H47.5" stroke="#EDF2F8" stroke-width="1.35"/>`
    };
  }
}

/* 독립형 미니 SVG (버튼용 · HTML 삽입) */
export function productMiniSvg(type, opt = {}) {
  const g = glyphInner(type);
  const cls = opt.cls ? ` class="${opt.cls}"` : '';
  return `<svg${cls} viewBox="0 0 ${g.vb[0]} ${g.vb[1]}" aria-hidden="true" focusable="false" preserveAspectRatio="xMidYMid meet">${g.body}</svg>`;
}

/* 계통도 내장형 중첩 SVG (x,y,w,h 배치 · 외부 SVG 안에 삽입) */
export function productGlyphSvg(type, x, y, w, h) {
  const g = glyphInner(type);
  return `<svg x="${(+x).toFixed(1)}" y="${(+y).toFixed(1)}" width="${(+w).toFixed(1)}" height="${(+h).toFixed(1)}" viewBox="0 0 ${g.vb[0]} ${g.vb[1]}" preserveAspectRatio="xMidYMid meet" overflow="visible">${g.body}</svg>`;
}

/* 타입별 가로세로 비율 (아이콘 박스 계산용) */
export function glyphAspect(type) {
  const g = glyphInner(type);
  return g.vb[0] / g.vb[1];
}

/* =====================================================================
   에어산출 PRO v4.0 — 3D 아이소메트릭 입체 조감도
   · 평면 도면 벽체를 2.5D 등각투영(Isometric) 입체 벽으로 세움
   · 시스템에어컨: 화이트 실내기·실외기 + 시안/블루 냉매 배관 3D 경로
   · 환기(ERV): 천장형 ERV + 민트(SA/OA) · 오렌지(RA/EA) 입체 덕트 + 공기 흐름
   · 회전(yaw) · 확대(zoom) · 레이어(에어컨/환기) · 화이트/다크 배경
   · 무로고 화이트 인포그래픽 · 2400×1500 PNG 저장
   ===================================================================== */
import { INDOOR_TYPES } from './design.js?v=5';
import { ductModelOf, VENT_COLORS, wallBBox } from './vent.js?v=5';
import { rasterizeSvg } from './schematic.js?v=5';

const FONT = "-apple-system, 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";
function escXml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

export function defaultIsoOpt() { return { yaw: 35, zoom: 1, showAc: true, showVent: true, theme: 'white' }; }

const THEMES = {
  white: {
    bg: '#F8FAFC', bg2: '#EFF3F9', ink: '#0F172A', sub: '#64748B', faint: '#94A3B8',
    floor: '#FFFFFF', floorEdge: '#CBD5E1', floorShadow: '#E2E8F0',
    wall: '#FFFFFF', wallIn: '#F1F5F9', wallEdge: '#94A3B8',
    unit: '#FFFFFF', unitEdge: '#64748B', unitShade: '#E2E8F0',
    ref: '#0EA5E9', ref2: '#0284C7', drain: '#34D399',
    sa: '#14B8A6', oa: '#0D9488', ra: '#F97316', ea: '#EA580C',
    erv: '#0F766E', legBg: 'rgba(255,255,255,0.86)', legLine: '#CBD5E1'
  },
  dark: {
    bg: '#0B1220', bg2: '#0E1728', ink: '#E0F2FE', sub: '#94A3B8', faint: '#64748B',
    floor: '#0E1A2E', floorEdge: '#1E3A5F', floorShadow: '#0A1322',
    wall: '#16233B', wallIn: '#1B2C49', wallEdge: '#3B5A86',
    unit: '#E2E8F0', unitEdge: '#7DD3FC', unitShade: '#94A3B8',
    ref: '#38BDF8', ref2: '#0EA5E9', drain: '#34D399',
    sa: '#2DD4BF', oa: '#14B8A6', ra: '#FB923C', ea: '#F97316',
    erv: '#5EEAD4', legBg: 'rgba(13,22,40,0.88)', legLine: '#1E3A5F'
  }
};

/* 등각투영(Isometric) 빌더 — 화면 좌표계 viewBox 1200×750 */
export function buildIsoSvg({ prims, design, opt = {}, meta = null, forPng = false }) {
  const o = { ...defaultIsoOpt(), ...(opt || {}) };
  if (meta) o.meta = meta;
  const theme = o.theme === 'dark' ? 'dark' : 'white';
  const C = THEMES[theme];
  const VW = 1200, VH = 750;
  const b = wallBBox(prims) || { x0: 0, y0: 0, x1: 20000, y1: 15000 };
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;

  const designVent = design && design.vent && design.vent.result ? design.vent : null;
  const designRes = design && design.result && !design.result.error ? design.result : null;

  /* 장비 외곽까지 포함한 투영 범위 */
  let ex0 = b.x0, ey0 = b.y0, ex1 = b.x1, ey1 = b.y1;
  const acc = (x, y, pad) => { ex0 = Math.min(ex0, x - pad); ex1 = Math.max(ex1, x + pad); ey0 = Math.min(ey0, y - pad); ey1 = Math.max(ey1, y + pad); };
  if (designRes) {
    for (const it of designRes.indoor || []) acc(it.x, it.y, 700);
    if (designRes.odu) acc(designRes.odu.x, designRes.odu.y, 900);
  }
  if (designVent && Array.isArray(designVent.items)) for (const it of designVent.items) acc(it.x, it.y, 900);

  const yaw = (Number(o.yaw) || 0) * Math.PI / 180;
  const ca = Math.cos(yaw), sa = Math.sin(yaw);
  const raw = (x, y, z) => {
    const cx = x - (ex0 + ex1) / 2, cy = y - (ey0 + ey1) / 2;
    const rx = cx * ca - cy * sa, ry = cx * sa + cy * ca;
    return { X: (rx - ry) * 0.866, Y: (rx + ry) * 0.5 - (z || 0) * 0.86 };
  };
  /* fit */
  const cornerPts = [];
  for (const cx of [ex0, ex1]) for (const cy of [ey0, ey1]) for (const cz of [-250, 2600]) cornerPts.push(raw(cx, cy, cz));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of cornerPts) { minX = Math.min(minX, p.X); maxX = Math.max(maxX, p.X); minY = Math.min(minY, p.Y); maxY = Math.max(maxY, p.Y); }
  const area = { x0: 46, x1: 1154, y0: 64, y1: 676 };
  const zoom = Math.max(0.5, Math.min(2, Number(o.zoom) || 1));
  const scale = Math.min((area.x1 - area.x0) / Math.max(1, maxX - minX), (area.y1 - area.y0) / Math.max(1, maxY - minY)) * zoom;
  const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
  const ccx = (area.x0 + area.x1) / 2, ccy = (area.y0 + area.y1) / 2;
  const P = (x, y, z) => { const p = raw(x, y, z); return { X: (p.X - midX) * scale + ccx, Y: (p.Y - midY) * scale + ccy }; };
  const ptStr = (arr) => arr.map(p => `${p.X.toFixed(1)},${p.Y.toFixed(1)}`).join(' ');
  const avgY = (arr) => arr.reduce((s, p) => s + p.Y, 0) / Math.max(1, arr.length);

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VW} ${VH}" class="iso-svg" role="img" aria-label="3D 입체 조감도" font-family="${FONT}">`);
  const bgGrad = `<defs><linearGradient id="isoBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bg}"/><stop offset="1" stop-color="${C.bg2}"/></linearGradient></defs>`;
  out.push(bgGrad);
  out.push(`<rect width="${VW}" height="${VH}" fill="url(#isoBg)"/>`);

  /* 헤더 */
  out.push(`<text x="26" y="30" font-size="23" font-weight="900" fill="${C.ink}" letter-spacing="-0.4">3D 입체 조감도</text>`);
  out.push(`<text x="26" y="48" font-size="11.5" font-weight="800" fill="${C.sub}">ISOMETRIC VIEW · 시스템에어컨 + 환기(ERV) 통합 배치</text>`);
  out.push(`<text x="1174" y="30" text-anchor="end" font-size="12" font-weight="800" fill="${C.sub}">${escXml(o.meta && o.meta.siteName || '현장명 미입력')} · ${escXml(o.meta && o.meta.date || '')}</text>`);
  out.push(`<text x="1174" y="48" text-anchor="end" font-size="10.5" font-weight="800" fill="${C.faint}">${escXml(o.meta && o.meta.company || '다온소프트')} · 에어산출 PRO v4.0 · 참고용 개념도</text>`);

  /* 바닥 슬래브 */
  const slabH = 170;
  const c00 = P(b.x0, b.y0, 0), c10 = P(b.x1, b.y0, 0), c11 = P(b.x1, b.y1, 0), c01 = P(b.x0, b.y1, 0);
  // 그림자
  out.push(`<polygon points="${ptStr([{ X: c00.X + 8, Y: c00.Y + 14 }, { X: c10.X + 8, Y: c10.Y + 14 }, { X: c11.X + 8, Y: c11.Y + 14 }, { X: c01.X + 8, Y: c01.Y + 14 }])}" fill="${C.floorShadow}" opacity="0.8"/>`);
  // 슬래브 옆면 (두꺼운 단면)
  const slabFaces = [
    [P(b.x0, b.y0, 0), P(b.x1, b.y0, 0), P(b.x1, b.y0, -slabH), P(b.x0, b.y0, -slabH)],
    [P(b.x1, b.y0, 0), P(b.x1, b.y1, 0), P(b.x1, b.y1, -slabH), P(b.x1, b.y0, -slabH)],
    [P(b.x1, b.y1, 0), P(b.x0, b.y1, 0), P(b.x0, b.y1, -slabH), P(b.x1, b.y1, -slabH)],
    [P(b.x0, b.y1, 0), P(b.x0, b.y0, 0), P(b.x0, b.y0, -slabH), P(b.x0, b.y1, -slabH)]
  ];
  slabFaces.sort((p, q) => avgY(p) - avgY(q));
  for (const f of slabFaces) out.push(`<polygon points="${ptStr(f)}" fill="${C.floorEdge}" opacity="0.55"/>`);
  out.push(`<polygon points="${ptStr([c00, c10, c11, c01])}" fill="${C.floor}" stroke="${C.floorEdge}" stroke-width="1.4"/>`);

  /* 실내 파티션(저벽) 후보 세그먼트 수집 */
  const innerSegs = [];
  const keyOf = (x1, y1, x2, y2) => `${Math.round(x1 / 50)}_${Math.round(y1 / 50)}_${Math.round(x2 / 50)}_${Math.round(y2 / 50)}`;
  const seenSeg = new Set();
  const pushSeg = (x1, y1, x2, y2) => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 2400 || len > Math.max(bw, bh) * 0.55) return;
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    if (mx < b.x0 + 30 || mx > b.x1 - 30 || my < b.y0 + 30 || my > b.y1 - 30) return;
    // 외곽선 근처 제외
    if (Math.abs(x1 - b.x0) < 80 && Math.abs(x2 - b.x0) < 80) return;
    if (Math.abs(x1 - b.x1) < 80 && Math.abs(x2 - b.x1) < 80) return;
    if (Math.abs(y1 - b.y0) < 80 && Math.abs(y2 - b.y0) < 80) return;
    if (Math.abs(y1 - b.y1) < 80 && Math.abs(y2 - b.y1) < 80) return;
    const k1 = keyOf(x1, y1, x2, y2), k2 = keyOf(x2, y2, x1, y1);
    if (seenSeg.has(k1) || seenSeg.has(k2)) return;
    seenSeg.add(k1);
    innerSegs.push([x1, y1, x2, y2, len]);
  };
  for (const p of prims || []) {
    if (p.type === 'line') pushSeg(p.x1, p.y1, p.x2, p.y2);
    else if (p.type === 'poly') {
      const pts = p.pts || [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], q = (i < pts.length - 1) ? pts[i + 1] : (p.closed ? pts[0] : null);
        if (q) pushSeg(a.x, a.y, q.x, q.y);
      }
    }
  }
  innerSegs.sort((a, c) => c[4] - a[4]);
  const innerList = innerSegs.slice(0, 70);

  /* 벽체 그리기 (뒤→앞 정렬) */
  const wallFaces = [];
  const wallHOuter = Math.max(1200, Math.min(2200, Math.max(bw, bh) * 0.075));
  const wallHInner = wallHOuter * 0.58;
  const addWall = (x1, y1, x2, y2, h, outer) => {
    const quad = [P(x1, y1, 0), P(x2, y2, 0), P(x2, y2, h), P(x1, y1, h)];
    wallFaces.push({ quad, outer, h });
  };
  addWall(b.x0, b.y0, b.x1, b.y0, wallHOuter, true);
  addWall(b.x1, b.y0, b.x1, b.y1, wallHOuter, true);
  addWall(b.x1, b.y1, b.x0, b.y1, wallHOuter, true);
  addWall(b.x0, b.y1, b.x0, b.y0, wallHOuter, true);
  for (const [x1, y1, x2, y2] of innerList) addWall(x1, y1, x2, y2, wallHInner, false);
  wallFaces.sort((p, q) => avgY(p.quad) - avgY(q.quad));
  for (const w of wallFaces) {
    const op = w.outer ? 0.88 : 0.62;
    out.push(`<polygon points="${ptStr(w.quad)}" fill="${w.outer ? C.wall : C.wallIn}" fill-opacity="${op}" stroke="${C.wallEdge}" stroke-width="${w.outer ? 1.3 : 0.8}" stroke-linejoin="round"/>`);
  }

  /* 3D 박스 헬퍼 */
  const box3D = (cx, cy, w, d, z0, z1, fill, stroke, sw = 1.1) => {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - d / 2, y1 = cy + d / 2;
    const faces = [
      [P(x0, y0, z1), P(x1, y0, z1), P(x1, y0, z0), P(x0, y0, z0)],
      [P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0), P(x1, y0, z0)],
      [P(x1, y1, z1), P(x0, y1, z1), P(x0, y1, z0), P(x1, y1, z0)],
      [P(x0, y1, z1), P(x0, y0, z1), P(x0, y0, z0), P(x0, y1, z0)]
    ];
    faces.sort((p, q) => avgY(p) - avgY(q));
    let s = '';
    for (const f of faces) s += `<polygon points="${ptStr(f)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    const top = [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)];
    s += `<polygon points="${ptStr(top)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
    return s;
  };

  /* 폴리라인 3D (덕트·배관) */
  const poly3D = (pts, z, color, width, opacity = 1) => {
    if (!pts || pts.length < 2) return '';
    const pstr = pts.map(p => { const q = P(p.x, p.y, z); return `${q.X.toFixed(1)},${q.Y.toFixed(1)}`; }).join(' ');
    return `<polyline points="${pstr}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`;
  };

  /* ── 에어컨 (시스템에어컨) ── */
  if (o.showAc && designRes) {
    const r = designRes;
    let ac = '';
    ac += `<g opacity="0.98">`;
    for (const poly of r.routes.refMain || []) ac += poly3D(poly, 2260, C.ref2, 5.2, 0.85);
    for (const poly of r.routes.refMain || []) ac += poly3D(poly, 2260, C.ref, 3.6, 1);
    for (const poly of r.routes.refBranch || []) ac += poly3D(poly, 2260, C.ref, 2.6, 1);
    ac += `</g>`;
    // 실내기 (천장 매립 화이트 탑뷰 박스)
    for (const it of r.indoor || []) {
      const t = INDOOR_TYPES[it.type] || INDOOR_TYPES['4way'];
      const w = Math.max(700, t.size[0] * 0.72), d = Math.max(700, t.size[1] * 0.72);
      ac += box3D(it.x, it.y, w, d, 2150, 2330, C.unit, C.ref, 1.3);
      // 토출 방향 표시 (작은 화살표 4방향)
      const ce = P(it.x, it.y, 2340);
      const rr = Math.max(3, w * 0.25 * scale);
      ac += `<path d="M${(ce.X - rr).toFixed(1)} ${ce.Y.toFixed(1)} L${(ce.X + rr).toFixed(1)} ${ce.Y.toFixed(1)} M${ce.X.toFixed(1)} ${(ce.Y - rr * 0.6).toFixed(1)} L${ce.X.toFixed(1)} ${(ce.Y + rr * 0.6).toFixed(1)}" stroke="${C.ref}" stroke-width="1" opacity="0.7"/>`;
    }
    // 실외기 ODU
    if (r.odu) {
      ac += box3D(r.odu.x, r.odu.y, 1150, 520, 0, 1350, C.unit, C.unitEdge, 1.3);
      const ce = P(r.odu.x, r.odu.y, 1360);
      ac += `<text x="${ce.X.toFixed(1)}" y="${(ce.Y - 5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="900" fill="${C.sub}">ODU ${r.odu.hp}HP</text>`;
    }
    out.push(`<g>${ac}</g>`);
  }

  /* ── 환기 (ERV) ── */
  if (o.showVent && designVent) {
    const v = designVent, r = v.result;
    let vt = '';
    // 덕트 (천장 높이)
    for (const poly of r.routes.oa.polys || []) vt += poly3D(poly, 2250, C.oa, 3.8, 0.95);
    for (const poly of r.routes.ea.polys || []) vt += poly3D(poly, 2250, C.ea, 3.8, 0.95);
    for (const poly of r.routes.sa.polys || []) vt += poly3D(poly, 2250, C.sa, 4.2, 1);
    for (const poly of r.routes.ra.polys || []) vt += poly3D(poly, 2250, C.ra, 4.2, 1);
    // ERV 본체
    for (const it of v.items || []) {
      if (it.kind === 'erv') {
        const M = ductModelOf(Number(it.cmh) || r.selModel);
        vt += box3D(it.x, it.y, M.size[0] * 0.85, M.size[1] * 0.85, 2040, 2280, C.unit, C.erva || C.erv, 1.6);
        const ce = P(it.x, it.y, 2290);
        vt += `<text x="${ce.X.toFixed(1)}" y="${(ce.Y - 6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="900" fill="${C.erv}">ERV ${M.cmh} CMH</text>`;
      }
    }
    // 디퓨저 + 공기 흐름 화살표
    for (const it of v.items || []) {
      if (it.kind === 'sa' || it.kind === 'ra') {
        const isSa = it.kind === 'sa';
        const col = isSa ? C.sa : C.ra;
        const rad = Math.max(260, 280);
        const pts = [];
        for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; pts.push(P(it.x + Math.cos(a) * rad, it.y + Math.sin(a) * rad, 2250)); }
        vt += `<polygon points="${ptStr(pts)}" fill="${col}" fill-opacity="0.28" stroke="${col}" stroke-width="1.6"/>`;
        // 공기 흐름 화살표 (SA: 아래로 토출 / RA: 위로 흡입)
        const a = P(it.x, it.y, 2220), bpt = P(it.x, it.y, isSa ? 1500 : 1680);
        const dir = isSa ? 1 : -1;
        vt += `<line x1="${a.X.toFixed(1)}" y1="${a.Y.toFixed(1)}" x2="${bpt.X.toFixed(1)}" y2="${bpt.Y.toFixed(1)}" stroke="${col}" stroke-width="2" stroke-dasharray="4 3" opacity="0.9"/>`;
        const ang = Math.atan2((bpt.Y - a.Y) * dir, (bpt.X - a.X) * dir);
        const hx = bpt.X + Math.cos(ang) * 7 * dir, hy = bpt.Y + Math.sin(ang) * 7 * dir;
        vt += `<path d="M${hx.toFixed(1)} ${hy.toFixed(1)} l${(-Math.cos(ang - 0.5) * 8 * dir).toFixed(1)} ${(-Math.sin(ang - 0.5) * 8 * dir).toFixed(1)} M${hx.toFixed(1)} ${hy.toFixed(1)} l${(-Math.cos(ang + 0.5) * 8 * dir).toFixed(1)} ${(-Math.sin(ang + 0.5) * 8 * dir).toFixed(1)}" stroke="${col}" stroke-width="2" fill="none" stroke-linecap="round"/>`;
      } else if (it.kind === 'oa' || it.kind === 'ea') {
        const col = it.kind === 'oa' ? C.oa : C.ea;
        vt += box3D(it.x, it.y, 1000, 260, 1700, 2100, C.unit, col, 1.4);
        const ce = P(it.x, it.y, 2140);
        vt += `<text x="${ce.X.toFixed(1)}" y="${(ce.Y - 5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="900" fill="${col}">${it.kind === 'oa' ? 'OA 외기' : 'EA 배기'}</text>`;
      }
    }
    out.push(`<g>${vt}</g>`);
  }

  if (!designRes && !designVent) {
    out.push(`<text x="600" y="360" text-anchor="middle" font-size="16" font-weight="800" fill="${C.sub}">평면 배치(에어컨) · 환기 배치를 실행하면 3D 조감도가 생성됩니다.</text>`);
  }

  /* 범례 (하단) */
  const items = [
    ['box', C.unit, C.ref, '실내기 (천장)'], ['box', C.unit, C.unitEdge, '실외기 ODU'],
    ['line', C.ref, C.ref2, '냉매 배관'], ['box', C.unit, C.erv, '전열교환기 ERV'],
    ['line', C.sa, C.sa, '급기·외기 SA·OA'], ['line', C.ra, C.ra, '환기·배기 RA·EA']
  ];
  out.push(`<rect x="26" y="692" width="${VW - 52}" height="40" rx="10" fill="${C.legBg}" stroke="${C.legLine}" stroke-width="1"/>`);
  items.forEach((g, i) => {
    const x = 44 + i * 186, y = 712;
    if (g[0] === 'box') out.push(`<rect x="${x}" y="${y - 7}" width="20" height="13" rx="2" fill="${g[1]}" stroke="${g[2]}" stroke-width="1.6"/>`);
    else out.push(`<line x1="${x}" y1="${y}" x2="${x + 22}" y2="${y}" stroke="${g[1]}" stroke-width="3.6" stroke-linecap="round"/>`);
    out.push(`<text x="${x + 28}" y="${y + 4}" font-size="11" font-weight="800" fill="${C.ink}">${g[3]}</text>`);
  });
  out.push(`</svg>`);
  return out.join('');
}

/* 2400×1500 PNG 래스터화 */
export async function renderIsoPng({ prims, design, opt = {}, meta = null }) {
  const svg = buildIsoSvg({ prims, design, opt: { ...opt, theme: opt.theme || 'white' }, meta: meta || opt.meta || null, forPng: true });
  const cv = await rasterizeSvg(svg, 2400, 1500);
  return cv;
}
export async function renderIsoPngBlob(args) {
  const cv = await renderIsoPng(args);
  return await new Promise(res => cv.toBlob(b => res(b), 'image/png'));
}

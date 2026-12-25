/* =====================================================================
   에어산출 PRO v4.0 — 층 슬리브 도면 · 표준 단면도
   · 평면 배치(ODU 냉매·드레인 입상 PS) + 환기(OA/EA 벽체 관통) 자동 추출
   · 슬리브 속성(번호·구분·용도·규격·기준선 대비 X/Y m)
   · 코어타공·방화실링 자동 집계 → 자재 산출 연동
   · 벡터 SVG 표준 단면도 2종 (슬래브 관통 / 벽체 관통)
   · 슬리브 평면 PNG 시트 (2400×1500)
   ===================================================================== */
import { ITEM_MAP, roundQty } from './takeoff.js?v=5';
import { computePrimsBBox, drawPrims } from './design.js?v=5';
import { rasterizeSvg } from './schematic.js?v=5';

const FONT = "-apple-system, 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";

export const SLEEVE_TYPES = [
  { id: 'slab', label: '슬래브 관통' },
  { id: 'wall', label: '벽체 관통' }
];
export const SLEEVE_USES = [
  { id: 'ref', label: '냉매/드레인', short: '냉매·드레인', color: '#38BDF8' },
  { id: 'oa', label: '환기 OA', short: '환기 OA', color: '#2DD4BF' },
  { id: 'ea', label: '환기 EA', short: '환기 EA', color: '#FB923C' }
];
export const SLEEVE_SPECS = ['100A', '125A', '150A', '200A'];
export const sleeveUseMeta = (u) => SLEEVE_USES.find(x => x.id === u) || SLEEVE_USES[0];
export const sleeveTypeLabel = (t) => (SLEEVE_TYPES.find(x => x.id === t) || SLEEVE_TYPES[0]).label;

export const SLEEVE_NOTICE = '슬리브 구경·코어타공·방화실링은 구조·소방 기준과 현장 여건 확인 후 확정하세요. 방화 구획 관통부는 내화충전 구조 인증 제품을 사용해야 합니다.';

export function freshSleeveState() {
  return { items: [], tool: 'pan', seq: 0, selectedId: null };
}

function nextNo(s) { s.seq = (s.seq || 0) + 1; return 'SL-' + s.seq; }
export function addSleeve(s, o) {
  const it = { id: 'sl' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), no: o.no || nextNo(s), type: o.type || 'slab', use: o.use || 'ref', spec: o.spec || '125A', x: Math.round(o.x), y: Math.round(o.y), src: o.src || '수동 추가' };
  s.items.push(it);
  return it;
}

/* ───────────── 평면 기반 자동 추출 ───────────── */
export function autoExtractSleeves(design) {
  const s = design.sleeves || (design.sleeves = freshSleeveState());
  s.items = []; s.seq = 0; s.selectedId = null;
  const r = design.result;
  if (r && !r.error && r.odu) {
    addSleeve(s, { type: 'slab', use: 'ref', spec: '125A', x: r.odu.x, y: r.odu.y, src: 'PS 냉매·드레인 입상 (ODU)' });
  }
  const v = design.vent;
  if (v && Array.isArray(v.items)) {
    const oas = v.items.filter(i => i.kind === 'oa');
    const eas = v.items.filter(i => i.kind === 'ea');
    for (const it of oas) addSleeve(s, { type: 'wall', use: 'oa', spec: '200A', x: it.x, y: it.y, src: 'ERV 외기(OA) 벽체 관통' });
    for (const it of eas) addSleeve(s, { type: 'wall', use: 'ea', spec: '150A', x: it.x, y: it.y, src: 'ERV 배기(EA) 벽체 관통' });
  }
  return s.items;
}

export function sleeveStats(sleeves) {
  const items = (sleeves && sleeves.items) || [];
  const by = { slab: 0, wall: 0, ref: 0, oa: 0, ea: 0, spec: { '100A': 0, '125A': 0, '150A': 0, '200A': 0 } };
  for (const it of items) {
    by[it.type] = (by[it.type] || 0) + 1;
    by[it.use] = (by[it.use] || 0) + 1;
    by.spec[it.spec] = (by.spec[it.spec] || 0) + 1;
  }
  return { total: items.length, slab: by.slab, wall: by.wall, ref: by.ref, oa: by.oa, ea: by.ea, spec: by.spec, coreHoles: items.length, fireSeals: items.length };
}

/* ───────────── 자재 산출 연동 행 ───────────── */
export function buildSleeveRows(sleeves, state) {
  const items = (sleeves && sleeves.items) || [];
  if (!items.length) return [];
  const st = sleeveStats(sleeves);
  const prices = (state && state.prices) || {};
  const rows = [];
  const push = (id, pure, formula) => {
    const def = ITEM_MAP[id]; if (!def) return;
    const pr = prices[id] || {};
    const matPrice = Number(pr.mat !== undefined ? pr.mat : def.mat) || 0;
    const laborPrice = Number(pr.labor !== undefined ? pr.labor : def.labor) || 0;
    const lossPct = 0;
    const qty = roundQty(pure, def.unit);
    if (!(Number(pure) > 0) || !(qty > 0)) return;
    rows.push({
      id, group: def.group, name: def.name, spec: def.spec, unit: def.unit,
      pure: Math.round(pure * 100) / 100, loss: lossPct, qty, matPrice, laborPrice,
      matAmt: Math.round(qty * matPrice), laborAmt: Math.round(qty * laborPrice),
      formula: formula || '', disc: ''
    });
  };
  if (st.slab) push('sl_slab', st.slab, `슬래브 관통 ${st.slab}개소 (PS 입상 등)`);
  if (st.wall) push('sl_wall', st.wall, `벽체 관통 ${st.wall}개소 (환기 OA/EA 루버 등)`);
  if (st.coreHoles) push('sl_core', st.coreHoles, `슬리브 ${st.total}개소 자동 집계 (슬래브 ${st.slab} + 벽체 ${st.wall})`);
  if (st.fireSeals) push('sl_fire', st.fireSeals, `슬리브 ${st.total}개소 관통부 방화실링 자동 집계`);
  return rows;
}

/* ───────────── 기준선 대비 좌표(m) ───────────── */
export function datumOf(prims, design) {
  let b = null;
  try { b = computePrimsBBox(prims); } catch (e) { b = null; }
  if (!b) b = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  let x0 = b.x0, y0 = b.y0;
  const items = (design && design.sleeves && design.sleeves.items) || [];
  for (const it of items) { x0 = Math.min(x0, it.x); y0 = Math.min(y0, it.y); }
  return { x0, y0 };
}

/* ───────────── 캔버스 드로잉 ───────────── */
export function drawSleeveCanvas(ctx, tf, design, opt = {}) {
  const s = design && design.sleeves;
  if (!s) return;
  const S = tf.scale;
  const fontPx = opt.fontPx || 10.5;
  const datum = datumOf(opt.prims || [], design);
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  /* 기준선 (0,0) 표시 */
  const DX = tf.sx(datum.x0), DY = tf.sy(datum.y0);
  ctx.strokeStyle = 'rgba(148,163,184,0.85)'; ctx.lineWidth = 1.2; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(DX, DY); ctx.lineTo(DX + 26, DY); ctx.moveTo(DX, DY); ctx.lineTo(DX, DY - 26); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(DX, DY, 3.2, 0, Math.PI * 2); ctx.fillStyle = '#CBD5E1'; ctx.fill();
  ctx.font = `800 ${Math.max(8, fontPx - 1.5)}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  ctx.fillStyle = '#CBD5E1'; ctx.fillText('기준선 (0,0)', DX + 8, DY - 8);

  for (const it of s.items) {
    const X = tf.sx(it.x), Y = tf.sy(it.y);
    const meta = sleeveUseMeta(it.use);
    const col = meta.color;
    const sel = s.selectedId === it.id;
    const rad = Math.max(8, Math.min(16, 210 * S + 4));
    ctx.save();
    if (sel) { ctx.beginPath(); ctx.arc(X, Y, rad + 6, 0, Math.PI * 2); ctx.strokeStyle = '#FDE68A'; ctx.lineWidth = 2; ctx.stroke(); }
    if (it.type === 'slab') {
      // 슬래브 관통 — 원형 심볼 (이중 링 + 십자)
      ctx.beginPath(); ctx.arc(X, Y, rad, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(8,17,32,0.78)'; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(X, Y, rad * 0.55, 0, Math.PI * 2); ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(X - rad * 0.9, Y); ctx.lineTo(X + rad * 0.9, Y); ctx.moveTo(X, Y - rad * 0.9); ctx.lineTo(X, Y + rad * 0.9); ctx.lineWidth = 1.2; ctx.stroke();
    } else {
      // 벽체 관통 — 사각 심볼 (해치)
      const h = rad;
      ctx.beginPath(); ctx.rect(X - h, Y - h, h * 2, h * 2);
      ctx.fillStyle = 'rgba(8,17,32,0.78)'; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath();
      for (let i = -1; i <= 1; i++) { ctx.moveTo(X - h + 3 + i * h * 0.55, Y - h + 2); ctx.lineTo(X + h - 3 + i * h * 0.55 - h * 0.55, Y + h - 2); }
      ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.restore();
    /* 라벨 */
    ctx.font = `900 ${Math.max(8.5, fontPx)}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const txt = `${it.no} · ${it.spec}`;
    const tw = ctx.measureText(txt).width;
    const ly = Y - rad - 4;
    ctx.fillStyle = 'rgba(8,17,32,0.88)';
    ctx.fillRect(X - tw / 2 - 4, ly - fontPx - 2, tw + 8, fontPx + 6);
    ctx.fillStyle = col; ctx.fillText(txt, X, ly);
    ctx.font = `700 ${Math.max(7.5, fontPx - 2)}px ${FONT}`;
    ctx.fillStyle = '#CBD5E1'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(`${meta.short} · ${it.type === 'slab' ? '슬래브' : '벽체'}`, X, Y + rad + 4);
  }
  ctx.restore();
}

/* ───────────── 벡터 SVG 표준 단면도 2종 ───────────── */
const HATCH_DEFS = `<defs>
<pattern id="slHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#475569" stroke-width="1.2"/></pattern>
<pattern id="slFire" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="#F59E0B" stroke-width="1.6"/><rect width="7" height="7" fill="rgba(245,158,11,0.16)"/></pattern>
</defs>`;

function labelSvg(x, y, text, col = '#E2E8F0', size = 10.5, anchor = 'start', weight = 800) {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${col}" text-anchor="${anchor}">${text}</text>`;
}
function leader(x1, y1, x2, y2, text, opt = {}) {
  const anchor = opt.anchor || (x2 >= x1 ? 'start' : 'end');
  const tx = x2 + (anchor === 'start' ? 4 : -4);
  const col = opt.col || '#E2E8F0';
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${opt.line || '#64748B'}" stroke-width="1"/>` +
    `<circle cx="${x1}" cy="${y1}" r="2" fill="${opt.line || '#94A3B8'}"/>` +
    labelSvg(tx, y2 + 3.5, text, col, opt.size || 10.5, anchor, 800);
}
function dimH(x1, x2, y, text) {
  return `<g stroke="#7DD3FC" stroke-width="1" fill="#7DD3FC">
    <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"/>
    <line x1="${x1}" y1="${y - 4}" x2="${x1}" y2="${y + 4}"/><line x1="${x2}" y1="${y - 4}" x2="${x2}" y2="${y + 4}"/>
    <path d="M${x1 + 6} ${y - 2.5} L${x1} ${y} L${x1 + 6} ${y + 2.5} M${x2 - 6} ${y - 2.5} L${x2} ${y} L${x2 - 6} ${y + 2.5}" fill="none"/>
  </g>` + `<text x="${(x1 + x2) / 2}" y="${y - 5}" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#BAE6FD" text-anchor="middle">${text}</text>`;
}
function dimV(y1, y2, x, text) {
  return `<g stroke="#7DD3FC" stroke-width="1" fill="#7DD3FC">
    <line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}"/>
    <line x1="${x - 4}" y1="${y1}" x2="${x + 4}" y2="${y1}"/><line x1="${x - 4}" y1="${y2}" x2="${x + 4}" y2="${y2}"/>
    <path d="M${x - 2.5} ${y1 + 6} L${x} ${y1} L${x + 2.5} ${y1 + 6} M${x - 2.5} ${y2 - 6} L${x} ${y2} L${x + 2.5} ${y2 - 6}" fill="none"/>
  </g>` + `<text x="${x + 6}" y="${(y1 + y2) / 2 + 3.5}" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#BAE6FD">${text}</text>`;
}

/* 로컬 좌표 500×250 패널 */
export function sectionPanel(kind) {
  const w = 500, h = 250;
  let body = '';
  if (kind === 'slab') {
    body =
      /* 슬래브 */
      `<rect x="58" y="62" width="306" height="60" fill="#16233B" stroke="#94A3B8" stroke-width="1.4"/>` +
      `<rect x="58" y="62" width="306" height="60" fill="url(#slHatch)" stroke="none"/>` +
      `<text x="66" y="82" font-family="${FONT}" font-size="9.5" font-weight="800" fill="#E2E8F0">콘크리트 슬래브</text>` +
      `<text x="66" y="94" font-family="${FONT}" font-size="8.8" font-weight="800" fill="#BAE6FD">180 참고</text>` +
      /* 바닥 마감 / 천장 마감선 */
      `<line x1="58" y1="55" x2="364" y2="55" stroke="#64748B" stroke-width="1.2"/>` +
      `<line x1="58" y1="176" x2="364" y2="176" stroke="#64748B" stroke-width="1.2" stroke-dasharray="6 4"/>` +
      /* 방수턱 (윗면) */
      `<path d="M236 62 L236 44 L262 44 L262 62" fill="none" stroke="#FDE68A" stroke-width="2.4"/>` +
      /* 슬리브관 */
      `<rect x="196" y="44" width="44" height="100" fill="rgba(56,189,248,0.10)" stroke="#7DD3FC" stroke-width="2"/>` +
      /* 방화·내화 충진재 (실링) 상·하 */
      `<rect x="178" y="122" width="80" height="18" fill="url(#slFire)" stroke="#F59E0B" stroke-width="1.3"/>` +
      `<rect x="178" y="46" width="18" height="16" fill="url(#slFire)" stroke="#F59E0B" stroke-width="1.3"/>` +
      `<rect x="240" y="46" width="18" height="16" fill="url(#slFire)" stroke="#F59E0B" stroke-width="1.3"/>` +
      /* 보온 배관 (슬리브 내부) */
      `<rect x="206" y="30" width="24" height="160" fill="rgba(52,211,153,0.14)" stroke="#34D399" stroke-width="1.4" stroke-dasharray="4 3"/>` +
      `<line x1="214" y1="24" x2="214" y2="196" stroke="#38BDF8" stroke-width="2.2"/>` +
      `<line x1="222" y1="24" x2="222" y2="196" stroke="#FB7185" stroke-width="2.2"/>` +
      /* 리더 */
      leader(254, 46, 366, 54, '방수턱', { line: '#FDE68A', col: '#FDE68A', anchor: 'start', size: 9.5 }) +
      leader(240, 90, 366, 74, '슬리브관 (스틸 소켓)', { line: '#7DD3FC', col: '#BAE6FD', anchor: 'start', size: 9.5 }) +
      leader(270, 131, 366, 110, '내화·방화 충진재 (실링)', { line: '#F59E0B', col: '#FDE68A', anchor: 'start', size: 9.5 }) +
      leader(228, 150, 366, 148, '보온 배관 (냉매·드레인)', { line: '#34D399', col: '#A7F3D0', anchor: 'start', size: 9.5 }) +
      leader(160, 176, 110, 206, '천장 마감선', { anchor: 'start', size: 9.5 }) +
      dimV(62, 122, 398, '180') +
      dimH(196, 240, 226, 'Φ150 참고');
  } else {
    body =
      /* 벽체 */
      `<rect x="150" y="52" width="62" height="162" fill="#16233B" stroke="#94A3B8" stroke-width="1.4"/>` +
      `<rect x="150" y="52" width="62" height="162" fill="url(#slHatch)" stroke="none"/>` +
      `<rect x="153" y="56" width="56" height="30" fill="rgba(12,23,42,0.9)"/>` +
      `<text x="157" y="68" font-family="${FONT}" font-size="8.6" font-weight="800" fill="#E2E8F0">외벽</text>` +
      `<text x="157" y="80" font-family="${FONT}" font-size="8.4" font-weight="800" fill="#BAE6FD">200 참고</text>` +
      /* 실내·실외 표시 */
      `<line x1="40" y1="52" x2="40" y2="214" stroke="#334155" stroke-width="1" stroke-dasharray="4 4"/>` +
      `<line x1="362" y1="52" x2="362" y2="214" stroke="#334155" stroke-width="1" stroke-dasharray="4 4"/>` +
      `<text x="46" y="62" font-family="${FONT}" font-size="8.4" font-weight="800" fill="#64748B">실내 IN</text>` +
      `<text x="330" y="62" font-family="${FONT}" font-size="8.4" font-weight="800" fill="#64748B">실외 OUT</text>` +
      /* 슬리브관 */
      `<rect x="134" y="110" width="94" height="44" fill="rgba(56,189,248,0.10)" stroke="#7DD3FC" stroke-width="2"/>` +
      /* 방화 충진재 */
      `<rect x="150" y="98" width="62" height="12" fill="url(#slFire)" stroke="#F59E0B" stroke-width="1.2"/>` +
      `<rect x="150" y="154" width="62" height="12" fill="url(#slFire)" stroke="#F59E0B" stroke-width="1.2"/>` +
      /* 코킹 마감 */
      `<rect x="206" y="103" width="8" height="9" fill="#FDE68A"/><rect x="206" y="152" width="8" height="9" fill="#FDE68A"/>` +
      /* 보온 배관/덕트 */
      `<rect x="52" y="119" width="248" height="26" fill="rgba(52,211,153,0.14)" stroke="#34D399" stroke-width="1.4" stroke-dasharray="4 3"/>` +
      `<line x1="40" y1="128" x2="306" y2="128" stroke="#38BDF8" stroke-width="2.2"/>` +
      `<line x1="40" y1="136" x2="306" y2="136" stroke="#FB7185" stroke-width="2.2"/>` +
      /* 외벽 웨더후드 (루버) */
      `<rect x="228" y="92" width="74" height="80" fill="rgba(15,23,42,0.85)" stroke="#2DD4BF" stroke-width="2"/>` +
      `<path d="M236 104 L296 112 M236 120 L296 128 M236 136 L296 144 M236 152 L296 160" stroke="#2DD4BF" stroke-width="2" fill="none"/>` +
      `<path d="M236 158 L296 166 L296 172" stroke="#2DD4BF" stroke-width="1.6" fill="none"/>` +
      /* 구배 화살표 */
      `<path d="M92 166 L148 171" stroke="#FDE68A" stroke-width="1.6" fill="none"/>` +
      `<path d="M148 171 l-6 -2 l2 5 z" fill="#FDE68A"/>` +
      `<text x="48" y="160" font-family="${FONT}" font-size="8.6" font-weight="800" fill="#FDE68A">구배 (외측 하향)</text>` +
      /* 리더 */
      leader(170, 111, 26, 82, '슬리브관', { line: '#7DD3FC', col: '#BAE6FD', anchor: 'start', size: 9.5 }) +
      leader(180, 162, 30, 200, '내화·방화 충진재', { line: '#F59E0B', col: '#FDE68A', anchor: 'start', size: 9.5 }) +
      leader(212, 108, 330, 90, '코킹 마감', { line: '#FDE68A', col: '#FDE68A', anchor: 'start', size: 9.5 }) +
      leader(278, 96, 330, 74, '외벽 웨더후드 (루버)', { line: '#2DD4BF', col: '#99F6E4', anchor: 'start', size: 9.5 }) +
      dimH(134, 228, 104, 'Φ150 관통 참고') +
      dimH(150, 212, 232, '200');
  }
  return `<g>
    <rect x="0" y="0" width="${w}" height="${h}" rx="10" fill="#0C172A" stroke="#1E3A5F" stroke-width="1.5"/>
    <text x="16" y="22" font-family="${FONT}" font-size="14.5" font-weight="900" fill="#7DD3FC">${kind === 'slab' ? '슬래브 관통 단면도' : '벽체 관통 단면도'}</text>
    <text x="16" y="36" font-family="${FONT}" font-size="9.5" font-weight="700" fill="#64748B">${kind === 'slab' ? 'SLAB PENETRATION DETAIL · 참고 치수' : 'WALL PENETRATION DETAIL · 참고 치수'}</text>
    ${body}
  </g>`;
}

export function buildSleeveSectionsSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1016 268" class="section-svg" role="img" aria-label="슬리브 표준 단면도 2종" font-family="${FONT}">` +
    HATCH_DEFS +
    `<g transform="translate(4,6)">${sectionPanel('slab')}</g>` +
    `<g transform="translate(512,6)">${sectionPanel('wall')}</g>` +
    `</svg>`;
}

/* ───────────── 슬리브 PNG 시트 (SVG → 2400×1500) ───────────── */
function escXml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

export async function buildSleeveSheetSvg({ prims, design, meta = {} }) {
  const s = (design && design.sleeves) || { items: [] };
  const st = sleeveStats(s);
  const datum = datumOf(prims, design);

  /* 평면 이미지 캔버스 (2x) */
  const PW = 1760, PH = 1180;
  const cv = document.createElement('canvas'); cv.width = PW; cv.height = PH;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#0B1424'; ctx.fillRect(0, 0, PW, PH);
  const bb = computePrimsBBox(prims);
  let x0 = bb.x0, y0 = bb.y0, x1 = bb.x1, y1 = bb.y1;
  for (const it of s.items) { x0 = Math.min(x0, it.x - 1800); x1 = Math.max(x1, it.x + 1800); y0 = Math.min(y0, it.y - 1800); y1 = Math.max(y1, it.y + 1800); }
  const pad = 60;
  const sc = Math.min((PW - pad * 2) / (x1 - x0), (PH - pad * 2) / (y1 - y0));
  const ccx = (x0 + x1) / 2, ccy = (y0 + y1) / 2;
  const tf = { scale: sc, sx: (x) => (x - ccx) * sc + PW / 2, sy: (y) => PH / 2 - (y - ccy) * sc };
  drawPrims(ctx, tf, prims, { alpha: 0.72 });
  drawSleeveCanvas(ctx, tf, design, { prims, fontPx: 22 });
  const planUrl = cv.toDataURL('image/png');

  const vw = 1500, vh = 938;
  let h = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="2400" height="1500" font-family="${FONT}">` + HATCH_DEFS;
  h += `<rect width="${vw}" height="${vh}" fill="#0A1322"/>`;
  /* 헤더 */
  h += `<text x="24" y="32" font-size="22" font-weight="900" fill="#E0F2FE">에어산출 PRO · 층 슬리브 도면 &amp; 표준 단면도</text>`;
  h += `<text x="1476" y="32" text-anchor="end" font-size="12" font-weight="800" fill="#7DD3FC">${escXml(meta.company || '다온소프트')} · ${escXml(meta.siteName || '현장명 미입력')} · ${escXml(meta.date || '')}</text>`;
  /* 평면 */
  h += `<rect x="24" y="48" width="880" height="590" rx="10" fill="#0B1424" stroke="#1E3A5F" stroke-width="1.5"/>`;
  h += `<image href="${planUrl}" x="30" y="54" width="868" height="578" preserveAspectRatio="xMidYMid meet"/>`;
  h += `<text x="38" y="628" font-size="10.5" font-weight="800" fill="#94A3B8">슬리브 평면도 · 기준선 (${datum.x0.toFixed(0)}, ${datum.y0.toFixed(0)}) 대비 X/Y 좌표(m)</text>`;

  /* 일람표 (우측) */
  const tx = 920, tw = 556;
  h += `<text x="${tx}" y="62" font-size="14" font-weight="900" fill="#7DD3FC">슬리브 일람표 SLEEVE SCHEDULE</text>`;
  const cols = [['번호', 0, 62], ['구분', 62, 82], ['용도', 144, 92], ['규격', 236, 56], ['X(m)', 292, 66], ['Y(m)', 358, 66], ['비고', 424, 132]];
  h += `<rect x="${tx}" y="70" width="${tw}" height="26" fill="#16233B" stroke="#334155" stroke-width="1"/>`;
  cols.forEach(([t, ox, w]) => { h += `<text x="${tx + ox + 6}" y="87" font-size="10.5" font-weight="900" fill="#CBD5E1">${t}</text>`; });
  const list = s.items.slice(0, 13);
  list.forEach((it, i) => {
    const y = 96 + i * 25;
    h += `<rect x="${tx}" y="${y}" width="${tw}" height="25" fill="${i % 2 ? '#0E1A2E' : '#0B1424'}" stroke="#1E2D45" stroke-width="1"/>`;
    const xs = (it.x - datum.x0) / 1000, ys = (it.y - datum.y0) / 1000;
    const vals = [it.no, it.type === 'slab' ? '슬래브' : '벽체', sleeveUseMeta(it.use).short, it.spec, xs.toFixed(2), ys.toFixed(2), it.src || ''];
    cols.forEach(([t, ox, w], ci) => {
      const col = ci === 2 ? sleeveUseMeta(it.use).color : '#E2E8F0';
      h += `<text x="${tx + ox + 6}" y="${y + 16}" font-size="10.5" font-weight="800" fill="${col}">${escXml(String(vals[ci]).slice(0, ci === 6 ? 14 : 30))}</text>`;
    });
  });
  if (s.items.length > 13) h += `<text x="${tx}" y="${96 + 13 * 25 + 16}" font-size="10.5" font-weight="800" fill="#94A3B8">… 외 ${s.items.length - 13}개소 (도면·앱 일람표 참조)</text>`;
  if (!s.items.length) h += `<text x="${tx + 10}" y="122" font-size="12" font-weight="800" fill="#64748B">슬리브 없음 — [🪄 슬리브 자동 추출]을 실행하세요.</text>`;

  /* 집계 칩 */
  const cy = 452;
  const chips = [['슬리브 합계', `${st.total}개소`, '#7DD3FC'], ['슬래브 관통', `${st.slab}개소`, '#BAE6FD'], ['벽체 관통', `${st.wall}개소`, '#99F6E4'], ['코어타공(자동)', `${st.coreHoles}개소`, '#FDE68A'], ['방화실링(자동)', `${st.fireSeals}개소`, '#FDBA74']];
  chips.forEach((c, i) => {
    const x = tx + (i % 3) * 186, y = cy + Math.floor(i / 3) * 46;
    h += `<rect x="${x}" y="${y}" width="178" height="40" rx="8" fill="rgba(22,35,59,0.9)" stroke="#26364F" stroke-width="1"/>`;
    h += `<text x="${x + 10}" y="${y + 16}" font-size="9.5" font-weight="800" fill="#94A3B8">${c[0]}</text>`;
    h += `<text x="${x + 10}" y="${y + 33}" font-size="15" font-weight="900" fill="${c[2]}">${c[1]}</text>`;
  });
  /* 메모/고지 */
  h += `<rect x="${tx}" y="552" width="${tw}" height="84" rx="8" fill="rgba(251,191,36,0.06)" stroke="rgba(251,191,36,0.3)" stroke-width="1"/>`;
  h += `<text x="${tx + 10}" y="572" font-size="10" font-weight="900" fill="#FCD34D">⚠ ${escXml(SLEEVE_NOTICE.slice(0, 40))}</text>`;
  h += `<text x="${tx + 10}" y="588" font-size="10" font-weight="800" fill="#FDE68A">${escXml(SLEEVE_NOTICE.slice(40, 88))}</text>`;
  h += `<text x="${tx + 10}" y="604" font-size="10" font-weight="800" fill="#FDE68A">${escXml(SLEEVE_NOTICE.slice(88, 140))}</text>`;
  h += `<text x="${tx + 10}" y="624" font-size="10" font-weight="800" fill="#94A3B8">도면번호 M-12 · 에어산출 PRO v4.0 · 다온소프트 DAONSOFT</text>`;

  /* 표준 단면도 2종 */
  h += `<g transform="translate(24,668) scale(0.88)">${sectionPanel('slab')}</g>`;
  h += `<g transform="translate(474,668) scale(0.88)">${sectionPanel('wall')}</g>`;
  /* 우측 하단 요약 박스 */
  h += `<rect x="940" y="654" width="536" height="250" rx="10" fill="#0C172A" stroke="#1E3A5F" stroke-width="1.5"/>`;
  h += `<text x="956" y="680" font-size="14.5" font-weight="900" fill="#7DD3FC">슬리브·코어 집계 요약</text>`;
  h += `<text x="956" y="706" font-size="11.5" font-weight="800" fill="#E2E8F0">· 구분별: 슬래브 관통 ${st.slab}개소 / 벽체 관통 ${st.wall}개소 (합계 ${st.total}개소)</text>`;
  h += `<text x="956" y="730" font-size="11.5" font-weight="800" fill="#E2E8F0">· 용도별: 냉매/드레인 ${st.ref} · 환기 OA ${st.oa} · 환기 EA ${st.ea}</text>`;
  h += `<text x="956" y="754" font-size="11.5" font-weight="800" fill="#E2E8F0">· 규격별: 100A ${st.spec['100A']} · 125A ${st.spec['125A']} · 150A ${st.spec['150A']} · 200A ${st.spec['200A']}</text>`;
  h += `<text x="956" y="778" font-size="11.5" font-weight="800" fill="#6EE7B7">· 코어타공 ${st.coreHoles}개소 · 방화실링 ${st.fireSeals}개소 → 자재 산출 자동 반영</text>`;
  h += `<text x="956" y="810" font-size="10.5" font-weight="800" fill="#94A3B8">· 슬리브 평면도 · 표준 단면도 2종 (슬래브 관통 / 벽체 관통)</text>`;
  h += `<text x="956" y="830" font-size="10.5" font-weight="800" fill="#94A3B8">· 모든 치수·규격은 참고치 — 구조·소방 기준 및 현장 확인 후 확정</text>`;
  h += `<text x="956" y="860" font-size="10.5" font-weight="800" fill="#7DD3FC">· 기준선 (0,0) = 도면 외곽 좌하단 (${datum.x0.toFixed(0)}, ${datum.y0.toFixed(0)}) · 단위 m</text>`;
  h += `</svg>`;
  return h;
}

export async function renderSleevePng({ prims, design, meta = {} }) {
  const svg = await buildSleeveSheetSvg({ prims, design, meta });
  return await rasterizeSvg(svg, 2400, 1500);
}

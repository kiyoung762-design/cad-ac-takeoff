/* =====================================================================
   에어산출 PRO v4.0 — 환기(전열교환기 · ERV) 설계 엔진
   · 실별 면적/용도/인원 기준 필요 환기 풍량(CMH) 자동 계산
   · ERV 표준 참고 규격(150/250/350/500/800/1000 CMH) 추천 용량·대수
   · OA(외기)·EA(배기)·SA(급기)·RA(환기) 4라인 직교 덕트 라우팅
   · 구간 풍량 기반 덕트 직경 참고 제안(Φ100/125/150/200/250/300)
   · 환기 평면 캔버스 드로잉 · 2400×1400 PNG · 자재 산출 행 생성
   모든 수치는 참고치 — 실제 설계는 제조사 승인도·현장 실측 확인 필요
   ===================================================================== */
import { ITEM_MAP, roundQty } from './takeoff.js?v=5';
import { computePrimsBBox, drawPrims } from './design.js?v=5';

export const VENT_NOTICE = '환기 풍량·ERV 용량·덕트 규격은 일반 사무소·상가 참고치입니다 — 최종 설계는 실내공기질 관리법·제조사 공식 설계 프로그램·현장 실측으로 반드시 검산하세요.';

/* ERV 표준 참고 규격 (CMH · 본체 참고 크기 mm) */
export const ERV_MODELS = [
  { cmh: 150, mat: 650000, labor: 250000, size: [700, 500], duct: 100 },
  { cmh: 250, mat: 800000, labor: 280000, size: [850, 600], duct: 125 },
  { cmh: 350, mat: 1000000, labor: 300000, size: [1000, 700], duct: 150 },
  { cmh: 500, mat: 1300000, labor: 350000, size: [1150, 800], duct: 150 },
  { cmh: 800, mat: 1800000, labor: 420000, size: [1400, 950], duct: 200 },
  { cmh: 1000, mat: 2200000, labor: 500000, size: [1600, 1100], duct: 250 }
];
export const ERV_ITEM_ID = { 150: 'erv_150', 250: 'erv_250', 350: 'erv_350', 500: 'erv_500', 800: 'erv_800', 1000: 'erv_1000' };
export const ductModelOf = (cmh) => ERV_MODELS.find(m => m.cmh === Number(cmh)) || ERV_MODELS[2];

/* 실별 용도별 참고 기준 — ACH(회/h) · 재실밀도(㎡/인) · 1인당 필요 풍량(CMH) · 디퓨저당 풍량(CMH) */
export const VENT_USES = [
  { id: 'office', label: '사무실', ach: 0.5, density: 12, cpp: 25, perDiffuser: 150 },
  { id: 'meeting', label: '회의실', ach: 1.5, density: 5, cpp: 25, perDiffuser: 150 },
  { id: 'executive', label: '임원실', ach: 0.7, density: 15, cpp: 25, perDiffuser: 130 },
  { id: 'retail', label: '매장', ach: 1.0, density: 10, cpp: 25, perDiffuser: 150 },
  { id: 'cafe', label: '카페·탕비실', ach: 1.5, density: 8, cpp: 25, perDiffuser: 120 },
  { id: 'hall', label: '강당·연회장', ach: 1.5, density: 3, cpp: 25, perDiffuser: 200 },
  { id: 'classroom', label: '교실·교육', ach: 1.0, density: 5, cpp: 25, perDiffuser: 150 },
  { id: 'restroom', label: '화장실', ach: 3.0, density: 10, cpp: 0, perDiffuser: 120 },
  { id: 'etc', label: '기타', ach: 0.5, density: 15, cpp: 25, perDiffuser: 150 }
];
export const VENT_USE_MAP = Object.fromEntries(VENT_USES.map(u => [u.id, u]));

/* 덕트 참고 규격표 — 풍량(CMH) 상한 → 스파이럴 덕트 직경(mm) (풍속 약 4~5 m/s 참고) */
export const DUCT_SIZES = [
  { mm: 100, maxCmh: 100 }, { mm: 125, maxCmh: 190 }, { mm: 150, maxCmh: 290 },
  { mm: 200, maxCmh: 550 }, { mm: 250, maxCmh: 900 }, { mm: 300, maxCmh: 1350 }, { mm: 350, maxCmh: 1900 }
];
export function ductDia(cmh) {
  const q = Number(cmh) || 0;
  for (const s of DUCT_SIZES) if (q <= s.maxCmh + 1e-6) return s.mm;
  return 400;
}

export const VENT_COLORS = {
  sa: '#2DD4BF', oa: '#14B8A6', ra: '#FB923C', ea: '#F97316',
  saDark: '#0D9488', raDark: '#EA580C'
};

/* ───────────── 방 이름 → 용도 추정 ───────────── */
export function guessVentUse(name) {
  const n = String(name || '');
  if (/대회의실|회의실|미팅/.test(n)) return 'meeting';
  if (/임원|대표실|사장실/.test(n)) return 'executive';
  if (/탕비|카페|주방|휴게/.test(n)) return 'cafe';
  if (/화장실|욕실|샤워/.test(n)) return 'restroom';
  if (/강당|연회|강의|세미나/.test(n)) return 'hall';
  if (/교실|강의실|교육실/.test(n)) return 'classroom';
  if (/매장|상가|숍|편의점/.test(n)) return 'retail';
  if (/사무|오피스|연구|개발|실$/.test(n)) return 'office';
  return 'etc';
}

/* ───────────── 도면 TEXT에서 실명 + 면적 자동 감지 ───────────── */
const SKIP_ROOM_RE = /(실외기|계단|EV\b|코어|복도|홀\b|화장실|창고|주차|엘리베이터|계단실|PS\b|전기실|기계실|소화)/i;
export function detectVentRooms(parsed) {
  const rooms = [];
  if (!parsed) return rooms;
  const texts = [];
  for (const e of parsed.entities) {
    if (e.type !== 'TEXT' && e.type !== 'MTEXT') continue;
    const t = String(e.text || '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    texts.push({ t, x: e.x, y: e.y });
  }
  const areaRe = /(\d+(?:\.\d+)?)\s*(㎡|m2|m²|평)/i;
  const areaT = texts.filter(o => areaRe.test(o.t));
  const seen = new Set();
  for (const o of texts) {
    if (areaRe.test(o.t)) continue;
    if (o.t.length < 2 || o.t.length > 16) continue;
    if (SKIP_ROOM_RE.test(o.t)) continue;
    if (seen.has(o.t)) continue;
    let best = null, bd = Infinity;
    for (const a of areaT) { const d = Math.hypot(a.x - o.x, a.y - o.y); if (d < bd) { bd = d; best = a; } }
    let area = 0;
    if (best && bd < 4000) {
      const m = best.t.match(areaRe);
      if (m) area = /평/.test(m[2]) ? parseFloat(m[1]) * 3.3058 : parseFloat(m[1]);
    }
    if (!(area > 0)) area = 30;
    seen.add(o.t);
    rooms.push({ id: 'vr' + (rooms.length + 1), name: o.t, area: Math.round(area * 10) / 10, use: guessVentUse(o.t), height: 2.7, people: '', x: o.x, y: o.y });
  }
  return rooms;
}

function findLabel(parsed, re) {
  if (!parsed) return null;
  for (const e of parsed.entities) {
    if (e.type !== 'TEXT' && e.type !== 'MTEXT') continue;
    const t = String(e.text || '').replace(/\s+/g, ' ').trim();
    if (re.test(t)) return { x: e.x, y: e.y, t };
  }
  return null;
}

/* 벽체(비주석) 외곽 범위 — line/poly/circle/arc 만 */
export function wallBBox(prims) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const acc = (x, y) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const p of prims || []) {
    if (p.type === 'line') { acc(p.x1, p.y1); acc(p.x2, p.y2); }
    else if (p.type === 'poly') for (const q of p.pts || []) acc(q.x, q.y);
    else if (p.type === 'circle' || p.type === 'arc') { acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
  }
  if (!Number.isFinite(x0)) return null;
  return { x0, y0, x1, y1 };
}

function fallbackRooms(prims) {
  const b = wallBBox(prims);
  let area = 60;
  if (b) area = Math.max(10, Math.round(((b.x1 - b.x0) * (b.y1 - b.y0)) / 1e6 * 0.72));
  return [{ id: 'vr1', name: '전체 (도면 면적 기준)', area, use: 'office', height: 2.7, people: '', x: b ? Math.round((b.x0 + b.x1) / 2) : 0, y: b ? Math.round((b.y0 + b.y1) / 2) : 0 }];
}

/* ───────────── 실별 풍량 계산 ───────────── */
export function computeRoomVent(room) {
  const use = VENT_USE_MAP[room.use] || VENT_USE_MAP.office;
  const area = Math.max(0, Number(room.area) || 0);
  const height = Math.max(2, Number(room.height) || 2.7);
  const people = (room.people !== '' && room.people !== null && room.people !== undefined && Number.isFinite(Number(room.people)))
    ? Math.max(0, Number(room.people))
    : Math.max(1, Math.round(area / use.density));
  const qAch = area * height * use.ach;
  const qPerson = people * use.cpp;
  const cmh = Math.max(qAch, qPerson);
  const sa = cmh > 0 ? Math.max(1, Math.ceil(cmh / use.perDiffuser)) : 0;
  const ra = cmh > 0 ? Math.max(1, Math.ceil(cmh / (use.perDiffuser * 1.25))) : 0;
  return {
    useLabel: use.label, ach: use.ach, density: use.density, cpp: use.cpp,
    people, qAch: Math.round(qAch * 10) / 10, qPerson: Math.round(qPerson * 10) / 10,
    cmh: Math.round(cmh * 10) / 10, sa, ra, saUnit: Math.round(cmh / Math.max(1, sa)), raUnit: Math.round(cmh / Math.max(1, ra))
  };
}

/* ───────────── ERV 용량·대수 추천 ───────────── */
export function recommendErv(totalCmh) {
  const models = ERV_MODELS.map(m => m.cmh);
  const max = models[models.length - 1];
  if (!(totalCmh > 0)) return { cmh: 150, count: 1, total: 150, ratio: 0 };
  let count = Math.max(1, Math.ceil(totalCmh / max));
  let cmh = models.find(m => m * count >= totalCmh - 1e-6) || max;
  return { cmh, count, total: cmh * count, ratio: Math.round(totalCmh / (cmh * count) * 1000) / 10 };
}

/* ───────────── 4라인 직교 덕트 라우팅 ───────────── */
function routeLine(items, ex, ey, busX, dirSign) {
  const polys = [];
  if (!items.length) return { polys, mainLen: 0, branchLen: 0, totalLen: 0 };
  const ys = items.map(i => i.y);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const stem = [{ x: ex, y: ey }, { x: busX, y: ey }];
  const busY0 = Math.min(minY, ey), busY1 = Math.max(maxY, ey);
  const bus = [{ x: busX, y: busY0 }, { x: busX, y: busY1 }];
  polys.push(stem, bus);
  let branchLen = 0;
  for (const it of items) {
    const bl = Math.abs(it.x - busX);
    if (bl > 1) polys.push([{ x: busX, y: it.y }, { x: it.x, y: it.y }]);
    branchLen += bl;
  }
  const mainLen = Math.abs(busX - ex) + (busY1 - busY0);
  return { polys, mainLen, branchLen, totalLen: mainLen + branchLen };
}

function lRoute(sx, sy, tx, ty) {
  // 직교 L 경로: 가로 → 세로
  const pts = [{ x: sx, y: sy }, { x: tx, y: sy }, { x: tx, y: ty }];
  const len = Math.abs(tx - sx) + Math.abs(ty - sy);
  return { polys: [pts], mainLen: len, branchLen: 0, totalLen: len };
}

export function computeVentilation(design, parsed, prims) {
  const v = design.vent || (design.vent = { items: [], rooms: [] });
  if (!Array.isArray(v.items)) v.items = [];
  if (!Array.isArray(v.rooms) || !v.rooms.length) {
    const det = detectVentRooms(parsed);
    v.rooms = det.length ? det : fallbackRooms(prims);
  }
  const rooms = v.rooms.map(r => ({ ...r, ...computeRoomVent(r) }));
  const totalCmh = Math.round(rooms.reduce((s, r) => s + r.cmh, 0) * 10) / 10;
  const rec = recommendErv(totalCmh);
  const ervItems = v.items.filter(i => i.kind === 'erv');
  const selModel = v.ervModel ? Number(v.ervModel) : rec.cmh;
  const units = Math.max(ervItems.length, 0);
  const capacity = selModel * Math.max(1, units || rec.count);
  const ratio = capacity > 0 ? Math.round(totalCmh / capacity * 1000) / 10 : 0;

  const saItems = v.items.filter(i => i.kind === 'sa');
  const raItems = v.items.filter(i => i.kind === 'ra');
  const oaItems = v.items.filter(i => i.kind === 'oa');
  const eaItems = v.items.filter(i => i.kind === 'ea');
  const erv = ervItems[0];

  const counts = { erv: ervItems.length, sa: saItems.length, ra: raItems.length, oa: oaItems.length, ea: eaItems.length };
  const perSa = counts.sa ? Math.round(totalCmh / counts.sa) : 0;
  const perRa = counts.ra ? Math.round(totalCmh / counts.ra) : 0;

  const routes = {
    sa: { polys: [], mainLen: 0, branchLen: 0, totalLen: 0, dia: ductDia(totalCmh), per: perSa, cmh: totalCmh, items: saItems },
    ra: { polys: [], mainLen: 0, branchLen: 0, totalLen: 0, dia: ductDia(totalCmh), per: perRa, cmh: totalCmh, items: raItems },
    oa: { polys: [], mainLen: 0, branchLen: 0, totalLen: 0, dia: ductDia(totalCmh), per: totalCmh, cmh: totalCmh, items: oaItems },
    ea: { polys: [], mainLen: 0, branchLen: 0, totalLen: 0, dia: ductDia(totalCmh), per: totalCmh, cmh: totalCmh, items: eaItems }
  };
  const labels = [];
  let model = null;
  if (erv) {
    model = ductModelOf(Number(erv.cmh) || selModel);
    const hw = model.size[0] / 2 + 550;
    const hh = model.size[1] / 2;
    const ex = erv.x, ey = erv.y;
    const sa = routeLine(saItems, ex, ey, ex + hw, 1);
    if (saItems.length) {
      routes.sa.polys = sa.polys; routes.sa.mainLen = sa.mainLen; routes.sa.branchLen = sa.branchLen; routes.sa.totalLen = sa.totalLen;
      const ys = saItems.map(i => i.y); const my = Math.min(...ys.map((y, i) => (i === 0 ? y : y)));
      labels.push({ line: 'SA', text: `SA ${totalCmh} CMH · Φ${routes.sa.dia}`, x: ex + hw, y: (Math.min(...ys, ey) + Math.max(...ys, ey)) / 2, kind: 'sa' });
    }
    const ra = routeLine(raItems, ex, ey, ex - hw, -1);
    if (raItems.length) {
      routes.ra.polys = ra.polys; routes.ra.mainLen = ra.mainLen; routes.ra.branchLen = ra.branchLen; routes.ra.totalLen = ra.totalLen;
      const ys = raItems.map(i => i.y);
      labels.push({ line: 'RA', text: `RA ${totalCmh} CMH · Φ${routes.ra.dia}`, x: ex - hw, y: (Math.min(...ys, ey) + Math.max(...ys, ey)) / 2, kind: 'ra' });
    }
    if (oaItems.length) {
      const t = oaItems[0];
      const r = lRoute(ex, ey + hh, t.x, t.y);
      routes.oa.polys = r.polys; routes.oa.mainLen = r.mainLen; routes.oa.totalLen = r.totalLen;
      labels.push({ line: 'OA', text: `OA ${totalCmh} CMH · Φ${routes.oa.dia}`, x: (ex + t.x) / 2, y: ey + hh, kind: 'oa' });
    }
    if (eaItems.length) {
      const t = eaItems[0];
      const r = lRoute(ex, ey - hh, t.x, t.y);
      routes.ea.polys = r.polys; routes.ea.mainLen = r.mainLen; routes.ea.totalLen = r.totalLen;
      labels.push({ line: 'EA', text: `EA ${totalCmh} CMH · Φ${routes.ea.dia}`, x: (ex + t.x) / 2, y: ey - hh, kind: 'ea' });
    }
  }

  /* 직경별 덕트 합계 (mm) */
  const ductByDia = {};
  const addDia = (dia, len) => { if (len > 0) ductByDia[dia] = (ductByDia[dia] || 0) + len; };
  for (const k of ['sa', 'ra']) {
    const R = routes[k];
    if (R.totalLen > 0 && R.items.length) {
      addDia(ductDia(totalCmh), R.mainLen);
      addDia(ductDia(totalCmh / Math.max(1, R.items.length)), R.branchLen);
    }
  }
  for (const k of ['oa', 'ea']) {
    const R = routes[k];
    if (R.totalLen > 0) addDia(ductDia(totalCmh), R.totalLen);
  }
  const lengths = {
    sa: routes.sa.totalLen, ra: routes.ra.totalLen, oa: routes.oa.totalLen, ea: routes.ea.totalLen,
    total: routes.sa.totalLen + routes.ra.totalLen + routes.oa.totalLen + routes.ea.totalLen
  };

  v.result = {
    totalCmh, rooms, rec, selModel, selCount: units || (erv ? 1 : 0), capacity, ratio,
    counts, routes, labels, ductByDia, lengths,
    ervModelUsed: model ? model.cmh : selModel,
    notice: VENT_NOTICE
  };
  return v.result;
}

/* ───────────── 환기 예시 배치 ───────────── */
export function suggestVent(design, parsed, prims) {
  const rooms = detectVentRooms(parsed);
  const useRooms = rooms.length ? rooms : fallbackRooms(prims);
  const b = wallBBox(prims) || { x0: 0, y0: 0, x1: 20000, y1: 15000 };
  let seq = 0;
  const id = () => 'v' + Date.now().toString(36) + (++seq).toString(36) + Math.floor(Math.random() * 1e3).toString(36);
  const items = [];

  /* 방 중심(라벨 y + 2400mm)에 디퓨저 배치 */
  const offsetX = (n, i, room) => {
    const cx = room.x;
    if (n <= 1) return cx;
    const span = 4600;
    return Math.round(cx - span / 2 + (span / (n - 1)) * i);
  };
  for (const room of useRooms) {
    const c = computeRoomVent(room);
    const cy = Math.round((room.y || 0) + 2350);
    for (let i = 0; i < c.sa; i++) items.push({ id: id(), kind: 'sa', x: offsetX(c.sa, i, room), y: cy + 550, room: room.name });
    for (let i = 0; i < c.ra; i++) items.push({ id: id(), kind: 'ra', x: offsetX(c.ra, i, room), y: cy - 750, room: room.name });
  }
  /* ERV 본체 — 복도/코어 인근 중심 */
  const totalCmh = useRooms.reduce((s, r) => s + computeRoomVent(r).cmh, 0);
  const rec = recommendErv(totalCmh);
  const corridor = findLabel(parsed, /복도/);
  const avX = Math.round(useRooms.reduce((s, r) => s + (r.x || 0), 0) / useRooms.length);
  const avY = Math.round(useRooms.reduce((s, r) => s + (r.y || 0), 0) / useRooms.length);
  const ex = avX;
  const ey = corridor ? Math.round(corridor.y + 250) : Math.round(avY + 2400);
  const ervM = ductModelOf(rec.cmh);
  const gapX = ervM.size[0] + 700;
  for (let i = 0; i < rec.count; i++) {
    items.unshift({ id: id(), kind: 'erv', x: Math.round(ex + (i - (rec.count - 1) / 2) * gapX), y: ey, cmh: rec.cmh });
  }

  /* 외기(OA)·배기(EA) 루버 — 외벽 상단(북측) 관통 */
  const topY = Math.round(b.y1 - 380);
  items.push({ id: id(), kind: 'oa', x: Math.round(ex - Math.min(3200, (b.x1 - b.x0) * 0.12)), y: topY });
  items.push({ id: id(), kind: 'ea', x: Math.round(ex + Math.min(3200, (b.x1 - b.x0) * 0.12)), y: topY });

  return { items, rooms: useRooms, rec };
}

/* ───────────── 자재 산출 연동 행 ───────────── */
export function buildVentRows(vent, state) {
  const r = vent && vent.result;
  if (!r || !vent.items || !vent.items.length) return [];
  const prices = (state && state.prices) || {};
  const loss = (state && state.settings && state.settings.loss) || {};
  const rows = [];
  const push = (id, pure, formula, lossOverride) => {
    const def = ITEM_MAP[id]; if (!def) return;
    const pr = prices[id] || {};
    const matPrice = Number(pr.mat !== undefined ? pr.mat : def.mat) || 0;
    const laborPrice = Number(pr.labor !== undefined ? pr.labor : def.labor) || 0;
    const lossPct = lossOverride !== undefined ? lossOverride : (def.lossKey ? Number(loss[def.lossKey] || 0) : 0);
    const raw = pure * (1 + lossPct / 100);
    const qty = roundQty(raw, def.unit);
    if (!(Number(pure) > 0) || !(qty > 0)) return;
    rows.push({
      id, group: def.group, name: def.name, spec: def.spec, unit: def.unit,
      pure: Math.round(pure * 100) / 100, loss: lossPct, qty, matPrice, laborPrice,
      matAmt: Math.round(qty * matPrice), laborAmt: Math.round(qty * laborPrice),
      formula: formula || '', disc: def.lossKey || ''
    });
  };
  const cnt = { erv: {}, sa: 0, ra: 0, oa: 0, ea: 0 };
  for (const it of vent.items) {
    if (it.kind === 'erv') { const c = Number(it.cmh) || r.selModel; cnt.erv[c] = (cnt.erv[c] || 0) + 1; }
    else if (cnt[it.kind] !== undefined) cnt[it.kind]++;
  }
  for (const c of Object.keys(cnt.erv).map(Number).sort((a, b) => a - b)) {
    push(ERV_ITEM_ID[c] || 'erv_500', cnt.erv[c], `환기 배치 ERV ${c} CMH × ${cnt.erv[c]}대`, 0);
  }
  if (cnt.sa) push('vent_sa', cnt.sa, `급기 디퓨저 SA ${cnt.sa}개 (실별 풍량 기준)`);
  if (cnt.ra) push('vent_ra', cnt.ra, `환기 디퓨저 RA ${cnt.ra}개 (실별 풍량 기준)`);
  if (cnt.oa) push('vent_louver_oa', cnt.oa, `외기 루버 OA ${cnt.oa}개 (외벽 관통)`);
  if (cnt.ea) push('vent_louver_ea', cnt.ea, `배기 루버 EA ${cnt.ea}개 (외벽 관통)`);
  for (const mm of [100, 125, 150, 200, 250, 300]) {
    const lenM = Math.round((r.ductByDia[mm] || 0) / 10) / 100;
    if (lenM > 0.05) push('vent_duct_' + mm, lenM, `스파이럴 덕트 Φ${mm} · 구간 합계 ${lenM.toFixed(1)}m`);
  }
  const diffs = cnt.sa + cnt.ra;
  if (diffs > 0) push('vent_duct_flex', diffs * 1.5, `디퓨저 ${diffs}개 × 1.5m 연결`);
  const totalDuctM = r.lengths.total / 1000;
  if (totalDuctM > 0.05) push('vent_hanger', Math.ceil(totalDuctM / 2.0), `덕트 ${totalDuctM.toFixed(1)}m ÷ 2.0m 간격 (참고)`);
  return rows;
}

/* ───────────── 캔버스 드로잉 (뷰어 · PNG 공용) ───────────── */
function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}

export function drawVentCanvas(ctx, tf, design, vent, opt = {}) {
  const v = vent || (design && design.vent);
  const r = v && v.result;
  if (!r) return;
  const S = tf.scale;
  const fontPx = opt.fontPx || 10.5;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  /* 덕트 라우트 — SA/OA 민트 · RA/EA 오렌지 */
  const drawPolys = (polys, col, w) => {
    if (!polys || !polys.length) return;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = w; ctx.setLineDash([]);
    for (const p of polys) {
      if (!p || !p.length) continue;
      ctx.beginPath();
      p.forEach((q, i) => { const X = tf.sx(q.x), Y = tf.sy(q.y); if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); });
      ctx.stroke();
    }
  };
  const wOf = (dia) => Math.max(2.2, Math.min(9, (Number(dia) || 100) / 42));
  ctx.save(); ctx.shadowColor = 'rgba(45,212,191,0.35)'; ctx.shadowBlur = 6;
  drawPolys(r.routes.oa.polys, VENT_COLORS.oa, wOf(r.routes.oa.dia));
  drawPolys(r.routes.sa.polys, VENT_COLORS.sa, wOf(r.routes.sa.dia));
  ctx.restore();
  ctx.save(); ctx.shadowColor = 'rgba(251,146,60,0.35)'; ctx.shadowBlur = 6;
  drawPolys(r.routes.ra.polys, VENT_COLORS.ra, wOf(r.routes.ra.dia));
  drawPolys(r.routes.ea.polys, VENT_COLORS.ea, wOf(r.routes.ea.dia));
  ctx.restore();
  /* 가지 배관 (디퓨저 연결) 더 얇게 */
  const thin = (line, col) => {
    const R = r.routes[line];
    if (!R.items || R.items.length < 1 || !R.polys.length) return;
    const tag = R.dia;
    const w = wOf(ductDia(R.per || r.totalCmh));
    // 마지막 branch poly (stem/bus 제외) 는 이미 위에서 그려짐 — 가지는 별도 색 얇게 덧그림
  };

  /* 라벨 (풍량·관경) */
  if (!opt.hideLabels) {
    ctx.font = `800 ${fontPx}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const l of r.labels || []) {
      const X = tf.sx(l.x), Y = tf.sy(l.y);
      const col = l.kind === 'sa' || l.kind === 'oa' ? '#5EEAD4' : '#FDBA74';
      const tw = ctx.measureText(l.text).width;
      ctx.fillStyle = 'rgba(8,17,32,0.86)';
      rr(ctx, X - tw / 2 - 5, Y - fontPx * 0.85, tw + 10, fontPx * 1.7, 4); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = col; ctx.fillText(l.text, X, Y + 0.5);
    }
  }

  /* 장비 */
  for (const it of v.items) {
    const X = tf.sx(it.x), Y = tf.sy(it.y);
    if (it.kind === 'erv') {
      const M = ductModelOf(Number(it.cmh) || r.selModel);
      const w = Math.max(46, M.size[0] * S), h = Math.max(28, M.size[1] * S);
      ctx.save();
      ctx.shadowColor = 'rgba(20,184,166,0.55)'; ctx.shadowBlur = 10;
      rr(ctx, X - w / 2, Y - h / 2, w, h, 6);
      ctx.fillStyle = 'rgba(8,47,73,0.95)'; ctx.fill();
      ctx.strokeStyle = '#5EEAD4'; ctx.lineWidth = 2; ctx.stroke();
      ctx.restore();
      /* 내부 X (열교환 소자) */
      ctx.save(); ctx.strokeStyle = 'rgba(94,234,212,0.45)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(X - w / 2 + 6, Y - h / 2 + 5); ctx.lineTo(X + w / 2 - 6, Y + h / 2 - 5); ctx.moveTo(X + w / 2 - 6, Y - h / 2 + 5); ctx.lineTo(X - w / 2 + 6, Y + h / 2 - 5); ctx.stroke(); ctx.restore();
      ctx.fillStyle = '#CCFBF1'; ctx.font = `900 ${Math.max(8.5, fontPx - 1)}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(`ERV ${M.cmh}`, X, Y - fontPx * 0.35);
      ctx.fillStyle = '#99F6E4'; ctx.font = `700 ${Math.max(7.5, fontPx - 2.5)}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
      ctx.fillText('전열교환기', X, Y + fontPx * 0.75);
    } else if (it.kind === 'sa' || it.kind === 'ra') {
      const isSa = it.kind === 'sa';
      const col = isSa ? VENT_COLORS.sa : VENT_COLORS.ra;
      const rad = Math.max(6.5, Math.min(18, 240 * S + 3.5));
      ctx.save();
      ctx.beginPath(); ctx.arc(X, Y, rad, 0, Math.PI * 2);
      ctx.fillStyle = isSa ? 'rgba(13,148,136,0.28)' : 'rgba(234,88,12,0.26)'; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath(); ctx.arc(X, Y, rad * 0.45, 0, Math.PI * 2); ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.beginPath();
      for (let a = 0; a < 4; a++) {
        const an = a * Math.PI / 2 + Math.PI / 4;
        ctx.moveTo(X + Math.cos(an) * rad * 0.5, Y + Math.sin(an) * rad * 0.5);
        ctx.lineTo(X + Math.cos(an) * rad * 0.95, Y + Math.sin(an) * rad * 0.95);
      }
      ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
      ctx.font = `900 ${Math.max(7.5, fontPx - 1.8)}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#07131F'; ctx.strokeStyle = 'rgba(8,17,32,0.9)'; ctx.lineWidth = 3;
      const tag = isSa ? 'SA' : 'RA';
      ctx.strokeText(tag, X, Y - rad - fontPx * 0.55);
      ctx.fillStyle = col; ctx.fillText(tag, X, Y - rad - fontPx * 0.55);
    } else if (it.kind === 'oa' || it.kind === 'ea') {
      const isOa = it.kind === 'oa';
      const col = isOa ? VENT_COLORS.oa : VENT_COLORS.ea;
      const w = Math.max(26, 900 * S), h = Math.max(10, 260 * S);
      ctx.save();
      rr(ctx, X - w / 2, Y - h / 2, w, h, 3);
      ctx.fillStyle = isOa ? 'rgba(20,184,166,0.28)' : 'rgba(249,115,22,0.28)'; ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.beginPath();
      for (let i = 1; i <= 3; i++) { const xx = X - w / 2 + (w / 4) * i; ctx.moveTo(xx, Y - h / 2 + 2); ctx.lineTo(xx, Y + h / 2 - 2); }
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      ctx.font = `900 ${Math.max(7.5, fontPx - 1.5)}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillStyle = col; ctx.fillText(isOa ? 'OA 외기' : 'EA 배기', X, Y - h / 2 - 3);
    }
  }
  ctx.restore();
}

/* ───────────── 2400×1400 환기 평면 PNG ───────────── */
function wrapLines(ctx, text, maxW) {
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

export function renderVentPng({ prims, design, meta = {} }) {
  const v = design && design.vent;
  const r = v && v.result;
  const W = 2400, H = 1400;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const FONT = "-apple-system, 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0A1322'); bg.addColorStop(1, '#0B1220');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#E0F2FE'; ctx.font = `900 44px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('에어산출 PRO · 환기(전열교환기 · ERV) 평면 설계', 44, 48);
  ctx.font = `700 23px ${FONT}`; ctx.fillStyle = '#7DD3FC'; ctx.textAlign = 'right';
  ctx.fillText(`${meta.company || '다온소프트'} · ${meta.siteName || '현장명 미입력'} · ${meta.date || ''}`, W - 44, 50);

  const FX = 40, FY = 92, FW = W - 80, FH = 880;
  rr(ctx, FX, FY, FW, FH, 18); ctx.fillStyle = '#0B1424'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#1E3A5F'; ctx.stroke();
  ctx.save(); rr(ctx, FX, FY, FW, FH, 18); ctx.clip();

  const bb = computePrimsBBox(prims);
  let x0 = bb.x0, y0 = bb.y0, x1 = bb.x1, y1 = bb.y1;
  for (const it of (v && v.items) || []) { x0 = Math.min(x0, it.x - 2200); x1 = Math.max(x1, it.x + 2200); y0 = Math.min(y0, it.y - 2200); y1 = Math.max(y1, it.y + 2200); }
  const pad = 46;
  const sx = (FW - pad * 2) / (x1 - x0), sy = (FH - pad * 2) / (y1 - y0);
  const scale = Math.min(sx, sy);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const tf = { scale, sx: (x) => (x - cx) * scale + FX + FW / 2, sy: (y) => FY + FH / 2 - (y - cy) * scale };

  ctx.save(); ctx.strokeStyle = 'rgba(56,189,248,0.06)'; ctx.lineWidth = 1;
  const stepW = Math.pow(10, Math.floor(Math.log10(160 / scale))) * 2;
  for (let xx = Math.floor(x0 / stepW) * stepW; xx <= x1; xx += stepW) { const px = tf.sx(xx); ctx.beginPath(); ctx.moveTo(px, FY); ctx.lineTo(px, FY + FH); ctx.stroke(); }
  for (let yy = Math.floor(y0 / stepW) * stepW; yy <= y1; yy += stepW) { const py = tf.sy(yy); ctx.beginPath(); ctx.moveTo(FX, py); ctx.lineTo(FX + FW, py); ctx.stroke(); }
  ctx.restore();

  drawPrims(ctx, tf, prims, { alpha: 0.68 });
  drawVentCanvas(ctx, tf, design, v, { fontPx: 19, hideLabels: false });

  /* 도면 내 타이틀 블록 */
  const tbW = 560, tbH = 118, tbX = FX + 22, tbY = FY + FH - tbH - 22;
  rr(ctx, tbX, tbY, tbW, tbH, 12); ctx.fillStyle = 'rgba(8,17,32,0.9)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(56,189,248,0.5)'; ctx.stroke();
  ctx.textAlign = 'left'; ctx.fillStyle = '#E0F2FE'; ctx.font = `900 25px ${FONT}`;
  ctx.fillText('환기(ERV) 평면 설계도', tbX + 18, tbY + 32);
  ctx.font = `700 18px ${FONT}`; ctx.fillStyle = '#94A3B8';
  ctx.fillText(`도면: ${meta.drawing || '-'} · 도면번호 M-11`, tbX + 18, tbY + 64);
  ctx.fillText(`작성일 ${meta.date || '-'} · ${meta.company || '다온소프트'} · 에어산출 PRO v4.0`, tbX + 18, tbY + 94);
  ctx.restore();

  /* 하단 밴드 — 범례 · 요약 */
  const BY = FY + FH + 14, BH = H - BY - 18;
  rr(ctx, FX, BY, FW, BH, 16); ctx.fillStyle = 'rgba(17,27,46,0.95)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#1E2D45'; ctx.stroke();
  const lx = FX + 30, ly = BY + 32;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = `900 21px ${FONT}`; ctx.fillStyle = '#7DD3FC';
  ctx.fillText('범례 LEGEND', lx, ly);
  const legend = [
    ['line', VENT_COLORS.sa, '급기 SA (신선한 공기)'], ['line', VENT_COLORS.oa, '외기 OA (루버)'],
    ['line', VENT_COLORS.ra, '환기 RA (실내 공기)'], ['line', VENT_COLORS.ea, '배기 EA (루버)'],
    ['box', '#5EEAD4', '전열교환기 ERV (천장형)'], ['dot', VENT_COLORS.sa, '급기 디퓨저 SA'],
    ['dot', VENT_COLORS.ra, '환기 디퓨저 RA']
  ];
  legend.forEach((g, i) => {
    const col = i < 4 ? 0 : 1, row = i % 4;
    const x = lx + col * 340, y = ly + 44 + row * 34;
    ctx.save(); ctx.strokeStyle = g[1]; ctx.fillStyle = g[1]; ctx.lineWidth = 3.4;
    ctx.beginPath();
    if (g[0] === 'box') { rr(ctx, x + 6, y - 10, 32, 20, 4); ctx.fillStyle = 'rgba(8,47,73,0.95)'; ctx.fill(); ctx.lineWidth = 2.2; ctx.stroke(); }
    else if (g[0] === 'dot') { ctx.arc(x + 22, y, 9, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.arc(x + 22, y, 3.5, 0, Math.PI * 2); ctx.fill(); }
    else { ctx.moveTo(x, y); ctx.lineTo(x + 46, y); ctx.stroke(); }
    ctx.restore();
    ctx.font = `700 18px ${FONT}`; ctx.fillStyle = '#CBD5E1'; ctx.textAlign = 'left';
    ctx.fillText(g[2], x + 58, y);
  });

  /* 요약 */
  const sxx = FX + 760;
  ctx.font = `900 21px ${FONT}`; ctx.fillStyle = '#7DD3FC'; ctx.fillText('환기 설계 요약 SUMMARY', sxx, ly);
  ctx.font = `700 18px ${FONT}`;
  const lines = [];
  if (r) {
    lines.push(`총 필요 환기 풍량: ${r.totalCmh.toLocaleString('ko-KR')} CMH · 추천 ERV: ${r.rec.cmh} CMH × ${r.rec.count}대 (배치 ${r.counts.erv}대 · 용량 ${r.capacity} CMH · ${r.ratio}%)`);
    lines.push(`디퓨저: 급기(SA) ${r.counts.sa}개 · 환기(RA) ${r.counts.ra}개 · 루버: 외기(OA) ${r.counts.oa}개 · 배기(EA) ${r.counts.ea}개`);
    lines.push(`덕트 합계: SA ${(r.lengths.sa / 1000).toFixed(1)}m · RA ${(r.lengths.ra / 1000).toFixed(1)}m · OA ${(r.lengths.oa / 1000).toFixed(1)}m · EA ${(r.lengths.ea / 1000).toFixed(1)}m = ${(r.lengths.total / 1000).toFixed(1)}m`);
    const diaTxt = Object.keys(r.ductByDia).sort((a, b) => a - b).map(d => `Φ${d} ${(r.ductByDia[d] / 1000).toFixed(1)}m`).join(' · ') || '-';
    lines.push(`직경별 스파이럴 덕트: ${diaTxt}`);
    lines.push(`실별: ${r.rooms.map(x => `${x.name} ${x.cmh}CMH`).join(' / ')}`);
  } else lines.push('환기 배치 없음 — [🪄 환기 예시 배치]를 실행하세요.');
  lines.forEach((t, i) => { ctx.fillStyle = '#E2E8F0'; ctx.fillText(t, sxx, ly + 40 + i * 30); });

  /* 고지 */
  const nx = FX + 1780, nw = FX + FW - nx - 28;
  ctx.font = `900 20px ${FONT}`; ctx.fillStyle = '#FCD34D'; ctx.fillText('⚠ 고지 NOTICE', nx, ly);
  ctx.font = `700 16.5px ${FONT}`; ctx.fillStyle = '#FDE68A';
  wrapLines(ctx, VENT_NOTICE, nw).slice(0, 4).forEach((t, i) => ctx.fillText(t, nx, ly + 38 + i * 26));
  return cv;
}

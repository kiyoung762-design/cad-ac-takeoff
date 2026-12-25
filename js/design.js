/* =====================================================================
   에어산출 PRO v2.0 — 자동 배관 설계 엔진 (Auto-Design)
   · 실내기·실외기 배치 → 직교(Manhattan) 트렁크-브랜치 배관 자동 라우팅
   · 냉매(액관/가스관) · 드레인 · 전원 · 통신 4공종 평행 오프셋 분리
   · 분기관(Y관) 자동 배치 · 구간별 동관 관경 자동 제안(일반 VRF 참고표)
   · 실외기 용량 추천 · 접속률(%) 계산
   · 설계 DXF 엔티티 생성 · 오버레이/PNG 렌더링
   ===================================================================== */
import { aciInfo } from './dxf.js?v=2';

/* ─────────────── 상수 ─────────────── */
export const INDOOR_TYPES = {
  '4way': { id: '4way', label: '4WAY 카세트', short: '4WAY', block: 'AC_4WAY', eqId: 'eq_indoor_4way', half: 520, size: [1040, 1040], icon: '⊞' },
  '1way': { id: '1way', label: '1WAY', short: '1WAY', block: 'AC_1WAY', eqId: 'eq_indoor_1way', half: 170, size: [920, 340], icon: '▭' },
  'round': { id: 'round', label: '원형 카세트', short: '원형', block: 'AC_ROUND', eqId: 'eq_indoor_round', half: 440, size: [880, 880], icon: '◎' },
  'duct': { id: 'duct', label: '덕트형', short: '덕트', block: 'AC_DUCT', eqId: 'eq_indoor_duct', half: 320, size: [1200, 640], icon: '▥' },
  'wall': { id: 'wall', label: '벽걸이', short: '벽걸', block: 'AC_WALL', eqId: 'eq_indoor_wall', half: 160, size: [980, 320], icon: '▬' }
};
export const INDOOR_TYPE_LIST = ['4way', '1way', 'round', 'duct', 'wall'].map(k => INDOOR_TYPES[k]);

export const KW_PRESETS = [
  { kw: 2.3, pyeong: 6 }, { kw: 3.2, pyeong: 8 }, { kw: 4.0, pyeong: 10 }, { kw: 5.2, pyeong: 13 },
  { kw: 6.0, pyeong: 15 }, { kw: 7.2, pyeong: 18 }, { kw: 8.3, pyeong: 21 }, { kw: 10.0, pyeong: 25 }, { kw: 14.5, pyeong: 36 }
];
export const ODU_STEPS = [4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64];
export const KW_PER_HP = 2.8;
/* 일반 VRF 참고 규격표 — 하류 누적 냉방용량(kW) → 동관 관경 (액관 / 가스관, mm) */
export const DIA_TABLE = [
  { max: 4.0, liq: 6.35, gas: 12.7 },
  { max: 11.2, liq: 9.52, gas: 15.88 },
  { max: 22.4, liq: 9.52, gas: 19.05 },
  { max: 33.5, liq: 12.7, gas: 22.2 },
  { max: 45.0, liq: 12.7, gas: 28.58 },
  { max: Infinity, liq: 15.88, gas: 28.58 }
];
export const DESIGN_NOTICE = '일반 VRF 기준 1차 자동 설계 초안입니다. 최종 시공·발주 전 삼성 DVM Pro / LG LATS 등 제조사 공식 설계 프로그램으로 반드시 검산하세요.';

/* 4공종 평행 오프셋 (트렁크 수직방향 v 기준, mm) — 냉매는 트렁크 중심(0) */
export const DISC_OFF = {
  drain: { main: -450, branch: 330, color: '#34D399', label: '드레인' },
  power: { main: -830, branch: 640, color: '#FBBF24', label: '전원' },
  comm: { main: -1210, branch: 950, color: '#E879F9', label: '통신/제어' }
};

export const DESIGN_LAYERS = {
  'AC-REF-MAIN': { name: 'AC-REF-MAIN', color: 4, linetype: 'CONTINUOUS', desc: '냉매 주배관(트렁크)' },
  'AC-REF-BRANCH': { name: 'AC-REF-BRANCH', color: 4, linetype: 'CONTINUOUS', desc: '냉매 가지배관' },
  'AC-DRAIN': { name: 'AC-DRAIN', color: 3, linetype: 'CONTINUOUS', desc: '드레인 배관' },
  'AC-POWER': { name: 'AC-POWER', color: 2, linetype: 'DASHED', desc: '전원선' },
  'AC-COMM': { name: 'AC-COMM', color: 6, linetype: 'CENTER', desc: '통신/제어선' },
  'AC-IDU': { name: 'AC-IDU', color: 7, linetype: 'CONTINUOUS', desc: '실내기·리모컨' },
  'AC-ODU': { name: 'AC-ODU', color: 7, linetype: 'CONTINUOUS', desc: '실외기' },
  'AC-YBRANCH': { name: 'AC-YBRANCH', color: 5, linetype: 'CONTINUOUS', desc: '분기관(Y관)' },
  'AC-LABEL': { name: 'AC-LABEL', color: 8, linetype: 'CONTINUOUS', desc: '관경·기기 라벨' }
};

/* 빈 오피스 건축도면 실명 → 예시 배치 규칙 (라벨 좌표 기준 상대 위치 mm) */
const ROOM_SPECS = [
  { key: '대회의실', match: /대회의실/, units: [[-2300, 2500, '4way', 7.2], [2300, 2500, '4way', 7.2]] },
  { key: '임원실', match: /임원실/, units: [[-1500, 2500, '4way', 5.2]] },
  { key: '회의실', match: /회의실/, units: [[-1500, 2500, '4way', 7.2]] },
  { key: '오픈오피스', match: /오픈\s*오피스/, units: [[-5000, 2900, '4way', 5.2], [1000, 2900, '4way', 5.2], [7000, 2900, '4way', 5.2]] },
  { key: '탕비실', match: /탕비실/, units: [[0, 4400, '1way', 2.3]] },
  { key: '실외기실', match: /실외기실/, odu: [0, -2600] }
];

/* ─────────────── 규격 계산 ─────────────── */
export function pipeDia(kw) {
  for (const r of DIA_TABLE) if (kw <= r.max + 1e-6) return r;
  return DIA_TABLE[DIA_TABLE.length - 1];
}
export function diaText(dia) { return `Ø${dia.liq}/${dia.gas}`; }

export function recommendOdu(totalKw) {
  if (!(totalKw > 0)) return null;
  const totalHP = totalKw / KW_PER_HP;
  let hp = ODU_STEPS[ODU_STEPS.length - 1];
  for (const s of ODU_STEPS) { if (s >= totalHP - 1e-6) { hp = s; break; } }
  return { hp, kw: Math.round(hp * KW_PER_HP * 10) / 10, totalHP: Math.round(totalHP * 100) / 100 };
}

/* ─────────────── 도면에서 방 라벨 찾기 (예시 배치용) ─────────────── */
export function detectRooms(parsed) {
  const out = {};
  if (!parsed) return out;
  for (const e of parsed.entities) {
    if (e.type !== 'TEXT' && e.type !== 'MTEXT') continue;
    const t = String(e.text || '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    for (const spec of ROOM_SPECS) {
      if (out[spec.key]) continue;
      if (spec.match.test(t)) out[spec.key] = { x: e.x, y: e.y, text: t };
    }
  }
  return out;
}

/* 예시 배치 — 도면 안에 실내기 7~8대 + 실외기 1대 */
export function suggestExample(parsed, bbox) {
  const rooms = detectRooms(parsed);
  const items = [];
  let n = 0;
  const addIndoor = (x, y, type, kw) => { items.push({ id: 'd' + (++n), kind: 'indoor', type, kw, x: Math.round(x), y: Math.round(y) }); };
  const found = Object.keys(rooms).length;
  if (found >= 3) {
    for (const spec of ROOM_SPECS) {
      const r = rooms[spec.key]; if (!r) continue;
      if (spec.units) for (const [dx, dy, type, kw] of spec.units) addIndoor(r.x + dx, r.y + dy, type, kw);
      if (spec.odu) items.push({ id: 'd' + (++n), kind: 'outdoor', type: 'odu', kw: null, x: Math.round(r.x + spec.odu[0]), y: Math.round(r.y + spec.odu[1]) });
    }
  }
  // 실외기가 없으면 도면 우하단 여백에 배치
  if (!items.some(i => i.kind === 'outdoor') && bbox) {
    const w = bbox.x1 - bbox.x0, h = bbox.y1 - bbox.y0;
    items.push({ id: 'd' + (++n), kind: 'outdoor', type: 'odu', kw: null, x: Math.round(bbox.x0 + w * 0.9), y: Math.round(bbox.y0 + h * 0.08) });
  }
  // 방 라벨이 없는 도면 → 도면 범위 안에 2행 × 4열 그리드로 배치
  if (!items.some(i => i.kind === 'indoor') && bbox) {
    const w = bbox.x1 - bbox.x0, h = bbox.y1 - bbox.y0;
    const cols = [0.12, 0.36, 0.6, 0.84];
    const rows = [0.24, 0.76];
    for (const ry of rows) for (const cx of cols) addIndoor(bbox.x0 + w * cx, bbox.y0 + h * ry, '4way', 5.2);
  }
  return items;
}

/* ─────────────── 직교 라우팅 엔진 ─────────────── */
function polyLen(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); return L; }

export function computeRouting(items, opts = {}) {
  const indoor = (items || []).filter(i => i.kind === 'indoor');
  const outdoor = (items || []).find(i => i.kind === 'outdoor');
  if (!indoor.length) return { error: '실내기를 1대 이상 배치하세요.' };
  if (!outdoor) return { error: '실외기를 1대 배치하세요.' };

  const xs = indoor.map(i => i.x), ys = indoor.map(i => i.y);
  const spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
  let dir = opts.trunkDir || 'auto';
  if (dir === 'auto') dir = spanX >= spanY ? 'h' : 'v';

  // u = 트렁크 방향 축, v = 트렁크 수직 축
  const UV = (p) => dir === 'h' ? { u: p.x, v: p.y } : { u: p.y, v: p.x };
  const P = (u, v) => dir === 'h' ? { x: u, y: v } : { x: v, y: u };

  const nodes = indoor.map(i => { const t = INDOOR_TYPES[i.type] || INDOOR_TYPES['4way']; const q = UV(i); return { item: i, u: q.u, v: q.v, kw: Number(i.kw) || 0, half: t.half }; });
  const vs = nodes.map(a => a.v);
  const T = (Math.min(...vs) + Math.max(...vs)) / 2;     // 분포 중심축

  // 가지 위치 충돌 보정 (최소 900mm 간격)
  const MIN_SEP = 900;
  const sorted = nodes.slice().sort((a, b) => a.u - b.u);
  let prev = -Infinity;
  for (const a of sorted) { let bu = a.u; if (bu - prev < MIN_SEP) bu = prev + MIN_SEP; a.bu = bu; prev = bu; }
  for (const a of sorted) {
    a.side = Math.sign(T - a.v) || 1;
    a.vEdge = a.v + a.side * (a.half * 0.92);
    a.dia = pipeDia(a.kw);
    a.len = Math.abs(a.bu - a.u) + Math.abs(T - a.vEdge);
  }
  const totalKw = Math.round(nodes.reduce((s, a) => s + a.kw, 0) * 100) / 100;
  const rec = recommendOdu(totalKw);
  const ratio = rec && rec.kw > 0 ? totalKw / rec.kw * 100 : 0;
  let ratioStatus = '적정', ratioClass = 'ok';
  if (ratio > 130) { ratioStatus = '용량 초과 · 실외기 증설 필요'; ratioClass = 'bad'; }
  else if (ratio < 50) { ratioStatus = '저부하 · 실외기 용량 확인'; ratioClass = 'warn'; }

  const o = UV(outdoor);
  const oSide = Math.sign(T - o.v) || 1;
  const oVEdge = o.v + oSide * 500;
  const riserLen = Math.abs(T - oVEdge);

  // 트렁크 노드(가지 u + 실외기 접속 u) 정렬
  const uset = new Set(nodes.map(a => Math.round(a.bu * 10) / 10));
  uset.add(Math.round(o.u * 10) / 10);
  const us = [...uset].sort((a, b) => a - b);

  // 구간별 하류 누적 용량
  const segs = [];
  for (let i = 0; i < us.length - 1; i++) {
    const a = us[i], b = us[i + 1];
    let cap = 0;
    if (o.u <= a + 1e-6) cap = nodes.reduce((s, n) => s + (n.bu >= b - 1e-6 ? n.kw : 0), 0);
    else cap = nodes.reduce((s, n) => s + (n.bu <= a + 1e-6 ? n.kw : 0), 0);
    if (cap > 0) segs.push({ a, b, len: b - a, cap: Math.round(cap * 100) / 100, dia: pipeDia(cap) });
  }
  const trunkA = us[0], trunkB = us[us.length - 1];

  // 냉매 경로 폴리라인 (트렁크 + 라이저)
  const refMain = [];
  const leftNodes = us.filter(u => u < o.u - 1e-6).sort((a, b) => b - a);
  const rightNodes = us.filter(u => u > o.u + 1e-6).sort((a, b) => a - b);
  const armPts = (list) => list.map(u => P(u, T));
  if (leftNodes.length) refMain.push([P(o.u, oVEdge), P(o.u, T), ...armPts(leftNodes)]);
  if (rightNodes.length) {
    const arm = armPts(rightNodes);
    if (leftNodes.length) refMain.push([P(o.u, T), ...arm]);
    else refMain.push([P(o.u, oVEdge), P(o.u, T), ...arm]);
  }
  if (!refMain.length) refMain.push([P(o.u, oVEdge), P(o.u, T)]);

  const refBranch = nodes.map(a => {
    const pts = [P(a.u, a.vEdge)];
    if (Math.abs(a.bu - a.u) > 1) pts.push(P(a.bu, a.vEdge));
    pts.push(P(a.bu, T));
    return pts;
  });

  // 드레인·전원·통신 (평행 오프셋)
  const oduSide = o.u >= (trunkA + trunkB) / 2 ? 1 : -1;
  const svc = {};
  for (const key of ['drain', 'power', 'comm']) {
    const off = DISC_OFF[key];
    const mainV = T + off.main;
    const bus = nodes.map(a => a.bu + off.branch).sort((a, b) => a - b);
    const uA = oduSide > 0 ? bus[bus.length - 1] : bus[0];
    const uB = oduSide > 0 ? bus[0] : bus[bus.length - 1];
    const main = [P(uA, mainV), P(uB, mainV)];
    const branch = nodes.map(a => {
      const pts = [P(a.u, a.vEdge), P(a.bu + off.branch, a.vEdge), P(a.bu + off.branch, mainV)];
      return pts;
    });
    svc[key] = { main, branch, mainV, headU: uA, polys: [main, ...branch], len: polyLen(main) + branch.reduce((s, p) => s + polyLen(p), 0), head: P(uA, mainV) };
  }

  // Y관 (분기관) — 실내기 N대면 N−1개 (양쪽 트렁크 팔의 끝단은 엘보)
  const yJoints = [];
  if (nodes.length >= 2) {
    const bothArms = leftNodes.length > 0 && rightNodes.length > 0;
    const terminals = new Set([leftNodes[0], rightNodes[0]].filter(v => v !== undefined));
    const list = nodes.filter(a => !terminals.has(a.bu)).map(a => ({ u: a.bu, v: T }));
    if (bothArms) list.push({ u: o.u, v: T });
    list.sort((p, q) => p.u - q.u);
    list.forEach((p, i) => { const xy = P(p.u, p.v); yJoints.push({ x: xy.x, y: xy.y, u: p.u, v: p.v, label: 'Y' + (i + 1) }); });
  }

  // 구간별 관경 라벨 + 스케줄
  const labels = [];
  const schedule = [];
  // 라이저
  if (riserLen > 400) {
    const dia = pipeDia(totalKw);
    const mid = P(o.u, (oVEdge + T) / 2);
    labels.push({ x: mid.x, y: mid.y, text: diaText(dia), liq: dia.liq, gas: dia.gas, cap: totalKw, kind: 'riser' });
    schedule.push({ kind: '주배관(입상)', pos: `ODU→트렁크`, len: riserLen, cap: totalKw, dia });
  }
  // 트렁크 구간
  let flip = 0;
  for (const s of segs) {
    const mid = P((s.a + s.b) / 2, T);
    labels.push({ x: mid.x, y: mid.y, text: diaText(s.dia), liq: s.dia.liq, gas: s.dia.gas, cap: s.cap, kind: 'main', len: s.len, short: s.len < 900, flip: (flip++) % 2 });
    schedule.push({ kind: '주배관(트렁크)', pos: dir === 'h' ? `X ${Math.round(s.a)}~${Math.round(s.b)}` : `Y ${Math.round(s.a)}~${Math.round(s.b)}`, len: s.len, cap: s.cap, dia: s.dia });
  }
  // 가지
  for (const a of sorted.slice().sort((p, q) => p.bu - q.bu)) {
    const mid = P(a.bu, (a.vEdge + T) / 2);
    labels.push({ x: mid.x, y: mid.y, text: diaText(a.dia), liq: a.dia.liq, gas: a.dia.gas, cap: a.kw, kind: 'branch', len: Math.abs(T - a.vEdge) });
    schedule.push({ kind: '가지배관', pos: `IDU@${dir === 'h' ? 'X ' + Math.round(a.u) : 'Y ' + Math.round(a.u)}`, len: Math.abs(T - a.vEdge), cap: a.kw, dia: a.dia });
  }

  const refMainLen = refMain.reduce((s, p) => s + polyLen(p), 0);
  const refBranchLen = refBranch.reduce((s, p) => s + polyLen(p), 0);

  return {
    dir, T, trunkA, trunkB,
    totalKw, totalHP: rec ? rec.totalHP : 0, rec, ratio, ratioStatus, ratioClass,
    odu: { x: outdoor.x, y: outdoor.y, hp: rec ? rec.hp : null, kw: rec ? rec.kw : null, u: o.u, v: o.v },
    indoor: indoor.map(a => ({ ...a })),
    branches: nodes.slice().sort((p, q) => p.bu - q.bu).map((a, i) => ({ idx: i + 1, id: a.item.id, u: a.u, bu: a.bu, v: a.v, vEdge: a.vEdge, side: a.side, kw: a.kw, len: a.len, dia: a.dia, x: a.item.x, y: a.item.y, type: a.item.type })),
    segs, yJoints, labels, schedule,
    routes: { refMain, refBranch, drain: svc.drain.polys, power: svc.power.polys, comm: svc.comm.polys },
    svcInfo: { drain: { mainV: svc.drain.mainV, head: svc.drain.head }, power: { mainV: svc.power.mainV, head: svc.power.head }, comm: { mainV: svc.comm.mainV, head: svc.comm.head } },
    lengths: { refMain: refMainLen, refBranch: refBranchLen, refTotal: refMainLen + refBranchLen, drain: svc.drain.len, power: svc.power.len, comm: svc.comm.len },
    yCount: yJoints.length,
    remoteCount: indoor.length,
    notice: DESIGN_NOTICE
  };
}

/* ─────────────── 설계 → 파서 엔티티 (산출 연동 · DXF 내보내기 공용) ─────────────── */
function effOf(layer) {
  const L = DESIGN_LAYERS[layer] || { color: 7, linetype: 'CONTINUOUS' };
  const aci = Math.abs(L.color || 7);
  const hex = aciInfo(aci).hex;
  return {
    ck: `ACI:${aci}`, aci, hex, trueColor: null,
    cLabel: `${aciInfo(aci).name} (${aci})`,
    lt: L.linetype || 'CONTINUOUS',
    ltDef: { name: L.linetype || 'CONTINUOUS', desc: '', pattern: L.linetype === 'DASHED' ? [6, -3] : L.linetype === 'CENTER' ? [12, -2.5, 2.5, -2.5] : [] }
  };
}
const effCache = {};
function layerEff(layer) { if (!effCache[layer]) effCache[layer] = effOf(layer); return effCache[layer]; }

function E(layer, obj) { return Object.assign({ layer, color: null, trueColor: null, linetype: null, ltscale: 1, paper: false, handle: null, eff: layerEff(layer) }, obj); }
function ePoly(layer, pts, closed = false) { return E(layer, { type: 'LWPOLYLINE', pts: pts.map(p => ({ x: p.x, y: p.y, bulge: 0 })), closed }); }
function eLine(layer, x1, y1, x2, y2) { return E(layer, { type: 'LINE', x1, y1, x2, y2 }); }
function eText(layer, x, y, text, h = 240, rot = 0) { return E(layer, { type: 'TEXT', x, y, h, rot, text }); }
function eInsert(layer, name, x, y, rot = 0) { return E(layer, { type: 'INSERT', name, x, y, sx: 1, sy: 1, rot, cols: 1, rows: 1 }); }
function eCircle(layer, cx, cy, r) { return E(layer, { type: 'CIRCLE', cx, cy, r }); }

/* 설계 심볼 블록 정의 (파서 형식 — layer 0, 색상은 INSERT를 따라감) */
function bPoly(pts, closed = true) { return { type: 'LWPOLYLINE', layer: '0', pts: pts.map(p => ({ x: p[0], y: p[1], bulge: 0 })), closed, eff: { ck: 'ACI:7', aci: 7, hex: '#FFFFFF', lt: 'CONTINUOUS', cLabel: '', ltDef: {} } }; }
function bLine(x1, y1, x2, y2) { return { type: 'LINE', layer: '0', x1, y1, x2, y2, eff: { ck: 'ACI:7', aci: 7, hex: '#FFFFFF', lt: 'CONTINUOUS', cLabel: '', ltDef: {} } }; }
function bCircle(cx, cy, r) { return { type: 'CIRCLE', layer: '0', cx, cy, r, eff: { ck: 'ACI:7', aci: 7, hex: '#FFFFFF', lt: 'CONTINUOUS', cLabel: '', ltDef: {} } }; }

export function designBlocks() {
  const blocks = {};
  const mk = (name, ents) => { blocks[name] = { name, base: { x: 0, y: 0 }, entities: ents }; };
  // 4WAY 카세트 — 정사각 + X 대각선 + 4방향 토출 화살표
  {
    const e = [bPoly([[-520, -520], [520, -520], [520, 520], [-520, 520]]), bCircle(0, 0, 420), bCircle(0, 0, 140),
      bLine(-500, -500, 500, 500), bLine(-500, 500, 500, -500)];
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const ax = dx * 640, ay = dy * 640, bx = dx * 520 + dy * 130, by = dy * 520 + dx * 130;
      e.push(bPoly([[dx * 540 + dy * 120, dy * 540 + dx * 120], [ax, ay], [dx * 540 - dy * 120, dy * 540 - dx * 120]], false));
    }
    mk('AC_4WAY', e);
  }
  // 1WAY — 직사각 1토출
  {
    const e = [bPoly([[-460, -170], [460, -170], [460, 170], [-460, 170]]), bLine(-380, -60, 380, -60), bLine(-380, 60, 380, 60), bCircle(-330, 0, 44), bCircle(330, 0, 44)];
    e.push(bPoly([[-120, -260], [0, -380], [120, -260]], false));
    mk('AC_1WAY', e);
  }
  // 원형 카세트 — 동심원
  { mk('AC_ROUND', [bCircle(0, 0, 440), bCircle(0, 0, 300), bCircle(0, 0, 140), bLine(-420, 0, 420, 0), bLine(0, -420, 0, 420)]); }
  // 덕트형 — 사각 덕트 박스
  { mk('AC_DUCT', [bPoly([[-600, -320], [600, -320], [600, 320], [-600, 320]]), bPoly([[-520, -240], [520, -240], [520, 240], [-520, 240]]), bLine(-520, -240, 520, 240), bLine(-520, 240, 520, -240), bLine(-260, -240, -260, 240), bLine(0, -240, 0, 240), bLine(260, -240, 260, 240)]); }
  // 벽걸이 — 슬림 직사각
  { mk('AC_WALL', [bPoly([[-490, -160], [490, -160], [490, 160], [-490, 160]]), bLine(-420, 80, 420, 80), bLine(-420, 0, 420, 0), bLine(-420, -80, 420, -80), bCircle(390, 0, 30)]); }
  // 실외기 — 이중팬 박스 ODU
  {
    const e = [bPoly([[-900, -500], [900, -500], [900, 500], [-900, 500]]), bPoly([[-860, -460], [860, -460], [860, 460], [-860, 460]]),
      bCircle(-430, 0, 330), bCircle(-430, 0, 90), bCircle(430, 0, 330), bCircle(430, 0, 90),
      bLine(-730, -300, -130, 300), bLine(-730, 300, -130, -300), bLine(130, -300, 730, 300), bLine(130, 300, 730, -300),
      bLine(-900, -580, -620, -580), bLine(620, -580, 900, -580), bLine(-900, 580, -620, 580), bLine(620, 580, 900, 580)];
    mk('AC_ODU', e);
  }
  // Y관 — 다이아몬드 심볼
  { mk('AC_YBRANCH', [bPoly([[0, 190], [190, 0], [0, -190], [-190, 0]]), bCircle(0, 0, 70)]); }
  // 유선 리모컨
  { mk('AC_REMOTE', [bPoly([[-110, -70], [110, -70], [110, 70], [-110, 70]]), bLine(-70, 24, 70, 24), bLine(-70, -4, 70, -4), bCircle(62, -42, 14)]); }
  return blocks;
}

export function buildDesignEntities(design, result) {
  if (!result || result.error) return { entities: [], blocks: {}, layers: DESIGN_LAYERS };
  const ents = [];
  // 냉매 주배관 · 가지배관
  result.routes.refMain.forEach(p => ents.push(ePoly('AC-REF-MAIN', p)));
  result.routes.refBranch.forEach(p => ents.push(ePoly('AC-REF-BRANCH', p)));
  // 드레인 · 전원 · 통신
  for (const key of ['drain', 'power', 'comm']) for (const p of result.routes[key] || []) ents.push(ePoly('AC-' + key.toUpperCase(), p));
  // 서비스 헤드(드레인 입상 · 분전반 · 중앙제어)
  const sv = result.svcInfo;
  if (sv) {
    ents.push(eCircle('AC-DRAIN', sv.drain.head.x, sv.drain.head.y, 230));
    ents.push(eCircle('AC-POWER', sv.power.head.x, sv.power.head.y, 250));
    ents.push(eCircle('AC-COMM', sv.comm.head.x, sv.comm.head.y, 250));
    ents.push(eText('AC-LABEL', sv.drain.head.x + 300, sv.drain.head.y - 420, 'D 드레인 입상', 210));
    ents.push(eText('AC-LABEL', sv.power.head.x + 300, sv.power.head.y + 300, 'P 분전반', 210));
    ents.push(eText('AC-LABEL', sv.comm.head.x + 300, sv.comm.head.y + 300, 'C 중앙제어', 210));
  }
  // Y관
  for (const y of result.yJoints) {
    ents.push(eInsert('AC-YBRANCH', 'AC_YBRANCH', y.x, y.y));
    ents.push(eText('AC-LABEL', y.x + 260, y.y + 220, y.label, 230));
  }
  // 실내기 + 유선리모컨
  result.indoor.forEach((it, i) => {
    const t = INDOOR_TYPES[it.type] || INDOOR_TYPES['4way'];
    ents.push(eInsert('AC-IDU', t.block, it.x, it.y));
    ents.push(eInsert('AC-IDU', 'AC_REMOTE', it.x + 1450, it.y - 1380));
    ents.push(eText('AC-LABEL', it.x - 560, it.y - 820, `IDU-${i + 1} ${it.kw}kW`, 240));
  });
  // 실외기
  if (result.odu) {
    ents.push(eInsert('AC-ODU', 'AC_ODU', result.odu.x, result.odu.y));
    const lb = `ODU ${result.odu.hp || ''}HP ${result.odu.kw || ''}kW`.trim();
    ents.push(eText('AC-LABEL', result.odu.x - 800, result.odu.y + 760, lb, 280));
  }
  // 관경 라벨
  for (const l of result.labels) {
    const w = l.text.length * 138;
    ents.push(eText('AC-LABEL', Math.round(l.x - w / 2), Math.round(l.y - 80), l.text, 230));
  }
  return { entities: ents, blocks: designBlocks(), layers: DESIGN_LAYERS };
}

/* 설계를 원본 parsed에 합쳐 새 parsed 반환 (산출 연동 + CAD 뷰어 표시용) */
export function mergeDesignIntoParsed(baseParsed, design, result) {
  const { entities, blocks, layers } = buildDesignEntities(design, result);
  const parsed = {
    header: { ...baseParsed.header },
    layers: { ...baseParsed.layers },
    ltypes: { ...baseParsed.ltypes },
    blocks: { ...baseParsed.blocks },
    entities: [...baseParsed.entities, ...entities],
    dims: [...baseParsed.dims],
    stats: { ...baseParsed.stats }
  };
  for (const k in layers) parsed.layers[k] = { ...layers[k], flags: 0, trueColor: null };
  if (!parsed.ltypes['DASHED']) parsed.ltypes['DASHED'] = { name: 'DASHED', desc: 'Dashed', pattern: [6, -3] };
  if (!parsed.ltypes['CENTER']) parsed.ltypes['CENTER'] = { name: 'CENTER', desc: 'Center', pattern: [12, -2.5, 2.5, -2.5] };
  for (const k in blocks) parsed.blocks[k] = blocks[k];
  return parsed;
}

/* ─────────────── 직교 폴리라인 평행 오프셋 (냉매 액관·가스관 트윈 렌더용) ─────────────── */
export function offsetManhattan(pts, d) {
  if (!pts || pts.length < 2) return pts || [];
  const n = pts.length;
  const segs = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y;
    const L = Math.hypot(dx, dy) || 1;
    segs.push({ nx: -dy / L * d, ny: dx / L * d });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) out.push({ x: pts[0].x + segs[0].nx, y: pts[0].y + segs[0].ny });
    else if (i === n - 1) out.push({ x: pts[n - 1].x + segs[n - 2].nx, y: pts[n - 1].y + segs[n - 2].ny });
    else {
      const a = segs[i - 1], b = segs[i];
      // 직교 꺾임: 모서리 = 점 + 두 방향 오프셋의 합 (일직선이면 하나만)
      const straight = Math.abs(a.nx - b.nx) + Math.abs(a.ny - b.ny) < 1e-6;
      out.push({ x: pts[i].x + (straight ? a.nx : a.nx + b.nx), y: pts[i].y + (straight ? a.ny : a.ny + b.ny) });
    }
  }
  return out;
}

/* ─────────────── 오버레이 렌더 (뷰어 캔버스 · PNG 공용) ─────────────── */
function tl(ctx, text, x, y, size, color, align = 'center', weight = 800) {
  ctx.font = `${weight} ${size}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(2, size * 0.28); ctx.strokeStyle = 'rgba(7,13,24,0.88)'; ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
}

function pill(ctx, text, x, y, fontPx, opt = {}) {
  const padX = Math.round(fontPx * 0.55), h = Math.round(fontPx * 1.55);
  ctx.font = `800 ${fontPx}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`;
  const w = ctx.measureText(text).width + padX * 2;
  const rx = x - w / 2, ry = y - h / 2, r = Math.min(7, h / 2);
  ctx.beginPath();
  ctx.moveTo(rx + r, ry); ctx.lineTo(rx + w - r, ry); ctx.quadraticCurveTo(rx + w, ry, rx + w, ry + r);
  ctx.lineTo(rx + w, ry + h - r); ctx.quadraticCurveTo(rx + w, ry + h, rx + w - r, ry + h);
  ctx.lineTo(rx + r, ry + h); ctx.quadraticCurveTo(rx, ry + h, rx, ry + h - r);
  ctx.lineTo(rx, ry + r); ctx.quadraticCurveTo(rx, ry, rx + r, ry); ctx.closePath();
  ctx.fillStyle = opt.fill || 'rgba(6,14,27,0.92)'; ctx.fill();
  ctx.lineWidth = Math.max(1, fontPx * 0.12); ctx.strokeStyle = opt.border || 'rgba(56,189,248,0.75)'; ctx.stroke();
  ctx.fillStyle = opt.color || '#BAE6FD'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + fontPx * 0.04);
}

function pill2(ctx, l, x, y, fontPx) {
  const f1 = fontPx, f2 = fontPx * 0.92;
  const t1 = 'Ø' + l.liq, t2 = String(l.gas);
  ctx.font = `800 ${f1}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`; const w1 = ctx.measureText(t1).width;
  ctx.font = `700 ${f2}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`; const w2 = ctx.measureText(t2).width;
  const padX = Math.max(2, Math.round(fontPx * 0.32));
  const w = Math.max(w1, w2) + padX * 2, h = Math.round(fontPx * 2.3);
  const rx = x - w / 2, ry = y - h / 2, r = Math.min(6, h * 0.22);
  ctx.beginPath();
  ctx.moveTo(rx + r, ry); ctx.lineTo(rx + w - r, ry); ctx.quadraticCurveTo(rx + w, ry, rx + w, ry + r);
  ctx.lineTo(rx + w, ry + h - r); ctx.quadraticCurveTo(rx + w, ry + h, rx + w - r, ry + h);
  ctx.lineTo(rx + r, ry + h); ctx.quadraticCurveTo(rx, ry + h, rx, ry + h - r);
  ctx.lineTo(rx, ry + r); ctx.quadraticCurveTo(rx, ry, rx + r, ry); ctx.closePath();
  ctx.fillStyle = 'rgba(6,14,27,0.93)'; ctx.fill();
  ctx.lineWidth = Math.max(0.9, fontPx * 0.1); ctx.strokeStyle = 'rgba(56,189,248,0.68)'; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `800 ${f1}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`; ctx.fillStyle = '#7DD3FC'; ctx.fillText(t1, x, y - h * 0.22);
  ctx.font = `700 ${f2}px -apple-system, 'Malgun Gothic', system-ui, sans-serif`; ctx.fillStyle = '#FDA4AF'; ctx.fillText(t2, x, y + h * 0.25);
}

function strokePts(ctx, tf, pts, color, width, dash) {
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.setLineDash(dash || []);
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) { const x = tf.sx(pts[i].x), y = tf.sy(pts[i].y); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
  ctx.stroke(); ctx.restore();
}

/* 장비 심볼 — 실제 CAD 심볼 느낌 (world 좌표 기반, 화면 픽셀 최소 크기 보장) */
function drawIduSymbol(ctx, tf, it, idx, opt = {}) {
  const t = INDOOR_TYPES[it.type] || INDOOR_TYPES['4way'];
  const S = tf.scale, cx = tf.sx(it.x), cy = tf.sy(it.y);
  // 최소 표시 크기 (축소 시에도 판독 가능)
  const minPx = opt.minPx || 22;
  const k = Math.max(1, minPx / Math.max(1, t.size[1] * S));
  const w = t.size[0] * S * k, h = t.size[1] * S * k;
  const fill = 'rgba(11,34,62,0.94)', stroke = opt.sel ? '#FDE68A' : '#38BDF8';
  ctx.save();
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  if (opt.sel) { ctx.shadowColor = 'rgba(253,230,138,0.85)'; ctx.shadowBlur = 14; }
  const lw = Math.max(1.3, Math.min(2.6, w * 0.05));
  if (it.type === 'round') {
    const r = Math.min(w, h) / 2;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2); ctx.lineWidth = lw * 0.7; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) { ctx.moveTo(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3); ctx.lineTo(cx + Math.cos(a) * r * 0.66, cy + Math.sin(a) * r * 0.66); }
    ctx.stroke();
  } else if (it.type === '1way' || it.type === 'wall') {
    const rr = Math.min(6, h * 0.18);
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(cx - w / 2, cy - h / 2, w, h, rr) : ctx.rect(cx - w / 2, cy - h / 2, w, h);
    ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke();
    ctx.beginPath();
    for (let i = 1; i <= 3; i++) { const yy = cy - h / 2 + h * i / 4; ctx.moveTo(cx - w * 0.38, yy); ctx.lineTo(cx + w * 0.38, yy); }
    ctx.lineWidth = lw * 0.6; ctx.strokeStyle = 'rgba(125,211,252,0.75)'; ctx.stroke();
    // 토출 화살표 (아래쪽)
    ctx.beginPath(); ctx.moveTo(cx - w * 0.1, cy + h / 2 + 1); ctx.lineTo(cx, cy + h / 2 + Math.max(6, h * 0.4)); ctx.lineTo(cx + w * 0.1, cy + h / 2 + 1);
    ctx.strokeStyle = '#7DD3FC'; ctx.lineWidth = lw; ctx.stroke();
  } else if (it.type === 'duct') {
    ctx.fillStyle = fill; ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
    ctx.strokeRect(cx - w * 0.44, cy - h * 0.38, w * 0.88, h * 0.76);
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.44, cy - h * 0.38); ctx.lineTo(cx + w * 0.44, cy + h * 0.38);
    ctx.moveTo(cx - w * 0.44, cy + h * 0.38); ctx.lineTo(cx + w * 0.44, cy - h * 0.38);
    ctx.lineWidth = lw * 0.55; ctx.strokeStyle = 'rgba(125,211,252,0.65)'; ctx.stroke();
  } else {
    // 4WAY 카세트 — 정사각 + X 대각선 + 4토출 화살표 + 동심원
    ctx.fillStyle = fill; ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
    ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
    ctx.beginPath();
    ctx.moveTo(cx - w / 2 + lw, cy - h / 2 + lw); ctx.lineTo(cx + w / 2 - lw, cy + h / 2 - lw);
    ctx.moveTo(cx - w / 2 + lw, cy + h / 2 - lw); ctx.lineTo(cx + w / 2 - lw, cy - h / 2 + lw);
    ctx.lineWidth = lw * 0.6; ctx.strokeStyle = 'rgba(125,211,252,0.8)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, Math.min(w, h) * 0.4, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, Math.min(w, h) * 0.14, 0, Math.PI * 2); ctx.fillStyle = '#7DD3FC'; ctx.fill();
    // 4방향 토출 화살표
    ctx.fillStyle = '#38BDF8';
    const a = Math.min(w, h) * 0.14;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const bx = cx + dx * (w / 2 + a * 0.5), by = cy + dy * (h / 2 + a * 0.5);
      ctx.beginPath();
      ctx.moveTo(bx + dx * a, by + dy * a);
      ctx.lineTo(bx + (dx ? 0 : a), by + (dy ? 0 : a));
      ctx.lineTo(bx - (dx ? 0 : a), by - (dy ? 0 : a));
      ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
  // 라벨: IDU-n / kW 2줄
  const fs = opt.fontPx || 10.5;
  const ly = cy + Math.max(h / 2, minPx / 2) + fs * 0.9;
  tl(ctx, `IDU-${idx}`, cx, ly, fs, opt.sel ? '#FDE68A' : '#E0F2FE', 'center', 900);
  tl(ctx, `${it.kw}kW`, cx, ly + fs * 1.08, fs * 0.92, opt.sel ? '#FDE68A' : '#7DD3FC', 'center', 800);
}

function drawOduSymbol(ctx, tf, res, opt = {}) {
  const S = tf.scale, cx = tf.sx(res.odu.x), cy = tf.sy(res.odu.y);
  const vert = res.dir === 'v';
  const ww = (vert ? 1000 : 1800) * S, hh = (vert ? 1800 : 1000) * S;
  const k = Math.max(1, 30 / Math.max(1, Math.min(ww, hh)));
  const w = ww * k, h = hh * k;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.fillStyle = 'rgba(28,22,12,0.95)'; ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
  ctx.strokeStyle = '#FBBF24'; ctx.lineWidth = Math.max(1.6, Math.min(2.8, w * 0.04));
  ctx.strokeRect(cx - w / 2, cy - h / 2, w, h);
  ctx.strokeRect(cx - w / 2 + 4, cy - h / 2 + 4, w - 8, h - 8);
  const r = Math.min(w, h) * 0.3;
  const f1 = vert ? { x: cx, y: cy - h * 0.24 } : { x: cx - w * 0.24, y: cy };
  const f2 = vert ? { x: cx, y: cy + h * 0.24 } : { x: cx + w * 0.24, y: cy };
  ctx.strokeStyle = '#FDE68A'; ctx.lineWidth = Math.max(1, w * 0.02);
  for (const f of [f1, f2]) {
    ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(f.x, f.y, r * 0.28, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(f.x - r * 0.72, f.y - r * 0.72); ctx.lineTo(f.x + r * 0.72, f.y + r * 0.72);
    ctx.moveTo(f.x - r * 0.72, f.y + r * 0.72); ctx.lineTo(f.x + r * 0.72, f.y - r * 0.72); ctx.stroke();
  }
  ctx.restore();
  const hp = res.odu.hp ? `${res.odu.hp}HP` : '';
  tl(ctx, `ODU ${hp}`, cx, cy - Math.max(h / 2, 30) - 9, opt.fontPx || 11, '#FDE68A', 'center', 900);
}

export function drawDesign(ctx, tf, design, result, opt = {}) {
  if (!design || !design.items) return;
  const S = tf.scale;
  const fontPx = opt.fontPx || 10.5;
  ctx.save();

  // ── 1) 전원 · 통신 (가늘게, 파선/일점쇄선) ──
  if (result && !result.error) {
    for (const p of result.routes.comm || []) strokePts(ctx, tf, p, '#E879F9', 1.5, [9, 3, 2, 3]);
    for (const p of result.routes.power || []) strokePts(ctx, tf, p, '#FBBF24', 1.7, [7, 4]);
    // 서비스 헤드 심볼
    const sv = result.svcInfo;
    if (sv) {
      const hd = (pt, col, txt) => {
        const x = tf.sx(pt.x), y = tf.sy(pt.y), r = 8;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = 'rgba(8,16,30,0.95)'; ctx.fill();
        ctx.lineWidth = 1.8; ctx.strokeStyle = col; ctx.stroke();
        tl(ctx, txt, x, y, 9.5, col, 'center', 900);
      };
      hd(sv.drain.head, '#34D399', 'D'); hd(sv.power.head, '#FBBF24', 'P'); hd(sv.comm.head, '#E879F9', 'C');
    }
    // ── 2) 드레인 ──
    for (const p of result.routes.drain || []) strokePts(ctx, tf, p, '#34D399', 2.1, []);
    // ── 3) 냉매 (액관 시안 + 가스관 레드 트윈) ──
    ctx.save();
    ctx.shadowColor = 'rgba(56,189,248,0.55)'; ctx.shadowBlur = 6;
    for (const p of result.routes.refMain || []) {
      strokePts(ctx, tf, offsetManhattan(p, -150), '#38BDF8', 2.4, []);
      strokePts(ctx, tf, offsetManhattan(p, 150), '#FB7185', 2.4, []);
    }
    ctx.restore();
    for (const p of result.routes.refBranch || []) {
      strokePts(ctx, tf, offsetManhattan(p, -150), '#38BDF8', 2.0, []);
      strokePts(ctx, tf, offsetManhattan(p, 150), '#FB7185', 2.0, []);
    }

    // ── 4) Y관 (분기관) ──
    for (const y of result.yJoints) {
      const x = tf.sx(y.x), yy = tf.sy(y.y), r = Math.max(6.5, 190 * S);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(x, yy - r); ctx.lineTo(x + r, yy); ctx.lineTo(x, yy + r); ctx.lineTo(x - r, yy); ctx.closePath();
      ctx.fillStyle = '#0C4A6E'; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = '#7DD3FC'; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, yy, Math.max(2, r * 0.28), 0, Math.PI * 2); ctx.fillStyle = '#BAE6FD'; ctx.fill();
      ctx.restore();
      tl(ctx, y.label, x + r + 7, yy + r + 8, fontPx - 0.5, '#7DD3FC', 'left', 900);
    }
  }

  // ── 5) 장비 심볼 ──
  let idx = 0;
  for (const it of design.items) {
    if (it.kind === 'indoor') { idx++; drawIduSymbol(ctx, tf, it, idx, { sel: opt.selId === it.id, fontPx, minPx: opt.minSymPx || 20 }); }
  }
  // 유선 리모컨 (실내기당 1개)
  for (const it of design.items) {
    if (it.kind !== 'indoor') continue;
    const x = tf.sx(it.x + 1450), y = tf.sy(it.y - 1380);
    ctx.save(); ctx.fillStyle = 'rgba(12,25,44,0.9)'; ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 1;
    ctx.beginPath(); (ctx.roundRect ? ctx.roundRect(x - 6, y - 4, 12, 8, 2) : ctx.rect(x - 6, y - 4, 12, 8)); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  if (result && !result.error && result.odu) drawOduSymbol(ctx, tf, result, { fontPx });
  else for (const it of design.items) if (it.kind === 'outdoor') {
    const x = tf.sx(it.x), y = tf.sy(it.y);
    ctx.save(); ctx.fillStyle = 'rgba(28,22,12,0.95)'; ctx.strokeStyle = '#FBBF24'; ctx.lineWidth = 1.8;
    ctx.fillRect(x - 22, y - 12, 44, 24); ctx.strokeRect(x - 22, y - 12, 44, 24); ctx.restore();
    tl(ctx, 'ODU', x, y - 20, fontPx, '#FDE68A');
  }

  // ── 6) 관경 배지 (2줄: Ø액관(시안) / 가스관(레드) · 겹치지 않게 레인 스태거) ──
  if (result && !result.error && !opt.hideLabels) {
    let mi = 0, bi = 0;
    const F = opt.pillPx || fontPx - 0.5;
    const compact = opt.compact != null ? opt.compact : (tf.w != null && tf.w < 600);
    for (const l of result.labels) {
      let x = tf.sx(l.x), y = tf.sy(l.y);
      if (l.kind === 'main') {
        if (l.short || (compact && l.len * S < 72)) continue;
        mi++;
        if (result.dir === 'h') y -= F * 1.6; else x -= F * 3.5;
      } else if (l.kind === 'branch') {
        if (compact && (l.len || 0) * S < 64) continue;
        bi++;
      } else {
        if (result.dir === 'h') x += F * 4.2; else y -= F * 1.7;
      }
      pill2(ctx, l, x, y, F);
    }
  }
  ctx.restore();
}

/* ─────────────── PNG 내보내기용 — 원본 도면 프리미티브 드로잉 ─────────────── */
function lum(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0.5;
  const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
function liftHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#CBD5E1';
  let n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (lum(hex) < 0.28) { const f = 0.62; r = Math.round(r + (255 - r) * f); g = Math.round(g + (255 - g) * f); b = Math.round(b + (255 - b) * f); }
  return `rgb(${r},${g},${b})`;
}
function bulgePts(p1, p2, bulge) {
  const dx = p2.x - p1.x, dy = p2.y - p1.y, chord = Math.hypot(dx, dy);
  if (!bulge || chord < 1e-9) return [p2];
  const theta = 4 * Math.atan(Math.abs(bulge));
  const r = chord / (2 * Math.sin(theta / 2));
  const h = r * Math.cos(theta / 2) * (bulge >= 0 ? 1 : -1);
  const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
  const nx = -dy / chord, ny = dx / chord;
  const cx = mx + nx * h, cy = my + ny * h;
  let a0 = Math.atan2(p1.y - cy, p1.x - cx), a1 = Math.atan2(p2.y - cy, p2.x - cx), sweep = a1 - a0;
  if (bulge > 0) { while (sweep <= 0) sweep += Math.PI * 2; } else { while (sweep >= 0) sweep -= Math.PI * 2; }
  const steps = Math.max(2, Math.ceil(theta / (Math.PI / 18)));
  const pts = [];
  for (let i = 1; i <= steps; i++) { const a = a0 + sweep * (i / steps); pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }); }
  return pts;
}

export function computePrimsBBox(prims) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const acc = (x, y) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const p of prims || []) {
    if (p.type === 'line') { acc(p.x1, p.y1); acc(p.x2, p.y2); }
    else if (p.type === 'poly') for (const q of p.pts || []) acc(q.x, q.y);
    else if (p.type === 'circle' || p.type === 'arc') { acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
    else if (p.type === 'text') acc(p.x, p.y);
    else if (p.type === 'dim') { acc(p.x1, p.y1); acc(p.x2, p.y2); acc(p.dx, p.dy); }
  }
  if (!Number.isFinite(x0)) { x0 = 0; y0 = 0; x1 = 1000; y1 = 1000; }
  if (x1 - x0 < 1) x1 = x0 + 1000; if (y1 - y0 < 1) y1 = y0 + 1000;
  return { x0, y0, x1, y1 };
}

export function drawPrims(ctx, tf, prims, opt = {}) {
  const alpha = opt.alpha == null ? 1 : opt.alpha;
  const S = tf.scale;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // 치수선
  for (const p of prims || []) {
    if (p.type !== 'dim') continue;
    const a = { x: tf.sx(p.x1), y: tf.sy(p.y1) }, b = { x: tf.sx(p.x2), y: tf.sy(p.y2) };
    const dx = tf.sx(p.dx), dy = tf.sy(p.dy);
    ctx.save(); ctx.globalAlpha = alpha * 0.85;
    ctx.strokeStyle = '#7DD3FC'; ctx.fillStyle = '#BAE6FD'; ctx.lineWidth = Math.max(1, S * 20); ctx.setLineDash([]);
    const horiz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    ctx.beginPath();
    if (horiz) { ctx.moveTo(a.x, dy); ctx.lineTo(b.x, dy); ctx.moveTo(a.x, a.y); ctx.lineTo(a.x, dy); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, dy); }
    else { ctx.moveTo(dx, a.y); ctx.lineTo(dx, b.y); ctx.moveTo(a.x, a.y); ctx.lineTo(dx, a.y); ctx.moveTo(b.x, b.y); ctx.lineTo(dx, b.y); }
    ctx.stroke();
    const lenUnits = Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
    const label = (p.text && p.text !== '<>' && p.text !== '') ? p.text : String(Math.round(lenUnits * 10) / 10);
    ctx.font = '700 15px -apple-system, "Malgun Gothic", system-ui, sans-serif';
    const mx = horiz ? (a.x + b.x) / 2 : dx + 8, my = horiz ? dy - 13 : (a.y + b.y) / 2;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(11,18,32,0.85)'; ctx.fillRect(mx - tw / 2 - 5, my - 10, tw + 10, 20);
    ctx.fillStyle = '#BAE6FD'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, mx, my);
    ctx.restore();
  }
  for (const p of prims || []) {
    if (p.type === 'dim') continue;
    const col = liftHex(p.hex);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = Math.max(1, S * 28);
    if (p.type === 'line') {
      ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(tf.sx(p.x1), tf.sy(p.y1)); ctx.lineTo(tf.sx(p.x2), tf.sy(p.y2)); ctx.stroke();
    } else if (p.type === 'poly') {
      ctx.setLineDash([]); ctx.beginPath();
      const pts = p.pts || []; let started = false;
      for (let i = 0; i < pts.length; i++) {
        const q = { x: tf.sx(pts[i].x), y: tf.sy(pts[i].y) };
        if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
        const nx = (i < pts.length - 1) ? pts[i + 1] : (p.closed ? pts[0] : null);
        if (pts[i].bulge && nx) for (const ap of bulgePts(pts[i], nx, -pts[i].bulge)) ctx.lineTo(tf.sx(ap.x), tf.sy(ap.y));
      }
      if (p.closed) ctx.closePath();
      ctx.stroke();
    } else if (p.type === 'circle') {
      ctx.setLineDash([]); ctx.beginPath(); ctx.arc(tf.sx(p.cx), tf.sy(p.cy), Math.max(0.5, p.r * S), 0, Math.PI * 2); ctx.stroke();
    } else if (p.type === 'arc') {
      ctx.setLineDash([]); ctx.beginPath(); ctx.arc(tf.sx(p.cx), tf.sy(p.cy), Math.max(0.5, p.r * S), -p.a0 * Math.PI / 180, -p.a1 * Math.PI / 180, true); ctx.stroke();
    } else if (p.type === 'text') {
      const fs = Math.max(8, p.h * S);
      if (fs < 5) continue;
      ctx.save(); ctx.translate(tf.sx(p.x), tf.sy(p.y)); ctx.rotate(-(p.rot || 0) * Math.PI / 180);
      ctx.font = `700 ${fs}px -apple-system, "Malgun Gothic", system-ui, sans-serif`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(p.text, 0, 0); ctx.restore();
    }
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
function wrapLines(ctx, text, maxW) {
  const words = String(text).split(/\s+/); const lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

/* 고해상도 설계 도면 PNG 캔버스 생성 (2x · 타이틀·범례·요약·고지 포함) */
export function renderDesignPng({ prims, design, result, meta = {} }) {
  const W = 2400, H = 1600;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0A1322'); bg.addColorStop(1, '#0B1220');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // 헤더
  ctx.fillStyle = '#E0F2FE'; ctx.font = '900 44px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('에어산출 PRO · 자동 배관 설계 도면', 44, 48);
  ctx.font = '700 23px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#7DD3FC'; ctx.textAlign = 'right';
  ctx.fillText(`다온소프트 DAONSOFT · ${meta.siteName || '현장명 미입력'} · ${meta.date || ''}`, W - 44, 50);

  // 도면 프레임
  const FX = 40, FY = 96, FW = W - 80, FH = 1232;
  roundRect(ctx, FX, FY, FW, FH, 18); ctx.fillStyle = '#0B1424'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#1E3A5F'; ctx.stroke();
  ctx.save(); roundRect(ctx, FX, FY, FW, FH, 18); ctx.clip();

  // 도면 범위 계산 (원본 + 설계 확장)
  const bb = computePrimsBBox(prims);
  let x0 = bb.x0, y0 = bb.y0, x1 = bb.x1, y1 = bb.y1;
  if (design && design.items) for (const it of design.items) { x0 = Math.min(x0, it.x - 1500); x1 = Math.max(x1, it.x + 1500); y0 = Math.min(y0, it.y - 1500); y1 = Math.max(y1, it.y + 1500); }
  if (result && !result.error) for (const y of result.yJoints) { x0 = Math.min(x0, y.x - 900); x1 = Math.max(x1, y.x + 900); }
  const pad = 46;
  const sx = (FW - pad * 2) / (x1 - x0), sy = (FH - pad * 2) / (y1 - y0);
  const scale = Math.min(sx, sy);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const tf = { scale, sx: (x) => (x - cx) * scale + FX + FW / 2, sy: (y) => FY + FH / 2 - (y - cy) * scale };

  // 그리드
  ctx.save(); ctx.strokeStyle = 'rgba(56,189,248,0.06)'; ctx.lineWidth = 1;
  const stepW = Math.pow(10, Math.floor(Math.log10(160 / scale))) * 2;
  for (let x = Math.floor(x0 / stepW) * stepW; x <= x1; x += stepW) { const px = tf.sx(x); ctx.beginPath(); ctx.moveTo(px, FY); ctx.lineTo(px, FY + FH); ctx.stroke(); }
  for (let y = Math.floor(y0 / stepW) * stepW; y <= y1; y += stepW) { const py = tf.sy(y); ctx.beginPath(); ctx.moveTo(FX, py); ctx.lineTo(FX + FW, py); ctx.stroke(); }
  ctx.restore();

  // 원본 건축 도면 (설계가 있으면 살짝 가라앉혀 강조)
  drawPrims(ctx, tf, prims, { alpha: design && design.items && design.items.length ? 0.72 : 1 });
  // 설계 오버레이
  drawDesign(ctx, tf, design, result, { fontPx: 21, pillPx: 18, minSymPx: 64, hideLabels: false });

  // 도면 내 타이틀 블록 (좌하단)
  const tbW = 600, tbH = 150, tbX = FX + 22, tbY = FY + FH - tbH - 22;
  roundRect(ctx, tbX, tbY, tbW, tbH, 12); ctx.fillStyle = 'rgba(8,17,32,0.9)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(56,189,248,0.5)'; ctx.stroke();
  ctx.textAlign = 'left'; ctx.fillStyle = '#E0F2FE'; ctx.font = '900 27px -apple-system, "Malgun Gothic", system-ui, sans-serif';
  ctx.fillText(meta.siteName || '시스템에어컨 자동 배관 설계', tbX + 20, tbY + 36);
  ctx.font = '700 19px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#94A3B8';
  ctx.fillText(`도면: ${meta.drawing || '-'}`, tbX + 20, tbY + 72);
  ctx.fillText(`작성일: ${meta.date || '-'} · 1차 자동 설계 초안 (참고용)`, tbX + 20, tbY + 102);
  ctx.fillText('에어산출 PRO v2.0 · 다온소프트', tbX + 20, tbY + 130);
  ctx.restore();

  // 하단 밴드: 범례 · 요약 · 고지
  const BY = FY + FH + 14, BH = H - BY - 18;
  roundRect(ctx, FX, BY, FW, BH, 16); ctx.fillStyle = 'rgba(17,27,46,0.95)'; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#1E2D45'; ctx.stroke();

  // 범례
  const lx = FX + 30, ly = BY + 34;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '900 22px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#7DD3FC';
  ctx.fillText('범례 LEGEND', lx, ly);
  const legend = [
    ['line', '#38BDF8', '냉매 액관 (Ø)'], ['line', '#FB7185', '냉매 가스관 (Ø)'],
    ['line', '#34D399', '드레인 배관 (D 입상)'], ['dash', '#FBBF24', '전원선 — 분전반(P)'],
    ['dashdot', '#E879F9', '통신/제어선 — 중앙제어(C)'], ['dia', '#7DD3FC', 'Y관 분기관 (Y1, Y2…)'],
    ['box', '#38BDF8', '실내기 (4WAY·1WAY·원형·덕트·벽걸이)'], ['box', '#FBBF24', '실외기 ODU (추천 HP)']
  ];
  legend.forEach((g, i) => {
    const col = i < 4 ? 0 : 1, row = i % 4;
    const x = lx + col * 330, y = ly + 44 + row * 33;
    ctx.save(); ctx.strokeStyle = g[1]; ctx.lineWidth = 3.2; ctx.setLineDash(g[0] === 'dash' ? [10, 6] : g[0] === 'dashdot' ? [14, 5, 3, 5] : []);
    ctx.beginPath();
    if (g[0] === 'dia') { ctx.moveTo(x + 22, y - 10); ctx.lineTo(x + 32, y); ctx.lineTo(x + 22, y + 10); ctx.lineTo(x + 12, y); ctx.closePath(); ctx.fillStyle = '#0C4A6E'; ctx.fill(); ctx.stroke(); }
    else if (g[0] === 'box') { ctx.strokeRect(x + 8, y - 9, 28, 18); ctx.fillStyle = 'rgba(11,34,62,0.95)'; ctx.fill(); }
    else { ctx.moveTo(x, y); ctx.lineTo(x + 44, y); ctx.stroke(); }
    ctx.restore();
    ctx.font = '700 18px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#CBD5E1'; ctx.textAlign = 'left';
    ctx.fillText(g[2], x + 56, y);
  });

  // 요약
  const sxx = FX + 730;
  ctx.font = '900 22px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#7DD3FC'; ctx.textAlign = 'left';
  ctx.fillText('설계 요약 SUMMARY', sxx, ly);
  ctx.font = '700 19px -apple-system, "Malgun Gothic", system-ui, sans-serif';
  const lines = [];
  if (result && !result.error) {
    const ins = result.indoor.reduce((m, it) => { m[it.type] = (m[it.type] || 0) + 1; m._kw = (m._kw || 0) + it.kw; return m; }, {});
    const typeTxt = Object.keys(ins).filter(k => k !== '_kw').map(k => `${INDOOR_TYPES[k].short}×${ins[k]}`).join(' ');
    lines.push(`실내기: ${result.indoor.length}대 (${typeTxt}) · 총 냉방용량 ${result.totalKw} kW`);
    lines.push(`추천 실외기: ${result.odu.hp}HP (${result.odu.kw} kW) · 접속률 ${result.ratio.toFixed(1)}% (${result.ratioStatus})`);
    lines.push(`냉매배관: 주배관 ${(result.lengths.refMain / 1000).toFixed(1)} m + 가지 ${(result.lengths.refBranch / 1000).toFixed(1)} m = ${(result.lengths.refTotal / 1000).toFixed(1)} m · Y관 ${result.yCount}개 · 유선리모컨 ${result.remoteCount}개`);
    lines.push(`드레인 ${(result.lengths.drain / 1000).toFixed(1)} m · 전원 ${(result.lengths.power / 1000).toFixed(1)} m · 통신 ${(result.lengths.comm / 1000).toFixed(1)} m · 주배관 방향 ${result.dir === 'h' ? '가로' : '세로'}`);
  } else lines.push('설계 결과 없음 — 자동 배관 설계를 실행하세요.');
  lines.forEach((t, i) => { ctx.fillStyle = '#E2E8F0'; ctx.fillText(t, sxx, ly + 44 + i * 33); });

  // 고지
  const nx = FX + 1560, nw = FX + FW - nx - 28;
  ctx.font = '900 22px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#FCD34D'; ctx.fillText('⚠ 설계 고지 NOTICE', nx, ly);
  ctx.font = '700 17.5px -apple-system, "Malgun Gothic", system-ui, sans-serif'; ctx.fillStyle = '#FDE68A';
  wrapLines(ctx, DESIGN_NOTICE, nw).forEach((t, i) => ctx.fillText(t, nx, ly + 42 + i * 28));

  return cv;
}

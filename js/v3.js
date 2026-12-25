/* =====================================================================
   에어산출 PRO v3.1 — 종합 설계 워크플로우 엔진
   · 배관 규정 자동 체크 (System Check) — 8개 항목 실시간 합격/주의/초과
   · 간편 냉방부하 계산기 (단위부하 · 층고 보정 · 실내기 자동 추천)
   · 편집 가능한 장비 스케줄 (Equipment Schedule)
   · 계통도 구간별 액관 관경 × 길이 자동 집계 (추가 냉매 정밀 계산 연동)
   모든 기준값은 일반 VRF 공학 기준 참고치이며 사용자가 직접 수정할 수 있습니다.
   ===================================================================== */
import { KW_PER_HP, KW_PRESETS, INDOOR_TYPES, pipeDia, DESIGN_NOTICE } from './design.js?v=4';
import { ITEM_MAP } from './takeoff.js?v=4';

export const V3_NOTICE = DESIGN_NOTICE;

/* ─────────────── ① 규정 기준 (기본값 · 편집 가능) ─────────────── */
export function defaultRules() {
  return {
    ratioMin: 50, ratioMax: 130,
    maxIdusAuto: true, maxIdus: 26,
    totalPipe: 300, maxActual: 150, maxEquiv: 175, y1ToIdu: 40,
    oduIduHeight: 50, iduIduHeight: 15,
    yEquiv: 0.5, elbowEquiv: 0.3
  };
}

/* 실외기 HP별 최대 연결 실내기 대수 — 일반 VRF 참고표 */
export const MAX_IDU_BY_HP = {
  4: 7, 5: 9, 6: 10, 8: 13, 10: 16, 12: 20, 14: 23, 16: 26, 18: 30, 20: 33,
  22: 36, 24: 39, 26: 42, 28: 45, 30: 48, 32: 52, 34: 55, 36: 58, 38: 61,
  40: 64, 42: 67, 44: 70, 46: 73, 48: 76, 50: 79, 52: 82, 54: 85, 56: 88,
  58: 91, 60: 94, 62: 97, 64: 100
};
export function maxIdusForHp(hp) {
  const steps = Object.keys(MAX_IDU_BY_HP).map(Number).sort((a, b) => a - b);
  for (const k of steps) if ((Number(hp) || 0) <= k) return MAX_IDU_BY_HP[k];
  return 100;
}

/* 실외기 설치 위치 */
export const ODU_LOCS = [
  { id: 'roof', label: '옥상' },
  { id: 'ground', label: '지상' },
  { id: 'room', label: '실외기실' }
];
export function oduLocLabel(id) { return (ODU_LOCS.find(l => l.id === id) || ODU_LOCS[0]).label; }

/* ─────────────── 배관 길이 헬퍼 ─────────────── */
export function riserLength(result) {
  if (!result || result.error) return 0;
  const sc = (result.schedule || []).find(s => s.kind === '주배관(입상)');
  if (sc) return sc.len;
  const o = result.odu, T = result.T;
  if (!o || !(T > -1e12)) return 0;
  const side = Math.sign(T - o.v) || 1;
  return Math.abs(T - (o.v + side * 500));
}

/* ODU → 실내기 직교 실배관 거리 (mm) */
export function oduToIduLen(result, b) {
  const riser = riserLength(result);
  return riser + Math.abs(b.bu - result.odu.u) + Math.abs(result.T - b.vEdge);
}

/* Y관 개수 (해당 실내기 경로 상) */
function yCountOnPath(result, b) {
  const oU = result.odu.u;
  const lo = Math.min(oU, b.bu) - 1e-6, hi = Math.max(oU, b.bu) + 1e-6;
  return (result.yJoints || []).filter(y => y.u >= lo && y.u <= hi).length;
}
/* 경로 엘보 개수 (보수적 단순 가산: 라이저 꺾임 1 + 분기 이동 2 + 실내기 접속 1) */
function elbowsOnPath(b) {
  return 1 + (Math.abs(b.bu - b.u) > 1 ? 2 : 0) + 1;
}

function fmt1(v) { return (Math.round(v * 10) / 10).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }

/* ─────────────── ② System Check — 8개 항목 자동 판정 ─────────────── */
export function computeSystemChecks(design, result) {
  const rules = { ...defaultRules(), ...(design && design.rules ? design.rules : {}) };
  const heights = (design && design.heights) || { oduIdu: 0, iduIdu: 0 };
  if (!result || result.error) {
    return { list: [], pass: 0, warn: 0, bad: 0, total: 0, overall: '설계 전', overallClass: 'idle', rules };
  }
  const indoor = result.indoor || [];
  const branches = result.branches || [];
  const odu = result.odu || {};
  const hp = odu.hp || 0;
  const planIdx = (id) => indoor.findIndex(it => it.id === id) + 1;
  const list = [];

  /* 1. 접속률 (%) — 기준 50~130% */
  {
    const v = result.ratio, limMax = Number(rules.ratioMax) || 130, limMin = Number(rules.ratioMin) || 50;
    let status = 'pass';
    if (v > limMax + 1e-6) status = 'bad';
    else if (v < limMin - 1e-6) status = 'warn';
    else if (v >= limMax * 0.9) status = 'warn';
    const pct = limMax > 0 ? v / limMax * 100 : 0;
    list.push({
      id: 'ratio', icon: '🔗', label: '접속률', value: v, unit: '%',
      limitText: `${limMin}~${limMax}%`, pct,
      limitKeys: [{ key: 'ratioMin', label: '하한', value: limMin, step: 1 }, { key: 'ratioMax', label: '상한', value: limMax, step: 1 }],
      status, farId: '',
      formula: `실내기 총 ${fmt1(result.totalKw)} kW ÷ 추천 실외기 ${odu.kw || 0} kW × 100`,
      guide: status === 'bad' ? '실외기 용량을 한 단계 올리거나 실내기 용량을 줄이세요.' : status === 'warn' ? (v < limMin ? '실내기를 추가하거나 실외기 용량을 낮춰 보세요.' : '접속률 상한에 가깝습니다 — 과부하 운전 가능성을 검토하세요.') : '적정 범위입니다.'
    });
  }

  /* 2. 최대 연결 실내기 대수 — HP별 참고치 */
  {
    const auto = rules.maxIdusAuto !== false;
    const lim = auto ? maxIdusForHp(hp) : (Number(rules.maxIdus) || maxIdusForHp(hp));
    const v = indoor.length;
    const status = v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass');
    list.push({
      id: 'maxIdus', icon: '❄', label: '최대 연결 실내기 대수', value: v, unit: '대',
      limitText: `${lim}대 (${auto ? `${hp}HP 기준 참고` : '직접 입력'})`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'maxIdus', label: '기준', value: lim, step: 1, disabled: auto }],
      status, farId: '',
      formula: `실내기 ${v}대 ÷ ${hp}HP 참고 상한 ${lim}대`,
      guide: status === 'bad' ? '실외기 HP를 올리거나 실외기를 분할하세요.' : status === 'warn' ? '상한에 가깝습니다 — 분배기·분기관 구성을 확인하세요.' : 'HP 기준 연결 가능 대수 이내입니다.'
    });
  }

  /* 3. 냉매 배관 총 연장 (m) — 편도 합계, 기준 300m */
  {
    const v = (result.lengths.refTotal || 0) / 1000, lim = Number(rules.totalPipe) || 300;
    const status = v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass');
    list.push({
      id: 'totalPipe', icon: '📏', label: '냉매 배관 총 연장 (편도)', value: v, unit: 'm',
      limitText: `${lim} m`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'totalPipe', label: '기준', value: lim, step: 5 }],
      status, farId: '',
      formula: `주배관 ${fmt1((result.lengths.refMain || 0) / 1000)} m + 가지배관 ${fmt1((result.lengths.refBranch || 0) / 1000)} m (편도 합계)`,
      guide: status === 'bad' ? '배관을 분할하거나 실외기 위치를 조정해 총 연장을 줄이세요.' : status === 'warn' ? '총 연장이 기준에 가깝습니다 — 냉매 압력 손실을 검토하세요.' : '편도 총 연장 기준 이내입니다.'
    });
  }

  /* 4. 최장 실배관 거리 (m) — ODU → 가장 먼 IDU */
  let farActual = null, farDist = -1;
  for (const b of branches) { const d = oduToIduLen(result, b) / 1000; if (d > farDist) { farDist = d; farActual = b; } }
  {
    const v = Math.max(0, farDist), lim = Number(rules.maxActual) || 150;
    const status = farDist < 0 ? 'pass' : (v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass'));
    list.push({
      id: 'maxActual', icon: '📐', label: '최장 실배관 거리 (ODU→IDU)', value: v, unit: 'm',
      limitText: `${lim} m`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'maxActual', label: '기준', value: lim, step: 5 }],
      status, farId: farActual ? `IDU-${planIdx(farActual.id)}` : '',
      formula: farActual ? `ODU → IDU-${planIdx(farActual.id)} 직교 거리 = 입상 ${fmt1(riserLength(result) / 1000)} + 트렁크 ${fmt1(Math.abs(farActual.bu - result.odu.u) / 1000)} + 가지 ${fmt1(Math.abs(result.T - farActual.vEdge) / 1000)}` : '—',
      guide: status === 'bad' ? '가장 먼 실내기를 실외기에 가깝게 옮기거나 실외기를 추가하세요.' : status === 'warn' ? '최장 거리가 기준에 가깝습니다 — 관경 확대를 검토하세요.' : '실배관 거리 기준 이내입니다.'
    });
  }

  /* 5. 최장 등가길이 (m) — 실배관 + Y관(각 0.5m) + 엘보(각 0.3m) */
  let farEq = null, farEqVal = -1, farEqDetail = null;
  for (const b of branches) {
    const actual = oduToIduLen(result, b) / 1000;
    const yc = yCountOnPath(result, b), el = elbowsOnPath(b);
    const eq = actual + yc * (Number(rules.yEquiv) || 0.5) + el * (Number(rules.elbowEquiv) || 0.3);
    if (eq > farEqVal) { farEqVal = eq; farEq = b; farEqDetail = { actual, yc, el }; }
  }
  {
    const v = Math.max(0, farEqVal), lim = Number(rules.maxEquiv) || 175;
    const status = farEqVal < 0 ? 'pass' : (v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass'));
    list.push({
      id: 'maxEquiv', icon: '🧮', label: '최장 등가길이', value: v, unit: 'm',
      limitText: `${lim} m`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'maxEquiv', label: '기준', value: lim, step: 5 }],
      status, farId: farEq ? `IDU-${planIdx(farEq.id)}` : '',
      formula: farEqDetail ? `IDU-${planIdx(farEq.id)}: 실배관 ${fmt1(farEqDetail.actual)} + Y관 ${farEqDetail.yc}×${rules.yEquiv} + 엘보 ${farEqDetail.el}×${rules.elbowEquiv} = ${fmt1(v)}` : '—',
      guide: status === 'bad' ? 'Y관·엘보 가산을 줄이도록 배관 경로를 단순화하세요.' : status === 'warn' ? '등가길이가 기준에 가깝습니다 — 관경·경로를 재검토하세요.' : '등가길이 기준 이내입니다.'
    });
  }

  /* 6. 첫 분기관(Y1) → 최장 실내기 (m) */
  let farY1 = null, farY1Val = -1;
  {
    const y1 = (result.yJoints || [])[0] || null;
    if (y1) {
      for (const b of branches) {
        const d = (Math.abs(b.bu - y1.u) + Math.abs(result.T - b.vEdge)) / 1000;
        if (d > farY1Val) { farY1Val = d; farY1 = b; }
      }
    }
    const v = Math.max(0, farY1Val), lim = Number(rules.y1ToIdu) || 40;
    const status = farY1Val < 0 ? 'pass' : (v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass'));
    list.push({
      id: 'y1ToIdu', icon: '🔀', label: '첫 분기관(Y1) → 최장 실내기', value: v, unit: 'm',
      limitText: `${lim} m`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'y1ToIdu', label: '기준', value: lim, step: 5 }],
      status, farId: y1 && farY1 ? `${y1.label || 'Y1'} → IDU-${planIdx(farY1.id)}` : '',
      formula: y1 && farY1 ? `${y1.label || 'Y1'} → IDU-${planIdx(farY1.id)}: 트렁크 ${fmt1(Math.abs(farY1.bu - y1.u) / 1000)} + 가지 ${fmt1(Math.abs(result.T - farY1.vEdge) / 1000)}` : '분기관 없음',
      guide: status === 'bad' ? '첫 분기관 이후 가지배관이 길어졌습니다 — 분기관 위치를 조정하세요.' : status === 'warn' ? '첫 분기관 이후 거리가 기준에 가깝습니다.' : '첫 분기관 이후 거리 기준 이내입니다.'
    });
  }

  /* 7. ODU–IDU 수직 고저차 (m) — 사용자 입력값 */
  {
    const v = Math.abs(Number(heights.oduIdu) || 0), lim = Number(rules.oduIduHeight) || 50;
    const status = v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass');
    list.push({
      id: 'oduIduHeight', icon: '↕', label: 'ODU–IDU 수직 고저차', value: v, unit: 'm',
      limitText: `${lim} m`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'oduIduHeight', label: '기준', value: lim, step: 1 }],
      status, farId: '',
      formula: `① 평면 배치에서 입력한 실외기–실내기 설치 높이차 (${v.toFixed(1)} m)`,
      guide: status === 'bad' ? '고저차가 기준을 넘습니다 — 실외기 위치를 조정하거나 제조사 기준(오일 트랩 등)을 확인하세요.' : status === 'warn' ? '고저차가 기준에 가깝습니다.' : '수직 고저차 기준 이내입니다.'
    });
  }

  /* 8. IDU–IDU 수직 고저차 (m) — 사용자 입력값 */
  {
    const v = Math.abs(Number(heights.iduIdu) || 0), lim = Number(rules.iduIduHeight) || 15;
    const status = v > lim + 1e-6 ? 'bad' : (v >= lim * 0.9 ? 'warn' : 'pass');
    list.push({
      id: 'iduIduHeight', icon: '↕', label: 'IDU–IDU 수직 고저차', value: v, unit: 'm',
      limitText: `${lim} m`, pct: lim > 0 ? v / lim * 100 : 0,
      limitKeys: [{ key: 'iduIduHeight', label: '기준', value: lim, step: 1 }],
      status, farId: '',
      formula: `① 평면 배치에서 입력한 실내기 간 설치 높이차 (${v.toFixed(1)} m)`,
      guide: status === 'bad' ? '실내기 간 고저차가 기준을 넘습니다 — 실내기 위치를 같은 층으로 조정하세요.' : status === 'warn' ? '실내기 간 고저차가 기준에 가깝습니다.' : '실내기 간 고저차 기준 이내입니다.'
    });
  }

  const pass = list.filter(c => c.status === 'pass').length;
  const warn = list.filter(c => c.status === 'warn').length;
  const bad = list.filter(c => c.status === 'bad').length;
  let overall, overallClass;
  if (bad > 0) { overall = `합격 ${pass} · 주의 ${warn} · 초과 ${bad}`; overallClass = 'bad'; }
  else if (warn > 0) { overall = `합격 ${pass} · 주의 ${warn} — 전체 ${list.length}개 중 ${pass}개 합격`; overallClass = 'warn'; }
  else { overall = `전체 ${list.length}/${list.length} 합격`; overallClass = 'pass'; }
  return { list, pass, warn, bad, total: list.length, overall, overallClass, rules };
}

export function checkBadge(status) {
  if (status === 'pass') return { icon: '✅', text: '합격', cls: 'pass' };
  if (status === 'warn') return { icon: '⚠️', text: '주의', cls: 'warn' };
  return { icon: '❌', text: '초과', cls: 'bad' };
}

/* ─────────────── ③ 간편 냉방부하 계산기 (Sales Mode) ─────────────── */
export const LOAD_USES = [
  { id: 'office', label: '사무실', wm2: 145, type: '4way' },
  { id: 'meeting', label: '회의실', wm2: 175, type: '4way' },
  { id: 'retail', label: '상가/매장', wm2: 185, type: '4way' },
  { id: 'cafe', label: '식당/카페', wm2: 220, type: '4way' },
  { id: 'home', label: '주거/아파트', wm2: 115, type: 'wall' },
  { id: 'server', label: '서버/전산실', wm2: 300, type: 'duct' },
  { id: 'clinic', label: '병원/진료실', wm2: 160, type: '4way' },
  { id: 'class', label: '교실/강의실', wm2: 150, type: '4way' },
  { id: 'room', label: '숙박/객실', wm2: 130, type: '1way' },
  { id: 'hall', label: '강당/연회장', wm2: 190, type: '2way' },
  { id: 'custom', label: '기타 (직접 입력)', wm2: 150, type: '4way' }
];
export const PYEONG_M2 = 3.3058;
export const HEIGHT_BASE = 2.7;
export const HEIGHT_RATE = 0.08;   // 2.7m 초과 1m당 +8% (참고)

export function heightFactor(h) {
  const v = Number(h) || HEIGHT_BASE;
  return v > HEIGHT_BASE ? Math.round((1 + (v - HEIGHT_BASE) * HEIGHT_RATE) * 100) / 100 : 1;
}

export function recommendIndoorForLoad(kw, prefType) {
  if (!(kw > 0)) return { units: 0, unitKw: 0, totalKw: 0, type: prefType || '4way', typeLabel: '', pyeong: 0 };
  let units = 1, unitKw;
  if (kw > 14.5) { units = Math.ceil(kw / 14.5 - 1e-9); unitKw = 14.5; }
  else { const p = KW_PRESETS.find(x => x.kw >= kw - 1e-9) || KW_PRESETS[KW_PRESETS.length - 1]; unitKw = p.kw; }
  let type = prefType || '4way';
  if (type === 'wall' && unitKw > 4.0) type = '1way';
  if (kw <= 2.3 && type === '4way' && prefType === 'home') type = 'wall';
  if (!INDOOR_TYPES[type]) type = '4way';
  const t = INDOOR_TYPES[type] || INDOOR_TYPES['4way'];
  const preset = KW_PRESETS.find(x => Math.abs(x.kw - unitKw) < 1e-9);
  return { units, unitKw, totalKw: Math.round(units * unitKw * 10) / 10, type, typeLabel: t.label, pyeong: preset ? preset.pyeong : Math.round(unitKw / 0.62) };
}

export function computeRoomLoad(room) {
  const use = LOAD_USES.find(u => u.id === room.use) || LOAD_USES[0];
  const wm2 = room.use === 'custom' ? (Number(room.wm2) || 0) : use.wm2;
  const m2 = room.unit === 'pyeong' ? (Number(room.area) || 0) * PYEONG_M2 : (Number(room.area) || 0);
  const hf = heightFactor(room.height);
  const kw = Math.round(m2 * wm2 * hf) / 1000;
  const rec = recommendIndoorForLoad(kw, room.type || use.type);
  return {
    id: room.id, name: room.name || '실', useLabel: use.label, use: use.id, wm2,
    area: Number(room.area) || 0, unit: room.unit === 'pyeong' ? 'pyeong' : 'm2',
    m2: Math.round(m2 * 100) / 100, hf, height: Number(room.height) || HEIGHT_BASE,
    kw: Math.round(kw * 100) / 100, ...rec
  };
}

export function computeLoadSummary(rooms) {
  const rows = (rooms || []).map(computeRoomLoad);
  const totalKw = Math.round(rows.reduce((s, r) => s + r.kw, 0) * 100) / 100;
  const totalUnits = rows.reduce((s, r) => s + (r.units || 0), 0);
  const totalRecKw = Math.round(rows.reduce((s, r) => s + (r.totalKw || 0), 0) * 10) / 10;
  return { rows, totalKw, totalUnits, totalRecKw, totalArea: Math.round(rows.reduce((s, r) => s + r.m2, 0) * 10) / 10 };
}

/* ─────────────── ④ 편집 가능한 장비 스케줄 ─────────────── */
function priceOf(prices, id) {
  const it = ITEM_MAP[id] || { mat: 0, labor: 0 };
  const p = (prices && prices[id]) || {};
  const mat = Number(p.mat !== undefined ? p.mat : it.mat) || 0;
  const labor = Number(p.labor !== undefined ? p.labor : it.labor) || 0;
  return mat + labor;
}

export function buildEquipmentSchedule({ design, result, prices }) {
  if (!result || result.error) return [];
  const meta = (design && design.equipMeta) || {};
  const rows = [];
  const odu = result.odu || {};
  const oMet = meta['ODU'] || meta.odu || {};
  const loc = oduLocLabel(design && design.oduLoc);
  const mainDia = pipeDia(result.totalKw || 0);
  rows.push({
    key: 'ODU', no: 'ODU', kind: '실외기', type: 'VRF 실외기 (냉매식)',
    room: oMet.room || `실외기 (${loc})`, kw: odu.kw || 0, hp: odu.hp || 0,
    model: oMet.model || '', liq: mainDia.liq, gas: mainDia.gas, drain: '—', power: '3Ø 380V',
    price: priceOf(prices, 'eq_outdoor'), priceId: 'eq_outdoor'
  });
  const indoor = result.indoor || [];
  const byId = {};
  for (const b of result.branches || []) byId[b.id] = b;
  indoor.forEach((it, i) => {
    const t = INDOOR_TYPES[it.type] || INDOOR_TYPES['4way'];
    const b = byId[it.id];
    const m = meta[it.id] || {};
    const dia = b && b.dia ? b.dia : pipeDia(it.kw || 0);
    rows.push({
      key: it.id, no: `IDU-${i + 1}`, kind: '실내기', type: t.label,
      room: m.room || `실 ${i + 1}`, kw: Number(it.kw) || 0,
      hp: Math.round((Number(it.kw) || 0) / KW_PER_HP * 10) / 10,
      model: m.model || '', liq: dia.liq, gas: dia.gas, drain: 'PVC 25A', power: '1Ø 220V',
      price: priceOf(prices, t.eqId), priceId: t.eqId
    });
  });
  return rows;
}

/* ─────────────── ⑤ 계통도 구간별 액관 관경 × 길이 집계 ─────────────── */
export function aggregateLiquidByDia(result) {
  const out = {};
  const byDia = {};
  if (!result || result.error) return { byDia, total: 0 };
  const add = (liq, lenMm) => {
    if (!(liq > 0) || !(lenMm > 0)) return;
    const k = 'Φ' + liq;
    out[k] = (out[k] || 0) + lenMm / 1000;
  };
  const riser = riserLength(result);
  if (riser > 0) add(pipeDia(result.totalKw || 0).liq, riser);
  for (const s of result.segs || []) add(s.dia.liq, s.len);
  for (const b of result.branches || []) add(b.dia.liq, b.len);
  let total = 0;
  for (const k in out) { byDia[k] = Math.round(out[k] * 10) / 10; total += out[k]; }
  return { byDia, total: Math.round(total * 10) / 10 };
}

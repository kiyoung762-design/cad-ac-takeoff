/* =====================================================================
   에어산출 PRO — 시스템에어컨 자재 산출 엔진
   레이어 / 색상 / 선종류 그룹핑 → 공종 분류 → 자재·노무·냉매 산출
   ===================================================================== */
import { aciInfo, polySegmentLen, polyBends, lineLen, arcLen, ltStyle, ltKoName } from './dxf.js?v=5';

export const UNITS = { mm: { label: 'mm', m: 0.001 }, cm: { label: 'cm', m: 0.01 }, m: { label: 'm', m: 1 }, inch: { label: 'inch', m: 0.0254 } };

export const DISCIPLINES = [
  { id: 'refrigerant', label: '냉매배관', short: '냉매', icon: '❄', color: '#38BDF8' },
  { id: 'drain', label: '드레인', short: '드레인', icon: '💧', color: '#34D399' },
  { id: 'power', label: '전원선', short: '전원', icon: '⚡', color: '#FBBF24' },
  { id: 'comm', label: '통신/제어선', short: '통신', icon: '📡', color: '#A78BFA' },
  { id: 'duct', label: '덕트/후렉시블', short: '덕트', icon: '🌀', color: '#FB923C' },
  { id: 'ignore', label: '제외 (건축·치수·기호)', short: '제외', icon: '🚫', color: '#64748B' },
  { id: '', label: '— 미지정 —', short: '미지정', icon: '❔', color: '#F87171' }
];
export const DISC_MAP = Object.fromEntries(DISCIPLINES.map(d => [d.id, d]));

export const BLOCK_TYPES = [
  { id: 'indoor_4way', label: '실내기 4WAY', icon: '❄' },
  { id: 'indoor_2way', label: '실내기 2WAY', icon: '❄' },
  { id: 'indoor_1way', label: '실내기 1WAY', icon: '❄' },
  { id: 'indoor_round', label: '원형 카세트', icon: '⭕' },
  { id: 'indoor_duct', label: '덕트형', icon: '🌀' },
  { id: 'indoor_wall', label: '벽걸이형', icon: '❄' },
  { id: 'indoor_stand', label: '스탠드형', icon: '❄' },
  { id: 'outdoor', label: '실외기 (VRF)', icon: '🏭' },
  { id: 'branch', label: '분기관 (Y관·헤더)', icon: '🔀' },
  { id: 'remote', label: '유선 리모컨', icon: '📱' },
  { id: 'central', label: '중앙제어기', icon: '🖥' },
  { id: 'pump', label: '드레인펌프', icon: '💧' },
  { id: 'erv', label: '환기장비 (ERV)', icon: '🌬' },
  { id: 'unknown', label: '미분류 (수동 지정)', icon: '❔' },
  { id: 'skip', label: '무시 (건축 심볼)', icon: '🚫' }
];
export const BLOCK_MAP = Object.fromEntries(BLOCK_TYPES.map(b => [b.id, b]));

export const DEFAULT_LOSS = { refrigerant: 10, insulation: 10, drain: 10, wire: 15, misc: 5 };
export const LOSS_LABELS = { refrigerant: '냉매배관', insulation: '보온재', drain: '드레인', wire: '전선', misc: '부자재' };

/* 실외기 받침대 종류 → 품목 id */
export const STAND_TYPES = [
  { id: 'vibe', label: '방진가대 (옥상·바닥용)', itemId: 'eq_stand_vibe' },
  { id: 'wall', label: '벽부형 앵글 세트', itemId: 'eq_stand_wall' },
  { id: 'hbeam', label: 'H빔 베이스 가대', itemId: 'eq_stand_hbeam' },
  { id: 'pad', label: '방진고무패드 (4ea/set)', itemId: 'eq_stand_pad' },
  { id: 'none', label: '사용 안 함 (0)', itemId: null }
];
export const STAND_MAP = Object.fromEntries(STAND_TYPES.map(s => [s.id, s]));

/* 중장비 사용료 항목 */
export const HEAVY_ITEMS = [
  { id: 'crane', itemId: 'hv_crane', label: '크레인 (25톤 기준·반일/1일)', unit: '회' },
  { id: 'sky', itemId: 'hv_sky', label: '스카이차 (고소작업차·반일/1일)', unit: '회' },
  { id: 'ladder', itemId: 'hv_ladder', label: '사다리차 (1회 양중)', unit: '회' },
  { id: 'carry', itemId: 'hv_carry', label: '양중 인력 (운반)', unit: '인' }
];
export const HEAVY_GROUP = '중장비 사용료 (양중·경비)';
export const STAND_GROUP = '실외기 받침대';

const eq = (id, name, spec, unit, mat, labor, blockType) => ({ id, group: '장비', name, spec, unit, lossKey: null, mat, labor, blockType });
const it = (id, group, name, spec, unit, lossKey, mat, labor) => ({ id, group, name, spec, unit, lossKey, mat, labor });

export const ITEMS = [
  eq('eq_indoor_4way', '실내기 4WAY 천장카세트', '4WAY 카세트', '대', 1450000, 250000, 'indoor_4way'),
  eq('eq_indoor_2way', '실내기 2WAY 천장카세트', '2WAY 카세트', '대', 1200000, 220000, 'indoor_2way'),
  eq('eq_indoor_1way', '실내기 1WAY', '1WAY', '대', 950000, 200000, 'indoor_1way'),
  eq('eq_indoor_round', '실내기 원형 카세트', '원형 360°', '대', 1600000, 250000, 'indoor_round'),
  eq('eq_indoor_duct', '실내기 덕트형', '덕트형', '대', 1100000, 300000, 'indoor_duct'),
  eq('eq_indoor_wall', '실내기 벽걸이형', '벽걸이', '대', 750000, 150000, 'indoor_wall'),
  eq('eq_indoor_stand', '실내기 스탠드형', '스탠드', '대', 1150000, 180000, 'indoor_stand'),
  eq('eq_outdoor', '실외기 (VRF)', '실외기', '대', 5800000, 800000, 'outdoor'),
  eq('eq_branch', '분기관 (Y관)', 'Y관 · 헤더', '개', 160000, 50000, 'branch'),
  eq('eq_remote', '유선 리모컨', '유선', '개', 65000, 25000, 'remote'),
  eq('eq_central', '중앙제어기', '중앙제어', '대', 850000, 150000, 'central'),
  eq('eq_pump', '드레인펌프', '배관 일체형', '개', 220000, 60000, 'pump'),
  eq('eq_erv', '환기장비 (ERV)', '전열교환기', '대', 900000, 300000, 'erv'),

  /* ── v4.0 환기(ERV) 장비 — 표준 참고 규격 150/250/350/500/800/1000 CMH ── */
  it('erv_150', '환기 장비 (ERV)', '전열교환기 (ERV) 150 CMH', '150 CMH · 천장형', '대', null, 650000, 250000),
  it('erv_250', '환기 장비 (ERV)', '전열교환기 (ERV) 250 CMH', '250 CMH · 천장형', '대', null, 800000, 280000),
  it('erv_350', '환기 장비 (ERV)', '전열교환기 (ERV) 350 CMH', '350 CMH · 천장형', '대', null, 1000000, 300000),
  it('erv_500', '환기 장비 (ERV)', '전열교환기 (ERV) 500 CMH', '500 CMH · 천장형', '대', null, 1300000, 350000),
  it('erv_800', '환기 장비 (ERV)', '전열교환기 (ERV) 800 CMH', '800 CMH · 천장형', '대', null, 1800000, 420000),
  it('erv_1000', '환기 장비 (ERV)', '전열교환기 (ERV) 1000 CMH', '1000 CMH · 천장형', '대', null, 2200000, 500000),

  /* ── v4.0 환기 덕트·부속 ── */
  it('vent_sa', '환기 덕트·부속', '급기 디퓨저 (SA)', '원형 디퓨저 · Φ150/200 참고', '개', null, 45000, 15000),
  it('vent_ra', '환기 덕트·부속', '환기(리턴) 디퓨저 (RA)', '원형 디퓨저 · Φ150/200 참고', '개', null, 42000, 15000),
  it('vent_louver_oa', '환기 덕트·부속', '외기 루버 (웨더후드)', 'OA · 외벽 관통형 참고', '개', null, 60000, 25000),
  it('vent_louver_ea', '환기 덕트·부속', '배기 루버 (웨더후드)', 'EA · 외벽 관통형 참고', '개', null, 60000, 25000),
  it('vent_duct_100', '환기 덕트·부속', '스파이럴 덕트 Φ100', '아연도 강판 스파이럴', 'm', 'misc', 3500, 2500),
  it('vent_duct_125', '환기 덕트·부속', '스파이럴 덕트 Φ125', '아연도 강판 스파이럴', 'm', 'misc', 4500, 3000),
  it('vent_duct_150', '환기 덕트·부속', '스파이럴 덕트 Φ150', '아연도 강판 스파이럴', 'm', 'misc', 5500, 3500),
  it('vent_duct_200', '환기 덕트·부속', '스파이럴 덕트 Φ200', '아연도 강판 스파이럴', 'm', 'misc', 7500, 4500),
  it('vent_duct_250', '환기 덕트·부속', '스파이럴 덕트 Φ250', '아연도 강판 스파이럴', 'm', 'misc', 9500, 5500),
  it('vent_duct_300', '환기 덕트·부속', '스파이럴 덕트 Φ300', '아연도 강판 스파이럴', 'm', 'misc', 12000, 6500),
  it('vent_duct_flex', '환기 덕트·부속', '환기 플렉시블 덕트', 'Φ150 참고 · 디퓨저당 1.5m', 'm', 'misc', 4000, 2500),
  it('vent_hanger', '환기 덕트·부속', '덕트 행거 세트', '행거 + 전산볼트', '세트', 'misc', 4000, 3000),

  /* ── v4.0 슬리브 (층 관통) ── */
  it('sl_slab', '슬리브', '슬리브관 (슬래브 관통)', '100A~200A · 스틸 소켓 + 방수턱', '개소', null, 40000, 30000),
  it('sl_wall', '슬리브', '슬리브관 (벽체 관통)', '100A~200A · 스틸 소켓 + 코킹', '개소', null, 30000, 25000),
  it('sl_core', '슬리브', '코어타공 (슬리브 자동 집계)', 'Φ100~200 · 슬래브/벽체', '개소', null, 0, 25000),
  it('sl_fire', '슬리브', '방화실링 (슬리브 자동 집계)', '내화충전재 · 방화 구획 관통부', '개소', null, 10000, 10000),

  /* ── 실외기 받침대 (부자재·가대) — 실외기 대수에 자동 연동 ── */
  it('eq_stand_vibe', '실외기 받침대', '방진가대 (옥상·바닥용)', '실외기 1대당', '대', null, 180000, 60000),
  it('eq_stand_wall', '실외기 받침대', '벽부형 앵글 세트', '실외기 1대당', '대', null, 95000, 80000),
  it('eq_stand_hbeam', '실외기 받침대', 'H빔 베이스 가대', '실외기 1대당', '대', null, 350000, 120000),
  it('eq_stand_pad', '실외기 받침대', '방진고무패드 (4ea/set)', '실외기 1대 세트', '세트', null, 35000, 15000),

  /* ── 중장비 사용료 (양중·경비) ── */
  it('hv_crane', '중장비 사용료 (양중·경비)', '크레인 (25톤 기준·반일/1일)', '25톤 · 1회', '회', null, 550000, 0),
  it('hv_sky', '중장비 사용료 (양중·경비)', '스카이차 (고소작업차·반일/1일)', '고소작업차 · 1회', '회', null, 450000, 0),
  it('hv_ladder', '중장비 사용료 (양중·경비)', '사다리차 (1회 양중)', '사다리차 · 1회', '회', null, 250000, 0),
  it('hv_carry', '중장비 사용료 (양중·경비)', '양중 인력 (운반)', '운반 인력 · 1인', '인', null, 220000, 0),

  it('mat_ref_pipe', '냉매배관', '냉매배관 동관', 'Ø6.35~19.05 (현장 관경별)', 'm', 'refrigerant', 5500, 4000),
  it('mat_ref_insul', '냉매배관', '고무발포 보온재', '19T (13T 선택)', 'm', 'insulation', 2000, 1200),
  it('mat_ref_weld', '냉매배관', '용접 · 질소퍼지', '동관 납땜 + 질소 치환', '개소', 'misc', 8000, 12000),
  it('mat_ref_el90', '냉매배관', '엘보 90°', '동관용', '개', 'misc', 2500, 2000),
  it('mat_ref_el45', '냉매배관', '엘보 45°', '동관용', '개', 'misc', 2500, 2000),
  it('mat_ref_el_other', '냉매배관', '엘보 (기타 각도)', '현장 굽힘 포함', '개', 'misc', 2500, 2000),
  it('mat_ref_tape', '냉매배관', '배관 테이프 · 마감재', 'PVC 테이프 / 마감 커버', 'm', 'misc', 300, 300),
  it('mat_charge', '냉매배관', '추가 냉매 충전 (R-410A)', '제조사 매뉴얼 기준 참고', 'kg', null, 25000, 0),

  it('mat_drain_pipe', '드레인', '드레인 PVC 배관', 'VP 25A', 'm', 'drain', 2500, 2200),
  it('mat_drain_insul', '드레인', '드레인 보온재', '13T', 'm', 'insulation', 1500, 800),
  it('mat_drain_elbow', '드레인', '드레인 엘보', 'PVC 25A', '개', 'misc', 1000, 1000),
  it('mat_drain_socket', '드레인', '드레인 소켓 · 이음', 'PVC 25A', '개', 'misc', 800, 800),

  it('mat_power_wire', '전원·통신', '전원선 CV / VCTF', '2.5SQ × 3C', 'm', 'wire', 1200, 1000),
  it('mat_comm_wire', '전원·통신', '통신선 (제어선)', '0.75SQ × 2C (차폐)', 'm', 'wire', 800, 700),

  it('mat_duct_flex', '덕트', '후렉시블 덕트', 'Φ250', 'm', 'misc', 4000, 2500),

  it('mat_hanger_set', '공통 부자재', '행거 세트 (앵글+너트)', '현장 지지 철물', '세트', 'misc', 3000, 3000),
  it('mat_bolt', '공통 부자재', '전산볼트', 'M8 × 1m', '개', 'misc', 700, 0),
  it('mat_channel', '공통 부자재', '찬넬', 'C-채널 41×41', 'm', 'misc', 3500, 1500),
  it('mat_core', '공통 부자재', '코어타공', 'Φ65~100', '개소', null, 0, 25000),
  it('mat_fire', '공통 부자재', '방화실링', '내화충전재', '개소', null, 10000, 10000)
];
export const ITEM_MAP = Object.fromEntries(ITEMS.map(i => [i.id, i]));

export const DEFAULT_CHARGE_ROWS = [
  { dia: 'Φ6.35', gpm: 20, ratio: 30, len: 0 },
  { dia: 'Φ9.52', gpm: 50, ratio: 40, len: 0 },
  { dia: 'Φ12.7', gpm: 110, ratio: 30, len: 0 },
  { dia: 'Φ15.88', gpm: 170, ratio: 0, len: 0 },
  { dia: 'Φ19.05', gpm: 250, ratio: 0, len: 0 },
  { dia: 'Φ22.2', gpm: 350, ratio: 0, len: 0 }
];

export function defaultSettings() {
  return {
    unit: 'mm', scaleDen: 1, calib: 1,
    vRef: 1.5, vDrain: 1.0, wireSlack: 2.0, outdoorExtra: 0,
    loss: { ...DEFAULT_LOSS },
    spacing: 1.5, hangerMargin: 5,
    coreHoles: 0, fireSeals: 0,
    branchQty: null, equipOverride: {},
    oduStand: { type: 'vibe', qty: null },
    heavy: { crane: 0, sky: 0, ladder: 0, carry: 0 },
    expenses: 0, vatRate: 10
  };
}
export function defaultSite() {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { name: '', customer: '', author: '', date: ymd, memo: '' };
}
export function defaultPrices() {
  const p = {};
  for (const i of ITEMS) p[i.id] = { mat: i.mat, labor: i.labor };
  return p;
}
export function defaultCharge() {
  return { rows: DEFAULT_CHARGE_ROWS.map(r => ({ ...r })), pricePerKg: 25000 };
}

/* ---------------- 자동 분류 규칙 ---------------- */
const LAYER_RULES = [
  ['refrigerant', ['REFRIGERANT', 'REF', 'PIPE', 'LIQ', 'LIQUID', 'GAS', '냉매', '동관', '액관', '가스관', '냉매관', 'COOL']],
  ['drain', ['DRAIN', 'DR', 'CONDENSATE', 'PVC', '드레인', '배수', '응축수']],
  ['power', ['POWER', 'PWR', 'CV', 'VCTF', '전원', '전기', '전력', 'EL']],
  ['comm', ['COMM', 'CTRL', 'CONTROL', 'SIGNAL', 'RC', '통신', '제어', '리모컨', 'SENSOR']],
  ['duct', ['DUCT', 'FLEX', '덕트', '후렉시블']],
  ['ignore', ['WALL', 'DIM', 'GRID', 'HATCH', 'TEXT', 'AXIS', 'ARCH', 'COLUMN', 'LEVEL', 'DEFPOINTS', 'SYMBOL', 'FURN', 'IDU', 'ODU', 'YBRANCH', 'LABEL', '벽', '치수', '중심', '기둥', '문', '창', '가구', '기호', '라벨', '심볼', '바닥', '천장']]
];

function kwMatch(name, kw) {
  const N = name.toUpperCase();
  if (/[가-힣]/.test(kw)) return N.includes(kw);
  if (kw.length <= 3) {
    const re = new RegExp('(^|[^A-Z0-9])' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Z0-9]|$)');
    return re.test(N);
  }
  return N.includes(kw);
}

export function suggestLayerDiscipline(name) {
  const nm = String(name || '');
  if (nm.trim() === '0' || nm.trim() === '') return 'ignore';
  for (const [disc, kws] of LAYER_RULES) for (const kw of kws) if (kwMatch(nm, kw)) return disc;
  return '';
}

const COLOR_SUGGEST = { 'ACI:1': 'refrigerant', 'ACI:5': 'refrigerant', 'ACI:4': 'refrigerant', 'ACI:3': 'drain', 'ACI:2': 'power', 'ACI:6': 'comm', 'ACI:7': 'ignore', 'ACI:8': 'ignore', 'ACI:9': 'ignore', 'ACI:250': 'ignore', 'ACI:251': 'ignore', 'ACI:252': 'ignore', 'ACI:253': 'ignore', 'ACI:254': 'ignore', 'ACI:255': 'ignore' };
export function suggestColorDiscipline(ck) { return COLOR_SUGGEST[ck] || ''; }

export function suggestLinetypeDiscipline(lt) {
  const u = String(lt || 'CONTINUOUS').toUpperCase();
  if (u === 'CONTINUOUS' || u === 'BYLAYER' || u === 'BYBLOCK') return 'refrigerant';
  if (/HIDDEN|DASHED/.test(u)) return 'drain';
  if (/CENTER|DASHDOT/.test(u)) return 'comm';
  if (/PHANTOM/.test(u)) return 'power';
  if (/DOT/.test(u)) return 'comm';
  return '';
}

export function classifyBlock(name) {
  const N = String(name || '').toUpperCase().replace(/[\s_\-]+/g, '');
  const has = (...a) => a.some(k => N.includes(k.toUpperCase()));
  if (has('4WAY', '4방향', '사각', '4WAY카세트')) return 'indoor_4way';
  if (has('2WAY', '2방향', '투웨이')) return 'indoor_2way';
  if (has('1WAY', '1방향', '원웨이')) return 'indoor_1way';
  if (has('원형', 'ROUND', 'CIRCULAR')) return 'indoor_round';
  if (has('덕트', 'DUCT')) return 'indoor_duct';
  if (has('벽걸이', 'WALLMOUNT', 'WALLAC')) return 'indoor_wall';
  if (N.includes('WALL') && (has('AC', '실내', 'INDOOR', '에어컨'))) return 'indoor_wall';
  if (has('스탠드', 'STAND')) return 'indoor_stand';
  if (has('실외기', 'OUTDOOR', 'ODU', 'VRF', 'CONDENSING', '실외')) return 'outdoor';
  if (has('Y관', 'YJOINT', 'BRANCH', '분기', 'HEADER', '헤더')) return 'branch';
  if (has('리모컨', 'REMOTE', 'CONTROLLER', 'RC')) return 'remote';
  if (has('중앙제어', 'CENTRAL', 'ACP')) return 'central';
  if (has('펌프', 'PUMP')) return 'pump';
  if (has('ERV', 'HRV', '환기', '전열교환', 'VENT')) return 'erv';
  return 'unknown';
}

/* ---------------- 그룹 계산 (레이어 / 색상 / 선종류) ---------------- */
function hexOfTrue(tc) { return '#' + (tc & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase(); }
function displayHex(hex) { return String(hex).toUpperCase() === '#FFFFFF' || String(hex).toUpperCase() === '#000000' ? '#E6EEFF' : hex; }

export function groupKeyOf(mode, item) {
  // item: {layer, ck, lt}
  if (mode === 'color') return 'C:' + item.ck;
  if (mode === 'linetype') return 'T:' + item.lt;
  return 'L:' + item.layer;
}

export function computeGroups(parsed, mode) {
  const map = new Map();
  const touch = (e) => {
    let key, name, hex, raw;
    if (mode === 'layer') {
      const L = parsed.layers[e.layer];
      const aci = L ? Math.abs(L.color || 7) : 7;
      hex = L && L.trueColor !== null && L.trueColor !== undefined ? hexOfTrue(L.trueColor) : displayHex(aciInfo(aci).hex);
      key = 'L:' + e.layer; name = e.layer; raw = e.layer;
    } else if (mode === 'color') {
      key = 'C:' + e.eff.ck; name = e.eff.cLabel; hex = displayHex(e.eff.hex); raw = e.eff.ck;
    } else {
      key = 'T:' + e.eff.lt; name = ltStyle(e.eff.lt, e.eff.ltDef).label; hex = '#94A3B8'; raw = e.eff.lt;
    }
    let g = map.get(key);
    if (!g) { g = { key, mode, name, hex, raw, count: 0, len: 0, bends: 0, el90: 0, el45: 0, other: 0, blocks: {}, types: {} }; map.set(key, g); }
    return g;
  };

  for (const e of parsed.entities) {
    const g = touch(e);
    g.count++;
    g.types[e.type] = (g.types[e.type] || 0) + 1;
    if (e.type === 'LINE') { g.len += lineLen(e); }
    else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      g.len += polySegmentLen(e.pts || [], e.closed);
      const b = polyBends(e.pts || [], e.closed);
      g.bends += b.bends; g.el90 += b.el90; g.el45 += b.el45; g.other += b.other;
    } else if (e.type === 'ARC') { g.len += arcLen(e); }
    else if (e.type === 'INSERT') { const n = e.name || '(이름없음)'; g.blocks[n] = (g.blocks[n] || 0) + 1; }
  }
  const arr = [...map.values()];
  arr.sort((a, b) => (b.len - a.len) || (b.count - a.count) || a.name.localeCompare(b.name, 'ko'));
  return arr;
}

export function computeBlockSummary(parsed) {
  const m = new Map();
  for (const e of parsed.entities) {
    if (e.type !== 'INSERT') continue;
    const n = e.name || '(이름없음)';
    let b = m.get(n);
    if (!b) { b = { name: n, count: 0, layers: new Set() }; m.set(n, b); }
    b.count++; b.layers.add(e.layer);
  }
  const out = [...m.values()].map(b => ({ name: b.name, count: b.count, layers: [...b.layers], auto: classifyBlock(b.name) }));
  out.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'));
  return out;
}

/* ---------------- 수량·금액 ---------------- */
export function roundQty(v, unit) {
  if (!Number.isFinite(v)) return 0;
  if (unit === 'm') return Math.round(v * 10) / 10;
  if (unit === 'kg') return Math.round(v * 100) / 100;
  return Math.ceil(v - 1e-9);
}

export function computeTakeoff(parsed, state) {
  const S = state.settings;
  const mode = state.mode || 'layer';
  const groups = computeGroups(parsed, mode);
  for (const g of groups) {
    const ua = state.assign[mode + '|' + g.key];
    g.disc = (ua !== undefined) ? ua : autoDiscipline(mode, g);
    g.userSet = ua !== undefined;
    const d = DISC_MAP[g.disc || ''];
    g.discLabel = d ? d.label : '미지정';
    g.discColor = d ? d.color : '#F87171';
  }

  const u = UNITS[S.unit] || UNITS.mm;
  const metersPerUnit = u.m * (Number(S.scaleDen) || 1) * (Number(S.calib) || 1);

  const agg = {};
  for (const d of DISCIPLINES) agg[d.id] = { len: 0, count: 0, bends: 0, el90: 0, el45: 0, other: 0, groups: 0 };
  for (const g of groups) {
    const A = agg[g.disc || ''];
    A.len += g.len; A.count += g.count; A.bends += g.bends; A.el90 += g.el90; A.el45 += g.el45; A.other += g.other; A.groups++;
  }
  const L = {};
  for (const d of DISCIPLINES) L[d.id] = agg[d.id].len * metersPerUnit;

  // 장비(블록) 집계
  const blocks = computeBlockSummary(parsed);
  for (const b of blocks) {
    const ov = state.blockAssign ? state.blockAssign[b.name] : undefined;
    b.type = ov !== undefined ? ov : b.auto;
    b.userSet = ov !== undefined;
  }
  const bcount = {};
  for (const t of BLOCK_TYPES) bcount[t.id] = 0;
  for (const b of blocks) if (b.type !== 'skip') bcount[b.type] += b.count;

  const eqQty = {};
  for (const item of ITEMS) {
    if (item.group !== '장비') continue;
    let q;
    if (item.id === 'eq_branch') {
      const ov = S.branchQty;
      q = (ov !== null && ov !== undefined && ov !== '') ? Number(ov) : null; // 실내기 확정 후 계산
    } else {
      const ov = S.equipOverride ? S.equipOverride[item.id] : undefined;
      q = (ov !== undefined && ov !== null && ov !== '') ? Number(ov) : (bcount[item.blockType] || 0);
    }
    eqQty[item.id] = q;
  }
  const indoorTotal = ['eq_indoor_4way', 'eq_indoor_2way', 'eq_indoor_1way', 'eq_indoor_round', 'eq_indoor_duct', 'eq_indoor_wall', 'eq_indoor_stand'].reduce((s, id) => s + (Number(eqQty[id]) || 0), 0);
  const branchAuto = Math.max(0, indoorTotal - 1);
  if (eqQty.eq_branch === null) eqQty.eq_branch = branchAuto;

  // 순수 수량(수직 보정 포함)
  const refB = agg.refrigerant;
  const refPipe = L.refrigerant > 0 || indoorTotal > 0 ? L.refrigerant + indoorTotal * Number(S.vRef) + Number(S.outdoorExtra) : 0;
  const drainPipe = L.drain > 0 || indoorTotal > 0 ? L.drain + indoorTotal * Number(S.vDrain) : 0;
  const powerLen = L.power > 0 || indoorTotal > 0 ? L.power + indoorTotal * Number(S.wireSlack) : 0;
  const commLen = L.comm > 0 || indoorTotal > 0 ? L.comm + indoorTotal * Number(S.wireSlack) : 0;
  const ductLen = L.duct;
  const refJoints = refPipe > 0 ? Math.ceil(refPipe / 6) : 0;
  const weldN = refB.el90 + refB.el45 + refB.other + refJoints;
  const totalPipe = refPipe + drainPipe;
  const hangerN = totalPipe > 0 ? Math.ceil(totalPipe / Math.max(0.2, Number(S.spacing) || 1.5) * (1 + Number(S.hangerMargin) / 100)) : 0;
  const drainSockets = drainPipe > 0 ? Math.max(0, Math.ceil(drainPipe / 4) - 1) : 0;

  const charge = state.charge || { rows: [], pricePerKg: 25000 };
  const chargeKg = Math.round((charge.rows || []).reduce((s, r) => s + (Number(r.len) || 0) * (Number(r.gpm) || 0), 0)) / 1000;

  const rows = [];
  const push = (id, pure, formula, lossOverride) => {
    const def = ITEM_MAP[id]; if (!def) return;
    const pr = (state.prices && state.prices[id]) || {};
    const matPrice = Number(pr.mat !== undefined ? pr.mat : def.mat) || 0;
    const laborPrice = Number(pr.labor !== undefined ? pr.labor : def.labor) || 0;
    const lossPct = lossOverride !== undefined ? lossOverride : (def.lossKey ? Number(S.loss[def.lossKey] || 0) : 0);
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

  // 장비
  for (const item of ITEMS) {
    if (item.group !== '장비') continue;
    const q = Number(eqQty[item.id]) || 0;
    push(item.id, q, item.id === 'eq_branch' ? `실내기 ${indoorTotal}대 − 1 = ${branchAuto}개 (자동 제안)` : `블록 감지 ${bcount[item.blockType] || 0}개`, 0);
  }
  // 냉매
  push('mat_ref_pipe', refPipe, `냉매배관 ${L.refrigerant.toFixed(1)}m + 실내기 ${indoorTotal}대×${S.vRef}m + 입상추가 ${S.outdoorExtra}m`);
  push('mat_ref_insul', refPipe, `냉매배관 순수량 ${refPipe.toFixed(1)}m`);
  push('mat_ref_weld', weldN, `엘보 ${refB.el90 + refB.el45 + refB.other}개 + 6m당 이음 ${refJoints}개소`);
  push('mat_ref_el90', refB.el90, `꺾임점(90°) ${refB.el90}개`);
  push('mat_ref_el45', refB.el45, `꺾임점(45°) ${refB.el45}개`);
  push('mat_ref_el_other', refB.other, `꺾임점(기타 각도) ${refB.other}개`);
  push('mat_ref_tape', refPipe, `냉매배관 순수량 ${refPipe.toFixed(1)}m`);
  push('mat_charge', chargeKg, `관경별 길이 × g/m = ${chargeKg.toFixed(2)} kg`, 0);
  // 드레인
  const drB = agg.drain;
  push('mat_drain_pipe', drainPipe, `드레인 ${L.drain.toFixed(1)}m + 실내기 ${indoorTotal}대×${S.vDrain}m`);
  push('mat_drain_insul', drainPipe, `드레인 순수량 ${drainPipe.toFixed(1)}m`);
  push('mat_drain_elbow', drB.bends, `꺾임점 ${drB.bends}개`);
  push('mat_drain_socket', drainSockets, `드레인 ${drainPipe.toFixed(1)}m ÷ 4m − 1`);
  // 전원·통신
  push('mat_power_wire', powerLen, `전원선 ${L.power.toFixed(1)}m + 실내기 ${indoorTotal}대×${S.wireSlack}m`);
  push('mat_comm_wire', commLen, `통신선 ${L.comm.toFixed(1)}m + 실내기 ${indoorTotal}대×${S.wireSlack}m`);
  // 덕트
  push('mat_duct_flex', ductLen, `덕트 ${L.duct.toFixed(1)}m`);
  // 부자재
  push('mat_hanger_set', hangerN, `배관 ${totalPipe.toFixed(1)}m ÷ ${S.spacing}m × (1+${S.hangerMargin}%)`);
  push('mat_bolt', hangerN * 2, `행거 ${hangerN}세트 × 2개`);
  push('mat_channel', hangerN * 0.5, `행거 ${hangerN}세트 × 0.5m`);
  push('mat_core', Number(S.coreHoles) || 0, '수동 입력');
  push('mat_fire', Number(S.fireSeals) || 0, '수동 입력');

  // ── 실외기 받침대 (실외기 대수 자동 연동 · 종류/수량 변경 가능) ──
  const oduCount = Number(eqQty.eq_outdoor) || 0;
  const stand = S.oduStand || { type: 'vibe', qty: null };
  const standDef = STAND_MAP[stand.type] || STAND_MAP.vibe;
  let standQty = 0;
  if (standDef && standDef.itemId && stand.type !== 'none') {
    const auto = oduCount;
    const ov = (stand.qty === null || stand.qty === undefined || stand.qty === '') ? null : Number(stand.qty);
    standQty = ov !== null && Number.isFinite(ov) ? Math.max(0, ov) : auto;
    const src = ov !== null ? '직접 입력' : `실외기 ${oduCount}대 자동 연동`;
    push(standDef.itemId, standQty, `${src} · ${standDef.label}`, 0);
  }

  // ── 중장비 사용료 (양중·경비) — 수량 × 단가 ──
  const heavy = S.heavy || {};
  for (const h of HEAVY_ITEMS) {
    const q = Math.max(0, Number(heavy[h.id]) || 0);
    if (q > 0) push(h.itemId, q, `중장비 양중 ${q}${h.unit} × 단가 (경비)`, 0);
  }

  let matTotal = 0, laborTotal = 0;
  for (const r of rows) { matTotal += r.matAmt; laborTotal += r.laborAmt; }
  const expense = Number(S.expenses) || 0;
  const subtotal = matTotal + laborTotal + expense;
  const vat = Math.round(subtotal * (Number(S.vatRate) || 0) / 100);
  const grand = subtotal + vat;
  const standCost = rows.filter(r => r.group === STAND_GROUP).reduce((s, r) => s + r.matAmt + r.laborAmt, 0);
  const heavyCost = rows.filter(r => r.group === HEAVY_GROUP).reduce((s, r) => s + r.matAmt, 0);

  return {
    mode, groups, agg, L, metersPerUnit, unitLabel: u.label,
    equipment: { qty: eqQty, indoorTotal, branchAuto, bcount, oduCount },
    blocks,
    derived: { refPipe, drainPipe, powerLen, commLen, ductLen, refJoints, weldN, totalPipe, hangerN, bolts: hangerN * 2, channel: hangerN * 0.5, drainSockets, chargeKg, standQty, standCost, heavyCost },
    materials: rows,
    totals: { mat: matTotal, labor: laborTotal, expense, subtotal, vat, grand, vatRate: Number(S.vatRate) || 0 }
  };
}

function autoDiscipline(mode, g) {
  if (mode === 'color') return suggestColorDiscipline(g.raw);
  if (mode === 'linetype') return suggestLinetypeDiscipline(g.raw);
  return suggestLayerDiscipline(g.name);
}

export function modeLabel(mode) { return mode === 'color' ? '색상별' : mode === 'linetype' ? '선종류별' : '레이어별'; }
export function fmtNum(v, digits = 0) {
  if (!Number.isFinite(v)) return '0';
  return v.toLocaleString('ko-KR', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
export function fmtWon(v) { return fmtNum(Math.round(v || 0)) + '원'; }

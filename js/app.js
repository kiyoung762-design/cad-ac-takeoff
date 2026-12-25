/* =====================================================================
   에어산출 PRO — 메인 앱 (다온소프트)
   도면 업로드(DWG→DXF) · 레이어/색상/선종류 매핑 · 자재 산출 · 견적 내보내기
   ===================================================================== */
import { parseDxf, decodeDxfBuffer, flattenPrimitives } from './dxf.js?v=5';
import { CadViewer } from './viewer.js?v=5';
import * as TK from './takeoff.js?v=5';
import * as DS from './design.js?v=5';
import * as V3 from './v3.js?v=5';
import * as SCH from './schematic.js?v=5';
import { productMiniSvg } from './symbols.js?v=5';
import * as VENT from './vent.js?v=5';
import * as SLEEVE from './sleeve.js?v=5';
import * as ISO from './iso3d.js?v=5';
import * as DET from './details.js?v=5';
import * as EX from './exec.js?v=5';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORAGE_KEY = 'airsanpro_v1';
const SAMPLES = {
  office_floor: { file: 'office_floor.dxf', label: '오피스 1개층 시스템에어컨 평면도' },
  mixed_shop: { file: 'mixed_shop.dxf', label: '상가·회의실 혼합 평면도' },
  color_layer0: { file: 'color_layer0.dxf', label: '레이어 0 · 색상 구분 샘플' },
  office_blank: { file: 'office_blank.dxf', label: '빈 오피스 건축도면 (설계용)' }
};
const DISC_ORDER = ['refrigerant', 'drain', 'power', 'comm', 'duct', 'ignore', ''];

let state = null;
let doc = null;        // {name, kind, parsed, prims, dxfBytes, note}
let tk = null;         // computeTakeoff 결과
let highlightKey = null;
let hiddenKeys = new Set();
let pickMeasuredUnits = 0;
let viewer = null;
let engine = { mod: null, lib: null, loading: null, status: 'idle' };
let saveTimer = null;
let design = null;       // v2.0/v3.0 자동 설계 상태
let curTab = 'upload';
let schemInfo = {};      // v3.0 배관 계통도 상세 정보 (data-eq → detail)
let multiFiles = [];      // v4.0 — 폴더/다중 파일 목록 (XREF 감지)
let lastMultiMeta = { ignored: 0 };
const DESIGN_SUBS = ['plan', 'schematic', 'wiring', 'check', 'load', 'vent', 'sleeve', 'iso3d', 'details'];
const RULE_INPUTS = {
  ruleRatioMin: 'ratioMin', ruleRatioMax: 'ratioMax', ruleTotalPipe: 'totalPipe', ruleMaxActual: 'maxActual',
  ruleMaxEquiv: 'maxEquiv', ruleY1ToIdu: 'y1ToIdu', ruleOduIdu: 'oduIduHeight', ruleIduIdu: 'iduIduHeight',
  ruleYEquiv: 'yEquiv', ruleElbowEquiv: 'elbowEquiv', ruleMaxIdus: 'maxIdus'
};

function freshDesign() {
  return {
    items: [], tool: 'pan', indoorType: '4way', indoorKw: 5.2, trunkDir: 'auto', undo: [], result: null, applied: false, selId: null,
    /* v3.1 — 관경 표기 방식: 'cad' 현장 번호 태그(기본) | 'direct' Φ 직접 표기 */
    labelMode: 'cad',
    /* v3.0 */
    subview: 'plan', oduLoc: 'roof', heights: { oduIdu: 0, iduIdu: 0 }, rules: V3.defaultRules(),
    rooms: [], roomSeq: 0, equipMeta: {}, schemSel: null,
    /* v4.0 — 환기(ERV) · 슬리브 · 3D 조감도 */
    vent: { items: [], tool: 'pan', kind: 'sa', rooms: [], ervModel: null, merged: true, selId: null, result: null },
    sleeves: SLEEVE.freshSleeveState(),
    iso3d: ISO.defaultIsoOpt()
  };
}
function designEnsure() {
  if (!design) design = freshDesign();
  const d = design;
  if (!d.heights) d.heights = { oduIdu: 0, iduIdu: 0 };
  if (!d.rules) d.rules = V3.defaultRules();
  if (!Array.isArray(d.rooms)) d.rooms = [];
  if (!d.equipMeta) d.equipMeta = {};
  if (!d.oduLoc) d.oduLoc = 'roof';
  if (d.labelMode !== 'direct' && d.labelMode !== 'cad') d.labelMode = 'cad';
  if (!DESIGN_SUBS.includes(d.subview)) d.subview = 'plan';
  /* v4.0 */
  if (!d.vent || typeof d.vent !== 'object') d.vent = { items: [], tool: 'pan', kind: 'sa', rooms: [], ervModel: null, merged: true, selId: null, result: null };
  const v = d.vent;
  if (!Array.isArray(v.items)) v.items = [];
  if (!Array.isArray(v.rooms)) v.rooms = [];
  if (!v.tool) v.tool = 'pan';
  if (v.merged === undefined) v.merged = true;
  if (v.ervModel === undefined) v.ervModel = null;
  if (!d.sleeves || typeof d.sleeves !== 'object') d.sleeves = SLEEVE.freshSleeveState();
  if (!Array.isArray(d.sleeves.items)) d.sleeves.items = [];
  if (!d.sleeves.tool) d.sleeves.tool = 'pan';
  if (!d.iso3d) d.iso3d = ISO.defaultIsoOpt();
  d.iso3d = { ...ISO.defaultIsoOpt(), ...d.iso3d };
  return d;
}

/* ───────────────────── 상태 ───────────────────── */
function freshState() {
  return {
    mode: 'layer', assign: {}, blockAssign: {},
    settings: TK.defaultSettings(), prices: TK.defaultPrices(),
    site: TK.defaultSite(), charge: TK.defaultCharge(),
    viewer: { grid: true, dims: true, labels: true },
    /* v4.0 — 내부 실행원가 · CAD 도곽 정보 */
    exec: EX.defaultExec(),
    tb: { company: '다온소프트', designer: '', scale: '1:30', prefix: 'M' }
  };
}
function loadState() {
  const base = freshState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const s = JSON.parse(raw);
    const st = {
      ...base, ...s,
      assign: s.assign || {}, blockAssign: s.blockAssign || {},
      settings: { ...base.settings, ...(s.settings || {}), loss: { ...base.settings.loss, ...((s.settings || {}).loss || {}) }, equipOverride: (s.settings || {}).equipOverride || {},
        oduStand: { ...base.settings.oduStand, ...((s.settings || {}).oduStand || {}) },
        heavy: { ...base.settings.heavy, ...((s.settings || {}).heavy || {}) } },
      prices: { ...base.prices, ...(s.prices || {}) },
      site: { ...base.site, ...(s.site || {}) },
      charge: s.charge && Array.isArray(s.charge.rows) && s.charge.rows.length ? { rows: base.charge.rows.map((r, i) => ({ ...r, ...(s.charge.rows[i] || {}) })), pricePerKg: s.charge.pricePerKg || 25000 } : base.charge,
      viewer: { ...base.viewer, ...(s.viewer || {}) },
      exec: EX.normalizeExec(s.exec),
      tb: { ...base.tb, ...(s.tb || {}) }
    };
    if (!['layer', 'color', 'linetype'].includes(st.mode)) st.mode = 'layer';
    for (const k in st.prices) { if (!TK.ITEM_MAP[k]) delete st.prices[k]; }
    return st;
  } catch (e) { return base; }
}
function saveState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* quota */ } }, 200);
}

/* ───────────────────── 토스트 ───────────────────── */
let toastTimer = null;
function toast(msg, ms = 2600) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/* ───────────────────── 탭 ───────────────────── */
function activateTab(name) {
  curTab = name;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + name));
  const card = $('viewerCard');
  if (name === 'upload') { $('viewerSlot1').appendChild(card); }
  else if (name === 'design') { $('viewerSlot3').appendChild(card); }
  else if (name === 'mapping') { $('viewerSlot2').appendChild(card); }
  else { if (card.parentElement && card.parentElement.classList.contains('viewer-slot')) $('viewerSlot1').appendChild(card); }
  const pane = $('pane-design');
  if (pane && design) pane.classList.toggle('tool-pan', design.tool === 'pan');
  if (name === 'design') applyDesignSubviewUI(designEnsure().subview);
  syncViewerForTab();
  if (name === 'quote') renderExecUI();
  $('main').scrollTop = 0;
  requestAnimationFrame(() => { try { viewer.resize(); viewer.draw(); } catch (e) { /* */ } });
}

/* 설계 탭 전용 보기 범위 — 치수선 제외한 건축 외곽 + 장비 영역 */
function designViewBBox() {
  const prims = (doc && (doc.basePrims || doc.prims)) || [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const acc = (x, y) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const p of prims) {
    if (p.type === 'dim') continue;
    if (p.type === 'line') { acc(p.x1, p.y1); acc(p.x2, p.y2); }
    else if (p.type === 'poly') for (const q of p.pts || []) acc(q.x, q.y);
    else if (p.type === 'circle' || p.type === 'arc') { acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
    else if (p.type === 'text') acc(p.x, p.y);
  }
  const d = designEnsure();
  for (const it of d.items) { const r = it.kind === 'outdoor' ? 1000 : 520; acc(it.x - r, it.y - r); acc(it.x + r, it.y + r); }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const pad = Math.min(x1 - x0, y1 - y0) * 0.025 + 200;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

/* 설계 탭 ↔ 다른 탭: 뷰어 데이터·오버레이 전환 */
function syncViewerForTab() {
  if (!viewer) return;
  if (!doc) { viewer.setDesign(null, null); viewer.setDesignMode(curTab === 'design'); return; }
  if (curTab === 'design') {
    viewer.prims = doc.basePrims || doc.prims;
    viewer.designMode = true;
    const d = designEnsure();
    viewer.overlayMode = d.subview === 'vent' ? 'vent' : d.subview === 'sleeve' ? 'sleeve' : 'ac';
    viewer.design = d; viewer.designResult = d.result; viewer.selDesignId = d.selId;
    viewer.bbox = designViewBBox();
    const key = doc.name + '|' + doc.baseParsed.entities.length + '|' + (d.fitStamp || 0) + '|' + d.items.length;
    if (d.fitKey !== key) { d.fitKey = key; viewer.fit(); } else viewer.draw();
  } else {
    viewer.prims = doc.prims;
    viewer.designMode = false;
    viewer.overlayMode = 'ac';
    viewer.setDesign(null, null);
    viewer.computeBBox(); viewer.draw();
  }
}

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('#modeToggle .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  highlightKey = null; hiddenKeys = new Set();
  if (viewer) { viewer.setMode(mode); viewer.setHighlight(null); viewer.setHidden(hiddenKeys); }
  refresh();
  saveState();
}

/* ───────────────────── 엔진 (libredwg WASM) ───────────────────── */
function setEngineStatus(cls, text) {
  const el = $('engineStatus'); if (!el) return;
  el.className = 'engine-chip ' + (cls || ''); el.textContent = text;
}
async function ensureEngine() {
  if (engine.lib) return engine.lib;
  if (engine.loading) return engine.loading;
  setEngineStatus('', '⚙ 변환 엔진 (libredwg WASM) 불러오는 중…');
  engine.loading = (async () => {
    const mod = await import('../vendor/libredwg/dist/libredwg-web.js');
    const lib = await mod.LibreDwg.create();
    engine.mod = mod; engine.lib = lib; engine.status = 'ready';
    setEngineStatus('ok', '⚙ 변환 엔진 (libredwg WASM v0.10.0): 준비됨');
    return lib;
  })();
  try { return await engine.loading; }
  catch (e) { engine.loading = null; engine.status = 'error'; setEngineStatus('err', '⚙ 변환 엔진 로드 실패 — DXF는 그대로 사용 가능'); throw e; }
}

/* ───────────────────── 도면 로딩 ───────────────────── */
function setStatus(kind, text, detail) {
  const dot = $('stDot');
  dot.className = 'st-dot ' + (kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : kind === 'load' ? 'load' : 'idle');
  $('stText').textContent = text;
  $('fileDetail').innerHTML = detail || '';
}

function entitySummary(parsed) {
  const c = {};
  for (const e of parsed.entities) c[e.type] = (c[e.type] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(' · ');
}

function loadDxfText(text, info) {
  const parsed = parseDxf(text);
  if (!parsed.entities.length) throw new Error('도면에서 엔티티를 찾지 못했습니다. 지원하지 않는 DXF 형식이거나 빈 도면입니다.');
  const prims = flattenPrimitives(parsed);
  const xrefBlocks = scanXrefBlocks(text);
  doc = { name: info.name, kind: info.kind, parsed, baseParsed: parsed, prims, basePrims: prims, dxfBytes: info.dxfBytes || null, note: info.note || '', xrefBlocks };
  const prevSub = design ? design.subview : 'plan';
  design = freshDesign();
  design.subview = prevSub;
  schemInfo = {};
  // 새 도면 → 도면 종속 보정값 초기화
  state.settings.equipOverride = {};
  state.settings.branchQty = null;
  state.settings.calib = 1;
  highlightKey = null; pickMeasuredUnits = 0; hiddenKeys = new Set();
  $('calibPanel').hidden = true;

  // INSUNITS 자동 반영
  const iu = parsed.header.insunits;
  const mapU = { 1: 'inch', 4: 'mm', 5: 'cm', 6: 'm' };
  if (iu && mapU[iu]) state.settings.unit = mapU[iu];

  const colors = new Set(parsed.entities.map(e => e.eff.ck));
  const layersUsed = new Set(parsed.entities.map(e => e.layer));
  const onlyLayer0 = layersUsed.size === 1 && layersUsed.has('0') && colors.size >= 2;

  viewer.setMode(state.mode);
  viewer.setHighlight(null);
  viewer.setHidden(hiddenKeys);
  viewer.setPickMode(false);
  $('vPick').classList.remove('active');
  $('vClearHl').hidden = true;
  $('pickHint').hidden = true;
  viewer.setData(prims);
  $('viewerEmpty').hidden = prims.length > 0;
  viewer.setDesign(null, null);
  if (curTab === 'design') syncViewerForTab();

  const b = viewer.bbox;
  const fmtN = (v) => TK.fmtNum(Math.round(v * 10) / 10);
  const bytes = info.byteLength ? ` · 파일 ${(info.byteLength / 1024).toFixed(1)} KB` : '';
  const dxfNote = doc.dxfBytes ? ' · 변환된 DXF로 자재 산출' : '';
  setStatus('ok', `✅ ${doc.name} — ${info.kind === 'dwg' ? 'DWG → DXF 자동 변환 완료' : 'DXF 해석 완료'}`,
    `엔티티 <b>${parsed.entities.length}</b>개 (${esc(entitySummary(parsed))}) · 블록 <b>${Object.keys(parsed.blocks).length}</b>종 · 레이어 <b>${Object.keys(parsed.layers).length}</b>개 · 도면 범위 <b>${fmtN(b.x1 - b.x0)} × ${fmtN(b.y1 - b.y0)}</b> 도면단위${bytes}${dxfNote}`
    + (onlyLayer0 ? '<br><span style="color:#FCD34D">⚠ 이 도면은 모든 엔티티가 <b>레이어 0</b> 하나에 모여 있습니다. ② 레이어 매핑 탭에서 <b>「색상별 (Color)」</b>로 전환해 바로 산출하세요.</span>' : '')
    + (parsed.stats.unsupported ? `<br>지원하지 않는 엔티티 ${parsed.stats.unsupported}개는 건너뛰었습니다.` : ''));

  const showDxf = !!doc.dxfBytes;
  $('btnDxf').hidden = !showDxf; $('btnDxf2').hidden = !showDxf;
  if (xrefBlocks.length) {
    showXrefBanner(`⚠ <b>${esc(doc.name)}</b> 도면에서 외부참조(XREF) 흔적을 감지했습니다 — ${xrefBlocks.map(b => esc(b.name + (b.path ? ' (' + b.path + ')' : ''))).join(', ')}<br>브라우저 변환기 한계로 DWG 간 자동 결합(Bind)은 지원하지 않으니, CAD에서 BIND(결합)된 파일로 저장해 올리시거나 대표 도면을 선택해 주세요.`);
  } else if (!multiFiles.length) {
    showXrefBanner('');
  }

  refresh();
  if (curTab === 'design') applyDesignSubviewUI(designEnsure().subview);
  if (onlyLayer0) toast('레이어가 0 하나뿐 — ② 레이어 매핑 탭에서 「색상별」로 전환해 보세요', 3800);
}

async function loadSample(name) {
  const s = SAMPLES[name]; if (!s) return;
  try {
    setStatus('load', `샘플 「${s.label}」 불러오는 중…`, '');
    const res = await fetch('./samples/' + s.file + '?v=5');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    loadDxfText(text, { name: s.label + ' (샘플)', kind: 'sample' });
  } catch (e) {
    setStatus('err', '❌ 샘플을 불러오지 못했습니다: ' + e.message, '');
  }
}

async function loadDxfBytes(buf, name, byteLength) {
  const text = decodeDxfBuffer(buf);
  if (!/^\s*0\s*\r?\n\s*SECTION/.test(text.slice(0, 200))) throw new Error('DXF 형식이 아니거나 손상된 파일입니다.');
  loadDxfText(text, { name, kind: 'dxf', byteLength });
}

async function handleFile(file) {
  if (!file) return;
  const name = file.name || '도면';
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext !== 'dwg' && ext !== 'dxf') { setStatus('err', `❌ 지원하지 않는 파일 형식(.${ext})입니다. .DWG 또는 .DXF 파일을 올려 주세요.`, ''); toast('.DWG / .DXF 파일만 지원합니다'); return; }
  try {
    setStatus('load', `⏳ ${name} 읽는 중…`, '');
    const buf = await file.arrayBuffer();
    if (ext === 'dwg') {
      setStatus('load', `⏳ ${name} — DWG → DXF 변환 중… (브라우저 내 변환 엔진 가동)`, '');
      let lib;
      try { lib = await ensureEngine(); } catch (e) { setStatus('err', `❌ DWG 변환 엔진을 불러오지 못했습니다: ${e.message}`, '네트워크 연결을 확인한 뒤 다시 시도하거나, CAD에서 DXF(DWG 저장 → 다른 이름으로 저장 → AutoCAD DXF)로 내보내 올려 주세요.'); return; }
      let dxf;
      try { dxf = lib.dwg_write_dxf(buf); } catch (e) { dxf = null; }
      if (!dxf || !dxf.length) {
        setStatus('err', `❌ DWG 변환 실패 — ${name}`, '지원하지 않는 DWG 버전이거나 손상된 파일일 수 있습니다. CAD 프로그램에서 <b>DXF(2007 이상 ASCII)</b>로 저장해 올리면 바로 산출됩니다. (예: AutoCAD → 다른 이름으로 저장 → AutoCAD 2013 DXF)');
        return;
      }
      const dxfBytes = dxf instanceof Uint8Array ? dxf : new Uint8Array(dxf);
      const text = decodeDxfBuffer(dxfBytes);
      loadDxfText(text, { name, kind: 'dwg', dxfBytes, byteLength: buf.byteLength, note: `DWG → DXF 변환 파일 크기 ${(dxfBytes.length / 1024).toFixed(1)} KB` });
      toast('DWG → DXF 변환 완료 · 자재를 산출했습니다');
    } else {
      await loadDxfBytes(buf, name, buf.byteLength);
      toast('DXF 해석 완료 · 자재를 산출했습니다');
    }
  } catch (e) {
    setStatus('err', `❌ ${name} 처리 실패: ${e.message}`, '파일이 손상되었거나 지원하지 않는 형식일 수 있습니다. CAD에서 DXF(ASCII)로 다시 저장해 보세요.');
  }
}

function downloadDxf() {
  if (!doc || !doc.dxfBytes) { toast('변환된 DXF 파일이 없습니다 (DWG 업로드 시 생성)'); return; }
  const base = (doc.name || '도면').replace(/\.[^.]+$/, '');
  downloadBlob(new Blob([doc.dxfBytes], { type: 'application/dxf' }), base + '_변환.dxf');
}

/* ───────────────────── 계산/렌더 ───────────────────── */
function mpu() { const u = TK.UNITS[state.settings.unit] || TK.UNITS.mm; return u.m * (Number(state.settings.scaleDen) || 1) * (Number(state.settings.calib) || 1); }

function recompute() {
  if (!doc) { tk = null; renderDynamic(); return; }
  tk = TK.computeTakeoff(doc.parsed, state);
  appendExtraRows(tk, extraTakeoffRows());
  renderDynamic();
  saveState();
}
function refresh() { recompute(); renderStructural(); }

/* ── v4.0 — 환기(ERV) · 슬리브 자재를 기존 산출에 합산 ── */
function appendExtraRows(t, rows) {
  if (!t || !rows || !rows.length) return;
  for (const r of rows) { t.materials.push(r); t.totals.mat += r.matAmt; t.totals.labor += r.laborAmt; }
  t.totals.subtotal = t.totals.mat + t.totals.labor + t.totals.expense;
  t.totals.vat = Math.round(t.totals.subtotal * (Number(t.totals.vatRate) || 0) / 100);
  t.totals.grand = t.totals.subtotal + t.totals.vat;
  t.extraRows = rows;
}
function extraTakeoffRows() {
  const d = designEnsure(); const rows = [];
  const v = d.vent;
  if (v && v.items && v.items.length) {
    if (!v.result && doc) { try { VENT.computeVentilation(d, doc.baseParsed || doc.parsed, doc.basePrims || doc.prims); } catch (e) { /* */ } }
    if (v.merged !== false) rows.push(...VENT.buildVentRows(v, state));
  }
  if (d.sleeves && d.sleeves.items && d.sleeves.items.length) rows.push(...SLEEVE.buildSleeveRows(d.sleeves, state));
  return rows;
}
function ventRecalc() {
  const d = designEnsure();
  if (!doc) return null;
  try { return VENT.computeVentilation(d, doc.baseParsed || doc.parsed, doc.basePrims || doc.prims); }
  catch (e) { console.warn('vent calc failed', e); return null; }
}

function renderStructural() {
  renderGroupList(); renderBlockList(); renderEquipBox(); renderChargeBody(); renderPriceTable();
  renderUnitUI(); renderViewerBadge(); renderDesignUI(); renderStandHeavy(); renderMultiList();
  const d = designEnsure();
  if (d.subview === 'vent') renderVentUI();
  else if (d.subview === 'sleeve') renderSleeveUI();
  else if (d.subview === 'iso3d') renderIso3d();
  else if (d.subview === 'details') renderDetails();
}

function renderDynamic() {
  renderKpi(); renderDerived(); renderMatTable(); renderTotals(); renderChargeTotal(); renderChargeCells();
  renderHanger(); renderBranch(); renderQuoteSummary(); renderViewerBadge();
  syncChargePriceInput(); renderStandHeavyCells(); renderChargeFromDesignInfo(); renderExecUI();
}

function renderKpi() {
  const t = tk ? tk.totals : null;
  $('kpiTotal').textContent = TK.fmtWon(t ? t.grand : 0);
  if (tk) {
    $('kpiEquip').textContent = `실내기 ${tk.equipment.indoorTotal}대 · 실외기 ${tk.equipment.qty.eq_outdoor || 0}대`;
    $('kpiPipe').textContent = `배관 ${TK.fmtNum(tk.derived.refPipe + tk.derived.drainPipe, 1)} m`;
    $('kpiItems').textContent = `품목 ${tk.materials.length}`;
  } else {
    $('kpiEquip').textContent = '실내기 0대'; $('kpiPipe').textContent = '배관 0 m'; $('kpiItems').textContent = '품목 0';
  }
}

function renderUnitUI() {
  $('unitSel').value = state.settings.unit;
  const sd = Number(state.settings.scaleDen) || 1;
  const sel = $('scaleSel');
  const preset = ['1', '50', '100', '200'];
  if (preset.includes(String(sd))) { sel.value = String(sd); $('scaleCustomRow').hidden = true; }
  else { sel.value = 'custom'; $('scaleCustomRow').hidden = false; $('scaleCustom').value = sd; }
  $('scaleMulPreview').textContent = sd;
  const u = TK.UNITS[state.settings.unit] || TK.UNITS.mm;
  const calib = Number(state.settings.calib) || 1;
  $('unitInfo').innerHTML = `1 도면단위 = <b>${u.label === 'inch' ? '1 inch' : '1 ' + u.label}</b> · 축척 <b>1 : ${sd}</b> → <b>1 도면단위 = ${(u.m * sd * calib).toPrecision(4)} m</b> (실측 ${TK.fmtNum(u.m * sd * calib, 4)} m)`;
  $('calibResult').innerHTML = Math.abs(calib - 1) < 1e-9
    ? '보정 계수 <b>×1.000</b> (보정 없음)'
    : `보정 계수 <b style="color:#FDE68A">×${calib.toPrecision(4)}</b> 적용 중 — 실측 기준으로 축척이 보정되었습니다`;
  $('btnResetCalib').hidden = Math.abs(calib - 1) < 1e-9;
}

function renderViewerBadge() {
  if (!doc) { $('viewerBadge').textContent = '도면 없음'; return; }
  const p = doc.parsed;
  $('viewerBadge').textContent = `엔티티 ${p.entities.length} · 레이어 ${Object.keys(p.layers).length} · 블록 ${Object.keys(p.blocks).length}`;
}

/* ── 레이어 매핑 ── */
function renderGroupList() {
  const wrap = $('groupList');
  document.querySelectorAll('#modeToggle .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
  $('groupModeLabel').textContent = TK.modeLabel(state.mode);
  if (!tk) { wrap.innerHTML = '<div class="empty">도면을 불러오면 레이어·색상·선종류 그룹이 여기에 표시됩니다.</div>'; $('mapSummary').innerHTML = ''; return; }
  const groups = tk.groups;
  const assigned = groups.filter(g => g.disc).length;
  const un = groups.filter(g => !g.disc).length;
  const ignored = groups.filter(g => g.disc === 'ignore').length;
  const totalM = groups.filter(g => g.disc && g.disc !== 'ignore').reduce((s, g) => s + g.len, 0) * tk.metersPerUnit;
  $('mapSummary').innerHTML =
    `<span class="chip">그룹 <b>${groups.length}</b></span>` +
    `<span class="chip ok">공종 지정 <b>${assigned}</b></span>` +
    (un ? `<span class="chip warn">미지정 <b>${un}</b> — 공종을 지정하세요</span>` : '') +
    `<span class="chip">제외 <b>${ignored}</b></span>` +
    `<span class="chip">산출 대상 길이 <b>${TK.fmtNum(totalM, 1)} m</b></span>` +
    (state.mode !== 'layer' ? `<span class="chip">${TK.modeLabel(state.mode)} 그룹핑</span>` : '');

  if (!groups.length) { wrap.innerHTML = '<div class="empty">그룹이 없습니다.</div>'; return; }
  wrap.innerHTML = groups.map(g => {
    const m = g.len * tk.metersPerUnit;
    const blk = Object.entries(g.blocks || {}).map(([n, c]) => `${esc(n)}×${c}`).join(', ');
    const dcls = g.disc === '' ? 'd-none' : 'd-' + g.disc;
    const opts = DISC_ORDER.map(id => { const d = TK.DISC_MAP[id]; return `<option value="${id}" ${g.disc === id ? 'selected' : ''}>${d.icon} ${esc(d.label)}</option>`; }).join('');
    return `<div class="group-item ${highlightKey === g.key ? 'sel' : ''}" data-key="${esc(g.key)}">
      <span class="swatch" style="background:${g.hex}"></span>
      <div class="group-main">
        <div class="group-name">${esc(g.name)}</div>
        <div class="group-meta">엔티티 <b>${g.count}</b> · 길이 <b>${TK.fmtNum(m, 2)} m</b> · 꺾임 <b>${g.bends}</b>${blk ? ' · 블록 ' + blk : ''}</div>
      </div>
      <button class="eye-btn ${hiddenKeys.has(g.key) ? 'off' : ''}" data-eye="${esc(g.key)}" title="${hiddenKeys.has(g.key) ? '도면에서 숨김 — 눌러서 표시' : '도면에서 숨기기'}">${hiddenKeys.has(g.key) ? '🙈' : '👁'}</button>
      <select class="disc ${dcls}" data-key="${esc(g.key)}" aria-label="공종 지정">${opts}</select>
    </div>`;
  }).join('');
}

function renderBlockList() {
  const wrap = $('blockList');
  if (!tk || !tk.blocks.length) { wrap.innerHTML = '<div class="empty">인식된 블록(심볼)이 없습니다.</div>'; return; }
  wrap.innerHTML = tk.blocks.map(b => {
    const opts = TK.BLOCK_TYPES.map(t => `<option value="${t.id}" ${b.type === t.id ? 'selected' : ''}>${t.icon} ${esc(t.label)}</option>`).join('');
    const badge = b.type === 'unknown' ? ' <span style="color:#FCA5A5">미분류</span>' : '';
    return `<div class="block-item">
      <span class="block-name">🔣 ${esc(b.name)}${badge}</span>
      <span class="block-cnt">×${b.count}</span>
      <select class="btype" data-name="${esc(b.name)}" aria-label="블록 종류">${opts}</select>
    </div>`;
  }).join('');
}

/* ── 자재 산출 ── */
function renderEquipBox() {
  const box = $('equipBox');
  if (!tk) { box.innerHTML = '<div class="empty">도면을 불러오면 인식된 장비가 여기에 표시됩니다.</div>'; return; }
  const bcount = tk.equipment.bcount, eq = tk.equipment.qty;
  const items = TK.ITEMS.filter(i => i.group === '장비');
  box.innerHTML = items.map(it => {
    const det = it.id === 'eq_branch' ? `자동 ${tk.equipment.branchAuto}` : `감지 ${bcount[it.blockType] || 0}`;
    const val = eq[it.id];
    return `<div class="equip-item">
      <div style="flex:1;min-width:0"><div class="ei-label">${esc(it.name)}</div><div class="ei-det">${det}${it.unit}</div></div>
      <input type="number" min="0" step="1" inputmode="numeric" data-eq="${it.id}" value="${val == null ? '' : val}" aria-label="${esc(it.name)} 수량" />
    </div>`;
  }).join('');
}

function renderDerived() {
  const box = $('derivedChips');
  if (!tk) { box.innerHTML = ''; return; }
  const d = tk.derived;
  const c = (label, val, cls) => `<div class="dchip ${cls || ''}"><span>${label}</span><b>${val}</b></div>`;
  box.innerHTML =
    c('냉매배관 순수량', TK.fmtNum(d.refPipe, 1) + ' m', 'em') +
    c('드레인 순수량', TK.fmtNum(d.drainPipe, 1) + ' m') +
    c('전원선', TK.fmtNum(d.powerLen, 1) + ' m') +
    c('통신선', TK.fmtNum(d.commLen, 1) + ' m') +
    c('덕트', TK.fmtNum(d.ductLen, 1) + ' m') +
    c('행거', TK.fmtNum(d.hangerN, 0) + ' 세트', 'am');
}

function renderMatTable() {
  const body = $('matBody');
  if (!tk || !tk.materials.length) {
    body.innerHTML = '<tr><td colspan="11" class="empty">도면을 불러오면 여기에 자재가 산출됩니다.</td></tr>';
    return;
  }
  let html = '', last = null;
  for (const r of tk.materials) {
    if (r.group !== last) {
      const sub = tk.materials.filter(x => x.group === r.group).reduce((s, x) => s + x.matAmt + x.laborAmt, 0);
      html += `<tr class="grp-row"><td colspan="8">${esc(r.group)}</td><td colspan="3" class="r">소계 ${TK.fmtWon(sub)}</td></tr>`;
      last = r.group;
    }
    const disc = r.disc ? (TK.LOSS_LABELS[r.disc] || '-') : '-';
    html += `<tr data-id="${r.id}">
      <td class="grp">${esc(disc)}</td><td class="nm">${esc(r.name)}</td><td class="sp">${esc(r.spec)}</td><td>${esc(r.unit)}</td>
      <td class="r">${TK.fmtNum(r.pure, 2)}</td><td class="r">${r.loss ? r.loss + '%' : '-'}</td><td class="r qty">${TK.fmtNum(r.qty, 2)}</td>
      <td class="r">${TK.fmtNum(r.matPrice)}</td><td class="r">${TK.fmtNum(r.matAmt)}</td>
      <td class="r">${TK.fmtNum(r.laborPrice)}</td><td class="r">${TK.fmtNum(r.laborAmt)}</td>
    </tr>`;
  }
  body.innerHTML = html;
}

function renderTotals() {
  const box = $('totalsBox');
  if (!tk) { box.innerHTML = '<div class="tot-row"><span>도면을 불러오면 견적 합계가 계산됩니다.</span><b>0원</b></div>'; return; }
  const t = tk.totals, d = tk.derived;
  box.innerHTML = `
    <div class="tot-row"><span>자재비 합계</span><b id="totMat">${TK.fmtWon(t.mat)}</b></div>
    <div class="tot-row"><span>노무비 합계</span><b id="totLabor">${TK.fmtWon(t.labor)}</b></div>
    <div class="tot-row"><span>경비 (식대 등)</span><b id="totExp">${TK.fmtWon(t.expense)}</b></div>
    ${d.standCost > 0 ? `<div class="tot-row sub"><span>실외기 받침대 (자재·노무 합계 포함)</span><b id="totStand">${TK.fmtWon(d.standCost)}</b></div>` : ''}
    ${d.heavyCost > 0 ? `<div class="tot-row sub"><span>중장비 사용료 (양중·경비 포함)</span><b id="totHeavy">${TK.fmtWon(d.heavyCost)}</b></div>` : ''}
    <div class="tot-row"><span>소계 (공급가액)</span><b id="totSub">${TK.fmtWon(t.subtotal)}</b></div>
    <div class="tot-row"><span>부가세 (${t.vatRate}%)</span><b id="totVat">${TK.fmtWon(t.vat)}</b></div>
    <div class="tot-row grand"><span>총 견적 금액</span><b id="totGrand">${TK.fmtWon(t.grand)}</b></div>`;
}

/* ── 냉매·부자재 ── */
function renderChargeBody() {
  const body = $('chargeBody');
  const rows = state.charge.rows;
  body.innerHTML = rows.map((r, i) => `<tr data-i="${i}">
    <td class="dia">${esc(r.dia)}</td>
    <td class="r"><input type="number" min="0" step="1" data-charge="${i}" data-field="gpm" value="${r.gpm}" aria-label="${esc(r.dia)} g/m" /></td>
    <td class="r"><input type="number" min="0" step="1" data-charge="${i}" data-field="ratio" value="${r.ratio}" aria-label="${esc(r.dia)} 비율" /></td>
    <td class="r"><input type="number" min="0" step="0.1" data-charge="${i}" data-field="len" value="${r.len}" aria-label="${esc(r.dia)} 길이" /></td>
    <td class="r g" data-g="${i}">${Math.round((Number(r.len) || 0) * (Number(r.gpm) || 0)).toLocaleString('ko-KR')} g</td>
  </tr>`).join('');
}
function renderChargeCells() {
  state.charge.rows.forEach((r, i) => { const el = document.querySelector(`#chargeBody td[data-g="${i}"]`); if (el) el.textContent = `${Math.round((Number(r.len) || 0) * (Number(r.gpm) || 0)).toLocaleString('ko-KR')} g`; });
}
function renderChargeTotal() {
  const kg = state.charge.rows.reduce((s, r) => s + (Number(r.len) || 0) * (Number(r.gpm) || 0), 0) / 1000;
  $('chargeTotal').textContent = TK.fmtNum(kg, 2) + ' kg';
}
function syncChargePriceInput() {
  const el = $('chargePrice'); if (!el) return;
  const p = state.prices.mat_charge ? state.prices.mat_charge.mat : 25000;
  if (Number(el.value) !== Number(p)) el.value = p;
}

function renderHanger() {
  const box = $('hangerInfo'); if (!box) return;
  if (!tk) { box.innerHTML = '<div class="dchip"><span>행거</span><b>0 세트</b></div>'; return; }
  const d = tk.derived;
  box.innerHTML = `<div class="dchip em"><span>행거 세트</span><b>${TK.fmtNum(d.hangerN)} 세트</b></div>` +
    `<div class="dchip"><span>전산볼트</span><b>${TK.fmtNum(d.bolts)} 개</b></div>` +
    `<div class="dchip"><span>찬넬</span><b>${TK.fmtNum(d.channel, 1)} m</b></div>` +
    `<div class="dchip am"><span>배관 합계 (냉매+드레인)</span><b>${TK.fmtNum(d.totalPipe, 1)} m</b></div>`;
}
function renderBranch() {
  if (!tk) { $('branchInfo').innerHTML = ''; $('branchAutoHint').textContent = ''; return; }
  const e = tk.equipment;
  $('branchAutoHint').textContent = `(자동 ${e.branchAuto}개)`;
  $('branchQty').placeholder = String(e.branchAuto);
  $('branchInfo').innerHTML = `<div class="dchip"><span>실내기 대수</span><b>${e.indoorTotal} 대</b></div>` +
    `<div class="dchip em"><span>Y관 자동 제안 (실내기 − 1)</span><b>${e.branchAuto} 개</b></div>` +
    `<div class="dchip am"><span>적용 수량</span><b>${TK.fmtNum(Number(e.qty.eq_branch) || 0)} 개</b></div>` +
    `<div class="dchip"><span>도면 감지 Y관 블록</span><b>${e.bcount.branch || 0} 개</b></div>`;
}

/* ── 견적 ── */
function renderQuoteSummary() {
  const box = $('quoteSummary');
  if (!tk) { box.innerHTML = '<div class="empty">도면을 불러오면 견적 총괄표가 표시됩니다.</div>'; return; }
  const t = tk.totals, eq = tk.equipment.qty, d = tk.derived;
  const eqRows = [
    ['실내기 4WAY', eq.eq_indoor_4way], ['실내기 2WAY', eq.eq_indoor_2way], ['실내기 1WAY', eq.eq_indoor_1way], ['원형(360) 카세트', eq.eq_indoor_round], ['덕트형', eq.eq_indoor_duct],
    ['벽걸이형', eq.eq_indoor_wall], ['스탠드형', eq.eq_indoor_stand], ['실외기 (VRF)', eq.eq_outdoor], ['분기관 (Y관)', eq.eq_branch],
    ['유선 리모컨', eq.eq_remote], ['중앙제어기', eq.eq_central], ['드레인펌프', eq.eq_pump], ['환기장비 (ERV)', eq.eq_erv]
  ].filter(r => Number(r[1]) > 0);
  const site = state.site;
  box.innerHTML = `
    <div class="quote-box qsec">
      <h4>📌 현장</h4>
      <div class="qrow"><span>현장명</span><b>${esc(site.name || '-')}</b></div>
      <div class="qrow"><span>고객명</span><b>${esc(site.customer || '-')}</b></div>
      <div class="qrow"><span>작성자 / 작성일</span><b>${esc(site.author || '-')} / ${esc(site.date || '-')}</b></div>
      <div class="qrow"><span>도면 / 그룹핑</span><b>${doc ? esc(doc.name) : '-'} / ${TK.modeLabel(state.mode)}</b></div>
    </div>
    <div class="quote-box qsec">
      <h4>🔧 장비 대수 (실내기 ${tk.equipment.indoorTotal}대)</h4>
      ${eqRows.map(r => `<div class="qrow"><span>${esc(r[0])}</span><b>${TK.fmtNum(Number(r[1]) || 0)} ${TK.ITEM_MAP[r[0]] ? '' : ''}${r[0].includes('리모컨') || r[0].includes('Y관') || r[0].includes('펌프') ? '개' : '대'}</b></div>`).join('') || '<div class="qrow"><span>감지된 장비 없음</span><b>-</b></div>'}
    </div>
    <div class="quote-box qsec">
      <h4>🧵 공종별 배관 물량</h4>
      <div class="qrow"><span>냉매배관 (수직 보정 포함)</span><b>${TK.fmtNum(d.refPipe, 1)} m</b></div>
      <div class="qrow"><span>드레인 (수직 보정 포함)</span><b>${TK.fmtNum(d.drainPipe, 1)} m</b></div>
      <div class="qrow"><span>전원선 (여유장 포함)</span><b>${TK.fmtNum(d.powerLen, 1)} m</b></div>
      <div class="qrow"><span>통신/제어선 (여유장 포함)</span><b>${TK.fmtNum(d.commLen, 1)} m</b></div>
      <div class="qrow"><span>덕트/후렉시블</span><b>${TK.fmtNum(d.ductLen, 1)} m</b></div>
      <div class="qrow"><span>추가 냉매 충전량</span><b>${TK.fmtNum(d.chargeKg, 2)} kg</b></div>
    </div>
    <div class="quote-box">
      <h4>💰 금액 총괄</h4>
      <div class="qrow"><span>자재비</span><b>${TK.fmtWon(t.mat)}</b></div>
      <div class="qrow"><span>노무비</span><b>${TK.fmtWon(t.labor)}</b></div>
      <div class="qrow"><span>경비 (식대 등)</span><b>${TK.fmtWon(t.expense)}</b></div>
      ${d.standCost > 0 ? `<div class="qrow"><span>↳ 실외기 받침대 (자재·노무 포함)</span><b>${TK.fmtWon(d.standCost)}</b></div>` : ''}
      ${d.heavyCost > 0 ? `<div class="qrow"><span>↳ 중장비 사용료 (양중·경비 포함)</span><b>${TK.fmtWon(d.heavyCost)}</b></div>` : ''}
      <div class="qrow"><span>소계 (공급가액)</span><b>${TK.fmtWon(t.subtotal)}</b></div>
      <div class="qrow"><span>부가세 (${t.vatRate}%)</span><b>${TK.fmtWon(t.vat)}</b></div>
      <div class="qrow big"><span>총 견적 금액</span><b>${TK.fmtWon(t.grand)}</b></div>
    </div>`;
}

function renderPriceTable() {
  const body = $('priceBody');
  body.innerHTML = TK.ITEMS.map(it => {
    const p = state.prices[it.id] || { mat: it.mat, labor: it.labor };
    return `<tr><td class="nm" style="font-weight:800;white-space:nowrap">${esc(it.name)}</td><td class="sp" style="color:var(--muted);font-size:11px">${esc(it.spec)}</td><td>${esc(it.unit)}</td>
      <td class="r"><input type="number" min="0" step="100" data-pid="${it.id}" data-pf="mat" value="${p.mat}" aria-label="${esc(it.name)} 자재단가" /></td>
      <td class="r"><input type="number" min="0" step="100" data-pid="${it.id}" data-pf="labor" value="${p.labor}" aria-label="${esc(it.name)} 노무단가" /></td></tr>`;
  }).join('');
}

/* ═════════════════ v2.0 자동 설계 (Auto-Design) ═════════════════ */
function designSnapshot() { const d = designEnsure(); d.undo.push(JSON.stringify({ items: d.items, trunkDir: d.trunkDir, equipMeta: d.equipMeta || {} })); if (d.undo.length > 30) d.undo.shift(); }

function revertDesignApplied() {
  if (!doc) return;
  doc.parsed = doc.baseParsed; doc.prims = doc.basePrims;
  const d = designEnsure(); d.applied = false;
  if (viewer) { if (curTab === 'design') viewer.prims = doc.basePrims; else viewer.prims = doc.prims; viewer.computeBBox(); viewer.draw(); }
  refresh();
}

function applyDesignToParsed(silent) {
  const d = designEnsure();
  if (!doc || !d.result || d.result.error) { if (!silent) toast('먼저 [⚙ 자동 배관 설계 실행]을 해주세요'); return false; }
  const merged = DS.mergeDesignIntoParsed(doc.baseParsed, d, d.result);
  doc.parsed = merged;
  doc.prims = flattenPrimitives(merged);
  d.applied = true;
  if (viewer) { if (curTab !== 'design') viewer.prims = doc.prims; viewer.computeBBox(); viewer.draw(); }
  refresh();
  applySchematicToCharge(true);            // v3.0: 설계 반영 시 냉매 관경×길이 자동 집계
  if (!silent) toast('⚡ 자동 설계를 산출·견적에 반영했습니다 — 냉매 관경×길이도 자동 집계!', 3200);
  return true;
}

function designRun(silent) {
  const d = designEnsure();
  if (!doc) { toast('먼저 도면을 불러와 주세요'); return; }
  const r = DS.computeRouting(d.items, { trunkDir: d.trunkDir });
  if (r.error) { d.result = null; if (d.applied) revertDesignApplied(); else { viewer.setDesign(d, null); renderDesignUI(); } if (!silent) toast(r.error); return; }
  d.result = r;
  const wasApplied = d.applied;
  d.applied = false;
  if (wasApplied) applyDesignToParsed(true); else { viewer.setDesign(d, r); renderDesignUI(); }
  if (!silent) toast(`자동 배관 설계 완료 · 실내기 ${r.indoor.length}대 · 추천 실외기 ${r.odu.hp}HP · 접속률 ${r.ratio.toFixed(1)}%`, 3000);
}

function finishDesignEdit() {
  const d = designEnsure();
  const wasApplied = d.applied;
  if (d.result) { const r = DS.computeRouting(d.items, { trunkDir: d.trunkDir }); d.result = r.error ? null : r; }
  d.applied = false;
  if (wasApplied && d.result) applyDesignToParsed(true);
  else { if (wasApplied) revertDesignApplied(); viewer.setDesign(d, d.result); renderDesignUI(); }
}

function hitTestDesign(p) {
  const d = designEnsure(); const thr = 16 / (viewer.view.scale || 1);
  let best = null, bd = Infinity;
  for (const it of d.items) {
    const dist = Math.hypot(it.x - p.x, it.y - p.y);
    const rad = it.kind === 'outdoor' ? 950 : 620;
    if (dist < Math.max(rad, thr) && dist < bd) { bd = dist; best = it; }
  }
  return best;
}

function onDesignClick(p) {
  if (curTab !== 'design' || !doc) return;
  const d = designEnsure();
  if (d.subview === 'vent') return onVentClick(p);
  if (d.subview === 'sleeve') return onSleeveClick(p);
  if (d.subview !== 'plan') return;
  if (d.tool === 'pan') return;
  if (d.tool === 'indoor') {
    designSnapshot();
    const id = 'd' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
    d.items.push({ id, kind: 'indoor', type: d.indoorType, kw: Number(d.indoorKw), x: Math.round(p.x), y: Math.round(p.y) });
    d.selId = id;
    finishDesignEdit();
    toast(`실내기 추가 · ${DS.INDOOR_TYPES[d.indoorType].label} ${d.indoorKw}kW`, 1400);
  } else if (d.tool === 'outdoor') {
    designSnapshot();
    const ex = d.items.find(i => i.kind === 'outdoor');
    if (ex) { ex.x = Math.round(p.x); ex.y = Math.round(p.y); }
    else d.items.push({ id: 'o' + Date.now().toString(36), kind: 'outdoor', type: 'odu', kw: null, x: Math.round(p.x), y: Math.round(p.y) });
    finishDesignEdit();
    toast('실외기 위치를 배치했습니다', 1200);
  } else if (d.tool === 'delete') {
    const hit = hitTestDesign(p);
    if (!hit) { toast('그 자리에 장비가 없습니다', 1200); return; }
    designSnapshot();
    d.items = d.items.filter(i => i.id !== hit.id);
    if (d.selId === hit.id) d.selId = null;
    finishDesignEdit();
    toast(hit.kind === 'outdoor' ? '실외기 삭제' : '실내기 삭제', 1200);
  }
}

function renderDesignUI() {
  const d = designEnsure();
  // 도구 버튼 · 옵션
  document.querySelectorAll('#designToolSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === d.tool));
  const pane = $('pane-design'); if (pane) pane.classList.toggle('tool-pan', d.tool === 'pan');
  if ($('designType')) $('designType').value = d.indoorType;
  if ($('designKw')) $('designKw').value = String(d.indoorKw);
  if ($('designTrunkDir')) $('designTrunkDir').value = d.trunkDir;
  if ($('designOduLoc')) $('designOduLoc').value = d.oduLoc || 'roof';
  document.querySelectorAll('#pipeLabelSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === (d.labelMode || 'cad')));
  document.querySelectorAll('#designTypeBar .ptype-btn').forEach(b => b.classList.toggle('active', d.tool === 'outdoor' ? b.dataset.type === 'odu' : (d.tool === 'indoor' && b.dataset.type === d.indoorType)));
  const hoEl = $('designHOduIdu'); if (hoEl && document.activeElement !== hoEl) hoEl.value = Number(d.heights && d.heights.oduIdu) || 0;
  const hiEl = $('designHIduIdu'); if (hiEl && document.activeElement !== hiEl) hiEl.value = Number(d.heights && d.heights.iduIdu) || 0;
  const hint = $('designHint');
  if (hint) {
    if (!doc) hint.innerHTML = '도면 없음 — ① 도면·업로드 탭에서 「🏗️ 빈 오피스 건축도면 (설계용)」 샘플을 불러오세요.';
    else {
      const ni = d.items.filter(i => i.kind === 'indoor').length, no = d.items.filter(i => i.kind === 'outdoor').length;
      const tips = { pan: '이동/팬 — 도면을 끌어 이동하고 휠로 확대합니다.', indoor: '실내기 배치 — 도면을 클릭할 때마다 선택한 실내기가 하나씩 배치됩니다.', outdoor: '실외기 배치 — 도면을 클릭해 실외기 위치를 지정합니다(1대).', delete: '장비 삭제 — 삭제할 장비 심볼을 클릭하세요.' };
      hint.innerHTML = `📍 <b>${esc(doc.name)}</b> · 배치 실내기 <b>${ni}</b>대 · 실외기 <b>${no}</b>대 — ${esc(tips[d.tool] || '')}`;
      hint.className = 'design-hint' + ((d.tool !== 'pan' && d.tool !== 'delete') ? ' warn' : '');
    }
  }
  renderDesignList();
  renderDesignResult();
  if (d.subview && d.subview !== 'plan') renderDesignSubview();
}

function renderDesignList() {
  const d = designEnsure(); const wrap = $('designList'); if (!wrap) return;
  const ind = d.items.filter(i => i.kind === 'indoor'); const odu = d.items.find(i => i.kind === 'outdoor');
  $('designListSub').textContent = `실내기 ${ind.length}대 · 실외기 ${odu ? 1 : 0}대 · 총 ${ind.reduce((s, i) => s + (Number(i.kw) || 0), 0).toFixed(1)} kW`;
  if (!d.items.length) { wrap.innerHTML = '<div class="empty">배치된 장비가 없습니다. 도면을 클릭해 실내기·실외기를 배치하거나 [🪄 예시 배치 넣기]를 누르세요.</div>'; return; }
  const typeOpts = (cur) => DS.INDOOR_TYPE_LIST.map(t => `<option value="${t.id}" ${t.id === cur ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
  const kwOpts = (cur) => DS.KW_PRESETS.map(k => `<option value="${k.kw}" ${Number(k.kw) === Number(cur) ? 'selected' : ''}>${k.kw.toFixed(1)} kW (≈${k.pyeong}평)</option>`).join('');
  let html = '';
  ind.forEach((it, i) => {
    html += `<div class="design-item ${d.selId === it.id ? 'sel' : ''}" data-id="${esc(it.id)}">
      <span class="di-tag">IDU-${i + 1}</span>
      <select data-df="type" data-id="${esc(it.id)}" aria-label="실내기 종류">${typeOpts(it.type)}</select>
      <select data-df="kw" data-id="${esc(it.id)}" aria-label="냉방용량">${kwOpts(it.kw)}</select>
      <span class="di-pos">X ${Math.round(it.x).toLocaleString('ko-KR')} · Y ${Math.round(it.y).toLocaleString('ko-KR')}</span>
      <button class="di-del" data-del="${esc(it.id)}" title="삭제">✕</button>
    </div>`;
  });
  if (odu) {
    const hp = d.result && d.result.odu ? `${d.result.odu.hp}HP (${d.result.odu.kw}kW)` : '용량 자동 추천';
    html += `<div class="design-item ${d.selId === odu.id ? 'sel' : ''}" data-id="${esc(odu.id)}">
      <span class="di-tag odu">ODU</span>
      <span class="di-name">실외기 · 추천 ${esc(hp)}</span>
      <span class="di-pos">X ${Math.round(odu.x).toLocaleString('ko-KR')} · Y ${Math.round(odu.y).toLocaleString('ko-KR')}</span>
      <button class="di-del" data-del="${esc(odu.id)}" title="삭제">✕</button>
    </div>`;
  }
  wrap.innerHTML = html;
}

function renderDesignResult() {
  const d = designEnsure(); const r = d.result;
  const sum = $('designSummary'); if (!sum) return;
  const ratioBox = $('designRatioBox'), sch = $('designScheduleWrap'), notice = $('designNotice'), sub = $('designResultSub'), applied = $('designApplied');
  if (!r || r.error) {
    sum.innerHTML = '<div class="empty">장비를 배치하고 [⚙ 자동 배관 설계 실행]을 누르면 추천 실외기·접속률·관경이 여기에 표시됩니다.</div>';
    ratioBox.innerHTML = ''; sch.innerHTML = ''; notice.hidden = true; applied.hidden = true;
    sub.textContent = d.items.length ? '장비 배치됨 — 아직 설계 전' : '아직 설계 전';
    $('designNotice').textContent = '';
    return;
  }
  const L = r.lengths;
  const chip = (label, val, cls) => `<div class="dchip ${cls || ''}"><span>${label}</span><b>${val}</b></div>`;
  const typeCount = {};
  for (const it of r.indoor) typeCount[it.type] = (typeCount[it.type] || 0) + 1;
  sub.textContent = `${r.dir === 'h' ? '가로' : '세로'} 주배관 · ${r.indoor.length}대 · ${r.totalKw} kW`;
  sum.innerHTML =
    chip('실내기', `${r.indoor.length}대`, 'em') +
    chip('총 냉방용량', `${r.totalKw.toFixed(1)} kW`) +
    chip('환산 용량', `${r.totalHP.toFixed(1)} HP`) +
    chip('냉매배관 (주+가지)', `${(L.refTotal / 1000).toFixed(1)} m`, 'em') +
    chip('주배관', `${(L.refMain / 1000).toFixed(1)} m`) +
    chip('가지배관', `${(L.refBranch / 1000).toFixed(1)} m`) +
    chip('드레인', `${(L.drain / 1000).toFixed(1)} m`) +
    chip('전원선', `${(L.power / 1000).toFixed(1)} m`) +
    chip('통신/제어선', `${(L.comm / 1000).toFixed(1)} m`) +
    chip('Y관 분기관', `${r.yCount}개`, 'am') +
    chip('유선 리모컨', `${r.remoteCount}개`, 'am') +
    chip('주배관 방향', r.dir === 'h' ? '가로' : '세로');
  const barPct = Math.max(0, Math.min(100, r.ratio / 150 * 100));
  ratioBox.innerHTML = `<div class="ratio-box ${r.ratioClass}">
    <div class="ratio-head"><span>추천 실외기</span><b>${r.odu.hp} HP · ${r.odu.kw} kW</b><span class="ratio-badge ${r.ratioClass}">접속률 ${r.ratio.toFixed(1)}% · ${esc(r.ratioStatus)}</span></div>
    <div class="ratio-bar"><i style="width:${barPct.toFixed(1)}%"></i><u style="left:33.3%"></u><u style="left:86.7%"></u></div>
    <div class="ratio-scale"><span>0%</span><span>50% 적정 하한</span><span>130% 상한</span><span>150%</span></div>
  </div>`;
  let rows = '';
  for (const s of r.schedule) {
    const dirLbl = s.kind.includes('주배관') ? 'main' : 'branch';
    rows += `<tr><td><span class="sch-kind ${dirLbl}">${esc(s.kind)}</span></td><td>${esc(s.pos)}</td><td class="r">${(s.len / 1000).toFixed(1)}</td><td class="r">${s.cap.toFixed(1)}</td><td class="r">Ø${s.dia.liq}</td><td class="r">Ø${s.dia.gas}</td></tr>`;
  }
  sch.innerHTML = `<div class="table-wrap"><table class="sch-table"><thead><tr><th>구간</th><th>위치</th><th class="r">길이 (m)</th><th class="r">하류 용량 (kW)</th><th class="r">액관</th><th class="r">가스관</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  notice.hidden = false; notice.textContent = '⚠️ ' + r.notice;
  if (d.applied) {
    applied.hidden = false;
    applied.innerHTML = `✅ 산출·견적에 반영됨 — 매핑 탭에 설계 레이어(<b>AC-REF-MAIN · AC-REF-BRANCH · AC-DRAIN · AC-POWER · AC-COMM · AC-IDU · AC-ODU · AC-YBRANCH</b>)가 추가되어, 산출·냉매·내보내기(.xlsx 5시트)에 실내기 ${r.indoor.length}대 · 실외기 ${r.odu.hp}HP · 배관 ${(L.refTotal / 1000).toFixed(1)} m · Y관 ${r.yCount}개 · 유선리모컨 ${r.remoteCount}개가 반영되었습니다. 냉매·부자재 탭의 관경별 액관 길이·추가 냉매 충전량도 자동 집계되었습니다.`;
  } else applied.hidden = true;
}

function designDxfFilename() {
  const nm = (state.site.name || '자동설계').replace(/[\\/:*?"<>|]/g, '_').slice(0, 36);
  return `에어산출_${nm}_설계도면_${state.site.date || new Date().toISOString().slice(0, 10)}.dxf`;
}

function dxfN(v) { const s = (Math.round(v * 10000) / 10000).toString(); return s; }
function emitDxfEntity(p, e) {
  const layer = e.layer || '0';
  const hdr = () => { p(8, layer); if (e.color !== null && e.color !== undefined) p(62, e.color); if (e.linetype) p(6, e.linetype); };
  const t = e.type;
  if (t === 'LINE') { p(0, 'LINE'); hdr(); p(10, dxfN(e.x1)); p(20, dxfN(e.y1)); p(30, 0); p(11, dxfN(e.x2)); p(21, dxfN(e.y2)); p(31, 0); }
  else if (t === 'LWPOLYLINE' || t === 'POLYLINE') {
    p(0, 'LWPOLYLINE'); hdr(); p(90, (e.pts || []).length); p(70, e.closed ? 1 : 0);
    for (const q of e.pts || []) { p(10, dxfN(q.x)); p(20, dxfN(q.y)); if (q.bulge) p(42, dxfN(q.bulge)); }
  }
  else if (t === 'CIRCLE') { p(0, 'CIRCLE'); hdr(); p(10, dxfN(e.cx)); p(20, dxfN(e.cy)); p(30, 0); p(40, dxfN(e.r)); }
  else if (t === 'ARC') { p(0, 'ARC'); hdr(); p(10, dxfN(e.cx)); p(20, dxfN(e.cy)); p(30, 0); p(40, dxfN(e.r)); p(50, dxfN(e.a0)); p(51, dxfN(e.a1)); }
  else if (t === 'INSERT') { p(0, 'INSERT'); hdr(); p(2, e.name); p(10, dxfN(e.x)); p(20, dxfN(e.y)); p(30, 0); p(41, e.sx || 1); p(42, e.sy || 1); p(43, 1); p(50, e.rot || 0); }
  else if (t === 'TEXT' || t === 'MTEXT') { p(0, 'TEXT'); hdr(); p(10, dxfN(e.x)); p(20, dxfN(e.y)); p(30, 0); p(40, dxfN(e.h || 220)); p(1, String(e.text || '').replace(/[\r\n]+/g, ' ')); p(50, e.rot || 0); p(7, 'STANDARD'); }
  else if (t === 'DIMENSION') { p(0, 'DIMENSION'); p(8, layer); p(10, dxfN(e.dx)); p(20, dxfN(e.dy)); p(30, 0); p(13, dxfN(e.x1)); p(23, dxfN(e.y1)); p(33, 0); p(14, dxfN(e.x2)); p(24, dxfN(e.y2)); p(34, 0); p(1, e.text || '<>'); p(50, e.rot || 0); p(70, 0); }
}

function designDxfText() {
  const d = designEnsure();
  const merged = DS.mergeDesignIntoParsed(doc.baseParsed, d, d.result);
  const L = []; const p = (c, v) => { L.push(String(c)); L.push(String(v)); };
  p(0, 'SECTION'); p(2, 'HEADER'); p(9, '$ACADVER'); p(1, 'AC1015'); p(9, '$DWGCODEPAGE'); p(3, 'ANSI_949'); p(9, '$INSUNITS'); p(70, 4); p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'TABLES');
  const ltypes = [['CONTINUOUS', 'Solid line', []], ['DASHED', 'Dashed __ __ __', [6.0, -3.0]], ['HIDDEN', 'Hidden _ _ _', [3.0, -1.5]], ['CENTER', 'Center ____ _ ____', [12.0, -2.5, 2.5, -2.5]], ['DASHDOT', 'Dash dot __ . __', [8.0, -2.0, 0.0, -2.0]], ['PHANTOM', 'Phantom ____ _ _ ____', [12.0, -2.0, 2.0, -2.0, 2.0, -2.0]]];
  p(0, 'TABLE'); p(2, 'LTYPE'); p(70, ltypes.length);
  for (const [name, desc, dash] of ltypes) { p(0, 'LTYPE'); p(2, name); p(70, 0); p(3, desc); p(72, 65); p(73, dash.length); p(40, dash.reduce((s, v) => s + Math.abs(v), 0)); for (const v of dash) p(49, v); }
  p(0, 'ENDTAB');
  const layered = [];
  for (const k in merged.layers) { const ly = merged.layers[k]; if (ly && ly.name && ly.name !== '0') layered.push(ly); }
  const slv4 = (d.sleeves && d.sleeves.items) || [];
  if (slv4.length && !layered.some(ly => ly.name === 'AC-SLEEVE')) layered.push({ name: 'AC-SLEEVE', color: 3, linetype: 'CONTINUOUS' });
  p(0, 'TABLE'); p(2, 'LAYER'); p(70, layered.length + 1);
  p(0, 'LAYER'); p(2, '0'); p(70, 0); p(62, 7); p(6, 'CONTINUOUS');
  for (const ly of layered) { p(0, 'LAYER'); p(2, ly.name); p(70, 0); p(62, Math.abs(ly.color || 7)); p(6, ly.linetype || 'CONTINUOUS'); }
  p(0, 'ENDTAB');
  p(0, 'TABLE'); p(2, 'STYLE'); p(70, 1); p(0, 'STYLE'); p(2, 'STANDARD'); p(70, 0); p(40, 0.0); p(41, 1.0); p(3, 'txt'); p(0, 'ENDTAB');
  p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'BLOCKS');
  for (const bn in merged.blocks) {
    const blk = merged.blocks[bn]; if (!blk || !blk.entities) continue;
    p(0, 'BLOCK'); p(8, '0'); p(2, bn); p(70, 0); p(10, dxfN((blk.base || {}).x || 0)); p(20, dxfN((blk.base || {}).y || 0)); p(30, 0); p(3, bn);
    for (const be of blk.entities) emitDxfEntity(p, be);
    p(0, 'ENDBLK'); p(8, '0');
  }
  p(0, 'ENDSEC');
  p(0, 'SECTION'); p(2, 'ENTITIES');
  for (const e of merged.entities) emitDxfEntity(p, e);
  for (const e of merged.dims || []) emitDxfEntity(p, e);
  /* v4.0 — AC-SLEEVE 레이어: 슬리브 심볼 + 라벨 */
  for (const s of slv4) {
    if (s.type === 'wall') {
      p(0, 'LWPOLYLINE'); p(8, 'AC-SLEEVE'); p(90, 4); p(70, 1);
      for (const [dx, dy] of [[-250, -250], [250, -250], [250, 250], [-250, 250]]) { p(10, dxfN(s.x + dx)); p(20, dxfN(s.y + dy)); }
    } else {
      p(0, 'CIRCLE'); p(8, 'AC-SLEEVE'); p(10, dxfN(s.x)); p(20, dxfN(s.y)); p(30, 0); p(40, dxfN(160));
      p(0, 'CIRCLE'); p(8, 'AC-SLEEVE'); p(10, dxfN(s.x)); p(20, dxfN(s.y)); p(30, 0); p(40, dxfN(90));
    }
    p(0, 'TEXT'); p(8, 'AC-SLEEVE'); p(10, dxfN(s.x + 260)); p(20, dxfN(s.y + 260)); p(30, 0); p(40, 200); p(1, `${s.no} ${s.spec} ${SLEEVE.sleeveUseMeta(s.use).label}`); p(50, 0); p(7, 'STANDARD');
  }
  p(0, 'ENDSEC'); p(0, 'EOF');
  return L.join('\n') + '\n';
}

function exportDesignDxf() {
  const d = designEnsure();
  if (!doc || !d.result || d.result.error) { toast('먼저 [⚙ 자동 배관 설계 실행]을 해주세요'); return; }
  const text = designDxfText();
  downloadBlob(new Blob([text], { type: 'application/dxf;charset=utf-8' }), designDxfFilename());
  toast('📐 설계 도면 .DXF를 내려받았습니다 (건축 도면 + AC-* 설계 레이어)', 3000);
}

function exportDesignPng() {
  const d = designEnsure();
  if (!doc || !d.result || d.result.error) { toast('먼저 [⚙ 자동 배관 설계 실행]을 해주세요'); return; }
  const meta = { siteName: state.site.name || '', date: state.site.date || '', drawing: doc.name || '' };
  let cv;
  try { cv = DS.renderDesignPng({ prims: doc.basePrims || doc.prims, design: d, result: d.result, meta }); }
  catch (e) { toast('PNG 생성 실패: ' + e.message); return; }
  const nm = (state.site.name || '자동설계').replace(/[\\/:*?"<>|]/g, '_').slice(0, 36);
  const fname = `에어산출_${nm}_설계도면_${state.site.date || new Date().toISOString().slice(0, 10)}.png`;
  cv.toBlob((blob) => { if (!blob) { toast('PNG 변환 실패'); return; } downloadBlob(blob, fname); toast('🖼️ 고해상도 설계 도면 PNG를 저장했습니다', 2600); }, 'image/png');
}

/* ═════════════════ v3.0 종합 설계 워크플로우 (5서브뷰) ═════════════════ */
function designMeta() {
  return { siteName: state.site.name || '', date: state.site.date || '', drawing: doc ? doc.name : '' };
}

function applyDesignSubviewUI(sub) {
  const d = designEnsure();
  const cur = DESIGN_SUBS.includes(sub) ? sub : 'plan';
  d.subview = cur;
  document.querySelectorAll('#pane-design .subpane').forEach(el => el.classList.toggle('active', el.id === 'sub-' + cur));
  document.querySelectorAll('#designSubSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === cur));
  /* v4.0 — 서브뷰별 도면 뷰어 슬롯 이동 + 오버레이 모드 */
  const card = $('viewerCard');
  if (card && curTab === 'design') {
    const slot = cur === 'vent' ? $('viewerSlotVent') : cur === 'sleeve' ? $('viewerSlotSleeve') : (cur === 'plan' ? $('viewerSlot3') : null);
    if (slot && card.parentElement !== slot) slot.appendChild(card);
  }
  if (viewer) viewer.overlayMode = cur === 'vent' ? 'vent' : cur === 'sleeve' ? 'sleeve' : 'ac';
  renderDesignSubview();
  if (curTab === 'design' && (cur === 'plan' || cur === 'vent' || cur === 'sleeve')) {
    requestAnimationFrame(() => { try { viewer.resize(); if (doc) syncViewerForTab(); else viewer.draw(); } catch (e) { /* */ } });
  }
}

function setDesignSubview(sub) {
  const d = designEnsure();
  if (!DESIGN_SUBS.includes(sub)) sub = 'plan';
  d.subview = sub;
  applyDesignSubviewUI(sub);
  if ((sub === 'plan' || sub === 'vent' || sub === 'sleeve') && curTab === 'design' && doc) {
    requestAnimationFrame(() => { try { viewer.resize(); syncViewerForTab(); } catch (e) { /* */ } });
  }
  $('main').scrollTop = 0;
}

function renderDesignSubview() {
  const d = designEnsure();
  if (d.subview === 'schematic') renderSchematic();
  else if (d.subview === 'wiring') renderWiring();
  else if (d.subview === 'check') renderChecks();
  else if (d.subview === 'load') { renderLoad(); renderSchedule(); }
  else if (d.subview === 'vent') renderVentUI();
  else if (d.subview === 'sleeve') renderSleeveUI();
  else if (d.subview === 'iso3d') renderIso3d();
  else if (d.subview === 'details') renderDetails();
}

/* ═════════════════ v4.0 — 환기(ERV) · 슬리브 · 3D 조감도 · 상세도 · 실행내역서 · XREF ═════════════════ */
function isoMeta() {
  return { siteName: state.site.name || '', date: state.site.date || '', company: state.tb.company || '다온소프트', drawing: doc ? doc.name : '' };
}
function detailMeta() {
  const tb = state.tb || {};
  return {
    company: tb.company || '다온소프트', siteName: state.site.name || '', designer: state.site.author || tb.designer || '-',
    author: state.site.author || '', scale: tb.scale || '1:30', prefix: tb.prefix || 'M', date: state.site.date || '',
    drawing: doc ? doc.name : ''
  };
}
function siteFileBase() {
  const nm = (state.site.name || '자동설계').replace(/[\\/:*?"<>|]/g, '_').slice(0, 36);
  return `에어산출_${nm}_${state.site.date || new Date().toISOString().slice(0, 10)}`;
}

/* ── ⑥ 환기 배치 클릭 ── */
function onVentClick(p) {
  const d = designEnsure(); const v = d.vent;
  if (v.tool === 'pan') return;
  const id = 'v' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
  if (v.tool === 'delete') {
    let best = null, bd = Infinity;
    for (const it of v.items) { const dist = Math.hypot(it.x - p.x, it.y - p.y); if (dist < bd) { bd = dist; best = it; } }
    const thr = 22 / (viewer.view.scale || 1);
    if (!best || bd > Math.max(600, thr)) { toast('그 자리에 환기 장비가 없습니다', 1200); return; }
    v.items = v.items.filter(i => i.id !== best.id);
    ventRecalc(); refresh(); renderIso3d(); toast('환기 장비를 삭제했습니다', 1200); return;
  }
  if (v.tool === 'erv') {
    const ex = v.items.find(i => i.kind === 'erv');
    if (ex) { ex.x = Math.round(p.x); ex.y = Math.round(p.y); }
    else v.items.unshift({ id, kind: 'erv', x: Math.round(p.x), y: Math.round(p.y), cmh: v.ervModel || (v.result && v.result.rec.cmh) || 350 });
    ventRecalc(); refresh(); renderIso3d(); toast('ERV(전열교환기) 위치를 배치했습니다', 1400); return;
  }
  if (['sa', 'ra', 'oa', 'ea'].includes(v.tool)) {
    v.items.push({ id, kind: v.tool, x: Math.round(p.x), y: Math.round(p.y) });
    ventRecalc(); refresh(); renderIso3d();
    toast({ sa: '급기(SA) 디퓨저 추가', ra: '환기(RA) 디퓨저 추가', oa: '외기(OA) 루버 추가', ea: '배기(EA) 루버 추가' }[v.tool], 1200);
  }
}

/* ── ⑦ 슬리브 클릭 ── */
function onSleeveClick(p) {
  const d = designEnsure(); const s = d.sleeves;
  if (s.tool === 'pan') return;
  if (s.tool === 'add') {
    const it = SLEEVE.addSleeve(s, { type: 'slab', use: 'ref', spec: '125A', x: p.x, y: p.y, src: '수동 추가' });
    s.selectedId = null; refresh(); toast(`${it.no} 슬리브를 추가했습니다`, 1200); return;
  }
  let best = null, bd = Infinity;
  for (const it of s.items) { const dist = Math.hypot(it.x - p.x, it.y - p.y); if (dist < bd) { bd = dist; best = it; } }
  const thr = 24 / (viewer.view.scale || 1);
  const near = !!best && bd <= Math.max(700, thr);
  if (s.tool === 'delete') {
    if (!near) { toast('그 자리에 슬리브가 없습니다', 1200); return; }
    s.items = s.items.filter(i => i.id !== best.id); s.selectedId = null; refresh(); toast(`${best.no} 슬리브 삭제`, 1200); return;
  }
  if (s.tool === 'move') {
    if (!s.selectedId) {
      if (!near) { toast('이동할 슬리브를 클릭하세요', 1400); return; }
      s.selectedId = best.id; renderSleeveUI(); viewer.draw(); toast(`${best.no} 선택 — 이동할 새 위치를 클릭하세요`, 1800); return;
    }
    const mv = s.items.find(i => i.id === s.selectedId); if (!mv) { s.selectedId = null; return; }
    if (near && best.id === mv.id) { toast(`${mv.no} 선택됨 — 다른 위치를 클릭해 이동하세요`, 1600); return; }
    mv.x = Math.round(p.x); mv.y = Math.round(p.y); s.selectedId = null; refresh(); toast('슬리브 위치를 이동했습니다', 1200);
  }
}

/* ── ⑥ 환기(ERV) UI ── */
function renderVentUI() {
  const d = designEnsure(); const v = d.vent;
  if (!$('ventSummary')) return;
  const r = ventRecalc();
  document.querySelectorAll('#ventToolSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.vtool === v.tool));
  const rec = r ? r.rec : (v.result && v.result.rec);
  const sel = $('ventErvModel');
  if (sel) {
    if (!sel.dataset.init) {
      sel.innerHTML = '<option value="">자동 추천</option>' + VENT.ERV_MODELS.map(m => `<option value="${m.cmh}">${m.cmh} CMH</option>`).join('');
      sel.dataset.init = '1';
    }
    if (document.activeElement !== sel) sel.value = v.ervModel ? String(v.ervModel) : '';
    const autoOpt = sel.querySelector('option[value=""]');
    if (autoOpt && rec) autoOpt.textContent = `자동 추천 (${rec.cmh} CMH × ${rec.count}대)`;
  }
  if ($('ventMergeSel') && document.activeElement !== $('ventMergeSel')) $('ventMergeSel').value = v.merged ? '1' : '0';
  const hint = $('ventHint');
  const counts = r ? r.counts : { erv: 0, sa: 0, ra: 0, oa: 0, ea: 0 };
  if (hint) {
    if (!doc) { hint.innerHTML = '도면 없음 — ① 도면·업로드 탭에서 「🏗️ 빈 오피스 건축도면 (설계용)」 샘플을 불러오세요.'; hint.className = 'design-hint'; }
    else {
      hint.innerHTML = `📍 <b>${esc(doc.name)}</b> · 배치: ERV <b>${counts.erv}</b>대 · SA <b>${counts.sa}</b> · RA <b>${counts.ra}</b> · OA <b>${counts.oa}</b> · EA <b>${counts.ea}</b> — 도면을 클릭해 환기 장비를 배치하거나 [🪄 환기 예시 배치]를 누르세요.`;
      hint.className = 'design-hint' + (v.tool !== 'pan' && v.tool !== 'delete' ? ' warn' : '');
    }
  }
  const sum = $('ventSummary');
  if (!r || !v.items.length) {
    $('ventResultSub').textContent = '아직 계산 전';
    sum.innerHTML = '<div class="empty">[🪄 환기 예시 배치] 또는 도면 클릭으로 ERV·디퓨저·루버를 배치하면 실별 필요 풍량과 4라인 직교 덕트가 자동 계산됩니다.</div>';
    $('ventRoomBody').innerHTML = ''; $('ventRouteBody').innerHTML = '';
  } else {
    $('ventResultSub').textContent = `총 ${r.totalCmh.toLocaleString('ko-KR')} CMH · ERV ${r.counts.erv}대 (${r.capacity} CMH · 용량비 ${r.ratio}%)`;
    const chips = [
      ['총 필요 환기풍량', `${r.totalCmh.toLocaleString('ko-KR')} CMH`, 'em'],
      ['추천 ERV', `${r.rec.cmh} CMH × ${r.rec.count}대`, 'am'],
      ['배치 ERV', `${r.counts.erv}대 · ${r.capacity} CMH`],
      ['급기 디퓨저 SA', `${r.counts.sa}개`],
      ['환기 디퓨저 RA', `${r.counts.ra}개`],
      ['외기/배기 루버', `OA ${r.counts.oa} · EA ${r.counts.ea}`],
      ['덕트 합계', `${(r.lengths.total / 1000).toFixed(1)} m`, 'em'],
      ['자재 산출', v.merged !== false ? '에어컨 산출과 합산' : '환기만 분리', v.merged !== false ? 'em' : 'am']
    ];
    sum.innerHTML = chips.map(([a, b, c]) => `<div class="dchip ${c || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
    const useOpts = (cur) => VENT.VENT_USES.map(u => `<option value="${u.id}" ${u.id === cur ? 'selected' : ''}>${esc(u.label)}</option>`).join('');
    $('ventRoomBody').innerHTML = (v.rooms || []).map((room, i) => {
      const c = r.rooms[i] || VENT.computeRoomVent(room);
      return `<tr data-vri="${i}">
        <td><input type="text" data-vrf="name" value="${esc(room.name || '')}" aria-label="실명" /></td>
        <td class="r"><input type="number" data-vrf="area" value="${room.area}" min="0" step="0.1" aria-label="면적" /></td>
        <td><select data-vrf="use" aria-label="용도">${useOpts(room.use)}</select></td>
        <td class="r"><input type="number" data-vrf="people" value="${room.people === '' || room.people === undefined || room.people === null ? '' : room.people}" placeholder="${c.people}" min="0" step="1" aria-label="인원" /></td>
        <td class="r vr-cmh"><b>${c.cmh.toFixed(1)}</b></td>
        <td class="r">${c.sa}개</td><td class="r">${c.ra}개</td>
      </tr>`;
    }).join('');
    const rowOf = (label, key, note) => {
      const R = r.routes[key];
      if (!R || !R.items.length) return `<tr><td>${label}</td><td>${note}</td><td class="r">—</td><td>—</td><td class="r">0.0</td></tr>`;
      const dia = (key === 'sa' || key === 'ra') ? `Φ${R.dia} 본관 / Φ${VENT.ductDia(r.totalCmh / Math.max(1, R.items.length))} 가지` : `Φ${R.dia}`;
      return `<tr><td>${label}</td><td>${note} (${R.items.length}개소)</td><td class="r">${r.totalCmh.toLocaleString('ko-KR')} CMH</td><td>${dia}</td><td class="r">${(R.totalLen / 1000).toFixed(1)}</td></tr>`;
    };
    $('ventRouteBody').innerHTML =
      rowOf('SA 급기', 'sa', 'ERV → 급기 디퓨저') + rowOf('RA 환기', 'ra', '환기 디퓨저 → ERV') +
      rowOf('OA 외기', 'oa', '외기 루버 → ERV') + rowOf('EA 배기', 'ea', 'ERV → 배기 루버');
  }
  const list = $('ventList');
  if (list) {
    $('ventListSub').textContent = `총 ${v.items.length}개소`;
    if (!v.items.length) list.innerHTML = '<div class="empty">배치된 환기 장비가 없습니다. [🪄 환기 예시 배치] 또는 도면 클릭으로 배치하세요.</div>';
    else list.innerHTML = v.items.map(it => {
      const tag = it.kind === 'erv' ? 'ERV' : it.kind.toUpperCase();
      let name = '';
      if (it.kind === 'erv') name = `전열교환기 ERV <select data-verv="${esc(it.id)}">${VENT.ERV_MODELS.map(m => `<option value="${m.cmh}" ${Number(it.cmh) === m.cmh ? 'selected' : ''}>${m.cmh} CMH</option>`).join('')}</select>`;
      else if (it.kind === 'sa') name = `급기 디퓨저 (SA)${it.room ? ' · ' + esc(it.room) : ''}`;
      else if (it.kind === 'ra') name = `환기 디퓨저 (RA)${it.room ? ' · ' + esc(it.room) : ''}`;
      else if (it.kind === 'oa') name = '외기 루버 (OA · 웨더후드)';
      else name = '배기 루버 (EA · 웨더후드)';
      return `<div class="design-item" data-vid="${esc(it.id)}"><span class="di-tag ${it.kind === 'erv' ? '' : 'odu'}">${tag}</span><span class="di-name">${name}</span><span class="di-pos">X ${Math.round(it.x).toLocaleString('ko-KR')} · Y ${Math.round(it.y).toLocaleString('ko-KR')}</span><button class="di-del" data-vdel="${esc(it.id)}" title="삭제">✕</button></div>`;
    }).join('');
  }
  if (viewer && curTab === 'design' && d.subview === 'vent') viewer.draw();
}

/* ── ⑦ 슬리브 UI ── */
function renderSleeveUI() {
  const d = designEnsure(); const s = d.sleeves;
  if (!$('sleeveBody')) return;
  const st = SLEEVE.sleeveStats(s);
  document.querySelectorAll('#sleeveToolSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.stool === s.tool));
  const datum = SLEEVE.datumOf(doc ? (doc.basePrims || doc.prims) : [], d);
  const hint = $('sleeveHint');
  if (hint) {
    if (!doc) hint.innerHTML = '도면 없음 — ① 도면·업로드 탭에서 「🏗️ 빈 오피스 건축도면 (설계용)」 샘플을 불러오세요.';
    else hint.innerHTML = `📍 <b>${esc(doc.name)}</b> · 슬리브 <b>${st.total}</b>개소 (슬래브 ${st.slab} · 벽체 ${st.wall}) — [🪄 슬리브 자동 추출]은 ① 평면 배치(ODU 입상 PS)와 ⑥ 환기 배치(OA/EA 루버)에서 위치를 가져옵니다.`;
  }
  $('sleeveSummary').innerHTML = [
    ['슬리브 합계', `${st.total}개소`, 'em'], ['슬래브 관통', `${st.slab}개소`], ['벽체 관통', `${st.wall}개소`],
    ['냉매/드레인', `${st.ref}개소`], ['환기 OA', `${st.oa}개소`], ['환기 EA', `${st.ea}개소`],
    ['코어타공(자동)', `${st.coreHoles}개소`, 'am'], ['방화실링(자동)', `${st.fireSeals}개소`, 'am']
  ].map(([a, b, c]) => `<div class="dchip ${c || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  $('sleeveSub').textContent = `기준선 (${datum.x0.toFixed(0)}, ${datum.y0.toFixed(0)}) 대비 X/Y (m) · 표에서 직접 수정 가능`;
  const body = $('sleeveBody');
  if (!s.items.length) body.innerHTML = '<tr><td colspan="7" class="empty">슬리브가 없습니다 — [🪄 슬리브 자동 추출]을 누르거나 [＋ 슬리브 추가] 후 도면을 클릭하세요.</td></tr>';
  else {
    const typeOpts = (cur) => SLEEVE.SLEEVE_TYPES.map(t => `<option value="${t.id}" ${t.id === cur ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
    const useOpts = (cur) => SLEEVE.SLEEVE_USES.map(u => `<option value="${u.id}" ${u.id === cur ? 'selected' : ''}>${esc(u.label)}</option>`).join('');
    const specOpts = (cur) => SLEEVE.SLEEVE_SPECS.map(sp => `<option value="${sp}" ${sp === cur ? 'selected' : ''}>${sp}</option>`).join('');
    body.innerHTML = s.items.map(it => {
      const xm = (it.x - datum.x0) / 1000, ym = (it.y - datum.y0) / 1000;
      const col = SLEEVE.sleeveUseMeta(it.use).color;
      return `<tr data-si="${esc(it.id)}" class="${s.selectedId === it.id ? 'sel' : ''}">
        <td><b style="color:${col}">${esc(it.no)}</b></td>
        <td><select data-sf="type">${typeOpts(it.type)}</select></td>
        <td><select data-sf="use">${useOpts(it.use)}</select></td>
        <td><select data-sf="spec">${specOpts(it.spec)}</select></td>
        <td class="r"><input type="number" data-sf="xm" value="${xm.toFixed(2)}" step="0.01" aria-label="X 좌표(m)" /></td>
        <td class="r"><input type="number" data-sf="ym" value="${ym.toFixed(2)}" step="0.01" aria-label="Y 좌표(m)" /></td>
        <td><button class="di-del" data-sdel="${esc(it.id)}" title="삭제">✕</button></td>
      </tr>`;
    }).join('');
  }
  const sec = $('sleeveSections');
  if (sec && sec.dataset.built !== '1') { sec.innerHTML = SLEEVE.buildSleeveSectionsSvg(); sec.dataset.built = '1'; }
  if (viewer && curTab === 'design' && d.subview === 'sleeve') viewer.draw();
}

/* ── ⑧ 3D 조감도 UI ── */
function renderIso3d() {
  const d = designEnsure(); const wrap = $('isoWrap'); if (!wrap) return;
  const opt = d.iso3d;
  const yawEl = $('isoYaw'), zoomEl = $('isoZoom');
  if (yawEl && document.activeElement !== yawEl) yawEl.value = opt.yaw;
  if (zoomEl && document.activeElement !== zoomEl) zoomEl.value = opt.zoom;
  if ($('isoAcOn')) $('isoAcOn').checked = opt.showAc !== false;
  if ($('isoVentOn')) $('isoVentOn').checked = opt.showVent !== false;
  document.querySelectorAll('#isoThemeSeg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.theme === (opt.theme || 'white')));
  const prims = doc ? (doc.basePrims || doc.prims) : [];
  try { wrap.innerHTML = ISO.buildIsoSvg({ prims, design: d, opt, meta: isoMeta() }); }
  catch (e) { wrap.innerHTML = `<div class="empty">3D 조감도 생성 실패: ${esc(e.message)}</div>`; }
}

/* ── ⑨ 상세도 UI ── */
function renderDetails() {
  const wrap = $('detailsWrap'); if (!wrap) return;
  const meta = detailMeta();
  const setV = (id, val) => { const el = $(id); if (el && document.activeElement !== el) el.value = val; };
  setV('tbCompany', state.tb.company || '다온소프트'); setV('tbDesigner', state.tb.designer || ''); setV('tbScale', state.tb.scale || '1:30'); setV('tbPrefix', state.tb.prefix || 'M');
  wrap.innerHTML = DET.DETAIL_KINDS.map((k, i) => {
    const dm = DET.detailMetaOf(k); const no = `${meta.prefix}-0${i + 1}`;
    return `<div class="detail-card"><div class="detail-cap"><b>${esc(no)}</b> ${esc(dm.name)}</div>${DET.buildDetailSheetSvg(k, meta)}</div>`;
  }).join('');
}

/* ── 내부 실행내역서 UI ── */
function renderExecUI() {
  const card = $('execCard'); if (!card) return;
  const ex = EX.computeExec(tk, state);
  const setN = (id, v) => { const el = $(id); if (el && document.activeElement !== el) el.value = v; };
  setN('execMatRate', state.exec.rates.material); setN('execLaborRate', state.exec.rates.labor); setN('execExpenseRate', state.exec.rates.expense);
  const sum = $('execSummary');
  if (sum) sum.innerHTML =
    `<div class="exec-kpi quote"><span>제안 견적가 <small>VAT 별도</small></span><b>${TK.fmtWon(ex.quoteSubtotal)}</b></div>` +
    `<div class="exec-kpi cost"><span>실행 원가 합계</span><b>${TK.fmtWon(ex.execTotal)}</b></div>` +
    `<div class="exec-kpi profit ${ex.netProfit < 0 ? 'neg' : ''}"><span>예상 순이익</span><b>${TK.fmtWon(ex.netProfit)}</b></div>` +
    `<div class="exec-kpi margin ${ex.marginPct < 0 ? 'neg' : ''}"><span>마진율</span><b>${ex.marginPct.toFixed(1)}%</b></div>`;
  const body = $('execBody'); if (!body) return;
  if (!tk || !ex.rows.length) { body.innerHTML = '<tr><td colspan="10" class="empty">도면을 불러와 자재 산출이 있으면 항목별 견적 vs 실행 비교가 표시됩니다.</td></tr>'; return; }
  body.innerHTML = ex.rows.map(r => {
    const ov = (state.exec.overrides && state.exec.overrides[r.id]) || {};
    return `<tr data-xrow="${esc(r.id)}">
      <td class="xt-grp">${esc(r.group)}</td><td>${esc(r.name)}${r.isActual ? ' <em class="xt-tag">실비 100%</em>' : ''}</td><td>${esc(r.spec)}</td>
      <td class="r">${TK.fmtNum(r.qty, r.unit === 'm' ? 1 : 0)} ${esc(r.unit)}</td>
      <td class="r">${TK.fmtNum(Math.round(r.quoteMat + r.quoteLabor))}</td>
      <td class="r xt-in"><input type="number" data-xid="${esc(r.id)}" data-xf="mat" value="${r.hasMat ? ov.mat : ''}" placeholder="${Math.round(r.autoMatUnit)}" min="0" step="100" aria-label="실행 자재단가" /><span class="xt-sep">/</span><input type="number" data-xid="${esc(r.id)}" data-xf="labor" value="${r.hasLabor ? ov.labor : ''}" placeholder="${Math.round(r.autoLaborUnit)}" min="0" step="100" aria-label="실행 노무단가" /></td>
      <td class="r">${TK.fmtNum(r.quoteAmt)}</td><td class="r">${TK.fmtNum(r.execAmt)}</td>
      <td class="r">${TK.fmtNum(r.margin)}</td><td class="r ${r.marginPct < 0 ? 'xt-neg' : ''}">${r.marginPct.toFixed(1)}%</td></tr>`;
  }).join('');
}

/* ── 내보내기 (환기 · 슬리브 · 3D · 상세도 · 내부 실행내역서) ── */
function exportVentPng() {
  const d = designEnsure();
  if (!doc || !d.vent.items.length) { toast('먼저 [🪄 환기 예시 배치]로 환기 장비를 배치해 주세요'); return; }
  ventRecalc();
  try {
    const cv = VENT.renderVentPng({ prims: doc.basePrims || doc.prims, design: d, meta: isoMeta() });
    cv.toBlob(blob => { if (!blob) { toast('PNG 변환 실패'); return; } downloadBlob(blob, `${siteFileBase()}_환기평면.png`); toast('🖼️ 환기 평면 PNG (2400×1400)를 저장했습니다', 2400); }, 'image/png');
  } catch (e) { toast('환기 PNG 생성 실패: ' + e.message); }
}
async function exportSleevePng() {
  const d = designEnsure();
  if (!doc) { toast('먼저 도면을 불러와 주세요'); return; }
  try {
    toast('🕳 슬리브 도면 PNG 생성 중…', 1200);
    const cv = await SLEEVE.renderSleevePng({ prims: doc.basePrims || doc.prims, design: d, meta: isoMeta() });
    const blob = await new Promise(res => cv.toBlob(b => res(b), 'image/png'));
    if (!blob) { toast('PNG 변환 실패'); return; }
    downloadBlob(blob, `${siteFileBase()}_슬리브도면.png`);
    toast('🖼️ 슬리브 도면 PNG (2400×1500)를 저장했습니다', 2400);
  } catch (e) { toast('슬리브 PNG 생성 실패: ' + e.message); }
}
async function exportIsoPng() {
  const d = designEnsure();
  try {
    toast('🧊 3D 조감도 PNG 생성 중…', 1200);
    const cv = await ISO.renderIsoPng({ prims: doc ? (doc.basePrims || doc.prims) : [], design: d, opt: { ...d.iso3d }, meta: isoMeta() });
    const blob = await new Promise(res => cv.toBlob(b => res(b), 'image/png'));
    if (!blob) { toast('PNG 변환 실패'); return; }
    downloadBlob(blob, `${siteFileBase()}_3D조감도.png`);
    toast('🖼️ 3D 조감도 PNG (2400×1500)를 저장했습니다', 2400);
  } catch (e) { toast('3D 조감도 PNG 생성 실패: ' + e.message); }
}
async function exportDetailsPng() {
  try {
    toast('📘 상세도 시트 PNG 생성 중…', 1200);
    const cv = await DET.renderDetailsPng(detailMeta());
    const blob = await new Promise(res => cv.toBlob(b => res(b), 'image/png'));
    if (!blob) { toast('PNG 변환 실패'); return; }
    downloadBlob(blob, `${siteFileBase()}_표준상세도.png`);
    toast('🖼️ 표준 설치 상세도 시트 PNG (2400×1600)를 저장했습니다', 2400);
  } catch (e) { toast('상세도 PNG 생성 실패: ' + e.message); }
}
function exportExecXlsx() {
  if (!tk) { toast('도면을 불러온 뒤에 내려받을 수 있습니다'); return; }
  const ex = EX.computeExec(tk, state);
  const { s1, s2 } = EX.buildExecWorkbookData(tk, { ...state, _docName: doc ? doc.name : '' }, ex);
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(s1); ws1['!cols'] = [{ wch: 34 }, { wch: 18 }, { wch: 46 }];
  const ws2 = XLSX.utils.aoa_to_sheet(s2); ws2['!cols'] = [{ wch: 16 }, { wch: 26 }, { wch: 24 }, { wch: 6 }, { wch: 9 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 9 }, { wch: 34 }];
  XLSX.utils.book_append_sheet(wb, ws1, '수익요약');
  XLSX.utils.book_append_sheet(wb, ws2, '항목별견적vs실행');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${siteFileBase()}_내부_실행내역서.xlsx`);
  toast('📊 내부용 실행내역서 .xlsx (수익요약 · 항목별견적vs실행)를 내려받았습니다', 2600);
}
function doExecPrint() {
  if (!tk) { toast('도면을 불러온 뒤에 인쇄할 수 있습니다'); return; }
  const ex = EX.computeExec(tk, state);
  $('printSheet').innerHTML = EX.buildExecPrintHtml(tk, { ...state, _docName: doc ? doc.name : '' }, ex);
  setTimeout(() => window.print(), 60);
}

/* ── 폴더/다중 파일 · XREF 감지 ── */
const XREF_MSG = '브라우저 변환기 한계로 DWG 간 자동 결합(Bind)은 지원하지 않으니, CAD에서 BIND(결합)된 파일로 저장해 올리시거나 대표 도면을 선택해 주세요.';
function scanXrefBlocks(text) {
  const out = [];
  if (!text) return out;
  try {
    const blocks = text.split(/\r?\n\s*0\s*\r?\n\s*BLOCK\s*\r?\n/).slice(1);
    for (const b of blocks) {
      const head = b.split(/\r?\n\s*0\s*\r?\n\s*ENDBLK/)[0].slice(0, 1500);
      const lines = head.split(/\r?\n/).map(x => x.trim());
      let name = '', path = '', flags = 0;
      for (let i = 0; i < lines.length - 1; i++) {
        if (lines[i] === '2' && !name) name = lines[i + 1];
        else if (lines[i] === '1' && !path) path = lines[i + 1];
        else if (lines[i] === '70' && !flags) flags = parseInt(lines[i + 1], 10) || 0;
      }
      if ((flags & 4) || /^ACAD_(XREF|OVERLAY)/i.test(name) || (path && /\.(dwg|dxf)$/i.test(path))) out.push({ name: name || '(이름 없음)', path: path || '' });
    }
  } catch (e) { /* */ }
  if (!out.length && /ACAD_XREF|ACAD_OVERLAY/i.test(text)) out.push({ name: 'ACAD_XREF', path: '' });
  return out;
}
function countDxfEntities(text) {
  return (text.match(/\r?\n\s*(?:LINE|LWPOLYLINE|POLYLINE|CIRCLE|ARC|TEXT|MTEXT|INSERT|DIMENSION)\s*\r?\n/g) || []).length;
}
function showXrefBanner(html) {
  const el = $('xrefBanner'); if (!el) return;
  if (!html) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false; el.innerHTML = html;
}
async function handleFileList(fileArr, origin = {}) {
  const all = [...(fileArr || [])];
  if (!all.length) return;
  const cad = all.filter(f => /\.(dxf|dwg)$/i.test(f.name || ''));
  const ignored = all.length - cad.length;
  if (!cad.length) { setStatus('err', '❌ 선택한 폴더에 .DXF / .DWG 파일이 없습니다.', ''); toast('.DXF / .DWG 파일이 없습니다'); return; }
  if (cad.length === 1 && !origin.dir) { handleFile(cad[0]); return; }
  toast(`📁 CAD 파일 ${cad.length}개 감지 — 외부참조(XREF)·메인 후보 분석 중…`, 2000);
  const recs = [];
  for (const f of cad.slice(0, 40)) {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    const rec = { file: f, name: f.name, path: f.webkitRelativePath || f.name, kind: ext, size: f.size, entities: 0, xrefName: /(^|[_\-\s.])(xref|ref|xr|외부참조|참조)([_\-\s.]|$)/i.test(f.name.replace(/\.[^.]+$/, '')), xrefBlocks: [], text: null, err: '' };
    if (ext === 'dxf') {
      try { const buf = await f.arrayBuffer(); const text = decodeDxfBuffer(buf); rec.text = text; rec.entities = countDxfEntities(text); rec.xrefBlocks = scanXrefBlocks(text); }
      catch (e) { rec.err = e.message; }
    }
    recs.push(rec);
  }
  const baseNames = recs.map(r => r.name.replace(/\.[^.]+$/, ''));
  for (const r of recs) {
    if (!r.text) continue;
    const U = r.text.toUpperCase();
    for (const n of baseNames) {
      if (n.length >= 3 && U.includes(n.toUpperCase()) && !r.name.toUpperCase().startsWith(n.toUpperCase())) {
        if (!r.xrefBlocks.some(b => b.name === n)) r.xrefBlocks.push({ name: n, path: n });
      }
    }
  }
  recs.forEach(r => { r.xref = !!(r.xrefName || r.xrefBlocks.length); });
  const scored = recs.map(r => ({ r, score: (r.kind === 'dxf' ? Math.max(1, r.entities) : 100) * (r.xref ? 0.3 : 1) })).sort((a, b) => b.score - a.score);
  if (scored[0]) scored[0].r.main = true;
  multiFiles = recs; lastMultiMeta = { ignored, origin };
  const main = recs.find(r => r.main);
  if (main && main.kind === 'dxf' && main.text) {
    try { loadDxfText(main.text, { name: main.path || main.name, kind: 'dxf', byteLength: main.size }); } catch (e) { setStatus('err', `❌ ${main.name} 해석 실패: ${e.message}`, ''); }
  }
  renderMultiList();
  toast(`📁 ${recs.length}개 파일 분석 완료${main ? ' — 메인 후보: ' + main.name : ''}`, 2600);
}
function renderMultiList() {
  const box = $('multiFileBox'); if (!box) return;
  if (!multiFiles.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  const anyX = multiFiles.some(r => r.xref);
  let h = `<div class="multi-head"><b>📁 CAD 파일 ${multiFiles.length}개</b>${lastMultiMeta.ignored ? `<span class="muted"> · CAD 외 파일 ${lastMultiMeta.ignored}개 건너뜀</span>` : ''}<span class="multi-tip">메인 후보를 자동 추천합니다. 다른 파일을 누르면 그 도면으로 불러옵니다.</span></div>`;
  if (anyX) h += `<div class="xref-banner"><b>⚠ 외부참조(XREF) 감지</b> — ${esc(XREF_MSG)}</div>`;
  h += multiFiles.map((r, i) => {
    const refs = r.xrefBlocks && r.xrefBlocks.length ? r.xrefBlocks.map(b => esc(b.name + (b.path && b.path !== b.name ? ` (${b.path})` : ''))).join(', ') : '';
    return `<div class="multi-item ${r.main ? 'main' : ''}">
      <div class="mi-info"><b class="mi-name">${r.main ? '⭐ ' : ''}${esc(r.path || r.name)}</b>
        <span class="mi-meta">${r.kind.toUpperCase()} · ${(r.size / 1024).toFixed(1)} KB${r.kind === 'dxf' ? ` · 엔티티 ${r.entities}개` : ''}${r.err ? ' · 해석 오류' : ''}</span>
        ${r.main ? '<span class="mi-badge main">메인 후보 추천</span>' : ''}${r.xref ? '<span class="mi-badge xref">XREF 의심</span>' : ''}
        ${refs ? `<span class="mi-ref">외부참조: ${refs}</span>` : ''}</div>
      <button class="btn ghost sm" data-mload="${i}">이 도면 불러오기</button>
    </div>`;
  }).join('');
  box.innerHTML = h;
  if (anyX) showXrefBanner(`⚠ <b>외부참조(XREF) 감지</b> — ${esc(XREF_MSG)}`);
  else showXrefBanner('');
}

/* ── ② 배관 계통도 ── */
function renderSchematic() {
  const d = designEnsure(); const r = d.result;
  const wrap = $('schematicWrap'); if (!wrap) return;
  const sum = $('schematicSummary'); const detail = $('schematicDetail');
  const res = SCH.buildPipingSchematic(d, r, designMeta());
  schemInfo = res.info || {};
  wrap.innerHTML = res.svg;
  if (!r || r.error) {
    sum.innerHTML = '';
    detail.innerHTML = '<div class="empty">① 평면 배치에서 장비를 배치하고 [⚙ 자동 배관 설계 실행]을 누르면 계통도가 자동 생성됩니다.</div>';
    return;
  }
  const l = r.lengths;
  const chips = [
    ['실내기', `${r.indoor.length}대`, 'em'], ['총 냉방용량', `${TK.fmtNum(r.totalKw, 1)} kW`],
    ['추천 실외기', `${r.odu.hp}HP · ${r.odu.kw}kW`, 'am'], ['접속률', `${r.ratio.toFixed(1)}% (${r.ratioStatus})`],
    ['주배관', `${(l.refMain / 1000).toFixed(1)} m`], ['가지배관', `${(l.refBranch / 1000).toFixed(1)} m`],
    ['Y관', `${r.yCount}개`], ['구간 라벨', `${r.labels.length}개`]
  ];
  sum.innerHTML = chips.map(([a, b, cls]) => `<div class="dchip ${cls || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  const sel = d.schemSel && schemInfo[d.schemSel] ? d.schemSel : null;
  showSchemDetail(sel, false);
}

function highlightSchemNode(eq) {
  const wrap = $('schematicWrap'); if (!wrap) return;
  wrap.querySelectorAll('.sc-hi').forEach(el => el.classList.remove('sc-hi'));
  if (!eq) return;
  wrap.querySelectorAll(`[data-eq="${eq}"]`).forEach(el => el.classList.add('sc-hi'));
}

function showSchemDetail(eq, persist) {
  const d = designEnsure();
  const box = $('schematicDetail'); if (!box) return;
  if (persist !== false) d.schemSel = eq || null;
  if (!eq || !schemInfo[eq]) {
    box.innerHTML = '<div class="empty">장비를 클릭하거나 마우스를 올리면 상세(용량·거리·관경)가 표시됩니다.</div>';
    highlightSchemNode(null);
    return;
  }
  const info = schemInfo[eq];
  box.innerHTML = `<div class="sd-title">${esc(info.title)}</div><div class="sd-grid">` +
    info.rows.map(([k, v]) => `<div class="sd-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('') + `</div>`;
  highlightSchemNode(eq);
}

async function exportSchematicPng() {
  const d = designEnsure();
  if (!d.result || d.result.error) { toast('먼저 ① 평면 배치에서 [⚙ 자동 배관 설계 실행]을 해주세요'); return; }
  try {
    const svg = SCH.buildPipingExportSVG(d, d.result, designMeta());
    const blob = await SCH.svgToPngBlob(svg, 2400, 1400);
    if (!blob) { toast('PNG 변환 실패'); return; }
    const nm = (state.site.name || '자동설계').replace(/[\\/:*?"<>|]/g, '_').slice(0, 36);
    downloadBlob(blob, `에어산출_${nm}_배관계통도_${state.site.date || new Date().toISOString().slice(0, 10)}.png`);
    toast('🖼️ 배관 계통도 PNG (2400×1400)를 저장했습니다', 2600);
  } catch (e) { toast('계통도 PNG 생성 실패: ' + e.message); }
}

/* ── ③ 배선·제어 계통도 ── */
function renderWiring() {
  const d = designEnsure(); const r = d.result;
  const wrap = $('wiringWrap'); if (!wrap) return;
  const sum = $('wiringSummary'); const wb = $('wireBody');
  const res = SCH.buildWiringSchematic(d, r, designMeta());
  wrap.innerHTML = res.svg;
  const sp = res.specs;
  if (!sp) {
    sum.innerHTML = '';
    if (wb) wb.innerHTML = '<tr><td colspan="5" class="empty">자동 배관 설계를 실행하면 전선·차단기 참고 규격이 표시됩니다.</td></tr>';
    return;
  }
  sum.innerHTML = [
    ['ODU 전원', `3Ø 380V · ${sp.breaker}AT/ELB`, 'am'], ['ODU 전선', `${sp.oduWire} (참고)`],
    ['추정 입력전력', `${sp.inputKw} kW · ${sp.currentA} A`], ['실내기 전원', `1Ø 220V · ${sp.iduBreaker}AT × ${sp.groups}회로`],
    ['실내기 전선', sp.iduWire], ['통신/제어선', sp.commWire], ['중앙제어기', sp.central ? '1식 권장' : '4대 미만 (미권장)', sp.central ? 'em' : '']
  ].map(([a, b, cls]) => `<div class="dchip ${cls || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
  const rows = [
    ['실외기 ODU', `3Ø 380V · ${sp.hp}HP (${TK.fmtNum(sp.totalKw, 1)}kW)`, `${sp.oduWire} (HP별 참고)`, `ELB ${sp.breaker}AT / 30mA`, `추정 입력전력 약 ${sp.inputKw}kW · 정격 약 ${sp.currentA}A (COP 3.2 참고)`],
    ['실내기 IDU', `1Ø 220V · ${sp.n}대`, sp.iduWire, `${sp.iduBreaker}AT × ${sp.groups}회로`, `실내기 ${sp.iduPerGroup}대/회로 그룹 분기 (참고)`],
    ['통신/제어선', 'ODU ↔ IDU 전체 데이지체인', sp.commWire, '—', '차폐통신선 · 실내기 4대 이상 중앙제어기 권장'],
    ['유선 리모컨', `실내기별 1개 · ${sp.n}개`, sp.remoteWire, '—', '개별 유선리모컨 (참고)'],
    ['중앙제어기', sp.central ? '1식 (실내기 4대 이상)' : '권장 안 함 (4대 미만)', '—', '—', '통합제어 · 스케줄 운전']
  ];
  if (wb) wb.innerHTML = rows.map(rw => `<tr><td class="wt-grp">${esc(rw[0])}</td><td>${esc(rw[1])}</td><td>${esc(rw[2])}</td><td>${esc(rw[3])}</td><td class="wt-note">${esc(rw[4])}</td></tr>`).join('');
}

async function exportWiringPng() {
  const d = designEnsure();
  if (!d.result || d.result.error) { toast('먼저 ① 평면 배치에서 [⚙ 자동 배관 설계 실행]을 해주세요'); return; }
  try {
    const svg = SCH.buildWiringExportSVG(d, d.result, designMeta());
    const blob = await SCH.svgToPngBlob(svg, 2400, 1400);
    if (!blob) { toast('PNG 변환 실패'); return; }
    const nm = (state.site.name || '자동설계').replace(/[\\/:*?"<>|]/g, '_').slice(0, 36);
    downloadBlob(blob, `에어산출_${nm}_배선계통도_${state.site.date || new Date().toISOString().slice(0, 10)}.png`);
    toast('🖼️ 배선·제어 계통도 PNG (2400×1400)를 저장했습니다', 2600);
  } catch (e) { toast('배선도 PNG 생성 실패: ' + e.message); }
}

/* ── ④ 규정 체크 (System Check) ── */
function syncRuleInputs(R) {
  for (const id in RULE_INPUTS) {
    const el = $(id); if (!el || document.activeElement === el) continue;
    el.value = R[RULE_INPUTS[id]];
  }
  const chk = $('ruleMaxIdusAuto'); if (chk) chk.checked = R.maxIdusAuto !== false;
  const mi = $('ruleMaxIdus'); if (mi) mi.disabled = R.maxIdusAuto !== false;
}

function renderChecks() {
  const d = designEnsure();
  const res = V3.computeSystemChecks(d, d.result);
  const overall = $('checkOverall'); const grid = $('checkCards');
  if (overall) {
    if (!res.total) {
      overall.innerHTML = `<div class="co-box idle"><b>설계 전</b><span>① 평면 배치에서 장비를 배치하고 [⚙ 자동 배관 설계 실행]을 누르면 8개 항목을 자동 판정합니다.</span></div>`;
    } else {
      const ico = res.overallClass === 'pass' ? '✅' : res.overallClass === 'warn' ? '⚠️' : '❌';
      overall.innerHTML = `<div class="co-box ${res.overallClass}"><b class="co-badge">${ico} ${esc(res.overall)}</b><span>합격 ${res.pass} · 주의 ${res.warn} · 초과 ${res.bad} / 전체 ${res.total}항목</span></div>` +
        `<div class="co-bar"><i class="p" style="width:${(res.pass / res.total * 100).toFixed(1)}%"></i><i class="w" style="width:${(res.warn / res.total * 100).toFixed(1)}%"></i><i class="b" style="width:${(res.bad / res.total * 100).toFixed(1)}%"></i></div>`;
    }
  }
  if (grid) {
    if (!res.total) grid.innerHTML = '';
    else grid.innerHTML = res.list.map(c => {
      const b = V3.checkBadge(c.status);
      const val = c.unit === '대' ? String(c.value) : c.value.toFixed(1);
      const pct = Math.max(0, Math.min(100, c.pct || 0));
      const lim = c.limitKeys.map(l => `<label class="cc-limit"><span>${esc(l.label)}</span><input type="number" data-rule="${l.key}" value="${l.value}" step="${l.step || 1}" min="0" ${l.disabled ? 'disabled' : ''} /><small>${esc(c.unit)}</small></label>`).join('');
      return `<div class="check-card ${c.status}" data-check="${c.id}">
        <div class="cc-head"><span class="cc-ico">${c.icon}</span><span class="cc-title">${esc(c.label)}</span><span class="cc-badge ${b.cls}">${b.icon} ${b.text}</span></div>
        <div class="cc-val"><b>${val}</b><span>${esc(c.unit)}</span><em>기준 ${esc(c.limitText)}</em></div>
        <div class="cc-bar"><i class="${c.status}" style="width:${pct.toFixed(1)}%"></i><u style="left:90%"></u></div>
        ${c.farId ? `<div class="cc-far">가장 먼 실내기 · <b>${esc(c.farId)}</b></div>` : ''}
        <div class="cc-formula">${esc(c.formula)}</div>
        <div class="cc-guide">${esc(c.guide)}</div>
        <div class="cc-limits">${lim}</div>
      </div>`;
    }).join('');
  }
  syncRuleInputs(res.rules || V3.defaultRules());
}

function setRule(key, value) {
  const d = designEnsure();
  d.rules[key] = value;
  renderChecks();
}

/* ── ⑤ 부하·장비 (Sales Mode) ── */
function addRoom(partial) {
  const d = designEnsure();
  d.roomSeq = (d.roomSeq || 0) + 1;
  const r = Object.assign({ id: 'r' + d.roomSeq + '_' + Date.now().toString(36), name: `실 ${d.rooms.length + 1}`, area: 20, unit: 'm2', use: 'office', height: 2.7, wm2: 150 }, partial || {});
  d.rooms.push(r);
  renderLoad();
  return r;
}

function renderLoad() {
  const d = designEnsure();
  const body = $('loadBody'); if (!body) return;
  if (!d.rooms.length) {
    body.innerHTML = '<tr><td colspan="11" class="empty">실이 없습니다 — [＋ 실 추가] 또는 [🪄 예시 실 4개 넣기]로 시작하세요.</td></tr>';
    renderLoadSummary();
    return;
  }
  const useOpts = (cur) => V3.LOAD_USES.map(u => `<option value="${u.id}" ${u.id === cur ? 'selected' : ''}>${esc(u.label)}${u.id === 'custom' ? '' : ` (${u.wm2}W/㎡)`}</option>`).join('');
  const typeOpts = (cur) => DS.INDOOR_TYPE_LIST.map(t => `<option value="${t.id}" ${t.id === cur ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
  const useOf = (r) => V3.LOAD_USES.find(u => u.id === r.use) || V3.LOAD_USES[0];
  body.innerHTML = d.rooms.map((r, i) => {
    const row = V3.computeRoomLoad(r);
    return `<tr data-ri="${i}">
      <td><input type="text" data-rf="name" value="${esc(r.name || '')}" aria-label="실명" /></td>
      <td class="r"><input type="number" data-rf="area" value="${r.area}" min="0" step="1" inputmode="decimal" aria-label="면적" /></td>
      <td><select data-rf="unit" aria-label="면적 단위"><option value="m2" ${r.unit !== 'pyeong' ? 'selected' : ''}>㎡</option><option value="pyeong" ${r.unit === 'pyeong' ? 'selected' : ''}>평</option></select></td>
      <td class="r lr-m2">${row.m2.toFixed(1)}</td>
      <td><select data-rf="use" aria-label="용도">${useOpts(r.use)}</select>${r.use === 'custom' ? `<input type="number" data-rf="wm2" value="${r.wm2}" min="0" step="5" class="lr-wm2" aria-label="직접 입력 W/㎡" />` : ''}</td>
      <td class="r"><input type="number" data-rf="height" value="${r.height}" min="2" max="10" step="0.1" inputmode="decimal" aria-label="층고" /></td>
      <td class="r lr-hf">×${row.hf.toFixed(2)}</td>
      <td class="r lr-kw"><b>${row.kw.toFixed(2)}</b></td>
      <td><select data-rf="type" aria-label="실내기 타입">${typeOpts(r.type || useOf(r).type)}</select></td>
      <td class="lr-rec">${row.units ? `${esc(row.typeLabel || '')} ${row.unitKw} kW × ${row.units}대` : '—'}</td>
      <td><button class="di-del" data-room-del="${i}" title="삭제">✕</button></td>
    </tr>`;
  }).join('');
  renderLoadSummary();
}

function updateLoadRow(i) {
  const d = designEnsure(); const r = d.rooms[i]; if (!r) return;
  const row = V3.computeRoomLoad(r);
  const tr = document.querySelector(`#loadBody tr[data-ri="${i}"]`); if (!tr) return;
  const setTxt = (sel, txt) => { const el = tr.querySelector(sel); if (el) el.textContent = txt; };
  setTxt('.lr-m2', row.m2.toFixed(1));
  setTxt('.lr-hf', '×' + row.hf.toFixed(2));
  const kw = tr.querySelector('.lr-kw'); if (kw) kw.innerHTML = `<b>${row.kw.toFixed(2)}</b>`;
  setTxt('.lr-rec', row.units ? `${row.typeLabel} ${row.unitKw} kW × ${row.units}대` : '—');
  renderLoadSummary();
}

function renderLoadSummary() {
  const d = designEnsure(); const box = $('loadSummary'); if (!box) return;
  const s = V3.computeLoadSummary(d.rooms);
  const chips = [
    ['실 수', `${s.rows.length}실`], ['총 면적', `${TK.fmtNum(s.totalArea, 1)} ㎡`],
    ['필요 냉방부하 합계', `${TK.fmtNum(s.totalKw, 2)} kW`, 'em'],
    ['추천 실내기', `${s.totalUnits}대 · ${TK.fmtNum(s.totalRecKw, 1)} kW`, 'am'],
    ['환산', `${TK.fmtNum(s.totalRecKw / DS.KW_PER_HP, 1)} HP`]
  ];
  box.innerHTML = chips.map(([a, b, cls]) => `<div class="dchip ${cls || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
}

function drawingBBox() {
  const prims = (doc && (doc.basePrims || doc.prims)) || [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const acc = (x, y) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const p of prims) {
    if (p.type === 'dim') continue;
    if (p.type === 'line') { acc(p.x1, p.y1); acc(p.x2, p.y2); }
    else if (p.type === 'poly') for (const q of p.pts || []) acc(q.x, q.y);
    else if (p.type === 'circle' || p.type === 'arc') { acc(p.cx - p.r, p.cy - p.r); acc(p.cx + p.r, p.cy + p.r); }
    else if (p.type === 'text') acc(p.x, p.y);
  }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 20000, y1: 15000 };
  if (x1 - x0 < 1000) x1 = x0 + 1000; if (y1 - y0 < 1000) y1 = y0 + 1000;
  return { x0, y0, x1, y1 };
}

function applyLoadToPlan() {
  const d = designEnsure();
  if (!doc) { toast('① 도면·업로드 탭에서 도면을 먼저 불러와 주세요'); return; }
  const s = V3.computeLoadSummary(d.rooms);
  const rows = s.rows.filter(r => r.units > 0);
  if (!rows.length) { toast('실별 면적을 입력해 주세요'); return; }
  designSnapshot();
  if (d.applied) revertDesignApplied();
  const b = drawingBBox();
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const nNew = rows.reduce((a, r) => a + r.units, 0);
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(nNew * 2))));
  const nRows = Math.max(1, Math.ceil(nNew / cols));
  const items = [], meta = {};
  let k = 0, seq = 0;
  for (const r of rows) {
    for (let u = 0; u < r.units; u++) {
      const cx = cols === 1 ? 0.5 : 0.14 + 0.72 * (k % cols) / (cols - 1);
      const ry = nRows === 1 ? 0.5 : 0.24 + 0.52 * Math.floor(k / cols) / (nRows - 1);
      const id = 'd' + Date.now().toString(36) + (seq++) + Math.floor(Math.random() * 100).toString(36);
      items.push({ id, kind: 'indoor', type: r.type, kw: r.unitKw, x: Math.round(b.x0 + w * cx), y: Math.round(b.y0 + h * ry) });
      meta[id] = { room: r.units > 1 ? `${r.name} ${u + 1}` : r.name, model: '' };
      k++;
    }
  }
  let odu = d.items.find(it => it.kind === 'outdoor');
  if (odu) {
    odu = { ...odu };
    meta[odu.id] = { ...(d.equipMeta[odu.id] || { room: `실외기 (${V3.oduLocLabel(d.oduLoc)})`, model: '' }) };
  } else {
    odu = { id: 'o' + Date.now().toString(36), kind: 'outdoor', type: 'odu', kw: null, x: Math.round(b.x0 + w * 0.9), y: Math.round(b.y0 + h * 0.08) };
    meta[odu.id] = { room: `실외기 (${V3.oduLocLabel(d.oduLoc)})`, model: '' };
  }
  d.items = [...items, odu];
  d.equipMeta = meta;
  d.result = null; d.applied = false; d.selId = null; d.schemSel = null;
  d.fitStamp = (d.fitStamp || 0) + 1;
  if (viewer) { viewer.design = d; viewer.designResult = null; viewer.bbox = designViewBBox(); viewer.fit(); }
  applyDesignSubviewUI('plan');
  designRun(true);
  renderDesignUI();
  toast(`🪄 부하 결과를 평면 배치에 적용했습니다 — 실내기 ${nNew}대 · 필요 냉방부하 ${TK.fmtNum(s.totalKw, 2)} kW`, 3200);
}

function renderSchedule() {
  const d = designEnsure();
  const body = $('equipSchedBody'); if (!body) return;
  const rows = V3.buildEquipmentSchedule({ design: d, result: d.result, prices: state.prices });
  const sum = $('equipSchedSummary');
  if (!rows.length) {
    body.innerHTML = '<tr><td colspan="12" class="empty">① 평면 배치에서 [⚙ 자동 배관 설계 실행]을 실행하면 장비 스케줄이 표시됩니다.</td></tr>';
    if (sum) sum.innerHTML = '';
    return;
  }
  body.innerHTML = rows.map(r => `<tr data-ek="${esc(r.key)}">
    <td class="es-no">${esc(r.no)}</td>
    <td><input type="text" data-ef="room" data-key="${esc(r.key)}" value="${esc(r.room)}" aria-label="${esc(r.no)} 실명" /></td>
    <td>${esc(r.kind)}</td><td class="es-type">${esc(r.type)}</td>
    <td class="r">${TK.fmtNum(r.kw, 1)}</td><td class="r">${TK.fmtNum(r.hp, 1)}</td>
    <td><input type="text" data-ef="model" data-key="${esc(r.key)}" value="${esc(r.model)}" placeholder="모델명 입력" aria-label="${esc(r.no)} 모델명" /></td>
    <td class="r">Φ${r.liq}</td><td class="r">Φ${r.gas}</td><td>${esc(r.drain)}</td><td>${esc(r.power)}</td>
    <td class="r">${TK.fmtNum(r.price)}</td>
  </tr>`).join('');
  const rr = d.result;
  if (sum) sum.innerHTML = [
    ['실외기', `1대 · ${rr.odu.hp}HP`, 'am'], ['실내기', `${rr.indoor.length}대`], ['유선 리모컨', `${rr.indoor.length}개`],
    ['중앙제어기', rr.indoor.length >= 4 ? '1식' : '—'], ['Y관', `${rr.yCount}개`], ['실외기 위치', V3.oduLocLabel(d.oduLoc)]
  ].map(([a, b, cls]) => `<div class="dchip ${cls || ''}"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('');
}

/* ── ⑥ 계통도 → 추가 냉매 정밀 집계 ── */
function renderChargeFromDesignInfo(agg) {
  const box = $('chargeFromDesignInfo'); if (!box) return;
  const d = designEnsure();
  if (!d.result || d.result.error) { box.innerHTML = '<div class="dchip"><span>계통도 집계</span><b>설계 전</b></div>'; return; }
  const a = agg || V3.aggregateLiquidByDia(d.result);
  const parts = Object.entries(a.byDia).filter(([, v]) => v > 0).sort((x, y) => parseFloat(x[0].slice(1)) - parseFloat(y[0].slice(1)));
  const kg = state.charge.rows.reduce((s, r) => s + (Number(r.len) || 0) * (Number(r.gpm) || 0), 0) / 1000;
  box.innerHTML = parts.map(([dia, m]) => `<div class="dchip"><span>${esc(dia)} 액관</span><b>${m.toFixed(1)} m</b></div>`).join('')
    + `<div class="dchip em"><span>계통도 액관 합계</span><b>${a.total.toFixed(1)} m</b></div>`
    + `<div class="dchip am"><span>추가 냉매 충전량</span><b>${kg.toFixed(2)} kg</b></div>`;
}

function applySchematicToCharge(silent) {
  const d = designEnsure();
  if (!d.result || d.result.error) { if (!silent) toast('먼저 설계 탭 ① 평면 배치에서 [⚙ 자동 배관 설계 실행]을 해주세요'); return false; }
  const agg = V3.aggregateLiquidByDia(d.result);
  const rows = state.charge.rows;
  for (const r of rows) r.len = Math.round((agg.byDia[r.dia] || 0) * 10) / 10;
  const sumLen = rows.reduce((s, r) => s + (Number(r.len) || 0), 0);
  rows.forEach(r => { r.ratio = sumLen > 0 ? Math.round((Number(r.len) || 0) / sumLen * 1000) / 10 : 0; });
  renderChargeBody();
  recompute();
  renderChargeFromDesignInfo(agg);
  if (!silent) {
    const kg = rows.reduce((s, r) => s + (Number(r.len) || 0) * (Number(r.gpm) || 0), 0) / 1000;
    toast(`⚡ 계통도 구간별 액관 길이를 불러왔습니다 — 총 ${sumLen.toFixed(1)} m · 추가 냉매 ${kg.toFixed(2)} kg`, 3200);
  }
  return true;
}

/* ═════════════════ v2.0 실외기 받침대 · 중장비 양중 ═════════════════ */
function renderStandHeavy() {
  const S = state.settings;
  const stand = S.oduStand || (S.oduStand = { type: 'vibe', qty: null });
  if (!S.heavy) S.heavy = { crane: 0, sky: 0, ladder: 0, carry: 0 };
  const stSel = $('standType'); if (stSel) stSel.value = stand.type || 'vibe';
  const hb = $('heavyBody');
  if (hb) {
    hb.innerHTML = TK.HEAVY_ITEMS.map(h => {
      const it = TK.ITEM_MAP[h.itemId];
      const pr = (state.prices[h.itemId] || {}).mat !== undefined ? state.prices[h.itemId].mat : it.mat;
      const q = Math.max(0, Number(S.heavy[h.id]) || 0);
      return `<tr data-hid="${h.id}">
        <td class="hname">${esc(h.label)}</td>
        <td class="r"><input type="number" min="0" step="1" inputmode="numeric" data-heavy="${h.id}" value="${q}" aria-label="${esc(h.label)} 수량" /></td>
        <td class="r"><input type="number" min="0" step="10000" inputmode="numeric" data-hp="${h.itemId}" value="${pr}" aria-label="${esc(h.label)} 단가" /></td>
        <td class="r amt" data-hamt="${h.id}">${TK.fmtWon(q * pr)}</td>
      </tr>`;
    }).join('');
  }
  renderStandHeavyCells();
}

function renderStandHeavyCells() {
  const S = state.settings; const stand = S.oduStand || { type: 'vibe', qty: null };
  const oduCount = tk ? (tk.equipment.oduCount || Number(tk.equipment.qty.eq_outdoor) || 0) : 0;
  const hint = $('standAutoHint'); if (hint) hint.textContent = `(자동 ${oduCount}대)`;
  const qtyEl = $('standQty');
  if (qtyEl && document.activeElement !== qtyEl) { qtyEl.value = (stand.qty === null || stand.qty === undefined) ? '' : stand.qty; qtyEl.placeholder = String(oduCount); }
  const def = TK.STAND_MAP[stand.type] || TK.STAND_MAP.vibe;
  const info = $('standInfo');
  if (info) {
    if (!def.itemId) info.innerHTML = '<div class="dchip"><span>실외기 받침대</span><b>사용 안 함</b></div>';
    else {
      const it = TK.ITEM_MAP[def.itemId]; const pr = state.prices[def.itemId] || it;
      const d = tk ? tk.derived : null;
      info.innerHTML = `<div class="dchip em"><span>적용 수량</span><b>${d ? TK.fmtNum(d.standQty) + ' ' + it.unit : '-'}</b></div>` +
        `<div class="dchip"><span>자재단가 / 노무단가</span><b>${TK.fmtNum(pr.mat)} / ${TK.fmtNum(pr.labor)}</b></div>` +
        `<div class="dchip am"><span>받침대 합계</span><b>${d ? TK.fmtWon(d.standCost) : '0원'}</b></div>`;
    }
  }
  // 중장비 금액 셀
  if (tk && tk.materials) {
    for (const h of TK.HEAVY_ITEMS) {
      const q = Math.max(0, Number(S.heavy[h.id]) || 0);
      const pr = (state.prices[h.itemId] || {}).mat !== undefined ? state.prices[h.itemId].mat : TK.ITEM_MAP[h.itemId].mat;
      const cell = document.querySelector(`#heavyBody td[data-hamt="${h.id}"]`); if (cell) cell.textContent = TK.fmtWon(q * pr);
      const inp = document.querySelector(`#heavyBody input[data-hp="${h.itemId}"]`);
      if (inp && document.activeElement !== inp && Number(inp.value) !== Number(pr)) inp.value = pr;
      const qEl = document.querySelector(`#heavyBody input[data-heavy="${h.id}"]`);
      if (qEl && document.activeElement !== qEl && Number(qEl.value) !== q) qEl.value = q;
    }
  }
  const hi = $('heavyInfo');
  if (hi) {
    const d = tk ? tk.derived : null;
    const used = TK.HEAVY_ITEMS.filter(h => Number(S.heavy[h.id]) > 0).length;
    hi.innerHTML = `<div class="dchip"><span>사용 항목</span><b>${used} / ${TK.HEAVY_ITEMS.length}</b></div>` +
      `<div class="dchip am"><span>중장비 사용료 합계</span><b>${d ? TK.fmtWon(d.heavyCost) : '0원'}</b></div>`;
  }
}

/* ─────────────── 받침대·중장비 정리 끝 ─────────────── */

/* ───────────────────── 두 점 실측 보정 ───────────────────── */
function startPick() {
  if (!doc) { toast('먼저 도면을 불러와 주세요'); return; }
  viewer.setPickMode(true); viewer.pickPts = []; viewer.draw();
  pickMeasuredUnits = 0;
  $('vPick').classList.add('active');
  $('pickHint').hidden = false; $('pickHint').textContent = '📏 도면 위 첫 번째 점을 클릭하세요 (0/2)';
  $('calibPanel').hidden = true;
  const stage = $('viewerStage'); if (stage.scrollIntoView) stage.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
function stopPick() {
  viewer.setPickMode(false);
  $('vPick').classList.remove('active');
  $('pickHint').hidden = true;
}
function onPick(pts) {
  if (pts.length === 1) { $('pickHint').textContent = '📏 첫 점 선택됨 — 두 번째 점을 클릭하세요 (1/2)'; return; }
  pickMeasuredUnits = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  const measuredM = pickMeasuredUnits * mpu();
  $('calibMeasured').textContent = TK.fmtNum(measuredM, 3) + ' m';
  $('calibPanel').hidden = false;
  $('pickHint').textContent = '📏 두 점 선택 완료 — 실제 거리(m)를 입력하고 [보정 적용]';
  $('calibActual').value = '';
  setTimeout(() => $('calibActual').focus(), 50);
}
function applyCalib() {
  const actual = Number($('calibActual').value);
  if (!(actual > 0)) { toast('실제 거리(m)를 입력해 주세요'); $('calibActual').focus(); return; }
  if (!(pickMeasuredUnits > 1e-9)) { toast('먼저 도면 위 두 점을 찍어 주세요'); return; }
  const cur = mpu() * pickMeasuredUnits;      // 현재 설정으로 계산된 거리
  const factor = (Number(state.settings.calib) || 1) * (actual / cur);
  if (!(factor > 1e-6) || !(factor < 1e6)) { toast('보정 배율이 너무 큽니다. 단위를 확인하세요'); return; }
  state.settings.calib = Math.round(factor * 1e6) / 1e6;
  stopPick();
  $('calibPanel').hidden = true;
  viewer.pickPts = []; viewer.draw();
  refresh();
  toast(`실측 보정 완료 · 보정 계수 ×${state.settings.calib}`);
}
function resetCalib() {
  state.settings.calib = 1; stopPick(); $('calibPanel').hidden = true; viewer.pickPts = []; viewer.draw();
  refresh(); toast('실측 보정을 해제했습니다 (보정 계수 ×1.000)');
}

/* ───────────────────── 내보내기 ───────────────────── */
function blockListText(g) { const e = Object.entries(g.blocks || {}); return e.length ? e.map(([n, c]) => `${n}×${c}`).join(', ') : ''; }

function xlsxData() {
  const site = state.site, t = tk.totals, d = tk.derived, eq = tk.equipment.qty;
  // 시트 1: 견적요약
  const s1 = [];
  s1.push(['에어산출 PRO v4.0 — 시스템에어컨·환기 자재 산출 견적요약']);
  s1.push([`생성일시: ${new Date().toLocaleString('ko-KR')}`]);
  s1.push([]);
  s1.push(['현장명', site.name || '', '', '작성일', site.date || '']);
  s1.push(['고객명', site.customer || '', '', '작성자', site.author || '']);
  s1.push(['도면', doc ? doc.name : '', '', '그룹핑 기준', TK.modeLabel(state.mode)]);
  s1.push(['도면 단위', state.settings.unit, '', '축척', `1:${state.settings.scaleDen}`]);
  s1.push(['실측 보정 계수', Number(state.settings.calib) || 1]);
  s1.push(['메모', site.memo || '']);
  s1.push([]);
  s1.push(['■ 장비 대수 (실내기 ' + tk.equipment.indoorTotal + '대)']);
  s1.push(['구분', '항목', '수량', '단위']);
  const eqDefs = [['eq_indoor_4way', '실내기 4WAY'], ['eq_indoor_2way', '실내기 2WAY'], ['eq_indoor_1way', '실내기 1WAY'], ['eq_indoor_round', '원형(360) 카세트'], ['eq_indoor_duct', '덕트형'], ['eq_indoor_wall', '벽걸이형'], ['eq_indoor_stand', '스탠드형'], ['eq_outdoor', '실외기 (VRF)'], ['eq_branch', '분기관 (Y관)'], ['eq_remote', '유선 리모컨'], ['eq_central', '중앙제어기'], ['eq_pump', '드레인펌프'], ['eq_erv', '환기장비 (ERV)']];
  for (const [id, label] of eqDefs) { if (Number(eq[id]) > 0) s1.push(['장비', label, Number(eq[id]), TK.ITEM_MAP[id].unit]); }
  s1.push([]);
  if (design && design.applied && design.result && !design.result.error) {
    const dr = design.result;
    s1.push(['■ 자동 배관 설계 요약 (에어산출 PRO v4.0 · 종합 설계 워크플로우)']);
    s1.push(['항목', '값']);
    s1.push(['주배관 방향', dr.dir === 'h' ? '가로 주배관' : '세로 주배관']);
    s1.push(['실내기 총 냉방용량', `${dr.totalKw} kW (${dr.totalHP} HP 환산)`]);
    s1.push(['추천 실외기', `${dr.odu.hp}HP (${dr.odu.kw} kW)`]);
    s1.push(['접속률', `${dr.ratio.toFixed(1)}% (${dr.ratioStatus})`]);
    s1.push(['냉매배관 길이', `주배관 ${(dr.lengths.refMain / 1000).toFixed(1)}m + 가지 ${(dr.lengths.refBranch / 1000).toFixed(1)}m = ${(dr.lengths.refTotal / 1000).toFixed(1)}m`]);
    s1.push(['Y관 / 유선리모컨', `${dr.yCount}개 / ${dr.remoteCount}개`]);
    s1.push(['참고', dr.notice]);
    s1.push([]);
  }
  /* v4.0 — 환기(ERV) · 슬리브 요약 */
  const dv4 = designEnsure().vent;
  if (dv4 && dv4.items && dv4.items.length && dv4.result) {
    const vr = dv4.result;
    s1.push(['■ 환기(ERV) 설계 요약 (에어산출 PRO v4.0)']);
    s1.push(['항목', '값']);
    s1.push(['총 필요 환기 풍량', `${vr.totalCmh} CMH`]);
    s1.push(['추천 / 배치 ERV', `${vr.rec.cmh} CMH × ${vr.rec.count}대 추천 / ${vr.counts.erv}대 배치 (${vr.capacity} CMH · 용량비 ${vr.ratio}%)`]);
    s1.push(['디퓨저 / 루버', `SA ${vr.counts.sa} · RA ${vr.counts.ra} · OA ${vr.counts.oa} · EA ${vr.counts.ea}`]);
    s1.push(['덕트 합계', `SA ${(vr.lengths.sa / 1000).toFixed(1)}m · RA ${(vr.lengths.ra / 1000).toFixed(1)}m · OA ${(vr.lengths.oa / 1000).toFixed(1)}m · EA ${(vr.lengths.ea / 1000).toFixed(1)}m`]);
    s1.push(['참고', vr.notice]);
    s1.push([]);
  }
  const sl4 = designEnsure().sleeves;
  if (sl4 && sl4.items && sl4.items.length) {
    const sst = SLEEVE.sleeveStats(sl4);
    s1.push(['■ 슬리브 집계 (에어산출 PRO v4.0)']);
    s1.push(['항목', '값']);
    s1.push(['슬리브', `합계 ${sst.total}개소 (슬래브 ${sst.slab} · 벽체 ${sst.wall})`]);
    s1.push(['용도별', `냉매/드레인 ${sst.ref} · 환기 OA ${sst.oa} · 환기 EA ${sst.ea}`]);
    s1.push(['코어타공 / 방화실링', `${sst.coreHoles}개소 / ${sst.fireSeals}개소`]);
    s1.push([]);
  }
  s1.push(['■ 공종별 배관 물량 (수직·여유 보정 포함)']);
  s1.push(['구분', '항목', '수량', '단위']);
  s1.push(['배관', '냉매배관', Math.round(d.refPipe * 10) / 10, 'm']);
  s1.push(['배관', '드레인', Math.round(d.drainPipe * 10) / 10, 'm']);
  s1.push(['배관', '전원선', Math.round(d.powerLen * 10) / 10, 'm']);
  s1.push(['배관', '통신/제어선', Math.round(d.commLen * 10) / 10, 'm']);
  s1.push(['배관', '덕트/후렉시블', Math.round(d.ductLen * 10) / 10, 'm']);
  s1.push(['부자재', '행거 세트', d.hangerN, '세트']);
  s1.push(['부자재', '전산볼트', d.bolts, '개']);
  s1.push(['부자재', '찬넬', Math.round(d.channel * 10) / 10, 'm']);
  s1.push(['부자재', '엘보 90° (냉매)', tk.agg.refrigerant.el90, '개']);
  s1.push(['부자재', '엘보 45° (냉매)', tk.agg.refrigerant.el45, '개']);
  s1.push(['냉매', '추가 냉매 충전량 (R-410A)', Math.round(d.chargeKg * 100) / 100, 'kg']);
  s1.push([]);
  s1.push(['■ 금액 총괄']);
  s1.push(['구분', '항목', '금액 (원)']);
  s1.push(['금액', '자재비 합계', t.mat]);
  s1.push(['금액', '노무비 합계', t.labor]);
  s1.push(['금액', '경비 (식대 등)', t.expense]);
  if (d.standCost > 0) s1.push(['경비', '실외기 받침대 (자재·노무 합계에 포함)', d.standCost]);
  if (d.heavyCost > 0) s1.push(['경비', '중장비 사용료 (양중 · 자재비 합계에 포함)', d.heavyCost]);
  s1.push(['금액', '소계 (공급가액)', t.subtotal]);
  s1.push(['금액', `부가세 (${t.vatRate}%)`, t.vat]);
  s1.push(['금액', '총 견적 금액', t.grand]);

  // 시트 2: 자재산출내역
  const s2 = [['구분', '품명', '규격', '단위', '순수량', '할증률', '산출수량', '자재단가', '자재금액', '노무단가', '노무금액', '비고']];
  for (const r of tk.materials) s2.push([r.group, r.name, r.spec, r.unit, r.pure, r.loss ? r.loss + '%' : '0%', r.qty, r.matPrice, r.matAmt, r.laborPrice, r.laborAmt, r.formula || '']);
  s2.push(['', '합계', '', '', '', '', '', '', t.mat, '', t.labor, '']);
  s2.push(['', '경비(식대 등)', '', '', '', '', '', '', t.expense, '', '', '']);
  s2.push(['', '소계(공급가액)', '', '', '', '', '', '', t.subtotal, '', '', '']);
  s2.push(['', `부가세(${t.vatRate}%)`, '', '', '', '', '', '', t.vat, '', '', '']);
  s2.push(['', '총 견적 금액', '', '', '', '', '', '', t.grand, '', '', '']);

  // 시트 3: 도면원본측정
  const s3 = [[ '그룹기준', '레이어명 / 색상 / 선종류', '분류', '엔티티수', '총길이(m)', '꼭짓점수(꺾임)', '블록명·개수' ]];
  for (const g of tk.groups) s3.push([TK.modeLabel(state.mode), g.name, g.discLabel, g.count, Math.round(g.len * tk.metersPerUnit * 100) / 100, g.bends, blockListText(g)]);
  s3.push(['', '문서 요약', `도면단위 ${state.settings.unit} · 축척 1:${state.settings.scaleDen} · 보정 ×${Number(state.settings.calib) || 1}`, doc ? doc.parsed.entities.length : 0, Math.round(tk.groups.reduce((s, g) => s + g.len, 0) * tk.metersPerUnit * 100) / 100, tk.groups.reduce((s, g) => s + g.bends, 0), '']);
  s3.push([]);
  s3.push(['블록 목록', '인식 종류', '개수', '레이어']);
  for (const b of tk.blocks) s3.push([b.name, (TK.BLOCK_MAP[b.type] || {}).label || b.type, b.count, b.layers.join(', ')]);

  // 시트 4: 장비리스트 (v3.0)
  const d3 = designEnsure();
  const schedRows = V3.buildEquipmentSchedule({ design: d3, result: d3.result, prices: state.prices });
  const s4 = [['번호', '실명', '구분', '타입', '정격 kW', '환산 HP', '모델명', '액관 (Φmm)', '가스관 (Φmm)', '드레인 관경', '전원', '참고 단가 (원)']];
  if (schedRows.length) {
    for (const r of schedRows) s4.push([r.no, r.room, r.kind, r.type, r.kw, r.hp, r.model, r.liq, r.gas, r.drain, r.power, r.price]);
    const dr = d3.result;
    s4.push([]);
    s4.push(['요약', '실외기 위치', V3.oduLocLabel(d3.oduLoc), '', 'ODU–IDU 고저차(m)', Math.abs(Number(d3.heights && d3.heights.oduIdu) || 0), '', 'IDU–IDU 고저차(m)', Math.abs(Number(d3.heights && d3.heights.iduIdu) || 0)]);
    s4.push(['요약', '유선 리모컨', `${dr.remoteCount}개`, '', '중앙제어기', dr.indoor.length >= 4 ? '1식 (권장)' : '권장 안 함', '', 'Y관', `${dr.yCount}개`]);
    s4.push(['참고', dr.notice]);
  } else {
    s4.push(['설계 결과 없음 — ① 평면 배치에서 자동 배관 설계를 실행하면 장비 스케줄이 생성됩니다.']);
  }

  // 시트 5: 배관규정체크 (v3.0)
  const chk = V3.computeSystemChecks(d3, d3.result);
  const s5 = [['No', '점검 항목', '측정값', '단위', '기준값', '판정', '가장 먼 ID / 결과', '계산식', '해결 가이드']];
  chk.list.forEach((c, i) => s5.push([i + 1, c.label, Math.round(c.value * 100) / 100, c.unit, c.limitText, V3.checkBadge(c.status).text, c.farId || '', c.formula, c.guide]));
  if (chk.total) {
    s5.push([]);
    s5.push(['종합 판정', chk.overall, `합격 ${chk.pass} · 주의 ${chk.warn} · 초과 ${chk.bad}`]);
  } else {
    s5.push(['설계 결과 없음 — ① 평면 배치에서 자동 배관 설계를 실행하면 8개 항목을 자동 판정합니다.']);
  }
  s5.push([]);
  s5.push(['고지', DS.DESIGN_NOTICE]);
  s5.push(['안내', '모든 기준값은 일반 VRF 공학 기준 참고치이며 사용자가 직접 수정할 수 있습니다.']);

  return { s1, s2, s3, s4, s5 };
}

function buildWorkbook() {
  const { s1, s2, s3, s4, s5 } = xlsxData();
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(s1); ws1['!cols'] = [{ wch: 16 }, { wch: 26 }, { wch: 14 }, { wch: 12 }, { wch: 22 }, { wch: 14 }];
  const ws2 = XLSX.utils.aoa_to_sheet(s2); ws2['!cols'] = [{ wch: 12 }, { wch: 24 }, { wch: 24 }, { wch: 6 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 46 }];
  const ws3 = XLSX.utils.aoa_to_sheet(s3); ws3['!cols'] = [{ wch: 10 }, { wch: 30 }, { wch: 20 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 40 }];
  const ws4 = XLSX.utils.aoa_to_sheet(s4); ws4['!cols'] = [{ wch: 8 }, { wch: 18 }, { wch: 10 }, { wch: 20 }, { wch: 10 }, { wch: 10 }, { wch: 22 }, { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 14 }];
  const ws5 = XLSX.utils.aoa_to_sheet(s5); ws5['!cols'] = [{ wch: 6 }, { wch: 28 }, { wch: 10 }, { wch: 8 }, { wch: 18 }, { wch: 8 }, { wch: 22 }, { wch: 54 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, ws1, '견적요약');
  XLSX.utils.book_append_sheet(wb, ws2, '자재산출내역');
  XLSX.utils.book_append_sheet(wb, ws3, '도면원본측정');
  XLSX.utils.book_append_sheet(wb, ws4, '장비리스트');
  XLSX.utils.book_append_sheet(wb, ws5, '배관규정체크');
  return wb;
}

function exportFilename(ext) {
  const s = state.site || {};
  const nm = (s.name || '견적').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
  return `에어산출_${nm}_${s.date || new Date().toISOString().slice(0, 10)}.${ext}`;
}

function exportXlsx() {
  if (!tk) { toast('도면을 불러온 뒤에 내려받을 수 있습니다'); return; }
  const wb = buildWorkbook();
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), exportFilename('xlsx'));
  toast('엑셀(.xlsx, 5시트) 파일을 내려받았습니다');
}

function csvCell(v) { const s = String(v == null ? '' : v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function exportCsv() {
  if (!tk) { toast('도면을 불러온 뒤에 내려받을 수 있습니다'); return; }
  const rows = [['구분', '품명', '규격', '단위', '순수량', '할증률', '산출수량', '자재단가', '자재금액', '노무단가', '노무금액', '비고']];
  for (const r of tk.materials) rows.push([r.group, r.name, r.spec, r.unit, r.pure, r.loss ? r.loss + '%' : '0%', r.qty, r.matPrice, r.matAmt, r.laborPrice, r.laborAmt, r.formula || '']);
  const t = tk.totals; const dd = tk.derived;
  rows.push(['', '합계', '', '', '', '', '', '', t.mat, '', t.labor, '']);
  if (dd.standCost > 0) rows.push(['부자재', '실외기 받침대 합계 (자재·노무 합계에 포함)', '', '', '', '', '', '', dd.standCost, '', '', '']);
  if (dd.heavyCost > 0) rows.push(['중장비', '중장비 사용료 합계 (양중 · 자재비 합계에 포함)', '', '', '', '', '', '', dd.heavyCost, '', '', '']);
  rows.push(['', '총 견적 금액(VAT 포함)', '', '', '', '', '', '', t.grand, '', '', '']);
  const csv = '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), exportFilename('csv'));
  toast('CSV(UTF-8 BOM) 파일을 내려받았습니다');
}

function buildPrintSheet() {
  if (!tk) { $('printSheet').innerHTML = ''; return; }
  const s = state.site, t = tk.totals, d = tk.derived, eq = tk.equipment.qty, e = tk.equipment;
  const fw = (v) => TK.fmtNum(Math.round(v || 0));
  let html = `<div class="p-head"><div><div class="p-title">시스템에어컨 자재 산출 견적서</div><div class="p-sub">다온소프트 DAONSOFT · 사업자등록번호 428-17-02859 · kiyoung762@gmail.com</div></div><div class="p-sub">작성일: ${esc(s.date || '')}</div></div>`;
  html += `<table class="p-meta"><tr><th style="width:14%">현장명</th><td style="width:36%">${esc(s.name || '-')}</td><th style="width:14%">고객명</th><td>${esc(s.customer || '-')}</td></tr>
    <tr><th>작성자</th><td>${esc(s.author || '-')}</td><th>도면 / 기준</th><td>${doc ? esc(doc.name) : '-'} / ${TK.modeLabel(state.mode)}</td></tr>
    <tr><th>메모</th><td colspan="3">${esc(s.memo || '-')}</td></tr></table>`;
  html += `<h2>1. 장비 및 물량 요약</h2><table><tr><th>구분</th><th>항목</th><th class="r">수량</th><th>단위</th></tr>`;
  const eqDefs = [['eq_indoor_4way', '실내기 4WAY'], ['eq_indoor_2way', '실내기 2WAY'], ['eq_indoor_1way', '실내기 1WAY'], ['eq_indoor_round', '원형(360) 카세트'], ['eq_indoor_duct', '덕트형'], ['eq_indoor_wall', '벽걸이형'], ['eq_indoor_stand', '스탠드형'], ['eq_outdoor', '실외기 (VRF)'], ['eq_branch', '분기관 (Y관)'], ['eq_remote', '유선 리모컨'], ['eq_central', '중앙제어기'], ['eq_pump', '드레인펌프'], ['eq_erv', '환기장비 (ERV)']];
  for (const [id, label] of eqDefs) if (Number(eq[id]) > 0) html += `<tr><td>장비</td><td>${label}</td><td class="r">${TK.fmtNum(Number(eq[id]))}</td><td>${TK.ITEM_MAP[id].unit}</td></tr>`;
  html += `<tr><td>배관</td><td>냉매배관 (수직 보정 포함)</td><td class="r">${TK.fmtNum(d.refPipe, 1)}</td><td>m</td></tr>
    <tr><td>배관</td><td>드레인 (수직 보정 포함)</td><td class="r">${TK.fmtNum(d.drainPipe, 1)}</td><td>m</td></tr>
    <tr><td>배관</td><td>전원선 (여유장 포함)</td><td class="r">${TK.fmtNum(d.powerLen, 1)}</td><td>m</td></tr>
    <tr><td>배관</td><td>통신/제어선 (여유장 포함)</td><td class="r">${TK.fmtNum(d.commLen, 1)}</td><td>m</td></tr>
    <tr><td>배관</td><td>덕트/후렉시블</td><td class="r">${TK.fmtNum(d.ductLen, 1)}</td><td>m</td></tr>
    <tr><td>부자재</td><td>행거 세트 / 전산볼트 / 찬넬</td><td class="r">${TK.fmtNum(d.hangerN)} / ${TK.fmtNum(d.bolts)} / ${TK.fmtNum(d.channel, 1)}</td><td>세트·개·m</td></tr>
    <tr><td>부자재</td><td>실외기 받침대 (${esc(((TK.STAND_MAP[state.settings.oduStand && state.settings.oduStand.type] || TK.STAND_MAP.vibe).label))})</td><td class="r">${TK.fmtNum(d.standQty)}</td><td>대</td></tr>
    <tr><td>경비</td><td>중장비 사용료 (양중 — 크레인·스카이차·사다리차·인력)</td><td class="r">${fw(d.heavyCost)}</td><td>원</td></tr>
    <tr><td>냉매</td><td>추가 냉매 충전량 (R-410A, 참고)</td><td class="r">${TK.fmtNum(d.chargeKg, 2)}</td><td>kg</td></tr></table>`;
  html += `<h2>2. 자재 산출 내역</h2><table><tr><th>구분</th><th>품명</th><th>규격</th><th>단위</th><th class="r">순수량</th><th class="r">할증</th><th class="r">산출수량</th><th class="r">자재단가</th><th class="r">자재금액</th><th class="r">노무단가</th><th class="r">노무금액</th></tr>`;
  for (const r of tk.materials) html += `<tr><td>${esc(r.group)}</td><td>${esc(r.name)}</td><td>${esc(r.spec)}</td><td>${esc(r.unit)}</td><td class="r">${TK.fmtNum(r.pure, 2)}</td><td class="r">${r.loss ? r.loss + '%' : '-'}</td><td class="r">${TK.fmtNum(r.qty, 2)}</td><td class="r">${fw(r.matPrice)}</td><td class="r">${fw(r.matAmt)}</td><td class="r">${fw(r.laborPrice)}</td><td class="r">${fw(r.laborAmt)}</td></tr>`;
  html += `</table>`;
  html += `<h2>3. 금액 총괄</h2><table><tr><th>항목</th><th class="r">금액 (원)</th></tr>
    <tr><td>자재비 합계</td><td class="r">${fw(t.mat)}</td></tr><tr><td>노무비 합계</td><td class="r">${fw(t.labor)}</td></tr>
    <tr><td>경비 (식대 등)</td><td class="r">${fw(t.expense)}</td></tr>
    ${d.standCost > 0 ? `<tr><td>↳ 실외기 받침대 (자재·노무 합계 포함)</td><td class="r">${fw(d.standCost)}</td></tr>` : ''}
    ${d.heavyCost > 0 ? `<tr><td>↳ 중장비 사용료 (양중·경비 포함)</td><td class="r">${fw(d.heavyCost)}</td></tr>` : ''}
    <tr><td>소계 (공급가액)</td><td class="r">${fw(t.subtotal)}</td></tr>
    <tr><td>부가세 (${t.vatRate}%)</td><td class="r">${fw(t.vat)}</td></tr>
    <tr><td><b>총 견적 금액</b></td><td class="r p-total">${fw(t.grand)} 원</td></tr></table>`;
  html += `<div class="p-sign">위 견적은 도면 자동 산출 결과로, 현장 실측·제조사 매뉴얼 확인 후 최종 확정됩니다.</div>`;
  html += `<div class="p-foot"><span>다온소프트 · 에어산출 PRO · 참고 단가 기준 (실제 매입가 입력 권장)</span><span>모든 도면은 브라우저 안에서만 처리 · GPL-3.0</span></div>`;
  $('printSheet').innerHTML = html;
}

function doPrint() {
  if (!tk) { toast('도면을 불러온 뒤에 인쇄할 수 있습니다'); return; }
  buildPrintSheet();
  setTimeout(() => window.print(), 60);
}

/* ═════════════════ v3.0 종합 설계 보고서 (A4 인쇄 / PDF) ═════════════════ */
async function doReport() {
  if (!tk) { toast('도면을 불러온 뒤에 종합 설계 보고서를 만들 수 있습니다'); return; }
  try {
    toast('📑 종합 설계 보고서 준비 중… (평면·환기·슬리브·3D·계통도 이미지 생성)', 1800);
    const d = designEnsure();
    const imgs = { planImg: '', pipeImg: '', wireImg: '', ventImg: '', sleeveImg: '', isoImg: '', detailImg: '' };
    const meta = designMeta();
    if (d.result && !d.result.error) {
      try { imgs.planImg = DS.renderDesignPng({ prims: doc.basePrims || doc.prims, design: d, result: d.result, meta }).toDataURL('image/png'); } catch (e) { imgs.planImg = ''; }
      try { imgs.pipeImg = await SCH.svgToPngDataUrl(SCH.buildPipingExportSVG(d, d.result, meta), 1800, 1050); } catch (e) { imgs.pipeImg = ''; }
      try { imgs.wireImg = await SCH.svgToPngDataUrl(SCH.buildWiringExportSVG(d, d.result, meta), 1800, 1050); } catch (e) { imgs.wireImg = ''; }
    }
    if (d.vent && d.vent.items.length) {
      try { ventRecalc(); imgs.ventImg = VENT.renderVentPng({ prims: doc.basePrims || doc.prims, design: d, meta: isoMeta() }).toDataURL('image/png'); } catch (e) { imgs.ventImg = ''; }
    }
    if (d.sleeves && d.sleeves.items.length) {
      try { const cv = await SLEEVE.renderSleevePng({ prims: doc.basePrims || doc.prims, design: d, meta: isoMeta() }); imgs.sleeveImg = cv.toDataURL('image/png'); } catch (e) { imgs.sleeveImg = ''; }
    }
    try { const cv = await ISO.renderIsoPng({ prims: doc.basePrims || doc.prims, design: d, opt: { ...d.iso3d, theme: 'white' }, meta: isoMeta() }); imgs.isoImg = cv.toDataURL('image/png'); } catch (e) { imgs.isoImg = ''; }
    try { const cv = await DET.renderDetailsPng(detailMeta()); imgs.detailImg = cv.toDataURL('image/png'); } catch (e) { imgs.detailImg = ''; }
    buildReportSheet(imgs);
    const imgEls = [...$('printSheet').querySelectorAll('img')];
    await Promise.all(imgEls.map(im => (im.decode ? im.decode().catch(() => {}) : Promise.resolve())));
    await new Promise(res => setTimeout(res, 60));
    window.__airReportReady = true;
    window.print();
  } catch (e) { toast('종합 설계 보고서 생성 실패: ' + e.message); }
}

function buildReportSheet(imgs = {}) {
  const { pipeImg = '', wireImg = '', planImg = '', ventImg = '', sleeveImg = '', isoImg = '', detailImg = '' } = (imgs && typeof imgs === 'object') ? imgs : {};
  const s = state.site || {}, t = tk.totals, dv = tk.derived;
  const d = designEnsure();
  const r = d.result && !d.result.error ? d.result : null;
  const chk = V3.computeSystemChecks(d, r);
  const sched = V3.buildEquipmentSchedule({ design: d, result: r, prices: state.prices });
  const agg = r ? V3.aggregateLiquidByDia(r) : { byDia: {}, total: 0 };
  const chargeKg = state.charge.rows.reduce((a, row) => a + (Number(row.len) || 0) * (Number(row.gpm) || 0), 0) / 1000;
  const w = v => TK.fmtNum(Math.round(v || 0));
  const sp = r ? SCH.wiringSpecs(r) : null;
  const badgeIco = chk.overallClass === 'pass' ? '✅' : chk.overallClass === 'warn' ? '⚠️' : (chk.total ? '❌' : '—');

  /* 도곽(Title Block) — 공사명 · 회사명 · 설계자 · 축척 · 작성일 · 도면명 · 도면번호 · 개정란 */
  const tbBase = { company: state.tb.company || '다온소프트', siteName: s.name || '현장명 미입력', designer: s.author || state.tb.designer || '-', scale: state.tb.scale || '1:30', date: s.date || '' };
  const tbHtml = (no, name) => `<aside class="rpt-tb">` +
    `<div class="tb-co">${esc(tbBase.company)}</div>` +
    `<div class="tb-blk"><span>공사명 PROJECT</span><b>${esc(tbBase.siteName)}</b></div>` +
    `<div class="tb-blk"><span>도면명 DRAWING</span><b>${esc(name)}</b></div>` +
    `<div class="tb-blk"><span>도면번호 DWG NO.</span><b class="tb-no">${esc(no)}</b></div>` +
    `<div class="tb-row"><div><span>설계자</span><b>${esc(tbBase.designer)}</b></div><div><span>축척</span><b>${esc(tbBase.scale)}</b></div></div>` +
    `<div class="tb-blk"><span>작성일 DATE</span><b>${esc(tbBase.date)}</b></div>` +
    `<div class="tb-rev"><span>개정 HISTORY</span><i>REV 0 · ${esc(tbBase.date)} · 최초 작성</i></div>` +
    `<div class="tb-foot">참고 설계 · 제조사 승인도 확인<br>© ${esc(tbBase.company)}</div>` +
    `</aside>`;
  const secStart = (cls = '') => `<section class="rpt-sec ${cls}"><div class="rpt-sheet"><div class="rpt-main">`;
  const secEnd = (no, name) => `</div>${tbHtml(no, name)}</div></section>`;

  let h = `<div class="rpt">`;

  /* ⓐ 표지 · 현장 개요 + 종합 판정 */
  h += `<section class="rpt-cover"><div class="rpt-sheet"><div class="rpt-main">`;
  h += `<div class="rpt-top"><div class="rpt-brand">${esc(tbBase.company)} <b>DAONSOFT</b></div><div class="rpt-date">작성일 ${esc(s.date || new Date().toISOString().slice(0, 10))}</div></div>`;
  h += `<div class="rpt-kicker">VRF + VENTILATION SYSTEM DESIGN REPORT · 종합 설계 보고서</div>`;
  h += `<h1 class="rpt-h1">시스템에어컨 · 환기<br/>종합 설계 보고서</h1>`;
  h += `<div class="rpt-site">${esc(s.name || '현장명 미입력')}</div>`;
  h += `<table class="rpt-meta">
    <tr><th style="width:14%">현장명</th><td style="width:36%">${esc(s.name || '-')}</td><th style="width:14%">고객명</th><td>${esc(s.customer || '-')}</td></tr>
    <tr><th>작성자</th><td>${esc(s.author || '-')}</td><th>작성일</th><td>${esc(s.date || '-')}</td></tr>
    <tr><th>도면</th><td>${esc(doc ? doc.name : '-')}</td><th>설계 기준</th><td>일반 VRF·환기 공학 기준 1차 설계</td></tr>
    <tr><th>메모</th><td colspan="3">${esc(s.memo || '-')}</td></tr>
  </table>`;
  h += `<div class="rpt-verdict ${chk.overallClass}"><div class="rv-ico">${badgeIco}</div><div class="rv-text"><b>종합 판정 · ${esc(chk.overall)}</b><span>배관 규정 체크 ${chk.total}항목 — 합격 ${chk.pass} · 주의 ${chk.warn} · 초과 ${chk.bad}</span></div></div>`;
  const kpis = [
    ['실내기', r ? `${r.indoor.length}대` : '-'], ['총 냉방용량', r ? `${TK.fmtNum(r.totalKw, 1)} kW` : '-'],
    ['추천 실외기', r ? `${r.odu.hp}HP · ${r.odu.kw}kW` : '-'], ['접속률', r ? `${r.ratio.toFixed(1)}%` : '-'],
    ['냉매배관(편도)', r ? `${(r.lengths.refTotal / 1000).toFixed(1)} m` : '-'], ['Y관', r ? `${r.yCount}개` : '-'],
    ['환기 ERV', d.vent && d.vent.result && d.vent.items.length ? `${d.vent.result.counts.erv}대 · ${d.vent.result.totalCmh}CMH` : '-'], ['추가 냉매', `${TK.fmtNum(chargeKg, 2)} kg`]
  ];
  h += `<div class="rpt-kpis">` + kpis.map(([k, v]) => `<div class="rk"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('') + `</div>`;
  h += `<div class="rpt-toc"><b>보고서 구성</b> ① 현장 개요·종합 판정 &nbsp; ② 장비 스케줄 &nbsp; ③ 평면 배치도 &nbsp; ④ 환기(ERV) &nbsp; ⑤ 슬리브·단면도 &nbsp; ⑥ 3D 조감도 &nbsp; ⑦ 배관 계통도 &nbsp; ⑧ 배선·제어 계통도 &nbsp; ⑨ 배관 규정 체크표 &nbsp; ⑩ 표준 설치 상세도 &nbsp; ⑪ 추가 냉매 계산서 &nbsp; ⑫ 견적 총괄표</div>`;
  h += `<div class="rpt-notice">⚠ ${esc(DS.DESIGN_NOTICE)}</div>`;
  h += `</div>${tbHtml('R-00', '표지 · 종합 설계 보고서')}</div></section>`;

  /* ① 현장 개요 */
  h += secStart('rpt-break') + `<h2>① 현장 개요 · 종합 판정</h2>`;
  if (r) {
    h += `<table class="rpt-tbl"><tr><th>항목</th><th>값</th><th>항목</th><th>값</th></tr>
      <tr><td>실내기 대수</td><td>${r.indoor.length}대</td><td>총 냉방용량</td><td>${TK.fmtNum(r.totalKw, 1)} kW (${TK.fmtNum(r.totalHP, 1)} HP 환산)</td></tr>
      <tr><td>추천 실외기</td><td>${r.odu.hp}HP (${r.odu.kw} kW)</td><td>접속률</td><td>${r.ratio.toFixed(1)}% — ${esc(r.ratioStatus)}</td></tr>
      <tr><td>주배관 방향</td><td>${r.dir === 'h' ? '가로 주배관' : '세로 주배관'}</td><td>실외기 설치 위치</td><td>${esc(V3.oduLocLabel(d.oduLoc))}</td></tr>
      <tr><td>냉매배관 (주배관 + 가지)</td><td>${(r.lengths.refMain / 1000).toFixed(1)} m + ${(r.lengths.refBranch / 1000).toFixed(1)} m = ${(r.lengths.refTotal / 1000).toFixed(1)} m</td><td>드레인 / 전원 / 통신</td><td>${(r.lengths.drain / 1000).toFixed(1)} m / ${(r.lengths.power / 1000).toFixed(1)} m / ${(r.lengths.comm / 1000).toFixed(1)} m</td></tr>
      <tr><td>Y관 분기관 / 유선 리모컨</td><td>${r.yCount}개 / ${r.remoteCount}개</td><td>중앙제어기</td><td>${r.indoor.length >= 4 ? '1식 (실내기 4대 이상 권장)' : '미권장 (4대 미만)'}</td></tr>
      <tr><td>ODU–IDU 수직 고저차</td><td>${Math.abs(Number(d.heights && d.heights.oduIdu) || 0).toFixed(1)} m</td><td>IDU–IDU 수직 고저차</td><td>${Math.abs(Number(d.heights && d.heights.iduIdu) || 0).toFixed(1)} m</td></tr>
      <tr><td>주배관 / 가지배관 경로</td><td colspan="3">ODU 입상 ${(V3.riserLength(r) / 1000).toFixed(1)} m + 트렁크 ${((r.lengths.refMain - V3.riserLength(r)) / 1000).toFixed(1)} m + 가지 ${(r.lengths.refBranch / 1000).toFixed(1)} m</td></tr>
    </table>`;
  } else h += `<div class="rpt-empty">자동 배관 설계 결과 없음 — ① 평면 배치에서 [⚙ 자동 배관 설계 실행] 후 다시 보고서를 생성하세요.</div>`;
  h += `<div class="rpt-small">※ ${esc(DS.DESIGN_NOTICE)}</div>` + secEnd('R-01', '현장 개요 · 종합 판정');

  /* ② 장비 스케줄 */
  h += secStart() + `<h2>② 장비 스케줄 (Equipment Schedule)</h2>`;
  if (sched.length) {
    h += `<table class="rpt-tbl"><tr><th>번호</th><th>실명</th><th>구분</th><th>타입</th><th class="r">정격 kW</th><th class="r">환산 HP</th><th>모델명</th><th class="r">액관</th><th class="r">가스관</th><th>드레인</th><th>전원</th><th class="r">참고 단가</th></tr>`;
    for (const rw of sched) h += `<tr><td>${esc(rw.no)}</td><td>${esc(rw.room)}</td><td>${esc(rw.kind)}</td><td>${esc(rw.type)}</td><td class="r">${TK.fmtNum(rw.kw, 1)}</td><td class="r">${TK.fmtNum(rw.hp, 1)}</td><td>${esc(rw.model || '-')}</td><td class="r">Φ${rw.liq}</td><td class="r">Φ${rw.gas}</td><td>${esc(rw.drain)}</td><td>${esc(rw.power)}</td><td class="r">${w(rw.price)}</td></tr>`;
    h += `</table>`;
    if (r) h += `<div class="rpt-small">부속: 유선 리모컨 ${r.remoteCount}개 · 중앙제어기 ${r.indoor.length >= 4 ? '1식 (권장)' : '—'} · Y관 ${r.yCount}개 · 실외기 위치 ${esc(V3.oduLocLabel(d.oduLoc))} · 장비 참고 단가 합계 ${w(sched.reduce((a, x) => a + x.price, 0))}원</div>`;
  } else h += `<div class="rpt-empty">장비 스케줄 없음 — 자동 배관 설계 실행 후 생성됩니다.</div>`;
  h += secEnd('R-02', '장비 스케줄');

  /* ③ 평면 배치도 */
  h += secStart('rpt-break') + `<h2>③ 평면 배치도 (Floor Plan · 제품 탑뷰)</h2>`;
  h += planImg ? `<img class="rpt-img" src="${planImg}" alt="평면 배치도"/>` : `<div class="rpt-empty">평면 배치도 없음 — 자동 배관 설계 실행 후 생성됩니다.</div>`;
  h += `<div class="rpt-small">화이트 탑뷰 제품 심볼(4WAY·2WAY·1WAY·원형(360)·덕트형·벽걸이·실외기 ODU) · ⬡ 육각 콜아웃(모델명/ID·HP·OAC-n) · 관경 번호 태그(1~6) + 매칭표 · 파랑 기류 화살표 · D:25A 드레인 규격 · Y자 분기관(Y1·Y2…)${d.labelMode === 'direct' ? ' · Φ 관경 직접 표기' : ''}</div>`;
  h += secEnd('R-03', '평면 배치도');

  /* ④ 환기(ERV) */
  h += secStart('rpt-break') + `<h2>④ 환기(ERV) 평면도 · 실별 풍량 계산</h2>`;
  h += ventImg ? `<img class="rpt-img" src="${ventImg}" alt="환기 ERV 평면도"/>` : `<div class="rpt-empty">환기 배치 없음 — ⑥ 환기·ERV 서브뷰에서 [🪄 환기 예시 배치]를 실행하세요.</div>`;
  const vr = d.vent && d.vent.result;
  if (vr && d.vent.items.length) {
    h += `<table class="rpt-tbl"><tr><th>실명</th><th class="r">면적(㎡)</th><th>용도(참고)</th><th class="r">인원</th><th class="r">필요 풍량(CMH)</th><th class="r">급기(SA)</th><th class="r">환기(RA)</th></tr>`;
    for (const rm of vr.rooms) h += `<tr><td>${esc(rm.name)}</td><td class="r">${rm.area}</td><td>${esc(rm.useLabel)}</td><td class="r">${rm.people}</td><td class="r"><b>${rm.cmh.toFixed(1)}</b></td><td class="r">${rm.sa}개</td><td class="r">${rm.ra}개</td></tr>`;
    h += `<tr class="rv-total"><td><b>합계</b></td><td colspan="3"></td><td class="r"><b>${vr.totalCmh} CMH</b></td><td class="r"><b>${vr.counts.sa}개</b></td><td class="r"><b>${vr.counts.ra}개</b></td></tr></table>`;
    h += `<div class="rpt-small">ERV: 추천 ${vr.rec.cmh} CMH × ${vr.rec.count}대 · 배치 ${vr.counts.erv}대 (${vr.capacity} CMH, 용량비 ${vr.ratio}%) · 루버 OA ${vr.counts.oa} · EA ${vr.counts.ea} · 덕트 합계 SA ${(vr.lengths.sa / 1000).toFixed(1)}m · RA ${(vr.lengths.ra / 1000).toFixed(1)}m · OA ${(vr.lengths.oa / 1000).toFixed(1)}m · EA ${(vr.lengths.ea / 1000).toFixed(1)}m</div>`;
  }
  h += `<div class="rpt-small">⚠ ${esc(VENT.VENT_NOTICE)}</div>` + secEnd('R-04', '환기(ERV) 평면도');

  /* ⑤ 슬리브 · 단면도 */
  h += secStart('rpt-break') + `<h2>⑤ 층 슬리브 평면도 · 표준 단면도 2종</h2>`;
  h += sleeveImg ? `<img class="rpt-img" src="${sleeveImg}" alt="슬리브 평면도 및 표준 단면도"/>` : `<div class="rpt-empty">슬리브 없음 — ⑦ 슬리브 서브뷰에서 [🪄 슬리브 자동 추출]을 실행하세요.</div>`;
  const sls = d.sleeves; const sst = SLEEVE.sleeveStats(sls);
  if (sst.total) {
    const datum = SLEEVE.datumOf(doc ? (doc.basePrims || doc.prims) : [], d);
    h += `<table class="rpt-tbl"><tr><th>번호</th><th>구분</th><th>용도</th><th>규격</th><th class="r">X(m)</th><th class="r">Y(m)</th><th>비고</th></tr>`;
    for (const it of sls.items) h += `<tr><td><b>${esc(it.no)}</b></td><td>${SLEEVE.sleeveTypeLabel(it.type)}</td><td>${esc(SLEEVE.sleeveUseMeta(it.use).label)}</td><td>${esc(it.spec)}</td><td class="r">${((it.x - datum.x0) / 1000).toFixed(2)}</td><td class="r">${((it.y - datum.y0) / 1000).toFixed(2)}</td><td>${esc(it.src || '')}</td></tr>`;
    h += `</table><div class="rpt-small">코어타공 ${sst.coreHoles}개소 · 방화실링 ${sst.fireSeals}개소 (자재 산출 자동 반영) · 기준선 (${datum.x0.toFixed(0)}, ${datum.y0.toFixed(0)}) 대비 좌표</div>`;
  }
  h += `<div class="rpt-small">⚠ ${esc(SLEEVE.SLEEVE_NOTICE)}</div>` + secEnd('R-05', '슬리브 평면도 · 표준 단면도');

  /* ⑥ 3D 조감도 */
  h += secStart('rpt-break') + `<h2>⑥ 3D 입체 조감도 (Isometric View)</h2>`;
  h += isoImg ? `<img class="rpt-img" src="${isoImg}" alt="3D 입체 조감도"/>` : `<div class="rpt-empty">3D 조감도 없음 — 에어컨·환기 배치 후 생성됩니다.</div>`;
  h += `<div class="rpt-small">무로고 화이트 인포그래픽 · 실내기/실외기 · 냉매 배관(블루) · 전열교환기(ERV) · 급기·외기(SA/OA 민트) · 환기·배기(RA/EA 오렌지) — 참고용 개념도·현장 실측 및 제조사 승인도 확인</div>`;
  h += secEnd('R-06', '3D 입체 조감도');

  /* ⑦ 배관 계통도 */
  h += secStart('rpt-break') + `<h2>⑦ 배관 계통도 (Piping Schematic)</h2>`;
  h += pipeImg ? `<img class="rpt-img" src="${pipeImg}" alt="배관 계통도"/>` : `<div class="rpt-empty">배관 계통도 없음 — 자동 배관 설계 실행 후 생성됩니다.</div>`;
  h += `<div class="rpt-small">각 선분의 라벨은 Φ액관/가스관 관경과 실제 구간 길이(m)를 나타냅니다. 입상 + 트렁크 + 가지배관 합계 = ${r ? (r.lengths.refTotal / 1000).toFixed(1) + ' m' : '-'}</div>` + secEnd('R-07', '배관 계통도');

  /* ⑧ 배선 계통도 */
  h += secStart('rpt-break') + `<h2>⑧ 배선·제어 계통도 (Wiring Schematic)</h2>`;
  h += wireImg ? `<img class="rpt-img" src="${wireImg}" alt="배선 제어 계통도"/>` : `<div class="rpt-empty">배선 계통도 없음 — 자동 배관 설계 실행 후 생성됩니다.</div>`;
  if (sp) {
    h += `<table class="rpt-tbl"><tr><th>구분</th><th>전원 / 선로</th><th>권장 전선 규격</th><th>추천 차단기 (참고)</th><th>비고</th></tr>
      <tr><td>실외기 ODU</td><td>3Ø 380V · ${sp.hp}HP (${TK.fmtNum(sp.totalKw, 1)}kW)</td><td>${sp.oduWire} (HP별 참고)</td><td>ELB ${sp.breaker}AT / 30mA</td><td>추정 입력전력 약 ${sp.inputKw}kW · 정격 약 ${sp.currentA}A (COP 3.2 참고)</td></tr>
      <tr><td>실내기 IDU</td><td>1Ø 220V · ${sp.n}대</td><td>${sp.iduWire}</td><td>${sp.iduBreaker}AT × ${sp.groups}회로</td><td>실내기 ${sp.iduPerGroup}대/회로 그룹 분기 (참고)</td></tr>
      <tr><td>통신/제어선</td><td>ODU ↔ IDU 전체 데이지체인</td><td>${sp.commWire}</td><td>—</td><td>차폐통신선 · 실내기 4대 이상 중앙제어기 권장</td></tr>
      <tr><td>유선 리모컨</td><td>실내기별 1개 · ${sp.n}개</td><td>${sp.remoteWire}</td><td>—</td><td>개별 유선리모컨 (참고)</td></tr>
    </table>`;
  }
  h += `<div class="rpt-small">⚠ ${esc(sp ? sp.note : '참고 규격 · 전기설비기술기준 현장 확인')} — 모든 전선·차단기 규격은 일반 VRF 참고치입니다.</div>` + secEnd('R-08', '배선·제어 계통도');

  /* ⑨ 배관 규정 체크표 */
  h += secStart('rpt-break') + `<h2>⑨ 배관 규정 체크표 (System Check)</h2>`;
  if (chk.total) {
    h += `<table class="rpt-tbl"><tr><th>No</th><th>점검 항목</th><th class="r">측정값</th><th>기준</th><th>판정</th><th>가장 먼 ID / 비고</th><th>계산식 · 해결 가이드</th></tr>`;
    chk.list.forEach((c, i) => {
      const b = V3.checkBadge(c.status);
      const val = c.unit === '대' ? String(c.value) : c.value.toFixed(1) + ' ' + c.unit;
      h += `<tr class="rv-${c.status}"><td>${i + 1}</td><td><b>${esc(c.label)}</b></td><td class="r"><b>${esc(val)}</b></td><td>${esc(c.limitText)}</td><td class="ctr"><b>${b.icon} ${b.text}</b></td><td>${esc(c.farId || '-')}</td><td class="small">${esc(c.formula)}<br/><span class="muted">${esc(c.guide)}</span></td></tr>`;
    });
    h += `</table>`;
    h += `<div class="rpt-verdict ${chk.overallClass} tiny"><div class="rv-ico">${badgeIco}</div><div class="rv-text"><b>${esc(chk.overall)}</b><span>합격 ${chk.pass} · 주의 ${chk.warn} · 초과 ${chk.bad} / 전체 ${chk.total}항목 (⚠️ 주의 = 기준의 90% 이상)</span></div></div>`;
  } else h += `<div class="rpt-empty">규정 체크 결과 없음 — 자동 배관 설계 실행 후 8개 항목을 자동 판정합니다.</div>`;
  h += secEnd('R-09', '배관 규정 체크표');

  /* ⑩ 표준 설치 상세도 */
  h += secStart('rpt-break') + `<h2>⑩ 표준 설치 상세도 4종 (도곽 포함)</h2>`;
  h += detailImg ? `<img class="rpt-img" src="${detailImg}" alt="표준 설치 상세도 4종"/>` : `<div class="rpt-empty">상세도 이미지 생성 실패 — ⑨ 상세도 서브뷰에서 확인하세요.</div>`;
  h += `<div class="rpt-small">4WAY 카세트 · 2WAY/1WAY 카세트 · 실외기(ODU) · 전열교환기(ERV) 표준 설치 상세도 (참고 치수 · 제조사 승인도 확인) · 도곽: 공사명 / 회사명 / 설계자 / 축척 / 작성일 / 도면번호 / 개정란</div>` + secEnd('R-10', '표준 설치 상세도');

  /* ⑪ 추가 냉매 계산서 */
  h += secStart() + `<h2>⑪ 추가 냉매 계산서 (Refrigerant Charge)</h2>`;
  h += `<table class="rpt-tbl"><tr><th>관경</th><th class="r">기준 (g/m)</th><th class="r">비율 (%)</th><th class="r">계통도 액관 길이 (m)</th><th class="r">충전량 (g)</th></tr>`;
  let sumLen = 0;
  for (const row of state.charge.rows) {
    const q = (Number(row.len) || 0) * (Number(row.gpm) || 0);
    sumLen += Number(row.len) || 0;
    if (!(Number(row.len) > 0) && !(agg.byDia[row.dia] > 0)) continue;
    h += `<tr><td><b>${esc(row.dia)}</b></td><td class="r">${TK.fmtNum(Number(row.gpm) || 0)}</td><td class="r">${TK.fmtNum(Number(row.ratio) || 0, 1)}</td><td class="r">${TK.fmtNum(Number(row.len) || 0, 1)}</td><td class="r">${TK.fmtNum(Math.round(q))}</td></tr>`;
  }
  h += `<tr class="rv-total"><td colspan="3"><b>합계 (R-410A 추가 충전량)</b></td><td class="r"><b>${TK.fmtNum(sumLen, 1)} m</b></td><td class="r"><b>${TK.fmtNum(chargeKg, 2)} kg</b></td></tr></table>`;
  h += `<div class="rpt-small">관경별 액관 길이는 배관 계통도(입상 + 트렁크 + 가지배관) 구간에서 자동 집계된 값입니다. g/m 계수는 일반 VRF 참고치 — 제조사 매뉴얼 기준을 확인하세요. (계통도 액관 합계 ${agg.total.toFixed(1)} m)</div>` + secEnd('R-11', '추가 냉매 계산서');

  /* ⑫ 견적 총괄표 */
  h += secStart('rpt-break') + `<h2>⑫ 견적 총괄표</h2>`;
  h += `<table class="rpt-tbl"><tr><th>항목</th><th class="r">금액 (원)</th></tr>
    <tr><td>자재비 합계 (에어컨 + 환기·슬리브 포함)</td><td class="r">${w(t.mat)}</td></tr>
    <tr><td>노무비 합계</td><td class="r">${w(t.labor)}</td></tr>
    <tr><td>경비 (식대 등)</td><td class="r">${w(t.expense)}</td></tr>
    ${dv.standCost > 0 ? `<tr><td>↳ 실외기 받침대 (자재·노무 합계 포함)</td><td class="r">${w(dv.standCost)}</td></tr>` : ''}
    ${dv.heavyCost > 0 ? `<tr><td>↳ 중장비 사용료 (양중·경비 포함)</td><td class="r">${w(dv.heavyCost)}</td></tr>` : ''}
    <tr><td><b>소계 (공급가액)</b></td><td class="r"><b>${w(t.subtotal)}</b></td></tr>
    <tr><td>부가세 (${t.vatRate}%)</td><td class="r">${w(t.vat)}</td></tr>
    <tr class="rv-total"><td><b>총 견적 금액 (VAT 포함)</b></td><td class="r"><b>${w(t.grand)} 원</b></td></tr>
  </table>`;
  h += `<div class="rpt-small">공종별 물량: 냉매배관 ${TK.fmtNum(dv.refPipe, 1)} m · 드레인 ${TK.fmtNum(dv.drainPipe, 1)} m · 전원 ${TK.fmtNum(dv.powerLen, 1)} m · 통신 ${TK.fmtNum(dv.commLen, 1)} m · 덕트 ${TK.fmtNum(dv.ductLen, 1)} m · 행거 ${TK.fmtNum(dv.hangerN)} 세트 · 받침대 ${TK.fmtNum(dv.standQty)}대 · 중장비 ${w(dv.heavyCost)}원 · 추가 냉매 ${TK.fmtNum(chargeKg, 2)} kg · 품목 ${tk.materials.length}건(환기·슬리브 포함)</div>`;
  h += `<div class="rpt-sign">위 설계·견적은 일반 VRF·환기 공학 기준 1차 설계 참고용입니다. 최종 시공·발주 전 제조사 공식 설계 프로그램과 현장 실측·전기설비기술기준 확인 후 확정됩니다.</div>`;
  h += `<div class="rpt-foot"><span>${esc(tbBase.company)} · DAONSOFT · 사업자등록번호 428-17-02859 · kiyoung762@gmail.com</span><span>에어산출 PRO v4.0 · 모든 도면은 브라우저 안에서만 처리 · GPL-3.0</span></div>`;
  h += secEnd('R-12', '견적 총괄표');
  h += `</div>`;
  $('printSheet').innerHTML = h;
}
/* ───────────────────── 다운로드 ───────────────────── */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* */ } }, 5000);
}

/* ───────────────────── 입력 바인딩 ───────────────────── */
function applyStateToStaticInputs() {
  const S = state.settings;
  $('vRef').value = S.vRef; $('vDrain').value = S.vDrain; $('wireSlack').value = S.wireSlack; $('outdoorExtra').value = S.outdoorExtra;
  ['refrigerant', 'insulation', 'drain', 'wire', 'misc'].forEach(k => { $('loss_' + k).value = S.loss[k]; });
  $('spacing').value = S.spacing; $('hangerMargin').value = S.hangerMargin;
  $('coreHoles').value = S.coreHoles; $('fireSeals').value = S.fireSeals;
  $('branchQty').value = (S.branchQty === null || S.branchQty === undefined) ? '' : S.branchQty;
  $('expenses').value = S.expenses; $('vatRate').value = S.vatRate;
  const site = state.site;
  $('siteName').value = site.name || ''; $('siteCustomer').value = site.customer || ''; $('siteAuthor').value = site.author || ''; $('siteDate').value = site.date || ''; $('siteMemo').value = site.memo || '';
  if ($('siteCompany')) $('siteCompany').value = site.company || '다온소프트';
  $('chargePrice').value = (state.prices.mat_charge && state.prices.mat_charge.mat) || 25000;
  // viewer options
  ['grid', 'dims', 'labels'].forEach(k => {
    const b = document.querySelector(`.v-btn[data-opt="${k}"]`); if (b) b.classList.toggle('on', !!state.viewer[k]);
  });
}

function numOr(v, dflt) { const n = parseFloat(v); return Number.isFinite(n) ? n : dflt; }

function bindEvents() {
  // 탭
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => activateTab(b.dataset.tab)));

  // 업로드
  const dz = $('dropzone'), fi = $('fileInput');
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
  fi.addEventListener('change', () => { const fs = [...(fi.files || [])]; fi.value = ''; if (fs.length === 1) handleFile(fs[0]); else if (fs.length > 1) handleFileList(fs, { multi: true }); });
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'dragend'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); const fs = e.dataTransfer && e.dataTransfer.files; if (fs && fs.length === 1) handleFile(fs[0]); else if (fs && fs.length > 1) handleFileList(fs, { multi: true }); });
  if ($('btnDirPick')) $('btnDirPick').addEventListener('click', () => $('dirInput').click());
  if ($('btnMultiPick')) $('btnMultiPick').addEventListener('click', () => $('multiInput').click());
  if ($('dirInput')) $('dirInput').addEventListener('change', () => { const fs = [...($('dirInput').files || [])]; $('dirInput').value = ''; if (fs.length) handleFileList(fs, { dir: true }); });
  if ($('multiInput')) $('multiInput').addEventListener('change', () => { const fs = [...($('multiInput').files || [])]; $('multiInput').value = ''; if (fs.length) handleFileList(fs, { multi: true }); });
  if ($('multiFileBox')) $('multiFileBox').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mload]'); if (!btn) return;
    const rec = multiFiles[Number(btn.dataset.mload)]; if (!rec) return;
    if (rec.kind === 'dxf' && rec.text) {
      try { loadDxfText(rec.text, { name: rec.path || rec.name, kind: 'dxf', byteLength: rec.size }); toast(`${rec.name} 도면을 불러왔습니다`, 1600); }
      catch (err) { setStatus('err', `❌ ${rec.name} 해석 실패: ${err.message}`, ''); }
    } else if (rec.file) { handleFile(rec.file); }
  });
  document.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', () => loadSample(b.dataset.sample)));
  $('btnDxf').addEventListener('click', downloadDxf);
  $('btnDxf2').addEventListener('click', downloadDxf);

  // 뷰어
  $('vZoomIn').addEventListener('click', () => viewer.zoom(1.25));
  $('vZoomOut').addEventListener('click', () => viewer.zoom(0.8));
  $('vFit').addEventListener('click', () => viewer.fit());
  document.querySelectorAll('.v-btn[data-opt]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.opt; state.viewer[k] = !state.viewer[k];
    b.classList.toggle('on', state.viewer[k]); viewer.setOption(k, state.viewer[k]); saveState();
  }));
  $('vPick').addEventListener('click', () => { if (viewer.pickMode) { stopPick(); } else { startPick(); } });
  $('vClearHl').addEventListener('click', () => clearHighlight());

  // 단위·축척
  $('unitSel').addEventListener('change', () => { state.settings.unit = $('unitSel').value; refresh(); });
  $('scaleSel').addEventListener('change', () => {
    const v = $('scaleSel').value;
    if (v === 'custom') { $('scaleCustomRow').hidden = false; $('scaleCustom').value = state.settings.scaleDen; $('scaleCustom').focus(); }
    else { state.settings.scaleDen = Number(v); $('scaleCustomRow').hidden = true; refresh(); }
  });
  $('scaleCustom').addEventListener('input', () => { const n = numOr($('scaleCustom').value, 1); state.settings.scaleDen = n > 0 ? n : 1; refresh(); });
  $('btnPick').addEventListener('click', startPick);
  $('btnApplyCalib').addEventListener('click', applyCalib);
  $('btnResetCalib').addEventListener('click', resetCalib);
  $('calibActual').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyCalib(); });

  // 매핑 모드
  document.querySelectorAll('#modeToggle .seg-btn').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // 그룹 목록: 클릭=하이라이트 / 드롭다운=공종
  $('groupList').addEventListener('click', (e) => {
    if (e.target.closest('select')) return;
    const eye = e.target.closest('[data-eye]');
    if (eye) {
      const k = eye.dataset.eye;
      if (hiddenKeys.has(k)) hiddenKeys.delete(k); else hiddenKeys.add(k);
      if (viewer) viewer.setHidden(hiddenKeys);
      renderGroupList();
      return;
    }
    const item = e.target.closest('.group-item'); if (!item) return;
    const key = item.dataset.key;
    if (highlightKey === key) clearHighlight(); else setHighlight(key);
  });
  $('groupList').addEventListener('change', (e) => {
    const sel = e.target.closest('select.disc'); if (!sel) return;
    const key = sel.dataset.key;
    state.assign[state.mode + '|' + key] = sel.value;
    highlightKey = key; if (viewer) viewer.setHighlight(key);
    refresh();
  });
  $('blockList').addEventListener('change', (e) => {
    const sel = e.target.closest('select.btype'); if (!sel) return;
    state.blockAssign[sel.dataset.name] = sel.value;
    refresh();
  });

  // 설정 입력 (동적 렌더만)
  const setNum = (id, fn) => $(id).addEventListener('input', () => { fn(numOr($(id).value, 0)); recompute(); });
  setNum('vRef', v => state.settings.vRef = Math.max(0, v));
  setNum('vDrain', v => state.settings.vDrain = Math.max(0, v));
  setNum('wireSlack', v => state.settings.wireSlack = Math.max(0, v));
  setNum('outdoorExtra', v => state.settings.outdoorExtra = Math.max(0, v));
  ['refrigerant', 'insulation', 'drain', 'wire', 'misc'].forEach(k => setNum('loss_' + k, v => state.settings.loss[k] = Math.max(0, v)));
  setNum('spacing', v => state.settings.spacing = v > 0 ? v : 0.2);
  setNum('hangerMargin', v => state.settings.hangerMargin = Math.max(0, v));
  setNum('coreHoles', v => state.settings.coreHoles = Math.max(0, Math.round(v)));
  setNum('fireSeals', v => state.settings.fireSeals = Math.max(0, Math.round(v)));
  setNum('expenses', v => state.settings.expenses = Math.max(0, v));
  setNum('vatRate', v => state.settings.vatRate = Math.max(0, v));
  $('branchQty').addEventListener('input', () => { const raw = $('branchQty').value.trim(); state.settings.branchQty = raw === '' ? null : Math.max(0, Math.round(numOr(raw, 0))); recompute(); });

  // 장비 수량 덮어쓰기
  $('equipBox').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-eq]'); if (!inp) return;
    const id = inp.dataset.eq;
    if (id === 'eq_branch') { state.settings.branchQty = inp.value === '' ? null : Math.max(0, Math.round(numOr(inp.value, 0))); $('branchQty').value = inp.value; }
    else if (inp.value === '') { delete state.settings.equipOverride[id]; }
    else state.settings.equipOverride[id] = Math.max(0, Math.round(numOr(inp.value, 0)));
    refresh();
  });

  // 냉매 계산기
  $('chargeBody').addEventListener('input', (e) => {
    const inp = e.target.closest('input[data-charge]'); if (!inp) return;
    const i = Number(inp.dataset.charge), f = inp.dataset.field;
    const v = Math.max(0, numOr(inp.value, 0));
    state.charge.rows[i][f] = v;
    recompute();
  });
  $('btnAutoDist').addEventListener('click', () => {
    if (!tk) { toast('도면을 불러온 뒤에 사용할 수 있습니다'); return; }
    const rows = state.charge.rows;
    let sumRatio = rows.reduce((s, r) => s + (Number(r.ratio) || 0), 0);
    if (!(sumRatio > 0)) { rows.forEach((r, i) => r.ratio = i < 3 ? [30, 40, 30][i] : 0); sumRatio = 100; }
    const total = tk.derived.refPipe;
    rows.forEach(r => { r.len = Math.round(total * (Number(r.ratio) || 0) / sumRatio * 10) / 10; });
    renderChargeBody(); recompute();
    toast(`냉매배관 총길이 ${TK.fmtNum(total, 1)} m를 비율대로 배분했습니다`);
  });
  $('btnChargeClear').addEventListener('click', () => { state.charge.rows.forEach(r => r.len = 0); renderChargeBody(); recompute(); });
  $('chargePrice').addEventListener('input', () => { const v = Math.max(0, numOr($('chargePrice').value, 0)); if (!state.prices.mat_charge) state.prices.mat_charge = { mat: 0, labor: 0 }; state.prices.mat_charge.mat = v; recompute(); syncPriceCell('mat_charge', 'mat', v); });

  // 현장 정보
  ['siteName', 'siteCustomer', 'siteAuthor', 'siteDate', 'siteMemo', 'siteCompany'].forEach(id => {
    if (!$(id)) return;
    const key = { siteName: 'name', siteCustomer: 'customer', siteAuthor: 'author', siteDate: 'date', siteMemo: 'memo', siteCompany: 'company' }[id];
    $(id).addEventListener('input', () => { state.site[key] = $(id).value; saveState(); renderQuoteSummary(); if (id === 'siteCompany') { renderDetails(); renderIso3d(); } });
  });

  // 단가표
  $('priceBody').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-pid]'); if (!inp) return;
    const id = inp.dataset.pid, f = inp.dataset.pf;
    const v = Math.max(0, numOr(inp.value, 0)); inp.value = v;
    if (!state.prices[id]) state.prices[id] = { mat: TK.ITEM_MAP[id].mat, labor: TK.ITEM_MAP[id].labor };
    state.prices[id][f] = v;
    if (id === 'mat_charge' && f === 'mat') syncChargePriceInput();
    recompute();
  });
  $('btnResetPrices').addEventListener('click', () => {
    state.prices = TK.defaultPrices(); renderPriceTable(); recompute(); syncChargePriceInput(); toast('기본 참고 단가로 되돌렸습니다');
  });

  // 내보내기
  $('btnXlsx').addEventListener('click', exportXlsx);
  $('btnCsv').addEventListener('click', exportCsv);
  $('btnPrint').addEventListener('click', doPrint);
  if ($('btnReport')) $('btnReport').addEventListener('click', doReport);

  // ── v3.0 설계 5서브뷰 ──
  document.querySelectorAll('#designSubSeg .seg-btn').forEach(b => b.addEventListener('click', () => setDesignSubview(b.dataset.sub)));
  if ($('btnGoSchematic')) $('btnGoSchematic').addEventListener('click', () => setDesignSubview('schematic'));
  if ($('btnGoCheck')) $('btnGoCheck').addEventListener('click', () => setDesignSubview('check'));
  if ($('designOduLoc')) $('designOduLoc').addEventListener('change', () => { designEnsure().oduLoc = $('designOduLoc').value; renderDesignUI(); });
  if ($('designHOduIdu')) $('designHOduIdu').addEventListener('input', () => { const d = designEnsure(); d.heights.oduIdu = Math.max(0, numOr($('designHOduIdu').value, 0)); if (d.subview === 'check') renderChecks(); });
  if ($('designHIduIdu')) $('designHIduIdu').addEventListener('input', () => { const d = designEnsure(); d.heights.iduIdu = Math.max(0, numOr($('designHIduIdu').value, 0)); if (d.subview === 'check') renderChecks(); });

  // ② 계통도: 새로고침 · PNG · 장비 호버/클릭 상세
  if ($('btnSchematicRefresh')) $('btnSchematicRefresh').addEventListener('click', () => { renderSchematic(); toast('계통도를 새로고침했습니다', 1200); });
  if ($('btnSchematicPng')) $('btnSchematicPng').addEventListener('click', exportSchematicPng);
  if ($('schematicWrap')) {
    $('schematicWrap').addEventListener('mouseover', (e) => {
      const g = e.target.closest ? e.target.closest('[data-eq]') : null; if (!g) return;
      const eq = g.getAttribute('data-eq'); if (schemInfo[eq]) showSchemDetail(eq, false);
    });
    $('schematicWrap').addEventListener('mouseleave', () => { const d = designEnsure(); showSchemDetail(d.schemSel && schemInfo[d.schemSel] ? d.schemSel : null, false); });
    $('schematicWrap').addEventListener('click', (e) => {
      const g = e.target.closest ? e.target.closest('[data-eq]') : null; if (!g) return;
      const eq = g.getAttribute('data-eq'); const d = designEnsure(); if (!schemInfo[eq]) return;
      showSchemDetail(d.schemSel === eq ? null : eq, true);
    });
  }

  // ③ 배선도
  if ($('btnWiringRefresh')) $('btnWiringRefresh').addEventListener('click', () => { renderWiring(); toast('배선도를 새로고침했습니다', 1200); });
  if ($('btnWiringPng')) $('btnWiringPng').addEventListener('click', exportWiringPng);

  // ④ 규정 체크: 카드 기준값 · 기준값 패널 · 되돌리기
  if ($('checkCards')) {
    $('checkCards').addEventListener('change', (e) => {
      const inp = e.target.closest('input[data-rule]'); if (!inp) return;
      const v = Math.max(0, numOr(inp.value, 0)); inp.value = v; setRule(inp.dataset.rule, v);
    });
  }
  for (const id in RULE_INPUTS) {
    const el = $(id); if (!el) continue;
    el.addEventListener('input', () => { const d = designEnsure(); d.rules[RULE_INPUTS[id]] = Math.max(0, numOr(el.value, 0)); renderChecks(); });
  }
  if ($('ruleMaxIdusAuto')) $('ruleMaxIdusAuto').addEventListener('change', () => { const d = designEnsure(); d.rules.maxIdusAuto = $('ruleMaxIdusAuto').checked; renderChecks(); });
  if ($('btnRulesReset')) $('btnRulesReset').addEventListener('click', () => { const d = designEnsure(); d.rules = V3.defaultRules(); renderChecks(); toast('규정 기준값을 기본 참고 기준으로 되돌렸습니다', 1600); });

  // ⑤ 부하·장비
  if ($('btnRoomAdd')) $('btnRoomAdd').addEventListener('click', () => { addRoom(); toast('실을 추가했습니다 — 면적·용도를 입력하세요', 1400); });
  if ($('btnRoomPreset')) $('btnRoomPreset').addEventListener('click', () => {
    const d = designEnsure(); d.rooms = []; d.roomSeq = 0;
    addRoom({ name: '대회의실', area: 45, use: 'meeting', height: 2.7 });
    addRoom({ name: '사무실', area: 60, use: 'office', height: 2.7 });
    addRoom({ name: '매장', area: 35, use: 'retail', height: 3.0 });
    addRoom({ name: '카페', area: 25, use: 'cafe', height: 2.7 });
    toast('예시 실 4개를 넣었습니다', 1500);
  });
  if ($('btnRoomFromPlan')) $('btnRoomFromPlan').addEventListener('click', () => {
    const d = designEnsure(); const ind = d.items.filter(i => i.kind === 'indoor');
    if (!ind.length) { toast('① 평면 배치에 실내기가 먼저 배치되어야 합니다', 1800); return; }
    d.rooms = []; d.roomSeq = 0;
    ind.forEach((it, i) => {
      const m = d.equipMeta[it.id] || {};
      addRoom({ name: m.room || `실 ${i + 1}`, area: Math.max(1, Math.round((Number(it.kw) || 0) * 1000 / 145 * 10) / 10), use: 'office', height: 2.7 });
    });
    toast(`배치된 실내기 ${ind.length}대에서 실 목록을 가져왔습니다`, 1800);
  });
  if ($('btnLoadApply')) $('btnLoadApply').addEventListener('click', applyLoadToPlan);
  if ($('loadBody')) {
    $('loadBody').addEventListener('input', (e) => {
      const inp = e.target.closest('[data-rf]'); if (!inp) return;
      const tr = inp.closest('tr[data-ri]'); if (!tr) return;
      const i = Number(tr.dataset.ri); const d = designEnsure(); const r = d.rooms[i]; if (!r) return;
      const f = inp.dataset.rf;
      if (f === 'name') r.name = inp.value;
      else if (f === 'area') r.area = Math.max(0, numOr(inp.value, 0));
      else if (f === 'height') r.height = Math.max(1, numOr(inp.value, 2.7));
      else if (f === 'wm2') r.wm2 = Math.max(0, numOr(inp.value, 0));
      if (['area', 'height', 'wm2'].includes(f)) updateLoadRow(i);
    });
    $('loadBody').addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-rf]'); if (!sel) return;
      const tr = sel.closest('tr[data-ri]'); if (!tr) return;
      const i = Number(tr.dataset.ri); const d = designEnsure(); if (!d.rooms[i]) return;
      if (sel.dataset.rf === 'unit') { d.rooms[i].unit = sel.value; renderLoad(); }
      else if (sel.dataset.rf === 'use') { d.rooms[i].use = sel.value; renderLoad(); }
      else if (sel.dataset.rf === 'type') { d.rooms[i].type = sel.value; renderLoad(); }
    });
    $('loadBody').addEventListener('click', (e) => {
      const del = e.target.closest('[data-room-del]'); if (!del) return;
      const i = Number(del.dataset.roomDel); const d = designEnsure();
      d.rooms.splice(i, 1); renderLoad();
    });
  }
  if ($('equipSchedBody')) {
    $('equipSchedBody').addEventListener('input', (e) => {
      const inp = e.target.closest('input[data-ef]'); if (!inp) return;
      const d = designEnsure(); const key = inp.dataset.key;
      if (!d.equipMeta[key]) d.equipMeta[key] = {};
      d.equipMeta[key][inp.dataset.ef] = inp.value;
    });
  }
  if ($('btnChargeFromDesign')) $('btnChargeFromDesign').addEventListener('click', () => applySchematicToCharge(false));

  // ── 자동 설계 도구 (v2.0) ──
  document.querySelectorAll('#designToolSeg .seg-btn').forEach(b => b.addEventListener('click', () => { const d = designEnsure(); d.tool = b.dataset.tool; renderDesignUI(); }));
  $('designType').addEventListener('change', () => { designEnsure().indoorType = $('designType').value; renderDesignUI(); });
  if ($('designTypeBar')) $('designTypeBar').addEventListener('click', (e) => {
    const b = e.target.closest('.ptype-btn'); if (!b) return;
    const d = designEnsure(); const tp = b.dataset.type;
    if (tp === 'odu') { d.tool = 'outdoor'; }
    else { d.tool = 'indoor'; d.indoorType = tp; }
    renderDesignUI();
  });
  if ($('pipeLabelSeg')) $('pipeLabelSeg').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    const d = designEnsure(); d.labelMode = b.dataset.mode === 'direct' ? 'direct' : 'cad';
    if (viewer) viewer.draw();
    renderDesignUI();
    toast(d.labelMode === 'cad' ? '관경 표기: 현장 번호 태그 (CAD)' : '관경 표기: Φ 관경 직접 표기', 1400);
  });
  $('designKw').addEventListener('change', () => { designEnsure().indoorKw = Number($('designKw').value); });
  $('designTrunkDir').addEventListener('change', () => {
    const d = designEnsure(); d.trunkDir = $('designTrunkDir').value;
    if (d.result) { designRun(true); if (d.result) toast('주배관 방향: ' + (d.result.dir === 'h' ? '가로 주배관' : '세로 주배관'), 1600); }
    else renderDesignUI();
  });
  $('btnDesignExample').addEventListener('click', () => {
    if (!doc) { toast('먼저 도면을 불러와 주세요'); return; }
    const d = designEnsure(); designSnapshot();
    if (d.applied) revertDesignApplied();
    d.items = DS.suggestExample(doc.baseParsed, viewer.bbox);
    d.result = null; d.applied = false; d.selId = null; d.equipMeta = {}; d.schemSel = null;
    d.fitStamp = (d.fitStamp || 0) + 1;
    viewer.design = d; viewer.designResult = null;
    viewer.bbox = designViewBBox(); viewer.fit();
    renderDesignUI();
    const n = d.items.filter(i => i.kind === 'indoor').length;
    toast(`🪄 예시 배치 완료 — 실내기 ${n}대 + 실외기 1대. 이제 [⚙ 자동 배관 설계 실행]!`, 2600);
  });
  $('btnDesignRun').addEventListener('click', () => designRun(false));
  $('btnDesignUndo').addEventListener('click', () => {
    const d = designEnsure(); if (!d.undo.length) { toast('되돌릴 작업이 없습니다'); return; }
    const snap = JSON.parse(d.undo.pop());
    const wasApplied = d.applied;
    d.items = snap.items; d.trunkDir = snap.trunkDir; if (snap.equipMeta) d.equipMeta = snap.equipMeta;
    if (d.result) { const r = DS.computeRouting(d.items, { trunkDir: d.trunkDir }); d.result = r.error ? null : r; }
    d.applied = false;
    if (wasApplied && d.result) applyDesignToParsed(true);
    else { if (wasApplied) revertDesignApplied(); viewer.setDesign(d, d.result); renderDesignUI(); }
    toast('↶ 되돌렸습니다', 1200);
  });
  $('btnDesignClear').addEventListener('click', () => {
    const d = designEnsure(); if (!d.items.length) return;
    designSnapshot(); if (d.applied) revertDesignApplied();
    d.items = []; d.result = null; d.applied = false; d.selId = null;
    viewer.setDesign(d, null); renderDesignUI(); toast('배치를 전체 초기화했습니다', 1400);
  });
  $('btnDesignApply').addEventListener('click', () => { applyDesignToParsed(false); });
  $('btnDesignDxf').addEventListener('click', exportDesignDxf);
  $('btnDesignPng').addEventListener('click', exportDesignPng);
  $('designList').addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-df]'); if (!sel) return;
    const d = designEnsure(); const it = d.items.find(x => x.id === sel.dataset.id); if (!it) return;
    designSnapshot();
    if (sel.dataset.df === 'type') it.type = sel.value;
    if (sel.dataset.df === 'kw') it.kw = Number(sel.value);
    finishDesignEdit();
  });
  $('designList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]'); const d = designEnsure();
    if (del) { designSnapshot(); d.items = d.items.filter(x => x.id !== del.dataset.del); if (d.selId === del.dataset.del) d.selId = null; finishDesignEdit(); return; }
    const item = e.target.closest('.design-item');
    if (item && !e.target.closest('select')) { d.selId = item.dataset.id; viewer.setDesignSel(d.selId); renderDesignList(); }
  });

  // ── 실외기 받침대 · 중장비 양중 (v2.0) ──
  $('standType').addEventListener('change', () => { state.settings.oduStand.type = $('standType').value; recompute(); });
  $('standQty').addEventListener('input', () => { const raw = $('standQty').value.trim(); state.settings.oduStand.qty = raw === '' ? null : Math.max(0, Math.round(numOr(raw, 0))); recompute(); });
  $('heavyBody').addEventListener('input', (e) => {
    const qi = e.target.closest('input[data-heavy]');
    if (qi) { state.settings.heavy[qi.dataset.heavy] = Math.max(0, Math.round(numOr(qi.value, 0))); recompute(); return; }
    const pi = e.target.closest('input[data-hp]');
    if (pi) {
      const id = pi.dataset.hp, v = Math.max(0, numOr(pi.value, 0));
      if (!state.prices[id]) state.prices[id] = { mat: TK.ITEM_MAP[id].mat, labor: TK.ITEM_MAP[id].labor };
      state.prices[id].mat = v; recompute(); syncPriceCell(id, 'mat', v);
    }
  });
  $('heavyBody').addEventListener('change', (e) => {
    const pi = e.target.closest('input[data-hp]'); if (pi) pi.value = Math.max(0, numOr(pi.value, 0));
  });

  // ── v4.0 환기(ERV) ──
  if ($('ventToolSeg')) $('ventToolSeg').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    const d = designEnsure(); d.vent.tool = b.dataset.vtool || 'pan';
    renderVentUI();
    if (viewer) viewer.draw();
    const tips = { pan: '이동/팬', erv: 'ERV 본체 — 도면을 클릭해 위치 지정(1대)', sa: '급기(SA) 디퓨저 — 도면을 클릭해 추가', ra: '환기(RA) 디퓨저 — 도면을 클릭해 추가', oa: '외기(OA) 루버 — 외벽 위치 클릭', ea: '배기(EA) 루버 — 외벽 위치 클릭', delete: '삭제할 환기 장비 클릭' };
    toast('환기 도구: ' + tips[d.vent.tool], 1200);
  });
  if ($('btnVentExample')) $('btnVentExample').addEventListener('click', () => {
    if (!doc) { toast('먼저 도면을 불러와 주세요'); return; }
    const d = designEnsure();
    const res = VENT.suggestVent(d, doc.baseParsed || doc.parsed, doc.basePrims || doc.prims);
    d.vent.items = res.items; d.vent.rooms = res.rooms; d.vent.ervModel = null; d.vent.tool = 'pan'; d.vent.selId = null;
    ventRecalc(); refresh(); renderIso3d();
    toast(`🪄 환기 예시 배치 완료 — ERV ${res.rec.cmh}CMH × ${res.rec.count}대 추천 · 디퓨저/루버 자동 배치`, 2800);
  });
  if ($('btnVentRecalc')) $('btnVentRecalc').addEventListener('click', () => { ventRecalc(); refresh(); renderIso3d(); toast('환기 풍량·덕트 라인을 다시 계산했습니다', 1400); });
  if ($('btnVentClear')) $('btnVentClear').addEventListener('click', () => { const d = designEnsure(); d.vent.items = []; d.vent.result = null; refresh(); renderIso3d(); toast('환기 배치를 초기화했습니다', 1400); });
  if ($('ventErvModel')) $('ventErvModel').addEventListener('change', () => {
    const d = designEnsure(); const v = d.vent; const val = $('ventErvModel').value;
    v.ervModel = val ? Number(val) : null;
    const erv = v.items.find(i => i.kind === 'erv');
    if (erv) erv.cmh = v.ervModel || (v.result && v.result.rec.cmh) || 350;
    ventRecalc(); refresh(); renderIso3d();
    toast(v.ervModel ? `ERV 모델을 ${v.ervModel} CMH로 변경했습니다` : 'ERV 모델을 자동 추천으로 되돌렸습니다', 1400);
  });
  if ($('ventMergeSel')) $('ventMergeSel').addEventListener('change', () => {
    const d = designEnsure(); d.vent.merged = $('ventMergeSel').value === '1';
    refresh(); toast(d.vent.merged ? '환기 자재를 에어컨 산출에 합산합니다' : '환기 자재를 산출에서 분리했습니다', 1600);
  });
  if ($('ventRoomBody')) $('ventRoomBody').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-vrf]'); if (!inp) return;
    const tr = inp.closest('tr[data-vri]'); if (!tr) return;
    const i = Number(tr.dataset.vri); const d = designEnsure(); const room = d.vent.rooms[i]; if (!room) return;
    const f = inp.dataset.vrf;
    if (f === 'name') room.name = inp.value;
    else if (f === 'area') room.area = Math.max(0, numOr(inp.value, 0));
    else if (f === 'people') room.people = inp.value === '' ? '' : Math.max(0, numOr(inp.value, 0));
    else if (f === 'use') room.use = inp.value;
    ventRecalc(); refresh(); renderIso3d();
  });
  if ($('ventList')) {
    $('ventList').addEventListener('click', (e) => {
      const del = e.target.closest('[data-vdel]'); if (!del) return;
      const d = designEnsure(); d.vent.items = d.vent.items.filter(i => i.id !== del.dataset.vdel);
      ventRecalc(); refresh(); renderIso3d();
    });
    $('ventList').addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-verv]'); if (!sel) return;
      const d = designEnsure(); const it = d.vent.items.find(x => x.id === sel.dataset.verv); if (!it) return;
      it.cmh = Number(sel.value); d.vent.ervModel = it.cmh;
      ventRecalc(); refresh(); renderIso3d();
    });
  }
  if ($('btnVentPng')) $('btnVentPng').addEventListener('click', exportVentPng);

  // ── v4.0 슬리브 ──
  if ($('sleeveToolSeg')) $('sleeveToolSeg').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    const d = designEnsure(); d.sleeves.tool = b.dataset.stool || 'pan'; if (d.sleeves.tool !== 'move') d.sleeves.selectedId = null;
    renderSleeveUI();
    if (viewer) viewer.draw();
    const tips = { pan: '이동/팬', add: '슬리브 추가 — 도면을 클릭', move: '이동 — 대상 클릭 후 새 위치 클릭', delete: '삭제 — 대상 클릭' };
    toast('슬리브 도구: ' + tips[d.sleeves.tool], 1200);
  });
  if ($('btnSleeveAuto')) $('btnSleeveAuto').addEventListener('click', () => {
    if (!doc) { toast('먼저 도면을 불러와 주세요'); return; }
    const d = designEnsure();
    if (!d.vent.result && d.vent.items.length) ventRecalc();
    const items = SLEEVE.autoExtractSleeves(d);
    refresh();
    if (!items.length) toast('자동 추출할 슬리브 위치가 없습니다 — ① 평면 배치(ODU) 또는 ⑥ 환기 배치(OA/EA 루버)를 먼저 실행하세요', 2800);
    else toast(`🪄 슬리브 ${items.length}개소 자동 추출 — ${items.map(i => i.no + '(' + i.spec + ')').join(' · ')}`, 3000);
  });
  if ($('btnSleeveClear')) $('btnSleeveClear').addEventListener('click', () => { const d = designEnsure(); d.sleeves = SLEEVE.freshSleeveState(); refresh(); toast('슬리브를 초기화했습니다', 1400); });
  if ($('sleeveBody')) {
    $('sleeveBody').addEventListener('change', (e) => {
      const inp = e.target.closest('[data-sf]'); if (!inp) return;
      const tr = inp.closest('tr[data-si]'); if (!tr) return;
      const d = designEnsure(); const it = d.sleeves.items.find(x => x.id === tr.dataset.si); if (!it) return;
      const datum = SLEEVE.datumOf(doc ? (doc.basePrims || doc.prims) : [], d);
      const f = inp.dataset.sf;
      if (f === 'type') it.type = inp.value;
      else if (f === 'use') it.use = inp.value;
      else if (f === 'spec') it.spec = inp.value;
      else if (f === 'xm') it.x = Math.round(datum.x0 + numOr(inp.value, 0) * 1000);
      else if (f === 'ym') it.y = Math.round(datum.y0 + numOr(inp.value, 0) * 1000);
      refresh();
    });
    $('sleeveBody').addEventListener('click', (e) => {
      const del = e.target.closest('[data-sdel]'); if (!del) return;
      const d = designEnsure(); d.sleeves.items = d.sleeves.items.filter(i => i.id !== del.dataset.sdel);
      if (d.sleeves.selectedId === del.dataset.sdel) d.sleeves.selectedId = null;
      refresh();
    });
  }
  if ($('btnSleevePng')) $('btnSleevePng').addEventListener('click', exportSleevePng);

  // ── v4.0 3D 조감도 ──
  if ($('isoYaw')) $('isoYaw').addEventListener('input', () => { const d = designEnsure(); d.iso3d.yaw = Number($('isoYaw').value) || 0; renderIso3d(); });
  if ($('isoZoom')) $('isoZoom').addEventListener('input', () => { const d = designEnsure(); d.iso3d.zoom = Math.max(0.5, Math.min(2, numOr($('isoZoom').value, 1))); renderIso3d(); });
  if ($('isoThemeSeg')) $('isoThemeSeg').addEventListener('click', (e) => { const b = e.target.closest('.seg-btn'); if (!b) return; const d = designEnsure(); d.iso3d.theme = b.dataset.theme === 'dark' ? 'dark' : 'white'; renderIso3d(); });
  if ($('isoAcOn')) $('isoAcOn').addEventListener('change', () => { const d = designEnsure(); d.iso3d.showAc = $('isoAcOn').checked; renderIso3d(); });
  if ($('isoVentOn')) $('isoVentOn').addEventListener('change', () => { const d = designEnsure(); d.iso3d.showVent = $('isoVentOn').checked; renderIso3d(); });
  if ($('btnIsoPng')) $('btnIsoPng').addEventListener('click', exportIsoPng);

  // ── v4.0 상세도 · 도곽 ──
  const tbBind = (id, key) => { const el = $(id); if (!el) return; el.addEventListener('change', () => { state.tb[key] = el.value; saveState(); renderDetails(); renderIso3d(); }); };
  tbBind('tbCompany', 'company'); tbBind('tbDesigner', 'designer'); tbBind('tbScale', 'scale'); tbBind('tbPrefix', 'prefix');
  if ($('btnDetailsPng')) $('btnDetailsPng').addEventListener('click', exportDetailsPng);

  // ── v4.0 내부 실행내역서 ──
  const exRateBind = (id, key) => { const el = $(id); if (!el) return; el.addEventListener('input', () => { state.exec.rates[key] = Math.max(0, Math.min(200, numOr(el.value, 0))); recompute(); }); };
  exRateBind('execMatRate', 'material'); exRateBind('execLaborRate', 'labor'); exRateBind('execExpenseRate', 'expense');
  if ($('execBody')) $('execBody').addEventListener('change', (e) => {
    const inp = e.target.closest('input[data-xid]'); if (!inp) return;
    const id = inp.dataset.xid, f = inp.dataset.xf;
    if (!state.exec.overrides[id]) state.exec.overrides[id] = {};
    if (inp.value === '') delete state.exec.overrides[id][f];
    else state.exec.overrides[id][f] = Math.max(0, numOr(inp.value, 0));
    if (!Object.keys(state.exec.overrides[id]).length) delete state.exec.overrides[id];
    recompute();
  });
  if ($('btnExecReset')) $('btnExecReset').addEventListener('click', () => { state.exec = EX.defaultExec(); recompute(); toast('기본 실행율(자재 78% · 노무 82% · 실비 100%)로 되돌렸습니다', 1800); });
  if ($('btnExecXlsx')) $('btnExecXlsx').addEventListener('click', exportExecXlsx);
  if ($('btnExecPrint')) $('btnExecPrint').addEventListener('click', doExecPrint);

  // 설계 캔버스 클릭 (배치·삭제)
  viewer.onClick = onDesignClick;
  viewer.overlayDraw = (ctx, tf, vw, opt) => {
    if (!design || curTab !== 'design') return;
    const d = designEnsure();
    if (d.subview === 'vent') VENT.drawVentCanvas(ctx, tf, d, d.vent, { fontPx: opt && opt.fontPx || 10.5 });
    else if (d.subview === 'sleeve') SLEEVE.drawSleeveCanvas(ctx, tf, d, { prims: doc ? (doc.basePrims || doc.prims) : [], fontPx: opt && opt.fontPx || 10.5 });
  };

  // 모달
  const openModal = (id) => { $(id).hidden = false; };
  $('btnLicense').addEventListener('click', () => openModal('modalLicense'));
  $('btnLicense2').addEventListener('click', () => openModal('modalLicense'));
  $('btnHelp').addEventListener('click', () => openModal('modalHelp'));
  document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal').forEach(m => m.hidden = true); });
}

function syncPriceCell(id, field, val) {
  const inp = document.querySelector(`#priceBody input[data-pid="${id}"][data-pf="${field}"]`);
  if (inp && Number(inp.value) !== Number(val)) inp.value = val;
}

function setHighlight(key) {
  highlightKey = key;
  if (viewer) viewer.setHighlight(key);
  $('vClearHl').hidden = !key;
  document.querySelectorAll('#groupList .group-item').forEach(el => el.classList.toggle('sel', el.dataset.key === key));
  if (key) toast('도면에서 선택한 그룹을 밝게 강조했습니다', 1600);
}
function clearHighlight() {
  highlightKey = null; if (viewer) viewer.setHighlight(null);
  $('vClearHl').hidden = true;
  document.querySelectorAll('#groupList .group-item').forEach(el => el.classList.remove('sel'));
}

/* ───────────────────── 시작 ───────────────────── */
function init() {
  state = loadState();
  viewer = new CadViewer($('cad'));
  viewer.setMode(state.mode);
  viewer.setOption('grid', state.viewer.grid); viewer.setOption('dims', state.viewer.dims); viewer.setOption('labels', state.viewer.labels);
  viewer.onPick = onPick;

  applyStateToStaticInputs();
  // 설계 냉방용량 프리셋 옵션
  const kwSel = $('designKw');
  if (kwSel) kwSel.innerHTML = DS.KW_PRESETS.map(k => `<option value="${k.kw}" ${k.kw === 5.2 ? 'selected' : ''}>${k.kw.toFixed(1)} kW (≈${k.pyeong}평)</option>`).join('');
  bindEvents();
  renderStructural();
  renderDynamic();
  renderUnitUI();
  document.querySelectorAll('.pt-ico[data-ico]').forEach(el => { el.innerHTML = productMiniSvg(el.dataset.ico, { cls: 'pt-svg' }); });
  $('viewerEmpty').hidden = false;
  applyDesignSubviewUI('plan');
  activateTab('upload');   // 뷰어 카드를 ① 도면·업로드 슬롯으로 이동

  // 디버그/검증용 핸들 (읽기 전용 상태 + 테스트 보조)
  window.__air = {
    version: '4.0.0',
    getState() {
      return {
        ready: !!doc, mode: state.mode, tab: curTab,
        file: doc ? doc.name : null, kind: doc ? doc.kind : null,
        dxfReady: !!(doc && doc.dxfBytes),
        entityCount: doc ? doc.parsed.entities.length : 0,
        baseEntityCount: doc ? doc.baseParsed.entities.length : 0,
        layerCount: doc ? Object.keys(doc.parsed.layers).length : 0,
        blockCount: doc ? Object.keys(doc.parsed.blocks).length : 0,
        groups: tk ? tk.groups.map(g => ({ key: g.key, name: g.name, disc: g.disc, lenM: Math.round(g.len * tk.metersPerUnit * 1000) / 1000, count: g.count, bends: g.bends, hex: g.hex, blocks: g.blocks })) : [],
        blocks: tk ? tk.blocks.map(b => ({ name: b.name, count: b.count, type: b.type })) : [],
        equipment: tk ? { ...tk.equipment.qty, indoorTotal: tk.equipment.indoorTotal, branchAuto: tk.equipment.branchAuto } : null,
        derived: tk ? tk.derived : null,
        totals: tk ? tk.totals : null,
        materials: tk ? tk.materials.map(r => ({ id: r.id, name: r.name, unit: r.unit, pure: r.pure, loss: r.loss, qty: r.qty, matAmt: r.matAmt, laborAmt: r.laborAmt })) : [],
        metersPerUnit: mpu(),
        calib: state.settings.calib,
        engineReady: !!engine.lib,
        highlight: highlightKey,
        stand: { ...(state.settings.oduStand || {}) },
        heavy: { ...(state.settings.heavy || {}) },
        designApplied: !!(design && design.applied),
        designCount: design ? design.items.length : 0
      };
    },
    designState() {
      const d = designEnsure(); const r = d.result;
      const checks = V3.computeSystemChecks(d, r);
      const agg = (r && !r.error) ? V3.aggregateLiquidByDia(r) : null;
      return {
        items: d.items.map(i => ({ ...i })), tool: d.tool, indoorType: d.indoorType, trunkDir: d.trunkDir, applied: d.applied, selId: d.selId, labelMode: d.labelMode || 'cad',
        subview: d.subview, oduLoc: d.oduLoc, heights: { ...d.heights }, rules: { ...d.rules },
        equipMeta: JSON.parse(JSON.stringify(d.equipMeta || {})),
        rooms: d.rooms.map(x => ({ ...x })), loadSummary: V3.computeLoadSummary(d.rooms),
        checks, liquidByDia: agg,
        equipSchedule: V3.buildEquipmentSchedule({ design: d, result: r, prices: state.prices }),
        schemInfoKeys: Object.keys(schemInfo),
        result: (r && !r.error) ? {
          dir: r.dir, T: r.T, totalKw: r.totalKw, totalHP: r.totalHP, rec: r.rec,
          orthoOk: (() => {
            const all = [...r.routes.refMain, ...r.routes.refBranch, ...r.routes.drain, ...r.routes.power, ...r.routes.comm];
            for (const p of all) for (let i = 1; i < p.length; i++) { const dx = Math.abs(p[i].x - p[i - 1].x), dy = Math.abs(p[i].y - p[i - 1].y); if (dx > 1e-6 && dy > 1e-6) return false; }
            return true;
          })(),
          ratio: Math.round(r.ratio * 10) / 10, ratioStatus: r.ratioStatus,
          yCount: r.yCount, yJoints: r.yJoints.map(y => ({ x: y.x, y: y.y, u: y.u, label: y.label })), remoteCount: r.remoteCount,
          lengths: Object.fromEntries(Object.entries(r.lengths).map(([k, v]) => [k, Math.round(v * 10) / 10])),
          labels: r.labels.map(l => ({ text: l.text, liq: l.liq, gas: l.gas, kind: l.kind, cap: l.cap, x: l.x, y: l.y })),
          segs: r.segs.map(s => ({ a: s.a, b: s.b, len: Math.round(s.len), cap: s.cap, liq: s.dia.liq, gas: s.dia.gas })),
          schedule: r.schedule.map(s => ({ kind: s.kind, len: Math.round(s.len), cap: s.cap, liq: s.dia.liq, gas: s.dia.gas })),
          branches: r.branches.map(b => ({ id: b.id, idx: b.idx, bu: b.bu, u: b.u, vEdge: b.vEdge, kw: b.kw, len: Math.round(b.len), liq: b.dia.liq, gas: b.dia.gas })),
          odu: r.odu, indoor: r.indoor, notice: r.notice
        } : null
      };
    },
    loadSample, setMode, activateTab, setSubview: setDesignSubview,
    ventState() {
      const d = designEnsure(); const v = d.vent; const r = v.result;
      return {
        items: v.items.map(i => ({ ...i })), tool: v.tool, ervModel: v.ervModel, merged: v.merged !== false,
        rooms: (r ? r.rooms : v.rooms).map(x => ({ ...x })),
        counts: r ? { ...r.counts } : null, totalCmh: r ? r.totalCmh : 0, rec: r ? r.rec : null,
        capacity: r ? r.capacity : 0, ratio: r ? r.ratio : 0,
        lengths: r ? { ...r.lengths } : null, ductByDia: r ? { ...r.ductByDia } : null,
        routes: r ? {
          sa: r.routes.sa.polys.length, ra: r.routes.ra.polys.length, oa: r.routes.oa.polys.length, ea: r.routes.ea.polys.length,
          ortho: (() => {
            let ok = true;
            for (const k of ['sa', 'ra', 'oa', 'ea']) for (const p of r.routes[k].polys) for (let i = 1; i < p.length; i++) {
              const dx = Math.abs(p[i].x - p[i - 1].x), dy = Math.abs(p[i].y - p[i - 1].y);
              if (dx > 1e-6 && dy > 1e-6) ok = false;
            }
            return ok;
          })()
        } : null,
        labels: r ? r.labels.map(l => l.text) : [],
        canvas: !!document.querySelector('#viewerSlotVent canvas')
      };
    },
    sleeveState() {
      const d = designEnsure(); const s = d.sleeves; const datum = SLEEVE.datumOf(doc ? (doc.basePrims || doc.prims) : [], d);
      return { items: s.items.map(i => ({ ...i })), tool: s.tool, selectedId: s.selectedId, stats: SLEEVE.sleeveStats(s), datum, sectionsSvg: !!document.querySelector('#sleeveSections svg'), rows: document.querySelectorAll('#sleeveBody tr[data-si]').length };
    },
    isoState() {
      const d = designEnsure(); const svg = document.querySelector('#isoWrap svg');
      return { opt: { ...d.iso3d }, svg: !!svg, svgLen: svg ? svg.outerHTML.length : 0, whiteBg: svg ? svg.outerHTML.includes('#F8FAFC') : false };
    },
    isoBuildSvg(opt) { return ISO.buildIsoSvg({ prims: doc ? (doc.basePrims || doc.prims) : [], design: designEnsure(), opt: { ...designEnsure().iso3d, ...(opt || {}) }, meta: isoMeta() }); },
    detailsState() {
      return { count: document.querySelectorAll('#detailsWrap .detail-card').length, sheets: document.querySelectorAll('#detailsWrap .detail-svg').length, meta: detailMeta(), svgLen: $('detailsWrap') ? $('detailsWrap').innerHTML.length : 0 };
    },
    detailsBuild(kind, opt) { return DET.buildDetailSheetSvg(kind, { ...detailMeta(), ...(opt || {}) }); },
    execState() {
      const ex = EX.computeExec(tk, state);
      return {
        rates: { ...ex.rates }, quoteSubtotal: ex.quoteSubtotal, execTotal: ex.execTotal, netProfit: ex.netProfit, marginPct: ex.marginPct,
        execRowsCost: ex.execRowsCost, execExpense: ex.execExpense,
        rows: ex.rows.map(r => ({ id: r.id, qty: r.qty, quoteAmt: r.quoteAmt, execAmt: r.execAmt, margin: r.margin, execMatUnit: r.execMatUnit, execLaborUnit: r.execLaborUnit })),
        overrides: JSON.parse(JSON.stringify(EX.normalizeExec(state.exec).overrides))
      };
    },
    multiState() {
      return {
        count: multiFiles.length, ignored: lastMultiMeta.ignored || 0,
        files: multiFiles.map(r => ({ name: r.name, path: r.path, kind: r.kind, entities: r.entities, xref: !!r.xref, main: !!r.main, refs: (r.xrefBlocks || []).map(b => b.name) })),
        banner: ($('xrefBanner') && !$('xrefBanner').hidden) ? $('xrefBanner').innerText : '',
        listVisible: !!($('multiFileBox') && !$('multiFileBox').hidden), listItems: document.querySelectorAll('#multiFileBox .multi-item').length
      };
    },
    xrefScan(text) { return scanXrefBlocks(text); },
    docName() { return doc ? doc.name : null; },
    extraRows() { return tk && tk.extraRows ? tk.extraRows.map(r => ({ id: r.id, name: r.name, qty: r.qty, matAmt: r.matAmt, laborAmt: r.laborAmt })) : []; },
    applySchematicToCharge: (silent) => applySchematicToCharge(!!silent),
    chargeState() {
      return { rows: state.charge.rows.map(r => ({ ...r })), kg: Math.round(state.charge.rows.reduce((s, r) => s + (Number(r.len) || 0) * (Number(r.gpm) || 0), 0)) / 1000 };
    },
    reportState() { const ps = $('printSheet'); return { built: !!(ps && ps.querySelector('.rpt')), htmlLen: ps ? ps.innerHTML.length : 0, imgs: ps ? ps.querySelectorAll('img').length : 0, ready: !!window.__airReportReady }; },
    wiringSpecs() { const d = designEnsure(); return (d.result && !d.result.error) ? SCH.wiringSpecs(d.result) : null; },
    buildSchematicSVG() { const d = designEnsure(); return (d.result && !d.result.error) ? SCH.buildPipingSchematic(d, d.result, designMeta()) : null; },
    buildWiringSVG() { const d = designEnsure(); return (d.result && !d.result.error) ? SCH.buildWiringSchematic(d, d.result, designMeta()) : null; },
    viewInfo() { return { bbox: viewer ? viewer.bbox : null, scale: viewer ? viewer.view.scale : null, w: viewer ? viewer.w : null, h: viewer ? viewer.h : null, designMode: viewer ? viewer.designMode : null, prims: viewer ? viewer.prims.length : null }; },
    engineInfo() { return { loaded: !!engine.lib, status: engine.status }; }
  };
  window.__airReady = true;
  document.documentElement.dataset.ready = '1';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

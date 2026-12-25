/* =====================================================================
   에어산출 PRO — 메인 앱 (다온소프트)
   도면 업로드(DWG→DXF) · 레이어/색상/선종류 매핑 · 자재 산출 · 견적 내보내기
   ===================================================================== */
import { parseDxf, decodeDxfBuffer, flattenPrimitives } from './dxf.js?v=2';
import { CadViewer } from './viewer.js?v=2';
import * as TK from './takeoff.js?v=2';
import * as DS from './design.js?v=2';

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
let design = null;       // v2.0 자동 설계 상태
let curTab = 'upload';

function freshDesign() {
  return { items: [], tool: 'pan', indoorType: '4way', indoorKw: 5.2, trunkDir: 'auto', undo: [], result: null, applied: false, selId: null };
}
function designEnsure() { if (!design) design = freshDesign(); return design; }

/* ───────────────────── 상태 ───────────────────── */
function freshState() {
  return {
    mode: 'layer', assign: {}, blockAssign: {},
    settings: TK.defaultSettings(), prices: TK.defaultPrices(),
    site: TK.defaultSite(), charge: TK.defaultCharge(),
    viewer: { grid: true, dims: true, labels: true }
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
      viewer: { ...base.viewer, ...(s.viewer || {}) }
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
  syncViewerForTab();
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
    viewer.design = d; viewer.designResult = d.result; viewer.selDesignId = d.selId;
    viewer.bbox = designViewBBox();
    const key = doc.name + '|' + doc.baseParsed.entities.length + '|' + (d.fitStamp || 0) + '|' + d.items.length;
    if (d.fitKey !== key) { d.fitKey = key; viewer.fit(); } else viewer.draw();
  } else {
    viewer.prims = doc.prims;
    viewer.designMode = false;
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
  doc = { name: info.name, kind: info.kind, parsed, baseParsed: parsed, prims, basePrims: prims, dxfBytes: info.dxfBytes || null, note: info.note || '' };
  design = freshDesign();
  // 새 도면 → 도면 종속 보정값 초기화
  state.settings.equipOverride = {};
  state.settings.branchQty = null;
  state.settings.calib = 1;
  if (state.charge && state.charge.rows) state.charge.rows.forEach(r => { r.len = 0; });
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

  refresh();
  if (onlyLayer0) toast('레이어가 0 하나뿐 — ② 레이어 매핑 탭에서 「색상별」로 전환해 보세요', 3800);
}

async function loadSample(name) {
  const s = SAMPLES[name]; if (!s) return;
  try {
    setStatus('load', `샘플 「${s.label}」 불러오는 중…`, '');
    const res = await fetch('./samples/' + s.file + '?v=2');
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
  renderDynamic();
  saveState();
}
function refresh() { recompute(); renderStructural(); }

function renderStructural() {
  renderGroupList(); renderBlockList(); renderEquipBox(); renderChargeBody(); renderPriceTable();
  renderUnitUI(); renderViewerBadge(); renderDesignUI(); renderStandHeavy();
}

function renderDynamic() {
  renderKpi(); renderDerived(); renderMatTable(); renderTotals(); renderChargeTotal(); renderChargeCells();
  renderHanger(); renderBranch(); renderQuoteSummary(); renderViewerBadge();
  syncChargePriceInput(); renderStandHeavyCells();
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
    ['실내기 4WAY', eq.eq_indoor_4way], ['실내기 1WAY', eq.eq_indoor_1way], ['원형 카세트', eq.eq_indoor_round], ['덕트형', eq.eq_indoor_duct],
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
function designSnapshot() { const d = designEnsure(); d.undo.push(JSON.stringify({ items: d.items, trunkDir: d.trunkDir })); if (d.undo.length > 30) d.undo.shift(); }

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
  if (!silent) toast('⚡ 자동 설계를 산출·견적에 반영했습니다 — 매핑·산출·냉매·내보내기 확인!', 3200);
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
    applied.innerHTML = `✅ 산출·견적에 반영됨 — 매핑 탭에 설계 레이어(<b>AC-REF-MAIN · AC-REF-BRANCH · AC-DRAIN · AC-POWER · AC-COMM · AC-IDU · AC-ODU · AC-YBRANCH</b>)가 추가되어, 산출·냉매·내보내기(.xlsx 3시트)에 실내기 ${r.indoor.length}대 · 실외기 ${r.odu.hp}HP · 배관 ${(L.refTotal / 1000).toFixed(1)} m · Y관 ${r.yCount}개 · 유선리모컨 ${r.remoteCount}개가 반영되었습니다.`;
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
  s1.push(['에어산출 PRO — 시스템에어컨 자재 산출 견적요약']);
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
  const eqDefs = [['eq_indoor_4way', '실내기 4WAY'], ['eq_indoor_1way', '실내기 1WAY'], ['eq_indoor_round', '원형 카세트'], ['eq_indoor_duct', '덕트형'], ['eq_indoor_wall', '벽걸이형'], ['eq_indoor_stand', '스탠드형'], ['eq_outdoor', '실외기 (VRF)'], ['eq_branch', '분기관 (Y관)'], ['eq_remote', '유선 리모컨'], ['eq_central', '중앙제어기'], ['eq_pump', '드레인펌프'], ['eq_erv', '환기장비 (ERV)']];
  for (const [id, label] of eqDefs) { if (Number(eq[id]) > 0) s1.push(['장비', label, Number(eq[id]), TK.ITEM_MAP[id].unit]); }
  s1.push([]);
  if (design && design.applied && design.result && !design.result.error) {
    const dr = design.result;
    s1.push(['■ 자동 배관 설계 요약 (에어산출 PRO v2.0 · 자동 설계 모드)']);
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

  return { s1, s2, s3 };
}

function buildWorkbook() {
  const { s1, s2, s3 } = xlsxData();
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet(s1); ws1['!cols'] = [{ wch: 16 }, { wch: 26 }, { wch: 14 }, { wch: 12 }, { wch: 22 }, { wch: 14 }];
  const ws2 = XLSX.utils.aoa_to_sheet(s2); ws2['!cols'] = [{ wch: 12 }, { wch: 24 }, { wch: 24 }, { wch: 6 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 46 }];
  const ws3 = XLSX.utils.aoa_to_sheet(s3); ws3['!cols'] = [{ wch: 10 }, { wch: 30 }, { wch: 20 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 40 }];
  XLSX.utils.book_append_sheet(wb, ws1, '견적요약');
  XLSX.utils.book_append_sheet(wb, ws2, '자재산출내역');
  XLSX.utils.book_append_sheet(wb, ws3, '도면원본측정');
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
  toast('엑셀(.xlsx, 3시트) 파일을 내려받았습니다');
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
  const eqDefs = [['eq_indoor_4way', '실내기 4WAY'], ['eq_indoor_1way', '실내기 1WAY'], ['eq_indoor_round', '원형 카세트'], ['eq_indoor_duct', '덕트형'], ['eq_indoor_wall', '벽걸이형'], ['eq_indoor_stand', '스탠드형'], ['eq_outdoor', '실외기 (VRF)'], ['eq_branch', '분기관 (Y관)'], ['eq_remote', '유선 리모컨'], ['eq_central', '중앙제어기'], ['eq_pump', '드레인펌프'], ['eq_erv', '환기장비 (ERV)']];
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
  fi.addEventListener('change', () => { const f = fi.files && fi.files[0]; fi.value = ''; if (f) handleFile(f); });
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'dragend'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleFile(f); });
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
  ['siteName', 'siteCustomer', 'siteAuthor', 'siteDate', 'siteMemo'].forEach(id => {
    const key = { siteName: 'name', siteCustomer: 'customer', siteAuthor: 'author', siteDate: 'date', siteMemo: 'memo' }[id];
    $(id).addEventListener('input', () => { state.site[key] = $(id).value; saveState(); renderQuoteSummary(); });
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

  // ── 자동 설계 도구 (v2.0) ──
  document.querySelectorAll('#designToolSeg .seg-btn').forEach(b => b.addEventListener('click', () => { const d = designEnsure(); d.tool = b.dataset.tool; renderDesignUI(); }));
  $('designType').addEventListener('change', () => { designEnsure().indoorType = $('designType').value; });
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
    d.result = null; d.applied = false; d.selId = null;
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
    d.items = snap.items; d.trunkDir = snap.trunkDir;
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

  // 설계 캔버스 클릭 (배치·삭제)
  viewer.onClick = onDesignClick;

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
  $('viewerEmpty').hidden = false;
  activateTab('upload');   // 뷰어 카드를 ① 도면·업로드 슬롯으로 이동

  // 디버그/검증용 핸들 (읽기 전용 상태 + 테스트 보조)
  window.__air = {
    version: '2.0.0',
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
      return {
        items: d.items.map(i => ({ ...i })), tool: d.tool, trunkDir: d.trunkDir, applied: d.applied, selId: d.selId,
        result: (r && !r.error) ? {
          dir: r.dir, T: r.T, totalKw: r.totalKw, totalHP: r.totalHP, rec: r.rec,
          orthoOk: (() => {
            const all = [...r.routes.refMain, ...r.routes.refBranch, ...r.routes.drain, ...r.routes.power, ...r.routes.comm];
            for (const p of all) for (let i = 1; i < p.length; i++) { const dx = Math.abs(p[i].x - p[i - 1].x), dy = Math.abs(p[i].y - p[i - 1].y); if (dx > 1e-6 && dy > 1e-6) return false; }
            return true;
          })(),
          ratio: Math.round(r.ratio * 10) / 10, ratioStatus: r.ratioStatus,
          yCount: r.yCount, yJoints: r.yJoints.map(y => ({ x: y.x, y: y.y, label: y.label })), remoteCount: r.remoteCount,
          lengths: Object.fromEntries(Object.entries(r.lengths).map(([k, v]) => [k, Math.round(v * 10) / 10])),
          labels: r.labels.map(l => ({ text: l.text, liq: l.liq, gas: l.gas, kind: l.kind, cap: l.cap, x: l.x, y: l.y })),
          segs: r.segs.map(s => ({ a: s.a, b: s.b, cap: s.cap, liq: s.dia.liq, gas: s.dia.gas })),
          schedule: r.schedule.map(s => ({ kind: s.kind, len: Math.round(s.len), cap: s.cap, liq: s.dia.liq, gas: s.dia.gas })),
          odu: r.odu, indoor: r.indoor, notice: r.notice
        } : null
      };
    },
    loadSample, setMode, activateTab,
    viewInfo() { return { bbox: viewer ? viewer.bbox : null, scale: viewer ? viewer.view.scale : null, w: viewer ? viewer.w : null, h: viewer ? viewer.h : null, designMode: viewer ? viewer.designMode : null, prims: viewer ? viewer.prims.length : null }; },
    engineInfo() { return { loaded: !!engine.lib, status: engine.status }; }
  };
  window.__airReady = true;
  document.documentElement.dataset.ready = '1';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

/* =====================================================================
   에어산출 PRO — 메인 앱 (다온소프트)
   도면 업로드(DWG→DXF) · 레이어/색상/선종류 매핑 · 자재 산출 · 견적 내보내기
   ===================================================================== */
import { parseDxf, decodeDxfBuffer, flattenPrimitives } from './dxf.js';
import { CadViewer } from './viewer.js';
import * as TK from './takeoff.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORAGE_KEY = 'airsanpro_v1';
const SAMPLES = {
  office_floor: { file: 'office_floor.dxf', label: '오피스 1개층 시스템에어컨 평면도' },
  mixed_shop: { file: 'mixed_shop.dxf', label: '상가·회의실 혼합 평면도' },
  color_layer0: { file: 'color_layer0.dxf', label: '레이어 0 · 색상 구분 샘플' }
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
      settings: { ...base.settings, ...(s.settings || {}), loss: { ...base.settings.loss, ...((s.settings || {}).loss || {}) }, equipOverride: (s.settings || {}).equipOverride || {} },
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
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + name));
  const card = $('viewerCard');
  if (name === 'upload') { $('viewerSlot1').appendChild(card); }
  else if (name === 'mapping') { $('viewerSlot2').appendChild(card); }
  else { if (card.parentElement && card.parentElement.classList.contains('viewer-slot')) $('viewerSlot1').appendChild(card); }
  $('main').scrollTop = 0;
  requestAnimationFrame(() => { try { viewer.resize(); viewer.draw(); } catch (e) { /* */ } });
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
  doc = { name: info.name, kind: info.kind, parsed, prims, dxfBytes: info.dxfBytes || null, note: info.note || '' };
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
    const res = await fetch('./samples/' + s.file + '?v=1');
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
  renderUnitUI(); renderViewerBadge();
}

function renderDynamic() {
  renderKpi(); renderDerived(); renderMatTable(); renderTotals(); renderChargeTotal(); renderChargeCells();
  renderHanger(); renderBranch(); renderQuoteSummary(); renderViewerBadge();
  syncChargePriceInput();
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
  const t = tk.totals;
  box.innerHTML = `
    <div class="tot-row"><span>자재비 합계</span><b id="totMat">${TK.fmtWon(t.mat)}</b></div>
    <div class="tot-row"><span>노무비 합계</span><b id="totLabor">${TK.fmtWon(t.labor)}</b></div>
    <div class="tot-row"><span>경비 (식대 등)</span><b id="totExp">${TK.fmtWon(t.expense)}</b></div>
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
  const t = tk.totals;
  rows.push(['', '합계', '', '', '', '', '', '', t.mat, '', t.labor, '']);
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
    <tr><td>냉매</td><td>추가 냉매 충전량 (R-410A, 참고)</td><td class="r">${TK.fmtNum(d.chargeKg, 2)}</td><td>kg</td></tr></table>`;
  html += `<h2>2. 자재 산출 내역</h2><table><tr><th>구분</th><th>품명</th><th>규격</th><th>단위</th><th class="r">순수량</th><th class="r">할증</th><th class="r">산출수량</th><th class="r">자재단가</th><th class="r">자재금액</th><th class="r">노무단가</th><th class="r">노무금액</th></tr>`;
  for (const r of tk.materials) html += `<tr><td>${esc(r.group)}</td><td>${esc(r.name)}</td><td>${esc(r.spec)}</td><td>${esc(r.unit)}</td><td class="r">${TK.fmtNum(r.pure, 2)}</td><td class="r">${r.loss ? r.loss + '%' : '-'}</td><td class="r">${TK.fmtNum(r.qty, 2)}</td><td class="r">${fw(r.matPrice)}</td><td class="r">${fw(r.matAmt)}</td><td class="r">${fw(r.laborPrice)}</td><td class="r">${fw(r.laborAmt)}</td></tr>`;
  html += `</table>`;
  html += `<h2>3. 금액 총괄</h2><table><tr><th>항목</th><th class="r">금액 (원)</th></tr>
    <tr><td>자재비 합계</td><td class="r">${fw(t.mat)}</td></tr><tr><td>노무비 합계</td><td class="r">${fw(t.labor)}</td></tr>
    <tr><td>경비 (식대 등)</td><td class="r">${fw(t.expense)}</td></tr><tr><td>소계 (공급가액)</td><td class="r">${fw(t.subtotal)}</td></tr>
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
  bindEvents();
  renderStructural();
  renderDynamic();
  renderUnitUI();
  $('viewerEmpty').hidden = false;
  activateTab('upload');   // 뷰어 카드를 ① 도면·업로드 슬롯으로 이동

  // 디버그/검증용 핸들 (읽기 전용 상태 + 테스트 보조)
  window.__air = {
    version: '1.0.0',
    getState() {
      return {
        ready: !!doc, mode: state.mode,
        file: doc ? doc.name : null, kind: doc ? doc.kind : null,
        dxfReady: !!(doc && doc.dxfBytes),
        entityCount: doc ? doc.parsed.entities.length : 0,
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
        highlight: highlightKey
      };
    },
    loadSample, setMode,
    engineInfo() { return { loaded: !!engine.lib, status: engine.status }; }
  };
  window.__airReady = true;
  document.documentElement.dataset.ready = '1';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

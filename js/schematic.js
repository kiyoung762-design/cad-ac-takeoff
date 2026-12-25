/* =====================================================================
   에어산출 PRO v3.1 — 계통도 / 배선도 자동 생성 (SVG · PNG)
   · ② 배관 계통도 (Piping Schematic) : ODU → Y관 → IDU 트리 · 관경/구간길이 라벨
   · ③ 배선·제어 계통도 (Wiring Schematic) : 전원선(노랑 파선) · 통신선(자홍 일점쇄선)
   · 고해상도 PNG (2400×1400) · 보고서용 이미지 변환
   일반 VRF 공학 기준 1차 설계 참고용 — 제조사 공식 프로그램으로 반드시 검산하세요.
   ===================================================================== */
import { INDOOR_TYPES, KW_PER_HP, pipeDia, DESIGN_NOTICE } from './design.js?v=5';
import { riserLength, oduToIduLen, oduLocLabel } from './v3.js?v=5';
import { productGlyphSvg, glyphAspect } from './symbols.js?v=5';

/* 미니 제품 탑뷰 아이콘 박스 계산 (카드 높이·최대 폭에 맞춤) */
function miniIconBox(type, maxH, maxW) {
  const asp = glyphAspect(type || '4way');
  let w = maxW, h = w / asp;
  if (h > maxH) { h = maxH; w = h * asp; }
  return { w: Math.max(8, w), h: Math.max(8, h) };
}

const FONT = "-apple-system, 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";
const C = {
  bg: '#0A1322', panel: '#0E1B30', panel2: '#0B1424', line: '#243F63', line2: '#2C4F7C',
  ink: '#E0F2FE', ink2: '#CBD5E1', muted: '#94A3B8', dim: '#64748B',
  sky: '#38BDF8', sky2: '#7DD3FC', rose: '#FB7185', rose2: '#FDA4AF',
  amber: '#FBBF24', amber2: '#FDE68A', magenta: '#E879F9', emerald: '#34D399'
};

export function escXml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function n1(v) { return (Math.round((Number(v) || 0) * 10) / 10).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
function smallNum(v) { const r = Math.round((Number(v) || 0) * 10) / 10; return (Number.isInteger(r) ? String(r) : r.toFixed(1)); }

function diaTspans(liq, gas, colorMain = '#7DD3FC') {
  return `<tspan fill="${colorMain}">Φ${liq}</tspan><tspan fill="${C.rose2}">/${gas}</tspan>`;
}
function diaLenTspans(liq, gas, lenMm) {
  return `${diaTspans(liq, gas)}<tspan fill="${C.ink2}"> · ${n1(lenMm / 1000)} m</tspan>`;
}

/* ─────────────── 배관 계통도 모델 ─────────────── */
export function pipingModel(result) {
  const indoor = result.indoor || [];
  const branches = (result.branches || [])
    .map(b => ({ ...b, planIdx: indoor.findIndex(it => it.id === b.id) + 1 }))
    .sort((a, b) => a.planIdx - b.planIdx);
  const oU = result.odu ? result.odu.u : 0;
  const segs = (result.segs || [])
    .map(s => ({ ...s, dist: (s.a >= oU - 1e-6) ? (s.a - oU) : (s.b <= oU + 1e-6 ? oU - s.b : 0) }))
    .sort((x, y) => (x.dist - y.dist) || (x.a - y.a));
  return {
    branches, segs,
    riserLen: riserLength(result), riserDia: pipeDia(result.totalKw || 0),
    yJoints: result.yJoints || [], totalKw: result.totalKw || 0
  };
}

function roomOf(design, b) {
  const m = (design && design.equipMeta && design.equipMeta[b.id]) || {};
  return m.room || `실 ${b.planIdx}`;
}
function modelOf(design, key) {
  const m = (design && design.equipMeta && design.equipMeta[key]) || {};
  return m.model || '';
}

/* 배관 계통도 내부 마크업 (1060 × 820 좌표계) */
function pipingInner(design, result, opt, info) {
  const model = pipingModel(result);
  const branches = model.branches;
  const n = branches.length;
  const rowTop = 196;
  const rowH = n <= 1 ? 0 : Math.min(72, (692 - rowTop) / (n - 1));
  const cardH = Math.min(50, Math.max(28, (n > 1 ? rowH : 60) - 14));
  const cardX = 560, cardW = 450;
  const trunkX = 268;
  const compFs = cardH < 38;
  let s = '';

  /* ── ODU 실외기 박스 ── */
  const odu = result.odu || {};
  const oduY = 112;
  const ratioTxt = `${Number(result.ratio || 0).toFixed(1)}%`;
  const ratioCls = result.ratioClass === 'bad' ? 'bad' : result.ratioClass === 'warn' ? 'warn' : 'ok';
  const ratioCol = ratioCls === 'bad' ? '#FCA5A5' : ratioCls === 'warn' ? C.amber2 : '#6EE7B7';
  s += `<g class="sc-node" data-eq="ODU">`;
  s += `<rect x="18" y="52" width="222" height="86" rx="12" fill="#1C160C" stroke="${C.amber}" stroke-width="1.8"/>`;
  s += productGlyphSvg('odu', 27, 67, 64, 38);
  s += `<text x="99" y="74" font-size="11.5" font-weight="800" fill="${C.amber2}">ODU 실외기 · ${escXml(oduLocLabel(design && design.oduLoc))}</text>`;
  s += `<text x="99" y="96" font-size="17" font-weight="900" fill="${C.amber2}">${odu.hp || '-'}HP · ${odu.kw || '-'}kW</text>`;
  s += `<text x="99" y="116" font-size="10.5" font-weight="700" fill="${C.ink2}">3Ø 380V · 접속률 <tspan fill="${ratioCol}" font-weight="900">${ratioTxt}</tspan></text>`;
  s += `</g>`;

  /* ── ODU → 트렁크 (입상) ── */
  const trunkEnd = n > 0 ? rowTop + (n - 1) * rowH + 30 : 150;
  s += `<line x1="240" y1="${oduY}" x2="${trunkX}" y2="${oduY}" stroke="${C.sky}" stroke-width="2.6"/>`;
  s += `<text x="${trunkX + 8}" y="${oduY - 10}" font-size="11" font-weight="800" fill="${C.muted}">입상 ${diaLenTspans(model.riserDia.liq, model.riserDia.gas, model.riserLen)}</text>`;
  if (!compFs) s += `<text x="${trunkX + 8}" y="${oduY + 16}" font-size="10" font-weight="700" fill="${C.dim}">ODU → 메인 트렁크 · 총 ${n1(result.totalKw)} kW</text>`;
  s += `<line x1="${trunkX}" y1="${oduY}" x2="${trunkX}" y2="${trunkEnd}" stroke="${C.sky}" stroke-width="2.6"/>`;
  s += `<circle cx="${trunkX}" cy="${oduY}" r="4" fill="${C.sky}"/>`;

  /* ── 트렁크 구간 라벨 (관경 · 길이) : 구간 수만큼 균등 배치 ── */
  const m = model.segs.length;
  if (m > 0) {
    const labelTop = 148, labelBottom = trunkEnd - 8;
    const step = (labelBottom - labelTop) / m;
    const fs = Math.min(11.5, Math.max(8, step - 3));
    model.segs.forEach((sg, k) => {
      const y = labelTop + (k + 0.5) * step;
      const txt = `Φ${sg.dia.liq}/${sg.dia.gas} · ${n1(sg.len / 1000)}m`;
      const w = txt.length * (fs * 0.58) + 10;
      s += `<rect x="${(trunkX - 10 - w).toFixed(1)}" y="${(y - fs * 0.78).toFixed(1)}" width="${w.toFixed(1)}" height="${(fs * 1.56).toFixed(1)}" rx="4" fill="rgba(8,17,32,0.9)" stroke="rgba(56,189,248,0.22)" stroke-width="0.8"/>`;
      s += `<text x="${trunkX - 15}" y="${(y + fs * 0.34).toFixed(1)}" text-anchor="end" font-size="${fs.toFixed(1)}" font-weight="800">${diaLenTspans(sg.dia.liq, sg.dia.gas, sg.len)}</text>`;
    });
  }

  /* ── Y관 / 분기 행 ── */
  if (n === 0) {
    s += `<text x="530" y="260" text-anchor="middle" font-size="14" font-weight="700" fill="${C.dim}">실내기가 배치되지 않았습니다.</text>`;
  }
  branches.forEach((b, i) => {
    const y = rowTop + i * rowH;
    const t = INDOOR_TYPES[b.type] || INDOOR_TYPES['4way'];
    const yj = model.yJoints.find(q => Math.abs(q.u - b.bu) < 1);
    const yLabel = yj ? yj.label : '';
    /* 분기관 (다이아몬드) 또는 직결 엘보 */
    if (yj) {
      s += `<g class="sc-node sc-y" data-eq="${escXml(yLabel)}">`;
      /* v3.1 — Y자/갈래 분기관 (Branch Joint) : 본관 → 가지관 갈래 형상 + 로즈 강조 */
      s += `<path d="M ${trunkX - 9} ${y - 11} Q ${trunkX + 3} ${y - 6} ${trunkX + 15} ${y} Q ${trunkX + 3} ${y + 6} ${trunkX - 9} ${y + 11} Q ${trunkX - 5} ${y} ${trunkX - 9} ${y - 11} Z" fill="rgba(12,74,110,0.96)" stroke="${C.sky2}" stroke-width="1.6"/>`;
      s += `<path d="M ${trunkX - 4} ${y} L ${trunkX + 12} ${y}" stroke="${C.rose}" stroke-width="1.8" stroke-linecap="round"/>`;
      s += `<circle cx="${trunkX}" cy="${y}" r="2.4" fill="#FDE68A"/>`;
      s += `<text x="${trunkX + 17}" y="${y - 12}" font-size="11" font-weight="900" fill="${C.sky2}">${escXml(yLabel)}</text>`;
      s += `</g>`;
    } else {
      s += `<circle cx="${trunkX}" cy="${y}" r="4.2" fill="${C.sky2}"/>`;
    }
    /* 가지 배관 */
    s += `<line class="sc-branch" data-br="IDU-${b.planIdx}" x1="${trunkX}" y1="${y}" x2="${cardX}" y2="${y}" stroke="${C.sky}" stroke-width="2.2"/>`;
    s += `<text x="${(trunkX + cardX) / 2}" y="${y - (compFs ? 7 : 12)}" text-anchor="middle" font-size="${compFs ? 9.5 : 11}" font-weight="800">${diaLenTspans(b.dia.liq, b.dia.gas, b.len)}</text>`;
    /* IDU 카드 */
    const room = roomOf(design, b);
    const cy = y - cardH / 2;
    const ib = miniIconBox(b.type, Math.max(14, cardH - 12), 66);
    const icoX = cardX + 10, icoY = y - ib.h / 2;
    const textX = icoX + ib.w + 10;
    s += `<g class="sc-node sc-idu" data-eq="IDU-${b.planIdx}">`;
    s += `<rect x="${cardX}" y="${cy.toFixed(1)}" width="${cardW}" height="${cardH}" rx="10" fill="${C.panel}" stroke="${C.line2}" stroke-width="1.3"/>`;
    s += productGlyphSvg(b.type, icoX, icoY, ib.w, ib.h);
    if (compFs) {
      s += `<text x="${textX}" y="${(y + 4.5).toFixed(1)}" font-size="11" font-weight="900" fill="${C.ink}">IDU-${b.planIdx} · ${escXml(t.short)}</text>`;
      s += `<text x="${cardX + 198}" y="${(y + 4.5).toFixed(1)}" font-size="10.5" font-weight="800" fill="${C.ink2}">${escXml(room)}</text>`;
      s += `<text x="${cardX + cardW - 12}" y="${(y + 4.5).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="900" fill="${C.amber2}">${b.kw} kW · ${n1(b.kw / KW_PER_HP)} HP</text>`;
    } else {
      s += `<text x="${textX}" y="${(cy + cardH * 0.42).toFixed(1)}" font-size="13.5" font-weight="900" fill="${C.ink}">IDU-${b.planIdx} <tspan fill="${C.sky2}" font-size="11.5" font-weight="800">· ${escXml(t.label)}</tspan></text>`;
      s += `<text x="${cardX + cardW - 14}" y="${(cy + cardH * 0.42).toFixed(1)}" text-anchor="end" font-size="12.5" font-weight="900" fill="${C.amber2}">${b.kw} kW · ${n1(b.kw / KW_PER_HP)} HP</text>`;
      s += `<text x="${textX}" y="${(cy + cardH * 0.78).toFixed(1)}" font-size="11.5" font-weight="700" fill="${C.ink2}">${escXml(room)}${modelOf(design, b.id) ? ` · ${escXml(modelOf(design, b.id))}` : ''}</text>`;
      s += `<text x="${cardX + cardW - 14}" y="${(cy + cardH * 0.78).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="700" fill="${C.muted}">액관 Φ${b.dia.liq} / 가스 Φ${b.dia.gas} · 가지 ${n1(b.len / 1000)} m</text>`;
    }
    s += `</g>`;

    /* 상세 정보 */
    const distM = oduToIduLen(result, b) / 1000;
    info[`IDU-${b.planIdx}`] = {
      title: `IDU-${b.planIdx}`,
      rows: [
        ['실명', room], ['타입', t.label], ['정격 용량', `${b.kw} kW (${n1(b.kw / KW_PER_HP)} HP)`],
        ['액관 / 가스관', `Φ${b.dia.liq} / Φ${b.dia.gas}`], ['가지배관 길이', `${n1(b.len / 1000)} m`],
        ['ODU → 실내기 실거리', `${n1(distM)} m`], ['분기관', yLabel ? `${yLabel} 분기` : '엘보 직결']
      ]
    };
  });

  /* ODU · Y 상세 정보 */
  info['ODU'] = {
    title: 'ODU 실외기',
    rows: [
      ['추천 용량', `${odu.hp || '-'} HP · ${odu.kw || '-'} kW`], ['전원', '3Ø 380V'],
      ['접속률', `${ratioTxt} (${result.ratioStatus || '-'})`], ['실외기 위치', oduLocLabel(design && design.oduLoc)],
      ['총 냉방용량', `${n1(result.totalKw)} kW`], ['실내기', `${n}대`], ['Y관', `${(result.yJoints || []).length}개`]
    ]
  };
  for (const yj of model.yJoints) {
    const b = branches.find(q => Math.abs(q.bu - yj.u) < 1);
    info[yj.label] = {
      title: `${yj.label} 분기관 (Y관)`,
      rows: [['구간', `트렁크 X ${Math.round(yj.u).toLocaleString('ko-KR')}`],
        ['연결 실내기', b ? `IDU-${b.planIdx} (${roomOf(design, b)})` : '-'],
        ['분기 용량', b ? `${b.kw} kW · Φ${b.dia.liq}/${b.dia.gas}` : '-'],
        ['가산 등가길이', 'Y관 1개당 0.5 m (참고)']]
    };
  }

  /* ── 범례 · 고지 (화면용) ── */
  if (opt.legend !== false) {
    const ly = 760;
    s += `<line x1="22" y1="${ly - 14}" x2="1038" y2="${ly - 14}" stroke="${C.line}" stroke-width="1"/>`;
    const items = [
      ['line', C.sky, '냉매 배관 (Φ액/가스)', 26],
      ['dia', C.sky2, 'Y자 분기관 (Y1·Y2…)', 212],
      ['box', C.sky2, '실내기 IDU (탑뷰 아이콘·타입·kW·HP)', 372],
      ['box', C.amber, '실외기 ODU (HP·접속률)', 640],
      ['txt', '', '라벨: Φ관경·구간길이(m)', 876]
    ];
    for (const [kind, col, label, x] of items) {
      if (kind === 'line') { s += `<line x1="${x}" y1="${ly}" x2="${x + 30}" y2="${ly}" stroke="${col}" stroke-width="2.6"/>`; s += `<text x="${x + 38}" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">${escXml(label)}</text>`; }
      else if (kind === 'dia') { s += `<path d="M ${x + 4} ${ly - 8} Q ${x + 12} ${ly - 5} ${x + 21} ${ly} Q ${x + 12} ${ly + 5} ${x + 4} ${ly + 8} Q ${x + 7} ${ly} ${x + 4} ${ly - 8} Z" fill="rgba(12,74,110,0.95)" stroke="${col}" stroke-width="1.5"/><path d="M ${x + 7} ${ly} L ${x + 18} ${ly}" stroke="${C.rose}" stroke-width="1.6" stroke-linecap="round"/><text x="${x + 27}" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">${escXml(label)}</text>`; }
      else if (kind === 'box') { s += `<rect x="${x}" y="${ly - 7}" width="26" height="14" rx="3" fill="${C.panel}" stroke="${col}" stroke-width="1.5"/><text x="${x + 34}" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">${escXml(label)}</text>`; }
      else { s += `<text x="${x}" y="${ly + 4}" font-size="10.5" font-weight="800" fill="${C.muted}">${escXml(label)}</text>`; }
    }
    s += `<text x="26" y="799" font-size="10" font-weight="700" fill="${C.muted}">⚠ ${escXml(DESIGN_NOTICE)}</text>`;
  }
  return s;
}

const SVG_STYLE = `<style>.sc-node{cursor:pointer}.sc-node:hover rect{stroke:#FDE68A;stroke-width:2.2}.sc-hi rect{stroke:#FDE68A !important;stroke-width:2.4 !important}</style>`;
const SVG_DEFS = `<defs><linearGradient id="scbg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0C172A"/><stop offset="1" stop-color="#0A1322"/></linearGradient></defs>`;

export function emptySchematicSvg(title, msg) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1060 340" class="schem-svg" role="img" aria-label="${escXml(title)}">` +
    `<rect width="1060" height="340" rx="14" fill="#0B1424" stroke="#1E3A5F"/>` +
    `<text x="530" y="156" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#475569">${escXml(title)}</text>` +
    `<text x="530" y="190" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="700" fill="#64748B">${escXml(msg)}</text></svg>`;
}

/* 화면용 배관 계통도 SVG */
export function buildPipingSchematic(design, result, meta = {}) {
  if (!result || result.error) {
    return { svg: emptySchematicSvg('🧭 배관 계통도', '① 평면 배치에서 장비를 배치하고 [⚙ 자동 배관 설계 실행]을 누르면 계통도가 자동 생성됩니다.'), info: {} };
  }
  const info = {};
  const inner = pipingInner(design, result, { legend: true }, info);
  const badge = `접속률 ${Number(result.ratio || 0).toFixed(1)}% · ${escXml(result.ratioStatus || '')}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1060 820" class="schem-svg" role="img" aria-label="배관 계통도">` +
    SVG_DEFS + SVG_STYLE +
    `<rect width="1060" height="820" rx="14" fill="url(#scbg)"/>` +
    `<g font-family="${FONT}">` +
    `<text x="26" y="30" font-size="19" font-weight="900" fill="${C.ink}">배관 계통도 <tspan fill="${C.sky2}" font-size="12.5" font-weight="800">PIPING SCHEMATIC</tspan></text>` +
    `<text x="26" y="48" font-size="10.5" font-weight="700" fill="${C.muted}">에어산출 PRO v3.1 · 일반 VRF 공학 기준 1차 설계 참고용${meta.siteName ? ' · ' + escXml(meta.siteName) : ''}</text>` +
    `<rect x="884" y="12" width="152" height="26" rx="13" fill="rgba(52,211,153,0.12)" stroke="rgba(52,211,153,0.5)" stroke-width="1"/>` +
    `<text x="960" y="30" text-anchor="middle" font-size="11" font-weight="900" fill="#6EE7B7">${badge}</text>` +
    inner + `</g></svg>`;
  return { svg, info };
}

/* 2400×1400 고해상도 PNG·보고서용 배관 계통도 */
export function buildPipingExportSVG(design, result, meta = {}) {
  if (!result || result.error) return emptySchematicSvg('배관 계통도', '설계 결과 없음 — 자동 배관 설계를 실행하세요.');
  const inner = pipingInner(design, result, { legend: false }, {});
  const s = 0.70, tx = (1200 - 1060 * s) / 2, ty = 62;
  const ratioTxt = `접속률 ${Number(result.ratio || 0).toFixed(1)}% · ${escXml(result.ratioStatus || '')}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700" width="2400" height="1400">` +
    SVG_DEFS + SVG_STYLE +
    `<rect width="1200" height="700" fill="#0A1322"/>` +
    `<g font-family="${FONT}">` +
    `<text x="24" y="32" font-size="21" font-weight="900" fill="${C.ink}">에어산출 PRO · 배관 계통도 <tspan fill="${C.sky2}" font-size="13" font-weight="800">PIPING SCHEMATIC</tspan></text>` +
    `<text x="1176" y="32" text-anchor="end" font-size="12" font-weight="800" fill="${C.sky2}">${escXml(meta.siteName || '현장명 미입력')} · ${escXml(meta.date || '')} · 다온소프트 DAONSOFT</text>` +
    `<text x="24" y="50" font-size="11" font-weight="700" fill="${C.muted}">${ratioTxt} · 실내기 ${(result.indoor || []).length}대 · 총 ${n1(result.totalKw)} kW · 추천 실외기 ${result.odu.hp}HP (${result.odu.kw} kW) · Y관 ${(result.yJoints || []).length}개</text>` +
    `<g transform="translate(${tx.toFixed(1)},${ty}) scale(${s})">${inner}</g>` +
    `<line x1="24" y1="652" x2="1176" y2="652" stroke="${C.line}" stroke-width="1"/>` +
    `<g font-size="10.5" font-weight="800" fill="${C.ink2}">` +
    `<line x1="26" y1="668" x2="56" y2="668" stroke="${C.sky}" stroke-width="2.4"/><text x="62" y="672">냉매 배관 (Φ액관/가스관)</text>` +
    `<path d="M 226 660 Q 236 664 246 668 Q 236 672 226 676 Q 230 668 226 660 Z" fill="rgba(12,74,110,0.95)" stroke="${C.sky2}" stroke-width="1.4"/><path d="M 230 668 L 243 668" stroke="${C.rose}" stroke-width="1.5" stroke-linecap="round"/><text x="252" y="672">Y자 분기관 (Y1·Y2…)</text>` +
    `<rect x="336" y="661" width="24" height="13" rx="3" fill="${C.panel}" stroke="${C.sky2}"/><text x="366" y="672">실내기 IDU</text>` +
    `<rect x="446" y="661" width="24" height="13" rx="3" fill="#1C160C" stroke="${C.amber}"/><text x="476" y="672">실외기 ODU</text>` +
    `<text x="572" y="672">라벨: Φ관경 · 실제 구간 길이(m)</text>` +
    `<text x="1176" y="672" text-anchor="end" fill="${C.muted}">에어산출 PRO v3.1</text></g>` +
    `<text x="24" y="690" font-size="10" font-weight="700" fill="${C.muted}">⚠ ${escXml(DESIGN_NOTICE)}</text>` +
    `</g></svg>`;
}

/* ─────────────── 배선·제어 계통도 ─────────────── */
function pickBreaker(a) {
  const list = [15, 20, 30, 40, 50, 60, 75, 100, 125, 150, 175, 200, 225, 250, 300, 350, 400];
  for (const b of list) if (b >= a - 1e-6) return b;
  return 400;
}

export function wiringSpecs(result) {
  const hp = (result && result.odu && result.odu.hp) || 0;
  const totalKw = (result && result.totalKw) || 0;
  const n = (result && result.indoor && result.indoor.length) || 0;
  const inputKw = Math.round(totalKw / 3.2 * 10) / 10;          // COP 3.2 참고 → 입력 전력 추정
  const currentA = inputKw * 1000 / (Math.sqrt(3) * 380 * 0.9);  // 역률 0.9 참고
  const breaker = pickBreaker(currentA * 1.25);                  // 125% 여유
  const oduWire = hp <= 8 ? '4SQ×4C' : hp <= 16 ? '6SQ×4C' : hp <= 24 ? '10SQ×4C' : hp <= 34 ? '16SQ×4C' : hp <= 48 ? '25SQ×4C' : '35SQ×4C';
  const groups = Math.max(1, Math.ceil(n / 4));                  // 실내기 4대/회로 참고
  const iduPerGroup = n ? Math.ceil(n / groups) : 0;
  return {
    hp, totalKw, n, inputKw, currentA: Math.round(currentA * 10) / 10, breaker, oduWire,
    iduBreaker: 16, iduWire: '2.5SQ×3C', commWire: '0.75~1.5SQ×2C (차폐)', remoteWire: '0.75~1.5SQ×2C (차폐)',
    groups, iduPerGroup, central: n >= 4 ? 1 : 0,
    oduPower: '3Ø 380V', iduPower: '1Ø 220V',
    note: '참고 규격 · 전기설비기술기준 현장 확인'
  };
}

function box(x, y, w, h, fill, stroke, rx = 10, sw = 1.5) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
}

function wiringInner(design, result, specs, opt) {
  const n = specs.n;
  const indoor = (result && result.indoor) || [];
  const branches = (result && result.branches) || [];
  const branchById = {}; for (const b of branches) branchById[b.id] = b;
  const cardX = 680, cardW = 320;
  const top = 150;
  const rowH = n <= 1 ? 0 : Math.min(62, (632 - top) / (n - 1));
  const cardH = Math.min(46, Math.max(26, (n > 1 ? rowH : 60) - 12));
  const cY = i => top + i * rowH + cardH / 2;
  const compFs = cardH < 36;
  let s = '';

  /* 분전반 P */
  s += box(24, 62, 172, 68, '#141C2E', C.amber, 12, 1.8);
  s += `<text x="36" y="84" font-size="13.5" font-weight="900" fill="${C.amber2}">분전반 P</text>`;
  s += `<text x="36" y="102" font-size="10.5" font-weight="700" fill="${C.ink2}">3Ø 380V · 1Ø 220V</text>`;
  s += `<text x="36" y="119" font-size="10" font-weight="700" fill="${C.muted}">메인 차단기 · ELB</text>`;

  /* ODU */
  s += box(24, 226, 200, 100, '#1C160C', C.amber, 12, 1.8);
  s += productGlyphSvg('odu', 158, 234, 56, 30);
  s += `<text x="36" y="248" font-size="13.5" font-weight="900" fill="${C.amber2}">ODU 실외기</text>`;
  s += `<text x="36" y="268" font-size="15" font-weight="900" fill="${C.ink}">${specs.hp || '-'}HP · ${n1(specs.totalKw)} kW</text>`;
  s += `<text x="36" y="287" font-size="10.5" font-weight="800" fill="${C.amber2}">3Ø 380V · ${specs.breaker}AT / ELB</text>`;
  s += `<text x="36" y="305" font-size="10.5" font-weight="700" fill="${C.ink2}">전원선 ${specs.oduWire} (참고)</text>`;

  /* 실내기 그룹 분기반 G */
  s += box(320, 70, 200, 44, '#141C2E', C.amber, 10, 1.5);
  s += `<text x="330" y="88" font-size="11.5" font-weight="900" fill="${C.amber2}">단상 220V 분기반</text>`;
  s += `<text x="330" y="104" font-size="10" font-weight="700" fill="${C.ink2}">${specs.iduBreaker}AT × ${specs.groups}회로 · ${specs.iduWire}</text>`;

  /* 중앙제어기 */
  if (specs.central) {
    s += box(24, 452, 172, 70, '#1A1430', C.magenta, 12, 1.8);
    s += `<text x="36" y="474" font-size="12.5" font-weight="900" fill="#F5D0FE">중앙제어기 1식</text>`;
    s += `<text x="36" y="492" font-size="10.5" font-weight="700" fill="${C.ink2}">실내기 ${n}대 · 통합제어</text>`;
    s += `<text x="36" y="509" font-size="10" font-weight="700" fill="${C.muted}">실내기 4대 이상 권장</text>`;
  } else {
    s += box(24, 452, 172, 52, '#0E1B30', C.line2, 12, 1.2);
    s += `<text x="36" y="474" font-size="11.5" font-weight="800" fill="${C.muted}">중앙제어기</text>`;
    s += `<text x="36" y="491" font-size="10" font-weight="700" fill="${C.dim}">실내기 4대 이상 시 권장</text>`;
  }

  /* ── 전원선 (노랑 파선) ── */
  s += `<g stroke="${C.amber}" stroke-width="2.2" fill="none" stroke-dasharray="7 4" stroke-linecap="round">`;
  s += `<path d="M196 96 L320 96"/>`;                       // P → G
  s += `<path d="M64 130 L64 226"/>`;                       // P → ODU
  if (n > 0) {
    s += `<path d="M520 96 L600 96 L600 ${cY(n - 1).toFixed(1)}"/>`;   // G → 실내기 전원 버스
    for (let i = 0; i < n; i++) s += `<path d="M600 ${cY(i).toFixed(1)} L${cardX} ${cY(i).toFixed(1)}"/>`;
  }
  s += `</g>`;
  s += `<text x="72" y="176" font-size="11" font-weight="900" fill="${C.amber2}">3Ø 380V · ${specs.breaker}AT/ELB</text>`;
  s += `<text x="72" y="192" font-size="10" font-weight="700" fill="${C.ink2}">${specs.oduWire} · 참고</text>`;
  if (n > 0) s += `<text x="604" y="88" font-size="10" font-weight="800" fill="${C.amber2}">1Ø 220V · ${specs.iduWire}</text>`;

  /* ── 통신/제어선 (자홍 일점쇄선) ── */
  s += `<g stroke="${C.magenta}" stroke-width="2" fill="none" stroke-dasharray="10 4 2 4" stroke-linecap="round">`;
  if (n > 0) {
    s += `<path d="M224 262 L258 262 L258 60 L720 60 L720 ${top}"/>`;            // ODU → IDU-1
    for (let i = 0; i < n - 1; i++) s += `<path d="M720 ${(top + i * rowH + cardH).toFixed(1)} L720 ${(top + (i + 1) * rowH).toFixed(1)}"/>`;
    if (specs.central) s += `<path d="M196 487 L232 487 L232 682 L720 682 L720 ${(top + (n - 1) * rowH + cardH).toFixed(1)}"/>`;
    for (let i = 0; i < n; i++) s += `<path d="M${cardX + cardW} ${cY(i).toFixed(1)} L1012 ${cY(i).toFixed(1)}" stroke-width="1.4" stroke-dasharray="6 3"/>`;
  }
  s += `</g>`;
  s += `<text x="548" y="53" font-size="11" font-weight="900" fill="#F5D0FE">통신/제어선 데이지체인 (ODU → IDU-1 → … → IDU-${n || 'n'}) · ${specs.commWire}</text>`;
  if (n > 0 && specs.central) s += `<text x="476" y="674" text-anchor="middle" font-size="10.5" font-weight="800" fill="#F5D0FE">중앙제어기 통신선 (${specs.commWire})</text>`;
  s += `<text x="1031" y="140" text-anchor="middle" font-size="9.5" font-weight="800" fill="${C.muted}">유선 리모컨</text>`;

  /* ── IDU 카드 + 리모컨 ── */
  indoor.forEach((it, i) => {
    const t = INDOOR_TYPES[it.type] || INDOOR_TYPES['4way'];
    const cy = cY(i), cyTop = top + i * rowH;
    const b = branchById[it.id];
    const m = (design && design.equipMeta && design.equipMeta[it.id]) || {};
    const room = m.room || `실 ${i + 1}`;
    const ib = miniIconBox(it.type, Math.max(12, cardH - 10), 54);
    const icoX = cardX + 8, icoY = cy - ib.h / 2;
    const textX = icoX + ib.w + 8;
    s += `<g class="wr-idu" data-eq="IDU-${i + 1}">`;
    s += box(cardX, cyTop, cardW, cardH, C.panel, C.line2, 9, 1.2);
    s += productGlyphSvg(it.type, icoX, icoY, ib.w, ib.h);
    if (compFs) {
      s += `<text x="${textX}" y="${(cy + 4).toFixed(1)}" font-size="10.5" font-weight="900" fill="${C.ink}">IDU-${i + 1} · ${escXml(t.short)}</text>`;
      s += `<text x="${cardX + cardW - 10}" y="${(cy + 4).toFixed(1)}" text-anchor="end" font-size="10" font-weight="800" fill="${C.amber2}">${it.kw}kW · ${specs.iduPower}</text>`;
    } else {
      s += `<text x="${textX}" y="${(cy - 3).toFixed(1)}" font-size="12.5" font-weight="900" fill="${C.ink}">IDU-${i + 1} <tspan fill="${C.sky2}" font-size="10.5" font-weight="800">· ${escXml(t.label)}</tspan></text>`;
      s += `<text x="${cardX + cardW - 12}" y="${(cy - 3).toFixed(1)}" text-anchor="end" font-size="11" font-weight="900" fill="${C.amber2}">${it.kw} kW · ${specs.iduPower}</text>`;
      s += `<text x="${textX}" y="${(cy + 12).toFixed(1)}" font-size="10.5" font-weight="700" fill="${C.ink2}">${escXml(room)}${b ? ` · Φ${b.dia.liq}/${b.dia.gas}` : ''}</text>`;
    }
    s += `</g>`;
    /* 유선 리모컨 */
    s += box(1012, (cy - 11).toFixed(1), 38, 22, '#0E1B30', C.magenta, 6, 1.2);
    s += `<text x="1031" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="900" fill="#F5D0FE">RC</text>`;
  });
  if (n === 0) s += `<text x="800" y="220" text-anchor="middle" font-size="13" font-weight="700" fill="${C.dim}">실내기가 배치되지 않았습니다.</text>`;

  /* ── 범례 ── */
  if (opt.legend !== false) {
    const ly = 760;
    s += `<line x1="22" y1="${ly - 14}" x2="1038" y2="${ly - 14}" stroke="${C.line}" stroke-width="1"/>`;
    s += `<line x1="26" y1="${ly}" x2="58" y2="${ly}" stroke="${C.amber}" stroke-width="2.4" stroke-dasharray="7 4"/><text x="66" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">전원선 (3Ø 380V / 1Ø 220V)</text>`;
    s += `<line x1="290" y1="${ly}" x2="322" y2="${ly}" stroke="${C.magenta}" stroke-width="2.2" stroke-dasharray="10 4 2 4"/><text x="330" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">통신/제어선 (데이지체인)</text>`;
    s += box(548, ly - 9, 30, 18, '#0E1B30', C.magenta, 5, 1.2) + `<text x="563" y="${ly + 4}" text-anchor="middle" font-size="9.5" font-weight="900" fill="#F5D0FE">RC</text>` + `<text x="586" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">유선 리모컨 (실내기별 1개)</text>`;
    s += box(800, ly - 9, 18, 18, '#1A1430', C.magenta, 4, 1.4) + `<text x="826" y="${ly + 4}" font-size="11" font-weight="800" fill="${C.ink2}">중앙제어기 (4대 이상 권장)</text>`;
    s += `<text x="26" y="799" font-size="10" font-weight="700" fill="${C.muted}">⚠ 모든 전선·차단기 규격은 참고치입니다 · ${escXml(specs.note)}</text>`;
  }
  return s;
}

/* 화면용 배선·제어 계통도 */
export function buildWiringSchematic(design, result, meta = {}) {
  if (!result || result.error) {
    return { svg: emptySchematicSvg('🔌 배선·제어 계통도', '자동 배관 설계를 실행하면 전원선·통신선 배선도가 자동 생성됩니다.'), specs: null };
  }
  const specs = wiringSpecs(result);
  const inner = wiringInner(design, result, specs, { legend: true });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1060 820" class="schem-svg" role="img" aria-label="배선 제어 계통도">` +
    SVG_DEFS +
    `<rect width="1060" height="820" rx="14" fill="url(#scbg)"/>` +
    `<g font-family="${FONT}">` +
    `<text x="26" y="30" font-size="19" font-weight="900" fill="${C.ink}">배선 · 제어 계통도 <tspan fill="${C.sky2}" font-size="12.5" font-weight="800">WIRING SCHEMATIC</tspan></text>` +
    `<text x="26" y="48" font-size="10.5" font-weight="700" fill="${C.muted}">에어산출 PRO v3.1 · 참고 규격 · 전기설비기술기준 현장 확인${meta.siteName ? ' · ' + escXml(meta.siteName) : ''}</text>` +
    `<rect x="836" y="12" width="200" height="26" rx="13" fill="rgba(232,121,249,0.10)" stroke="rgba(232,121,249,0.45)" stroke-width="1"/>` +
    `<text x="936" y="30" text-anchor="middle" font-size="10.5" font-weight="900" fill="#F5D0FE">ODU ${specs.breaker}AT/ELB · 분기 ${specs.groups}회로</text>` +
    inner + `</g></svg>`;
  return { svg, specs };
}

/* 2400×1400 고해상도 PNG·보고서용 배선 계통도 */
export function buildWiringExportSVG(design, result, meta = {}) {
  if (!result || result.error) return emptySchematicSvg('배선·제어 계통도', '설계 결과 없음 — 자동 배관 설계를 실행하세요.');
  const specs = wiringSpecs(result);
  const inner = wiringInner(design, result, specs, { legend: false });
  const s = 0.70, tx = (1200 - 1060 * s) / 2, ty = 62;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700" width="2400" height="1400">` +
    SVG_DEFS +
    `<rect width="1200" height="700" fill="#0A1322"/>` +
    `<g font-family="${FONT}">` +
    `<text x="24" y="32" font-size="21" font-weight="900" fill="${C.ink}">에어산출 PRO · 배선·제어 계통도 <tspan fill="${C.sky2}" font-size="13" font-weight="800">WIRING SCHEMATIC</tspan></text>` +
    `<text x="1176" y="32" text-anchor="end" font-size="12" font-weight="800" fill="${C.sky2}">${escXml(meta.siteName || '현장명 미입력')} · ${escXml(meta.date || '')} · 다온소프트 DAONSOFT</text>` +
    `<text x="24" y="50" font-size="11" font-weight="700" fill="${C.muted}">ODU ${specs.oduPower} · ${specs.breaker}AT/ELB · ${specs.oduWire} · 실내기 ${specs.iduPower} · ${specs.iduBreaker}AT × ${specs.groups}회로 · 통신 ${specs.commWire}</text>` +
    `<g transform="translate(${tx.toFixed(1)},${ty}) scale(${s})">${inner}</g>` +
    `<line x1="24" y1="652" x2="1176" y2="652" stroke="${C.line}" stroke-width="1"/>` +
    `<g font-size="10.5" font-weight="800" fill="${C.ink2}">` +
    `<line x1="26" y1="668" x2="56" y2="668" stroke="${C.amber}" stroke-width="2.4" stroke-dasharray="7 4"/><text x="62" y="672">전원선</text>` +
    `<line x1="136" y1="668" x2="166" y2="668" stroke="${C.magenta}" stroke-width="2.2" stroke-dasharray="10 4 2 4"/><text x="172" y="672">통신/제어선 (데이지체인)</text>` +
    `<text x="360" y="672">RC 유선 리모컨 (실내기별 1개)</text>` +
    `<text x="600" y="672">중앙제어기 1식 (실내기 4대 이상 권장)</text>` +
    `<text x="1176" y="672" text-anchor="end" fill="${C.muted}">에어산출 PRO v3.1</text></g>` +
    `<text x="24" y="690" font-size="10" font-weight="700" fill="${C.muted}">⚠ 모든 전선·차단기 규격은 참고치입니다 · ${escXml(specs.note)}</text>` +
    `</g></svg>`;
}

/* ─────────────── SVG → PNG (고해상도 래스터) ─────────────── */
export function svgToDataUrl(svg) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function rasterizeSvg(svg, width, height) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = width; cv.height = height;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#0A1322'; ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(cv);
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error('SVG 이미지 변환 실패'));
    img.src = svgToDataUrl(svg);
  });
}

export async function svgToPngBlob(svg, width, height) {
  const cv = await rasterizeSvg(svg, width, height);
  return await new Promise(res => cv.toBlob(b => res(b), 'image/png'));
}

export async function svgToPngDataUrl(svg, width, height) {
  const cv = await rasterizeSvg(svg, width, height);
  return cv.toDataURL('image/png');
}

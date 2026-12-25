/* =====================================================================
   에어산출 PRO v4.0 — 표준 설치 상세도 4종 + 우측 세로형 CAD 도곽(Title Block)
   · 4WAY 카세트 · 2WAY/1WAY 카세트 · 실외기(ODU) · 전열교환기(ERV)
   · 벡터 SVG (참고 치수 · 제조사 승인도 확인 고지)
   · 도곽: 공사명 · 회사명(기본 다온소프트) · 설계자 · 축척 · 작성일 · 도면명 · 도면번호(M-01..) · 개정란
   · 상세도 시트 PNG (2400×1600)
   ===================================================================== */
import { rasterizeSvg } from './schematic.js?v=5';

const FONT = "-apple-system, 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";
function escX(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const Y = '#FDE047', CY = '#7DD3FC', INK = '#E2E8F0', MUT = '#94A3B8', MINT = '#2DD4BF', ORG = '#FB923C', DIM = '#BAE6FD';

const DEFS = `<defs>
<pattern id="dtHatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="9" stroke="#475569" stroke-width="1.3"/></pattern>
<pattern id="dtIns" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M0 7 L7 0" stroke="#FDE047" stroke-width="1.1" opacity="0.6"/></pattern>
<marker id="dtArr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${Y}"/></marker>
<marker id="dtArrC" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${CY}"/></marker>
</defs>`;

const L = (x1, y1, x2, y2, col = Y, sw = 1.6, dash = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linecap="round"/>`;
const R = (x, y, w, h, fill = 'none', stroke = Y, sw = 1.6, rx = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ''} fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
const C = (cx, cy, r, fill = 'none', stroke = Y, sw = 1.5) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
const T = (x, y, txt, size = 11, fill = INK, anchor = 'start', weight = 800) => `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escX(txt)}</text>`;
const ld = (x1, y1, x2, y2, txt, col = INK, anchor = 'start', size = 10.5, line = MUT) => {
  const tx = x2 + (anchor === 'start' ? 4 : -4);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${line}" stroke-width="1"/><circle cx="${x1}" cy="${y1}" r="2" fill="${line}"/>` + T(tx, y2 + 3.5, txt, size, col, anchor, 800);
};
function dimH(x1, x2, y, text, col = CY) {
  return `<g stroke="${col}" stroke-width="1" fill="${col}"><line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}"/><line x1="${x1}" y1="${y - 4}" x2="${x1}" y2="${y + 4}"/><line x1="${x2}" y1="${y - 4}" x2="${x2}" y2="${y + 4}"/><path d="M${x1 + 6} ${y - 2.5} L${x1} ${y} L${x1 + 6} ${y + 2.5} M${x2 - 6} ${y - 2.5} L${x2} ${y} L${x2 - 6} ${y + 2.5}" fill="none"/></g>` + T((x1 + x2) / 2, y - 5, text, 9.5, DIM, 'middle');
}
function dimV(y1, y2, x, text, col = CY) {
  return `<g stroke="${col}" stroke-width="1" fill="${col}"><line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}"/><line x1="${x - 4}" y1="${y1}" x2="${x + 4}" y2="${y1}"/><line x1="${x - 4}" y1="${y2}" x2="${x + 4}" y2="${y2}"/><path d="M${x - 2.5} ${y1 + 6} L${x} ${y1} L${x + 2.5} ${y1 + 6} M${x - 2.5} ${y2 - 6} L${x} ${y2} L${x + 2.5} ${y2 - 6}" fill="none"/></g>` + T(x + 6, (y1 + y2) / 2 + 3.5, text, 9.5, DIM, 'start');
}

/* ───────────── 우측 세로형 CAD 도곽(Title Block) ───────────── */
export function titleBlockG(x, y, w, h, meta = {}) {
  const company = meta.company || '다온소프트';
  const siteName = meta.siteName || '현장명 미입력';
  const drawingName = meta.drawingName || '표준 설치 상세도';
  const drawingNo = meta.drawingNo || 'M-01';
  const designer = meta.designer || meta.author || '-';
  const scale = meta.scale || '1:30';
  const date = meta.date || '-';
  const revs = Array.isArray(meta.revs) && meta.revs.length ? meta.revs : [{ rev: '0', date: date, desc: '최초 작성' }];
  const wrap = (s, n) => { const a = String(s || '').split(''); const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n).join('')); return out.length ? out.slice(0, 3) : ['']; };

  let g = `<g transform="translate(${x},${y})">`;
  g += `<rect x="0" y="0" width="${w}" height="${h}" fill="#0B1424" stroke="${CY}" stroke-width="1.6"/>`;
  let cy = 0;
  const sep = (yy) => { g += `<line x1="0" y1="${yy}" x2="${w}" y2="${yy}" stroke="${CY}" stroke-width="1"/>`; };
  const cellLbl = (yy, txt) => { g += T(7, yy + 13, txt, 8.5, MUT, 'start', 800); };

  /* 회사명 */
  const compLines = wrap(company, 9);
  g += `<rect x="0" y="0" width="${w}" height="62" fill="#0C2A3A"/>`;
  g += T(w / 2, 24, compLines[0], 17, '#5EEAD4', 'middle', 900);
  if (compLines[1]) g += T(w / 2, 40, compLines[1], 13, '#5EEAD4', 'middle', 900);
  g += T(w / 2, 54, '에어산출 PRO v4.0', 8.5, MUT, 'middle', 800);
  cy = 62; sep(cy);

  /* 공사명 */
  cellLbl(cy, '공사명 PROJECT');
  wrap(siteName, 10).slice(0, 2).forEach((ln, i) => { g += T(7, cy + 32 + i * 17, ln, 12.5, INK, 'start', 900); });
  cy += 60; sep(cy);

  /* 도면명 */
  cellLbl(cy, '도면명 DRAWING');
  wrap(drawingName, 10).slice(0, 2).forEach((ln, i) => { g += T(7, cy + 32 + i * 16, ln, 11.5, INK, 'start', 800); });
  cy += 56; sep(cy);

  /* 도면번호 */
  cellLbl(cy, '도면번호 DWG NO.');
  g += `<rect x="6" y="${cy + 20}" width="${w - 12}" height="30" fill="rgba(253,224,71,0.10)" stroke="${Y}" stroke-width="1.2" rx="3"/>`;
  g += T(w / 2, cy + 41, drawingNo, 18, Y, 'middle', 900);
  cy += 58; sep(cy);

  /* 설계자 / 축척 */
  const half = Math.round(w / 2);
  g += L(half, cy, half, cy + 54, CY, 1);
  cellLbl(cy, '설계자 DESIGNER');
  g += T(7, cy + 38, String(designer).slice(0, 9), 12, INK, 'start', 900);
  cellLbl(half, '축척 SCALE');
  g += T(half + 7, cy + 38, scale, 12.5, INK, 'start', 900);
  cy += 54; sep(cy);

  /* 작성일 */
  cellLbl(cy, '작성일 DATE');
  g += T(7, cy + 34, date, 12, INK, 'start', 900);
  cy += 44; sep(cy);

  /* 개정란 */
  g += `<rect x="0" y="${cy}" width="${w}" height="22" fill="#16233B"/>`;
  g += T(7, cy + 15, '개정 HISTORY', 9, CY, 'start', 900);
  g += T(w - 6, cy + 15, 'REV / 일자 / 내용', 8, MUT, 'end', 800);
  cy += 22;
  const footerH = 34;
  const rowH = Math.max(20, Math.floor((h - cy - footerH) / Math.max(3, revs.length + 1)));
  for (let i = 0; i < 3; i++) {
    const rv = revs[i] || { rev: i === 0 ? '0' : '', date: i === 0 ? date : '', desc: i === 0 ? '최초 작성' : '' };
    const yy = cy + i * rowH;
    g += L(0, yy + rowH, w, yy + rowH, 'rgba(125,211,252,0.35)', 0.8);
    g += T(6, yy + rowH - 6, rv.rev, 9.5, Y, 'start', 900);
    g += T(26, yy + rowH - 6, String(rv.date || '').slice(2).replace(/-/g, '.'), 8.5, MUT, 'start', 700);
    g += T(26, yy + rowH - 17, String(rv.desc || '').slice(0, 14), 8.5, INK, 'start', 700);
  }
  g += T(w / 2, h - 19, '참고 치수 · 제조사 승인도 확인', 8.5, '#FCD34D', 'middle', 800);
  g += T(w / 2, h - 7, '© 다온소프트 · 참고용', 8, MUT, 'middle', 700);
  g += `</g>`;
  return g;
}

/* ───────────── ① 4WAY 카세트 설치 상세도 (800×640) ───────────── */
function inner4way() {
  let s = '';
  s += T(20, 26, '4WAY 카세트 설치 상세도', 16, CY, 'start', 900);
  s += T(20, 42, '4WAY CEILING CASSETTE INSTALLATION DETAIL · 참고 치수', 9.5, MUT, 'start', 700);
  /* 슬래브 */
  s += R(70, 56, 660, 30, '#16233B', '#94A3B8', 1.6);
  s += R(70, 56, 660, 30, 'url(#dtHatch)', 'none', 0);
  s += T(80, 76, '콘크리트 슬래브 (RC)', 10, INK);
  /* 전산볼트 행거 */
  s += L(326, 86, 326, 132, Y, 2.2) + L(474, 86, 474, 132, Y, 2.2);
  s += R(318, 84, 16, 8, Y, Y, 1) + R(466, 84, 16, 8, Y, Y, 1);
  s += ld(478, 98, 590, 100, '전산볼트 · 행거 (M8 · 4개소)', INK, 'start', 10);
  /* 천장 마감 · 타공 */
  s += R(70, 220, 220, 10, '#16233B', '#64748B', 1.4);
  s += R(510, 220, 220, 10, '#16233B', '#64748B', 1.4);
  s += T(78, 243, '천장 마감', 9, MUT);
  /* 유닛 본체 */
  s += R(310, 132, 180, 86, 'rgba(15,23,42,0.9)', Y, 2);
  s += R(322, 142, 156, 66, 'none', Y, 1.2);
  s += C(400, 175, 22, 'none', Y, 1.2) + C(400, 175, 7, 'none', Y, 1.2);
  s += L(322, 142, 478, 208, Y, 0.9) + L(478, 142, 322, 208, Y, 0.9);
  s += ld(494, 152, 592, 140, '4WAY 카세트 (840×840×300 참고)', INK, 'start', 9.5);
  /* 상부 여유 */
  s += dimV(86, 132, 556, '250~350');
  /* 4방향 토출 화살표 */
  const arr = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${CY}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  s += arr(310, 150, 250, 150) + arr(490, 150, 550, 150);
  s += arr(355, 218, 330, 258) + arr(445, 218, 470, 258);
  /* 냉매관 (액·가스) + 보온 */
  s += L(490, 150, 616, 150, '#38BDF8', 2.2) + L(490, 158, 616, 158, '#FB7185', 2.2);
  s += L(616, 150, 616, 104, '#38BDF8', 2.2) + L(616, 158, 616, 112, '#FB7185', 2.2);
  s += R(612, 98, 12, 38, 'rgba(253,224,71,0.15)', '#FDE047', 1.2);
  s += ld(616, 106, 634, 104, '냉매관 (액·가스) + 보온 19T', INK, 'start', 9.5);
  /* 드레인 */
  s += `<polyline points="320,218 266,218 266,300 180,300" fill="none" stroke="#34D399" stroke-width="2.6" stroke-linejoin="round"/>`;
  s += T(184, 292, '드레인 D:25A · 구배 1/100 (참고)', 10, '#6EE7B7');
  /* 치수 */
  s += dimH(310, 490, 286, '840 (본체 참고)');
  s += dimH(290, 510, 316, '천장 타공 1,000 (참고)');
  s += T(20, 356, '· 천장 타공·행거 위치는 제조사 승인도 기준으로 확정하세요.', 10.5, INK);
  s += T(20, 374, '· 유닛 상부 점검 여유 및 배관·드레인 구배 확보.', 10.5, INK);
  /* 체크리스트 박스 */
  s += R(20, 396, 760, 128, 'rgba(22,35,59,0.55)', '#26364F', 1.2, 8);
  s += T(32, 420, '시공 체크리스트 CHECK LIST', 12, CY, 'start', 900);
  const list = [
    '1. 슬래브 ↔ 유닛 상부 250~350mm 여유 (참고) · 진동 방지 고무 부싱',
    '2. 전산볼트 M8 4개소 수평·수직도 확인 (앵커 인장 확인)',
    '3. 천장 타공 1,000×1,000 참고 · 커버 패널 여유 치수 확인',
    '4. 냉매관 보온 19T · 드레인 구배 1/100 이상 · 배관 인입부 방화실링',
    '5. 전원·통신 배선 별도 · 리모컨 케이블 잔여 길이 확보'
  ];
  list.forEach((t, i) => { s += T(34, 444 + i * 17, t, 10, '#CBD5E1', 'start', 700); });
  s += T(20, 556, '⚠ 모든 치수는 일반 참고 치수입니다. 실제 타공·행거·이격 치수는 제조사 승인도와 현장 실측으로 확인 후 시공하세요.', 10, '#FCD34D', 'start', 800);
  /* 간단 평면 미니 심볼 */
  s += R(620, 400, 150, 118, 'rgba(15,23,42,0.8)', '#26364F', 1, 8);
  s += T(630, 420, '4방향 토출 (평면)', 10, CY, 'start', 800);
  s += R(670, 432, 50, 50, 'none', Y, 1.6) + C(695, 457, 14, 'none', Y, 1.2);
  s += arr(670, 457, 640, 457) + arr(720, 457, 750, 457) + arr(695, 482, 695, 502) + arr(695, 432, 695, 416);
  return s;
}

/* ───────────── ② 2WAY / 1WAY 카세트 설치 상세도 ───────────── */
function inner2way() {
  let s = '';
  s += T(20, 26, '2WAY / 1WAY 카세트 설치 상세도', 16, CY, 'start', 900);
  s += T(20, 42, '2WAY · 1WAY CEILING CASSETTE DETAIL (정면/측면 · 점검구) · 참고 치수', 9.5, MUT, 'start', 700);
  const arr = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${CY}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  /* ── 정면도 ── */
  s += T(38, 70, '정면도 FRONT (2WAY)', 11, CY, 'start', 900);
  s += R(40, 80, 360, 22, '#16233B', '#94A3B8', 1.5);
  s += R(40, 80, 360, 22, 'url(#dtHatch)', 'none', 0);
  s += T(48, 96, '콘크리트 슬래브', 9, INK);
  s += L(110, 102, 110, 138, Y, 2.2) + L(330, 102, 330, 138, Y, 2.2);
  s += R(100, 236, 118, 8, '#16233B', '#64748B', 1.3) + R(222, 236, 118, 8, '#16233B', '#64748B', 1.3);
  /* 유닛 (2WAY 1,200×560) */
  s += R(80, 134, 280, 84, 'rgba(15,23,42,0.9)', Y, 2);
  s += R(96, 142, 48, 22, 'none', Y, 1.1) + R(296, 142, 48, 22, 'none', Y, 1.1);
  s += L(150, 156, 290, 156, Y, 1.1) + L(150, 170, 290, 170, Y, 1.1) + L(150, 184, 290, 184, Y, 1.1);
  s += T(220, 208, '2WAY 본체 1,200×560 참고', 9.5, MUT, 'middle');
  /* 좌우 토출 */
  s += arr(104, 220, 104, 268) + arr(336, 220, 336, 268);
  s += L(104, 220, 84, 268, CY, 2) + L(336, 220, 356, 268, CY, 2);
  /* 배관 */
  s += L(360, 150, 392, 150, '#38BDF8', 2) + L(360, 158, 392, 158, '#FB7185', 2);
  s += T(356, 140, '냉매', 8.5, DIM, 'start', 800);
  s += dimH(80, 360, 286, '1,200 (2WAY 참고)');
  s += dimV(102, 134, 386, '250~350');
  /* ── 측면도 · 점검구 ── */
  s += T(436, 70, '측면도 · 점검구 SIDE / ACCESS', 11, CY, 'start', 900);
  s += R(440, 80, 330, 22, '#16233B', '#94A3B8', 1.5);
  s += R(440, 80, 330, 22, 'url(#dtHatch)', 'none', 0);
  s += L(486, 102, 486, 138, Y, 2.2) + L(690, 102, 690, 138, Y, 2.2);
  s += R(460, 236, 96, 8, '#16233B', '#64748B', 1.3) + R(660, 236, 96, 8, '#16233B', '#64748B', 1.3);
  s += R(472, 134, 232, 84, 'rgba(15,23,42,0.9)', Y, 2);
  s += R(486, 144, 204, 26, 'none', Y, 1) + R(486, 178, 204, 30, 'none', Y, 1);
  s += T(588, 208, '2WAY 측면 (560 참고)', 9.5, MUT, 'middle');
  /* 점검구 (천장 하부 450×450) */
  s += R(560, 238, 122, 42, 'rgba(56,189,248,0.10)', CY, 1.8, 3);
  s += L(560, 238, 682, 280, CY, 0.9, '5 4') + L(682, 238, 560, 280, CY, 0.9, '5 4');
  s += `<line x1="560" y1="280" x2="560" y2="292" stroke="${CY}" stroke-width="1.6"/><path d="M560 292 a10 10 0 0 1 -10 -10" fill="none" stroke="${CY}" stroke-width="1.4"/>`;
  s += ld(640, 282, 716, 308, '점검구 450×450 참고', CY, 'start', 10.5);
  /* 드레인 */
  s += `<polyline points="480,218 448,218 448,304 430,304" fill="none" stroke="#34D399" stroke-width="2.4" stroke-linejoin="round"/>`;
  s += T(446, 320, '드레인 D:25A', 9.5, '#6EE7B7');
  s += dimH(472, 704, 340, '560 (측면 깊이 참고)');
  /* ── 하단: 1WAY 참고 + 체크 ── */
  s += R(20, 362, 372, 106, 'rgba(22,35,59,0.55)', '#26364F', 1.2, 8);
  s += T(32, 386, '1WAY 카세트 참고', 12, CY, 'start', 900);
  s += T(34, 408, '· 본체 900×340 참고 · 1면 토출 (하향/전면)', 10, '#CBD5E1', 'start', 700);
  s += T(34, 426, '· 동일 전산볼트 행거 4개소 방식', 10, '#CBD5E1', 'start', 700);
  s += T(34, 444, '· 천장 타공·점검구는 제조사 승인도 확인', 10, '#CBD5E1', 'start', 700);
  s += R(404, 362, 376, 106, 'rgba(251,191,36,0.06)', 'rgba(251,191,36,0.35)', 1.2, 8);
  s += T(416, 386, '⚠ 시공 시 확인', 12, '#FCD34D', 'start', 900);
  s += T(418, 408, '· 점검구 위치·크기 (필터·배관 밸브 접근)', 10, '#FDE68A', 'start', 700);
  s += T(418, 426, '· 천장 마감 후 하중·진동 방지 고무 부싱', 10, '#FDE68A', 'start', 700);
  s += T(418, 444, '· 배관 보온 19T · 드레인 구배 1/100 이상', 10, '#FDE68A', 'start', 700);
  s += T(20, 570, '⚠ 모든 치수는 일반 참고 치수입니다. 실제 타공·행거·점검구 치수는 제조사 승인도와 현장 실측으로 확인 후 시공하세요.', 10, '#FCD34D', 'start', 800);
  /* 2WAY 평면 미니 심볼 */
  s += R(556, 474, 228, 74, 'rgba(15,23,42,0.8)', '#26364F', 1, 8);
  s += T(566, 492, '2WAY 평면 (2면 토출)', 9.5, CY, 'start', 800);
  s += R(636, 504, 80, 22, 'none', Y, 1.4);
  s += arr(636, 515, 610, 515) + arr(716, 515, 742, 515);
  return s;
}

/* ───────────── ③ 실외기(ODU) 설치 상세도 ───────────── */
function innerOdu() {
  let s = '';
  s += T(20, 26, '실외기(ODU) 설치 상세도', 16, CY, 'start', 900);
  s += T(20, 42, 'OUTDOOR UNIT (ODU) INSTALLATION DETAIL · 정면 · 측면 · 평면 · 참고 치수', 9.5, MUT, 'start', 700);
  const arr = (x1, y1, x2, y2, col = CY) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  /* 정면도 */
  s += T(34, 70, '정면도 FRONT', 11, CY, 'start', 900);
  s += R(84, 118, 172, 162, 'rgba(15,23,42,0.9)', Y, 2);
  s += C(170, 188, 52, 'none', Y, 1.6) + C(170, 188, 36, 'none', Y, 1.2) + C(170, 188, 18, 'none', Y, 1.2);
  s += L(118, 188, 222, 188, Y, 1) + L(170, 136, 170, 240, Y, 1);
  for (let i = 0; i < 5; i++) s += L(100, 126 + i * 8, 240, 126 + i * 8, 'rgba(253,224,71,0.35)', 0.9);
  s += R(74, 280, 192, 22, '#16233B', '#94A3B8', 1.6);
  s += T(86, 296, '방진가대 / 기초패드', 9.5, INK);
  s += R(96, 302, 14, 12, Y, Y, 1) + R(230, 302, 14, 12, Y, Y, 1);
  s += arr(170, 320, 170, 372);
  s += T(178, 356, '전면 이격 600 이상 (참고)', 9.5, DIM);
  s += dimH(84, 256, 398, '900 (정면 폭 참고)');
  s += dimV(118, 280, 284, '1,300');
  /* 측면도 */
  s += T(420, 70, '측면도 SIDE', 11, CY, 'start', 900);
  s += R(478, 118, 104, 162, 'rgba(15,23,42,0.9)', Y, 2);
  s += R(488, 130, 84, 56, 'none', Y, 1) + R(488, 196, 84, 70, 'none', Y, 1);
  s += T(496, 218, '서비스 패널', 8.5, MUT, 'start', 700);
  s += R(468, 280, 124, 22, '#16233B', '#94A3B8', 1.6);
  s += arr(478, 200, 424, 200) + T(420, 190, '후면', 9, DIM, 'end') + T(460, 214, '300 이상', 9, DIM, 'end');
  s += T(544, 100, '상부 개방', 9.5, DIM, 'middle');
  s += dimH(478, 582, 398, '400 (측면 깊이 참고)');
  s += dimV(118, 280, 604, '1,300');
  /* 평면도 */
  s += T(34, 416, '평면도 PLAN', 11, CY, 'start', 900);
  s += R(80, 452, 200, 86, 'rgba(15,23,42,0.9)', Y, 2);
  s += C(180, 495, 30, 'none', Y, 1.4) + C(180, 495, 10, 'none', Y, 1);
  s += arr(180, 538, 180, 580) + arr(130, 556, 130, 580) + arr(230, 556, 230, 580);
  s += `<rect x="56" y="432" width="248" height="126" fill="none" stroke="${CY}" stroke-width="1.2" stroke-dasharray="6 4"/>`;
  s += T(60, 448, '이격 확보 영역', 9, DIM);
  s += T(310, 482, '좌·우 300 이상', 9.5, DIM);
  s += T(310, 498, '전면 600 이상', 9.5, DIM);
  s += dimH(80, 280, 602, '900 (평면 참고)');
  /* 체크리스트 */
  s += R(400, 430, 384, 176, 'rgba(22,35,59,0.55)', '#26364F', 1.2, 8);
  s += T(412, 454, '시공 체크리스트 CHECK LIST', 12, CY, 'start', 900);
  const ck = [
    '1. 기초패드/방진가대 수평 · 앵커볼트 4개소 고정 (참고)',
    '2. 방진고무패드로 진동 전달 차단 · 구조 내력 확인',
    '3. 전·후·측면 이격 확보 (제조사 승인도 우선)',
    '4. 배수 처리 (드레인 패닝 · 바닥 구배) 및 동결 방지',
    '5. 전원 3Ø 380V · 통신 배선 · 접지 별도 시공',
    '6. 토출 단락류(순환) 방지 · 차폐벽 검토',
    '7. 양중 장비(크레인·스카이차) 반입 동선 사전 확인'
  ];
  ck.forEach((t, i) => { s += T(414, 478 + i * 17, t, 10, '#CBD5E1', 'start', 700); });
  s += T(20, 626, '⚠ 모든 치수는 일반 참고 치수입니다. 실제 이격·기초·앵커 치수는 제조사 승인도와 현장 실측으로 확인 후 시공하세요.', 10, '#FCD34D', 'start', 800);
  return s;
}

/* ───────────── ④ 전열교환기(ERV) 설치 상세도 ───────────── */
function innerErv() {
  let s = '';
  s += T(20, 26, '전열교환기(ERV) 설치 상세도', 16, CY, 'start', 900);
  s += T(20, 42, 'HEAT RECOVERY VENTILATOR (ERV) INSTALLATION DETAIL · 4포트 SA/RA/OA/EA · 참고 치수', 9.5, MUT, 'start', 700);
  const arr = (x1, y1, x2, y2, col) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  /* 슬래브 */
  s += R(60, 58, 680, 26, '#16233B', '#94A3B8', 1.6);
  s += R(60, 58, 680, 26, 'url(#dtHatch)', 'none', 0);
  s += T(70, 76, '콘크리트 슬래브', 9.5, INK);
  /* 행거 4개소 */
  s += L(272, 84, 272, 134, Y, 2.2) + L(528, 84, 528, 134, Y, 2.2) + L(290, 84, 290, 134, Y, 1.6) + L(510, 84, 510, 134, Y, 1.6);
  s += ld(534, 108, 626, 104, '전산볼트 행거 4개소', INK, 'start', 10.5);
  /* ERV 본체 */
  s += R(250, 134, 300, 96, 'rgba(8,47,73,0.9)', '#5EEAD4', 2.2);
  s += L(262, 146, 538, 218, 'rgba(94,234,212,0.5)', 1.2) + L(538, 146, 262, 218, 'rgba(94,234,212,0.5)', 1.2);
  s += R(268, 144, 54, 26, 'none', '#5EEAD4', 1.1) + R(478, 144, 54, 26, 'none', '#5EEAD4', 1.1);
  s += T(400, 158, 'ERV 본체 (1,000×700×350 참고)', 11, '#CCFBF1', 'middle', 900);
  s += T(400, 180, '열교환소자 · 필터', 9.5, '#99F6E4', 'middle', 700);
  /* 4포트 + 덕트 */
  // OA (외기) 좌상
  s += R(196, 146, 54, 26, 'rgba(20,184,166,0.35)', MINT, 1.8);
  s += R(86, 146, 110, 26, 'rgba(20,184,166,0.12)', MINT, 1.6);
  s += `<line x1="196" y1="159" x2="88" y2="159" stroke="${MINT}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  s += T(80, 140, 'OA 외기 (Φ200 참고)', 10, MINT);
  // EA (배기) 좌하
  s += R(196, 190, 54, 26, 'rgba(249,115,22,0.35)', ORG, 1.8);
  s += R(86, 190, 110, 26, 'rgba(249,115,22,0.12)', ORG, 1.6);
  s += `<line x1="196" y1="203" x2="88" y2="203" stroke="${ORG}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  s += T(80, 232, 'EA 배기 (Φ150 참고)', 10, ORG);
  // SA (급기) 우상
  s += R(550, 146, 54, 26, 'rgba(45,212,191,0.25)', MINT, 1.8);
  s += R(604, 146, 110, 26, 'rgba(45,212,191,0.10)', MINT, 1.6);
  s += `<line x1="550" y1="159" x2="712" y2="159" stroke="${MINT}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  s += T(716, 140, 'SA 급기 (Φ200 참고)', 10, MINT, 'end');
  // RA (환기) 우하
  s += R(550, 190, 54, 26, 'rgba(251,146,60,0.25)', ORG, 1.8);
  s += R(604, 190, 110, 26, 'rgba(251,146,60,0.10)', ORG, 1.6);
  s += `<line x1="712" y1="203" x2="552" y2="203" stroke="${ORG}" stroke-width="2.2" marker-end="url(#dtArrC)"/>`;
  s += T(716, 232, 'RA 환기 (Φ150 참고)', 10, ORG, 'end');
  /* 천장 마감선 · 점검구 */
  s += R(60, 262, 240, 10, '#16233B', '#64748B', 1.4) + R(500, 262, 240, 10, '#16233B', '#64748B', 1.4);
  s += R(300, 262, 200, 46, 'rgba(56,189,248,0.10)', CY, 1.8, 3);
  s += L(300, 262, 500, 308, CY, 0.9, '5 4') + L(500, 262, 300, 308, CY, 0.9, '5 4');
  s += ld(460, 306, 560, 330, '점검구 600×600 참고', CY, 'start', 10.5);
  s += dimV(230, 262, 580, '하부 점검 300 이상');
  /* 응축수 드레인 (옵션) */
  s += `<polyline points="520,230 566,230 566,356 620,356" fill="none" stroke="#34D399" stroke-width="2.2" stroke-linejoin="round"/>`;
  s += T(624, 360, '응축수 드레인 (옵션) · 구배', 9.5, '#6EE7B7');
  /* 하단: 4포트 범례 + 체크 */
  s += R(20, 384, 376, 130, 'rgba(22,35,59,0.55)', '#26364F', 1.2, 8);
  s += T(32, 408, '4포트 풍량 방향 (참고)', 12, CY, 'start', 900);
  s += `<rect x="34" y="420" width="16" height="10" fill="${MINT}"/>` + T(56, 429, 'SA 급기 — 실내로 신선한 공기 공급', 10, '#CBD5E1', 'start', 700);
  s += `<rect x="34" y="442" width="16" height="10" fill="${ORG}"/>` + T(56, 451, 'RA 환기 — 실내 공기 회수 (전열교환)', 10, '#CBD5E1', 'start', 700);
  s += `<rect x="34" y="464" width="16" height="10" fill="${MINT}" opacity="0.6"/>` + T(56, 473, 'OA 외기 — 외부 신선 공기 유입 (루버)', 10, '#CBD5E1', 'start', 700);
  s += `<rect x="34" y="486" width="16" height="10" fill="${ORG}" opacity="0.6"/>` + T(56, 495, 'EA 배기 — 오염된 공기 외부 배출 (루버)', 10, '#CBD5E1', 'start', 700);
  s += R(408, 384, 376, 130, 'rgba(251,191,36,0.06)', 'rgba(251,191,36,0.35)', 1.2, 8);
  s += T(420, 408, '⚠ 시공 시 확인', 12, '#FCD34D', 'start', 900);
  const ck = [
    '· OA/EA 외부 흡·배기 이격 (교차 오염 방지)',
    '· SA/RA 덕트 · 디퓨저 연결부 기밀 시공',
    '· 필터·열교환소자 점검구 확보 (600×600 참고)',
    '· 응축수 드레인 구배 · 동결 방지 (옵션)'
  ];
  ck.forEach((t, i) => { s += T(422, 430 + i * 20, t, 10, '#FDE68A', 'start', 700); });
  s += T(20, 556, '⚠ 모든 치수는 일반 참고 치수입니다. 실제 행거·덕트·점검구 치수는 제조사 승인도와 현장 실측으로 확인 후 시공하세요.', 10, '#FCD34D', 'start', 800);
  return s;
}

const DETAILS = {
  '4way': { no: 'M-01', name: '4WAY 카세트 설치 상세도', inner: inner4way },
  '2way': { no: 'M-02', name: '2WAY / 1WAY 카세트 설치 상세도', inner: inner2way },
  'odu': { no: 'M-03', name: '실외기(ODU) 설치 상세도', inner: innerOdu },
  'erv': { no: 'M-04', name: '전열교환기(ERV) 설치 상세도', inner: innerErv }
};
export const DETAIL_KINDS = ['4way', '2way', 'odu', 'erv'];
export function detailMetaOf(kind) { return DETAILS[kind] || DETAILS['4way']; }

/* 개별 상세도 시트 SVG (1000×700 : 내부 800×640 + 우측 도곽 160×640) */
export function buildDetailSheetSvg(kind, meta = {}) {
  const d = DETAILS[kind] || DETAILS['4way'];
  const prefix = meta.prefix || 'M';
  const no = `${prefix}-${d.no.split('-')[1]}`;
  const m = { ...meta, drawingName: d.name, drawingNo: no };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 700" class="detail-svg" role="img" aria-label="${escX(d.name)}" font-family="${FONT}">` +
    DEFS +
    `<rect width="1000" height="700" rx="8" fill="#0A1322"/>` +
    `<rect x="6" y="6" width="988" height="688" rx="6" fill="none" stroke="rgba(56,189,248,0.35)" stroke-width="1.4"/>` +
    `<g transform="translate(14,26)">${d.inner()}</g>` +
    titleBlockG(824, 26, 162, 640, m) +
    `</svg>`;
}

/* 4종 일람 시트 SVG (1500×1000 → PNG 2400×1600) */
export function buildDetailCombinedSvg(meta = {}) {
  const prefix = meta.prefix || 'M';
  const W = 1500, H = 1000;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="2400" height="1600" font-family="${FONT}">` + DEFS;
  s += `<rect width="${W}" height="${H}" fill="#0A1322"/>`;
  s += `<rect x="6" y="6" width="${W - 12}" height="${H - 12}" rx="8" fill="none" stroke="rgba(56,189,248,0.35)" stroke-width="1.6"/>`;
  s += T(18, 26, '에어산출 PRO · 표준 설치 상세도 일람 (4종)', 18, '#E0F2FE', 'start', 900);
  s += T(W - 18, 26, `${meta.company || '다온소프트'} · ${meta.siteName || '현장명 미입력'} · ${meta.date || ''}`, 11.5, CY, 'end', 800);
  const sc = 0.75, pw = 800 * sc, ph = 640 * sc;
  const positions = [[14, 40], [14 + pw + 12, 40], [14, 40 + ph + 10], [14 + pw + 12, 40 + ph + 10]];
  DETAIL_KINDS.forEach((k, i) => {
    const d = DETAILS[k];
    const [px, py] = positions[i];
    s += `<rect x="${px - 3}" y="${py - 3}" width="${pw + 6}" height="${ph + 6}" fill="#0B1424" stroke="#1E3A5F" stroke-width="1.2"/>`;
    s += `<g transform="translate(${px},${py}) scale(${sc})">${d.inner()}</g>`;
  });
  s += titleBlockG(1264, 40, 222, 900, { ...meta, drawingName: '표준 설치 상세도 일람', drawingNo: `${prefix}-00` });
  s += T(18, 988, '⚠ 모든 치수는 일반 참고 치수 — 제조사 승인도 · 현장 실측 확인 후 시공. 에어산출 PRO v4.0 · 다온소프트 DAONSOFT', 10.5, '#FCD34D', 'start', 800);
  s += `</svg>`;
  return s;
}

export async function renderDetailsPng(meta = {}) {
  const svg = buildDetailCombinedSvg(meta);
  return await rasterizeSvg(svg, 2400, 1600);
}

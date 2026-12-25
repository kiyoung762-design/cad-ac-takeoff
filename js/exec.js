/* =====================================================================
   에어산출 PRO v4.0 — 내부 실행내역서 (원가 · 순이익 · 마진율)
   고객 제출용 견적/보고서와 완전 분리 — 내부 전용 계산·엑셀·인쇄
   · 기본 실행원가율 프리셋: 자재 매입률 78% · 외주 노무율 82% · 중장비/받침대 실비 100%
   · 항목별 실행 단가 직접 덮어쓰기 가능 (localStorage 자동 저장)
   ===================================================================== */

export function defaultExec() {
  return { rates: { material: 78, labor: 82, expense: 100 }, overrides: {} };
}
export function normalizeExec(exec) {
  const d = defaultExec();
  if (!exec || typeof exec !== 'object') return d;
  const r = exec.rates || {};
  const num = (v, dv) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(200, n)) : dv; };
  return {
    rates: { material: num(r.material, 78), labor: num(r.labor, 82), expense: num(r.expense, 100) },
    overrides: (exec.overrides && typeof exec.overrides === 'object') ? exec.overrides : {}
  };
}

const ACTUAL_GROUP_RE = /(받침대|중장비)/;

export function computeExec(tk, state) {
  const exec = normalizeExec(state && state.exec);
  const R = exec.rates;
  const rows = [];
  let execRowsCost = 0, quoteRowsAmt = 0;
  for (const r of (tk && tk.materials) || []) {
    const qty = Number(r.qty) || 0;
    const isActual = ACTUAL_GROUP_RE.test(r.group || '');
    const ov = (exec.overrides && exec.overrides[r.id]) || {};
    const hasMat = ov.mat !== undefined && ov.mat !== null && ov.mat !== '';
    const hasLabor = ov.labor !== undefined && ov.labor !== null && ov.labor !== '';
    const mRate = isActual ? 1 : R.material / 100;
    const lRate = isActual ? 1 : R.labor / 100;
    const autoMatUnit = Math.round((Number(r.matPrice) || 0) * mRate * 100) / 100;
    const autoLaborUnit = Math.round((Number(r.laborPrice) || 0) * lRate * 100) / 100;
    const execMatUnit = hasMat ? Math.max(0, Number(ov.mat) || 0) : autoMatUnit;
    const execLaborUnit = hasLabor ? Math.max(0, Number(ov.labor) || 0) : autoLaborUnit;
    const quoteAmt = Math.round((Number(r.matAmt) || 0) + (Number(r.laborAmt) || 0));
    const execMat = Math.round(qty * execMatUnit);
    const execLabor = Math.round(qty * execLaborUnit);
    const execAmt = execMat + execLabor;
    const margin = quoteAmt - execAmt;
    rows.push({
      id: r.id, group: r.group, name: r.name, spec: r.spec, unit: r.unit, qty,
      quoteMat: Number(r.matPrice) || 0, quoteLabor: Number(r.laborPrice) || 0, quoteAmt,
      autoMatUnit, autoLaborUnit, execMatUnit, execLaborUnit, execMat, execLabor, execAmt,
      margin, marginPct: quoteAmt > 0 ? Math.round(margin / quoteAmt * 1000) / 10 : 0,
      isActual, hasMat, hasLabor, lossPct: r.loss || 0
    });
    execRowsCost += execAmt; quoteRowsAmt += quoteAmt;
  }
  const quoteSubtotal = tk ? Number(tk.totals.subtotal) || 0 : 0;
  const quoteVat = tk ? Number(tk.totals.vat) || 0 : 0;
  const quoteGrand = tk ? Number(tk.totals.grand) || 0 : 0;
  const expense = tk ? Number(tk.totals.expense) || 0 : 0;
  const execExpense = Math.round(expense * R.expense / 100);
  const execTotal = execRowsCost + execExpense;
  const netProfit = quoteSubtotal - execTotal;
  const marginPct = quoteSubtotal > 0 ? Math.round(netProfit / quoteSubtotal * 1000) / 10 : 0;
  return {
    rates: R, overrides: exec.overrides, rows,
    quoteRowsAmt, quoteSubtotal, quoteVat, quoteGrand, expense, execExpense,
    execRowsCost, execTotal, netProfit, marginPct
  };
}

const fmtW = (v) => Math.round(Number(v) || 0).toLocaleString('ko-KR');

/* 내부용 실행내역서 엑셀 데이터 (2시트: 수익요약 · 항목별견적vs실행) */
export function buildExecWorkbookData(tk, state, ex) {
  const site = (state && state.site) || {};
  const s1 = [];
  s1.push(['에어산출 PRO v4.0 — 내부용 실행내역서 (원가 · 수익성) — 대외비']);
  s1.push([`생성일시: ${new Date().toLocaleString('ko-KR')}`]);
  s1.push([]);
  s1.push(['현장명', site.name || '', '', '작성일', site.date || '']);
  s1.push(['고객명', site.customer || '', '', '작성자', site.author || '']);
  s1.push(['도면', (state && state._docName) || '', '', '참고', '내부 열람용 — 고객 제출용 문서에 포함하지 마세요']);
  s1.push([]);
  s1.push(['■ 실행원가율 프리셋']);
  s1.push(['구분', '적용률 (%)', '비고']);
  s1.push(['자재 매입률', ex.rates.material, '장비·자재 매입 원가율 (참고 프리셋)']);
  s1.push(['외주 노무율', ex.rates.labor, '인건비·외주 노무 원가율 (참고 프리셋)']);
  s1.push(['경비·중장비 실비율', ex.rates.expense, '받침대·중장비·식대 등 실비 100% 기준']);
  s1.push([]);
  s1.push(['■ 수익 요약']);
  s1.push(['항목', '금액 (원)', ' 비율 (%)']);
  s1.push(['제안 견적가 (VAT 별도)', ex.quoteSubtotal, ex.quoteSubtotal > 0 ? 100 : 0]);
  s1.push(['실행 원가 합계 (장비·자재·노무·경비)', ex.execTotal, ex.quoteSubtotal > 0 ? Math.round(ex.execTotal / ex.quoteSubtotal * 1000) / 10 : 0]);
  s1.push(['  ↳ 항목 실행 원가 합계', ex.execRowsCost, ex.quoteSubtotal > 0 ? Math.round(ex.execRowsCost / ex.quoteSubtotal * 1000) / 10 : 0]);
  s1.push(['  ↳ 경비 (식대 등) 실행 원가', ex.execExpense, ex.quoteSubtotal > 0 ? Math.round(ex.execExpense / ex.quoteSubtotal * 1000) / 10 : 0]);
  s1.push(['예상 순이익 (원)', ex.netProfit, ex.marginPct]);
  s1.push(['마진율 (%)', ex.marginPct, '']);
  s1.push(['부가세 (참고)', ex.quoteVat, '']);
  s1.push(['총 견적 금액 (VAT 포함)', ex.quoteGrand, '']);
  s1.push([]);
  s1.push(['고지', '모든 실행 단가는 참고 프리셋(자재 78% · 노무 82% · 실비 100%) 기반이며 항목별로 직접 덮어쓸 수 있습니다. 내부 열람용 대외비 문서입니다.']);
  s1.push(['안내', '고객 제출용 .xlsx(5시트)와 종합 설계 보고서 PDF에는 실행 원가·마진·순이익이 포함되지 않습니다.']);

  const s2 = [['항목별 견적 vs 실행 비교 — 에어산출 PRO v4.0 (내부용 · 대외비)'], [], ['구분', '품명', '규격', '단위', '수량', '견적 자재단가', '견적 노무단가', '견적 금액', '실행 자재단가', '실행 노무단가', '실행 원가', '마진액', '마진율 (%)', '비고']];
  for (const r of ex.rows) {
    const note = r.isActual ? '실비 100%' : [r.hasMat ? '자재 단가 직접 입력' : `자재 ${ex.rates.material}%`, r.hasLabor ? '노무 단가 직접 입력' : `노무 ${ex.rates.labor}%`].join(' · ');
    s2.push([r.group, r.name, r.spec, r.unit, r.qty, r.quoteMat, r.quoteLabor, r.quoteAmt, r.execMatUnit, r.execLaborUnit, r.execAmt, r.margin, r.marginPct, note]);
  }
  s2.push(['', '경비 (식대 등)', '', '', 1, '', '', ex.expense, '', '', ex.execExpense, ex.expense - ex.execExpense, ex.expense > 0 ? Math.round((ex.expense - ex.execExpense) / ex.expense * 1000) / 10 : 0, `경비 실비율 ${ex.rates.expense}%`]);
  s2.push(['', '합계', '', '', '', '', '', ex.quoteSubtotal, '', '', ex.execTotal, ex.netProfit, ex.marginPct, '제안 견적가(VAT 별도) 대비']);
  return { s1, s2 };
}

/* 내부용 실행내역서 인쇄/PDF HTML */
export function buildExecPrintHtml(tk, state, ex) {
  const site = (state && state.site) || {};
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let h = `<div class="p-head"><div><div class="p-title">내부용 실행내역서 (실행원가 · 수익성) — 대외비</div><div class="p-sub">${esc(site.company || '다온소프트')} DAONSOFT · 에어산출 PRO v4.0</div></div><div class="p-sub">작성일: ${esc(site.date || '')}</div></div>`;
  h += `<table class="p-meta"><tr><th style="width:14%">현장명</th><td style="width:36%">${esc(site.name || '-')}</td><th style="width:14%">고객명</th><td>${esc(site.customer || '-')}</td></tr>
    <tr><th>작성자</th><td>${esc(site.author || '-')}</td><th>도면</th><td>${esc((state && state._docName) || '-')}</td></tr></table>`;
  h += `<div class="p-sign" style="text-align:left; font-weight:900; border:1px solid #94A3B8; padding:6px 8px; margin-bottom:8px;">내부 열람용 — 고객 제출용 견적서·보고서·엑셀에는 이 문서의 실행원가·마진율·순이익이 포함되지 않습니다.</div>`;
  h += `<h2>1. 실행원가율 프리셋</h2><table><tr><th>구분</th><th class="r">적용률 (%)</th><th>비고</th></tr>
    <tr><td>자재 매입률</td><td class="r">${ex.rates.material}</td><td>장비·자재 매입 원가율 (참고 프리셋)</td></tr>
    <tr><td>외주 노무율</td><td class="r">${ex.rates.labor}</td><td>인건비·외주 노무 원가율 (참고 프리셋)</td></tr>
    <tr><td>경비·중장비 실비율</td><td class="r">${ex.rates.expense}</td><td>받침대·중장비·식대 등 실비 기준</td></tr></table>`;
  h += `<h2>2. 수익 요약</h2><table><tr><th>항목</th><th class="r">금액 (원)</th><th class="r">비율 (%)</th></tr>
    <tr><td>제안 견적가 (VAT 별도)</td><td class="r">${fmtW(ex.quoteSubtotal)}</td><td class="r">100.0</td></tr>
    <tr><td>실행 원가 합계 (항목 ${fmtW(ex.execRowsCost)} + 경비 ${fmtW(ex.execExpense)})</td><td class="r">${fmtW(ex.execTotal)}</td><td class="r">${ex.quoteSubtotal > 0 ? (ex.execTotal / ex.quoteSubtotal * 100).toFixed(1) : '0.0'}</td></tr>
    <tr><td><b>예상 순이익</b></td><td class="r"><b>${fmtW(ex.netProfit)}</b></td><td class="r"><b>${ex.marginPct.toFixed(1)}</b></td></tr>
    <tr><td>부가세 (참고) / 총 견적 (VAT 포함)</td><td class="r">${fmtW(ex.quoteVat)} / ${fmtW(ex.quoteGrand)}</td><td class="r">—</td></tr></table>`;
  h += `<h2>3. 항목별 견적 vs 실행 비교</h2><table><tr><th>구분</th><th>품명</th><th>규격</th><th>단위</th><th class="r">수량</th><th class="r">견적 금액</th><th class="r">실행 원가</th><th class="r">마진액</th><th class="r">마진율 (%)</th></tr>`;
  for (const r of ex.rows) {
    h += `<tr><td>${esc(r.group)}</td><td>${esc(r.name)}</td><td>${esc(r.spec)}</td><td>${esc(r.unit)}</td><td class="r">${Number(r.qty).toLocaleString('ko-KR')}</td><td class="r">${fmtW(r.quoteAmt)}</td><td class="r">${fmtW(r.execAmt)}</td><td class="r">${fmtW(r.margin)}</td><td class="r">${r.marginPct.toFixed(1)}</td></tr>`;
  }
  h += `<tr><td>경비</td><td>경비 (식대 등)</td><td>—</td><td>—</td><td class="r">1</td><td class="r">${fmtW(ex.expense)}</td><td class="r">${fmtW(ex.execExpense)}</td><td class="r">${fmtW(ex.expense - ex.execExpense)}</td><td class="r">${ex.expense > 0 ? ((ex.expense - ex.execExpense) / ex.expense * 100).toFixed(1) : '0.0'}</td></tr>`;
  h += `<tr><td colspan="5"><b>합계</b></td><td class="r"><b>${fmtW(ex.quoteSubtotal)}</b></td><td class="r"><b>${fmtW(ex.execTotal)}</b></td><td class="r"><b>${fmtW(ex.netProfit)}</b></td><td class="r"><b>${ex.marginPct.toFixed(1)}</b></td></tr></table>`;
  h += `<div class="p-sign">모든 실행 단가는 참고 프리셋(자재 ${ex.rates.material}% · 노무 ${ex.rates.labor}% · 실비 ${ex.rates.expense}%) 기반이며 항목별로 직접 덮어쓸 수 있습니다. 내부 열람용 · 대외비.</div>`;
  h += `<div class="p-foot"><span>${esc(site.company || '다온소프트')} · 에어산출 PRO v4.0 · 내부용 실행내역서</span><span>고객 제출용 문서와 분리 출력 · 브라우저 내 처리</span></div>`;
  return h;
}

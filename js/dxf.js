/* =====================================================================
   에어산출 PRO — ASCII DXF 파서 (의존성 없음)
   - LINE / LWPOLYLINE / POLYLINE+VERTEX / ARC / CIRCLE / INSERT(블록) /
     TEXT / MTEXT / DIMENSION 지원
   - 엔티티 색상(62·420) · 선종류(6) · 레이어(8) 원본값 보존
   - EUC-KR(CP949)·GBK 등 비UTF-8 DXF 코드페이지 디코딩 지원
   ===================================================================== */

export const ACI = {
  1: { name: '빨강', hex: '#FF0000' }, 2: { name: '노랑', hex: '#FFFF00' }, 3: { name: '초록', hex: '#00FF00' },
  4: { name: '청록', hex: '#00FFFF' }, 5: { name: '파랑', hex: '#0000FF' }, 6: { name: '자홍', hex: '#FF00FF' },
  7: { name: '흰색/검정', hex: '#FFFFFF' }, 8: { name: '진회색', hex: '#808080' }, 9: { name: '회색', hex: '#C0C0C0' },
  250: { name: '회색250', hex: '#333333' }, 251: { name: '회색251', hex: '#5B5B5B' }, 252: { name: '회색252', hex: '#848484' },
  253: { name: '회색253', hex: '#ADADAD' }, 254: { name: '회색254', hex: '#D6D6D6' }, 255: { name: '회색255', hex: '#FFFFFF' }
};
const HUE_NAMES = ['빨강', '주황', '노랑', '연두', '연두', '초록', '초록', '청록', '청록', '시안', '하늘', '하늘', '파랑', '파랑', '남색', '보라', '보라', '자주', '자홍', '자홍', '분홍', '분홍', '빨강', '빨강'];
const LEVELS = [1.0, 0.78, 0.56, 0.36, 0.2];

function hsl2hex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  const hx = v => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return '#' + hx(r) + hx(g) + hx(b);
}

export function aciInfo(aci) {
  aci = Math.abs(parseInt(aci, 10) || 7);
  if (ACI[aci]) return { aci, ...ACI[aci] };
  if (aci >= 10 && aci <= 249) {
    const idx = aci - 10, hueIdx = Math.floor(idx / 10) % 24, rem = idx % 10;
    const level = LEVELS[Math.floor(rem / 2) % 5], sat = (rem % 2 === 0) ? 1 : 0.45;
    const hex = hsl2hex(hueIdx * 15, sat, Math.max(0.08, level * 0.5));
    return { aci, name: `${HUE_NAMES[hueIdx]}계열 ${aci}`, hex };
  }
  return { aci, name: `색상 ${aci}`, hex: '#94A3B8' };
}

export function codepageToEncoding(cp) {
  const s = String(cp || '').toUpperCase().replace(/^ANSI_/, '');
  const map = { '949': 'euc-kr', '936': 'gbk', '932': 'shift_jis', '950': 'big5', '1250': 'windows-1250', '1251': 'windows-1251', '1252': 'windows-1252', '1253': 'windows-1253', '1254': 'windows-1254', '1255': 'windows-1255', '1256': 'windows-1256', '1257': 'windows-1257', '1258': 'windows-1258', '874': 'windows-874', '65001': 'utf-8' };
  return map[s] || 'euc-kr';
}

export function decodeDxfBuffer(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return new TextDecoder('utf-8').decode(u8.subarray(3));
  if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { /* not UTF-8 → codepage */ }
  const head = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 40000)));
  const m = head.match(/\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*([A-Za-z0-9_]+)/);
  const enc = codepageToEncoding(m ? m[1] : 'ANSI_949');
  try { return new TextDecoder(enc).decode(u8); } catch (e) { return new TextDecoder('utf-8').decode(u8); }
}

function decodeEscapes(s) {
  return String(s)
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%([dDcCpP])/g, (_, c) => ({ d: '°', D: '°', c: 'Ø', C: 'Ø', p: '±', P: '±' }[c] || _))
    .replace(/\\[AaCcFfHhQqTtWw][^;]*;/g, '')
    .replace(/\\P/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\\[LlOoKk]/g, '')
    .trim();
}

function num(v) { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; }

export function parseDxf(text) {
  const lines = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length;) {
    const cs = lines[i].trim();
    if (!/^[-+]?\d+$/.test(cs)) { i++; continue; }
    pairs.push([parseInt(cs, 10), lines[i + 1].replace(/\r$/, '')]);
    i += 2;
  }

  const out = {
    header: { version: '', codepage: '', insunits: null },
    layers: {}, ltypes: {}, blocks: {}, entities: [], dims: [],
    stats: { unsupported: 0, paper: 0, rawEntities: 0 }
  };

  let i = 0;
  // ---- HEADER ----
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    if (c === 0 && v.trim() === 'ENDSEC') { i++; break; }
    if (c === 9) {
      const varName = v.trim();
      if (varName === '$ACADVER' && (pairs[i + 1] && pairs[i + 1][0] === 1)) { out.header.version = pairs[i + 1][1].trim(); i += 2; continue; }
      if (varName === '$DWGCODEPAGE' && (pairs[i + 1] && pairs[i + 1][0] === 3)) { out.header.codepage = pairs[i + 1][1].trim(); i += 2; continue; }
      if (varName === '$INSUNITS' && (pairs[i + 1] && pairs[i + 1][0] === 70)) { out.header.insunits = parseInt(pairs[i + 1][1], 10); i += 2; continue; }
    }
    i++;
  }

  // helper: parse an entity record starting at record-start index (pair 0 = type)
  // returns {ent, nextIndex, isVertex...}

  const readEntityRecord = (start) => {
    const type = pairs[start][1].trim().toUpperCase();
    const rec = { type, raw: [] };
    let j = start + 1;
    while (j < pairs.length && pairs[j][0] !== 0) { rec.raw.push(pairs[j]); j++; }
    return { rec, next: j };
  };

  const buildEntity = (rec, verts) => {
    const t = rec.type, raw = rec.raw;
    const e = { type: t, layer: '0', color: null, trueColor: null, linetype: null, ltscale: 1, paper: false, handle: null };
    const g = (code, dflt) => { const p = raw.find(p => p[0] === code); return p ? p[1] : dflt; };
    const gn = (code, dflt) => { const p = raw.find(p => p[0] === code); return p ? num(p[1]) : dflt; };
    const lay = g(8, '0'); e.layer = String(lay).trim() || '0';
    if (g(62) !== undefined) { const c = parseInt(g(62), 10); if (Number.isFinite(c)) e.color = c; }
    if (g(420) !== undefined) { const tc = parseInt(g(420), 10); if (Number.isFinite(tc)) e.trueColor = tc; }
    if (g(6) !== undefined) e.linetype = String(g(6)).trim().toUpperCase();
    if (g(48) !== undefined) e.ltscale = num(g(48)) || 1;
    e.paper = parseInt(g(67, '0'), 10) === 1;
    if (g(5) !== undefined) e.handle = String(g(5)).trim();

    if (t === 'LINE') {
      e.x1 = gn(10, 0); e.y1 = gn(20, 0); e.x2 = gn(11, 0); e.y2 = gn(21, 0);
    } else if (t === 'LWPOLYLINE') {
      const vs = [];
      let px = null;
      for (const [c, v] of raw) {
        if (c === 10) px = num(v);
        else if (c === 20 && px !== null) { vs.push({ x: px, y: num(v), bulge: 0 }); px = null; }
        else if (c === 42 && vs.length) vs[vs.length - 1].bulge = num(v);
      }
      e.pts = vs; e.closed = (parseInt(g(70, '0'), 10) & 1) === 1;
    } else if (t === 'POLYLINE') {
      e.pts = verts || []; e.closed = (parseInt(g(70, '0'), 10) & 1) === 1;
    } else if (t === 'CIRCLE') {
      e.cx = gn(10, 0); e.cy = gn(20, 0); e.r = gn(40, 0);
    } else if (t === 'ARC') {
      e.cx = gn(10, 0); e.cy = gn(20, 0); e.r = gn(40, 0); e.a0 = gn(50, 0); e.a1 = gn(51, 0);
    } else if (t === 'INSERT') {
      e.name = String(g(2, '')).trim(); e.x = gn(10, 0); e.y = gn(20, 0);
      e.sx = gn(41, 1) || 1; e.sy = gn(42, 1) || 1; e.rot = gn(50, 0);
      e.cols = parseInt(g(70, '1'), 10) || 1; e.rows = parseInt(g(71, '1'), 10) || 1;
      e.colSp = gn(44, 0); e.rowSp = gn(45, 0);
    } else if (t === 'TEXT') {
      e.x = gn(10, 0); e.y = gn(20, 0); e.h = gn(40, 100); e.rot = gn(50, 0);
      e.text = decodeEscapes(g(1, ''));
    } else if (t === 'MTEXT') {
      let s = ''; for (const [c, v] of raw) if (c === 3) s += v; s += g(1, '');
      e.x = gn(10, 0); e.y = gn(20, 0); e.h = gn(40, 100); e.rot = gn(50, 0); e.text = decodeEscapes(s);
    } else if (t === 'DIMENSION') {
      e.x1 = gn(13, 0); e.y1 = gn(23, 0); e.x2 = gn(14, 0); e.y2 = gn(24, 0);
      e.dx = gn(10, 0); e.dy = gn(20, 0); e.text = decodeEscapes(g(1, '<>')); e.rot = gn(50, 0);
      e.measured = gn(42, 0);
    }
    return e;
  };

  // ---- TABLES / BLOCKS / ENTITIES ----
  let section = '';
  let table = '';
  let curLayer = null, curLtype = null;
  let curBlock = null;       // {name, base, entities}
  let lastRecord = null;
  while (i < pairs.length) {
    const [c, v] = pairs[i];
    const vt = v.trim();
    if (c === 0) {
      const up = vt.toUpperCase();
      if (up === 'SECTION') { section = ''; i++; continue; }
      if (up === 'ENDSEC') { section = ''; table = ''; curBlock = null; i++; continue; }
      if (up === 'TABLE') { table = ''; i++; continue; }
      if (up === 'ENDTAB') { table = ''; curLayer = null; curLtype = null; i++; continue; }
      if (up === 'EOF') break;

      if (section === 'TABLES') {
        if (up === 'LAYER') {
          curLayer = { name: '', color: 7, trueColor: null, linetype: 'CONTINUOUS', flags: 0 };
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [cc, vv] = pairs[i];
            if (cc === 2) curLayer.name = vv.trim();
            else if (cc === 62) curLayer.color = parseInt(vv, 10);
            else if (cc === 420) curLayer.trueColor = parseInt(vv, 10);
            else if (cc === 6) curLayer.linetype = vv.trim().toUpperCase();
            else if (cc === 70) curLayer.flags = parseInt(vv, 10);
            i++;
          }
          if (curLayer.name) out.layers[curLayer.name] = curLayer;
          continue;
        }
        if (up === 'LTYPE') {
          curLtype = { name: '', desc: '', pattern: [] }; i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [cc, vv] = pairs[i];
            if (cc === 2) curLtype.name = vv.trim().toUpperCase();
            else if (cc === 3) curLtype.desc = vv.trim();
            else if (cc === 49) curLtype.pattern.push(num(vv));
            i++;
          }
          if (curLtype.name) out.ltypes[curLtype.name] = curLtype;
          continue;
        }
        i++; continue;
      }
      if (section === 'BLOCKS') {
        if (up === 'BLOCK') {
          curBlock = { name: '', base: { x: 0, y: 0 }, entities: [] }; i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [cc, vv] = pairs[i];
            if (cc === 2) curBlock.name = vv.trim();
            else if (cc === 10) curBlock.base.x = num(vv);
            else if (cc === 20) curBlock.base.y = num(vv);
            i++;
          }
          continue;
        }
        if (up === 'ENDBLK') {
          if (curBlock && curBlock.name && !/^\*(MODEL|PAPER)_SPACE/i.test(curBlock.name)) out.blocks[curBlock.name] = curBlock;
          curBlock = null; i++; continue;
        }
        // entity inside block
        const { rec, next } = readEntityRecord(i);
        const et = rec.type;
        if (et === 'VERTEX' || et === 'SEQEND' || et === 'ATTRIB' || et === 'ATTDEF') { i = next; continue; }
        if (['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'INSERT', 'TEXT', 'MTEXT'].includes(et)) {
          const e = buildEntity(rec);
          if (et === 'POLYLINE') {
            // collect following VERTEX records
            let k = next; const vs = [];
            while (k < pairs.length) {
              if (pairs[k][0] === 0) {
                const tt = pairs[k][1].trim().toUpperCase();
                if (tt === 'VERTEX') {
                  const vr = readEntityRecord(k); let vx = 0, vy = 0, vb = 0;
                  for (const [cc, vv] of vr.rec.raw) { if (cc === 10) vx = num(vv); else if (cc === 20) vy = num(vv); else if (cc === 42) vb = num(vv); }
                  vs.push({ x: vx, y: vy, bulge: vb }); k = vr.next; continue;
                }
                if (tt === 'SEQEND') { k = readEntityRecord(k).next; break; }
              }
              break;
            }
            e.pts = vs; curBlock.entities.push(e); i = k; continue;
          }
          curBlock.entities.push(e);
        }
        i = next; continue;
      }
      if (section === 'ENTITIES') {
        const { rec, next } = readEntityRecord(i);
        const et = rec.type;
        out.stats.rawEntities++;
        if (['VERTEX', 'SEQEND', 'ATTRIB', 'ATTDEF'].includes(et)) { i = next; continue; }
        if (et === 'POLYLINE') {
          let k = next; const vs = [];
          while (k < pairs.length) {
            if (pairs[k][0] === 0) {
              const tt = pairs[k][1].trim().toUpperCase();
              if (tt === 'VERTEX') {
                const vr = readEntityRecord(k); let vx = 0, vy = 0, vb = 0;
                for (const [cc, vv] of vr.rec.raw) { if (cc === 10) vx = num(vv); else if (cc === 20) vy = num(vv); else if (cc === 42) vb = num(vv); }
                vs.push({ x: vx, y: vy, bulge: vb }); k = vr.next; continue;
              }
              if (tt === 'SEQEND') { k = readEntityRecord(k).next; break; }
            }
            break;
          }
          const e = buildEntity(rec, vs);
          if (e.paper) out.stats.paper++; else out.entities.push(e);
          i = k; continue;
        }
        if (et === 'INSERT') {
          const e = buildEntity(rec);
          // skip ATTRIB sequence
          let k = next;
          if (k < pairs.length && pairs[k][0] === 0 && pairs[k][1].trim().toUpperCase() === 'ATTRIB') {
            while (k < pairs.length) {
              const tt = pairs[k][1].trim().toUpperCase();
              if (tt === 'SEQEND') { k = readEntityRecord(k).next; break; }
              k = readEntityRecord(k).next;
            }
          }
          if (e.paper) out.stats.paper++; else out.entities.push(e);
          i = k; continue;
        }
        if (et === 'DIMENSION') {
          const e = buildEntity(rec);
          if (!e.paper) out.dims.push(e);
          i = next; continue;
        }
        if (['LINE', 'LWPOLYLINE', 'CIRCLE', 'ARC', 'TEXT', 'MTEXT'].includes(et)) {
          const e = buildEntity(rec);
          if (e.paper) out.stats.paper++; else out.entities.push(e);
          i = next; continue;
        }
        out.stats.unsupported++;
        i = next; continue;
      }
      i++; continue;
    }
    // non-zero codes
    if (c === 2 && section === '') {
      const up = vt.toUpperCase();
      if (['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES', 'CLASSES', 'OBJECTS'].includes(up)) section = up;
      i++; continue;
    }
    if (c === 2 && section === 'TABLES') { table = vt.toUpperCase(); i++; continue; }
    i++;
  }

  // ---- resolve effective color / linetype ----
  for (const key in out.layers) {
    const L = out.layers[key];
    if (L.color < 0) { L.off = true; L.color = -L.color; }
    if (!out.ltypes[L.linetype]) out.ltypes[L.linetype] = { name: L.linetype, desc: '', pattern: [] };
  }
  for (const key in out.ltypes) {
    if (key === '') delete out.ltypes[key];
  }
  const layerOf = (n) => out.layers[n] || out.layers['0'] || { color: 7, linetype: 'CONTINUOUS' };

  const resolve = (e, parent) => {
    const L = layerOf(e.layer);
    let aci, hex, trueColor = null;
    if (e.trueColor !== null && e.trueColor !== undefined) {
      trueColor = e.trueColor; hex = '#' + (e.trueColor & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
    } else if (e.color === null || e.color === undefined || e.color === 256) {
      if (parent) { /* ByLayer inside block inserted with inherit rules */ }
      if (L.trueColor !== null && L.trueColor !== undefined && (e.color === null || e.color === undefined || e.color === 256)) {
        trueColor = L.trueColor; hex = '#' + (L.trueColor & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
      } else { aci = Math.abs(L.color || 7); hex = aciInfo(aci).hex; }
      if (parent && (e.layer === '0' || e.color === 256)) { /* keep layer color for non-0 layers; for layer 0 block entities below ByBlock branch handles it */ }
    } else if (e.color === 0) {
      // ByBlock
      if (parent) { aci = parent.aci; hex = parent.hex; trueColor = parent.trueColor; }
      else { aci = 7; hex = ACI[7].hex; }
    } else {
      aci = Math.abs(e.color); hex = aciInfo(aci).hex;
    }
    // block sub-entity on layer 0 without explicit color → ByBlock (inherit from INSERT)
    if (parent && (e.color === null || e.color === undefined || e.color === 256 || e.color === 0) && e.layer === '0') {
      aci = parent.aci; hex = parent.hex; trueColor = parent.trueColor;
    }
    const ck = trueColor !== null && trueColor !== undefined ? `RGB:${'#' + (trueColor & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase()}` : `ACI:${aci}`;
    const cLabel = trueColor !== null && trueColor !== undefined ? `RGB ${'#' + (trueColor & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase()}` : `${aciInfo(aci).name} (${aci})`;
    let lt = e.linetype;
    if (!lt || lt === 'BYLAYER') lt = (L.linetype || 'CONTINUOUS');
    if (lt === 'BYBLOCK') lt = parent ? parent.lt : 'CONTINUOUS';
    const ltDef = out.ltypes[lt] || { name: lt, desc: '', pattern: [] };
    return { ck, aci, hex, trueColor, cLabel, lt, ltDef };
  };

  for (const e of out.entities) {
    const r = resolve(e, null);
    Object.assign(e, { eff: r });
  }
  for (const bn in out.blocks) {
    const blk = out.blocks[bn];
    blk.ltMap = {};
    for (const be of blk.entities) {
      const r = resolve(be, null);
      Object.assign(be, { eff: r });
    }
  }
  return out;
}

/* ---------------- 기하 유틸 ---------------- */

export function bulgeArc(p1, p2, bulge) {
  // returns array of interpolated points from p1 to p2 (excluding p1, including p2) for bulge segment
  const dx = p2.x - p1.x, dy = p2.y - p1.y, chord = Math.hypot(dx, dy);
  if (!bulge || chord < 1e-9) return [p2];
  const theta = 4 * Math.atan(Math.abs(bulge));         // included angle
  const r = chord / (2 * Math.sin(theta / 2));
  const h = r * Math.cos(theta / 2) * (bulge >= 0 ? 1 : -1);
  const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
  const nx = -dy / chord, ny = dx / chord;
  const cx = mx + nx * h, cy = my + ny * h;
  let a0 = Math.atan2(p1.y - cy, p1.x - cx), a1 = Math.atan2(p2.y - cy, p2.x - cx);
  let sweep = a1 - a0;
  if (bulge > 0) { while (sweep <= 0) sweep += Math.PI * 2; } else { while (sweep >= 0) sweep -= Math.PI * 2; }
  const steps = Math.max(2, Math.ceil(theta / (Math.PI / 18)));
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + sweep * (i / steps);
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

export function bulgeLen(p1, p2, bulge) {
  const chord = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (!bulge || chord < 1e-9) return chord;
  const theta = 4 * Math.atan(Math.abs(bulge));
  const r = chord / (2 * Math.sin(theta / 2));
  return r * theta;
}

export function polySegmentLen(pts, closed) {
  let L = 0;
  for (let i = 0; i < pts.length - 1; i++) L += bulgeLen(pts[i], pts[i + 1], pts[i].bulge);
  if (closed && pts.length > 2) L += bulgeLen(pts[pts.length - 1], pts[0], pts[pts.length - 1].bulge);
  return L;
}

export function lineLen(e) { return Math.hypot(e.x2 - e.x1, e.y2 - e.y1); }
export function arcLen(e) {
  let a = e.a1 - e.a0; while (a < 0) a += 360; while (a >= 360) a -= 360;
  return e.r * a * Math.PI / 180;
}

/* 꺾임점(엘보) 계산: 20° 초과 회전하는 내부 꼭짓점 */
export function polyBends(pts, closed) {
  const n = pts.length; const res = { bends: 0, el90: 0, el45: 0, other: 0 };
  if (n < 3) return res;
  const idxs = [];
  for (let i = 1; i < n - 1; i++) idxs.push(i);
  if (closed) idxs.push(0);
  for (const i of idxs) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
    const v1x = p1.x - p0.x, v1y = p1.y - p0.y, v2x = p2.x - p1.x, v2y = p2.y - p1.y;
    const n1 = Math.hypot(v1x, v1y), n2 = Math.hypot(v2x, v2y);
    if (n1 < 1e-9 || n2 < 1e-9) continue;
    const cosv = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
    const turn = Math.acos(cosv) * 180 / Math.PI;
    if (turn > 20) {
      res.bends++;
      if (Math.abs(turn - 90) <= 12) res.el90++;
      else if (Math.abs(turn - 45) <= 15) res.el45++;
      else res.other++;
    }
  }
  return res;
}

/* ---------------- 선종류 → 표시 dash 패턴 ---------------- */
export function ltStyle(name, ltDef) {
  const n = (name || 'CONTINUOUS').toUpperCase();
  const pat = ltDef && ltDef.pattern && ltDef.pattern.length ? ltDef.pattern : null;
  if (n === 'CONTINUOUS' || n === 'BYLAYER' || n === 'BYBLOCK') return { cls: 'solid', dash: null, label: '실선 (CONTINUOUS)' };
  if (pat) {
    if (pat.length === 1) return { cls: 'dot', dash: [0.6, Math.abs(pat[0])], label: `${ltKoName(n)} (${n})` };
    return { cls: 'dash', dash: pat.map(Math.abs), label: `${ltKoName(n)} (${n})` };
  }
  if (/DASH|HIDDEN/.test(n)) return { cls: 'dash', dash: [6, 3], label: `${ltKoName(n)} (${n})` };
  if (/CENTER|DASHDOT/.test(n)) return { cls: 'center', dash: [12, 3, 2, 3], label: `${ltKoName(n)} (${n})` };
  if (/PHANTOM/.test(n)) return { cls: 'center', dash: [14, 3, 2, 3, 2, 3], label: `${ltKoName(n)} (${n})` };
  if (/DOT/.test(n)) return { cls: 'dot', dash: [1, 3], label: `${ltKoName(n)} (${n})` };
  return { cls: 'dash', dash: [5, 2.5], label: `${ltKoName(n)} (${n})` };
}
export function ltKoName(n) {
  const u = String(n).toUpperCase();
  if (u === 'CONTINUOUS') return '실선';
  if (u === 'DASHED') return '파선';
  if (u === 'HIDDEN') return '숨김선';
  if (u === 'CENTER') return '일점쇄선';
  if (u === 'DASHDOT') return '일점쇄선';
  if (u === 'PHANTOM') return '이점쇄선';
  if (u === 'DOT') return '점선';
  return '선종류';
}

/* ---------------- 블록 펼치기 ---------------- */
/* 모델 공간 엔티티 → 렌더 프리미티브(월드 좌표) 목록 */
export function flattenPrimitives(parsed) {
  const prims = [];
  const blocks = parsed.blocks;

  function applyXf(m, x, y) { return { x: m[0] * x + m[1] * y + m[2], y: m[3] * x + m[4] * y + m[5] }; }
  function mul(m, n) { // m ∘ n
    return [m[0] * n[0] + m[1] * n[3], m[0] * n[1] + m[1] * n[4], m[0] * n[2] + m[1] * n[5] + m[2],
            m[3] * n[0] + m[4] * n[3], m[3] * n[1] + m[4] * n[4], m[3] * n[2] + m[4] * n[5] + m[5]];
  }
  function insertMatrix(e, base) {
    const r = (e.rot || 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    // translate(e.x,e.y) ∘ rotate ∘ scale(sx,sy) ∘ translate(-base.x,-base.y)
    const t = [1, 0, e.x, 0, 1, e.y];
    const rot = [c, -s, 0, s, c, 0];
    const sc = [e.sx, 0, 0, 0, e.sy, 0];
    const tb = [1, 0, -base.x, 0, 1, -base.y];
    return mul(mul(mul(t, rot), sc), tb);
  }

  let depth = 0;
  function emit(e, m, inherited) {
    const eff = e.eff || { ck: 'ACI:7', hex: '#FFFFFF', lt: 'CONTINUOUS', cLabel: '흰색/검정 (7)', aci: 7 };
    // 블록 내부 엔티티는 INSERT의 그룹 특성(레이어·색상·선종류)을 그대로 물려받는다
    const layer = inherited ? inherited.layer : e.layer;
    const ck = inherited ? inherited.ck : eff.ck;
    const lt = inherited ? inherited.lt : eff.lt;
    const hex = inherited ? inherited.hex : eff.hex;
    const gk = { layer, ck, lt };
    if (e.type === 'LINE') {
      const a = applyXf(m, e.x1, e.y1), b = applyXf(m, e.x2, e.y2);
      prims.push({ type: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, hex, ...gk, src: e, top: !inherited });
    } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      const pts = [];
      const raw = e.pts || [];
      for (let i = 0; i < raw.length; i++) {
        const p = applyXf(m, raw[i].x, raw[i].y);
        pts.push({ x: p.x, y: p.y, bulge: raw[i].bulge || 0 });
      }
      prims.push({ type: 'poly', pts, closed: !!e.closed, hex, ...gk, src: e, top: !inherited });
    } else if (e.type === 'CIRCLE') {
      const c = applyXf(m, e.cx, e.cy);
      const sc = Math.hypot(m[0], m[3]);
      prims.push({ type: 'circle', cx: c.x, cy: c.y, r: e.r * sc, hex, ...gk, src: e, top: !inherited });
    } else if (e.type === 'ARC') {
      const c = applyXf(m, e.cx, e.cy);
      const sc = Math.hypot(m[0], m[3]);
      prims.push({ type: 'arc', cx: c.x, cy: c.y, r: e.r * sc, a0: e.a0, a1: e.a1, hex, ...gk, src: e, top: !inherited });
    } else if (e.type === 'TEXT' || e.type === 'MTEXT') {
      const p = applyXf(m, e.x, e.y);
      const sc = Math.hypot(m[0], m[3]);
      prims.push({ type: 'text', x: p.x, y: p.y, h: (e.h || 100) * sc, text: e.text || '', rot: e.rot || 0, hex, ...gk, src: e, top: !inherited });
    } else if (e.type === 'INSERT') {
      const blk = blocks[e.name];
      if (!blk || depth >= 6) return;
      const im = insertMatrix(e, blk.base || { x: 0, y: 0 });
      const m2 = mul(m, im);
      const parent = inherited ? inherited : { layer: e.layer, ck: eff.ck, lt: eff.lt, hex: eff.hex };
      depth++;
      for (const be of blk.entities) emit(be, m2, parent);
      depth--;
    }
  }
  const identity = [1, 0, 0, 0, 1, 0];
  for (const e of parsed.entities) emit(e, identity, null);

  // dimensions
  for (const d of parsed.dims) {
    prims.push({ type: 'dim', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, dx: d.dx, dy: d.dy, text: d.text, measured: d.measured, hex: '#94A3B8', layer: d.layer, ck: 'ACI:8', lt: 'CONTINUOUS', dim: true, top: true });
  }
  return prims;
}

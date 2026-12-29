/* ファイルの読み込み。CSV / TSV / Excel(.xlsx) / JSON / 貼り付け */
(function (root) {
  'use strict';

  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
    catch (e) { return new TextDecoder('shift_jis').decode(b); } // 日本語Excelや競馬データに多い
  }

  function splitDelimited(text, sep) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
      } else if (c === '"' && cur === '') q = true;
      else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  function parseText(text) {
    text = text.replace(/^\uFEFF/, '');
    const head = text.trimStart();
    if (head[0] === '[' || head[0] === '{') { try { return fromJSON(JSON.parse(text)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; } }
    // 区切り文字は、先頭数行で列数がいちばん多くそろうものを選ぶ
    const sample = text.split(/\r\n|\n|\r/).slice(0, 20).join('\n');
    let best = ',', score = 0;
    for (const sep of ['\t', ',', ';', '|']) {
      const r = splitDelimited(sample, sep).filter(x => x.some(v => v.trim()));
      const w = r.map(x => x.length).sort((a, b) => a - b), med = w[w.length >> 1] || 0;
      if (med > score) { score = med; best = sep; }
    }
    return toTable(splitDelimited(text, best));
  }

  function fromJSON(j) {
    if (!Array.isArray(j)) j = Object.values(j).find(v => Array.isArray(v) && v.length && typeof v[0] === 'object');
    if (!j || !j.length) throw new Error('JSONの中に表の形のデータが見つかりませんでした。');
    if (Array.isArray(j[0])) return toTable(j);
    const keys = [...new Set(j.flatMap(o => Object.keys(o || {})))];
    return toTable([keys, ...j.map(o => keys.map(k => (o && o[k] != null ? (typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k]) : '')))]);
  }

  function toTable(raw) {
    const str = v => (v == null ? '' : String(v).trim());
    let rows = raw.map(r => r.map(str)).filter(r => r.some(v => v !== ''));
    if (rows.length < 2) throw new Error('表として読めるデータがありませんでした。1行目に見出し、2行目以降にデータがある形にしてください。');
    // 表題などの行を飛ばして見出しを探す
    const fill = r => r.filter(v => v !== '').length;
    const width = Math.max(...rows.slice(0, 15).map(fill));
    const h = Math.max(0, rows.slice(0, 15).findIndex(r => fill(r) >= width * 0.8));
    rows = rows.slice(h);
    const w = Math.max(...rows.slice(0, 200).map(r => r.length));
    if (w < 2) throw new Error('列が1つしかありません。カンマ区切りかタブ区切りの表を入れてください。');
    const numeric = v => v !== '' && Number.isFinite(Number(v.replace(/,/g, '')));
    const noHead = rows[0].filter(numeric).length > rows[0].length * 0.6 && rows[0].length > 1;
    const head = noHead ? Array(w).fill('') : rows.shift();
    const seen = new Map(), headers = [];
    for (let i = 0; i < w; i++) {
      const n = head[i] || `列${i + 1}`, c = (seen.get(n) || 0) + 1;
      seen.set(n, c); headers.push(c > 1 ? `${n}(${c})` : n);
    }
    return { headers, rows: rows.map(r => headers.map((_, i) => r[i] ?? '')) };
  }

  // ── Excel (.xlsx) は zip + XML なのでブラウザの機能だけで読む
  async function unzip(buf) {
    const d = new DataView(buf), n = buf.byteLength;
    let e = n - 22;
    while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Excelファイルとして読めませんでした。');
    const files = new Map();
    let p = d.getUint32(e + 16, true);
    for (let k = d.getUint16(e + 10, true); k > 0; k--) {
      const method = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), nl = d.getUint16(p + 28, true);
      const off = d.getUint32(p + 42, true), name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl));
      files.set(name, { method, size, off });
      p += 46 + nl + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    }
    return async name => {
      const f = files.get(name);
      if (!f) return null;
      const s = f.off + 30 + d.getUint16(f.off + 26, true) + d.getUint16(f.off + 28, true), data = new Uint8Array(buf, s, f.size);
      const text = f.method === 0 ? new TextDecoder().decode(data)
        : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      return new DOMParser().parseFromString(text, 'application/xml');
    };
  }

  async function parseXlsx(buf) {
    const open = await unzip(buf);
    const all = (n, t) => (n ? [...n.getElementsByTagNameNS('*', t)] : []);
    const book = await open('xl/workbook.xml');
    if (!book) throw new Error('Excelファイルとして読めませんでした。');
    const rels = new Map(all(await open('xl/_rels/workbook.xml.rels'), 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const plain = n => all(n, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join(''); // ふりがなは除く
    const shared = all(await open('xl/sharedStrings.xml'), 'si').map(plain);
    const style = await open('xl/styles.xml');
    const fmt = new Map(all(style, 'numFmt').map(f => [+f.getAttribute('numFmtId'), f.getAttribute('formatCode')]));
    const isDate = all(all(style, 'cellXfs')[0], 'xf').map(x => {
      const id = +x.getAttribute('numFmtId');
      if (fmt.has(id)) return /[yd年]/i.test(fmt.get(id).replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));
      return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
    });
    const pr = all(book, 'workbookPr')[0], base = pr && /^(1|true)$/.test(pr.getAttribute('date1904') || '') ? 24107 : 25569;

    let best = null, err = null;
    for (const s of all(book, 'sheet')) {
      const id = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || s.getAttribute('r:id');
      const target = rels.get(id) || '';
      const doc = await open(target[0] === '/' ? target.slice(1) : 'xl/' + target);
      if (!doc) continue;
      const rows = all(doc, 'row').map(r => {
        const out = []; let next = 0;
        for (const c of all(r, 'c')) {
          const ref = /^[A-Z]+/.exec(c.getAttribute('r') || '');
          const x = ref ? [...ref[0]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
          next = x + 1;
          const t = c.getAttribute('t'), v = all(c, 'v')[0];
          let val = v ? v.textContent : '';
          if (t === 's') val = shared[+val] ?? '';
          else if (t === 'inlineStr') val = plain(c);
          else if (t === 'b') val = val === '1' ? 'TRUE' : 'FALSE';
          else if (t === 'e') val = '';
          else if (!t || t === 'n') {
            if (val !== '' && isDate[+(c.getAttribute('s') || 0)]) val = new Date(Math.round((+val - base) * 864e5)).toISOString().slice(0, 10);
            else if (val !== '') val = String(+Number(val).toPrecision(15));
          }
          out[x] = val;
        }
        return Array.from(out, v => v ?? '');
      });
      try { const t = toTable(rows); if (!best || t.rows.length > best.rows.length) best = { ...t, sheet: s.getAttribute('name') }; } catch (e) { err = e; }
    }
    if (!best) throw err || new Error('Excelの中に表が見つかりませんでした。');
    return best;
  }

  async function readFile(file) {
    const ext = (/\.([^.]+)$/.exec(file.name) || [])[1]?.toLowerCase();
    const notTable = () => new Error('PDFと画像は使えません。CSVかExcelを選ぶか、表の部分をコピーして貼り付けてください。');
    if (/^image\/|\/pdf$/.test(file.type || '') || /^(pdf|png|jpe?g|gif|webp|bmp|heic|heif|tiff?|svg)$/.test(ext || '')) throw notTable();
    if (ext === 'xls') throw new Error('古い形式のExcel（.xls）は読めません。Excelで開いて「.xlsx」か「CSV」で保存し直してください。');
    const buf = await file.arrayBuffer(), b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
    if ([[0x25, 0x50, 0x44, 0x46], [0x89, 0x50, 0x4E, 0x47], [0xFF, 0xD8, 0xFF], [0x47, 0x49, 0x46, 0x38]].some(m => m.every((x, i) => b[i] === x))) throw notTable(); // 拡張子を変えたPDF・画像
    if (b[0] === 0x50 && b[1] === 0x4B) return parseXlsx(buf);
    return parseText(decode(buf));
  }

  // 同じ形の表を縦につなぐ。列は見出しの名前で合わせ、合わない表は使わずに理由を返す
  function combine(list) {
    const key = h => String(h).normalize('NFKC').trim().toLowerCase(), keys = list.map(x => x.table.headers.map(key));
    const fits = (a, b) => { const n = a.filter(k => b.includes(k)).length; return n >= 2 && n >= Math.min(a.length, b.length) / 2; };
    // いちばん多くの表と形が合うもの（同じなら行の多いもの）を基準にする
    let base = 0, top = [-1, -1];
    keys.forEach((k, i) => { const v = [keys.filter(q => fits(k, q)).length, list[i].table.rows.length]; if (v[0] > top[0] || (v[0] === top[0] && v[1] > top[1])) { top = v; base = i; } });
    const headers = list[base].table.headers.slice(), all = keys[base].slice(), skipped = [];
    let use = list.map((x, i) => ({ ...x, keys: keys[i] })).filter((x, i) => fits(keys[base], keys[i]) || (skipped.push({ name: x.name, why: '見出しがほかの表と合いません' }), false));
    for (const x of use) x.keys.forEach((k, j) => { if (!all.includes(k)) { all.push(k); headers.push(x.table.headers[j]); } });
    for (const x of use) { const map = all.map(k => x.keys.indexOf(k)); x.rows = x.table.rows.map(r => map.map(j => (j < 0 ? '' : r[j]))); }
    // 着順などの列が無い（空の）表は、これから予想する分なので最後に回す
    const filled = use.map(x => all.map((_, j) => x.rows.filter(r => r[j] !== '').length / x.rows.length));
    use.forEach((x, i) => { x.open = all.some((_, j) => filled[i][j] === 0 && filled.some(f => f[j] >= 0.4)); });
    use = use.filter(x => !x.open).concat(use.filter(x => x.open));
    // 同じ行が別のファイルにもあれば1回だけ数える
    const seen = new Set(), rows = [], files = [];
    for (const x of use) {
      const id = x.rows.map(r => JSON.stringify(r)), keep = x.rows.filter((_, i) => !seen.has(id[i]));
      id.forEach(k => seen.add(k)); for (const r of keep) rows.push(r);
      files.push({ name: x.name, rows: keep.length, dup: x.rows.length - keep.length });
    }
    return { table: { headers, rows }, files, skipped };
  }

  const toCSV = t => '\uFEFF' + [t.headers, ...t.rows].map(r => r.map(v => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\r\n');

  const api = { readFile, combine, parseText, parseXlsx, decode, toCSV };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JarbisIO = api;
})(typeof window !== 'undefined' ? window : globalThis);

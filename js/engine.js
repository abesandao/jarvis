/* JARVIS 予測エンジン。外部ライブラリなし。ブラウザでも Node でも動く。 */
(function (root) {
  'use strict';

  // ───────── 値の読み取り ─────────
  const BLANK = new Set(['', '-', '--', '---', '?', '??', '未定', '未', 'null', 'nan', 'n/a', 'na', 'none', '#n/a', 'ー', '−']);
  const norm = v => (v == null ? '' : String(v)).normalize('NFKC').trim();
  const isBlank = v => BLANK.has(norm(v).toLowerCase());

  const NUM_RE = /^[¥$€]?\s*([+-]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*(万|億)?([^\d\s()]{0,4})\s*(?:\([^)]*\))?$/i;
  const TIME_RE = /^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?(\.\d+)?$/;
  function readNum(v) {
    const s = norm(v);
    const t = TIME_RE.exec(s);
    if (t) {
      const f = t[4] ? +t[4] : 0;
      return { n: t[3] ? +t[1] * 3600 + +t[2] * 60 + +t[3] + f : +t[1] * 60 + +t[2] + f, unit: ':' };
    }
    const j = /^(\d)\.([0-5]\d)\.(\d{1,2})$/.exec(s); // 1.34.5 形式の走破時計
    if (j) return { n: +j[1] * 60 + +j[2] + +`0.${j[3]}`, unit: ':' };
    const m = NUM_RE.exec(s);
    if (!m) return null;
    let n = Number(m[1].replace(/,/g, ''));
    if (m[2]) n *= m[2] === '万' ? 1e4 : 1e8;
    return Number.isFinite(n) ? { n, unit: m[3] || '' } : null;
  }
  const parseNum = v => { const r = readNum(v); return r ? r.n : NaN; };

  function parseDate(v, compact) {
    const s = norm(v);
    let m = /^(\d{4})[-/.年](\d{1,2})(?:[-/.月](\d{1,2})日?)?月?(?:[\sT(].*)?$/.exec(s);
    if (!m && compact) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (!m) return NaN;
    const mo = +m[2], d = m[3] ? +m[3] : 1;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || +m[1] < 1800 || +m[1] > 2200) return NaN;
    return Date.UTC(+m[1], mo - 1, d) / 864e5;
  }

  // ───────── 列の分析 ─────────
  // 「Grid」「Paid」などの普通の単語を番号と取り違えないよう、くっついた id は大文字か決まった語だけ
  const ID_NAME = { test: n => /(^|[_\s-])id$|コード$|code$|^no\.?$|^#$|^通し番号$|url$|(race|horse|jockey|trainer|driver|player|team|user|customer|client|item|product|order|member)id$/i.test(n) || /ID$|[a-z]Id$/.test(n) };

  function analyzeColumns(table) {
    return table.headers.map((name, c) => {
      const raw = table.rows.map(r => r[c]);
      const filled = raw.filter(v => !isBlank(v));
      const distinct = new Set(filled.map(norm));
      const col = { name, index: c, filled: filled.length, distinct: distinct.size, type: 'empty', note: '' };
      if (!filled.length) return col;
      const compact = /日|date/i.test(name);
      let dates = 0, nums = 0;
      const units = new Set();
      for (const v of filled) {
        if (!Number.isNaN(parseDate(v, compact))) dates++;
        const r = readNum(v);
        if (r) { nums++; units.add(r.unit); }
      }
      const n = filled.length;
      if (dates / n >= 0.9) {
        col.type = 'date';
        col.values = raw.map(v => parseDate(v, compact));
      } else if (units.size <= 3 && (nums / n >= 0.9 || (nums / n >= 0.5 && RANK_NAME.test(name) && !PAST.test(name)))) {
        // 着順の列は「中止」「NC」「DNF」が多く混じっても順位として読む
        col.type = 'num';
        col.values = raw.map(v => (isBlank(v) ? NaN : parseNum(v)));
      } else {
        col.type = 'cat';
      }
      col.text = raw.map(v => (isBlank(v) ? '' : norm(v)));
      if (ID_NAME.test(name) || filled.slice(0, 20).every(v => /^https?:\/\//i.test(norm(v)))) col.id = true;
      if (col.type === 'cat' && n >= 20 && distinct.size > n * 0.9) col.id = true;
      if (col.type === 'num' && n >= 20 && distinct.size === n) {
        let seq = true;
        const vs = col.values.filter(x => !Number.isNaN(x));
        for (let i = 1; i < vs.length; i++) if (vs[i] - vs[i - 1] !== 1) { seq = false; break; }
        if (seq) col.id = true;
      }
      return col;
    });
  }

  // ───────── 何を当てるかの推測 ─────────
  const PAST = /前走|前回|過去|平均|通算|近\d|前\d|prev|last|avg|best|ベスト|持ち|予想|予測/i;
  const RANK_NAME = /^(確定)?着順|^順位|最終順位|^着$|^finish$|finish(ing|ed)?.?(pos|place|order|rank)|^rank(ing)?$|^(final.?)?plac(e|ing)$|^(final.?)?position$/i;
  const TARGET_NAME = /結果|勝敗|勝ち負け|解約|合否|離脱|購入有無|成約|目的変数|target|label|churn|surviv|outcome|result|default|売上|売り上げ|価格|値段|家賃|点数|得点|来客|気温|score|price|sales/i;
  const NAME_NAME = /馬名|選手名?|艇名|チーム|氏名|名前|商品名|物件名?|顧客|^name$|(horse|player|team|product|customer).?name|^(horse|player|driver|rider|athlete|team)$/i;
  const ODDS_NAME = /オッズ|odds/i;
  const POP_NAME = /人気|popularity|favou?rite/i;
  const AFTER_RACE = /タイム|走破|出走状態|^[1-4]角|着差|上がり|上り|後3f|通過|コーナー|賞金|払戻|配当|ペース|^time$|margin|prize|payout|dividend|finish.?time|running.?pos|behind|lengths|^sections?|sectional|split/i;

  function groupKeys(cols, idx, nRows) {
    const keys = new Array(nRows);
    for (let i = 0; i < nRows; i++) keys[i] = idx.map(c => (cols[c].text ? cols[c].text[i] : '')).join(' ');
    return keys;
  }

  function rankFit(cols, target, idx, nRows) {
    // 組ごとに「1位がちょうど1つ」になっている割合
    const keys = groupKeys(cols, idx, nRows), g = new Map();
    for (let i = 0; i < nRows; i++) {
      const y = cols[target].values[i];
      if (Number.isNaN(y)) continue;
      const e = g.get(keys[i]) || { n: 0, one: 0 };
      e.n++; if (y === 1) e.one++;
      g.set(keys[i], e);
    }
    let ok = 0;
    for (const e of g.values()) if (e.n >= 2 && e.one === 1) ok++;
    return g.size ? ok / g.size : 0;
  }

  const YEAR_NAME = /^(season|year|年度?|シーズン)$/i;
  const PLACE_NAME = /開催|競馬場|競艇場|会場|場所|場名|^場$|venue|course|track/i;
  function guessGroup(cols, target, nRows, ok = () => true) {
    const find = re => cols.filter(c => c.index !== target && ok(c) && c.text && re.test(c.name)).map(c => c.index);
    const ids = find(/レース.?id|race.?id|試合.?id|大会.?id|event.?id|match.?id|group/i);
    const races = find(/^レース(名|番号)?$|^r$|^r.?(番号|no)|競走(名|番号)|race|大会|試合|種目|第?何r|^レースno|^round$|^節$/i).filter(c => !ids.includes(c));
    const place = find(PLACE_NAME), day = cols.filter(c => c.index !== target && ok(c) && c.type === 'date').map(c => c.index);
    const date = day.concat(find(YEAR_NAME).filter(c => !day.includes(c))); // 日付がなくても「年＋大会」で区切れる
    const cand = [];
    for (const a of ids) cand.push([a]);
    for (const r of races) {
      cand.push([r]);
      for (const d of date) { cand.push([d, r]); for (const p of place) cand.push([d, p, r]); }
    }
    for (const d of date) { for (const p of place) cand.push([d, p]); cand.push([d]); }
    let best = null, score = 0.7;
    for (const g of cand) {
      const s = rankFit(cols, target, g, nRows);
      if (s > score + 0.01) { score = s; best = g; }
    }
    return best;
  }

  function taskFor(col) {
    return col.type === 'num' && col.distinct > 10 ? 'reg' : 'cls';
  }

  function guessSettings(table, cols) {
    const nRows = table.rows.length;
    const nameCol = cols.find(c => c.type === 'cat' && NAME_NAME.test(c.name)) || cols.find(c => c.text && NAME_NAME.test(c.name)) ||
      cols.find(c => c.type === 'cat' && c.distinct > nRows * 0.5) || cols.find(c => c.id && c.text);
    const base = { name: nameCol ? nameCol.index : -1, group: [], exclude: null };
    const usable = cols.filter(c => c.type !== 'empty' && c.type !== 'date' && !c.id);

    for (const c of usable) {
      if (c.type !== 'num' || !RANK_NAME.test(c.name) || PAST.test(c.name)) continue;
      const g = guessGroup(cols, c.index, nRows);
      if (g) return { ...base, task: 'rank', target: c.index, group: g, sure: true };
    }
    const odds = cols.find(c => c.type === 'num' && ODDS_NAME.test(c.name));
    const rankish = cols.find(c => RANK_NAME.test(c.name) && !PAST.test(c.name) && c.filled);
    if (odds && !rankish && !usable.some(c => TARGET_NAME.test(c.name) && c.index !== odds.index)) {
      const id = cols.find(c => c.text && /レース.?id|race.?id|^レース(名|番号)?$|^r$/i.test(c.name));
      return { ...base, task: 'odds', target: odds.index, group: id ? [id.index] : [], sure: true };
    }
    // 末尾の行だけ結果が空欄の列は「これから当てたいもの」とみなす。途中に散らばる空欄はただの欠損
    const tail = c => {
      let k = nRows;
      while (k > 0 && c.text[k - 1] === '') k--;
      return k < nRows && c.filled >= k * 0.98 && c.filled >= nRows * 0.4;
    };
    const free = usable.filter(c => !NAME_NAME.test(c.name) && !PAST.test(c.name) && (c.type === 'num' || c.distinct <= 20));
    const open = free.filter(tail), named = free.filter(c => TARGET_NAME.test(c.name));
    const pick = open.find(c => TARGET_NAME.test(c.name)) || (open.length === 1 ? open[0] : null) || (named.length === 1 ? named[0] : null);
    const guess = pick || named[0] || open[0] || free[free.length - 1];
    if (!guess) throw new Error('予想できそうな列が見つかりませんでした。1行目が見出しの表になっているか確認してください。');
    // 自信がないときは sure:false。画面側で利用者に聞く（取り違えたまま結論を出さない）
    return { ...base, task: taskFor(guess), target: guess.index, sure: !!pick };
  }

  // ───────── 小道具 ─────────
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(a, r) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  const mean = a => { let s = 0; for (const x of a) s += x; return a.length ? s / a.length : 0; };
  const quantile = (a, q) => {
    const s = Array.from(a).sort((x, y) => x - y);
    if (!s.length) return NaN;
    const p = (s.length - 1) * q, i = Math.floor(p);
    return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i);
  };
  const tick = () => new Promise(r => setTimeout(r, 0));
  function corr(a, b) {
    const x = [], y = [];
    for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i]) && !Number.isNaN(b[i])) { x.push(a[i]); y.push(b[i]); }
    if (x.length < 20) return 0;
    const mx = mean(x), my = mean(y);
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i < x.length; i++) { const p = x[i] - mx, q = y[i] - my; xy += p * q; xx += p * p; yy += q * q; }
    return xx && yy ? xy / Math.sqrt(xx * yy) : 0;
  }

  // ───────── 特徴量づくり ─────────
  // P: 問題の定義。{task, cols, use, y, K, unit(行→単位番号), units(単位→行), time}
  function encode(P, train, apply) {
    const feats = [];
    const n1 = train.length, n2 = apply.length;
    const add = (col, a, b) => {
      let lo = Infinity, hi = -Infinity;
      for (const v of a) if (!Number.isNaN(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi > lo) feats.push({ col, a, b });
    };
    const take = (vals, idx) => { const o = new Float64Array(idx.length); for (let i = 0; i < idx.length; i++) o[i] = vals[idx[i]]; return o; };

    for (const c of P.use) {
      const col = P.cols[c];
      if (col.type === 'num') {
        const fx = P.fx[c] || (P.fx[c] = unskew(col));
        add(c, take(fx, train), take(fx, apply));
        if (P.task === 'rank') {
          const rel = P.rel[c] || (P.rel[c] = relative(P, fx));
          add(c, take(rel, train), take(rel, apply));
        }
      } else if (col.type === 'date') {
        if (P.task === 'rank') continue;
        add(c, take(col.values, train), take(col.values, apply));
        for (const f of [d => new Date(d * 864e5).getUTCMonth(), d => new Date(d * 864e5).getUTCDay()]) {
          const v = col.values.map(d => (Number.isNaN(d) ? NaN : f(d)));
          add(c, take(v, train), take(v, apply));
        }
      } else if (col.type === 'cat') {
        if (col.distinct <= 10) {
          const cnt = new Map();
          for (const i of train) cnt.set(col.text[i], (cnt.get(col.text[i]) || 0) + 1);
          for (const [k, m] of cnt) {
            if (m < 5 || k === '') continue;
            const v = col.text.map(t => (t === k ? 1 : 0));
            add(c, take(v, train), take(v, apply));
          }
        } else {
          for (const sig of P.signals) add(c, ...targetEncode(P, col.text, sig, train, apply));
        }
      }
    }
    return { feats, n1, n2 };
  }

  // オッズや金額のように一部だけ極端に大きい列は対数に直す
  function unskew(col) {
    const v = col.values.filter(x => !Number.isNaN(x)), min = quantile(v, 0);
    const skewed = min > 0 && (ODDS_NAME.test(col.name) || quantile(v, 0.98) / quantile(v, 0.5) > 5);
    return skewed ? col.values.map(Math.log) : col.values;
  }

  function relative(P, vals) {
    const out = new Float64Array(vals.length).fill(NaN);
    for (const rows of P.units) {
      let s = 0, n = 0;
      for (const i of rows) if (!Number.isNaN(vals[i])) { s += vals[i]; n++; }
      for (const i of rows) out[i] = vals[i] - s / n;
    }
    return out;
  }

  // 騎手名・馬名などを「それまでの成績」に置き換える。
  // 自分自身の結果が混ざらないよう、日付があれば過去だけ、なければ他の組だけを使う。
  function targetEncode(P, text, sig, train, apply) {
    const SM = 8;
    let prior = 0;
    for (const i of train) prior += sig[i];
    prior /= train.length || 1;
    const all = new Map();
    const push = (m, i) => { const e = m.get(text[i]) || [0, 0]; e[0] += sig[i]; e[1]++; m.set(text[i], e); };
    const val = (s, n) => (s + SM * prior) / (n + SM);
    const a = new Float64Array(train.length), b = new Float64Array(apply.length);
    if (P.time) {
      const ord = Array.from(train.keys()).sort((p, q) => P.time[train[p]] - P.time[train[q]]);
      for (let s = 0; s < ord.length;) {
        let e = s;
        while (e < ord.length && P.time[train[ord[e]]] === P.time[train[ord[s]]]) e++;
        for (let k = s; k < e; k++) { const t = all.get(text[train[ord[k]]]); a[ord[k]] = t ? val(t[0], t[1]) : prior; }
        for (let k = s; k < e; k++) push(all, train[ord[k]]);
        s = e;
      }
    } else {
      const F = 5, part = Array.from({ length: F }, () => new Map());
      const fold = i => Math.floor(rng(P.unit[i] * 7919 + 13)() * F);
      for (const i of train) { push(all, i); push(part[fold(i)], i); }
      for (let k = 0; k < train.length; k++) {
        const i = train[k], t = all.get(text[i]), o = part[fold(i)].get(text[i]);
        a[k] = val(t[0] - o[0], t[1] - o[1]);
      }
    }
    for (let k = 0; k < apply.length; k++) { const t = text[apply[k]] === '' ? null : all.get(text[apply[k]]); b[k] = t ? val(t[0], t[1]) : prior; }
    return [a, b];
  }

  // ───────── 損失 ─────────
  const PL = [1, 0.5, 0.3]; // 1着・2着・3着を当てる重み
  function groupsOf(P, idx) {
    const m = new Map();
    idx.forEach((i, k) => { const u = P.unit[i]; (m.get(u) || m.set(u, []).get(u)).push(k); });
    return [...m.values()];
  }

  // S: スコア [K][n] → 勾配 g,h
  function gradients(P, S, y, groups, g, h) {
    const n = y.length;
    if (P.task === 'reg') {
      for (let i = 0; i < n; i++) { g[0][i] = S[0][i] - y[i]; h[0][i] = 1; }
    } else if (P.task === 'rank') {
      g[0].fill(0); h[0].fill(0);
      for (const rows of groups) {
        const ord = rows.slice().sort((a, b) => y[a] - y[b]);
        let mx = -Infinity;
        for (const i of ord) mx = Math.max(mx, S[0][i]);
        const ex = ord.map(i => Math.exp(S[0][i] - mx));
        for (let st = 0; st < Math.min(PL.length, ord.length - 1); st++) {
          let z = 0;
          for (let k = st; k < ord.length; k++) z += ex[k];
          for (let k = st; k < ord.length; k++) {
            const p = ex[k] / z;
            g[0][ord[k]] += PL[st] * (p - (k === st ? 1 : 0));
            h[0][ord[k]] += PL[st] * Math.max(p * (1 - p), 1e-4);
          }
        }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const p = softmaxAt(S, i);
        for (let k = 0; k < S.length; k++) { g[k][i] = p[k] - (y[i] === k ? 1 : 0); h[k][i] = Math.max(p[k] * (1 - p[k]), 1e-4); }
      }
    }
  }
  function softmaxAt(S, i) {
    let mx = -Infinity, z = 0;
    for (const s of S) mx = Math.max(mx, s[i]);
    const p = S.map(s => Math.exp(s[i] - mx));
    for (const v of p) z += v;
    return p.map(v => v / z);
  }
  function groupProb(s, rows) {
    let mx = -Infinity, z = 0;
    for (const i of rows) mx = Math.max(mx, s[i]);
    const p = rows.map(i => Math.exp(s[i] - mx));
    for (const v of p) z += v;
    return p.map(v => v / z);
  }
  // 勝率から「3着以内に入る確率」を出す。2着・3着は勝率ほど実力差が出ないので、
  // 勝率を l2, l3 乗（1未満）してならす。l2, l3 は答え合わせの着順から決める
  function placeProb(p, [l2, l3]) {
    const n = p.length;
    if (n <= 3) return p.map(() => 1);
    if (n > 40) return null;
    const a = p.map(x => Math.max(x, 1e-9) ** l2), b = p.map(x => Math.max(x, 1e-9) ** l3), sa = a.reduce((x, y) => x + y, 0), sb = b.reduce((x, y) => x + y, 0), out = p.slice();
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const w = (p[i] * a[j]) / (sa - a[i]), rest = sb - b[i] - b[j];
      out[j] += w;
      for (let k = 0; k < n; k++) if (k !== i && k !== j) out[k] += (w * b[k]) / rest;
    }
    return out.map(x => Math.min(1, x));
  }
  // 同点のときは名前順。表の並び（結果の表は着順に並んでいることが多い）で決めると、答えを見たのと同じになる
  const byProb = (a, b) => (Math.abs(b.prob - a.prob) > 1e-9 ? b.prob - a.prob : a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

  // 3連単: 1着→2着→3着の並びごとの確率。placeProb と同じ考え方なので、合計は1になる
  function trifecta(p, [l2, l3], top) {
    const n = p.length, all = [];
    if (n < 3 || n > 40) return all;
    const a = p.map(x => Math.max(x, 1e-9) ** l2), b = p.map(x => Math.max(x, 1e-9) ** l3), sa = a.reduce((x, y) => x + y, 0), sb = b.reduce((x, y) => x + y, 0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const w = (p[i] * a[j]) / (sa - a[i]), rest = sb - b[i] - b[j];
      for (let k = 0; k < n; k++) if (k !== i && k !== j) all.push({ at: [i, j, k], prob: (w * b[k]) / rest });
    }
    all.sort((x, y) => y.prob - x.prob);
    return top ? all.slice(0, top) : all;
  }
  // 答え合わせ: 実際の1〜3着の並びが、予想の上から何番目だったか
  function triScore(races, places) {
    const r = races.filter(p => p.length >= 5 && p.length <= 40);
    if (r.length < 10) return null;
    // 同じ確率の並びが続くときは、その中のどこに来るかを平均して数える
    const rank = r.map(p => { const all = trifecta(p, places), me = all.find(x => x.at[0] === 0 && x.at[1] === 1 && x.at[2] === 2).prob; return [all.filter(x => x.prob > me * (1 + 1e-9)).length, all.filter(x => Math.abs(x.prob - me) <= me * 1e-9).length]; });
    const hit = {}; for (const k of [1, 10, 30, 100]) hit[k] = { hit: mean(rank.map(([up, same]) => Math.max(0, Math.min(1, (k - up) / same)))), base: mean(r.map(p => Math.min(1, k / (p.length * (p.length - 1) * (p.length - 2))))) };
    return { n: r.length, hit };
  }
  // races: 着順に並べた勝率の配列
  function fitPlace(races) {
    if (races.length < 30) return [0.8, 0.65];
    const best = skip => {
      let top = 1, low = Infinity;
      for (let l = 0.3; l <= 1.001; l += 0.05) {
        let s = 0;
        for (const p of races) { const v = p.slice(skip).map(x => Math.max(x, 1e-9) ** l); s += LOG(v[0] / v.reduce((x, y) => x + y, 0)); }
        if (s < low) { low = s; top = l; }
      }
      return top;
    };
    return [best(1), best(2)];
  }

  const LOG = p => -Math.log(Math.max(p, 1e-6));

  function loss(P, S, y, groups) {
    if (P.task === 'reg') { let s = 0; for (let i = 0; i < y.length; i++) s += (S[0][i] - y[i]) ** 2; return s / y.length; }
    if (P.task === 'rank') return mean(groups.map(r => LOG(groupProb(S[0], r)[r.findIndex(i => y[i] === 1)])));
    let s = 0;
    for (let i = 0; i < y.length; i++) s += LOG(softmaxAt(S, i)[y[i]]);
    return s / y.length;
  }

  function baseScores(P, y) {
    if (P.task === 'reg') return [mean(y)];
    if (P.task === 'rank') return [0];
    const c = new Array(P.K).fill(1);
    for (const v of y) c[v]++;
    return c.map(v => Math.log(v / (y.length + P.K)));
  }
  const start = (base, n) => base.map(b => new Float64Array(n).fill(b));

  // ───────── モデル1: 直線モデル ─────────
  function fitLinear(P, E, y, groups, lambda) {
    const n = y.length, F = E.feats.length, K = P.K, base = baseScores(P, y);
    const st = E.feats.map(f => {
      let s = 0, m = 0;
      for (const v of f.a) if (!Number.isNaN(v)) { s += v; m++; }
      const mu = s / m; let q = 0;
      for (const v of f.a) if (!Number.isNaN(v)) q += (v - mu) ** 2;
      return { mu, sd: Math.sqrt(q / m) || 1 };
    });
    const z = (v, j) => (Number.isNaN(v) ? 0 : Math.max(-5, Math.min(5, (v - st[j].mu) / st[j].sd)));
    const X = E.feats.map((f, j) => Float64Array.from(f.a, v => z(v, j)));
    // 最大固有値から歩幅を決める
    let v = new Float64Array(F).fill(1 / Math.sqrt(F || 1)), L = 1;
    for (let it = 0; it < 12; it++) {
      const r = new Float64Array(n);
      for (let j = 0; j < F; j++) { const x = X[j], w = v[j]; for (let i = 0; i < n; i++) r[i] += x[i] * w; }
      const u = new Float64Array(F);
      for (let j = 0; j < F; j++) { const x = X[j]; let s = 0; for (let i = 0; i < n; i++) s += x[i] * r[i]; u[j] = s / n; }
      L = Math.sqrt(u.reduce((s, x) => s + x * x, 0)) || 1;
      v = u.map(x => x / L);
    }
    const c = P.task === 'reg' ? 1 : P.task === 'rank' ? 0.9 : 0.5;
    const step = 1 / (Math.max(L * 1.1, 1) * c + lambda);
    let W = base.map(() => new Float64Array(F)), V = W.map(w => w.slice()), B = base.slice(), VB = base.slice(), t = 1;
    const g = base.map(() => new Float64Array(n)), h = base.map(() => new Float64Array(n));
    for (let it = 0; it < 150; it++) {
      const S = start(VB, n);
      for (let k = 0; k < K; k++) for (let j = 0; j < F; j++) { const x = X[j], w = V[k][j]; if (w) for (let i = 0; i < n; i++) S[k][i] += x[i] * w; }
      gradients(P, S, y, groups, g, h);
      const t2 = (1 + Math.sqrt(1 + 4 * t * t)) / 2, mo = (t - 1) / t2; t = t2;
      for (let k = 0; k < K; k++) {
        for (let j = 0; j < F; j++) {
          const x = X[j]; let s = 0;
          for (let i = 0; i < n; i++) s += x[i] * g[k][i];
          const nw = V[k][j] - step * (s / n + lambda * V[k][j]);
          V[k][j] = nw + mo * (nw - W[k][j]); W[k][j] = nw;
        }
        if (P.task !== 'rank') {
          const nb = VB[k] - step * mean(g[k]);
          VB[k] = nb + mo * (nb - B[k]); B[k] = nb;
        }
      }
    }
    return {
      predict(m, get) {
        const S = start(B, m);
        for (let k = 0; k < K; k++) for (let j = 0; j < F; j++) { const x = get(j), w = W[k][j]; for (let i = 0; i < m; i++) S[k][i] += z(x[i], j) * w; }
        return S;
      },
      contrib: (i, k, get) => W[k].map((w, j) => w * z(get(j)[i], j)),
    };
  }

  // ───────── モデル2: 決定木の積み重ね（勾配ブースティング） ─────────
  const BINS = 32, DEPTH = 3, LR = 0.08, L2 = 4;
  async function fitTrees(P, E, y, groups, rounds, valid, on = () => {}) {
    const n = y.length, F = E.feats.length, K = P.K, base = baseScores(P, y), rand = rng(42);
    const minLeaf = Math.max(8, Math.round(n * 0.01));
    const cuts = E.feats.map(f => {
      const s = Float64Array.from(f.a.filter(v => !Number.isNaN(v))).sort(), out = [];
      for (let b = 1; b < BINS - 1; b++) { const v = s[Math.floor((s.length * b) / (BINS - 1))]; if (!out.length || v > out[out.length - 1]) out.push(v); }
      if (out[0] === s[0]) out.shift();
      return out;
    });
    const bin = (v, j) => { // 0 は欠損
      if (Number.isNaN(v)) return 0;
      const c = cuts[j]; let lo = 0, hi = c.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (v >= c[m]) lo = m + 1; else hi = m; }
      return lo + 1;
    };
    const XB = E.feats.map((f, j) => Uint8Array.from(f.a, v => bin(v, j)));
    const VB = valid ? E.feats.map((f, j) => Uint8Array.from(f.b, v => bin(v, j))) : null;
    const S = start(base, n), VS = valid ? start(base, valid.y.length) : null;
    const g = base.map(() => new Float64Array(n)), h = base.map(() => new Float64Array(n));
    const trees = [];
    let best = { loss: valid ? loss(P, VS, valid.y, valid.groups) : 0, rounds: 0 };

    const grow = (rows, G, H, d, gk, hk, fs, sc) => {
      const node = { v: (-G / (H + L2)) * LR };
      if (d === DEPTH || rows.length < 2 * minLeaf) return node;
      let gain = 1e-3, bj = -1, bb = 0;
      const p0 = (G * G) / (H + L2);
      for (const j of fs) {
        const hg = new Float64Array(BINS + 1), hh = new Float64Array(BINS + 1), hn = new Uint32Array(BINS + 1), x = XB[j];
        for (const i of rows) { const b = x[i]; hg[b] += gk[i]; hh[b] += hk[i]; hn[b]++; }
        let a = 0, b2 = 0, c = 0;
        for (let b = 0; b <= cuts[j].length; b++) {
          a += hg[b]; b2 += hh[b]; c += hn[b];
          if (c < minLeaf) continue;
          if (rows.length - c < minLeaf) break;
          const q = (a * a) / (b2 + L2) + ((G - a) ** 2) / (H - b2 + L2) - p0;
          if (q > gain) { gain = q; bj = j; bb = b; }
        }
      }
      if (bj < 0) return node;
      const l = [], r = []; let gl = 0, hl = 0;
      for (const i of rows) if (XB[bj][i] <= bb) { l.push(i); gl += gk[i]; hl += hk[i]; } else r.push(i);
      node.j = bj; node.b = bb;
      node.l = grow(l, gl, hl, d + 1, gk, hk, fs, sc);
      node.r = grow(r, G - gl, H - hl, d + 1, gk, hk, fs, sc);
      return node;
    };
    const walk = (t, X, i) => { while (t.l) t = X[t.j][i] <= t.b ? t.l : t.r; return t.v; };
    const every = Array.from({ length: n }, (_, i) => i), feat = Array.from({ length: F }, (_, j) => j);

    for (let r = 0; r < rounds; r++) {
      gradients(P, S, y, groups, g, h);
      const set = [];
      for (let k = 0; k < K; k++) {
        const fs = F > 4 ? shuffle(feat, rand).slice(0, Math.ceil(F * 0.7)) : feat;
        let G = 0, H = 0;
        for (let i = 0; i < n; i++) { G += g[k][i]; H += h[k][i]; }
        const t = grow(every, G, H, 0, g[k], h[k], fs);
        set.push(t);
        for (let i = 0; i < n; i++) S[k][i] += walk(t, XB, i);
        if (valid) for (let i = 0; i < valid.y.length; i++) VS[k][i] += walk(t, VB, i);
      }
      trees.push(set);
      if (valid) {
        const l = loss(P, VS, valid.y, valid.groups);
        if (l < best.loss - 1e-6) best = { loss: l, rounds: r + 1 };
        else if (r + 1 - best.rounds > 25) break;
      }
      if (r % 10 === 9) { on((r + 1) / rounds); await tick(); }
    }
    return {
      best,
      predict(m, get) {
        const X = E.feats.map((f, j) => Uint8Array.from(get(j), v => bin(v, j))), out = start(base, m);
        for (const set of trees) set.forEach((t, k) => { for (let i = 0; i < m; i++) out[k][i] += walk(t, X, i); });
        return out;
      },
      contrib(i, k, get) {
        const c = new Float64Array(F);
        for (const set of trees) {
          let t = set[k];
          while (t.l) { const u = bin(get(t.j)[i], t.j) <= t.b ? t.l : t.r; c[t.j] += u.v - t.v; t = u; }
        }
        return c;
      },
    };
  }

  // ───────── 学習の流れ ─────────
  const rowsOf = (P, us) => us.flatMap(u => P.units[u]);
  const pick = (a, idx) => Float64Array.from(idx, i => a[i]);

  // 学習用だけを使ってモデルの種類と強さを決め、全学習データで作り直す
  async function trainPredict(P, trainU, applyRows, wantContrib, on = () => {}) {
    const cut = Math.max(1, Math.round(trainU.length * 0.25));
    const ord = P.time ? trainU : shuffle(trainU, rng(7));
    const inA = rowsOf(P, ord.slice(0, -cut)), inB = rowsOf(P, ord.slice(-cut));
    const yA = pick(P.y, inA), yB = pick(P.y, inB), gA = groupsOf(P, inA), gB = groupsOf(P, inB);
    const E = encode(P, inA, inB);
    let cfg = { kind: 'base', loss: loss(P, start(baseScores(P, yA), yB.length), yB, gB) };
    if (E.feats.length) {
      for (const lambda of [0.003, 0.03, 0.3]) {
        const l = loss(P, fitLinear(P, E, yA, gA, lambda).predict(yB.length, j => E.feats[j].b), yB, gB);
        if (l < cfg.loss) cfg = { kind: 'linear', lambda, loss: l };
        on(lambda === 0.003 ? 0.08 : lambda === 0.03 ? 0.16 : 0.24);
        await tick();
      }
      const t = await fitTrees(P, E, yA, gA, P.K > 2 ? 80 : 150, { y: yB, groups: gB }, p => on(0.24 + p * 0.5));
      if (t.best.rounds && t.best.loss < cfg.loss) cfg = { kind: 'trees', rounds: t.best.rounds, loss: t.best.loss };
    }
    const tr = rowsOf(P, trainU), y = pick(P.y, tr), gr = groupsOf(P, tr), m = applyRows.length;
    if (cfg.kind === 'base') return { cfg, S: start(baseScores(P, y), m), contrib: null };
    const E2 = encode(P, tr, applyRows);
    const model = cfg.kind === 'linear' ? fitLinear(P, E2, y, gr, cfg.lambda) : await fitTrees(P, E2, y, gr, cfg.rounds, null, p => on(0.76 + p * 0.24));
    const get = j => E2.feats[j].b;
    const byCol = (i, k, src) => {
      const c = model.contrib(i, k, src), o = {};
      c.forEach((v, j) => { o[E2.feats[j].col] = (o[E2.feats[j].col] || 0) + v; });
      return o;
    };
    let importance = null;
    if (wantContrib) {
      const src = j => E2.feats[j].a, sum = {}, sm = shuffle([...tr.keys()], rng(3)).slice(0, 400);
      for (const i of sm) for (let k = 0; k < P.K; k++) { const o = byCol(i, k, src); for (const c in o) sum[c] = (sum[c] || 0) + Math.abs(o[c]); }
      const tot = Object.values(sum).reduce((a, b) => a + b, 0) || 1;
      importance = Object.entries(sum).map(([c, v]) => ({ col: +c, share: v / tot })).sort((a, b) => b.share - a.share);
    }
    return { cfg, S: model.predict(m, get), contrib: wantContrib ? (i, k) => byCol(i, k, get) : null, importance };
  }

  // ───────── 使わない列を決める ─────────
  function screenColumns(cols, s, known, unknown) {
    const why = {};
    const t = cols[s.target];
    for (const c of cols) {
      if (c.index === s.target) continue;
      if (c.type === 'empty') { why[c.index] = '空の列'; continue; }
      if (c.distinct === 1 && c.filled === c.text.length) { why[c.index] = '全部同じ値'; continue; }
      if (s.group.includes(c.index) && s.task === 'rank') { why[c.index] = 'レースなどの区切りに使用'; continue; }
      if (c.id) { why[c.index] = '番号や毎回ちがう文字で、傾向が読めない'; continue; }
      if (s.task === 'rank' && !PAST.test(c.name) && (AFTER_RACE.test(c.name) || RANK_NAME.test(c.name))) { why[c.index] = '結果が出たあとに分かる情報'; continue; }
      if (unknown.length) {
        const fk = known.filter(i => c.text[i] !== '').length / known.length;
        const fu = unknown.filter(i => c.text[i] !== '').length / unknown.length;
        if (fk >= 0.5 && fu <= 0.05) { why[c.index] = '予測したい行では空なので使えない'; continue; }
      }
    }
    const warn = [];
    for (const c of cols) {
      if (c.index === s.target || why[c.index]) continue;
      if (c.type === 'num' && t.type === 'num') {
        const r = Math.abs(corr(known.map(i => c.values[i]), known.map(i => t.values[i])));
        if (r > 0.98) warn.push(c.index);
      }
      if (s.task === 'cls' && c.distinct <= 10) {
        const m = new Map();
        for (const i of known) { const e = m.get(c.text[i]) || new Map(); e.set(t.text[i], (e.get(t.text[i]) || 0) + 1); m.set(c.text[i], e); }
        let hit = 0; const cls = new Map();
        for (const e of m.values()) hit += Math.max(...e.values());
        for (const i of known) cls.set(t.text[i], (cls.get(t.text[i]) || 0) + 1);
        if (known.length >= 30 && hit / known.length > 0.99 && Math.max(...cls.values()) / known.length < 0.95) warn.push(c.index);
      }
    }
    for (const i of warn) why[i] = '答えとほぼ同じ内容。結果の言い換えの可能性';
    // 日本語名と英語名のように、1対1で対応する列は片方だけ使う
    const kept = [];
    for (const c of cols) {
      if (c.index === s.target || why[c.index]) continue;
      const twin = c.type !== 'cat' ? null : kept.find(k => {
        if (k.distinct !== c.distinct) return false;
        const m = new Map();
        for (const i of known) { const v = m.get(k.text[i]); if (v === undefined) m.set(k.text[i], c.text[i]); else if (v !== c.text[i]) return false; }
        return true;
      });
      if (twin) why[c.index] = `「${twin.name}」と同じ内容`; else kept.push(c);
    }
    return { why, warn };
  }

  // ───────── 近走成績 ─────────
  // 馬（選手）ごとに、その日より前のレースだけから集計する。同じ日の結果は使わない。
  // after: タイムなど結果が出たあとに分かる列。過去のレースの分だけを使う
  function recentForm(cols, s, units, predRows, time, after) {
    const nm = cols[s.name], n = time.length;
    if (!nm || !nm.text || nm.distinct > nm.filled * 0.9) return [];
    const pos = cols[s.target].values, find = re => cols.find(c => c.type === 'num' && re.test(c.name) && !PAST.test(c.name));
    const odds = find(ODDS_NAME), dist = find(/^距離|^distance/i), hist = new Map(), rows = predRows.slice();
    after = after.filter(c => c !== odds && !RANK_NAME.test(c.name) && !/賞金|払戻|配当|prize|payout|dividend/i.test(c.name));
    // 強い相手に勝つほど大きく上がり、弱い相手に負けるほど大きく下がる点数（チェスのレーティングと同じ考え方）。全員0点から始める
    const power = new Map(), STEP = 220;
    for (const u of units) {
      const before = u.map(i => power.get(nm.text[i]) || 0), rival = mean(before);
      u.forEach((i, k) => {
        if (!nm.text[i]) return;
        let d = 0;
        u.forEach((j, q) => { if (q !== k) d += (pos[i] < pos[j] ? 1 : pos[i] === pos[j] ? 0.5 : 0) - 1 / (1 + 10 ** ((before[q] - before[k]) / 400)); });
        power.set(nm.text[i], before[k] + (STEP * d) / (u.length - 1));
      });
      const avg = after.map(c => { const v = u.map(i => c.values[i]).filter(x => !Number.isNaN(x)); return v.length > 1 ? mean(v) : NaN; });
      for (const i of u) {
        rows.push(i);
        if (!nm.text[i]) continue;
        const e = { power: power.get(nm.text[i]), rival, d: time[i], pos: pos[i], q: 1 - u.filter(j => pos[j] < pos[i]).length / (u.length - 1), dist: dist ? dist.values[i] : NaN, odds: odds && odds.values[i] > 0 ? Math.log(odds.values[i]) : NaN,
          after: after.map((c, k) => (avg[k] ? ((c.values[i] - avg[k]) / Math.abs(avg[k])) * 100 : NaN)) };
        (hist.get(nm.text[i]) || hist.set(nm.text[i], []).get(nm.text[i])).push(e);
      }
    }
    for (const h of hist.values()) h.sort((a, b) => a.d - b.d);
    const ok = a => { const v = a.filter(x => !Number.isNaN(x)); return v.length ? mean(v) : NaN; };
    const defs = [
      ['前走の着順', h => h[h.length - 1].pos],
      ['近3走の平均着順', h => ok(h.slice(-3).map(e => e.pos))],
      ['近5走で負かした割合(%)', h => ok(h.slice(-5).map(e => e.q)) * 100],
      ['前走からの日数', (h, d) => d - h[h.length - 1].d],
      ['集計できた過去の出走数', h => h.length],
      ...(odds ? [['近3走の平均オッズ', h => Math.exp(ok(h.slice(-3).map(e => e.odds)))]] : []),
      ...(dist ? [['同じくらいの距離で負かした割合(%)', (h, d, i) => ok(h.filter(e => Math.abs(e.dist - dist.values[i]) <= 200).slice(-5).map(e => e.q)) * 100]] : []),
      ['相手の強さも入れた実力', h => h[h.length - 1].power],
      ['前走の相手の強さ', h => h[h.length - 1].rival],
      ...after.map((c, k) => [`近3走の${c.name}（レース平均との差%）`, h => ok(h.slice(-3).map(e => e.after[k]))]),
    ];
    const vals = defs.map(() => new Float64Array(n).fill(NaN));
    for (const i of rows) {
      const all = hist.get(nm.text[i]);
      if (!all) continue;
      const h = Number.isNaN(time[i]) ? all : all.filter(e => e.d < time[i]);
      if (h.length) defs.forEach(([, f], k) => { vals[k][i] = f(h, time[i], i); });
    }
    return defs.map(([name], k) => {
      const values = Array.from(vals[k]), text = values.map(v => (Number.isNaN(v) ? '' : String(+v.toFixed(v >= 100 ? 0 : 1))));
      return { name, index: cols.length + k, type: 'num', form: true, values, text, distinct: new Set(text).size, filled: text.filter(Boolean).length };
    }).filter(c => c.distinct > 2).map((c, k) => ({ ...c, index: cols.length + k }));
  }

  // ───────── 全体 ─────────
  const MAX_ROWS = 20000, MAX_CELLS = 250000;

  /**
   * table: {headers, rows}, settings: guessSettings の戻り値
   * forced: 予測対象とみなす行番号の Set（別ファイルで足した行など）
   */
  async function run(table, settings, opts = {}) {
    const progress = opts.progress || (() => {});
    const forced = opts.forced || new Set();
    const cols = analyzeColumns(table), nRows = table.rows.length, s = { ...settings, group: settings.group || [] };
    const t = cols[s.target];
    if (!t) throw new Error('当てたい列を選んでください。');
    if (s.task === 'odds') return oddsOnly(cols, s, nRows);
    if (s.task !== 'cls' && t.type !== 'num') throw new Error(`「${t.name}」は数字の列ではないので、この当て方は使えません。「どれになるか」を選んでください。`);

    const filled = i => t.text && t.text[i] !== '';
    let known = [], unknown = [], review = false;
    for (let i = 0; i < nRows; i++) (forced.has(i) || !filled(i) ? unknown : known).push(i);
    if (s.task !== 'cls') known = known.filter(i => !Number.isNaN(t.values[i])); // 「中止」「除外」など

    // 時間順に並べられるか
    const dateCol = cols.find(c => c.type === 'date' && known.every(i => !Number.isNaN(c.values[i])) && c.distinct >= 5);
    let time = dateCol ? dateCol.values : null, bySeason = false;
    // 日付がなくても「年＋第何戦」があれば、その順に古い→新しいと並べる
    const year = !time && s.task === 'rank' && s.group.map(i => cols[i]).find(c => c.type === 'num' && YEAR_NAME.test(c.name) && c.distinct > 1);
    const round = year && cols.find(c => c.type === 'num' && c.index !== s.target && /^(round|rd\.?|節|第?何[戦節回])$/i.test(c.name) && c.filled === nRows);
    if (round) { bySeason = true; time = year.values.map((v, i) => v * 1000 + round.values[i]); }

    // 単位（レース or 1行）を作る
    let units = [];
    const unit = new Int32Array(nRows).fill(-1);
    let predUnits = [], rankKeys = null;
    const dropped = [], scratched = [], winOdds = cols.find(c => c.type === 'num' && ODDS_NAME.test(c.name) && !PAST.test(c.name) && c.index !== s.target);
    if (s.task === 'rank') {
      if (!s.group.length) throw new Error('レースや大会ごとの区切りになる列を選んでください。');
      const keys = groupKeys(cols, s.group, nRows), gk = new Map(), gu = new Map();
      // 足した表にレースIDなどが無いときは、日付・場所・レース番号など入っている列で区切る
      const noKey = unknown.filter(i => !keys[i].trim());
      if (noKey.length) {
        const alt = guessGroup(cols, s.target, nRows, c => noKey.every(i => c.text && c.text[i] !== ''));
        if (alt) { const k = groupKeys(cols, alt, nRows); for (const i of noKey) keys[i] = k[i]; }
      }
      // 過去の表は1日1会場でも、予想する表には同じ日の別会場が入ることがある（中山1Rと阪神1Rなど）。会場で分ける
      for (const c of cols) {
        if (c.index === s.target || !c.text || s.group.includes(c.index) || !PLACE_NAME.test(c.name) || !unknown.length || !unknown.every(i => c.text[i] !== '')) continue;
        const old = new Set(known.map(i => keys[i])), fresh = new Set(unknown.map(i => keys[i]).filter(k => !old.has(k))), keys0 = keys.slice(); // 過去のレースの取消馬は、元のレースのまま
        const seen = new Map(), mix = idx => { seen.clear(); for (const i of idx) (seen.get(keys[i]) || seen.set(keys[i], new Set()).get(keys[i])).add(c.text[i]); return [...seen.values()].filter(v => v.size > 1).length / Math.max(1, seen.size); };
        if (mix(known) <= 0.02 && mix(unknown) > 0) for (const i of unknown) if (fresh.has(keys0[i])) keys[i] += ' ' + c.text[i];
      }
      rankKeys = keys;
      for (const i of known) (gk.get(keys[i]) || gk.set(keys[i], []).get(keys[i])).push(i);
      for (const i of unknown) (gu.get(keys[i]) || gu.set(keys[i], []).get(keys[i])).push(i);
      for (const [k, r] of gk) {
        if (r.length >= 2 && r.filter(i => t.values[i] === 1).length === 1) units.push(r); else dropped.push(k);
      }
      for (const [k, r] of gu) if (r.length >= 2 && (!gk.has(k) || r.some(i => forced.has(i)))) {
        // ほかの馬にはオッズがあるのに空欄の馬は、出走取消とみなして予想から外す
        const run = winOdds ? r.filter(i => winOdds.values[i] > 0) : r, gone = r.length - run.length;
        if (gone && run.length >= 2 && gone <= r.length * 0.4) { scratched.push(...r.filter(i => !run.includes(i))); predUnits.push(run); } else predUnits.push(r);
      }
    } else {
      units = known.map(i => [i]);
      predUnits = unknown.map(i => [i]);
    }
    if (time) units.sort((a, b) => time[a[0]] - time[b[0]]);
    if (!predUnits.length) {
      // 予測したい行がない → 最後の分を伏せて答え合わせ
      review = true;
      const k = s.task === 'rank' ? 1 : Math.min(10, Math.max(1, Math.floor(units.length * 0.1)));
      predUnits = units.splice(-k, k);
    }
    const minU = s.task === 'rank' ? 15 : 30;
    if (units.length < minU) {
      throw new Error(s.task === 'rank'
        ? `結果の分かっているレースが${units.length + (review ? predUnits.length : 0)}件しかありません。傾向をつかむには最低${minU}件必要です。過去の結果を足してください。`
        : `結果の分かっているデータが${units.length + (review ? predUnits.length : 0)}件しかありません。傾向をつかむには最低${minU}件必要です。過去のデータを足してください。`);
    }
    const history = units; // 近走成績は、学習に使わない古いレースも見て数える
    // 多すぎるときは新しいものを優先
    const maxRows = Math.min(MAX_ROWS, Math.max(5000, Math.floor(MAX_CELLS / cols.filter(c => !c.id && c.distinct > 1).length)));
    let total = 0, from = units.length;
    while (from > 0 && total + units[from - 1].length <= maxRows) total += units[--from].length;
    const cutRows = from; units = units.slice(from);

    units.forEach((r, u) => r.forEach(i => { unit[i] = u; }));
    const nTrain = units.length;
    predUnits.forEach((r, k) => r.forEach(i => { unit[i] = nTrain + k; }));
    const allUnits = units.concat(predUnits);
    const knownRows = units.flat(), predRows = predUnits.flat();

    const screen = screenColumns(cols, s, knownRows, review ? [] : predRows);
    const exclude = new Set(s.exclude || Object.keys(screen.why).map(Number));
    const use = cols.filter(c => c.index !== s.target && c.type !== 'empty' && !exclude.has(c.index)).map(c => c.index);
    const form = s.task === 'rank' && time && s.form !== false
      ? recentForm(cols, s, history, predRows, time, cols.filter(c => c.type === 'num' && screen.why[c.index] && (AFTER_RACE.test(c.name) || /空なので/.test(screen.why[c.index])))) : [];
    if (bySeason) for (let k = form.length - 1; k >= 0; k--) if (form[k].name === '前走からの日数') form.splice(k, 1);
    form.forEach((c, k) => { c.index = cols.length + k; });
    for (const c of form) { cols.push(c); use.push(c.index); }
    if (!use.length) throw new Error('予測に使える列がありません。「使う列」を1つ以上選んでください。');

    // 目的変数
    const P = { task: s.task, cols, use, unit, units: allUnits, time, K: 1, rel: {}, fx: {}, signals: [] };
    const y = new Float64Array(nRows).fill(NaN);
    let classes = null, mu = 0, sd = 1;
    if (s.task === 'reg') {
      const v = knownRows.map(i => t.values[i]);
      mu = mean(v); sd = Math.sqrt(mean(v.map(x => (x - mu) ** 2)));
      if (!sd) throw new Error(`「${t.name}」がすべて同じ値なので、予測する意味がありません。`);
      for (const i of knownRows) y[i] = (t.values[i] - mu) / sd;
      P.signals = [y];
    } else if (s.task === 'rank') {
      for (const i of knownRows) y[i] = t.values[i];
      const win = y.map(v => (v === 1 ? 1 : 0)), pos = new Float64Array(nRows);
      for (const r of units) for (const i of r) pos[i] = 1 - (r.filter(j => y[j] < y[i]).length / (r.length - 1));
      P.signals = [win, pos];
    } else {
      const cnt = new Map();
      for (const i of knownRows) cnt.set(t.text[i], (cnt.get(t.text[i]) || 0) + 1);
      classes = [...cnt].sort((a, b) => b[1] - a[1]).map(e => e[0]);
      if (classes.length < 2) throw new Error(`「${t.name}」が1種類しかないので、予測する意味がありません。`);
      if (classes.length > 20) throw new Error(`「${t.name}」は種類が${classes.length}個もあり、当てるのに向きません。別の列を選んでください。`);
      for (const i of knownRows) y[i] = classes.indexOf(t.text[i]);
      P.K = classes.length;
      P.signals = classes.slice(0, 4).slice(classes.length === 2 ? 1 : 0).map(c => Float64Array.from(t.text, x => (x === c ? 1 : 0)));
    }
    P.y = y;

    // ── 答え合わせ（モデルが見ていないデータで試す）
    const uAll = Array.from({ length: nTrain }, (_, i) => i), folds = [];
    if (time || knownRows.length * use.length > 60000) {
      const src = time ? uAll : shuffle(uAll, rng(1)), k = Math.max(5, Math.round(nTrain * 0.25));
      folds.push([src.slice(0, -k), src.slice(-k)]);
    } else {
      const sh = shuffle(uAll, rng(1)), F = 4;
      for (let f = 0; f < F; f++) folds.push([sh.filter((_, i) => i % F !== f), sh.filter((_, i) => i % F === f)]);
    }
    const oddsCol = cols.find(c => c.type === 'num' && POP_NAME.test(c.name) && !PAST.test(c.name)) || cols.find(c => c.type === 'num' && ODDS_NAME.test(c.name) && !PAST.test(c.name));
    const rec = [], finished = [], ordered = [];
    // 株価や売上のように1日1行で続く数字は、「前回と同じ値」がいちばん手強い比較相手になる
    const before = new Map(), series = s.task === 'reg' && time && new Set(knownRows.map(i => time[i])).size > knownRows.length * 0.9;
    if (series) knownRows.slice().sort((a, b) => time[a] - time[b]).forEach((i, k, a) => { if (k) before.set(i, y[a[k - 1]]); });
    for (let f = 0; f < folds.length; f++) {
      const step = p => progress((f + p) / (folds.length + 1), '過去のデータで答え合わせ中');
      step(0);
      await tick();
      const [tr, te] = folds[f], rows = rowsOf(P, te);
      const { S } = await trainPredict(P, tr, rows, false, step);
      const trY = pick(y, rowsOf(P, tr));
      if (s.task === 'reg') {
        const med = quantile(trY, 0.5);
        rows.forEach((i, k) => rec.push({ err: Math.abs(S[0][k] - y[i]) * sd, base: Math.abs(med - y[i]) * sd, last: before.has(i) ? Math.abs(before.get(i) - y[i]) * sd : null }));
      } else if (s.task === 'cls') {
        const prior = baseScores(P, trY).map(Math.exp), maj = prior.indexOf(Math.max(...prior));
        rows.forEach((i, k) => { const p = softmaxAt(S, k); rec.push({ hit: +(p.indexOf(Math.max(...p)) === y[i]), base: +(maj === y[i]), gain: LOG(prior[y[i]]) - LOG(p[y[i]]) }); });
      } else {
        for (const g0 of groupsOf(P, rows)) {
          const g = shuffle(g0, rng(g0[0] + 11)); // 表が着順に並んでいても、同点の馬が有利にならないようにする
          const p = groupProb(S[0], g), w = g.findIndex(k => y[rows[k]] === 1), order = p.map((_, k) => k).sort((a, b) => p[b] - p[a]);
          let fav = null;
          if (oddsCol) {
            const o = g.map(k => oddsCol.values[rows[k]]).map(v => (Number.isNaN(v) ? Infinity : v)), m = Math.min(...o);
            if (m < Infinity) { const ties = o.filter(v => v === m).length; fav = o[w] === m ? 1 / ties : 0; }
          }
          const fin = g.map((k, q) => q).sort((c, d) => y[rows[g[c]]] - y[rows[g[d]]]);
          if (g.length > 3) finished.push(fin.map(q => p[q]));
          if ([1, 2, 3].every(k => g.filter(q => y[rows[q]] === k).length === 1)) ordered.push(fin.map(q => p[q])); // 同着のあるレースは3連単の答え合わせに使わない
          rec.push({ p: p[order[0]], place: +(y[rows[g[order[0]]]] <= 3), hit: +(order[0] === w), top3: +(order.indexOf(w) < 3), base: 1 / g.length, gain: LOG(1 / g.length) - LOG(p[w]), fav });
        }
      }
    }
    const byLast = series && rec.every(r => r.last != null) && mean(rec.map(r => r.last)) < mean(rec.map(r => r.base));
    if (byLast) rec.forEach(r => { r.base = r.last; });
    const score = Object.assign(grade(s.task, rec), byLast ? { byLast } : {}), places = fitPlace(finished);
    if (s.task === 'rank') score.tri = triScore(ordered, places);

    // ── 本番の予測
    progress(folds.length / (folds.length + 1), '本番の予測中');
    await tick();
    const F = await trainPredict(P, uAll, predRows, true, p => progress((folds.length + p) / (folds.length + 1), '本番の予測中'));
    const label = i => (s.name >= 0 && cols[s.name].text ? cols[s.name].text[i] : '') || `${i + 1}行目`;
    const stats = pastStats(P, knownRows, s, t, y);
    const at = new Map(predRows.map((i, k) => [i, k]));
    const out = { places, task: s.task, target: t.name, review, classes, score, model: F.cfg.kind, screen, use, exclude: [...exclude], cols, importance: (F.importance || []).map(e => ({ name: cols[e.col].name, share: e.share })), counts: { known: knownRows.length, units: nTrain, dropped: dropped.length, cutRows }, timeSplit: !!time, scratched: scratched.map(i => (cols[s.name] && cols[s.name].text ? cols[s.name].text[i] : `${i + 1}行目`)), form: form.map(c => c.name), formReady: s.task === 'rank' && !!time && s.name >= 0 };

    if (s.task === 'rank') {
      const keys = rankKeys, fc = n => form.find(c => c.name === n), last = fc('前走の着順'), avg3 = fc('近3走の平均着順');
      const recentText = i => (!form.length ? '' : !last || !last.text[i] ? '過去の出走データなし' : `前走${last.text[i]}着${avg3 && avg3.text[i] ? `、近3走の平均${avg3.text[i]}着` : ''}`);
      out.races = predUnits.map(r => {
        const ks = r.map(i => at.get(i)), p = groupProb(F.S[0], ks), p3 = placeProb(p, places);
        const cs = F.contrib ? ks.map(k => F.contrib(k, 0)) : null;
        const avg = {};
        if (cs) for (const c of cs) for (const j in c) avg[j] = (avg[j] || 0) + c[j] / cs.length;
        const numbered = re => cols.find(c => re.test(c.name) && c.text && r.every(i => c.text[i] !== ''));
        const numCol = numbered(/^馬番|^艇番|^車番|^ゼッケン|^number$|^horse.?(no|number)$/i) || numbered(/^枠番?$/);
        const items = r.map((i, k) => {
          const d = cs ? Object.fromEntries(Object.entries(cs[k]).map(([j, v]) => [j, v - avg[j]])) : {};
          return { row: i, name: label(i), no: numCol ? numCol.text[i] : '', prob: p[k], place: p3 && p3[k], actual: filled(i) ? t.text[i] : null, recent: recentText(i), reasons: reasons(d, i, r, P, stats) };
        }).sort(byProb);
        return { title: keys[r[0]].replace(/[ T]00:00:00(\.0+)?/g, '').trim() || '入力したレース', items };
      });
    } else {
      const nonNegative = s.task === 'reg' && knownRows.every(j => t.values[j] >= 0);
      out.items = predRows.map((i, k) => {
        const o = { row: i, name: label(i), actual: filled(i) ? t.text[i] : null };
        if (s.task === 'reg') {
          o.value = F.S[0][k] * sd + mu;
          o.low = o.value - score.q80; o.high = o.value + score.q80;
          if (nonNegative) { o.low = Math.max(0, o.low); o.value = Math.max(0, o.value); }
          o.reasons = F.contrib ? reasons(F.contrib(k, 0), i, null, P, stats) : [];
        } else {
          const p = softmaxAt(F.S, k), b = p.indexOf(Math.max(...p));
          o.value = classes[b]; o.prob = p[b];
          o.probs = classes.map((c, j) => ({ label: c, prob: p[j] }));
          if (F.contrib) {
            const c = F.contrib(k, b), d = { ...c };
            for (let j = 0; j < P.K; j++) if (j !== b) { const e = F.contrib(k, j); for (const x in e) d[x] = (d[x] || 0) - e[x] / (P.K - 1); }
            o.reasons = reasons(d, i, null, P, stats);
          } else o.reasons = [];
        }
        return o;
      });
    }
    progress(1, '完了');
    return out;
  }

  function pastStats(P, rows, s, t, y) {
    if (s.task !== 'rank') return null;
    const o = {};
    for (const c of P.use) {
      if (P.cols[c].type !== 'cat' || P.cols[c].distinct <= 10) continue;
      const m = new Map();
      for (const i of rows) { const e = m.get(P.cols[c].text[i]) || [0, 0]; e[0]++; if (y[i] === 1) e[1]++; m.set(P.cols[c].text[i], e); }
      o[c] = m;
    }
    return o;
  }

  function reasons(d, i, group, P, stats) {
    return Object.entries(d).map(([c, v]) => ({ c: +c, v })).filter(e => Math.abs(e.v) > 0.02)
      .sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 5).map(({ c, v }) => {
        const col = P.cols[c];
        let note = '';
        if (group && col.type === 'num' && !Number.isNaN(col.values[i])) {
          const vs = group.map(k => col.values[k]).filter(x => !Number.isNaN(x)), x = col.values[i];
          const lower = vs.filter(q => q < x).length, higher = vs.filter(q => q > x).length;
          if (lower + higher > 0) note = lower === 0 ? 'メンバー中でいちばん小さい' : higher === 0 ? 'メンバー中でいちばん大きい' : lower < higher ? `小さいほうから${lower + 1}番目` : `大きいほうから${higher + 1}番目`;
        } else if (stats && stats[c]) {
          const e = stats[c].get(col.text[i]);
          note = e ? `過去${e[0]}回で${e[1]}勝` : '過去データなし';
        }
        return { name: col.name, value: col.text[i] || '空欄', note, up: v > 0, weight: Math.abs(v) };
      });
  }

  // 「まぐれ」と区別できるかまで見て信頼度を決める
  function grade(task, rec) {
    const n = rec.length, z = a => { const m = mean(a), v = mean(a.map(x => (x - m) ** 2)); return v > 0 ? m / Math.sqrt(v / a.length) : 0; };
    if (task === 'reg') {
      const mae = mean(rec.map(r => r.err)), base = mean(rec.map(r => r.base)), gain = base ? 1 - mae / base : 0;
      const sig = z(rec.map(r => r.base - r.err)) > 1.64;
      return { n, mae, base, gain, q80: quantile(rec.map(r => r.err), 0.8), level: !sig || gain < 0.03 ? 'none' : gain < 0.2 ? 'low' : gain < 0.5 ? 'mid' : 'high' };
    }
    const hit = mean(rec.map(r => r.hit)), base = mean(rec.map(r => r.base)), sig = n >= 10 && z(rec.map(r => r.gain)) > 1.64 && mean(rec.map(r => r.gain)) > 0.005;
    const out = { n, hit, base };
    if (task === 'rank') {
      out.top3 = mean(rec.map(r => r.top3));
      out.gain = mean(rec.map(r => r.gain));
      out.place = mean(rec.map(r => r.place));
      out.tops = rec.map(r => ({ p: r.p, hit: r.hit, place: r.place })); // 本命の予想勝率ごとの実績を画面で数える
      const f = rec.filter(r => r.fav != null);
      out.fav = f.length > n * 0.8 ? mean(f.map(r => r.fav)) : null;
      out.level = !sig || hit <= base ? 'none' : n < 30 || hit < base * 1.5 ? 'low' : hit >= 0.5 && n >= 50 ? 'high' : 'mid';
    } else {
      const cut = base < 1 ? (hit - base) / (1 - base) : 0; // 間違いをどれだけ減らせたか
      out.level = !sig ? 'none' : cut < 0.1 || n < 50 ? 'low' : cut < 0.5 ? 'mid' : 'high';
    }
    return out;
  }

  // 出馬表だけのとき：オッズから世間の評価を勝率に直すだけの簡易予想
  function oddsOnly(cols, s, nRows) {
    const t = cols[s.target], keys = groupKeys(cols, s.group, nRows), m = new Map();
    for (let i = 0; i < nRows; i++) if (t.values[i] > 0) (m.get(keys[i]) || m.set(keys[i], []).get(keys[i])).push(i);
    const numCol = cols.find(c => /^馬番|^艇番|^車番/.test(c.name) && c.text);
    const races = [...m].filter(e => e[1].length >= 2).map(([k, r]) => {
      const z = r.reduce((a, i) => a + 1 / t.values[i], 0);
      const p3 = placeProb(r.map(i => 1 / t.values[i] / z), [0.8, 0.65]);
      return { title: k.trim() || '入力したレース', items: r.map((i, q) => ({ place: p3 && p3[q], row: i, name: (s.name >= 0 ? cols[s.name].text[i] : '') || `${i + 1}行目`, no: numCol ? numCol.text[i] : '', prob: 1 / t.values[i] / z, actual: null, reasons: [{ name: t.name, value: t.text[i], note: '', up: true, weight: 1 }] })).sort(byProb) };
    });
    if (!races.length) throw new Error('予想できるレースが見つかりませんでした。');
    return { places: [0.8, 0.65], task: 'odds', target: '1着', races, review: false, score: { level: 'none', n: 0 }, importance: [], screen: { why: {}, warn: [] }, use: [], exclude: [], cols, counts: { known: 0, units: 0, dropped: 0, cutRows: 0 } };
  }

  // 別の表を見出しの名前で合わせて足す
  function appendTable(base, extra) {
    const key = h => norm(h).toLowerCase(), map = base.headers.map(h => extra.headers.findIndex(x => key(x) === key(h)));
    const matched = map.filter(i => i >= 0).length;
    if (matched < 2) throw new Error('列の名前がほとんど一致しません。過去のデータと同じ見出しの表を入れてください。');
    const first = base.rows.length;
    return {
      table: { headers: base.headers, rows: base.rows.concat(extra.rows.map(r => map.map(i => (i < 0 ? '' : r[i])))) },
      added: Array.from({ length: extra.rows.length }, (_, i) => first + i), matched,
    };
  }

  const api = { run, analyzeColumns, guessSettings, guessGroup, taskFor, appendTable, parseNum, parseDate, norm, isBlank, rng, placeProb, fitPlace, trifecta };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JarvisEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);

// 実行: node --test
const test = require('node:test');
const assert = require('node:assert');
const E = require('../js/engine.js');
const IO = require('../js/io.js');
const S = require('../js/samples.js');

const go = (t, over = {}, opts = {}) => E.run(t, { ...E.guessSettings(t, E.analyzeColumns(t)), ...over }, opts);
const show = (n, r) => console.log(n, r.model, JSON.stringify(r.score), r.importance.slice(0, 4).map(e => `${e.name}:${e.share.toFixed(2)}`).join(' '));

test('競馬: 自動判定・リーク除外・勝率の合計', async () => {
  const t = S.horse(), g = E.guessSettings(t, E.analyzeColumns(t));
  assert.equal(g.task, 'rank');
  assert.equal(t.headers[g.target], '着順');
  assert.equal(t.headers[g.name], '馬名');
  const t0 = Date.now(), r = await go(t);
  show('horse', r); console.log('ms', Date.now() - t0);
  assert.equal(r.races.length, 6);
  assert.ok(Math.abs(r.races[0].items.reduce((a, x) => a + x.prob, 0) - 1) < 1e-9);
  assert.ok(!r.use.some(c => ['タイム', '着順'].includes(t.headers[c])));
  assert.ok(r.score.hit > r.score.base * 1.5);
  assert.notEqual(r.score.level, 'none');
});

test('競馬: 結果をシャッフルしたら「当てにならない」になる', async () => {
  let fooled = 0;
  for (let k = 0; k < 8; k++) {
    const t = S.horse(), rnd = E.rng(900 + k), by = new Map();
    t.rows.forEach(r => { if (r[15]) { const id = r[0] + r[2]; (by.get(id) || by.set(id, []).get(id)).push(r); } });
    for (const rows of by.values()) { const v = rows.map(r => r[15]).sort(() => rnd() - 0.5); rows.forEach((r, i) => { r[15] = v[i]; }); }
    const r = await go(t);
    if (r.score.level !== 'none') fooled++;
  }
  console.log('まぐれを信じた回数', fooled, '/ 8');
  assert.ok(fooled <= 2);
});

test('解約: 分類', async () => {
  const r = await go(S.churn());
  show('churn', r);
  assert.equal(r.task, 'cls'); assert.equal(r.items.length, 15);
  assert.ok(r.score.hit > r.score.base);
  assert.ok(['mid', 'high'].includes(r.score.level));
});

test('家賃: 数字', async () => {
  const t = S.rent(), r = await go(t);
  show('rent', r);
  assert.equal(r.task, 'reg'); assert.equal(r.items.length, 8);
  assert.ok(r.score.mae < 7000, 'ノイズ5500円に近い誤差'); assert.equal(r.score.level, 'high');
});

test('でたらめなデータは信じない（分類・数字）', async () => {
  let fooled = 0;
  for (let k = 0; k < 10; k++) {
    const rnd = E.rng(k + 1), rows = Array.from({ length: 200 }, () => [rnd() * 9, rnd() * 9, 'k' + Math.floor(rnd() * 30), rnd() < 0.5 ? '勝' : '負', (rnd() * 100).toFixed(2)].map(String));
    const t = { headers: ['a', 'b', 'c', '勝敗', '点数'], rows };
    if ((await go(t, { target: 3, task: 'cls', exclude: [4] })).score.level !== 'none') fooled++;
    if ((await go(t, { target: 4, task: 'reg', exclude: [3] })).score.level !== 'none') fooled++;
  }
  console.log('まぐれを信じた回数', fooled, '/ 20');
  assert.ok(fooled <= 3);
});

test('予測したい行がなければ答え合わせモード', async () => {
  const t = S.horse(); t.rows = t.rows.filter(r => r[15]);
  const r = await go(t);
  assert.ok(r.review); assert.equal(r.races.length, 1); assert.ok(r.races[0].items[0].actual);
});

test('出馬表だけならオッズの簡易予想', async () => {
  const t = S.horse(); t.rows = t.rows.slice(-8); t.headers = t.headers.slice(0, 14); t.rows = t.rows.map(r => r.slice(0, 14));
  const r = await go(t);
  assert.equal(r.task, 'odds'); assert.equal(r.score.level, 'none');
});

test('あとから予測用の表を足せる（列の順番ちがい・結果つき）', async () => {
  const t = S.horse(), last = t.rows.filter(r => r[0] === t.rows.at(-1)[0] && r[2] === '1R'); t.rows = t.rows.filter(r => r[15]);
  const o = [6, 10, 13, 8]; // 馬名,騎手,オッズ,年齢 だけ
  const a = E.appendTable(t, { headers: o.map(i => t.headers[i]), rows: last.map(r => o.map(i => r[i])) });
  const r = await E.run(a.table, E.guessSettings(t, E.analyzeColumns(t)), { forced: new Set(a.added) });
  assert.equal(r.races.length, 1); assert.equal(r.races[0].title, '入力したレース'); assert.ok(!r.review);
});

test('データ不足は分かる言葉で断る', async () => {
  const t = S.rent(); t.rows = t.rows.slice(0, 12);
  await assert.rejects(go(t), /最低30件/);
});

test('値の読み取り', () => {
  assert.equal(E.parseNum('１，２３４円'), 1234);
  assert.equal(E.parseNum('480(+4)'), 480);
  assert.equal(E.parseNum('8.5万円'), 85000);
  assert.equal(E.parseNum('1:34.5'), 94.5);
  assert.ok(Number.isNaN(E.parseNum('牡3')));
  assert.equal(E.parseDate('2026年1月5日'), E.parseDate('2026/01/05'));
});

test('CSVの読み取り（引用符・改行・タブ・表題行・JSON）', () => {
  assert.deepEqual(IO.parseText('a,b\r\n"x,1","y ""z""\n2"\r\n').rows, [['x,1', 'y "z"\n2']]);
  assert.deepEqual(IO.parseText('売上表\n月\t額\t店\n1\t5\tA\n2\t6\tB').headers, ['月', '額', '店']);
  assert.deepEqual(IO.parseText('[{"a":1,"b":2},{"a":3}]').rows, [['1', '2'], ['3', '']]);
  assert.deepEqual(IO.parseText('1,2,3\n4,5,6').headers, ['列1', '列2', '列3']);
  const sj = Uint8Array.from([0x94, 0x6e, 0x96, 0xbc]); // 馬名
  assert.equal(IO.decode(sj.buffer), '馬名');
});

test('直線では読めない関係は決定木で当てる', async () => {
  const rnd = E.rng(4), rows = Array.from({ length: 400 }, () => { const a = rnd() * 10, b = rnd() * 10; return [a.toFixed(2), b.toFixed(2), (a > 5) !== (b > 6) ? '当' : '外']; });
  const r = await go({ headers: ['a', 'b', '結果'], rows });
  show('xor', r);
  assert.equal(r.model, 'trees'); assert.ok(r.score.hit > 0.85);
});

test('英語の見出し・無関係な数字列でも順位を見つける', () => {
  const s = S.horse(), t = { headers: ['race_date', 'place_name', 'race_no', 'distance', 'going', 'horse_no', 'horse_name', 'sex', 'age', 'weight', 'jockey_name', 'body', 'prev_rank', 'winning_odds', 'finish_time', 'final_placing'], rows: s.rows };
  const g = E.guessSettings(t, E.analyzeColumns(t));
  assert.equal(t.headers[g.target], 'final_placing'); assert.equal(t.headers[g.name], 'horse_name'); assert.ok(g.sure);
});

test('結果の列が分からなければ自信なし、名前や末尾の空欄で分かれば自信あり', () => {
  const rnd = E.rng(8), mk = (h, f) => ({ headers: h, rows: Array.from({ length: 60 }, (_, i) => h.map((_, c) => f(i, c))) });
  const v = () => (rnd() * 100).toFixed(1), sure = t => { const g = E.guessSettings(t, E.analyzeColumns(t)); return g.sure && t.headers[g.target]; };
  assert.equal(sure(mk(['幅', '重さ', '速さ'], v)), false);
  assert.equal(sure(mk(['幅', '重さ', '速さ'], (i, c) => (c === 1 && i % 17 === 3 ? '' : v()))), false); // 散らばった欠損
  assert.equal(sure(mk(['幅', '重さ', '速さ'], (i, c) => (c === 1 && i > 55 ? '' : v()))), '重さ');
});

test('答えの言い換え・1対1の重複・一定の列は使わない', async () => {
  const rnd = E.rng(2), t = { headers: ['色', 'color', '国', '量', '別名', '結果'], rows: Array.from({ length: 200 }, () => { const k = Math.floor(rnd() * 3), y = rnd() < 0.3 + k * 0.2; return ['赤青黄'[k], 'RBY'[k], '日本', (rnd() * 9).toFixed(2), y ? 'yes' : 'no', y ? '1' : '0']; }) };
  const r = await go(t);
  assert.deepEqual(r.use.map(i => t.headers[i]), ['色', '量']); assert.ok(r.score.hit < 0.9);
});

test('足した表にレースIDが無くても、日付とR番号で別のレースに分け、枠番でなく馬番を出す', async () => {
  const s = S.horse(), past = s.rows.filter(r => r[15]);
  const mk = (rows, id) => ({ headers: [...(id ? ['レースID'] : []), '開催日', 'R番号', '枠番', '馬番', '馬名', '騎手', 'オッズ', ...(id ? ['着順'] : [])],
    rows: rows.map(r => [...(id ? [r[0] + r[2]] : []), r[0], r[2].replace('R', ''), String(Math.ceil(r[5] / 2)), r[5], r[6], r[10], r[13], ...(id ? [r[15]] : [])]) });
  const last = past.filter(r => r[0] === past.at(-1)[0] && ['5R', '6R'].includes(r[2])), t = mk(past.filter(r => !last.includes(r)), true);
  t.rows[3][8] = ''; // 過去の表に出走取消（着順なし）の馬がいる
  const a = E.appendTable(t, mk(last, false)), r = await E.run(a.table, E.guessSettings(t, E.analyzeColumns(t)), { forced: new Set(a.added) });
  assert.equal(r.races.length, 2);
  for (const R of r.races) assert.equal(new Set(R.items.map(x => x.no)).size, R.items.length);
});

test('近走成績: 前日までの結果だけで正しく数える', async () => {
  const t = S.horse(), h = t.headers, col = (r, n) => r.cols.find(c => c.name === n), go2 = x => E.run(x, E.guessSettings(x, E.analyzeColumns(x)));
  const r = await go2(t), D = h.indexOf('日付'), N = h.indexOf('馬名'), P = h.indexOf('着順');
  let checked = 0;
  t.rows.forEach((row, i) => {
    if (i % 7) return;
    const past = t.rows.filter(q => q[N] === row[N] && q[D] < row[D] && q[P]), last3 = past.slice(-3).map(q => +q[P]);
    assert.equal(col(r, '前走の着順').text[i], past.length ? String(+past.at(-1)[P]) : '');
    if (past.length) { assert.ok(Math.abs(col(r, '近3走の平均着順').values[i] - last3.reduce((a, b) => a + b, 0) / last3.length) < 1e-9); checked++; }
  });
  assert.ok(checked > 200);
  assert.ok(r.form.some(n => n.includes('タイム')) && !r.use.some(c => h[c] === 'タイム'));
  // ある日の結果を丸ごと入れ替えても、その日以前の行の値は変わらない
  const day = t.rows[1500][D], u = { headers: h, rows: t.rows.map(q => (q[D] === day && q[P] === '1' ? [...q.slice(0, P), '2'] : q[D] === day && q[P] === '2' ? [...q.slice(0, P), '1'] : q)) }, r2 = await go2(u);
  for (const n of r.form) t.rows.forEach((q, i) => { if (q[D] <= day) assert.equal(col(r2, n).text[i], col(r, n).text[i]); });
});

test('近走成績: 切れる・日付がなければ作らない・地方競馬の「走破秒」「1角」は当日の材料にしない', async () => {
  const t = S.horse(), g = E.guessSettings(t, E.analyzeColumns(t));
  assert.equal((await E.run(t, { ...g, form: false })).form.length, 0);
  t.headers[14] = '走破秒'; t.headers[12] = '4角'; t.rows = t.rows.filter(r => r[15]);
  const r = await go(t);
  assert.ok(!r.use.some(c => ['走破秒', '4角'].includes(t.headers[c]))); assert.ok(r.form.some(n => n.includes('走破秒')));
  const k = t.headers.map((h, i) => (i === 0 ? 'レースID' : h)), rows = t.rows.map(q => [`${q[0].replace(/-/g, '')}x${q[2]}`, ...q.slice(1)]);
  assert.equal((await go({ headers: k, rows })).form.length, 0);
});

test('3着以内の確率: 合計が3・勝率以上・手計算と一致・ならし方を結果から学ぶ', () => {
  const p = [0.4, 0.3, 0.15, 0.1, 0.05], q = E.placeProb(p, [1, 1]);
  assert.ok(Math.abs(q.reduce((a, b) => a + b, 0) - 3) < 1e-9); q.forEach((v, i) => assert.ok(v >= p[i] && v <= 1));
  let hand = 0; // 全部の並びを数え上げる
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) for (let k = 0; k < 5; k++) if (i !== j && j !== k && i !== k && [i, j, k].includes(4)) hand += p[i] * p[j] / (1 - p[i]) * p[k] / (1 - p[i] - p[j]);
  assert.ok(Math.abs(q[4] - hand) < 1e-9);
  assert.deepEqual(E.placeProb([0.5, 0.3, 0.2], [1, 1]), [1, 1, 1]);
  const rnd = E.rng(5), draw = (ids, w) => { let u = rnd() * ids.reduce((a, i) => a + w(i), 0); for (const i of ids) { u -= w(i); if (u <= 0) return i; } return ids.at(-1); };
  const races = Array.from({ length: 3000 }, () => { const v = Array.from({ length: 10 }, () => rnd() ** 3 + 0.02), z = v.reduce((a, b) => a + b, 0), pr = v.map(x => x / z); let ids = [...pr.keys()]; const o = []; for (const l of [1, 0.6, 0.6]) { const c = draw(ids, i => pr[i] ** l); o.push(c); ids = ids.filter(i => i !== c); } return [...o, ...ids].map(i => pr[i]); });
  const [l2, l3] = E.fitPlace(races);
  assert.ok(Math.abs(l2 - 0.6) < 0.11 && Math.abs(l3 - 0.6) < 0.11, `${l2} ${l3}`);
});

test('予想する表: 同じ日の別会場を混ぜず、オッズのない取消馬は本命にしない', async () => {
  const t = S.horse(), h = t.headers, c = n => h.indexOf(n);
  t.rows = t.rows.filter(r => r[c('着順')]);
  const last = t.rows.filter(r => r[0] === t.rows.at(-1)[0] && r[2] === '1R').map(r => { const q = r.slice(); q[0] = '2026-12-01'; q[c('着順')] = q[14] = q[12] = ''; return q; });
  const nm = c('馬名'), a = last.map(q => { const x = q.slice(); x[1] = '中山'; return x; }), b = last.map(q => { const x = q.slice(); x[1] = '阪神'; x[nm] += '二'; return x; });
  a[0][c('単勝オッズ')] = '';
  t.rows[5][c('着順')] = ''; t.rows[6][c('着順')] = ''; t.rows[5][c('単勝オッズ')] = ''; // 過去の取消馬だけのレースを作らない
  const g = { ...E.guessSettings(t, E.analyzeColumns(t)), group: [0, 2] }, p = E.appendTable(t, { headers: h, rows: a.concat(b) }), r = await E.run(p.table, g, { forced: new Set(p.added) });
  assert.equal(r.races.length, 2);
  assert.deepEqual(r.races.map(x => x.items.length).sort((x, y) => x - y), [last.length - 1, last.length]);
  assert.deepEqual(r.scratched, [a[0][nm]]);
});

test('F1のような表: 「NC」が混じる順位と、日付なしの「年＋大会」を読む', async () => {
  const rnd = E.rng(3), rows = [];
  for (let y = 2023; y < 2026; y++) for (let k = 0; k < 20; k++) {
    const d = Array.from({ length: 12 }, (_, i) => ({ i, s: i + rnd() * 6 })).sort((a, b) => a.s - b.s), hide = y === 2025 && k > 17;
    d.forEach((x, q) => rows.push([String(y), `大会${k}`, hide ? '' : q > 8 ? 'NC' : String(q + 1), `選手${x.i}`, String(1 + (x.i + q) % 12)]));
  }
  const t = { headers: ['Season', 'Track', 'Position', 'Driver', 'Grid'], rows }, g = E.guessSettings(t, E.analyzeColumns(t));
  assert.equal(g.task, 'rank'); assert.equal(g.target, 2); assert.deepEqual(g.group, [0, 1]);
  const r = await E.run(t, g); assert.equal(r.races.length, 2); assert.ok(r.use.includes(4)); // Grid を番号扱いして捨てない
  for (const [n, id] of [['Grid', 0], ['Paid', 0], ['Bid', 0], ['raceID', 1], ['horse_id', 1], ['customerID', 1], ['HorseId', 1], ['PID', 1]]) assert.equal(!!E.analyzeColumns({ headers: [n], rows: [['1'], ['2'], ['2']] })[0].id, !!id, n);
});

test('続きものの数字: でたらめな値動きは信じず、理由のある売上は信じる', async () => {
  const day = i => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10), level = async (h, rows) => { const t = { headers: h, rows }; return (await E.run(t, E.guessSettings(t, E.analyzeColumns(t)))).score; };
  let bad = 0;
  for (let k = 1; k <= 12; k++) {
    const r = E.rng(k); let p = 100;
    const s = await level(['日付', '出来高', '終値'], Array.from({ length: 300 }, (_, i) => { p += r() - 0.5; return [day(i), String(1000 + r() * 500 | 0), i > 294 ? '' : p.toFixed(2)]; }));
    if (s.level !== 'none') bad++;
  }
  assert.equal(bad, 0);
  const r = E.rng(9), s = await level(['日付', '曜日', '気温', '売上'], Array.from({ length: 300 }, (_, i) => { const t = 10 + r() * 20; return [day(i), '日月火水木金土'[i % 7], t.toFixed(1), i > 294 ? '' : String(Math.round(200 + t * 10 + (i % 7 === 0 ? 150 : 0) + r() * 40))]; }));
  assert.ok(['mid', 'high'].includes(s.level), s.level);
});

test('複数のファイル: 見出しで合わせてつなぎ、重複と形のちがう表を除き、結果のない表を最後に回す', async () => {
  const IO = require('../js/io.js'), t = S.horse(), h = t.headers, P = h.indexOf('着順'), T = h.indexOf('タイム');
  const past = t.rows.filter(r => r[P]), next = t.rows.filter(r => !r[P]), drop = r => r.filter((_, i) => i !== P && i !== T), rev = r => r.slice().reverse();
  const c = IO.combine([
    { name: '出走表', table: { headers: drop(h), rows: next.map(drop) } }, // 着順の列そのものが無い
    { name: 'A', table: { headers: h, rows: past.slice(0, 1200) } },
    { name: 'B', table: { headers: rev(h), rows: past.slice(1100).map(rev) } }, // 列の順番がちがい、100行かぶる
    { name: '別物', table: { headers: ['商品', '値段'], rows: [['a', '1']] } },
  ]);
  assert.deepEqual(c.skipped.map(x => x.name), ['別物']);
  assert.deepEqual(c.files, [{ name: 'A', rows: 1200, dup: 0 }, { name: 'B', rows: past.length - 1200, dup: 100 }, { name: '出走表', rows: next.length, dup: 0 }]);
  const one = await go(t), many = await go(c.table), pick = r => r.races.map(x => [x.title, x.items[0].name, x.items[0].prob.toFixed(6)]);
  assert.deepEqual(pick(many), pick(one)); // 1つのファイルで入れたときと同じ予想になる
});

test('PDFと画像は、名前を変えてあっても断る', async () => {
  const IO = require('../js/io.js'), f = (name, bytes, type = '') => ({ name, type, arrayBuffer: async () => new Uint8Array(bytes).buffer });
  for (const x of [f('a.pdf', [1]), f('a.PNG', [1]), f('a', [1], 'image/jpeg'), f('a.csv', [0x25, 0x50, 0x44, 0x46, 0x2D]), f('b.txt', [0x89, 0x50, 0x4E, 0x47, 0])]) await assert.rejects(IO.readFile(x), /PDFと画像は使えません/);
  assert.equal((await IO.readFile(f('a.csv', [...Buffer.from('a,b\n1,2')], 'application/vnd.ms-excel'))).rows.length, 1);
});

test('公開: 部品の版番号が中身と合っている（ブラウザに古い部品が残らないように）', () => {
  const fs = require('node:fs'), path = require('node:path'), root = path.join(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="((?:js\/)?[\w]+\.(?:js|css))(?:\?v=(\w+))?"/g)];
  assert.equal(refs.length, 5);
  for (const [, f, v] of refs) assert.equal(v, require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex').slice(0, 8), `${f} を変えたら node tools/stamp.js を実行`);
});

test('3連単: 合計が1・3着以内の確率と一致・手計算と一致・答え合わせ付き', async () => {
  const p = [0.35, 0.25, 0.15, 0.12, 0.08, 0.05], l = [0.8, 0.6], all = E.trifecta(p, l), place = E.placeProb(p, l);
  assert.equal(all.length, 120); assert.ok(Math.abs(all.reduce((a, x) => a + x.prob, 0) - 1) < 1e-9);
  p.forEach((_, i) => assert.ok(Math.abs(all.filter(x => x.at.includes(i)).reduce((a, x) => a + x.prob, 0) - place[i]) < 1e-9));
  const w = v => p.map(x => x ** v), a = w(0.8), b = w(0.6), sum = (v, ...no) => v.reduce((q, x, i) => q + (no.includes(i) ? 0 : x), 0);
  assert.ok(Math.abs(all.find(x => x.at.join() === '2,0,4').prob - p[2] * a[0] / sum(a, 2) * b[4] / sum(b, 2, 0)) < 1e-12);
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].prob >= all[i].prob);
  assert.equal(E.trifecta(p, l, 10).length, 10); assert.deepEqual(E.trifecta([0.6, 0.4], l), []);
  const t = (await go(S.horse())).score.tri;
  assert.ok(t.n >= 50 && t.hit[1].hit <= t.hit[10].hit && t.hit[10].hit <= t.hit[30].hit && t.hit[30].hit > t.hit[30].base);
});

test('表が着順どおりに並んでいても、当たったことにしない', async () => {
  const r = E.rng(4), rows = []; // 手がかりが全くなく、全馬が同点になる表。1着から順に並んでいる
  for (let d = 0; d < 120; d++) for (let k = 1; k <= 10; k++) rows.push([new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10), '1R', `馬${d}の${String(r() * 1e9 | 0)}`, '56', d > 117 ? '' : String(k)]);
  const t = { headers: ['日付', 'レース', '馬名', '斤量', '着順'], rows: rows.map((x, i) => [x[0], x[1], x[2], i % 10 < 5 ? '56' : '57', x[4]]) };
  t.rows.forEach((x, i) => { if (Math.floor(i / 10) % 2) x[3] = x[3] === '56' ? '57' : '56'; }); // 斤量も結果と無関係
  const s = (await go(t)).score;
  assert.ok(s.hit < 0.3, `hit ${s.hit}`); assert.ok(s.tri.hit[1].hit < 0.05, `tri ${s.tri.hit[1].hit}`); assert.equal(s.level, 'none');
});

test('実力の点数: 着順が同じでも、強い相手と走った馬のほうが高い', async () => {
  const r = E.rng(8), rows = [], day = d => new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
  // A組とB組が別々に走り、ときどき混合戦でA組が勝つ。1着の回数は同じでもA組のほうが強い
  for (let d = 0; d < 60; d++) for (const g of d % 4 === 3 ? ['混'] : ['A', 'B']) {
    const h = g === '混' ? [0, 1, 2].map(k => `A${k}`).concat([0, 1, 2].map(k => `B${k}`)) : [0, 1, 2, 3, 4, 5].map(k => g + k);
    const p = h.map((n, k) => [g === '混' ? k : r(), n]).sort((a, b) => a[0] - b[0]);
    p.forEach(([, n], k) => rows.push([day(d), g, n, d > 58 ? '' : String(k + 1)]));
  }
  const x = await go({ headers: ['日付', 'レース', '馬名', '着順'], rows }), c = x.cols.find(q => q.name === '相手の強さも入れた実力');
  const v = g => { const a = []; rows.forEach((q, i) => { if (q[0] > day(40) && q[2][0] === g && !Number.isNaN(c.values[i])) a.push(c.values[i]); }); return a.reduce((p, q) => p + q, 0) / a.length; };
  assert.ok(v('A') > v('B') + 100, `${v('A')} ${v('B')}`);
  assert.equal(c.text[0], ''); // 初めて走る馬に点数はない
});

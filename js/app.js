/* 画面。利用者のデータは必ず textContent で入れる（HTMLとして解釈させない） */
(function () {
  'use strict';
  const E = window.JarvisEngine, IO = window.JarvisIO, S = window.JarvisSamples;
  const $ = id => document.getElementById(id);
  const st = { table: null, name: '', files: [], skipped: [], forced: new Set(), settings: null, job: 0, sample: null };

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n) n[k] = v; else n.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k);
    return n;
  }
  const pct = (p, d = 0) => `${(p * 100).toFixed(d)}%`;
  function num(v) {
    const a = Math.abs(v);
    return v.toLocaleString('ja-JP', { maximumFractionDigits: a >= 1000 ? 0 : a >= 10 ? 1 : 2 });
  }

  // 用紙の1段。左に項目名、右に中身
  const row = (label, ...kids) => el('section', { class: 'row' }, el('h2', {}, label), el('div', {}, ...kids));

  // ───────── データを受け取る ─────────
  function showError(msg) { $('error').textContent = msg || ''; $('error').hidden = !msg; }

  // 進み具合。前回の表示が残らないよう、必ずここを通す
  function busy(title, text, p) {
    $('progress').hidden = false; $('progressTitle').textContent = title;
    if ($('progressText').textContent !== text) $('progressText').textContent = text;
    $('progressMarks').replaceChildren(marks(p || 0));
  }
  const paint = () => new Promise(r => setTimeout(r, 30)); // 重い処理の前に、画面を描く時間をつくる

  // 選ばれたファイルを順に読む。読めないものは理由をつけて飛ばす
  async function readAll(files, job) {
    const list = [], skipped = [];
    for (let i = 0; i < files.length; i++) {
      busy('読み込み中', files.length > 1 ? `${files[i].name}（${i + 1}/${files.length}）` : files[i].name, i / files.length);
      await paint();
      try { list.push({ name: files[i].name, table: await IO.readFile(files[i]) }); }
      catch (e) { console.error(e); skipped.push({ name: files[i].name, why: known(e) }); }
      if (job !== st.job) return null;
    }
    if (!list.length) throw new Error(new Set(skipped.map(x => x.why)).size === 1 ? skipped[0].why : `どのファイルも読み込めませんでした。${skipped.map(x => `${x.name}：${x.why}`).join(' ')}`);
    busy('読み込み中', '表をまとめています', 1); await paint();
    const c = IO.combine(list);
    c.skipped = skipped.concat(c.skipped);
    return c;
  }

  async function load(getData, name, sample) {
    const job = ++st.job;
    showError('');
    $('intro').hidden = true; $('work').hidden = false; $('addPred').hidden = true;
    $('result').replaceChildren(); $('settings').replaceChildren(); $('files').hidden = true;
    $('fileName').textContent = name; scrollTo(0, 0);
    busy('読み込み中', name, 0);
    try {
      await paint();
      const data = await getData(job);
      if (!data || job !== st.job) return;
      const table = data.table, settings = E.guessSettings(table, E.analyzeColumns(table));
      Object.assign(st, { table, name: data.files && data.files.length > 1 ? `${data.files.length}ファイル` : data.files ? data.files[0].name : name, files: data.files || [], skipped: data.skipped || [], forced: new Set(), settings, sample: sample || null });
      $('addPred').hidden = false;
    } catch (e) {
      if (job !== st.job) return;
      $('progress').hidden = true; $('work').hidden = true; $('intro').hidden = false;
      return fail(e);
    }
    if (st.settings.sure) await predict(); else ask();
  }
  const known = e => (/[ぁ-んァ-ヶ一-龠]/.test(e.message || '') ? e.message : '読み込みか計算の途中で問題が起きました。ファイルが壊れていないか確認してください。');
  function fail(e) {
    console.error(e);
    showError(known(e));
    $('error').scrollIntoView({ block: 'nearest' });
  }

  // 当てたい列を選んだときの設定。レースの区切りが見つかれば順位として扱う
  function targetSettings(cols, i) {
    const c = cols[i], g = c.type === 'num' && c.distinct <= 40 ? E.guessGroup(cols, i, st.table.rows.length) : null;
    return { target: i, task: g ? 'rank' : E.taskFor(c), group: g || [], exclude: null, sure: true };
  }

  // どの列を当てるのか自信がないとき、勝手に決めずに聞く
  function ask() {
    st.job++;
    const cols = E.analyzeColumns(st.table);
    const list = cols.filter(c => c.filled && !c.id && c.type !== 'date' && c.distinct > 1 && (c.type === 'num' || c.distinct <= 20));
    $('progress').hidden = true; $('settings').replaceChildren(); showFile();
    $('result').replaceChildren(row('当てる列', el('p', { class: 'answer' }, 'どれを当てますか？'),
      el('p', {}, '表からは決めきれませんでした。結果にあたる列を選んでください。'),
      el('div', { class: 'pick' }, list.map(c => el('button', { type: 'button', onclick: () => { Object.assign(st.settings, targetSettings(cols, c.index)); predict(); } },
        el('i'), el('b', {}, c.name), ` ${[...new Set(c.text.filter(Boolean))].slice(0, 3).join('、')} など`)))));
  }

  async function addPredict(files) {
    const job = ++st.job;
    showError('');
    try {
      const waiting = !st.settings.sure, data = await readAll(files, job);
      if (!data || job !== st.job) return;
      const a = E.appendTable(st.table, data.table);
      st.table = a.table; a.added.forEach(i => st.forced.add(i));
      st.files = st.files.concat(data.files.map(f => ({ ...f, pred: true }))); st.skipped = data.skipped;
      st.settings.exclude = null; // 足した表に無い列を自動で外し直す
      if (waiting) ask(); else await predict();
    } catch (e) { if (job === st.job) { $('progress').hidden = true; fail(e); } }
  }

  function showFile() {
    $('fileName').textContent = `${st.name}（${st.table.rows.length.toLocaleString()}行 × ${st.table.headers.length}列）`;
    const line = f => `${f.pred ? '予想する表：' : ''}${f.name}（${f.rows.toLocaleString()}行${f.dup ? `、重複${f.dup.toLocaleString()}行は除外` : ''}）`;
    const items = st.files.length > 1 || st.files.some(f => f.dup) ? st.files.map(line) : [], show = items.length > 8 ? items.slice(0, 7).concat(`ほか${items.length - 7}ファイル`) : items;
    $('files').replaceChildren(...show.map(t => el('li', {}, t)), ...st.skipped.map(x => el('li', { class: 'skipped' }, `使わなかった：${x.name}（${x.why.replace(/。$/, '')}）`)));
    $('files').hidden = !$('files').children.length;
  }

  async function predict() {
    const job = ++st.job;
    showFile();
    $('result').replaceChildren(); showError('');
    busy('計算中', '準備中', 0);
    await paint();
    let r = null;
    try {
      r = await E.run(st.table, st.settings, {
        forced: st.forced,
        progress(p, t) { if (job === st.job) busy('計算中', t, p); },
      });
      if (job !== st.job) return;
      render(r);
    } catch (e) { if (job === st.job) fail(e); }
    if (job !== st.job) return;
    $('progress').hidden = true;
    renderSettings(r);
  }

  // ───────── 結論 ─────────
  const LEVEL = { none: '当てにならない', low: '低い', mid: '中くらい', high: '高い' };

  function verdict(r) {
    const s = r.score, c = r.counts, lines = [];
    if (r.task === 'odds') {
      return row('信頼度', el('p', {}, '簡易予想です。過去の結果が入っていないため、オッズを勝率に直しただけです。傾向から予想するには、過去のレース結果も入れてください。'));
    }
    if (r.task === 'rank') {
      lines.push(`結果を伏せた過去${s.n}レースで試すと、1着を当てたのは${pct(s.hit)}でした（でたらめに選ぶと${pct(s.base)}）。本命が3着以内に入ったのは${pct(s.place)}です。`);
      if (s.fav != null) lines.push(Math.abs(s.fav - s.hit) < 0.03 ? `1番人気を選び続けた場合は${pct(s.fav)}で、ほぼ同じです。` : s.fav > s.hit ? `1番人気を選び続けた場合は${pct(s.fav)}で、このデータではこの予想より当たっています。` : `1番人気を選び続けた場合は${pct(s.fav)}でした。`);
    } else if (r.task === 'cls') {
      lines.push(`結果を伏せた過去${s.n.toLocaleString()}件で試すと、正解率は${pct(s.hit)}でした（全部「${r.classes[0]}」と答えると${pct(s.base)}）。`);
    } else {
      lines.push(`結果を伏せた過去${s.n.toLocaleString()}件で試すと、平均のずれは${num(s.mae)}でした（${s.byLast ? '前回と同じ値' : 'いつも真ん中の値'}を答えると${num(s.base)}）。`);
    }
    if (s.level === 'none') lines.push('偶然と区別できないので、この結論は信じないでください。データを増やすか、関係のありそうな列を足すと変わることがあります。');
    return row('信頼度', el('p', { class: 'scale' }, Object.entries(LEVEL).map(([k, v]) => el('span', { class: k === s.level ? 'on' : '' }, el('i'), v, k === s.level && el('span', { class: 'sr' }, '（この予想）')))),
      ...lines.map(t => el('p', {}, t)));
  }

  function marks(p) {
    const box = el('span', { class: 'bubbles', role: 'img', ariaLabel: pct(p, 1) });
    for (let i = 0; i < 20; i++) {
      const f = Math.max(0, Math.min(1, p * 20 - i)), b = el('i', { class: f >= 1 ? 'full' : '' });
      b.style.setProperty('--f', pct(f)); box.append(b);
    }
    return box;
  }

  function reasonList(rs, reg) {
    const show = rs.filter(x => x.up).slice(0, 3).concat(rs.filter(x => !x.up).slice(0, reg ? 3 : 2));
    if (!show.length) return el('p', { class: 'note' }, '目立った理由はありません。');
    return el('ul', { class: 'reasons' }, show.map(x => el('li', {},
      el('span', { class: 'side' }, reg ? (x.up ? '上げる' : '下げる') : x.up ? '後押し' : '逆の材料'),
      el('span', {}, `${x.name}：${x.value} `, x.note && el('small', {}, x.note)))));
  }

  function render(r) {
    const out = $('result');
    if (r.races) renderRaces(r, out); else renderItems(r, out);
    if (r.importance.length) {
      const top = r.importance.filter(e => e.share >= 0.01).slice(0, 8), mx = top[0].share;
      out.append(row('効いた列',
        el('div', { class: 'imp' }, top.flatMap(e => {
          const bar = el('i'); bar.style.width = pct(e.share / mx);
          return [el('span', {}, e.name), bar, el('b', {}, pct(e.share))];
        })), el('p', { class: 'note' }, '予測への影響の割合です。原因であることを示すものではありません。')));
    }
  }

  const reviewNote = (r, what) => r.review && el('p', { class: 'note' }, `結果が空欄の行がなかったので、${what}の結果を伏せて予想し、答え合わせをしています。これからのものを当てるには「予測したいデータを足す」を使ってください。`);

  // 3連単（1着→2着→3着を順番どおり）。確率の高い並びから出す
  function triRow(r, race, flat) {
    if (race.items.length < 5 || flat || (r.task !== 'odds' && r.score.level === 'none')) return el('div');
    const all = E.trifecta(race.items.map(x => x.prob), r.places, 100), t = r.score.tri;
    if (!all.length) return el('div');
    const nos = race.items.map(x => x.no), byNo = nos.every(Boolean) && new Set(nos).size === nos.length, body = el('tbody'), more = el('button', { type: 'button', class: 'link' }, '30番目まで表示');
    const real = [1, 2, 3].map(k => race.items.findIndex(x => x.actual === String(k)));
    const draw = n => {
      body.replaceChildren(...all.slice(0, n).map((x, i) => el('tr', { class: x.at.every((v, k) => v === real[k]) ? 'now' : '' }, el('td', {}, String(i + 1)),
        el('td', { class: 'tri' }, byNo && el('b', {}, x.at.map(k => nos[k]).join(' → ')), el('span', {}, x.at.map(k => race.items[k].name).join(' → '))), el('td', { class: 'num' }, pct(x.prob, 2)))));
      more.hidden = n >= 30;
    };
    more.onclick = () => draw(30); draw(10);
    const sum = n => pct(all.slice(0, n).reduce((a, x) => a + x.prob, 0), 1), h = t && t.hit;
    return row('3連単', el('p', {}, '1着→2着→3着の並びを、確率の高い順に出しています。'),
      el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, '順'), el('th', {}, '並び'), el('th', { class: 'num' }, '確率'))), body)), more,
      el('p', {}, `このレースで的中する見込みは、上位10通りを合わせて${sum(10)}、30通りで${sum(30)}です。`),
      t && el('p', {}, `結果を伏せた過去${t.n}レースでは、的中は1通りで${pct(h[1].hit, 1)}、10通りで${pct(h[10].hit, 1)}、30通りで${pct(h[30].hit, 1)}でした（でたらめに10通り選ぶと${pct(h[10].base, 1)}）。`),
      el('p', { class: 'note' }, '3連単はほとんど外れます。確率が高いことと、買って得になることは別です。'));
  }

  // 本命の予想勝率が基準に届かないレースは見送る
  const LIMITS = [0, 0.2, 0.3, 0.4];
  const passes = (r, race) => race.items[0].prob >= st.settings.limit && (r.task === 'odds' || r.score.level !== 'none');

  function renderRaces(r, out) {
    if (st.settings.limit == null) st.settings.limit = 0.2;
    const races = r.races.slice().sort((a, b) => b.items[0].prob - a.items[0].prob), many = races.length > 1;
    const act = races.some(x => x.items.some(y => y.actual)), list = el('div'), body = el('div');
    let cur = 0, all = false;

    const table = () => {
      const show = all ? races : races.slice(0, 10), ok = races.filter(x => passes(r, x)).length;
      list.replaceChildren(row('レース',
        el('p', {}, `${races.length}レースのうち、予想するのは${ok}レース、見送りは${races.length - ok}レース。自信のある順です。`),
        el('div', { class: 'scroll' }, el('table', {},
          el('thead', {}, el('tr', {}, el('th', {}, '判定'), el('th', {}, 'レース'), el('th', {}, '本命'), el('th', { class: 'num' }, '1着'), el('th', { class: 'num' }, '3着以内'), act && el('th', { class: 'num' }, '実際'), el('th', {}, ''))),
          el('tbody', {}, show.map((x, i) => { const a = x.items[0], go = passes(r, x); return el('tr', { class: (go ? '' : 'skip') + (i === cur ? ' now' : '') },
            el('td', {}, go ? '予想' : '見送り'), el('td', {}, x.title), el('td', {}, a.name), el('td', { class: 'num' }, pct(a.prob)), el('td', { class: 'num' }, a.place == null ? '' : pct(a.place)), act && el('td', { class: 'num' }, a.actual ? `${a.actual}着` : ''),
            el('td', { class: 'num' }, el('button', { type: 'button', class: 'link', ariaLabel: `${x.title}を詳しく見る`, onclick: () => { cur = i; table(); draw(); body.scrollIntoView({ block: 'start' }); } }, '詳しく'))); })))),
        races.length > show.length && el('button', { type: 'button', class: 'link', onclick: () => { all = true; table(); } }, `残り${races.length - show.length}レースも表示`)));
    };

    const limitRow = () => {
      const tops = r.score.tops || [], text = l => {
        const t = tops.filter(x => x.p >= l), name = l ? `勝率${pct(l)}以上` : '見送らない';
        if (!tops.length) return name;
        return t.length ? `${name}：的中${pct(t.filter(x => x.hit).length / t.length)}（${t.length}/${tops.length}レース）` : `${name}：該当なし`;
      };
      return row('見送り', el('select', { ariaLabel: '見送りの基準', onchange: e => { st.settings.limit = +e.target.value; if (many) table(); draw(); } }, LIMITS.map(l => el('option', { value: l, selected: l === st.settings.limit }, text(l)))),
        el('p', { class: 'note' }, tops.length ? '本命の1着の確率が基準に届かないレースは見送ります。的中は1着を当てた割合で、結果を伏せた答え合わせでの実績です。レース数が少ないほど、たまたまの影響が大きくなります。' : '基準に届かないレースは見送ります。'));
    };

    const draw = () => {
      const race = races[cur], a = race.items[0], b = race.items[1], who = a.no ? `${a.no}番 ${a.name}` : a.name;
      const flat = a.prob < 1.05 / race.items.length, go = !flat && passes(r, race);
      const near = a.prob - b.prob < 0.02 ? `（2番手の${b.name}とほぼ互角）` : '', real = a.actual ? `。実際は${a.actual}着` : '';
      const chance = `1着の確率 ${pct(a.prob)}${a.place == null ? '' : `、3着以内の確率 ${pct(a.place)}`}${near}${real}`;
      body.replaceChildren(
        row('結論', el('p', {}, race.title),
          el('p', { class: 'answer' }, go ? `1着は ${who}` : '見送り'),
          go ? el('p', {}, chance) : el('p', {}, flat ? '差がつかず、選べません。' : r.task !== 'odds' && r.score.level === 'none' ? 'このデータからは傾向が読めないため、予想しません。' : `本命の確率が基準に届きません。あえて選ぶなら ${who}。`),
          !go && !flat && el('p', {}, chance),
          reviewNote(r, '最後のレース')),
        verdict(r), limitRow(),
        row('確率', el('ol', { class: 'marks' }, el('li', { class: 'head' }, el('span'), el('span'), el('span'), el('span', { class: 'pc' }, '1着'), el('span', { class: 'p3' }, '3着以内')),
          race.items.map((x, i) => el('li', { class: i ? '' : 'top1' },
            el('span', { class: 'no' }, x.no || String(i + 1)),
            el('span', { class: 'nm' }, x.name, x.recent && el('small', {}, x.recent), x.actual && el('small', {}, `実際は${x.actual}着`)),
            marks(x.prob), el('span', { class: 'pc' }, pct(x.prob, 1)), el('span', { class: 'p3' }, x.place == null ? '' : pct(x.place))))),
        el('p', { class: 'note' }, 'マークは1着の確率で、1つが5%')),
        triRow(r, race, flat),
        ...(r.task === 'odds' || flat ? [] : [row('理由', el('p', {}, `${a.name}がいちばん上に来た理由`), reasonList(a.reasons))]));
    };
    if (many) { table(); out.append(list); }
    draw(); out.append(body);
  }

  function renderItems(r, out) {
    const items = r.items, one = items.length === 1, reg = r.task === 'reg';
    let answer, sub = '';
    if (reg) {
      const top = items.reduce((a, b) => (b.value > a.value ? b : a));
      if (one) { answer = `${r.target}は ${num(items[0].value)}`; sub = `およそ ${num(items[0].low)} 〜 ${num(items[0].high)} の間`; }
      else { answer = `${r.target}がいちばん高いのは ${top.name}`; sub = `予想は ${num(top.value)}。${items.length}件の平均は ${num(items.reduce((a, b) => a + b.value, 0) / items.length)}`; }
    } else if (one) { answer = `${r.target}は「${items[0].value}」`; sub = `確率 ${pct(items[0].prob)}`; } else {
      // 少ないほうの答えを話題の中心にする（解約する客、など）
      const rare = r.classes.slice().reverse().find(c => items.some(x => x.value === c)), n = items.filter(x => x.value === rare).length;
      const p = x => x.probs.find(q => q.label === rare).prob;
      items.sort((a, b) => p(b) - p(a));
      answer = n === items.length ? `${items.length}件とも ${r.target}「${rare}」` : `${r.target}「${rare}」は ${items.length}件中${n}件`;
      if (n < items.length) sub = `可能性がいちばん高いのは ${items[0].name}（${pct(p(items[0]))}）`;
    }
    out.append(row('結論', el('p', { class: 'answer' }, answer), sub && el('p', {}, sub), reviewNote(r, `最後の${items.length}件`)), verdict(r));

    const act = items.some(x => x.actual != null), LIMIT = 200, why = row('理由');
    const choose = i => why.lastChild.replaceChildren(el('p', {}, `${items[i].name}の理由`), reasonList(items[i].reasons, reg));
    if (!one) {
      const n = reg ? 'num' : '';
      out.append(row('予想一覧', el('div', { class: 'scroll' }, el('table', {},
        el('thead', {}, el('tr', {}, el('th', {}, '対象'), el('th', { class: n }, '予想'), el('th', { class: 'num' }, reg ? '範囲' : '確率'), act && el('th', { class: n }, '実際'), el('th', {}, ''))),
        el('tbody', {}, items.slice(0, LIMIT).map((x, i) => el('tr', {}, el('td', {}, x.name), el('td', { class: n }, el('b', {}, reg ? num(x.value) : x.value)),
          el('td', { class: 'num' }, reg ? `${num(x.low)} 〜 ${num(x.high)}` : pct(x.prob)), act && el('td', { class: n }, x.actual ?? ''),
          el('td', { class: 'num' }, el('button', { type: 'button', class: 'link', ariaLabel: `${x.name}の理由を見る`, onclick: () => { choose(i); why.scrollIntoView({ block: 'nearest' }); } }, '理由'))))))),
      items.length > LIMIT && el('p', { class: 'note' }, `先頭の${LIMIT}件を表示しています。全件はCSVで保存できます。`),
      reg && el('p', { class: 'note' }, '範囲は、答え合わせで8割がおさまったずれの幅です。'),
      el('button', { type: 'button', class: 'btn', onclick: () => saveItems(r) }, '予想をCSVで保存')));
    }
    choose(0); out.append(why);
  }

  function save(name, table) {
    const url = URL.createObjectURL(new Blob([IO.toCSV(table)], { type: 'text/csv' }));
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function saveItems(r) {
    // 表計算ソフトで数式として実行されないよう、先頭の記号を無効にする
    const safe = v => (/^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v), reg = r.task === 'reg';
    save('予想結果.csv', { headers: ['対象', `${r.target}の予想`, ...(reg ? ['下限', '上限'] : ['確率'])],
      rows: r.items.map(x => [x.name, String(x.value), ...(reg ? [x.low, x.high] : [x.prob.toFixed(3)]).map(String)].map(safe)) });
  }

  // ───────── 設定 ─────────
  function renderSettings(r) {
    const cols = E.analyzeColumns(st.table), s = st.settings, rank = s.task === 'rank';
    const opts = (list, sel) => list.map(([v, t]) => el('option', { value: v, selected: v === sel }, t));
    const colOpts = cols.filter(c => c.type !== 'empty').map(c => [c.index, c.name]);
    const apply = p => { Object.assign(s, p); predict(); };

    const form = el('div', { class: 'form' },
      el('label', {}, '当てたいもの', el('select', { onchange: e => {
        apply(targetSettings(cols, +e.target.value));
      } }, opts(colOpts, s.target))),
      el('label', {}, '当て方', el('select', { onchange: e => {
        const task = e.target.value;
        apply({ task, group: task === 'rank' ? E.guessGroup(cols, s.target, st.table.rows.length) || s.group : [], exclude: null });
      } }, opts([['rank', '順位（だれが1位か）'], ['cls', 'どれになるか'], ['reg', '数字（いくつになるか）'], ['odds', 'オッズだけの簡易予想']], s.task))),
      el('label', {}, '名前の列', el('select', { onchange: e => apply({ name: +e.target.value }) }, opts([[-1, 'なし（行番号で表示）'], ...colOpts], s.name))));

    if (rank || s.task === 'odds') {
      form.append(el('fieldset', {}, el('legend', {}, '1レースの区切りになる列'), el('div', { class: 'checks' },
        cols.filter(c => c.type !== 'empty' && c.index !== s.target).map(c => el('label', {}, el('input', { type: 'checkbox', checked: s.group.includes(c.index), onchange: e => {
          apply({ group: e.target.checked ? [...s.group, c.index] : s.group.filter(x => x !== c.index), exclude: null });
        } }), c.name)))));
    }
    if (r && r.formReady) {
      form.append(el('fieldset', {}, el('legend', {}, '近走成績'), el('div', {}, el('label', { class: 'one' },
        el('input', { type: 'checkbox', checked: s.form !== false, onchange: e => apply({ form: e.target.checked }) }), '前走の着順や近3走の平均などを、過去の行から自動で集計して使う'),
      s.form !== false && !r.form.length && el('p', { class: 'note' }, '同じ名前が過去にほとんど出てこないため、集計できませんでした。'),
      r.form.length > 0 && el('p', { class: 'note' }, `集計した項目：${r.form.join('、')}`))));
    }
    if (r && r.task !== 'odds') {
      const ex = new Set(r.exclude);
      const boxes = cols.filter(c => c.index !== s.target && c.type !== 'empty' && !(rank && s.group.includes(c.index))).map(c => {
        const box = el('input', { type: 'checkbox', checked: !ex.has(c.index), value: c.index });
        const why = r.screen.why[c.index], warn = r.screen.warn.includes(c.index);
        return el('label', {}, box, el('span', {}, c.name, why && el('small', {}, why), warn && el('small', {}, '前もって分かる情報なら、チェックを入れて使えます')));
      });
      const set = el('fieldset', {}, el('legend', {}, '予測に使う列'), el('div', { class: 'checks' }, boxes));
      form.append(set, el('div', {}, el('button', { type: 'button', class: 'btn', onclick: () => {
        const off = [...set.querySelectorAll('input')].filter(b => !b.checked).map(b => +b.value);
        apply({ exclude: [...off, ...(rank ? s.group : [])] });
      } }, 'この列でもう一度予想する')));
    }
    const box = $('settings').querySelector('details');
    const det = el('details', { open: !r || !!(box && box.open) }, el('summary', {}, '自動で選んだ内容を確認・変更する'), form);
    const notes = [];
    if (r && r.counts.known) notes.push(`学習に使ったのは${r.counts.known.toLocaleString()}行${rank ? `・${r.counts.units}レース` : ''}。`);
    if (r && r.counts.dropped) notes.push(`1着が1つに決まらない${r.counts.dropped}レースは除きました。`);
    if (r && r.counts.cutRows) notes.push(`多すぎるため、新しいほうから使いました。`);
    if (r && r.timeSplit) notes.push('答え合わせは、古いデータで学び、新しいデータで試しています。');
    if (r && r.form && r.form.length) notes.push('近走成績は、そのレースより前の日の結果だけで集計しています。');
    if (r && r.scratched && r.scratched.length) notes.push(`オッズが空欄の${r.scratched.length}件（${r.scratched.slice(0, 5).join('、')}${r.scratched.length > 5 ? 'など' : ''}）は、出走取消とみなして予想から外しました。`);
    $('settings').replaceChildren(row('設定', det, notes.length ? el('p', { class: 'note' }, notes.join('')) : null,
      st.sample && el('button', { type: 'button', class: 'link', onclick: () => save(`見本_${st.sample}.csv`, st.table) }, 'この見本データをCSVで保存')));
  }

  // ───────── 操作 ─────────
  const openFiles = list => { const f = [...list]; if (f.length) load(job => readAll(f, job), f.length > 1 ? `${f.length}ファイル` : f[0].name); };
  $('choose').onclick = () => $('file').click();
  $('file').onchange = e => { openFiles(e.target.files); e.target.value = ''; };
  $('addPred').onclick = () => $('filePred').click();
  $('filePred').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addPredict(f); };
  $('pasteGo').onclick = () => load(async () => ({ table: IO.parseText($('pasteText').value) }), '貼り付けた表');
  $('reset').onclick = () => { st.job++; $('work').hidden = true; $('intro').hidden = false; $('progress').hidden = true; $('settings').replaceChildren(); showError(''); scrollTo(0, 0); };
  document.querySelectorAll('[data-sample]').forEach(b => {
    const n = b.dataset.sample;
    b.onclick = () => load(async () => ({ table: S[n]() }), `見本：${b.querySelector('b').textContent}`, b.querySelector('b').textContent);
  });
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('over'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('over'); });
  addEventListener('drop', e => {
    e.preventDefault(); document.body.classList.remove('over');
    const f = [...e.dataTransfer.files];
    if (!f.length) return;
    if ($('intro').hidden) { if ($('progress').hidden) addPredict(f); } else openFiles(f);
  });
})();

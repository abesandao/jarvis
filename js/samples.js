/* お試し用の架空データ。毎回同じものが作られる。実在の馬・人・物件とは関係ない。 */
(function (root) {
  'use strict';
  const { rng } = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.JarbisEngine;
  const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const day = d => new Date(Date.UTC(2026, 0, 10) + d * 864e5).toISOString().slice(0, 10);
  const pick = (r, a) => a[Math.floor(r() * a.length)];

  function horse() {
    const r = rng(20261), A = ['アオイ', 'ミナト', 'ハヤテ', 'コハク', 'ツキノ', 'カザン', 'シラユキ', 'ホクト', 'ナギサ', 'トワノ'], B = ['ブレイブ', 'リズム', 'ロード', 'ステップ', 'グリント', 'ノヴァ', 'セイル', 'ベル'];
    const horses = A.flatMap(a => B.map(b => ({ name: a + b, power: gauss(r) * 0.8, dist: pick(r, [1200, 1600, 2000]), sex: pick(r, ['牡', '牝', 'セ']), age: 3 + Math.floor(r() * 4), kg: 440 + Math.floor(r() * 80), last: '' })));
    const jockeys = ['青木', '石原', '上田', '江口', '大西', '片山', '北野', '久保', '小林', '佐々', '島田', '杉本', '高瀬', '辻'].map(name => ({ name: name + '（架空）', skill: gauss(r) * 0.45 }));
    const headers = ['日付', '競馬場', 'レース番号', '距離', '馬場', '馬番', '馬名', '性別', '年齢', '斤量', '騎手', '馬体重', '前走着順', '単勝オッズ', 'タイム', '着順'], rows = [];
    for (let k = 0; k < 246; k++) {
      const d = Math.floor(k / 6) * 7, future = k >= 240, place = pick(r, ['東町', '西浜', '北丘']), dist = pick(r, [1200, 1600, 2000]), ground = pick(r, ['良', '良', '稍重', '重']);
      const pool = horses.filter(h => !h.busy), js = jockeys.slice(), n = 8 + Math.floor(r() * 5);
      const field = Array.from({ length: n }, (_, i) => {
        const h = pool.splice(Math.floor(r() * pool.length), 1)[0], j = js.splice(Math.floor(r() * js.length), 1)[0];
        const w = 54 + Math.floor(r() * 5), s = h.power + j.skill - Math.abs(dist - h.dist) / 900 - (w - 56) * 0.08;
        return { h, j, w, s, no: i + 1, res: s - Math.log(-Math.log(r() * 0.999998 + 1e-6)) * 0.75 };
      });
      const m = field.map(f => Math.exp(f.s + gauss(r) * 0.55)), z = m.reduce((a, b) => a + b, 0);
      const ord = field.slice().sort((a, b) => b.res - a.res);
      field.forEach((f, i) => {
        const rank = ord.indexOf(f) + 1, sec = dist / 16.6 + rank * 0.2 + r() * 0.1;
        rows.push([day(d), place, `${(k % 6) + 1}R`, String(dist), ground, String(f.no), f.h.name, f.h.sex, String(f.h.age), String(f.w), f.j.name, `${f.h.kg + Math.floor(gauss(r) * 4)}`, String(f.h.last), Math.max(1.1, 0.8 / (m[i] / z)).toFixed(1),
          future ? '' : `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`, future ? '' : String(rank)]);
        f.rank = rank;
      });
      field.forEach(f => { if (future) f.h.busy = true; else f.h.last = f.rank; }); // これから走る6レースに同じ馬は重ねない
    }
    return { headers, rows };
  }

  function churn() {
    const r = rng(77), headers = ['顧客ID', '契約プラン', '利用月数', '月額料金', '先月の利用回数', '問い合わせ回数', '支払い方法', '解約'], rows = [];
    for (let i = 0; i < 520; i++) {
      const plan = pick(r, ['ライト', '標準', 'プロ']), m = 1 + Math.floor(r() * 48), fee = { ライト: 980, 標準: 1980, プロ: 3980 }[plan], use = Math.max(0, Math.round(14 + gauss(r) * 8)), q = Math.floor(-Math.log(1 - r()) * 1.3), pay = pick(r, ['カード', '口座振替', 'コンビニ']);
      const s = 0.9 - m * 0.05 - use * 0.16 + q * 0.85 + (pay === 'コンビニ' ? 1 : 0) + (plan === 'プロ' ? 0.5 : 0);
      rows.push([`C${1001 + i}`, plan, String(m), String(fee), String(use), String(q), pay, i >= 505 ? '' : r() < 1 / (1 + Math.exp(-s)) ? 'する' : 'しない']);
    }
    return { headers, rows };
  }

  function rent() {
    const r = rng(5), headers = ['物件名', '広さ(㎡)', '築年数', '駅徒歩(分)', '階', '間取り', 'エリア', '家賃(円)'], rows = [], area = { 中央: 28000, 港町: 16000, 緑丘: 6000, 川端: 0 };
    for (let i = 0; i < 308; i++) {
      const k = pick(r, ['1K', '1LDK', '2LDK']), s = { '1K': 22, '1LDK': 38, '2LDK': 56 }[k] + gauss(r) * 4, age = Math.floor(r() * 40), w = 1 + Math.floor(r() * 18), f = 1 + Math.floor(r() * 10), a = pick(r, Object.keys(area));
      const y = 26000 + s * 1750 - age * 750 - w * 900 + f * 700 + area[a] + gauss(r) * 5500;
      rows.push([`物件${i + 1}`, s.toFixed(1), String(age), String(w), String(f), k, a, i >= 300 ? '' : String(Math.round(y / 1000) * 1000)]);
    }
    return { headers, rows };
  }

  const api = { horse, churn, rent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JarbisSamples = api;
})(typeof window !== 'undefined' ? window : globalThis);

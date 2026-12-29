// js や css を変えたあとに実行すると、index.html の版番号（?v=）を中身に合わせて書き直す
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const root = path.join(__dirname, '..'), page = path.join(root, 'index.html');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace(/((?:src|href)=")((?:js\/)?\w+\.(?:js|css))(?:\?v=\w+)?"/g, (_, a, f) => `${a}${f}?v=${createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex').slice(0, 8)}"`));

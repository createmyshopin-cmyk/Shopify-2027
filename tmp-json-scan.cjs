const fs = require('fs');
const path = require('path');

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk('base theme').filter((f) => f.endsWith('.json'));
let bad = 0;
for (const f of files) {
  const raw = fs.readFileSync(f, 'utf8');
  try {
    JSON.parse(raw);
  } catch (e) {
    bad++;
    console.log(
      'INVALID:',
      f.split(path.sep).join('/'),
      '| first char',
      JSON.stringify(raw[0]),
      '|',
      e.message.slice(0, 60)
    );
  }
}
console.log('checked', files.length, 'json files, invalid:', bad);

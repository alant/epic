// Lists every string index.html translates: t('…') literals in the script and the data-t elements' markup
// (whitespace collapsed, as applyStatic() keys them), plus names passed to t() indirectly. With --check, exits 1
// when i18n-zh.js is missing one or has a key with different {placeholders}.
//
// Usage: node tools/i18n-keys.mjs [--check]
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const keys = new Set();
// data-t elements: <tag … data-t …>inner</tag> (no nested element of the same tag inside).
for (const m of html.matchAll(/<(\w+)([^>]*)\sdata-t(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)) keys.add(m[3].trim().replace(/\s+/g, ' '));
// t('…') / t("…") / t(`…`) literals without ${} interpolation.
for (const m of html.matchAll(/\bt\((['"`])((?:\\.|(?!\1).)*)\1/g)) if (!m[2].includes('${')) keys.add(m[2].replace(/\\(['"`\\])/g, '$1'));
// Strings that reach t() through variables.
const lists = {
  chain: html.match(/const CHAIN_LABEL = \[(.*?)\];/)[1] + html.match(/const CHAIN_TEXT = \[(.*?)\];/)[1],
  risk: html.match(/const RISK_TEXT = \{(.*?)\};/)[1],
  dirs: html.match(/const DIRS = \[(.*?)\];/)[1],
  passes: [...html.matchAll(/name: '([^']+)', holidays/g)].map(m => `'${m[1]}'`).join(','),
  agencies: [...html.matchAll(/\{ x: '\w+', name: '([^']+)', desc: '([^']+)'/g)].map(m => `'${m[1]}','${m[2]}'`).join(','),
  links: "'Snow report','Lifts & terrain','Resort cams','OpenSnow'",
  parking: [...html.matchAll(/(?:access|weekday|rule): '(?!short'|long'|narrow')([^']+)'/g)].map(m => `'${m[1]}'`).join(','),
};
// AVOID's reasons, quoted either way (one has an apostrophe).
for (const m of html.match(/const AVOID = \{([\s\S]*?)\};/)[1].matchAll(/:\s*(['"])((?:(?!\1).)*)\1/g)) keys.add(m[2]);
// The other way in's headings (ALT_HEAD, ALT_WHY): their values, not the 'up,home' keys.
for (const name of ['ALT_HEAD', 'ALT_WHY']) for (const m of html.match(new RegExp(`const ${name} = \\{(.*?)\\};`))[1].matchAll(/:\s*'([^']+)'/g)) keys.add(m[1]);
for (const s of Object.values(lists)) for (const m of s.matchAll(/'([^']+)'/g)) if (!/^(high|mod|low)$/.test(m[1])) keys.add(m[1]);
// Caltrans, NWS and resort values shown through t(): directions, closure types, common alert names, snow surfaces.
for (const k of ['Saturday restriction', 'holiday blackout', 'North', 'South', 'East', 'West', 'Both directions', 'Full', 'One-Way Traffic', 'Alternating Lanes', 'Traffic Break',
  'Winter Storm Warning', 'Winter Storm Watch', 'Winter Weather Advisory', 'Wind Advisory', 'High Wind Warning', 'High Wind Watch',
  'Blizzard Warning', 'Avalanche Warning', 'Avalanche Watch', 'Special Weather Statement', 'Hazardous Weather Outlook',
  // Vail's surface conditions from the resort report (epic-api /v1/resorts); others show in English.
  'Powder', 'Packed Powder', 'Machine Groomed', 'Variable', 'Hard Pack', 'Wet Packed', 'Wet Snow', 'Spring Conditions',
  'Loose Granular', 'Frozen Granular', 'Corn', 'Icy']) keys.add(k);
keys.delete('');

const sorted = [...keys].sort((a, b) => a.localeCompare(b));
if (!process.argv.includes('--check')) { console.log(JSON.stringify(sorted, null, 1)); process.exit(0); }

globalThis.window = {};
new Function(readFileSync(new URL('../i18n-zh.js', import.meta.url), 'utf8'))();
const ZH = globalThis.window.ZH;
const ph = s => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
let bad = 0;
for (const k of sorted) {
  if (!(k in ZH)) { console.log('missing:', k); bad++; }
  else if (ph(k) !== ph(ZH[k])) { console.log('placeholders differ:', k); bad++; }
}
for (const k of Object.keys(ZH)) if (!keys.has(k)) console.log('unused:', k);
console.log(bad ? `${bad} problem(s)` : `ok, ${sorted.length} strings`);
process.exit(bad ? 1 : 0);

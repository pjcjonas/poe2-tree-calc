// Parse every stat line on the tree and report coverage. Run: node tests/parse_coverage.mjs [--show stat]
import { readFileSync } from 'node:fs';
import { parseStats } from '../web/js/parse.js';

const tree = JSON.parse(readFileSync(new URL('../web/data/tree.json', import.meta.url), 'utf8'));
const show = process.argv.includes('--show') ? process.argv[process.argv.indexOf('--show') + 1] : null;

const byStat = {};
const unknown = {};
const samples = {};
const skills = [...Object.values(tree.nodes), ...Object.values(tree.overrides)];
for (const n of skills) {
  for (const mod of parseStats(n.s || [])) {
    byStat[mod.stat] = (byStat[mod.stat] || 0) + 1;
    const tmpl = mod.raw.replace(/\d+(\.\d+)?/g, '#');
    if (mod.stat === 'unknown') unknown[tmpl] = (unknown[tmpl] || 0) + 1;
    (samples[mod.stat] ||= {})[tmpl] ||= mod;
  }
}
console.log(byStat);
if (show) {
  for (const [t, m] of Object.entries(samples[show] || {})) {
    const { raw, stat, ...rest } = m;
    console.log(t, '=>', JSON.stringify(rest));
  }
} else {
  const top = Object.entries(unknown).sort((a, b) => b[1] - a[1]).slice(0, 60);
  console.log('Top unknown templates:');
  for (const [t, c] of top) console.log(c, t);
}

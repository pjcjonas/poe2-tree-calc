// Pathing / allocation checks. Run: node tests/build_test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Build } from '../web/js/build.js';

const tree = JSON.parse(readFileSync(new URL('../web/data/tree.json', import.meta.url), 'utf8'));
const b = new Build(tree);
const warrior = tree.classes.findIndex((c) => c.name === 'Warrior');
b.setClass(warrior);
assert.equal(b.ascId, 'Warrior1');
const start = b.startId();
assert.equal(tree.nodes[start].n, 'MARAUDER');
assert.equal(b.points().main, 0);

// pick the nearest notable (by path length) and allocate it
let best = null;
for (const id of Object.keys(tree.nodes)) {
  if (tree.nodes[id].t !== 'n' || tree.nodes[id].asc) continue;
  const p = b.pathTo(id);
  if (p && (!best || p.length < best[1].length)) best = [id, p];
}
assert.ok(best, 'some notable reachable');
b.allocate(best[0]);
assert.equal(b.points().main, best[1].length);
console.log('nearest notable:', tree.nodes[best[0]].n, 'cost', best[1].length);

// refund the first node of the path: everything after it goes too
const rm = b.removalSet(best[1][0]);
assert.equal(rm.length, best[1].length);
b.deallocate(best[1][0]);
assert.equal(b.points().main, 0);

// ascendancy: allocate a notable in Titan
const ascNotable = Object.keys(tree.nodes).find((id) => tree.nodes[id].asc === 'Warrior1' && tree.nodes[id].t === 'n');
assert.ok(b.allocate(ascNotable));
assert.ok(b.points().asc >= 1);
// other ascendancy nodes are not pathable
const other = Object.keys(tree.nodes).find((id) => tree.nodes[id].asc === 'Warrior2' && tree.nodes[id].t === 'n');
assert.equal(b.pathTo(other), null);

// serialise round trip
const s = JSON.parse(JSON.stringify(b.serialize()));
const b2 = new Build(tree);
b2.load(s);
assert.deepEqual([...b2.alloc].sort(), [...b.alloc].sort());

// overrides: Witch sees "Spell and Minion Damage" on node 4739
b.setClass(tree.classes.findIndex((c) => c.name === 'Witch'));
assert.equal(b.effective('4739').name, 'Spell and Minion Damage');

// Oracle path nodes locked unless Druid/Oracle with The Unseen Path
const oracleNode = Object.keys(tree.nodes).find((id) => tree.nodes[id].uc?.ascendancy === 'Druid1');
assert.equal(b.pathable(oracleNode), false);
console.log('build tests passed');

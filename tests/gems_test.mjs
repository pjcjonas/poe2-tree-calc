// Skill / support gem rules and gem stat translation. Run: node tests/gems_test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GemDB, checkGroups, groupToCalc, emptyGroup, typeExprMatch, gemAttrReq } from '../web/js/gems.js';
import { calculate } from '../web/js/calc.js';

const data = JSON.parse(readFileSync(new URL('../web/data/gems.json', import.meta.url), 'utf8'));
const db = new GemDB(data, data.changes);
const id = (name) => { const v = db.byName.get(name); assert.ok(v, `no gem ${name}`); return v; };
const group = (gem, supports = [], o = {}) => ({ ...emptyGroup(), gem: id(gem), supports: supports.map(id), ...o });
const ctx = { attrs: { str: 500, dex: 500, int: 500 }, weaponLabel: 'Two Hand Mace' };
const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);

// postfix skill-type expressions
assert.equal(typeExprMatch(['Spell', 'Damage', 'AND'], new Set(['Spell', 'Damage'])), true);
assert.equal(typeExprMatch(['Spell', 'Damage', 'AND'], new Set(['Spell'])), false);
assert.equal(typeExprMatch(['Attack', 'Spell'], new Set(['Spell'])), true);          // plain list = any of
assert.equal(typeExprMatch(['Minion', 'NOT'], new Set(['Attack'])), true);

// PoB attribute requirement formula
assert.equal(gemAttrReq(0, 100), 0);
assert.equal(gemAttrReq(90, 100), 157);   // poe2db: Rolling Slam level 20 needs 157 Str

// Compatibility, duplicates, categories
let [c] = checkGroups(db, [group('Rolling Slam', ['Brutality I', 'Brutality II', 'Rapid Casting I', 'Brutality I'])], ctx);
assert.equal(c.supports[0].ok, true);
assert.match(c.supports[1].why, /Same category/);
assert.match(c.supports[2].why, /Can't support/);
assert.match(c.supports[3].why, /Already socketed/);
assert.equal(c.issues.length, 0);

// Weapon and attribute requirements
[c] = checkGroups(db, [group('Rolling Slam')], { attrs: { str: 10, dex: 0, int: 0 }, weaponLabel: 'Bow' });
assert.ok(c.issues.some((t) => /Needs One Hand Mace or Two Hand Mace/.test(t)));
assert.ok(c.issues.some((t) => /Needs 157 Str/.test(t)));

// Sockets limit which supports count
[c] = checkGroups(db, [group('Rolling Slam', ['Brutality I', 'Heft'], { sockets: 1 })], ctx);
assert.equal(c.supports.length, 1);

// Lineage supports: one copy across all skills
const lin = db.supports.find((g) => db.mainEffect(g).lin && db.mainEffect(g).req.includes('Attack')).n;
const cs = checkGroups(db, [group('Rolling Slam', [lin]), group('Rolling Slam', [lin])], ctx);
assert.equal(cs[0].supports[0].ok, true);
assert.match(cs[1].supports[0].why, /Lineage/);

// Mana cost multiplier from supports (Brutality: 120%)
[c] = checkGroups(db, [group('Rolling Slam', ['Brutality I'])], ctx);
assert.equal(c.cost, Math.round(96 * 1.2));

// Attack: Rolling Slam level 20, second slam = 291% (poe2db level table), +1 s attack time, Brutality's 25% more physical
let g = group('Rolling Slam', ['Brutality I'], { set: 2 });
[c] = checkGroups(db, [g], ctx);
let calc = groupToCalc(db, g, c);
assert.equal(calc.kind, 'attack');
assert.equal(calc.setLabels[2], 'Second Slam');
close(calc.skill.effectiveness, 100 * data.effects.RollingSlamPlayer.sets[2].x.bm[19]);
assert.equal(calc.skill.addTime, 1);
assert.ok(calc.mods.some((m) => m.stat === 'more' && m.types?.[0] === 'physical' && m.value === 25));
assert.ok(calc.mods.some((m) => m.stat === 'dealNo' && m.types[0] === 'fire'));
assert.ok(calc.skill.tags.has('slam') && calc.skill.tags.has('melee') && calc.skill.tags.has('attack'));

// ... through the calculator: weapon 100-100, 1 APS -> 291% of 100 x 1.25 more
const weapon = { mode: 'base', base: { min: 100, max: 100, crit: 0, aps: 1 }, quality: 0 };
const ectx = { conds: new Set(), tags: calc.skill.tags, weaponTags: ['mace'], hands: 2, melee: true };
let r = calculate(calc.mods, weapon, calc.skill, { res: {}, hitChance: 100 }, ectx);
close(r.avgHit, 100 * data.effects.RollingSlamPlayer.sets[2].x.bm[19] * 1.25);
close(r.aps, 1 / (1 + 1));

// Spell: Fireball level 20 = 224-336 fire, 7% crit (PoB data), 1.2 s cast
g = group('Fireball', [], { level: 20 });
[c] = checkGroups(db, [g], ctx);
calc = groupToCalc(db, g, c);
assert.equal(calc.kind, 'spell');
assert.deepEqual(calc.skill.base.fire, [224, 336]);
assert.equal(calc.skill.castTime, 1.2);
r = calculate(calc.mods, weapon, calc.skill, { res: {}, hitChance: 100 }, { conds: new Set(), tags: calc.skill.tags, weaponTags: [] });
close(r.avgHit, 280);
close(r.aps, 1 / 1.2);
assert.equal(r.critChance, calc.skill.baseCrit);

// 1.0 change notes are attached by gem name
assert.ok(db.changesFor(db.gem(id('Brutality I')))?.[0].includes('Extra Physical'));

console.log('gems tests passed');

// Hand-checked calculator cases. Run: node tests/calc_test.mjs
import assert from 'node:assert/strict';
import { calculate, weaponLocal } from '../web/js/calc.js';
import { parseStats } from '../web/js/parse.js';

const close = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const ctx = (o = {}) => ({ conds: new Set(), tags: new Set(['attack', 'melee']), weaponTags: ['mace'], hands: 2, melee: true, ...o });
const enemy = { res: {}, physReduction: 0, hitChance: 100 };

// Giant Maul 96-144, 5% crit, 1.1 APS; Adds 37-55 to 63-94 (use 37/63), 170% inc phys, 20% quality, 26% AS
const maul = {
  mode: 'base', base: { min: 96, max: 144, crit: 5, aps: 1.1 }, quality: 20,
  addPhys: [37, 63], incPhys: 170, incAS: 26, critFlat: 0,
};
const wl = weaponLocal(maul);
assert.deepEqual(wl.physical, [386, 600]); // (96+37)*2.9=385.7, (144+63)*2.9=600.3
assert.equal(wl.aps, 1.39);

// No tree: avg hit 493, crit 5% x +100% bonus -> x1.05
let r = calculate([], maul, { effectiveness: 100 }, enemy, ctx());
close(r.avgHit, 493);
close(r.critMult, 1.05);
close(r.dps, 493 * 1.05 * 1.39);

// Tree: 30% inc phys + 20% inc melee + 10% inc dmg with 2H melee = 60% inc; 15% more; 10% inc AS
const tree = parseStats([
  '30% increased [Physical] Damage', '20% increased [Melee] Damage', '10% increased Damage with Two Handed Melee Weapons',
  '10% increased [Attack] Speed', '25% increased [CriticalDamageBonus|Critical Damage Bonus]',
  '50% increased Damage with Bows', // must not apply to a mace
  '40% increased Damage while Surrounded', // condition off
]);
r = calculate(tree, maul, { effectiveness: 100, more: [15] }, enemy, ctx());
close(r.avgHit, 493 * 1.6 * 1.15);
close(r.aps, 1.39 * 1.1);
close(r.critBonus, 125);
// turn the condition on
r = calculate(tree, maul, { effectiveness: 100, more: [15] }, enemy, ctx({ conds: new Set(['while surrounded']) }));
close(r.avgHit, 493 * 2.0 * 1.15);

// Conversion + gain: 50% phys -> lightning (skill), gain 20% of physical as extra fire
r = calculate(parseStats(['Gain 20% of [Physical] Damage as Extra [Fire] Damage', '100% increased [Lightning] Damage']),
  maul, { effectiveness: 100, conv: { physical: { lightning: 50 } } }, enemy, ctx());
close(r.perType.physical.hit[0], 193);
close(r.perType.lightning.hit[0], 193 * 2);
close(r.perType.fire.hit[0], 193 * 0.2);

// Resistance and penetration
r = calculate(parseStats(['Damage Penetrates 10% [Lightning] Resistance']), { ...maul, addPhys: [0, 0], incPhys: 0, quality: 0, incAS: 0, base: { min: 0, max: 0, crit: 0, aps: 1 }, addLightning: [100, 100] },
  { effectiveness: 100 }, { res: { lightning: 30 }, hitChance: 100 }, ctx());
close(r.dps, 100 * 0.8);

// Spells: base damage from the gem, cast time, the gem's crit; attack-only modifiers don't apply
const spellCtx = ctx({ tags: new Set(['spell', 'fire', 'projectile']) });
const spellMods = parseStats(['50% increased [Spell] Damage', '20% increased [Attack] Damage', '10% increased Cast Speed',
  '20% increased [Attack] Speed', '10% increased Damage with Bows', '30% increased [Fire] Damage']);
r = calculate(spellMods, maul, { kind: 'spell', base: { fire: [224, 336] }, baseCrit: 7, castTime: 1.2 }, enemy, spellCtx);
close(r.avgHit, 280 * 1.8);          // 50% spell + 30% fire
close(r.aps, (1 / 1.2) * 1.1);       // cast speed only
close(r.critChance, 7);
close(r.hitChance, 100);
// the same modifiers on an attack: attack damage + attack speed count, spell ones don't
r = calculate(spellMods, maul, { effectiveness: 100 }, enemy, ctx());
close(r.avgHit, 493 * 1.2);
close(r.aps, 1.39 * 1.2);

// Gem-style modifiers: deal no elemental, more crit bonus, +1s total attack time
r = calculate([{ stat: 'dealNo', types: ['lightning'], tags: [] }, { stat: 'critBonusMore', value: 50, tags: [] }],
  { ...maul, addLightning: [100, 100] }, { effectiveness: 100, addTime: 1 }, enemy, ctx());
close(r.perType.lightning.hit[0], 0);
close(r.critBonus, 150);
close(r.aps, 1 / (1 / 1.39 + 1));

console.log('calc tests passed');

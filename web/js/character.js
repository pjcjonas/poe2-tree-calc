// Character sheet: level, campaign rewards and "other sources" on top of the class and the tree.
// Base formulas follow Path of Building (PoE2): CalcSetup.lua / CalcPerform.lua.
import { ELEMENTS, parseStats } from './parse.js';

export const DEFAULT_CHAR = { level: 100, quests: null, other: '', resPenalty: -60 };
const ACC_PER_DEX = 6; // PoB data.misc.AccuracyPerDexBase

/** Quest rewards from gems.json, numbered so state can store which ones are taken. */
export function questList(gemData) {
  return (gemData?.quests || []).map((q, i) => ({ i, act: q.Act, area: q.Area, info: q.Info, stat: q.Stat, points: q.questPoints || 0 }));
}

/** Parsed modifiers from the quests ticked in state (all of them when state.quests is null). */
export function questMods(quests, taken) {
  const set = taken ? new Set(taken) : null;
  const out = [];
  for (const q of quests) {
    if (set && !set.has(q.i)) continue;
    if (!q.stat || q.stat === 'None') continue;
    for (const m of parseStats([q.stat])) out.push({ ...m, nodeName: `Quest: ${q.info}` });
  }
  return out;
}

const sum = (mods, stat, f = () => true) => mods.reduce((a, m) => (m.stat === stat && f(m) ? a + m.value : a), 0);

/**
 * @param treeMods  parsed modifiers of allocated nodes
 * @param extraMods quest + other-source modifiers
 * @param attrs     final attributes {str,dex,int}
 * @param spiritUsed spirit reserved by skills
 */
export function characterSheet({ level, resPenalty, treeMods, extraMods, attrs, constants, spiritUsed = 0 }) {
  const all = [...treeMods, ...extraMods];
  const c = constants || { life_per_level: 12, mana_per_level: 4, accuracy_rating_per_level: 6, base_evasion_rating: 7 };
  const lvl = Math.max(1, Math.min(100, level || 1));
  const inc = (stat) => 1 + sum(all, stat) / 100;

  const lifeBase = 16 + c.life_per_level * lvl + 2 * attrs.str + sum(all, 'life');
  const manaBase = 30 + c.mana_per_level * lvl + 2 * attrs.int + sum(all, 'mana');
  const life = Math.round(lifeBase * inc('lifeInc'));
  const mana = Math.round(manaBase * inc('manaInc'));
  const es = Math.round(sum(all, 'es') * inc('esInc'));
  const spirit = Math.round(sum(all, 'spirit') * inc('spiritInc'));
  const evasion = Math.round(((c.base_evasion_rating || 7) + sum(all, 'evasion')) * inc('evasionInc'));
  const armour = Math.round(sum(all, 'armour') * inc('armourInc'));
  const accuracy = Math.round((c.accuracy_rating_per_level || 6) * (lvl - 1) + ACC_PER_DEX * attrs.dex);

  const res = {};
  for (const t of [...ELEMENTS, 'chaos']) {
    const max = (c['base_maximum_all_resistances_%'] || 75) + sum(all, 'maxRes', (m) => m.types.includes(t));
    const raw = (t === 'chaos' ? 0 : resPenalty) + sum(all, 'res', (m) => m.types.includes(t));
    res[t] = { raw, max, value: Math.min(raw, max) };
  }
  const questPoints = sum(extraMods, 'points');
  return {
    level: lvl, life, mana, es, spirit, spiritUsed, evasion, armour, accuracy, res, attrs,
    passiveBudget: (lvl - 1) + questPoints, // nodes that grant points are added by Build.points()
    breakdown: {
      life: `(16 + ${c.life_per_level}×${lvl} + 2×${attrs.str} Str + ${sum(all, 'life')}) × ${inc('lifeInc').toFixed(2)}`,
      mana: `(30 + ${c.mana_per_level}×${lvl} + 2×${attrs.int} Int + ${sum(all, 'mana')}) × ${inc('manaInc').toFixed(2)}`,
      accuracy: `${c.accuracy_rating_per_level}×(${lvl}−1) + ${ACC_PER_DEX}×${attrs.dex} Dex`,
    },
  };
}

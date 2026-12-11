// Hit damage calculator for an attack (weapon based) or a spell (base damage from the gem).
// Order: base damage (weapon local mods, or spell base) + added -> skill effectiveness -> conversion
//        -> gain as extra -> increased (one additive bucket per final type) -> more (multiplicative)
//        -> crit -> speed -> enemy.
import { DMG_TYPES, ELEMENTS } from './parse.js';

// PoE2 conversion order: damage only converts "forward" along this list.
export const CONV_ORDER = ['physical', 'lightning', 'cold', 'fire', 'chaos'];

const avg = ([a, b]) => (a + b) / 2;

/** Weapon stats after its own (local) modifiers. */
export function weaponLocal(w) {
  if (w.mode === 'final') {
    // values copied from the in-game item, local mods already applied
    return {
      physical: [w.final.phys[0], w.final.phys[1]],
      fire: [...w.final.fire], cold: [...w.final.cold], lightning: [...w.final.lightning], chaos: [...w.final.chaos],
      crit: w.final.crit, aps: w.final.aps,
      critBonus: w.critBonus || 0, acc: (w.acc || 0) + (w.accHybrid || 0), eleAttackInc: w.eleAttackInc || 0,
    };
  }
  const b = w.base;
  const physInc = (w.incPhys || 0) + (w.incPhysHybrid || 0) + (w.quality || 0);
  const pm = 1 + physInc / 100;
  const pair = (p) => [p?.[0] || 0, p?.[1] || 0];
  const ap = pair(w.addPhys);
  return {
    physical: [Math.round((b.min + ap[0]) * pm), Math.round((b.max + ap[1]) * pm)],
    fire: pair(w.addFire), cold: pair(w.addCold), lightning: pair(w.addLightning), chaos: pair(w.addChaos),
    crit: Math.round(((b.crit || 0) + (w.critFlat || 0)) * 100) / 100,
    aps: Math.round(b.aps * (1 + (w.incAS || 0) / 100) * 100) / 100,
    critBonus: w.critBonus || 0,
    acc: (w.acc || 0) + (w.accHybrid || 0),
    eleAttackInc: w.eleAttackInc || 0,
  };
}

/** Stable key for a condition so the UI can toggle it. */
export const condKey = (mod) => mod.cond;

/** Does a parsed modifier apply to this skill? */
export function applies(mod, ctx) {
  if (mod.cond && !ctx.conds.has(condKey(mod))) return false;
  for (const t of mod.tags || []) if (!ctx.tags.has(t)) return false;
  const w = mod.weapon;
  if (w) {
    if (ctx.tags.has('spell')) return false;
    if (w.tag && !ctx.weaponTags.includes(w.tag)) return false;
    if (w.hands && w.hands !== ctx.hands) return false;
    if (w.melee === true && !ctx.melee) return false;
  }
  return true;
}

/**
 * @param mods   parsed modifiers (tree + extra), see parse.js
 * @param weapon weapon input (see weaponLocal)
 * @param skill  {kind:'attack'|'spell', effectiveness, speed, more:[%], conv:{physical:{fire:%..}},
 *                base:{type:[min,max]} (spells), baseCrit (spells), castTime (spells), addTime (s added per attack)}
 * @param enemy  {res:{fire,cold,lightning,chaos}, physReduction, hitChance}
 * @param ctx    {conds:Set, tags:Set, weaponTags:[], hands, melee}
 */
export function calculate(mods, weapon, skill, enemy, ctx) {
  const wl = weaponLocal(weapon);
  const used = [];
  const S = {
    inc: Object.fromEntries(DMG_TYPES.map((t) => [t, 0])),
    more: Object.fromEntries(DMG_TYPES.map((t) => [t, 1])),
    aspd: 0, aspdMore: 1, critInc: 0, critMore: 1, critBonusInc: 0, critBonusFlat: 0, critBonusMore: 1, critFlat: 0, dealNo: new Set(),
    accInc: 0, accFlat: 0, accMore: 1, pen: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    added: Object.fromEntries(DMG_TYPES.map((t) => [t, [0, 0]])),
    gains: [], convs: [], noCrit: false, onlyFire: false, cantEvade: false, accFromAttr: [],
  };
  for (const m of mods) {
    if (!applies(m, ctx)) continue;
    let counted = true;
    switch (m.stat) {
      case 'inc': for (const t of m.types || DMG_TYPES) S.inc[t] += m.value; break;
      case 'more': for (const t of m.types || DMG_TYPES) S.more[t] *= 1 + m.value / 100; break;
      case 'aspd': S.aspd += m.value; break;
      case 'aspdMore': S.aspdMore *= 1 + m.value / 100; break;
      case 'critInc': S.critInc += m.value; break;
      case 'critMore': S.critMore *= 1 + m.value / 100; break;
      case 'critBonusInc': S.critBonusInc += m.value; break;
      case 'critBonusFlat': S.critBonusFlat += m.value; break;
      case 'critBonusMore': S.critBonusMore *= 1 + m.value / 100; break;
      case 'dealNo': for (const t of m.types) S.dealNo.add(t); break;
      case 'critFlat': S.critFlat += m.value; break;
      case 'accInc': S.accInc += m.value; break;
      case 'accFlat': S.accFlat += m.value; break;
      case 'accMore': S.accMore *= 1 + m.value / 100; break;
      case 'accFromAttr': S.accFromAttr.push(m.attr); break;
      case 'pen': for (const t of m.types) S.pen[t] += m.value; break;
      case 'added': S.added[m.type][0] += m.min || 0; S.added[m.type][1] += m.max || 0; break;
      case 'gain': S.gains.push(m); break;
      case 'conv': S.convs.push(m); break;
      case 'noCrit': S.noCrit = true; break;
      case 'onlyFire': S.onlyFire = true; break;
      case 'cantEvade': S.cantEvade = true; break;
      default: counted = false;
    }
    if (counted) used.push(m);
  }
  const spell = skill.kind === 'spell';
  // the weapon's "% increased Elemental Damage with Attacks" is a global attack modifier
  if (!spell) for (const t of ELEMENTS) S.inc[t] += wl.eleAttackInc;

  const eff = (skill.effectiveness ?? 100) / 100;

  // 1) base damage per type: weapon (attacks) or the gem's base damage (spells), plus added damage,
  //    scaled by the skill's damage effectiveness
  const src = spell ? (skill.base || {}) : wl;
  const base = {};
  for (const t of DMG_TYPES) {
    const b = src[t] || [0, 0];
    base[t] = [(b[0] + S.added[t][0]) * eff, (b[1] + S.added[t][1]) * eff];
  }

  // 2) conversion, in order; each source converts at most 100%
  const conv = {};
  for (const src of CONV_ORDER) {
    const targets = {};
    const later = CONV_ORDER.slice(CONV_ORDER.indexOf(src) + 1);
    for (const [to, pct] of Object.entries(skill.conv?.[src] || {})) if (later.includes(to) && pct) targets[to] = (targets[to] || 0) + pct;
    for (const m of S.convs) {
      const fromOk = m.from === 'all' || m.from === src || (m.from === 'elemental' && ELEMENTS.includes(src));
      if (fromOk && later.includes(m.to)) targets[m.to] = (targets[m.to] || 0) + m.value;
    }
    const total = Object.values(targets).reduce((a, b) => a + b, 0);
    const scale = total > 100 ? 100 / total : 1;
    conv[src] = Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, (v * scale) / 100]));
  }
  const after = Object.fromEntries(DMG_TYPES.map((t) => [t, [0, 0]]));
  const pool = Object.fromEntries(DMG_TYPES.map((t) => [t, [...base[t]]]));
  for (const src of CONV_ORDER) {
    const keepFrac = 1 - Object.values(conv[src]).reduce((a, b) => a + b, 0);
    for (const i of [0, 1]) {
      after[src][i] += pool[src][i] * keepFrac;
      for (const [to, f] of Object.entries(conv[src])) pool[to][i] += pool[src][i] * f;
    }
  }

  // 3) gain as extra: based on post-conversion damage, the extra damage is of the new type
  const extra = Object.fromEntries(DMG_TYPES.map((t) => [t, [0, 0]]));
  const fromAmount = (from, i) => {
    if (from === 'all') return DMG_TYPES.reduce((a, t) => a + after[t][i], 0);
    if (from === 'elemental') return ELEMENTS.reduce((a, t) => a + after[t][i], 0);
    return after[from]?.[i] || 0;
  };
  for (const g of S.gains) for (const i of [0, 1]) extra[g.to][i] += (fromAmount(g.from, i) * g.value) / 100;
  for (const g of skill.gains || []) for (const i of [0, 1]) extra[g.to][i] += (fromAmount(g.from, i) * g.value) / 100;

  // 4) increased / more per final type, then enemy mitigation
  const skillMore = (skill.more || []).reduce((a, p) => a * (1 + p / 100), 1);
  const perType = {};
  let hitMin = 0, hitMax = 0, hitMitigated = 0;
  for (const t of DMG_TYPES) {
    const raw = [after[t][0] + extra[t][0], after[t][1] + extra[t][1]];
    const incMult = Math.max(0, 1 + S.inc[t] / 100);
    const mult = incMult * S.more[t] * skillMore;
    let dmg = [raw[0] * mult, raw[1] * mult];
    if ((S.onlyFire && t !== 'fire') || S.dealNo.has(t)) dmg = [0, 0];
    let mit;
    if (t === 'physical') mit = 1 - (enemy.physReduction || 0) / 100;
    else {
      const res = (enemy.res?.[t] || 0) - (S.pen[t] || 0);
      mit = 1 - res / 100;
    }
    perType[t] = { base: base[t], afterConv: after[t], extra: extra[t], inc: S.inc[t], more: S.more[t] * skillMore, hit: dmg, mit, avgAfter: avg(dmg) * mit };
    hitMin += dmg[0]; hitMax += dmg[1]; hitMitigated += avg(dmg) * mit;
  }

  // 5) crit
  const baseCrit = spell ? (skill.baseCrit || 0) : wl.crit;
  let critChance = (baseCrit + S.critFlat) * (1 + S.critInc / 100) * S.critMore;
  critChance = S.noCrit ? 0 : Math.min(100, Math.max(0, critChance));
  const critBonus = (100 + S.critBonusFlat + (spell ? 0 : wl.critBonus)) * (1 + S.critBonusInc / 100) * S.critBonusMore;
  const critMult = 1 + (critChance / 100) * (critBonus / 100);

  // 6) speed and accuracy
  const baseRate = spell ? 1 / (skill.castTime || 1) : wl.aps;
  let aps = baseRate * (1 + S.aspd / 100) * S.aspdMore * ((skill.speed ?? 100) / 100);
  if (skill.addTime && aps > 0) aps = 1 / (1 / aps + skill.addTime);
  const attrs = ctx.attrs || { str: 0, dex: 0, int: 0 };
  const accFromAttr = S.accFromAttr.reduce((a, k) => a + (attrs[k] || 0), 0);
  const accuracy = ((ctx.baseAccuracy || 0) + wl.acc + S.accFlat + accFromAttr) * (1 + S.accInc / 100) * S.accMore;
  const hitChance = S.cantEvade || spell ? 100 : Math.min(100, enemy.hitChance ?? 100);

  const avgHit = (hitMin + hitMax) / 2;
  const dps = hitMitigated * critMult * (hitChance / 100) * aps;
  return {
    weapon: wl, spell, baseCrit, perType, hitMin, hitMax, avgHit, hitMitigated,
    critChance, critBonus, critMult, aps, accuracy, hitChance, dps,
    sums: S, used,
  };
}

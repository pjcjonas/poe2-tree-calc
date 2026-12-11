// Skill / support gem data (from Path of Building, see scripts/build_gems.py), socketing rules,
// and the translation of gem stats into modifiers for calc.js.
import { DMG_TYPES, ELEMENTS } from './parse.js';

export const MAX_GROUPS = 9;      // PoB: SkillSlots 9
export const MAX_SUPPORTS = 5;    // support sockets on a skill gem
const CAP = (s) => s[0].toUpperCase() + s.slice(1);
const TYPE_RE = '(Physical|Fire|Cold|Lightning|Chaos)';
const human = (v) => String(v).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

export class GemDB {
  constructor(data, changes = {}) {
    this.d = data;
    this.gems = data.gems;
    this.effects = data.effects;
    this.statMap = data.statMap;
    this.changes = changes;
    this.byName = new Map();
    for (const [id, g] of Object.entries(this.gems)) {
      g.id = id;
      if (!this.byName.has(g.n)) this.byName.set(g.n, id);
    }
    const sorted = Object.values(this.gems).filter((g) => !this.effects[g.eff[0]]?.hidden && !g.n.includes('{'))
      .sort((a, b) => a.n.localeCompare(b.n));
    this.actives = sorted.filter((g) => g.kind !== 'support');
    this.supports = sorted.filter((g) => g.kind === 'support');
  }

  gem(id) { return this.gems[id] || null; }
  effect(id) { return this.effects[id] || null; }
  mainEffect(gem) { return gem ? this.effects[gem.eff[0]] : null; }
  changesFor(gem) { return gem ? this.changes[gem.n] || null : null; }
}

// ---------------------------------------------------------------- support compatibility (port of PoB CalcTools)
/** PoB skill-type lists are postfix expressions: names, plus AND / OR / NOT operators. */
export function typeExprMatch(list, types, minionTypes) {
  const st = [];
  for (const t of list) {
    if (t === 'OR') { const b = st.pop(); st[st.length - 1] = st[st.length - 1] || b; }
    else if (t === 'AND') { const b = st.pop(); st[st.length - 1] = st[st.length - 1] && b; }
    else if (t === 'NOT') st[st.length - 1] = !st[st.length - 1];
    else st.push(types.has(t) || (minionTypes ? minionTypes.has(t) : false));
  }
  return st.some(Boolean);
}

export function canSupport(sup, active, types, minionTypes) {
  if (!sup?.sup || !active || active.nosup) return false;
  if (sup.excl?.length && typeExprMatch(sup.excl, types)) return false;
  return !sup.req?.length || typeExprMatch(sup.req, types, sup.ignMin ? null : minionTypes);
}

/** Active skill types plus the types that compatible supports add (e.g. a totem support adds "SummonsTotem"). */
export function effectiveTypes(db, active, supportEffs) {
  const types = new Set(active?.types || []);
  const minion = new Set(active?.mtypes || []);
  for (let pass = 0; pass < 2; pass++) {
    for (const s of supportEffs) if (s && canSupport(s, active, types, minion)) for (const t of s.add || []) types.add(t);
  }
  return { types, minion };
}

// PoB: calcLib.getGemStatRequirement
export function gemAttrReq(levelReq, multi) {
  if (!multi) return 0;
  const req = Math.round((5 + (levelReq - 3) * 1.7) * (multi / 100) ** 0.9) + 4;
  return req < 8 ? 0 : req;
}

// ---------------------------------------------------------------- groups
/** A socket group as stored in app state. */
export function emptyGroup() {
  return { gem: '', level: 20, quality: 0, set: null, sockets: MAX_SUPPORTS, supports: [], enabled: true };
}

/** The skill part PoB shows DPS for: its dps_display_statset_index, else the first part that deals damage. */
export function defaultSet(active) {
  const sets = active?.sets || [];
  for (const st of sets) {
    const di = (st.cs || []).find(([k]) => k === 'dps_display_statset_index');
    if (di && sets[di[1]]) return di[1];
  }
  const k = sets.findIndex((st) => !(st.st || []).includes('base_deal_no_damage'));
  return k < 0 ? 0 : k;
}

/**
 * Check every group against PoE2's socketing rules.
 * Returns one entry per group: { active, gem, types, supports:[{gem, eff, ok, why}], issues:[...], req:[s,d,i], cost, spirit }.
 */
export function checkGroups(db, groups, ctx) {
  const lineageUse = new Map();
  const out = groups.map((g) => {
    const gem = db.gem(g.gem);
    const active = gem && gem.kind !== 'support' ? db.mainEffect(gem) : null;
    const res = { gem, active, supports: [], issues: [], req: [0, 0, 0], cost: 0, spirit: 0, types: new Set() };
    if (!active) return res;
    const level = clampLevel(active, g.level);
    const lv = active.lv[level - 1] || active.lv[active.lv.length - 1] || {};
    const supGems = g.supports.slice(0, g.sockets).map((id) => db.gem(id)).filter(Boolean);
    const supEffs = supGems.map((sg) => db.mainEffect(sg));
    const { types, minion } = effectiveTypes(db, active, supEffs);
    res.types = types;
    res.req = gem.req.map((m) => gemAttrReq(lv.r || 0, m));
    let costMult = 1, resMult = 1;
    const seen = new Set(), fams = new Map();
    supGems.forEach((sg, i) => {
      const eff = supEffs[i];
      const s = { gem: sg, eff, ok: true, why: '' };
      if (!canSupport(eff, active, types, minion)) { s.ok = false; s.why = `Can't support ${gem.n}`; }
      else if (seen.has(sg.id)) { s.ok = false; s.why = 'Already socketed in this skill'; }
      else {
        const clash = (eff.fam || []).find((f) => fams.has(f));
        if (clash) { s.ok = false; s.why = `Same category as ${fams.get(clash)} (one per skill)`; }
      }
      seen.add(sg.id);
      if (s.ok) {
        for (const f of eff.fam || []) fams.set(f, sg.n);
        if (eff.lin) {
          lineageUse.set(sg.id, (lineageUse.get(sg.id) || 0) + 1);
          if (lineageUse.get(sg.id) > 1) { s.ok = false; s.why = 'Lineage support: only one copy across all skills'; }
        }
        const slv = eff.lv[0] || {};
        if (slv.mm) costMult *= 1 + slv.mm / 100;
        if (slv.rm) resMult *= slv.rm / 100;
      }
      res.supports.push(s);
    });
    res.cost = Math.round((lv.c?.Mana || 0) * costMult);
    res.costMult = costMult;
    res.spirit = Math.round((lv.spirit || 0) * resMult);
    if (active.wt && ctx.weaponLabel && !active.wt.some((w) => sameWeapon(w, ctx.weaponLabel))) {
      res.issues.push(`Needs ${active.wt.join(' or ')} (you have ${ctx.weaponLabel})`);
    }
    const attrs = ctx.attrs || {};
    ['str', 'dex', 'int'].forEach((a, i) => {
      if (res.req[i] > (attrs[a] || 0)) res.issues.push(`Needs ${res.req[i]} ${CAP(a)} (you have ${attrs[a] || 0})`);
    });
    return res;
  });
  if (groups.filter((g) => g.gem).length > MAX_GROUPS) out.forEach((r) => r.active && r.issues.push(`At most ${MAX_GROUPS} skills`));
  return out;
}

// PoB calls quarterstaves "Staff"
const normWeapon = (a) => a.toLowerCase().replace(/s$/, '').replace(/^quarterstaff$/, 'staff');
const sameWeapon = (a, b) => normWeapon(a) === normWeapon(b);
export function clampLevel(eff, level) { return Math.max(1, Math.min(eff.lv.length || 1, level || 1)); }

// ---------------------------------------------------------------- stats -> modifiers
function statsOfSet(set, level, extra = []) {
  const out = (set.cs || []).map(([stat, v]) => [stat, v]);
  const row = set.lv[level - 1] || set.lv[set.lv.length - 1] || [];
  (set.st || []).forEach((stat, i) => out.push([stat, row[i] ?? 1]));
  return out.concat(extra);
}

function applyMapValue(entry, v) {
  let x = v;
  if (entry.mult != null) x *= entry.mult;
  if (entry.div != null) x /= entry.div;
  if (entry.base != null) x += entry.base;
  if (entry.value != null) x = entry.value;
  return x;
}

const FLAG_TAGS = { Attack: 'attack', Spell: 'spell', Cast: 'spell', Melee: 'melee', Projectile: 'projectile', Area: 'area' };
const NON_HIT_FLAGS = new Set(['Dot', 'Ailment', 'Bleed', 'Poison', 'Ignite', 'DamageOverTime', 'Thorns', 'Warcry']);

/**
 * One PoB mod -> calc.js modifier, or { skip: reason }.
 * types: effective skill types (for SkillType tags).
 */
function convertMod(pm, value, types) {
  const v = pm.v == null ? value : pm.v;
  if (typeof v === 'object') return { skip: 'computed value' };
  const tags = [];
  for (const f of pm.f || []) { if (NON_HIT_FLAGS.has(f)) return { skip: 'damage over time / ailment' }; if (FLAG_TAGS[f]) tags.push(FLAG_TAGS[f]); }
  for (const k of pm.k || []) { if (NON_HIT_FLAGS.has(k)) return { skip: 'damage over time / ailment' }; if (FLAG_TAGS[k]) tags.push(FLAG_TAGS[k]); }
  let cond = null;
  for (const t of pm.tags || []) {
    if (t.type === 'Condition') cond = (t.neg ? 'not ' : '') + human(t.var || (t.varList || []).join(' or '));
    else if (t.type === 'ActorCondition') cond = `${t.actor || 'enemy'} ${t.neg ? 'not ' : ''}${human(t.var || (t.varList || []).join(' or '))}`;
    else if (t.type === 'SkillType') { if (types.has(t.skillType) === !!t.neg) return { skip: 'skill type' }; }
    else if (t.type === 'GlobalEffect') { /* buff granted by the skill: assumed active */ }
    else return { skip: `scales with ${human(t.var || t.stat || t.type)}` };
  }
  const base = { tags, ...(cond ? { cond } : {}) };
  const n = pm.m, t = pm.t;
  let m;
  if (!n) return { skip: 'skill property' };
  if (n === 'Damage' && (t === 'INC' || t === 'MORE')) return { ...base, stat: t === 'INC' ? 'inc' : 'more', value: v, types: null };
  if ((m = n.match(new RegExp(`^${TYPE_RE}Damage$`))) && (t === 'INC' || t === 'MORE')) return { ...base, stat: t === 'INC' ? 'inc' : 'more', value: v, types: [m[1].toLowerCase()] };
  if (n === 'ElementalDamage' && (t === 'INC' || t === 'MORE')) return { ...base, stat: t === 'INC' ? 'inc' : 'more', value: v, types: ELEMENTS };
  if (n === 'Speed' && (t === 'INC' || t === 'MORE')) return { ...base, stat: t === 'INC' ? 'aspd' : 'aspdMore', value: v };
  if (n === 'CritChance') return { ...base, stat: t === 'BASE' ? 'critFlat' : t === 'MORE' ? 'critMore' : 'critInc', value: v };
  if (n === 'CritMultiplier') return { ...base, stat: t === 'BASE' ? 'critBonusFlat' : t === 'MORE' ? 'critBonusMore' : 'critBonusInc', value: v };
  if ((m = n.match(new RegExp(`^${TYPE_RE}(Min|Max)$`))) && t === 'BASE') {
    const ty = m[1].toLowerCase();
    return { ...base, stat: 'added', type: ty, min: m[2] === 'Min' ? v : 0, max: m[2] === 'Max' ? v : 0 };
  }
  if ((m = n.match(new RegExp(`^(?:Skill)?DamageGainAs${TYPE_RE}$`))) && t === 'BASE') return { ...base, stat: 'gain', from: 'all', to: m[1].toLowerCase(), value: v };
  if ((m = n.match(new RegExp(`^(?:Skill)?(Physical|Fire|Cold|Lightning|Chaos|Elemental)DamageGainAs${TYPE_RE}$`))) && t === 'BASE') return { ...base, stat: 'gain', from: m[1].toLowerCase(), to: m[2].toLowerCase(), value: v };
  if ((m = n.match(new RegExp(`^(?:Skill)?(Physical|Fire|Cold|Lightning|Elemental)DamageConvertTo${TYPE_RE}$`))) && t === 'BASE') return { ...base, stat: 'conv', from: m[1].toLowerCase(), to: m[2].toLowerCase(), value: v };
  if ((m = n.match(/^(Fire|Cold|Lightning|Chaos|Elemental)Penetration$/)) && t === 'BASE') return { ...base, stat: 'pen', types: m[1] === 'Elemental' ? ELEMENTS : [m[1].toLowerCase()], value: v };
  if (n === 'Accuracy') return { ...base, stat: t === 'BASE' ? 'accFlat' : t === 'MORE' ? 'accMore' : 'accInc', value: v };
  if ((m = n.match(new RegExp(`^DealNo${TYPE_RE}$`))) && t === 'FLAG') return { ...base, stat: 'dealNo', types: [m[1].toLowerCase()] };
  if (n === 'TotalAttackTime' && t === 'BASE') return { ...base, stat: 'addTime', value: v };
  return { skip: `${human(n)} (${t.toLowerCase()})` };
}

/** Readable one-liner for a converted modifier (support picker, mod list). */
export function describeMod(m) {
  const ty = m.types ? (m.types.length === 3 ? 'Elemental' : CAP(m.types[0])) + ' ' : '';
  const sgn = (x) => (x >= 0 ? '+' : '') + Math.round(x * 100) / 100;
  const when = (m.tags?.length ? ` (${m.tags.join(', ')})` : '') + (m.cond ? ` if ${m.cond}` : '');
  switch (m.stat) {
    case 'inc': return `${sgn(m.value)}% increased ${ty}Damage${when}`;
    case 'more': return `${Math.abs(m.value)}% ${m.value < 0 ? 'less' : 'more'} ${ty}Damage${when}`;
    case 'aspd': return `${sgn(m.value)}% increased Speed${when}`;
    case 'aspdMore': return `${Math.abs(m.value)}% ${m.value < 0 ? 'less' : 'more'} Speed${when}`;
    case 'critInc': return `${sgn(m.value)}% increased Critical Hit Chance${when}`;
    case 'critMore': return `${Math.abs(m.value)}% ${m.value < 0 ? 'less' : 'more'} Critical Hit Chance${when}`;
    case 'critFlat': return `${sgn(m.value)}% to Critical Hit Chance${when}`;
    case 'critBonusFlat': return `${sgn(m.value)}% to Critical Damage Bonus${when}`;
    case 'critBonusInc': return `${sgn(m.value)}% increased Critical Damage Bonus${when}`;
    case 'added': return `Adds ${m.min || '…'} to ${m.max || '…'} ${CAP(m.type)} Damage${when}`;
    case 'gain': return `Gain ${m.value}% of ${m.from === 'all' ? '' : CAP(m.from) + ' '}Damage as Extra ${CAP(m.to)}${when}`;
    case 'conv': return `${m.value}% of ${CAP(m.from)} converted to ${CAP(m.to)}${when}`;
    case 'pen': return `Penetrates ${m.value}% ${ty}Resistance${when}`;
    case 'accInc': return `${sgn(m.value)}% increased Accuracy${when}`;
    case 'accFlat': return `${sgn(m.value)} to Accuracy${when}`;
    case 'accMore': return `${Math.abs(m.value)}% ${m.value < 0 ? 'less' : 'more'} Accuracy${when}`;
    case 'dealNo': return `Deal no ${CAP(m.types[0])} Damage`;
    case 'addTime': return `+${m.value}s to total attack time`;
    default: return m.stat;
  }
}

// Stats that only describe behaviour and have nothing to calculate.
const BORING = /^(is_|base_is_|console_|display_|skill_show|base_skill_show|dps_display|precise_cursor|should_use|can_perform|maintain_projectile|projectile_uses|melee_conditional_step|attack_maximum_action_distance|movement_speed|active_skill_base_area_of_effect_radius|active_skill_base_secondary_area|base_skill_effect_duration|skill_can|cast_on|quality_display|active_skill_area_of_effect_description|totemified|base_deal_no_damage|global_always_hit|active_skill_consumes|skill_cannot|never_|cannot_)/;

/**
 * Everything the calculator needs for one socket group.
 * Returns { kind:'attack'|'spell'|'other', skill:{...calc skill input}, mods:[...], unmapped:[...], setLabels:[...] }.
 */
export function groupToCalc(db, group, check) {
  const gem = check?.gem, active = check?.active;
  if (!active) return null;
  const level = clampLevel(active, group.level);
  const sets = active.sets || [];
  const setIdx = Math.min(group.set ?? defaultSet(active), Math.max(0, sets.length - 1));
  const set = sets[setIdx];
  const types = check.types;
  const lv = active.lv[level - 1] || {};
  const kind = types.has('Attack') ? 'attack' : types.has('Spell') ? 'spell' : 'other';
  const tags = new Set([...(gem.tags || []), ...[...types].map((t) => t.toLowerCase()), ...(set?.flags || [])]);
  tags.delete('grants_active_skill');
  tags.add(kind);

  const skill = { kind, effectiveness: 100, speed: 100, more: [], conv: {}, base: null, baseCrit: 0, castTime: active.ct || 1, addTime: 0, tags };
  const mods = [], unmapped = [];
  const baseDmg = Object.fromEntries(DMG_TYPES.map((t) => [t, [0, 0]]));
  let hasBase = false;

  const take = (stats, ownMap, src) => {
    for (const [stat, value] of stats) {
      const entry = ownMap?.[stat] || db.statMap[stat];
      if (!entry) { if (!BORING.test(stat)) unmapped.push({ stat, value, src, why: 'no mapping' }); continue; }
      const v = applyMapValue(entry, value);
      for (const pm of entry.mods) {
        if (pm.skill) {
          const mm = pm.skill.match(new RegExp(`^${TYPE_RE}(Min|Max)$`));
          if (mm) { baseDmg[mm[1].toLowerCase()][mm[2] === 'Min' ? 0 : 1] += v; hasBase = true; }
          continue;
        }
        const c = convertMod(pm, v, types);
        if (c.skip) { if (!/skill property|skill type/.test(c.skip)) unmapped.push({ stat, value, src, why: c.skip }); continue; }
        c.raw = `${src}: ${describeMod(c)}`;
        c.nodeName = src;
        c.fromGem = true;
        if (c.stat === 'addTime') { skill.addTime += c.value; continue; }
        mods.push(c);
      }
    }
  };

  if (set) {
    const qs = (active.qs || []).map(([stat, per]) => [stat, Math.trunc(per * (group.quality || 0))]).filter(([, v]) => v);
    take(statsOfSet(set, level, qs), set.map, gem.n);
    const bm = set.x?.bm?.[level - 1] ?? lv.bm;
    if (bm != null) skill.effectiveness = bm * 100;
    const asm = set.x?.asm?.[level - 1] ?? lv.asm;
    if (asm) mods.push({ stat: 'aspdMore', value: asm, tags: [], raw: `${gem.n}: ${asm}% ${asm < 0 ? 'less' : 'more'} attack speed`, nodeName: gem.n, fromGem: true });
    skill.baseCrit = set.x?.crit?.[level - 1] ?? lv.crit ?? 0;
  }
  for (const s of check.supports) {
    if (!s.ok) continue;
    const sset = s.eff.sets?.[0];
    if (sset) take(statsOfSet(sset, 1), sset.map, s.gem.n);
  }
  if (hasBase) skill.base = baseDmg;
  return { kind, skill, mods, unmapped, setLabels: sets.map((s) => s.label), level, setIdx };
}

/** Mod summary for a support gem on its own (picker preview). */
export function supportSummary(db, supGem) {
  const eff = db.mainEffect(supGem);
  const set = eff?.sets?.[0];
  if (!set) return [];
  const out = [];
  for (const [stat, value] of statsOfSet(set, 1)) {
    const entry = set.map?.[stat] || db.statMap[stat];
    if (!entry) continue;
    const v = applyMapValue(entry, value);
    for (const pm of entry.mods) {
      if (pm.skill) continue;
      const c = convertMod(pm, v, new Set(['Attack', 'Spell']));
      if (!c.skip) out.push(describeMod(c));
    }
  }
  return out;
}

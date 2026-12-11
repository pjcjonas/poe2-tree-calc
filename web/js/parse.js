// Turns passive-tree / item stat text into structured modifiers for the damage calculator and the
// character sheet. Attack-only and spell-only modifiers carry an 'attack' / 'spell' tag.
// Works in the browser and in Node (tests/parse_coverage.mjs).

export const DMG_TYPES = ['physical', 'fire', 'cold', 'lightning', 'chaos'];
export const ELEMENTS = ['fire', 'cold', 'lightning'];

// "[Key|Shown text]" -> "Shown text", "[Key]" -> "Key"
export function cleanStat(s) {
  return s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

// Weapon words that appear in "with <weapons>" filters -> weapon tag (see weapons.json class tags)
const WEAPON_WORDS = {
  bow: 'bow', bows: 'bow', crossbow: 'crossbow', crossbows: 'crossbow',
  quarterstaff: 'quarterstaff', quarterstaves: 'quarterstaff', spear: 'spear', spears: 'spear',
  mace: 'mace', maces: 'mace', sword: 'sword', swords: 'sword', axe: 'axe', axes: 'axe',
  dagger: 'dagger', daggers: 'dagger', claw: 'claw', claws: 'claw', flail: 'flail', flails: 'flail',
  talisman: 'talisman', talismans: 'talisman',
};

// Subjects that are never the player's own attack: lines about them are ignored.
const NOT_PLAYER = /^(minions?|companions?|allies|your (?:undead )?minions|totems have|enemies)/i;
// Damage qualifiers that mean "not your hit" -> ignore
const NON_ATTACK_QUAL = new Set(['minion', 'thorns', 'damage over time', 'bleeding', 'poison', 'ignite', 'parried']);
// Stats used by the character sheet, not by the damage calculation
export const CHAR_STATS = new Set(['life', 'lifeInc', 'mana', 'manaInc', 'es', 'esInc', 'spirit', 'spiritInc', 'res', 'maxRes',
  'armour', 'armourInc', 'evasion', 'evasionInc', 'points']);

// Text that starts a condition (only true some of the time).
const COND_RE = /\s(while|if|when|against|for each|per|during|after|on (?:full|low)|in the past|for \d|for # seconds|near|within|that|whilst|up to|until)\b/i;

const num = (s) => parseFloat(s);
// Words that mean the line is about something other than damage dealt (e.g. "Stun Buildup with Melee Damage")
const QUAL_STOP = new Set(['with', 'buildup', 'stun', 'of', 'to', 'for', 'by', 'from', 'and', 'magnitude', 'freeze', 'chill', 'taken', 'reflected']);

/** Parse one stat line. Returns an array of mods (some lines yield several or none). */
export function parseLine(rawLine) {
  const line = rawLine.trim().replace(/\s+/g, ' ');
  if (!line) return [];
  const L = line.toLowerCase();
  const mk = (o) => ({ raw: line, tags: [], ...o });

  if (NOT_PLAYER.test(L) && !/^spells? gain/.test(L) || /^(minions|companions)/.test(L)) {
    return [mk({ stat: 'ignored', why: 'not your attack' })];
  }

  let m;
  // ----- keystone-style switches -----
  if (L === 'never deal critical hits') return [mk({ stat: 'noCrit' })];
  if (L === 'deal no non-fire damage') return [mk({ stat: 'onlyFire' })];
  if (L === 'accuracy rating is doubled') return [mk({ stat: 'accMore', value: 100 })];
  if (/^your hits can't be evaded/.test(L)) return [mk({ stat: 'cantEvade' })];

  // ----- attributes -----
  if ((m = L.match(/^\+(\d+) to (strength|dexterity|intelligence)$/))) {
    return [mk({ stat: 'attr', attr: m[2].slice(0, 3), value: num(m[1]) })];
  }
  if ((m = L.match(/^\+(\d+) to all attributes$/))) return [mk({ stat: 'attr', attr: 'all', value: num(m[1]) })];
  if ((m = L.match(/^\+(\d+) to (strength|dexterity|intelligence) and (strength|dexterity|intelligence)$/))) {
    return [mk({ stat: 'attr', attr: m[2].slice(0, 3), value: num(m[1]) }), mk({ stat: 'attr', attr: m[3].slice(0, 3), value: num(m[1]) })];
  }
  if ((m = L.match(/^\+(\d+) to any attributes?$/))) return [mk({ stat: 'attrAny', value: num(m[1]) })];

  // ----- character sheet -----
  const charMods = parseCharLine(L, mk);
  if (charMods) return charMods;

  // ----- added damage to attacks / spells -----
  if ((m = L.match(/^adds (\d+) to (\d+) (physical|fire|cold|lightning|chaos) damage to (attacks|spells)(.*)$/))) {
    return [withCond(mk({ stat: 'added', type: m[3], min: num(m[1]), max: num(m[2]), tags: [m[4] === 'attacks' ? 'attack' : 'spell'] }), m[5])];
  }

  // ----- penetration -----
  if ((m = L.match(/^(attack |spell )?damage penetrates (\d+)% (?:of enemy )?(fire|cold|lightning|elemental) resistances?(.*)$/))) {
    const types = m[3] === 'elemental' ? ELEMENTS : [m[3]];
    return [withCond(mk({ stat: 'pen', types, value: num(m[2]), tags: m[1] ? [m[1].trim()] : [] }), m[4])];
  }

  // ----- gain as extra -----
  if ((m = L.match(/^(?:(.+?) )?gains? (\d+)% of (physical |elemental |fire |cold |lightning |chaos )?damage as extra (physical|fire|cold|lightning|chaos|damage of a random element)(?: damage)?(.*)$/))) {
    const subj = (m[1] || '').trim();
    const from = (m[3] || 'all').trim();
    const rest = m[5];
    const tags = subjectTags(subj);
    if (tags === null) return [mk({ stat: 'ignored', why: 'not your skill' })];
    if (m[4].startsWith('damage of a random')) {
      // averaged: one third to each element
      return ELEMENTS.map((to) => withCond(mk({ stat: 'gain', from, to, value: num(m[2]) / 3, tags, note: 'random element, averaged' }), rest));
    }
    return [withCond(mk({ stat: 'gain', from, to: m[4], value: num(m[2]), tags }), rest)];
  }
  if ((m = L.match(/^gain (\d+)% of (physical|elemental|fire|cold|lightning) damage as extra (physical|fire|cold|lightning|chaos) damage(.*)$/))) {
    return [withCond(mk({ stat: 'gain', from: m[2], to: m[3], value: num(m[1]) }), m[4])];
  }

  // ----- conversion -----
  if ((m = L.match(/^(\d+)% of (physical |elemental |fire |cold |lightning )?damage (?:is )?converted to (fire|cold|lightning|chaos|physical) damage(.*)$/))) {
    return [withCond(mk({ stat: 'conv', from: (m[2] || 'all').trim(), to: m[3], value: num(m[1]) }), m[4])];
  }

  // ----- flat crit / accuracy -----
  if ((m = L.match(/^\+(\d+(?:\.\d+)?)% to critical damage bonus(.*)$/))) {
    return [scoped(mk({ stat: 'critBonusFlat', value: num(m[1]) }), m[2])];
  }
  if ((m = L.match(/^\+(\d+(?:\.\d+)?)% to (?:base )?critical hit chance(.*)$/))) {
    return [scoped(mk({ stat: 'critFlat', value: num(m[1]) }), m[2])];
  }
  if ((m = L.match(/^\+(\d+) to accuracy rating(.*)$/))) return [scoped(mk({ stat: 'accFlat', value: num(m[1]) }), m[2])];
  if ((m = L.match(/^gain accuracy rating equal to your (strength|dexterity|intelligence)$/))) {
    return [mk({ stat: 'accFromAttr', attr: m[1].slice(0, 3) })];
  }

  // ----- "SUBJECT deal(s) X% increased/more Damage ..." -----
  if ((m = L.match(/^(.+?) (?:deal|deals) (\d+(?:\.\d+)?)% (increased|reduced|more|less) (.*)$/))) {
    const subj = m[1];
    const sign = /reduced|less/.test(m[3]) ? -1 : 1;
    const kind = /more|less/.test(m[3]) ? 'more' : 'inc';
    const mod = mk({ value: sign * num(m[2]), tags: subjectTags(subj) });
    if (mod.tags === null) return [mk({ stat: 'ignored', why: 'not your attack' })];
    return finishDamage(mod, kind, m[4]);
  }
  // "SUBJECT have X% increased STAT" (e.g. "Attacks used by Totems have 10% increased Attack Speed")
  if ((m = L.match(/^(.+?) have (\d+(?:\.\d+)?)% (increased|reduced|more|less) (.*)$/))) {
    const tags = subjectTags(m[1]);
    if (tags === null) return [mk({ stat: 'ignored', why: 'not your attack' })];
    const sign = /reduced|less/.test(m[3]) ? -1 : 1;
    const kind = /more|less/.test(m[3]) ? 'more' : 'inc';
    return finishGeneric(mk({ value: sign * num(m[2]), tags }), kind, m[4]);
  }

  // ----- plain "X% increased/reduced/more/less ..." -----
  if ((m = L.match(/^(\d+(?:\.\d+)?)% (increased|reduced|more|less) (.*)$/))) {
    const sign = /reduced|less/.test(m[2]) ? -1 : 1;
    const kind = /more|less/.test(m[2]) ? 'more' : 'inc';
    return finishGeneric(mk({ value: sign * num(m[1]) }), kind, m[3]);
  }
  if ((m = L.match(/^deal (\d+(?:\.\d+)?)% (more|less) damage(.*)$/))) {
    const sign = m[2] === 'less' ? -1 : 1;
    return [withCond(mk({ stat: 'more', value: sign * num(m[1]), types: null }), m[3])];
  }

  return [mk({ stat: 'unknown' })];
}

// Subject phrase -> required skill tags; null if the subject is not the player's attack.
function subjectTags(subj) {
  const s = (subj || '').toLowerCase().trim();
  if (!s || s === 'skills' || s === 'hits') return [];
  if (/minion|companion|all(y|ies)|enem|against you|stags|^•/.test(s)) return null;
  if (s === 'projectiles') return ['projectile'];
  if (/^attacks used by totems$|^skills used by totems$/.test(s)) return ['totem'];
  if (/^attacks used by ballistas$/.test(s)) return ['ballista'];
  // e.g. "empowered attacks" -> attack + "empowered", "fire spells" -> spell + "fire", "channelling skills" -> "channelling"
  const tags = [];
  if (/\bspells?\b/.test(s)) tags.push('spell');
  if (/\battacks?\b|\battack (hits|skills)\b/.test(s)) tags.push('attack');
  const t = s.replace(/\b(attacks?|spells?|skills?|hits|which|that)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (t) tags.push(t);
  return tags;
}

// "+50 to maximum Life", "+12% to Fire Resistance", "+30 to Spirit", ... (character sheet)
function parseCharLine(L, mk) {
  let m;
  if ((m = L.match(/^\+(\d+) to maximum (life|mana|energy shield)$/))) return [mk({ stat: { life: 'life', mana: 'mana', 'energy shield': 'es' }[m[2]], value: num(m[1]) })];
  if ((m = L.match(/^(\d+)% (increased|reduced) maximum (life|mana|energy shield)$/))) {
    return [mk({ stat: { life: 'lifeInc', mana: 'manaInc', 'energy shield': 'esInc' }[m[3]], value: (m[2] === 'reduced' ? -1 : 1) * num(m[1]) })];
  }
  if ((m = L.match(/^\+(\d+) to spirit$/))) return [mk({ stat: 'spirit', value: num(m[1]) })];
  if ((m = L.match(/^(\d+)% (increased|reduced) spirit$/))) return [mk({ stat: 'spiritInc', value: (m[2] === 'reduced' ? -1 : 1) * num(m[1]) })];
  if ((m = L.match(/^([+-]\d+)% to (maximum )?(all elemental|fire|cold|lightning|chaos)(?: and (fire|cold|lightning|chaos))? resistances?$/))) {
    const types = m[3] === 'all elemental' ? ELEMENTS : [m[3], m[4]].filter(Boolean);
    return [mk({ stat: m[2] ? 'maxRes' : 'res', types, value: num(m[1]) })];
  }
  if ((m = L.match(/^\+(\d+) to (armour|evasion rating)$/))) return [mk({ stat: m[2] === 'armour' ? 'armour' : 'evasion', value: num(m[1]) })];
  if ((m = L.match(/^(\d+)% (increased|reduced) (armour|evasion rating)$/))) {
    return [mk({ stat: m[3] === 'armour' ? 'armourInc' : 'evasionInc', value: (m[2] === 'reduced' ? -1 : 1) * num(m[1]) })];
  }
  if ((m = L.match(/^\+(\d+) (?:weapon set )?passive skill points?$/))) return [mk({ stat: 'points', value: num(m[1]) })];
  return null;
}

// Pull a trailing condition ("while ...", "against ...") out of the text.
function withCond(mod, rest) {
  const r = (rest || '').trim();
  if (r) mod.cond = r;
  return mod;
}

// Handle "with <weapons>", "for Attack Damage", "with One Handed Melee Weapons" etc.
// Returns the remaining text (anything after is a condition).
function applyScope(mod, text) {
  let t = ' ' + text.trim();
  const take = (re, fn) => {
    const mm = t.match(re);
    if (mm) { fn(mm); t = t.replace(re, ' '); }
  };
  take(/\swith attack skills\b/, () => { mod.tags = [...mod.tags, 'attack']; });
  take(/\s(?:with|for) hits and attacks?(?: damage)?\b/, () => {});
  take(/\s(?:with|for) attacks?(?: damage)?\b/, () => { mod.tags = [...mod.tags, 'attack']; });
  take(/\son targets\b/, () => {});
  take(/\swith hits\b/, () => {});
  take(/\s(?:with|for) spells?(?: damage)?\b/, () => { mod.tags = [...mod.tags, 'spell']; });
  take(/\swith (one|two) handed (melee )?weapons\b/, (mm) => {
    mod.weapon = { hands: mm[1] === 'one' ? 1 : 2, melee: !!mm[2] };
  });
  take(/\swith (melee|martial) weapons\b/, (mm) => { mod.weapon = { melee: mm[1] === 'melee' ? true : undefined, martial: true }; });
  take(/\swith (bows?|crossbows?|quarterstaff|quarterstaves|spears?|maces?|swords?|axes?|daggers?|claws?|flails?|talismans?)\b/, (mm) => {
    mod.weapon = { tag: WEAPON_WORDS[mm[1]] };
  });
  take(/\swith ([a-z]+(?: [a-z]+)?) skills\b/, (mm) => { mod.tags = [...mod.tags, mm[1]]; });
  take(/\swith (warcries|grenades|traps|totems|shield skills|ambushing skills)\b/, (mm) => {
    mod.tags = [...mod.tags, mm[1].replace(/ies$/, 'y').replace(/s$/, '').replace(/ skill$/, '')];
  });
  return t.trim();
}

function scoped(mod, rest) {
  const left = applyScope(mod, rest || '');
  if (mod.spellOnly) return { ...mod, stat: 'ignored', why: 'spells only' };
  return withCond(mod, left);
}

// STAT words after "X% increased"
function finishGeneric(mod, kind, text) {
  let t = text.toLowerCase();
  // split off condition first so "with" filters inside conditions don't confuse us
  let cond = '';
  const cm = t.match(COND_RE);
  if (cm) { cond = t.slice(cm.index).trim(); t = t.slice(0, cm.index); }
  const left = applyScope(mod, t);
  if (mod.spellOnly) return [{ ...mod, stat: 'ignored', why: 'spells only' }];
  if (cond) mod.cond = cond;

  let mm;
  const tag = (...t) => { mod.tags = [...new Set([...mod.tags, ...t.filter(Boolean)])]; };
  if ((mm = left.match(/^(melee |projectile |totem )?attack speed$/))) {
    tag('attack', mm[1]?.trim());
    return [{ ...mod, stat: kind === 'more' ? 'aspdMore' : 'aspd' }];
  }
  if (left === 'cast speed') { tag('spell'); return [{ ...mod, stat: kind === 'more' ? 'aspdMore' : 'aspd' }]; }
  if (left === 'skill speed') return [{ ...mod, stat: kind === 'more' ? 'aspdMore' : 'aspd', note: 'skill speed' }];
  if ((mm = left.match(/^(attack |spell )?critical hit chance$/))) { tag(mm[1]?.trim()); return [{ ...mod, stat: kind === 'more' ? 'critMore' : 'critInc' }]; }
  if ((mm = left.match(/^(attack |melee |projectile |spell )?critical damage bonus$/))) {
    tag(mm[1]?.trim());
    return [{ ...mod, stat: 'critBonusInc' }];
  }
  if (/^critical spell damage bonus$/.test(left)) { tag('spell'); return [{ ...mod, stat: 'critBonusInc' }]; }
  if (left === 'accuracy rating') { tag('attack'); return [{ ...mod, stat: kind === 'more' ? 'accMore' : 'accInc' }]; }
  if (/damage$/.test(left)) return finishDamage(mod, kind, left, true);
  return [{ ...mod, stat: 'unknown' }];
}

// "... <qualifiers> Damage" -> inc / more with damage-type filter and tags
function finishDamage(mod, kind, text, alreadyScoped = false) {
  let t = text.toLowerCase();
  if (!alreadyScoped) {
    let cond = '';
    const cm = t.match(COND_RE);
    if (cm) { cond = t.slice(cm.index).trim(); t = t.slice(0, cm.index); }
    t = applyScope(mod, t);
    if (mod.spellOnly) return [{ ...mod, stat: 'ignored', why: 'spells only' }];
    if (cond) mod.cond = cond;
  }
  const mm = t.match(/^(.*?)\s*damage$/);
  if (!mm) return [{ ...mod, stat: 'unknown' }];
  const quals = mm[1].trim();
  if (NON_ATTACK_QUAL.has(quals)) return [{ ...mod, stat: 'ignored', why: `${quals} only` }];
  let types = null;
  const tags = [...mod.tags];
  const words = quals.split(/\s+/).filter(Boolean);
  if (words.some((w) => QUAL_STOP.has(w))) return [{ ...mod, stat: 'unknown' }];
  for (const w of words) {
    if (DMG_TYPES.includes(w)) types = [w];
    else if (w === 'elemental') types = ELEMENTS;
    else if (w === 'attack' || w === 'spell') tags.push(w);
    else if (w === 'minion' || w === 'thorns') return [{ ...mod, stat: 'ignored', why: `${w} only` }];
    else tags.push(w); // melee, projectile, area, totem, grenade, trap, ballista...
  }
  return [{ ...mod, stat: kind, types, tags: [...new Set(tags)] }];
}

/** Parse every line of a node's stats. */
export function parseStats(stats) {
  const out = [];
  for (const s of stats) {
    for (const line of cleanStat(s).split('\n')) out.push(...parseLine(line));
  }
  return out;
}

// Weapon modifier groups (from poe2db weapon mod pools, 1.0 preview) and the item-text paste parser.

// "big" = two-handed melee and crossbows (bigger flat rolls); "small" = one-handed and bows
export function sizeOf(clsKey) {
  return ['Two_Hand_Maces', 'Quarterstaves', 'Two_Hand_Swords', 'Two_Hand_Axes', 'Talismans', 'Crossbows'].includes(clsKey) ? 'big' : 'small';
}
const ranged = (k) => k === 'Bows' || k === 'Crossbows';

/**
 * Explicit modifier groups that roll on martial weapons.
 * kind: 'range' = min-max pair, 'num' = single value. local: applied to the weapon itself.
 * t1: top-tier roll shown as a hint.
 */
export const MOD_GROUPS = [
  { key: 'addPhys', label: 'Adds # to # Physical Damage', affix: 'prefix', kind: 'range', local: true,
    t1: (k) => (sizeOf(k) === 'big' ? '37–55 to 63–94' : '26–39 to 44–66') },
  { key: 'incPhys', label: '#% increased Physical Damage', affix: 'prefix', kind: 'num', local: true, t1: () => '170–179' },
  { key: 'incPhysHybrid', label: '#% increased Physical Damage (hybrid)', affix: 'prefix', kind: 'num', local: true, t1: () => '75–79' },
  { key: 'accHybrid', label: '+# to Accuracy Rating (hybrid)', affix: 'prefix', kind: 'num', local: true, t1: () => '175–200' },
  { key: 'addFire', label: 'Adds # to # Fire Damage', affix: 'prefix', kind: 'range', local: true,
    t1: (k) => (sizeOf(k) === 'big' ? '135–156 to 205–236' : '88–101 to 133–154') },
  { key: 'addCold', label: 'Adds # to # Cold Damage', affix: 'prefix', kind: 'range', local: true,
    t1: (k) => (sizeOf(k) === 'big' ? '112–124 to 168–189' : '72–81 to 110–123') },
  { key: 'addLightning', label: 'Adds # to # Lightning Damage', affix: 'prefix', kind: 'range', local: true,
    t1: (k) => (sizeOf(k) === 'big' ? '1–19 to 310–358' : '1–12 to 202–234') },
  { key: 'addChaos', label: 'Adds # to # Chaos Damage', affix: 'corrupted / unique', kind: 'range', local: true,
    t1: () => 'Vaal corruption, uniques' },
  { key: 'acc', label: '+# to Accuracy Rating', affix: 'prefix / suffix', kind: 'num', local: true,
    t1: (k) => (ranged(k) ? '551–650 (prefix), 41–60 (suffix)' : '451–550 (prefix), 41–60 (suffix)') },
  { key: 'eleAttackInc', label: '#% increased Elemental Damage with Attacks', affix: 'prefix', kind: 'num', local: false,
    t1: (k) => (sizeOf(k) === 'big' ? '120–139' : '87–100') },
  { key: 'incAS', label: '#% increased Attack Speed', affix: 'suffix', kind: 'num', local: true,
    t1: (k) => (ranged(k) ? '17–19' : '26–28') },
  { key: 'critFlat', label: '+#% to Critical Hit Chance', affix: 'suffix', kind: 'num', local: true, t1: () => '4.41–5' },
  { key: 'critBonus', label: '+#% to Critical Damage Bonus', affix: 'suffix', kind: 'num', local: true, t1: () => '23–25' },
  { key: 'skillLevels', label: '+# to Level of all Melee / Projectile Skills', affix: 'suffix', kind: 'num', local: false,
    t1: (k) => (sizeOf(k) === 'big' ? '+5' : '+4'), info: 'Raises your skill gem level. Put the new gem damage into Skill > Attack damage %.' },
];

// Suffixes that roll on weapons but don't change hit DPS
export const NON_DPS_MODS = [
  '+# to Strength / Dexterity / Intelligence', '#% reduced Attribute Requirements',
  'Leeches #% of Physical Damage as Life / Mana', 'Gain # Life / Mana per enemy killed', 'Grants # Life per Enemy Hit',
  '#% increased Light Radius (with the accuracy suffix)', '#% increased Stun Duration / Causes #% increased Stun Buildup (melee)',
  'Loads # additional bolts (crossbows)', 'Bow Attacks fire # additional Arrows (bows)',
];

export function emptyWeapon(clsKey, base) {
  return {
    mode: 'base', cls: clsKey, baseName: base?.[0] || '',
    base: { min: base?.[1] || 0, max: base?.[2] || 0, crit: base?.[3] || 0, aps: base?.[4] || 1 },
    quality: 20, addPhys: [0, 0], incPhys: 0, incPhysHybrid: 0, accHybrid: 0,
    addFire: [0, 0], addCold: [0, 0], addLightning: [0, 0], addChaos: [0, 0],
    acc: 0, eleAttackInc: 0, incAS: 0, critFlat: 0, critBonus: 0, skillLevels: 0,
  };
}

/**
 * Parse text copied from the game (Ctrl+C or Ctrl+Alt+C on an item).
 * Returns {weapon, notes: [], unused: []}.
 */
export function parseItemText(text, weaponsData) {
  const notes = [];
  const unused = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^-+$/.test(l));
  let clsKey = null;
  const cm = text.match(/Item Class:\s*(.+)/i);
  if (cm) {
    const label = cm[1].trim().replace(/\s+/g, '_');
    clsKey = Object.keys(weaponsData.classes).find((k) => k.toLowerCase() === label.toLowerCase()) || null;
    if (!clsKey) notes.push(`Item class "${cm[1].trim()}" is not a supported attack weapon.`);
  }
  // find the base type: longest known base name contained in a header line
  let base = null;
  const candidates = clsKey ? [[clsKey, weaponsData.bases[clsKey]]] : Object.entries(weaponsData.bases);
  for (const [k, list] of candidates) {
    for (const b of list) {
      if (lines.slice(0, 6).some((l) => l === b[0] || l.endsWith(' ' + b[0]) || l.startsWith(b[0] + ' ') || l.includes(b[0]))) {
        if (!base || b[0].length > base[1][0].length) base = [k, b];
      }
    }
  }
  if (base) clsKey = base[0];
  const w = emptyWeapon(clsKey || 'One_Hand_Maces', base?.[1]);
  w.quality = 0;
  const final = { phys: [0, 0], fire: [0, 0], cold: [0, 0], lightning: [0, 0], chaos: [0, 0], crit: 0, aps: 1 };
  let sawFinal = false;
  const add = (key, a, b) => { w[key] = [w[key][0] + a, w[key][1] + b]; };

  for (let raw of lines) {
    if (raw.startsWith('{')) continue; // advanced copy header lines
    let l = raw.replace(/\((?:augmented|unmet)\)/gi, '').replace(/\s\((?:rune|implicit|enchant|crafted|fractured|desecrated|corrupted)\)$/i, '')
      .replace(/(\d+(?:\.\d+)?)\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '$1').trim();
    let m;
    if ((m = l.match(/^Quality:\s*\+?(\d+)%/i))) { w.quality = +m[1]; continue; }
    if ((m = l.match(/^Physical Damage:\s*(\d+)-(\d+)/i))) { final.phys = [+m[1], +m[2]]; sawFinal = true; continue; }
    if ((m = l.match(/^(Fire|Cold|Lightning|Chaos) Damage:\s*(\d+)-(\d+)/i))) { final[m[1].toLowerCase()] = [+m[2], +m[3]]; continue; }
    if ((m = l.match(/^Critical Hit Chance:\s*([\d.]+)%/i))) { final.crit = +m[1]; continue; }
    if ((m = l.match(/^Attacks per Second:\s*([\d.]+)/i))) { final.aps = +m[1]; continue; }
    if ((m = l.match(/^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage$/i))) {
      const t = m[3].toLowerCase();
      add(t === 'physical' ? 'addPhys' : 'add' + t[0].toUpperCase() + t.slice(1), +m[1], +m[2]); continue;
    }
    if ((m = l.match(/^(\d+)% increased Physical Damage$/i))) { w.incPhys += +m[1]; continue; }
    if ((m = l.match(/^\+(\d+) to Accuracy Rating$/i))) { w.acc += +m[1]; continue; }
    if ((m = l.match(/^(\d+)% increased Elemental Damage with Attacks$/i))) { w.eleAttackInc += +m[1]; continue; }
    if ((m = l.match(/^(\d+)% increased Attack Speed$/i))) { w.incAS += +m[1]; continue; }
    if ((m = l.match(/^\+([\d.]+)% to Critical Hit Chance$/i))) { w.critFlat += +m[1]; continue; }
    if ((m = l.match(/^\+(\d+)% to Critical Damage Bonus$/i))) { w.critBonus += +m[1]; continue; }
    if ((m = l.match(/^\+(\d+) to Level of all (Melee|Projectile) Skills$/i))) { w.skillLevels += +m[1]; continue; }
    if (/^(Item Class|Rarity|Requires|Requirements|Level|Str|Dex|Int|Item Level|Sockets|Weapon Range|Reload Time|Note|Corrupted|Unidentified|Grants Skill)\b/i.test(l)) continue;
    if (lines.indexOf(raw) < 4) continue; // name / base type header
    unused.push(l);
  }

  if (!base && sawFinal) {
    w.mode = 'final';
    w.final = final;
    notes.push('Base type not recognised: using the damage shown on the item (local mods already applied).');
  } else if (base) {
    w.mode = 'base';
    notes.push(`Base: ${base[1][0]} (${weaponsData.classes[clsKey].label}).`);
    if (sawFinal) {
      const calc = [Math.round((w.base.min + w.addPhys[0]) * (1 + (w.incPhys + w.quality) / 100)), Math.round((w.base.max + w.addPhys[1]) * (1 + (w.incPhys + w.quality) / 100))];
      if (Math.abs(calc[0] - final.phys[0]) > 1 || Math.abs(calc[1] - final.phys[1]) > 1) {
        notes.push(`Check: the item shows ${final.phys.join('-')} physical, the calculator gets ${calc.join('-')}. If the item has a rune or unusual mod, edit the fields below.`);
      }
    }
  } else {
    notes.push('Could not find a weapon base or damage lines in the text.');
  }
  return { weapon: w, notes, unused };
}

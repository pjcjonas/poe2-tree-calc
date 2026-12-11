import { Build } from './build.js';
import { TreeView } from './tree.js';
import { calculate, condKey } from './calc.js';
import { cleanStat, parseStats, DMG_TYPES, CHAR_STATS } from './parse.js';
import { MOD_GROUPS, NON_DPS_MODS, emptyWeapon, parseItemText } from './weapon.js';
import { GemDB, checkGroups, groupToCalc, emptyGroup } from './gems.js';
import { DEFAULT_CHAR, characterSheet, questList, questMods } from './character.js';
import { setupSkillsPage, renderSkillsPage, setupCharPage, renderCharPage } from './panels.js';

const $ = (id) => document.getElementById(id);
const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const BASE_TAGS = ['melee', 'projectile', 'area', 'strike', 'slam', 'totem'];
const STORE_KEY = 'poe2-tree-calc-v1';

let tree, weapons, build, view, gems, quests;
const S = {
  weapon: null,
  skill: { eff: 100, speed: 100, more: '', tags: ['melee'], conv: { lightning: 0, cold: 0, fire: 0, chaos: 0 }, extra: '' },
  enemy: { fire: 0, cold: 0, lightning: 0, chaos: 0, phys: 0, hit: 100 },
  conds: [],
  skills: { groups: [], main: 0, sel: 0 },
  char: { ...DEFAULT_CHAR },
};
let extraMods = [];   // sidebar "extra modifiers" + character "other sources" + campaign rewards
let gemMain = null;   // groupToCalc() of the main skill when it is an attack or spell
let otherMods = [];
let sheet = null;     // characterSheet() result

// ---------------------------------------------------------------- startup
async function main() {
  let gemData;
  [tree, weapons, gemData] = await Promise.all([
    fetch('data/tree.json').then((r) => r.json()),
    fetch('data/weapons.json').then((r) => r.json()),
    fetch('data/gems.json').then((r) => r.json()),
  ]);
  gems = new GemDB(gemData, gemData.changes);
  quests = questList(gemData);
  build = new Build(tree);
  view = new TreeView($('tree'), tree, build);

  const saved = readState();
  if (saved?.build && build.load(saved.build)) {
    Object.assign(S, { weapon: saved.weapon, skill: { ...S.skill, ...saved.skill }, enemy: { ...S.enemy, ...saved.enemy }, conds: saved.conds || [] });
    if (saved.skills?.groups) S.skills = { main: 0, sel: 0, ...saved.skills, groups: saved.skills.groups.map((g) => ({ ...emptyGroup(), ...g })) };
    if (saved.char) S.char = { ...DEFAULT_CHAR, ...saved.char };
  } else {
    build.setClass(tree.classes.findIndex((c) => c.name === 'Warrior'));
  }
  if (!S.weapon) S.weapon = emptyWeapon('Two_Hand_Maces', weapons.bases.Two_Hand_Maces.find((b) => b[0] === 'Giant Maul'));

  window.__app = { view, build, tree, S, gems }; // for debugging in the console
  await view.init();
  $('loading').remove();
  build.onChange = () => { saveState(); refresh(); view.invalidate(); };
  view.onHover = showTooltip;
  view.onHoverMove = moveTooltip;
  view.onClick = (id) => {
    if (tree.nodes[id].t === 'c') { switchToStart(id); return; }
    if (build.alloc.has(id)) build.deallocate(id); else build.allocate(id);
    showTooltip(id, lastPointer);
  };
  view.onRightClick = (id) => { if (build.cycleChoice(id)) showTooltip(id, lastPointer); };

  setupTopbar();
  setupTabs();
  setupWeapon();
  setupSkill();
  setupEnemy();
  const changed = () => { saveState(); refresh(); };
  setupSkillsPage(gems, S, changed);
  setupCharPage(S, quests, changed);
  syncAllInputs();
  refresh();
  const start = tree.nodes[build.startId()];
  view.centerOn(start.x * 0.4, start.y * 0.4, 0.06);
}

// ---------------------------------------------------------------- persistence
function readState() {
  try {
    if (location.hash.length > 2) return JSON.parse(decodeURIComponent(escape(atob(location.hash.slice(1)))));
  } catch { /* fall through */ }
  try { return JSON.parse(localStorage.getItem(STORE_KEY)); } catch { return null; }
}
function stateBlob() { return { build: build.serialize(), weapon: S.weapon, skill: S.skill, enemy: S.enemy, conds: S.conds, skills: S.skills, char: S.char }; }
function saveState() { localStorage.setItem(STORE_KEY, JSON.stringify(stateBlob())); }

// ---------------------------------------------------------------- top bar
function setupTopbar() {
  const cs = $('classSel');
  tree.classes.forEach((c, i) => { if (c.asc.length) cs.add(new Option(c.name, i)); });
  cs.onchange = () => { build.setClass(+cs.value); fillAsc(); jumpToStart(); };
  $('ascSel').onchange = () => { build.setAscendancy($('ascSel').value || null); if (build.ascId) view.fitAscendancy(); };
  fillAsc();
  $('btnReset').onclick = () => build.setClass(build.classIdx, build.ascId);
  $('btnFit').onclick = () => view.fitAll();
  $('btnAsc').onclick = () => {
    view.fitAscendancy();
  };
  $('btnLink').onclick = async () => {
    const hash = btoa(unescape(encodeURIComponent(JSON.stringify(stateBlob()))));
    history.replaceState(null, '', '#' + hash);
    try { await navigator.clipboard.writeText(location.href); $('btnLink').textContent = 'Copied!'; } catch { $('btnLink').textContent = 'Link in address bar'; }
    setTimeout(() => { $('btnLink').textContent = 'Copy link'; }, 1500);
  };
  let t;
  $('search').oninput = () => { clearTimeout(t); t = setTimeout(runSearch, 150); };
  $('search').onkeydown = (ev) => {
    if (ev.key !== 'Enter' || !view.highlight.size) return;
    const ids = [...view.highlight];
    searchIdx = (searchIdx + 1) % ids.length;
    const n = tree.nodes[ids[searchIdx]];
    view.centerOn(n.x, n.y, Math.max(view.scale, 0.12));
  };
}
let searchIdx = -1;

function setupTabs() {
  const show = (tab) => {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('.pane').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
    if (tab === 'tree') view.resize();
  };
  document.querySelectorAll('#tabs button').forEach((b) => { b.onclick = () => show(b.dataset.tab); });
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-goto]');
    if (a) { ev.preventDefault(); show(a.dataset.goto); }
  });
}

// Clicking a class start picks its class; clicking your own start again swaps to the other class sharing it.
function switchToStart(id) {
  const opts = build.startClasses(id);
  if (!opts.length) return;
  const cur = opts.indexOf(build.classIdx);
  const next = opts[(cur + 1) % opts.length];
  if (next === build.classIdx) return;
  if (build.points().main + build.points().asc > 0 && !confirm(`Switch to ${tree.classes[next].name}? This clears the allocated nodes.`)) return;
  build.setClass(next);
  fillAsc();
  showTooltip(id, lastPointer);
}

function fillAsc() {
  $('classSel').value = build.classIdx;
  const as = $('ascSel');
  as.innerHTML = '';
  as.add(new Option('— none —', ''));
  for (const a of build.cls.asc) as.add(new Option(a.name, a.id));
  as.value = build.ascId || '';
}

function jumpToStart() {
  const n = tree.nodes[build.startId()];
  view.centerOn(n.x * 0.4, n.y * 0.4, Math.max(view.scale, 0.05));
}

function runSearch() {
  const q = $('search').value.trim().toLowerCase();
  view.highlight = new Set();
  searchIdx = -1;
  if (q.length >= 2) {
    for (const id of Object.keys(tree.nodes)) {
      if (!build.isVisible(id) || tree.nodes[id].t === 'm') continue;
      const e = build.effective(id);
      if (e.name.toLowerCase().includes(q) || e.stats.some((s) => cleanStat(s).toLowerCase().includes(q))) view.highlight.add(id);
    }
  }
  $('searchCount').textContent = q.length >= 2 ? `${view.highlight.size} found${view.highlight.size ? ' (Enter to jump)' : ''}` : '';
  view.invalidate();
}

// ---------------------------------------------------------------- weapon panel
function setupWeapon() {
  const wc = $('wClass');
  for (const [k, c] of Object.entries(weapons.classes)) wc.add(new Option(c.label, k));
  wc.onchange = () => {
    const list = weapons.bases[wc.value];
    const pick = [...list].sort((a, b) => b[5] - a[5])[0];
    const keep = S.weapon;
    S.weapon = { ...emptyWeapon(wc.value, pick), ...pickMods(keep) };
    autoTags();
    syncAllInputs(); refresh(); saveState();
  };
  $('wBase').onchange = () => {
    const b = weapons.bases[S.weapon.cls].find((x) => x[0] === $('wBase').value);
    S.weapon.mode = 'base';
    S.weapon.baseName = b[0];
    S.weapon.base = { min: b[1], max: b[2], crit: b[3], aps: b[4] };
    syncAllInputs(); refresh(); saveState();
  };
  const baseInput = (id, key) => { $(id).oninput = () => { S.weapon.mode = 'base'; S.weapon.base[key] = +$(id).value || 0; refresh(); saveState(); }; };
  baseInput('bMin', 'min'); baseInput('bMax', 'max'); baseInput('bCrit', 'crit'); baseInput('bAps', 'aps');
  $('wQuality').oninput = () => { S.weapon.quality = +$('wQuality').value || 0; refresh(); saveState(); };

  const box = $('wMods');
  for (const g of MOD_GROUPS) {
    const row = document.createElement('div');
    row.className = 'mod';
    row.dataset.key = g.key;
    row.innerHTML = `<div class="ml">${esc(g.label)}<small data-hint></small></div><div class="mi">${
      g.kind === 'range' ? `<input type="number" min="0" data-i="0" placeholder="min"><input type="number" min="0" data-i="1" placeholder="max">` : `<input type="number" step="any" data-i="0" placeholder="0">`}</div>`;
    row.querySelectorAll('input').forEach((inp) => {
      inp.oninput = () => {
        const v = parseFloat(inp.value) || 0;
        if (g.kind === 'range') { const p = [...(S.weapon[g.key] || [0, 0])]; p[+inp.dataset.i] = v; S.weapon[g.key] = p; } else S.weapon[g.key] = v;
        row.classList.toggle('set', isSet(S.weapon[g.key]));
        refresh(); saveState();
      };
    });
    box.appendChild(row);
  }
  $('nonDps').innerHTML = NON_DPS_MODS.map((m) => `<li>${esc(m)}</li>`).join('');

  $('btnPaste').onclick = () => {
    const res = parseItemText($('pasteText').value, weapons);
    S.weapon = res.weapon;
    autoTags();
    $('pasteNotes').innerHTML = res.notes.map((n) => `<div class="${/Check|not|Could/.test(n) ? 'warn' : ''}">${esc(n)}</div>`).join('')
      + (res.unused.length ? `<div>Lines not used for hit damage: ${res.unused.map((u) => `<code>${esc(u)}</code>`).join(', ')}</div>` : '');
    syncAllInputs(); refresh(); saveState();
  };
}

const isSet = (v) => (Array.isArray(v) ? v[0] || v[1] : v);
function pickMods(w) {
  const o = {};
  if (!w) return o;
  for (const g of MOD_GROUPS) o[g.key] = Array.isArray(w[g.key]) ? [...w[g.key]] : w[g.key] || 0;
  o.quality = w.quality ?? 20;
  return o;
}

function autoTags() {
  const melee = weapons.classes[S.weapon.cls]?.melee;
  const t = new Set(S.skill.tags);
  if (melee) { t.add('melee'); t.delete('projectile'); } else { t.add('projectile'); t.delete('melee'); }
  S.skill.tags = [...t];
}

function syncWeaponInputs() {
  const w = S.weapon;
  $('wClass').value = w.cls;
  const wb = $('wBase');
  wb.innerHTML = '';
  for (const b of [...weapons.bases[w.cls]].sort((a, b2) => a[5] - b2[5])) {
    wb.add(new Option(`${b[0]} (lvl ${b[5]}) ${b[1]}-${b[2]}, ${b[3]}%, ${b[4]}`, b[0]));
  }
  wb.value = w.baseName;
  const final = w.mode === 'final';
  $('bMin').value = final ? '' : w.base.min;
  $('bMax').value = final ? '' : w.base.max;
  $('bCrit').value = final ? '' : w.base.crit;
  $('bAps').value = final ? '' : w.base.aps;
  $('finalNote').hidden = !final;
  if (final) $('finalNote').innerHTML = `<span class="warn">Using the damage shown on the pasted item (${w.final.phys.join('-')} phys, ${w.final.crit}% crit, ${w.final.aps} APS). Pick a base above to switch back to base + mods.</span>`;
  $('wQuality').value = w.quality;
  for (const g of MOD_GROUPS) {
    const row = document.querySelector(`.mod[data-key="${g.key}"]`);
    const v = w[g.key];
    row.querySelectorAll('input').forEach((inp) => {
      const val = Array.isArray(v) ? v[+inp.dataset.i] : v;
      inp.value = val ? val : '';
    });
    row.querySelector('[data-hint]').textContent = `T1: ${g.t1(w.cls)}${g.info ? ' · ' + g.info : ''}`;
    row.classList.toggle('set', !!isSet(v));
  }
}

// ---------------------------------------------------------------- skill & enemy panels
function setupSkill() {
  $('sEff').oninput = () => { S.skill.eff = +$('sEff').value || 0; refresh(); saveState(); };
  $('sSpeed').oninput = () => { S.skill.speed = +$('sSpeed').value || 100; refresh(); saveState(); };
  $('sMore').oninput = () => { S.skill.more = $('sMore').value; refresh(); saveState(); };
  for (const t of ['Lightning', 'Cold', 'Fire', 'Chaos']) {
    $('cv' + t).oninput = () => { S.skill.conv[t.toLowerCase()] = +$('cv' + t).value || 0; refresh(); saveState(); };
  }
  $('extraMods').oninput = () => { S.skill.extra = $('extraMods').value; refresh(); saveState(); };
}
function setupEnemy() {
  const map = { eFire: 'fire', eCold: 'cold', eLightning: 'lightning', eChaos: 'chaos', ePhys: 'phys', eHit: 'hit' };
  for (const [id, k] of Object.entries(map)) $(id).oninput = () => { S.enemy[k] = +$(id).value || 0; refresh(); saveState(); };
}
function syncAllInputs() {
  syncWeaponInputs();
  $('sEff').value = S.skill.eff; $('sSpeed').value = S.skill.speed; $('sMore').value = S.skill.more;
  for (const t of ['Lightning', 'Cold', 'Fire', 'Chaos']) $('cv' + t).value = S.skill.conv[t.toLowerCase()] || '';
  $('extraMods').value = S.skill.extra;
  $('eFire').value = S.enemy.fire; $('eCold').value = S.enemy.cold; $('eLightning').value = S.enemy.lightning;
  $('eChaos').value = S.enemy.chaos; $('ePhys').value = S.enemy.phys; $('eHit').value = S.enemy.hit;
}

// ---------------------------------------------------------------- calculation
function context() {
  const wc = weapons.classes[S.weapon.cls] || { hands: 1, melee: true, tags: [] };
  const tags = gemMain ? new Set(gemMain.skill.tags) : new Set(['attack', ...S.skill.tags]);
  return {
    conds: new Set(S.conds), tags, weaponTags: wc.tags, hands: wc.hands, melee: wc.melee,
    attrs: build.attributes(extraMods),
    baseAccuracy: sheet ? sheet.accuracy : 0, // from level and Dexterity (character sheet)
  };
}
function skillInput() {
  if (gemMain) return gemMain.skill;
  return {
    kind: 'attack', effectiveness: S.skill.eff, speed: S.skill.speed,
    more: S.skill.more.split(/[,\s]+/).map(parseFloat).filter(Number.isFinite),
    conv: { physical: S.skill.conv },
  };
}
function enemyInput() {
  return { res: { fire: S.enemy.fire, cold: S.enemy.cold, lightning: S.enemy.lightning, chaos: S.enemy.chaos }, physReduction: S.enemy.phys, hitChance: S.enemy.hit };
}
function run(mods) { return calculate(gemMain ? [...mods, ...gemMain.mods] : mods, S.weapon, skillInput(), enemyInput(), context()); }

function currentMods(extraIds = [], without = new Set()) { return [...build.allMods(extraIds, without), ...extraMods]; }

const lines = (t) => (t || '').split('\n').filter((l) => l.trim());

function refresh() {
  // modifiers from outside the tree
  otherMods = parseStats(lines(S.char.other)).map((m) => ({ ...m, nodeName: 'Other sources' }));
  extraMods = [
    ...parseStats(lines(S.skill.extra)).map((m) => ({ ...m, nodeName: 'Extra' })),
    ...otherMods,
    ...questMods(quests, S.char.quests),
  ];
  const attrs = build.attributes(extraMods);

  // skills
  const wc = weapons.classes[S.weapon.cls];
  const checks = checkGroups(gems, S.skills.groups, { attrs, weaponLabel: wc?.label });
  const calcs = S.skills.groups.map((g, i) => groupToCalc(gems, g, checks[i]));
  const main = S.skills.groups[S.skills.main]?.enabled ? calcs[S.skills.main] : null;
  gemMain = main && main.kind !== 'other' ? main : null;

  // character sheet (also sets the passive point budget)
  const treeMods = build.allMods();
  const spiritUsed = checks.reduce((a, c, i) => a + (S.skills.groups[i].enabled ? c.spirit : 0), 0);
  sheet = characterSheet({ level: S.char.level, resPenalty: S.char.resPenalty, treeMods, extraMods, attrs, constants: gems.d.constants, spiritUsed });
  build.pointBudget = sheet.passiveBudget;

  const mods = currentMods();
  const r = run(mods);
  const noTree = run(extraMods);
  renderSkillsPage(checks, calcs);
  renderCharPage(sheet, otherMods);
  renderGemSkillBox(checks);
  renderPoints();
  renderResult(r, noTree);
  renderWeaponOut(r);
  renderTags(mods);
  const all = gemMain ? [...mods, ...gemMain.mods] : mods;
  renderConds(all);
  renderBreakdown(r);
  renderModList(all, r);
  renderExtraNotes();
}

function renderGemSkillBox(checks) {
  const box = $('gemSkillBox');
  const g = S.skills.groups[S.skills.main];
  box.hidden = !gemMain;
  $('manualSkill').hidden = !!gemMain;
  if (!gemMain) {
    const c = g && checks[S.skills.main];
    $('manualSkill').querySelector('p').innerHTML = c?.gem
      ? `Your main skill (${esc(c.gem.n)}) isn't an attack or spell hit, so these manual values are used. Change it on the <a href="#" data-goto="skills">Skills</a> tab.`
      : 'No damaging skill gem is set as your main skill, so these manual values are used. Pick gems on the <a href="#" data-goto="skills">Skills</a> tab.';
    return;
  }
  const c = checks[S.skills.main];
  const sup = c.supports.filter((s) => s.ok).map((s) => s.gem.n);
  const bad = c.supports.filter((s) => !s.ok).length + c.issues.length;
  box.innerHTML = `Main skill: <b>${esc(c.gem.n)}</b> (level ${gemMain.level}${gemMain.setLabels.length > 1 ? `, ${esc(gemMain.setLabels[gemMain.setIdx])}` : ''}, ${gemMain.kind})
    ${sup.length ? `<br>Supports: ${sup.map(esc).join(', ')}` : '<br>No supports'}
    ${bad ? `<br><span class="warn" style="color:var(--red)">${bad} problem${bad > 1 ? 's' : ''}: see the Skills tab</span>` : ''}
    <br><span class="muted">Skill tags: ${[...gemMain.skill.tags].map(esc).join(', ')}</span>
    · <a href="#" data-goto="skills">Edit</a>`;
}

function renderPoints() {
  const p = build.points();
  $('points').innerHTML = `Passives <b class="${p.main > p.maxMain ? 'over' : ''}">${p.main}</b>/${p.maxMain} · Ascendancy <b class="${p.asc > p.maxAsc ? 'over' : ''}">${p.asc}</b>/${p.maxAsc}`;
}

function renderResult(r, noTree) {
  $('dps').textContent = fmt(r.dps);
  const a = build.attributes();
  $('kpis').innerHTML = [
    ['Avg hit', fmt(r.avgHit)], [r.spell ? 'Casts/s' : 'Attacks/s', fmt(r.aps, 2)], ['Crit', fmt(r.critChance, 1) + '%'],
    ['Crit bonus', '+' + fmt(r.critBonus) + '%'], ['Hit chance', fmt(r.hitChance) + '%'], ['Accuracy', fmt(r.accuracy)],
    ['Str', a.str], ['Dex', a.dex], ['Int', a.int],
  ].map(([k, v]) => `<div><span>${k}</span>${v}</div>`).join('');
  const gain = noTree.dps > 0 ? (r.dps / noTree.dps - 1) * 100 : 0;
  $('treeShare').innerHTML = `Without the tree: ${fmt(noTree.dps)} DPS · tree adds <b>${gain >= 0 ? '+' : ''}${fmt(gain, 1)}%</b>`
    ;
}

function renderWeaponOut(r) {
  const w = r.weapon;
  const parts = DMG_TYPES.filter((t) => w[t][0] || w[t][1]).map((t) => `<span class="t-${t}">${t[0].toUpperCase() + t.slice(1)} <b>${w[t][0]}–${w[t][1]}</b></span>`);
  const pdps = ((w.physical[0] + w.physical[1]) / 2) * w.aps;
  const edps = ['fire', 'cold', 'lightning', 'chaos'].reduce((s, t) => s + ((w[t][0] + w[t][1]) / 2) * w.aps, 0);
  $('weaponOut').innerHTML = `<div>${parts.join(' · ') || 'No damage'}</div>
    <div>Crit <b>${fmt(w.crit, 2)}%</b> · APS <b>${fmt(w.aps, 2)}</b> · pDPS <b>${fmt(pdps, 1)}</b> · eDPS <b>${fmt(edps, 1)}</b> · total <b>${fmt(pdps + edps, 1)}</b></div>`;
}

function renderTags(mods) {
  const counts = new Map(BASE_TAGS.map((t) => [t, 0]));
  for (const m of mods) for (const t of m.tags || []) if (m.stat !== 'ignored' && m.stat !== 'unknown') counts.set(t, (counts.get(t) || 0) + 1);
  for (const t of S.skill.tags) if (!counts.has(t)) counts.set(t, 0);
  const box = $('sTags');
  box.innerHTML = '';
  for (const [t, n] of counts) {
    const el = document.createElement('label');
    el.className = 'chip' + (S.skill.tags.includes(t) ? ' on' : '');
    el.innerHTML = `<input type="checkbox">${esc(t)}${n ? ` <span class="n">${n}</span>` : ''}`;
    el.onclick = (ev) => {
      ev.preventDefault();
      S.skill.tags = S.skill.tags.includes(t) ? S.skill.tags.filter((x) => x !== t) : [...S.skill.tags, t];
      refresh(); saveState();
    };
    box.appendChild(el);
  }
}

function renderConds(mods) {
  const map = new Map();
  for (const m of mods) {
    if (!m.cond || m.stat === 'ignored' || m.stat === 'unknown' || CHAR_STATS.has(m.stat)) continue;
    const k = condKey(m);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(m);
  }
  S.conds = S.conds.filter((c) => map.has(c) || true);
  $('condCount').textContent = map.size ? `(${S.conds.filter((c) => map.has(c)).length}/${map.size} on)` : '';
  const box = $('conds');
  if (!map.size) { box.innerHTML = '<span class="muted small">No conditional modifiers allocated.</span>'; return; }
  box.innerHTML = '';
  for (const [k, list] of [...map].sort((a, b) => a[0].localeCompare(b[0]))) {
    const el = document.createElement('label');
    el.className = 'cond';
    const summary = list.map((m) => shortMod(m)).join(', ');
    el.innerHTML = `<input type="checkbox" ${S.conds.includes(k) ? 'checked' : ''}><span>${esc(k)}</span><span class="cv" title="${esc(list.map((m) => m.raw).join('\n'))}">${esc(summary)}</span>`;
    el.querySelector('input').onchange = (ev) => {
      S.conds = ev.target.checked ? [...S.conds, k] : S.conds.filter((c) => c !== k);
      refresh(); saveState();
    };
    box.appendChild(el);
  }
}

function shortMod(m) {
  const v = m.value != null ? (m.value > 0 ? '+' : '') + fmt(m.value, 1) + '%' : '';
  const ty = m.types ? (m.types.length === 3 ? 'ele' : m.types[0].slice(0, 4)) + ' ' : '';
  switch (m.stat) {
    case 'inc': return `${v} ${ty}dmg`;
    case 'more': return `${v} more ${ty}dmg`;
    case 'aspd': return `${v} AS`;
    case 'critInc': return `${v} crit`;
    case 'critBonusInc': return `${v} crit bonus`;
    case 'accInc': return `${v} acc`;
    case 'pen': return `${fmt(m.value)}% pen`;
    case 'gain': return `${fmt(m.value, 1)}% as ${m.to}`;
    default: return m.stat;
  }
}

function renderBreakdown(r) {
  const S2 = r.sums;
  const rows = DMG_TYPES.map((t) => {
    const p = r.perType[t];
    if (!p.hit[0] && !p.hit[1] && !p.afterConv[1] && !p.extra[1]) return '';
    return `<tr class="t-${t}"><td>${t}</td><td>${fmt(p.afterConv[0])}–${fmt(p.afterConv[1])}</td><td>${fmt(p.extra[0])}–${fmt(p.extra[1])}</td>
      <td>${fmt(p.inc)}%</td><td>×${fmt(p.more, 2)}</td><td>${fmt(p.hit[0])}–${fmt(p.hit[1])}</td><td>×${fmt(p.mit, 2)}</td></tr>`;
  }).join('');
  $('breakdown').innerHTML = `
    <table class="bd"><tr><th>Type</th><th>Base*</th><th>Gained</th><th>Inc</th><th>More</th><th>Hit</th><th>Enemy</th></tr>${rows}</table>
    <p class="muted small">*after skill effectiveness and conversion. Converted damage only uses modifiers of its new type.</p>
    <div class="kv">
      <span>Increased ${r.spell ? 'cast' : 'attack'} speed</span><span>${fmt(S2.aspd)}%</span>
      <span>More ${r.spell ? 'cast' : 'attack'} speed</span><span>×${fmt(S2.aspdMore, 2)}</span>
      <span>Crit chance: (${r.spell ? 'skill' : 'weapon'} ${fmt(r.baseCrit, 2)}% + ${fmt(S2.critFlat, 2)}) × ${fmt(1 + S2.critInc / 100, 2)}${S2.critMore !== 1 ? ` × ${fmt(S2.critMore, 2)}` : ''}</span><span>${fmt(r.critChance, 2)}%</span>
      <span>Crit bonus: (100 + ${fmt(S2.critBonusFlat + (r.spell ? 0 : r.weapon.critBonus))}) × ${fmt(1 + S2.critBonusInc / 100, 2)}${S2.critBonusMore !== 1 ? ` × ${fmt(S2.critBonusMore, 2)}` : ''}</span><span>+${fmt(r.critBonus)}%</span>
      <span>Crit multiplier on average</span><span>×${fmt(r.critMult, 3)}</span>
      <span>Penetration fire / cold / lightning</span><span>${S2.pen.fire} / ${S2.pen.cold} / ${S2.pen.lightning}%</span>
      <span>Avg hit before enemy</span><span>${fmt(r.avgHit)}</span>
      <span>Avg hit after enemy</span><span>${fmt(r.hitMitigated)}</span>
      <span>DPS = hit × crit × hit chance × ${r.spell ? 'casts' : 'attacks'}/s</span><span>${fmt(r.hitMitigated)} × ${fmt(r.critMult, 3)} × ${fmt(r.hitChance / 100, 2)} × ${fmt(r.aps, 2)}</span>
    </div>
    <p class="muted small">Not modelled: ailments (bleed, ignite, poison), damage over time, minions, dual wielding, projectiles hitting more than once, the armour formula, charges and buffs unless entered as extra modifiers. Gem stats that aren't modelled are listed on the Skills tab.</p>`;
}

function renderModList(mods, r) {
  const usedSet = new Set(r.used);
  const ctx = context();
  const groups = { counted: [], conditional: [], other: [] };
  for (const m of mods) {
    if (m.stat === 'ignored' || m.stat === 'unknown' || m.stat === 'attr' || m.stat === 'attrAny' || CHAR_STATS.has(m.stat)) { groups.other.push(m); continue; }
    if (usedSet.has(m)) groups.counted.push(m);
    else groups.conditional.push(m);
  }
  const row = (m, off) => `<div class="modrow ${off ? 'off' : ''}"><span>${esc(m.raw)}</span><span class="src">${esc(m.nodeName || '')}</span></div>`;
  const why = (m) => {
    if (m.cond && !ctx.conds.has(m.cond)) return 'condition off';
    if ((m.tags || []).some((t) => !ctx.tags.has(t))) return 'skill tag off';
    if (m.weapon) return 'other weapon';
    return '';
  };
  $('modlist').innerHTML = `
    <div class="modgroup"><h5>Counted (${groups.counted.length})</h5>${groups.counted.map((m) => row(m)).join('') || '<span class="muted small">None</span>'}</div>
    <div class="modgroup"><h5>Damage modifiers not active (${groups.conditional.length})</h5>${groups.conditional.map((m) => `<div class="modrow off"><span>${esc(m.raw)}</span><span class="src">${esc(why(m))}</span></div>`).join('') || '<span class="muted small">None</span>'}</div>
    <div class="modgroup"><h5>Not used for hit damage (${groups.other.length})</h5>${groups.other.map((m) => row(m, true)).join('')}</div>`;
}

function renderExtraNotes() {
  const unknown = extraMods.filter((m) => m.nodeName === 'Extra' && (m.stat === 'unknown' || m.stat === 'ignored'));
  $('extraNotes').innerHTML = unknown.length ? `<span class="warn">Not understood / not for attacks:</span> ${unknown.map((m) => `<code>${esc(m.raw)}</code>`).join(', ')}` : '';
}

// ---------------------------------------------------------------- tooltip
let lastPointer = null;
function typeLabel(n) {
  if (n.t === 'c') {
    const shared = build.startClasses(Object.keys(tree.nodes).find((k) => tree.nodes[k] === n));
    return shared.includes(build.classIdx) ? 'Your class start' + (shared.length > 1 ? ' · click to switch to the other class here' : '')
      : 'Class start · click to play ' + tree.classes[shared[0]]?.name;
  }
  const base = { k: 'Keystone', n: 'Notable', j: 'Jewel socket', a: 'Ascendancy start', s: n.attr ? 'Attribute' : 'Passive' }[n.t] || 'Passive';
  return (n.asc ? 'Ascendancy ' : '') + base + (n.free ? ' · free' : '') + (n.uc?.ascendancy ? ' · Oracle path' : '');
}
function showTooltip(id, ev) {
  if (ev) lastPointer = ev;
  const tt = $('tooltip');
  view.preview = new Set();
  view.removePreview = new Set();
  if (!id) { tt.hidden = true; view.invalidate(); return; }
  const n = tree.nodes[id];
  const e = build.effective(id);
  const alloc = build.alloc.has(id);
  let dpsLine = '', hint = '';
  const base = run(currentMods()).dps;
  if (!alloc) {
    const path = build.pathTo(id);
    if (path) {
      view.preview = new Set(path);
      const d = run(currentMods(path)).dps - base;
      dpsLine = `<div class="tt-dps">Allocate: ${path.length} point${path.length === 1 ? '' : 's'} · DPS <span class="${d > 0.5 ? 'up' : d < -0.5 ? 'down' : ''}">${d >= 0 ? '+' : ''}${fmt(d)} (${base ? fmt((d / base) * 100, 1) : 0}%)</span></div>`;
    } else if (n.t !== 'c' && n.t !== 'a') {
      dpsLine = `<div class="tt-dps muted">${build.unlockOk(id) ? 'Not reachable' : 'Locked: needs ' + esc((n.uc?.nodes || []).map((x) => build.effective(String(x)).name).join(' or ')) + (n.uc?.ascendancy ? ' (Oracle)' : '')}</div>`;
    }
  } else {
    const rm = build.removalSet(id);
    if (rm.length) {
      view.removePreview = new Set(rm);
      const d = run(currentMods([], new Set(rm))).dps - base;
      dpsLine = `<div class="tt-dps">Refund: ${rm.length} point${rm.length === 1 ? '' : 's'} · DPS <span class="${d > 0.5 ? 'up' : d < -0.5 ? 'down' : ''}">${d >= 0 ? '+' : ''}${fmt(d)} (${base ? fmt((d / base) * 100, 1) : 0}%)</span></div>`;
    }
    if (n.attr) hint = 'Right-click to switch Str / Dex / Int';
    if (n.var) hint = 'Right-click to switch variant';
  }
  if (!alloc && n.attr) hint = 'You choose Str, Dex or Int after allocating';
  if (n.var && !alloc) hint = `${n.var.length} variants: right-click after allocating to switch`;
  const stats = e.stats.flatMap((s) => cleanStat(s).split('\n')).map((s) => `<div class="tt-stat">${esc(s)}</div>`).join('');
  const flav = e.flavour ? `<div class="tt-flav">${e.flavour.map(esc).join('<br>')}</div>` : '';
  const sk = e.skill ? `<div class="tt-stat">Grants skill: ${esc(e.skill)}</div>` : '';
  tt.innerHTML = `<div class="tt-name">${esc(e.name || '(unnamed)')}</div><div class="tt-type">${typeLabel(n)}${e.overridden ? ' · class version' : ''}</div>${stats}${sk}${flav}${dpsLine}${hint ? `<div class="tt-hint">${hint}</div>` : ''}`;
  tt.hidden = false;
  moveTooltip(ev || lastPointer);
  view.invalidate();
}
function moveTooltip(ev) {
  if (!ev) return;
  lastPointer = ev;
  const tt = $('tooltip');
  const pad = 16;
  let x = ev.clientX + pad, y = ev.clientY + pad;
  const r = tt.getBoundingClientRect();
  if (x + r.width > window.innerWidth - 450) x = ev.clientX - r.width - pad;
  if (y + r.height > window.innerHeight) y = window.innerHeight - r.height - 8;
  tt.style.left = Math.max(4, x) + 'px';
  tt.style.top = Math.max(4, y) + 'px';
}

main().catch((err) => {
  console.error(err);
  $('loading').textContent = 'Failed to load: ' + err.message + ' (serve the web folder over http, see README)';
});

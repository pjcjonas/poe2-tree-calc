// Skills page (socket groups, supports) and Character page (level, campaign rewards, sheet).
import { MAX_GROUPS, MAX_SUPPORTS, canSupport, clampLevel, describeMod, emptyGroup, supportSummary } from './gems.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');

// ================================================================ skills page
let P = null; // { db, S, onChange, showAll }

export function setupSkillsPage(db, S, onChange) {
  P = { db, S, onChange, showAll: false };
  const dl = document.createElement('datalist');
  dl.id = 'dlActives';
  dl.innerHTML = db.actives.map((g) => `<option value="${esc(g.n)}">${esc(g.ts || g.type)}</option>`).join('');
  document.body.appendChild(dl);
  const ds = document.createElement('datalist');
  ds.id = 'dlSupports';
  document.body.appendChild(ds);
  $('btnAddGroup').onclick = () => {
    if (S.skills.groups.length >= MAX_GROUPS) return;
    S.skills.groups.push(emptyGroup());
    S.skills.sel = S.skills.groups.length - 1;
    onChange();
  };
  const src = db.d.source;
  $('gemSource').innerHTML = `Gem data: <a href="https://github.com/${esc(src.repo)}" target="_blank" rel="noopener">Path of Building (PoE2)</a> at ${esc(src.sha.slice(0, 7))}. `
    + 'Its numbers are from before 1.0; gems with 1.0 changes listed on poe2db show a yellow note. Gem data © Grinding Gear Games.';
}

/** @param checks checkGroups() result, @param calcs groupToCalc() per group */
export function renderSkillsPage(checks, calcs) {
  const { S, db } = P;
  const G = S.skills.groups;
  if (S.skills.sel >= G.length) S.skills.sel = G.length - 1;
  $('groupCount').textContent = `${G.filter((g) => g.gem).length}/${MAX_GROUPS}`;
  $('btnAddGroup').disabled = G.length >= MAX_GROUPS;

  // badge on the tab: number of skills with problems
  const bad = checks.filter((c, i) => G[i].enabled && (c.issues.length || c.supports.some((s) => !s.ok))).length;
  $('tabSkillsBadge').hidden = !bad;
  $('tabSkillsBadge').textContent = bad;

  const list = $('groups');
  list.innerHTML = '';
  G.forEach((g, i) => {
    const c = checks[i];
    const el = document.createElement('div');
    el.className = 'grp' + (i === S.skills.sel ? ' sel' : '') + (g.enabled ? '' : ' off');
    const problems = c.issues.length + c.supports.filter((s) => !s.ok).length;
    const sub = c.gem ? [`Lv ${g.level}`, `${c.supports.filter((s) => s.ok).length} supports`, c.spirit ? `${c.spirit} spirit` : c.cost ? `${c.cost} mana` : ''].filter(Boolean).join(' · ') : 'Empty: pick a skill gem';
    el.innerHTML = `<button class="star ${S.skills.main === i ? 'on' : ''}" title="Use as main skill for DPS">★</button>
      <div><div class="gn">${esc(c.gem?.n || 'New skill')}</div><div class="gs">${esc(sub)}</div></div>
      <span class="warnflag" title="${esc([...c.issues, ...c.supports.filter((s) => !s.ok).map((s) => `${s.gem.n}: ${s.why}`)].join('\n'))}">${problems ? '!' : ''}</span>`;
    el.onclick = () => { S.skills.sel = i; P.onChange(); };
    el.querySelector('.star').onclick = (ev) => { ev.stopPropagation(); S.skills.main = i; P.onChange(); };
    list.appendChild(el);
  });
  if (!G.length) list.innerHTML = '<p class="muted small">No skills yet.</p>';
  renderEditor(checks[S.skills.sel], calcs[S.skills.sel]);
}

function renderEditor(c, calc) {
  const { S, db } = P;
  const box = $('gedit');
  const i = S.skills.sel;
  const g = S.skills.groups[i];
  if (!g) { box.innerHTML = '<p class="muted">Add a skill to start.</p>'; return; }
  const active = c?.active;
  const maxLv = active ? active.lv.length : 20;
  const sets = calc?.setLabels || [];

  // compatible supports for the datalist
  const compat = active ? db.supports.filter((sg) => P.showAll || canSupport(db.mainEffect(sg), active, c.types, new Set(active.mtypes || []))) : [];
  $('dlSupports').innerHTML = compat.map((sg) => `<option value="${esc(sg.n)}">${esc(sg.ts || '')}</option>`).join('');

  const change = db.changesFor(c?.gem);
  box.innerHTML = `
    <div class="row">
      <label>Skill gem <input list="dlActives" id="gGem" value="${esc(c?.gem?.n || '')}" placeholder="Type to search ${db.actives.length} skill gems…"></label>
      <label>Level <input type="number" id="gLevel" min="1" max="${maxLv}" value="${g.level}"></label>
      <label>Quality % <input type="number" id="gQual" min="0" max="20" value="${g.quality}"></label>
      <label>Support sockets <input type="number" id="gSock" min="0" max="${MAX_SUPPORTS}" value="${g.sockets}"></label>
      <label>Part ${sets.length > 1 ? '' : '<span class="muted">(one)</span>'}<select id="gSet" ${sets.length > 1 ? '' : 'disabled'}>${sets.map((l, k) => `<option value="${k}" ${k === (calc?.setIdx || 0) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    </div>
    <div class="qbtns">
      <button id="gMain" ${S.skills.main === i ? 'disabled' : ''}>${S.skills.main === i ? '★ Main skill' : 'Use as main skill'}</button>
      <label class="inline"><input type="checkbox" id="gOn" ${g.enabled ? 'checked' : ''}> Enabled</label>
      <span class="spacer"></span>
      <button id="gDel" class="danger">Remove skill</button>
    </div>
    ${active ? gemCard(c, g, change) : '<p class="muted">Pick a skill gem above. Spirit gems (auras, heralds, minions) count towards your spirit.</p>'}
    ${active ? `
      <h4>Support gems <span class="muted">(${compat.length} fit this skill)</span>
        <label class="inline" style="display:inline-flex;margin-left:10px"><input type="checkbox" id="gShowAll" ${P.showAll ? 'checked' : ''}> show all</label></h4>
      <div class="sockets" id="gSockets"></div>
      ${calc ? calcInfo(calc) : ''}` : ''}`;

  const commit = () => P.onChange();
  $('gGem').onchange = () => {
    const id = db.byName.get($('gGem').value.trim());
    if (!id || db.gem(id).kind === 'support') return;
    g.gem = id;
    g.set = null;
    g.level = Math.min(g.level || 20, db.mainEffect(db.gem(id)).lv.length);
    commit();
  };
  $('gLevel').onchange = () => { g.level = clampLevel(active || { lv: [1] }, +$('gLevel').value || 1); commit(); };
  $('gQual').onchange = () => { g.quality = Math.max(0, Math.min(20, +$('gQual').value || 0)); commit(); };
  $('gSock').onchange = () => { g.sockets = Math.max(0, Math.min(MAX_SUPPORTS, +$('gSock').value || 0)); commit(); };
  $('gSet').onchange = () => { g.set = +$('gSet').value || 0; commit(); };
  $('gMain').onclick = () => { S.skills.main = i; commit(); };
  $('gOn').onchange = () => { g.enabled = $('gOn').checked; commit(); };
  $('gDel').onclick = () => {
    S.skills.groups.splice(i, 1);
    if (S.skills.main >= i && S.skills.main > 0) S.skills.main--;
    S.skills.sel = Math.max(0, i - 1);
    commit();
  };
  if (!active) return;
  $('gShowAll').onchange = () => { P.showAll = $('gShowAll').checked; commit(); };

  const socks = $('gSockets');
  for (let k = 0; k < g.sockets; k++) {
    const sid = g.supports[k];
    const sg = sid ? db.gem(sid) : null;
    const st = c.supports.find((s) => s.gem === sg && sg) || null;
    const ch = db.changesFor(sg);
    const el = document.createElement('div');
    el.className = 'sock' + (st && !st.ok ? ' bad' : '');
    el.innerHTML = `<div class="sn">${k + 1}</div>
      <div>
        <input list="dlSupports" value="${esc(sg?.n || '')}" placeholder="Empty socket: type a support gem…">
        ${st && !st.ok ? `<div class="why">${esc(st.why)}</div>` : ''}
        ${sg ? `<div class="eff">${supportSummary(db, sg).map((t) => `<div>${esc(t)}</div>`).join('')}</div>
          <div class="sdesc">${esc(db.mainEffect(sg)?.d || '')}${db.mainEffect(sg)?.lv?.[0]?.mm ? ` · Cost ×${fmt(1 + db.mainEffect(sg).lv[0].mm / 100, 2)}` : ''}${db.mainEffect(sg)?.lin ? ' · Lineage' : ''}</div>
          ${ch ? `<div class="change"><b>Changed in 1.0:</b> ${ch.map(esc).join('<br>')}</div>` : ''}` : ''}
      </div>
      <button title="Empty this socket" ${sg ? '' : 'hidden'}>✕</button>`;
    el.querySelector('input').onchange = (ev) => {
      const id = db.byName.get(ev.target.value.trim());
      if (ev.target.value.trim() === '') { g.supports[k] = ''; commit(); return; }
      if (!id || db.gem(id).kind !== 'support') return;
      g.supports[k] = id;
      commit();
    };
    el.querySelector('button').onclick = () => { g.supports[k] = ''; commit(); };
    socks.appendChild(el);
  }
}

function gemCard(c, g, change) {
  const a = c.active, gem = c.gem;
  const req = c.req.map((v, k) => (v ? `${v} ${['Str', 'Dex', 'Int'][k]}` : '')).filter(Boolean).join(', ');
  const meta = [gem.type, gem.ts, a.wt ? `Needs: ${a.wt.join(' / ')}` : '', `Tier ${gem.tier}`].filter(Boolean).join(' · ');
  const res = [c.cost ? `Cost ${c.cost} Mana${c.costMult > 1.001 ? ` (×${fmt(c.costMult, 2)} from supports)` : ''}` : '', c.spirit ? `Reserves ${c.spirit} Spirit` : '',
    req ? `Requires ${req}` : '', a.ct ? `${a.types?.includes('Attack') ? 'Attack' : 'Cast'} time ${a.ct}s` : ''].filter(Boolean).join(' · ');
  return `<div class="gemcard">
    <div class="gtitle c${a.col || 0}">${esc(gem.n)}</div>
    <div class="gmeta">${esc(meta)}</div>
    <div class="gdesc">${esc(a.d || '')}</div>
    <div class="gmeta" style="margin-top:6px">${esc(res)}</div>
    ${c.issues.length ? `<div class="issues">${c.issues.map(esc).join('<br>')}</div>` : ''}
    ${change ? `<div class="change"><b>Changed in 1.0:</b> ${change.map(esc).join('<br>')}</div>` : ''}
  </div>`;
}

function calcInfo(calc) {
  const what = calc.kind === 'attack' ? `Attack: ${fmt(calc.skill.effectiveness)}% of weapon damage`
    : calc.kind === 'spell' ? `Spell: ${Object.entries(calc.skill.base || {}).filter(([, v]) => v[1]).map(([t, v]) => `${fmt(v[0])}–${fmt(v[1])} ${t}`).join(', ') || 'no base damage'} · ${fmt(calc.skill.baseCrit, 2)}% crit · ${calc.skill.castTime}s cast`
      : 'Not an attack or a spell hit: no DPS is calculated for it.';
  const mods = calc.mods.map((m) => `<div>${esc(m.raw)}</div>`).join('');
  const un = calc.unmapped.filter((u, k, arr) => arr.findIndex((x) => x.stat === u.stat && x.src === u.src) === k);
  return `<h4>Used in the calculation</h4>
    <div class="gemskill">${esc(what)}</div>
    ${mods ? `<div class="gemmods">${mods}</div>` : ''}
    ${un.length ? `<details class="unmapped"><summary>${un.length} gem stats not modelled (ailments, area, duration, minions…)</summary>${un.map((u) => `<div><code>${esc(u.stat)}</code> ${esc(u.value)} <span class="muted">(${esc(u.src)}: ${esc(u.why)})</span></div>`).join('')}</details>` : ''}`;
}

// ================================================================ character page
let C = null;

export function setupCharPage(S, quests, onChange) {
  C = { S, quests, onChange };
  $('cLevel').onchange = () => { S.char.level = Math.max(1, Math.min(100, +$('cLevel').value || 1)); onChange(); };
  $('cResPen').onchange = () => { S.char.resPenalty = +$('cResPen').value; onChange(); };
  let t;
  $('cOther').oninput = () => { clearTimeout(t); t = setTimeout(() => { S.char.other = $('cOther').value; onChange(); }, 250); };
  $('qAll').onclick = () => { S.char.quests = null; onChange(); };
  $('qNone').onclick = () => { S.char.quests = []; onChange(); };
  $('cLevel').value = S.char.level;
  $('cResPen').value = String(S.char.resPenalty);
  $('cOther').value = S.char.other;
}

export function renderCharPage(sheet, otherMods) {
  const { S, quests } = C;
  if (document.activeElement !== $('cLevel')) $('cLevel').value = S.char.level;
  const taken = S.char.quests ? new Set(S.char.quests) : null;
  const n = taken ? quests.filter((q) => taken.has(q.i)).length : quests.length;
  $('questCount').textContent = `(${n}/${quests.length})`;
  const box = $('quests');
  box.innerHTML = '';
  let act = null;
  for (const q of quests) {
    if (q.act !== act) { act = q.act; box.insertAdjacentHTML('beforeend', `<div class="act">Act ${act}</div>`); }
    const el = document.createElement('label');
    const on = !taken || taken.has(q.i);
    el.innerHTML = `<input type="checkbox" ${on ? 'checked' : ''}><span class="qs">${esc(q.stat && q.stat !== 'None' ? q.stat : 'no stat reward')}</span><span class="qa">${esc(q.info)} · ${esc(q.area)}</span>`;
    el.querySelector('input').onchange = (ev) => {
      const cur = S.char.quests ? new Set(S.char.quests) : new Set(quests.map((x) => x.i));
      if (ev.target.checked) cur.add(q.i); else cur.delete(q.i);
      S.char.quests = [...cur].sort((a, b) => a - b);
      C.onChange();
    };
    box.appendChild(el);
  }

  const r = sheet.res;
  const resRow = (t, label) => `<span class="k">${label}</span><span class="v ${r[t].value < 0 ? 'over' : ''}">${fmt(r[t].value)}%${r[t].raw > r[t].max ? ` <span class="muted">(${fmt(r[t].raw)}, max ${r[t].max})</span>` : ` <span class="muted">/ ${r[t].max}</span>`}</span>`;
  $('sheet').innerHTML = `
    <div class="h">Attributes</div>
    <span class="k">Strength</span><span class="v">${sheet.attrs.str}</span>
    <span class="k">Dexterity</span><span class="v">${sheet.attrs.dex}</span>
    <span class="k">Intelligence</span><span class="v">${sheet.attrs.int}</span>
    <div class="h">Pools</div>
    <span class="k" title="${esc(sheet.breakdown.life)}">Life</span><span class="v">${fmt(sheet.life)}</span>
    <span class="k" title="${esc(sheet.breakdown.mana)}">Mana</span><span class="v">${fmt(sheet.mana)}</span>
    <span class="k">Energy Shield</span><span class="v">${fmt(sheet.es)}</span>
    <span class="k">Spirit (reserved / total)</span><span class="v ${sheet.spiritUsed > sheet.spirit ? 'over' : ''}">${fmt(sheet.spiritUsed)} / ${fmt(sheet.spirit)}</span>
    <div class="h">Defences</div>
    <span class="k">Armour</span><span class="v">${fmt(sheet.armour)}</span>
    <span class="k">Evasion</span><span class="v">${fmt(sheet.evasion)}</span>
    ${resRow('fire', 'Fire resistance')}${resRow('cold', 'Cold resistance')}${resRow('lightning', 'Lightning resistance')}${resRow('chaos', 'Chaos resistance')}
    <div class="h">Offence</div>
    <span class="k" title="${esc(sheet.breakdown.accuracy)}">Accuracy (level + Dex)</span><span class="v">${fmt(sheet.accuracy)}</span>
    <span class="k">Passive points available</span><span class="v">${fmt(sheet.passiveBudget)}</span>
    <p class="muted small" style="grid-column:1/-1;margin:6px 0 0">Armour, evasion and energy shield count only flat and % increased values from the tree, campaign and the box below; gear bases aren't modelled. Hover Life, Mana or Accuracy for the formula.</p>`;
  const bad = otherMods.filter((m) => m.stat === 'unknown');
  $('cOtherNotes').innerHTML = bad.length ? `<span class="warn">Not understood:</span> ${bad.map((m) => `<code>${esc(m.raw)}</code>`).join(', ')}` : '';
}

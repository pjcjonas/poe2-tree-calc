// Build state: class, ascendancy, allocated nodes, choices; pathing and point counts.
import { parseStats } from './parse.js';

export const ATTR_OVERRIDE = { str: '26297', dex: '14927', int: '57022' };
export const MAX_POINTS = 123;     // 99 from levels + 24 from quests (PoE2 0.x/1.0)
export const MAX_ASC_POINTS = 8;

export class Build {
  constructor(tree) {
    this.tree = tree;
    this.N = tree.nodes;
    this.classIdx = 1;
    this.ascId = null;
    this.alloc = new Set();
    this.attrChoice = new Map();   // nodeId -> 'str' | 'dex' | 'int'
    this.variantChoice = new Map(); // nodeId -> index into node.var
    this._modCache = new Map();
    this.groupsWithAlloc = new Set();
    this.ascNodes = {};             // ascendancy id -> node ids
    for (const [id, n] of Object.entries(this.N)) if (n.asc) (this.ascNodes[n.asc] ||= []).push(id);
    this.ascShift = [0, 0];
  }

  /**
   * Which ascendancy's nodes to use. Abyssal Lich ("Witch3b") has no nodes of its own:
   * it is the Lich tree ("Witch3") with its own overridePairs.
   */
  get nodeAsc() {
    if (!this.ascId) return null;
    return this.ascNodes[this.ascId] ? this.ascId : this.ascId.replace(/[a-z]+$/, '');
  }

  /**
   * The export places ascendancy trees around the edge of the map. In game the selected one sits in the
   * centre circle: its art circle is centred on (start node + asc.off), so shift that point to (0, 0).
   */
  _updateAscShift() {
    const id = this.ascStartId();
    const off = this.asc?.off;
    this.ascShift = id && off ? [-(this.N[id].x + off[0]), -(this.N[id].y + off[1])] : [0, 0];
  }

  /** Drawn position of a node (selected ascendancy moved to the centre). */
  pos(id) {
    const n = this.N[id];
    if (n.asc && n.asc === this.nodeAsc) return [n.x + this.ascShift[0], n.y + this.ascShift[1]];
    return [n.x, n.y];
  }

  get cls() { return this.tree.classes[this.classIdx]; }
  get asc() { return this.cls.asc.find((a) => a.id === this.ascId) || null; }

  startId() {
    return Object.keys(this.N).find((id) => this.N[id].t === 'c' && this.N[id].csi.includes(this.classIdx));
  }
  ascStartId() {
    if (!this.ascId) return null;
    const na = this.nodeAsc;
    return (this.ascNodes[na] || []).find((id) => this.N[id].t === 'a') || null;
  }

  setClass(idx, ascId) {
    this.classIdx = idx;
    this.ascId = ascId ?? this.cls.asc[0]?.id ?? null;
    this.alloc = new Set([this.startId()]);
    const as = this.ascStartId();
    if (as) this.alloc.add(as);
    this.attrChoice.clear();
    this.variantChoice.clear();
    this._changed();
  }

  setAscendancy(ascId) {
    for (const id of [...this.alloc]) if (this.N[id].asc) this.alloc.delete(id);
    this.ascId = ascId;
    const as = this.ascStartId();
    if (as) this.alloc.add(as);
    this._prune();
    this._changed();
  }

  /** Should this node be drawn? */
  isVisible(id) {
    const n = this.N[id];
    if (!n || n.bl) return false;
    if (n.asc) return n.asc === this.nodeAsc;
    return true;
  }

  unlockOk(id) {
    const uc = this.N[id].uc;
    if (!uc) return true;
    if (uc.ascendancy && uc.ascendancy !== this.ascId && uc.ascendancy !== this.nodeAsc) return false;
    // "any of" the listed nodes (the export does not say whether all are needed)
    return uc.nodes.some((x) => this.alloc.has(String(x)));
  }

  /** Can a path go through / end on this node? */
  pathable(id) {
    const n = this.N[id];
    if (!this.isVisible(id) || n.t === 'm') return false;
    if (n.t === 'c' && !n.csi.includes(this.classIdx)) return false;
    if (n.t === 'a') return false; // ascendancy start is fixed
    return this.unlockOk(id);
  }

  /** Edges we may traverse: no ascendancy <-> main tree jumps, no masteries. */
  neighbours(id) {
    const n = this.N[id];
    return n.e.map(String).filter((x) => {
      const m = this.N[x];
      return m && !!m.asc === !!n.asc && m.t !== 'm';
    });
  }

  /** Nodes that would be allocated to reach target (shortest path), or null. */
  pathTo(target) {
    if (this.alloc.has(target) || !this.pathable(target)) return null;
    const prev = new Map();
    const queue = [];
    for (const a of this.alloc) { prev.set(a, null); queue.push(a); }
    while (queue.length) {
      const cur = queue.shift();
      if (cur === target) break;
      for (const nb of this.neighbours(cur)) {
        if (prev.has(nb) || !this.pathable(nb)) continue;
        // multiple-choice options are leaves: only enter one if it is the target
        if (this.N[nb].mco && nb !== target) continue;
        prev.set(nb, cur);
        queue.push(nb);
      }
    }
    if (!prev.has(target)) return null;
    const path = [];
    for (let c = target; c && !this.alloc.has(c); c = prev.get(c)) path.push(c);
    return path.reverse();
  }

  allocate(target) {
    const path = this.pathTo(target);
    if (!path) return false;
    for (const id of path) {
      const n = this.N[id];
      if (n.mco) for (const o of [...this.alloc]) if (this.N[o].mco && this.N[o].mcp === n.mcp) this.alloc.delete(o);
      this.alloc.add(id);
      if (n.attr && !this.attrChoice.has(id)) this.attrChoice.set(id, this.defaultAttr());
    }
    this._prune();
    this._changed();
    return true;
  }

  /** Nodes that would be removed if id were deallocated. */
  removalSet(id) {
    if (!this.alloc.has(id) || id === this.startId() || id === this.ascStartId()) return [];
    const keep = this._reachable(new Set([id]));
    return [...this.alloc].filter((x) => !keep.has(x));
  }

  deallocate(id) {
    const rm = this.removalSet(id);
    for (const x of rm) { this.alloc.delete(x); this.attrChoice.delete(x); this.variantChoice.delete(x); }
    this._changed();
    return rm.length > 0;
  }

  _reachable(excluded = new Set()) {
    const roots = [this.startId(), this.ascStartId()].filter(Boolean);
    const seen = new Set(roots);
    const st = [...roots];
    while (st.length) {
      const cur = st.pop();
      for (const nb of this.neighbours(cur)) {
        if (!seen.has(nb) && this.alloc.has(nb) && !excluded.has(nb)) { seen.add(nb); st.push(nb); }
      }
    }
    return seen;
  }

  _prune() {
    const keep = this._reachable();
    for (const x of [...this.alloc]) if (!keep.has(x) || !this.unlockOk(x)) this.alloc.delete(x);
  }

  defaultAttr() {
    const c = this.cls;
    const best = Math.max(c.str, c.dex, c.int);
    return c.str === best ? 'str' : c.dex === best ? 'dex' : 'int';
  }

  cycleChoice(id) {
    const n = this.N[id];
    if (!this.alloc.has(id)) return false;
    if (n.attr) {
      const order = ['str', 'dex', 'int'];
      const cur = this.attrChoice.get(id) || this.defaultAttr();
      this.attrChoice.set(id, order[(order.indexOf(cur) + 1) % 3]);
    } else if (n.var) {
      this.variantChoice.set(id, ((this.variantChoice.get(id) ?? 0) + 1) % n.var.length);
    } else return false;
    this._changed();
    return true;
  }

  /** Playable classes (those with ascendancies in this data) that start at a class-start node. */
  startClasses(id) {
    const n = this.N[id];
    return (n.csi || []).filter((i) => this.tree.classes[i].asc.length);
  }

  /** "Shadow / Monk" for the start node GGG's data calls "SIX". */
  startLabel(id) {
    return this.startClasses(id).map((i) => this.tree.classes[i].name).join(' / ') || this.N[id].n;
  }

  /** Name/stats shown and used for a node, after class/ascendancy overrides and choices. */
  effective(id) {
    const n = this.N[id];
    if (n.t === 'c') return { name: this.startLabel(id), stats: [], icon: '', flavour: null, skill: null, variant: null, overridden: false };
    let sk = n;
    const op = this.asc?.op?.[id] ?? this.cls.op?.[id];
    if (op != null && this.tree.overrides[op]) sk = this.tree.overrides[op];
    if (n.attr && this.alloc.has(id)) sk = this.tree.overrides[ATTR_OVERRIDE[this.attrChoice.get(id) || this.defaultAttr()]];
    let stats = sk.s || [];
    let variant = null;
    if (n.var) {
      const vi = this.variantChoice.get(id) ?? 0;
      variant = n.var[vi];
      stats = [...stats, ...variant.s];
    }
    return { name: sk.n, stats, icon: sk.ic || n.ic, flavour: sk.fl, skill: sk.sk, variant, overridden: sk !== n };
  }

  modsFor(id) {
    const e = this.effective(id);
    const key = id + '|' + e.stats.join('\u0001');
    if (!this._modCache.has(key)) {
      this._modCache.set(key, parseStats(e.stats).map((m) => ({ ...m, node: id, nodeName: e.name })));
    }
    return this._modCache.get(key);
  }

  allMods(extraIds = [], withoutIds = new Set()) {
    const out = [];
    for (const id of this.alloc) if (!withoutIds.has(id)) out.push(...this.modsFor(id));
    for (const id of extraIds) if (!this.alloc.has(id)) out.push(...this.modsFor(id));
    return out;
  }

  points() {
    let main = 0, asc = 0, granted = 0;
    for (const id of this.alloc) {
      const n = this.N[id];
      if (n.t === 'c' || n.t === 'a' || n.free) continue;
      if (n.asc) asc++; else main++;
      if (n.gpp) granted += n.gpp;
    }
    const base = this.pointBudget ?? MAX_POINTS;
    return { main, asc, maxMain: base + granted, maxAsc: MAX_ASC_POINTS };
  }

  /** Class base attributes plus the tree's; extraMods (quest rewards, gear) are added on top. */
  attributes(extraMods = []) {
    const a = { str: this.cls.str, dex: this.cls.dex, int: this.cls.int };
    for (const m of extraMods) {
      if (m.stat !== 'attr') continue;
      if (m.attr === 'all') { a.str += m.value; a.dex += m.value; a.int += m.value; } else a[m.attr] += m.value;
    }
    for (const id of this.alloc) {
      for (const m of this.modsFor(id)) {
        if (m.stat !== 'attr') continue;
        if (m.attr === 'all') { a.str += m.value; a.dex += m.value; a.int += m.value; } else a[m.attr] += m.value;
      }
    }
    return a;
  }

  _changed() {
    this._updateAscShift();
    this.groupsWithAlloc = new Set([...this.alloc].map((id) => this.N[id].g));
    this.onChange?.();
  }

  serialize() {
    const o = {
      v: 1, c: this.classIdx, a: this.ascId,
      n: [...this.alloc].map(Number),
      at: Object.fromEntries([...this.attrChoice].map(([k, v]) => [k, v[0]])),
      vr: Object.fromEntries(this.variantChoice),
    };
    return o;
  }

  load(o) {
    if (!o || o.v !== 1) return false;
    this.classIdx = o.c;
    this.ascId = o.a;
    this.alloc = new Set((o.n || []).map(String).filter((id) => this.N[id]));
    this.alloc.add(this.startId());
    const as = this.ascStartId();
    if (as) this.alloc.add(as);
    const full = { s: 'str', d: 'dex', i: 'int' };
    this.attrChoice = new Map(Object.entries(o.at || {}).map(([k, v]) => [k, full[v] || 'str']));
    this.variantChoice = new Map(Object.entries(o.vr || {}).map(([k, v]) => [k, +v]));
    this._prune();
    this._changed();
    return true;
  }
}

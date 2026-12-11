// Canvas renderer for the passive tree: pan, zoom, hover, click.

const ATLASES = ['skills', 'skills-disabled', 'frame', 'jewel', 'group-background', 'mastery-effect-active', 'mastery-effect-disabled', 'background'];
// World size of a sprite = atlas pixels * SPRITE_SCALE (atlases are stored at half size)
const SPRITE_SCALE = 2;
// Ascendancy art circle: start node sits on the rim, 1332 from the centre (|asc.off| in the export)
const ASC_ART_SIZE = 2 * 1332 * 1.06;
// Ring around the centre; the six class starts sit on it at radius ~1466
const MAIN_CIRCLE_SIZE = 3300;

async function loadAtlas(name) {
  const meta = await (await fetch(`assets/${name}.json`)).json();
  const img = new Image();
  img.src = `assets/${meta.meta.image}`;
  await img.decode();
  const frames = {};
  for (const [k, v] of Object.entries(meta.frames)) frames[k] = v.frame;
  return { img, frames };
}

export class TreeView {
  constructor(canvas, tree, build) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.tree = tree;
    this.build = build;
    this.N = tree.nodes;
    this.scale = 0.05;
    this.ox = 0; this.oy = 0;
    this.hover = null;
    this.preview = new Set();     // nodes on the hover path
    this.removePreview = new Set();
    this.highlight = new Set();   // search matches
    this.atlas = {};
    this._dirty = true;
    this._edges = this._buildEdges();
    this._grid = this._buildGrid();
  }

  async init() {
    const loaded = await Promise.all(ATLASES.map(loadAtlas));
    ATLASES.forEach((n, i) => { this.atlas[n] = loaded[i]; });
    this.bgPattern = this.ctx.createPattern(this.atlas.background.img, 'repeat');
    this._bindEvents();
    new ResizeObserver(() => this.resize()).observe(this.cv.parentElement);
    this.resize();
    const loop = () => { if (this._dirty) { this._dirty = false; this.draw(); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  invalidate() { this._dirty = true; }

  resize() {
    const r = this.cv.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
    this.cv.style.width = r.width + 'px';
    this.cv.style.height = r.height + 'px';
    this.dpr = dpr;
    this.w = r.width; this.h = r.height;
    this.invalidate();
  }

  centerOn(x, y, scale) {
    if (scale) this.scale = scale;
    this.ox = this.w / 2 - x * this.scale;
    this.oy = this.h / 2 - y * this.scale;
    this.invalidate();
  }

  fitAll() {
    const [x0, y0, x1, y1] = this.tree.bounds;
    const s = Math.min(this.w / (x1 - x0), this.h / (y1 - y0)) * 0.95;
    this.centerOn((x0 + x1) / 2, (y0 + y1) / 2, s);
  }

  /** Zoom so the given nodes fill most of the view. */
  fitNodes(ids, fill = 0.7) {
    const ps = ids.filter((id) => this.N[id]).map((id) => this.build.pos(id));
    if (!ps.length) return;
    const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const s = Math.min(0.5, (this.w * fill) / Math.max(400, x1 - x0), (this.h * fill) / Math.max(400, y1 - y0));
    this.centerOn((x0 + x1) / 2, (y0 + y1) / 2, s);
  }

  /** Zoom to the centre circle, where the selected ascendancy is drawn. */
  fitAscendancy() {
    this.centerOn(0, 0, Math.min(0.5, (Math.min(this.w, this.h) * 0.9) / ASC_ART_SIZE));
  }

  /** Load assets/background-<class>.json (ascendancy art) on demand. */
  _classArt(className) {
    const key = 'background-' + className.toLowerCase();
    if (this.atlas[key] !== undefined) return this.atlas[key];
    this.atlas[key] = null;
    loadAtlas(key).then((a) => { this.atlas[key] = a; this.invalidate(); }).catch(() => {});
    return null;
  }

  toWorld(sx, sy) { return [(sx - this.ox) / this.scale, (sy - this.oy) / this.scale]; }

  // ---------- precomputation ----------
  _buildEdges() {
    const edges = [];
    const seen = new Set();
    for (const [id, n] of Object.entries(this.N)) {
      if (n.t === 'm') continue;
      for (const o of n.e) {
        const oid = String(o);
        const m = this.N[oid];
        if (!m || m.t === 'm' || !!m.asc !== !!n.asc) continue;
        const key = id < oid ? id + '-' + oid : oid + '-' + id;
        if (seen.has(key)) continue;
        seen.add(key);
        if (n.hc || m.hc) continue;
        let arc = null;
        const hint = (n.cv || []).find((c) => c[0] === o) || (m.cv || []).find((c) => String(c[0]) === id);
        if (hint) arc = [hint[1], hint[2]];
        else if (n.g === m.g && n.o === m.o && n.o > 0) arc = this.tree.groups[n.g];
        edges.push({ a: id, b: oid, arc });
      }
    }
    return edges;
  }

  _buildGrid() {
    const cell = 400;
    const grid = new Map();
    for (const [id, n] of Object.entries(this.N)) {
      if (n.t === 'm') continue;
      const k = Math.floor(n.x / cell) + ',' + Math.floor(n.y / cell);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(id);
    }
    return { cell, grid };
  }

  nodeAt(sx, sy) {
    const [wx, wy] = this.toWorld(sx, sy);
    const { cell, grid } = this._grid;
    const cx = Math.floor(wx / cell), cy = Math.floor(wy / cell);
    let best = null, bestD = Infinity;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const id of grid.get(cx + i + ',' + (cy + j)) || []) {
        const n = this.N[id];
        if (n.asc || !this.build.isVisible(id)) continue;
        const d = Math.hypot(n.x - wx, n.y - wy);
        const r = Math.max(this.radius(n), 8 / this.scale);
        if (d < r && d < bestD) { best = id; bestD = d; }
      }
    }
    for (const id of this.build.ascNodes[this.build.nodeAsc] || []) {
      const [x, y] = this.build.pos(id);
      const d = Math.hypot(x - wx, y - wy);
      const r = Math.max(this.radius(this.N[id]), 8 / this.scale);
      if (d < r && d < bestD) { best = id; bestD = d; }
    }
    return best;
  }

  radius(n) {
    switch (n.t) {
      case 'k': return 109;
      case 'n': return n.asc ? 100 : 76;
      case 'j': return 76;
      case 'c': return 90;
      case 'a': return 45;
      default: return n.asc ? 80 : 51;
    }
  }

  // ---------- drawing ----------
  draw() {
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#07080a';
    ctx.fillRect(0, 0, this.w, this.h);
    if (this.bgPattern) {
      ctx.save(); ctx.globalAlpha = 0.35; ctx.fillStyle = this.bgPattern; ctx.fillRect(0, 0, this.w, this.h); ctx.restore();
    }
    ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, dpr * this.ox, dpr * this.oy);
    const [vx0, vy0] = this.toWorld(-200, -200);
    const [vx1, vy1] = this.toWorld(this.w + 200, this.h + 200);
    const B = this.build;
    const inViewXY = (x, y) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    const inView = (n) => inViewXY(n.x, n.y);

    // class start circle
    const gb = this.atlas['group-background'];
    if (gb) {
      const f = gb.frames['startNode:MainCircle'];
      const s = MAIN_CIRCLE_SIZE;
      ctx.globalAlpha = 0.6;
      ctx.drawImage(gb.img, f.x, f.y, f.w, f.h, -s / 2, -s / 2, s, s);
      ctx.globalAlpha = 1;
    }

    // selected ascendancy's art in the centre circle
    const asc = B.asc;
    if (asc) {
      const art = this._classArt(B.cls.name);
      const f = art?.frames[`class${B.cls.name}:Class${asc.idx}`];
      if (f) {
        const s = ASC_ART_SIZE;
        ctx.save();
        ctx.beginPath(); ctx.arc(0, 0, s / 2, 0, Math.PI * 2); ctx.clip();
        ctx.globalAlpha = 0.85;
        ctx.drawImage(art.img, f.x, f.y, f.w, f.h, -s / 2, -s / 2, s, s);
        ctx.restore();
        ctx.strokeStyle = '#6b5530'; ctx.lineWidth = 12;
        ctx.beginPath(); ctx.arc(0, 0, s / 2, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // mastery patterns behind clusters (lit when any node of the group is allocated)
    const showIcons = this.scale > 0.035;
    if (showIcons) {
      for (const [id, n] of Object.entries(this.N)) {
        if (n.t !== 'm' || !n.ae || !B.isVisible(id) || !inView(n)) continue;
        const lit = B.groupsWithAlloc.has(n.g);
        const at = this.atlas[lit ? 'mastery-effect-active' : 'mastery-effect-disabled'];
        const f = at.frames[(lit ? 'masteryEffectActive:' : 'masteryEffectInactive:') + n.ae];
        if (!f) continue;
        const w = f.w * SPRITE_SCALE, h = f.h * SPRITE_SCALE;
        ctx.globalAlpha = lit ? 0.9 : 0.35;
        ctx.drawImage(at.img, f.x, f.y, f.w, f.h, n.x - w / 2, n.y - h / 2, w, h);
      }
      ctx.globalAlpha = 1;
    }

    // edges
    const lw = Math.max(6, 1.2 / this.scale);
    const layers = { normal: [], path: [], active: [], remove: [] };
    for (const e of this._edges) {
      if (!B.isVisible(e.a) || !B.isVisible(e.b)) continue;
      const pa = B.pos(e.a), pb = B.pos(e.b);
      if (!inViewXY(pa[0], pa[1]) && !inViewXY(pb[0], pb[1])) continue;
      const aa = B.alloc.has(e.a), ba = B.alloc.has(e.b);
      let layer = 'normal';
      if (aa && ba) layer = (this.removePreview.has(e.a) || this.removePreview.has(e.b)) ? 'remove' : 'active';
      else if ((aa || this.preview.has(e.a)) && (ba || this.preview.has(e.b))) layer = 'path';
      layers[layer].push(e);
    }
    const style = { normal: ['#3a3328', lw], path: ['#7fd1ff', lw * 1.6], active: ['#e2b866', lw * 1.8], remove: ['#d9534f', lw * 1.8] };
    for (const name of ['normal', 'path', 'active', 'remove']) {
      ctx.strokeStyle = style[name][0];
      ctx.lineWidth = style[name][1];
      ctx.beginPath();
      for (const e of layers[name]) this._edgePath(e);
      if (name === 'active') {
        // link from your class start to the ascendancy start in the centre
        const cs = B.startId(), as = B.ascStartId();
        if (cs && as) { const p1 = B.pos(cs), p2 = B.pos(as); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); }
      }
      ctx.stroke();
    }

    // nodes
    const sk = this.atlas.skills, skd = this.atlas['skills-disabled'], fr = this.atlas.frame;
    for (const [id, n] of Object.entries(this.N)) {
      if (n.t === 'm' || !B.isVisible(id)) continue;
      const [x, y] = B.pos(id);
      if (!inViewXY(x, y)) continue;
      const alloc = B.alloc.has(id);
      const onPath = this.preview.has(id);
      const removing = this.removePreview.has(id);
      if (!showIcons) {
        ctx.fillStyle = alloc ? '#e2b866' : onPath ? '#7fd1ff' : n.t === 'k' ? '#9b7bd1' : n.t === 'n' ? '#8a7a5a' : '#4b453a';
        const r = n.t === 'k' || n.t === 'n' ? 80 : 50;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      const eff = B.effective(id);
      // icon
      if (n.t !== 'c' && n.t !== 'a' && n.t !== 'j') {
        const kind = n.t === 'k' ? 'keystone' : (n.t === 'n' || n.nt) ? 'notable' : 'normal';
        const at = alloc || onPath ? sk : skd;
        const f = at.frames[`${kind}${alloc || onPath ? 'Active' : 'Inactive'}:${eff.icon}`]
          || at.frames[`${kind}${alloc || onPath ? 'Active' : 'Inactive'}:${n.ic}`];
        if (f) {
          const w = f.w * SPRITE_SCALE, h = f.h * SPRITE_SCALE;
          ctx.drawImage(at.img, f.x, f.y, f.w, f.h, x - w / 2, y - h / 2, w, h);
        }
      }
      // frame
      const state = alloc ? 'Allocated' : onPath ? 'CanAllocate' : 'Unallocated';
      let fk;
      if (n.t === 'a') fk = 'AscendancyStartNode';
      else if (n.t === 'k') fk = 'KeystoneFrame' + state;
      else if (n.t === 'j') fk = 'JewelFrame' + state;
      else if (n.asc) fk = (n.mc || n.mco ? 'AscendancyFrameMultichoice' : (n.t === 'n' ? 'AscendancyFrameNotable' : 'AscendancyFrameNormal')) + state;
      else if (n.uc && n.uc.ascendancy) fk = (n.t === 'n' ? 'OracleFrameNotable' : 'OracleFrame') + state;
      else if (n.t === 'n') fk = 'NotableFrame' + state;
      else if (n.t === 'c') fk = null;
      else fk = alloc ? 'PSSkillFrameActive' : onPath ? 'PSSkillFrameHighlighted' : 'PSSkillFrame';
      const f = fk && fr.frames['frame:' + fk];
      if (f) {
        const w = f.w * SPRITE_SCALE, h = f.h * SPRITE_SCALE;
        ctx.drawImage(fr.img, f.x, f.y, f.w, f.h, x - w / 2, y - h / 2, w, h);
      }
      if (n.t === 'c') {
        ctx.strokeStyle = n.csi.includes(B.classIdx) ? '#e2b866' : '#4b453a';
        ctx.lineWidth = 14;
        ctx.beginPath(); ctx.arc(x, y, 90, 0, Math.PI * 2); ctx.stroke();
      }
      if (removing) {
        ctx.strokeStyle = '#d9534f'; ctx.lineWidth = 14;
        ctx.beginPath(); ctx.arc(x, y, this.radius(n) * 1.05, 0, Math.PI * 2); ctx.stroke();
      }
    }

    // search highlights and hover ring (drawn at screen-constant width)
    ctx.lineWidth = 3 / this.scale;
    ctx.strokeStyle = '#ffe14d';
    for (const id of this.highlight) {
      const n = this.N[id];
      const [x, y] = B.pos(id);
      if (!B.isVisible(id) || !inViewXY(x, y)) continue;
      ctx.beginPath(); ctx.arc(x, y, this.radius(n) * 1.25 + 6 / this.scale, 0, Math.PI * 2); ctx.stroke();
    }
    if (this.hover) {
      const n = this.N[this.hover];
      const [x, y] = B.pos(this.hover);
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, y, this.radius(n) * 1.15 + 3 / this.scale, 0, Math.PI * 2); ctx.stroke();
    }

    // class names at the six shared start positions (screen-space text, pushed outward from the centre)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fs = Math.round(Math.min(18, Math.max(11, this.scale * 160)));
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    for (const [id, n] of Object.entries(this.N)) {
      if (n.t !== 'c') continue;
      const d = Math.hypot(n.x, n.y) || 1;
      const off = this.radius(n) * this.scale + fs * 1.4;
      const sx = n.x * this.scale + this.ox + (n.x / d) * off;
      const sy = n.y * this.scale + this.oy + (n.y / d) * off;
      if (sx < -100 || sy < -50 || sx > this.w + 100 || sy > this.h + 50) continue;
      const mine = n.csi.includes(B.classIdx);
      const label = B.startLabel(id);
      ctx.lineWidth = 4; ctx.strokeStyle = '#000c';
      ctx.strokeText(label, sx, sy);
      ctx.fillStyle = mine ? '#e2b866' : '#b9b0a0';
      ctx.fillText(label, sx, sy);
    }
  }

  _edgePath(e) {
    const { ctx } = this;
    const B = this.build;
    const [ax, ay] = B.pos(e.a), [bx, by] = B.pos(e.b);
    if (!e.arc) { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); return; }
    const shift = this.N[e.a].asc ? B.ascShift : [0, 0];
    const cx = e.arc[0] + shift[0], cy = e.arc[1] + shift[1];
    const r = Math.hypot(ax - cx, ay - cy);
    let a1 = Math.atan2(ay - cy, ax - cx);
    let a2 = Math.atan2(by - cy, bx - cx);
    let d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    ctx.moveTo(ax, ay);
    ctx.arc(cx, cy, r, a1, a1 + d, d < 0);
  }

  // ---------- input ----------
  _bindEvents() {
    const cv = this.cv;
    let drag = null;
    cv.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const rect = cv.getBoundingClientRect();
      const sx = ev.clientX - rect.left, sy = ev.clientY - rect.top;
      const [wx, wy] = this.toWorld(sx, sy);
      const f = Math.exp(-ev.deltaY * 0.0015);
      this.scale = Math.min(0.6, Math.max(0.012, this.scale * f));
      this.ox = sx - wx * this.scale;
      this.oy = sy - wy * this.scale;
      this.invalidate();
    }, { passive: false });
    cv.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      drag = { x: ev.clientX, y: ev.clientY, ox: this.ox, oy: this.oy, moved: false };
      cv.setPointerCapture(ev.pointerId);
    });
    cv.addEventListener('pointermove', (ev) => {
      const rect = cv.getBoundingClientRect();
      if (drag) {
        const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) { this.ox = drag.ox + dx; this.oy = drag.oy + dy; this.invalidate(); return; }
      }
      const id = this.nodeAt(ev.clientX - rect.left, ev.clientY - rect.top);
      if (id !== this.hover) {
        this.hover = id;
        this.onHover?.(id, ev);
        this.invalidate();
      } else if (id) this.onHoverMove?.(ev);
    });
    cv.addEventListener('pointerup', (ev) => {
      if (drag && !drag.moved && this.hover) this.onClick?.(this.hover, ev);
      drag = null;
    });
    cv.addEventListener('pointerleave', () => { if (!drag && this.hover) { this.hover = null; this.onHover?.(null); this.invalidate(); } });
    cv.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (this.hover) this.onRightClick?.(this.hover, ev);
    });
  }
}

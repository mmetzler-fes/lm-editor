// Struktogramm / PAP als draw.io-Zeichnung (mxfile) aus echten Elementen: PAP mit Symbolen und angeschlossenen
// Pfeilen, Struktogramm als verschachtelte Kästen – beides lässt sich in draw.io weiterbearbeiten.
// Lage der Teile: struktur-core.js (strukturParts), Maße dort in cm.

import { ST_TYPES, strukturParts, stTextW, stUntil } from './struktur-core.js';

const U = 100 / 2.54; // draw.io: 100 Einheiten je Zoll
const MARGIN = 40;
const u = (v) => Math.round(v * U * 100) / 100;
const px = (v) => Math.round((v * U + MARGIN) * 100) / 100;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
const FONT = 'html=0;whiteSpace=wrap;fontFamily=Liberation Sans;fontSize=14;fontColor=#111111;strokeColor=#111111;';
const geo = (x, y, w, h) => `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`;
const vertex = (id, text, style, g, parent = '1') => `<mxCell id="${esc(id)}" value="${esc(text)}" style="${esc(style + FONT)}" vertex="1" parent="${esc(parent)}">${g}</mxCell>`;
const point = (x, y, as = '') => `<mxPoint x="${x}" y="${y}"${as ? ` as="${as}"` : ''}/>`;
const heading = (titles) => titles.map((t, i) => vertex(`title${i}`, t.text, 'text;align=left;verticalAlign=middle;fontStyle=1;strokeColor=none;fillColor=none;', geo(px(t.x + 0.1), px(t.y), u(Math.max(4, stTextW(t.text) * 1.4)), u(0.65))).replace('strokeColor=#111111;', '')).join('');

/** Struktogramm: verschachtelt – wer eine Schleife verschiebt, nimmt ihren Inhalt mit. */
function nsdCells({ titles, cells }) {
  return heading(titles) + cells.map((c) => {
    const parent = c.parent?.id || '1';
    // Lage im Behälter, sonst auf der Seite
    const X = (v) => (c.parent ? u(v - c.parent.x) : px(v));
    const Y = (v) => (c.parent ? u(v - c.parent.y) : px(v));
    const L = (id, x1, y1, x2, y2) => `<mxCell id="${id}" style="endArrow=none;html=0;strokeColor=#111111;" edge="1" parent="${parent}"><mxGeometry relative="1" as="geometry">${point(X(x1), Y(y1), 'sourcePoint')}${point(X(x2), Y(y2), 'targetPoint')}</mxGeometry></mxCell>`;
    if (c.x1 !== undefined) return L(c.id, c.x1, c.y1, c.x2, c.y2);
    const g = geo(X(c.x), Y(c.y), u(c.w), u(c.h));
    if (c.plain) return vertex(c.id, c.text, `text;strokeColor=none;fillColor=none;align=${c.align || 'center'};verticalAlign=middle;spacing=0;`, g, parent).replace(/(;spacing=0;.*?)strokeColor=#111111;/, '$1');
    const style = c.box ? `rounded=0;container=1;collapsible=0;recursiveResize=0;verticalAlign=${c.valign || 'top'};spacingTop=3;spacingBottom=3;`
      : c.dash ? 'rounded=0;dashed=1;' : c.type === 'sub' ? `shape=process;size=${Math.round((0.25 / c.w) * 1000) / 1000};` : c.type === 'exit' ? 'rounded=0;spacingLeft=18;' : 'rounded=0;';
    return vertex(c.id, c.text, style, g, parent)
      + (c.type === 'exit' ? L(`${c.id}a`, c.x + 0.5, c.y, c.x, c.y + c.h / 2) + L(`${c.id}b`, c.x, c.y + c.h / 2, c.x + 0.5, c.y + c.h) : '');
  }).join('');
}

const END = 'rounded=1;arcSize=50;';
const SHAPES = { cmd: 'rounded=0;', slot: 'rounded=0;dashed=1;', if: 'rhombus;', case: 'rhombus;', while: 'rhombus;', repeat: 'rhombus;', sub: 'shape=process;size=0.07;', exit: END,
  io: `shape=parallelogram;perimeter=parallelogramPerimeter;fixedSize=1;size=${u(0.45)};`, for: `shape=hexagon;perimeter=hexagonPerimeter2;fixedSize=1;size=${u(0.45)};` };
const SPOT = 'ellipse;aspect=fixed;';

/** Programmablaufplan: Symbole und Verbindungen. Offenes Ende: { id, side, pts, label, at } – `at` Mitte der Beschriftung. */
function papCells({ titles, parts, geo: G }) {
  const nodes = [];
  const edges = [];
  const add = (key, text, style) => { const g = G[key]; const pad = style === 'rhombus;' ? Math.round(u((g.w - (g.w - 0.9) / 1.5) / 2 - 0.1)) : 0; nodes.push(vertex(`n-${key}`, text, pad ? `${style}spacingLeft=${pad};spacingRight=${pad};` : style, geo(px(g.x), px(g.y), u(g.w), u(g.h)))); };
  const from = (key) => { const g = G[key]; return { b: [g.cx, g.y + g.h], l: [g.x, g.y + g.h / 2], r: [g.x + g.w, g.y + g.h / 2] }; };
  const EXIT = { b: 'exitX=0.5;exitY=1;', l: 'exitX=0;exitY=0.5;', r: 'exitX=1;exitY=0.5;' };
  const link = (ends, key) => ends.forEach((e) => {
    const start = from(e.key)[e.side];
    const goal = [G[key].cx, G[key].y];
    // Nur die Ecken: Punkte auf gerader Strecke weglassen
    const all = [start, ...e.pts, goal].filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 0.01);
    const bend = all.slice(1, -1).filter((p, i) => { const [a, b] = [all[i], all[i + 2]]; return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 0.001; });
    const id = `e${edges.length + 1}`;
    edges.push(`<mxCell id="${id}" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=0;endArrow=block;endFill=1;endSize=5;strokeColor=#111111;${EXIT[e.side]}exitDx=0;exitDy=0;entryX=0.5;entryY=0;entryDx=0;entryDy=0;" edge="1" parent="1" source="${esc(`n-${e.key}`)}" target="${esc(`n-${key}`)}"><mxGeometry relative="1" as="geometry">${bend.length ? `<Array as="points">${bend.map((p) => point(px(p[0]), px(p[1]))).join('')}</Array>` : ''}</mxGeometry></mxCell>`
      + (e.label ? `<mxCell id="${id}t" value="${esc(e.label)}" style="edgeLabel;html=0;align=center;verticalAlign=middle;resizable=0;labelBackgroundColor=none;fontFamily=Liberation Sans;fontSize=14;fontColor=#111111;" vertex="1" connectable="0" parent="${id}"><mxGeometry x="-1" relative="1" as="geometry">${point(u(e.at[0] - start[0]), u(e.at[1] - start[1]), 'offset')}</mxGeometry></mxCell>` : ''));
  });
  const seq = (list, ends, loops) => {
    let first = null;
    let open = ends;
    for (const n of list) { const r = one(n, open, loops); first ||= r.first; open = r.ends; }
    return { first, ends: open };
  };
  const half = (s) => stTextW(s) / 2;
  const via = (ends, ...pts) => ends.map((e) => ({ ...e, pts: [...e.pts, ...pts] }));
  // Übergangsstelle hinter einer Schleife, die ein Aussprung verlässt
  const landing = (n, g) => {
    if (!g.letter) return [];
    const key = `${n.id}#`;
    G[key] = { cx: g.cx - 1.1, x: g.cx - 1.4, y: g.yE - 0.3, w: 0.6, h: 0.6 };
    add(key, g.letter, SPOT);
    return [{ key, side: 'r', pts: [[g.cx, g.yE]] }];
  };
  const one = (n, ends, loops) => {
    if (n.type === 'slot' && n.children.length) return seq(n.children, ends, loops);
    const g = G[n.id];
    const ym = g.y + g.h / 2;
    if (n.type === 'repeat') {
      const body = seq(n.children, ends, loops + 1);
      add(n.id, n.text, SHAPES.repeat);
      link(body.ends, n.id);
      const [again, done] = stUntil(n.text) ? ['nein', 'ja'] : ['ja', 'nein'];
      link([{ key: n.id, side: 'l', pts: [[g.back, ym], [g.back, g.yBack], [g.cx, g.yBack]], label: again, at: [g.x - 0.1 - half(again), ym - 0.26] }], body.first || n.id);
      return { first: body.first || n.id, ends: [{ key: n.id, side: 'b', pts: [], label: done, at: [g.cx + 0.2 + half(done), g.y + g.h + 0.22] }, ...landing(n, g)] };
    }
    if (g.spot) {
      add(n.id, g.spot, SPOT);
      if (n.text.trim()) nodes.push(vertex(`n-${n.id}t`, n.text, 'text;align=left;verticalAlign=middle;spacing=0;fillColor=none;', geo(px(g.x + 0.72), px(g.y + 0.3 - Math.max(0.6, g.noteH) / 2), u(g.noteW), u(Math.max(0.6, g.noteH)))).replace('strokeColor=#111111;', 'strokeColor=none;'));
      link(ends, n.id);
      return { first: n.id, ends: [] };
    }
    add(n.id, n.text, SHAPES[n.type]);
    link(ends, n.id);
    if (n.type === 'exit') return { first: n.id, ends: [] };
    if (ST_TYPES[n.type].cases) {
      const out = n.branches.flatMap((b, i) => {
        const start = n.type === 'if'
          ? { key: n.id, side: i ? 'r' : 'l', pts: [[g.xs[i], ym]], label: b.label, at: [i ? g.x + g.w + 0.1 + half(b.label) : g.x - 0.1 - half(b.label), ym - 0.26] }
          : { key: n.id, side: 'b', pts: [[g.cx, g.y0], [g.xs[i], g.y0]], label: b.label, at: [g.xs[i] + 0.15 + half(b.label), g.y0 + 0.29] };
        return via(seq(b.children, [start], loops).ends, [g.xs[i], g.yEnd], [g.cx, g.yEnd]);
      });
      return { first: n.id, ends: out };
    }
    if (ST_TYPES[n.type].kids && n.type !== 'slot') {
      const [go, done] = n.type === 'for' ? ['weiter', 'fertig'] : ['ja', 'nein'];
      const body = seq(n.children, [{ key: n.id, side: 'b', pts: [], label: go, at: [g.cx + 0.2 + half(go), g.y + g.h + 0.25] }], loops + 1);
      link(via(body.ends, [g.cx, g.yK], [g.back, g.yK], [g.back, g.yBack], [g.cx, g.yBack]), n.id);
      return { first: n.id, ends: [{ key: n.id, side: 'r', pts: [[g.right, ym], [g.right, g.yE], [g.cx, g.yE]], label: done, at: [g.x + g.w + 0.1 + half(done), ym - 0.26] }, ...landing(n, g)] };
    }
    return { first: n.id, ends: [{ key: n.id, side: 'b', pts: [] }] };
  };
  for (const p of parts) {
    const [start, end] = [`${p.id}#start`, `${p.id}#end`];
    add(start, 'Start', END);
    const { ends } = seq(p.tree, [{ key: start, side: 'b', pts: [] }], 0);
    if (ends.length) { add(end, 'Ende', END); link(ends, end); }
  }
  return heading(titles) + edges.join('') + nodes.join('');
}

/** Die gerade gewählte Ansicht (state.view) als mxfile. */
export function strukturDrawio(state) {
  const parts = strukturParts(state);
  const body = parts.st.view === 'pap' ? papCells(parts) : nsdCells(parts);
  const name = parts.st.title || (parts.st.view === 'pap' ? 'Programmablaufplan' : 'Struktogramm');
  return `<mxfile host="LearningModules"><diagram id="lm" name="${esc(name)}"><mxGraphModel grid="1" gridSize="5" guides="1" tooltips="1" connect="1" arrows="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${body}</root></mxGraphModel></diagram></mxfile>`;
}

// ==================== ZEICHNUNG (draw.io) ====================
//
// Antwort als Zeichnung, z. B. ein ER-Modell: Die Lehrkraft legt eine Vorlage an (preset.template),
// der Schüler zeichnet darin weiter (state.drawing). Beides ist ein draw.io-SVG mit eingebetteter
// Zeichnung ({ src: data:image/svg+xml;base64,…, w, h }) – es öffnet sich wieder mit allen Elementen.
// In der Klassenarbeit bewertet die Lehrkraft die Zeichnung (Ergebnisansicht).

import { h } from './labs.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

export function mount(el, { state, mode, onChange, say = () => {}, exam = false }) {
  const teacher = mode === 'teacher';
  let st = clone(state) || {};
  const changed = () => onChange?.(getState());
  el.classList.add('lab-drawing');

  const pic = h('div', { class: 'drw-pic' });
  const bar = h('div', { class: 'lab-row drw-bar' });
  const solBox = h('div', { class: 'drw-solution' });
  el.replaceChildren(bar, pic, solBox);

  const current = () => (teacher ? st.template : st.drawing || st.template) || null;

  async function open(which = teacher ? 'template' : 'drawing') {
    const { editInDrawio, drawioAvailable, drawioModelOf, svgTextOf } = await import('../editor/drawio.js');
    if (!drawioAvailable()) { say('draw.io ist auf diesem Server nicht eingerichtet.'); return; }
    const start = which === 'solution' ? st.solution || st.template : which === 'template' ? st.template : current();
    // Vorlage als data: oder als Datei auf dem Server (die KI-Schnittstelle legt Bilder als Datei ab).
    let svgText = null;
    if (start?.src?.startsWith('data:')) svgText = svgTextOf(start.src);
    else if (start?.src) { try { const r = await fetch(start.src, { credentials: 'same-origin' }); if (r.ok) svgText = await r.text(); } catch (_) { /* ohne Vorlage */ } }
    const model = svgText ? drawioModelOf(svgText) : null;
    const res = await editInDrawio({ model, title: teacher ? (which === 'solution' ? 'Musterlösung' : 'Vorlage') : 'Meine Zeichnung', page: { landscape: false } });
    if (!res?.src) return;
    const picture = { src: res.src, w: Math.round(res.widthPx || 600), h: Math.round(res.heightPx || 400) };
    st[which] = picture;
    paint();
    changed();
  }

  function paint() {
    const p = current();
    pic.replaceChildren(p?.src
      ? h('img', { src: p.src, alt: teacher ? 'Vorlage der Zeichnung' : 'Zeichnung', style: `max-width:100%;width:${Math.min(p.w || 600, 1000)}px` })
      : h('div', { class: 'drw-empty', text: teacher ? 'Noch keine Vorlage – leer beginnen oder „📐 Vorlage zeichnen“.' : 'Noch nichts gezeichnet.' }));
    // replaceChildren macht aus null den Text „null“ – leere Knöpfe vorher herausfiltern.
    bar.replaceChildren(...[
      h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: () => open() }, teacher ? '📐 Vorlage zeichnen' : '📐 In draw.io zeichnen'),
      !teacher && st.drawing ? h('button', { type: 'button', class: 'lab-btn', title: 'Eigene Zeichnung verwerfen und mit der Vorlage neu beginnen', onclick: () => {
        if (!confirm('Eigene Zeichnung verwerfen und mit der Vorlage neu beginnen?')) return;
        delete st.drawing; paint(); changed();
      } }, '↺ Vorlage') : null,
      teacher ? h('button', { type: 'button', class: 'lab-btn', title: 'Musterlösung zeichnen (Schüler sehen sie nur mit 💡)', onclick: () => open('solution') }, st.solution ? '💡 Musterlösung ändern' : '💡 Musterlösung zeichnen') : null,
      teacher && st.template ? h('button', { type: 'button', class: 'lab-btn', onclick: () => { st.template = null; paint(); changed(); } }, 'Vorlage entfernen') : null,
      h('span', { class: 'lab-hint', text: teacher ? 'Bewertet die Lehrkraft (Ergebnisse der Klassenarbeit).' : 'Öffnet draw.io im Vollbild – „Speichern und beenden“ übernimmt die Zeichnung.' }),
    ].filter(Boolean));
    solBox.replaceChildren();
    if (!teacher && !exam && st.solution?.src) {
      const img = h('img', { src: st.solution.src, alt: 'Musterlösung', style: 'max-width:100%', hidden: true });
      solBox.append(h('button', { type: 'button', class: 'lab-btn', onclick: () => { img.hidden = !img.hidden; } }, '💡 Musterlösung'), img);
    }
  }

  function getState() {
    const out = clone(st);
    if (teacher) delete out.drawing;
    else { delete out.solution; delete out.template; }
    return out;
  }
  function setState(next) { st = { ...st, ...(clone(next) || {}) }; paint(); }

  /** Antwort für Durchlauf und Klassenarbeit – die Punkte vergibt die Lehrkraft. */
  function answer(blockId) {
    return {
      moduleId: `lab:${blockId}`, moduleTitle: 'Zeichnung', moduleType: 'drawingAnswer',
      pending: true, isCorrect: false, points: 0,
      userAnswer: st.drawing ? '(Zeichnung)' : '(nichts gezeichnet – nur die Vorlage)',
      drawing: st.drawing || null,
      score: 'wird von der Lehrkraft bewertet', correctAnswer: '',
    };
  }

  paint();
  return { getState, setState, answer, destroy() {} };
}

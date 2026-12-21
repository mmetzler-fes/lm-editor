// Druckbild der Labore: Texte 100-fach mit scale(0.01) (LibreOffice), Indizes im <tspan> mit umgerechnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { svgPrintTexts, labSvg } from '../src/labs/lab-core.js';

test('svgPrintTexts rechnet auch tiefgestellte Indizes um', () => {
  const out = svgPrintTexts('<svg><text x="1" y="2" font-size="0.4">I<tspan dy="0.12" font-size="0.28">1</tspan></text></svg>');
  assert.equal(out, '<svg><text transform="scale(0.01)" x="100" y="200" font-size="40">I<tspan dy="12" font-size="28">1</tspan></text></svg>');
});

test('Zeigerlabor: I_1 kommt im Druckbild mit lesbarem Index an', () => {
  const svg = labSvg({ type: 'lab', lab: 'zeiger', preset: { items: [{ id: 'i', name: 'I_1', expr: '2', unit: 'A' }] } });
  assert.match(svg, />I<tspan dy="12" font-size="28">1<\/tspan><\/text>/);
  assert.doesNotMatch(svg, /font-size="0\.28"/);
});

// Kontextmenü-Positionierung & Scroll-Begrenzung (dom.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampMenuBox } from '../src/util/dom.js';

test('clampMenuBox begrenzt maxHeight auf den sichtbaren Bereich und hält Menüs im Fenster', () => {
  const box = clampMenuBox({ x: 300, y: 500, width: 240, height: 900, viewW: 1024, viewH: 600 });
  assert.equal(box.maxHeight, 584);
  assert.equal(box.top, 8);
  assert.equal(box.left, 300);
});

test('clampMenuBox klappt Untermenüs nach links, wenn rechts kein Platz ist', () => {
  const box = clampMenuBox({ x: 920, y: 120, width: 220, height: 180, viewW: 1024, viewH: 768, alt: 700 });
  assert.equal(box.left, 480);
  assert.equal(box.top, 120);
});

test('clampMenuBox verschiebt ein langes Menü nach oben, wenn es unten anstößt', () => {
  const box = clampMenuBox({ x: 100, y: 550, width: 200, height: 220, viewW: 1024, viewH: 600 });
  assert.equal(box.top, 600 - 220 - 8);
});

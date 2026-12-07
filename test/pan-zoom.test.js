import test from 'node:test';
import assert from 'node:assert/strict';
import { zoomScrollOffset } from '../src/labs/labs.js';

test('zoom keeps the content point below the cursor fixed', () => {
  const scroll = 120;
  const cursor = 80;
  const oldZoom = 1;
  const newZoom = 2;
  const nextScroll = zoomScrollOffset(scroll, cursor, oldZoom, newZoom);

  assert.equal((nextScroll + cursor) / newZoom, (scroll + cursor) / oldZoom);
});

test('zoom can be anchored at an offset inside a scrolled viewport', () => {
  const scroll = 260;
  const cursor = 30;
  const oldZoom = 2;
  const newZoom = 0.75;
  const nextScroll = zoomScrollOffset(scroll, cursor, oldZoom, newZoom);

  assert.equal((nextScroll + cursor) / newZoom, (scroll + cursor) / oldZoom);
});

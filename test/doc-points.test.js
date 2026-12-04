import { test } from 'node:test';
import assert from 'node:assert/strict';
import { docPointsTotal } from '../src/doc/docspec.js';

test('Gesamtpunkte: Aufgaben, Teilaufgaben nur ohne Punkte an der Aufgabe', () => {
  assert.equal(docPointsTotal({ content: [
    { type: 'section', text: 'A' },
    { type: 'task', title: 'a', points: 6 },
    { type: 'subtask', title: 'x', points: 3 },
    { type: 'task', title: 'b', blocks: [{ type: 'subtask', title: 'y', points: 8 }, { type: 'subtask', title: 'z', points: 6.5 }] },
    { type: 'task', title: 'c' },
    { type: 'subtask', title: 'w', points: 2 },
  ] }), 22.5);
  assert.equal(docPointsTotal({ content: [{ type: 'text', text: 'x' }] }), 0);
});

test('Gesamtpunkte: Punkte am Abschnitt zählen, Aufgaben darunter dann nicht', () => {
  assert.equal(docPointsTotal({ content: [
    { type: 'section', text: 'A', points: 6 }, { type: 'task', title: 'a', points: 6 },
    { type: 'section', text: 'B' }, { type: 'task', title: 'b', points: 8 }, { type: 'subtask', title: 'c', points: 2 },
  ] }), 14);
});

test('Gesamtpunkte: Teilaufgaben in Tabellenzellen zählen mit', () => {
  const cell = (title, points) => ({ blocks: [{ type: 'subtask', title, points }] });
  assert.equal(docPointsTotal({ content: [
    { type: 'section', text: 'A' }, { type: 'task', title: 'a' },
    { type: 'subtask', title: 'x', points: 8 },
    { type: 'table', rows: [[cell('y', 4), '4P'], [cell('z', 4), '4P']] },
  ] }), 16);
  // Punkte an der Aufgabe: Teilaufgaben in der Tabelle darunter nicht doppelt.
  assert.equal(docPointsTotal({ content: [
    { type: 'task', title: 'a', points: 10 },
    { type: 'table', rows: [[cell('y', 4)]] },
  ] }), 10);
});

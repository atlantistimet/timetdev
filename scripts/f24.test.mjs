import { test } from 'node:test';
import assert from 'node:assert/strict';
import { f24DueDate } from '../src/lib/f24.ts';

const due = (y, m, d) => f24DueDate(new Date(y, m - 1, d)).toISOString().slice(0, 10);

test('ritenuta: il 16 del mese successivo, spostato al primo giorno lavorativo', () => {
  assert.equal(due(2026, 12, 7), '2027-01-18'); // 16 gennaio 2027 è sabato
  assert.equal(due(2027, 1, 31), '2027-02-16');
  assert.equal(due(2027, 4, 2), '2027-05-17'); // 16 maggio 2027 è domenica
  assert.equal(due(2033, 3, 10), '2033-04-19'); // sabato 16, Pasqua il 17, Pasquetta il 18
});

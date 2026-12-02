import test from 'node:test';
import assert from 'node:assert/strict';
import { QUOTES, quoteOfDay, randomQuote } from '../quotes.js';

test('quotes: non-empty, unique, short', () => {
  assert.ok(QUOTES.length >= 10);
  assert.equal(new Set(QUOTES).size, QUOTES.length);
  for (const q of QUOTES) assert.ok(q.length > 10 && q.length < 80, q);
});
test('quoteOfDay is stable for a date and always valid', () => {
  assert.equal(quoteOfDay('2026-12-02'), quoteOfDay('2026-12-02'));
  for (let i = 0; i < 50; i++) assert.ok(QUOTES.includes(quoteOfDay(`2026-01-${i}`)));
  assert.ok(QUOTES.includes(randomQuote()));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, MUSCLE_IDS, VIEW_ANGLES, focusFor, angleDelta, LEVEL_3D } from '../body3d-spec.js';
import { MUSCLES } from '../core.js';

test('3D body covers exactly the muscles the app tracks', () => {
  assert.deepEqual([...MUSCLE_IDS].sort(), [...MUSCLES].sort());
  for (const m of MUSCLES) assert.ok(PARTS.some((p) => p.muscle === m), m);
  assert.ok(!PARTS.some((p) => p.muscle && !MUSCLES.includes(p.muscle)));
});
test('every part has finite numbers and sits inside a human-sized box', () => {
  for (const p of PARTS) {
    for (const n of [...p.pos, ...p.size, ...p.rot]) assert.ok(Number.isFinite(n), JSON.stringify(p));
    assert.ok(p.size.every((s) => s > 0));
    assert.ok(Math.abs(p.pos[0]) < 0.5 && p.pos[1] > -0.05 && p.pos[1] < 1.95 && Math.abs(p.pos[2]) < 0.3, JSON.stringify(p));
  }
});
test('mirrored parts sit at x > 0 so the pair is symmetric; centre parts at x = 0', () => {
  for (const p of PARTS) p.mirror ? assert.ok(p.pos[0] > 0, JSON.stringify(p)) : assert.equal(p.pos[0], 0);
});
test('front muscles face the front, back muscles face the back', () => {
  for (const m of ['Chest', 'Abs', 'Quads', 'Biceps']) assert.equal(focusFor(m).az, 0, m);
  for (const m of ['Back', 'Glutes', 'Hamstrings', 'Triceps', 'Calves']) assert.equal(focusFor(m).az, Math.PI, m);
  assert.equal(focusFor('Nope'), null);
});
test('muscles are ordered head to toe by focus height', () => {
  assert.ok(focusFor('Shoulders').y > focusFor('Abs').y && focusFor('Abs').y > focusFor('Quads').y && focusFor('Quads').y > focusFor('Calves').y);
});
test('angleDelta takes the short way round', () => {
  assert.ok(Math.abs(angleDelta(0, Math.PI * 1.5) + Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(angleDelta(Math.PI * 3, 0) - Math.PI) < 1e-9 || Math.abs(angleDelta(Math.PI * 3, 0) + Math.PI) < 1e-9);
  assert.equal(angleDelta(1, 1), 0);
  assert.deepEqual(Object.keys(VIEW_ANGLES), ['front', 'left', 'back', 'right']);
});
test('five level colours, all valid hex', () => {
  assert.equal(LEVEL_3D.length, 5);
  for (const c of LEVEL_3D) assert.match(c, /^#[0-9a-f]{6}$/i);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { SoftwareDirtyRectAdapter } from '../src/software-dxgi-adapter.mjs';

test('SoftwareDirtyRectAdapter: single dirty tile, repeated unchanged, multi-tile, boundary pixel, and resolution mismatch', () => {
  const w = 1280, h = 720;
  const adapter = new SoftwareDirtyRectAdapter({ width: w, height: h, tileSize: 64 });
  const frame = new Uint8Array(w * h * 4);

  const f1 = adapter.acquireNextFrame(frame);
  assert.equal(f1.mode, 'SOFTWARE_EMULATED_TILE_DIFF');
  assert.equal(f1.dirtyAreaPct, 100);

  // Repeated unchanged frames -> 0 false dirty rects
  const t0 = performance.now();
  const f2 = adapter.acquireNextFrame(frame);
  const unchangedMs = performance.now() - t0;
  assert.equal(f2.dirtyRects.length, 0);
  assert.equal(f2.dirtyAreaPct, 0);
  assert.equal(adapter.acquireNextFrame(frame).dirtyRects.length, 0);

  // Single pixel inside (128, 128, 64, 64)
  frame[(140 * w + 130) * 4] = 255;
  const t1 = performance.now();
  const f3 = adapter.acquireNextFrame(frame);
  const singleDirtyMs = performance.now() - t1;
  assert.equal(f3.dirtyRects.length, 1);
  assert.deepEqual(f3.dirtyRects[0], { x: 128, y: 128, w: 64, h: 64 });

  // Multiple dirty tiles including bottom-right boundary pixel (1279, 719)
  frame[0] = 1; // top-left tile (0,0)
  frame[((h - 1) * w + (w - 1)) * 4] = 2; // bottom-right edge tile
  const f4 = adapter.acquireNextFrame(frame);
  assert.equal(f4.dirtyRects.length, 2);

  // Resolution mismatch -> throws INVALID_FRAME_SIZE fail-closed
  assert.throws(() => adapter.acquireNextFrame(new Uint8Array(64)), /INVALID_FRAME_SIZE/);

  console.log(JSON.stringify({ mode: f3.mode, unchangedMs: Number(unchangedMs.toFixed(3)), singleDirtyMs: Number(singleDirtyMs.toFixed(3)), dirtyAreaPct: f3.dirtyAreaPct }));
});

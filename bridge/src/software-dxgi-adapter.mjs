// Software Dirty-Region Adapter (SOFTWARE_EMULATED — NOT hardware DXGI/WGC)
// Implements the same { dirtyRects, moveRects, frameId, mode } contract as
// IDXGIOutputDuplication::AcquireNextFrame so Approach C runs identically
// on any CPU today and can swap to native DXGI/WGC later with zero caller changes.

export class SoftwareDirtyRectAdapter {
  constructor({ width = 1280, height = 720, tileSize = 64 } = {}) {
    this.width = width;
    this.height = height;
    this.tileSize = tileSize;
    this.cols = Math.ceil(width / tileSize);
    this.rows = Math.ceil(height / tileSize);
    this.prevFrame = null;
    this.frameId = 0;
  }

  acquireNextFrame(rgbaBuffer) {
    this.frameId += 1;
    const expected = this.width * this.height * 4;
    if (!rgbaBuffer || rgbaBuffer.length !== expected) {
      throw new Error(`INVALID_FRAME_SIZE: expected ${expected} bytes`);
    }
    if (!this.prevFrame) {
      this.prevFrame = Uint8Array.from(rgbaBuffer);
      return {
        frameId: this.frameId,
        mode: 'SOFTWARE_EMULATED_TILE_DIFF',
        dirtyRects: [{ x: 0, y: 0, w: this.width, h: this.height }],
        dirtyAreaPct: 100,
      };
    }

    const dirtyRects = [];
    let dirtyTiles = 0;
    const totalTiles = this.cols * this.rows;
    const cur32 = new Uint32Array(rgbaBuffer.buffer, rgbaBuffer.byteOffset, rgbaBuffer.byteLength >> 2);
    const prev32 = new Uint32Array(this.prevFrame.buffer, this.prevFrame.byteOffset, this.prevFrame.byteLength >> 2);
    const stride32 = this.width;

    for (let ty = 0; ty < this.rows; ty++) {
      const y0 = ty * this.tileSize;
      const y1 = Math.min(this.height, y0 + this.tileSize);
      for (let tx = 0; tx < this.cols; tx++) {
        const x0 = tx * this.tileSize;
        const x1 = Math.min(this.width, x0 + this.tileSize);
        let changed = false;
        for (let y = y0; y < y1 && !changed; y++) {
          const rowStart = y * stride32 + x0;
          const rowEnd = y * stride32 + x1;
          for (let i = rowStart; i < rowEnd; i++) {
            if (cur32[i] !== prev32[i]) {
              changed = true;
              break;
            }
          }
        }
        if (changed) {
          dirtyTiles += 1;
          dirtyRects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
      }
    }

    this.prevFrame.set(rgbaBuffer);
    return {
      frameId: this.frameId,
      mode: 'SOFTWARE_EMULATED_TILE_DIFF',
      dirtyRects,
      dirtyAreaPct: Number(((dirtyTiles / totalTiles) * 100).toFixed(2)),
    };
  }
}

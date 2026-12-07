// Rasterize the π artwork from pi-workbench.svg into a dependency-free Windows icon.
const strokes = [
  [[17, 26], [18, 23], [20, 21.5], [23, 21], [47, 21]],
  [[27, 22], [26.8, 29], [26, 35], [24, 40], [21, 45]],
  [[38, 22], [38, 39], [38.5, 42], [40, 44], [43, 45], [46, 44], [48, 42]],
];

export function createWorkbenchIcon() {
  const sizes = [16, 24, 32, 48, 64];
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  const images = [];
  let offset = directory.length;
  for (const [index, size] of sizes.entries()) {
    const bitmap = renderBitmap(size);
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] = size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(bitmap.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    images.push(bitmap);
    offset += bitmap.length;
  }
  return Buffer.concat([directory, ...images]);
}

function renderBitmap(size) {
  const maskStride = Math.ceil(size / 32) * 4;
  const pixelEnd = 40 + size * size * 4;
  const bitmap = Buffer.alloc(pixelEnd + size * maskStride);
  bitmap.writeUInt32LE(40, 0);
  bitmap.writeInt32LE(size, 4);
  bitmap.writeInt32LE(size * 2, 8); // The ICO bitmap includes a second plane for the transparency mask.
  bitmap.writeUInt16LE(1, 12);
  bitmap.writeUInt16LE(32, 14);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      let fill = 0;
      let ink = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const x = (col + (sx + 0.5) / 4) * 64 / size;
          const y = (size - row - 1 + (sy + 0.5) / 4) * 64 / size;
          const dx = Math.max(16 - x, x - 48, 0);
          const dy = Math.max(16 - y, y - 48, 0);
          if (dx * dx + dy * dy > 14 * 14) continue;
          fill++;
          if (strokes.some((points) => points.some(([bx, by], i) => {
            if (i === 0) return false;
            const [ax, ay] = points[i - 1];
            const vx = bx - ax;
            const vy = by - ay;
            const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
            return (x - ax - vx * t) ** 2 + (y - ay - vy * t) ** 2 <= 2.5 ** 2;
          }))) ink++;
        }
      }
      if (fill) {
        const pixel = 40 + (row * size + col) * 4;
        const mix = ink / fill;
        bitmap[pixel] = Math.round(31 + 95 * mix);
        bitmap[pixel + 1] = Math.round(34 + 128 * mix);
        bitmap[pixel + 2] = Math.round(39 + 203 * mix);
        bitmap[pixel + 3] = Math.round(fill * 255 / 16);
      } else {
        bitmap[pixelEnd + row * maskStride + (col >> 3)] |= 0x80 >> (col & 7);
      }
    }
  }
  return bitmap;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface BakeHeight {
  file: string;
  node: string;
  port: string;
}

export interface SourceBake {
  columns: number;
  rows: number;
  low: number;
  high: number;
  heights: BakeHeight[];
}

export function readManifest(text: string): SourceBake {
  const raw = JSON.parse(text) as Record<string, unknown> | null;
  const resolution = raw?.resolution, size = raw?.world_size_m, range = raw?.height_range_m;
  if (raw?.generator !== 'LibreTerrain' || raw.orientation !== 'row 0 = world Y 0, column 0 = world X 0' ||
    !Array.isArray(resolution) || resolution.length !== 2 ||
    !resolution.every(n => Number.isInteger(n) && n >= 2 && n <= 513) ||
    !Array.isArray(size) || !resolution.every((n, axis) => size[axis] === (n - 1) * 2) ||
    !Array.isArray(range) || !range.every(Number.isFinite) || range.length !== 2 || range[0] >= range[1] ||
    !Array.isArray(raw.files)) {
    throw new Error('Choose an untiled LibreTerrain build at 2 m spacing, up to 1024 m per side.');
  }
  const heights = raw.files.filter(file => file?.data === 'heightfield' && file.format === 'png16' &&
    typeof file.file === 'string' && !/[/\\]/.test(file.file) && /\.png$/i.test(file.file) &&
    typeof file.node === 'string' && typeof file.port === 'string') as BakeHeight[];
  if (!heights.length) throw new Error('Mark the heightfield for PNG 16 export in LibreTerrain and rebuild.');
  return { columns: resolution[0] - 1, rows: resolution[1] - 1, low: range[0], high: range[1], heights };
}

function paeth(left: number, above: number, corner: number) {
  const estimate = left + above - corner;
  const a = Math.abs(estimate - left), b = Math.abs(estimate - above), c = Math.abs(estimate - corner);
  return a <= b && a <= c ? left : b <= c ? above : corner;
}

/** Decode raw grayscale samples without the browser's 8-bit canvas conversion. */
export async function readHeightPng(bytes: ArrayBuffer, bake: SourceBake): Promise<number[]> {
  const view = new DataView(bytes);
  const width = bake.columns + 1, height = bake.rows + 1;
  if (view.byteLength < 45 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
    view.getUint32(16) !== width || view.getUint32(20) !== height || view.getUint8(24) !== 16 ||
    [25, 26, 27, 28].some(offset => view.getUint8(offset) !== 0)) {
    throw new Error('The height image must be a matching, non-interlaced grayscale PNG 16.');
  }
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let ended = false;
  for (let offset = 33; offset + 12 <= view.byteLength;) {
    const length = view.getUint32(offset);
    if (offset + length + 12 > view.byteLength) throw new Error('The height image is incomplete.');
    const tag = decoder.decode(new Uint8Array(bytes, offset + 4, 4));
    if (tag === 'IDAT') parts.push(new Uint8Array(bytes, offset + 8, length));
    if (tag === 'IEND') {
      ended = true;
      break;
    }
    offset += length + 12;
  }
  if (!parts.length || !ended) throw new Error('The height image is incomplete.');
  const stride = width * 2, filtered = new Uint8Array(height * (stride + 1));
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let received = 0;
  try {
    for (;;) {
      const { value, done } = await stream.read();
      if (done) break;
      if (received + value.length > filtered.length) throw new Error('Unexpected PNG data length.');
      filtered.set(value, received);
      received += value.length;
    }
  } finally {
    await stream.cancel();
    stream.releaseLock();
  }
  if (received !== filtered.length) throw new Error('Unexpected PNG data length.');
  const decoded = new Uint8Array(stride * height);
  for (let row = 0; row < height; row++) {
    const start = row * stride, input = row * (stride + 1);
    const filter = filtered[input];
    if (filter > 4) throw new Error('Unexpected PNG row filter.');
    for (let column = 0; column < stride; column++) {
      const at = start + column;
      const left = column >= 2 ? decoded[at - 2] : 0, above = row ? decoded[at - stride] : 0;
      const corner = row && column >= 2 ? decoded[at - stride - 2] : 0;
      const predictor = [0, left, above, (left + above) >> 1, paeth(left, above, corner)][filter];
      decoded[at] = filtered[input + 1 + column] + predictor;
    }
  }
  const source = new DataView(decoded.buffer);
  return Array.from({ length: width * height }, (_, i) => bake.low + source.getUint16(i * 2) / 65535 * (bake.high - bake.low));
}

function ints(...values: number[]) {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((v, i) => view.setInt32(i * 4, v, true));
  return bytes;
}

const cstring = (s: string) => encoder.encode(s + '\0');
const attr = (name: string, type: string, bytes: Uint8Array) => [cstring(name), cstring(type), ints(bytes.length), bytes];

/** One 32-bit luminance channel with uncompressed scanlines, in origin-first order. */
export function writeElevationExr(width: number, height: number, values: readonly number[]) {
  if (values.length !== width * height || !values.every(Number.isFinite)) throw new Error('Invalid EXR samples.');
  const window = ints(0, 0, width - 1, height - 1);
  const channel = new Uint8Array([...cstring('Y'), ...ints(2, 0, 1, 1), 0]);
  const header = [
    ints(20000630, 2),
    ...attr('channels', 'chlist', channel),
    ...attr('compression', 'compression', new Uint8Array([0])),
    ...attr('dataWindow', 'box2i', window),
    ...attr('displayWindow', 'box2i', window),
    ...attr('lineOrder', 'lineOrder', new Uint8Array([0])),
    ...attr('pixelAspectRatio', 'float', ints(0x3f800000)),
    ...attr('screenWindowCenter', 'v2f', ints(0, 0)),
    ...attr('screenWindowWidth', 'float', ints(0x3f800000)),
    new Uint8Array([0]),
  ];
  const first = header.reduce((length, part) => length + part.length, 0);
  const stride = 8 + width * 4, pixels = first + height * 8;
  const file = new Uint8Array(pixels + height * stride);
  const view = new DataView(file.buffer);
  let offset = 0;
  for (const part of header) {
    file.set(part, offset);
    offset += part.length;
  }
  for (let row = 0; row < height; row++) {
    const data = pixels + row * stride;
    view.setBigUint64(first + row * 8, BigInt(data), true);
    view.setInt32(data, row, true);
    view.setUint32(data + 4, width * 4, true);
    for (let col = 0; col < width; col++) view.setFloat32(data + 8 + col * 4, values[row * width + col], true);
  }
  return file;
}

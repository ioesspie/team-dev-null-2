import { GRID_CELLS, GRID_H, GRID_W } from '../constants';

export interface ParsedNpy {
  shape: number[];
  dtype: string;
  fortranOrder: boolean;
  data: Float32Array;
}

const NPY_MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59]; // \x93NUMPY

/**
 * Minimal, zero-dependency NumPy `.npy` v1.0 / v2.0 parser for float32 density grids.
 * Validates magic header, dtype (`<f4`, `|f4`, `>f4`), and buffer bounds.
 */
export function parseNpyFloat32(buffer: ArrayBuffer): ParsedNpy {
  if (buffer.byteLength < 10) {
    throw new Error(`Invalid NPY buffer: too short (${buffer.byteLength} bytes)`);
  }

  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < NPY_MAGIC.length; i++) {
    if (bytes[i] !== NPY_MAGIC[i]) {
      throw new Error('Invalid NPY header: missing \\x93NUMPY magic bytes');
    }
  }

  const major = bytes[6];
  const minor = bytes[7];
  const view = new DataView(buffer);

  let headerLen: number;
  let headerStart: number;
  if (major === 1 && minor === 0) {
    headerLen = view.getUint16(8, true);
    headerStart = 10;
  } else if (major === 2 && minor === 0) {
    if (buffer.byteLength < 12) {
      throw new Error('Invalid NPY v2.0 buffer: truncated header length');
    }
    headerLen = view.getUint32(8, true);
    headerStart = 12;
  } else {
    throw new Error(`Unsupported NPY version: ${major}.${minor}`);
  }

  const dataOffset = headerStart + headerLen;
  if (dataOffset > buffer.byteLength) {
    throw new Error('Invalid NPY header: header length exceeds buffer size');
  }

  const headerText = new TextDecoder('ascii')
    .decode(bytes.subarray(headerStart, dataOffset))
    .trim();

  const descrMatch = headerText.match(/'descr'\s*:\s*'([^']+)'/);
  const fortranMatch = headerText.match(/'fortran_order'\s*:\s*(True|False)/);
  const shapeMatch = headerText.match(/'shape'\s*:\s*\(([^)]*)\)/);

  if (!descrMatch || !fortranMatch || !shapeMatch) {
    throw new Error(`Malformed NPY header dictionary: ${headerText}`);
  }

  const dtype = descrMatch[1];
  const fortranOrder = fortranMatch[1] === 'True';
  const shape = shapeMatch[1]
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => Number(s));

  if (shape.length === 0 || shape.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new Error(`Invalid NPY shape: (${shapeMatch[1]})`);
  }

  if (dtype !== '<f4' && dtype !== '|f4' && dtype !== '>f4') {
    throw new Error(`Unsupported NPY dtype "${dtype}": expected float32 (<f4 or >f4)`);
  }

  const elemCount = shape.reduce((acc, n) => acc * n, 1);
  const expectedBytes = elemCount * 4;
  const availableBytes = buffer.byteLength - dataOffset;
  if (availableBytes < expectedBytes) {
    throw new Error(
      `Truncated NPY payload: expected ${expectedBytes} bytes for shape (${shape.join(',')}), got ${availableBytes}`,
    );
  }

  const littleEndian = dtype !== '>f4';
  const raw = new Float32Array(elemCount);
  for (let i = 0; i < elemCount; i++) {
    const val = view.getFloat32(dataOffset + i * 4, littleEndian);
    raw[i] = Number.isFinite(val) && val > 0 ? val : 0;
  }

  // If Fortran-ordered 2D array (rows, cols), transpose to C-order row-major
  if (fortranOrder && shape.length === 2) {
    const [rows, cols] = shape;
    const transposed = new Float32Array(elemCount);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        transposed[r * cols + c] = raw[c * rows + r];
      }
    }
    return { shape, dtype, fortranOrder, data: transposed };
  }

  return { shape, dtype, fortranOrder, data: raw };
}

/**
 * Parse and strictly validate a Tidewatch ML density grid `.npy` (`shape = [150, 200]`, `float32`).
 */
export function parseDensityGridNpy(buffer: ArrayBuffer): Float32Array {
  const parsed = parseNpyFloat32(buffer);
  if (parsed.shape.length !== 2 || parsed.shape[0] !== GRID_H || parsed.shape[1] !== GRID_W) {
    throw new Error(
      `Invalid density grid dimensions: expected [${GRID_H}, ${GRID_W}], got [${parsed.shape.join(', ')}]`,
    );
  }
  if (parsed.data.length !== GRID_CELLS) {
    throw new Error(`Invalid density grid length: expected ${GRID_CELLS}, got ${parsed.data.length}`);
  }
  return parsed.data;
}

/**
 * Encode a row-major Float32Array into a valid NumPy `.npy` v1.0 buffer (`<f4`).
 */
export function encodeNpyFloat32(
  data: Float32Array,
  rows = GRID_H,
  cols = GRID_W,
): ArrayBuffer {
  if (data.length !== rows * cols) {
    throw new Error(`Data length ${data.length} does not match shape (${rows}, ${cols})`);
  }
  const dict = `{'descr': '<f4', 'fortran_order': False, 'shape': (${rows}, ${cols}), }`;
  const preambleLen = 10; // 6 magic + 2 version + 2 header_len
  const unpaddedLen = preambleLen + dict.length + 1; // +1 for trailing \n
  const paddedTotal = Math.ceil(unpaddedLen / 64) * 64;
  const padSpaces = paddedTotal - unpaddedLen;
  const headerStr = dict + ' '.repeat(padSpaces) + '\n';
  const headerBytes = new TextEncoder().encode(headerStr);

  const out = new ArrayBuffer(paddedTotal + data.byteLength);
  const u8 = new Uint8Array(out);
  u8.set(NPY_MAGIC, 0);
  u8[6] = 1;
  u8[7] = 0;
  const view = new DataView(out);
  view.setUint16(8, headerBytes.length, true);
  u8.set(headerBytes, 10);

  for (let i = 0; i < data.length; i++) {
    view.setFloat32(paddedTotal + i * 4, data[i], true);
  }
  return out;
}

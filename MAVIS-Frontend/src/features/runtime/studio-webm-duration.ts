/**
 * MediaRecorder WebM (Chrome/Edge) often omits Segment > Info > Duration and leaves the Segment size unknown.
 * Players then report duration = Infinity and show a broken seek bar even though the bytes are valid.
 * This tiny EBML repair adds/writes Duration and closes the Segment size; unsupported layouts pass through.
 */
const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const ID_CLUSTER = 0x1f43b675;
const ID_SEEK_HEAD = 0x114d9b74;

function vintWidth(first: number): number {
  if (!first) return 0;
  let mask = 0x80;
  for (let width = 1; width <= 8; width++, mask >>= 1) {
    if (first & mask) return width;
  }
  return 0;
}

function readId(data: Uint8Array, offset: number) {
  if (offset >= data.length) return null;
  const width = vintWidth(data[offset]!);
  if (!width || offset + width > data.length) return null;
  let value = 0;
  for (let i = 0; i < width; i++) value = value * 256 + data[offset + i]!;
  return { value, width };
}

function readSize(data: Uint8Array, offset: number) {
  if (offset >= data.length) return null;
  const width = vintWidth(data[offset]!);
  if (!width || offset + width > data.length) return null;
  let value = data[offset]! & (0xff >> width);
  let allOnes = value === (0xff >> width);
  for (let i = 1; i < width; i++) {
    const byte = data[offset + i]!;
    value = value * 256 + byte;
    allOnes = allOnes && byte === 0xff;
  }
  return { value, width, unknown: allOnes };
}

function writeSize(data: Uint8Array, offset: number, width: number, value: number): boolean {
  const marker = 1n << BigInt(7 * width);
  const encoded = marker | BigInt(value);
  if (encoded >= marker << 8n) return false;
  let remaining = encoded;
  for (let i = width - 1; i >= 0; i--) {
    data[offset + i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return true;
}

function readUInt(data: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length && i < 8; i++) value = value * 256 + data[offset + i]!;
  return value;
}

export async function withWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!(durationMs > 0) || blob.size < 12) return blob;
  try {
    const data = new Uint8Array(await blob.arrayBuffer());
    if (data[0] !== 0x1a || data[1] !== 0x45 || data[2] !== 0xdf || data[3] !== 0xa3) return blob;

    const ebmlId = readId(data, 0);
    if (!ebmlId || ebmlId.value !== ID_EBML) return blob;
    const ebmlSize = readSize(data, ebmlId.width);
    if (!ebmlSize || ebmlSize.unknown) return blob;
    const segmentPos = ebmlId.width + ebmlSize.width + ebmlSize.value;
    const segmentId = readId(data, segmentPos);
    if (!segmentId || segmentId.value !== ID_SEGMENT) return blob;
    const segmentSizePos = segmentPos + segmentId.width;
    const segmentSize = readSize(data, segmentSizePos);
    if (!segmentSize) return blob;
    const segmentDataStart = segmentSizePos + segmentSize.width;
    const segmentEnd = segmentSize.unknown ? data.length : segmentDataStart + segmentSize.value;

    let pos = segmentDataStart;
    let hasSeekHead = false;
    let info: { start: number; end: number; sizePos: number; sizeWidth: number } | null = null;
    while (pos + 2 <= segmentEnd) {
      const id = readId(data, pos);
      if (!id) break;
      const size = readSize(data, pos + id.width);
      if (!size) break;
      const start = pos + id.width + size.width;
      if (id.value === ID_SEEK_HEAD) hasSeekHead = true;
      if (id.value === ID_INFO) {
        if (size.unknown) return blob;
        info = { start, end: start + size.value, sizePos: pos + id.width, sizeWidth: size.width };
        break;
      }
      // Clusters can use unknown-size elements and lie after Info in browser recordings.
      if (id.value === ID_CLUSTER || size.unknown) break;
      pos = start + size.value;
    }
    if (!info || info.end > data.length) return blob;

    let timecodeScale = 1_000_000;
    let duration: { payload: number; size: number } | null = null;
    let cursor = info.start;
    while (cursor + 2 <= info.end) {
      const id = readId(data, cursor);
      if (!id) break;
      const size = readSize(data, cursor + id.width);
      if (!size || size.unknown) break;
      const payload = cursor + id.width + size.width;
      const end = payload + size.value;
      if (end > info.end) break;
      if (id.value === ID_TIMECODE_SCALE) timecodeScale = Math.max(1, readUInt(data, payload, size.value));
      else if (id.value === ID_DURATION) duration = { payload, size: size.value };
      cursor = end;
    }
    const durationValue = (durationMs * 1_000_000) / timecodeScale;

    let out: Uint8Array;
    let newInfoSize = info.end - info.start;
    if (duration) {
      if (duration.size !== 4 && duration.size !== 8) return blob;
      out = new Uint8Array(data);
      const view = new DataView(out.buffer, out.byteOffset + duration.payload, duration.size);
      if (duration.size === 4) view.setFloat32(0, durationValue, false);
      else view.setFloat64(0, durationValue, false);
    } else {
      // Inserting bytes would invalidate absolute SeekHead offsets in files that already carry one.
      if (hasSeekHead) return blob;
      const durationBytes = 11;
      newInfoSize += durationBytes;
      out = new Uint8Array(data.length + durationBytes);
      out.set(data.subarray(0, info.end), 0);
      out.set([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0], info.end);
      const view = new DataView(out.buffer, out.byteOffset + info.end + 3, 8);
      view.setFloat64(0, durationValue, false);
      out.set(data.subarray(info.end), info.end + durationBytes);
      if (!writeSize(out, info.sizePos, info.sizeWidth, newInfoSize)) return blob;
    }

    // Unknown-size segments are normal from MediaRecorder. Since the finished blob is now in memory,
    // close the Segment too so players can compute duration/seek boundaries immediately.
    if (segmentSize.unknown || segmentSize.value !== out.length - segmentDataStart) {
      if (!writeSize(out, segmentSizePos, segmentSize.width, out.length - segmentDataStart)) return blob;
    }
    return new Blob([out.buffer as ArrayBuffer], { type: blob.type || "video/webm" });
  } catch {
    return blob;
  }
}

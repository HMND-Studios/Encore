import { readChallenge } from './ConcertTicket.js';

// Match the 7,000,000-character base64 ceiling on the native ticket bridge.
export const MAX_TICKET_BYTES = 5250000;
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const keyword = 'EncoreChallenge\0';
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

// Only accept a complete single ticket, never search arbitrary bytes for a
// code. Check bounds before slicing or decoding any untrusted chunk.
function inspect(bytes) {
  if (bytes.length > MAX_TICKET_BYTES || signature.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let code = null, image = false;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = view.getUint32(pos);
    const start = pos + 8, end = start + length;
    if (end + 4 > bytes.length || view.getUint32(end) !== crc32(bytes.subarray(pos + 4, end))) return null;
    const type = String.fromCharCode(...bytes.subarray(pos + 4, start));
    if (pos === 8) {
      if (type !== 'IHDR' || length !== 13 || view.getUint32(start) !== 1440 || view.getUint32(start + 4) !== 800) return null;
    } else if (type === 'IHDR' || type === 'acTL') return null;
    if (type === 'IDAT' && length) image = true;
    if (type === 'tEXt' && length >= keyword.length &&
      String.fromCharCode(...bytes.subarray(start, start + keyword.length)) === keyword) {
      if (code || length > keyword.length + 160) return null;
      const raw = String.fromCharCode(...bytes.subarray(start + keyword.length, end));
      code = readChallenge(raw)?.code;
      if (code !== raw) return null;
    }
    if (type === 'IEND') return !length && image && end + 4 === bytes.length ? { code, pos } : null;
    pos = end + 4;
  }
  return null;
}

export function extractChallenge(bytes) {
  return inspect(bytes)?.code ?? null;
}

export function embedChallenge(bytes, code) {
  const png = inspect(bytes);
  if (!png || png.code || !code || readChallenge(code)?.code !== code) throw new Error('Invalid ticket');
  const text = new TextEncoder().encode('tEXt' + keyword + code);
  const chunk = new Uint8Array(text.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, text.length - 4);
  chunk.set(text, 4);
  view.setUint32(chunk.length - 4, crc32(text));
  const output = new Uint8Array(bytes.length + chunk.length);
  if (output.length > MAX_TICKET_BYTES) throw new Error('Ticket too large');
  output.set(bytes.subarray(0, png.pos));
  output.set(chunk, png.pos);
  output.set(bytes.subarray(png.pos), png.pos + chunk.length);
  return output;
}

import { randomInt } from 'node:crypto';

/** Safe 32-character alphabet without ambiguous glyphs (0/O, 1/I), matching the prototype. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 5;

export const normalizeRoomCode = (raw: string): string => raw.trim().toUpperCase();

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const idx = randomInt(0, ROOM_CODE_ALPHABET.length);
    const ch = ROOM_CODE_ALPHABET[idx];
    if (ch === undefined) throw new RangeError(`Room code alphabet index out of bounds: ${idx}`);
    code += ch;
  }
  return code;
}

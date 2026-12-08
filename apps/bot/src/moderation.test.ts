import { describe, expect, it } from 'vitest';
import { shouldProcessMessageUpsert } from './moderation';

describe('shouldProcessMessageUpsert', () => {
  it('memproses pesan live (notify)', () => {
    expect(shouldProcessMessageUpsert('notify')).toBe(true);
  });

  it('melewatkan backlog offline (append) agar tidak memicu moderasi/XP retroaktif', () => {
    expect(shouldProcessMessageUpsert('append')).toBe(false);
  });

  it('melewatkan tipe lain dan string kosong', () => {
    expect(shouldProcessMessageUpsert('replace')).toBe(false);
    expect(shouldProcessMessageUpsert('')).toBe(false);
  });
});

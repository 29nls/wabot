import { describe, expect, it } from 'vitest';
import { participantUpdateSucceeded } from './admin';

describe('participantUpdateSucceeded', () => {
  it('sukses hanya bila status target 200', () => {
    expect(
      participantUpdateSucceeded(
        [{ status: '200', jid: '628111@s.whatsapp.net' }],
        '628111@s.whatsapp.net'
      )
    ).toBe(true);
  });

  it('gagal bila status target bukan 200 (fake sock tanpa throw)', () => {
    expect(
      participantUpdateSucceeded(
        [{ status: '403', jid: '628111@s.whatsapp.net' }],
        '628111@s.whatsapp.net'
      )
    ).toBe(false);
  });

  it('gagal bila hasil kosong/null/tanpa entri target', () => {
    expect(participantUpdateSucceeded([], '628111@s.whatsapp.net')).toBe(false);
    expect(participantUpdateSucceeded(null, '628111@s.whatsapp.net')).toBe(false);
    expect(participantUpdateSucceeded(undefined, '628111@s.whatsapp.net')).toBe(false);
    expect(
      participantUpdateSucceeded(
        [{ status: '200', jid: '628222@s.whatsapp.net' }],
        '628111@s.whatsapp.net'
      )
    ).toBe(false);
  });

  it('gagal bila ada entri target gagal di antara sukses lain', () => {
    expect(
      participantUpdateSucceeded(
        [
          { status: '200', jid: '628111@s.whatsapp.net' },
          { status: '404', jid: '628111@s.whatsapp.net' }
        ],
        '628111@s.whatsapp.net'
      )
    ).toBe(false);
  });
});

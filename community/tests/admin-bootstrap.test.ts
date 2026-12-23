import { describe, expect, it } from 'vitest';
import { matchesBootstrapAdmin } from '../src/lib/admin-bootstrap';

const settings = { email: 'admin@example.com', username: 'alplikat' };

describe('initial admin bootstrap identity', () => {
  it('requires a verified email and the matching profile username', () => {
    expect(matchesBootstrapAdmin(
      { email: 'Admin@Example.com', emailConfirmedAt: '2026-12-23T00:00:00Z' },
      { username: 'alplikat', deletedAt: null },
      settings
    )).toBe(true);
  });

  it.each([
    {
      user: { email: 'other@example.com', emailConfirmedAt: '2026-12-23T00:00:00Z' },
      profile: { username: 'alplikat', deletedAt: null }
    },
    {
      user: { email: 'admin@example.com', emailConfirmedAt: null },
      profile: { username: 'alplikat', deletedAt: null }
    },
    {
      user: { email: 'admin@example.com', emailConfirmedAt: '2026-12-23T00:00:00Z' },
      profile: { username: 'another_user', deletedAt: null }
    },
    {
      user: { email: 'admin@example.com', emailConfirmedAt: '2026-12-23T00:00:00Z' },
      profile: { username: 'alplikat', deletedAt: '2026-12-23T00:00:00Z' }
    }
  ])('does not grant admin to an unverified, mismatched, or deleted identity', ({ user, profile }) => {
    expect(matchesBootstrapAdmin(user, profile, settings)).toBe(false);
  });
});

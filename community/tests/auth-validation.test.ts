import { describe, expect, it } from 'vitest';
import { sanitizeNextPath } from '../src/lib/auth-validation';

describe('post-auth redirect validation', () => {
  it('keeps safe app-relative paths', () => {
    expect(sanitizeNextPath('/admin?tab=queue')).toBe('/admin?tab=queue');
  });

  it.each([
    'https://attacker.example',
    '//attacker.example/path',
    '/\\attacker.example',
    '/login?next=/admin',
    '/auth/callback',
    `/admin${String.fromCharCode(10)}Location: https://attacker.example`
  ])('falls back for unsafe redirect target %s', (target) => {
    expect(sanitizeNextPath(target)).toBe('/account');
  });
});

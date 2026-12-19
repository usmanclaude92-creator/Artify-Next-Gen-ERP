import { describe, expect, it } from 'vitest';
import { buildUrl } from '@/src/services/apiClient';

describe('apiClient.buildUrl', () => {
  it('fills path parameters and drops empty query values', () => {
    expect(buildUrl('https://api.test', '/v1/x/{id}/y', { id: 'a b' }, { limit: 5, cursor: undefined })).toBe('https://api.test/v1/x/a%20b/y?limit=5');
  });
});

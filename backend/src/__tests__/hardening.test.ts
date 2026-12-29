import { describe, it, expect, vi, beforeEach } from 'vitest';

const deletes: unknown[] = [];
vi.mock('../db/client.ts', () => ({
  default: { from: () => ({ delete: () => ({ eq: async (_c: string, v: unknown) => { deletes.push(v); return {}; } }) }) },
}));

const { getActivity, updateActivity } = await import('../strava/client.ts');
const { handleEvent } = await import('../routes/webhook.ts');

beforeEach(() => { deletes.length = 0; });

describe('Strava request paths', () => {
  it.each(['../athlete', '1/../../x', '12abc', '', '1'.repeat(25)])('rejects activity id %j before any request', async (id) => {
    const spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    await expect(getActivity('t', id)).rejects.toThrow('Invalid activity id');
    await expect(updateActivity('t', id, { name: 'x' })).rejects.toThrow('Invalid activity id');
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('webhook event validation', () => {
  it('ignores a revoke event whose owner_id is not an integer', async () => {
    await handleEvent({ object_type: 'athlete', updates: { authorized: 'false' }, owner_id: '1 OR 1=1' as unknown as number });
    expect(deletes).toEqual([]);
  });

  it('still removes the user on a genuine revoke', async () => {
    await handleEvent({ object_type: 'athlete', updates: { authorized: 'false' }, owner_id: 42 });
    expect(deletes).toEqual([42]);
  });
});

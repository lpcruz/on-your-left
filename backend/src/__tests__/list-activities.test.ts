import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/client.ts', () => ({ default: {} }));
const { listActivitiesSince } = await import('../strava/client.ts');

const day = (n: number) => new Date(Date.UTC(2026, 0, n)).toISOString();

function stravaPages(pages: { id: number; start_date: string }[][]) {
  const urls: string[] = [];
  globalThis.fetch = vi.fn(async (url: URL | string) => {
    urls.push(String(url));
    const page = Number(new URL(String(url)).searchParams.get('page'));
    return { ok: true, json: async () => pages[page - 1] ?? [] };
  }) as unknown as typeof fetch;
  return urls;
}

describe('listActivitiesSince', () => {
  it('returns newest first even though Strava sends oldest first', async () => {
    stravaPages([[1, 2, 3].map((n) => ({ id: n, start_date: day(n) }))]);
    expect((await listActivitiesSince('t', 0)).map((a) => a.id)).toEqual([3, 2, 1]);
  });

  it('walks every page so the newest activities are not cut off', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, start_date: day(1 + (i % 28)) }));
    const urls = stravaPages([full, [{ id: 999, start_date: '2026-02-01T00:00:00Z' }]]);
    const out = await listActivitiesSince('t', 123);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('after=123');
    expect(out).toHaveLength(101);
    expect(out[0]?.id).toBe(999); // the newest, which lived on page 2
  });

  it('stops after a short page', async () => {
    const urls = stravaPages([[{ id: 1, start_date: day(1) }]]);
    await listActivitiesSince('t', 0);
    expect(urls).toHaveLength(1);
  });
});

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-secret';
process.env.FRONTEND_URL = 'https://app.example.com';

let nextId = 1;
vi.mock('../db/client.ts', () => ({
  default: {
    from: () => ({
      select: () => ({ eq: (_c: string, id: number) => ({ single: async () => ({ data: { id, strava_athlete_id: 9, access_token: 'a', refresh_token: 'r', token_expires_at: 9e9, auto_describe: true, auto_title: false } }) }) }),
    }),
  },
}));

const { parseReport, issueBody, issueTitle } = await import('../lib/issue.ts');
const { default: apiRouter } = await import('../routes/api.ts');

const good = { category: 'bug', title: 'Title is wrong', details: 'It said 1x500 @bob', expected: 'a fartlek', tech: { page: '/workouts', browser: 'UA', viewport: '1x1', theme: 'dark', settings: { 'auto title': true } } };

describe('parseReport', () => {
  it('accepts a valid report and defangs @mentions', () => {
    const r = parseReport(good)!;
    expect(r.details).toContain('@\u200bbob');
    expect(issueTitle(r)).toBe('[Bug] Title is wrong');
    expect(issueBody(r)).toContain('Settings: auto title: on');
  });
  it.each([
    [null], ['x'], [{ ...good, category: 'nope' }], [{ ...good, title: 'ab' }], [{ ...good, details: '' }],
    [{ ...good, title: 5 }], [{ ...good, tech: 'x' }], [{ ...good, expected: 4 }],
  ])('rejects %j', (b) => expect(parseReport(b)).toBeNull());
  it('caps lengths and drops non-boolean settings', () => {
    const r = parseReport({ ...good, details: 'x'.repeat(9000), tech: { ...good.tech, settings: { a: 'str', b: false } } })!;
    expect(r.details.length).toBe(3000);
    expect(r.tech!.settings).toEqual([['b', false]]);
  });
});

let server: Server, base: string, calls: { url: string; init: any }[];
const realFetch = globalThis.fetch;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api', apiRouter);
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

let ghStatus = 201;
beforeEach(() => {
  calls = [];
  ghStatus = 201;
  process.env.GITHUB_ISSUES_TOKEN = 'ghp_secret';
  globalThis.fetch = vi.fn(async (url: any, init: any) => {
    if (String(url).startsWith('https://api.github.com/')) {
      calls.push({ url: String(url), init });
      return { ok: ghStatus < 300, status: ghStatus, json: async () => ({ number: 7, html_url: 'https://github.com/lpcruz/project-pahina/issues/7' }) };
    }
    return realFetch(url, init);
  }) as unknown as typeof fetch;
});

const post = (body: unknown, user = 100 + nextId++) =>
  realFetch(`${base}/api/report`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `pahina_session=${jwt.sign({ userId: user }, 'test-secret')}` },
    body: JSON.stringify(body),
  });

describe('POST /api/report', () => {
  it('requires a session', async () => {
    const res = await realFetch(`${base}/api/report`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good) });
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it('files the issue and returns its number', async () => {
    const res = await post(good);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, number: 7, url: 'https://github.com/lpcruz/project-pahina/issues/7' });
    expect(calls[0]!.url).toBe('https://api.github.com/repos/lpcruz/project-pahina/issues');
    expect(calls[0]!.init.headers.Authorization).toBe('Bearer ghp_secret');
    expect(JSON.parse(calls[0]!.init.body).labels).toEqual(['bug', 'in-app']);
  });
  it('503 with fallback when no token is configured', async () => {
    delete process.env.GITHUB_ISSUES_TOKEN;
    const res = await post(good);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { fallback: boolean }).fallback).toBe(true);
  });
  it('400 on invalid input, without calling GitHub', async () => {
    expect((await post({ ...good, title: '' })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it('502 with fallback when GitHub refuses, and never leaks the token', async () => {
    ghStatus = 403;
    const res = await post(good);
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).toContain('fallback');
    expect(text).not.toContain('ghp_secret');
  });
  it('limits each person to 5 reports an hour', async () => {
    const user = 4242;
    for (let i = 0; i < 5; i++) expect((await post(good, user)).status).toBe(201);
    expect((await post(good, user)).status).toBe(429);
    expect((await post(good, 4243)).status).toBe(201);
  });
});

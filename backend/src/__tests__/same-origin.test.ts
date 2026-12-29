import { describe, it, expect, vi } from 'vitest';
import type { Request, Response } from 'express';
import sameOrigin from '../middleware/sameOrigin.ts';

const run = (method: string, origin?: string) => {
  const mw = sameOrigin(['https://app.example.com/profile', 'http://localhost:5173']);
  const json = vi.fn();
  const res = { status: vi.fn(() => ({ json })) } as unknown as Response;
  const next = vi.fn();
  mw({ method, get: () => origin } as unknown as Request, res, next);
  return { next, status: vi.mocked(res.status), json };
};

describe('sameOrigin (CSRF guard)', () => {
  it('blocks a state-changing request from another origin', () => {
    const r = run('POST', 'https://evil.example');
    expect(r.next).not.toHaveBeenCalled();
    expect(r.status).toHaveBeenCalledWith(403);
  });
  it('allows our own origins (paths in the config are ignored)', () => {
    expect(run('PATCH', 'https://app.example.com').next).toHaveBeenCalled();
    expect(run('POST', 'http://localhost:5173').next).toHaveBeenCalled();
  });
  it('allows requests with no Origin (non-browser callers)', () => {
    expect(run('POST').next).toHaveBeenCalled();
  });
  it('never blocks safe methods', () => {
    expect(run('GET', 'https://evil.example').next).toHaveBeenCalled();
  });
});

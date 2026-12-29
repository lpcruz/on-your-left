/**
 * "Report an issue": validate what the browser sent and file it as a GitHub issue on this repo.
 *
 * The repo is public, so an issue only ever carries what the person typed plus a few
 * non-identifying app details. The token stays on the server and is never logged or echoed.
 */
export type Category = 'bug' | 'idea' | 'question';

export interface Report {
  category: Category;
  title: string;
  details: string;
  expected: string;
  tech: { page: string; browser: string; viewport: string; theme: string; settings: [string, boolean][] } | null;
}

const LABELS: Record<Category, string> = { bug: 'Something is wrong', idea: 'Idea or suggestion', question: 'Question' };
const GH_LABEL: Record<Category, string> = { bug: 'bug', idea: 'enhancement', question: 'question' };
const PREFIX: Record<Category, string> = { bug: '[Bug]', idea: '[Idea]', question: '[Question]' };

// Control characters (keeping \n and \t) have no place in an issue.
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim();
/** `@name` in a public issue would notify that GitHub user: break the mention. */
const defang = (s: string) => s.replace(/@(?=\w)/g, '@\u200b');
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' ? defang(clean(v)).slice(0, max) : null;

export function parseReport(body: unknown): Report | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.category !== 'bug' && b.category !== 'idea' && b.category !== 'question') return null;
  const title = text(b.title, 100)?.replace(/\n+/g, ' ') ?? '';
  const details = text(b.details, 3000) ?? '';
  const expected = b.expected === undefined ? '' : text(b.expected, 1000);
  if (title.length < 3 || details.length < 3 || expected === null) return null;

  let tech: Report['tech'] = null;
  if (b.tech !== null && b.tech !== undefined) {
    if (typeof b.tech !== 'object') return null;
    const t = b.tech as Record<string, unknown>;
    const one = (v: unknown, max: number) => text(v, max)?.replace(/\n+/g, ' ');
    const page = one(t.page, 100), browser = one(t.browser, 300), viewport = one(t.viewport, 20), theme = one(t.theme, 20);
    if (page === undefined || browser === undefined || viewport === undefined || theme === undefined) return null;
    const settings: [string, boolean][] = [];
    if (t.settings && typeof t.settings === 'object') {
      for (const [k, v] of Object.entries(t.settings as Record<string, unknown>).slice(0, 10)) {
        if (typeof v === 'boolean') settings.push([(one(k, 50) ?? '').replace(/\n/g, ' '), v]);
      }
    }
    tech = { page, browser, viewport, theme, settings };
  }
  return { category: b.category, title, details, expected, tech };
}

export const issueTitle = (r: Report) => `${PREFIX[r.category]} ${r.title}`;

export function issueBody(r: Report): string {
  const parts = [
    `**Type:** ${LABELS[r.category]}`,
    `### ${r.category === 'bug' ? 'What happened' : 'Details'}\n${r.details}`,
  ];
  if (r.category === 'bug' && r.expected) parts.push(`### What I expected\n${r.expected}`);
  if (r.tech) {
    const s = r.tech.settings.map(([k, v]) => `${k}: ${v ? 'on' : 'off'}`).join(', ');
    parts.push([
      '<details><summary>Technical details</summary>', '',
      `- Page: ${r.tech.page}`, `- Browser: ${r.tech.browser}`, `- Viewport: ${r.tech.viewport}`, `- Theme: ${r.tech.theme}`,
      ...(s ? [`- Settings: ${s}`] : []), '', '</details>',
    ].join('\n'));
  }
  parts.push('_Filed from the in-app report form._');
  return parts.join('\n\n');
}

/** Files the issue; returns its number and URL, or null on any failure (status logged, never the token). */
export async function createIssue(r: Report): Promise<{ number: number; url: string } | null> {
  const token = process.env.GITHUB_ISSUES_TOKEN;
  if (!token) return null;
  const repo = process.env.GITHUB_REPO ?? 'lpcruz/project-pahina';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'project-pahina',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ title: issueTitle(r), body: issueBody(r), labels: [GH_LABEL[r.category], 'in-app'] }),
    });
    if (!res.ok) {
      console.error('GitHub issue creation failed with status', res.status);
      return null;
    }
    const data = (await res.json()) as { number?: unknown; html_url?: unknown };
    if (typeof data.number !== 'number' || typeof data.html_url !== 'string') return null;
    return { number: data.number, url: data.html_url };
  } catch {
    console.error('GitHub issue creation failed (network)');
    return null;
  }
}

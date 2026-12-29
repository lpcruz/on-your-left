/**
 * Build a pre-filled "new issue" link for this project's GitHub repo.
 *
 * Nothing is sent anywhere by us: the person reviews the text in the dialog, then GitHub opens with
 * the form filled in, and they submit it from their own GitHub account. The repo is public, so
 * the body only ever carries what the person typed plus (optionally) non-identifying app details.
 */

export const REPO_URL = 'https://github.com/lpcruz/project-pahina';

export type ReportCategory = 'bug' | 'idea' | 'question';

export const CATEGORY_LABELS: Record<ReportCategory, string> = {
  bug: 'Something is wrong',
  idea: 'Idea or suggestion',
  question: 'Question',
};

/** Non-identifying context that helps reproduce a problem. Never names, ids, or activity data. */
export interface TechDetails {
  page: string;
  browser: string;
  viewport: string;
  theme: string;
  settings: Record<string, boolean | undefined>;
}

export interface Report {
  category: ReportCategory;
  title: string;
  details: string;
  expected: string;
  tech: TechDetails | null;
}

export const LIMITS = { title: 100, details: 3000, expected: 1000 } as const;

// The URL (not just the body) has to stay under what browsers and GitHub accept.
const MAX_URL_LENGTH = 7500;

/** `@name` in a public issue would notify whoever owns that GitHub handle: break the mention. */
const defang = (text: string) => text.replace(/@(?=\w)/g, '@\u200b');

function techSection(t: TechDetails): string {
  const settings = Object.entries(t.settings)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${v ? 'on' : 'off'}`)
    .join(', ');
  return [
    '<details><summary>Technical details</summary>',
    '',
    `- Page: ${t.page}`,
    `- Browser: ${t.browser}`,
    `- Viewport: ${t.viewport}`,
    `- Theme: ${t.theme}`,
    ...(settings ? [`- Settings: ${settings}`] : []),
    '',
    '</details>',
  ].join('\n');
}

export function buildIssueTitle(r: Pick<Report, 'category' | 'title'>): string {
  const prefix = r.category === 'bug' ? '[Bug]' : r.category === 'idea' ? '[Idea]' : '[Question]';
  return `${prefix} ${defang(r.title.trim()).slice(0, LIMITS.title)}`;
}

export function buildIssueBody(r: Report): string {
  const parts = [
    `**Type:** ${CATEGORY_LABELS[r.category]}`,
    `### ${r.category === 'bug' ? 'What happened' : 'Details'}\n${defang(r.details.trim()).slice(0, LIMITS.details)}`,
  ];
  if (r.category === 'bug' && r.expected.trim()) {
    parts.push(`### What I expected\n${defang(r.expected.trim()).slice(0, LIMITS.expected)}`);
  }
  if (r.tech) parts.push(techSection(r.tech));
  return parts.join('\n\n');
}

export function buildIssueUrl(r: Report): string {
  const make = (body: string) =>
    `${REPO_URL}/issues/new?title=${encodeURIComponent(buildIssueTitle(r))}&body=${encodeURIComponent(body)}`;
  let url = make(buildIssueBody(r));
  if (url.length > MAX_URL_LENGTH && r.tech) url = make(buildIssueBody({ ...r, tech: null })); // drop the extras first
  return url.length > MAX_URL_LENGTH ? url.slice(0, MAX_URL_LENGTH).replace(/%[0-9A-F]?$/i, '') : url;
}

export function isReady(r: Pick<Report, 'title' | 'details'>): boolean {
  return r.title.trim().length >= 3 && r.details.trim().length >= 3;
}

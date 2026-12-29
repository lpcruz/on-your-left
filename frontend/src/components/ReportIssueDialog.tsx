import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useThemeContext } from '../App';
import { useAuth } from '../context/AuthContext';
import {
  CATEGORY_LABELS, LIMITS, REPO_URL, buildIssueBody, buildIssueTitle, buildIssueUrl, isReady,
} from '../lib/reportIssue';
import type { Report, ReportCategory, TechDetails } from '../lib/reportIssue';

const API = import.meta.env.VITE_API_BASE ?? '';

const field =
  'w-full text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-transparent text-gray-900 dark:text-gray-100';

export default function ReportIssueDialog({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const { theme } = useThemeContext();
  const { pathname } = useLocation();
  const [category, setCategory] = useState<ReportCategory>('bug');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [expected, setExpected] = useState('');
  const [includeTech, setIncludeTech] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filed, setFiled] = useState<{ number: number; url: string } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const tech: TechDetails = useMemo(() => ({
    page: pathname,
    browser: navigator.userAgent,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    theme,
    // Only on/off switches: no names, ids, or Strava data.
    settings: {
      'splits in description': user?.auto_describe,
      'workout title': user?.auto_title,
      'change from previous rep': user?.show_changes,
      'fix late-lapped reps': user?.calibrate_reps,
      'signature line': user?.show_signature,
    },
  }), [pathname, theme, user]);

  const report: Report = { category, title, details, expected, tech: includeTech ? tech : null };
  const ready = isReady(report);

  const openOnGitHub = () => {
    window.open(buildIssueUrl(report), '_blank', 'noopener,noreferrer');
    onClose();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || sending) return;
    if (!user) return openOnGitHub();
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`${API}/api/report`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category, title, details, expected: category === 'bug' ? expected : '',
          tech: includeTech ? { ...tech, settings: Object.fromEntries(Object.entries(tech.settings).filter(([, v]) => v !== undefined)) } : null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { number?: number; url?: string; error?: string };
      if (res.ok && data.number && data.url) setFiled({ number: data.number, url: data.url });
      else setError(data.error ?? 'Something went wrong sending that.');
    } catch {
      setError("Couldn't reach the server.");
    } finally {
      setSending(false);
    }
  }

  if (filed) {
    return (
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div role="dialog" aria-modal="true" className="w-full sm:max-w-md bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xl p-5 space-y-3">
          <h2 className="font-semibold text-gray-900 dark:text-gray-100">Thanks — got it</h2>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Filed as <a href={filed.url} target="_blank" rel="noopener noreferrer" className="text-orange-500 hover:underline">issue #{filed.number}</a>.
          </p>
          <div className="flex justify-end">
            <button onClick={onClose} className="text-sm font-semibold bg-orange-500 hover:bg-orange-600 text-white px-4 py-2 rounded-xl">Done</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xl p-5 space-y-4"
      >
        <div>
          <h2 id="report-title" className="font-semibold text-gray-900 dark:text-gray-100">Report an issue</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            {user
              ? 'This is posted to the project’s public issue tracker on GitHub; no GitHub account needed.'
              : 'This opens GitHub with your report filled in; you’ll need a GitHub account to submit it.'}{' '}
            Reports are public, so don’t include Strava links or personal details.
          </p>
        </div>

        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500">
          What kind?
          <select value={category} onChange={(e) => setCategory(e.target.value as ReportCategory)} className={`${field} mt-1 normal-case font-normal`}>
            {(Object.keys(CATEGORY_LABELS) as ReportCategory[]).map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500">
          Summary
          <input
            ref={titleRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={LIMITS.title}
            placeholder="One line, e.g. “Title says 1x500 on my fartlek”"
            className={`${field} mt-1 normal-case font-normal`}
          />
        </label>

        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500">
          {category === 'bug' ? 'What happened?' : 'Details'}
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            maxLength={LIMITS.details}
            rows={4}
            className={`${field} mt-1 normal-case font-normal`}
          />
        </label>

        {category === 'bug' && (
          <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500">
            What did you expect? <span className="normal-case font-normal">(optional)</span>
            <textarea
              value={expected}
              onChange={(e) => setExpected(e.target.value)}
              maxLength={LIMITS.expected}
              rows={2}
              className={`${field} mt-1 normal-case font-normal`}
            />
          </label>
        )}

        <label className="flex items-start gap-2 text-xs text-gray-600 dark:text-gray-400">
          <input type="checkbox" checked={includeTech} onChange={(e) => setIncludeTech(e.target.checked)} className="mt-0.5" />
          <span>Include technical details (page, browser, which settings are on). No name, ids, or workout data.</span>
        </label>

        {ready && (
          <details className="text-xs text-gray-500">
            <summary className="cursor-pointer">Preview what will be posted</summary>
            <pre className="mt-2 whitespace-pre-wrap break-words bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 rounded-xl p-3 text-gray-800 dark:text-gray-200">
              {buildIssueTitle(report)}
              {'\n\n'}
              {buildIssueBody(report)}
            </pre>
          </details>
        )}

        {error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}{' '}
            <button type="button" onClick={openOnGitHub} className="underline">Open on GitHub instead</button>
          </p>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <a href={`${REPO_URL}/issues`} target="_blank" rel="noopener noreferrer" className="text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300">
            See existing issues
          </a>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="text-sm px-3 py-2 rounded-xl text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800">
              Cancel
            </button>
            <button
              type="submit"
              disabled={!ready || sending}
              className="text-sm font-semibold bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white px-4 py-2 rounded-xl touch-manipulation"
            >
              {sending ? 'Sending…' : user ? 'Send report' : 'Open on GitHub'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

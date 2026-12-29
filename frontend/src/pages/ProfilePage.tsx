import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Header from '../components/Header';
import type { Candidate, PrefKey, PreviewResult, User, Workout } from '../types';
import { DISCONNECT_CONFIRM } from '../lib/disconnect';

const API = import.meta.env.VITE_API_BASE ?? '';

interface ToggleProps {
  checked: boolean;
  onChange: () => void;
  disabled: boolean;
  label: string;
}

function Toggle({ checked, onChange, disabled, label }: ToggleProps) {
  return (
    <button
      onClick={onChange}
      disabled={disabled}
      className={`relative flex-shrink-0 w-11 h-6 rounded-full transition-colors touch-manipulation ${
        checked ? 'bg-orange-500' : 'bg-gray-200 dark:bg-gray-700'
      }`}
      aria-label={label}
      aria-pressed={checked}
    >
      <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
        checked ? 'translate-x-5' : 'translate-x-0'
      }`} />
    </button>
  );
}

function WorkoutRow({ w }: { w: Workout }) {
  const [open, setOpen] = useState(false);
  const date = w.started_at ? new Date(w.started_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  return (
    <div className="p-4">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 text-left touch-manipulation">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{w.name}</p>
          <p className="text-xs text-gray-500">{date} · {w.title_written ? `titled ${w.title_written}` : `${w.lap_count} laps`}</p>
        </div>
        <span className="text-xs text-orange-500">{open ? 'Hide' : 'Splits'}</span>
      </button>
      {open && (
        <pre className="mt-3 text-xs leading-relaxed bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 rounded-xl p-3 overflow-x-auto text-gray-800 dark:text-gray-200">{w.splits_text}</pre>
      )}
    </div>
  );
}

interface ResultPanelProps {
  result: PreviewResult;
  writing: boolean;
  written: string | null;
  onWrite: () => void;
}

function ResultPanel({ result, writing, written, onWrite }: ResultPanelProps) {
  const notes: Record<string, string> = {
    'skipped-not-workout': 'That run isn\'t labeled "Workout" on Strava (or its title doesn\'t contain "workout"), so it would be skipped.',
    'skipped-no-laps': 'No usable laps on that activity, so there\'s nothing to write.',
  };

  return (
    <div className="px-5 pb-4 pt-1 space-y-3">
      {result.error ? (
        <p className="text-sm text-red-500">{result.error}</p>
      ) : result.status !== 'preview' && result.status !== 'unchanged' ? (
        <p className="text-sm text-gray-700 dark:text-gray-300">{(result.status && notes[result.status]) ?? result.status}</p>
      ) : (
        <>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Description</p>
            <pre className="text-sm whitespace-pre-wrap bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 rounded-xl p-3 text-gray-800 dark:text-gray-200">{result.text}</pre>
          </div>
          {result.title && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Title</p>
              <p className="text-sm text-gray-800 dark:text-gray-200">
                <span className="font-mono">{result.title}</span>
                <span className="text-xs text-gray-500">
                  {result.titleApplies
                    ? ` — would replace "${result.currentTitle}"`
                    : result.title === result.currentTitle
                      ? ' — already set'
                      : ' — not applied (title toggle is off, or the current title is yours)'}
                </span>
              </p>
            </div>
          )}
          {result.status === 'preview' && (
            <button
              onClick={onWrite}
              disabled={writing || !!written}
              className="text-sm font-semibold bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white px-4 py-2 rounded-xl touch-manipulation"
            >
              {writing ? 'Writing…' : 'Write to Strava'}
            </button>
          )}
          {written && <p className="text-xs text-gray-700 dark:text-gray-300">{written}</p>}
        </>
      )}
    </div>
  );
}

function PreviewSection() {
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [input, setInput] = useState('');
  const [busyId, setBusyId] = useState<number | string | null>(null);
  const [result, setResult] = useState<PreviewResult | null>(null); // { id, ...preview } | { error }
  const [writing, setWriting] = useState(false);
  const [written, setWritten] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API}/api/workouts/candidates`, { credentials: 'include' })
      .then((r) => (r.ok ? (r.json() as Promise<{ activities: Candidate[] }>) : { activities: [] }))
      .then((d) => setCandidates(d.activities))
      .catch(() => setCandidates([]));
  }, []);

  const isOpen = (id: number | string) => result != null && String(result.id) === String(id);

  async function preview(id: number | string) {
    if (isOpen(id)) { setResult(null); return; } // second click collapses
    setBusyId(id);
    setResult(null);
    setWritten(null);
    try {
      const res = await fetch(`${API}/api/workouts/${id}/preview`, { credentials: 'include' });
      const data = await res.json() as PreviewResult;
      setResult(res.ok ? { id, ...data } : { id, error: data.error || 'Could not load that activity.' });
    } catch {
      setResult({ id, error: 'Something went wrong.' });
    } finally {
      setBusyId(null);
    }
  }

  async function write() {
    setWriting(true);
    try {
      const res = await fetch(`${API}/api/workouts/${result?.id}/apply`, { method: 'POST', credentials: 'include' });
      const data = await res.json() as { status?: string; error?: string };
      setWritten(res.ok ? (data.status === 'updated' ? 'Written to Strava.' : 'Already up to date.') : data.error ?? 'Could not write to Strava.');
    } finally {
      setWriting(false);
    }
  }

  function previewFromInput(e: FormEvent) {
    e.preventDefault();
    const id = input.match(/\d{6,}/)?.[0];
    if (id) preview(id);
    else setResult({ error: 'Paste a Strava activity link or ID.' });
  }

  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
      <div className="p-5 border-b border-gray-100 dark:border-gray-800">
        <h2 className="font-semibold text-gray-900 dark:text-gray-100">Preview a workout</h2>
        <p className="text-xs text-gray-500 mt-0.5">See what would be written, without changing anything on Strava.</p>
      </div>

      <form onSubmit={previewFromInput} className="p-5 flex gap-2 border-b border-gray-100 dark:border-gray-800">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Paste a Strava activity link or ID"
          className="flex-1 min-w-0 text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-transparent text-gray-900 dark:text-gray-100"
        />
        <button type="submit" className="text-sm font-semibold text-orange-500 px-3 touch-manipulation">Preview</button>
      </form>

      {result && !candidates?.some((a) => String(a.id) === String(result?.id)) && (
        <div className="border-b border-gray-100 dark:border-gray-800 pt-3">
          <ResultPanel result={result} writing={writing} written={written} onWrite={write} />
        </div>
      )}

      {candidates === null ? (
        <p className="p-5 text-sm text-gray-500">Loading recent workouts…</p>
      ) : candidates.length === 0 ? (
        <p className="p-5 text-sm text-gray-500">No Workout-labeled runs in the last 30 days. Paste a link above to preview an older one.</p>
      ) : (
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {candidates.map((a) => (
            <div key={a.id}>
              <div className="px-5 py-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-900 dark:text-gray-100 truncate">{a.name}</p>
                  <p className="text-xs text-gray-500">
                    {new Date(a.start_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                    {' · '}{(a.distance / 1609.344).toFixed(1)} mi
                  </p>
                </div>
                <button
                  onClick={() => preview(a.id)}
                  disabled={busyId === a.id}
                  className="text-sm font-semibold text-orange-500 touch-manipulation disabled:opacity-60"
                >
                  {busyId === a.id ? '…' : isOpen(a.id) ? 'Hide' : 'Preview'}
                </button>
              </div>
              {result && isOpen(a.id) && <ResultPanel result={result} writing={writing} written={written} onWrite={write} />}
            </div>
          ))}
        </div>
      )}

    </div>
  );
}

export default function ProfilePage() {
  const { user, setUser, loading, logout, disconnect } = useAuth();
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const justConnected = params.get('auth') === 'success';
  const [toggling, setToggling] = useState(false);
  const [prefError, setPrefError] = useState<string | null>(null);
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const loadWorkouts = useCallback(async () => {
    const res = await fetch(`${API}/api/workouts`, { credentials: 'include' });
    if (res.ok) setWorkouts(((await res.json()) as { workouts: Workout[] }).workouts);
  }, []);

  useEffect(() => {
    if (!loading && !user) navigate('/', { replace: true });
    if (user) loadWorkouts();
  }, [user, loading, navigate, loadWorkouts]);

  async function togglePref(key: PrefKey) {
    if (toggling || !user) return;
    setToggling(true);
    setPrefError(null);
    try {
      const res = await fetch(`${API}/auth/preferences`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: !user[key] }),
      });
      const data = await res.json() as { user?: Partial<User>; error?: string };
      if (!res.ok || !data.user) setPrefError(data.error ?? 'Could not save that setting. Try again.');
      if (data.user) setUser((u) => (u ? { ...u, [key]: data.user?.[key] } : u));
    } finally {
      setToggling(false);
    }
  }

  async function syncNow() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch(`${API}/api/workouts/sync`, { method: 'POST', credentials: 'include' });
      const data = await res.json() as { error?: string; workouts: { status: string }[] };
      if (!res.ok) throw new Error(data.error);
      const n = data.workouts.filter((w) => w.status === 'updated').length;
      setSyncMsg(
        data.workouts.length === 0
          ? 'No workout runs found in the last 14 days. Is the activity labeled "Workout"?'
          : `Checked ${data.workouts.length} workout${data.workouts.length === 1 ? '' : 's'} — ${n} updated.`
      );
      loadWorkouts();
    } catch (e) {
      setSyncMsg(e instanceof Error && e.message ? e.message : 'Something went wrong.');
    } finally {
      setSyncing(false);
    }
  }

  if (loading || !user) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <Header showBack title="Your Workouts" />

      <div className="max-w-lg mx-auto px-4 py-6 space-y-5">
        {justConnected && (
          <div className="bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 rounded-2xl px-4 py-3 text-sm text-green-700 dark:text-green-400">
            Strava connected. Label your next run "Workout" and the splits will appear in its description.
          </div>
        )}

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
          <div className="p-5 flex items-start gap-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Add splits to description</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                When a run is labeled Workout, add its lap splits to the Strava description. Your own
                description text is never touched.
              </p>
            </div>
            <Toggle checked={!!user.auto_describe} onChange={() => togglePref('auto_describe')} disabled={toggling} label="Toggle splits in description" />
          </div>
          <div className="p-5 flex items-start gap-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Label activity title with workout</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                The app will do its best to write the workout as the title, e.g.{' '}
                <span className="font-mono">3(4x400)</span>, <span className="font-mono">2x200, 1x800</span> or{' '}
                <span className="font-mono">20min tempo</span>. It only replaces default titles like "Morning Run" —
                a title you wrote yourself is left alone.
              </p>
            </div>
            <Toggle checked={!!user.auto_title} onChange={() => togglePref('auto_title')} disabled={toggling} label="Toggle workout title" />
          </div>
          <div className="p-5 flex items-start gap-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Show change from the previous rep</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Adds how much each rep moved from the one before, e.g.{' '}
                <span className="font-mono">36, 37 (↑1s), 35 (↓2s)</span>. ↑ means the time went up (slower), ↓ means
                faster. Only compares matching reps, never a tempo against a sprint.
              </p>
            </div>
            <Toggle checked={!!user.show_changes} onChange={() => togglePref('show_changes')} disabled={toggling} label="Toggle change from previous rep" />
          </div>
          <div className="p-5 flex items-start gap-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Fix reps I lapped late</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                If you hit the lap button a few seconds late or early on a track rep, the lap reads short (a 400 shows as
                370m). This uses the run's GPS to time exactly 400m instead. It only changes a rep when the correction is
                confident, and it's accurate to a second or two, so it fixes sloppy laps rather than adding precision.
              </p>
            </div>
            <Toggle checked={!!user.calibrate_reps} onChange={() => togglePref('calibrate_reps')} disabled={toggling} label="Toggle fixing late-lapped reps" />
          </div>
          <div className="p-5 flex items-start gap-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">Add a “Splits by Project Pahina” line</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Adds one short line with a link to this app at the very bottom of your activity description, so people who
                see your workouts can find it. It's the only thing it adds besides the splits, and it comes off the next
                time an activity is updated if you turn this off.
              </p>
            </div>
            <Toggle checked={!!user.show_signature} onChange={() => togglePref('show_signature')} disabled={toggling} label="Toggle signature line" />
          </div>
          {prefError && (
            <p className="px-5 py-3 text-xs text-red-500">Couldn't save that setting: {prefError}</p>
          )}
          <div className="p-5">
            <button
              onClick={syncNow}
              disabled={syncing}
              className="bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 rounded-xl transition-colors touch-manipulation"
            >
              {syncing ? 'Checking Strava…' : 'Update recent workouts now'}
            </button>
            <p className="text-xs text-gray-500 mt-2">
              Scans the last 14 days. Handy if you labeled a run Workout after it synced.
            </p>
            {syncMsg && <p className="text-xs text-gray-700 dark:text-gray-300 mt-2">{syncMsg}</p>}
          </div>
        </div>

        <PreviewSection />

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
          <div className="p-5 border-b border-gray-100 dark:border-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">Recent workouts</h2>
          </div>
          {workouts === null ? (
            <p className="p-5 text-sm text-gray-500">Loading…</p>
          ) : workouts.length === 0 ? (
            <p className="p-5 text-sm text-gray-500">Nothing yet — splits show up here after your next workout.</p>
          ) : (
            <div className="divide-y divide-gray-100 dark:divide-gray-800">
              {workouts.map((w) => <WorkoutRow key={w.strava_activity_id} w={w} />)}
            </div>
          )}
        </div>

        <div className="space-y-1 text-center">
          <button
            onClick={async () => { await logout(); navigate('/'); }}
            className="w-full text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 py-2 transition-colors"
          >
            Sign out
          </button>
          <button
            onClick={async () => {
              if (!window.confirm(DISCONNECT_CONFIRM)) return;
              setDisconnectError(null);
              if (await disconnect()) navigate('/');
              else setDisconnectError('Could not delete your data. Try again.');
            }}
            className="w-full text-sm text-red-500 hover:text-red-600 py-2 transition-colors"
          >
            Disconnect Strava &amp; delete my data
          </button>
          {disconnectError && <p className="text-xs text-red-500">{disconnectError}</p>}
        </div>

      </div>
    </div>
  );
}

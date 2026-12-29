import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Header from '../components/Header.jsx';

const API = import.meta.env.VITE_API_BASE ?? '';

function Toggle({ checked, onChange, disabled, label }) {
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

function WorkoutRow({ w }) {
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

export default function ProfilePage() {
  const { user, setUser, loading, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const justConnected = params.get('auth') === 'success';
  const [toggling, setToggling] = useState(false);
  const [workouts, setWorkouts] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState(null);

  const loadWorkouts = useCallback(async () => {
    const res = await fetch(`${API}/api/workouts`, { credentials: 'include' });
    if (res.ok) setWorkouts((await res.json()).workouts);
  }, []);

  useEffect(() => {
    if (!loading && !user) navigate('/', { replace: true });
    if (user) loadWorkouts();
  }, [user, loading, navigate, loadWorkouts]);

  async function togglePref(key) {
    if (toggling) return;
    setToggling(true);
    try {
      const res = await fetch(`${API}/auth/preferences`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: !user[key] }),
      });
      const data = await res.json();
      if (data.user) setUser((u) => ({ ...u, [key]: data.user[key] }));
    } finally {
      setToggling(false);
    }
  }

  async function syncNow() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await fetch(`${API}/api/workouts/sync`, { method: 'POST', credentials: 'include' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const n = data.workouts.filter((w) => w.status === 'updated').length;
      setSyncMsg(
        data.workouts.length === 0
          ? 'No workout runs found in the last 14 days. Is the activity labeled "Workout"?'
          : `Checked ${data.workouts.length} workout${data.workouts.length === 1 ? '' : 's'} — ${n} updated.`
      );
      loadWorkouts();
    } catch (e) {
      setSyncMsg(e.message || 'Something went wrong.');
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

        <button
          onClick={async () => { await logout(); navigate('/'); }}
          className="w-full text-center text-sm text-red-500 hover:text-red-600 py-2 transition-colors"
        >
          Disconnect Strava
        </button>
      </div>
    </div>
  );
}

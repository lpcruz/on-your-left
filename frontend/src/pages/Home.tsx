import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Header from '../components/Header';
import ReportIssueDialog from '../components/ReportIssueDialog';

const API = import.meta.env.VITE_API_BASE ?? '';

const SAMPLES = [
  { label: '8 × 400m intervals — titled 8x400', text: '1:12, 1:11, 1:13, 1:12, 1:10, 1:09, 1:11, 1:10' },
  { label: 'Tempo for time — titled 20min tempo', text: '20:00 @ 6:35/mi' },
  { label: 'Hill sprints — titled 6x30s', text: '30 @ 5:10/mi, 29 @ 5:12/mi, 31 @ 5:08/mi' },
];

export default function Home() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const [reporting, setReporting] = useState(false);
  const authParam = params.get('auth');
  const authError = authParam === 'denied' || authParam === 'error' || authParam === 'scope';

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <Header />
      <main className="max-w-lg mx-auto px-4 py-8 space-y-6">
        {authError && (
          <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-400">
            {authParam === 'scope'
              ? 'Pahina needs to read your activities and update their descriptions. Connect again and leave all the permission boxes ticked on Strava’s page.'
              : 'Strava connection didn’t complete. Give it another try.'}
          </div>
        )}

        <section className="space-y-3">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 leading-tight">
            Your coach sees your exact splits — without you typing them.
          </h2>
          <p className="text-gray-600 dark:text-gray-400 text-sm leading-relaxed">
            Label a run <strong>Workout</strong> on Strava and Project Pahina writes the lap splits into the
            activity description: the time of every work lap on one line. Track reps show just the times; tempos, hill
            sprints and fartleks add each lap's average mile pace.
          </p>
          {!loading && user ? (
            <Link
              to="/profile"
              className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-semibold px-5 py-3 rounded-2xl transition-colors touch-manipulation"
            >
              Go to your workouts
            </Link>
          ) : (
            <a
              href={`${API}/auth/strava`}
              className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-semibold px-5 py-3 rounded-2xl transition-colors touch-manipulation"
            >
              Connect with Strava
            </a>
          )}
        </section>

        <section className="space-y-3">
          {SAMPLES.map((x) => (
            <div key={x.label}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">{x.label}</h3>
              <p className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl px-4 py-3 text-sm text-gray-800 dark:text-gray-200">{x.text}</p>
            </div>
          ))}
        </section>

        <p className="text-xs text-gray-500 leading-relaxed">
          Project Pahina only reads your activities to write splits (and, if you choose, titles) back to Strava.
          Your Strava tokens are stored encrypted, and you can disconnect and delete everything from your profile at any time.
        </p>

        <p className="text-xs text-gray-500">
          Something wrong, or an idea?{' '}
          <button type="button" onClick={() => setReporting(true)} className="underline hover:text-gray-700 dark:hover:text-gray-300">
            Report an issue
          </button>
        </p>
        {reporting && <ReportIssueDialog onClose={() => setReporting(false)} />}
      </main>
    </div>
  );
}

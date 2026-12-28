import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Header from '../components/Header.jsx';

const API = import.meta.env.VITE_API_BASE ?? '';

const SAMPLE = `⏱ WORKOUT SPLITS
Warm-up: 16:00 · 2.00 mi · 8:00/mi
1. 400m · 1:12 (4:50/mi)
   ↳ rest 1:30 · 0.12 mi
2. 400m · 1:11 (4:46/mi)
   ↳ rest 1:30 · 0.12 mi
3. 400m · 1:10 (4:42/mi)
Cool-down: 9:20 · 1.00 mi · 9:20/mi

3×400m: avg 1:11 · fastest 1:10 · slowest 1:12`;

const TEMPO = `1. 20:00 · 3.04 mi · 6:35/mi`;

export default function Home() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const authError = ['denied', 'error'].includes(params.get('auth'));

  if (!loading && user) return <Navigate to="/profile" replace />;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <Header />
      <main className="max-w-lg mx-auto px-4 py-8 space-y-6">
        {authError && (
          <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-400">
            Strava connection didn't complete. Give it another try.
          </div>
        )}

        <section className="space-y-3">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100 leading-tight">
            Your coach sees your exact splits — without you typing them.
          </h2>
          <p className="text-gray-600 dark:text-gray-400 text-sm leading-relaxed">
            Label a run <strong>Workout</strong> on Strava and On Your Left writes the lap splits into the
            activity description. Distance reps show the time (400m · 1:12). Tempos, hill sprints and fartleks
            show each lap's time, distance and average mile pace.
          </p>
          <a
            href={`${API}/auth/strava`}
            className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-semibold px-5 py-3 rounded-2xl transition-colors touch-manipulation"
          >
            Connect with Strava
          </a>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Intervals</h3>
          <pre className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 text-xs leading-relaxed overflow-x-auto text-gray-800 dark:text-gray-200">{SAMPLE}</pre>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 pt-2">Tempo for time</h3>
          <pre className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 text-xs overflow-x-auto text-gray-800 dark:text-gray-200">{TEMPO}</pre>
        </section>
      </main>
    </div>
  );
}

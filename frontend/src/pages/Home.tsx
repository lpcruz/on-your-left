import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Header from '../components/Header';
import ReportIssueDialog from '../components/ReportIssueDialog';

const API = import.meta.env.VITE_API_BASE ?? '';

// A Google Form (responses go to a private sheet). The link is public by design.
const REQUEST_ACCESS_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSf7uwP5tsTU6CDQy4MjgbtHCx3zg7wpZHSZOqqenm8ZZ1qnaw/viewform';

/** Whether new athletes can sign up right now (GET /auth/status). */
interface Access { full: boolean; inviteOnly: boolean }

export default function Home() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const [reporting, setReporting] = useState(false);
  const [access, setAccess] = useState<Access | null>(null);
  const authParam = params.get('auth');
  const authError = ['denied', 'error', 'scope', 'full', 'invite'].includes(authParam ?? '');
  const invite = params.get('invite');
  const connectHref = `${API}/auth/strava${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;

  useEffect(() => {
    fetch(`${API}/auth/status`)
      .then((r) => r.json() as Promise<Access>)
      .then(setAccess)
      .catch(() => setAccess(null)); // can't tell: show the normal button, the server enforces anyway
  }, []);

  // Closed to newcomers: seats are gone, or it's invite-only and this visitor has no invite link.
  const closed = !!access && (access.full || (access.inviteOnly && !invite));

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <Header />
      <main className="max-w-lg mx-auto px-4 py-8 space-y-6">
        {authError && (
          <div className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-400">
            {authParam === 'scope'
              ? 'Pahina needs to read your activities and update their descriptions. Connect again and leave all the permission boxes ticked on Strava’s page.'
              : authParam === 'full'
                ? 'All the alpha seats are taken right now. Request access below and I’ll let you know when one opens.'
                : authParam === 'invite'
                  ? 'Pahina is invite-only for now. Use the invite link you were sent, or request access below.'
                  : 'Strava connection didn’t complete. Give it another try.'}
          </div>
        )}

        <aside
          aria-label="What “pahina” means"
          className="font-serif border-l-4 border-orange-500 bg-white dark:bg-gray-900 rounded-r-2xl border-y border-r border-gray-200 dark:border-gray-800 px-5 py-4 space-y-2"
        >
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-3xl font-bold text-gray-900 dark:text-gray-100">pa·hi·na</span>
            <span className="text-sm text-gray-500">pah-HEE-nah</span>
          </p>
          <p className="text-sm italic text-gray-500">noun · Tagalog</p>
          <ol className="list-decimal list-outside ml-5 space-y-1 text-gray-800 dark:text-gray-200">
            <li>A page: one leaf of a book or a notebook.</li>
            <li>A coach’s written record of a workout, each rep in order.</li>
          </ol>
          <p className="text-xs text-gray-500">
            <span className="italic">Etymology:</span> borrowed into Tagalog from Spanish <span className="italic">página</span>,
            from Latin <span className="italic">pagina</span>.
          </p>
        </aside>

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
              className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold px-4 py-2 rounded-xl transition-colors touch-manipulation"
            >
              Go to your workouts
            </Link>
          ) : (
            <div className="space-y-2">
              {closed ? (
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  {access?.full ? 'All the alpha seats are taken right now.' : 'Pahina is invite-only for now.'}
                </p>
              ) : (
                <a
                  href={connectHref}
                  className="inline-flex items-center gap-2 bg-orange-500 hover:bg-orange-600 text-white font-semibold px-5 py-3 rounded-2xl transition-colors touch-manipulation"
                >
                  Connect with Strava
                </a>
              )}
              <p className="text-xs text-gray-500">
                {closed ? 'Want in?' : 'Seats are limited during the alpha. No seat yet?'}{' '}
                <a href={REQUEST_ACCESS_URL} target="_blank" rel="noopener noreferrer" className="text-orange-600 dark:text-orange-400 hover:underline">
                  Request access
                </a>
                .
                {closed && (
                  <>
                    {' '}Already connected?{' '}
                    <a href={connectHref} className="text-orange-600 dark:text-orange-400 hover:underline">Sign in</a>.
                  </>
                )}
              </p>
            </div>
          )}
        </section>

        {!loading && !user && (
          <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-5 py-4 space-y-2">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Small alpha: seats are limited</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
              Strava caps new apps at 10 athletes while they're in testing, so I'm opening seats a few at a time. Leave
              your email and I'll let you know when one's free.
            </p>
            <a
              href={REQUEST_ACCESS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center text-sm font-semibold text-orange-600 dark:text-orange-400 hover:underline"
            >
              Request a seat →
            </a>
          </section>
        )}

        <section aria-label="Example of an activity description" className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">What it looks like on an activity</h3>
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 space-y-3 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-sm font-semibold text-gray-600 dark:text-gray-300">J</div>
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 leading-tight">Jane Doe</p>
                <p className="text-xs text-gray-500">Tuesday at 6:12 AM · Track</p>
              </div>
            </div>
            <p className="text-lg font-bold text-gray-900 dark:text-gray-100 leading-tight">8x400</p>
            <div className="flex gap-6 text-sm">
              <div><p className="text-xs text-gray-500">Distance</p><p className="font-semibold text-gray-900 dark:text-gray-100">5.20 mi</p></div>
              <div><p className="text-xs text-gray-500">Moving time</p><p className="font-semibold text-gray-900 dark:text-gray-100">48:12</p></div>
              <div><p className="text-xs text-gray-500">Elevation</p><p className="font-semibold text-gray-900 dark:text-gray-100">62 ft</p></div>
            </div>
            <div className="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-line leading-relaxed">
              {'Felt smooth, a little wind on the back straight.\n\n72, 71, 73, 72, 70, 69, 71, 70\n\n\n'}
              <span className="text-gray-500">find your pahina - {window.location.origin}/?ref=strava</span>
            </div>
          </div>
          <p className="text-[11px] text-gray-400">An illustration with made-up data, not a real activity.</p>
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

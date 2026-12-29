import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import Header from '../components/Header';
import { useAuth } from '../context/AuthContext';
import type { AdminStats, DayCount, Trend } from '../types';

const API = import.meta.env.VITE_API_BASE ?? '';

/** Change vs the previous period: a percentage, "new" when there was nothing before, or null when both are zero. */
function change(cur: number, prev: number): { text: string; dir: 'up' | 'down' | 'flat' } {
  if (cur === prev) return { text: 'no change', dir: 'flat' };
  if (prev === 0) return { text: 'new', dir: 'up' };
  const pct = Math.round(((cur - prev) / prev) * 100);
  return { text: `${Math.abs(pct)}%`, dir: pct > 0 ? 'up' : 'down' };
}

function Delta({ cur, prev, goodWhenUp = true }: { cur: number; prev: number; goodWhenUp?: boolean }) {
  const c = change(cur, prev);
  if (c.dir === 'flat') return <span className="text-xs text-gray-500">{c.text} vs previous 7 days</span>;
  const good = (c.dir === 'up') === goodWhenUp;
  return (
    <span className={`text-xs font-semibold ${good ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
      {c.dir === 'up' ? '▲' : '▼'} {c.text}
      <span className="font-normal text-gray-500"> vs previous 7 days</span>
    </span>
  );
}

/** One bar per day. Plain SVG so there's no chart library to ship. */
function Bars({ series, label, tone = 'orange' }: { series: DayCount[]; label: string; tone?: 'orange' | 'red' }) {
  const w = 300, h = 48, gap = 2;
  const max = Math.max(1, ...series.map((d) => d.count));
  const bw = (w - gap * (series.length - 1)) / series.length;
  const fill = tone === 'red' ? 'fill-red-500' : 'fill-orange-500';
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-12" role="img" aria-label={label} preserveAspectRatio="none">
      {series.map((d, i) => {
        const bh = d.count ? Math.max(3, (d.count / max) * h) : 1.5;
        return (
          <rect key={d.date} x={i * (bw + gap)} y={h - bh} width={bw} height={bh} rx={1}
            className={d.count ? fill : 'fill-gray-300 dark:fill-gray-700'}>
            <title>{`${d.date}: ${d.count}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

function Card({ title, value, sub, children }: { title: string; value: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</p>
      <p className="text-3xl font-bold text-gray-900 dark:text-gray-100 leading-none">{value}</p>
      {sub && <div>{sub}</div>}
      {children}
    </div>
  );
}

function TrendCard({ title, t, unit, tone, goodWhenUp = true }: { title: string; t: Trend; unit: string; tone?: 'orange' | 'red'; goodWhenUp?: boolean }) {
  return (
    <Card
      title={title}
      value={String(t.last7)}
      sub={
        <div className="space-y-0.5">
          <p className="text-xs text-gray-500">{unit} in the last 7 days · {t.total} all time</p>
          <Delta cur={t.last7} prev={t.prev7} goodWhenUp={goodWhenUp} />
        </div>
      }
    >
      <Bars series={t.series} label={`${title}, per day over the last ${t.series.length} days`} tone={tone} />
      <p className="text-[10px] text-gray-400">Per day, last {t.series.length} days</p>
    </Card>
  );
}

function ago(iso: string | null): string {
  if (!iso) return '—';
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days}d ago`;
}

export default function AdminPage() {
  const { user, loading } = useAuth();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.is_admin) return;
    fetch(`${API}/api/admin/stats`, { credentials: 'include' })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? 'Not available' : 'Could not load stats');
        setStats((await r.json()) as AdminStats);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load stats'));
  }, [user?.is_admin]);

  if (loading) return null;
  if (!user?.is_admin) return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <Header title="Admin" showBack />
      <main className="max-w-lg mx-auto px-4 py-6 space-y-4">
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {!stats && !error && <p className="text-sm text-gray-500">Loading…</p>}

        {stats && (
          <>
            <Card
              title="Seats"
              value={`${stats.seats.used} / ${stats.seats.cap}`}
              sub={<p className="text-xs text-gray-500">{Math.max(0, stats.seats.cap - stats.seats.used)} open · Strava limits new apps to {stats.seats.cap} athletes</p>}
            >
              <svg viewBox="0 0 100 6" className="w-full h-2" preserveAspectRatio="none" role="img" aria-label={`${stats.seats.used} of ${stats.seats.cap} seats used`}>
                <rect width="100" height="6" rx="3" className="fill-gray-200 dark:fill-gray-700" />
                <rect width={Math.min(100, (stats.seats.used / stats.seats.cap) * 100)} height="6" rx="3" className="fill-orange-500" />
              </svg>
            </Card>

            <TrendCard title="Signups" t={stats.signups} unit="new athletes" />
            <TrendCard title="Workouts processed" t={stats.workouts} unit="workouts" />

            <Card
              title="Active athletes"
              value={String(stats.active.last7)}
              sub={
                <div className="space-y-0.5">
                  <p className="text-xs text-gray-500">had a workout written in the last 7 days</p>
                  <Delta cur={stats.active.last7} prev={stats.active.prev7} />
                </div>
              }
            />

            <TrendCard title="Errors" t={stats.errors} unit="failed attempts" tone="red" goodWhenUp={false} />
            <p className="text-xs text-gray-500 -mt-2 px-1">
              Error rate this week:{' '}
              <strong className="text-gray-700 dark:text-gray-300">
                {stats.errors.rate7 === null ? 'no attempts yet' : `${(stats.errors.rate7 * 100).toFixed(1)}%`}
              </strong>
              {Object.keys(stats.errors.bySource).length > 0 && (
                <> · {Object.entries(stats.errors.bySource).map(([k, v]) => `${k}: ${v}`).join(', ')}</>
              )}
            </p>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Features switched on</p>
              {stats.features.map((f) => {
                const pct = stats.seats.used ? (f.count / stats.seats.used) * 100 : 0;
                return (
                  <div key={f.key} className="space-y-1">
                    <div className="flex justify-between text-sm text-gray-800 dark:text-gray-200">
                      <span>{f.label}</span>
                      <span className="text-gray-500">{f.count} of {stats.seats.used} ({Math.round(pct)}%)</span>
                    </div>
                    <svg viewBox="0 0 100 4" className="w-full h-1.5" preserveAspectRatio="none" role="img" aria-label={`${f.label}: ${Math.round(pct)}%`}>
                      <rect width="100" height="4" rx="2" className="fill-gray-200 dark:fill-gray-700" />
                      <rect width={pct} height="4" rx="2" className="fill-orange-500" />
                    </svg>
                  </div>
                );
              })}
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Athletes</p>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-gray-500">
                    <tr><th className="py-1 pr-3 font-medium">#</th><th className="pr-3 font-medium">Joined</th><th className="pr-3 font-medium">Last login</th><th className="pr-3 font-medium">Last workout</th><th className="pr-3 font-medium text-right">Workouts</th><th className="font-medium text-right">Errors 7d</th></tr>
                  </thead>
                  <tbody className="text-gray-800 dark:text-gray-200">
                    {stats.athletes.map((a) => (
                      <tr key={a.id} className="border-t border-gray-100 dark:border-gray-800">
                        <td className="py-1.5 pr-3">{a.id}</td>
                        <td className="pr-3">{ago(a.joined)}</td>
                        <td className="pr-3">{ago(a.lastLogin)}</td>
                        <td className="pr-3">{ago(a.lastWorkout)}</td>
                        <td className="pr-3 text-right">{a.workouts}</td>
                        <td className={`text-right ${a.errors7 ? 'text-red-600 dark:text-red-400 font-semibold' : ''}`}>{a.errors7}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[10px] text-gray-400 mt-2">Counts and dates only. Names, splits and activity details are never shown here.</p>
            </div>

            <p className="text-[10px] text-gray-400 text-center">Updated {new Date(stats.generatedAt).toLocaleString()}</p>
          </>
        )}
      </main>
    </div>
  );
}

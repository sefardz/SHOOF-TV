import { useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  BarChart3,
  Film,
  Globe,
  RefreshCw,
  Settings,
  Shield,
  Tag,
  Trash2,
  Tv,
  Users,
} from 'lucide-react';
import type { Lang, Movie, Series, User } from '../types.ts';
import { apiRequest } from '../api.ts';

type AdminTab = 'overview' | 'movies' | 'series' | 'genres' | 'users' | 'seo' | 'settings' | 'backups' | 'updates' | 'audit';

interface AdminDashboardProps {
  user: User;
  lang: Lang;
  onExit: () => void;
  onCatalogChanged: () => void;
}

export function AdminDashboard({ user, lang, onExit, onCatalogChanged }: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [stats, setStats] = useState<any>(null);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [seriesList, setSeriesList] = useState<Series[]>([]);
  const [genres, setGenres] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [settingsRows, setSettingsRows] = useState<any[]>([]);
  const [redirects, setRedirects] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [updateInfo, setUpdateInfo] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Quick create movie state
  const [newMovie, setNewMovie] = useState({
    title_en: '',
    title_ar: '',
    synopsis_en: '',
    release_year: '2026',
    duration_minutes: '105',
    source_url: '',
  });
  const [newSeries, setNewSeries] = useState({ title_en: '', title_ar: '', synopsis_en: '', release_year: '2026' });
  const [newGenre, setNewGenre] = useState({ name_en: '', name_ar: '' });
  const [newRedirect, setNewRedirect] = useState({ source_path: '', target_path: '', status_code: '301' });

  const loadTab = async (target: AdminTab) => {
    setError('');
    try {
      if (target === 'overview') {
        const s = await apiRequest('/api/admin/stats');
        setStats(s);
      } else if (target === 'movies') {
        const m = await apiRequest('/api/admin/movies');
        setMovies(m.movies || []);
      } else if (target === 'series') {
        const s = await apiRequest('/api/admin/series');
        setSeriesList(s.series || []);
      } else if (target === 'genres') {
        const g = await apiRequest('/api/categories');
        setGenres(g.genres || []);
      } else if (target === 'users' && user.role === 'admin') {
        const u = await apiRequest('/api/admin/users');
        setUsers(u.users || []);
      } else if (target === 'seo') {
        const [r, msg] = await Promise.all([
          apiRequest('/api/admin/redirects'),
          apiRequest('/api/admin/messages'),
        ]);
        setRedirects(r.redirects || []);
        setMessages(msg.messages || []);
      } else if (target === 'settings' && user.role === 'admin') {
        const st = await apiRequest('/api/admin/settings');
        setSettingsRows(st.settings || []);
      } else if (target === 'backups' && user.role === 'admin') {
        const b = await apiRequest('/api/backups');
        setBackups(b.backups || []);
      } else if (target === 'updates' && user.role === 'admin') {
        const u = await apiRequest('/api/updates');
        setUpdateInfo(u);
      } else if (target === 'audit' && user.role === 'admin') {
        const a = await apiRequest('/api/admin/audit-logs');
        setAuditLogs(a.logs || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin data.');
    }
  };

  useEffect(() => {
    loadTab(tab);
  }, [tab]);

  const notify = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(''), 3500);
  };

  const handleCreateMovie = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/movies', {
        method: 'POST',
        body: JSON.stringify({
          ...newMovie,
          release_year: Number(newMovie.release_year),
          duration_minutes: Number(newMovie.duration_minutes),
        }),
      });
      setNewMovie({ title_en: '', title_ar: '', synopsis_en: '', release_year: '2026', duration_minutes: '105', source_url: '' });
      notify('Movie published to catalog.');
      onCatalogChanged();
      loadTab('movies');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create movie.');
    }
  };

  const handleDeleteMovie = async (id: number) => {
    await apiRequest(`/api/admin/movies/${id}`, { method: 'DELETE' });
    notify('Movie deleted.');
    onCatalogChanged();
    loadTab('movies');
  };

  const handleCreateSeries = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/series', {
        method: 'POST',
        body: JSON.stringify({ ...newSeries, release_year: Number(newSeries.release_year) }),
      });
      setNewSeries({ title_en: '', title_ar: '', synopsis_en: '', release_year: '2026' });
      notify('Series added.');
      onCatalogChanged();
      loadTab('series');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add series.');
    }
  };

  const handleCreateGenre = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/genres', { method: 'POST', body: JSON.stringify(newGenre) });
      setNewGenre({ name_en: '', name_ar: '' });
      notify('Genre created.');
      loadTab('genres');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create genre.');
    }
  };

  const handleCreateBackup = async () => {
    try {
      await apiRequest('/api/backups', {
        method: 'POST',
        body: JSON.stringify({ backup_type: 'full', note: 'Manual admin snapshot' }),
      });
      notify('Backup created and SHA-256 checksum recorded.');
      loadTab('backups');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup failed.');
    }
  };

  const handleVerifyBackup = async (id: number) => {
    const r = await apiRequest(`/api/backups/${id}/verify`, { method: 'POST' });
    notify(r.valid ? 'Backup SHA-256 checksum verified.' : 'Checksum mismatch!');
  };

  const handleSaveSetting = async (key: string, value: string) => {
    await apiRequest('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ settings: { [key]: value } }),
    });
    notify(`Saved ${key}.`);
  };

  const allNavItems: { id: AdminTab; label: string; icon: any; strict?: boolean }[] = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'movies', label: 'Movies', icon: Film },
    { id: 'series', label: 'Series', icon: Tv },
    { id: 'genres', label: 'Genres', icon: Tag },
    { id: 'seo', label: 'SEO & Inbox', icon: Globe },
    { id: 'users', label: 'Users', icon: Users, strict: true },
    { id: 'settings', label: 'Settings', icon: Settings, strict: true },
    { id: 'backups', label: 'Backups', icon: Archive, strict: true },
    { id: 'updates', label: 'Updates', icon: RefreshCw, strict: true },
    { id: 'audit', label: 'Audit Logs', icon: Shield, strict: true },
  ];
  const navItems = allNavItems.filter((n) => !n.strict || user.role === 'admin');

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-8 md:flex-row">
        {/* Sidebar */}
        <aside className="w-full shrink-0 md:w-60">
          <div className="mb-6">
            <h1 className="font-display text-lg font-semibold text-white">SHOOF LIVE Admin</h1>
            <p className="mt-0.5 text-xs text-zinc-400">
              {user.email} · {user.role}
            </p>
          </div>
          <nav className="flex flex-row flex-wrap gap-1 md:flex-col">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-start text-sm whitespace-nowrap transition ${
                    tab === item.id ? 'bg-[#18181D] font-medium text-[#E89D24]' : 'text-zinc-400 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          <button
            type="button"
            onClick={onExit}
            className="mt-6 w-full rounded-lg border border-white/15 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
          >
            {lang === 'ar' ? 'العودة للموقع' : 'Exit to Storefront'}
          </button>
        </aside>

        {/* Main Workspace */}
        <main className="min-w-0 flex-1 space-y-6">
          {feedback ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
              {feedback}
            </div>
          ) : null}
          {error ? (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
              {error}
            </div>
          ) : null}

          {tab === 'overview' && stats ? (
            <div className="space-y-8">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {[
                  ['Total Movies', stats.totals.movies],
                  ['Total Series', stats.totals.series],
                  ['Episodes', stats.totals.episodes],
                  ['Registered Users', stats.totals.users],
                  ['Total Views', stats.totals.total_views.toLocaleString()],
                  ['Saved Favorites', stats.totals.favorites],
                  ['Unread Messages', stats.totals.unread_messages],
                ].slice(0, 4).map(([label, val]) => (
                  <div key={String(label)} className="rounded-xl border border-white/10 bg-[#121216] p-5">
                    <p className="text-xs text-zinc-400">{label}</p>
                    <p className="mt-2 font-mono-data text-2xl font-semibold text-white">{val}</p>
                  </div>
                ))}
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <section className="rounded-xl border border-white/10 bg-[#121216] p-5">
                  <h2 className="mb-4 text-sm font-semibold text-white">Most Viewed Titles</h2>
                  <div className="divide-y divide-white/10 text-sm">
                    {[...(stats.top_movies || []), ...(stats.top_series || [])]
                      .sort((a, b) => b.views_count - a.views_count)
                      .slice(0, 6)
                      .map((item: any) => (
                        <div key={item.slug} className="flex items-center justify-between py-2.5">
                          <span className="truncate text-zinc-200">{item.title_en}</span>
                          <span className="font-mono-data text-xs text-zinc-400">{item.views_count.toLocaleString()}</span>
                        </div>
                      ))}
                  </div>
                </section>

                <section className="rounded-xl border border-white/10 bg-[#121216] p-5">
                  <h2 className="mb-4 text-sm font-semibold text-white">Recent Activity</h2>
                  <div className="divide-y divide-white/10 text-xs">
                    {(stats.recent_activity || []).slice(0, 6).map((log: any) => (
                      <div key={log.id} className="flex items-center justify-between gap-4 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-200">{log.action}</p>
                          <p className="truncate text-zinc-500">{log.actor_email}</p>
                        </div>
                        <span className="shrink-0 font-mono-data text-zinc-500">{String(log.created_at).slice(0, 16)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          ) : null}

          {tab === 'movies' ? (
            <div className="space-y-6">
              <form onSubmit={handleCreateMovie} className="grid gap-3 rounded-xl border border-white/10 bg-[#121216] p-5 sm:grid-cols-2">
                <h2 className="sm:col-span-2 text-sm font-semibold text-white">Add Movie</h2>
                <input required placeholder="English Title" value={newMovie.title_en} onChange={(e) => setNewMovie({ ...newMovie, title_en: e.target.value })} className="rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input placeholder="Arabic Title" value={newMovie.title_ar} onChange={(e) => setNewMovie({ ...newMovie, title_ar: e.target.value })} className="rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input required placeholder="Synopsis" value={newMovie.synopsis_en} onChange={(e) => setNewMovie({ ...newMovie, synopsis_en: e.target.value })} className="sm:col-span-2 rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input placeholder="Release Year" value={newMovie.release_year} onChange={(e) => setNewMovie({ ...newMovie, release_year: e.target.value })} className="rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input placeholder="Authorized MP4/HLS Source URL (optional)" value={newMovie.source_url} onChange={(e) => setNewMovie({ ...newMovie, source_url: e.target.value })} className="rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <button type="submit" className="sm:col-span-2 rounded-lg bg-[#E89D24] py-2 text-sm font-semibold text-[#09090B] hover:bg-[#F3AE3B]">
                  Publish Movie
                </button>
              </form>

              <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#121216]">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-white/10 text-xs text-zinc-400">
                    <tr>
                      <th className="px-4 py-3 text-start">Title</th>
                      <th className="px-4 py-3 text-start">Year</th>
                      <th className="px-4 py-3 text-end">Views</th>
                      <th className="px-4 py-3 text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {movies.map((m) => (
                      <tr key={m.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 text-white">{m.title_en}</td>
                        <td className="px-4 py-3 font-mono-data text-zinc-400">{m.release_year}</td>
                        <td className="px-4 py-3 text-end font-mono-data text-zinc-400">{m.views_count.toLocaleString()}</td>
                        <td className="px-4 py-3 text-end">
                          <button type="button" onClick={() => handleDeleteMovie(m.id)} className="text-zinc-400 hover:text-red-400" aria-label="Delete movie">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {tab === 'series' ? (
            <div className="space-y-6">
              <form onSubmit={handleCreateSeries} className="grid gap-3 rounded-xl border border-white/10 bg-[#121216] p-5 sm:grid-cols-2">
                <h2 className="sm:col-span-2 text-sm font-semibold text-white">Add Series</h2>
                <input required placeholder="English Title" value={newSeries.title_en} onChange={(e) => setNewSeries({ ...newSeries, title_en: e.target.value })} className="rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input placeholder="Arabic Title" value={newSeries.title_ar} onChange={(e) => setNewSeries({ ...newSeries, title_ar: e.target.value })} className="rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input required placeholder="Synopsis" value={newSeries.synopsis_en} onChange={(e) => setNewSeries({ ...newSeries, synopsis_en: e.target.value })} className="sm:col-span-2 rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <button type="submit" className="sm:col-span-2 rounded-lg bg-[#E89D24] py-2 text-sm font-semibold text-[#09090B]">
                  Publish Series
                </button>
              </form>
              <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#121216]">
                {seriesList.map((s) => (
                  <div key={s.id} className="flex items-center justify-between px-4 py-3 text-sm">
                    <div>
                      <p className="font-medium text-white">{s.title_en}</p>
                      <p className="text-xs text-zinc-400">{s.season_count} seasons · {s.episode_count} episodes</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/admin/series/${s.id}`, { method: 'DELETE' });
                        loadTab('series');
                        onCatalogChanged();
                      }}
                      className="text-zinc-400 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {tab === 'genres' ? (
            <div className="space-y-6">
              <form onSubmit={handleCreateGenre} className="flex flex-wrap gap-3 rounded-xl border border-white/10 bg-[#121216] p-5">
                <input required placeholder="Genre (EN)" value={newGenre.name_en} onChange={(e) => setNewGenre({ ...newGenre, name_en: e.target.value })} className="flex-1 rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input placeholder="Genre (AR)" value={newGenre.name_ar} onChange={(e) => setNewGenre({ ...newGenre, name_ar: e.target.value })} className="flex-1 rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <button type="submit" className="rounded-lg bg-[#E89D24] px-5 py-2 text-sm font-semibold text-[#09090B]">Add</button>
              </form>
              <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#121216]">
                {genres.map((g) => (
                  <div key={g.id} className="flex items-center justify-between px-4 py-3 text-sm">
                    <span className="text-white">{g.name_en} · <span className="text-zinc-400">{g.name_ar}</span></span>
                    <button type="button" onClick={async () => { await apiRequest(`/api/admin/genres/${g.id}`, { method: 'DELETE' }); loadTab('genres'); }} className="text-zinc-400 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {tab === 'users' ? (
            <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#121216]">
              <table className="w-full text-sm">
                <thead className="border-b border-white/10 text-xs text-zinc-400">
                  <tr>
                    <th className="px-4 py-3 text-start">Email</th>
                    <th className="px-4 py-3 text-start">Role</th>
                    <th className="px-4 py-3 text-start">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3 text-white">{u.email}</td>
                      <td className="px-4 py-3">
                        <select
                          value={u.role}
                          onChange={async (e) => {
                            await apiRequest(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ role: e.target.value }) });
                            loadTab('users');
                          }}
                          className="rounded border border-white/10 bg-[#09090B] px-2 py-1 text-xs text-white"
                        >
                          <option value="viewer">viewer</option>
                          <option value="editor">editor</option>
                          <option value="admin">admin</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={u.status}
                          onChange={async (e) => {
                            await apiRequest(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) });
                            loadTab('users');
                          }}
                          className="rounded border border-white/10 bg-[#09090B] px-2 py-1 text-xs text-white"
                        >
                          <option value="active">active</option>
                          <option value="suspended">suspended</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === 'seo' ? (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiRequest('/api/admin/redirects', { method: 'POST', body: JSON.stringify(newRedirect) });
                  setNewRedirect({ source_path: '', target_path: '', status_code: '301' });
                  loadTab('seo');
                  notify('Redirect rule created.');
                }}
                className="flex flex-wrap gap-3 rounded-xl border border-white/10 bg-[#121216] p-5"
              >
                <input required placeholder="/old-path" value={newRedirect.source_path} onChange={(e) => setNewRedirect({ ...newRedirect, source_path: e.target.value })} className="flex-1 rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <input required placeholder="/movie/the-last-meridian" value={newRedirect.target_path} onChange={(e) => setNewRedirect({ ...newRedirect, target_path: e.target.value })} className="flex-1 rounded-lg border border-white/10 bg-[#09090B] px-3 py-2 text-sm text-white" />
                <button type="submit" className="rounded-lg bg-[#E89D24] px-5 py-2 text-sm font-semibold text-[#09090B]">Add 301</button>
              </form>
              <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#121216] text-sm">
                <div className="flex items-center justify-between px-4 py-3 text-xs text-zinc-400">
                  <span>Dynamic SEO Endpoints</span>
                  <div className="flex gap-4">
                    <a href="/sitemap.xml" target="_blank" rel="noreferrer" className="text-[#E89D24] hover:underline">/sitemap.xml</a>
                    <a href="/robots.txt" target="_blank" rel="noreferrer" className="text-[#E89D24] hover:underline">/robots.txt</a>
                  </div>
                </div>
                {redirects.map((r) => (
                  <div key={r.id} className="flex items-center justify-between px-4 py-3">
                    <span className="font-mono-data text-xs text-zinc-200">{r.source_path} → {r.target_path} ({r.status_code})</span>
                    <button type="button" onClick={async () => { await apiRequest(`/api/admin/redirects/${r.id}`, { method: 'DELETE' }); loadTab('seo'); }} className="text-zinc-400 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </div>
              {messages.length > 0 ? (
                <div className="rounded-xl border border-white/10 bg-[#121216] p-5">
                  <h3 className="mb-3 text-sm font-semibold text-white">Contact Messages</h3>
                  <div className="divide-y divide-white/10 text-xs">
                    {messages.map((m) => (
                      <div key={m.id} className="py-3">
                        <p className="font-medium text-white">{m.subject} · {m.name} ({m.email})</p>
                        <p className="mt-1 text-zinc-400">{m.message}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'settings' ? (
            <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#121216] p-5">
              {settingsRows.map((row) => (
                <div key={row.key} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-mono-data text-xs text-zinc-200">{row.key}</p>
                    <p className="text-[11px] text-zinc-500">{row.group_name}</p>
                  </div>
                  <div className="flex gap-2 sm:w-80">
                    <input
                      defaultValue={row.value}
                      onBlur={(e) => {
                        if (e.target.value !== row.value) handleSaveSetting(row.key, e.target.value);
                      }}
                      className="flex-1 rounded-lg border border-white/10 bg-[#09090B] px-3 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {tab === 'backups' ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Database & Configuration Backups</h2>
                <button type="button" onClick={handleCreateBackup} className="rounded-lg bg-[#E89D24] px-4 py-2 text-xs font-semibold text-[#09090B]">
                  Create Full Backup
                </button>
              </div>
              <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#121216] text-xs">
                {backups.length === 0 ? (
                  <p className="p-5 text-zinc-400">No backups created yet.</p>
                ) : (
                  backups.map((b) => (
                    <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="font-mono-data text-white">{b.filename}</p>
                        <p className="text-zinc-500">{(b.size_bytes / 1024).toFixed(1)} KB · SHA-256: {String(b.sha256).slice(0, 16)}…</p>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => handleVerifyBackup(b.id)} className="rounded border border-white/15 px-3 py-1 text-zinc-200 hover:bg-white/10">Verify</button>
                        <button type="button" onClick={async () => { await apiRequest(`/api/backups/${b.id}`, { method: 'DELETE' }); loadTab('backups'); }} className="text-zinc-400 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : null}

          {tab === 'updates' && updateInfo ? (
            <div className="space-y-4 rounded-xl border border-white/10 bg-[#121216] p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-white">Version {updateInfo.current_version}</h2>
                  <p className="mt-1 text-xs text-zinc-400">Channel: {updateInfo.channel} · Runtime: {updateInfo.node_version}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const r = await apiRequest('/api/updates/check', { method: 'POST' });
                    notify(`Checked at ${new Date(r.checked_at).toLocaleTimeString()} — up to date.`);
                  }}
                  className="rounded-lg bg-[#E89D24] px-4 py-2 text-xs font-semibold text-[#09090B]"
                >
                  Check for Updates
                </button>
              </div>
              <div className="border-t border-white/10 pt-4 text-xs text-zinc-400">
                Migrations applied: {(updateInfo.migrations || []).map((m: any) => `${m.version}_${m.name}`).join(', ')}
              </div>
            </div>
          ) : null}

          {tab === 'audit' ? (
            <div className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#121216] text-xs">
              {auditLogs.map((l) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <span className="font-mono-data text-white">{l.action}</span>
                    <span className="ms-2 text-zinc-400">{l.actor_email}</span>
                    {l.details ? <span className="ms-2 text-zinc-500">· {l.details}</span> : null}
                  </div>
                  <span className="font-mono-data text-zinc-500">{l.created_at}</span>
                </div>
              ))}
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}

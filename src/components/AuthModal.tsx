import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { Lang, User } from '../types.ts';
import { apiRequest, setAuthToken } from '../api.ts';

interface AuthModalProps {
  lang: Lang;
  initialMode?: 'login' | 'register' | 'reset' | 'claim';
  onClose: () => void;
  onSuccess: (user: User) => void;
}

export function AuthModal({ lang, initialMode = 'login', onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset' | 'claim'>(initialMode);
  const [needsClaim, setNeedsClaim] = useState(false);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    apiRequest<{ needs_first_run_setup: boolean }>('/api/auth/setup-status')
      .then((res) => {
        setNeedsClaim(res.needs_first_run_setup);
        if (res.needs_first_run_setup && initialMode === 'claim') {
          setMode('claim');
        }
      })
      .catch(() => {});
  }, [initialMode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuthToken(res.token);
        onSuccess(res.user);
      } else if (mode === 'register') {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, full_name: fullName, password, preferred_lang: lang }),
        });
        setAuthToken(res.token);
        onSuccess(res.user);
      } else if (mode === 'claim') {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/claim-admin', {
          method: 'POST',
          body: JSON.stringify({ email, full_name: fullName || 'Administrator', password }),
        });
        setAuthToken(res.token);
        onSuccess(res.user);
      } else {
        const res = await apiRequest<{ message: string }>('/api/auth/password-reset-request', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-md rounded-xl border border-white/10 bg-[#121216] p-7">
        <button
          type="button"
          onClick={onClose}
          className="absolute end-4 top-4 flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="font-display text-2xl font-semibold text-white">
          {mode === 'login' && (lang === 'ar' ? 'تسجيل الدخول' : 'Sign In')}
          {mode === 'register' && (lang === 'ar' ? 'إنشاء حساب جديد' : 'Create Account')}
          {mode === 'claim' && (lang === 'ar' ? 'إعداد حساب المدير الأول' : 'Claim First Administrator')}
          {mode === 'reset' && (lang === 'ar' ? 'استعادة كلمة المرور' : 'Reset Password')}
        </h2>
        <p className="mt-1.5 text-sm text-zinc-400">
          {mode === 'claim'
            ? lang === 'ar'
              ? 'أنشئ حساب المدير الأساسي لمرة واحدة لحماية لوحة التحكم.'
              : 'Set up the one-time site administrator password to unlock the Admin Console.'
            : lang === 'ar'
              ? 'أدر مفضلاتك وتابع المشاهدة من حيث توقفت.'
              : 'Access favorites, watch history, and continue watching across sessions.'}
        </p>

        {/* Segmented mode tabs */}
        <div className="mt-5 flex gap-1 rounded-lg bg-[#09090B] p-1">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(''); setNotice(''); }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${mode === 'login' ? 'bg-[#1F1F26] text-white' : 'text-zinc-400 hover:text-white'}`}
          >
            {lang === 'ar' ? 'دخول' : 'Sign In'}
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(''); setNotice(''); }}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${mode === 'register' ? 'bg-[#1F1F26] text-white' : 'text-zinc-400 hover:text-white'}`}
          >
            {lang === 'ar' ? 'حساب جديد' : 'Register'}
          </button>
          {needsClaim ? (
            <button
              type="button"
              onClick={() => { setMode('claim'); setError(''); setNotice(''); }}
              className={`flex-1 rounded-md py-1.5 text-xs font-medium transition ${mode === 'claim' ? 'bg-[#E89D24] text-[#09090B]' : 'text-[#E89D24] hover:text-[#F3AE3B]'}`}
            >
              {lang === 'ar' ? 'إعداد المدير' : 'Admin Setup'}
            </button>
          ) : null}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {(mode === 'register' || mode === 'claim') ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                {lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={lang === 'ar' ? 'الاسم الكامل' : 'Sami Mansour'}
                className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#E89D24] focus:outline-none"
              />
            </div>
          ) : null}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              {lang === 'ar' ? 'البريد الإلكتروني' : 'Email Address'}
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#E89D24] focus:outline-none"
            />
          </div>

          {mode !== 'reset' ? (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300">
                {lang === 'ar' ? 'كلمة المرور' : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={mode === 'login' ? 1 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-white/10 bg-[#09090B] px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#E89D24] focus:outline-none"
              />
            </div>
          ) : null}

          {error ? <p className="text-xs text-red-400">{error}</p> : null}
          {notice ? <p className="text-xs text-emerald-400">{notice}</p> : null}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[#E89D24] py-2.5 text-sm font-semibold text-[#09090B] transition hover:bg-[#F3AE3B] disabled:opacity-50"
          >
            {loading
              ? '...'
              : mode === 'login'
                ? lang === 'ar' ? 'دخول' : 'Sign In'
                : mode === 'register'
                  ? lang === 'ar' ? 'إنشاء الحساب' : 'Create Account'
                  : mode === 'claim'
                    ? lang === 'ar' ? 'تأكيد حساب المدير' : 'Create Administrator'
                    : lang === 'ar' ? 'إرسال رابط الاستعادة' : 'Request Recovery'}
          </button>
        </form>

        {mode === 'login' ? (
          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => setMode('reset')}
              className="text-xs text-zinc-400 underline-offset-4 hover:text-white hover:underline"
            >
              {lang === 'ar' ? 'نسيت كلمة المرور؟' : 'Forgot your password?'}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

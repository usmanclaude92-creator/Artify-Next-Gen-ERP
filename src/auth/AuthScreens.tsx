import React, { useState } from 'react';
import { BrandLogo } from '../components/common/BrandLogo';
import { TextField } from '../components/common/FormField';
import { useLocale } from '../i18n/LocaleContext';
import { useAuth } from './AuthContext';

// Full-screen states shown instead of the app until the user is signed in and the API has recognised them.

const Frame: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <main className="min-h-screen flex items-center justify-center bg-slate-100 dark:bg-slate-950 p-4">
    <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-6 space-y-4">
      <BrandLogo variant="lockup" className="h-10 w-auto" alt="Artify" />
      <h1 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h1>
      {children}
    </div>
  </main>
);

const primary =
  'w-full px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer';

const SignInForm: React.FC = () => {
  const { t } = useLocale();
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Frame title={t('auth.title')}>
      <p className="text-xs text-slate-600 dark:text-slate-400">{t('auth.subtitle')}</p>
      <form
        className="space-y-3"
        onSubmit={async e => {
          e.preventDefault();
          setBusy(true);
          setFailed(false);
          const ok = await signIn(email.trim(), password);
          setPassword('');
          setFailed(!ok);
          setBusy(false);
        }}
      >
        <TextField label={t('auth.email')} type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
        <TextField label={t('auth.password')} type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
        {failed && (
          <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
            {t('auth.failed')}
          </p>
        )}
        <button type="submit" disabled={busy || !email || !password} className={primary}>
          {busy ? t('auth.signingIn') : t('auth.signIn')}
        </button>
      </form>
    </Frame>
  );
};

const MfaForm: React.FC = () => {
  const { t } = useLocale();
  const { verifyMfa, signOut } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <Frame title={t('auth.mfaTitle')}>
      <p className="text-xs text-slate-600 dark:text-slate-400">{t('auth.mfaHint')}</p>
      <form
        className="space-y-3"
        onSubmit={async e => {
          e.preventDefault();
          setBusy(true);
          setFailed(false);
          const ok = await verifyMfa(code.trim());
          setCode('');
          setFailed(!ok);
          setBusy(false);
        }}
      >
        <TextField label={t('auth.code')} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
        {failed && (
          <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
            {t('auth.mfaFailed')}
          </p>
        )}
        <button type="submit" disabled={busy || code.length !== 6} className={primary}>
          {t('auth.verify')}
        </button>
      </form>
      <button type="button" onClick={() => void signOut()} className="text-xs text-slate-600 dark:text-slate-400 underline cursor-pointer">
        {t('auth.signOut')}
      </button>
    </Frame>
  );
};

/** Renders instead of the app whenever the user must not see it yet. Returns null when the app may be shown. */
export const AuthGate: React.FC = () => {
  const { t } = useLocale();
  const { status, reason, signOut } = useAuth();
  if (status === 'demo' || status === 'signed-in') return null;
  if (status === 'loading' || status === 'authorizing') {
    return (
      <Frame title={t('auth.checking')}>
        <p role="status" className="text-xs text-slate-600 dark:text-slate-400">
          {t('auth.checkingHint')}
        </p>
      </Frame>
    );
  }
  if (status === 'signed-out') return <SignInForm />;
  if (status === 'mfa') return <MfaForm />;
  if (status === 'misconfigured') {
    return (
      <Frame title={t('auth.misconfigured')}>
        <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">
          {reason}
        </p>
      </Frame>
    );
  }
  const known = ['unknown_user', 'account_disabled', 'mfa_required', 'unknown_tenant', 'session_rejected'];
  return (
    <Frame title={t('auth.deniedTitle')}>
      <p role="alert" className="text-xs text-slate-700 dark:text-slate-300">
        {t(`auth.denied.${known.includes(reason ?? '') ? reason : 'generic'}` as never)}
      </p>
      <button type="button" onClick={() => void signOut()} className={primary}>
        {t('auth.signOut')}
      </button>
    </Frame>
  );
};

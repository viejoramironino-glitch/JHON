import React, { useEffect, useMemo, useState } from 'react';
import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  ShieldCheck,
  Store,
  Tv,
} from 'lucide-react';
import {
  ApiError,
  api,
  buildFirebaseAdminProfile,
  mapFirebaseAuthError,
} from '../lib/api.ts';
import { auth, googleProvider } from '../lib/firebase.ts';
import { ADMIN_EMAIL, getCatalogSummaryCounts, isAdminEmail } from '../lib/localCatalog.ts';
import type { UserProfile } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

type AuthMode =
  | 'login'
  | 'register'
  | 'forgot'
  | 'admin_login'
  | 'reseller_login';

interface AuthScreenProps {
  initialResetToken?: string | null;
  initialResellerSlug?: string | null;
  onAuthenticated: (token: string, user: UserProfile, targetSection?: 'countries' | 'admin') => void;
  onClearResetToken: () => void;
  onClearResellerSlug?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialResellerSlug,
  onAuthenticated,
  onClearResetToken,
  onClearResellerSlug,
}) => {
  const [mode, setMode] = useState<AuthMode>(
    initialResellerSlug ? 'reseller_login' : 'login'
  );

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const catalogSummary = useMemo(() => {
    const counts = getCatalogSummaryCounts();
    return {
      estLive: counts.standarLive.toLocaleString('es-ES'),
      clsLive: counts.clasicoLive.toLocaleString('es-ES'),
      prmLive: counts.premiumLive.toLocaleString('es-ES'),
      moviesCount: counts.moviesCount,
      kidsMoviesCount: counts.kidsMoviesCount,
      cuentosCount: counts.cuentosCount,
      musicVideosCount: counts.musicVideosCount,
      seriesCount: counts.seriesCount,
      episodesCount: counts.episodesCount.toLocaleString('es-ES'),
    };
  }, []);

  useEffect(() => {
    if (initialResellerSlug) {
      setMode('reseller_login');
    }
  }, [initialResellerSlug]);

  // Handle Google redirect completion directly in Firebase Auth without any backend call
  useEffect(() => {
    let active = true;
    getRedirectResult(auth)
      .then(async (cred) => {
        if (!active || !cred?.user) return;
        if (isAdminEmail(cred.user.email)) {
          onAuthenticated(
            `firebase-admin:${cred.user.uid}`,
            buildFirebaseAdminProfile(cred.user),
            'admin'
          );
          return;
        }
        const me = await api.getMe();
        if (active) {
          onAuthenticated(me.token, me.user, 'countries');
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        const mapped = mapFirebaseAuthError(
          err,
          'No se pudo completar el inicio de sesión con Google.',
          'login'
        );
        setErrorMsg(mapped.message);
      });
    return () => {
      active = false;
    };
  }, [onAuthenticated]);

  const clearFeedback = () => {
    setErrorMsg('');
    setSuccessMsg('');
  };

  const openResellerAccess = () => {
    clearFeedback();
    if (mode === 'admin_login') {
      setEmail('');
    }
    setPassword('');
    setShowPassword(false);
    setMode('reseller_login');
  };

  const openAdminAccess = () => {
    clearFeedback();
    setShowPassword(false);
    setEmail(ADMIN_EMAIL);
    setPassword('');
    setMode('admin_login');
  };

  const handleGoogleSignIn = async (targetSection?: 'countries' | 'admin') => {
    clearFeedback();
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (isAdminEmail(cred.user.email)) {
        onAuthenticated(
          `firebase-admin:${cred.user.uid}`,
          buildFirebaseAdminProfile(cred.user),
          'admin'
        );
        return;
      }

      if (targetSection === 'admin') {
        await signOut(auth).catch(() => {});
        setErrorMsg(
          `Esta cuenta de Google no es el Administrador autorizado (${ADMIN_EMAIL}).`
        );
        return;
      }

      const me = await api.getMe();
      onAuthenticated(me.token, me.user, 'countries');
    } catch (err: unknown) {
      const fbCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (fbCode === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirErr) {
          setErrorMsg(
            mapFirebaseAuthError(redirErr, 'No se pudo abrir la redirección de Google.', 'login').message
          );
        }
      } else {
        setErrorMsg(
          mapFirebaseAuthError(
            err,
            'No se pudo completar el acceso con Google. Verifica las ventanas emergentes.',
            'login'
          ).message
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);

    try {
      if (mode === 'admin_login') {
        await handleGoogleSignIn('admin');
        return;
      }

      if (mode === 'login' || mode === 'reseller_login') {
        const cleanEmail = email.trim().toLowerCase();
        const cleanPassword = password.trim();
        const res = await api.login({
          email: cleanEmail,
          password: cleanPassword,
          resellerSlug:
            mode === 'reseller_login' && initialResellerSlug ? initialResellerSlug : undefined,
        });

        if (
          mode === 'reseller_login' &&
          res.user.role !== 'reseller' &&
          res.user.role !== 'admin'
        ) {
          await signOut(auth).catch(() => {});
          setErrorMsg(
            'Esta cuenta no pertenece a un panel de revendedor. Usa el acceso normal de clientes.'
          );
          return;
        }

        onAuthenticated(
          res.token,
          res.user,
          res.user.role === 'admin' ? 'admin' : 'countries'
        );
      } else if (mode === 'register') {
        if (password !== confirmPassword) {
          setErrorMsg('Las contraseñas no coinciden.');
          setLoading(false);
          return;
        }
        const res = await api.register({
          name,
          email,
          recoveryEmail: recoveryEmail.trim() || undefined,
          password,
        });
        onAuthenticated(res.token, res.user, 'countries');
      } else if (mode === 'forgot') {
        const res = await api.forgotPassword(email);
        setSuccessMsg(res.message);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'No se pudo iniciar sesión. Revisa tus credenciales.'
        );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-4 px-4 sm:px-6 py-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <Tv className="w-5 h-5 text-rose-500" />
          <span className="text-lg font-semibold tracking-tight text-white font-display">
            GlobalVision TV
          </span>
        </div>
        <div className="hidden lg:flex items-center gap-6 text-xs text-slate-400">
          <span>9 Regiones · 40 Países</span>
          <span aria-hidden="true">·</span>
          <span>Señal Abierta y Premium</span>
          <span aria-hidden="true">·</span>
          <span>DirecTV Fútbol &amp; Premium</span>
          <span aria-hidden="true">·</span>
          <span>Cine y Estrenos</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            onClick={openResellerAccess}
            className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'reseller_login'
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                : 'bg-[#121721] border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10 hover:text-emerald-200'
            }`}
          >
            <Store className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Revendedores</span>
          </button>
          <button
            type="button"
            onClick={openAdminAccess}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'admin_login'
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-[#121721] border-amber-500/30 text-amber-300 hover:bg-amber-500/10 hover:text-amber-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Admin</span>
          </button>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <section className="relative lg:col-span-7 hidden lg:flex flex-col justify-end overflow-hidden bg-[#0F141D] border-r border-white/[0.08]">
          {!imgFailed ? (
            <img
              src="/src/assets/images/hero_broadcast_studio_1795631657460.jpg"
              alt="Sala de transmisión televisiva GlobalVision TV"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-[#0A0D12] to-rose-950/30" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D12] via-[#0A0D12]/65 to-transparent" />

          <div className="relative z-10 p-12 max-w-2xl space-y-5">
            <p className="text-xs font-medium tracking-wide text-rose-400">
              Televisión internacional por paquete, país y señal en 4K, 8K y 10K
            </p>
            <h1 className="text-4xl font-semibold tracking-tight text-white leading-tight text-balance">
              Standar, Clásico y Premium: {catalogSummary.moviesCount} Películas &amp; Cuentos, {catalogSummary.musicVideosCount} Videos Musicales y {catalogSummary.seriesCount} Series.
            </h1>
            <p className="text-base text-slate-300 leading-relaxed">
              Elige entre Standar ({catalogSummary.estLive} TV por país incl. TNT Plus), Clásico ({catalogSummary.clsLive} canales privados y señal abierta)
              o Premium ({catalogSummary.prmLive} canales con Fútbol y Deportes Pro). Todos los paquetes incluyen las{' '}
              {catalogSummary.moviesCount} Películas, Kids y Cuentos Infantiles, {catalogSummary.musicVideosCount} Videos Musicales por país y {catalogSummary.seriesCount} Series y Novelas completas.{' '}
              Extra Adultos +18 disponible mediante suscripción aparte.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-4 text-xs text-slate-400 font-mono-tabular">
              <span>Hasta {catalogSummary.prmLive} Canales TV en Vivo</span>
              <span aria-hidden="true">·</span>
              <span>{catalogSummary.moviesCount} Películas/Cuentos + {catalogSummary.musicVideosCount} Música + {catalogSummary.seriesCount} Series ({catalogSummary.episodesCount} ep.)</span>
              <span aria-hidden="true">·</span>
              <span>URLs M3U y M8U</span>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10">
          <div className="w-full max-w-md space-y-6">
            {mode !== 'forgot' && !initialResellerSlug && (
              <div className="flex items-center gap-1 p-1 bg-[#121721] border border-white/[0.08] rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'login'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Entrar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('register');
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'register'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Registro
                </button>
                <button
                  type="button"
                  onClick={openResellerAccess}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                    mode === 'reseller_login'
                      ? 'bg-emerald-600 text-white'
                      : 'text-emerald-300/80 hover:text-emerald-200'
                  }`}
                >
                  <Store className="w-3.5 h-3.5" />
                  Revendedor
                </button>
                <button
                  type="button"
                  onClick={openAdminAccess}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                    mode === 'admin_login'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-300/80 hover:text-amber-200'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin
                </button>
              </div>
            )}

            {mode === 'reseller_login' && initialResellerSlug && (
              <div className="p-4 rounded-xl border bg-emerald-950/30 border-emerald-500/35 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <Store className="w-4 h-4 shrink-0" />
                  <span>Enlace Público de Panel de Revendedor</span>
                </div>
                <p className="text-sm font-semibold text-white">
                  Panel de Revendedor · {initialResellerSlug}
                </p>
                <p className="text-xs text-slate-300">
                  Ingresa con tu correo (@miapp.com) y contraseña asignados para administrar tus créditos, activaciones de 30 días, demos y listas M3U.
                </p>
                <div className="pt-1">
                  <PWAInstallButton variant="prominent" />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <h2 className="text-2xl font-semibold text-white tracking-tight">
                {mode === 'login' && 'Accede a tu cuenta'}
                {mode === 'register' && 'Crea tu cuenta'}
                {mode === 'forgot' && 'Recuperar contraseña'}
                {mode === 'admin_login' && 'Panel de Administrador'}
                {mode === 'reseller_login' && 'Acceso Panel de Revendedor'}
              </h2>
              <p className="text-sm text-slate-400">
                {mode === 'login' &&
                  'Ingresa con tu correo electrónico o con tu cuenta de Google.'}
                {mode === 'register' &&
                  'Regístrate con Google o con correo y contraseña. Todos los canales inician 100% bloqueados hasta que el administrador habilite tu servicio.'}
                {mode === 'forgot' &&
                  'Firebase Authentication enviará un enlace oficial de restablecimiento a tu correo.'}
                {mode === 'admin_login' &&
                  `Accede directamente con la cuenta Google autorizada (${ADMIN_EMAIL}) sin servidor externo.`}
                {mode === 'reseller_login' &&
                  'Ingresa con el correo y contraseña de tu panel de revendedor para administrar tus créditos, activaciones de 30 días, demos y canales.'}
              </p>
            </div>

            {errorMsg && (
              <div className="p-3.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-sm text-rose-200">
                {errorMsg}
              </div>
            )}

            {successMsg && (
              <div className="p-3.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-sm text-emerald-200 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'admin_login') && (
              <>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    void handleGoogleSignIn(mode === 'admin_login' ? 'admin' : 'countries')
                  }
                  className="w-full min-h-[44px] flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg bg-white text-slate-950 hover:bg-slate-100 font-medium text-sm transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  {mode === 'admin_login'
                    ? 'Entrar como Admin con Google'
                    : mode === 'login'
                      ? 'Continuar con Google'
                      : 'Registrarse con Google'}
                </button>

                {mode !== 'admin_login' && (
                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-white/[0.08]" />
                    <span className="mx-3 text-xs text-slate-500">o con correo electrónico</span>
                    <div className="flex-grow border-t border-white/[0.08]" />
                  </div>
                )}
              </>
            )}

            {mode !== 'admin_login' && (
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Nombre completo
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ej. Carlos Mendoza"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-[#121721] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {mode === 'forgot'
                      ? 'Correo de cuenta'
                      : mode === 'reseller_login'
                        ? 'Correo de revendedor'
                        : 'Correo electrónico'}
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      mode === 'reseller_login'
                        ? 'revendedor@miapp.com'
                        : 'correo@ejemplo.com'
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-[#121721] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                  />
                </div>

                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Correo de recuperación (opcional)
                    </label>
                    <input
                      type="email"
                      value={recoveryEmail}
                      onChange={(e) => setRecoveryEmail(e.target.value)}
                      placeholder="respaldo@ejemplo.com (si se omite, usa tu correo principal)"
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-[#121721] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                    />
                  </div>
                )}

                {mode !== 'forgot' && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-slate-300">Contraseña</label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            clearFeedback();
                            setMode('forgot');
                          }}
                          className="text-xs text-rose-400 hover:text-rose-300 cursor-pointer"
                        >
                          ¿Olvidaste tu contraseña?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={mode === 'reseller_login' ? 'off' : 'current-password'}
                        minLength={mode === 'login' || mode === 'reseller_login' ? 1 : 6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'login' || mode === 'reseller_login'
                            ? 'Tu contraseña'
                            : 'Mínimo 6 caracteres'
                        }
                        className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-[#121721] border border-white/10 text-sm text-white font-mono-tabular placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        title={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'register' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Confirmar contraseña
                    </label>
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repite la contraseña"
                        className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-[#121721] border border-white/10 text-sm text-white font-mono-tabular placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        aria-label={showConfirmPassword ? 'Ocultar confirmación' : 'Ver confirmación'}
                        title={showConfirmPassword ? 'Ocultar confirmación' : 'Ver confirmación'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className={`w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-white font-medium text-sm transition-colors disabled:opacity-60 cursor-pointer ${
                    mode === 'reseller_login'
                      ? 'bg-emerald-600 hover:bg-emerald-500'
                      : 'bg-rose-600 hover:bg-rose-500'
                  }`}
                >
                  {mode === 'forgot' && <Mail className="w-4 h-4" />}
                  {mode === 'reseller_login' && <Store className="w-4 h-4" />}
                  {loading
                    ? 'Procesando...'
                    : mode === 'login'
                      ? 'Entrar a GlobalVision TV'
                      : mode === 'reseller_login'
                        ? 'Entrar al Panel de Revendedor'
                        : mode === 'register'
                          ? 'Crear Cuenta'
                          : 'Enviar correo de recuperación'}
                </button>
              </form>
            )}

            {(mode === 'forgot' || mode === 'admin_login' || mode === 'reseller_login') && (
              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  onClearResetToken();
                  onClearResellerSlug?.();
                  setMode('login');
                }}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver al inicio de sesión
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

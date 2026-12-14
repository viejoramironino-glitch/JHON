import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Film,
  Globe,
  Lock,
  LogOut,
  RefreshCw,
  Send,
  Tv,
} from 'lucide-react';
import { ApiError, api } from '../lib/api.ts';
import { getCatalogSummaryCounts } from '../lib/localCatalog.ts';
import {
  PLAN_DEFINITIONS,
  type PlanTier,
  type ResellerCustomPackage,
  type UserProfile,
  type WorldPackageItem,
} from '../types.ts';

interface PendingServiceScreenProps {
  token: string;
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
}

export const PendingServiceScreen: React.FC<PendingServiceScreenProps> = ({
  token,
  user,
  onUserUpdated,
  onRefresh,
  onLogout,
}) => {
  const [checking, setChecking] = useState(false);
  const [packages, setPackages] = useState<WorldPackageItem[]>([]);
  const [customPackages, setCustomPackages] = useState<ResellerCustomPackage[]>([]);
  const [selectedPkgIds, setSelectedPkgIds] = useState<string[]>(() => user.requestedPackages || []);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setSelectedPkgIds(user.requestedPackages || []);
  }, [user.requestedPackages]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.getPackages(token);
        if (active) {
          setPackages(res.packages);
          setCustomPackages(res.customPackages || []);
        }
      } catch {
        // ignore; user can still click Verify Activation
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const mainPackages = useMemo(() => packages.filter((p) => !p.isExtra), [packages]);
  const extraPackages = useMemo(() => packages.filter((p) => p.isExtra), [packages]);
  const vodStats = useMemo(() => {
    const counts = getCatalogSummaryCounts();
    return {
      moviesCount: counts.moviesCount,
      kidsMoviesCount: counts.kidsMoviesCount,
      cuentosCount: counts.cuentosCount,
      musicVideosCount: counts.musicVideosCount,
      seriesCount: counts.seriesCount,
      episodesCount: counts.episodesCount.toLocaleString('es-ES'),
    };
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRefresh();
    } finally {
      setChecking(false);
    }
  };

  const togglePackageSelection = (pkg: WorldPackageItem) => {
    setSelectedPkgIds((prev) => {
      if (pkg.isExtra) {
        return prev.includes(pkg.id) ? prev.filter((id) => id !== pkg.id) : [...prev, pkg.id];
      }
      const extrasOnly = prev.filter((id) => {
        const found = packages.find((p) => p.id === id);
        return Boolean(found?.isExtra);
      });
      if (prev.includes(pkg.id)) {
        return extrasOnly;
      }
      return [pkg.id, ...extrasOnly];
    });
  };

  const toggleCustomPackageSelection = (pkg: ResellerCustomPackage) => {
    setSelectedPkgIds((prev) => {
      const extrasOnly = prev.filter((id) => Boolean(packages.find((p) => p.id === id)?.isExtra));
      if (prev.includes(pkg.id)) {
        return extrasOnly;
      }
      return [pkg.id, ...extrasOnly];
    });
  };

  const handleSubmitSelectedPackages = async () => {
    if (selectedPkgIds.length === 0) {
      setError('Elige uno de los 3 paquetes principales o un paquete de vendedor antes de enviar.');
      return;
    }
    setError('');
    setNotice('');
    setSending(true);
    try {
      const selectedCustom = customPackages.find((cp) => selectedPkgIds.includes(cp.id));
      const selectedMain = mainPackages.find((mp) => selectedPkgIds.includes(mp.id));
      const planTier: PlanTier | undefined = selectedMain
        ? selectedMain.planTier
        : selectedCustom
          ? selectedCustom.paqueteBase === 'Premium' || selectedCustom.paqueteBase === 'Deportes'
            ? 'full_futbol'
            : selectedCustom.paqueteBase === 'Clasico' || selectedCustom.paqueteBase === 'Full'
              ? 'estandar'
              : 'basico'
          : undefined;
      const res = await api.requestPlan(token, { packageIds: selectedPkgIds, planTier });
      onUserUpdated(res.user);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo registrar tu solicitud.');
    } finally {
      setSending(false);
    }
  };

  const requestedNames = useMemo(() => {
    const ids = user.requestedPackages || [];
    if (ids.length === 0) return [];
    const map = new Map<string, string>([
      ...packages.map((p): [string, string] => [p.id, p.name]),
      ...customPackages.map((c): [string, string] => [c.id, `${c.nombre} ($${c.precio} · ${c.dias} días)`]),
    ]);
    return ids.map((id) => map.get(id) || id);
  }, [packages, customPackages, user.requestedPackages]);

  const isThirtyDayExpired = useMemo(() => {
    if (user.isDemo || user.serviceEnabled || !user.serviceExpiresAt) return false;
    const ms = Date.parse(user.serviceExpiresAt);
    return Number.isFinite(ms) && ms <= Date.now();
  }, [user.isDemo, user.serviceEnabled, user.serviceExpiresAt]);

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
      <header className="flex items-center justify-between gap-8 px-6 py-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <Tv className="w-5 h-5 text-rose-500" />
          <span className="text-lg font-semibold tracking-tight text-white font-display">
            GlobalVision TV
          </span>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Cerrar sesión
        </button>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex items-start gap-4 max-w-2xl">
            <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
              <Clock className="w-6 h-6" />
            </div>
            <div className="space-y-2">
              <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                {user.isDemo
                  ? 'Tu Demo Premium ha finalizado'
                  : isThirtyDayExpired
                    ? 'Tu suscripción de 30 días venció (Bloqueo Día 31)'
                    : 'Elige tu Paquete para Activación por Administración'}
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                {user.isDemo ? (
                  <>
                    El tiempo asignado para tu cuenta de demostración con{' '}
                    <strong>Paquete Premium</strong> se cumplió y el acceso se desactivó
                    automáticamente. Si deseas continuar disfrutando de la plataforma sin límites,
                    selecciona uno de los <strong>3 paquetes principales</strong> (Standar,
                    Clásico o Premium) y envía tu solicitud a administración.
                  </>
                ) : isThirtyDayExpired ? (
                  <>
                    Tu periodo mensual de <strong>30 días</strong> finalizó y tu cuenta fue
                    bloqueada automáticamente en el <strong>día 31</strong>. Contacta a tu{' '}
                    <strong>revendedor autorizado</strong> o solicita renovación a{' '}
                    <strong>administración</strong> para acreditar 30 días más en tu Televisor o
                    Celular/PC/Notebook.
                  </>
                ) : (
                  <>
                    Al registrarte ves los <strong>3 paquetes principales</strong> (Standar,
                    Clásico y Premium) y la <strong>suscripción extra aparte Adultos +18</strong>. Los 3 planes incluyen{' '}
                    <strong>{vodStats.moviesCount} películas y cuentos infantiles, {vodStats.musicVideosCount} videos musicales y {vodStats.seriesCount} series/novelas completas</strong>.
                  </>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-400 pt-1">
                <span>
                  Titular: <strong className="text-white">{user.name}</strong>
                </span>
                <span className="font-mono-tabular">{user.email}</span>
                {user.isDemo && user.demoExpiresAt && (
                  <span className="text-rose-300 font-medium font-mono-tabular">
                    Demo expirado:{' '}
                    {new Date(user.demoExpiresAt).toLocaleString('es-PE', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                )}
                {isThirtyDayExpired && user.serviceExpiresAt && (
                  <span className="text-rose-300 font-medium font-mono-tabular">
                    Venció el:{' '}
                    {new Date(user.serviceExpiresAt).toLocaleString('es-PE', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                )}
                {user.requestedPlan && (
                  <span className="text-amber-300 font-medium">
                    Plan solicitado: {PLAN_DEFINITIONS[user.requestedPlan].shortName}
                  </span>
                )}
              </div>
              {requestedNames.length > 0 && (
                <p className="text-xs text-emerald-300">
                  Solicitud enviada ({requestedNames.length}): {requestedNames.join(' + ')}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 shrink-0">
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheck()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              {checking ? 'Verificando...' : 'Verificar Activación'}
            </button>
          </div>
        </div>

        {/* Free movies & series highlight banner */}
        <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/30 flex items-start gap-3">
          <Film className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-0.5">
            <p className="font-semibold text-emerald-200">
              Incluido GRATIS en los 3 paquetes (Standar, Clásico y Premium):
            </p>
            <p className="text-emerald-100/80">
              {vodStats.moviesCount} Películas, Cine Infantil y Cuentos + {vodStats.musicVideosCount} Videos Musicales por País + {vodStats.seriesCount} Series y Novelas completas
              ({vodStats.episodesCount} episodios por temporada y género), listas en Web, App, M3U y M8U.
            </p>
          </div>
        </div>

        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                <Globe className="w-5 h-5 text-rose-500" />
                3 Paquetes Disponibles
              </h2>
              <p className="text-xs text-slate-400">
                Elige Standar, Clásico o Premium y envía tu pedido al Administrador.
              </p>
            </div>
            <button
              type="button"
              disabled={sending || selectedPkgIds.length === 0}
              onClick={() => void handleSubmitSelectedPackages()}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {sending
                ? 'Enviando solicitud...'
                : `Enviar Solicitud a Administración (${selectedPkgIds.length})`}
            </button>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* 3 Main Packages Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {mainPackages.map((pkg) => {
              const isSelected = selectedPkgIds.includes(pkg.id);
              const alreadySent = (user.requestedPackages || []).includes(pkg.id);
              return (
                <div
                  key={pkg.id}
                  onClick={() => togglePackageSelection(pkg)}
                  className={`bg-[#121721] border rounded-xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-colors ${
                    isSelected
                      ? 'border-emerald-500/70 bg-emerald-950/15'
                      : 'border-white/[0.08] hover:border-white/25'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-medium text-rose-400">
                          {pkg.resolutionsLabel || PLAN_DEFINITIONS[pkg.planTier].shortName}
                          {alreadySent ? ' · Ya enviado' : ''}
                        </p>
                        <h3 className="text-lg font-semibold text-white mt-0.5">{pkg.name}</h3>
                        <p className="text-xs text-slate-400 mt-0.5">{pkg.regionLabel}</p>
                      </div>
                      <span className="text-xs font-mono-tabular text-white bg-white/10 px-2.5 py-1 rounded-md shrink-0">
                        {pkg.channelCount.toLocaleString('es-ES')}
                      </span>
                    </div>

                    {typeof pkg.hdCount === 'number' && (
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/[0.08]">
                          <span className="text-slate-400 block">TV en Vivo</span>
                          <strong className="text-emerald-300 font-mono-tabular">
                            {pkg.hdCount.toLocaleString('es-ES')} canales
                          </strong>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/[0.08]">
                          <span className="text-slate-400 block">Calidad Máx.</span>
                          <strong className="text-slate-200 font-mono-tabular">
                            {pkg.resolutionsLabel || '4K UHD'}
                          </strong>
                        </div>
                      </div>
                    )}

                    <p className="text-xs text-slate-300 leading-relaxed">{pkg.description}</p>

                    <ul className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                      {pkg.highlights.map((h, i) => (
                        <li key={i} className="text-[11px] text-slate-300 flex items-start gap-1.5">
                          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div
                    className={`w-full min-h-[40px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                      isSelected
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#0A0D12] border border-white/10 text-slate-200'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Paquete Seleccionado
                      </>
                    ) : (
                      `Elegir ${pkg.name}`
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Extra Packages (Super Premium Gratis + Adultos +18) */}
          {extraPackages.map((pkg) => {
            const isSelected = selectedPkgIds.includes(pkg.id);
            const alreadySent = (user.requestedPackages || []).includes(pkg.id);
            const isSuperPro = pkg.id === 'pkg-extra-super-premium';
            return (
              <div
                key={pkg.id}
                onClick={() => togglePackageSelection(pkg)}
                className={`bg-[#121721] border rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 cursor-pointer transition-colors ${
                  isSelected
                    ? isSuperPro
                      ? 'border-cyan-500/70 bg-cyan-950/20'
                      : 'border-rose-500/70 bg-rose-950/20'
                    : isSuperPro
                      ? 'border-cyan-500/25 hover:border-cyan-400/60'
                      : 'border-white/[0.08] hover:border-rose-500/35'
                }`}
              >
                <div className="space-y-1.5 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                        isSuperPro
                          ? 'bg-cyan-500/15 text-cyan-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {isSuperPro ? <Tv className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      {isSuperPro ? '100% GRATIS · Servidor Pro Dedicado' : 'Suscripción Extra (Pago Aparte)'}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono-tabular">
                      {isSuperPro
                        ? `${pkg.channelCount} canales de paga con señal propia`
                        : `${pkg.channelCount} señales y títulos privados +18 · Pago aparte`}
                      {alreadySent ? ' · Ya enviado' : ''}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-white">{pkg.name}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{pkg.description}</p>
                </div>

                <div
                  className={`min-h-[40px] px-5 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 shrink-0 transition-colors ${
                    isSelected
                      ? isSuperPro
                        ? 'bg-cyan-600 text-white'
                        : 'bg-rose-600 text-white'
                      : 'bg-[#0A0D12] border border-white/10 text-slate-200'
                  }`}
                >
                  {isSelected ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      {isSuperPro ? 'Super Premium Gratis Agregado' : 'Extra +18 Agregado'}
                    </>
                  ) : isSuperPro ? (
                    'Agregar Super Premium Gratis'
                  ) : (
                    'Agregar Extra Adultos +18'
                  )}
                </div>
              </div>
            );
          })}
          {/* Custom Reseller Packages */}
          {customPackages.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-white">
                  Paquetes Especiales de Revendedores ({customPackages.length})
                </h3>
                <p className="text-xs text-slate-400">
                  Planes cargados con precio y duración personalizada para activación rápida.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {customPackages.map((cp) => {
                  const isSelected = selectedPkgIds.includes(cp.id);
                  return (
                    <div
                      key={cp.id}
                      onClick={() => toggleCustomPackageSelection(cp)}
                      className={`bg-[#121721] border rounded-xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-cyan-500/80 bg-cyan-950/20'
                          : 'border-cyan-500/20 hover:border-cyan-400/50'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[11px] font-medium text-cyan-300">
                              {cp.paqueteBase} · {cp.dias} días
                              {cp.ownerName ? ` · ${cp.ownerName}` : ''}
                            </p>
                            <h4 className="text-base font-semibold text-white mt-0.5">{cp.nombre}</h4>
                          </div>
                          <span className="text-sm font-bold font-mono-tabular text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-md shrink-0">
                            ${cp.precio.toLocaleString('es-CL')}
                          </span>
                        </div>
                        {cp.descripcion && (
                          <p className="text-xs text-slate-300 leading-relaxed">{cp.descripcion}</p>
                        )}
                      </div>
                      <div
                        className={`w-full min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                          isSelected
                            ? 'bg-cyan-600 text-white'
                            : 'bg-[#0A0D12] border border-white/10 text-slate-200'
                        }`}
                      >
                        {isSelected ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Paquete Seleccionado
                          </>
                        ) : (
                          `Elegir (${cp.dias} días · $${cp.precio.toLocaleString('es-CL')})`
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};

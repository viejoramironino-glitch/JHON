import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, Film, Globe, Lock, Send, Tv, X } from 'lucide-react';
import { ApiError, api } from '../lib/api.ts';
import { getCatalogSummaryCounts } from '../lib/localCatalog.ts';
import {
  PLAN_DEFINITIONS,
  type PlanTier,
  type ResellerCustomPackage,
  type UserProfile,
  type WorldPackageItem,
} from '../types.ts';

interface PlanExplorerModalProps {
  token: string;
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onPackageLoaded: () => Promise<void>;
  onOpenSmartTv: () => void;
  onClose: () => void;
}

export const PlanExplorerModal: React.FC<PlanExplorerModalProps> = ({
  token,
  user,
  onUserUpdated,
  onOpenSmartTv,
  onClose,
}) => {
  const [packages, setPackages] = useState<WorldPackageItem[]>([]);
  const [customPackages, setCustomPackages] = useState<ResellerCustomPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPkgIds, setSelectedPkgIds] = useState<string[]>(() => user.requestedPackages || []);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setSelectedPkgIds(user.requestedPackages || []);
  }, [user.requestedPackages]);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const res = await api.getPackages(token);
        if (active) {
          setPackages(res.packages);
          setCustomPackages(res.customPackages || []);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'No se pudieron cargar los paquetes.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const mainPackages = useMemo(() => packages.filter((p) => !p.isExtra), [packages]);
  const extraPackages = useMemo(() => packages.filter((p) => p.isExtra), [packages]);

  const togglePackage = (pkg: WorldPackageItem) => {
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

  const toggleCustomPackage = (pkg: ResellerCustomPackage) => {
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
      setError('Elige Standar, Clásico, Premium o un paquete especial antes de enviar.');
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
      setError(err instanceof ApiError ? err.message : 'No se pudo enviar la solicitud.');
    } finally {
      setSending(false);
    }
  };

  const isServiceActive = user.serviceEnabled || user.role === 'admin';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-5xl max-h-[90vh] bg-[#121721] border border-white/10 rounded-xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <Globe className="w-5 h-5 text-rose-500" />
              Paquetes Disponibles (Standar · Clásico · Premium + Extras)
            </h2>
            <p className="text-xs text-slate-400">
              {(() => {
                const counts = getCatalogSummaryCounts();
                return `Los 3 paquetes incluyen ${counts.moviesCount} Películas y Cuentos Infantiles, ${counts.musicVideosCount} Videos Musicales por País y ${counts.seriesCount} Series/Novelas completas gratis.`;
              })()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-3.5 border-b border-white/[0.06] space-y-3 bg-[#0E131B]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Paquete actual:{' '}
                <strong className="text-white">{PLAN_DEFINITIONS[user.planTier].shortName}</strong>
                {user.superPremiumEnabled ? ' + Super Premium Pro Gratis' : ''}
                {user.adultEnabled ? ' + Extra Adultos +18' : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
                <Film className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Películas, Series y Novelas: <strong>GRATIS</strong></span>
              </div>
              {isServiceActive && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSmartTv();
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-white/15 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Tv className="w-3.5 h-3.5 text-rose-400" />
                  M3U Smart TV
                </button>
              )}
            </div>
          </div>

          {isServiceActive && user.loadedPackages && user.loadedPackages.length > 0 && (
            <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-500/30 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-emerald-200 font-medium">Aprobados y activos en tu cuenta:</span>
              {user.loadedPackages.map((lp) => (
                <span
                  key={lp.name}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/20 border border-emerald-500/35 text-emerald-100"
                >
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  {lp.name} ({lp.channelCount.toLocaleString('es-ES')})
                </span>
              ))}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{notice}</span>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-8">Cargando paquetes...</p>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {mainPackages.map((pkg) => {
                  const isSelected = selectedPkgIds.includes(pkg.id);
                  const alreadyRequested = (user.requestedPackages || []).includes(pkg.id);
                  const isApprovedActive =
                    isServiceActive &&
                    (user.planTier === pkg.planTier ||
                      (user.loadedPackages || []).some((lp) => lp.name === pkg.name));

                  return (
                    <div
                      key={pkg.id}
                      onClick={() => togglePackage(pkg)}
                      className={`bg-[#0A0D12] border rounded-xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-emerald-500/70 bg-emerald-950/15'
                          : isApprovedActive
                            ? 'border-emerald-500/40'
                            : 'border-white/[0.08] hover:border-white/25'
                      }`}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[11px] font-medium text-rose-400">
                              {pkg.resolutionsLabel || PLAN_DEFINITIONS[pkg.planTier].shortName}
                              {isApprovedActive
                                ? ' · Aprobado y Activo ✓'
                                : alreadyRequested
                                  ? ' · Solicitado (en espera)'
                                  : ''}
                            </p>
                            <h3 className="text-base font-semibold text-white mt-0.5">{pkg.name}</h3>
                            <p className="text-xs text-slate-400 mt-0.5">{pkg.regionLabel}</p>
                          </div>
                          <span className="text-xs font-mono-tabular text-white bg-white/10 px-2 py-1 rounded-md shrink-0">
                            {pkg.channelCount.toLocaleString('es-ES')}
                          </span>
                        </div>

                        {typeof pkg.hdCount === 'number' && (
                          <div className="grid grid-cols-2 gap-2 text-[11px]">
                            <div className="px-2 py-1.5 rounded bg-[#121721] border border-white/[0.06]">
                              <span className="text-slate-400 block">TV en Vivo</span>
                              <strong className="text-emerald-300 font-mono-tabular">
                                {pkg.hdCount.toLocaleString('es-ES')} canales
                              </strong>
                            </div>
                            <div className="px-2 py-1.5 rounded bg-[#121721] border border-white/[0.06]">
                              <span className="text-slate-400 block">Calidad Máx.</span>
                              <strong className="text-slate-200 font-mono-tabular">
                                {pkg.resolutionsLabel || '4K UHD'}
                              </strong>
                            </div>
                          </div>
                        )}

                        <p className="text-xs text-slate-300 leading-relaxed">{pkg.description}</p>

                        <ul className="space-y-1 pt-2 border-t border-white/[0.06]">
                          {pkg.highlights.map((h, i) => (
                            <li key={i} className="text-[11px] text-slate-300 flex items-start gap-1.5">
                              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                              <span>{h}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div
                        className={`w-full min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                          isSelected
                            ? 'bg-emerald-600 text-white'
                            : isApprovedActive
                              ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-200'
                              : 'bg-[#121721] border border-white/10 text-slate-200'
                        }`}
                      >
                        {isSelected ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Seleccionado
                          </>
                        ) : isApprovedActive ? (
                          'Paquete Activo en tu Cuenta'
                        ) : (
                          `Elegir ${pkg.name}`
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {extraPackages.map((pkg) => {
                const isSelected = selectedPkgIds.includes(pkg.id);
                const isSuperPro = pkg.id === 'pkg-extra-super-premium';
                const isApprovedExtra =
                  isServiceActive &&
                  (isSuperPro ? Boolean(user.superPremiumEnabled) : Boolean(user.adultEnabled));
                return (
                  <div
                    key={pkg.id}
                    onClick={() => togglePackage(pkg)}
                    className={`bg-[#0A0D12] border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer transition-colors ${
                      isSelected
                        ? isSuperPro
                          ? 'border-cyan-500/70 bg-cyan-950/20'
                          : 'border-rose-500/70 bg-rose-950/20'
                        : isApprovedExtra
                          ? 'border-emerald-500/45 bg-emerald-950/10'
                          : isSuperPro
                            ? 'border-cyan-500/25 hover:border-cyan-400/60'
                            : 'border-white/[0.08] hover:border-rose-500/35'
                    }`}
                  >
                    <div className="space-y-1">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                          isSuperPro
                            ? 'bg-cyan-500/15 text-cyan-300'
                            : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {isSuperPro ? <Tv className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                        {isSuperPro
                          ? `100% GRATIS · Servidor Pro Dedicado · ${pkg.channelCount} canales de paga`
                          : `Suscripción Extra Adicional (Pago Aparte) · ${pkg.channelCount} señales y títulos privados +18`}
                        {isApprovedExtra ? ' · Aprobado ✓' : ''}
                      </span>
                      <h3 className="text-sm font-semibold text-white">{pkg.name}</h3>
                      <p className="text-xs text-slate-300">{pkg.description}</p>
                    </div>
                    <div
                      className={`min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-2 shrink-0 ${
                        isSelected
                          ? isSuperPro
                            ? 'bg-cyan-600 text-white'
                            : 'bg-rose-600 text-white'
                          : isApprovedExtra
                            ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-200'
                            : 'bg-[#121721] border border-white/10 text-slate-200'
                      }`}
                    >
                      {isSelected ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          {isSuperPro ? 'Super Premium Gratis Agregado' : 'Extra +18 Agregado'}
                        </>
                      ) : isApprovedExtra ? (
                        'Activo en tu Cuenta ✓'
                      ) : isSuperPro ? (
                        'Agregar Super Premium Gratis'
                      ) : (
                        'Agregar Extra +18'
                      )}
                    </div>
                  </div>
                );
              })}
              {customPackages.length > 0 && (
                <div className="space-y-3 pt-3 border-t border-white/[0.06]">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
                    Paquetes Personalizados de Revendedores ({customPackages.length})
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {customPackages.map((cp) => {
                      const isSelected = selectedPkgIds.includes(cp.id);
                      return (
                        <div
                          key={cp.id}
                          onClick={() => toggleCustomPackage(cp)}
                          className={`bg-[#0A0D12] border rounded-xl p-4 flex flex-col justify-between gap-3 cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-cyan-500/80 bg-cyan-950/20'
                              : 'border-cyan-500/20 hover:border-cyan-400/50'
                          }`}
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-[11px] font-medium text-cyan-300">
                                  {cp.paqueteBase} · {cp.dias} días
                                </p>
                                <h4 className="text-sm font-semibold text-white">{cp.nombre}</h4>
                              </div>
                              <span className="text-xs font-bold font-mono-tabular text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded shrink-0">
                                ${cp.precio.toLocaleString('es-CL')}
                              </span>
                            </div>
                            {cp.descripcion && (
                              <p className="text-[11px] text-slate-300 leading-relaxed">
                                {cp.descripcion}
                              </p>
                            )}
                          </div>
                          <div
                            className={`w-full min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                              isSelected
                                ? 'bg-cyan-600 text-white'
                                : 'bg-[#121721] border border-white/10 text-slate-200'
                            }`}
                          >
                            {isSelected ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                Seleccionado
                              </>
                            ) : (
                              `Elegir (${cp.dias}d · $${cp.precio.toLocaleString('es-CL')})`
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/[0.08] bg-[#0E131B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-slate-300">
            Paquetes seleccionados:{' '}
            <strong className="text-white font-mono-tabular">{selectedPkgIds.length}</strong>
          </p>
          <button
            type="button"
            disabled={sending || selectedPkgIds.length === 0}
            onClick={() => void handleSubmitSelectedPackages()}
            className="min-h-[42px] px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            {sending
              ? 'Enviando solicitud...'
              : `Enviar Solicitud a Administración (${selectedPkgIds.length})`}
          </button>
        </div>
      </div>
    </div>
  );
};

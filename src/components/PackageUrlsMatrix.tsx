import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Lock, Tv } from 'lucide-react';
import { toIptvHttp8080Origin } from '../lib/api.ts';
import { getCatalogSummaryCounts } from '../lib/localCatalog.ts';

interface PackageUrlsMatrixProps {
  serverUrl: string;
  usuario: string;
  token: string;
  highlightPaquete?: string;
  adultEnabled?: boolean;
  enforceContracted?: boolean;
  expired?: boolean;
  compact?: boolean;
  onDownload?: (url: string, filename: string) => void;
}

function resolveContractedPackage(raw?: string): { key: 'Standar' | 'Clasico' | 'Premium'; rank: 1 | 2 | 3 } | null {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return null;
  if (
    s.includes('premium') ||
    s.includes('premiun') ||
    s.includes('deportes') ||
    s.includes('futbol') ||
    s.includes('vip')
  ) {
    return { key: 'Premium', rank: 3 };
  }
  if (s.includes('clasico') || s.includes('clásico') || s.includes('full') || s.includes('intermedio') || s === 'estandar') {
    return { key: 'Clasico', rank: 2 };
  }
  if (s.includes('standar') || s.includes('basico') || s.includes('básico')) {
    return { key: 'Standar', rank: 1 };
  }
  return null;
}

function normalizeOrigin(raw: string): string {
  return toIptvHttp8080Origin(raw);
}

export const PackageUrlsMatrix: React.FC<PackageUrlsMatrixProps> = ({
  serverUrl,
  usuario,
  token,
  highlightPaquete,
  adultEnabled = false,
  enforceContracted,
  expired = false,
  compact = false,
  onDownload,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const origin = normalizeOrigin(serverUrl);
  const u = encodeURIComponent(usuario || 'cliente');
  const t = encodeURIComponent(token || '');
  const safeUserFile = (usuario || 'cliente').replace(/[^a-zA-Z0-9_-]/g, '_');

  const { packageRows, vodSummary } = useMemo(() => {
    const counts = getCatalogSummaryCounts();
    const epsText = counts.episodesCount.toLocaleString('es-ES');

    return {
      vodSummary: `${counts.moviesCount} películas/cuentos, ${counts.musicVideosCount} videos musicales y ${counts.seriesCount} series`,
      packageRows: [
        {
          key: 'Standar' as const,
          slug: 'standar' as const,
          rank: 1 as const,
          title: 'Paquete Standar',
          subtitle: `${counts.standarLive.toLocaleString('es-ES')} TV por país + ${counts.moviesCount} pelís/cuentos + ${counts.musicVideosCount} música + ${counts.seriesCount} series (${epsText} ep.)`,
          badgeClass: 'border-sky-500/35 bg-sky-950/20 text-sky-200',
        },
        {
          key: 'Clasico' as const,
          slug: 'clasico' as const,
          rank: 2 as const,
          title: 'Paquete Clásico',
          subtitle: `${counts.clasicoLive.toLocaleString('es-ES')} TV por país + ${counts.moviesCount} pelís/cuentos + ${counts.musicVideosCount} música + ${counts.seriesCount} series (${epsText} ep.)`,
          badgeClass: 'border-emerald-500/35 bg-emerald-950/20 text-emerald-200',
        },
        {
          key: 'Premium' as const,
          slug: 'premium' as const,
          rank: 3 as const,
          title: 'Paquete Premium',
          subtitle: `${counts.premiumLive.toLocaleString('es-ES')} TV + Fútbol + ${counts.moviesCount} pelís/cuentos + ${counts.musicVideosCount} música + ${counts.seriesCount} series (${epsText} ep.)`,
          badgeClass: 'border-amber-500/35 bg-amber-950/20 text-amber-200',
        },
      ],
    };
  }, []);

  const contracted = resolveContractedPackage(highlightPaquete);
  const shouldEnforceLock = enforceContracted ?? Boolean(contracted);

  const copy = (id: string, val: string) => {
    void navigator.clipboard.writeText(val);
    setCopiedKey(id);
    window.setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div className="rounded-xl bg-[#0A0D12] border border-white/10 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold text-white flex items-center gap-1.5">
          <Tv className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span>
            {contracted && shouldEnforceLock
              ? `Links Únicos del Usuario (${usuario || 'cliente'}) · Plan Contratado: ${contracted.key}`
              : `3 URLs por Paquete en .M3U y .M8U (Canales por País + ${vodSummary} por Género)`}
          </span>
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`px-2 py-0.5 rounded border text-[10px] font-medium ${
              adultEnabled
                ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                : 'bg-white/5 border-white/10 text-slate-400'
            }`}
          >
            {adultEnabled ? '+ Adultos +18 Extra Activo' : 'Adultos +18: Suscripción Extra Aparte'}
          </span>
          <span className="text-[10px] text-slate-400">Listo para Smart TV &amp; Apps IPTV</span>
        </div>
      </div>

      <div className={compact ? 'space-y-2' : 'grid grid-cols-1 lg:grid-cols-3 gap-2.5'}>
        {packageRows.map((row) => {
          const m3uUrl = `${origin}/${row.slug}.m3u?usuario=${u}&token=${t}`;
          const m8uUrl = `${origin}/${row.slug}.m8u?usuario=${u}&token=${t}`;
          const isActive = !expired && contracted?.key === row.key;
          const isLocked =
            expired || Boolean(shouldEnforceLock && contracted && row.rank > contracted.rank);

          return (
            <div
              key={row.key}
              className={`rounded-lg border p-2.5 space-y-2 ${row.badgeClass} ${
                isActive ? 'ring-1 ring-white/50' : isLocked ? 'opacity-55' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                    {isLocked && <Lock className="w-3 h-3 text-slate-400 shrink-0" />}
                    <span className="truncate">
                      {row.title}
                      {expired ? ' · Vencido (0 canales)' : isActive ? ' · Activo' : isLocked ? ' · Bloqueado' : ''}
                    </span>
                  </p>
                  <p className="text-[10px] text-slate-300/90 truncate">{row.subtitle}</p>
                </div>
                {isActive && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 border border-emerald-400/40 text-[9px] font-semibold text-emerald-200 shrink-0">
                    Contratado
                  </span>
                )}
              </div>

              {(
                [
                  { fmt: 'm3u', label: '.M3U', url: m3uUrl },
                  { fmt: 'm8u', label: '.M8U', url: m8uUrl },
                ] as const
              ).map((item) => {
                const copyId = `${row.key}-${item.fmt}`;
                const fileName = `globalvision-${row.slug}-${safeUserFile}.${item.fmt}`;
                const displayUrl = expired
                  ? 'Enlace vencido · 0 canales activos (Renovar vigencia)'
                  : isLocked
                    ? `Bloqueado · Plan actual ${contracted?.key} (Requiere ${row.title})`
                    : item.url;
                return (
                  <div key={item.fmt} className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-mono-tabular font-semibold text-slate-200 w-9 shrink-0">
                        {item.label}
                      </span>
                      <input
                        type="text"
                        readOnly
                        disabled={isLocked}
                        value={displayUrl}
                        aria-label={`${row.title} ${item.label}`}
                        className={`flex-1 min-w-0 px-2 py-1 rounded bg-[#121721] border border-white/10 text-[10px] font-mono-tabular ${
                          isLocked ? 'text-slate-500' : 'text-emerald-300'
                        }`}
                      />
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => !isLocked && copy(copyId, item.url)}
                        className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
                        title={isLocked ? `Bloqueado para plan ${contracted?.key}` : `Copiar ${item.label}`}
                      >
                        {copiedKey === copyId ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === copyId ? 'OK' : 'Copiar'}
                      </button>
                      {onDownload && (
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() => !isLocked && onDownload(item.url, fileName)}
                          className="px-2 py-1 rounded bg-rose-600/80 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
                          title={isLocked ? `Bloqueado para plan ${contracted?.key}` : `Descargar ${fileName}`}
                        >
                          <Download className="w-3 h-3" />
                        </button>
                      )}
                      {isLocked ? (
                        <span
                          className="p-1 rounded bg-white/5 text-slate-500 shrink-0 cursor-not-allowed"
                          title={`Bloqueado para plan ${contracted?.key}`}
                        >
                          <Lock className="w-3 h-3" />
                        </span>
                      ) : (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1 rounded bg-cyan-600/20 hover:bg-cyan-600/40 text-cyan-200 shrink-0"
                          title={`Abrir URL ${item.label}`}
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};

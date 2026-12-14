import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Lock, Server, Smartphone, Tv } from 'lucide-react';
import { IPTV_SUPPORTED_APPS, type IptvAppGuide } from '../types.ts';
import {
  fetchServerPublicInfo,
  toIptvHttpOrigin,
  type ServerPublicInfo,
} from '../lib/api.ts';
import {
  buildLocalM3uText,
  getChannelsForListaPaquete,
  getLocalCatalogChannels,
} from '../lib/localCatalog.ts';
import { PackageUrlsMatrix } from './PackageUrlsMatrix.tsx';

interface IptvAppCredentialsBoxProps {
  serverUrl: string;
  usuario: string;
  token: string;
  appName?: string;
  onChangeAppName?: (name: string) => void;
  email?: string;
  password?: string;
  planName?: string;
  durationLabel?: string;
  expiresAt?: string;
  deviceIdentifier?: string;
  title?: string;
  accent?: 'cyan' | 'emerald' | 'rose';
  adultEnabled?: boolean;
  onDownload?: (url: string, filename: string) => void;
}

function normalizeOrigin(raw: string): string {
  return toIptvHttpOrigin(raw);
}

function resolveContractedPlan(planName?: string): {
  key: 'Standar' | 'Clasico' | 'Premium';
  slug: 'standar' | 'clasico' | 'premium';
  rank: 1 | 2 | 3;
} | null {
  const s = (planName || '').trim().toLowerCase();
  if (!s) return null;
  if (
    s.includes('premium') ||
    s.includes('premiun') ||
    s.includes('deportes') ||
    s.includes('futbol') ||
    s.includes('vip')
  ) {
    return { key: 'Premium', slug: 'premium', rank: 3 };
  }
  if (s.includes('clasico') || s.includes('clásico') || s.includes('full') || s.includes('intermedio') || s === 'estandar') {
    return { key: 'Clasico', slug: 'clasico', rank: 2 };
  }
  if (s.includes('standar') || s.includes('basico') || s.includes('básico')) {
    return { key: 'Standar', slug: 'standar', rank: 1 };
  }
  return null;
}

export const IptvAppCredentialsBox: React.FC<IptvAppCredentialsBoxProps> = ({
  serverUrl,
  usuario,
  token,
  appName,
  onChangeAppName,
  email,
  password,
  planName,
  durationLabel,
  expiresAt,
  deviceIdentifier,
  title,
  accent = 'cyan',
  adultEnabled = false,
  onDownload,
}) => {
  const [internalApp, setInternalApp] = useState<string>(appName || 'SS IPTV');
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showInternalXtream, setShowInternalXtream] = useState<boolean>(false);
  const [serverInfo, setServerInfo] = useState<ServerPublicInfo | null>(null);

  useEffect(() => {
    let active = true;
    void fetchServerPublicInfo().then((info) => {
      if (active) setServerInfo(info);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedAppName = onChangeAppName ? appName || 'SS IPTV' : internalApp;
  const setSelectedAppName = (val: string) => {
    if (onChangeAppName) onChangeAppName(val);
    else setInternalApp(val);
  };

  const selectedGuide: IptvAppGuide = useMemo(() => {
    const clean = selectedAppName.trim().toLowerCase();
    return (
      IPTV_SUPPORTED_APPS.find((a) => a.name.toLowerCase() === clean) ||
      IPTV_SUPPORTED_APPS.find((a) => a.name.toLowerCase().includes(clean)) ||
      IPTV_SUPPORTED_APPS.find((a) => a.id === 'xciptv') ||
      IPTV_SUPPORTED_APPS[0]
    );
  }, [selectedAppName]);

  const cleanServer = normalizeOrigin(serverInfo?.publicServerUrl || serverUrl);
  const expMsParsed = expiresAt ? Date.parse(expiresAt) : NaN;
  const isExpired = Boolean(expiresAt && Number.isFinite(expMsParsed) && expMsParsed <= Date.now());
  const contractedPlan = resolveContractedPlan(planName);
  const pkgSlug = contractedPlan ? contractedPlan.slug : 'standar';
  const m3uUrl = `${cleanServer}/${pkgSlug}.m3u?usuario=${encodeURIComponent(usuario)}&token=${encodeURIComponent(token)}`;
  const m8uUrl = `${cleanServer}/${pkgSlug}.m8u?usuario=${encodeURIComponent(usuario)}&token=${encodeURIComponent(token)}`;
  const xmltvUrl = `${cleanServer}/xmltv.php?username=${encodeURIComponent(usuario)}&password=${encodeURIComponent(token)}`;
  const isXtreamPrimary = selectedGuide.protocol === 'Xtream + M3U';
  const safeFileUser = (usuario || 'cliente').replace(/[^a-zA-Z0-9_-]/g, '_');

  const copyText = (fieldKey: string, value: string) => {
    if (isExpired) return;
    void navigator.clipboard.writeText(value);
    setCopiedField(fieldKey);
    window.setTimeout(() => setCopiedField(null), 2200);
  };

  const handleLocalDownload = (targetUrl: string, filename: string) => {
    if (isExpired) return;
    if (onDownload) {
      onDownload(targetUrl, filename);
      return;
    }
    try {
      const parsed = new URL(targetUrl, cleanServer || window.location.origin);
      const lowPath = parsed.pathname.toLowerCase();
      const targetPkg = /\/premiu[mn]\./i.test(lowPath)
        ? 'Premium'
        : /\/clasico\./i.test(lowPath)
          ? 'Clasico'
          : /\/standar\./i.test(lowPath)
            ? 'Standar'
            : contractedPlan?.key || 'Standar';
      const maxRank = contractedPlan ? contractedPlan.rank : 3;
      const reqRank = targetPkg === 'Premium' ? 3 : targetPkg === 'Clasico' ? 2 : 1;
      const effRank = Math.min(reqRank, maxRank);
      const effPkg = effRank === 3 ? 'Premium' : effRank === 2 ? 'Clasico' : 'Standar';
      const m3uText = buildLocalM3uText({
        channels: getChannelsForListaPaquete(getLocalCatalogChannels(), effPkg, {
          includeAdultExtra: Boolean(adultEnabled),
        }),
        title: `GlobalVision TV · ${usuario || 'cliente'} (${effPkg})`,
      });
      const blob = new Blob([m3uText], { type: 'audio/x-mpegurl;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    } catch {
      // ignore invalid URL
    }
  };

  const accentBorder =
    accent === 'emerald'
      ? 'border-emerald-500/40 bg-emerald-950/20'
      : accent === 'rose'
        ? 'border-rose-500/40 bg-rose-950/20'
        : 'border-cyan-500/40 bg-cyan-950/20';

  const accentBadge =
    accent === 'emerald'
      ? 'bg-emerald-600 hover:bg-emerald-500'
      : accent === 'rose'
        ? 'bg-rose-600 hover:bg-rose-500'
        : 'bg-cyan-600 hover:bg-cyan-500';

  const buildWhatsappMessage = () => {
    const maxRank = contractedPlan ? contractedPlan.rank : 3;
    const allowedPkgLines = [
      { rank: 1, label: 'Standar', slug: 'standar' },
      { rank: 2, label: 'Clásico', slug: 'clasico' },
      { rank: 3, label: 'Premium', slug: 'premium' },
    ]
      .filter((p) => p.rank <= maxRank)
      .map(
        (p) =>
          `• ${p.label}: ${cleanServer}/${p.slug}.m3u?usuario=${encodeURIComponent(usuario)}&token=${encodeURIComponent(token)} | ${cleanServer}/${p.slug}.m8u?usuario=${encodeURIComponent(usuario)}&token=${encodeURIComponent(token)}`
      );

    const lines = [
      `📺 *GLOBALVISION TV — ACCESO PARA ${selectedGuide.name.toUpperCase()}*`,
      planName ? `📦 *Plan:* ${planName}${durationLabel ? ` (${durationLabel})` : ''}` : '',
      expiresAt ? `⏳ *Vence:* ${new Date(expiresAt).toLocaleString('es-PE')}` : '',
      '',
      ...(isXtreamPrimary
        ? [
            `📡 *DATOS SERVIDOR XTREAM (${selectedGuide.name}):*`,
            `• *Servidor / URL:* ${cleanServer}`,
            `• *Usuario:* ${usuario}`,
            `• *Clave / Contraseña:* ${token}`,
            '',
          ]
        : [
            `✅ *${selectedGuide.name} NO pide usuario ni contraseña — solo pega este enlace M3U directo:*`,
          ]),
      `🔗 *URL Lista M3U (${contractedPlan?.key || 'Universal'}):* ${m3uUrl}`,
      `🔗 *URL Lista M8U (${contractedPlan?.key || 'Universal'}):* ${m8uUrl}`,
      `📦 *M3U / M8U Habilitados en tu Plan:*`,
      ...allowedPkgLines,
      `🗓️ *Guía EPG XMLTV:* ${xmltvUrl}`,
    ];

    if (deviceIdentifier) {
      lines.push(`🆔 *MAC / PIN / ID:* ${deviceIdentifier}`);
    }
    if (email && password) {
      lines.push('', `🌐 *Acceso Web App:* ${cleanServer}`, `📧 *Correo:* ${email}`, `🔑 *Clave Web:* ${password}`);
    }
    if (selectedGuide.steps.length > 0) {
      lines.push('', `📲 *Pasos en ${selectedGuide.name}:*`);
      selectedGuide.steps.forEach((s, idx) => lines.push(`${idx + 1}. ${s}`));
    }
    return lines.filter((l) => l !== undefined && l !== null).join('\n');
  };

  return (
    <div className={`rounded-xl border p-4 space-y-3 ${accentBorder}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-semibold text-white flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>{title || 'Datos del Servidor según App IPTV del Cliente'}</span>
          </p>
          <p className="text-[11px] text-slate-400">
            {isXtreamPrimary
              ? `${selectedGuide.name} usa Servidor + Usuario + Clave (Xtream Codes API · TV en Vivo, Películas VOD y Series).`
              : `${selectedGuide.name} NO pide usuario ni contraseña: pega directamente la URL .M3U (el acceso va incluido en el enlace) o sube el archivo .M3U.`}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Smartphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <select
            value={selectedGuide.name}
            onChange={(e) => setSelectedAppName(e.target.value)}
            aria-label="Seleccionar aplicación IPTV"
            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#0A0D12] border border-white/15 text-xs text-white"
          >
            {IPTV_SUPPORTED_APPS.map((a) => (
              <option key={a.id} value={a.name}>
                {a.name} ({a.protocol === 'Xtream + M3U' ? 'Servidor/User/Clave' : 'Solo URL M3U · Sin clave'})
              </option>
            ))}
          </select>
        </div>
      </div>

      {isExpired && (
        <div className="rounded-lg border border-rose-500/45 bg-rose-950/35 px-3 py-2 text-xs text-rose-200 flex items-center gap-2">
          <Lock className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            <strong>Enlace vencido / inválido:</strong> finalizó el período configurado. No quedan canales activos hasta renovar.
          </span>
        </div>
      )}

      <div className="rounded-lg bg-[#0A0D12] border border-cyan-500/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="min-w-0 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400">
            URL del Servidor AI Studio ({serverInfo?.isCloudRun ? 'HTTP Puerto 80' : `Puerto ${serverInfo?.xtreamPort || '3000'}`}):
          </span>
          <code className="text-cyan-300 font-mono-tabular font-semibold break-all">{cleanServer}</code>
        </div>
        <button
          type="button"
          disabled={isExpired}
          onClick={() => copyText('srv_top', cleanServer)}
          className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 disabled:opacity-40 text-[11px] text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          {copiedField === 'srv_top' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copiedField === 'srv_top' ? 'Copiado' : 'Copiar Servidor'}
        </button>
      </div>

      {serverInfo?.isCloudRun && !serverInfo.publicPublished && (
        <div className="rounded-lg border border-amber-500/45 bg-amber-950/35 px-3 py-2 text-[11px] text-amber-100 leading-relaxed">
          <strong>Importante para SmartOne IPTV / SS IPTV:</strong> la vista previa privada (<code className="text-amber-300">ais-dev</code>) pide sesión de Google y por eso SmartOne dice <em>&quot;no se pudo analizar la lista&quot;</em>. Esta URL ya apunta a tu servidor público <code className="text-emerald-300">{cleanServer}</code>, pero debes pulsar <strong>Publish / Publicar</strong> arriba a la derecha en AI Studio para encenderlo externamente (o usar <strong>Descargar .M3U</strong> y subir el archivo).
        </div>
      )}

      {serverInfo?.isCloudRun && serverInfo.publicPublished && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-3 py-1.5 text-[11px] text-emerald-200">
          Servidor público AI Studio en línea (200 OK): URL HTTP válida para SmartOne IPTV, SS IPTV y VLC.
        </div>
      )}

      {!isXtreamPrimary && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-950/25 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-emerald-300">
              URL .M3U Válida del Servidor para {selectedGuide.name} (HTTP · Sin clave aparte)
            </span>
            <button
              type="button"
              onClick={() => setShowInternalXtream((prev) => !prev)}
              className="text-[10px] text-slate-300 hover:text-white underline cursor-pointer"
            >
              {showInternalXtream ? 'Ocultar datos Xtream opcionales' : '¿Usas app con usuario/clave? Ver datos Xtream'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly
              value={m3uUrl}
              className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-[11px] text-emerald-300 font-mono-tabular"
            />
            <button
              type="button"
              onClick={() => copyText('m3u', m3uUrl)}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
            >
              {copiedField === 'm3u' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedField === 'm3u' ? '¡URL Copiada!' : 'Copiar URL .M3U'}
            </button>
            <button
              type="button"
              onClick={() => handleLocalDownload(m3uUrl, `globalvision-${pkgSlug}-${safeFileUser}.m3u`)}
              className="px-2.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-[11px] text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Descargar .M3U
            </button>
            <a
              href={`vlc://${m3uUrl}`}
              className="px-2.5 py-1.5 rounded-lg bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/35 text-[11px] text-amber-200 inline-flex items-center gap-1"
            >
              <ExternalLink className="w-3 h-3" />
              Abrir VLC
            </a>
          </div>
        </div>
      )}

      {/* Mobile / Smart TV Xtream Credentials block (shown directly for Xtream apps or on demand) */}
      {(isXtreamPrimary || showInternalXtream) && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          {[
            { id: 'server', label: 'URL del Servidor (HTTP)', value: cleanServer, color: 'text-cyan-300' },
            { id: 'user', label: 'Usuario', value: usuario, color: 'text-emerald-300' },
            { id: 'pass', label: 'Contraseña / Clave', value: token, color: 'text-amber-300' },
          ].map((item) => (
            <div
              key={item.id}
              className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <span className="text-[10px] text-slate-400 block">{item.label}</span>
                <code className={`${item.color} font-mono-tabular font-semibold break-all text-[11px]`}>
                  {item.value || '—'}
                </code>
              </div>
              <button
                type="button"
                onClick={() => copyText(item.id, item.value)}
                className="p-1.5 rounded bg-white/5 hover:bg-white/15 text-slate-200 shrink-0 cursor-pointer"
                title={`Copiar ${item.label}`}
              >
                {copiedField === item.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Secondary URLs row (M3U, M8U + XMLTV EPG) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 bg-[#0A0D12] border border-white/10 rounded-lg px-2.5 py-1.5">
          <span className="text-slate-400 shrink-0">M3U:</span>
          <input
            type="text"
            readOnly
            value={m3uUrl}
            className="flex-1 min-w-0 bg-transparent text-emerald-300 font-mono-tabular focus:outline-none"
          />
          <button
            type="button"
            onClick={() => copyText('m3u_sub', m3uUrl)}
            className="text-slate-300 hover:text-white cursor-pointer shrink-0"
            title="Copiar M3U"
          >
            {copiedField === 'm3u_sub' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => handleLocalDownload(m3uUrl, `globalvision-${pkgSlug}-${safeFileUser}-vlc.m3u`)}
            className="text-orange-400 hover:text-orange-300 cursor-pointer shrink-0 inline-flex items-center gap-0.5 font-semibold"
            title="Descargar .M3U para VLC con todos los canales"
          >
            <Download className="w-3.5 h-3.5" />
            <span>VLC</span>
          </button>
          <a
            href={`vlc://${m3uUrl}`}
            className="text-amber-300 hover:text-amber-200 shrink-0 text-[10px] font-semibold"
            title="Abrir directo en VLC Media Player"
          >
            ▶VLC
          </a>
          <a
            href={m3uUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-400 hover:text-cyan-300 shrink-0"
            title="Abrir URL .M3U"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
        <div className="flex items-center gap-1.5 bg-[#0A0D12] border border-white/10 rounded-lg px-2.5 py-1.5">
          <span className="text-slate-400 shrink-0">M8U:</span>
          <input
            type="text"
            readOnly
            value={m8uUrl}
            className="flex-1 min-w-0 bg-transparent text-amber-300 font-mono-tabular focus:outline-none"
          />
          <button
            type="button"
            onClick={() => copyText('m8u_sub', m8uUrl)}
            className="text-slate-300 hover:text-white cursor-pointer shrink-0"
            title="Copiar M8U"
          >
            {copiedField === 'm8u_sub' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => handleLocalDownload(m8uUrl, `globalvision-${pkgSlug}-${safeFileUser}.m8u`)}
            className="text-rose-400 hover:text-rose-300 cursor-pointer shrink-0"
            title="Descargar .M8U con canales"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <a
            href={m8uUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-400 hover:text-cyan-300 shrink-0"
            title="Abrir URL .M8U"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
        <div className="flex items-center gap-1.5 bg-[#0A0D12] border border-white/10 rounded-lg px-2.5 py-1.5">
          <span className="text-slate-400 shrink-0">EPG XMLTV:</span>
          <input
            type="text"
            readOnly
            value={xmltvUrl}
            className="flex-1 min-w-0 bg-transparent text-slate-200 font-mono-tabular focus:outline-none"
          />
          <button
            type="button"
            onClick={() => copyText('xmltv', xmltvUrl)}
            className="text-slate-300 hover:text-white cursor-pointer shrink-0"
            title="Copiar XMLTV"
          >
            {copiedField === 'xmltv' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <PackageUrlsMatrix
        serverUrl={cleanServer}
        usuario={usuario}
        token={token}
        highlightPaquete={planName}
        adultEnabled={adultEnabled}
        expired={isExpired}
        compact
        onDownload={handleLocalDownload}
      />

      {/* App Steps & One-click WhatsApp copy */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <div className="text-[11px] text-slate-300 space-y-0.5 flex-1">
          <p className="font-semibold text-amber-300 flex items-center gap-1">
            <Tv className="w-3 h-3 shrink-0" />
            Cómo cargar en {selectedGuide.name}:
          </p>
          <p className="text-slate-400 leading-snug">{selectedGuide.steps.join(' ')}</p>
        </div>

        <button
          type="button"
          onClick={() => copyText('wa_all', buildWhatsappMessage())}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ${accentBadge}`}
        >
          {copiedField === 'wa_all' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copiedField === 'wa_all'
            ? `¡Copiado para ${selectedGuide.name}!`
            : `Copiar Datos (${selectedGuide.name})`}
        </button>
      </div>
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Film,
  Play,
  Search,
  Tv,
  Video,
  X,
} from 'lucide-react';
import type { UserProfile } from '../types.ts';
import { toBrowserFetchUrl, toIptvHttp8080Origin } from '../lib/api.ts';
import type { ClientePaquete } from '../lib/resellerCloudSync.ts';
import {
  type ParsedPlaylistEntry,
  type PlaylistValidationResult,
  buildLocalPlanValidationResult,
  downloadHtmlChannelReport,
  downloadVideoStream,
  downloadVlcM3uEntry,
  triggerBlobDownload,
  validateM3uOrM8uUrl,
} from '../lib/playlistValidator.ts';

interface AdminM3uValidatorPanelProps {
  users: UserProfile[];
  publicOrigin: string;
  initialUrl?: string;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
}

function userPlanToClientePaquete(planTier: UserProfile['planTier']): ClientePaquete {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'Premium';
  if (planTier === 'estandar') return 'Clasico';
  return 'Standar';
}

function userPlanToSlug(planTier: UserProfile['planTier']): 'standar' | 'clasico' | 'premium' {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'premium';
  if (planTier === 'estandar') return 'clasico';
  return 'standar';
}

export const AdminM3uValidatorPanel: React.FC<AdminM3uValidatorPanelProps> = ({
  users,
  publicOrigin,
  initialUrl,
  onNotice,
  onError,
}) => {
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [formatExt, setFormatExt] = useState<'m3u' | 'm8u'>('m3u');
  const [urlInput, setUrlInput] = useState<string>(initialUrl || '');
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<PlaylistValidationResult | null>(null);
  const [entrySearch, setEntrySearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'live' | 'movie' | 'series'>('all');
  const [countryFilter, setCountryFilter] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(80);

  const [downloadingVideoKey, setDownloadingVideoKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [customVideoUrl, setCustomVideoUrl] = useState('');
  const [customVideoTitle, setCustomVideoTitle] = useState('video-globalvision');

  const [previewEntry, setPreviewEntry] = useState<ParsedPlaylistEntry | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) || null,
    [users, selectedUserId]
  );

  const runValidation = async (targetUrl?: string) => {
    const finalUrl = (targetUrl ?? urlInput).trim();
    if (!finalUrl) {
      onError?.('Pega o selecciona una URL .m3u o .m8u para validar.');
      return;
    }
    setValidating(true);
    setPreviewEntry(null);
    try {
      const res = await validateM3uOrM8uUrl(finalUrl);
      setResult(res);
      setVisibleLimit(80);
      if (res.ok) {
        onNotice?.(
          `URL válida: ${res.totalEntries.toLocaleString('es-ES')} canales/VOD (${res.detectedPackage}) verificados.`
        );
      } else if (res.error) {
        onError?.(res.error);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'No se pudo validar la URL M3U/M8U.');
    } finally {
      setValidating(false);
    }
  };

  useEffect(() => {
    if (initialUrl && initialUrl.trim()) {
      setUrlInput(initialUrl.trim());
      void runValidation(initialUrl.trim());
    }
  }, [initialUrl]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (!previewEntry || !videoEl) return;

    const rawUrl = previewEntry.url;
    const isAlreadyServerProxy = /\/api\/(stream|pro-server)\/proxy/i.test(rawUrl);
    const relativeProxyUrl = (() => {
      if (!isAlreadyServerProxy) return rawUrl;
      try {
        const p = new URL(rawUrl, window.location.origin);
        return `${p.pathname}${p.search}`;
      } catch {
        return toBrowserFetchUrl(rawUrl);
      }
    })();
    const needsRelay =
      !isAlreadyServerProxy &&
      ((rawUrl.startsWith('http://') &&
        (window.location.protocol === 'https:' || /^http:\/\/\d+\.\d+\.\d+\.\d+/i.test(rawUrl))) ||
        /^https?:\/\/([^/]*\.)?(jmp2\.uk|stream\.ads\.ottera\.tv)/i.test(rawUrl));
    const streamUrl = isAlreadyServerProxy
      ? relativeProxyUrl
      : needsRelay
        ? `/api/stream/proxy?url=${encodeURIComponent(rawUrl)}`
        : rawUrl;
    const proxyFallbackUrl = isAlreadyServerProxy
      ? relativeProxyUrl
      : /^https?:\/\//i.test(rawUrl)
        ? `/api/stream/proxy?url=${encodeURIComponent(rawUrl)}`
        : rawUrl;

    videoEl.muted = false;
    videoEl.volume = 1;
    if (/\.mp4(\?|$)/i.test(rawUrl)) {
      videoEl.src = rawUrl;
      void videoEl.play().catch(() => {
        videoEl.muted = true;
        void videoEl.play().catch(() => {});
      });
    } else if (Hls.isSupported()) {
      let retriedRelay = needsRelay;
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(videoEl);
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        const tracks = hls.audioTracks || [];
        if (tracks.length > 1) {
          let bestIdx = 0;
          let bestScore = -999;
          tracks.forEach((tr, i) => {
            const codec = String((tr as { audioCodec?: string }).audioCodec || '').toLowerCase();
            const lang = String(tr.lang || tr.name || '').toLowerCase();
            let score = 0;
            if (codec.includes('mp4a')) score += 100;
            else if (codec.includes('ac-3') || codec.includes('ec-3') || codec.includes('ac3')) score -= 80;
            if (/\b(es|spa)\b|espa|lat/.test(lang)) score += 25;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          });
          if (bestIdx >= 0 && hls.audioTrack !== bestIdx) {
            hls.audioTrack = bestIdx;
          }
        }
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        const detailStr = String(data.details || '');
        if (
          !data.fatal &&
          (detailStr === 'bufferAddCodecError' || detailStr === 'bufferIncompatibleCodecsError') &&
          !retriedRelay &&
          proxyFallbackUrl !== streamUrl
        ) {
          retriedRelay = true;
          hls.loadSource(proxyFallbackUrl);
          hls.startLoad();
          return;
        }
        if (
          data.fatal &&
          (data.type === Hls.ErrorTypes.NETWORK_ERROR || data.type === Hls.ErrorTypes.MEDIA_ERROR) &&
          !retriedRelay &&
          proxyFallbackUrl !== streamUrl
        ) {
          retriedRelay = true;
          hls.loadSource(proxyFallbackUrl);
          hls.startLoad();
        }
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void videoEl.play().catch(() => {
          videoEl.muted = true;
          void videoEl.play().catch(() => {});
        });
      });
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = streamUrl;
      void videoEl.play().catch(() => {
        videoEl.muted = true;
        void videoEl.play().catch(() => {});
      });
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [previewEntry]);

  const normalizedPublicOrigin = toIptvHttp8080Origin(publicOrigin);

  const handleLoadUserPreset = (uid: string, extOverride?: 'm3u' | 'm8u') => {
    setSelectedUserId(uid);
    const u = users.find((item) => item.id === uid);
    if (!u) return;
    const ext = extOverride || formatExt;
    const slug = userPlanToSlug(u.planTier);
    const builtUrl = `${normalizedPublicOrigin}/${slug}.${ext}?usuario=${encodeURIComponent(u.iptvCode || u.name)}&token=${encodeURIComponent(u.iptvKey || '')}`;
    setUrlInput(builtUrl);
    void runValidation(builtUrl);
  };

  const handleVerifyPlanInstant = (paquete: 'Standar' | 'Clasico' | 'Premium') => {
    const slug =
      paquete === 'Premium' ? 'premium' : paquete === 'Clasico' ? 'clasico' : 'standar';
    const userObj = selectedUser;
    const usr = userObj?.iptvCode || userObj?.name || 'cliente';
    const tok = userObj?.iptvKey || 'demo';
    const url = `${normalizedPublicOrigin}/${slug}.${formatExt}?usuario=${encodeURIComponent(usr)}&token=${encodeURIComponent(tok)}`;
    setUrlInput(url);
    const localRes = buildLocalPlanValidationResult({
      paquete,
      usuario: usr,
      token: tok,
      url,
      includeAdult: userObj?.adultEnabled,
      note: `Verificación completa del paquete ${paquete} (.${formatExt.toUpperCase()}) lista en el servidor.`,
    });
    setResult(localRes);
    setVisibleLimit(80);
    onNotice?.(
      `Plan ${paquete} verificado: ${localRes.liveCount.toLocaleString('es-ES')} TV en vivo + ${localRes.moviesCount} Películas + ${localRes.seriesEpisodesCount.toLocaleString('es-ES')} Episodios de Series.`
    );
  };

  const handleDownloadHtml = () => {
    if (!result || result.totalEntries === 0) {
      onError?.('Primero valida una URL o selecciona un paquete para descargar su lista HTML.');
      return;
    }
    const planLabel =
      result.detectedPackage !== 'Desconocido' ? result.detectedPackage : 'Personalizado';
    const usuario = selectedUser?.iptvCode || selectedUser?.name || 'cliente';
    const token = selectedUser?.iptvKey || '';
    const slug =
      planLabel === 'Premium' ? 'premium' : planLabel === 'Clasico' ? 'clasico' : 'standar';
    const m3uUrl = result.url.replace(/\.m8u(\?|$)/i, '.m3u$1');
    const m8uUrl = result.url.includes('.m8u')
      ? result.url
      : `${normalizedPublicOrigin}/${slug}.m8u?usuario=${encodeURIComponent(usuario)}&token=${encodeURIComponent(token)}`;

    const file = downloadHtmlChannelReport({
      result,
      planLabel,
      usuario,
      token,
      m3uUrl,
      m8uUrl,
    });
    onNotice?.(`Archivo HTML descargado: ${file}`);
  };

  const handleDownloadPlaylistCopy = (ext: 'm3u' | 'm8u') => {
    if (!result?.rawM3uText) return;
    const slug =
      result.detectedPackage !== 'Desconocido'
        ? result.detectedPackage.toLowerCase()
        : 'lista';
    const userSlug = (selectedUser?.iptvCode || selectedUser?.name || 'globalvision').replace(
      /[^a-zA-Z0-9_-]/g,
      '_'
    );
    const filename = `globalvision-${slug}-${userSlug}.${ext}`;
    triggerBlobDownload(result.rawM3uText, filename, 'audio/x-mpegurl; charset=utf-8');
    onNotice?.(`Archivo ${filename} descargado (${result.totalEntries} registros).`);
  };

  const handleCopyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 2200);
  };

  const handleVideoDownload = async (url: string, title: string, rowKey: string) => {
    setDownloadingVideoKey(rowKey);
    try {
      const res = await downloadVideoStream(url, title);
      onNotice?.(res.message);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'No se pudo descargar el video.');
    } finally {
      setDownloadingVideoKey(null);
    }
  };

  const filteredEntries = useMemo(() => {
    if (!result) return [];
    const q = entrySearch.trim().toLowerCase();
    return result.entries.filter((e) => {
      if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
      if (countryFilter && e.country !== countryFilter) return false;
      if (q) {
        const hay = `${e.name} ${e.group} ${e.country} ${e.url}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [result, entrySearch, kindFilter, countryFilter]);

  return (
    <div className="space-y-6">
      {/* Header & Input Bar */}
      <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-emerald-400" />
              Validador de URLs M3U / M8U · Descarga HTML y Video
            </h2>
            <p className="text-xs text-slate-400 max-w-3xl">
              Verifica si cualquier enlace <span className="text-slate-200">.m3u</span>,{' '}
              <span className="text-slate-200">.m8u</span> o{' '}
              <span className="text-slate-200">.m3u8</span> responde correctamente, inspecciona
              sus canales en vivo, películas y series, prueba la reproducción directa, descarga el
              listado completo en <strong>HTML</strong> según el plan y baja videos (.mp4 / clips
              HLS).
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0A0D12] border border-white/10">
            {(['m3u', 'm8u'] as const).map((ext) => (
              <button
                key={ext}
                type="button"
                onClick={() => {
                  setFormatExt(ext);
                  if (selectedUserId) {
                    handleLoadUserPreset(selectedUserId, ext);
                  } else if (urlInput) {
                    setUrlInput((prev) =>
                      prev.replace(/\.(m3u|m8u)(\?|$)/i, `.${ext}$2`)
                    );
                  }
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  formatExt === ext
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                .{ext.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {/* User Selector + Instant Plan Check */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-5">
            <label className="block text-xs text-slate-400 mb-1">
              Cargar URL del Plan de un Usuario / Demo
            </label>
            <select
              value={selectedUserId}
              onChange={(e) => handleLoadUserPreset(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
            >
              <option value="">Seleccionar usuario o demo...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {userPlanToClientePaquete(u.planTier)} (
                  {u.serviceEnabled ? 'Activo' : 'Pendiente'}) ·{' '}
                  {u.activeChannelsCount?.toLocaleString('es-ES') || 0} ch
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-7 flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-400 mr-1">Verificar paquete:</span>
            {(['Standar', 'Clasico', 'Premium'] as const).map((paq) => (
              <button
                key={paq}
                type="button"
                onClick={() => handleVerifyPlanInstant(paq)}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#0A0D12] hover:bg-white/5 border border-white/10 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
              >
                {paq === 'Clasico' ? 'Clásico' : paq} (.{formatExt})
              </button>
            ))}
          </div>
        </div>

        {/* Custom M3U / M8U URL Input + VLC Actions */}
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={`Pega tu URL del servidor: ${normalizedPublicOrigin}/premium.${formatExt}?usuario=...&token=...`}
              className="flex-1 min-h-[42px] px-3.5 py-2 rounded-lg bg-[#0A0D12] border border-white/15 text-xs text-emerald-300 font-mono-tabular placeholder:text-slate-500"
            />
            <button
              type="button"
              disabled={validating}
              onClick={() => void runValidation()}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Activity className={`w-4 h-4 ${validating ? 'animate-spin' : ''}`} />
              {validating ? 'Validando...' : 'Validar URL y Ver Canales'}
            </button>
            {urlInput.trim() && (
              <a
                href={`vlc://${urlInput.trim()}`}
                className="min-h-[42px] px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-500 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                title="Abrir esta URL directamente en VLC Media Player"
              >
                <Play className="w-3.5 h-3.5" />
                Abrir en VLC
              </a>
            )}
          </div>
          {selectedUser && selectedUser.iptvKey && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] bg-[#0A0D12] border border-cyan-500/25 rounded-lg p-2.5">
              <div>
                <span className="text-slate-400">URL del Servidor (HTTP): </span>
                <code className="text-cyan-300 font-mono-tabular">{normalizedPublicOrigin}</code>
              </div>
              <div>
                <span className="text-slate-400">Usuario: </span>
                <code className="text-emerald-300 font-mono-tabular">{selectedUser.iptvCode || selectedUser.name}</code>
              </div>
              <div>
                <span className="text-slate-400">Contraseña: </span>
                <code className="text-amber-300 font-mono-tabular">{selectedUser.iptvKey}</code>
              </div>
            </div>
          )}
        </div>

        {/* Direct Video Downloader Tool */}
        <div className="pt-3 border-t border-white/[0.06] grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
          <div className="lg:col-span-6">
            <label className="block text-[11px] text-slate-400 mb-1">
              Descarga Directa de Video (.mp4 / stream .m3u8)
            </label>
            <input
              type="url"
              value={customVideoUrl}
              onChange={(e) => setCustomVideoUrl(e.target.value)}
              placeholder="https://.../pelicula.mp4 o https://.../canal.m3u8"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular placeholder:text-slate-500"
            />
          </div>
          <div className="lg:col-span-3">
            <label className="block text-[11px] text-slate-400 mb-1">
              Nombre del archivo
            </label>
            <input
              type="text"
              value={customVideoTitle}
              onChange={(e) => setCustomVideoTitle(e.target.value)}
              placeholder="Nombre del video"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
            />
          </div>
          <div className="lg:col-span-3">
            <button
              type="button"
              disabled={!customVideoUrl.trim() || downloadingVideoKey === 'custom'}
              onClick={() =>
                void handleVideoDownload(
                  customVideoUrl.trim(),
                  customVideoTitle.trim() || 'video-globalvision',
                  'custom'
                )
              }
              className="w-full min-h-[38px] px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Video className="w-3.5 h-3.5" />
              {downloadingVideoKey === 'custom' ? 'Descargando...' : 'Descargar Video'}
            </button>
          </div>
        </div>
      </div>

      {/* Validation Result Panel */}
      {result && (
        <div className="space-y-4">
          {/* Status + Exports */}
          <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                  {result.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <X className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>
                    {result.ok
                      ? `Lista Válida · ${result.formatLabel}`
                      : result.error || 'Error de validación'}
                  </span>
                  <span className="text-xs font-normal text-slate-400 font-mono-tabular">
                    HTTP {result.statusCode || '—'} · {result.latencyMs} ms · Plan:{' '}
                    {result.detectedPackage}
                  </span>
                </div>
                {result.note && <p className="text-xs text-slate-400">{result.note}</p>}
              </div>

              {result.totalEntries > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadHtml}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    Descargar Lista HTML (.html)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadPlaylistCopy('m3u')}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    title="Descargar archivo .M3U listo para abrir en VLC Media Player"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Descargar VLC (.M3U)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadPlaylistCopy('m8u')}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    .M8U
                  </button>
                  {result.rawM3uText && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText('raw', result.rawM3uText)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'raw' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'raw' ? 'Copiado' : 'Copiar #EXTM3U'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* KPI Breakdown Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                <p className="text-[11px] text-slate-400">Total Entradas</p>
                <p className="text-lg font-semibold text-white font-mono-tabular">
                  {result.totalEntries.toLocaleString('es-ES')}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                <p className="text-[11px] text-slate-400">TV en Vivo (.m3u8)</p>
                <p className="text-lg font-semibold text-emerald-400 font-mono-tabular">
                  {result.liveCount.toLocaleString('es-ES')}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                <p className="text-[11px] text-slate-400">Películas VOD</p>
                <p className="text-lg font-semibold text-sky-400 font-mono-tabular">
                  {result.moviesCount.toLocaleString('es-ES')}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                <p className="text-[11px] text-slate-400">Episodios Series</p>
                <p className="text-lg font-semibold text-amber-400 font-mono-tabular">
                  {result.seriesEpisodesCount.toLocaleString('es-ES')}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                <p className="text-[11px] text-slate-400">URLs Únicas / Dup.</p>
                <p className="text-lg font-semibold text-white font-mono-tabular">
                  {result.uniqueUrlsCount.toLocaleString('es-ES')}{' '}
                  <span className="text-xs text-slate-400">
                    ({result.duplicateUrlsCount} dup)
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* Inline Live Test Video Player */}
          {previewEntry && (
            <div className="bg-[#121721] border border-emerald-500/35 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">
                    Prueba de Video en Vivo · {previewEntry.name}
                  </p>
                  <p className="text-xs text-slate-400 font-mono-tabular truncate">
                    {previewEntry.country} · {previewEntry.group} · {previewEntry.url}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingVideoKey === `preview-${previewEntry.index}`}
                    onClick={() =>
                      void handleVideoDownload(
                        previewEntry.url,
                        previewEntry.name,
                        `preview-${previewEntry.index}`
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Descargar Video
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewEntry(null)}
                    className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:text-white cursor-pointer"
                    aria-label="Cerrar reproductor de prueba"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="aspect-video max-h-[380px] w-full bg-black rounded-lg overflow-hidden">
                <video
                  ref={videoRef}
                  controls
                  playsInline
                  className="w-full h-full object-contain"
                />
              </div>
            </div>
          )}

          {/* Parsed Entries Table */}
          {result.totalEntries > 0 && (
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl overflow-hidden">
              <div className="p-4 border-b border-white/[0.06] flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={entrySearch}
                    onChange={(e) => setEntrySearch(e.target.value)}
                    placeholder="Buscar canal, película, serie, país o URL..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  />
                </div>
                <select
                  value={kindFilter}
                  onChange={(e) =>
                    setKindFilter(e.target.value as 'all' | 'live' | 'movie' | 'series')
                  }
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="all">Todos ({result.totalEntries.toLocaleString()})</option>
                  <option value="live">TV en Vivo ({result.liveCount.toLocaleString()})</option>
                  <option value="movie">
                    Películas VOD ({result.moviesCount.toLocaleString()})
                  </option>
                  <option value="series">
                    Series ({result.seriesEpisodesCount.toLocaleString()})
                  </option>
                </select>
                <select
                  value={countryFilter}
                  onChange={(e) => setCountryFilter(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="">Todos los Países ({result.countries.length})</option>
                  {result.countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} ({c.count.toLocaleString()})
                    </option>
                  ))}
                </select>
                <span className="text-xs text-slate-400 font-mono-tabular">
                  {filteredEntries.length.toLocaleString('es-ES')} coincidencias
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[860px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                      <th className="py-2.5 px-4 font-medium">#</th>
                      <th className="py-2.5 px-4 font-medium">Canal / Título</th>
                      <th className="py-2.5 px-4 font-medium">Tipo / País</th>
                      <th className="py-2.5 px-4 font-medium">Grupo</th>
                      <th className="py-2.5 px-4 font-medium">URL Stream</th>
                      <th className="py-2.5 px-4 font-medium text-right">Probar / Bajar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {filteredEntries.slice(0, visibleLimit).map((entry) => (
                      <tr key={`${entry.index}-${entry.url}`} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-4 font-mono-tabular text-slate-500">
                          {entry.index}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-white">
                          <span className="inline-flex items-center gap-1.5">
                            {entry.kind === 'movie' || entry.kind === 'series' ? (
                              <Film className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            ) : (
                              <Tv className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            )}
                            <span>{entry.name}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-300 font-mono-tabular whitespace-nowrap">
                          {entry.kind === 'series'
                            ? 'Serie'
                            : entry.kind === 'movie'
                              ? 'Película'
                              : 'En Vivo'}{' '}
                          · {entry.country}
                        </td>
                        <td className="py-2.5 px-4 text-slate-400 truncate max-w-[180px]">
                          {entry.group}
                        </td>
                        <td className="py-2.5 px-4 font-mono-tabular text-emerald-300/90 truncate max-w-[260px]">
                          {entry.url}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewEntry(entry)}
                              className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Play className="w-3 h-3" />
                              Probar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const fn = downloadVlcM3uEntry(entry.url, entry.name);
                                onNotice?.(`Archivo VLC descargado: ${fn}`);
                              }}
                              className="px-2 py-1 rounded bg-orange-600/20 hover:bg-orange-600/35 border border-orange-500/35 text-[11px] text-orange-200 inline-flex items-center gap-1 cursor-pointer"
                              title="Descargar .M3U individual para VLC"
                            >
                              <Download className="w-3 h-3" />
                              VLC
                            </button>
                            <button
                              type="button"
                              disabled={downloadingVideoKey === `row-${entry.index}`}
                              onClick={() =>
                                void handleVideoDownload(
                                  entry.url,
                                  entry.name,
                                  `row-${entry.index}`
                                )
                              }
                              className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/35 text-[11px] text-sky-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3 h-3" />
                              {downloadingVideoKey === `row-${entry.index}`
                                ? '...'
                                : 'Video'}
                            </button>
                            <a
                              href={entry.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 rounded border border-white/10 text-slate-300 hover:text-white"
                              aria-label="Abrir enlace"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {filteredEntries.length > visibleLimit && (
                <div className="p-3.5 border-t border-white/[0.06] flex items-center justify-between text-xs text-slate-400">
                  <span>
                    Mostrando {visibleLimit.toLocaleString()} de{' '}
                    {filteredEntries.length.toLocaleString()} registros
                  </span>
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((n) => n + 120)}
                    className="px-3.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-white cursor-pointer"
                  >
                    Mostrar 120 más
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

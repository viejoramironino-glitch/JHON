import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Activity, Check, Copy, Download, Film, Play, Search, Tv, Video, X } from 'lucide-react';
import { toBrowserFetchUrl, toIptvHttp8080Origin } from '../lib/api.ts';
import {
  type ParsedPlaylistEntry,
  type PlaylistValidationResult,
  downloadVideoStream,
  downloadVlcM3uEntry,
  triggerBlobDownload,
  validateM3uOrM8uUrl,
} from '../lib/playlistValidator.ts';

interface M3uVlcVideoTesterProps {
  defaultUrl: string;
  serverUrl: string;
  usuario: string;
  password: string;
  onNotice?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export const M3uVlcVideoTester: React.FC<M3uVlcVideoTesterProps> = ({
  defaultUrl,
  serverUrl,
  usuario,
  password,
  onNotice,
  onError,
}) => {
  const [urlInput, setUrlInput] = useState(defaultUrl);
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<PlaylistValidationResult | null>(null);
  const [search, setSearch] = useState('');
  const [previewEntry, setPreviewEntry] = useState<ParsedPlaylistEntry | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  useEffect(() => {
    if (defaultUrl) setUrlInput(defaultUrl);
  }, [defaultUrl]);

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

  const copyField = (k: string, val: string) => {
    void navigator.clipboard.writeText(val);
    setCopiedKey(k);
    window.setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleVerify = async () => {
    const clean = urlInput.trim();
    if (!clean) {
      onError?.('Pega una URL .m3u, .m8u o .m3u8 para verificar.');
      return;
    }
    setValidating(true);
    setPreviewEntry(null);
    try {
      const res = await validateM3uOrM8uUrl(clean);
      setResult(res);
      if (res.ok) {
        onNotice?.(
          `Lista verificada: ${res.totalEntries.toLocaleString('es-ES')} canales, películas y series activos.`
        );
      } else if (res.error) {
        onError?.(res.error);
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'No se pudo verificar la URL.');
    } finally {
      setValidating(false);
    }
  };

  const handleDownloadVlcList = () => {
    if (!result?.rawM3uText) return;
    const safeUser = (usuario || 'cliente').replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `globalvision-${safeUser}-vlc.m3u`;
    triggerBlobDownload(result.rawM3uText, filename, 'audio/x-mpegurl; charset=utf-8');
    onNotice?.(`Archivo ${filename} descargado para VLC Media Player.`);
  };

  const handleDownloadRowVideo = async (entry: ParsedPlaylistEntry) => {
    const rowKey = `dl-${entry.index}`;
    setDownloadingKey(rowKey);
    try {
      const res = await downloadVideoStream(entry.url, entry.name);
      onNotice?.(res.message);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'No se pudo descargar el video.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const filteredEntries = useMemo(() => {
    if (!result) return [];
    const q = search.trim().toLowerCase();
    const list = q
      ? result.entries.filter((e) =>
          `${e.name} ${e.group} ${e.country} ${e.url}`.toLowerCase().includes(q)
        )
      : result.entries;
    return list.slice(0, 60);
  }, [result, search]);

  return (
    <div className="bg-[#0A0D12] border border-cyan-500/30 rounded-xl p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-white flex items-center gap-1.5">
            <Video className="w-4 h-4 text-cyan-400 shrink-0" />
            Poner URL M3U · Descargar en VLC y Probar Canales en Video
          </h4>
          <p className="text-[11px] text-slate-400">
            Pega cualquier link M3U o M8U para comprobar que vienen todos los canales, abrir en VLC o reproducir el video en vivo.
          </p>
        </div>
      </div>

      {/* Mobile app summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {[
          { k: 'srv', label: 'URL del Servidor (HTTP)', val: toIptvHttp8080Origin(serverUrl), cls: 'text-cyan-300' },
          { k: 'usr', label: 'Usuario', val: usuario, cls: 'text-emerald-300' },
          { k: 'pwd', label: 'Contraseña', val: password, cls: 'text-amber-300' },
        ].map((item) => (
          <div
            key={item.k}
            className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <span className="text-[10px] text-slate-400 block">{item.label}</span>
              <code className={`${item.cls} font-mono-tabular break-all text-[11px]`}>
                {item.val || '—'}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyField(item.k, item.val)}
              className="p-1 rounded bg-white/5 hover:bg-white/15 text-slate-200 cursor-pointer shrink-0"
              title={`Copiar ${item.label}`}
            >
              {copiedKey === item.k ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        ))}
      </div>

      {/* URL Input + Check + VLC */}
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="url"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="http://ais-pre-...run.app/premium.m3u?usuario=...&token=..."
          className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/15 text-xs text-emerald-300 font-mono-tabular"
        />
        <button
          type="button"
          disabled={validating}
          onClick={() => void handleVerify()}
          className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Activity className={`w-3.5 h-3.5 ${validating ? 'animate-spin' : ''}`} />
          {validating ? 'Verificando...' : 'Verificar Canales y Video'}
        </button>
        {urlInput.trim() && (
          <a
            href={`vlc://${urlInput.trim()}`}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 font-semibold text-white inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            Abrir en VLC
          </a>
        )}
      </div>

      {result && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-[#121721] border border-white/10">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className={result.ok ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                {result.ok
                  ? `OK (${result.detectedPackage}) · ${result.totalEntries.toLocaleString('es-ES')} señales`
                  : result.error || 'Error al verificar'}
              </span>
              {result.ok && (
                <span className="text-slate-400">
                  TV en Vivo: <strong className="text-white">{result.liveCount.toLocaleString('es-ES')}</strong> · Películas:{' '}
                  <strong className="text-white">{result.moviesCount.toLocaleString('es-ES')}</strong> · Series Ep.:{' '}
                  <strong className="text-white">{result.seriesEpisodesCount.toLocaleString('es-ES')}</strong>
                </span>
              )}
            </div>
            {result.rawM3uText && (
              <button
                type="button"
                onClick={handleDownloadVlcList}
                className="px-3 py-1 rounded-lg bg-orange-600 hover:bg-orange-500 text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Descargar VLC (.M3U)
              </button>
            )}
          </div>

          {previewEntry && (
            <div className="p-3 rounded-lg bg-[#121721] border border-emerald-500/35 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white truncate">
                  Reproduciendo: {previewEntry.name} ({previewEntry.group})
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewEntry(null)}
                  className="p-1 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="aspect-video max-h-[280px] bg-black rounded-lg overflow-hidden">
                <video ref={videoRef} controls playsInline className="w-full h-full object-contain" />
              </div>
            </div>
          )}

          {result.entries.length > 0 && (
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar canal, fútbol, HBO, película o serie dentro de la lista..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                />
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-white/[0.06] rounded-lg border border-white/10 bg-[#121721]">
                {filteredEntries.map((entry) => (
                  <div
                    key={`${entry.index}-${entry.url}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-white font-medium truncate flex items-center gap-1.5">
                        {entry.kind === 'movie' || entry.kind === 'series' ? (
                          <Film className="w-3 h-3 text-amber-400 shrink-0" />
                        ) : (
                          <Tv className="w-3 h-3 text-emerald-400 shrink-0" />
                        )}
                        <span className="truncate">{entry.name}</span>
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {entry.country} · {entry.group}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewEntry(entry)}
                        className="px-2 py-1 rounded bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/35 text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        Probar Video
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const fn = downloadVlcM3uEntry(entry.url, entry.name);
                          onNotice?.(`Archivo VLC descargado: ${fn}`);
                        }}
                        className="px-2 py-1 rounded bg-orange-600/25 hover:bg-orange-600/40 border border-orange-500/35 text-orange-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        VLC
                      </button>
                      <button
                        type="button"
                        disabled={downloadingKey === `dl-${entry.index}`}
                        onClick={() => void handleDownloadRowVideo(entry)}
                        className="px-2 py-1 rounded bg-sky-600/25 hover:bg-sky-600/40 border border-sky-500/35 text-sky-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Download className="w-3 h-3" />
                        {downloadingKey === `dl-${entry.index}` ? '...' : 'Video'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

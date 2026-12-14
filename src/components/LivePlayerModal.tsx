import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  LifeBuoy,
  Lock,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  Sliders,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ApiError, api } from '../lib/api.ts';
import { downloadVideoStream } from '../lib/playlistValidator.ts';
import {
  EQ_PRESETS,
  QUALITY_DIMENSIONS,
  createBroadcastAVEngine,
  type BroadcastEngineHandle,
  type EqSettings,
  type QualityTier,
} from '../lib/playerPlugins.ts';
import {
  COUNTRIES,
  PLAN_DEFINITIONS,
  type ChannelFeedResponse,
  type ChannelItem,
  type PlanTier,
  type PluginItem,
} from '../types.ts';
import { ChannelIcon } from './ChannelIcon.tsx';
import { getVodPosterDataUri } from '../lib/vodPoster.ts';

interface LivePlayerModalProps {
  token: string;
  channel: ChannelItem;
  playlist: ChannelItem[];
  plugins: PluginItem[];
  minimized: boolean;
  initialSeason?: number;
  initialEpisode?: number;
  onOpenDetail?: (channel: ChannelItem) => void;
  onToggleMinimize: (min: boolean) => void;
  onClose: () => void;
  onSelectChannel: (channel: ChannelItem) => void;
  onToggleFavorite: (channel: ChannelItem) => void;
}

const VERIFIED_VOD_FALLBACK_STREAMS: Array<{ url: string; mode: 'video' | 'hls' }> = [
  { url: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=2153', mode: 'hls' },
  { url: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=5396', mode: 'hls' },
  { url: 'https://appletree-mytime-samsungmexico.amagi.tv/playlist.m3u8', mode: 'hls' },
  { url: 'https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8', mode: 'hls' },
];

export const LivePlayerModal: React.FC<LivePlayerModalProps> = ({
  token,
  channel,
  playlist,
  plugins,
  minimized,
  initialSeason,
  initialEpisode,
  onOpenDetail,
  onToggleMinimize,
  onClose,
  onSelectChannel,
  onToggleFavorite,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BroadcastEngineHandle | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastProgressAtRef = useRef<number>(Date.now());
  const hlsMediaRecoveryCountRef = useRef<number>(0);
  const hlsNetworkRetryCountRef = useRef<number>(0);

  const [feed, setFeed] = useState<ChannelFeedResponse | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [planLockedError, setPlanLockedError] = useState<{
    message: string;
    requiredPlan?: PlanTier;
  } | null>(null);

  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(
    () => initialSeason ?? channel.seasons?.[0]?.seasonNumber ?? 1
  );
  const [selectedEpisodeNum, setSelectedEpisodeNum] = useState<number>(
    () => initialEpisode ?? channel.seasons?.[0]?.episodes?.[0]?.episodeNumber ?? 1
  );
  const [reconnectTick, setReconnectTick] = useState(0);
  const [vodFallbackIdx, setVodFallbackIdx] = useState(0);
  const [stallStatus, setStallStatus] = useState('');

  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [useProxyPlugin, setUseProxyPlugin] = useState(false);
  const [quality, setQuality] = useState<QualityTier>(channel.quality);
  const [hlsLevels, setHlsLevels] = useState<
    Array<{ index: number; width: number; height: number; bitrate: number; audioCodec?: string }>
  >([]);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<
    Array<{ id: number; name: string; lang?: string; audioCodec?: string }>
  >([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(-1);
  const [videoDims, setVideoDims] = useState<{ width: number; height: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showEqPlugin, setShowEqPlugin] = useState(false);
  const [showSupportReport, setShowSupportReport] = useState(false);
  const [supportStatusMsg, setSupportStatusMsg] = useState('');
  const [downloadingVideo, setDownloadingVideo] = useState(false);
  const [eq, setEq] = useState<EqSettings>({
    preset: 'normal',
    ...EQ_PRESETS.normal,
  });

  const eqPluginEnabled = plugins.find((p) => p.pluginType === 'audio_eq')?.enabled ?? true;
  const proxyPluginEnabled = plugins.find((p) => p.pluginType === 'proxy')?.enabled ?? true;
  const pipPluginEnabled = plugins.find((p) => p.pluginType === 'pip')?.enabled ?? true;

  const seasons = useMemo(() => channel.seasons || [], [channel.seasons]);
  const hasSeasons = seasons.length > 0;
  const isVodOrSeries = useMemo(
    () =>
      channel.mediaType === 'vod' ||
      hasSeasons ||
      channel.id.startsWith('ser-') ||
      channel.id.startsWith('mov-') ||
      channel.id.startsWith('mus-') ||
      channel.id.startsWith('kidmov-') ||
      channel.id.startsWith('cuento-') ||
      channel.id.startsWith('vod-') ||
      channel.id.startsWith('advod-') ||
      /novela|serie|pel[ií]cula|estreno|infantil|musical|cuento/i.test(channel.genre || ''),
    [channel.mediaType, channel.id, channel.genre, hasSeasons]
  );

  const isAudioTrackOnly = useMemo(() => {
    const raw = (feed?.streamUrl || channel.streamUrl || '').toLowerCase();
    return /\.mp3(\?|$)/i.test(raw);
  }, [feed?.streamUrl, channel.streamUrl]);

  const activeSeasonObj = useMemo(() => {
    if (!hasSeasons) return null;
    return seasons.find((s) => s.seasonNumber === selectedSeasonNum) || seasons[0];
  }, [hasSeasons, seasons, selectedSeasonNum]);

  const activeEpisodeObj = useMemo(() => {
    if (!activeSeasonObj) return null;
    return (
      activeSeasonObj.episodes.find((ep) => ep.episodeNumber === selectedEpisodeNum) ||
      activeSeasonObj.episodes[0] ||
      null
    );
  }, [activeSeasonObj, selectedEpisodeNum]);

  // Reset season/episode & unmute intent when changing channel or initial episode
  useEffect(() => {
    const firstSeason = channel.seasons?.[0];
    setSelectedSeasonNum(initialSeason ?? firstSeason?.seasonNumber ?? 1);
    setSelectedEpisodeNum(initialEpisode ?? firstSeason?.episodes?.[0]?.episodeNumber ?? 1);
    setStallStatus('');
    setIsMuted(false);
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
  }, [channel.id, channel.seasons, initialSeason, initialEpisode]);

  const pickBestAacAudioTrack = (
    tracks: Array<{ name?: string; lang?: string; audioCodec?: string }>
  ): number => {
    if (!tracks || tracks.length === 0) return -1;
    let bestIdx = 0;
    let bestScore = -9999;
    tracks.forEach((tr, idx) => {
      const codec = String(tr.audioCodec || '').toLowerCase();
      const lang = String(tr.lang || tr.name || '').toLowerCase();
      let score = 0;
      if (codec.includes('mp4a')) score += 100;
      else if (codec.includes('ac-3') || codec.includes('ec-3') || codec.includes('ac3')) score -= 80;
      else score += 20;
      if (/\b(es|spa)\b|espa|lat|cast/.test(lang)) score += 30;
      else if (/\b(en|eng)\b/.test(lang)) score += 5;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  };

  const pickHlsLevelForQuality = (
    levels: Array<{ index: number; width: number; height: number; bitrate: number; audioCodec?: string }>,
    targetQ: QualityTier
  ): number => {
    if (levels.length === 0) return -1;
    const aacCompatible = levels.filter(
      (l) => !l.audioCodec || !/(ac-3|ec-3|ac3)/i.test(l.audioCodec) || /mp4a/i.test(l.audioCodec)
    );
    const pool = aacCompatible.length > 0 ? aacCompatible : levels;
    const sorted = [...pool].sort((a, b) => a.height - b.height || a.bitrate - b.bitrate);
    if (targetQ === 'SD') {
      const sdCand = sorted.find((l) => l.height > 0 && l.height <= 480);
      return sdCand ? sdCand.index : sorted[0].index;
    }
    if (targetQ === 'HD') {
      const hdCand = sorted.reduce((best, cur) =>
        Math.abs((cur.height || 720) - 720) < Math.abs((best.height || 720) - 720) ? cur : best
      );
      return hdCand.index;
    }
    if (targetQ === 'FHD') {
      const fhdCand = sorted.reduce((best, cur) =>
        Math.abs((cur.height || 1080) - 1080) < Math.abs((best.height || 1080) - 1080) ? cur : best
      );
      return fhdCand.index;
    }
    return sorted[sorted.length - 1].index;
  };

  const applyQualityChange = (nextQ: QualityTier) => {
    setQuality(nextQ);
    if (engineRef.current) {
      engineRef.current.setQuality(nextQ);
      setVideoDims(engineRef.current.getResolution());
      return;
    }
    if (hlsRef.current && hlsRef.current.levels.length > 0) {
      const mapped = hlsRef.current.levels.map((lv, index) => ({
        index,
        width: lv.width || 0,
        height: lv.height || 0,
        bitrate: lv.bitrate || 0,
        audioCodec: (lv as { audioCodec?: string }).audioCodec,
      }));
      const targetIdx = pickHlsLevelForQuality(mapped, nextQ);
      if (targetIdx >= 0) {
        hlsRef.current.currentLevel = targetIdx;
        hlsRef.current.nextLevel = targetIdx;
        hlsRef.current.loadLevel = targetIdx;
        const lv = hlsRef.current.levels[targetIdx];
        if (lv?.width && lv?.height) {
          setVideoDims({ width: lv.width, height: lv.height });
        }
      }
    }
  };

  const handleManualRefreshSignal = () => {
    hlsMediaRecoveryCountRef.current = 0;
    hlsNetworkRetryCountRef.current = 0;
    lastProgressAtRef.current = Date.now();
    setStallStatus('Actualizando señal sin cortes...');
    setReconnectTick((t) => t + 1);
  };

  // Fetch authorized feed descriptor from server (supports season & episode for Series/Novelas)
  useEffect(() => {
    let cancelled = false;
    setLoadingFeed(true);
    setPlanLockedError(null);
    setFeed(null);
    setQuality(channel.quality);
    setHlsLevels([]);
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
    setVideoDims(null);
    setUseProxyPlugin(false);
    setVodFallbackIdx(0);
    setIsPlaying(true);
    hlsMediaRecoveryCountRef.current = 0;
    hlsNetworkRetryCountRef.current = 0;
    lastProgressAtRef.current = Date.now();

    const seasonToFetch = activeSeasonObj?.seasonNumber;
    const episodeToFetch = activeEpisodeObj?.episodeNumber;
    const episodeQuery =
      seasonToFetch && episodeToFetch
        ? { season: seasonToFetch, episode: episodeToFetch }
        : undefined;

    api
      .getChannelFeed(token, channel.id, episodeQuery)
      .then((res) => {
        if (!cancelled) {
          const isDirectHttpsMp4 =
            res.playbackMode === 'video' && res.streamUrl.startsWith('https://');
          const isHttpOrRawIp =
            res.streamUrl.startsWith('http://') &&
            (window.location.protocol === 'https:' ||
              /^http:\/\/\d+\.\d+\.\d+\.\d+/i.test(res.streamUrl));
          const isKnownCorsStrict = /^https?:\/\/([^/]*\.)?(jmp2\.uk|stream\.ads\.ottera\.tv)/i.test(
            res.streamUrl
          );
          const hasProRelay = Boolean(res.proServer?.enabled && res.proServer.proProxyUrl);
          const needsRelay =
            !isDirectHttpsMp4 &&
            typeof window !== 'undefined' &&
            (hasProRelay ||
              (/^http:\/\/\d+\.\d+\.\d+\.\d+/i.test(res.streamUrl) && Boolean(res.proxyStreamUrl)) ||
              ((isHttpOrRawIp || isKnownCorsStrict) && proxyPluginEnabled && Boolean(res.proxyStreamUrl)));
          setUseProxyPlugin(needsRelay);
          setFeed(res);
          setLoadingFeed(false);
          setStallStatus('');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadingFeed(false);
        setStallStatus('');
        if (err instanceof ApiError && err.code === 'PLAN_UPGRADE_REQUIRED') {
          setPlanLockedError({ message: err.message, requiredPlan: err.requiredPlan });
        } else {
          setPlanLockedError({
            message: err instanceof Error ? err.message : 'No se pudo cargar la transmisión.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    token,
    channel.id,
    channel.quality,
    proxyPluginEnabled,
    activeSeasonObj?.seasonNumber,
    activeEpisodeObj?.episodeNumber,
    reconnectTick,
  ]);

  // Attach active Media Plugin with anti-freeze buffer tuning, recovery & proxy failover
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !feed) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (engineRef.current) {
      engineRef.current.destroy();
      engineRef.current = null;
    }
    video.volume = 1;
    video.srcObject = null;
    video.removeAttribute('src');
    lastProgressAtRef.current = Date.now();

    const preferredRelayUrl =
      feed.proServer?.enabled && feed.proServer.proProxyUrl
        ? feed.proServer.proProxyUrl
        : feed.proxyStreamUrl;
    const fallbackEntry =
      vodFallbackIdx > 0
        ? VERIFIED_VOD_FALLBACK_STREAMS[(vodFallbackIdx - 1) % VERIFIED_VOD_FALLBACK_STREAMS.length]
        : null;
    const activeUrl = fallbackEntry
      ? fallbackEntry.url
      : useProxyPlugin && preferredRelayUrl
        ? preferredRelayUrl
        : feed.streamUrl;
    const activePlaybackMode = fallbackEntry ? fallbackEntry.mode : feed.playbackMode;

    const activateFallbackSynthesizer = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setHlsLevels([]);
      setHlsAudioTracks([]);
      setSelectedAudioTrack(-1);
      setStallStatus('');
      const engine = createBroadcastAVEngine(
        feed.channel,
        feed.broadcastMeta,
        eq,
        isMuted,
        quality
      );
      engineRef.current = engine;
      setVideoDims(engine.getResolution());
      video.srcObject = engine.stream;
      video.volume = 1;
      video.muted = isMuted;
      engine.setMuted(isMuted);
      void video.play().catch(() => {
        video.muted = true;
        engine.setMuted(true);
        setIsMuted(true);
        void video.play().catch(() => {});
      });
    };

    const handlePlaybackErrorFallback = () => {
      if (
        !fallbackEntry &&
        !useProxyPlugin &&
        preferredRelayUrl
      ) {
        setStallStatus('Cambiando a servidor Relay Anti-Cortes con audio AAC...');
        setUseProxyPlugin(true);
        return;
      }
      if (isVodOrSeries && vodFallbackIdx < VERIFIED_VOD_FALLBACK_STREAMS.length) {
        setStallStatus('Cambiando a señal de video VOD alternativa...');
        setVodFallbackIdx((prev) => prev + 1);
        return;
      }
      if (feed.streamUrl && feed.playbackMode !== 'broadcast_av') {
        setStallStatus('Señal de video temporalmente inestable · Pulsa "Refrescar Señal"');
        return;
      }
      activateFallbackSynthesizer();
    };

    if (activePlaybackMode === 'hls' && activeUrl && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startLevel: -1,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        backBufferLength: 15,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.2,
        nudgeMaxRetry: 10,
        manifestLoadingMaxRetry: 6,
        manifestLoadingRetryDelay: 800,
        levelLoadingMaxRetry: 6,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 600,
        abrEwmaDefaultEstimate: 2500000,
      });
      hlsRef.current = hls;
      hls.loadSource(activeUrl);
      hls.attachMedia(video);

      const syncAudioTracks = () => {
        const rawTracks = (hls.audioTracks || []) as Array<{
          id?: number;
          name?: string;
          lang?: string;
          audioCodec?: string;
        }>;
        if (rawTracks.length > 0) {
          const mappedTracks = rawTracks.map((tr, i) => ({
            id: typeof tr.id === 'number' ? tr.id : i,
            name: tr.name || tr.lang?.toUpperCase() || `Pista ${i + 1}`,
            lang: tr.lang,
            audioCodec: tr.audioCodec,
          }));
          setHlsAudioTracks(mappedTracks);
          const bestIdx = pickBestAacAudioTrack(rawTracks);
          if (bestIdx >= 0) {
            if (hls.audioTrack !== bestIdx) {
              hls.audioTrack = bestIdx;
            }
            setSelectedAudioTrack(bestIdx);
          }
        }
      };

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        syncAudioTracks();
      });

      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_evt, data) => {
        if (typeof data?.id === 'number') {
          setSelectedAudioTrack(data.id);
        }
      });

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        setStallStatus('');
        syncAudioTracks();
        const mapped = (data.levels || []).map((lv, index) => ({
          index,
          width: lv.width || 0,
          height: lv.height || 0,
          bitrate: lv.bitrate || 0,
          audioCodec: (lv as { audioCodec?: string }).audioCodec,
        }));
        const allIncompatibleAudio =
          mapped.length > 0 &&
          (hls.audioTracks || []).length === 0 &&
          mapped.every((lv) => {
            const ac = String(lv.audioCodec || '').toLowerCase();
            return !ac || /(ac-3|ec-3|ac3|eac3|mp4a\.a5|mp4a\.a6|mp2|mp3|opus)/i.test(ac);
          });
        if (allIncompatibleAudio && !useProxyPlugin && preferredRelayUrl) {
          setStallStatus('Activando audio AAC compatible en Relay Seguro...');
          setUseProxyPlugin(true);
          return;
        }
        setHlsLevels(mapped);
        if (mapped.length > 1) {
          const idx = pickHlsLevelForQuality(mapped, quality);
          if (idx >= 0) {
            hls.currentLevel = idx;
            hls.nextLevel = idx;
          }
        }
        video.volume = 1;
        video.muted = isMuted;
        void video.play().catch(() => {
          video.muted = true;
          setIsMuted(true);
          void video.play().catch(() => {});
        });
      });

      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        lastProgressAtRef.current = Date.now();
        setStallStatus('');
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        const lv = hls.levels[data.level];
        if (lv?.width && lv?.height) {
          setVideoDims({ width: lv.width, height: lv.height });
        }
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) {
          const detailStr = String(data.details || '');
          if (
            (detailStr === 'bufferAddCodecError' ||
              detailStr === 'bufferIncompatibleCodecsError') &&
            !useProxyPlugin &&
            preferredRelayUrl
          ) {
            setStallStatus('Convirtiendo pista de audio a AAC compatible...');
            setUseProxyPlugin(true);
            return;
          }
          if (
            detailStr === 'audioTrackLoadError' ||
            detailStr === 'audioTrackLoadTimeout' ||
            detailStr === 'audioTrackLoadTimeOut'
          ) {
            const tracks = hls.audioTracks || [];
            if (tracks.length > 1) {
              const nextIdx = (Math.max(0, hls.audioTrack) + 1) % tracks.length;
              hls.audioTrack = nextIdx;
              setSelectedAudioTrack(nextIdx);
            } else if (!useProxyPlugin && proxyPluginEnabled && preferredRelayUrl) {
              setStallStatus('Activando audio por servidor Relay...');
              setUseProxyPlugin(true);
            }
            return;
          }
          if (
            data.details === 'bufferStalledError' ||
            data.details === 'bufferSeekOverHole' ||
            data.details === 'fragLoadError'
          ) {
            setStallStatus('Estabilizando señal...');
            if (video.buffered.length > 0 && video.readyState < 3) {
              const end = video.buffered.end(video.buffered.length - 1);
              if (end - video.currentTime > 0.4) {
                try {
                  video.currentTime = Math.max(video.currentTime + 0.15, end - 1.2);
                } catch {
                  // ignore seek error on live edge
                }
              }
            }
            hls.startLoad();
          }
          return;
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          if (!useProxyPlugin && preferredRelayUrl && hlsMediaRecoveryCountRef.current >= 1) {
            setStallStatus('Convirtiendo pista de audio/video en Relay Seguro...');
            setUseProxyPlugin(true);
            return;
          }
          if (hlsMediaRecoveryCountRef.current < 2) {
            hlsMediaRecoveryCountRef.current += 1;
            setStallStatus('Recuperando flujo de video...');
            hls.recoverMediaError();
            return;
          }
        }

        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && hlsNetworkRetryCountRef.current < 2) {
          hlsNetworkRetryCountRef.current += 1;
          setStallStatus('Reintentando conexión...');
          hls.startLoad();
          return;
        }

        handlePlaybackErrorFallback();
      });
    } else if (
      activePlaybackMode === 'hls' &&
      activeUrl &&
      video.canPlayType('application/vnd.apple.mpegurl')
    ) {
      video.src = activeUrl;
      video.volume = 1;
      video.muted = isMuted;
      video.onerror = () => {
        handlePlaybackErrorFallback();
      };
      void video.play().catch(() => {
        video.muted = true;
        setIsMuted(true);
        void video.play().catch(() => {});
      });
    } else if (activePlaybackMode === 'video' && activeUrl) {
      video.src = activeUrl;
      video.volume = 1;
      video.muted = isMuted;
      video.onerror = () => {
        handlePlaybackErrorFallback();
      };
      void video.play().catch(() => {
        video.muted = true;
        setIsMuted(true);
        void video.play().catch(() => {});
      });
    } else if (isVodOrSeries && vodFallbackIdx < VERIFIED_VOD_FALLBACK_STREAMS.length) {
      setVodFallbackIdx((prev) => prev + 1);
    } else {
      activateFallbackSynthesizer();
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (engineRef.current) {
        engineRef.current.destroy();
        engineRef.current = null;
      }
    };
  }, [feed, useProxyPlugin, proxyPluginEnabled, vodFallbackIdx, isVodOrSeries]);

  // Anti-freeze progress watchdog: detects silent stalls and automatically restarts stream load
  useEffect(() => {
    if (!feed || loadingFeed || planLockedError) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || !isPlaying || engineRef.current) return;
      const isDirectHttpsMp4 =
        feed.playbackMode === 'video' && feed.streamUrl.startsWith('https://');
      const stallThresholdMs = isDirectHttpsMp4 ? 30000 : 14000;
      const elapsed = Date.now() - lastProgressAtRef.current;
      if (elapsed > stallThresholdMs) {
        lastProgressAtRef.current = Date.now();
        if (
          !isDirectHttpsMp4 &&
          !useProxyPlugin &&
          (proxyPluginEnabled || feed.proServer?.enabled) &&
          (feed.proxyStreamUrl || feed.proServer?.proProxyUrl)
        ) {
          setStallStatus('Cambiando a señal Relay Anti-Cortes...');
          setUseProxyPlugin(true);
        } else {
          setStallStatus('Reconectando señal...');
          setReconnectTick((t) => t + 1);
        }
      } else if (!isDirectHttpsMp4 && elapsed > 6500) {
        setStallStatus('Sincronizando señal en vivo...');
        if (hlsRef.current) {
          hlsRef.current.startLoad();
        }
        void video.play().catch(() => {});
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [feed, loadingFeed, planLockedError, isPlaying, useProxyPlugin, proxyPluginEnabled]);

  // Sync EQ changes to Broadcast Engine
  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.setEq(eq);
    }
  }, [eq]);

  // Sync Mute, Volume & Pause
  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.setMuted(isMuted);
      engineRef.current.setPaused(!isPlaying);
    }
    if (videoRef.current) {
      videoRef.current.volume = 1;
      videoRef.current.muted = isMuted;
    }
  }, [isMuted, isPlaying]);

  const handleUnmute = () => {
    setIsMuted(false);
    if (engineRef.current) {
      engineRef.current.setMuted(false);
    }
    if (videoRef.current) {
      videoRef.current.muted = false;
      videoRef.current.volume = 1;
      void videoRef.current.play().catch(() => {});
    }
  };

  const handleSelectAudioTrack = (trackIndex: number) => {
    setSelectedAudioTrack(trackIndex);
    if (hlsRef.current) {
      hlsRef.current.audioTrack = trackIndex;
    }
  };

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement && !minimized) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, minimized]);

  const currentIdx = playlist.findIndex((c) => c.id === channel.id);
  const prevChannel = currentIdx > 0 ? playlist[currentIdx - 1] : null;
  const nextChannel =
    currentIdx >= 0 && currentIdx < playlist.length - 1 ? playlist[currentIdx + 1] : null;

  const countryInfo = COUNTRIES.find((c) => c.code === channel.countryCode);

  const togglePlay = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    lastProgressAtRef.current = Date.now();
    if (videoRef.current) {
      if (next) {
        void videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  };

  const toggleFullscreen = async () => {
    if (!stageRef.current) return;
    if (!document.fullscreenElement) {
      await stageRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const applyPreset = (preset: EqSettings['preset']) => {
    setEq({ preset, ...EQ_PRESETS[preset] });
  };

  const handleSelectEpisode = (seasonNumber: number, episodeNumber: number) => {
    setSelectedSeasonNum(seasonNumber);
    setSelectedEpisodeNum(episodeNumber);
    setStallStatus('');
  };

  const handleVideoEnded = () => {
    if (!hasSeasons || !activeSeasonObj || !activeEpisodeObj) return;
    const epIdx = activeSeasonObj.episodes.findIndex(
      (ep) => ep.episodeNumber === activeEpisodeObj.episodeNumber
    );
    if (epIdx >= 0 && epIdx < activeSeasonObj.episodes.length - 1) {
      handleSelectEpisode(
        activeSeasonObj.seasonNumber,
        activeSeasonObj.episodes[epIdx + 1].episodeNumber
      );
      return;
    }
    const seasonIdx = seasons.findIndex((s) => s.seasonNumber === activeSeasonObj.seasonNumber);
    if (seasonIdx >= 0 && seasonIdx < seasons.length - 1) {
      const nextSeason = seasons[seasonIdx + 1];
      if (nextSeason.episodes.length > 0) {
        handleSelectEpisode(nextSeason.seasonNumber, nextSeason.episodes[0].episodeNumber);
      }
    }
  };

  const handleQuickSupportReport = async (issueType: string) => {
    try {
      const res = await api.submitSupportTicket(token, {
        channelId: channel.id,
        channelName: channel.name,
        issueType,
        description: `Reporte directo desde reproductor en vivo (${channel.name} · CH ${channel.channelNumber}).`,
      });
      setSupportStatusMsg(res.message);
      window.setTimeout(() => {
        setSupportStatusMsg('');
        setShowSupportReport(false);
      }, 3000);
    } catch {
      setSupportStatusMsg('No se pudo enviar el reporte.');
    }
  };

  // Minimized Floating Mini-Player (PiP Plugin)
  if (minimized) {
    return (
      <div className="fixed bottom-20 md:bottom-5 right-4 z-50 w-72 sm:w-80 bg-[#0E131B] border border-white/15 rounded-xl overflow-hidden shadow-2xl">
        <div className="relative aspect-video bg-black">
          <video
            ref={videoRef}
            onTimeUpdate={() => {
              lastProgressAtRef.current = Date.now();
              if (stallStatus) setStallStatus('');
            }}
            onPlaying={() => {
              lastProgressAtRef.current = Date.now();
              if (stallStatus) setStallStatus('');
            }}
            onEnded={handleVideoEnded}
            className="w-full h-full object-cover"
            playsInline
          />
          <div className="absolute top-2 right-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => onToggleMinimize(false)}
              className="p-1.5 rounded-lg bg-black/70 text-white hover:bg-black cursor-pointer"
              aria-label="Expandir reproductor"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-black/70 text-white hover:bg-rose-600 cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        <div className="px-3 py-2.5 flex items-center justify-between gap-2 bg-[#121721]">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">{channel.name}</p>
            <p className="text-[11px] text-slate-400 truncate">
              {activeSeasonObj && activeEpisodeObj
                ? `T${activeSeasonObj.seasonNumber} E${activeEpisodeObj.episodeNumber} · ${activeEpisodeObj.title}`
                : channel.currentProgram}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleManualRefreshSignal}
              className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Refrescar señal"
              title="Refrescar señal"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="p-1.5 rounded-lg bg-rose-600 text-white cursor-pointer"
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:text-white cursor-pointer"
              aria-label={isMuted ? 'Activar audio' : 'Silenciar'}
            >
              {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Reproductor ${channel.name}`}
    >
      <div
        ref={stageRef}
        className="w-full max-w-5xl bg-[#0E131B] border border-white/10 rounded-xl overflow-y-auto flex flex-col max-h-[94vh]"
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-white/[0.08] bg-[#121721] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <ChannelIcon channel={channel} size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-white truncate">
                <span className="font-mono-tabular text-slate-400">CH {channel.channelNumber}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{channel.name}</span>
                {activeSeasonObj && activeEpisodeObj ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-300 text-xs truncate">
                      T{activeSeasonObj.seasonNumber} E{activeEpisodeObj.episodeNumber}:{' '}
                      {activeEpisodeObj.title} ({activeEpisodeObj.duration || '45 min'})
                    </span>
                  </>
                ) : channel.mediaType === 'vod' && channel.durationMinutes ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300 text-xs shrink-0">
                      {channel.durationMinutes} min
                    </span>
                  </>
                ) : null}
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-400 truncate">
                <span>
                  {countryInfo ? `${countryInfo.flag} ${countryInfo.name}` : 'Internacional'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular text-sky-300">
                  {quality}
                  {videoDims
                    ? ` (${videoDims.width}×${videoDims.height})`
                    : ` (${QUALITY_DIMENSIONS[quality].width}×${QUALITY_DIMENSIONS[quality].height})`}
                </span>
                {feed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={feed.proServer?.enabled ? 'text-cyan-300 font-medium' : 'text-emerald-400'}>
                      {engineRef.current || feed.playbackMode === 'broadcast_av'
                        ? 'Motor A/V Servidor'
                        : feed.proServer?.enabled && useProxyPlugin
                          ? `Servidor Pro (${feed.proServer.nodeName})`
                          : useProxyPlugin
                            ? 'Señal Relay Anti-Cortes'
                            : 'Señal Directa Tiempo Real'}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!planLockedError && (
              <button
                type="button"
                onClick={handleManualRefreshSignal}
                className="min-h-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 text-xs transition-colors cursor-pointer"
                title="Actualizar / Refrescar señal si el video se congela"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFeed ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refrescar Señal</span>
              </button>
            )}
            {!planLockedError && (feed?.streamUrl || channel.streamUrl) && (
              <button
                type="button"
                disabled={downloadingVideo}
                onClick={() => {
                  const target = feed?.streamUrl || channel.streamUrl;
                  if (!target) return;
                  setDownloadingVideo(true);
                  const epTag =
                    activeSeasonObj && activeEpisodeObj
                      ? `-T${activeSeasonObj.seasonNumber}E${activeEpisodeObj.episodeNumber}`
                      : '';
                  void downloadVideoStream(target, `${channel.name}${epTag}`)
                    .then((r) => setStallStatus(r.message))
                    .catch(() => setStallStatus('No se pudo descargar el video directo.'))
                    .finally(() => setDownloadingVideo(false));
                }}
                className="min-h-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20 text-xs transition-colors cursor-pointer disabled:opacity-50"
                title="Descargar Video (.mp4 / clip HLS .ts)"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {downloadingVideo ? 'Descargando...' : 'Descargar Video'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSupportReport((v) => !v)}
              className={`min-h-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                showSupportReport
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 text-slate-300 hover:text-white hover:bg-white/5'
              }`}
              title="Reportar falla a Soporte de Canales"
            >
              <LifeBuoy className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Soporte</span>
            </button>
            {pipPluginEnabled && !planLockedError && (
              <button
                type="button"
                onClick={() => onToggleMinimize(true)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
                aria-label="Minimizar a Mini-Reproductor"
                title="Mini-Reproductor Flotante"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleFavorite(channel)}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                channel.isFavorite
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-400'
                  : 'border-white/10 text-slate-400 hover:text-white hover:bg-white/5'
              }`}
              aria-label={channel.isFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
            >
              <Star className={`w-4 h-4 ${channel.isFavorite ? 'fill-amber-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
              aria-label="Cerrar reproductor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showSupportReport && (
          <div className="px-5 py-3 bg-amber-950/40 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
            <span className="text-amber-200 font-medium">
              {supportStatusMsg || `Reportar falla en ${channel.name}:`}
            </span>
            {!supportStatusMsg && (
              <div className="flex flex-wrap items-center gap-1.5">
                {['Sin señal / Pantalla negra', 'Sin audio', 'Señal congelada'].map((issue) => (
                  <button
                    key={issue}
                    type="button"
                    onClick={() => void handleQuickSupportReport(issue)}
                    className="px-2.5 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-amber-100 cursor-pointer"
                  >
                    {issue}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Video viewport */}
        <div className="relative aspect-video bg-[#07090D] flex items-center justify-center overflow-hidden shrink-0">
          {loadingFeed && (
            <div className="flex items-center gap-2.5 text-sm text-slate-300">
              <Radio className="w-4 h-4 text-rose-500" />
              <span>Conectando al servidor de transmisión...</span>
            </div>
          )}

          {!loadingFeed && !planLockedError && isAudioTrackOnly && (
            <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center bg-gradient-to-br from-[#0e1524] via-[#07090D] to-[#1a0d19] p-6">
              <div className="flex flex-col sm:flex-row items-center gap-5 max-w-2xl bg-[#0A0D12]/80 border border-white/10 rounded-2xl p-5 shadow-2xl">
                <img
                  src={getVodPosterDataUri(channel)}
                  alt={channel.name}
                  className="w-28 h-28 sm:w-32 sm:h-32 rounded-xl object-cover border border-white/15 shrink-0"
                />
                <div className="text-center sm:text-left space-y-1.5 min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-fuchsia-300">
                    <Music className="w-3.5 h-3.5" />
                    <span>Video / Audio Musical · {countryInfo ? `${countryInfo.flag} ${countryInfo.name}` : 'Internacional'}</span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-semibold text-white truncate">{channel.name}</h3>
                  <p className="text-xs sm:text-sm text-slate-300 truncate">{channel.currentProgram}</p>
                  <p className="text-[11px] text-slate-400">
                    {isPlaying ? 'Reproduciendo pista de audio en alta fidelidad...' : 'Pausado'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {!loadingFeed && stallStatus && !planLockedError && (
            <div className="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-lg bg-black/80 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
              <span>{stallStatus}</span>
            </div>
          )}

          {!loadingFeed && planLockedError && (
            <div className="max-w-md mx-auto p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-semibold text-white">
                  Canal no incluido en tu plan actual
                </h3>
                <p className="text-sm text-slate-400">{planLockedError.message}</p>
                {planLockedError.requiredPlan && (
                  <p className="text-xs text-amber-300">
                    {PLAN_DEFINITIONS[planLockedError.requiredPlan].description}
                  </p>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Solicita al administrador la actualización de tu plan contratado desde el Panel de
                Administrador.
              </p>
            </div>
          )}

          <video
            ref={videoRef}
            onTimeUpdate={() => {
              lastProgressAtRef.current = Date.now();
              if (stallStatus) setStallStatus('');
            }}
            onPlaying={() => {
              lastProgressAtRef.current = Date.now();
              setStallStatus('');
            }}
            onWaiting={() => {
              if (isPlaying && !engineRef.current && !loadingFeed) {
                setStallStatus('Estabilizando señal...');
              }
            }}
            onStalled={() => {
              if (isPlaying && !engineRef.current) {
                setStallStatus('Reconectando búfer en vivo...');
                if (hlsRef.current) hlsRef.current.startLoad();
              }
            }}
            onEnded={handleVideoEnded}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              if (el.videoWidth && el.videoHeight) {
                setVideoDims({ width: el.videoWidth, height: el.videoHeight });
              }
            }}
            onResize={(e) => {
              const el = e.currentTarget;
              if (el.videoWidth && el.videoHeight) {
                setVideoDims({ width: el.videoWidth, height: el.videoHeight });
              }
            }}
            className={`w-full h-full object-contain bg-black transition-all duration-300 ${
              loadingFeed || planLockedError ? 'hidden' : 'block'
            } ${
              !engineRef.current && hlsLevels.length <= 1
                ? quality === 'SD'
                  ? 'blur-[1.2px] contrast-90 saturate-90'
                  : quality === 'HD'
                    ? 'blur-[0.35px] contrast-95'
                    : quality === '4K' || quality === '8K' || quality === '10K'
                      ? 'contrast-[1.04] saturate-[1.05]'
                      : ''
                : ''
            }`}
            playsInline
            controls={feed?.playbackMode === 'video' && !engineRef.current}
          />

          {isMuted && !loadingFeed && !planLockedError && (
            <button
              type="button"
              onClick={handleUnmute}
              className="absolute top-4 right-4 z-20 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-2 shadow-lg transition-colors cursor-pointer"
            >
              <VolumeX className="w-4 h-4 shrink-0" />
              Audio silenciado · Toca aquí para activar sonido
            </button>
          )}
        </div>

        {/* Audio Equalizer Plugin Drawer */}
        {showEqPlugin && eqPluginEnabled && !planLockedError && (
          <div className="px-5 py-4 bg-[#0B0F17] border-t border-white/[0.08] space-y-3 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-white">
                Plugin Ecualizador de Audio y Ganancia
              </span>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ['normal', 'Normal'],
                    ['cinema', 'Cine MX'],
                    ['sports', 'Estadio Fútbol'],
                    ['news', 'Noticias'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => applyPreset(key)}
                    className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                      eq.preset === key
                        ? 'bg-rose-600 text-white'
                        : 'bg-white/5 text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs text-slate-300">
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>Graves</span>
                  <span className="font-mono-tabular">{eq.bass} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  value={eq.bass}
                  onChange={(e) => setEq((p) => ({ ...p, bass: Number(e.target.value) }))}
                  className="w-full accent-rose-600"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>Medios</span>
                  <span className="font-mono-tabular">{eq.mid} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  value={eq.mid}
                  onChange={(e) => setEq((p) => ({ ...p, mid: Number(e.target.value) }))}
                  className="w-full accent-rose-600"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>Agudos</span>
                  <span className="font-mono-tabular">{eq.treble} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  value={eq.treble}
                  onChange={(e) => setEq((p) => ({ ...p, treble: Number(e.target.value) }))}
                  className="w-full accent-rose-600"
                />
              </label>
              <label className="space-y-1">
                <div className="flex justify-between">
                  <span>Amplificador</span>
                  <span className="font-mono-tabular">{Math.round(eq.gain * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={180}
                  value={Math.round(eq.gain * 100)}
                  onChange={(e) =>
                    setEq((p) => ({ ...p, gain: Number(e.target.value) / 100 }))
                  }
                  className="w-full accent-rose-600"
                />
              </label>
            </div>
          </div>
        )}

        {/* Controls Bar */}
        <div className="px-5 py-3.5 bg-[#121721] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(planLockedError)}
              onClick={togglePlay}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {isPlaying ? 'Pausar' : 'Reproducir'}
            </button>

            <button
              type="button"
              disabled={Boolean(planLockedError)}
              onClick={() => (isMuted ? handleUnmute() : setIsMuted(true))}
              className={`min-h-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg border text-xs font-medium disabled:opacity-40 transition-colors cursor-pointer ${
                isMuted
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                  : 'border-white/10 text-slate-300 hover:text-white hover:bg-white/5'
              }`}
              aria-label={isMuted ? 'Activar sonido' : 'Silenciar'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              {isMuted && <span className="hidden sm:inline">Activar audio</span>}
            </button>

            {hlsAudioTracks.length > 1 && !planLockedError && (
              <select
                value={selectedAudioTrack >= 0 ? selectedAudioTrack : 0}
                onChange={(e) => handleSelectAudioTrack(Number(e.target.value))}
                aria-label="Seleccionar pista de audio"
                className="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-slate-200 cursor-pointer"
              >
                {hlsAudioTracks.map((tr, i) => (
                  <option key={`${tr.id}-${i}`} value={i}>
                    Audio: {tr.name}
                    {tr.lang ? ` (${tr.lang.toUpperCase()})` : ''}
                  </option>
                ))}
              </select>
            )}

            {eqPluginEnabled && !planLockedError && (
              <button
                type="button"
                onClick={() => setShowEqPlugin((v) => !v)}
                className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  showEqPlugin
                    ? 'border-rose-500/40 bg-rose-600/20 text-rose-200'
                    : 'border-white/10 text-slate-300 hover:text-white'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                Ecualizador
              </button>
            )}

            {feed?.streamUrl && (proxyPluginEnabled || feed.proServer?.enabled) && (
              <button
                type="button"
                onClick={() => setUseProxyPlugin((p) => !p)}
                className={`hidden sm:inline-flex min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  useProxyPlugin
                    ? feed.proServer?.enabled
                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {feed.proServer?.enabled
                  ? useProxyPlugin
                    ? `Servidor Pro (${feed.proServer.nodeName}): ON`
                    : 'Servidor Pro: Directo'
                  : useProxyPlugin
                    ? 'Relay Anti-Cortes: ON'
                    : 'Relay Anti-Cortes: OFF'}
              </button>
            )}

            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0A0D12] border border-white/[0.08] rounded-lg ml-1">
              {(['10K', '8K', '4K', 'FHD', 'HD', 'SD'] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => applyQualityChange(q)}
                  title={`Cambiar resolución a ${q} (${QUALITY_DIMENSIONS[q].width}×${QUALITY_DIMENSIONS[q].height})`}
                  className={`px-2 py-1 text-xs font-mono-tabular rounded transition-colors cursor-pointer ${
                    quality === q
                      ? 'bg-rose-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!prevChannel}
              onClick={() => prevChannel && onSelectChannel(prevChannel)}
              className="min-h-[40px] px-3 py-2 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 disabled:opacity-35 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <ChevronLeft className="w-4 h-4" />
              Anterior
            </button>
            <button
              type="button"
              disabled={!nextChannel}
              onClick={() => nextChannel && onSelectChannel(nextChannel)}
              className="min-h-[40px] px-3 py-2 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 disabled:opacity-35 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              Siguiente
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
              aria-label="Pantalla completa"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* VOD Cover Poster & Synopsis Banner for Movies, Series & Novelas */}
        {(channel.mediaType === 'vod' || hasSeasons) && !planLockedError && (
          <div className="px-5 py-3.5 bg-[#0E1420] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-4 shrink-0">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <img
                src={getVodPosterDataUri(channel)}
                alt={channel.name}
                className="w-16 h-24 rounded-lg object-cover border border-white/15 shrink-0 bg-[#0A0D12]"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  <span className="font-semibold text-white">{channel.name}</span>
                  {channel.genre && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-300">{channel.genre}</span>
                    </>
                  )}
                  {!hasSeasons && (channel.durationLabel || channel.durationMinutes) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-amber-300">
                        {channel.durationLabel || `${channel.durationMinutes} min`}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-sky-300">{channel.quality}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {activeEpisodeObj?.synopsis
                    ? `${activeEpisodeObj.title}: ${activeEpisodeObj.synopsis}`
                    : `${channel.currentProgram} — ${channel.nextProgram}`}
                </p>
                <p className="text-[11px] text-slate-400">
                  {channel.scheduleTime}
                  {channel.language ? ` · ${channel.language}` : ''}
                </p>
              </div>
            </div>
            {onOpenDetail && (
              <button
                type="button"
                onClick={() => onOpenDetail(channel)}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-white/15 bg-white/[0.04] hover:bg-white/10 text-xs font-medium text-white shrink-0 transition-colors cursor-pointer"
              >
                {hasSeasons ? 'Ver Ficha y Temporadas' : 'Ver Ficha Completa'}
              </button>
            )}
          </div>
        )}

        {/* Seasons & Episodes Selector for Series & Novelas */}
        {hasSeasons && activeSeasonObj && !planLockedError && (
          <div className="px-5 py-4 bg-[#0B0F17] border-t border-white/[0.08] space-y-3 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="w-4 h-4 text-rose-400 shrink-0" />
                <h3 className="text-sm font-semibold text-white">
                  {channel.name} · Temporadas y Capítulos ({seasons.length}{' '}
                  {seasons.length === 1 ? 'Temporada' : 'Temporadas'} ·{' '}
                  {seasons.reduce((acc, s) => acc + s.episodes.length, 0)} caps)
                </h3>
              </div>
              {activeEpisodeObj && (
                <span className="text-xs text-slate-400">
                  Reproduciendo: <strong className="text-white">{activeSeasonObj.title}</strong> ·{' '}
                  {activeEpisodeObj.title}{' '}
                  <span className="text-amber-300 font-mono-tabular">
                    ({activeEpisodeObj.duration || `${activeEpisodeObj.durationMinutes || 45} min`})
                  </span>
                </span>
              )}
            </div>

            {/* Season Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              {seasons.map((season) => {
                const active = season.seasonNumber === activeSeasonObj.seasonNumber;
                return (
                  <button
                    key={season.seasonNumber}
                    type="button"
                    onClick={() =>
                      handleSelectEpisode(
                        season.seasonNumber,
                        season.episodes[0]?.episodeNumber ?? 1
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-rose-600 border-rose-500 text-white'
                        : 'bg-[#121721] border-white/10 text-slate-300 hover:text-white hover:border-white/25'
                    }`}
                  >
                    {season.title}
                    {season.year ? ` (${season.year})` : ''} · {season.episodes.length} eps
                  </button>
                );
              })}
            </div>

            {/* Episode List for Active Season */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
              {activeSeasonObj.episodes.map((ep) => {
                const isCurrent = activeEpisodeObj?.episodeNumber === ep.episodeNumber;
                return (
                  <button
                    key={`${activeSeasonObj.seasonNumber}-${ep.episodeNumber}`}
                    type="button"
                    onClick={() => handleSelectEpisode(activeSeasonObj.seasonNumber, ep.episodeNumber)}
                    className={`p-2.5 rounded-lg border text-left flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-rose-600/20 border-rose-500/50 text-white'
                        : 'bg-[#121721] border-white/[0.06] text-slate-300 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">
                        <span className="font-mono-tabular text-rose-400 mr-1.5">
                          E{ep.episodeNumber}
                        </span>
                        {ep.title}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {ep.duration || '45 min'}
                        {ep.synopsis ? ` · ${ep.synopsis}` : ''}
                      </p>
                    </div>
                    <Play
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isCurrent ? 'text-rose-400 fill-rose-400' : 'text-slate-400'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};


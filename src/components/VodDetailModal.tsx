import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Clock,
  Download,
  Film,
  Layers,
  Play,
  Search,
  Star,
  X,
} from 'lucide-react';
import { downloadVideoStream } from '../lib/playlistValidator.ts';
import { getVodPosterDataUri } from '../lib/vodPoster.ts';
import { COUNTRIES, type ChannelItem } from '../types.ts';
import { PLATFORM_DISPLAY_LABELS, detectChannelPlatform } from './ChannelIcon.tsx';

interface VodDetailModalProps {
  channel: ChannelItem;
  relatedItems?: ChannelItem[];
  onPlayEpisode: (channel: ChannelItem, seasonNumber?: number, episodeNumber?: number) => void;
  onSelectRelated: (channel: ChannelItem) => void;
  onToggleFavorite: (channel: ChannelItem) => void;
  onClose: () => void;
}

const EPISODE_PAGE_SIZE = 48;

export const VodDetailModal: React.FC<VodDetailModalProps> = ({
  channel,
  relatedItems = [],
  onPlayEpisode,
  onSelectRelated,
  onToggleFavorite,
  onClose,
}) => {
  const seasons = useMemo(() => channel.seasons || [], [channel.seasons]);
  const hasSeasons = seasons.length > 0;
  const totalEpisodes = useMemo(
    () => seasons.reduce((acc, s) => acc + s.episodes.length, 0),
    [seasons]
  );

  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(
    () => seasons[0]?.seasonNumber ?? 1
  );
  const [episodeFilter, setEpisodeFilter] = useState('');
  const [episodeRangeStart, setEpisodeRangeStart] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState('');

  useEffect(() => {
    setSelectedSeasonNum(channel.seasons?.[0]?.seasonNumber ?? 1);
    setEpisodeFilter('');
    setEpisodeRangeStart(0);
    setDownloadStatus('');
  }, [channel.id, channel.seasons]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const activeSeason = useMemo(() => {
    if (!hasSeasons) return null;
    return seasons.find((s) => s.seasonNumber === selectedSeasonNum) || seasons[0] || null;
  }, [hasSeasons, seasons, selectedSeasonNum]);

  const filteredEpisodes = useMemo(() => {
    if (!activeSeason) return [];
    const q = episodeFilter.trim().toLowerCase();
    if (!q) return activeSeason.episodes;
    return activeSeason.episodes.filter((ep) => {
      const epTag = `e${ep.episodeNumber} cap ${ep.episodeNumber} episodio ${ep.episodeNumber}`;
      return (
        ep.title.toLowerCase().includes(q) ||
        (ep.synopsis || '').toLowerCase().includes(q) ||
        epTag.includes(q)
      );
    });
  }, [activeSeason, episodeFilter]);

  const episodeRanges = useMemo(() => {
    if (filteredEpisodes.length <= EPISODE_PAGE_SIZE) return [];
    const ranges: Array<{ start: number; end: number; label: string }> = [];
    for (let i = 0; i < filteredEpisodes.length; i += EPISODE_PAGE_SIZE) {
      const slice = filteredEpisodes.slice(i, i + EPISODE_PAGE_SIZE);
      const firstNum = slice[0]?.episodeNumber ?? i + 1;
      const lastNum = slice[slice.length - 1]?.episodeNumber ?? i + slice.length;
      ranges.push({
        start: i,
        end: i + EPISODE_PAGE_SIZE,
        label: `Caps ${firstNum}–${lastNum}`,
      });
    }
    return ranges;
  }, [filteredEpisodes]);

  const visibleEpisodes = useMemo(() => {
    if (filteredEpisodes.length <= EPISODE_PAGE_SIZE) return filteredEpisodes;
    return filteredEpisodes.slice(episodeRangeStart, episodeRangeStart + EPISODE_PAGE_SIZE);
  }, [filteredEpisodes, episodeRangeStart]);

  const countryInfo = useMemo(
    () => COUNTRIES.find((c) => c.code === channel.countryCode),
    [channel.countryCode]
  );

  const platformKey = detectChannelPlatform(channel);
  const platformLabel = platformKey ? PLATFORM_DISPLAY_LABELS[platformKey] : null;
  const posterSrc = getVodPosterDataUri(channel);

  const isNovela =
    (channel.scheduleTime || '').toUpperCase().startsWith('NOVELA ') ||
    (channel.genre || '').toLowerCase().includes('novela');
  const isSerie =
    !isNovela &&
    (hasSeasons ||
      channel.id.startsWith('ser-') ||
      (channel.scheduleTime || '').toUpperCase().startsWith('SERIE '));

  const contentKindLabel = isNovela
    ? 'Novela Completa'
    : isSerie
      ? 'Serie Completa'
      : channel.genre === 'Películas Adultos +18'
        ? 'Película +18'
        : channel.genre === 'Videos Musicales'
          ? 'Video Musical'
          : channel.genre === 'Cuentos Infantiles'
            ? 'Cuento Infantil'
            : channel.genre === 'Películas Infantiles'
              ? 'Película Infantil'
              : 'Película Completa';

  const firstEpisode = activeSeason?.episodes?.[0];
  const primaryStreamUrl = firstEpisode?.streamUrl || channel.streamUrl;

  const handleDownloadMovie = () => {
    if (!primaryStreamUrl || downloading) return;
    setDownloading(true);
    setDownloadStatus('Preparando descarga directa...');
    void downloadVideoStream(primaryStreamUrl, channel.name)
      .then((res) => setDownloadStatus(res.message))
      .catch(() => setDownloadStatus('No se pudo iniciar la descarga directa.'))
      .finally(() => setDownloading(false));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Ficha de ${channel.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-5xl bg-[#0D1119] border border-white/10 rounded-xl overflow-hidden flex flex-col max-h-[92vh] shadow-2xl">
        {/* Hero Showcase */}
        <div className="relative overflow-hidden border-b border-white/[0.08] shrink-0">
          <img
            src={posterSrc}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover opacity-20 blur-2xl scale-110 pointer-events-none"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0D1119] via-[#0D1119]/88 to-[#0D1119]/70 pointer-events-none" />

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ficha"
            className="absolute top-4 right-4 z-20 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#0A0D12]/80 border border-white/15 text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="relative z-10 p-5 sm:p-8 flex flex-col sm:flex-row gap-6 sm:items-end">
            <div className="w-32 sm:w-44 aspect-[2/3] rounded-lg overflow-hidden border border-white/15 bg-[#0A0D12] shadow-xl shrink-0 mx-auto sm:mx-0">
              <img
                src={posterSrc}
                alt={channel.name}
                className="w-full h-full object-cover"
              />
            </div>

            <div className="flex-1 min-w-0 space-y-3.5 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-slate-300">
                <span className="font-semibold text-rose-400">{contentKindLabel}</span>
                {platformLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-200">{platformLabel}</span>
                  </>
                )}
                {channel.genre && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{channel.genre}</span>
                  </>
                )}
                {countryInfo && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {countryInfo.flag} {countryInfo.name}
                    </span>
                  </>
                )}
              </div>

              <h2
                className="text-2xl sm:text-3xl font-bold text-white tracking-tight leading-tight"
                style={{ textWrap: 'balance' }}
              >
                {channel.name}
              </h2>

              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 text-xs text-slate-300 font-mono-tabular">
                <span>CH {channel.channelNumber}</span>
                <span aria-hidden="true">·</span>
                <span className="text-sky-300 font-semibold">{channel.quality}</span>
                {hasSeasons ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-300">
                      {seasons.length} {seasons.length === 1 ? 'Temporada' : 'Temporadas'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300">{totalEpisodes} Capítulos</span>
                  </>
                ) : (
                  (channel.durationLabel || channel.durationMinutes) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-300 inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        {channel.durationLabel || `${channel.durationMinutes} min`}
                      </span>
                    </>
                  )
                )}
                {channel.language && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{channel.language}</span>
                  </>
                )}
              </div>

              <p className="text-sm text-slate-300 leading-relaxed max-w-3xl">
                {channel.currentProgram}
                {channel.nextProgram ? ` — ${channel.nextProgram}` : ''}
              </p>

              <div className="pt-1 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onPlayEpisode(
                      channel,
                      hasSeasons ? activeSeason?.seasonNumber : undefined,
                      hasSeasons ? firstEpisode?.episodeNumber : undefined
                    )
                  }
                  className="min-h-[42px] px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {hasSeasons && activeSeason && firstEpisode
                      ? `Reproducir T${activeSeason.seasonNumber} · E${firstEpisode.episodeNumber}`
                      : 'Reproducir Película Completa'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleFavorite(channel)}
                  className={`min-h-[42px] px-4 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    channel.isFavorite
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-white/15 bg-white/[0.04] text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Star className={`w-4 h-4 ${channel.isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                  <span>{channel.isFavorite ? 'En Favoritos' : 'Guardar Favorito'}</span>
                </button>

                {!hasSeasons && primaryStreamUrl && (
                  <button
                    type="button"
                    disabled={downloading}
                    onClick={handleDownloadMovie}
                    className="min-h-[42px] px-4 py-2 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Download className="w-4 h-4" />
                    <span>{downloading ? 'Descargando...' : 'Descargar MP4'}</span>
                  </button>
                )}
              </div>

              {downloadStatus && (
                <p className="text-xs text-sky-300">{downloadStatus}</p>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-7 space-y-6 scrollbar-thin">
          {hasSeasons && activeSeason ? (
            <div className="space-y-4">
              {/* Season Header & Tabs */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-rose-400 shrink-0" />
                  <h3 className="text-base font-semibold text-white">
                    Temporadas y Episodios ({seasons.length}{' '}
                    {seasons.length === 1 ? 'Temporada' : 'Temporadas'} · {totalEpisodes} capítulos)
                  </h3>
                </div>

                {activeSeason.episodes.length > 10 && (
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={episodeFilter}
                      onChange={(e) => {
                        setEpisodeFilter(e.target.value);
                        setEpisodeRangeStart(0);
                      }}
                      placeholder="Buscar capítulo (ej. 12)..."
                      className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg bg-[#141A26] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                    />
                  </div>
                )}
              </div>

              {/* Season Selector */}
              <div className="flex flex-wrap items-center gap-2">
                {seasons.map((season) => {
                  const isActive = season.seasonNumber === activeSeason.seasonNumber;
                  return (
                    <button
                      key={season.seasonNumber}
                      type="button"
                      onClick={() => {
                        setSelectedSeasonNum(season.seasonNumber);
                        setEpisodeFilter('');
                        setEpisodeRangeStart(0);
                      }}
                      className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-rose-600 border-rose-500 text-white'
                          : 'bg-[#141A26] border-white/10 text-slate-300 hover:text-white hover:border-white/25'
                      }`}
                    >
                      {season.title}
                      {season.year ? ` (${season.year})` : ''} · {season.episodes.length} eps
                    </button>
                  );
                })}
              </div>

              {/* Pagination Ranges for Long Novelas */}
              {episodeRanges.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {episodeRanges.map((rg) => (
                    <button
                      key={rg.start}
                      type="button"
                      onClick={() => setEpisodeRangeStart(rg.start)}
                      className={`px-3 py-1.5 rounded-md border text-xs font-mono-tabular transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        episodeRangeStart === rg.start
                          ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 font-semibold'
                          : 'bg-[#121721] border-white/[0.08] text-slate-400 hover:text-white'
                      }`}
                    >
                      {rg.label}
                    </button>
                  ))}
                </div>
              )}

              {/* Ordered Episode Grid */}
              {visibleEpisodes.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400 border border-dashed border-white/10 rounded-lg">
                  No hay episodios que coincidan con &ldquo;{episodeFilter}&rdquo;.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-xl bg-[#121721] overflow-hidden">
                  {visibleEpisodes.map((ep) => (
                    <button
                      key={`${activeSeason.seasonNumber}-${ep.episodeNumber}`}
                      type="button"
                      onClick={() =>
                        onPlayEpisode(channel, activeSeason.seasonNumber, ep.episodeNumber)
                      }
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.04] transition-colors cursor-pointer group"
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        <span className="w-9 h-9 rounded-lg bg-[#0A0D12] border border-white/10 flex items-center justify-center text-xs font-mono-tabular font-semibold text-rose-400 shrink-0 group-hover:border-rose-500/50">
                          {String(ep.episodeNumber).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-sm font-medium text-white group-hover:text-rose-300 transition-colors truncate">
                              {ep.title}
                            </p>
                            <span className="text-xs font-mono-tabular text-amber-300 shrink-0">
                              {ep.duration || `${ep.durationMinutes || 42} min`}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 line-clamp-2">
                            {ep.synopsis ||
                              `${channel.name} · Temporada ${activeSeason.seasonNumber} · Episodio ${ep.episodeNumber}`}
                          </p>
                        </div>
                      </div>
                      <span className="w-9 h-9 rounded-lg bg-white/[0.06] group-hover:bg-rose-600 text-slate-200 group-hover:text-white flex items-center justify-center shrink-0 transition-colors">
                        <Play className="w-4 h-4 fill-current" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Movie Technical Info Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border border-white/[0.08] rounded-xl bg-[#121721] p-4">
                <div>
                  <p className="text-[11px] text-slate-400">Duración Real</p>
                  <p className="text-sm font-semibold font-mono-tabular text-amber-300 mt-0.5">
                    {channel.durationLabel || `${channel.durationMinutes || 90} min`}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400">Género</p>
                  <p className="text-sm font-semibold text-white mt-0.5 truncate">
                    {channel.genre || 'Cine'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400">Origen</p>
                  <p className="text-sm font-semibold text-white mt-0.5 truncate">
                    {countryInfo ? `${countryInfo.flag} ${countryInfo.name}` : 'Internacional'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400">Disponibilidad</p>
                  {channel.genre === 'Películas Adultos +18' || channel.packageTier === 'adult_extra' ? (
                    <p className="text-sm font-semibold text-amber-300 mt-0.5">
                      Suscripción Extra +18 (Aparte)
                    </p>
                  ) : (
                    <p className="text-sm font-semibold text-emerald-400 mt-0.5">
                      Gratis con tu plan
                    </p>
                  )}
                </div>
              </div>

              {/* Related Movies in Same Genre */}
              {relatedItems.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 border-b border-white/[0.08] pb-2">
                    <Film className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-sm font-semibold text-white">
                      Más títulos en {channel.genre || 'este catálogo'}
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {relatedItems.slice(0, 3).map((rel) => (
                      <button
                        key={rel.id}
                        type="button"
                        onClick={() => onSelectRelated(rel)}
                        className="p-3 rounded-xl bg-[#121721] border border-white/[0.08] hover:border-white/25 flex items-center gap-3 text-left transition-colors cursor-pointer group"
                      >
                        <img
                          src={getVodPosterDataUri(rel)}
                          alt={rel.name}
                          className="w-12 h-16 rounded-md object-cover border border-white/10 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-semibold text-white group-hover:text-rose-300 line-clamp-2 leading-snug">
                            {rel.name}
                          </p>
                          <p className="text-[11px] text-slate-400 font-mono-tabular truncate">
                            {rel.durationLabel || `${rel.durationMinutes || 90} min`}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-white shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

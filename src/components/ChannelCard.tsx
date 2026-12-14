import React from 'react';
import { Lock, Play, Star } from 'lucide-react';
import { COUNTRIES, PLAN_DEFINITIONS, type ChannelItem } from '../types.ts';
import { getVodPosterDataUri } from '../lib/vodPoster.ts';
import {
  ChannelIcon,
  PLATFORM_DISPLAY_LABELS,
  detectChannelPlatform,
} from './ChannelIcon.tsx';

interface ChannelCardProps {
  channel: ChannelItem;
  onPlay: (channel: ChannelItem) => void;
  onToggleFavorite: (channel: ChannelItem) => void;
}

const ChannelCardBase: React.FC<ChannelCardProps> = ({
  channel,
  onPlay,
  onToggleFavorite,
}) => {
  const upperSchedule = (channel.scheduleTime || '').toUpperCase();
  const seasonCount = channel.seasons?.length || 0;
  const totalEpCount = channel.seasons?.reduce((acc, sn) => acc + sn.episodes.length, 0) || 0;
  const platformKey = detectChannelPlatform(channel);
  const platformLabel = platformKey ? PLATFORM_DISPLAY_LABELS[platformKey] : null;
  const isNovela =
    upperSchedule.startsWith('NOVELA ') || (channel.genre || '').toLowerCase().includes('novela');
  const isSerie =
    !isNovela &&
    (upperSchedule.startsWith('SERIE ') || channel.id.startsWith('ser-') || seasonCount > 0);
  const isMovieVod = !isNovela && !isSerie && channel.mediaType === 'vod';
  const showVodPoster = isNovela || isSerie || isMovieVod;
  const posterSrc = showVodPoster ? getVodPosterDataUri(channel) : null;

  const vodKindText = isNovela
    ? seasonCount > 0
      ? `Novela · ${seasonCount} ${seasonCount === 1 ? 'Temp.' : 'Temps.'} · ${totalEpCount} caps`
      : 'Novela Completa'
    : isSerie
      ? seasonCount > 0
        ? `Serie · ${seasonCount} ${seasonCount === 1 ? 'Temp.' : 'Temps.'} · ${totalEpCount} caps`
        : 'Serie Completa'
      : channel.genre === 'Películas Adultos +18'
        ? 'Película +18 Gratis'
        : isMovieVod
          ? 'Película Completa'
          : detectChannelPlatform(channel) === 'cinecanal'
            ? 'Cinecanal · 24/7'
            : channel.packageTier === 'super_premium_extra'
              ? 'Servidor Pro'
              : channel.genre === 'HBO & Cine Premium'
                ? 'HBO Premium'
                : channel.genre === 'Cine & Series de Paga'
                  ? 'Cine de Paga'
                  : channel.genre === 'Películas / Cable Cine'
                    ? 'Canal de Cine'
                    : channel.category === 'football'
                      ? 'Fútbol en Vivo'
                      : null;

  const countryMeta = COUNTRIES.find((c) => c.code === channel.countryCode);

  const categoryText =
    channel.genre ||
    (channel.category === 'open'
      ? 'Señal Abierta'
      : channel.category === 'premium'
        ? 'Premium'
        : channel.category === 'football'
          ? 'Fútbol'
          : channel.category === 'mexican_movies'
            ? 'Cine MX'
            : '+18');

  const requiredPlanName = channel.requiredPlan
    ? PLAN_DEFINITIONS[channel.requiredPlan].shortName
    : 'Standar';

  return (
    <article
      className={`group bg-[#121721] border rounded-xl p-4 flex flex-col justify-between gap-4 transition-colors ${
        channel.lockedByPlan
          ? 'border-white/[0.05] opacity-80 hover:border-amber-500/30'
          : channel.packageTier === 'super_premium_extra'
            ? 'border-cyan-500/25 hover:border-cyan-400/50'
            : 'border-white/[0.08] hover:border-white/20'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => onPlay(channel)}
          className="flex items-start gap-3.5 text-left min-w-0 flex-1 cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
        >
          {posterSrc ? (
            <img
              src={posterSrc}
              alt={channel.name}
              loading="lazy"
              className="w-20 h-28 rounded-lg object-cover shrink-0 border border-white/15 bg-[#0A0D12] shadow-md group-hover:scale-[1.03] transition-transform"
            />
          ) : (
            <ChannelIcon channel={channel} size="md" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            {vodKindText && (
              <p
                className={`text-[11px] font-medium truncate ${
                  isNovela
                    ? 'text-pink-300'
                    : isSerie
                      ? 'text-purple-300'
                      : isMovieVod
                        ? 'text-amber-300'
                        : detectChannelPlatform(channel) === 'cinecanal'
                          ? 'text-yellow-300 font-semibold'
                          : channel.packageTier === 'super_premium_extra'
                            ? 'text-cyan-300'
                            : 'text-emerald-300'
                }`}
              >
                {vodKindText}
                {platformLabel ? ` · ${platformLabel}` : ''}
              </p>
            )}
            <h3 className="text-[15px] font-semibold text-white group-hover:text-rose-400 transition-colors line-clamp-2 leading-snug">
              {channel.name}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 font-mono-tabular">
              <span>CH {channel.channelNumber}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-[140px]">{categoryText}</span>
              <span aria-hidden="true">·</span>
              <span>
                {channel.mediaType === 'vod'
                  ? seasonCount > 0
                    ? channel.durationLabel || `${seasonCount}T · ${totalEpCount} eps`
                    : channel.durationLabel || `${channel.durationMinutes || 90} min`
                  : channel.quality === 'SD'
                    ? 'Baja Res. SD'
                    : channel.quality}
              </span>
            </div>
            {showVodPoster && channel.nextProgram && (
              <p className="text-[11px] text-slate-300/90 line-clamp-2 leading-snug">
                {channel.nextProgram}
              </p>
            )}
            {(channel.language || (channel.proServerNode && channel.proServerNode !== 'CORE-RELAY')) && (
              <p className="text-[11px] text-emerald-400/90 truncate">
                {countryMeta?.flag ? `${countryMeta.flag} ` : ''}
                {channel.countryName || countryMeta?.name ? `${channel.countryName || countryMeta?.name} · ` : ''}
                {channel.language || 'Español'}
                {channel.proServerNode && channel.proServerNode !== 'CORE-RELAY'
                  ? ` · ${channel.proServerNode}`
                  : channel.isFreeWithAnyPlan && !channel.lockedByPlan
                    ? ' · Gratis con tu plan'
                    : ''}
              </p>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(channel);
          }}
          className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
            channel.isFavorite
              ? 'text-amber-400 hover:bg-amber-500/10'
              : 'text-slate-500 hover:text-white hover:bg-white/5'
          }`}
          aria-label={channel.isFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
        >
          <Star className={`w-4 h-4 ${channel.isFavorite ? 'fill-amber-400' : ''}`} />
        </button>
      </div>

      <button
        type="button"
        onClick={() => onPlay(channel)}
        className="w-full text-left pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3 cursor-pointer rounded-b-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
      >
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-medium text-slate-200 truncate">{channel.currentProgram}</p>
          <p className="text-[11px] text-slate-400 truncate">
            {channel.lockedByPlan
              ? `Bloqueado · Elige Plan ${requiredPlanName} (Carga Admin)`
              : isNovela
                ? seasonCount > 0
                  ? `Seleccionar temporada y capítulos (${totalEpCount} eps)`
                  : `Ver novela completa`
                : isSerie
                  ? seasonCount > 0
                    ? `Ver ${seasonCount} ${seasonCount === 1 ? 'temporada' : 'temporadas'} y ${totalEpCount} episodios`
                    : `Ver serie completa`
                  : isMovieVod
                    ? `Ver ficha y película (${channel.durationLabel || `${channel.durationMinutes || 90} min`})`
                    : channel.category === 'football'
                      ? `${channel.scheduleTime} · Luego: ${channel.nextProgram}`
                      : `Luego: ${channel.nextProgram} · ${channel.scheduleTime}`}
          </p>
        </div>
        <span
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
            channel.lockedByPlan
              ? 'bg-amber-500/10 text-amber-400'
              : 'bg-white/[0.06] group-hover:bg-rose-600 text-slate-200 group-hover:text-white'
          }`}
        >
          {channel.lockedByPlan ? (
            <Lock className="w-4 h-4" />
          ) : (
            <Play className="w-4 h-4 fill-current" />
          )}
        </span>
      </button>
    </article>
  );
};

export const ChannelCard = React.memo(ChannelCardBase);


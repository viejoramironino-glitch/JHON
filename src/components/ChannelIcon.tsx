import React, { useState } from 'react';
import {
  Clapperboard,
  Film,
  Music2,
  Newspaper,
  Radio,
  ShieldAlert,
  Smile,
  Sparkles,
  Trophy,
  Tv,
} from 'lucide-react';
import { COUNTRIES, type ChannelItem } from '../types.ts';

export type StreamingPlatformKey =
  | 'disney'
  | 'netflix'
  | 'amazon'
  | 'universal'
  | 'paramount'
  | 'hbo'
  | 'cinecanal';

interface ChannelIconProps {
  channel: ChannelItem;
  size?: 'sm' | 'md';
}

const countryFlagMap = new Map(COUNTRIES.map((c) => [c.code, c.flag]));

export function detectChannelPlatform(channel: ChannelItem): StreamingPlatformKey | null {
  const haystack = [
    channel.genre,
    channel.scheduleTime,
    channel.currentProgram,
    channel.nextProgram,
    channel.name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (haystack.includes('cinecanal')) return 'cinecanal';
  if (haystack.includes('netflix')) return 'netflix';
  if (haystack.includes('disney')) return 'disney';
  if (haystack.includes('amazon') || haystack.includes('prime video')) return 'amazon';
  if (haystack.includes('paramount')) return 'paramount';
  if (haystack.includes('universal')) return 'universal';
  if (haystack.includes('hbo')) return 'hbo';
  return null;
}

export const PLATFORM_DISPLAY_LABELS: Record<StreamingPlatformKey, string> = {
  disney: 'Disney+',
  netflix: 'Netflix',
  amazon: 'Amazon Prime',
  universal: 'Universal',
  paramount: 'Paramount+',
  hbo: 'HBO',
  cinecanal: 'Cinecanal',
};

export const PlatformBrandIcon: React.FC<{
  platform: StreamingPlatformKey;
  className?: string;
}> = ({ platform, className = 'w-4 h-4' }) => {
  if (platform === 'netflix') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <path d="M5 3h3.6l6.8 18H11.8L5 3z" fill="#B20710" />
        <path d="M5 3h3.6v18H5V3zm10.4 0H19v18h-3.6V3z" fill="#E50914" />
        <path d="M5 3h3.6l6.8 18h-3.6L5 3z" fill="#FF2A36" opacity="0.92" />
      </svg>
    );
  }
  if (platform === 'disney') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <path
          d="M3.5 11.2C6.2 6.8 12.6 5.2 17.8 7.4c1.3.5 2.4 1.3 3.2 2.2"
          fill="none"
          stroke="#38BDF8"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
        <text
          x="3.2"
          y="18.2"
          fill="#F8FAFC"
          fontSize="9.8"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
          letterSpacing="-0.5"
        >
          D+
        </text>
      </svg>
    );
  }
  if (platform === 'amazon') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <text
          x="3"
          y="12.5"
          fill="#F8FAFC"
          fontSize="7.4"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
          letterSpacing="-0.3"
        >
          prime
        </text>
        <path
          d="M4.5 15.8c4.4 2.9 10.6 2.9 14.8-.2"
          fill="none"
          stroke="#00A8E1"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <path
          d="M17.2 14.3l2.6 1.1-1.1 2.5"
          fill="none"
          stroke="#00A8E1"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (platform === 'paramount') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <path
          d="M5 17.5A9 9 0 1 1 19 17.5"
          fill="none"
          stroke="#38BDF8"
          strokeWidth="1.5"
          strokeDasharray="1.8 2.1"
          strokeLinecap="round"
        />
        <path d="M5.5 17.5L12 7.5l6.5 10H5.5z" fill="#0EA5E9" opacity="0.92" />
        <path d="M9 17.5L12 11l3 6.5H9z" fill="#E0F2FE" />
      </svg>
    );
  }
  if (platform === 'universal') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" fill="none" stroke="#60A5FA" strokeWidth="1.7" />
        <ellipse
          cx="12"
          cy="12"
          rx="10.2"
          ry="3.6"
          transform="rotate(-22 12 12)"
          fill="none"
          stroke="#E2E8F0"
          strokeWidth="1.6"
        />
        <circle cx="12" cy="12" r="2.2" fill="#38BDF8" />
      </svg>
    );
  }
  if (platform === 'cinecanal') {
    return (
      <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
        <defs>
          <linearGradient id="cinecanalGold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="55%" stopColor="#FACC15" />
            <stop offset="100%" stopColor="#EAB308" />
          </linearGradient>
        </defs>
        <path
          d="M24.2 10.6A8.6 8.6 0 1 0 24.2 19.8"
          fill="none"
          stroke="url(#cinecanalGold)"
          strokeWidth="3.6"
          strokeLinecap="round"
        />
        <circle cx="18" cy="15.2" r="2.2" fill="#FDE047" />
        <text
          x="18"
          y="30.5"
          textAnchor="middle"
          fill="#FACC15"
          fontSize="6.4"
          fontWeight="900"
          fontFamily="system-ui, sans-serif"
          letterSpacing="0.3"
        >
          CINECANAL
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="2.5" y="6" width="19" height="12" rx="3" fill="#0F172A" stroke="#818CF8" strokeWidth="1.4" />
      <text
        x="12"
        y="14.5"
        textAnchor="middle"
        fill="#F8FAFC"
        fontSize="7.2"
        fontWeight="900"
        fontFamily="system-ui, sans-serif"
      >
        HBO
      </text>
    </svg>
  );
};

export const ChannelIcon: React.FC<ChannelIconProps> = ({ channel, size = 'md' }) => {
  const [imgErr, setImgErr] = useState(false);
  const genre = (channel.genre || '').toLowerCase();
  const upperSchedule = (channel.scheduleTime || '').toUpperCase();
  const seasonCount = channel.seasons?.length || 0;
  const isNovela = upperSchedule.startsWith('NOVELA ') || genre.includes('novela');
  const isSerie = !isNovela && (upperSchedule.startsWith('SERIE ') || channel.id.startsWith('ser-') || seasonCount > 0);
  const platform = detectChannelPlatform(channel);

  const dimClass = size === 'sm' ? 'w-9 h-9 rounded-lg' : 'w-12 h-12 rounded-xl';
  const codeClass = size === 'sm' ? 'text-[8.5px]' : 'text-[9.5px]';
  const iconClass = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const brandIconClass = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (channel.logoUrl && !imgErr && platform !== 'cinecanal') {
    return (
      <div
        className={`${dimClass} relative overflow-hidden border border-white/15 bg-[#0A0D12] shrink-0 flex items-center justify-center`}
      >
        <img
          src={channel.logoUrl}
          alt={channel.name}
          referrerPolicy="no-referrer"
          onError={() => setImgErr(true)}
          className="w-full h-full object-contain p-1"
        />
      </div>
    );
  }

  let CornerBadge: string | null = null;
  let IconComponent = Tv;
  let customBrand: StreamingPlatformKey | null = null;
  let bgStyle = `linear-gradient(135deg, ${channel.accentColor}EE 0%, #0E131B 115%)`;

  if (channel.category === 'adult' || genre.includes('adulto')) {
    IconComponent = ShieldAlert;
    CornerBadge = '+18';
  } else if (
    platform === 'cinecanal' ||
    (platform &&
      (channel.mediaType === 'vod' ||
        isSerie ||
        isNovela ||
        genre.includes('hbo') ||
        genre.includes('cine')))
  ) {
    customBrand = platform;
    if (platform === 'cinecanal') {
      CornerBadge = 'CINE';
    } else if (genre === 'estrenos 2026') {
      CornerBadge = '2026';
    } else if (isNovela) {
      CornerBadge = seasonCount > 0 ? `NOV ${seasonCount}T` : 'NOV';
    } else if (isSerie) {
      CornerBadge = seasonCount > 0 ? `SER ${seasonCount}T` : 'SER';
    } else {
      CornerBadge =
        platform === 'disney'
          ? 'D+'
          : platform === 'netflix'
            ? 'N'
            : platform === 'amazon'
              ? 'PV'
              : platform === 'paramount'
                ? 'P+'
                : platform === 'universal'
                  ? 'U'
                  : 'HBO';
    }

    bgStyle =
      platform === 'cinecanal'
        ? 'linear-gradient(145deg, #422006 0%, #090D16 110%)'
        : platform === 'netflix'
          ? 'linear-gradient(145deg, #2A0609 0%, #0B0B0F 110%)'
          : platform === 'disney'
            ? 'linear-gradient(145deg, #07296D 0%, #061229 110%)'
            : platform === 'amazon'
              ? 'linear-gradient(145deg, #06324A 0%, #07131D 110%)'
              : platform === 'paramount'
                ? 'linear-gradient(145deg, #073984 0%, #051635 110%)'
                : platform === 'universal'
                  ? 'linear-gradient(145deg, #172554 0%, #091024 110%)'
                  : 'linear-gradient(145deg, #1E1B4B 0%, #090D16 110%)';
  } else if (genre === 'estrenos 2026') {
    IconComponent = Sparkles;
    CornerBadge = '2026';
  } else if (
    genre.startsWith('estrenos') ||
    genre.includes('en estreno') ||
    genre.includes('cable cine')
  ) {
    IconComponent = Film;
    CornerBadge = channel.mediaType === 'vod' ? 'VOD' : 'CINE';
  } else if (isNovela) {
    IconComponent = Clapperboard;
    CornerBadge = seasonCount > 0 ? `NOV ${seasonCount}T` : 'NOV';
  } else if (isSerie) {
    IconComponent = Clapperboard;
    CornerBadge = seasonCount > 0 ? `SER ${seasonCount}T` : 'SER';
  } else if (channel.category === 'football' || genre.includes('fútbol')) {
    IconComponent = Trophy;
    const sched = (channel.scheduleTime || '').toLowerCase();
    const lname = channel.name.toLowerCase();
    CornerBadge = sched.includes('champions') || lname.includes('champions') || lname.includes('campeones')
      ? 'UCL'
      : sched.includes('premier') || lname.includes('premier')
        ? 'EPL'
        : sched.includes('laliga') || lname.includes('laliga')
          ? 'LIGA'
          : sched.includes('ligue 1') || lname.includes('ligue 1')
            ? 'L1'
            : lname.includes('directv') || lname.includes('dsports')
              ? 'DS'
              : 'GOL';
  } else if (genre.includes('infantil') || genre.includes('kids') || genre.includes('animación')) {
    IconComponent = Smile;
    CornerBadge = 'KIDS';
  } else if (genre.includes('noticias')) {
    IconComponent = Newspaper;
    CornerBadge = countryFlagMap.get(channel.countryCode) || null;
  } else if (genre.includes('música')) {
    IconComponent = Music2;
    CornerBadge = countryFlagMap.get(channel.countryCode) || null;
  } else if (channel.category === 'premium') {
    IconComponent = Radio;
    CornerBadge = 'HD';
  } else {
    IconComponent = Tv;
    CornerBadge = countryFlagMap.get(channel.countryCode) || null;
  }

  return (
    <div
      className={`${dimClass} relative overflow-hidden flex flex-col items-center justify-center text-white shrink-0 font-mono-tabular shadow-sm border ${
        customBrand === 'cinecanal' ? 'border-yellow-400/70 shadow-yellow-500/20' : 'border-white/15'
      }`}
      style={{ background: bgStyle }}
    >
      {customBrand === 'cinecanal' ? (
        <PlatformBrandIcon
          platform="cinecanal"
          className={size === 'sm' ? 'w-8 h-8 drop-shadow' : 'w-11 h-11 drop-shadow'}
        />
      ) : (
        <>
          {customBrand ? (
            <PlatformBrandIcon platform={customBrand} className={`${brandIconClass} drop-shadow`} />
          ) : (
            <IconComponent className={`${iconClass} opacity-95 drop-shadow`} />
          )}
          <span className={`${codeClass} font-bold tracking-tight leading-none mt-0.5 truncate max-w-[90%]`}>
            {channel.shortCode}
          </span>
        </>
      )}
      {CornerBadge && customBrand !== 'cinecanal' && (
        <span className="absolute top-0.5 right-0.5 px-1 rounded bg-black/75 text-[7.5px] font-bold leading-tight border text-amber-300 border-white/10">
          {CornerBadge}
        </span>
      )}
    </div>
  );
};

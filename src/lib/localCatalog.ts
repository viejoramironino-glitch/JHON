import { buildSeedChannels } from '../server/seedChannels.ts';
import {
  getChannelFolderKey,
  getChannelM3uGroupTitle,
  isHboChannel,
  isMusicChannel,
  matchesFolderFilter,
  type ChannelFolderKey,
} from './channelFolders.ts';
import {
  COUNTRIES,
  PLAN_DEFINITIONS,
  PLAN_RANK,
  type ChannelCategory,
  type ChannelItem,
  type CountryCode,
  type PackageTierTag,
  type PlanTier,
  type PluginItem,
  type UserProfile,
  type WorldPackageItem,
} from '../types.ts';

export const ADMIN_EMAIL = 'viejoramironino@gmail.com';

export function isAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === ADMIN_EMAIL;
}

const countryLookup = new Map(COUNTRIES.map((c) => [c.code, c]));

const DEAD_STREAM_PATTERNS: RegExp[] = [
  /45\.171\.64\.30:6060/i,
  /46\.244\.99\.71:8181/i,
  /181\.78\.12\.119:16123/i,
  /\/1552\.m3u8/i,
  /aynaott\.com/i,
  /tdm\.com\.mo/i,
  /vod-c57\.interspace\.com/i,
  /teatrotv\.iostream\.it/i,
  /tvprato/i,
  /cnnheadlines-vizious/i,
  /live-telepacifico/i,
  /54627d4fc5996\.streamlock\.net\/SuperJtv/i,
  /Med7-TV7Tirana/i,
  /MinformoTV/i,
  /jireh-2-hls-video-us-isp\.dps\.live/i,
  /redirector\.rudo\.video\/.*\/(chv|chvn|chvdeportes)\//i,
  /15\.204\.246\.24:8080\/(DiscoveryHD|FoxSportsHD|FoxSports2HD|ESPNHD|ESPN2HD|ESPN3HD|TNTSportsHD)\//i,
  /cdnbarinas\.tvzamora\.com\/(axn|espn)\//i,
  /cablered\.iptvperu\.tv/i,
  /live-evg(7|8|10|11)\.tv360\.bitel\.com\.pe\/bitel\/(studiotvhuanta|arpegioSRT|cajamarcatvSRT|charapatvSRT|ecotv|andinatvSRT|abctv|bellaabanquinaSRT|studiopasco|ucayalitvSRT|uraniotv)\//i,
  /45\.184\.109\.10\/live\/69393EAE6ADBC65A68F942022362A202\/86\.m3u8/i,
  /38\.134\.250\.110:8000\/play\/a00n\/index\.m3u8/i,
  /(lbgo|183)\.bozztv\.com\/ssh101\/ssh101\/(jnetv|kalientecusco|visiononline|pratteltvperu)\//i,
  /s1\.tvdatta\.com:3978\/live\/diasporatvlive/i,
  /play\.folkloretv\.pe/i,
  /live\.telelima\.net/i,
  /ontvcable\.streamottmas\.workers\.dev/i,
  /alba-pe-atv-atvsur\.stream\.mediatiquestream\.com/i,
];

function isDeadLocalStreamUrl(rawUrl?: string | null): boolean {
  const s = String(rawUrl || '').trim();
  if (!s) return true;
  return DEAD_STREAM_PATTERNS.some((re) => re.test(s));
}

let cachedCatalog: ChannelItem[] | null = null;

export interface CatalogSummaryCounts {
  standarLive: number;
  clasicoLive: number;
  premiumLive: number;
  totalLive: number;
  freePayChannels: number;
  moviesCount: number;
  cinemaMoviesCount: number;
  kidsMoviesCount: number;
  cuentosCount: number;
  musicVideosCount: number;
  musicLiveCount: number;
  seriesCount: number;
  episodesCount: number;
  adultCount: number;
  standarTotal: number;
  clasicoTotal: number;
  premiumTotal: number;
}

export function getCatalogSummaryCounts(channels?: ChannelItem[]): CatalogSummaryCounts {
  const catalog = channels && channels.length > 0 ? channels : getLocalCatalogChannels();
  const active = catalog.filter((c) => c.isActive !== false);

  const isSeriesOrNovela = (c: ChannelItem) =>
    c.category !== 'adult' && Boolean(c.seasons && c.seasons.length > 0);
  const isAdult = (c: ChannelItem) =>
    c.category === 'adult' || c.packageTier === 'adult_extra';
  const isFreePayChannel = (c: ChannelItem) =>
    c.packageTier === 'super_premium_extra' && c.mediaType !== 'vod';
  const isMusicVideoVod = (c: ChannelItem) =>
    c.mediaType === 'vod' && (c.genre || '').toLowerCase() === 'videos musicales';
  const isKidsMovieVod = (c: ChannelItem) =>
    c.mediaType === 'vod' && (c.genre || '').toLowerCase() === 'películas infantiles';
  const isCuentoVod = (c: ChannelItem) =>
    c.mediaType === 'vod' && (c.genre || '').toLowerCase() === 'cuentos infantiles';
  const isCinemaMovieVod = (c: ChannelItem) =>
    c.mediaType === 'vod' &&
    !isAdult(c) &&
    !isSeriesOrNovela(c) &&
    !isMusicVideoVod(c) &&
    !isMusicChannel(c) &&
    !isKidsMovieVod(c) &&
    !isCuentoVod(c);

  const isLive = (c: ChannelItem) =>
    c.mediaType !== 'vod' && !isSeriesOrNovela(c) && !isAdult(c);

  const standarLive = active.filter(
    (c) => isLive(c) && (c.packageTier === 'estandar' || c.packageTier === 'super_premium_extra')
  ).length;
  const clasicoLive = active.filter(
    (c) =>
      isLive(c) &&
      (c.packageTier === 'estandar' ||
        c.packageTier === 'intermedio' ||
        c.packageTier === 'super_premium_extra')
  ).length;
  const premiumLive = active.filter((c) => isLive(c)).length;

  const freePayChannels = active.filter((c) => isFreePayChannel(c)).length;
  const cinemaMoviesCount = active.filter((c) => isCinemaMovieVod(c)).length;
  const kidsMoviesCount = active.filter((c) => isKidsMovieVod(c)).length;
  const cuentosCount = active.filter((c) => isCuentoVod(c)).length;
  const moviesCount = cinemaMoviesCount + kidsMoviesCount + cuentosCount;
  const musicVideosCount = active.filter((c) => isMusicVideoVod(c)).length;
  const musicLiveCount = active.filter((c) => isLive(c) && isMusicChannel(c)).length;
  const seriesItems = active.filter((c) => isSeriesOrNovela(c));
  const seriesCount = seriesItems.length;
  const episodesCount = seriesItems.reduce(
    (acc, s) => acc + (s.seasons || []).reduce((sa, sn) => sa + sn.episodes.length, 0),
    0
  );
  const adultCount = active.filter((c) => isAdult(c)).length;

  const sharedVodTotal = moviesCount + musicVideosCount + seriesCount;
  return {
    standarLive,
    clasicoLive,
    premiumLive,
    totalLive: premiumLive,
    freePayChannels,
    moviesCount,
    cinemaMoviesCount,
    kidsMoviesCount,
    cuentosCount,
    musicVideosCount,
    musicLiveCount,
    seriesCount,
    episodesCount,
    adultCount,
    standarTotal: standarLive + sharedVodTotal,
    clasicoTotal: clasicoLive + sharedVodTotal,
    premiumTotal: premiumLive + sharedVodTotal,
  };
}

export const DEFAULT_PLUGINS: PluginItem[] = [
  {
    id: 'plugin-hls-codec',
    name: 'HLS Adaptive Stream Codec',
    pluginType: 'codec',
    description: 'Reproducción adaptativa HLS (.m3u8) y MP4 hasta 10K/8K/4K con reconexión automática.',
    sourceUrl: 'builtin://hls-adaptive',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plugin-audio-eq',
    name: 'Studio Audio Equalizer Pro',
    pluginType: 'audio_eq',
    description: 'Ecualizador de audio multibanda para cine, deportes y voz en vivo.',
    sourceUrl: 'builtin://audio-eq',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plugin-anti-freeze',
    name: 'Anti-Freeze Buffer Shield',
    pluginType: 'proxy',
    description: 'Estabilizador inteligente de buffer y failover de señales en vivo.',
    sourceUrl: 'builtin://anti-freeze',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plugin-m3u-importer',
    name: 'Importador M3U / M3U8 Directo',
    pluginType: 'm3u_importer',
    description: 'Importa listas M3U/M3U8 directamente a Firebase Firestore sin servidor externo.',
    sourceUrl: 'builtin://m3u-importer',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'plugin-pip',
    name: 'Mini Player Picture-in-Picture',
    pluginType: 'pip',
    description: 'Permite minimizar el reproductor mientras navegas por la guía de países.',
    sourceUrl: 'builtin://pip',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export function getLocalCatalogChannels(): ChannelItem[] {
  if (cachedCatalog) return cachedCatalog;
  const seeds = buildSeedChannels();
  cachedCatalog = seeds
    .filter((s) => {
      if (s.seasons && s.seasons.length > 0) return true;
      return !isDeadLocalStreamUrl(s.stream_url);
    })
    .map((s) => {
      const cInfo = countryLookup.get(s.country_code);
      return {
        id: s.id,
        channelNumber: s.channel_number,
        name: s.name,
        shortCode: s.short_code,
        countryCode: s.country_code,
        countryName: s.country_name || cInfo?.name || 'Internacional',
        region: cInfo?.region || 'Internacional',
        language: s.language || cInfo?.language || 'Español',
        genre: s.genre,
        spanishTranslated: Boolean(s.spanish_translated),
        mediaType: s.media_type,
        category: s.category,
        packageTier: s.package_tier,
        quality: s.quality,
        currentProgram: s.current_program,
        nextProgram: s.next_program,
        scheduleTime: s.schedule_time,
        accentColor: s.accent_color,
        logoUrl: s.logo_url,
        streamUrl: s.stream_url,
        isActive: s.is_active !== 0,
        isFreeWithAnyPlan: s.package_tier === 'free_vod' || s.package_tier === 'super_premium_extra',
        durationMinutes: s.duration_minutes,
        durationLabel: s.duration_label,
        seasons: s.seasons,
      };
    });
  return cachedCatalog;
}

export function getLocalWorldPackages(channels?: ChannelItem[]): WorldPackageItem[] {
  const catalog = channels && channels.length > 0 ? channels : getLocalCatalogChannels();
  const counts = getCatalogSummaryCounts(catalog);

  const mapSpec = (c: ChannelItem) => ({
    id: c.id,
    name: c.name,
    shortCode: c.shortCode,
    countryCode: c.countryCode,
    category: c.category,
    packageTier: c.packageTier,
    genre: c.genre,
    language: c.language,
    mediaType: c.mediaType,
    quality: c.quality,
    currentProgram: c.currentProgram,
    nextProgram: c.nextProgram,
    accentColor: c.accentColor,
    logoUrl: c.logoUrl,
    streamUrl: c.streamUrl,
  });

  const epsFormatted = counts.episodesCount.toLocaleString('es-ES');
  const standarLiveFmt = counts.standarLive.toLocaleString('es-ES');
  const clasicoLiveFmt = counts.clasicoLive.toLocaleString('es-ES');
  const premiumLiveFmt = counts.premiumLive.toLocaleString('es-ES');
  const adultExtra = catalog.filter((c) => c.packageTier === 'adult_extra');
  const superExtra = catalog.filter((c) => c.packageTier === 'super_premium_extra');

  return [
    {
      id: 'pkg-estandar',
      name: 'Paquete Standar',
      regionLabel: `${standarLiveFmt} TV en Vivo · ${counts.moviesCount} Películas & Cuentos · ${counts.musicVideosCount} Videos Musicales · ${counts.seriesCount} Series (${epsFormatted} ep.)`,
      planTier: 'basico',
      hdCount: counts.standarLive,
      sdCount: 0,
      resolutionsLabel: '4K UHD · FHD · HD',
      description: `Incluye ${standarLiveFmt} canales en vivo (Señal Abierta por País, Noticias, Música del Mundo, Kids y ${counts.freePayChannels} Canales de Paga Gratis incl. TNT Plus). Además incluye ${counts.moviesCount} Películas y Cuentos Infantiles, ${counts.musicVideosCount} Videos Musicales por País y ${counts.seriesCount} Series/Novelas (${epsFormatted} episodios).`,
      highlights: [
        `${standarLiveFmt} señales TV en vivo verificadas (Abierta + Paga Gratis incl. TNT Plus + Música + Kids)`,
        `${counts.moviesCount} Películas & Cuentos Infantiles (${counts.kidsMoviesCount} pelís kids · ${counts.cuentosCount} cuentos) + ${counts.musicVideosCount} Videos Musicales por País`,
        `INCLUYE GRATIS · ${counts.seriesCount} Series y Novelas completas (${epsFormatted} episodios)`,
      ],
      channelCount: counts.standarTotal,
      channels: catalog
        .filter(
          (c) =>
            c.packageTier === 'estandar' &&
            !c.id.startsWith('std-4k-') &&
            !c.id.startsWith('std-sd-')
        )
        .slice(0, 12)
        .map(mapSpec),
    },
    {
      id: 'pkg-intermedio',
      name: 'Paquete Clásico',
      regionLabel: `${clasicoLiveFmt} TV en Vivo · ${counts.moviesCount} Películas & Cuentos · ${counts.musicVideosCount} Videos Musicales · ${counts.seriesCount} Series (${epsFormatted} ep.)`,
      planTier: 'estandar',
      hdCount: counts.clasicoLive,
      sdCount: 0,
      resolutionsLabel: '8K · 4K · FHD',
      description: `Suma a Standar toda la TV Privada Internacional (${clasicoLiveFmt} canales en vivo: Cine & Series, HBO, TNT Plus, Entretenimiento, Música del Mundo y Documentales), además de ${counts.moviesCount} Películas y Cuentos Infantiles, ${counts.musicVideosCount} Videos Musicales y ${counts.seriesCount} Series/Novelas (${epsFormatted} episodios).`,
      highlights: [
        `${clasicoLiveFmt} señales TV en vivo verificadas (Standar + TV Privada Cine, HBO, Entretenimiento y Documentales)`,
        `${counts.moviesCount} Películas & Cuentos Infantiles + ${counts.musicVideosCount} Videos Musicales organizados por País`,
        `INCLUYE GRATIS · ${counts.seriesCount} Series y Novelas completas (${epsFormatted} episodios)`,
      ],
      channelCount: counts.clasicoTotal,
      channels: catalog
        .filter(
          (c) =>
            c.packageTier === 'intermedio' &&
            !c.id.startsWith('int-hd-') &&
            !c.id.startsWith('int-sd-')
        )
        .slice(0, 14)
        .map(mapSpec),
    },
    {
      id: 'pkg-premium',
      name: 'Paquete Premium',
      regionLabel: `${premiumLiveFmt} TV en Vivo (Fútbol Total) · ${counts.moviesCount} Películas & Cuentos · ${counts.musicVideosCount} Videos Musicales · ${counts.seriesCount} Series`,
      planTier: 'full_futbol',
      hdCount: counts.premiumLive,
      sdCount: 0,
      resolutionsLabel: '10K · 8K · 4K · FHD',
      description: `Catálogo Total con ${premiumLiveFmt} canales en vivo (todo Clásico + Carpeta Fútbol & Deportes Premium: Champions, Premier League, LaLiga, NBA, UFC y DirecTV Sports) + ${counts.moviesCount} Películas y Cuentos Infantiles, ${counts.musicVideosCount} Videos Musicales por País y ${counts.seriesCount} Series/Novelas (${epsFormatted} episodios). Adultos +18 es suscripción extra aparte.`,
      highlights: [
        `${premiumLiveFmt} señales TV en vivo verificadas (Catálogo Total + Carpeta Fútbol Premium, HBO y TNT Plus)`,
        `${counts.moviesCount} Películas & Cuentos Infantiles + ${counts.musicVideosCount} Videos Musicales del Mundo por País`,
        `INCLUYE GRATIS · ${counts.seriesCount} Series y Novelas completas (${epsFormatted} episodios) · Adultos +18 aparte`,
      ],
      channelCount: counts.premiumTotal,
      channels: catalog
        .filter(
          (c) =>
            c.packageTier === 'premium' &&
            c.category === 'football' &&
            !c.id.startsWith('prm-hd-') &&
            !c.id.startsWith('prm-sd-')
        )
        .slice(0, 16)
        .map(mapSpec),
    },
    {
      id: 'pkg-extra-super-premium',
      name: 'Paquete Extra · Paga Gratis (Incluido)',
      regionLabel: `${superExtra.length} Canales de Paga 100% GRATIS`,
      planTier: 'basico',
      isExtra: true,
      resolutionsLabel: '10K · 8K · 4K',
      description:
        'Canales de Paga incluidos 100% GRATIS en Standar, Clásico y Premium: HBO, TNT Plus, Warner, Sony, AXN, ESPN, MTV, HTV, Cartoon Network y Discovery.',
      highlights: [
        `${superExtra.length} canales de paga verificados con su propia señal en vivo y TNT Plus`,
        'Alta disponibilidad multi-región en 10K/8K/4K con baja latencia',
        'Incluido automáticamente en Standar, Clásico y Premium',
      ],
      channelCount: superExtra.length,
      channels: superExtra.map(mapSpec),
    },
    {
      id: 'pkg-extra-adultos',
      name: 'Paquete Extra · Adultos +18 (Pago Aparte)',
      regionLabel: 'Suscripción Extra Adicional · No Incluida en Planes Base',
      planTier: 'vip_total',
      isExtra: true,
      resolutionsLabel: '8K · 4K · PIN 4 Dígitos',
      description:
        'Suscripción extra adicional de pago independiente (no incluida en Standar, Clásico ni Premium). Habilita acceso privado a canales y películas +18 con control PIN opcional.',
      highlights: [
        'Suscripción extra adicional de pago independiente (activación manual por Admin o Revendedor)',
        `${counts.adultCount} títulos y señales privadas +18 disponibles al contratar este extra`,
        'Protección parental con PIN de 4 dígitos y separación total del catálogo familiar',
      ],
      channelCount: adultExtra.length,
      channels: adultExtra.map(mapSpec),
    },
  ];
}

export function getChannelsForPackageId(
  allChannels: ChannelItem[],
  packageId: string
): ChannelItem[] {
  switch (packageId) {
    case 'pkg-estandar':
    case 'pkg-standar':
      return allChannels.filter(
        (c) =>
          c.packageTier === 'estandar' ||
          c.packageTier === 'super_premium_extra' ||
          c.packageTier === 'free_vod'
      );
    case 'pkg-intermedio':
    case 'pkg-clasico':
      return allChannels.filter(
        (c) =>
          c.packageTier === 'estandar' ||
          c.packageTier === 'intermedio' ||
          c.packageTier === 'super_premium_extra' ||
          c.packageTier === 'free_vod'
      );
    case 'pkg-premium':
      return allChannels.filter(
        (c) =>
          c.packageTier === 'estandar' ||
          c.packageTier === 'intermedio' ||
          c.packageTier === 'premium' ||
          c.packageTier === 'super_premium_extra' ||
          c.packageTier === 'free_vod'
      );
    case 'pkg-extra-super-premium':
      return allChannels.filter((c) => c.packageTier === 'super_premium_extra');
    case 'pkg-extra-adultos':
      return allChannels.filter((c) => c.packageTier === 'adult_extra');
    default:
      return [];
  }
}

export function getChannelsForListaPaquete(
  allChannels: ChannelItem[],
  paquete: string,
  options?: { includeAdultExtra?: boolean }
): ChannelItem[] {
  const clean = String(paquete || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  let base: ChannelItem[];
  if (clean === 'standar' || clean === 'basico' || clean === 'pkg-estandar' || clean === 'pkg-standar') {
    base = getChannelsForPackageId(allChannels, 'pkg-estandar');
  } else if (
    clean === 'clasico' ||
    clean === 'intermedio' ||
    clean === 'full' ||
    clean === 'estandar' ||
    clean === 'pkg-intermedio' ||
    clean === 'pkg-clasico'
  ) {
    base = getChannelsForPackageId(allChannels, 'pkg-intermedio');
  } else if (clean === 'deportes') {
    base = allChannels.filter(
      (c) =>
        c.packageTier === 'estandar' ||
        c.category === 'football' ||
        c.packageTier === 'super_premium_extra' ||
        c.packageTier === 'free_vod'
    );
  } else if (
    clean === 'premium' ||
    clean === 'premiun' ||
    clean === 'full_futbol' ||
    clean === 'vip_total' ||
    clean === 'pkg-premium'
  ) {
    base = getChannelsForPackageId(allChannels, 'pkg-premium');
  } else {
    base = getChannelsForPackageId(allChannels, 'pkg-estandar');
  }

  // Adultos +18 siempre es suscripción extra aparte
  base = base.filter((c) => c.category !== 'adult' && c.packageTier !== 'adult_extra');
  if (options?.includeAdultExtra) {
    const existingIds = new Set(base.map((c) => c.id));
    const adultExtra = allChannels.filter(
      (c) =>
        (c.category === 'adult' || c.packageTier === 'adult_extra') &&
        !existingIds.has(c.id)
    );
    return [...base, ...adultExtra];
  }
  return base;
}

export function resolveUserUnlockedChannels(
  allChannels: ChannelItem[],
  user: UserProfile,
  assignment?: {
    loadedPackageIds?: string[];
    assignedChannelIds?: string[];
    assignedCountryCodes?: string[];
    assignedGenres?: string[];
    allCatalogAssigned?: boolean;
    favoriteChannelIds?: string[];
  }
): ChannelItem[] {
  const favSet = new Set(assignment?.favoriteChannelIds || []);
  const activePool = allChannels.filter((c) => c.isActive);

  if (user.role === 'admin' || assignment?.allCatalogAssigned) {
    const pool =
      user.role === 'admin' || user.adultEnabled
        ? activePool
        : activePool.filter((c) => c.category !== 'adult' && c.packageTier !== 'adult_extra');
    return pool.map((c) => ({ ...c, isFavorite: favSet.has(c.id), lockedByPlan: false }));
  }

  const tierAllowed = new Set<PackageTierTag>(['free_vod']);
  const planRank = PLAN_RANK[user.planTier || 'basico'] || 1;
  if (planRank >= 1) tierAllowed.add('estandar');
  if (planRank >= 2) tierAllowed.add('intermedio');
  if (planRank >= 3) tierAllowed.add('premium');
  if (user.superPremiumEnabled) tierAllowed.add('super_premium_extra');
  if (user.adultEnabled) tierAllowed.add('adult_extra');

  const explicitIds = new Set(assignment?.assignedChannelIds || []);
  const explicitCountries = new Set(
    (assignment?.assignedCountryCodes || []).map((c) => c.toUpperCase())
  );
  const explicitGenres = new Set(
    (assignment?.assignedGenres || []).map((g) => g.toLowerCase())
  );
  const loadedPkgIds = assignment?.loadedPackageIds || [];
  const hasExplicitScope =
    explicitIds.size > 0 || explicitCountries.size > 0 || explicitGenres.size > 0;

  const filtered = activePool.filter((ch) => {
    if (ch.category === 'adult' && !user.adultEnabled) return false;
    if (ch.packageTier === 'super_premium_extra' && !user.superPremiumEnabled && planRank < 3) {
      return false;
    }
    if (explicitIds.has(ch.id)) return true;
    if (explicitCountries.has(ch.countryCode.toUpperCase())) return true;
    if (ch.genre && explicitGenres.has(ch.genre.toLowerCase())) return true;
    if (loadedPkgIds.length > 0 || !hasExplicitScope) {
      return ch.packageTier ? tierAllowed.has(ch.packageTier) : PLAN_DEFINITIONS[user.planTier || 'basico'].categories.includes(ch.category);
    }
    return ch.packageTier === 'free_vod';
  });

  return filtered.map((c) => ({
    ...c,
    isFavorite: favSet.has(c.id),
    lockedByPlan: false,
  }));
}

export function filterChannelsForView(
  channels: ChannelItem[],
  filters?: {
    section?:
      | 'carpetas'
      | 'countries'
      | 'movies'
      | 'series'
      | 'kids'
      | 'music'
      | 'football'
      | 'super_premium'
      | 'world'
      | 'adult';
    folder?: ChannelFolderKey;
    region?: string;
    country?: string;
    category?: string;
    genre?: string;
    language?: string;
    mediaType?: 'live' | 'vod';
    favoritesOnly?: boolean;
    source?: 'all' | 'directv';
    continent?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }
): {
  channels: ChannelItem[];
  totalCount: number;
  openTotalCount: number;
  premiumTotalCount: number;
  activeCountryCodes: string[];
} {
  const activeCountryCodes = Array.from(
    new Set(channels.map((c) => c.countryCode.toUpperCase()))
  );

  let pool = channels;
  const sec = filters?.section;

  if (sec === 'carpetas') {
    pool = pool.filter(
      (c) =>
        c.mediaType !== 'vod' &&
        !(c.seasons && c.seasons.length > 0) &&
        c.category !== 'adult'
    );
    const targetFolder = filters?.folder || 'all';
    pool = pool.filter((c) => matchesFolderFilter(c, targetFolder, filters?.country));
    if (filters?.region) {
      pool = pool.filter((c) => c.region === filters.region);
    }
    if (filters?.favoritesOnly) {
      pool = pool.filter((c) => c.isFavorite);
    }
  } else if (sec === 'countries') {
    pool = pool.filter((c) => c.mediaType !== 'vod' && c.category !== 'adult');
    if (filters?.region) {
      pool = pool.filter((c) => c.region === filters.region);
    }
    if (filters?.country) {
      pool = pool.filter((c) => c.countryCode.toUpperCase() === filters.country!.toUpperCase());
    }
    if (filters?.category === 'open') {
      pool = pool.filter((c) => c.category === 'open');
    } else if (filters?.category === 'premium') {
      pool = pool.filter((c) => c.category !== 'open');
    }
    if (filters?.favoritesOnly) {
      pool = pool.filter((c) => c.isFavorite);
    }
  } else if (sec === 'movies') {
    pool = pool.filter((c) => {
      if (c.category === 'adult' || c.packageTier === 'adult_extra') return false;
      if (isMusicChannel(c)) return false;
      const gLower = (c.genre || '').toLowerCase();
      const nLower = (c.name || '').toLowerCase();
      const isSeriesOrNovela =
        Boolean(c.seasons && c.seasons.length > 0) ||
        c.id.startsWith('ser-') ||
        gLower.includes('novela') ||
        (gLower.includes('serie') && !gLower.includes('cine & series') && !nLower.includes('cinecanal'));
      if (isSeriesOrNovela) {
        return false;
      }
      const isLiveCinema =
        c.mediaType === 'live' &&
        (gLower.includes('cable cine') ||
          isHboChannel(c) ||
          gLower.includes('cine & series') ||
          nLower.includes('cinecanal'));
      return c.mediaType === 'vod' || c.category === 'mexican_movies' || isLiveCinema;
    });
    if (filters?.country && filters.country !== 'ALL') {
      const targetCountry = filters.country.toUpperCase();
      pool = pool.filter((c) => c.countryCode.toUpperCase() === targetCountry);
    }
    if (filters?.genre && filters.genre !== 'all') {
      const g = filters.genre.toLowerCase();
      if (g === 'hbo_cine') {
        pool = pool.filter((c) => isHboChannel(c));
      } else if (g === 'cable_cine') {
        pool = pool.filter(
          (c) =>
            (c.genre || '').toLowerCase().includes('cable cine') ||
            (c.genre || '').toLowerCase().includes('cine & series') ||
            c.name.toLowerCase().includes('cinecanal') ||
            c.mediaType === 'live'
        );
      } else {
        pool = pool.filter((c) => (c.genre || '').toLowerCase().includes(g));
      }
    }
  } else if (sec === 'series') {
    pool = pool.filter(
      (c) =>
        c.category !== 'adult' &&
        c.packageTier !== 'adult_extra' &&
        !isMusicChannel(c) &&
        (Boolean(c.seasons && c.seasons.length > 0) ||
          c.id.startsWith('ser-') ||
          (c.genre || '').toLowerCase().includes('serie') ||
          (c.genre || '').toLowerCase().includes('novela'))
    );
    if (filters?.genre && filters.genre !== 'all') {
      const g = filters.genre.toLowerCase();
      if (g.startsWith('platform_')) {
        const pKey = g.replace('platform_', '');
        pool = pool.filter((c) => {
          const hay = `${c.scheduleTime || ''} ${c.currentProgram || ''} ${c.genre || ''} ${c.name || ''}`.toLowerCase();
          if (pKey === 'amazon') return hay.includes('amazon') || hay.includes('prime');
          return hay.includes(pKey);
        });
      } else if (g === 'solo_series') {
        pool = pool.filter((c) => {
          const sched = (c.scheduleTime || '').toLowerCase();
          const gen = (c.genre || '').toLowerCase();
          return sched.startsWith('serie') || (!sched.startsWith('novela') && !gen.includes('novela'));
        });
      } else if (g === 'solo_novelas') {
        pool = pool.filter(
          (c) =>
            (c.scheduleTime || '').toLowerCase().includes('novela') ||
            (c.genre || '').toLowerCase().includes('novela')
        );
      } else {
        pool = pool.filter((c) => (c.genre || '').toLowerCase().includes(g));
      }
    }
  } else if (sec === 'kids') {
    pool = pool.filter((c) => {
      if (c.category === 'adult') return false;
      const gLow = (c.genre || '').toLowerCase();
      return (
        gLow.includes('infantil') ||
        gLow.includes('kids') ||
        gLow.includes('animación') ||
        gLow.includes('cuento') ||
        c.id.startsWith('kidmov-') ||
        c.id.startsWith('cuento-')
      );
    });
    if (filters?.genre && filters.genre !== 'all') {
      const gf = filters.genre.toLowerCase();
      if (gf === 'live') {
        pool = pool.filter((c) => c.mediaType !== 'vod');
      } else {
        pool = pool.filter((c) => (c.genre || '').toLowerCase().includes(gf));
      }
    }
  } else if (sec === 'music') {
    pool = pool.filter((c) => c.category !== 'adult' && isMusicChannel(c));
    if (filters?.country && filters.country !== 'ALL') {
      const cc = filters.country.toUpperCase();
      pool = pool.filter((c) => c.countryCode.toUpperCase() === cc);
    }
    if (filters?.genre === 'vod') {
      pool = pool.filter((c) => c.mediaType === 'vod');
    } else if (filters?.genre === 'live') {
      pool = pool.filter((c) => c.mediaType !== 'vod');
    }
  } else if (sec === 'football') {
    pool = pool.filter((c) => c.category === 'football' || (c.genre || '').toLowerCase().includes('fútbol'));
    if (filters?.source === 'directv') {
      pool = pool.filter((c) => c.name.toLowerCase().includes('directv') || c.name.toLowerCase().includes('dsports'));
    }
    if (filters?.continent) {
      pool = pool.filter((c) => c.region === filters.continent);
    }
  } else if (sec === 'super_premium') {
    pool = pool.filter((c) => c.packageTier === 'super_premium_extra');
    if (filters?.genre) {
      const g = filters.genre.toLowerCase();
      pool = pool.filter((c) => (c.genre || '').toLowerCase().includes(g));
    }
  } else if (sec === 'adult') {
    pool = pool.filter((c) => c.category === 'adult' || c.packageTier === 'adult_extra');
    if (filters?.genre === 'live') {
      pool = pool.filter((c) => c.mediaType !== 'vod');
    } else if (filters?.genre === 'vod') {
      pool = pool.filter((c) => c.mediaType === 'vod');
    }
  } else if (sec === 'world') {
    if (filters?.region) pool = pool.filter((c) => c.region === filters.region);
    if (filters?.country) pool = pool.filter((c) => c.countryCode.toUpperCase() === filters.country!.toUpperCase());
    if (filters?.genre) {
      const g = filters.genre.toLowerCase();
      pool = pool.filter((c) => (c.genre || '').toLowerCase().includes(g));
    }
    if (filters?.language) {
      const l = filters.language.toLowerCase();
      pool = pool.filter((c) => (c.language || '').toLowerCase().includes(l));
    }
    if (filters?.mediaType) pool = pool.filter((c) => c.mediaType === filters.mediaType);
  }

  if (filters?.q) {
    const q = filters.q.toLowerCase();
    pool = pool.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.shortCode.toLowerCase().includes(q) ||
        (c.currentProgram || '').toLowerCase().includes(q) ||
        (c.genre || '').toLowerCase().includes(q) ||
        (c.countryName || '').toLowerCase().includes(q)
    );
  }

  // Ordenar automáticamente: TV en vivo por País, Películas (VOD reales primero salvo pestañas de canales 24/7), Series (con temporadas/capítulos primero)
  if (sec === 'movies' || sec === 'series') {
    pool = [...pool].sort((a, b) => {
      if (sec === 'series') {
        const aHasSeasons = a.seasons && a.seasons.length > 0 ? 0 : 1;
        const bHasSeasons = b.seasons && b.seasons.length > 0 ? 0 : 1;
        if (aHasSeasons !== bHasSeasons) {
          return aHasSeasons - bHasSeasons;
        }
      }
      if (sec === 'movies' && filters?.genre !== 'cable_cine' && filters?.genre !== 'hbo_cine') {
        const aVod = a.mediaType === 'vod' ? 0 : 1;
        const bVod = b.mediaType === 'vod' ? 0 : 1;
        if (aVod !== bVod) {
          return aVod - bVod;
        }
      }
      const aCine = a.name.toLowerCase().includes('cinecanal') ? 0 : 1;
      const bCine = b.name.toLowerCase().includes('cinecanal') ? 0 : 1;
      if (sec === 'movies' && filters?.genre === 'cable_cine' && aCine !== bCine) {
        return aCine - bCine;
      }
      const cmpG = String(a.genre || '').localeCompare(String(b.genre || ''), 'es');
      if (cmpG !== 0) return cmpG;
      if (aCine !== bCine) return aCine - bCine;
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });
  } else if (
    sec === 'carpetas' ||
    sec === 'countries' ||
    sec === 'world' ||
    sec === 'football' ||
    sec === 'kids' ||
    sec === 'music' ||
    sec === 'super_premium'
  ) {
    const folderRank: Record<string, number> = {
      football: 1,
      hbo: 2,
      premium: 3,
      music: 4,
      country: 5,
    };
    pool = [...pool].sort((a, b) => {
      if (sec === 'carpetas') {
        const ra = folderRank[getChannelFolderKey(a)] ?? 6;
        const rb = folderRank[getChannelFolderKey(b)] ?? 6;
        if (ra !== rb) return ra - rb;
        const aSp = a.id.startsWith('sp-') || a.packageTier === 'super_premium_extra' ? 0 : 1;
        const bSp = b.id.startsWith('sp-') || b.packageTier === 'super_premium_extra' ? 0 : 1;
        if (aSp !== bSp) return aSp - bSp;
      }
      if (sec === 'music') {
        const aVod = a.mediaType === 'vod' ? 0 : 1;
        const bVod = b.mediaType === 'vod' ? 0 : 1;
        if (aVod !== bVod) return aVod - bVod;
      }
      if (sec === 'kids') {
        const aVod = a.mediaType === 'vod' ? 0 : 1;
        const bVod = b.mediaType === 'vod' ? 0 : 1;
        if (aVod !== bVod) return aVod - bVod;
      }
      const cmpC = String(a.countryName || a.countryCode || '').localeCompare(
        String(b.countryName || b.countryCode || ''),
        'es'
      );
      if (cmpC !== 0) return cmpC;
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });
  }

  const openTotalCount = pool.filter((c) => c.category === 'open').length;
  const premiumTotalCount = pool.filter((c) => c.category !== 'open').length;
  const totalCount = pool.length;
  const offset = Math.max(0, filters?.offset || 0);
  const limit = Math.max(1, Math.min(filters?.limit || 100, 15000));

  return {
    channels: pool.slice(offset, offset + limit),
    totalCount,
    openTotalCount,
    premiumTotalCount,
    activeCountryCodes,
  };
}

export function buildLocalM3uText(opts: {
  channels: ChannelItem[];
  title?: string;
  countryFilter?: string;
  genreFilter?: string;
  categoryFilter?: string;
  maxEntries?: number;
}): string {
  const cleanCountryDisplay = (cc: string, fallback?: string): string => {
    const code = (cc || 'INT').toUpperCase();
    if (fallback && fallback.trim()) return fallback.trim();
    if (code === 'INT' || code === 'XX') return 'Internacional';
    try {
      const dn = new Intl.DisplayNames(['es'], { type: 'region' });
      return dn.of(code) || code;
    } catch {
      return code;
    }
  };

  const isAllowedUrl = (rawUrl: string): boolean => {
    const raw = (rawUrl || '').trim();
    if (!/^https?:\/\//i.test(raw)) return false;
    if (isDeadLocalStreamUrl(raw)) return false;
    try {
      const u = new URL(raw);
      const hostLow = u.hostname.toLowerCase();
      const pathLow = u.pathname.toLowerCase();
      const fullLow = u.toString().toLowerCase();
      if (
        hostLow === 'localhost' ||
        hostLow === '127.0.0.1' ||
        pathLow.includes('/proxy') ||
        pathLow.includes('/api/iptv') ||
        pathLow.endsWith('/lista') ||
        pathLow.endsWith('/lista.m3u') ||
        pathLow.endsWith('/lista.m8u') ||
        pathLow.endsWith('/lista.m3u8')
      ) {
        return false;
      }
      return (
        /\.(m3u8s?|mp4|mp3|ts|aac|m4a|webm|mkv)(\?|$|&|#)/i.test(fullLow) ||
        /(\/hls|\/live|\/stream|\/playlist|\/chunklist|\/manifest|workers\.dev)/i.test(fullLow)
      );
    } catch {
      return false;
    }
  };

  let list = opts.channels.filter((c) => c.isActive && c.streamUrl);
  if (opts.countryFilter) {
    const cc = opts.countryFilter.toUpperCase();
    list = list.filter((c) => c.countryCode.toUpperCase() === cc);
  }
  if (opts.genreFilter) {
    const gf = opts.genreFilter.toLowerCase();
    list = list.filter((c) => (c.genre || '').toLowerCase().includes(gf));
  }
  if (opts.categoryFilter) {
    list = list.filter((c) => c.category === opts.categoryFilter);
  }

  const m3uFolderPriority: Record<string, number> = {
    football: 1,
    hbo: 2,
    premium: 3,
    music: 4,
    country: 5,
    movies: 6,
    series: 7,
    adult: 8,
  };
  list = [...list].sort((a, b) => {
    const ka = getChannelFolderKey(a);
    const kb = getChannelFolderKey(b);
    const ra = m3uFolderPriority[ka] ?? 9;
    const rb = m3uFolderPriority[kb] ?? 9;
    if (ra !== rb) return ra - rb;
    if (ka === 'country' && kb === 'country') {
      const ca = cleanCountryDisplay(a.countryCode, a.countryName);
      const cb = cleanCountryDisplay(b.countryCode, b.countryName);
      const cmpCountry = ca.localeCompare(cb, 'es');
      if (cmpCountry !== 0) return cmpCountry;
    }
    return a.name.localeCompare(b.name, 'es');
  });

  const maxItems = opts.maxEntries || 20000;
  const lines = ['#EXTM3U'];
  if (opts.title) {
    lines.push(`#PLAYLIST:${opts.title.replace(/[\r\n]+/g, ' ')}`);
  }
  const seen = new Set<string>();
  let count = 0;

  for (const ch of list) {
    if (count >= maxItems) break;
    const isSeries = Boolean(ch.seasons && ch.seasons.length > 0);
    const safeTitle = ch.name.replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();

    if (isSeries && ch.seasons) {
      const groupTitle = getChannelM3uGroupTitle(ch);
      for (const s of ch.seasons) {
        for (const ep of s.episodes) {
          if (count >= maxItems) break;
          const epUrl = (ep.streamUrl || ch.streamUrl || '').trim();
          if (!isAllowedUrl(epUrl) || seen.has(epUrl)) continue;
          seen.add(epUrl);
          const epDurLabel = (
            ep.duration ||
            (ep.durationMinutes ? `${ep.durationMinutes} min` : '45 min')
          )
            .replace(/[\r\n,"]+/g, ' ')
            .trim();
          const epDurSecs =
            ep.durationMinutes && ep.durationMinutes > 0
              ? Math.round(ep.durationMinutes * 60)
              : 2700;
          const epLabel = `${safeTitle} · T${s.seasonNumber} E${ep.episodeNumber}: ${ep.title.replace(/[\r\n,"]+/g, ' ').trim()} (${epDurLabel})`;
          lines.push(
            `#EXTINF:${epDurSecs} tvg-id="${ch.id}-s${s.seasonNumber}e${ep.episodeNumber}" tvg-name="${epLabel}" group-title="${groupTitle}",${epLabel}`
          );
          lines.push(epUrl);
          count++;
        }
      }
      continue;
    }

    const cleanUrl = ch.streamUrl.trim();
    if (!isAllowedUrl(cleanUrl) || seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);

    const isMovie = ch.mediaType === 'vod';
    const cc = (ch.countryCode || 'INT').toUpperCase();
    const groupTitle = getChannelM3uGroupTitle(ch);
    const movieDurSecs =
      isMovie && ch.durationMinutes && ch.durationMinutes > 0
        ? Math.round(ch.durationMinutes * 60)
        : -1;
    const displayLabel =
      isMovie && ch.durationMinutes && !safeTitle.includes('min)')
        ? `${safeTitle} (${ch.durationMinutes} min)`
        : safeTitle;

    lines.push(
      `#EXTINF:${movieDurSecs} tvg-id="${ch.id}" tvg-name="${displayLabel}" tvg-country="${cc}" group-title="${groupTitle}",${displayLabel}`
    );
    lines.push(cleanUrl);
    count++;
  }

  return lines.join('\n') + '\n';
}

export function parseM3uTextToChannels(
  m3uText: string,
  countryCode: CountryCode | 'INT' | 'MX',
  category: ChannelCategory
): Array<{
  name: string;
  shortCode: string;
  countryCode: CountryCode;
  category: ChannelCategory;
  streamUrl: string;
  genre: string;
  logoUrl?: string;
}> {
  const lines = m3uText.split(/\r?\n/);
  const parsed: Array<{
    name: string;
    shortCode: string;
    countryCode: CountryCode;
    category: ChannelCategory;
    streamUrl: string;
    genre: string;
    logoUrl?: string;
  }> = [];

  let pendingMeta: { name: string; genre: string; logoUrl?: string } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const commaIdx = line.indexOf(',');
      const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Canal IPTV';
      const groupMatch = line.match(/group-title="([^"]+)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]+)"/i);
      pendingMeta = {
        name: (name || 'Canal IPTV').slice(0, 140),
        genre: (groupMatch?.[1] || 'Señal Abierta').slice(0, 80),
        logoUrl: logoMatch?.[1]?.slice(0, 480),
      };
    } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
      const name = pendingMeta?.name || `Canal ${parsed.length + 1}`;
      const shortCode = name
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 5)
        .toUpperCase() || 'IPTV';
      parsed.push({
        name,
        shortCode,
        countryCode: (countryCode === 'INT' ? 'INT' : countryCode) as CountryCode,
        category,
        streamUrl: line.slice(0, 990),
        genre: pendingMeta?.genre || 'Señal Abierta',
        logoUrl: pendingMeta?.logoUrl,
      });
      pendingMeta = null;
    }
  }

  return parsed;
}

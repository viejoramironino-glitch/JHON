import { COUNTRIES, type ChannelItem } from '../types.ts';

export type ChannelFolderKey =
  | 'all'
  | 'football'
  | 'premium'
  | 'hbo'
  | 'music'
  | 'country'
  | 'movies'
  | 'series'
  | 'adult';

export interface CountryFolderSummary {
  code: string;
  name: string;
  flag: string;
  count: number;
  openCount: number;
  premiumCount: number;
  footballCount: number;
}

const COUNTRY_BY_CODE = new Map(COUNTRIES.map((c) => [c.code.toUpperCase(), c]));

let regionDisplay: Intl.DisplayNames | null = null;
try {
  if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
    regionDisplay = new Intl.DisplayNames(['es'], { type: 'region' });
  }
} catch {
  regionDisplay = null;
}

export function resolveCountryFlag(codeRaw?: string): string {
  const code = String(codeRaw || 'INT').trim().toUpperCase();
  const mapped = code === 'UK' ? 'GB' : code;
  const known = COUNTRY_BY_CODE.get(mapped);
  if (known?.flag) return known.flag;
  if (/^[A-Z]{2}$/.test(mapped) && mapped !== 'XX') {
    try {
      return String.fromCodePoint(
        0x1f1e6 + mapped.charCodeAt(0) - 65,
        0x1f1e6 + mapped.charCodeAt(1) - 65
      );
    } catch {
      return '📺';
    }
  }
  return '🌎';
}

export function resolveCountryName(codeRaw?: string, fallbackName?: string): string {
  const code = String(codeRaw || 'INT').trim().toUpperCase();
  const mapped = code === 'UK' ? 'GB' : code;
  const known = COUNTRY_BY_CODE.get(mapped);
  if (known?.name) return known.name;
  if (fallbackName && fallbackName.trim() && fallbackName.trim().toUpperCase() !== mapped) {
    return fallbackName.trim();
  }
  if (mapped === 'INT' || mapped === 'XX' || !mapped) return 'Internacional';
  if (regionDisplay && /^[A-Z]{2}$/.test(mapped)) {
    try {
      return regionDisplay.of(mapped) || mapped;
    } catch {
      return mapped;
    }
  }
  return mapped || 'Internacional';
}

export function isVodOrSeriesChannel(ch: ChannelItem): boolean {
  return (
    ch.mediaType === 'vod' ||
    Boolean(ch.seasons && ch.seasons.length > 0) ||
    ch.id.startsWith('ser-') ||
    ch.id.startsWith('mov-') ||
    ch.id.startsWith('mus-') ||
    ch.id.startsWith('kidmov-') ||
    ch.id.startsWith('cuento-') ||
    ch.id.startsWith('vod-') ||
    ch.id.startsWith('advod-')
  );
}

export type AdminVodSubtype = 'movie' | 'cuento' | 'series' | 'novela';

export function getAdminVodSubtype(ch: ChannelItem): AdminVodSubtype | null {
  if (ch.category === 'adult' || ch.packageTier === 'adult_extra') return null;
  const genreLow = (ch.genre || '').toLowerCase();
  const progLow = (ch.currentProgram || '').toLowerCase();
  const isSeries = Boolean(ch.seasons && ch.seasons.length > 0) || ch.id.startsWith('ser-');
  if (isSeries) {
    if (genreLow.includes('novela') || progLow.includes('novela')) return 'novela';
    return 'series';
  }
  if (ch.id.startsWith('mus-') || genreLow.includes('videos musicales')) return null;
  if (
    ch.mediaType === 'vod' ||
    ch.id.startsWith('mov-') ||
    ch.id.startsWith('kidmov-') ||
    ch.id.startsWith('cuento-') ||
    ch.id.startsWith('vod-')
  ) {
    if (genreLow.includes('cuentos infantiles') || ch.id.startsWith('cuento-')) {
      return 'cuento';
    }
    return 'movie';
  }
  return null;
}

export function formatMinutesHuman(mins?: number): string {
  if (!mins || !Number.isFinite(mins) || mins <= 0) return '';
  const rounded = Math.round(mins);
  if (rounded >= 60) {
    const h = Math.floor(rounded / 60);
    const m = rounded % 60;
    return m > 0 ? `${rounded} min (${h}h ${String(m).padStart(2, '0')}m)` : `${rounded} min (${h}h)`;
  }
  return `${rounded} min`;
}

export function formatVodDuration(ch: ChannelItem): string {
  if (ch.seasons && ch.seasons.length > 0) {
    const totalEps = ch.seasons.reduce((acc, sn) => acc + (sn.episodes?.length || 0), 0);
    const firstEp = ch.seasons[0]?.episodes?.[0];
    const epMins = firstEp?.durationMinutes ? ` · ~${firstEp.durationMinutes} min/cap` : '';
    return `${ch.seasons.length} Temp. · ${totalEps} caps${epMins}`;
  }
  if (ch.durationLabel && /\d/.test(ch.durationLabel)) return ch.durationLabel;
  if (ch.durationMinutes && ch.durationMinutes > 0) return formatMinutesHuman(ch.durationMinutes);
  const match = `${ch.currentProgram || ''} ${ch.nextProgram || ''}`.match(/(\d{1,3})\s*min/i);
  if (match) return formatMinutesHuman(Number(match[1]));
  return 'Duración real MP4';
}

/**
 * Coincidencia estricta para Música, Videos Musicales y Radios del Mundo
 * (excluye películas VOD no musicales, series, fútbol y canales puramente de TV noticias como CNN o France 24).
 */
export function isMusicChannel(ch: ChannelItem): boolean {
  if (ch.category === 'adult') return false;
  if (Boolean(ch.seasons && ch.seasons.length > 0) || ch.id.startsWith('ser-')) return false;
  const genreLow = (ch.genre || '').toLowerCase();
  const nameLow = (ch.name || '').toLowerCase();
  if (ch.id.startsWith('mus-') || genreLow.includes('videos musicales')) return true;
  if (ch.mediaType === 'vod') return false;
  if (ch.category === 'football' || genreLow.includes('fútbol') || genreLow.includes('futbol') || genreLow.includes('deportes')) {
    return false;
  }
  if (
    nameLow.includes('cnn') ||
    nameLow.includes('france 24') ||
    nameLow.includes('dw ') ||
    nameLow.includes('estrella news') ||
    nameLow.includes('negocios tv') ||
    nameLow.includes('actualidad 360') ||
    genreLow.includes('noticias & actualidad')
  ) {
    return false;
  }
  return (
    genreLow.includes('música') ||
    genreLow.includes('musica') ||
    genreLow.includes('radio') ||
    /\b(radio|radiovisione|fm|stereo|est[eé]reo|mtv|htv|bandamax|telehit|ritmoson|music)\b/i.test(ch.name || '') ||
    nameLow.includes('peruanísima') ||
    nameLow.includes('13 festival') ||
    nameLow.includes('la 100') ||
    nameLow.includes('buenísima') ||
    nameLow.includes('audiokiss') ||
    nameLow.includes('88 stereo') ||
    nameLow.includes('vallenata')
  );
}

/**
 * Coincidencia estricta para canales HBO (evita falsos positivos por subcadena
 * como "Khushboo" o "Neighbor").
 */
export function isHboChannel(ch: ChannelItem): boolean {
  if (isVodOrSeriesChannel(ch) || ch.category === 'adult') return false;
  const name = ch.name || '';
  const genre = ch.genre || '';
  const hboRegex = /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i;
  return hboRegex.test(name) || hboRegex.test(genre);
}

/**
 * Incluye todos los canales de Fútbol y Deportes (abiertos y deportivos de paga/premium).
 */
export function isFootballFolderChannel(ch: ChannelItem): boolean {
  if (isVodOrSeriesChannel(ch) || ch.category === 'adult') return false;
  const g = (ch.genre || '').toLowerCase();
  return (
    ch.category === 'football' ||
    g.includes('fútbol') ||
    g.includes('futbol') ||
    g.includes('deportes')
  );
}

/**
 * Canales Premium (TV privada, Cine/Series de paga, Documentales, Kids, Noticias/Música de paga)
 * excluyendo Fútbol/Deportes y excluyendo HBO (que tiene su propia carpeta).
 */
export function isPremiumNoFootballChannel(ch: ChannelItem): boolean {
  if (isVodOrSeriesChannel(ch) || ch.category === 'adult') return false;
  if (isHboChannel(ch) || isFootballFolderChannel(ch) || isMusicChannel(ch)) return false;
  return (
    ch.category === 'premium' ||
    ch.category === 'mexican_movies' ||
    ch.packageTier === 'intermedio' ||
    (ch.packageTier === 'super_premium_extra' && ch.category !== 'open')
  );
}

export function getChannelFolderKey(ch: ChannelItem): Exclude<ChannelFolderKey, 'all'> {
  if (ch.category === 'adult' || ch.packageTier === 'adult_extra') return 'adult';
  if (Boolean(ch.seasons && ch.seasons.length > 0) || ch.id.startsWith('ser-')) return 'series';
  if (isMusicChannel(ch)) return 'music';
  if (ch.mediaType === 'vod') return 'movies';
  if (isHboChannel(ch)) return 'hbo';
  if (isFootballFolderChannel(ch)) return 'football';
  if (isPremiumNoFootballChannel(ch)) return 'premium';
  return 'country';
}

export function getChannelFolderLabel(ch: ChannelItem): string {
  const key = getChannelFolderKey(ch);
  switch (key) {
    case 'football':
      return 'Fútbol (Incl. Premium)';
    case 'hbo':
      return 'HBO';
    case 'premium':
      return 'Canales Premium (Sin Fútbol)';
    case 'music': {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      return `Música y Radios · ${resolveCountryFlag(cc)} ${resolveCountryName(cc, ch.countryName)}`;
    }
    case 'movies': {
      const gen = (ch.genre || '').trim();
      if (gen === 'Películas Infantiles') return 'Películas Infantiles';
      if (gen === 'Cuentos Infantiles') return 'Cuentos Infantiles';
      return 'Películas VOD';
    }
    case 'series':
      return 'Series y Novelas';
    case 'adult':
      return 'Adultos +18 (Extra Aparte)';
    case 'country': {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      return `${resolveCountryFlag(cc)} ${resolveCountryName(cc, ch.countryName)}`;
    }
  }
}

export function getChannelM3uGroupTitle(ch: ChannelItem): string {
  const key = getChannelFolderKey(ch);
  const cleanGenre = (ch.genre || 'General').replace(/[\r\n,"]+/g, ' ').trim();
  switch (key) {
    case 'series':
      return `Carpeta Series & Novelas · ${cleanGenre}`;
    case 'music': {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      return `Carpeta Música & Radios · ${resolveCountryName(cc, ch.countryName)} (${cc})`;
    }
    case 'movies':
      if (cleanGenre === 'Películas Infantiles') return 'Carpeta Películas Infantiles';
      if (cleanGenre === 'Cuentos Infantiles') return 'Carpeta Cuentos Infantiles';
      return cleanGenre.startsWith('Pel')
        ? `Carpeta ${cleanGenre}`
        : `Carpeta Películas · ${cleanGenre}`;
    case 'adult':
      return 'Carpeta Adultos +18 (Extra)';
    case 'football':
      return 'Carpeta Fútbol (Incl. Premium)';
    case 'hbo':
      return 'Carpeta HBO';
    case 'premium':
      return 'Carpeta Canales Premium (Sin Fútbol)';
    case 'country': {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      return `Carpeta País · ${resolveCountryName(cc, ch.countryName)} (${cc})`;
    }
  }
}

export function matchesFolderFilter(
  ch: ChannelItem,
  folder: ChannelFolderKey,
  countryCode?: string
): boolean {
  if (folder === 'all') {
    if (countryCode && countryCode !== 'ALL') {
      return (ch.countryCode || 'INT').toUpperCase() === countryCode.toUpperCase();
    }
    return true;
  }
  if (folder === 'country') {
    if (isVodOrSeriesChannel(ch) || ch.category === 'adult') return false;
    if (countryCode && countryCode !== 'ALL') {
      return (ch.countryCode || 'INT').toUpperCase() === countryCode.toUpperCase();
    }
    return true;
  }
  if (folder === 'music') {
    if (!isMusicChannel(ch)) return false;
    if (countryCode && countryCode !== 'ALL') {
      return (ch.countryCode || 'INT').toUpperCase() === countryCode.toUpperCase();
    }
    return true;
  }
  return getChannelFolderKey(ch) === folder;
}

export function buildCountryFolderSummaries(channels: ChannelItem[]): CountryFolderSummary[] {
  const map = new Map<string, CountryFolderSummary>();
  for (const ch of channels) {
    if (!ch.isActive || isVodOrSeriesChannel(ch) || ch.category === 'adult') continue;
    const rawCc = (ch.countryCode || 'INT').toUpperCase();
    const cc = rawCc === 'UK' ? 'GB' : rawCc;
    let entry = map.get(cc);
    if (!entry) {
      entry = {
        code: cc,
        name: resolveCountryName(cc, ch.countryName),
        flag: resolveCountryFlag(cc),
        count: 0,
        openCount: 0,
        premiumCount: 0,
        footballCount: 0,
      };
      map.set(cc, entry);
    }
    entry.count += 1;
    if (isFootballFolderChannel(ch)) {
      entry.footballCount += 1;
    } else if (isPremiumNoFootballChannel(ch) || isHboChannel(ch)) {
      entry.premiumCount += 1;
    } else {
      entry.openCount += 1;
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
}

export function buildMusicCountryFolderSummaries(channels: ChannelItem[]): CountryFolderSummary[] {
  const map = new Map<string, CountryFolderSummary>();
  for (const ch of channels) {
    if (!ch.isActive || !isMusicChannel(ch)) continue;
    const rawCc = (ch.countryCode || 'INT').toUpperCase();
    const cc = rawCc === 'UK' ? 'GB' : rawCc;
    let entry = map.get(cc);
    if (!entry) {
      entry = {
        code: cc,
        name: resolveCountryName(cc, ch.countryName),
        flag: resolveCountryFlag(cc),
        count: 0,
        openCount: 0,
        premiumCount: 0,
        footballCount: 0,
      };
      map.set(cc, entry);
    }
    entry.count += 1;
    if (ch.mediaType === 'vod') {
      entry.openCount += 1;
    } else {
      entry.premiumCount += 1;
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
}

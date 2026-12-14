import { db, syncVerifiedSeedChannels } from './db.ts';
import { buildSeedChannels } from './seedChannels.ts';
import { COUNTRIES, type PackageTierTag, type WorldPackageItem } from '../types.ts';

const countryLookup = new Map(COUNTRIES.map((c) => [c.code, c]));
const canonicalCatalog = buildSeedChannels();
const canonicalScheduleMap = new Map(canonicalCatalog.map((c) => [c.id, c.schedule_time]));

const mapSeedToPackageChannel = (c: (typeof canonicalCatalog)[number]) => ({
  id: c.id,
  name: c.name,
  shortCode: c.short_code,
  countryCode: c.country_code,
  category: c.category,
  packageTier: c.package_tier,
  genre: c.genre,
  language: c.language,
  mediaType: c.media_type,
  quality: c.quality,
  currentProgram: c.current_program,
  nextProgram: c.next_program,
  accentColor: c.accent_color,
  streamUrl: c.stream_url,
});

const estandarCatalogCount = canonicalCatalog.filter(
  (c) =>
    c.package_tier === 'estandar' ||
    c.package_tier === 'super_premium_extra' ||
    c.package_tier === 'free_vod'
).length;
const clasicoCatalogCount = canonicalCatalog.filter(
  (c) =>
    c.package_tier === 'estandar' ||
    c.package_tier === 'intermedio' ||
    c.package_tier === 'super_premium_extra' ||
    c.package_tier === 'free_vod'
).length;
const premiumCatalogCount = canonicalCatalog.filter(
  (c) => c.package_tier !== 'adult_extra'
).length;
const freeVodCount = canonicalCatalog.filter(
  (c) => c.package_tier === 'free_vod' && (c.genre || '').toLowerCase() !== 'videos musicales'
).length;
const seriesItems = canonicalCatalog.filter(
  (c) => c.category !== 'adult' && c.seasons && c.seasons.length > 0
);
const seriesCount = seriesItems.length;
const totalEpisodesCount = seriesItems.reduce(
  (acc, s) => acc + (s.seasons || []).reduce((sa, sn) => sa + sn.episodes.length, 0),
  0
);
const freeMoviesCount = Math.max(0, freeVodCount - seriesCount);
const epsFormatted = totalEpisodesCount.toLocaleString('es-ES');
const adultExtraChannels = canonicalCatalog.filter((c) => c.package_tier === 'adult_extra');
const superPremiumExtraChannels = canonicalCatalog.filter(
  (c) => c.package_tier === 'super_premium_extra'
);

const sampleEstandar = canonicalCatalog
  .filter(
    (c) =>
      c.package_tier === 'estandar' &&
      !c.id.startsWith('std-4k-') &&
      !c.id.startsWith('std-sd-')
  )
  .slice(0, 12)
  .map(mapSeedToPackageChannel);

const sampleIntermedio = canonicalCatalog
  .filter(
    (c) =>
      c.package_tier === 'intermedio' &&
      !c.id.startsWith('int-hd-') &&
      !c.id.startsWith('int-sd-')
  )
  .slice(0, 14)
  .map(mapSeedToPackageChannel);

const samplePremium = canonicalCatalog
  .filter(
    (c) =>
      c.package_tier === 'premium' &&
      c.category === 'football' &&
      !c.id.startsWith('prm-hd-') &&
      !c.id.startsWith('prm-sd-')
  )
  .slice(0, 16)
  .map(mapSeedToPackageChannel);

export const WORLD_PACKAGES: WorldPackageItem[] = [
  {
    id: 'pkg-estandar',
    name: 'Paquete Standar',
    regionLabel: `TV Mundial Abierta + Paga Gratis + ${freeMoviesCount} Películas & ${seriesCount} Series (${epsFormatted} ep.)`,
    planTier: 'basico',
    hdCount: estandarCatalogCount,
    sdCount: 0,
    resolutionsLabel: '4K UHD · FHD · HD',
    description:
      `Incluye Señal Abierta Mundial por País, Noticias, Música, Kids y Canales de Paga Gratis. Además incluye GRATIS todas las ${freeMoviesCount} Películas y ${seriesCount} Series/Novelas completas (${epsFormatted} episodios).`,
    highlights: [
      `${estandarCatalogCount.toLocaleString('es-ES')} señales verificadas (Señal Abierta + Kids + Paga Gratis)`,
      'Organizado por País en TV en Vivo y por Género en Películas y Series',
      `INCLUYE GRATIS · Todas las ${freeMoviesCount} Películas y ${seriesCount} Series/Novelas completas (${epsFormatted} episodios)`,
    ],
    channelCount: estandarCatalogCount,
    channels: sampleEstandar,
  },
  {
    id: 'pkg-intermedio',
    name: 'Paquete Clásico',
    regionLabel: `Standar + TV Privada Cine, Series & Entretenimiento + ${freeMoviesCount} Películas & ${seriesCount} Series`,
    planTier: 'estandar',
    hdCount: clasicoCatalogCount,
    sdCount: 0,
    resolutionsLabel: '8K · 4K · FHD',
    description:
      `Suma a Standar toda la Televisión Privada (Cine & Series, Entretenimiento y Documentales & Ciencia) organizada por País + TODAS las ${freeMoviesCount} Películas y las ${seriesCount} Series/Novelas completas (${epsFormatted} episodios).`,
    highlights: [
      `${clasicoCatalogCount.toLocaleString('es-ES')} señales verificadas (Standar + TV Privada Cine, Entretenimiento y Documentales)`,
      'Organizado por País en TV en Vivo y por Género en Películas y Series',
      `INCLUYE GRATIS · Todas las ${freeMoviesCount} Películas y ${seriesCount} Series/Novelas completas (${epsFormatted} episodios)`,
    ],
    channelCount: clasicoCatalogCount,
    channels: sampleIntermedio,
  },
  {
    id: 'pkg-premium',
    name: 'Paquete Premium',
    regionLabel: `Catálogo Total Mundial + Fútbol Premium + ${freeMoviesCount} Películas & ${seriesCount} Series (${epsFormatted} ep.)`,
    planTier: 'full_futbol',
    hdCount: premiumCatalogCount,
    sdCount: 0,
    resolutionsLabel: '10K · 8K · 4K · FHD',
    description:
      `Incluye el catálogo total: todo Clásico + Fútbol & Deportes Premium mundial (Champions, Premier, LaLiga, Ligue 1, NBA, UFC) + TODAS las ${freeMoviesCount} Películas y las ${seriesCount} Series/Novelas completas (${epsFormatted} episodios).`,
    highlights: [
      `${premiumCatalogCount.toLocaleString('es-ES')} señales verificadas (Catálogo Total + Fútbol & Deportes Premium)`,
      'Organizado por País en TV en Vivo y por Género en Películas y Series',
      `INCLUYE GRATIS · Todas las ${freeMoviesCount} Películas y ${seriesCount} Series/Novelas completas (${epsFormatted} episodios)`,
    ],
    channelCount: premiumCatalogCount,
    channels: samplePremium,
  },
  {
    id: 'pkg-extra-super-premium',
    name: 'Paquete Extra · Super Premium (Gratis)',
    regionLabel: `${superPremiumExtraChannels.length} Canales de Paga 100% GRATIS · Servidor Pro Dedicado`,
    planTier: 'basico',
    isExtra: true,
    resolutionsLabel: '10K · 8K · 4K · Servidor Pro Dedicado',
    description:
      'Paquete adicional 100% GRATIS incluido en Standar, Clásico y Premium con canales de paga verificados.',
    highlights: [
      `${superPremiumExtraChannels.length} canales de paga 100% GRATIS con su propia señal en vivo y nombre oficial`,
      'Servidor Pro Dedicado con baja latencia',
      'Incluido automáticamente en Standar, Clásico y Premium',
    ],
    channelCount: superPremiumExtraChannels.length,
    channels: superPremiumExtraChannels.map(mapSeedToPackageChannel),
  },
  {
    id: 'pkg-extra-adultos',
    name: 'Suscripción Extra · Adultos +18 (Pago Aparte)',
    regionLabel: 'Suscripción Extra Adicional · No incluida en Standar, Clásico ni Premium',
    planTier: 'vip_total',
    isExtra: true,
    resolutionsLabel: 'Pago Aparte · 8K · 4K · PIN Opcional 4 Dígitos',
    description:
      'Suscripción extra adicional independiente de pago aparte (no incluida sin cargo en Standar, Clásico ni Premium). Habilita señales y títulos privados +18 con control PIN opcional.',
    highlights: [
      'Suscripción independiente de pago adicional sobre cualquier plan base',
      'Acceso privado a señales en vivo y títulos completos +18',
      'Control opcional con clave PIN de 4 dígitos',
    ],
    channelCount: adultExtraChannels.length,
    channels: adultExtraChannels.map(mapSeedToPackageChannel),
  },
];

export function getWorldPackages(): WorldPackageItem[] {
  return WORLD_PACKAGES;
}

export function installWorldPackageChannels(packageId: string): {
  pkg: WorldPackageItem;
  installedCount: number;
} {
  const pkg = WORLD_PACKAGES.find((p) => p.id === packageId);
  if (!pkg) {
    throw new Error('Paquete mundial no encontrado.');
  }

  let installedCount = syncVerifiedSeedChannels(false);

  const maxRow = db.prepare('SELECT MAX(channel_number) as maxNum FROM channels').get() as {
    maxNum: number | null;
  };
  let nextNum = Math.max(940, (maxRow.maxNum || 940) + 1);

const canonicalSeasonsMap = new Map(
  canonicalCatalog.map((c) => [c.id, JSON.stringify(c.seasons || [])])
);

const upsert = db.prepare(`
    INSERT INTO channels (
      id, channel_number, name, short_code, country_code, country_name,
      language, genre, spanish_translated, media_type, category, package_tier,
      quality, current_program, next_program, schedule_time, accent_color,
      logo_url, stream_url, seasons_json, is_active
    ) VALUES (
      @id, @channel_number, @name, @short_code, @country_code, @country_name,
      @language, @genre, @spanish_translated, @media_type, @category, @package_tier,
      @quality, @current_program, @next_program, @schedule_time, @accent_color,
      @logo_url, @stream_url, @seasons_json, 1
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      short_code = excluded.short_code,
      country_code = excluded.country_code,
      country_name = excluded.country_name,
      language = excluded.language,
      genre = excluded.genre,
      spanish_translated = excluded.spanish_translated,
      media_type = excluded.media_type,
      category = excluded.category,
      package_tier = excluded.package_tier,
      quality = excluded.quality,
      current_program = excluded.current_program,
      next_program = excluded.next_program,
      schedule_time = excluded.schedule_time,
      accent_color = excluded.accent_color,
      logo_url = CASE
        WHEN excluded.logo_url != '' THEN excluded.logo_url
        ELSE channels.logo_url
      END,
      stream_url = CASE
        WHEN excluded.stream_url != '' THEN excluded.stream_url
        ELSE channels.stream_url
      END,
      seasons_json = CASE
        WHEN excluded.seasons_json != '[]' THEN excluded.seasons_json
        ELSE channels.seasons_json
      END,
      is_active = 1
  `);

  const existingCheck = db.prepare('SELECT channel_number FROM channels WHERE id = ?');

  const tx = db.transaction(() => {
    for (const ch of pkg.channels) {
      const existing = existingCheck.get(ch.id) as { channel_number: number } | undefined;
      const chNum = existing ? existing.channel_number : nextNum++;
      const cInfo = countryLookup.get(ch.countryCode);
      const genre =
        ch.genre ||
        (ch.category === 'football'
          ? 'Fútbol'
          : ch.category === 'mexican_movies'
            ? 'Películas / Cable Cine'
            : ch.category === 'premium'
              ? 'Premium'
              : ch.category === 'adult'
                ? 'Adultos +18'
                : 'Señal Abierta');
      const language = ch.language || cInfo?.language || 'Español';
      const mediaType = ch.mediaType || 'live';
      const packageTier: PackageTierTag =
        ch.packageTier ||
        (ch.category === 'adult'
          ? 'adult_extra'
          : ch.category === 'football'
            ? 'premium'
            : mediaType === 'vod'
              ? 'free_vod'
              : pkg.id === 'pkg-intermedio'
                ? 'intermedio'
                : pkg.id === 'pkg-premium'
                  ? 'premium'
                  : 'estandar');
      const scheduleTime =
        canonicalScheduleMap.get(ch.id) ||
        (mediaType === 'vod' ? 'ESTRENO VOD' : 'EN VIVO · MUNDIAL');

      upsert.run({
        id: ch.id,
        channel_number: chNum,
        name: ch.name,
        short_code: ch.shortCode,
        country_code: ch.countryCode,
        country_name:
          cInfo?.name || (ch.countryCode === 'INT' ? 'Internacional' : ch.countryCode),
        language,
        genre,
        spanish_translated: 1,
        media_type: mediaType,
        category: ch.category,
        package_tier: packageTier,
        quality: ch.quality,
        current_program: ch.currentProgram,
        next_program: ch.nextProgram,
        schedule_time: scheduleTime,
        accent_color: ch.accentColor,
        logo_url: ch.logoUrl || '',
        stream_url: ch.streamUrl,
        seasons_json: canonicalSeasonsMap.get(ch.id) || '[]',
      });
      installedCount++;
    }
  });

  tx();
  return { pkg, installedCount };
}

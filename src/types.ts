export type CountryCode =
  | 'PE'
  | 'CL'
  | 'AR'
  | 'VE'
  | 'BO'
  | 'EC'
  | 'GT'
  | 'SV'
  | 'UY'
  | 'PY'
  | 'BR'
  | 'US'
  | 'ES'
  | 'FR'
  | 'CU'
  | 'MX'
  | 'CO'
  | 'GB'
  | 'DE'
  | 'IT'
  | 'PT'
  | 'CA'
  | 'JP'
  | 'KR'
  | 'CN'
  | 'IN'
  | 'RU'
  | 'TR'
  | 'AE'
  | 'AU'
  | 'NL'
  | 'SE'
  | 'CH'
  | 'PL'
  | 'GR'
  | 'IL'
  | 'EG'
  | 'ZA'
  | 'NG'
  | 'TH'
  | 'ID'
  | 'PH'
  | 'PR'
  | 'CR'
  | 'IE'
  | 'INT';

export interface CountryInfo {
  code: CountryCode;
  name: string;
  flag: string;
  region: string;
  language: string;
}

export const REGION_ORDER = [
  'Sudamérica',
  'Norteamérica',
  'Centroamérica',
  'Caribe',
  'Europa',
  'Europa / Asia',
  'Asia',
  'Medio Oriente',
  'África',
  'Oceanía',
] as const;

export type RegionName = (typeof REGION_ORDER)[number];

export const COUNTRIES: CountryInfo[] = [
  // Sudamérica
  { code: 'PE', name: 'Perú', flag: '🇵🇪', region: 'Sudamérica', language: 'Español' },
  { code: 'CL', name: 'Chile', flag: '🇨🇱', region: 'Sudamérica', language: 'Español' },
  { code: 'AR', name: 'Argentina', flag: '🇦🇷', region: 'Sudamérica', language: 'Español' },
  { code: 'CO', name: 'Colombia', flag: '🇨🇴', region: 'Sudamérica', language: 'Español' },
  { code: 'EC', name: 'Ecuador', flag: '🇪🇨', region: 'Sudamérica', language: 'Español' },
  { code: 'BO', name: 'Bolivia', flag: '🇧🇴', region: 'Sudamérica', language: 'Español' },
  { code: 'PY', name: 'Paraguay', flag: '🇵🇾', region: 'Sudamérica', language: 'Español' },
  { code: 'UY', name: 'Uruguay', flag: '🇺🇾', region: 'Sudamérica', language: 'Español' },
  { code: 'VE', name: 'Venezuela', flag: '🇻🇪', region: 'Sudamérica', language: 'Español' },
  { code: 'BR', name: 'Brasil', flag: '🇧🇷', region: 'Sudamérica', language: 'Portugués · Trad. Español' },
  // Norteamérica
  { code: 'MX', name: 'México', flag: '🇲🇽', region: 'Norteamérica', language: 'Español' },
  { code: 'US', name: 'Estados Unidos', flag: '🇺🇸', region: 'Norteamérica', language: 'Inglés · Trad. Español' },
  { code: 'CA', name: 'Canadá', flag: '🇨🇦', region: 'Norteamérica', language: 'Inglés/Francés · Trad. Español' },
  // Centroamérica
  { code: 'GT', name: 'Guatemala', flag: '🇬🇹', region: 'Centroamérica', language: 'Español' },
  { code: 'SV', name: 'El Salvador', flag: '🇸🇻', region: 'Centroamérica', language: 'Español' },
  { code: 'CR', name: 'Costa Rica', flag: '🇨🇷', region: 'Centroamérica', language: 'Español' },
  // Caribe
  { code: 'CU', name: 'Cuba', flag: '🇨🇺', region: 'Caribe', language: 'Español' },
  { code: 'PR', name: 'Puerto Rico', flag: '🇵🇷', region: 'Caribe', language: 'Español' },
  // Europa
  { code: 'ES', name: 'España', flag: '🇪🇸', region: 'Europa', language: 'Español' },
  { code: 'FR', name: 'Francia', flag: '🇫🇷', region: 'Europa', language: 'Francés · Trad. Español' },
  { code: 'GB', name: 'Reino Unido', flag: '🇬🇧', region: 'Europa', language: 'Inglés · Trad. Español' },
  { code: 'IE', name: 'Irlanda', flag: '🇮🇪', region: 'Europa', language: 'Inglés · Trad. Español' },
  { code: 'DE', name: 'Alemania', flag: '🇩🇪', region: 'Europa', language: 'Alemán · Trad. Español' },
  { code: 'IT', name: 'Italia', flag: '🇮🇹', region: 'Europa', language: 'Italiano · Trad. Español' },
  { code: 'PT', name: 'Portugal', flag: '🇵🇹', region: 'Europa', language: 'Portugués · Trad. Español' },
  { code: 'NL', name: 'Países Bajos', flag: '🇳🇱', region: 'Europa', language: 'Neerlandés · Trad. Español' },
  { code: 'SE', name: 'Suecia', flag: '🇸🇪', region: 'Europa', language: 'Sueco · Trad. Español' },
  { code: 'CH', name: 'Suiza', flag: '🇨🇭', region: 'Europa', language: 'Alemán/Francés · Trad. Español' },
  { code: 'PL', name: 'Polonia', flag: '🇵🇱', region: 'Europa', language: 'Polaco · Trad. Español' },
  { code: 'GR', name: 'Grecia', flag: '🇬🇷', region: 'Europa', language: 'Griego · Trad. Español' },
  // Europa / Asia
  { code: 'RU', name: 'Rusia', flag: '🇷🇺', region: 'Europa / Asia', language: 'Ruso · Trad. Español' },
  { code: 'TR', name: 'Turquía', flag: '🇹🇷', region: 'Europa / Asia', language: 'Turco · Trad. Español' },
  // Asia
  { code: 'JP', name: 'Japón', flag: '🇯🇵', region: 'Asia', language: 'Japonés · Trad. Español' },
  { code: 'KR', name: 'Corea del Sur', flag: '🇰🇷', region: 'Asia', language: 'Coreano · Trad. Español' },
  { code: 'CN', name: 'China', flag: '🇨🇳', region: 'Asia', language: 'Chino · Trad. Español' },
  { code: 'IN', name: 'India', flag: '🇮🇳', region: 'Asia', language: 'Hindi · Trad. Español' },
  { code: 'TH', name: 'Tailandia', flag: '🇹🇭', region: 'Asia', language: 'Tailandés · Trad. Español' },
  { code: 'ID', name: 'Indonesia', flag: '🇮🇩', region: 'Asia', language: 'Indonesio · Trad. Español' },
  { code: 'PH', name: 'Filipinas', flag: '🇵🇭', region: 'Asia', language: 'Filipino · Trad. Español' },
  // Medio Oriente
  { code: 'AE', name: 'Emiratos Árabes', flag: '🇦🇪', region: 'Medio Oriente', language: 'Árabe · Trad. Español' },
  { code: 'IL', name: 'Israel', flag: '🇮🇱', region: 'Medio Oriente', language: 'Hebreo · Trad. Español' },
  // África
  { code: 'EG', name: 'Egipto', flag: '🇪🇬', region: 'África', language: 'Árabe · Trad. Español' },
  { code: 'ZA', name: 'Sudáfrica', flag: '🇿🇦', region: 'África', language: 'Inglés · Trad. Español' },
  { code: 'NG', name: 'Nigeria', flag: '🇳🇬', region: 'África', language: 'Inglés · Trad. Español' },
  // Oceanía
  { code: 'AU', name: 'Australia', flag: '🇦🇺', region: 'Oceanía', language: 'Inglés · Trad. Español' },
];

export const CHANNEL_GENRES = [
  'Señal Abierta',
  'Premium',
  'Fútbol',
  'Infantil / Kids',
  'Cine en Español',
  'Estrenos 2026',
  'Películas Disney Premium',
  'Películas Netflix',
  'Películas Amazon Prime',
  'Películas Universal',
  'Películas Paramount+',
  'Películas en Estreno',
  'Series Narco',
  'Novelas Pasión',
  'Novelas Estelares',
  'Series Tortura y Crimen',
  'Series Depresión y Drama',
  'Series Muertes y Suspenso',
  'Películas / Cable Cine',
  'HBO & Cine Premium',
  'Estrenos Acción',
  'Estrenos Comedia',
  'Estrenos Terror',
  'Estrenos Drama',
  'Estrenos Ciencia Ficción',
  'Estrenos Animación',
  'Estrenos Romance',
  'Películas Infantiles',
  'Cuentos Infantiles',
  'Videos Musicales',
  'Noticias',
  'Documentales',
  'Música',
  'Entretenimiento',
  'Cine & Series de Paga',
  'Documentales & Cultura',
  'Deportes de Paga',
  'Infantil de Paga',
  'Música & Noticias',
  'Adultos +18',
  'Películas Adultos +18',
] as const;

export type ChannelGenre = (typeof CHANNEL_GENRES)[number];

export type PackageTierTag =
  | 'estandar'
  | 'intermedio'
  | 'premium'
  | 'free_vod'
  | 'adult_extra'
  | 'super_premium_extra';

export type ChannelCategory =
  | 'open'
  | 'premium'
  | 'football'
  | 'mexican_movies'
  | 'adult';

export type PlanTier = 'basico' | 'estandar' | 'full_futbol' | 'vip_total';

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  shortName: string;
  description: string;
  categories: ChannelCategory[];
}

export const PLAN_DEFINITIONS: Record<PlanTier, PlanDefinition> = {
  basico: {
    id: 'basico',
    name: 'Paquete Standar · TV Mundial Abierta + VOD & Música del Mundo',
    shortName: 'Standar',
    description:
      'TV en vivo de Señal Abierta Mundial por País (incl. Perú, Chile, Argentina, Colombia, México y España), Canales de Paga Gratis, Kids, Videos Musicales del Mundo por País + TODAS las Películas, Películas Infantiles, Cuentos Infantiles y Series/Novelas completas.',
    categories: ['open', 'mexican_movies'],
  },
  estandar: {
    id: 'estandar',
    name: 'Paquete Clásico · TV Privada, Cine, Series & Entretenimiento',
    shortName: 'Clásico',
    description:
      'Todo Standar + Televisión Privada y Premium (HBO, TNT Plus, Cinecanal, Star Channel, FX, Sony, AXN, Universal, Documentales y Kids) organizada por País + TODAS las Películas, Infantiles, Cuentos, Videos Musicales y Series/Novelas completas.',
    categories: ['open', 'premium', 'mexican_movies'],
  },
  full_futbol: {
    id: 'full_futbol',
    name: 'Paquete Premium · Catálogo Total Mundial & Fútbol Premium',
    shortName: 'Premium',
    description:
      'Catálogo completo en vivo: todo Clásico + Fútbol & Deportes Premium mundial (ESPN, Fox Sports, DSports, Tigo Sports, Champions, Premier, LaLiga y UFC) + TODAS las Películas, Películas Infantiles, Cuentos, Videos Musicales por País y Series/Novelas completas.',
    categories: ['open', 'premium', 'mexican_movies', 'football'],
  },
  vip_total: {
    id: 'vip_total',
    name: 'Paquete Premium + Suscripción Extra Adultos +18 (Pago Aparte)',
    shortName: 'Premium + Extra +18',
    description:
      'Catálogo completo Premium + Suscripción Extra Adicional de Adultos +18 (contratación independiente / pago aparte) con señales exclusivas +18 y películas reales con PIN opcional.',
    categories: ['open', 'premium', 'mexican_movies', 'football', 'adult'],
  },
};

export const PLAN_RANK: Record<PlanTier, number> = {
  basico: 1,
  estandar: 2,
  full_futbol: 3,
  vip_total: 4,
};

export interface SeriesEpisode {
  episodeNumber: number;
  title: string;
  duration?: string;
  durationMinutes?: number;
  synopsis?: string;
  streamUrl: string;
}

export interface SeriesSeason {
  seasonNumber: number;
  title: string;
  year?: string;
  episodes: SeriesEpisode[];
}

export type DemoDeviceType = 'smart_tv' | 'phone' | 'tv_box';

export interface IptvBrandOption {
  id: string;
  label: string;
  deviceType: DemoDeviceType;
  platform: string;
  recommendedApps: string[];
}

export const IPTV_DEVICE_BRANDS: IptvBrandOption[] = [
  { id: 'samsung', label: 'Samsung Smart TV (Tizen)', deviceType: 'smart_tv', platform: 'Tizen OS', recommendedApps: ['SS IPTV', 'OTTPlayer', 'Smart IPTV (SIPTV)', 'IPTV Smarters Pro'] },
  { id: 'lg', label: 'LG Smart TV (webOS)', deviceType: 'smart_tv', platform: 'webOS', recommendedApps: ['SS IPTV', 'Set IPTV', 'OTTPlayer', 'DuplexPlay'] },
  { id: 'philips', label: 'Philips Smart TV', deviceType: 'smart_tv', platform: 'Android TV / Saphi', recommendedApps: ['IPTV Smarters Pro', 'TiviMate', 'Televizo', 'SS IPTV'] },
  { id: 'xiaomi', label: 'Xiaomi TV / Mi Box / Stick', deviceType: 'tv_box', platform: 'Android TV / Google TV', recommendedApps: ['IPTV Smarters Pro', 'TiviMate', 'Televizo', 'OTT Navigator'] },
  { id: 'tcl', label: 'TCL Smart TV', deviceType: 'smart_tv', platform: 'Google TV / Roku TV', recommendedApps: ['IPTV Smarters Pro', 'TiviMate', 'OTTPlayer', 'SS IPTV'] },
  { id: 'masterg', label: 'Master-G Smart TV', deviceType: 'smart_tv', platform: 'Android TV / AOSP', recommendedApps: ['IPTV Smarters Pro', 'Televizo', 'SS IPTV', 'VLC'] },
  { id: 'hisense', label: 'Hisense Smart TV (VIDAA / Google)', deviceType: 'smart_tv', platform: 'VIDAA / Google TV', recommendedApps: ['SS IPTV', 'OTTPlayer', 'IPTV Smarters Pro', 'TiviMate'] },
  { id: 'sony', label: 'Sony Bravia Smart TV', deviceType: 'smart_tv', platform: 'Google TV / Android TV', recommendedApps: ['TiviMate', 'IPTV Smarters Pro', 'Televizo', 'Kodi'] },
  { id: 'android_phone', label: 'Teléfono Celular / Tablet Android', deviceType: 'phone', platform: 'Android Móvil', recommendedApps: ['IPTV Smarters Pro', 'Televizo', 'XCIPTV', 'OTT Navigator', 'VLC'] },
  { id: 'iphone_ipad', label: 'iPhone / iPad (iOS / iPadOS)', deviceType: 'phone', platform: 'iOS / Apple TV', recommendedApps: ['IPTV Smarters Pro', 'GSE Smart IPTV', 'OTTPlayer', 'VLC'] },
  { id: 'fire_roku_pc', label: 'Amazon Fire TV / Roku / PC', deviceType: 'tv_box', platform: 'FireOS / Windows / Mac', recommendedApps: ['TiviMate', 'IPTV Smarters Pro', 'OTTPlayer', 'Kodi', 'VLC'] },
];

export type IptvAppFolderGroup = 'm3u_no_pass' | 'xtream_api' | 'pc_web_player';

export interface IptvAppGuide {
  id: string;
  name: string;
  protocol: 'Xtream + M3U' | 'URL M3U / PIN' | 'URL M3U / XMLTV';
  requiresCredentials?: boolean;
  folderGroup?: IptvAppFolderGroup;
  portalUrl?: string;
  formats?: Array<'M3U' | 'M8U' | 'M3U8' | 'Xtream' | 'XMLTV'>;
  deviceTags?: string[];
  supportedPlatforms: string;
  steps: string[];
}

export const IPTV_SUPPORTED_APPS: IptvAppGuide[] = [
  {
    id: 'ss_iptv',
    name: 'SS IPTV',
    protocol: 'URL M3U / PIN',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://ss-iptv.com/users/playlist',
    formats: ['M3U', 'M8U', 'M3U8'],
    deviceTags: ['Samsung', 'LG', 'Philips', 'Hisense', 'Sony', 'Android TV'],
    supportedPlatforms: 'Samsung, LG, Philips, Hisense, Sony, Android TV',
    steps: [
      'SS IPTV NO pide usuario ni contraseña: solo requiere la URL directa .M3U (que ya incluye tu acceso) o subir el archivo .M3U.',
      'Abre SS IPTV en el TV -> Ajustes (engranaje) -> "Obtener código".',
      'Ingresa a ss-iptv.com/users/playlist desde el celular/PC, escribe el código del TV y pulsa "Agregar dispositivo".',
      'Ve a "Listas de reproducción externas" -> "Agregar artículo", pega directamente tu URL .M3U del servidor y guarda (o usa "Abrir archivo" si descargaste el .M3U).',
      'Pulsa Actualizar dentro de SS IPTV en el TV para ver TV en vivo, películas, deportes y series.',
    ],
  },
  {
    id: 'iptv_smarters',
    name: 'IPTV Smarters Pro',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Android Móvil', 'Android TV', 'Samsung', 'LG', 'iPhone / Apple', 'Fire TV'],
    supportedPlatforms: 'Android Celular, Android TV, Samsung, LG, iPhone, Fire TV',
    steps: [
      'Abre IPTV Smarters Pro y selecciona "Iniciar sesión con Xtream Codes API" (o "Cargar tu lista / URL M3U").',
      'Ingresa la URL del Servidor, Usuario (Código TV) y Contraseña (Clave IPTV) generados para el cliente.',
      'Presiona "Agregar usuario": cargará TV en Vivo, Películas y Series por Temporadas automáticamente.',
    ],
  },
  {
    id: 'smarters_lite',
    name: 'Smarters Player Lite',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'XMLTV'],
    deviceTags: ['iPhone / Apple', 'PC / Mac'],
    supportedPlatforms: 'iPhone, iPad, Apple TV, Mac (macOS)',
    steps: [
      'Descarga Smarters Player Lite desde App Store en iPhone, iPad o Apple TV.',
      'Elige "Login with Xtream Codes API" e ingresa Nombre, Usuario, Clave y URL del Servidor.',
      'También permite cargar directamente la URL .M3U / .M3U8 desde "Load Your Playlist or File/URL".',
    ],
  },
  {
    id: 'tivimate',
    name: 'TiviMate',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Android TV', 'Fire TV'],
    supportedPlatforms: 'Android TV, Xiaomi Mi Box, TCL, Sony, Fire TV',
    steps: [
      'Abre TiviMate -> "Agregar lista de reproducción" -> elige "Xtream Codes" o "Lista de reproducción M3U".',
      'Pega la URL M3U (o Servidor + Código TV + Clave IPTV) y luego agrega la URL XMLTV EPG para ver la guía de programación.',
    ],
  },
  {
    id: 'televizo',
    name: 'Televizo',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Android Móvil', 'Android TV'],
    supportedPlatforms: 'Celular Android, Tablet, Master-G, Philips, Xiaomi',
    steps: [
      'En Televizo pulsa "+" -> "Nueva lista de reproducción M3U" o "Xtream Codes".',
      'Ingresa la URL M3U válida o los datos Xtream (Servidor + Usuario + Contraseña).',
    ],
  },
  {
    id: 'ottplayer',
    name: 'OTTPlayer',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://ottplayer.tv',
    formats: ['M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Samsung', 'LG', 'Hisense / Roku', 'iPhone / Apple', 'PC / Mac'],
    supportedPlatforms: 'Samsung, LG, Hisense, Roku, iPhone, Windows',
    steps: [
      'OTTPlayer NO pide usuario ni contraseña de servidor: funciona directamente con la URL .M3U o archivo .M3U.',
      'Crea/abre tu cuenta en ottplayer.tv -> "Playlists" -> pega la URL .M3U del servidor y guarda.',
      'Vincula el televisor o teléfono en la app OTTPlayer y actualiza para ver todos los grupos por país.',
    ],
  },
  {
    id: 'siptv',
    name: 'Smart IPTV (SIPTV)',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://siptv.app/mylist',
    formats: ['M3U', 'M3U8', 'XMLTV'],
    deviceTags: ['Samsung', 'LG', 'Android TV'],
    supportedPlatforms: 'Samsung Tizen, LG webOS, Android TV',
    steps: [
      'Smart IPTV NO pide usuario ni contraseña: carga únicamente la URL .M3U + EPG asociada a tu MAC.',
      'Abre Smart IPTV en el TV, anota la dirección MAC, entra a siptv.app/mylist y pega la URL .M3U + URL XMLTV EPG.',
    ],
  },
  {
    id: 'set_iptv',
    name: 'Set IPTV',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    portalUrl: 'https://cms.setsystems.com',
    formats: ['Xtream', 'M3U', 'M8U'],
    deviceTags: ['LG', 'Samsung', 'Android TV'],
    supportedPlatforms: 'LG webOS, Samsung Tizen, Android TV',
    steps: [
      'Abre Set IPTV en el TV para ver su TV ID / MAC y entra a cms.setsystems.com.',
      'Carga la lista con URL M3U o Xtream Portal (Servidor + Código TV + Clave IPTV) y reinicia la app.',
    ],
  },
  {
    id: 'ott_navigator',
    name: 'OTT Navigator',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Android Móvil', 'Android TV', 'Fire TV'],
    supportedPlatforms: 'Android Celular, Android TV, Xiaomi, Fire TV',
    steps: [
      'Configuración -> Proveedor -> Agregar Proveedor -> Xtream Codes o Lista de reproducción M3U.',
      'Pega Servidor + Código TV + Clave IPTV o la URL M3U para cargar canales y VOD.',
    ],
  },
  {
    id: 'xciptv',
    name: 'XCIPTV Player',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'XMLTV'],
    deviceTags: ['Android Móvil', 'Android TV', 'Fire TV'],
    supportedPlatforms: 'Celular Android, Android TV, TV Box, Fire TV',
    steps: [
      'Abre XCIPTV e ingresa directamente Servidor, Usuario (Código TV) y Clave IPTV.',
      'Pulsa Sign In para sincronizar canales en vivo, películas y series con temporadas.',
    ],
  },
  {
    id: 'duplex_play',
    name: 'DuplexPlay / SmartOne',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://smartone-iptv.com/plugin/smart_one/main_generate',
    formats: ['M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Samsung', 'LG', 'Hisense / Roku', 'Android TV'],
    supportedPlatforms: 'Samsung, LG, Hisense, Xbox, Android TV',
    steps: [
      'DuplexPlay / SmartOne NO pide usuario ni contraseña: usa directamente el enlace .M3U desde su portal web.',
      'Anota el Device ID y Device Key en pantalla, ingresa a su portal web, pega la URL .M3U y pulsa Save.',
    ],
  },
  {
    id: 'ibo_player',
    name: 'IBO Player / Bob Player / Vu',
    protocol: 'URL M3U / PIN',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://iboplayer.com/device/login',
    formats: ['M3U', 'M8U', 'Xtream', 'XMLTV'],
    deviceTags: ['Samsung', 'LG', 'Hisense / Roku', 'Android TV', 'iPhone / Apple'],
    supportedPlatforms: 'Samsung Tizen, LG webOS, Roku, Apple TV, Android TV',
    steps: [
      'IBO Player / Bob Player NO pide usuario en el TV: vinculas la lista desde iboplayer.com con la MAC y Device Key del televisor.',
      'Pulsa "Add Playlist", pega directamente la URL .M3U del servidor (o activa Xtream) y reinicia la app en el TV.',
    ],
  },
  {
    id: 'net_iptv',
    name: 'Net IPTV',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://netiptv.eu/Upload',
    formats: ['M3U', 'M3U8'],
    deviceTags: ['Samsung', 'LG', 'Android TV'],
    supportedPlatforms: 'Samsung Tizen, LG webOS, Android TV',
    steps: [
      'Net IPTV NO pide usuario ni contraseña en el servidor: sube tu URL .M3U usando la dirección MAC en netiptv.eu/Upload.',
      'Ingresa la MAC del TV, pega la URL .M3U del servidor en "Add List" y actualiza la app en el televisor.',
    ],
  },
  {
    id: 'flix_iptv',
    name: 'Flix IPTV',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://flixiptv.eu/mylist',
    formats: ['M3U', 'M8U', 'XMLTV'],
    deviceTags: ['Samsung', 'LG', 'Android TV', 'iPhone / Apple'],
    supportedPlatforms: 'Samsung Tizen, LG webOS, Android TV, Apple TV',
    steps: [
      'Flix IPTV funciona directamente pegando la URL .M3U asociada a la MAC del TV en flixiptv.eu/mylist.',
      'No requiere ingresar usuario ni contraseña dentro del televisor; solo recarga la app después de guardar.',
    ],
  },
  {
    id: 'room_iptv',
    name: 'Room IPTV',
    protocol: 'URL M3U / PIN',
    requiresCredentials: false,
    folderGroup: 'm3u_no_pass',
    portalUrl: 'https://manage.roomiptv.com',
    formats: ['M3U', 'M3U8'],
    deviceTags: ['Samsung', 'LG', 'Hisense / Roku', 'Android TV'],
    supportedPlatforms: 'LG webOS, Samsung Tizen, VIDAA, Android TV',
    steps: [
      'Abre Room IPTV en el televisor para obtener la MAC / ID y entra a manage.roomiptv.com.',
      'Pega directamente la URL .M3U pública sin usuario ni contraseña y reinicia Room IPTV.',
    ],
  },
  {
    id: 'gse_smart_iptv',
    name: 'GSE Smart IPTV',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'M3U8', 'XMLTV'],
    deviceTags: ['iPhone / Apple', 'Android Móvil', 'PC / Mac'],
    supportedPlatforms: 'iPhone, iPad, Apple TV, Android, macOS',
    steps: [
      'Abre GSE Smart IPTV -> "Xtream Codes API" (o "Listas Remotas M3U").',
      'Ingresa Servidor, Usuario y Clave IPTV (o pega directo la URL .M3U) para sincronizar TV, Películas y Series.',
    ],
  },
  {
    id: 'nanomid_player',
    name: 'Nanomid Player',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    portalUrl: 'https://nanomid.com/player',
    formats: ['Xtream', 'M3U', 'XMLTV'],
    deviceTags: ['Samsung', 'LG', 'Android TV'],
    supportedPlatforms: 'Samsung, LG, Android TV, Fire TV',
    steps: [
      'Abre Nanomid Player -> genera el código OTP e ingresa en nanomid.com/player (o inicia directo con Xtream API).',
      'Agrega la lista con Servidor + Usuario + Clave o URL .M3U pública.',
    ],
  },
  {
    id: 'nine_xtream',
    name: '9Xtream / IPTV Stream Player',
    protocol: 'Xtream + M3U',
    requiresCredentials: true,
    folderGroup: 'xtream_api',
    formats: ['Xtream', 'M3U', 'XMLTV'],
    deviceTags: ['Android Móvil', 'Android TV', 'Fire TV'],
    supportedPlatforms: 'Android Celular, Android TV, TV Box, Fire TV',
    steps: [
      'Abre 9Xtream -> elige "Xtream Codes" e ingresa Servidor, Usuario y Contraseña del cliente.',
      'Permite reproducir TV en vivo, descarga de VOD y guía EPG en móvil o TV Box.',
    ],
  },
  {
    id: 'kodi_vlc',
    name: 'Kodi / VLC Media Player',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'pc_web_player',
    formats: ['M3U', 'M8U', 'M3U8', 'XMLTV'],
    deviceTags: ['PC / Mac', 'Android Móvil', 'Android TV', 'iPhone / Apple'],
    supportedPlatforms: 'PC, Mac, Android, iPhone, Linux, Master-G',
    steps: [
      'Kodi y VLC NO piden usuario ni contraseña: pega directamente la URL .M3U o abre el archivo .M3U descargado.',
      'En VLC: Medio -> Abrir ubicación de red -> pega la URL .M3U / .M8U y pulsa Reproducir (Ctrl+L muestra los canales).',
    ],
  },
  {
    id: 'potplayer_web_pwa',
    name: 'PotPlayer / MPV / Web PWA GlobalVision',
    protocol: 'URL M3U / XMLTV',
    requiresCredentials: false,
    folderGroup: 'pc_web_player',
    formats: ['M3U', 'M8U', 'M3U8'],
    deviceTags: ['PC / Mac', 'Android Móvil', 'iPhone / Apple'],
    supportedPlatforms: 'Windows (PotPlayer/MPV), Linux, Navegador Web & PWA Instalable',
    steps: [
      'En Windows/Linux con PotPlayer o MPV: arrastra el archivo .M3U descargado o pega la URL .M3U directa.',
      'También los clientes pueden abrir la web de tu servidor desde cualquier navegador o instalar la PWA en celular/PC con su correo y clave web.',
    ],
  },
];

export function appRequiresSeparateCredentials(appName?: string): boolean {
  const clean = (appName || '').trim().toLowerCase();
  if (!clean) return false;
  const matched =
    IPTV_SUPPORTED_APPS.find((a) => a.name.toLowerCase() === clean) ||
    IPTV_SUPPORTED_APPS.find((a) => a.name.toLowerCase().includes(clean));
  if (!matched) return true;
  return matched.requiresCredentials ?? matched.protocol === 'Xtream + M3U';
}

export interface ChannelItem {
  id: string;
  channelNumber: number;
  name: string;
  shortCode: string;
  countryCode: CountryCode;
  countryName?: string;
  region?: string;
  language?: string;
  genre?: string;
  spanishTranslated?: boolean;
  mediaType?: 'live' | 'vod';
  category: ChannelCategory;
  packageTier?: PackageTierTag;
  quality: '10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD';
  currentProgram: string;
  nextProgram: string;
  scheduleTime: string;
  accentColor: string;
  logoUrl?: string;
  streamUrl: string;
  isActive: boolean;
  isFavorite?: boolean;
  isFreeWithAnyPlan?: boolean;
  lockedByPlan?: boolean;
  requiredPlan?: PlanTier;
  proServerNode?: string;
  sourceLabel?: string;
  assignedAt?: string;
  durationMinutes?: number;
  durationLabel?: string;
  seasons?: SeriesSeason[];
}

export type AccountDeviceScope = 'tv' | 'mobile_pc';

export interface ResellerCreditPack {
  id: 'pack_10' | 'pack_25' | 'pack_50';
  name: string;
  baseCredits: number;
  bonusCredits: number;
  totalCredits: number;
  priceAmount: number;
  priceLabel: string;
  description: string;
}

export const RESELLER_CREDIT_PACKS: ResellerCreditPack[] = [
  {
    id: 'pack_10',
    name: 'Pack 10 Créditos + 3 Extras',
    baseCredits: 10,
    bonusCredits: 3,
    totalCredits: 13,
    priceAmount: 10000,
    priceLabel: '$10.000',
    description: '10 créditos en $10.000 y se agregan 3 créditos extras (13 créditos totales sin vencimiento).',
  },
  {
    id: 'pack_25',
    name: 'Pack 25 Créditos + 5 Extras',
    baseCredits: 25,
    bonusCredits: 5,
    totalCredits: 30,
    priceAmount: 25000,
    priceLabel: '$25.000',
    description: '25 créditos en $25.000 y se agregan 5 créditos extras (30 créditos totales sin vencimiento).',
  },
  {
    id: 'pack_50',
    name: 'Pack 50 Créditos + 10 Extras',
    baseCredits: 50,
    bonusCredits: 10,
    totalCredits: 60,
    priceAmount: 50000,
    priceLabel: '$50.000',
    description: '50 créditos en $50.000 más 10 créditos extras (60 créditos totales sin vencimiento).',
  },
];

export interface UserProfile {
  id: string;
  email: string;
  recoveryEmail: string;
  name: string;
  authProvider: 'email' | 'google' | 'both';
  role: 'admin' | 'reseller' | 'user';
  serviceEnabled: boolean;
  adultEnabled: boolean;
  superPremiumEnabled?: boolean;
  planTier: PlanTier;
  requestedPlan?: PlanTier | null;
  requestedPackages?: string[];
  activeChannelsCount?: number;
  loadedPackageIds?: string[];
  loadedPackages?: Array<{ name: string; channelCount: number }>;
  iptvCode?: string;
  iptvKey?: string;
  hasPin: boolean;
  isDemo?: boolean;
  demoExpiresAt?: string | null;
  demoDeviceType?: DemoDeviceType | null;
  demoBrand?: string | null;
  demoApp?: string | null;
  resellerSlug?: string | null;
  resellerCredits?: number;
  createdByResellerId?: string | null;
  serviceExpiresAt?: string | null;
  accountDeviceScope?: AccountDeviceScope | null;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface ResellerSummary extends UserProfile {
  loginUrl: string;
  activeClientsCount: number;
  expiredClientsCount: number;
  demosCount: number;
  pendingOrdersCount: number;
}

export interface ResellerCreditOrder {
  id: string;
  resellerId: string;
  resellerName?: string;
  resellerEmail?: string;
  packId: string;
  baseCredits: number;
  bonusCredits: number;
  totalCredits: number;
  priceAmount: number;
  status: 'pending' | 'approved' | 'rejected';
  paymentNote: string;
  createdAt: string;
  approvedAt: string | null;
}

export interface ResellerCreditLedgerItem {
  id: string;
  resellerId: string;
  delta: number;
  balanceAfter: number;
  actionType: string;
  targetUserId: string | null;
  targetUserEmail: string | null;
  description: string;
  createdAt: string;
}

export type DemoDurationUnit = 'minutes' | 'hours' | 'days' | 'months' | 'years';

export interface CreatedDemoCredentials {
  email: string;
  password: string;
  expiresAt: string;
  durationLabel: string;
  planName: string;
  deviceType?: DemoDeviceType;
  brand?: string;
  appName?: string;
  deviceIdentifier?: string;
  iptvCode?: string;
  iptvKey?: string;
  serverUrl?: string;
  m3uUrl?: string;
  m8uUrl?: string;
  m3u8Url?: string;
  xmltvUrl?: string;
  setupSteps?: string[];
  deviceScope?: AccountDeviceScope;
}

export interface IptvDeviceItem {
  id: string;
  userId: string;
  deviceName: string;
  brand: string;
  appName: string;
  deviceIdentifier: string;
  filterGenre: string;
  filterCountry: string;
  lastSyncAt: string | null;
  status: string;
  createdAt: string;
}

export interface WorldPackageChannelSpec {
  id: string;
  name: string;
  shortCode: string;
  countryCode: CountryCode;
  category: ChannelCategory;
  packageTier?: PackageTierTag;
  genre?: string;
  language?: string;
  mediaType?: 'live' | 'vod';
  quality: '10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD';
  currentProgram: string;
  nextProgram: string;
  accentColor: string;
  logoUrl?: string;
  streamUrl: string;
}

export interface WorldPackageItem {
  id: string;
  name: string;
  regionLabel: string;
  planTier: PlanTier;
  isExtra?: boolean;
  hdCount?: number;
  sdCount?: number;
  resolutionsLabel?: string;
  description: string;
  highlights: string[];
  channelCount: number;
  channels: WorldPackageChannelSpec[];
}

export interface EmailLogItem {
  id: string;
  recipientEmail: string;
  subject: string;
  status: string;
  info: string;
  createdAt: string;
}

export interface PluginItem {
  id: string;
  name: string;
  pluginType: 'codec' | 'audio_eq' | 'proxy' | 'm3u_importer' | 'pip';
  description: string;
  sourceUrl: string;
  enabled: boolean;
  createdAt: string;
}

export interface ChannelSupportTicket {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  channelId: string | null;
  channelName: string;
  issueType: string;
  description: string;
  status: 'open' | 'resolved';
  adminNote: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ProServerInfo {
  enabled: boolean;
  nodeName: string;
  protocol: string;
  proProxyUrl: string;
  channelSignature: string;
}

export interface ChannelFeedResponse {
  channel: ChannelItem;
  playbackMode: 'hls' | 'video' | 'broadcast_av';
  streamUrl: string;
  proxyStreamUrl: string;
  streamToken: string;
  proServer?: ProServerInfo;
  broadcastMeta: {
    baseFreqHz: number;
    tempoBpm: number;
    genre: string;
  };
}

export interface PackageM3uVerificationItem {
  packageId: string;
  name: string;
  planTier: PlanTier;
  isExtra?: boolean;
  ok: boolean;
  statusLabel: 'OK · Conectado al Servidor' | 'Bloqueado en Plan' | 'Sin Señales';
  channelCount: number;
  m3uValid: boolean;
  serverRelayOk: boolean;
  m3uUrl: string;
  m3uServerUrl: string;
  sampleTitles: string[];
}

export interface ListaPackageM3uVerificationItem {
  paquete: ClientePaqueteTier;
  label?: string;
  ok: boolean;
  channelCount: number;
  m3uValid: boolean;
  listaUrl: string;
  listaM8uUrl?: string;
  listaServerUrl: string;
}

export interface PackageM3uVerificationReport {
  ok: boolean;
  serverConnected: boolean;
  serverName: string;
  proServerOnline: boolean;
  checkedAt: string;
  latencyMs: number;
  totalVerifiedPackages: number;
  okPackagesCount: number;
  targetAccount?: {
    id: string;
    name: string;
    type: 'user' | 'iptv_client';
    iptvCode: string;
    active: boolean;
  };
  packages: PackageM3uVerificationItem[];
  listaPackages: ListaPackageM3uVerificationItem[];
  approvedUser?: UserProfile;
}

export type ClientePaqueteTier = 'Standar' | 'Clasico' | 'Premium' | 'Basico' | 'Full' | 'Deportes';

export type ResellerDurationDays = 30 | 90 | 180 | 365;

export const RESELLER_DURATION_OPTIONS: Array<{
  days: ResellerDurationDays;
  label: string;
  shortLabel: string;
}> = [
  { days: 30, label: '1 Mes (30 días)', shortLabel: '1 Mes · 30d' },
  { days: 90, label: '3 Meses (90 días)', shortLabel: '3 Meses · 90d' },
  { days: 180, label: '6 Meses (180 días)', shortLabel: '6 Meses · 180d' },
  { days: 365, label: '12 Meses (365 días)', shortLabel: '12 Meses · 365d' },
];

export interface ResellerCustomPackage {
  id: string;
  ownerUid: string;
  ownerName?: string;
  resellerSlug?: string;
  nombre: string;
  descripcion: string;
  precio: number;
  dias: number;
  paqueteBase: ClientePaqueteTier;
  creditos: number;
  canales: string[];
  activo: boolean;
  createdAt?: string;
  updatedAt?: string;
}


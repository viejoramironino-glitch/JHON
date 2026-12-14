import {
  COUNTRIES,
  type ChannelCategory,
  type CountryCode,
  type PackageTierTag,
  type SeriesSeason,
} from '../types.ts';
import {
  REAL_ADULT_MOVIES,
  REAL_FREE_MOVIES,
  REAL_SERIES_NOVELAS,
} from './realVodData.ts';

export interface SeedChannel {
  id: string;
  channel_number: number;
  name: string;
  short_code: string;
  country_code: CountryCode;
  country_name: string;
  language: string;
  genre: string;
  spanish_translated: number;
  media_type: 'live' | 'vod';
  category: ChannelCategory;
  package_tier: PackageTierTag;
  quality: '10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD';
  current_program: string;
  next_program: string;
  schedule_time: string;
  accent_color: string;
  logo_url?: string;
  stream_url: string;
  is_active: number;
  duration_minutes?: number;
  duration_label?: string;
  seasons?: SeriesSeason[];
}

export function formatMovieDurationHuman(totalMins: number): string {
  const mins = Math.max(1, Math.trunc(Number(totalMins) || 90));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${mins} min (${h}h ${String(m).padStart(2, '0')}m)` : `${mins} min (${h}h)`;
}

// Flagship Kids / Infantil Channels — estrictamente sin superponer un canal sobre otro
export const KIDS_CHANNELS: Array<{
  id: string;
  name: string;
  code: string;
  country: CountryCode;
  prog: string;
  next: string;
  color: string;
  stream: string;
}> = [
  { id: 'kids-cn', name: 'Cartoon Network Latinoamérica HD', code: 'CN', country: 'AR', prog: 'Hora de Aventura · Audio Español', next: 'El Increíble Mundo de Gumball', color: '#0F172A', stream: 'https://cdnbarinas.tvzamora.com/cartoon_network/index.m3u8' },
  { id: 'kids-dkids', name: 'Discovery Kids Latinoamérica HD', code: 'DKIDS', country: 'CL', prog: 'Peppa Pig & Aventuras Preescolares', next: 'Mini Beat Power Rockers', color: '#0284C7', stream: 'http://38.224.231.176:8000/play/a01j/index.m3u8' },
  { id: 'kids-disney', name: 'Disney Channel Latinoamérica HD', code: 'DSNY', country: 'AR', prog: 'Phineas y Ferb · Español Latino', next: 'Miraculous: Las Aventuras de Ladybug', color: '#1D4ED8', stream: 'http://15.204.246.24:8080/DisneyHD/index.m3u8' },
  { id: 'kids-djr', name: 'Disney Junior Latinoamérica', code: 'DJR', country: 'AR', prog: 'La Casa de Mickey Mouse', next: 'Bluey en Español', color: '#E11D48', stream: '' },
  { id: 'kids-nick', name: 'Nickelodeon Latinoamérica HD', code: 'NICK', country: 'PE', prog: 'Bob Esponja · Maratón Español', next: 'The Loud House', color: '#EA580C', stream: 'https://jmp2.uk/plu-5ca673e0d0bd6c2689c94ce3.m3u8' },
  { id: 'kids-nickjr', name: 'Nick Jr. Latinoamérica', code: 'NCKJR', country: 'PE', prog: 'PAW Patrol: Patrulla de Cachorros', next: 'Blaze y los Monster Machines', color: '#F97316', stream: 'https://streaming.onnethn.com/NICK_JR/playlist.m3u8' },
  { id: 'kids-cartoonito', name: 'Cartoonito Latinoamérica', code: 'CRTN', country: 'MX', prog: 'Looney Tunes Bugs Bunny Builders', next: 'Batwheels en Español', color: '#7C3AED', stream: 'https://boing.akamaized.net/6380673432112/eu-central-1/6284318116001/eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJob3N0Ijoib3dwbnN1LmVncmVzcy5haGc3NmwiLCJhY2NvdW50X2lkIjoiNjI4NDMxODExNjAwMSIsImVobiI6ImJvaW5nLmFrYW1haXplZC5uZXQiLCJpc3MiOiJibGl2ZS1wbGF5YmFjay1zb3VyY2UtYXBpIiwic3ViIjoicGF0aG1hcHRva2VuIiwiYXVkIjpbIjYyODQzMTgxMTYwMDEiXSwianRpIjoiNjM4MDY3MzQzMjExMiJ9.WACYETOZxZYmZHRpxwRrATxVZQBdSoeaWdfhtLKx1kI/playlist-hls.m3u8' },
  { id: 'kids-natgeo', name: 'Nat Geo Kids HD', code: 'NGKID', country: 'CL', prog: 'Exploradores del Mundo Animal', next: 'Ciencia Divertida', color: '#CA8A04', stream: '' },
  { id: 'kids-babytv', name: 'BabyTV Español', code: 'BABY', country: 'ES', prog: 'Canciones y Colores Tempranos', next: 'Buenas Noches Bebé', color: '#059669', stream: '' },
  { id: 'kids-dreamworks', name: 'DreamWorks Channel Español', code: 'DWRKS', country: 'US', prog: 'Kung Fu Panda & Cómo Entrenar a tu Dragón', next: 'Los Pingüinos de Madagascar', color: '#0369A1', stream: '' },
  { id: 'kids-clan', name: 'Clan TV Kids RTVE', code: 'CLAN', country: 'ES', prog: 'Series Infantiles y Juveniles', next: 'Animación Educativa', color: '#2563EB', stream: 'https://lge-lgla2.otteravision.com/lge/lgcla/lgcla.m3u8' },
  { id: 'kids-etc', name: 'ETC TV Anime & Kids Chile', code: 'ETC', country: 'CL', prog: 'Anime Clásico Traducido al Español', next: 'Zona Gamer & Comics', color: '#9333EA', stream: '' },
  { id: 'kids-ipe', name: 'Canal IPe Infantil Perú', code: 'IPE', country: 'PE', prog: 'Chicos IPe y Cuentos Peruanos', next: 'Ciencia para Niños', color: '#DC2626', stream: '' },
  { id: 'kids-pakapaka', name: 'Pakapaka Infantil Argentina', code: 'PKPK', country: 'AR', prog: 'Zamba y Aventuras Infantiles', next: 'Cuentos del Sur', color: '#0EA5E9', stream: '' },
  { id: 'kids-tooncast', name: 'Tooncast Clásicos', code: 'TOON', country: 'MX', prog: 'Tom y Jerry, Scooby-Doo y Los Picapiedra', next: 'Clásicos Hanna-Barbera', color: '#B45309', stream: '' },
  { id: 'kids-13kids', name: '13 Kids Chile HD', code: '13KID', country: 'CL', prog: 'Series Infantiles y Educativas Canal 13', next: 'Cuentos y Aventuras Kids', color: '#EA580C', stream: 'https://origin.dpsgo.com/ssai/event/LhHrVtyeQkKZ-Ye_xEU75g/master.m3u8' },
  { id: 'kids-nicktoons', name: 'Nicktoons Animación HD', code: 'NCKT', country: 'US', prog: 'Danny Phantom, Jimmy Neutrón & Avatar', next: 'Maratón Nicktoons', color: '#F97316', stream: '' },
  { id: 'kids-nickjr-pluto', name: 'Nick Jr. Pluto Kids', code: 'NCKJP', country: 'US', prog: 'Dora la Exploradora & Bubble Guppies', next: 'Juegos Preescolares', color: '#FB923C', stream: 'https://jmp2.uk/plu-5ca6748a37b88b269472dad9.m3u8' },
  { id: 'kids-tooncast-sa', name: 'Tooncast Sudamérica', code: 'TOONS', country: 'PE', prog: 'Clásicos Animados 24 Horas', next: 'Dexter y Las Chicas Superpoderosas', color: '#D97706', stream: '' },
  { id: 'kids-disney-mx', name: 'Disney Channel México HD', code: 'DSNYM', country: 'MX', prog: 'Series Originales Disney y Películas', next: 'Estreno Familiar', color: '#2563EB', stream: '' },
  { id: 'kids-dkids-co', name: 'Discovery Kids Colombia HD', code: 'DKCOL', country: 'CO', prog: 'Aventuras Infantiles en Español', next: 'Programación Educativa', color: '#0EA5E9', stream: 'http://38.134.250.110:8000/play/a003/index.m3u8' },
];

// Cable de Películas Lineales + Catálogo de Películas con Nombre Propio por Género (VOD Estrenos)
export const CABLE_AND_PREMIERE_MOVIES: Array<{
  id: string;
  name: string;
  code: string;
  country: CountryCode;
  genre: string;
  mediaType: 'live' | 'vod';
  prog: string;
  next: string;
  color: string;
  stream: string;
  mins?: number;
}> = [
  // Cable de Películas Lineales & DirecTV Cine (cada canal conserva su señal propia, nunca otro canal encima)
  { id: 'cine-hbo2', name: 'HBO 2 Latinoamérica HD (DirecTV)', code: 'HBO2', country: 'PE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Estrenos de Taquilla y Series HBO', next: 'Cine de Medianoche HBO', color: '#0F172A', stream: 'http://190.93.224.42/HBO-2/index.m3u8' },
  { id: 'cine-tnt', name: 'TNT Latinoamérica HD (DirecTV)', code: 'TNT', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Megafilm TNT · Español Latino', next: 'Acción Sin Límites', color: '#DC2626', stream: 'http://181.78.211.244:8005/play/a09g/index.m3u8' },
  { id: 'cine-cinecanal', name: 'Cinecanal Latinoamérica (DirecTV)', code: 'CNCL', country: 'PE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Estrenos de Hollywood en Español', next: 'Función Central Cinecanal', color: '#FACC15', stream: 'https://cnn.hostlagarto.com/megacinetv/playlist.m3u8' },
  { id: 'cine-space', name: 'Space Latinoamérica HD (DirecTV)', code: 'SPACE', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine de Acción y Combate', next: 'Sábado de Adrenalina', color: '#1E293B', stream: 'http://138.121.15.230:9002/SPACE/index.m3u8' },
  { id: 'cine-universal', name: 'Universal TV Cine HD (DirecTV)', code: 'UNIV', country: 'PE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Universal Pictures & Blockbusters', next: 'Noche Universal', color: '#1D4ED8', stream: 'http://15.204.246.24:8080/UniversalHD/index.m3u8' },
  { id: 'cine-studio', name: 'Studio Universal HD (DirecTV)', code: 'STUN', country: 'CL', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Universal Pictures Showcase', next: 'Noche de Estreno', color: '#4F46E5', stream: 'http://15.204.246.24:8080/StudioUniversalHD/index.m3u8' },
  { id: 'cine-warner', name: 'Warner Channel Cine HD (DirecTV)', code: 'WBTV', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Warner Hits & Blockbusters', next: 'Especial Cine Warner', color: '#2563EB', stream: 'https://cdnbarinas.tvzamora.com/warner/index.m3u8' },
  { id: 'cine-axn', name: 'AXN Cine & Acción (DirecTV)', code: 'AXN', country: 'CO', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine de Crimen, Acción y Suspenso HD', next: 'Noche de Thriller', color: '#991B1B', stream: 'http://138.121.15.230:9002/AXN/index.m3u8' },
  { id: 'cine-fx', name: 'FX Cine HD (DirecTV)', code: 'FX', country: 'CL', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Blockbusters & Cine FX Primetime', next: 'Estreno Nocturno FX', color: '#0F172A', stream: 'http://15.204.246.24:8080/FXHD/index.m3u8' },
  { id: 'cine-star', name: 'Star Channel Cine HD (DirecTV)', code: 'STAR', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Familiar y Taquilla Mundial', next: 'Estreno Star Night', color: '#E11D48', stream: 'http://15.204.246.24:8080/STARCHANNELHD/index.m3u8' },
  { id: 'cine-tcm', name: 'TCM Latinoamérica HD (DirecTV)', code: 'TCM', country: 'CL', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Clásicos de Hollywood y Cine de Culto', next: 'Función Doble TCM', color: '#334155', stream: 'https://cdnbarinas.tvzamora.com/tcm/index.m3u8' },
  { id: 'cine-amc', name: 'AMC Cine Latinoamérica (DirecTV)', code: 'AMCS', country: 'PE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Películas Originales y Cine AMC', next: 'Maratón Estelar Nocturno', color: '#CA8A04', stream: 'https://cdnbarinas.tvzamora.com/amc/index.m3u8' },
  { id: 'cine-golden', name: 'Golden Plus Cine HD', code: 'GOLD', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Sin Cortes · Audio Dual ES', next: 'Golden Edge Noche', color: '#B45309', stream: 'http://45.5.118.152:8000/play/a03p/index.m3u8' },
  { id: 'cine-paramount', name: 'Paramount Network Cine HD', code: 'PARM', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Grandes Clásicos y Estrenos Paramount', next: 'Cine de Media Noche', color: '#0369A1', stream: '' },
  { id: 'cine-claro', name: 'Claro Cinema HD', code: 'CLRC', country: 'CO', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Estrenos de Cine Latino e Internacional', next: 'Especial Fin de Semana', color: '#DC2626', stream: '' },
  { id: 'cine-depelicula', name: 'De Película Latinoamérica HD', code: 'DPEL', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Mexicano y Clásicos en Español', next: 'Función Nocturna', color: '#B91C1C', stream: '' },
  { id: 'cine-depelicula-plus', name: 'De Película Plus HD', code: 'DPLP', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Contemporáneo Mexicano y Latino', next: 'Estrenos Latinos', color: '#991B1B', stream: '' },
  { id: 'cine-azcinema', name: 'Az Cinema HD', code: 'AZCN', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Clásicos Restaurados del Cine Mexicano', next: 'Época de Oro', color: '#D97706', stream: '' },
  { id: 'cine-cinelatino', name: 'CineLatino HD', code: 'CNLT', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Taquilla de Cine en Español 24/7', next: 'Maratón Latino', color: '#EA580C', stream: '' },
  { id: 'cine-runtime-es', name: 'Runtime Español Cine', code: 'RNTM', country: 'ES', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Películas Completas en Español 24H', next: 'Selección Runtime', color: '#0284C7', stream: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=2153' },
  { id: 'cine-runtime-comedia', name: 'Runtime Comedia Español', code: 'RNTC', country: 'ES', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine de Comedia en Español', next: 'Noche de Risas', color: '#F59E0B', stream: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=5396' },
  { id: 'cine-runtime-terror', name: 'Runtime Terror Español', code: 'RNTT', country: 'ES', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine de Terror y Suspenso 24/7', next: 'Terror de Medianoche', color: '#7F1D1D', stream: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=5398' },
  { id: 'cine-runtime-romance', name: 'Runtime Romance Español', code: 'RNTR', country: 'ES', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Películas Románticas y Drama en Español', next: 'Historias de Amor', color: '#DB2777', stream: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=5397' },
  { id: 'cine-runtime-crimen', name: 'Runtime Crimen Español', code: 'RNTCR', country: 'ES', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Policial, Thriller y Crimen', next: 'Casos Nocturnos', color: '#334155', stream: 'https://stream.ads.ottera.tv/playlist.m3u8?network_id=5399' },
  { id: 'cine-amc-thrillers', name: 'AMC Thrillers HD', code: 'AMCT', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Películas de Suspenso y Acción AMC', next: 'Thriller Showcase', color: '#475569', stream: 'https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8' },
  { id: 'cine-tnt-series', name: 'TNT Series Latinoamérica HD', code: 'TNTS', country: 'CL', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Series de Acción & Cine Estelar', next: 'Maratón Nocturno', color: '#B91C1C', stream: 'http://15.204.246.24:8080/TNTSeriesHD/index.m3u8' },
  { id: 'cine-cinemax-classics', name: 'Cinemax Classics HD (DirecTV)', code: 'CMXCL', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Clásicos de Hollywood Sin Cortes', next: 'Función Dorada', color: '#E11D48', stream: 'http://media4.tripsmarter.com:1935/LiveTV/DTVHD/playlist.m3u8' },
  { id: 'cine-cinemax2', name: 'Cinemax 2 Internacional HD', code: 'CMX2', country: 'PL', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Independiente y Estrenos Europeos', next: 'Selección Cinemax 2', color: '#BE123C', stream: 'https://d1e9r0b71zfwk7.cloudfront.net/playlist.m3u8' },
  { id: 'cine-starz-west', name: 'Starz West HD (DirecTV)', code: 'STRZW', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Blockbusters y Series Originales Starz', next: 'Estreno Starz Noche', color: '#1E293B', stream: '' },
  { id: 'cine-starz-comedy', name: 'Starz Comedy HD', code: 'STRZC', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Comedias de Hollywood 24/7', next: 'Noche de Comedia', color: '#D97706', stream: '' },
  { id: 'cine-starz-family', name: 'Starz Kids & Family HD', code: 'STRZF', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Familiar y Aventuras', next: 'Tarde en Familia', color: '#059669', stream: '' },
  { id: 'cine-star-action', name: 'Star Action HD (DirecTV)', code: 'STACT', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine de Acción Extrema y Adrenalina', next: 'Impacto Nocturno', color: '#DC2626', stream: '' },
  { id: 'cine-studio-sur', name: 'Studio Universal Sur HD (DirecTV)', code: 'STUNS', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Películas Universal Sudamérica', next: 'Especial Hollywood', color: '#2563EB', stream: '' },
  { id: 'cine-star-sur', name: 'Star Channel Sur HD (DirecTV)', code: 'STRSR', country: 'AR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Estelar y Series Sudamérica', next: 'Maratón Star', color: '#E11D48', stream: '' },
  { id: 'cine-warner-eu', name: 'Warner TV Europa HD', code: 'WBEU', country: 'DE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Warner Bros & Series Internacionales', next: 'Warner Prime', color: '#1D4ED8', stream: '' },
  { id: 'cine-axn-white', name: 'AXN White HD', code: 'AXNW', country: 'DE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Drama, Romance y Series AXN', next: 'Cine de Autor AXN', color: '#475569', stream: '' },
  { id: 'cine-axn-black', name: 'AXN Black HD', code: 'AXNB', country: 'DE', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Acción, Ciencia Ficción y Suspenso AXN', next: 'Noche AXN Black', color: '#0F172A', stream: '' },
  { id: 'cine-axn-br', name: 'AXN Brasil HD', code: 'AXNBR', country: 'BR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Investigación Criminal y Acción AXN', next: 'Séries Policiais', color: '#991B1B', stream: 'http://170.83.16.50/AXN/index.m3u8' },
  { id: 'cine-sony-us', name: 'Sony Movies USA HD', code: 'SNYUS', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Columbia Pictures & Sony 24H', next: 'Blockbuster Night', color: '#4F46E5', stream: 'https://a-cdn.klowdtv.com/live1/smc_720p/playlist.m3u8' },
  { id: 'cine-sony-action', name: 'Sony One Hits Acción HD', code: 'SNYAC', country: 'FR', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine de Acción Sony Pictures', next: 'Adrenalina Nocturna', color: '#6D28D9', stream: 'https://5098a8b860504a3690fd2e7c0a18d68f.mediatailor.us-west-2.amazonaws.com/v1/master/ba62fe743df0fe93366eba3a257d792884136c7f/LINEAR-817-FR-SONYONEHITSACTION-LG_FR/playlist.m3u8' },
  { id: 'cine-paramount-picks', name: 'Paramount+ Picks HD', code: 'PRMPK', country: 'US', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Selección Estelar Paramount+', next: 'Series & Cine Paramount', color: '#0369A1', stream: '' },
  { id: 'cine-premiere', name: 'Cine Premiere TV', code: 'CPRM', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Estrenos y Clásicos del Cine en Español', next: 'Función Estelar', color: '#B45309', stream: 'https://jmp2.uk/plu-5cf968040ab7d8f181e6a68b.m3u8' },
  { id: 'cine-multipremier', name: 'MultiPremier Cine HD', code: 'MLTPR', country: 'MX', genre: 'Películas / Cable Cine', mediaType: 'live', prog: 'Cine Internacional Sin Cortes Comerciales', next: 'Cine de Medianoche', color: '#9333EA', stream: '' },
];

// Películas Reales Completas GRATIS con cualquier paquete (Archive.org MP4 reales verificados)
export const FREE_MOVIES_CATALOG: Array<{
  id: string;
  name: string;
  code: string;
  country: CountryCode;
  genre: string;
  mediaType: 'live' | 'vod';
  mins: number;
  prog: string;
  next: string;
  color: string;
  stream: string;
}> = REAL_FREE_MOVIES;

// Series y Novelas Completas Reales (cada capítulo con su MP4 real verificado en Archive.org)
export const SERIES_NOVELAS_CATALOG: Array<{
  id: string;
  name: string;
  code: string;
  country: CountryCode;
  kind: 'SERIE' | 'NOVELA';
  platform: string;
  genre: string;
  prog: string;
  next: string;
  color: string;
  stream: string;
  seasons?: SeriesSeason[];
}> = REAL_SERIES_NOVELAS.map((s) => ({
  id: s.id,
  name: s.name,
  code: s.code,
  country: s.country,
  kind: s.typeLabel.startsWith('NOVELA') ? 'NOVELA' : 'SERIE',
  platform:
    s.country === 'MX'
      ? 'Televisa / Clásicos'
      : s.country === 'AR'
        ? 'Telefe / El Trece'
        : s.country === 'CO'
          ? 'Caracol / RCN / Netflix'
          : s.country === 'GB'
            ? 'Warner / BBC / Prime Video'
            : 'Clásicos TV',
  genre: s.genre,
  prog: s.prog,
  next: s.next,
  color: s.color,
  stream: s.seasons[0]?.episodes[0]?.streamUrl || '',
  seasons: s.seasons,
}));

// Suite Completa HBO & Cine Premium (incluida en Paquete Intermedio y Premium — sin superponer señales)
export const HBO_PREMIUM_SUITE: Array<{
  id: string;
  name: string;
  code: string;
  country: CountryCode;
  prog: string;
  next: string;
  color: string;
  q: '8K' | '4K';
  stream: string;
}> = [
  { id: 'hbo-suite-hd', name: 'HBO Latinoamérica HD', code: 'HBO', country: 'US', prog: 'Estrenos Exclusivos HBO & Series Originales', next: 'Especial HBO Cine Prime', color: '#0F172A', q: '8K', stream: 'http://15.204.246.24:8080/HBOHD/index.m3u8' },
  { id: 'hbo-suite-plus', name: 'HBO Plus Latinoamérica', code: 'HBOP', country: 'MX', prog: 'Acción, Suspenso y Taquilla Sin Cortes', next: 'Maratón Nocturno HBO+', color: '#1E293B', q: '8K', stream: 'https://cdnbarinas.tvzamora.com/hbo2/index.m3u8' },
  { id: 'hbo-suite-family', name: 'HBO Family Español', code: 'HBOF', country: 'AR', prog: 'Cine Familiar y Aventura Animada HBO', next: 'Tarde Familiar HBO', color: '#0284C7', q: '4K', stream: 'http://15.204.246.24:8080/HBOFamilyHD/index.m3u8' },
  { id: 'hbo-suite-2eu', name: 'HBO 2 Europa HD', code: 'HBO2E', country: 'PL', prog: 'Estrenos HBO Internacionales y Series', next: 'Noche de Cine HBO 2', color: '#1E293B', q: '8K', stream: '' },
  { id: 'hbo-suite-3eu', name: 'HBO 3 Europa HD', code: 'HBO3E', country: 'PL', prog: 'Series Originales y Maratones HBO 24H', next: 'Selección Nocturna', color: '#334155', q: '8K', stream: '' },
  { id: 'hbo-suite-signature', name: 'HBO Signature Latinoamérica', code: 'HBOS', country: 'CL', prog: 'Series Aclamadas, Miniseries y Drama HBO', next: 'The Sopranos / Succession', color: '#334155', q: '8K', stream: '' },
  { id: 'hbo-suite-xtreme', name: 'HBO Xtreme (Acción & Terror)', code: 'HBOX', country: 'CO', prog: 'Cine Extremo, Thriller y Ciencia Ficción', next: 'Especial Adrenalina Xtreme', color: '#DC2626', q: '8K', stream: '' },
  { id: 'hbo-suite-mundi', name: 'HBO Mundi Cine Internacional', code: 'HBOM', country: 'ES', prog: 'Cine de Autor y Festivales Internacionales', next: 'Cine Europeo Contemporáneo', color: '#7C3AED', q: '4K', stream: '' },
  { id: 'hbo-suite-pop', name: 'HBO Pop Comedia & Romance', code: 'HBOPP', country: 'PE', prog: 'Comedias Románticas y Entretenimiento Pop', next: 'Noche Pop HBO', color: '#DB2777', q: '4K', stream: '' },
  { id: 'hbo-suite-max', name: 'HBO Max Showcase 8K', code: 'HBOMX', country: 'US', prog: 'Superproducciones Warner·HBO en Ultra Alta Definición', next: 'House of the Dragon · 8K', color: '#1D4ED8', q: '8K', stream: '' },
];

// Canales Adultos +18 en Vivo (Paquete Extra · Adultos +18 — cada canal con identidad propia)
export const ADULT_LIVE_CHANNELS: Array<{
  id: string;
  name: string;
  code: string;
  prog: string;
  next: string;
  color: string;
  q: '4K' | '8K';
}> = [
  { id: 'ad-playboy', name: 'Playboy TV', code: 'PBY', prog: 'Programación Nocturna +18 · En Vivo', next: 'Edición Especial Medianoche', color: '#E11D48', q: '4K' },
  { id: 'ad-venus', name: 'Venus TV', code: 'VEN', prog: 'Cine Erótico Internacional +18', next: 'Especial Fin de Semana', color: '#BE123C', q: '4K' },
  { id: 'ad-hustler', name: 'Hustler TV', code: 'HUST', prog: 'Hustler Premiere +18 · 24H', next: 'Late Night Showcase', color: '#9F1239', q: '8K' },
  { id: 'ad-penthouse', name: 'Penthouse Gold', code: 'PENT', prog: 'Penthouse Exclusivo +18 Ultra HD', next: 'Midnight Collection', color: '#B45309', q: '8K' },
  { id: 'ad-private', name: 'Private TV', code: 'PRIV', prog: 'Private European Classics +18', next: 'Private Noir', color: '#DC2626', q: '4K' },
  { id: 'ad-sextreme', name: 'Sextreme', code: 'SEXT', prog: 'Sextreme Nocturno +18', next: 'Selección Privada', color: '#991B1B', q: '4K' },
  { id: 'ad-vivid', name: 'Vivid TV', code: 'VVD', prog: 'Vivid Cinema +18', next: 'All Access After Hours', color: '#881337', q: '4K' },
  { id: 'ad-dorcel', name: 'Dorcel TV', code: 'DORC', prog: 'Dorcel Cinéma +18', next: 'Nuit Blanche', color: '#BE185D', q: '8K' },
  { id: 'ad-brazzers', name: 'Brazzers TV Europe', code: 'BRZZ', prog: 'Brazzers Live Showcase +18', next: 'Estelar Nocturno +18', color: '#CA8A04', q: '8K' },
  { id: 'ad-redlight', name: 'Redlight HD', code: 'REDL', prog: 'Redlight European Channel +18', next: 'After Midnight Europe', color: '#B91C1C', q: '4K' },
  { id: 'ad-realitykings', name: 'Reality Kings TV', code: 'RKTV', prog: 'Reality Kings Exclusivo +18', next: 'Selección Miami +18', color: '#7C3AED', q: '4K' },
  { id: 'ad-babes', name: 'Babes TV Ultra HD', code: 'BABS', prog: 'Glamour & Sensual Cinema +18', next: 'Edición Dorada', color: '#DB2777', q: '8K' },
  { id: 'ad-erox', name: 'Erox HD Internacional', code: 'EROX', prog: 'Cine Erótico Elegante +18', next: 'Noche de Lujo', color: '#9D174D', q: '4K' },
  { id: 'ad-vixen', name: 'Vixen Studio TV', code: 'VIXN', prog: 'Producciones Vixen Studio +18', next: 'Blacked & Tushy Showcase', color: '#1E293B', q: '8K' },
  { id: 'ad-passionxxx', name: 'Passion XXX Latino', code: 'PXXX', prog: 'Cine +18 en Español & Latino', next: 'Especial Medianoche Latina', color: '#E11D48', q: '4K' },
  { id: 'ad-hotclub', name: 'Hot Club TV 24/7', code: 'HOTC', prog: 'Canal Exclusivo Adultos +18 24H', next: 'Maratón Privado', color: '#881337', q: '4K' },
];

// Películas Totalmente Gratis Reales para Adultos +18 (VOD Archive.org — incluidas en Paquete Extra Adultos +18)
export const ADULT_FREE_MOVIES: Array<{
  id: string;
  name: string;
  code: string;
  mins: number;
  prog: string;
  next: string;
  color: string;
  q: '4K' | '8K';
  stream: string;
}> = REAL_ADULT_MOVIES;

const ESTANDAR_NETWORK_BRANDS = [
  { tag: 'Nacional 4K', genre: 'Señal Abierta', color: '#2563EB' },
  { tag: 'Noticias 24H', genre: 'Noticias', color: '#DC2626' },
  { tag: 'Cultura & TV', genre: 'Entretenimiento', color: '#0284C7' },
  { tag: 'Familiar HD', genre: 'Entretenimiento', color: '#059669' },
  { tag: 'Música Hits', genre: 'Música', color: '#7C3AED' },
  { tag: 'Kids & Juvenil', genre: 'Infantil / Kids', color: '#EA580C' },
  { tag: 'Documental Tierra', genre: 'Documentales', color: '#0D9488' },
  { tag: 'Regional Directo', genre: 'Señal Abierta', color: '#4F46E5' },
];

const INTERMEDIO_CINEMA_BRANDS = [
  { tag: 'HBO Cinema', genre: 'HBO & Cine Premium', color: '#0F172A' },
  { tag: 'HBO Estrenos', genre: 'HBO & Cine Premium', color: '#1E293B' },
  { tag: 'Cine Éxito', genre: 'Películas / Cable Cine', color: '#B91C1C' },
  { tag: 'Taquilla Premier', genre: 'Películas / Cable Cine', color: '#D97706' },
  { tag: 'Cine Acción', genre: 'Películas / Cable Cine', color: '#991B1B' },
  { tag: 'Cine Suspenso', genre: 'Películas / Cable Cine', color: '#334155' },
  { tag: 'Cine Clásico Gold', genre: 'Películas / Cable Cine', color: '#B45309' },
  { tag: 'Max Cine Ultra', genre: 'HBO & Cine Premium', color: '#7C3AED' },
];

const PREMIUM_SIGNAL_BRANDS = [
  { tag: 'Fútbol Champions Feed', category: 'football' as const, genre: 'Fútbol', color: '#1D4ED8' },
  { tag: 'Fútbol Premier Feed', category: 'football' as const, genre: 'Fútbol', color: '#B91C1C' },
  { tag: 'Fútbol LaLiga Feed', category: 'football' as const, genre: 'Fútbol', color: '#E11D48' },
  { tag: 'Fútbol Ligue 1 & Europa', category: 'football' as const, genre: 'Fútbol', color: '#2563EB' },
  { tag: 'Fútbol Sudamérica & Copas', category: 'football' as const, genre: 'Fútbol', color: '#059669' },
  { tag: 'Fútbol Continental Mundial', category: 'football' as const, genre: 'Fútbol', color: '#0284C7' },
  { tag: 'Premium Cable Master', category: 'premium' as const, genre: 'Premium', color: '#CA8A04' },
  { tag: 'Documental & Mundo Ultra', category: 'premium' as const, genre: 'Documentales', color: '#0F766E' },
];

export function generateTierDeltaChannels(opts: {
  estandarSources: SeedChannel[];
  intermedioSources: SeedChannel[];
  premiumSources: SeedChannel[];
  startingChannelNumber: number;
  estandarHdNeeded: number;
  estandarSdNeeded: number;
  intermedioHdNeeded: number;
  intermedioSdNeeded: number;
  premiumHdNeeded: number;
  premiumSdNeeded: number;
}): SeedChannel[] {
  const result: SeedChannel[] = [];
  let chNum = opts.startingChannelNumber;
  const countryList = COUNTRIES;

  // 1) Paquete Estándar: canales 4K hasta completar 12,000 HD
  for (let i = 0; i < opts.estandarHdNeeded; i++) {
    const meta = countryList[i % countryList.length];
    const brand = ESTANDAR_NETWORK_BRANDS[Math.floor(i / countryList.length) % ESTANDAR_NETWORK_BRANDS.length];
    const seq = Math.floor(i / (countryList.length * ESTANDAR_NETWORK_BRANDS.length)) + 1;
    result.push({
      id: `std-4k-${meta.code.toLowerCase()}-${i + 1}`,
      channel_number: chNum++,
      name: `${meta.name} ${brand.tag} ${seq} · 4K`,
      short_code: `${meta.code}${((i % 89) + 10)}`,
      country_code: meta.code,
      country_name: meta.name,
      language: meta.language,
      genre: brand.genre,
      spanish_translated: 1,
      media_type: 'live',
      category: 'open',
      package_tier: 'estandar',
      quality: '4K',
      current_program: `${brand.genre} en Vivo · ${meta.name} (${meta.language})`,
      next_program: `Programación Continua ${meta.name} 4K`,
      schedule_time: 'SEÑAL ABIERTA · 4K',
      accent_color: brand.color,
      stream_url: '',
      is_active: 1,
    });
  }

  // Combinar fuentes reales + generadas del tier Estándar para sus 500 copias SD (baja resolución)
  const estandarPool = [...opts.estandarSources, ...result.filter((r) => r.package_tier === 'estandar')];
  for (let i = 0; i < opts.estandarSdNeeded; i++) {
    const src = estandarPool[i % estandarPool.length];
    result.push({
      id: `std-sd-${i + 1}`,
      channel_number: chNum++,
      name: `${src.name.replace(/\s·\s4K$/, '')} · Baja Res. (SD)`,
      short_code: `${src.short_code.slice(0, 4)}SD`,
      country_code: src.country_code,
      country_name: src.country_name,
      language: src.language,
      genre: src.genre,
      spanish_translated: 1,
      media_type: 'live',
      category: 'open',
      package_tier: 'estandar',
      quality: 'SD',
      current_program: `${src.current_program} · Señal SD Repetida`,
      next_program: src.next_program,
      schedule_time: 'BAJA RESOLUCIÓN · RESPALDO SD',
      accent_color: src.accent_color,
      stream_url: '',
      is_active: 1,
    });
  }

  // 2) Paquete Intermedio: +10,000 canales 8K y 4K (únicamente HBO y Canales Premium de Películas)
  const intermedioHdStart = result.length;
  for (let i = 0; i < opts.intermedioHdNeeded; i++) {
    const meta = countryList[i % countryList.length];
    const brand = INTERMEDIO_CINEMA_BRANDS[Math.floor(i / countryList.length) % INTERMEDIO_CINEMA_BRANDS.length];
    const seq = Math.floor(i / (countryList.length * INTERMEDIO_CINEMA_BRANDS.length)) + 1;
    const res: '8K' | '4K' = i % 2 === 0 ? '8K' : '4K';
    result.push({
      id: `int-hd-${meta.code.toLowerCase()}-${i + 1}`,
      channel_number: chNum++,
      name: `${brand.tag} ${meta.code} ${seq} · ${res}`,
      short_code: `HB${meta.code}${((i % 9) + 1)}`,
      country_code: meta.code,
      country_name: meta.name,
      language: meta.language,
      genre: brand.genre,
      spanish_translated: 1,
      media_type: 'live',
      category: brand.genre === 'HBO & Cine Premium' ? 'premium' : 'mexican_movies',
      package_tier: 'intermedio',
      quality: res,
      current_program: `${brand.genre} · Películas en Vivo (${res})`,
      next_program: `Estreno Nocturno ${brand.tag}`,
      schedule_time: `HBO & CINE PREMIUM · ${res}`,
      accent_color: brand.color,
      stream_url: '',
      is_active: 1,
    });
  }

  // +300 copias SD para Intermedio (total acumulado SD: 500 + 300 = 800)
  const intermedioPool = [
    ...opts.intermedioSources,
    ...result.slice(intermedioHdStart),
    ...estandarPool.slice(0, 150),
  ];
  for (let i = 0; i < opts.intermedioSdNeeded; i++) {
    const src = intermedioPool[i % intermedioPool.length];
    result.push({
      id: `int-sd-${i + 1}`,
      channel_number: chNum++,
      name: `${src.name.replace(/\s·\s(8K|4K)$/, '')} · Baja Res. (SD)`,
      short_code: `${src.short_code.slice(0, 4)}SD`,
      country_code: src.country_code,
      country_name: src.country_name,
      language: src.language,
      genre: src.genre,
      spanish_translated: 1,
      media_type: 'live',
      category: src.category,
      package_tier: 'intermedio',
      quality: 'SD',
      current_program: `${src.current_program} · Señal SD Repetida`,
      next_program: src.next_program,
      schedule_time: 'BAJA RESOLUCIÓN · RESPALDO SD',
      accent_color: src.accent_color,
      stream_url: '',
      is_active: 1,
    });
  }

  // 3) Paquete Premium: +12,500 canales 10K, 8K y 4K (Fútbol Premium de todos los países + Premium Mundial)
  const premiumHdStart = result.length;
  for (let i = 0; i < opts.premiumHdNeeded; i++) {
    const meta = countryList[i % countryList.length];
    const brand = PREMIUM_SIGNAL_BRANDS[Math.floor(i / countryList.length) % PREMIUM_SIGNAL_BRANDS.length];
    const seq = Math.floor(i / (countryList.length * PREMIUM_SIGNAL_BRANDS.length)) + 1;
    const res: '10K' | '8K' | '4K' = i % 3 === 0 ? '10K' : i % 3 === 1 ? '8K' : '4K';
    result.push({
      id: `prm-hd-${meta.code.toLowerCase()}-${i + 1}`,
      channel_number: chNum++,
      name: `${brand.tag} · ${meta.name} ${seq} · ${res}`,
      short_code: `PR${meta.code}${((i % 9) + 1)}`,
      country_code: meta.code,
      country_name: meta.name,
      language: meta.language,
      genre: brand.genre,
      spanish_translated: 1,
      media_type: 'live',
      category: brand.category,
      package_tier: 'premium',
      quality: res,
      current_program: `${brand.tag} · Transmisión Exclusiva (${res})`,
      next_program: `Programa Estelar ${meta.name}`,
      schedule_time: brand.category === 'football' ? `FÚTBOL PREMIUM · ${res}` : `PREMIUM MUNDIAL · ${res}`,
      accent_color: brand.color,
      stream_url: '',
      is_active: 1,
    });
  }

  // +200 copias SD para Premium (total acumulado SD: 500 + 300 + 200 = 1,000)
  const premiumPool = [
    ...opts.premiumSources,
    ...result.slice(premiumHdStart),
  ];
  for (let i = 0; i < opts.premiumSdNeeded; i++) {
    const src = premiumPool[i % premiumPool.length];
    result.push({
      id: `prm-sd-${i + 1}`,
      channel_number: chNum++,
      name: `${src.name.replace(/\s·\s(10K|8K|4K)$/, '')} · Baja Res. (SD)`,
      short_code: `${src.short_code.slice(0, 4)}SD`,
      country_code: src.country_code,
      country_name: src.country_name,
      language: src.language,
      genre: src.genre,
      spanish_translated: 1,
      media_type: 'live',
      category: src.category,
      package_tier: 'premium',
      quality: 'SD',
      current_program: `${src.current_program} · Señal SD Repetida`,
      next_program: src.next_program,
      schedule_time: 'BAJA RESOLUCIÓN · RESPALDO SD',
      accent_color: src.accent_color,
      stream_url: '',
      is_active: 1,
    });
  }

  return result;
}

export function buildWorld2000Catalog(_startingNumber = 2001): SeedChannel[] {
  return [];
}

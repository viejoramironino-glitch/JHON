import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  LifeBuoy,
  Link2,
  Plus,
  RefreshCw,
  Send,
  Server,
  Smartphone,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import {
  ApiError,
  api,
  getPublicServerOrigin,
  isPreviewHost,
  setPublicServerOrigin,
  toBrowserFetchUrl,
  toIptvHttp8080Origin,
} from '../lib/api.ts';
import {
  buildLocalM3uText,
  getChannelsForListaPaquete,
  getLocalCatalogChannels,
  resolveUserUnlockedChannels,
} from '../lib/localCatalog.ts';
import { PackageUrlsMatrix } from './PackageUrlsMatrix.tsx';
import { M3uVlcVideoTester } from './M3uVlcVideoTester.tsx';
import {
  appRequiresSeparateCredentials,
  CHANNEL_GENRES,
  COUNTRIES,
  PLAN_DEFINITIONS,
  type ChannelCategory,
  type ChannelSupportTicket,
  type IptvDeviceItem,
  type PackageM3uVerificationReport,
  type UserProfile,
} from '../types.ts';

interface SmartTvModalProps {
  token: string;
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onClose: () => void;
  initialTab?: 'connect' | 'brands' | 'support';
}

type TvBrandId = 'samsung' | 'lg' | 'philips' | 'xiaomi' | 'tcl' | 'masterg' | 'other';

const BRAND_GUIDES: Record<
  TvBrandId,
  {
    label: string;
    platform: string;
    recommendedApps: string[];
    steps: string[];
    usesXtream: boolean;
  }
> = {
  samsung: {
    label: 'Samsung Smart TV',
    platform: 'Tizen OS · Smart TV',
    recommendedApps: ['SS IPTV', 'Smart IPTV (SIPTV)', 'OTTPlayer', 'IPTV Smarters'],
    steps: [
      'En tu Samsung TV presiona Home -> Apps, busca e instala SS IPTV, OTTPlayer o Smart IPTV (nota: Pluto TV solo muestra canales gratuitos propios y no carga listas M3U).',
      'En SS IPTV abre Configuración (ícono de engranaje) -> "Obtener código" para ver tu PIN temporal de TV.',
      'Desde tu celular o PC entra a ss-iptv.com/users/playlist, ingresa ese código y pulsa "Agregar dispositivo".',
      'Ve a "Listas de reproducción externas" -> "Agregar artículo", pega tu URL M3U de GlobalVision TV de abajo y guarda.',
      'Regresa a SS IPTV en tu Samsung TV y pulsa Actualizar: aparecerán tus canales y películas por país y género.',
    ],
    usesXtream: false,
  },
  lg: {
    label: 'LG Smart TV',
    platform: 'webOS · Smart TV',
    recommendedApps: ['SS IPTV', 'Set IPTV', 'OTTPlayer', 'SmartOne IPTV'],
    steps: [
      'Abre LG Content Store en tu televisor LG y descarga SS IPTV, OTTPlayer o Set IPTV (Pluto TV viene preinstalada pero no permite agregar listas externas).',
      'En SS IPTV entra a Ajustes (engranaje) -> "Obtener código" y vincula tu televisor en ss-iptv.com/users/playlist.',
      'Pega tu URL M3U de GlobalVision TV en "Listas externas" (o súbela en Set IPTV / OTTPlayer con el archivo .M3U descargado) y pulsa Guardar.',
      'Actualiza la lista dentro de la app en tu LG Smart TV para ver todos tus paquetes aprobados.',
    ],
    usesXtream: false,
  },
  philips: {
    label: 'Philips Smart TV',
    platform: 'Android TV / Google TV / Saphi',
    recommendedApps: ['IPTV Smarters Pro', 'TiviMate', 'Televizo', 'SS IPTV', 'OTTPlayer'],
    steps: [
      'Si tu Philips tiene Android TV / Google TV: abre Google Play Store e instala IPTV Smarters Pro, TiviMate o Televizo.',
      'Dentro de la app elige "Iniciar sesión con Xtream Codes API" e ingresa la URL del Servidor, tu Código TV (Usuario) y tu Clave IPTV de abajo.',
      'Si tu Philips usa sistema Saphi o Titan OS (sin Play Store): abre la galería de Apps de Philips, instala SS IPTV u OTTPlayer y pega tu URL M3U desde ss-iptv.com/users/playlist.',
    ],
    usesXtream: true,
  },
  xiaomi: {
    label: 'Xiaomi TV / Mi Box',
    platform: 'Android TV / Google TV / PatchWall',
    recommendedApps: ['IPTV Smarters Pro', 'TiviMate', 'Televizo', 'OTT Navigator', 'Kodi'],
    steps: [
      'En tu Xiaomi Mi TV, Xiaomi TV Box S o Mi TV Stick abre Google Play Store e instala IPTV Smarters Pro, TiviMate o Televizo.',
      'Abre la app instalada -> "Xtream Codes API" -> ingresa URL del Servidor, Usuario (Código TV) y Clave IPTV mostrados en este panel.',
      'Si prefieres usar SS IPTV o OTTPlayer en Xiaomi, también puedes pegar directamente el Enlace M3U y la Guía XMLTV EPG.',
    ],
    usesXtream: true,
  },
  tcl: {
    label: 'TCL Smart TV',
    platform: 'Google TV / Android TV / Roku TV',
    recommendedApps: ['IPTV Smarters Pro', 'TiviMate', 'Televizo', 'OTTPlayer', 'M3U Playlist Player'],
    steps: [
      'En TCL con Google TV / Android TV: entra a Google Play Store, descarga IPTV Smarters Pro, TiviMate o Televizo y conéctate usando Xtream Codes API o URL M3U.',
      'En TCL con Roku TV: abre Streaming Store (Tienda de canales), busca OTTPlayer o M3U Playlist Player e ingresa tu URL M3U desde la web de configuración de la app.',
      'Nota: apps como Pluto TV en TCL son canales gratuitos cerrados; usa SS IPTV / IPTV Smarters / TiviMate para cargar tu suscripción GlobalVision TV.',
    ],
    usesXtream: true,
  },
  masterg: {
    label: 'Master-G Smart TV',
    platform: 'Android TV / Smart TV AOSP',
    recommendedApps: ['IPTV Smarters Pro', 'Televizo', 'SS IPTV', 'OTTPlayer', 'VLC'],
    steps: [
      'En Master-G con Android TV / Play Store: instala IPTV Smarters Pro, Televizo o OTT Navigator y conéctate por Xtream Codes (Servidor + Código TV + Clave IPTV) o URL M3U.',
      'En modelos Master-G con tienda propia (AOSP / Linux): busca SS IPTV u OTTPlayer, o descarga tu archivo .M3U en un USB y ábrelo con VLC / reproductor IPTV.',
      'También puedes abrir el navegador web de tu Master-G TV e ingresar directo a GlobalVision TV si prefieres reproducir sin instalar apps adicionales.',
    ],
    usesXtream: true,
  },
  other: {
    label: 'Hisense / Sony / JVC / AOC / PC',
    platform: 'VIDAA / Google TV / Fire TV / VLC',
    recommendedApps: ['SS IPTV', 'OTTPlayer', 'Kodi (PVR IPTV Simple)', 'VLC Media Player', 'IPTV Smarters'],
    steps: [
      'Hisense (VIDAA), JVC, AOC o Miray: abre la tienda de apps de tu TV, instala SS IPTV u OTTPlayer y vincula tu URL M3U con el código de pantalla.',
      'Sony Bravia / Fire TV / TV Box / Celular Android: usa IPTV Smarters Pro, TiviMate, Televizo o Kodi con Xtream Codes API o URL M3U + XMLTV EPG.',
      'PC / Laptop con VLC: abre Medio -> Abrir ubicación de red -> pega tu Enlace M3U8 de abajo.',
    ],
    usesXtream: true,
  },
};

const IPTV_APPS_LIST = [
  'SS IPTV (Samsung / LG / Philips / Master-G / Hisense)',
  'IPTV Smarters Pro (Android TV / Xiaomi / TCL / Philips / Master-G)',
  'TiviMate (Android TV / Xiaomi / TCL / Sony)',
  'Televizo (Android / Celular / TV Box)',
  'OTT Navigator (Android TV)',
  'OTTPlayer (Universal Samsung / LG / Philips / TCL / Roku)',
  'Smart IPTV / SIPTV (Samsung / LG)',
  'Set IPTV (LG / Samsung)',
  'Kodi PVR Simple (Android / Fire TV / PC)',
  'VLC Media Player (Android / PC / Master-G)',
];

export const SmartTvModal: React.FC<SmartTvModalProps> = ({
  token,
  user,
  onUserUpdated,
  onClose,
  initialTab = 'connect',
}) => {
  const [activeTab, setActiveTab] = useState<'connect' | 'brands' | 'support'>(initialTab);
  const [brand, setBrand] = useState<TvBrandId>('samsung');
  const [countryFilter, setCountryFilter] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<'' | ChannelCategory>('');
  const [genreFilter, setGenreFilter] = useState<string>('');
  const [streamFormat, setStreamFormat] = useState<'direct' | 'proxy' | 'server'>('server');
  const [serverStatus, setServerStatus] = useState<PackageM3uVerificationReport | null>(null);
  const [loadingServerStatus, setLoadingServerStatus] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);

  // Paired IPTV Devices state
  const [devices, setDevices] = useState<IptvDeviceItem[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [devName, setDevName] = useState('');
  const [devBrand, setDevBrand] = useState('Android TV / Celular');
  const [devApp, setDevApp] = useState(IPTV_APPS_LIST[0]);
  const [devIdentifier, setDevIdentifier] = useState('');
  const [devGenre, setDevGenre] = useState('');
  const [devCountry, setDevCountry] = useState('');
  const [savingDevice, setSavingDevice] = useState(false);
  const [syncingDeviceId, setSyncingDeviceId] = useState<string | null>(null);

  // Support ticket state
  const [tickets, setTickets] = useState<ChannelSupportTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [ticketChannelName, setTicketChannelName] = useState('');
  const [ticketIssue, setTicketIssue] = useState('Sin señal / Pantalla negra');
  const [ticketDesc, setTicketDesc] = useState('');
  const [sendingTicket, setSendingTicket] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const res = await api.getIptvDevices(token);
      setDevices(res.devices);
    } catch {
      setDevices([]);
    } finally {
      setLoadingDevices(false);
    }
  }, [token]);

  const loadServerStatus = useCallback(async () => {
    setLoadingServerStatus(true);
    try {
      const res = await api.getPackagesServerStatus(token);
      setServerStatus(res);
    } catch {
      // silent secondary status fetch
    } finally {
      setLoadingServerStatus(false);
    }
  }, [token]);

  useEffect(() => {
    if (activeTab === 'connect') {
      void loadDevices();
    }
    if (activeTab === 'connect' || activeTab === 'brands') {
      void loadServerStatus();
    }
  }, [activeTab, loadDevices, loadServerStatus]);

  useEffect(() => {
    if (activeTab !== 'support') return;
    setLoadingTickets(true);
    api
      .getMySupportTickets(token)
      .then((res) => setTickets(res.tickets))
      .catch(() => {})
      .finally(() => setLoadingTickets(false));
  }, [activeTab, token]);

  const [publicOrigin, setPublicOrigin] = useState<string>(() => getPublicServerOrigin());
  const [serverOriginDraft, setServerOriginDraft] = useState<string>(() =>
    isPreviewHost(getPublicServerOrigin()) ? '' : getPublicServerOrigin()
  );
  const [showXtreamDetails, setShowXtreamDetails] = useState(false);

  const origin = toIptvHttp8080Origin(publicOrigin || (typeof window !== 'undefined' ? window.location.origin : ''));
  const nowMs = Date.now();
  const demoExpMs = user.demoExpiresAt ? Date.parse(user.demoExpiresAt) : NaN;
  const svcExpMs = user.serviceExpiresAt ? Date.parse(user.serviceExpiresAt) : NaN;
  const isUserExpired =
    user.role !== 'admin' &&
    (!user.serviceEnabled ||
      (Number.isFinite(demoExpMs) && demoExpMs <= nowMs) ||
      (Number.isFinite(svcExpMs) && svcExpMs <= nowMs));

  const iptvKey = user.iptvKey || '';
  const iptvCode = user.iptvCode || '';
  const userContractedPkg =
    user.planTier === 'full_futbol' || user.planTier === 'vip_total'
      ? 'Premium'
      : user.planTier === 'estandar'
        ? 'Clasico'
        : 'Standar';
  const userContractedSlug =
    userContractedPkg === 'Premium'
      ? 'premium'
      : userContractedPkg === 'Clasico'
        ? 'clasico'
        : 'standar';
  const userContractedRank =
    userContractedPkg === 'Premium' ? 3 : userContractedPkg === 'Clasico' ? 2 : 1;

  const buildQuery = () => {
    const params = new URLSearchParams();
    params.set('usuario', iptvCode || user.name);
    params.set('token', iptvKey);
    if (streamFormat === 'direct') {
      params.set('direct', '1');
      params.set('stream', 'direct');
    } else {
      params.set('stream', streamFormat);
    }
    if (countryFilter) params.set('country', countryFilter);
    if (categoryFilter) params.set('category', categoryFilter);
    if (genreFilter) params.set('genre', genreFilter);
    return params.toString();
  };

  const fmtSuffix =
    streamFormat === 'direct' ? '&direct=1&stream=direct' : `&stream=${streamFormat}`;
  const m3uUrl = `${origin}/${userContractedSlug}.m3u?${buildQuery()}`;
  const m8uUrl = `${origin}/${userContractedSlug}.m8u?${buildQuery()}`;
  const m3u8Url = `${origin}/lista.m3u8?${buildQuery()}`;
  const listaM3uUrl = `${origin}/${userContractedSlug}.m3u?usuario=${encodeURIComponent(iptvCode || user.name)}&token=${encodeURIComponent(iptvKey)}${countryFilter ? `&country=${encodeURIComponent(countryFilter)}` : ''}${genreFilter ? `&genre=${encodeURIComponent(genreFilter)}` : ''}${categoryFilter ? `&category=${encodeURIComponent(categoryFilter)}` : ''}${fmtSuffix}`;
  const listaM8uUrl = `${origin}/${userContractedSlug}.m8u?usuario=${encodeURIComponent(iptvCode || user.name)}&token=${encodeURIComponent(iptvKey)}${countryFilter ? `&country=${encodeURIComponent(countryFilter)}` : ''}${genreFilter ? `&genre=${encodeURIComponent(genreFilter)}` : ''}${categoryFilter ? `&category=${encodeURIComponent(categoryFilter)}` : ''}${fmtSuffix}`;
  const getPhpUrl = `${origin}/get.php?username=${encodeURIComponent(iptvCode || user.email)}&password=${encodeURIComponent(iptvKey)}&type=m3u_plus&output=m3u8`;
  const xmltvUrl = `${origin}/xmltv.php?username=${encodeURIComponent(iptvCode || user.name)}&password=${encodeURIComponent(iptvKey)}`;

  const selectedDevRequiresCreds = appRequiresSeparateCredentials(devApp);
  const showServerOriginConfig = isPreviewHost();

  const copyText = (id: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedKey(id);
    window.setTimeout(() => setCopiedKey(null), 2200);
  };

  const buildCurrentUserM3u = (targetUrl?: string): string => {
    const parsed = targetUrl ? new URL(targetUrl, window.location.origin) : null;
    const cFilter = (parsed?.searchParams.get('country') ?? countryFilter) || undefined;
    const gFilter = (parsed?.searchParams.get('genre') ?? genreFilter) || undefined;
    const catFilter = (parsed?.searchParams.get('category') ?? categoryFilter) || undefined;
    const pathLower = (parsed?.pathname || '').toLowerCase();
    const pathPkg = /\/standar\.(m3u8?|m8u)$/i.test(pathLower)
      ? 'Standar'
      : /\/clasico\.(m3u8?|m8u)$/i.test(pathLower)
        ? 'Clasico'
        : /\/premiu[mn]\.(m3u8?|m8u)$/i.test(pathLower)
          ? 'Premium'
          : undefined;
    const reqPkg = parsed?.searchParams.get('paquete') || pathPkg;
    const reqRank = reqPkg === 'Premium' ? 3 : reqPkg === 'Clasico' ? 2 : reqPkg ? 1 : userContractedRank;
    const effectiveRank = Math.min(reqRank, userContractedRank);
    const effectivePkg = effectiveRank === 3 ? 'Premium' : effectiveRank === 2 ? 'Clasico' : 'Standar';

    const allCatalog = getLocalCatalogChannels();
    const unlocked = resolveUserUnlockedChannels(allCatalog, user);
    const includeAdult = Boolean(user.adultEnabled || user.role === 'admin');
    const scoped = reqPkg
      ? getChannelsForListaPaquete(unlocked, effectivePkg, { includeAdultExtra: includeAdult })
      : unlocked;
    return buildLocalM3uText({
      channels: scoped,
      title: `GlobalVision TV · ${user.name} (${effectivePkg})`,
      countryFilter: cFilter,
      genreFilter: gFilter,
      categoryFilter: catFilter,
    });
  };

  const fetchOrBuildUserM3u = async (targetUrl?: string): Promise<string> => {
    if (isUserExpired) {
      throw new Error('Tu suscripción o demo venció (0 canales activos).');
    }
    if (targetUrl) {
      try {
        const res = await fetch(toBrowserFetchUrl(targetUrl), { cache: 'no-store' });
        if (res.status === 401 || res.status === 403) {
          const msg = (await res.text()).trim();
          throw new Error(msg || 'Cuenta vencida o token inválido (0 canales activos).');
        }
        if (res.ok) {
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (!ct.includes('text/html')) {
            const txt = await res.text();
            if (txt.trimStart().startsWith('#EXTM3U') && txt.includes('#EXTINF:')) {
              return txt;
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && /vencid|invalid|expir|cortada|0 canales/i.test(err.message)) {
          throw err;
        }
      }
    }
    return buildCurrentUserM3u(targetUrl);
  };

  const handleDownloadM3u = async (targetUrl: string, filename: string) => {
    setError('');
    try {
      const text = await fetchOrBuildUserM3u(targetUrl);
      if (!text.trimStart().startsWith('#EXTM3U')) {
        throw new Error('No se pudo generar el archivo #EXTM3U en este momento.');
      }
      if (!text.includes('#EXTINF:')) {
        throw new Error('Tu lista aún no tiene canales activos disponibles.');
      }
      const blob = new Blob([text], { type: 'audio/x-mpegurl;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotice(`Archivo ${filename} descargado. Súbelo en ss-iptv.com/users/playlist ("Abrir archivo").`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error descargando archivo M3U/M3U8.');
    }
  };

  const handleCopyRawM3u = async () => {
    setError('');
    try {
      const text = await fetchOrBuildUserM3u(m3uUrl);
      if (!text.trimStart().startsWith('#EXTM3U')) {
        throw new Error('No se pudo generar el contenido #EXTM3U.');
      }
      await navigator.clipboard.writeText(text);
      setCopiedKey('raw-m3u');
      setNotice('Lista #EXTM3U completa copiada al portapapeles.');
      window.setTimeout(() => setCopiedKey(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo copiar el contenido M3U.');
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSavingDevice(true);
    try {
      const res = await api.registerIptvDevice(token, {
        deviceName: devName,
        brand: devBrand,
        appName: devApp,
        deviceIdentifier: devIdentifier,
        filterGenre: devGenre,
        filterCountry: devCountry,
      });
      setDevices((prev) => [res.device, ...prev]);
      setDevName('');
      setDevIdentifier('');
      // Auto-sync right away
      const syncRes = await api.syncIptvDevice(token, res.device.id);
      setDevices((prev) => prev.map((d) => (d.id === syncRes.device.id ? syncRes.device : d)));
      setNotice(syncRes.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo vincular la app IPTV.');
    } finally {
      setSavingDevice(false);
    }
  };

  const handleSyncDevice = async (deviceId: string) => {
    setError('');
    setNotice('');
    setSyncingDeviceId(deviceId);
    try {
      const res = await api.syncIptvDevice(token, deviceId);
      setDevices((prev) => prev.map((d) => (d.id === res.device.id ? res.device : d)));
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo sincronizar el dispositivo.');
    } finally {
      setSyncingDeviceId(null);
    }
  };

  const handleDeleteDevice = async (deviceId: string) => {
    setError('');
    try {
      await api.deleteIptvDevice(token, deviceId);
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo desvincular el dispositivo.');
    }
  };

  const handleRotateCodes = async () => {
    setError('');
    setNotice('');
    setRotating(true);
    try {
      const res = await api.rotateIptvKey(token);
      onUserUpdated(res.user);
      setNotice('Tus códigos Smart TV / M3U fueron renovados de forma segura.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron regenerar los códigos.');
    } finally {
      setRotating(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSendingTicket(true);
    try {
      const res = await api.submitSupportTicket(token, {
        channelName: ticketChannelName,
        issueType: ticketIssue,
        description: ticketDesc || ticketIssue,
      });
      setNotice(res.message);
      setTicketChannelName('');
      setTicketDesc('');
      const refreshed = await api.getMySupportTickets(token);
      setTickets(refreshed.tickets);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo enviar el reporte.');
    } finally {
      setSendingTicket(false);
    }
  };

  const guide = BRAND_GUIDES[brand];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-4xl max-h-[92vh] bg-[#121721] border border-white/10 rounded-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <Tv className="w-5 h-5 text-rose-500" />
              Conectar Apps IPTV (Android / Smart TV) y Códigos M3U
            </h2>
            <p className="text-xs text-slate-400">
              Plan activo: <span className="text-white font-medium">{PLAN_DEFINITIONS[user.planTier].name}</span>
              {' · '}Carga tus canales en IPTV Smarters, TiviMate, SS IPTV, Smart IPTV y Televizo.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#0A0D12] border border-white/[0.08] rounded-lg">
              <button
                type="button"
                onClick={() => setActiveTab('connect')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'connect' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                Conectar App IPTV
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('brands')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  activeTab === 'brands' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Enlaces M3U / Xtream
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('support')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === 'support' ? 'bg-rose-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LifeBuoy className="w-3.5 h-3.5" />
                Soporte
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {activeTab === 'connect' && (
            <div className="space-y-6">
              {/* Pair Android / Smart TV App Form */}
              <form
                onSubmit={(e) => void handleRegisterDevice(e)}
                className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-5 space-y-4"
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Plus className="w-4 h-4 text-rose-400" />
                    Vincular App IPTV Descargada en Android o Smart TV
                  </h3>
                  <p className="text-xs text-slate-400">
                    Registra tu televisor o celular para enviarle directamente los canales de los 40 países, fútbol mundial y estrenos VOD.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Nombre del TV / Celular</label>
                    <input
                      type="text"
                      required
                      value={devName}
                      onChange={(e) => setDevName(e.target.value)}
                      placeholder="Ej. TV Sala Samsung, Celular Android"
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Marca / Sistema</label>
                    <select
                      value={devBrand}
                      onChange={(e) => setDevBrand(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      <option value="Samsung Smart TV (Tizen)">Samsung Smart TV (Tizen)</option>
                      <option value="LG Smart TV (webOS)">LG Smart TV (webOS)</option>
                      <option value="Philips Smart TV (Android / Saphi)">Philips Smart TV (Android / Saphi)</option>
                      <option value="Xiaomi Mi TV / TV Box">Xiaomi Mi TV / TV Box / Stick</option>
                      <option value="TCL Smart TV (Google / Roku)">TCL Smart TV (Google TV / Roku)</option>
                      <option value="Master-G Smart TV">Master-G Smart TV (Android / AOSP)</option>
                      <option value="Android TV / Celular">Android TV / Celular / TV Box</option>
                      <option value="Hisense / Sony / JVC / AOC / Otros">Hisense / Sony / JVC / AOC / Otros</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Aplicación IPTV Instalada</label>
                    <select
                      value={devApp}
                      onChange={(e) => setDevApp(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      {IPTV_APPS_LIST.map((app) => (
                        <option key={app} value={app}>
                          {app}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      MAC o Código de App (Opcional)
                    </label>
                    <input
                      type="text"
                      value={devIdentifier}
                      onChange={(e) => setDevIdentifier(e.target.value)}
                      placeholder="Ej. AA:BB:CC:11:22:33 o Código TV"
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Enviar Género Específico (Opcional)
                    </label>
                    <select
                      value={devGenre}
                      onChange={(e) => setDevGenre(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      <option value="">Todos los géneros de mi plan</option>
                      {CHANNEL_GENRES.filter((g) => g !== 'Adultos +18').map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Enviar País Específico (Opcional)
                    </label>
                    <select
                      value={devCountry}
                      onChange={(e) => setDevCountry(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      <option value="">Todos los países (40 Países)</option>
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.flag} {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingDevice}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {savingDevice ? 'Conectando y enviando canales...' : 'Conectar App IPTV y Cargar Canales'}
                </button>
              </form>

              {/* Connected Devices List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                    Mis Aplicaciones IPTV Conectadas ({devices.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => void loadDevices()}
                    className="text-xs text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingDevices ? 'animate-spin' : ''}`} />
                    Actualizar
                  </button>
                </div>

                {loadingDevices ? (
                  <p className="text-xs text-slate-400">Cargando dispositivos conectados...</p>
                ) : devices.length === 0 ? (
                  <p className="text-xs text-slate-500 bg-[#0A0D12] border border-white/[0.06] rounded-xl p-4">
                    Aún no registraste ninguna app IPTV. Completa el formulario de arriba para vincular tu Samsung, LG, Android TV o celular.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {devices.map((dev) => {
                      const dParams = new URLSearchParams();
                      dParams.set('usuario', iptvCode || user.name);
                      dParams.set('token', iptvKey);
                      if (dev.filterCountry) dParams.set('country', dev.filterCountry);
                      if (dev.filterGenre) dParams.set('genre', dev.filterGenre);
                      const devM3u = `${origin}/${userContractedSlug}.m3u?${dParams.toString()}`;

                      return (
                        <div
                          key={dev.id}
                          className="p-4 rounded-xl bg-[#0A0D12] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-white">{dev.deviceName}</span>
                              <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-600/20 text-emerald-300 border border-emerald-500/30">
                                {dev.appName}
                              </span>
                              <span className="text-[11px] text-slate-400">{dev.brand}</span>
                            </div>
                            <p className="text-[11px] text-slate-400 font-mono-tabular">
                              {dev.deviceIdentifier ? `MAC/ID: ${dev.deviceIdentifier} · ` : ''}
                              Filtro: {dev.filterCountry || 'Todos los países'} · {dev.filterGenre || 'Todos los géneros'}
                              {dev.lastSyncAt
                                ? ` · Última carga: ${new Date(dev.lastSyncAt).toLocaleString('es-PE')}`
                                : ''}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => copyText(`dev-${dev.id}`, devM3u)}
                              className="px-2.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-xs text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === `dev-${dev.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedKey === `dev-${dev.id}` ? 'Copiado' : 'Copiar M3U'}
                            </button>
                            <button
                              type="button"
                              disabled={syncingDeviceId === dev.id}
                              onClick={() => void handleSyncDevice(dev.id)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${syncingDeviceId === dev.id ? 'animate-spin' : ''}`}
                              />
                              Enviar Canales
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteDevice(dev.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                              aria-label={`Eliminar ${dev.deviceName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Quick Connection summary: direct M3U URL for passwordless apps vs Xtream */}
              <div className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-white">
                    {selectedDevRequiresCreds
                      ? `Acceso Xtream para ${devApp.split(' (')[0]} (Servidor + Usuario + Contraseña):`
                      : `Acceso Directo para ${devApp.split(' (')[0]} (Sin usuario ni contraseña — solo pega el enlace .M3U):`}
                  </p>
                  {!selectedDevRequiresCreds && (
                    <button
                      type="button"
                      onClick={() => setShowXtreamDetails((p) => !p)}
                      className="text-[11px] text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
                    >
                      {showXtreamDetails ? 'Ocultar datos Xtream' : 'Ver datos Xtream (opcional)'}
                    </button>
                  )}
                </div>
                {!selectedDevRequiresCreds ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="text"
                      readOnly
                      value={m3uUrl}
                      className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-emerald-300 font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => copyText('quick_m3u', m3uUrl)}
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'quick_m3u' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'quick_m3u' ? '¡Copiada!' : 'Copiar URL .M3U'}
                    </button>
                  </div>
                ) : null}
                {(selectedDevRequiresCreds || showXtreamDetails) && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono-tabular">
                    <div className="p-2.5 rounded-lg bg-[#121721] border border-white/[0.06] truncate">
                      <span className="text-slate-400 block text-[10px]">Nombre del Servidor (URL):</span>
                      <span className="text-cyan-300">{origin}</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#121721] border border-white/[0.06]">
                      <span className="text-slate-400 block text-[10px]">Usuario:</span>
                      <span className="text-emerald-300 font-semibold">{iptvCode || 'GV-ACTIVO'}</span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#121721] border border-white/[0.06] truncate">
                      <span className="text-slate-400 block text-[10px]">Contraseña / Clave:</span>
                      <span className="text-amber-300">{iptvKey}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'brands' && (
            <>
              {/* Important clarification about Pluto TV vs SS IPTV / M3U Apps */}
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 space-y-1.5 text-xs">
                <p className="font-semibold text-amber-200">
                  Sobre Pluto TV y apps compatibles en Samsung, LG, Philips, Xiaomi, TCL y Master-G:
                </p>
                <p className="text-slate-300 leading-relaxed">
                  <strong>Pluto TV</strong> es una plataforma cerrada con sus propios canales gratuitos y{' '}
                  <strong>no permite cargar listas M3U ni códigos Xtream</strong>. Para conectar GlobalVision TV en esas marcas, instala desde la tienda de tu TV{' '}
                  <strong>SS IPTV</strong>, <strong>OTTPlayer</strong>, <strong>IPTV Smarters Pro</strong>, <strong>TiviMate</strong> o <strong>Televizo</strong> y usa los enlaces de abajo.
                </p>
              </div>

              {/* Brand Selector */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {(Object.entries(BRAND_GUIDES) as Array<[TvBrandId, (typeof BRAND_GUIDES)[TvBrandId]]>).map(
                  ([id, info]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setBrand(id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        brand === id
                          ? 'bg-rose-600/15 border-rose-500 text-white'
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        {id === 'xiaomi' ? (
                          <Smartphone className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        ) : (
                          <Tv className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                        <span className="truncate">{info.label}</span>
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1 truncate">{info.platform}</p>
                    </button>
                  )
                )}
              </div>

              {/* Server M3U & Packages OK Banner */}
              <div className="bg-[#0A0D12] border border-cyan-500/30 rounded-xl p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span className="font-semibold text-white">
                      {serverStatus
                        ? `${serverStatus.serverName} · ${serverStatus.serverConnected ? 'Listas M3U Conectadas al Servidor' : 'Sin conexión'} (${serverStatus.okPackagesCount}/${serverStatus.totalVerifiedPackages} Paquetes OK)`
                        : 'Verificando estado M3U de tus paquetes en el servidor...'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={loadingServerStatus}
                    onClick={() => void loadServerStatus()}
                    className="px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-[11px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingServerStatus ? 'animate-spin' : ''}`} />
                    {loadingServerStatus ? 'Verificando...' : 'Comprobar Servidor M3U'}
                  </button>
                </div>
                {serverStatus && (
                  <div className="flex flex-wrap gap-1.5">
                    {serverStatus.packages.map((vp) => (
                      <span
                        key={vp.packageId}
                        className={`px-2 py-0.5 rounded border text-[11px] ${
                          vp.ok
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                            : 'bg-white/5 border-white/10 text-slate-400'
                        }`}
                      >
                        {vp.name}: {vp.ok ? `OK (${vp.channelCount})` : vp.statusLabel}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Filter & Format Options */}
              <div className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Filtrar País (40 Países)</label>
                  <select
                    value={countryFilter}
                    onChange={(e) => setCountryFilter(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todos los países de mi plan</option>
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                    <option value="INT">🌎 Internacional</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Filtrar Género</label>
                  <select
                    value={genreFilter}
                    onChange={(e) => setGenreFilter(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todos los géneros</option>
                    {CHANNEL_GENRES.filter((g) => g !== 'Adultos +18').map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Categoría (Opcional)</label>
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value as '' | ChannelCategory)}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todas las categorías</option>
                    <option value="open">Señal Abierta</option>
                    <option value="premium">Premium y Cable Cine</option>
                    <option value="football">Fútbol en Vivo</option>
                    <option value="mexican_movies">Estrenos y Cine MX</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Modo de Salida IPTV</label>
                  <select
                    value={streamFormat}
                    onChange={(e) =>
                      setStreamFormat(e.target.value as 'direct' | 'proxy' | 'server')
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                  >
                    <option value="server">
                      Conectado al Servidor (Relay + Pro Server Anti-bloqueo)
                    </option>
                    <option value="proxy">Relay Proxy (Anti-bloqueo)</option>
                    <option value="direct">Directo HLS/M3U8 (Smart TV / Android)</option>
                  </select>
                </div>
              </div>

              {/* Valid M3U, M3U8 & XMLTV URLs */}
              <div className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    Enlaces Válidos M3U, M3U8 y Guía EPG XMLTV para {guide.label}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadM3u(m3uUrl, `globalvision-${iptvCode || 'tv'}.m3u`)
                      }
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar .M3U
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadM3u(m8uUrl, `globalvision-${iptvCode || 'tv'}.m8u`)
                      }
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar .M8U
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleDownloadM3u(m3u8Url, `globalvision-${iptvCode || 'tv'}.m3u8`)
                      }
                      className="px-3 py-1.5 rounded-lg border border-white/15 hover:bg-white/5 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar .M3U8
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyRawM3u()}
                      className="px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-xs text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'raw-m3u' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'raw-m3u' ? 'Copiado' : 'Copiar #EXTM3U'}
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-100 space-y-2">
                  <p className="leading-relaxed">
                    <strong>SS IPTV, Smart IPTV y OTTPlayer NO piden usuario ni contraseña:</strong> el acceso viaja incluido dentro del enlace <strong>.M3U / .M8U</strong> (pega el enlace en <em>Listas externas</em> o sube el archivo con <strong>&quot;Descargar .M3U&quot;</strong> en <span className="underline">ss-iptv.com/users/playlist</span>).
                  </p>
                  {showServerOriginConfig && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-[11px] text-slate-300">Dominio público del servidor para Smart TV:</span>
                      <input
                        type="url"
                        value={serverOriginDraft}
                        onChange={(e) => setServerOriginDraft(e.target.value)}
                        placeholder="http://ais-pre-...run.app o http://tv.tu-dominio.com"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/15 text-[11px] text-white font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            const saved = setPublicServerOrigin(serverOriginDraft);
                            setPublicOrigin(saved);
                            setNotice(
                              serverOriginDraft.trim()
                                ? `Enlaces Smart TV actualizados al servidor HTTP: ${saved}`
                                : 'Dominio del servidor restablecido al origen público HTTP.'
                            );
                          } catch {
                            setError('Ingresa una URL válida del servidor (ej. http://tv.tu-dominio.com).');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        Aplicar Dominio
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      URL Lista M3U (Smart IPTV / SS IPTV / Televizo / Kodi)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={m3uUrl}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-slate-200 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('m3u', m3uUrl)}
                        className="px-3 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedKey === 'm3u' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'm3u' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      URL Lista M3U8 (VLC / Reproductores HLS / Apple TV / LG webOS)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={m3u8Url}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-slate-200 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('m3u8', m3u8Url)}
                        className="px-3 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedKey === 'm3u8' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'm3u8' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      URL Universal Corta (/lista.m3u — SS IPTV / Smart IPTV / Televizo / VLC)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={listaM3uUrl}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-cyan-300 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('listam3u', listaM3uUrl)}
                        className="px-3 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedKey === 'listam3u' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'listam3u' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      URL Universal Corta (.m8u — Reproductores M8U / Smart TV)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={listaM8uUrl}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-amber-300 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('listam8u', listaM8uUrl)}
                        className="px-3 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedKey === 'listam8u' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'listam8u' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      URL Xtream M3U (/get.php — IPTV Smarters / TiviMate / XCIPTV)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={getPhpUrl}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-emerald-300 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('getphp', getPhpUrl)}
                        className="px-3 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedKey === 'getphp' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'getphp' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      URL Guía de Programación XMLTV EPG (TiviMate / IPTV Smarters / Kodi)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={xmltvUrl}
                        className="flex-1 px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-slate-200 font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => copyText('xmltv', xmltvUrl)}
                        className="px-3 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedKey === 'xmltv' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'xmltv' ? 'Copiado' : 'Copiar'}
                      </button>
                    </div>
                  </div>
                </div>

                <PackageUrlsMatrix
                  serverUrl={origin}
                  usuario={iptvCode || user.name}
                  token={iptvKey}
                  highlightPaquete={
                    user.planTier === 'full_futbol' || user.planTier === 'vip_total'
                      ? 'Premium'
                      : user.planTier === 'estandar'
                        ? 'Clasico'
                        : 'Standar'
                  }
                  adultEnabled={Boolean(user.adultEnabled || user.role === 'admin')}
                  expired={isUserExpired}
                  onDownload={(u, f) => void handleDownloadM3u(u, f)}
                />
              </div>

              <M3uVlcVideoTester
                defaultUrl={m3uUrl}
                serverUrl={origin}
                usuario={iptvCode || user.name}
                password={iptvKey}
                onNotice={(msg) => setNotice(msg)}
                onError={(msg) => setError(msg)}
              />

              {/* Xtream Codes / Device Activation Codes */}
              <div className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-rose-400" />
                      Códigos de Programación Xtream / App IPTV
                    </h3>
                    <p className="text-xs text-slate-400">
                      Compatibles con TV en Vivo + Películas de Estreno VOD en IPTV Smarters Pro, TiviMate, Televizo y OTT Navigator.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={rotating}
                    onClick={() => void handleRotateCodes()}
                    className="px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-xs text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                    Regenerar Códigos
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-lg bg-[#121721] border border-white/[0.06] space-y-1">
                    <span className="text-[11px] text-slate-400">URL del Servidor (HTTP)</span>
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs text-cyan-300 font-mono-tabular truncate">{origin}</code>
                      <button
                        type="button"
                        onClick={() => copyText('srv', origin)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Copiar servidor"
                      >
                        {copiedKey === 'srv' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#121721] border border-white/[0.06] space-y-1">
                    <span className="text-[11px] text-slate-400">Usuario</span>
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs text-emerald-300 font-mono-tabular font-semibold">
                        {iptvCode || 'GV-ACTIVO'}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyText('code', iptvCode)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Copiar código TV"
                      >
                        {copiedKey === 'code' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-[#121721] border border-white/[0.06] space-y-1">
                    <span className="text-[11px] text-slate-400">Contraseña / Clave</span>
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs text-amber-300 font-mono-tabular truncate">
                        {iptvKey || '—'}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyText('key', iptvKey)}
                        className="text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Copiar clave IPTV"
                      >
                        {copiedKey === 'key' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Brand Programming Guide */}
              <div className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    Guía de programación: {guide.label}
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    Apps compatibles: {guide.recommendedApps.join(' · ')}
                  </span>
                </div>
                <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside">
                  {guide.steps.map((step, i) => (
                    <li key={i} className="leading-relaxed">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}

          {activeTab === 'support' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => void handleSubmitTicket(e)}
                className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-5 space-y-4"
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-white">
                    Reportar Falla o Solicitar Soporte de Canal
                  </h3>
                  <p className="text-xs text-slate-400">
                    Tu reporte llega directo al área de Soporte de Canales del Administrador para reparar la señal o enviarte un enlace M3U actualizado.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Canal afectado</label>
                    <input
                      type="text"
                      required
                      value={ticketChannelName}
                      onChange={(e) => setTicketChannelName(e.target.value)}
                      placeholder="Ej. América TV, Chilevisión, TNT, Cartoon Network..."
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Tipo de problema</label>
                    <select
                      value={ticketIssue}
                      onChange={(e) => setTicketIssue(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      <option value="Sin señal / Pantalla negra">Sin señal / Pantalla negra</option>
                      <option value="Error en Smart TV / App IPTV">Error en Smart TV / App IPTV</option>
                      <option value="Audio desfasado o sin sonido">Audio desfasado o sin sonido</option>
                      <option value="Canal congelado / buffering">Canal congelado / buffering</option>
                      <option value="Solicitar nuevo canal M3U">Solicitar nuevo canal M3U</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Detalle adicional (TV o app usada)</label>
                  <textarea
                    rows={2}
                    value={ticketDesc}
                    onChange={(e) => setTicketDesc(e.target.value)}
                    placeholder="Ej. En IPTV Smarters o Samsung Smart IPTV se queda cargando el enlace..."
                    className="w-full px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={sendingTicket}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingTicket ? 'Enviando...' : 'Enviar a Soporte de Canales'}
                </button>
              </form>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                  Mis Reportes Recientes
                </h4>
                {loadingTickets ? (
                  <p className="text-xs text-slate-400">Cargando historial...</p>
                ) : tickets.length === 0 ? (
                  <p className="text-xs text-slate-500">No has enviado reportes de soporte todavía.</p>
                ) : (
                  <div className="space-y-2">
                    {tickets.map((t) => (
                      <div
                        key={t.id}
                        className="p-4 rounded-xl bg-[#0A0D12] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-white">{t.channelName}</span>
                            <span className="text-[11px] text-slate-400">· {t.issueType}</span>
                          </div>
                          <p className="text-xs text-slate-400">{t.description}</p>
                          {t.adminNote && (
                            <p className="text-xs text-emerald-300">
                              Respuesta Soporte: {t.adminNote}
                            </p>
                          )}
                        </div>
                        <span
                          className={`text-[11px] font-medium px-2.5 py-1 rounded-md self-start sm:self-center shrink-0 ${
                            t.status === 'resolved'
                              ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                              : 'bg-amber-600/20 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {t.status === 'resolved' ? 'Resuelto' : 'En revisión'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

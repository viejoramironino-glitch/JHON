import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getRedirectResult, onAuthStateChanged, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Crown,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Globe,
  Languages,
  Layers,
  Lock,
  LogOut,
  Music,
  Search,
  Server,
  Settings,
  ShieldAlert,
  Smile,
  Trophy,
  Tv,
  UserCircle,
  X,
} from 'lucide-react';
import { AdminPanel } from './components/AdminPanel.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { ChannelCard } from './components/ChannelCard.tsx';
import {
  PlatformBrandIcon,
  type StreamingPlatformKey,
} from './components/ChannelIcon.tsx';
import { LivePlayerModal } from './components/LivePlayerModal.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PendingServiceScreen } from './components/PendingServiceScreen.tsx';
import { PlanExplorerModal } from './components/PlanExplorerModal.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { ResellerPanel } from './components/ResellerPanel.tsx';
import { SmartTvModal } from './components/SmartTvModal.tsx';
import { VodDetailModal } from './components/VodDetailModal.tsx';
import { ApiError, api, buildFirebaseAdminProfile } from './lib/api.ts';
import {
  buildMusicCountryFolderSummaries,
  type ChannelFolderKey,
  type CountryFolderSummary,
} from './lib/channelFolders.ts';
import {
  auth,
  FIRESTORE_PRICING_URL,
  FIRESTORE_UPGRADE_URL,
  isFirestoreQuotaExceeded,
  subscribeFirestoreQuotaState,
  testFirestoreConnection,
} from './lib/firebase.ts';
import { getCatalogSummaryCounts, getLocalCatalogChannels, isAdminEmail } from './lib/localCatalog.ts';
import {
  CHANNEL_GENRES,
  COUNTRIES,
  PLAN_DEFINITIONS,
  REGION_ORDER,
  type ChannelItem,
  type CountryCode,
  type PluginItem,
  type RegionName,
  type UserProfile,
} from './types.ts';

type MainSection =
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
type CountrySignalFilter = 'all' | 'open' | 'premium' | 'favorites';

function worldGroupedByGenreMap(
  groups: Array<{ genre: string; items: ChannelItem[] }>,
  expandedGroups: Record<string, boolean>,
  toggleGroupExpand: (groupKey: string, defaultOpen: boolean) => void,
  prefix: 'mov' | 'ser',
  onPlay: (ch: ChannelItem) => void,
  onToggleFavorite: (ch: ChannelItem) => Promise<void>
) {
  return groups.map((grp, idx) => {
    const groupKey = `${prefix}:${grp.genre}`;
    const defaultOpen = groups.length <= 4 || idx < 3;
    const isOpen = expandedGroups[groupKey] ?? defaultOpen;
    return (
      <div
        key={groupKey}
        className="rounded-xl bg-[#121721] border border-white/[0.08] overflow-hidden"
      >
        <button
          type="button"
          onClick={() => toggleGroupExpand(groupKey, defaultOpen)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {isOpen ? (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            )}
            <span className="text-sm font-semibold text-white truncate">{grp.genre}</span>
          </div>
          <span
            className={`text-xs font-mono-tabular shrink-0 ${
              prefix === 'mov' ? 'text-emerald-300' : 'text-rose-300'
            }`}
          >
            {grp.items.length} títulos
          </span>
        </button>

        {isOpen && (
          <div className="p-4 pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {grp.items.map((ch) => (
              <ChannelCard
                key={ch.id}
                channel={ch}
                onPlay={onPlay}
                onToggleFavorite={(c) => void onToggleFavorite(c)}
              />
            ))}
          </div>
        )}
      </div>
    );
  });
}

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authBooting, setAuthBooting] = useState(true);

  const [resetTokenFromUrl, setResetTokenFromUrl] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('resetToken');
  });

  const [resellerSlugFromUrl, setResellerSlugFromUrl] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const qSlug = params.get('revendedor');
    if (qSlug) return qSlug.trim();
    const match = window.location.pathname.match(/^\/revendedor\/([^/]+)\/?$/i);
    return match ? decodeURIComponent(match[1]) : null;
  });

  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [totalCatalogCount, setTotalCatalogCount] = useState<number>(0);
  const [unlockedCount, setUnlockedCount] = useState<number>(0);
  const [openTotalCount, setOpenTotalCount] = useState<number>(0);
  const [premiumTotalCount, setPremiumTotalCount] = useState<number>(0);
  const [activeCountryCodes, setActiveCountryCodes] = useState<string[] | null>(null);
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [channelsError, setChannelsError] = useState('');

  const [section, setSection] = useState<MainSection>('carpetas');
  const [activeFolder, setActiveFolder] = useState<
    Extract<ChannelFolderKey, 'football' | 'premium' | 'hbo' | 'music' | 'country'>
  >('football');
  const [folderCountryCode, setFolderCountryCode] = useState<string>('');
  const [folderCounts, setFolderCounts] = useState<{
    football: number;
    premium: number;
    hbo: number;
    music: number;
    country: number;
    totalLive: number;
  }>({ football: 0, premium: 0, hbo: 0, music: 0, country: 0, totalLive: 0 });
  const [countryFolders, setCountryFolders] = useState<CountryFolderSummary[]>([]);
  const [selectedRegion, setSelectedRegion] = useState<'all' | RegionName>('all');
  const [selectedCountry, setSelectedCountry] = useState<CountryCode | 'ALL'>('PE');
  const [countryFilter, setCountryFilter] = useState<CountrySignalFilter>('all');
  const [moviesGenreFilter, setMoviesGenreFilter] = useState<string>('all');
  const [moviesCountryFilter, setMoviesCountryFilter] = useState<CountryCode | 'ALL'>('ALL');
  const [seriesGenreFilter, setSeriesGenreFilter] = useState<string>('all');
  const [kidsSubFilter, setKidsSubFilter] = useState<
    'all' | 'live' | 'Películas Infantiles' | 'Cuentos Infantiles'
  >('all');
  const [musicCountryFilter, setMusicCountryFilter] = useState<string>('');
  const [musicMediaFilter, setMusicMediaFilter] = useState<'all' | 'vod' | 'live'>('all');
  const [footballSourceFilter, setFootballSourceFilter] = useState<'all' | 'directv'>('all');
  const [footballContinentFilter, setFootballContinentFilter] = useState<string>('all');
  const [superPremiumGenreFilter, setSuperPremiumGenreFilter] = useState<string>('all');
  const [proServerStatus, setProServerStatus] = useState<{
    serverName: string;
    protocol: string;
    totalChannels: number;
    liveChannels: number;
    nodes: Array<{ id: string; label: string; status: string; channels: number }>;
  } | null>(null);
  const [adultMediaFilter, setAdultMediaFilter] = useState<'all' | 'live' | 'vod'>('all');
  const [worldRegionFilter, setWorldRegionFilter] = useState<string>('');
  const [worldCountryFilter, setWorldCountryFilter] = useState<string>('');
  const [worldGenreFilter, setWorldGenreFilter] = useState<string>('');
  const [worldLanguageFilter, setWorldLanguageFilter] = useState<string>('');
  const [worldMediaFilter, setWorldMediaFilter] = useState<'all' | 'live' | 'vod'>('all');
  const [displayLimit, setDisplayLimit] = useState<number>(48);
  const [viewAllMode, setViewAllMode] = useState<boolean>(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [activeChannel, setActiveChannel] = useState<ChannelItem | null>(null);
  const [detailChannel, setDetailChannel] = useState<ChannelItem | null>(null);
  const [initialPlaybackEpisode, setInitialPlaybackEpisode] = useState<{
    season?: number;
    episode?: number;
  } | null>(null);
  const [playerMinimized, setPlayerMinimized] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showSmartTvModal, setShowSmartTvModal] = useState(false);
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [quotaBanner, setQuotaBanner] = useState(() => isFirestoreQuotaExceeded());

  useEffect(() => subscribeFirestoreQuotaState(setQuotaBanner), []);

  // Adult (+18) optional 4-digit PIN gate state
  const [adultUnlocked, setAdultUnlocked] = useState(false);
  const [adultPinInput, setAdultPinInput] = useState('');
  const [showUnlockPin, setShowUnlockPin] = useState(false);
  const [adultGateError, setAdultGateError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [inlineAdultPin, setInlineAdultPin] = useState('');
  const [showInlinePin, setShowInlinePin] = useState(false);
  const [pinActionLoading, setPinActionLoading] = useState(false);
  const [pinActionMsg, setPinActionMsg] = useState('');

  // Image fallback flags
  const [footballBannerErr, setFootballBannerErr] = useState(false);
  const [cinemaBannerErr, setCinemaBannerErr] = useState(false);
  const [adultBannerErr, setAdultBannerErr] = useState(false);

  const [catalogSyncTick, setCatalogSyncTick] = useState(0);

  const loggingOutRef = useRef(false);
  const tokenRef = useRef<string | null>(token);
  const proLoadedRef = useRef(false);
  const pluginsLoadedRef = useRef(false);
  const lastVisibilityRefreshRef = useRef(0);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 150);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  // Persistent Firebase Auth session restore (sin llamadas a servidor backend)
  useEffect(() => {
    let active = true;
    let redirectChecked = false;

    const applyFirebaseSession = async (fbUser: FirebaseUser | null, fromRedirect = false) => {
      if (!active || loggingOutRef.current) return;
      if (!fbUser) {
        if (redirectChecked && active) {
          setAuthBooting(false);
        }
        return;
      }
      if (resetTokenFromUrl) {
        if (active) setAuthBooting(false);
        return;
      }

      // Administrador autorizado con Google: entra directo al Panel de Administrador sin servidor
      if (isAdminEmail(fbUser.email)) {
        if (resellerSlugFromUrl && !fromRedirect) {
          if (active) setAuthBooting(false);
          return;
        }
        if (resellerSlugFromUrl && fromRedirect) {
          setResellerSlugFromUrl(null);
          window.history.replaceState({}, '', '/');
        }
        if (active && !loggingOutRef.current) {
          setToken(`firebase-admin:${fbUser.uid}`);
          setUser(buildFirebaseAdminProfile(fbUser));
          setAuthBooting(false);
        }
        return;
      }

      try {
        const res = await api.getMe();
        if (!active || loggingOutRef.current) return;
        // Si abrió un enlace exclusivo de revendedor (?revendedor=slug), solo restaurar si coincide ese revendedor
        if (
          resellerSlugFromUrl &&
          (res.user.role !== 'reseller' ||
            (res.user.resellerSlug || '').toLowerCase() !== resellerSlugFromUrl.toLowerCase())
        ) {
          setAuthBooting(false);
          return;
        }
        setToken(res.token || `firebase:${fbUser.uid}`);
        setUser(res.user);
      } catch {
        // Sesión sin perfil válido aún; usuario puede iniciar sesión manualmente
      } finally {
        if (active) setAuthBooting(false);
      }
    };

    const bootAuth = async () => {
      if (resetTokenFromUrl) {
        if (active) setAuthBooting(false);
        return;
      }
      try {
        const redir = await getRedirectResult(auth).catch(() => null);
        redirectChecked = true;
        if (redir?.user) {
          await applyFirebaseSession(redir.user, true);
          return;
        }
        if (auth.currentUser) {
          await applyFirebaseSession(auth.currentUser, false);
        } else if (active) {
          setAuthBooting(false);
        }
      } catch {
        redirectChecked = true;
        if (active) setAuthBooting(false);
      }
    };

    void bootAuth();

    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (!redirectChecked && !fbUser) return;
      if (fbUser && tokenRef.current && tokenRef.current.endsWith(`:${fbUser.uid}`)) {
        return;
      }
      void applyFirebaseSession(fbUser, false);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [resetTokenFromUrl, resellerSlugFromUrl]);

  const loadChannelsAndPlugins = useCallback(
    async (authToken: string, alsoLoadPlugins = true, silent = false) => {
      if (!silent) {
        setChannelsLoading(true);
      }
      setChannelsError('');
      try {
        const queryFilters: Parameters<typeof api.getChannels>[1] = {
          section,
          q: debouncedSearch || undefined,
          limit: viewAllMode ? 15000 : Math.min(displayLimit, 15000),
        };
        if (section === 'carpetas') {
          queryFilters.folder = activeFolder;
          if ((activeFolder === 'country' || activeFolder === 'music') && folderCountryCode) {
            queryFilters.country = folderCountryCode;
          }
        } else if (section === 'countries') {
          queryFilters.region = selectedRegion !== 'all' ? selectedRegion : undefined;
          queryFilters.country = selectedCountry !== 'ALL' ? selectedCountry : undefined;
          if (countryFilter === 'open' || countryFilter === 'premium') {
            queryFilters.category = countryFilter;
          } else if (countryFilter === 'favorites') {
            queryFilters.favoritesOnly = true;
          }
        } else if (section === 'movies') {
          queryFilters.genre = moviesGenreFilter !== 'all' ? moviesGenreFilter : undefined;
          queryFilters.country = moviesCountryFilter !== 'ALL' ? moviesCountryFilter : undefined;
        } else if (section === 'series') {
          queryFilters.genre = seriesGenreFilter !== 'all' ? seriesGenreFilter : undefined;
        } else if (section === 'kids') {
          queryFilters.genre = kidsSubFilter !== 'all' ? kidsSubFilter : undefined;
        } else if (section === 'music') {
          queryFilters.country = musicCountryFilter || undefined;
          queryFilters.genre = musicMediaFilter !== 'all' ? musicMediaFilter : undefined;
        } else if (section === 'football') {
          queryFilters.source = footballSourceFilter;
          queryFilters.continent =
            footballContinentFilter !== 'all' ? footballContinentFilter : undefined;
        } else if (section === 'super_premium') {
          queryFilters.genre =
            superPremiumGenreFilter !== 'all' ? superPremiumGenreFilter : undefined;
        } else if (section === 'adult') {
          queryFilters.genre = adultMediaFilter !== 'all' ? adultMediaFilter : undefined;
        } else if (section === 'world') {
          queryFilters.region = worldRegionFilter || undefined;
          queryFilters.country = worldCountryFilter || undefined;
          queryFilters.genre = worldGenreFilter || undefined;
          queryFilters.language = worldLanguageFilter || undefined;
          queryFilters.mediaType = worldMediaFilter !== 'all' ? worldMediaFilter : undefined;
        }

        const shouldLoadPro = section === 'super_premium' || !proLoadedRef.current;
        const [chRes, plRes, proRes] = await Promise.all([
          api.getChannels(authToken, queryFilters),
          alsoLoadPlugins ? api.getPlugins(authToken) : Promise.resolve(null),
          shouldLoadPro ? api.getProServerStatus(authToken).catch(() => null) : Promise.resolve(null),
        ]);
        setChannels(chRes.channels);
        setTotalCount(chRes.totalCount);
        setTotalCatalogCount(chRes.totalCatalogCount);
        setUnlockedCount(chRes.unlockedCount);
        setOpenTotalCount(chRes.openTotalCount);
        setPremiumTotalCount(chRes.premiumTotalCount);
        setActiveCountryCodes(chRes.activeCountryCodes ?? null);
        if (chRes.folderCounts) {
          setFolderCounts(chRes.folderCounts);
        }
        if (chRes.countryFolders) {
          setCountryFolders(chRes.countryFolders);
        }
        if (plRes) {
          pluginsLoadedRef.current = true;
          setPlugins(plRes.plugins);
        }
        if (proRes) {
          proLoadedRef.current = true;
          setProServerStatus(proRes);
        }
      } catch (err) {
        if (err instanceof ApiError && err.code === 'SERVICE_DISABLED') {
          setChannels([]);
        } else if (!silent) {
          setChannelsError('No se pudo cargar la guía de canales.');
        }
      } finally {
        if (!silent) {
          setChannelsLoading(false);
        }
      }
    },
    [
      section,
      activeFolder,
      folderCountryCode,
      debouncedSearch,
      displayLimit,
      viewAllMode,
      selectedRegion,
      selectedCountry,
      countryFilter,
      moviesGenreFilter,
      moviesCountryFilter,
      seriesGenreFilter,
      kidsSubFilter,
      musicCountryFilter,
      musicMediaFilter,
      footballSourceFilter,
      footballContinentFilter,
      superPremiumGenreFilter,
      adultMediaFilter,
      worldRegionFilter,
      worldCountryFilter,
      worldGenreFilter,
      worldLanguageFilter,
      worldMediaFilter,
    ]
  );

  const loadChannelsRef = useRef(loadChannelsAndPlugins);
  useEffect(() => {
    loadChannelsRef.current = loadChannelsAndPlugins;
  }, [loadChannelsAndPlugins]);

  const userServiceActive = Boolean(user && (user.serviceEnabled || user.role === 'admin'));

  useEffect(() => {
    if (token && userServiceActive) {
      void loadChannelsAndPlugins(token, !pluginsLoadedRef.current, false);
    }
  }, [token, userServiceActive, loadChannelsAndPlugins]);

  // Real-time event bus + Firestore snapshot & BroadcastChannel auto-sync
  useEffect(() => {
    if (!token) return;
    const unsubEvents = api.subscribeEvents(token, (evt) => {
      if (evt.event === 'account_updated' && evt.data.user) {
        const updatedUser = evt.data.user;
        setUser(updatedUser);
        if (updatedUser.serviceEnabled || updatedUser.role === 'admin') {
          if (evt.data.packageId === 'pkg-extra-super-premium' && section === 'countries') {
            setSection('super_premium');
          } else if (evt.data.packageId === 'pkg-extra-adultos' && section === 'countries') {
            setSection('adult');
          }
          void loadChannelsRef.current(token, true, true);
        } else {
          setChannels([]);
          setActiveChannel(null);
        }
        if (evt.data.message) {
          setLiveToast(evt.data.message);
        }
      } else if (evt.event === 'channels_updated') {
        setCatalogSyncTick((t) => t + 1);
        void api
          .getMe(token)
          .then((res) => {
            setUser(res.user);
            if (res.token) setToken(res.token);
          })
          .catch(() => {});
        void loadChannelsRef.current(token, true, true);
        if (evt.data.packageName) {
          setLiveToast(`Paquete "${evt.data.packageName}" cargado en vivo en tu pantalla.`);
        }
      } else if (evt.event === 'demo_expired') {
        if (evt.data.user) {
          setUser(evt.data.user);
        } else {
          setUser((prev) => (prev ? { ...prev, serviceEnabled: false } : prev));
        }
        setChannels([]);
        setActiveChannel(null);
        setLiveToast(evt.data.message || 'Tu cuenta Demo Premium expiró automáticamente.');
      }
    });

    const unsubCatalog = api.subscribeCatalogChanges(() => {
      setCatalogSyncTick((t) => t + 1);
      if (user && (user.serviceEnabled || user.role === 'admin' || user.role === 'reseller')) {
        void loadChannelsRef.current(token, true, true);
        setLiveToast('Catálogo actualizado automáticamente en tiempo real.');
      }
    });

    const unsubUserDoc =
      user?.id && user.role === 'user'
        ? api.subscribeUserDoc(user.id, (updatedUser) => {
            setUser(updatedUser);
            if (updatedUser.serviceEnabled) {
              setCatalogSyncTick((t) => t + 1);
              void loadChannelsRef.current(token, true, true);
              setLiveToast('Tu plan y canales se actualizaron automáticamente.');
            } else {
              setChannels([]);
              setActiveChannel(null);
            }
          })
        : () => {};

    const handleResumeSync = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastVisibilityRefreshRef.current < 10 * 60 * 1000) return;
      lastVisibilityRefreshRef.current = now;
      if (user && (user.serviceEnabled || user.role === 'admin' || user.role === 'reseller')) {
        setCatalogSyncTick((t) => t + 1);
        void loadChannelsRef.current(token, false, true);
      }
    };

    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);

    return () => {
      unsubEvents();
      unsubCatalog();
      unsubUserDoc();
      window.removeEventListener('focus', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
    };
  }, [token, user?.id, user?.role, user?.serviceEnabled, section]);

  useEffect(() => {
    if (!liveToast) return;
    const t = window.setTimeout(() => setLiveToast(null), 6500);
    return () => window.clearTimeout(t);
  }, [liveToast]);

  // Automatic real-time playback cutoff the instant a Demo (hours) or Monthly subscription expires
  useEffect(() => {
    if (!user || user.role === 'admin' || !user.serviceEnabled) return;
    const expStr = user.demoExpiresAt || user.serviceExpiresAt;
    if (!expStr) return;
    const expMs = Date.parse(expStr);
    if (!Number.isFinite(expMs)) return;

    const triggerCutoff = () => {
      setActiveChannel(null);
      setDetailChannel(null);
      setInitialPlaybackEpisode(null);
      setPlayerMinimized(false);
      setChannels([]);
      setUser((prev) => (prev ? { ...prev, serviceEnabled: false } : prev));
      setLiveToast(
        user.isDemo
          ? 'Tu tiempo Demo finalizó y la señal se cortó automáticamente.'
          : 'Tu plan mensual venció y la señal se cortó automáticamente.'
      );
    };

    const remaining = expMs - Date.now();
    if (remaining <= 0) {
      triggerCutoff();
      return;
    }

    const delayMs = Math.min(remaining + 250, 2_147_000_000);
    const timeoutId = window.setTimeout(() => {
      if (Date.now() >= expMs) {
        triggerCutoff();
      }
    }, delayMs);
    const intervalId = window.setInterval(() => {
      if (Date.now() >= expMs) {
        triggerCutoff();
      }
    }, 15_000);

    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
    };
  }, [user]);

  const handleAuthenticated = (
    newToken: string,
    loggedUser: UserProfile
  ) => {
    setToken(newToken);
    setUser(loggedUser);
    setAdultUnlocked(false);
    setSection('countries');
    if (resetTokenFromUrl || resellerSlugFromUrl) {
      setResetTokenFromUrl(null);
      setResellerSlugFromUrl(null);
      window.history.replaceState({}, '', '/');
    }
  };

  const handleRefreshProfile = async () => {
    try {
      const res = await api.getMe(token);
      setUser(res.user);
      if (res.token) setToken(res.token);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await handleLogout();
      }
    }
  };

  const handleLogout = async () => {
    loggingOutRef.current = true;
    const currentToken = token;
    try {
      await signOut(auth).catch(() => {});
      await api.logout(currentToken).catch(() => {});
    } finally {
      setToken(null);
      setUser(null);
      setChannels([]);
      setPlugins([]);
      setActiveChannel(null);
      setDetailChannel(null);
      setInitialPlaybackEpisode(null);
      setPlayerMinimized(false);
      setShowProfileModal(false);
      setShowPlanModal(false);
      setShowSmartTvModal(false);
      setLiveToast(null);
      setAdultUnlocked(false);
      setSection('countries');
      window.setTimeout(() => {
        loggingOutRef.current = false;
      }, 300);
    }
  };

  const handlePlayChannel = (ch: ChannelItem) => {
    if (ch.lockedByPlan) {
      setShowPlanModal(true);
      return;
    }
    const isVodEntry =
      ch.mediaType === 'vod' ||
      Boolean(ch.seasons && ch.seasons.length > 0) ||
      ch.id.startsWith('ser-') ||
      ch.id.startsWith('mov-') ||
      ch.id.startsWith('mus-') ||
      ch.id.startsWith('kidmov-') ||
      ch.id.startsWith('cuento-') ||
      ch.id.startsWith('vod-') ||
      ch.id.startsWith('advod-');
    if (isVodEntry) {
      setDetailChannel(ch);
      return;
    }
    setInitialPlaybackEpisode(null);
    setActiveChannel(ch);
    setPlayerMinimized(false);
  };

  const handleToggleFavorite = async (ch: ChannelItem) => {
    if (!token) return;
    const nextFav = !ch.isFavorite;
    setChannels((prev) =>
      prev.map((item) => (item.id === ch.id ? { ...item, isFavorite: nextFav } : item))
    );
    if (activeChannel?.id === ch.id) {
      setActiveChannel({ ...ch, isFavorite: nextFav });
    }
    if (detailChannel?.id === ch.id) {
      setDetailChannel({ ...ch, isFavorite: nextFav });
    }
    try {
      if (nextFav) {
        await api.addFavorite(token, ch.id);
      } else {
        await api.removeFavorite(token, ch.id);
      }
    } catch {
      setChannels((prev) =>
        prev.map((item) => (item.id === ch.id ? { ...item, isFavorite: !nextFav } : item))
      );
    }
  };

  const handleUnlockAdult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setAdultGateError('');
    setVerifyingPin(true);
    try {
      await api.verifyAdultPin(token, adultPinInput);
      setAdultUnlocked(true);
      setAdultPinInput('');
    } catch (err) {
      setAdultGateError(err instanceof ApiError ? err.message : 'PIN inválido.');
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleSaveInlinePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (!/^\d{4}$/.test(inlineAdultPin)) {
      setPinActionMsg('Ingresa exactamente 4 dígitos numéricos.');
      return;
    }
    setPinActionLoading(true);
    setPinActionMsg('');
    try {
      const res = await api.updateProfile(token, { adultPin: inlineAdultPin });
      setUser(res.user);
      setInlineAdultPin('');
      setAdultUnlocked(true);
      setPinActionMsg('Clave de 4 dígitos guardada. Se pedirá al entrar a Adultos +18.');
    } catch (err) {
      setPinActionMsg(err instanceof ApiError ? err.message : 'No se pudo guardar la clave.');
    } finally {
      setPinActionLoading(false);
    }
  };

  const handleRemoveInlinePin = async () => {
    if (!token) return;
    setPinActionLoading(true);
    setPinActionMsg('');
    try {
      const res = await api.updateProfile(token, { removeAdultPin: true });
      setUser(res.user);
      setAdultUnlocked(true);
      setPinActionMsg('Clave eliminada. La sección Adultos +18 queda abierta directamente.');
    } catch (err) {
      setPinActionMsg(err instanceof ApiError ? err.message : 'No se pudo quitar la clave.');
    } finally {
      setPinActionLoading(false);
    }
  };

  const uploadedCountriesPool = useMemo(() => {
    if (user?.role === 'admin' || !activeCountryCodes) {
      return COUNTRIES;
    }
    const allowed = new Set(activeCountryCodes.map((c) => c.toUpperCase()));
    return COUNTRIES.filter((c) => allowed.has(c.code));
  }, [user?.role, activeCountryCodes]);

  const visibleRegions = useMemo(() => {
    const regionsWithCountries = new Set(uploadedCountriesPool.map((c) => c.region));
    return REGION_ORDER.filter((r) => regionsWithCountries.has(r));
  }, [uploadedCountriesPool]);

  const visibleCountries = useMemo(
    () =>
      selectedRegion === 'all'
        ? uploadedCountriesPool
        : uploadedCountriesPool.filter((c) => c.region === selectedRegion),
    [selectedRegion, uploadedCountriesPool]
  );

  useEffect(() => {
    if (selectedRegion !== 'all' && !visibleRegions.includes(selectedRegion)) {
      setSelectedRegion('all');
    }
  }, [selectedRegion, visibleRegions]);

  useEffect(() => {
    if (
      selectedCountry !== 'ALL' &&
      visibleCountries.length > 0 &&
      !visibleCountries.some((c) => c.code === selectedCountry)
    ) {
      setSelectedCountry(visibleCountries[0].code);
    }
  }, [visibleCountries, selectedCountry]);

  const selectedCountryInfo = useMemo(() => {
    if (selectedCountry === 'ALL') {
      return {
        code: 'ALL' as const,
        name: selectedRegion === 'all' ? 'Todos los Países' : `Países de ${selectedRegion}`,
        flag: '🌎',
        region: 'Internacional' as RegionName,
        language: 'Español',
      };
    }
    return (
      uploadedCountriesPool.find((c) => c.code === selectedCountry) ||
      uploadedCountriesPool[0] ||
      COUNTRIES[0]
    );
  }, [uploadedCountriesPool, selectedCountry, selectedRegion]);

  const countryChannels = useMemo(
    () => (section === 'countries' ? channels : []),
    [section, channels]
  );

  const openChannels = useMemo(
    () => countryChannels.filter((c) => c.category === 'open'),
    [countryChannels]
  );
  const premiumChannels = useMemo(
    () =>
      countryChannels.filter(
        (c) =>
          c.category === 'premium' ||
          c.category === 'football' ||
          (c.category === 'mexican_movies' && c.mediaType !== 'vod')
      ),
    [countryChannels]
  );

  const openGroupedByCountry = useMemo(() => {
    const map = new Map<string, { code: string; name: string; flag: string; items: ChannelItem[] }>();
    for (const ch of openChannels) {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      const countryMeta = COUNTRIES.find((c) => c.code === cc);
      const name = ch.countryName || countryMeta?.name || cc;
      const flag = countryMeta?.flag || '📺';
      const entry = map.get(cc) || { code: cc, name, flag, items: [] };
      entry.items.push(ch);
      map.set(cc, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [openChannels]);

  const premiumGroupedByCountry = useMemo(() => {
    const map = new Map<string, { code: string; name: string; flag: string; items: ChannelItem[] }>();
    for (const ch of premiumChannels) {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      const countryMeta = COUNTRIES.find((c) => c.code === cc);
      const name = ch.countryName || countryMeta?.name || cc;
      const flag = countryMeta?.flag || '📺';
      const entry = map.get(cc) || { code: cc, name, flag, items: [] };
      entry.items.push(ch);
      map.set(cc, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [premiumChannels]);

  const kidsChannels = useMemo(() => (section === 'kids' ? channels : []), [section, channels]);
  const musicChannels = useMemo(() => (section === 'music' ? channels : []), [section, channels]);
  const moviesChannels = useMemo(() => (section === 'movies' ? channels : []), [section, channels]);
  const seriesChannels = useMemo(() => (section === 'series' ? channels : []), [section, channels]);
  const footballChannels = useMemo(() => (section === 'football' ? channels : []), [section, channels]);
  const superPremiumChannels = useMemo(
    () => (section === 'super_premium' ? channels : []),
    [section, channels]
  );

  const catalogSummary = useMemo(() => getCatalogSummaryCounts(), [catalogSyncTick]);
  const musicCountryFolders = useMemo(
    () => buildMusicCountryFolderSummaries(getLocalCatalogChannels()),
    [catalogSyncTick]
  );

  const worldLanguages = useMemo(() => {
    const set = new Set<string>();
    for (const c of uploadedCountriesPool) {
      set.add(c.language);
    }
    return Array.from(set);
  }, [uploadedCountriesPool]);

  const worldFilteredCountries = useMemo(
    () =>
      worldRegionFilter
        ? uploadedCountriesPool.filter((c) => c.region === worldRegionFilter)
        : uploadedCountriesPool,
    [worldRegionFilter, uploadedCountriesPool]
  );

  const worldChannels = useMemo(() => (section === 'world' ? channels : []), [section, channels]);
  const adultChannels = useMemo(() => (section === 'adult' ? channels : []), [section, channels]);

  const moviesGroupedByGenre = useMemo(() => {
    const map = new Map<string, ChannelItem[]>();
    for (const ch of moviesChannels) {
      const g = ch.genre?.trim() || 'Cine y Estrenos';
      const arr = map.get(g) || [];
      arr.push(ch);
      map.set(g, arr);
    }
    return Array.from(map.entries()).map(([genre, items]) => ({ genre, items }));
  }, [moviesChannels]);

  const seriesGroupedByGenre = useMemo(() => {
    const map = new Map<string, ChannelItem[]>();
    for (const ch of seriesChannels) {
      const g = ch.genre?.trim() || 'Series y Novelas';
      const arr = map.get(g) || [];
      arr.push(ch);
      map.set(g, arr);
    }
    return Array.from(map.entries()).map(([genre, items]) => ({ genre, items }));
  }, [seriesChannels]);

  const countryFlagByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of COUNTRIES) {
      map.set(c.code.toUpperCase(), c.flag);
    }
    return map;
  }, []);

  const musicGroupedByCountry = useMemo(() => {
    const map = new Map<string, { code: string; name: string; flag: string; items: ChannelItem[] }>();
    for (const ch of musicChannels) {
      const cc = (ch.countryCode || 'INT').toUpperCase();
      const countryMeta = COUNTRIES.find((c) => c.code === cc);
      const name = ch.countryName || countryMeta?.name || cc;
      const flag = countryFlagByCode.get(cc) || countryMeta?.flag || '🎵';
      const entry = map.get(cc) || { code: cc, name, flag, items: [] };
      entry.items.push(ch);
      map.set(cc, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'es'));
  }, [musicChannels, countryFlagByCode]);

  const worldGroupedByCountryAndVod = useMemo(() => {
    const liveGroups = new Map<string, { code: string; label: string; flag: string; items: ChannelItem[] }>();
    const movieGenreGroups = new Map<string, ChannelItem[]>();
    const seriesGenreGroups = new Map<string, ChannelItem[]>();

    for (const ch of worldChannels) {
      const isSeries = Boolean(ch.seasons && ch.seasons.length > 0) || ch.id.startsWith('ser-');
      if (isSeries) {
        const g = ch.genre?.trim() || 'Series y Novelas';
        const arr = seriesGenreGroups.get(g) || [];
        arr.push(ch);
        seriesGenreGroups.set(g, arr);
      } else if (ch.mediaType === 'vod') {
        const g = ch.genre?.trim() || 'Películas VOD';
        const arr = movieGenreGroups.get(g) || [];
        arr.push(ch);
        movieGenreGroups.set(g, arr);
      } else {
        const cc = (ch.countryCode || 'INT').toUpperCase();
        const label = ch.countryName || cc;
        const flag = countryFlagByCode.get(cc) || '📺';
        const existing = liveGroups.get(cc) || { code: cc, label, flag, items: [] };
        existing.items.push(ch);
        liveGroups.set(cc, existing);
      }
    }

    return {
      liveCountries: Array.from(liveGroups.values()).sort((a, b) => a.label.localeCompare(b.label, 'es')),
      movieGenres: Array.from(movieGenreGroups.entries())
        .sort(([a], [b]) => a.localeCompare(b, 'es'))
        .map(([genre, items]) => ({ genre, items })),
      seriesGenres: Array.from(seriesGenreGroups.entries())
        .sort(([a], [b]) => a.localeCompare(b, 'es'))
        .map(([genre, items]) => ({ genre, items })),
    };
  }, [worldChannels, countryFlagByCode]);

  const toggleGroupExpand = (groupKey: string, defaultOpen: boolean) => {
    setExpandedGroups((prev) => {
      const current = prev[groupKey] ?? defaultOpen;
      return { ...prev, [groupKey]: !current };
    });
  };

  const handleOpenViewAllPackage = () => {
    setSection('world');
    setWorldRegionFilter('');
    setWorldCountryFilter('');
    setWorldGenreFilter('');
    setWorldLanguageFilter('');
    setWorldMediaFilter('all');
    setViewAllMode(true);
    setDisplayLimit(15000);
    setExpandedGroups({});
  };

  const currentPlaylist = channels;

  if (authBooting) {
    return (
      <div className="min-h-screen bg-[#0A0D12] text-slate-300 flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm">
          <Tv className="w-5 h-5 text-rose-500 animate-pulse" />
          <span>Cargando GlobalVision TV...</span>
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return (
      <>
        <AuthScreen
          initialResetToken={resetTokenFromUrl}
          initialResellerSlug={resellerSlugFromUrl}
          onAuthenticated={handleAuthenticated}
          onClearResetToken={() => {
            setResetTokenFromUrl(null);
            window.history.replaceState({}, '', '/');
          }}
          onClearResellerSlug={() => {
            setResellerSlugFromUrl(null);
            window.history.replaceState({}, '', '/');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Completely independent Admin Console when logged in as admin
  if (user.role === 'admin') {
    return (
      <>
        <AdminPanel
          token={token}
          currentUser={user}
          onChannelsChanged={async () => {
            await loadChannelsAndPlugins(token);
          }}
          onPluginsChanged={async () => {
            await loadChannelsAndPlugins(token);
          }}
          onLogout={() => void handleLogout()}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Completely independent Reseller Panel when logged in as reseller
  if (user.role === 'reseller') {
    return (
      <>
        <ResellerPanel
          token={token}
          currentUser={user}
          onUserUpdated={setUser}
          onLogout={() => void handleLogout()}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!user.serviceEnabled || (user.activeChannelsCount ?? 0) === 0) {
    return (
      <>
        <PendingServiceScreen
          token={token}
          user={user}
          onUserUpdated={setUser}
          onRefresh={handleRefreshProfile}
          onLogout={handleLogout}
        />
        <OfflineIndicator />
      </>
    );
  }

  const userPlan = PLAN_DEFINITIONS[user.planTier || 'basico'];

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col pb-20 md:pb-0">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#0A0D12]/90 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setSection('carpetas')}
            className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-white font-display whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-lg"
          >
            <Tv className="w-5 h-5 text-rose-500" />
            <span>GlobalVision TV</span>
          </button>

          <nav className="hidden lg:flex items-center gap-3.5 text-sm font-medium text-slate-400">
            {(
              [
                ['carpetas', 'Carpetas'],
                ['countries', 'Países'],
                ['movies', 'Películas'],
                ['series', 'Series y Novelas'],
                ['kids', 'Kids'],
                ['music', 'Música'],
                ['football', 'Fútbol'],
                ['super_premium', 'Super Premium Pro'],
                [
                  'world',
                  `Mis Activos (${(unlockedCount || totalCatalogCount).toLocaleString()})`,
                ],
                ['adult', 'Adultos +18'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection(key);
                  setDisplayLimit(key === 'movies' || key === 'series' || key === 'music' ? 140 : 48);
                }}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1 px-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                  section === key
                    ? 'text-white border-b-2 border-rose-500'
                    : key === 'carpetas'
                      ? 'text-amber-300 hover:text-white'
                      : key === 'super_premium'
                        ? 'text-cyan-300 hover:text-white'
                        : key === 'movies'
                          ? 'text-emerald-300 hover:text-white'
                          : 'hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#121721] hover:bg-white/10 border border-white/10 text-xs font-medium text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCircle className="w-4 h-4 text-slate-300" />
              <span className="max-w-[110px] truncate">{user.name}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-[40px] px-3 py-1.5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label="Cerrar sesión"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Cerrar sesión</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative w-full md:max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar canal o programa en vivo..."
                className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
              <span>
                Plan: <span className="text-white font-medium">{userPlan.name}</span>
                {user.isDemo && user.demoExpiresAt && (
                  <span className="ml-2 text-amber-300 font-mono-tabular">
                    · Demo vence:{' '}
                    {new Date(user.demoExpiresAt).toLocaleString('es-PE', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('carpetas');
                  setDisplayLimit(48);
                }}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  section === 'carpetas'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Carpetas TV
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('movies');
                  setDisplayLimit(140);
                }}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                  section === 'movies'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-emerald-200'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                Películas Gratis
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('super_premium');
                  setDisplayLimit(48);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  section === 'super_premium'
                    ? 'bg-cyan-600 text-white'
                    : 'bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/35 text-cyan-200'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                Super Premium Pro Gratis
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('series');
                  setDisplayLimit(140);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  section === 'series'
                    ? 'bg-rose-600 text-white'
                    : 'bg-[#121721] hover:bg-white/10 border border-white/10 text-slate-200'
                }`}
              >
                <Clapperboard className="w-3.5 h-3.5 text-rose-400" />
                Series y Novelas
              </button>
              <button
                type="button"
                onClick={handleOpenViewAllPackage}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  section === 'world' && viewAllMode
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Ver Todo ({userPlan.shortName})
              </button>
              <button
                type="button"
                onClick={() => setShowPlanModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Elegir Paquetes
              </button>
              <button
                type="button"
                onClick={() => setShowSmartTvModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#121721] hover:bg-white/10 border border-white/10 text-xs font-medium text-emerald-300 hover:text-white transition-colors cursor-pointer"
              >
                <Tv className="w-3.5 h-3.5" />
                Smart TV / Android M3U
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('music');
                  setDisplayLimit(140);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  section === 'music'
                    ? 'bg-fuchsia-600 border-fuchsia-500 text-white'
                    : 'bg-fuchsia-600/15 hover:bg-fuchsia-600/25 border-fuchsia-500/35 text-fuchsia-200'
                }`}
              >
                <Music className="w-3.5 h-3.5" />
                Música y Radios
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('kids');
                  setDisplayLimit(48);
                }}
                className={`lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  section === 'kids'
                    ? 'bg-rose-600 border-rose-500 text-white'
                    : 'bg-[#121721] border-white/10 text-slate-300'
                }`}
              >
                <Smile className="w-3.5 h-3.5" />
                Kids
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewAllMode(false);
                  setSection('adult');
                  setDisplayLimit(48);
                }}
                className={`lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  section === 'adult'
                    ? 'bg-rose-600 border-rose-500 text-white'
                    : 'bg-[#121721] border-white/10 text-slate-300'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                +18
              </button>
            </div>
          </div>

          {section === 'countries' && (
              <div className="flex items-center gap-1 p-1 bg-[#121721] border border-white/[0.08] rounded-lg overflow-x-auto">
                {(
                  [
                    ['all', 'Todos'],
                    ['open', 'Señal Abierta'],
                    ['premium', 'Canales Premium'],
                    ['favorites', 'Favoritos'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCountryFilter(key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      countryFilter === key
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>


        {((user.loadedPackages && user.loadedPackages.length > 0) ||
          (user.requestedPackages && user.requestedPackages.length > 0)) && (
          <section className="rounded-xl bg-[#121721] border border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400 font-medium">Paquetes aprobados en tu pantalla:</span>
              {(user.loadedPackages || []).map((pkg) => {
                const lower = pkg.name.toLowerCase();
                const targetSection: MainSection = lower.includes('super premium')
                  ? 'super_premium'
                  : lower.includes('adulto') || lower.includes('+18')
                    ? 'adult'
                    : lower.includes('fútbol') || lower.includes('futbol')
                      ? 'football'
                      : lower.includes('película') || lower.includes('pelicula') || lower.includes('cine')
                        ? 'movies'
                        : 'countries';
                return (
                  <button
                    key={pkg.name}
                    type="button"
                    onClick={() => {
                      setViewAllMode(false);
                      setSection(targetSection);
                      setDisplayLimit(48);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 text-emerald-200 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-medium">{pkg.name}</span>
                    <span className="text-emerald-300/80 font-mono-tabular">
                      ({pkg.channelCount.toLocaleString('es-ES')})
                    </span>
                  </button>
                );
              })}
            </div>
            {user.requestedPackages && user.requestedPackages.length > 0 && (
              <span className="text-[11px] text-amber-300">
                Solicitados pendientes de carga: {user.requestedPackages.length}
              </span>
            )}
          </section>
        )}

        {quotaBanner && (
          <div className="p-3.5 rounded-xl bg-amber-950/75 border border-amber-500/40 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold text-amber-200">
                Límite diario gratuito de Firestore alcanzado (50,000 lecturas/día en plan Spark)
              </p>
              <p className="text-amber-100/80">
                La cuota se restablece al día siguiente (medianoche hora del Pacífico). El catálogo integrado sigue funcionando.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={FIRESTORE_UPGRADE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium"
              >
                Actualizar en Firebase Console
              </a>
              <a
                href={FIRESTORE_PRICING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-amber-100"
              >
                Límites Spark
              </a>
              <button
                type="button"
                onClick={() => setQuotaBanner(false)}
                className="text-amber-200 hover:text-white p-1 cursor-pointer"
                aria-label="Cerrar aviso de cuota"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {liveToast && (
          <div className="p-3.5 rounded-xl bg-emerald-950/70 border border-emerald-500/40 text-xs text-emerald-100 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{liveToast}</span>
            </div>
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              className="text-emerald-300 hover:text-white p-1 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {channelsError && (
          <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-500/40 text-sm text-rose-200">
            {channelsError}
          </div>
        )}

        {/* SECTION: CARPETAS ORDENADAS (MÓVIL / SMART TV / NOTEBOOK) */}
        {section === 'carpetas' && (
          <div className="space-y-6">
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div>
                  <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                    Carpetas de TV en Vivo Ordenadas
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-400">
                    Navega por carpeta en tu celular, televisor Smart TV o notebook: Fútbol, Premium, HBO y cada país.
                  </p>
                </div>
                <span className="text-xs text-slate-400 font-mono-tabular shrink-0">
                  {folderCounts.totalLive.toLocaleString()} canales en vivo activos
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                {(
                  [
                    {
                      key: 'football' as const,
                      title: 'Fútbol (Incl. Premium)',
                      desc: 'Ligas, Champions y canales deportivos de paga',
                      countLabel: `${folderCounts.football.toLocaleString()} canales`,
                      icon: <Trophy className="w-5 h-5 text-emerald-400 shrink-0" />,
                      activeCls: 'bg-emerald-600/20 border-emerald-400 text-white shadow-lg shadow-emerald-950/30',
                    },
                    {
                      key: 'premium' as const,
                      title: 'Canales Premium',
                      desc: 'Entretenimiento, TNT+, Cine y Cable (Sin Fútbol)',
                      countLabel: `${folderCounts.premium.toLocaleString()} canales`,
                      icon: <Crown className="w-5 h-5 text-amber-400 shrink-0" />,
                      activeCls: 'bg-amber-500/20 border-amber-400 text-white shadow-lg shadow-amber-950/30',
                    },
                    {
                      key: 'hbo' as const,
                      title: 'Carpeta HBO',
                      desc: 'HBO, HBO 2, HBO Family, Plus y Mundi',
                      countLabel: `${folderCounts.hbo.toLocaleString()} canales`,
                      icon: <Clapperboard className="w-5 h-5 text-cyan-400 shrink-0" />,
                      activeCls: 'bg-cyan-600/20 border-cyan-400 text-white shadow-lg shadow-cyan-950/30',
                    },
                    {
                      key: 'music' as const,
                      title: 'Música y Radios',
                      desc: `Radios, TV Musical y ${musicCountryFolders.length} países`,
                      countLabel: `${(folderCounts.music || catalogSummary.musicVideosCount + catalogSummary.musicLiveCount).toLocaleString()} títulos`,
                      icon: <Music className="w-5 h-5 text-fuchsia-400 shrink-0" />,
                      activeCls: 'bg-fuchsia-600/20 border-fuchsia-400 text-white shadow-lg shadow-fuchsia-950/30',
                    },
                    {
                      key: 'country' as const,
                      title: 'Carpeta de Cada País',
                      desc: `${countryFolders.length} países ordenados por bandera`,
                      countLabel: `${folderCounts.country.toLocaleString()} canales`,
                      icon: <Globe className="w-5 h-5 text-sky-400 shrink-0" />,
                      activeCls: 'bg-sky-600/20 border-sky-400 text-white shadow-lg shadow-sky-950/30',
                    },
                  ] as const
                ).map((folder) => {
                  const selected = activeFolder === folder.key;
                  return (
                    <button
                      key={folder.key}
                      type="button"
                      onClick={() => {
                        setActiveFolder(folder.key);
                        if (folder.key !== 'country' && folder.key !== 'music') {
                          setFolderCountryCode('');
                        }
                        setViewAllMode(false);
                        setDisplayLimit(48);
                      }}
                      className={`min-h-[104px] p-4 rounded-xl border text-left transition-all flex flex-col justify-between gap-2.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                        selected
                          ? folder.activeCls
                          : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        {folder.icon}
                        <span className="font-mono-tabular text-xs font-semibold text-white/90">
                          {folder.countLabel}
                        </span>
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm sm:text-base font-semibold text-white truncate">
                          {folder.title}
                        </p>
                        <p className="text-[11px] sm:text-xs text-slate-400 line-clamp-2 leading-snug">
                          {folder.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {(activeFolder === 'country' || activeFolder === 'music') && (
                <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-white">
                      {activeFolder === 'music'
                        ? `Música, Radios y Videos Musicales por País (${musicCountryFolders.length})`
                        : `Carpetas por País (${countryFolders.length})`}
                    </h2>
                    {folderCountryCode && (
                      <button
                        type="button"
                        onClick={() => {
                          setFolderCountryCode('');
                          setDisplayLimit(48);
                        }}
                        className="min-h-[36px] px-3 py-1 rounded-lg border border-white/15 bg-[#0A0D12] text-xs font-medium text-white hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                      >
                        Ver todos los países
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 max-h-[320px] overflow-y-auto pr-1 scrollbar-thin">
                    {(activeFolder === 'music' ? musicCountryFolders : countryFolders).map((cf) => {
                      const isCountrySelected = folderCountryCode === cf.code;
                      return (
                        <button
                          key={cf.code}
                          type="button"
                          onClick={() => {
                            setFolderCountryCode(isCountrySelected ? '' : cf.code);
                            setViewAllMode(false);
                            setDisplayLimit(96);
                          }}
                          className={`min-h-[54px] px-3 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                            isCountrySelected
                              ? activeFolder === 'music'
                                ? 'bg-fuchsia-600 border-fuchsia-400 text-white'
                                : 'bg-sky-600 border-sky-400 text-white'
                              : 'bg-[#0A0D12] border-white/[0.08] text-slate-200 hover:border-white/25'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-lg shrink-0" aria-hidden="true">
                              {cf.flag}
                            </span>
                            <span className="text-xs sm:text-sm font-medium truncate">
                              {cf.name}
                            </span>
                          </div>
                          <span
                            className={`font-mono-tabular text-xs shrink-0 ${
                              isCountrySelected ? 'text-white' : 'text-slate-400'
                            }`}
                          >
                            {cf.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                <h2 className="text-base sm:text-lg font-semibold text-white">
                  {activeFolder === 'football'
                    ? '⚽ Fútbol en Vivo y Canales Deportivos Premium'
                    : activeFolder === 'premium'
                      ? '👑 Canales Premium y de Paga (Sin Fútbol)'
                      : activeFolder === 'hbo'
                        ? '🎬 Carpeta HBO — Señales en Vivo'
                        : activeFolder === 'music'
                          ? folderCountryCode
                            ? `🎵 Música de ${
                                musicCountryFolders.find((c) => c.code === folderCountryCode)?.flag || '🌎'
                              } ${
                                musicCountryFolders.find((c) => c.code === folderCountryCode)?.name ||
                                folderCountryCode
                              }`
                            : '🎵 Videos Musicales del Mundo y TV Musical'
                          : folderCountryCode
                            ? `📁 ${
                                countryFolders.find((c) => c.code === folderCountryCode)?.flag || '🌎'
                              } ${
                                countryFolders.find((c) => c.code === folderCountryCode)?.name ||
                                folderCountryCode
                              }`
                            : '🌎 Todos los Países (TV en Vivo)'}
                </h2>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-400 font-mono-tabular">
                    {channels.length.toLocaleString()} de {totalCount.toLocaleString()} señales
                  </span>
                  {totalCount > channels.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setViewAllMode(true);
                        setDisplayLimit(15000);
                      }}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-semibold text-amber-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      Ver Todo ({totalCount.toLocaleString()})
                    </button>
                  )}
                </div>
              </div>

              {channelsLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-32 rounded-xl bg-[#121721] border border-white/[0.06] animate-pulse"
                    />
                  ))}
                </div>
              ) : channels.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No hay canales en esta carpeta con tu búsqueda actual.
                </p>
              ) : (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {channels.map((ch) => (
                      <ChannelCard
                        key={ch.id}
                        channel={ch}
                        onPlay={handlePlayChannel}
                        onToggleFavorite={(c) => void handleToggleFavorite(c)}
                      />
                    ))}
                  </div>
                  {totalCount > channels.length && (
                    <div className="flex flex-wrap justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                        className="min-h-[44px] px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                      >
                        Mostrar 96 señales más ({(totalCount - channels.length).toLocaleString()} restantes)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setViewAllMode(true);
                          setDisplayLimit(15000);
                        }}
                        className="min-h-[44px] px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                      >
                        Abrir Carpeta Completa ({totalCount.toLocaleString()})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {/* SECTION: COUNTRIES */}
        {section === 'countries' && (
          <div className="space-y-8">
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                  Canales Cargados por Región y País
                </h1>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400 font-mono-tabular">
                    {selectedRegion === 'all'
                      ? `${visibleRegions.length} regiones · ${uploadedCountriesPool.length} países habilitados`
                      : `${selectedRegion} · ${visibleCountries.length} países`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCountry('ALL');
                      setSearchQuery('');
                      setViewAllMode(true);
                      setDisplayLimit(15000);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Ver Todo por País
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRegion('all');
                    setDisplayLimit(48);
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    selectedRegion === 'all'
                      ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#121721] border-white/[0.08] text-slate-400 hover:text-white'
                  }`}
                >
                  Todas las Regiones
                </button>
                {visibleRegions.map((region) => (
                  <button
                    key={region}
                    type="button"
                    onClick={() => {
                      setSelectedRegion(region);
                      setDisplayLimit(48);
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      selectedRegion === region
                        ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200'
                        : 'bg-[#121721] border-white/[0.08] text-slate-400 hover:text-white'
                    }`}
                  >
                    {region}
                  </button>
                ))}
              </div>

              {visibleCountries.length === 0 ? (
                <div className="p-5 rounded-xl bg-[#121721] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-300">
                  <span>
                    Tus paquetes aprobados están activos en sus categorías dedicadas o aún no contienen canales por país en esta pestaña.
                  </span>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {user.superPremiumEnabled && (
                      <button
                        type="button"
                        onClick={() => setSection('super_premium')}
                        className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-medium cursor-pointer"
                      >
                        Ver Super Premium Pro
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSection('movies')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                    >
                      Ver Películas Gratis
                    </button>
                    {user.adultEnabled && (
                      <button
                        type="button"
                        onClick={() => setSection('adult')}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer"
                      >
                        Ver Adultos +18
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-thin">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCountry('ALL');
                      setSearchQuery('');
                      setDisplayLimit(96);
                    }}
                    className={`min-h-[44px] px-3.5 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedCountry === 'ALL'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                        : 'bg-[#121721] border-white/[0.08] text-amber-200 hover:text-white hover:border-amber-500/40'
                    }`}
                  >
                    <span aria-hidden="true">🌎</span>
                    <span>Todos los Países</span>
                  </button>
                  {visibleCountries.map((country) => {
                    const active = selectedCountry === country.code;
                    return (
                      <button
                        key={country.code}
                        type="button"
                        onClick={() => {
                          setSelectedCountry(country.code);
                          setSearchQuery('');
                        }}
                        className={`min-h-[44px] px-3.5 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-rose-600 border-rose-500 text-white'
                            : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20'
                        }`}
                      >
                        <span aria-hidden="true">{country.flag}</span>
                        <span>{country.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {channelsLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-32 rounded-xl bg-[#121721] border border-white/[0.06] animate-pulse"
                  />
                ))}
              </div>
            ) : (
              <div className="space-y-10">
                {(countryFilter === 'all' ||
                  countryFilter === 'open' ||
                  countryFilter === 'favorites') && (
                  <section className="space-y-4">
                    <div className="flex items-baseline justify-between border-b border-white/[0.08] pb-3">
                      <h2 className="text-lg font-semibold text-white">
                        {searchQuery.trim()
                          ? 'Señal Abierta · Resultados'
                          : `${selectedCountryInfo.flag} ${selectedCountryInfo.name} — Señal Abierta`}
                      </h2>
                      <span className="text-xs text-slate-400 font-mono-tabular">
                        {openTotalCount} canales
                      </span>
                    </div>

                    {openChannels.length === 0 ? (
                      <p className="text-sm text-slate-500 py-4">
                        No hay canales de señal abierta para mostrar con el filtro actual.
                      </p>
                    ) : selectedCountry === 'ALL' ? (
                      <div className="space-y-6">
                        {openGroupedByCountry.map((grp) => (
                          <div key={`open-${grp.code}`} className="space-y-3">
                            <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#121721] border border-white/[0.06]">
                              <span className="text-sm font-semibold text-white">
                                {grp.flag} {grp.name}
                              </span>
                              <span className="text-xs text-emerald-300 font-mono-tabular">
                                {grp.items.length} canales
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                              {grp.items.map((ch) => (
                                <ChannelCard
                                  key={ch.id}
                                  channel={ch}
                                  onPlay={handlePlayChannel}
                                  onToggleFavorite={(c) => void handleToggleFavorite(c)}
                                />
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {openChannels.map((ch) => (
                          <ChannelCard
                            key={ch.id}
                            channel={ch}
                            onPlay={handlePlayChannel}
                            onToggleFavorite={(c) => void handleToggleFavorite(c)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {(countryFilter === 'all' ||
                  countryFilter === 'premium' ||
                  countryFilter === 'favorites') && (
                  <section className="space-y-4">
                    <div className="flex items-baseline justify-between border-b border-white/[0.08] pb-3">
                      <h2 className="text-lg font-semibold text-white">
                        {searchQuery.trim()
                          ? 'Canales Premium · Resultados'
                          : `${selectedCountryInfo.flag} ${selectedCountryInfo.name} — Canales Premium y de Paga`}
                      </h2>
                      <span className="text-xs text-slate-400 font-mono-tabular">
                        {premiumTotalCount} canales
                      </span>
                    </div>

                    {premiumChannels.length === 0 ? (
                      <p className="text-sm text-slate-500 py-4">
                        No hay canales premium para mostrar con el filtro actual.
                      </p>
                    ) : selectedCountry === 'ALL' ? (
                      <div className="space-y-6">
                        {premiumGroupedByCountry.map((grp) => (
                          <div key={`prem-${grp.code}`} className="space-y-3">
                            <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#121721] border border-white/[0.06]">
                              <span className="text-sm font-semibold text-white">
                                {grp.flag} {grp.name}
                              </span>
                              <span className="text-xs text-amber-300 font-mono-tabular">
                                {grp.items.length} canales
                              </span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                              {grp.items.map((ch) => (
                                <ChannelCard
                                  key={ch.id}
                                  channel={ch}
                                  onPlay={handlePlayChannel}
                                  onToggleFavorite={(c) => void handleToggleFavorite(c)}
                                />
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {premiumChannels.map((ch) => (
                          <ChannelCard
                            key={ch.id}
                            channel={ch}
                            onPlay={handlePlayChannel}
                            onToggleFavorite={(c) => void handleToggleFavorite(c)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {(openTotalCount > openChannels.length || premiumTotalCount > premiumChannels.length) && (
                  <div className="flex flex-wrap justify-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                      className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                    >
                      Mostrar 96 canales más ({Math.max(openTotalCount - openChannels.length, 0) + Math.max(premiumTotalCount - premiumChannels.length, 0)} restantes)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setViewAllMode(true);
                        setDisplayLimit(15000);
                      }}
                      className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 cursor-pointer"
                    >
                      Ver Todos los Canales ({(openTotalCount + premiumTotalCount).toLocaleString()})
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* SECTION: INFANTIL / KIDS (TV + PELÍCULAS INFANTILES + CUENTOS INFANTILES) */}
        {section === 'kids' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-white/[0.08] bg-gradient-to-r from-[#172033] via-[#121721] to-[#1a1529] p-6 sm:p-8 space-y-2">
              <p className="text-xs font-medium text-amber-400 inline-flex items-center gap-1.5">
                <Smile className="w-4 h-4" />
                Zona Infantil Segura · {catalogSummary.kidsMoviesCount} Películas Infantiles + {catalogSummary.cuentosCount} Cuentos + Canales Kids
              </p>
              <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                Canales Infantiles, Películas Completas y Cuentos para Niños
              </h1>
              <p className="text-sm text-slate-300 max-w-2xl">
                Cartoon Network, Discovery Kids, Disney Channel, Nickelodeon, Canal IPe y una colección
                completa de películas infantiles clásicas y cuentos infantiles con duración real en español.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', `Todo Kids (${kidsSubFilter === 'all' ? totalCount : '...'})`],
                  ['Películas Infantiles', `Películas Infantiles (${catalogSummary.kidsMoviesCount})`],
                  ['Cuentos Infantiles', `Cuentos Infantiles (${catalogSummary.cuentosCount})`],
                  ['live', 'Canales TV Kids en Vivo'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setKidsSubFilter(key);
                    setDisplayLimit(60);
                  }}
                  className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    kidsSubFilter === key
                      ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                      : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {kidsChannels.length === 0 ? (
              <div className="rounded-xl bg-[#121721] border border-white/[0.08] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-slate-400">
                  No tienes canales o títulos infantiles activos con este filtro.
                </p>
                <button
                  type="button"
                  onClick={() => setShowPlanModal(true)}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white shrink-0 cursor-pointer"
                >
                  Solicitar Paquete Kids
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {kidsChannels.map((ch) => (
                  <ChannelCard
                    key={ch.id}
                    channel={ch}
                    onPlay={handlePlayChannel}
                    onToggleFavorite={(c) => void handleToggleFavorite(c)}
                  />
                ))}
              </div>
            )}
            {totalCount > kidsChannels.length && (
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                  className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                >
                  Mostrar más títulos infantiles ({totalCount - kidsChannels.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewAllMode(true);
                    setDisplayLimit(15000);
                  }}
                  className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 cursor-pointer"
                >
                  Ver Todo Infantil ({totalCount.toLocaleString()})
                </button>
              </div>
            )}
          </div>
        )}

        {/* SECTION: VIDEOS MUSICALES DEL MUNDO POR PAÍS */}
        {section === 'music' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-fuchsia-500/30 bg-gradient-to-r from-[#241129] via-[#121721] to-[#111b2e] p-6 sm:p-8 space-y-2">
              <p className="text-xs font-medium text-fuchsia-300 inline-flex items-center gap-1.5">
                <Music className="w-4 h-4" />
                Música y Radios por País · {catalogSummary.musicVideosCount} Videos/Tracks Musicales + {catalogSummary.musicLiveCount} Radios y Canales Musicales en Vivo
              </p>
              <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                Música, Radios y Videos Musicales del Mundo por País
              </h1>
              <p className="text-sm text-slate-300 max-w-2xl">
                Perú (Corazón Serrano, Grupo 5, Agua Marina), Chile (Noche de Brujas, Santaferia),
                Argentina (Ke Personajes, Damas Gratis, Soda Stereo), radios FM en vivo, Colombia, México,
                España, Brasil, EE. UU., Reino Unido y Corea (K-Pop) listos en Web, Smart TV, M3U y M8U.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', `Todo Música & Radios (${musicMediaFilter === 'all' && !musicCountryFilter ? totalCount : '...'})`],
                  ['vod', `Videos Musicales por País (${catalogSummary.musicVideosCount})`],
                  ['live', `Radios y TV Musical en Vivo (${catalogSummary.musicLiveCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setMusicMediaFilter(key);
                    setDisplayLimit(120);
                  }}
                  className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    musicMediaFilter === key
                      ? 'bg-fuchsia-600 border-fuchsia-500 text-white font-semibold'
                      : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
              {musicCountryFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setMusicCountryFilter('');
                    setDisplayLimit(120);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white cursor-pointer"
                >
                  Ver todos los países ({musicCountryFolders.length})
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {musicCountryFolders.map((cf) => {
                const selected = musicCountryFilter === cf.code;
                return (
                  <button
                    key={cf.code}
                    type="button"
                    onClick={() => {
                      setMusicCountryFilter(selected ? '' : cf.code);
                      setDisplayLimit(120);
                    }}
                    className={`min-h-[50px] px-3 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      selected
                        ? 'bg-fuchsia-600 border-fuchsia-400 text-white'
                        : 'bg-[#121721] border-white/[0.08] text-slate-200 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-base shrink-0" aria-hidden="true">{cf.flag}</span>
                      <span className="text-xs font-medium truncate">{cf.name}</span>
                    </div>
                    <span className="font-mono-tabular text-xs shrink-0 opacity-80">{cf.count}</span>
                  </button>
                );
              })}
            </div>

            {musicChannels.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No se encontraron videos musicales para este filtro.
              </p>
            ) : (
              <div className="space-y-8">
                {musicGroupedByCountry.map((group) => (
                  <section key={group.code} className="space-y-3">
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                      <h2 className="text-base font-semibold text-white flex items-center gap-2">
                        <span aria-hidden="true">{group.flag}</span>
                        <span>Música de {group.name}</span>
                      </h2>
                      <span className="text-xs text-fuchsia-300 font-mono-tabular">
                        {group.items.length} títulos
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {group.items.map((ch) => (
                        <ChannelCard
                          key={ch.id}
                          channel={ch}
                          onPlay={handlePlayChannel}
                          onToggleFavorite={(c) => void handleToggleFavorite(c)}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {totalCount > musicChannels.length && (
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((n) => Math.min(n + 120, 15000))}
                  className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                >
                  Mostrar más música ({totalCount - musicChannels.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewAllMode(true);
                    setDisplayLimit(15000);
                  }}
                  className="px-5 py-2.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Ver Toda la Música ({totalCount.toLocaleString()})
                </button>
              </div>
            )}
          </div>
        )}

        {/* SECTION: PELÍCULAS GRATIS Y CANALES DE CINE 24/7 */}
        {section === 'movies' && (
          <div className="space-y-6">
            <div className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#121721] min-h-[200px] flex items-end">
              {!cinemaBannerErr ? (
                <img
                  src="/src/assets/images/category_mexican_cinema_1795631658221.jpg"
                  alt="Películas Completas Reales Gratis y Canales de Cine 24/7"
                  referrerPolicy="no-referrer"
                  onError={() => setCinemaBannerErr(true)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-r from-amber-950 to-[#0A0D12]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D12] via-[#0A0D12]/65 to-transparent" />
              <div className="relative z-10 p-6 sm:p-8 space-y-1.5">
                <p className="text-xs font-medium text-emerald-400">
                  Películas reales completas GRATIS en los 3 paquetes · Canales de Cine 24/7 incluidos
                </p>
                <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  Películas Reales Completas y Canales HBO / Cine 24/7
                </h1>
                <p className="text-sm text-slate-300 max-w-2xl">
                  Reproduce largometrajes completos reales de cine en español, acción, terror, drama, comedia,
                  ciencia ficción y animación gratis sin videos de prueba. También puedes cargar tus propias listas
                  M3U de plataformas externas desde el panel Admin o Revendedor.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', `Todas las Películas (${moviesGenreFilter === 'all' ? totalCount : '...'})`, null],
                  ['Cine en Español', 'Cine en Español', null],
                  ['cable_cine', 'Canales de Cine 24/7 (Cinecanal)', 'cinecanal'],
                  ['hbo_cine', 'HBO & Cine Premium', 'hbo'],
                  ['Estrenos Acción', 'Acción y Western', null],
                  ['Estrenos Drama', 'Drama y Cine Negro', null],
                  ['Estrenos Comedia', 'Comedia y Musical', null],
                  ['Estrenos Terror', 'Terror y Suspenso', null],
                  ['Estrenos Ciencia Ficción', 'Ciencia Ficción', null],
                  ['Estrenos Romance', 'Romance', null],
                  ['Estrenos Animación', 'Animación y Familia', null],
                  ['Documentales & Cine Real', 'Documentales', null],
                  ['Películas Infantiles', `Películas Infantiles (${catalogSummary.kidsMoviesCount})`, null],
                  ['Cuentos Infantiles', `Cuentos Infantiles (${catalogSummary.cuentosCount})`, null],
                ] as Array<[string, string, StreamingPlatformKey | null]>
              ).map(([key, label, brand]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setMoviesGenreFilter(key);
                    setDisplayLimit(48);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    moviesGenreFilter === key
                      ? key === 'Cine en Español'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                        : key === 'cable_cine'
                          ? 'bg-yellow-500 border-yellow-400 text-slate-950 font-semibold'
                          : 'bg-emerald-600 border-emerald-500 text-white'
                      : key === 'Cine en Español'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:text-white'
                        : key === 'cable_cine'
                          ? 'bg-yellow-500/15 border-yellow-400/40 text-yellow-300 hover:text-white'
                          : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                  }`}
                >
                  {brand && <PlatformBrandIcon platform={brand} className="w-4 h-4 shrink-0" />}
                  <span>{label}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMoviesGenreFilter('all');
                  setMoviesCountryFilter('ALL');
                  setViewAllMode(true);
                  setDisplayLimit(15000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-semibold text-amber-200 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                Ver Todas por Género ({totalCount.toLocaleString()})
              </button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider shrink-0 mr-1">
                Origen:
              </span>
              {(
                [
                  ['ALL', '🌎 Todos'],
                  ['US', '🇺🇸 EE. UU.'],
                  ['MX', '🇲🇽 México'],
                  ['ES', '🇪🇸 España'],
                  ['AR', '🇦🇷 Argentina'],
                  ['CL', '🇨🇱 Chile'],
                  ['CO', '🇨🇴 Colombia'],
                  ['PE', '🇵🇪 Perú'],
                  ['FR', '🇫🇷 Francia'],
                  ['GB', '🇬🇧 Reino Unido'],
                  ['JP', '🇯🇵 Japón'],
                  ['KR', '🇰🇷 Corea del Sur'],
                  ['DE', '🇩🇪 Alemania'],
                  ['SE', '🇸🇪 Suecia'],
                  ['CN', '🇨🇳 China'],
                  ['IN', '🇮🇳 India'],
                ] as Array<[CountryCode | 'ALL', string]>
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    setMoviesCountryFilter(code);
                    setDisplayLimit(48);
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    moviesCountryFilter === code
                      ? 'bg-emerald-600/25 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#121721] border-white/[0.08] text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="space-y-8">
              {moviesGroupedByGenre.map((group) => (
                <section key={group.genre} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                    <h2 className="text-base font-semibold text-white">{group.genre}</h2>
                    <span className="text-xs text-emerald-300 font-mono-tabular">
                      {group.items.length} películas / canales
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {group.items.map((ch) => (
                      <ChannelCard
                        key={ch.id}
                        channel={ch}
                        onPlay={handlePlayChannel}
                        onToggleFavorite={(c) => void handleToggleFavorite(c)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>

            {totalCount > moviesChannels.length && (
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                  className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                >
                  Mostrar más películas ({totalCount - moviesChannels.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewAllMode(true);
                    setDisplayLimit(15000);
                  }}
                  className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Ver Todas las Películas ({totalCount.toLocaleString()})
                </button>
              </div>
            )}
          </div>
        )}

        {/* SECTION: SERIES Y NOVELAS COMPLETAS REALES */}
        {section === 'series' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-white/[0.08] bg-gradient-to-r from-[#24131c] via-[#121721] to-[#171226] p-6 sm:p-8 space-y-2">
              <p className="text-xs font-medium text-rose-400 inline-flex items-center gap-1.5">
                <Clapperboard className="w-4 h-4" />
                Novelas y Series Reales por Temporada · Gratis con cualquier paquete
              </p>
              <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                Series y Novelas Completas Reales
              </h1>
              <p className="text-sm text-slate-300 max-w-2xl">
                Novelas latinas completas y series clásicas con cada capítulo real y duración verificada, listas para
                reproducir al instante en la app, Smart TV y listas M3U/Xtream.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['all', `Todas (${seriesGenreFilter === 'all' ? totalCount : '...'})`, null],
                  ['solo_novelas', 'Novelas Completas', null],
                  ['solo_series', 'Series Completas', null],
                  ['Novelas Estelares', 'Novelas Estelares', null],
                  ['Novelas Pasión', 'Novelas Pasión', null],
                  ['Series Narco', 'Acción y Mafias', null],
                  ['Series Tortura y Crimen', 'Crimen e Intriga', null],
                  ['Series Depresión y Drama', 'Comedia y Drama', null],
                  ['Series Muertes y Suspenso', 'Suspenso, Western y Sci-Fi', null],
                  ['Infantil / Kids', 'Animación Clásica', null],
                ] as Array<[string, string, StreamingPlatformKey | null]>
              ).map(([key, label, brand]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setSeriesGenreFilter(key);
                    setDisplayLimit(48);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    seriesGenreFilter === key
                      ? key === 'solo_novelas' || key === 'Novelas Estelares'
                        ? 'bg-amber-600 border-amber-500 text-white'
                        : 'bg-rose-600 border-rose-500 text-white'
                      : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                  }`}
                >
                  {brand && <PlatformBrandIcon platform={brand} className="w-4 h-4 shrink-0" />}
                  <span>{label}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSeriesGenreFilter('all');
                  setViewAllMode(true);
                  setDisplayLimit(15000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-semibold text-amber-200 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                Ver Todas por Género ({totalCount.toLocaleString()})
              </button>
            </div>

            <div className="space-y-8">
              {seriesGroupedByGenre.map((group) => (
                <section key={group.genre} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                    <h2 className="text-base font-semibold text-white">{group.genre}</h2>
                    <span className="text-xs text-rose-300 font-mono-tabular">
                      {group.items.length} títulos
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {group.items.map((ch) => (
                      <ChannelCard
                        key={ch.id}
                        channel={ch}
                        onPlay={handlePlayChannel}
                        onToggleFavorite={(c) => void handleToggleFavorite(c)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>

            {totalCount > seriesChannels.length && (
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                  className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                >
                  Mostrar más series y novelas ({totalCount - seriesChannels.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewAllMode(true);
                    setDisplayLimit(15000);
                  }}
                  className="px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Ver Todas las Series y Novelas ({totalCount.toLocaleString()})
                </button>
              </div>
            )}
          </div>
        )}

        {/* SECTION: FOOTBALL (CHAMPIONS, PREMIER, LALIGA, LIGUE 1 Y TODOS LOS CONTINENTES) */}
        {section === 'football' && (
          <div className="space-y-8">
            <div className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#121721] min-h-[200px] flex items-end">
              {!footballBannerErr ? (
                <img
                  src="/src/assets/images/category_football_stadium_1795631658679.jpg"
                  alt="Estadio de fútbol iluminado"
                  referrerPolicy="no-referrer"
                  onError={() => setFootballBannerErr(true)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-r from-emerald-950 to-[#0A0D12]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D12] via-[#0A0D12]/65 to-transparent" />
              <div className="relative z-10 p-6 sm:p-8 space-y-1.5">
                <p className="text-xs font-medium text-emerald-400">
                  UEFA Champions League, Premier League, LaLiga, Ligue 1, DirecTV Sports y 6 Continentes
                </p>
                <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  Fútbol Europeo y Mundial en Vivo
                </h1>
                <p className="text-sm text-slate-300 max-w-2xl">
                  Champions League, Premier League (Inglaterra), LaLiga (España), Ligue 1 (Francia),
                  Serie A, Bundesliga, DSports, ESPN, TNT Sports y ligas de Sudamérica, Norteamérica,
                  Asia, África y Oceanía.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  ['all', 'Todo el Fútbol'],
                  ['champions', 'UEFA Champions League'],
                  ['premier', 'Premier League (Inglés)'],
                  ['laliga', 'LaLiga (Español)'],
                  ['ligue1', 'Ligue 1 (Francés)'],
                  ['europa', 'Todo Europa (Serie A / Bundesliga / UCL)'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setFootballContinentFilter(key);
                      setDisplayLimit(48);
                    }}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      footballContinentFilter === key
                        ? key === 'champions'
                          ? 'bg-indigo-600 border-indigo-500 text-white'
                          : 'bg-rose-600 border-rose-500 text-white'
                        : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {[
                  ['sudamerica', 'Sudamérica (CONMEBOL)'],
                  ['norteamerica', 'Norteamérica (CONCACAF / MLS / Liga MX)'],
                  ['asia', 'Asia (AFC)'],
                  ['africa', 'África (CAF)'],
                  ['oceania', 'Oceanía (OFC)'],
                  ['mundial', 'Mundial / FIFA'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setFootballContinentFilter(key);
                      setDisplayLimit(48);
                    }}
                    className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      footballContinentFilter === key
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => {
                    setFootballSourceFilter((prev) => (prev === 'directv' ? 'all' : 'directv'));
                    setDisplayLimit(48);
                  }}
                  className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    footballSourceFilter === 'directv'
                      ? 'bg-amber-600 border-amber-500 text-white'
                      : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                  }`}
                >
                  {footballSourceFilter === 'directv'
                    ? '✓ Filtro: DirecTV / DSports / TNT / ESPN'
                    : 'Solo DirecTV / DSports / TNT / ESPN'}
                </button>
              </div>
            </div>

            {footballChannels.length === 0 ? (
              <div className="rounded-xl bg-[#121721] border border-white/[0.08] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-slate-400">
                  No tienes canales de fútbol activos con ese filtro o en tus paquetes actuales.
                </p>
                <button
                  type="button"
                  onClick={() => setShowPlanModal(true)}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white shrink-0 cursor-pointer"
                >
                  Solicitar Paquete Fútbol
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {footballChannels.map((ch) => (
                  <ChannelCard
                    key={ch.id}
                    channel={ch}
                    onPlay={handlePlayChannel}
                    onToggleFavorite={(c) => void handleToggleFavorite(c)}
                  />
                ))}
              </div>
            )}
            {totalCount > footballChannels.length && (
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                  className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                >
                  Mostrar más canales de fútbol ({totalCount - footballChannels.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewAllMode(true);
                    setDisplayLimit(15000);
                  }}
                  className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 cursor-pointer"
                >
                  Ver Todo Fútbol ({totalCount.toLocaleString()})
                </button>
              </div>
            )}
          </div>
        )}

        {/* SECTION: SUPER PREMIUM EXTRA (100% GRATIS · SERVIDOR PRO DEDICADO) */}
        {section === 'super_premium' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-r from-[#0e1f2d] via-[#121721] to-[#111c2b] p-6 sm:p-8 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-cyan-300 inline-flex items-center gap-1.5">
                    <Server className="w-4 h-4" />
                    {proServerStatus?.serverName || 'Servidor Pro Dedicado GlobalVision'} · 100% GRATIS
                  </p>
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    Paquete Extra · Super Premium Pro (Canales de Paga Gratis)
                  </h1>
                  <p className="text-sm text-slate-300 max-w-2xl">
                    HBO, Max, Universal, Star Channel, FX, TNT, Warner, AXN, Sony, Discovery, NatGeo,
                    History, ESPN, Disney y Cartoon Network servidos gratis con señal propia y nodo Pro
                    Dedicado, sin superponer canales.
                  </p>
                </div>

                {proServerStatus && (
                  <div className="px-4 py-3 rounded-xl bg-[#0A0D12]/90 border border-cyan-500/25 text-xs space-y-1 shrink-0">
                    <p className="text-cyan-300 font-semibold">
                      Estado del Clúster: En línea ({proServerStatus.liveChannels}/{proServerStatus.totalChannels} señales)
                    </p>
                    <p className="text-slate-400 font-mono-tabular">{proServerStatus.protocol}</p>
                  </div>
                )}
              </div>

              {proServerStatus && proServerStatus.nodes.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2">
                  {proServerStatus.nodes.map((node) => (
                    <div
                      key={node.id}
                      className="px-3 py-2 rounded-lg bg-[#0A0D12]/80 border border-white/[0.08] text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular font-semibold text-cyan-300">{node.id}</span>
                        <span className="text-emerald-400 font-medium">● {node.status}</span>
                      </div>
                      <p className="text-slate-300 truncate mt-0.5">{node.label}</p>
                      <p className="text-slate-500 font-mono-tabular">{node.channels} señales</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {[
                ['all', `Todos Super Premium (${superPremiumGenreFilter === 'all' ? totalCount : '...'})`],
                ['cine', 'Cine & Series de Paga (HBO / Max / Universal / TNT)'],
                ['documentales', 'Documentales & Cultura (Discovery / NatGeo / History)'],
                ['deportes', 'Deportes de Paga (DSports / ESPN / TyC / Fox)'],
                ['kids', 'Infantil de Paga (Disney / Cartoon Network / Nick)'],
                ['musica_noticias', 'Música & Noticias (CNN / MTV / Telemundo / Telehit)'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setSuperPremiumGenreFilter(key);
                    setDisplayLimit(48);
                  }}
                  className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    superPremiumGenreFilter === key
                      ? 'bg-cyan-600 border-cyan-500 text-white'
                      : 'bg-[#121721] border-white/[0.08] text-slate-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {superPremiumChannels.length === 0 ? (
              <div className="rounded-xl bg-[#121721] border border-cyan-500/25 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-white">
                    Aún no tienes cargado el Paquete Extra Super Premium (Gratis) en tu cuenta.
                  </p>
                  <p className="text-xs text-slate-400">
                    Solicita el Paquete Extra Super Premium Gratis o el Paquete Premium (que ya lo incluye) para verlo con Servidor Pro Dedicado.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPlanModal(true)}
                  className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white shrink-0 cursor-pointer"
                >
                  Solicitar Super Premium Gratis
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {superPremiumChannels.map((ch) => (
                  <ChannelCard
                    key={ch.id}
                    channel={ch}
                    onPlay={handlePlayChannel}
                    onToggleFavorite={(c) => void handleToggleFavorite(c)}
                  />
                ))}
              </div>
            )}

            {totalCount > superPremiumChannels.length && (
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDisplayLimit((n) => Math.min(n + 96, 15000))}
                  className="px-5 py-2.5 rounded-lg border border-cyan-500/30 bg-[#121721] hover:bg-white/5 text-xs font-medium text-cyan-200 cursor-pointer"
                >
                  Mostrar más canales Super Premium ({totalCount - superPremiumChannels.length} restantes)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewAllMode(true);
                    setDisplayLimit(15000);
                  }}
                  className="px-5 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white cursor-pointer"
                >
                  Ver Todo Super Premium ({totalCount.toLocaleString()})
                </button>
              </div>
            )}
          </div>
        )}

        {/* SECTION: MUNDIAL CANALES POR PAÍS (40 PAÍSES), IDIOMA TRAD. ESPAÑOL Y GÉNERO */}
        {section === 'world' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-white/[0.08] bg-[#121721] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-emerald-400 inline-flex items-center gap-1.5">
                    <Languages className="w-4 h-4" />
                    {`Paquete ${userPlan.shortName} · ${(unlockedCount || totalCatalogCount).toLocaleString()} señales + ${catalogSummary.moviesCount} Películas & Cuentos + ${catalogSummary.musicVideosCount} Videos Musicales + ${catalogSummary.seriesCount} Series`}
                  </p>
                  <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                    TV por País, Películas por Género y Series/Novelas por Género
                  </h1>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-mono-tabular px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/[0.08] text-emerald-300">
                    {worldChannels.length.toLocaleString()} / {totalCount.toLocaleString()} señales cargadas
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenViewAllPackage}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Ver Todo según Paquete ({userPlan.shortName})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Región ({visibleRegions.length})</label>
                  <select
                    value={worldRegionFilter}
                    onChange={(e) => {
                      const nextReg = e.target.value;
                      setWorldRegionFilter(nextReg);
                      if (
                        nextReg &&
                        worldCountryFilter &&
                        !uploadedCountriesPool.some((c) => c.code === worldCountryFilter && c.region === nextReg)
                      ) {
                        setWorldCountryFilter('');
                      }
                      setDisplayLimit(48);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todas las regiones</option>
                    {visibleRegions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    País ({worldFilteredCountries.length} Países)
                  </label>
                  <select
                    value={worldCountryFilter}
                    onChange={(e) => {
                      setWorldCountryFilter(e.target.value);
                      setDisplayLimit(48);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todos los países ({worldFilteredCountries.length})</option>
                    {worldFilteredCountries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name} ({c.region})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Género</label>
                  <select
                    value={worldGenreFilter}
                    onChange={(e) => {
                      setWorldGenreFilter(e.target.value);
                      setDisplayLimit(48);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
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
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Idioma / Traducción al Español
                  </label>
                  <select
                    value={worldLanguageFilter}
                    onChange={(e) => {
                      setWorldLanguageFilter(e.target.value);
                      setDisplayLimit(48);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todos los idiomas (Trad. Español)</option>
                    {worldLanguages.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Formato</label>
                  <select
                    value={worldMediaFilter}
                    onChange={(e) => {
                      setWorldMediaFilter(e.target.value as 'all' | 'live' | 'vod');
                      setDisplayLimit(48);
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="all">TV en Vivo + Estrenos VOD</option>
                    <option value="live">Solo TV en Vivo</option>
                    <option value="vod">Solo Películas de Estreno (VOD)</option>
                  </select>
                </div>
              </div>
            </div>

            {worldChannels.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                No se encontraron canales con los filtros aplicados.
              </p>
            ) : (
              <div className="space-y-8">
                {worldGroupedByCountryAndVod.liveCountries.length > 0 && (
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
                      <h2 className="text-lg font-semibold text-white">
                        1. Canales de TV en Vivo organizados por País ({worldGroupedByCountryAndVod.liveCountries.length} países)
                      </h2>
                      {worldGroupedByCountryAndVod.liveCountries.length > 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            const anyClosed = worldGroupedByCountryAndVod.liveCountries.some(
                              (c, idx) => !(expandedGroups[`live:${c.code}`] ?? (worldGroupedByCountryAndVod.liveCountries.length <= 4 || idx < 2))
                            );
                            for (const c of worldGroupedByCountryAndVod.liveCountries) {
                              next[`live:${c.code}`] = anyClosed;
                            }
                            setExpandedGroups((prev) => ({ ...prev, ...next }));
                          }}
                          className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
                        >
                          Expandir / Contraer Países
                        </button>
                      )}
                    </div>

                    <div className="space-y-3">
                      {worldGroupedByCountryAndVod.liveCountries.map((countryGroup, idx) => {
                        const groupKey = `live:${countryGroup.code}`;
                        const defaultOpen = worldGroupedByCountryAndVod.liveCountries.length <= 4 || idx < 2;
                        const isOpen = expandedGroups[groupKey] ?? defaultOpen;
                        return (
                          <div
                            key={countryGroup.code}
                            className="rounded-xl bg-[#121721] border border-white/[0.08] overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() => toggleGroupExpand(groupKey, defaultOpen)}
                              className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition-colors cursor-pointer text-left"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {isOpen ? (
                                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                )}
                                <span aria-hidden="true">{countryGroup.flag}</span>
                                <span className="text-sm font-semibold text-white truncate">
                                  {countryGroup.label}
                                </span>
                              </div>
                              <span className="text-xs font-mono-tabular text-emerald-300 shrink-0">
                                {countryGroup.items.length.toLocaleString()} canales
                              </span>
                            </button>

                            {isOpen && (
                              <div className="p-4 pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                                {countryGroup.items.map((ch) => (
                                  <ChannelCard
                                    key={ch.id}
                                    channel={ch}
                                    onPlay={handlePlayChannel}
                                    onToggleFavorite={(c) => void handleToggleFavorite(c)}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {worldGroupedByCountryAndVod.movieGenres.length > 0 && (
                  <section className="space-y-4">
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                      <h2 className="text-lg font-semibold text-white">
                        2. Películas VOD organizadas por Género ({worldGroupedByCountryAndVod.movieGenres.reduce((s, g) => s + g.items.length, 0)} títulos)
                      </h2>
                    </div>
                    <div className="space-y-6">
                      {worldGroupedByGenreMap(
                        worldGroupedByCountryAndVod.movieGenres,
                        expandedGroups,
                        toggleGroupExpand,
                        'mov',
                        handlePlayChannel,
                        handleToggleFavorite
                      )}
                    </div>
                  </section>
                )}

                {worldGroupedByCountryAndVod.seriesGenres.length > 0 && (
                  <section className="space-y-4">
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                      <h2 className="text-lg font-semibold text-white">
                        3. Series y Novelas organizadas por Género ({worldGroupedByCountryAndVod.seriesGenres.reduce((s, g) => s + g.items.length, 0)} títulos)
                      </h2>
                    </div>
                    <div className="space-y-6">
                      {worldGroupedByGenreMap(
                        worldGroupedByCountryAndVod.seriesGenres,
                        expandedGroups,
                        toggleGroupExpand,
                        'ser',
                        handlePlayChannel,
                        handleToggleFavorite
                      )}
                    </div>
                  </section>
                )}

                {totalCount > worldChannels.length && (
                  <div className="flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setDisplayLimit((n) => Math.min(n + 120, 15000))}
                      className="px-5 py-2.5 rounded-lg border border-white/15 bg-[#121721] hover:bg-white/5 text-xs font-medium text-white cursor-pointer"
                    >
                      Cargar 120 canales más ({(totalCount - worldChannels.length).toLocaleString()} restantes)
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenViewAllPackage}
                      className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-semibold text-slate-950 cursor-pointer"
                    >
                      Ver Todo el Paquete {userPlan.shortName} ({totalCount.toLocaleString()})
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* SECTION: ADULT (+18) CON PELÍCULAS GRATIS + CLAVE OPCIONAL DE 4 DÍGITOS */}
        {section === 'adult' && (
          <div className="space-y-8">
            <div className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#121721] min-h-[200px] flex items-end">
              {!adultBannerErr ? (
                <img
                  src="/src/assets/images/category_adult_lounge_1795631658813.jpg"
                  alt="Sala privada de entretenimiento +18"
                  referrerPolicy="no-referrer"
                  onError={() => setAdultBannerErr(true)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-r from-rose-950 to-[#0A0D12]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#0A0D12] via-[#0A0D12]/70 to-transparent" />
              <div className="relative z-10 p-6 sm:p-8 space-y-1.5">
                <p className="text-xs font-medium text-rose-400">
                  Suscripción Extra Adicional (Pago Aparte) · Adultos +18 · Clave Opcional
                </p>
                <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  Canales en Vivo +18 y Cine Privado (Suscripción Extra)
                </h1>
                <p className="text-sm text-slate-300 max-w-2xl">
                  {catalogSummary.adultCount} canales y títulos privados +18 habilitados únicamente con
                  suscripción extra aparte (no incluidos en Standar, Clásico ni Premium). Puedes crear una
                  clave opcional de 4 dígitos para proteger el acceso.
                </p>
              </div>
            </div>

            {!user.adultEnabled ? (
              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-8 max-w-xl space-y-4">
                <div className="flex items-center gap-2.5 text-rose-400">
                  <ShieldAlert className="w-5 h-5" />
                  <h2 className="text-base font-semibold text-white">
                    Suscripción Extra Adultos +18 no contratada
                  </h2>
                </div>
                <p className="text-sm text-slate-400 leading-relaxed">
                  El Paquete Extra Adultos +18 requiere una suscripción adicional de pago aparte
                  sobre Standar, Clásico o Premium para habilitar sus {catalogSummary.adultCount} canales y películas privadas +18.
                </p>
                <button
                  type="button"
                  onClick={() => setShowPlanModal(true)}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white cursor-pointer"
                >
                  Solicitar Suscripción Extra Adultos +18
                </button>
              </div>
            ) : user.hasPin && !adultUnlocked ? (
              <form
                onSubmit={(e) => void handleUnlockAdult(e)}
                className="bg-[#121721] border border-white/[0.08] rounded-xl p-8 max-w-md space-y-4"
              >
                <div className="flex items-center gap-2.5 text-rose-400">
                  <Lock className="w-5 h-5" />
                  <h2 className="text-base font-semibold text-white">
                    Clave de 4 Dígitos (+18)
                  </h2>
                </div>
                <p className="text-sm text-slate-400">
                  Ingresa tu clave de 4 dígitos para acceder a tu Suscripción Extra Adultos +18.
                </p>

                {adultGateError && (
                  <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
                    {adultGateError}
                  </div>
                )}

                <div className="relative">
                  <input
                    type={showUnlockPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    required
                    value={adultPinInput}
                    onChange={(e) =>
                      setAdultPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    placeholder="Clave de 4 dígitos"
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular focus:outline-none focus:border-rose-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUnlockPin((prev) => !prev)}
                    aria-label={showUnlockPin ? 'Ocultar clave' : 'Ver clave'}
                    title={showUnlockPin ? 'Ocultar clave' : 'Ver clave'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showUnlockPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={verifyingPin}
                    className="min-h-[44px] px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    {verifyingPin ? 'Verificando...' : 'Desbloquear +18'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(true)}
                    className="min-h-[44px] px-3.5 py-2.5 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Gestionar Clave en Perfil
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-6">
                {/* Optional 4-digit PIN management card + live/VOD filter */}
                <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          ['all', 'Todo +18 (Canales y Títulos Privados)'],
                          ['live', 'Canales en Vivo +18'],
                          ['vod', 'Cine Privado VOD +18'],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            setAdultMediaFilter(key);
                            setDisplayLimit(48);
                          }}
                          className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                            adultMediaFilter === key
                              ? 'bg-rose-600 border-rose-500 text-white'
                              : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs text-slate-400 font-mono-tabular">
                        {adultChannels.length} títulos +18 cargados
                      </span>
                      {user.hasPin && (
                        <button
                          type="button"
                          onClick={() => setAdultUnlocked(false)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Bloquear con Clave
                        </button>
                      )}
                    </div>
                  </div>

                  <form
                    onSubmit={(e) => void handleSaveInlinePin(e)}
                    className="pt-3 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-white">
                        Clave de 4 dígitos (Opcional):{' '}
                        <span className={user.hasPin ? 'text-emerald-400' : 'text-slate-400'}>
                          {user.hasPin ? 'Activa' : 'Sin clave (abierto directamente)'}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Si deseas privacidad, crea una clave de 4 dígitos; si no, déjalo así nomás abierto.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="relative">
                        <input
                          type={showInlinePin ? 'text' : 'password'}
                          inputMode="numeric"
                          maxLength={4}
                          value={inlineAdultPin}
                          onChange={(e) =>
                            setInlineAdultPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                          }
                          placeholder={user.hasPin ? 'Nueva clave (4 díg.)' : 'Crear clave (4 díg.)'}
                          className="w-44 min-h-[36px] pl-3 pr-9 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular focus:outline-none focus:border-rose-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowInlinePin((prev) => !prev)}
                          aria-label={showInlinePin ? 'Ocultar clave' : 'Ver clave'}
                          title={showInlinePin ? 'Ocultar clave' : 'Ver clave'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white cursor-pointer"
                        >
                          {showInlinePin ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <button
                        type="submit"
                        disabled={pinActionLoading || inlineAdultPin.length !== 4}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                      >
                        {user.hasPin ? 'Cambiar Clave' : 'Crear Clave'}
                      </button>
                      {user.hasPin && (
                        <button
                          type="button"
                          disabled={pinActionLoading}
                          onClick={() => void handleRemoveInlinePin()}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/15 hover:bg-white/5 text-xs text-slate-300 cursor-pointer"
                        >
                          Quitar clave
                        </button>
                      )}
                    </div>
                  </form>

                  {pinActionMsg && (
                    <p className="text-xs text-emerald-300">{pinActionMsg}</p>
                  )}
                </div>

                {adultChannels.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">
                    No hay canales o películas +18 cargados para este filtro.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {adultChannels.map((ch) => (
                      <ChannelCard
                        key={ch.id}
                        channel={ch}
                        onPlay={handlePlayChannel}
                        onToggleFavorite={(c) => void handleToggleFavorite(c)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Tab Bar (<= 15% mobile viewport height) */}
      <nav
        aria-label="Navegación móvil"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-[#0E131B]/95 backdrop-blur-md border-t border-white/[0.08] grid grid-cols-6 items-center"
      >
        <button
          type="button"
          onClick={() => {
            setViewAllMode(false);
            setSection('carpetas');
            setDisplayLimit(48);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
            section === 'carpetas' ? 'text-amber-400' : 'text-slate-400'
          }`}
        >
          <FolderOpen className="w-4 h-4" />
          <span className="text-[10px] font-medium">Carpetas</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setViewAllMode(false);
            setSection('countries');
            setDisplayLimit(48);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
            section === 'countries' ? 'text-rose-500' : 'text-slate-400'
          }`}
        >
          <Globe className="w-4 h-4" />
          <span className="text-[10px] font-medium">Países</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setViewAllMode(false);
            setSection('movies');
            setDisplayLimit(140);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
            section === 'movies' ? 'text-emerald-400' : 'text-slate-400'
          }`}
        >
          <Film className="w-4 h-4" />
          <span className="text-[10px] font-medium">Películas</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setViewAllMode(false);
            setSection('series');
            setDisplayLimit(140);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
            section === 'series' ? 'text-rose-500' : 'text-slate-400'
          }`}
        >
          <Clapperboard className="w-4 h-4" />
          <span className="text-[10px] font-medium">Series</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setViewAllMode(false);
            setSection('football');
            setDisplayLimit(48);
          }}
          className={`flex flex-col items-center justify-center gap-1 h-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
            section === 'football' ? 'text-rose-500' : 'text-slate-400'
          }`}
        >
          <Trophy className="w-4 h-4" />
          <span className="text-[10px] font-medium">Fútbol</span>
        </button>
        <button
          type="button"
          onClick={() => setShowProfileModal(true)}
          className="flex flex-col items-center justify-center gap-1 h-full text-slate-400 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
        >
          <Settings className="w-4 h-4" />
          <span className="text-[10px] font-medium">Perfil</span>
        </button>
      </nav>

      {/* Premium Movie / Series / Novela Detail & Episode Selector */}
      {detailChannel && (
        <VodDetailModal
          channel={detailChannel}
          relatedItems={channels.filter(
            (c) =>
              c.id !== detailChannel.id &&
              c.mediaType === 'vod' &&
              (!detailChannel.genre || c.genre === detailChannel.genre)
          )}
          onPlayEpisode={(ch, seasonNum, epNum) => {
            setDetailChannel(null);
            setInitialPlaybackEpisode(
              seasonNum !== undefined && epNum !== undefined
                ? { season: seasonNum, episode: epNum }
                : null
            );
            setActiveChannel(ch);
            setPlayerMinimized(false);
          }}
          onSelectRelated={(rel) => setDetailChannel(rel)}
          onToggleFavorite={(c) => void handleToggleFavorite(c)}
          onClose={() => setDetailChannel(null)}
        />
      )}

      {/* Live Player Modal + Floating Mini-Player */}
      {activeChannel && (
        <LivePlayerModal
          token={token}
          channel={activeChannel}
          playlist={currentPlaylist}
          plugins={plugins}
          minimized={playerMinimized}
          initialSeason={initialPlaybackEpisode?.season}
          initialEpisode={initialPlaybackEpisode?.episode}
          onOpenDetail={(ch) => {
            setActiveChannel(null);
            setPlayerMinimized(false);
            setDetailChannel(ch);
          }}
          onToggleMinimize={setPlayerMinimized}
          onClose={() => {
            setActiveChannel(null);
            setInitialPlaybackEpisode(null);
            setPlayerMinimized(false);
          }}
          onSelectChannel={(ch) => {
            setInitialPlaybackEpisode(null);
            setActiveChannel(ch);
          }}
          onToggleFavorite={(c) => void handleToggleFavorite(c)}
        />
      )}

      {/* Profile Modal */}
      {showProfileModal && (
        <ProfileModal
          token={token}
          user={user}
          onUpdated={setUser}
          onLogout={() => void handleLogout()}
          onClose={() => setShowProfileModal(false)}
        />
      )}

      {/* Client Plan Search & M3U Package Loader Modal */}
      {showPlanModal && (
        <PlanExplorerModal
          token={token}
          user={user}
          onUserUpdated={setUser}
          onPackageLoaded={() => loadChannelsAndPlugins(token)}
          onOpenSmartTv={() => setShowSmartTvModal(true)}
          onClose={() => setShowPlanModal(false)}
        />
      )}

      {/* Smart TV / Android M3U Programmer & Channel Support Modal */}
      {showSmartTvModal && (
        <SmartTvModal
          token={token}
          user={user}
          onUserUpdated={setUser}
          onClose={() => setShowSmartTvModal(false)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}

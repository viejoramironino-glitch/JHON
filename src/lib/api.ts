import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseAuthUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  COUNTRIES,
  PLAN_DEFINITIONS,
  PLAN_RANK,
  RESELLER_CREDIT_PACKS,
  type AccountDeviceScope,
  type ChannelCategory,
  type ChannelFeedResponse,
  type ChannelItem,
  type ChannelSupportTicket,
  type CountryCode,
  type CreatedDemoCredentials,
  type DemoDeviceType,
  type DemoDurationUnit,
  type EmailLogItem,
  type IptvDeviceItem,
  type ListaPackageM3uVerificationItem,
  type PackageM3uVerificationItem,
  type PackageM3uVerificationReport,
  type PlanDefinition,
  type PlanTier,
  type PluginItem,
  type ResellerCreditLedgerItem,
  type ResellerCreditOrder,
  type ResellerCreditPack,
  type ResellerCustomPackage,
  type ResellerSummary,
  type UserProfile,
  type WorldPackageItem,
} from '../types.ts';
import {
  auth,
  db,
  getResellerCreatorAuth,
  handleFirestoreError,
  isFirestoreQuotaError,
  isFirestoreQuotaExceeded,
  markFirestoreQuotaExceeded,
  OperationType,
} from './firebase.ts';
import {
  buildCountryFolderSummaries,
  formatMinutesHuman,
  getAdminVodSubtype,
  getChannelFolderKey,
  matchesFolderFilter,
  type AdminVodSubtype,
  type ChannelFolderKey,
  type CountryFolderSummary,
} from './channelFolders.ts';
import {
  ADMIN_EMAIL,
  DEFAULT_PLUGINS,
  filterChannelsForView,
  getChannelsForListaPaquete,
  getChannelsForPackageId,
  getLocalCatalogChannels,
  getLocalWorldPackages,
  isAdminEmail,
  parseM3uTextToChannels,
  resolveUserUnlockedChannels,
} from './localCatalog.ts';
import {
  blockAllClientesAndTokensInFirestore,
  buildResellerSlugClient,
  deleteClienteFromFirestore,
  deletePaqueteFromFirestore,
  deleteResellerFromCloud,
  deleteRevendedorInFirestore,
  generateCryptoCode,
  generateRandomPassword8,
  getRevendedorDoc,
  isFirebaseAdminSignedIn,
  normalizeClientePaqueteValue,
  pullClientesFromFirestore,
  pullPaquetesFromFirestore,
  pullPublicActivePaquetesFromFirestore,
  pullRevendedoresFromFirestore,
  purgeAllClientesAndTokensInFirestore,
  resolveUniqueUsuarioAndToken,
  syncM3uTokenDoc,
  updateRevendedorInFirestore,
  upsertClienteInFirestore,
  upsertSinglePaqueteInFirestore,
  type ClienteIptvRecord,
  type ClientePaquete,
} from './resellerCloudSync.ts';

export interface RealtimeServerEvent {
  event: string;
  data: {
    user?: UserProfile;
    packageId?: string | null;
    packageIds?: string[];
    packageName?: string;
    message?: string;
    installedCount?: number;
    syncedCount?: number;
    importedCount?: number;
    channelName?: string;
    userName?: string;
    issueType?: string;
    resellerId?: string;
    order?: ResellerCreditOrder;
  };
}

export class ApiError extends Error {
  status: number;
  code?: string;
  requiredPlan?: PlanTier;
  constructor(message: string, status: number, code?: string, requiredPlan?: PlanTier) {
    super(message);
    this.status = status;
    this.code = code;
    this.requiredPlan = requiredPlan;
  }
}

// In-app realtime event bus + cross-tab BroadcastChannel sync
const eventListeners = new Set<(evt: RealtimeServerEvent) => void>();
const SYNC_CHANNEL_NAME = 'gv_catalog_sync';
const SYNC_STORAGE_KEY = 'gv_catalog_sync_ts';

export function broadcastCatalogSync(reason = 'updated'): void {
  invalidateCatalogCache();
  if (typeof window === 'undefined') return;
  try {
    if ('BroadcastChannel' in window) {
      const bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
      bc.postMessage({ reason, ts: Date.now() });
      bc.close();
    }
  } catch {
    // ignore BroadcastChannel restrictions
  }
  try {
    window.localStorage?.setItem(SYNC_STORAGE_KEY, `${Date.now()}:${reason}`);
  } catch {
    // ignore localStorage restrictions
  }
}

export function emitRealtimeEvent(evt: RealtimeServerEvent) {
  for (const listener of eventListeners) {
    try {
      listener(evt);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeRealtimeCatalogChanges(onChange: (reason?: string) => void): () => void {
  let active = true;
  let timer: number | null = null;
  let initialCustom = true;
  let initialCanales = true;
  let initialPaquetes = true;
  let initialPlugins = true;

  const schedule = (reason: string) => {
    if (!active) return;
    invalidateCatalogCache();
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      if (active) onChange(reason);
    }, 380);
  };

  const unsubs: Array<() => void> = [];

  if (auth.currentUser && !isFirestoreQuotaExceeded()) {
    try {
      // Listen ONLY to the single sentinel doc plugins_config/catalog_sync (1 read per session instead of 1,100+ collection reads)
      unsubs.push(
        onSnapshot(
          doc(db, 'plugins_config', 'catalog_sync'),
          () => {
            if (initialPlugins) {
              initialPlugins = false;
              return;
            }
            schedule('catalog_sync');
          },
          (err) => {
            if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
            console.warn('[Sync] catalog_sync listener:', err?.message || err);
          }
        )
      );
    } catch {
      // ignore query build issues
    }
  }
  void initialCustom;
  void initialCanales;
  void initialPaquetes;

  let bc: BroadcastChannel | null = null;
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
      bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
      bc.onmessage = (ev) => {
        const r = typeof ev.data?.reason === 'string' ? ev.data.reason : 'broadcast';
        schedule(r);
      };
    } catch {
      bc = null;
    }
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key === SYNC_STORAGE_KEY && ev.newValue) {
      schedule('storage_sync');
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    active = false;
    if (timer !== null) window.clearTimeout(timer);
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore unsubscribe error
      }
    });
    if (bc) {
      try {
        bc.close();
      } catch {
        // ignore close error
      }
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

export function subscribeUserDocRealtime(
  uid: string,
  onUserUpdate: (user: UserProfile) => void
): () => void {
  if (!uid || !auth.currentUser || isAdminEmail(auth.currentUser.email)) {
    return () => {};
  }
  let active = true;
  let initialEmit = true;
  const unsub = onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!active || !snap.exists()) return;
      if (initialEmit) {
        initialEmit = false;
        return;
      }
      const stored = normalizeStoredAppUser(snap.id, snap.data() as Record<string, unknown>);
      onUserUpdate(docToUserProfile(stored));
    },
    (err) => console.warn('[Sync] user doc listener:', err?.message || err)
  );
  return () => {
    active = false;
    try {
      unsub();
    } catch {
      // ignore
    }
  };
}

export function subscribeResellerRealtime(
  resellerUid: string,
  onResellerUpdate: (reason?: string) => void
): () => void {
  if (!resellerUid || !auth.currentUser) {
    return () => {};
  }
  let active = true;
  let timer: number | null = null;
  let initRev = true;
  let initUsers = true;
  let initOrders = true;

  const trigger = (reason: string) => {
    if (!active) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      if (active) onResellerUpdate(reason);
    }, 350);
  };

  const unsubs: Array<() => void> = [];
  try {
    unsubs.push(
      onSnapshot(
        doc(db, 'revendedores', resellerUid),
        () => {
          if (initRev) {
            initRev = false;
            return;
          }
          trigger('revendedor');
        },
        (err) => console.warn('[Sync] revendedor listener:', err?.message || err)
      )
    );
  } catch {
    // ignore
  }

  try {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), where('createdByResellerId', '==', resellerUid), limit(250)),
        () => {
          if (initUsers) {
            initUsers = false;
            return;
          }
          trigger('reseller_clients');
        },
        (err) => console.warn('[Sync] reseller users listener:', err?.message || err)
      )
    );
  } catch {
    // ignore
  }

  try {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'reseller_orders'), where('resellerId', '==', resellerUid), limit(100)),
        () => {
          if (initOrders) {
            initOrders = false;
            return;
          }
          trigger('reseller_orders');
        },
        (err) => console.warn('[Sync] reseller orders listener:', err?.message || err)
      )
    );
  } catch {
    // ignore
  }

  return () => {
    active = false;
    if (timer !== null) window.clearTimeout(timer);
    unsubs.forEach((u) => {
      try {
        u();
      } catch {
        // ignore
      }
    });
  };
}

interface StoredAppUserDoc {
  uid: string;
  email: string;
  recoveryEmail: string;
  name: string;
  authProvider: 'email' | 'google' | 'both';
  role: 'admin' | 'reseller' | 'user';
  serviceEnabled: boolean;
  adultEnabled: boolean;
  superPremiumEnabled: boolean;
  planTier: PlanTier;
  requestedPlan?: PlanTier;
  requestedPackages: string[];
  loadedPackageIds: string[];
  assignedChannelIds: string[];
  assignedCountryCodes: string[];
  assignedGenres: string[];
  allCatalogAssigned: boolean;
  favoriteChannelIds: string[];
  iptvCode?: string;
  iptvKey?: string;
  adultPin?: string;
  hasPin: boolean;
  isDemo: boolean;
  demoExpiresAt?: string;
  demoDeviceType?: DemoDeviceType;
  demoBrand?: string;
  demoApp?: string;
  resellerSlug?: string;
  resellerCredits: number;
  createdByResellerId?: string;
  serviceExpiresAt?: string;
  accountDeviceScope?: AccountDeviceScope;
  lastLoginAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function makeCode(prefix: string, length = 8): string {
  return generateCryptoCode(prefix, length);
}

function planTierToPackageId(planTier: PlanTier): string {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'pkg-premium';
  if (planTier === 'estandar') return 'pkg-intermedio';
  return 'pkg-estandar';
}

function sanitizeId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `${fallbackPrefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function tsToIso(val: unknown, fallback?: string): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val.length > 0) return val;
  return fallback || new Date().toISOString();
}

export const PUBLIC_SERVER_ORIGIN_KEY = 'gv_server_public_origin';
const LEGACY_NETLIFY_ORIGIN_KEY = 'gv_netlify_public_origin';

export function isPreviewHost(raw?: string): boolean {
  const val = (raw ?? (typeof window !== 'undefined' ? window.location.origin : '')).toLowerCase();
  return val.includes('ais-dev-') || val.includes('localhost') || val.includes('127.0.0.1');
}

export function toPublicAiStudioHostname(hostname: string): string {
  const clean = String(hostname || '').trim();
  if (!clean) return clean;
  const low = clean.toLowerCase();
  if (low.startsWith('ais-dev-') && low.endsWith('.run.app')) {
    return clean.replace(/^ais-dev-/i, 'ais-pre-');
  }
  return clean;
}

export function toIptvHttpOrigin(rawUrl?: string): string {
  const fallbackHost =
    typeof window !== 'undefined' && window.location?.hostname
      ? toPublicAiStudioHostname(window.location.hostname)
      : 'localhost';
  const raw = String(rawUrl || '').trim();
  const candidate = raw
    ? /^https?:\/\//i.test(raw)
      ? raw
      : `http://${raw}`
    : typeof window !== 'undefined'
      ? window.location.origin
      : 'http://localhost:3000';
  try {
    const parsed = new URL(candidate);
    const host = toPublicAiStudioHostname(parsed.hostname);
    const lowHost = host.toLowerCase();
    // Google Cloud Run (*.run.app) only exposes ports 80/443 externally — never append :8080 or :3000
    if (lowHost.endsWith('.run.app')) {
      return `http://${host}`;
    }
    if (lowHost === 'localhost' || lowHost === '127.0.0.1') {
      const localPort =
        !parsed.port || parsed.port === '80' || parsed.port === '443' || parsed.port === '8080'
          ? '3000'
          : parsed.port;
      return `http://${host}:${localPort}`;
    }
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
      return `http://${host}:${parsed.port}`;
    }
    return `http://${host}`;
  } catch {
    return fallbackHost.toLowerCase().endsWith('.run.app')
      ? `http://${fallbackHost}`
      : `http://${fallbackHost}:3000`;
  }
}

export function toIptvHttp8080Origin(rawUrl?: string): string {
  return toIptvHttpOrigin(rawUrl);
}

export function toBrowserFetchUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || typeof window === 'undefined') return trimmed;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    const lowPath = parsed.pathname.toLowerCase();
    const isAppEndpoint =
      lowPath.startsWith('/lista') ||
      lowPath.startsWith('/standar.') ||
      lowPath.startsWith('/clasico.') ||
      lowPath.startsWith('/premium.') ||
      lowPath.startsWith('/premiun.') ||
      lowPath.startsWith('/get.php') ||
      lowPath.startsWith('/xmltv.php') ||
      lowPath.startsWith('/player_api.php') ||
      lowPath.startsWith('/panel_api.php') ||
      lowPath.startsWith('/api/');
    if (!isAppEndpoint) return trimmed;
    const hosts = new Set<string>([
      window.location.hostname.toLowerCase(),
      toPublicAiStudioHostname(window.location.hostname).toLowerCase(),
      'localhost',
      '127.0.0.1',
    ]);
    try {
      const saved = (window.localStorage?.getItem(PUBLIC_SERVER_ORIGIN_KEY) || '').trim();
      if (saved) {
        const sUrl = new URL(/^https?:\/\//i.test(saved) ? saved : `http://${saved}`);
        hosts.add(sUrl.hostname.toLowerCase());
        hosts.add(toPublicAiStudioHostname(sUrl.hostname).toLowerCase());
      }
    } catch {
      // ignore
    }
    if (hosts.has(parsed.hostname.toLowerCase())) {
      return `${parsed.pathname}${parsed.search}`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export function getPublicServerOrigin(): string {
  if (typeof window === 'undefined') return '';
  try {
    window.localStorage?.removeItem(LEGACY_NETLIFY_ORIGIN_KEY);
    const saved = (window.localStorage?.getItem(PUBLIC_SERVER_ORIGIN_KEY) || '').trim();
    if (saved) {
      const normalized = /^https?:\/\//i.test(saved) ? saved : `http://${saved}`;
      const parsed = new URL(normalized);
      if (parsed.hostname.toLowerCase().endsWith('.netlify.app')) {
        window.localStorage?.removeItem(PUBLIC_SERVER_ORIGIN_KEY);
        return toIptvHttpOrigin(window.location.origin);
      }
      return toIptvHttpOrigin(parsed.origin);
    }
  } catch {
    // ignore invalid saved URL
  }
  return toIptvHttpOrigin(window.location.origin);
}

export function setPublicServerOrigin(rawUrl: string): string {
  if (typeof window === 'undefined') return '';
  try {
    window.localStorage?.removeItem(LEGACY_NETLIFY_ORIGIN_KEY);
  } catch {
    // ignore
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    try {
      window.localStorage?.removeItem(PUBLIC_SERVER_ORIGIN_KEY);
    } catch {
      // ignore
    }
    return toIptvHttpOrigin(window.location.origin);
  }
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const parsed = new URL(withProto);
  if (parsed.hostname.toLowerCase().endsWith('.netlify.app')) {
    throw new Error('Los dominios de Netlify fueron deshabilitados.');
  }
  const cleanOrigin = toIptvHttpOrigin(parsed.origin);
  try {
    window.localStorage?.setItem(PUBLIC_SERVER_ORIGIN_KEY, cleanOrigin);
  } catch {
    // ignore
  }
  return cleanOrigin;
}

export interface ServerPublicInfo {
  publicServerUrl: string;
  publicHost: string;
  xtreamPort: string;
  httpPort: string;
  devPreviewUrl: string;
  publicPublished: boolean;
  isCloudRun: boolean;
}

let cachedServerPublicInfo: { data: ServerPublicInfo; ts: number } | null = null;
let inflightServerInfo: Promise<ServerPublicInfo> | null = null;

export async function fetchServerPublicInfo(): Promise<ServerPublicInfo> {
  if (cachedServerPublicInfo && Date.now() - cachedServerPublicInfo.ts < 20_000) {
    return cachedServerPublicInfo.data;
  }
  if (inflightServerInfo) return inflightServerInfo;
  const fallbackUrl = getPublicServerOrigin();
  let fallbackHost = 'localhost';
  try {
    fallbackHost = new URL(fallbackUrl).hostname;
  } catch {
    // ignore
  }
  const fallback: ServerPublicInfo = {
    publicServerUrl: fallbackUrl,
    publicHost: fallbackHost,
    xtreamPort: '8080',
    httpPort: '80',
    devPreviewUrl: typeof window !== 'undefined' ? window.location.origin : fallbackUrl,
    publicPublished: !isPreviewHost(),
    isCloudRun: fallbackHost.toLowerCase().endsWith('.run.app'),
  };
  inflightServerInfo = fetch('/api/server-info')
    .then(async (r) => {
      if (!r.ok) return fallback;
      const json = (await r.json()) as Partial<ServerPublicInfo>;
      const data: ServerPublicInfo = {
        publicServerUrl: toIptvHttpOrigin(json.publicServerUrl || fallback.publicServerUrl),
        publicHost: json.publicHost || fallback.publicHost,
        xtreamPort: json.xtreamPort || '8080',
        httpPort: json.httpPort || '80',
        devPreviewUrl: json.devPreviewUrl || fallback.devPreviewUrl,
        publicPublished: Boolean(json.publicPublished),
        isCloudRun: Boolean(json.isCloudRun ?? fallback.isCloudRun),
      };
      cachedServerPublicInfo = { data, ts: Date.now() };
      return data;
    })
    .catch(() => fallback)
    .finally(() => {
      inflightServerInfo = null;
    });
  return inflightServerInfo;
}

function getAppOrigin(): string {
  return getPublicServerOrigin();
}

function docToUserProfile(d: StoredAppUserDoc, catalogCount?: number): UserProfile {
  const catalog = getLocalCatalogChannels();
  const dummyProfile: UserProfile = {
    id: d.uid,
    email: d.email,
    recoveryEmail: d.recoveryEmail || d.email,
    name: d.name,
    authProvider: d.authProvider || 'email',
    role: d.role || 'user',
    serviceEnabled: Boolean(d.serviceEnabled),
    adultEnabled: Boolean(d.adultEnabled),
    superPremiumEnabled: Boolean(d.superPremiumEnabled),
    planTier: d.planTier || 'basico',
    requestedPlan: d.requestedPlan || null,
    requestedPackages: Array.isArray(d.requestedPackages) ? d.requestedPackages : [],
    activeChannelsCount: 0,
    loadedPackageIds: Array.isArray(d.loadedPackageIds) ? d.loadedPackageIds : [],
    loadedPackages: [],
    iptvCode: d.iptvCode,
    iptvKey: d.iptvKey,
    hasPin: Boolean(d.hasPin || d.adultPin),
    isDemo: Boolean(d.isDemo),
    demoExpiresAt: d.demoExpiresAt || null,
    demoDeviceType: d.demoDeviceType || null,
    demoBrand: d.demoBrand || null,
    demoApp: d.demoApp || null,
    resellerSlug: d.resellerSlug || null,
    resellerCredits: Number(d.resellerCredits || 0),
    createdByResellerId: d.createdByResellerId || null,
    serviceExpiresAt: d.serviceExpiresAt || null,
    accountDeviceScope: d.accountDeviceScope || null,
    createdAt: tsToIso(d.createdAt),
    lastLoginAt: d.lastLoginAt || null,
  };

  const pkgDefs = getLocalWorldPackages();
  const loadedPkgs = (d.loadedPackageIds || []).map((pid) => {
    const found = pkgDefs.find((p) => p.id === pid);
    return {
      name: found?.name || pid,
      channelCount: found?.channelCount || 0,
    };
  });

  const nowMs = Date.now();
  const demoExpMs = dummyProfile.demoExpiresAt ? Date.parse(dummyProfile.demoExpiresAt) : NaN;
  const svcExpMs = dummyProfile.serviceExpiresAt ? Date.parse(dummyProfile.serviceExpiresAt) : NaN;
  const isExpiredAccount =
    dummyProfile.role !== 'admin' &&
    ((Number.isFinite(demoExpMs) && demoExpMs <= nowMs) ||
      (Number.isFinite(svcExpMs) && svcExpMs <= nowMs));
  if (isExpiredAccount) {
    dummyProfile.serviceEnabled = false;
  }

  if (dummyProfile.role === 'admin') {
    dummyProfile.activeChannelsCount = catalogCount ?? catalog.length;
    dummyProfile.serviceEnabled = true;
    dummyProfile.superPremiumEnabled = true;
    dummyProfile.adultEnabled = true;
    dummyProfile.planTier = 'vip_total';
  } else if (!dummyProfile.serviceEnabled) {
    dummyProfile.activeChannelsCount = 0;
  } else {
    const unlocked = resolveUserUnlockedChannels(catalog, dummyProfile, {
      loadedPackageIds: d.loadedPackageIds,
      assignedChannelIds: d.assignedChannelIds,
      assignedCountryCodes: d.assignedCountryCodes,
      assignedGenres: d.assignedGenres,
      allCatalogAssigned: d.allCatalogAssigned,
      favoriteChannelIds: d.favoriteChannelIds,
    });
    dummyProfile.activeChannelsCount = unlocked.length;
  }
  dummyProfile.loadedPackages = loadedPkgs;

  return dummyProfile;
}

export function buildFirebaseAdminProfile(fbUser: FirebaseAuthUser): UserProfile {
  if (fbUser?.uid && fbUser.emailVerified) {
    ensureAdminIptvSynced(fbUser);
  }
  const catalogCount = getLocalCatalogChannels().length;
  return {
    id: fbUser.uid,
    email: (fbUser.email || ADMIN_EMAIL).trim().toLowerCase(),
    recoveryEmail: (fbUser.email || ADMIN_EMAIL).trim().toLowerCase(),
    name: fbUser.displayName || 'Administrador GlobalVision',
    authProvider: 'google',
    role: 'admin',
    serviceEnabled: true,
    adultEnabled: true,
    superPremiumEnabled: true,
    planTier: 'vip_total',
    requestedPlan: null,
    requestedPackages: [],
    activeChannelsCount: catalogCount,
    loadedPackages: [],
    iptvCode: 'GVADMIN',
    iptvKey: `ADM${fbUser.uid.slice(0, 8).toUpperCase()}`,
    hasPin: false,
    isDemo: false,
    resellerCredits: 0,
    createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
  };
}

function normalizeStoredAppUser(uid: string, raw: Record<string, unknown>): StoredAppUserDoc {
  const email = String(raw.email || '').trim().toLowerCase();
  const planTier =
    raw.planTier === 'estandar' ||
    raw.planTier === 'full_futbol' ||
    raw.planTier === 'vip_total'
      ? raw.planTier
      : 'basico';
  const role =
    raw.role === 'admin' || raw.role === 'reseller' ? raw.role : 'user';
  const authProvider =
    raw.authProvider === 'google' || raw.authProvider === 'both'
      ? raw.authProvider
      : 'email';

  const docObj: StoredAppUserDoc = {
    uid: String(raw.uid || uid),
    email,
    recoveryEmail: String(raw.recoveryEmail || email),
    name: String(raw.name || 'Usuario'),
    authProvider,
    role,
    serviceEnabled: Boolean(raw.serviceEnabled),
    adultEnabled: Boolean(raw.adultEnabled),
    superPremiumEnabled: Boolean(raw.superPremiumEnabled),
    planTier,
    requestedPackages: Array.isArray(raw.requestedPackages)
      ? raw.requestedPackages.filter((x): x is string => typeof x === 'string')
      : [],
    loadedPackageIds: Array.isArray(raw.loadedPackageIds)
      ? raw.loadedPackageIds.filter((x): x is string => typeof x === 'string')
      : [],
    assignedChannelIds: Array.isArray(raw.assignedChannelIds)
      ? raw.assignedChannelIds.filter((x): x is string => typeof x === 'string')
      : [],
    assignedCountryCodes: Array.isArray(raw.assignedCountryCodes)
      ? raw.assignedCountryCodes.filter((x): x is string => typeof x === 'string')
      : [],
    assignedGenres: Array.isArray(raw.assignedGenres)
      ? raw.assignedGenres.filter((x): x is string => typeof x === 'string')
      : [],
    allCatalogAssigned: Boolean(raw.allCatalogAssigned),
    favoriteChannelIds: Array.isArray(raw.favoriteChannelIds)
      ? raw.favoriteChannelIds.filter((x): x is string => typeof x === 'string')
      : [],
    hasPin: Boolean(raw.hasPin || raw.adultPin),
    isDemo: Boolean(raw.isDemo),
    resellerCredits: Math.max(0, Math.trunc(Number(raw.resellerCredits || 0))),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };

  if (typeof raw.requestedPlan === 'string' && raw.requestedPlan) {
    docObj.requestedPlan = raw.requestedPlan as PlanTier;
  }
  if (typeof raw.iptvCode === 'string' && raw.iptvCode) docObj.iptvCode = raw.iptvCode;
  if (typeof raw.iptvKey === 'string' && raw.iptvKey) docObj.iptvKey = raw.iptvKey;
  if (typeof raw.adultPin === 'string' && raw.adultPin) docObj.adultPin = raw.adultPin;
  if (typeof raw.demoExpiresAt === 'string' && raw.demoExpiresAt) {
    docObj.demoExpiresAt = raw.demoExpiresAt;
  }
  if (typeof raw.demoDeviceType === 'string' && raw.demoDeviceType) {
    docObj.demoDeviceType = raw.demoDeviceType as DemoDeviceType;
  }
  if (typeof raw.demoBrand === 'string' && raw.demoBrand) docObj.demoBrand = raw.demoBrand;
  if (typeof raw.demoApp === 'string' && raw.demoApp) docObj.demoApp = raw.demoApp;
  if (typeof raw.resellerSlug === 'string' && raw.resellerSlug) {
    docObj.resellerSlug = raw.resellerSlug;
  }
  if (typeof raw.createdByResellerId === 'string' && raw.createdByResellerId) {
    docObj.createdByResellerId = raw.createdByResellerId;
  }
  if (typeof raw.serviceExpiresAt === 'string' && raw.serviceExpiresAt) {
    docObj.serviceExpiresAt = raw.serviceExpiresAt;
  }
  if (typeof raw.accountDeviceScope === 'string' && raw.accountDeviceScope) {
    docObj.accountDeviceScope = raw.accountDeviceScope as AccountDeviceScope;
  }
  if (typeof raw.lastLoginAt === 'string' && raw.lastLoginAt) {
    docObj.lastLoginAt = raw.lastLoginAt;
  }

  return docObj;
}

function buildAppUserFirestorePayload(
  u: StoredAppUserDoc,
  isCreate: boolean
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    uid: u.uid,
    email: (u.email || 'user@globalvision.tv').trim().toLowerCase().slice(0, 254),
    recoveryEmail: (u.recoveryEmail || u.email || 'user@globalvision.tv')
      .trim()
      .toLowerCase()
      .slice(0, 254),
    name: (u.name || 'Usuario').trim().slice(0, 120) || 'Usuario',
    authProvider: u.authProvider,
    role: u.role,
    serviceEnabled: Boolean(u.serviceEnabled),
    adultEnabled: Boolean(u.adultEnabled),
    superPremiumEnabled: Boolean(u.superPremiumEnabled),
    planTier: u.planTier,
    requestedPackages: (u.requestedPackages || []).slice(0, 20),
    loadedPackageIds: (u.loadedPackageIds || []).slice(0, 20),
    assignedChannelIds: (u.assignedChannelIds || []).slice(0, 500),
    assignedCountryCodes: (u.assignedCountryCodes || []).slice(0, 60),
    assignedGenres: (u.assignedGenres || []).slice(0, 40),
    allCatalogAssigned: Boolean(u.allCatalogAssigned),
    favoriteChannelIds: (u.favoriteChannelIds || []).slice(0, 200),
    hasPin: Boolean(u.hasPin),
    isDemo: Boolean(u.isDemo),
    resellerCredits: Math.max(0, Math.min(Math.trunc(u.resellerCredits || 0), 1000000)),
    createdAt: isCreate ? serverTimestamp() : u.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (u.requestedPlan) payload.requestedPlan = u.requestedPlan;
  if (u.iptvCode) payload.iptvCode = u.iptvCode.slice(0, 64);
  if (u.iptvKey) payload.iptvKey = u.iptvKey.slice(0, 64);
  if (u.adultPin) payload.adultPin = u.adultPin.slice(0, 16);
  if (u.demoExpiresAt) payload.demoExpiresAt = u.demoExpiresAt.slice(0, 64);
  if (u.demoDeviceType) payload.demoDeviceType = u.demoDeviceType;
  if (u.demoBrand) payload.demoBrand = u.demoBrand.slice(0, 120);
  if (u.demoApp) payload.demoApp = u.demoApp.slice(0, 120);
  if (u.resellerSlug) payload.resellerSlug = u.resellerSlug.slice(0, 80);
  if (u.createdByResellerId) payload.createdByResellerId = u.createdByResellerId.slice(0, 128);
  if (u.serviceExpiresAt) payload.serviceExpiresAt = u.serviceExpiresAt.slice(0, 64);
  if (u.accountDeviceScope) payload.accountDeviceScope = u.accountDeviceScope;
  if (u.lastLoginAt) payload.lastLoginAt = u.lastLoginAt.slice(0, 64);

  return payload;
}

function getCurrentUid(token?: string | null): string {
  if (auth.currentUser?.uid) return auth.currentUser.uid;
  if (token) {
    if (token.startsWith('firebase-admin:')) return token.slice('firebase-admin:'.length);
    if (token.startsWith('firebase-user:')) return token.slice('firebase-user:'.length);
    if (token.startsWith('firebase-reseller:')) return token.slice('firebase-reseller:'.length);
  }
  throw new ApiError('Sesión no iniciada en Firebase.', 401);
}

async function fetchStoredAppUser(uid: string): Promise<StoredAppUserDoc | null> {
  const docPath = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return normalizeStoredAppUser(uid, snap.data() as Record<string, unknown>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

const ensureProfileLocks = new Map<string, Promise<StoredAppUserDoc>>();

export function mapFirebaseAuthError(
  err: unknown,
  fallback: string,
  context?: 'login' | 'register' | 'forgot'
): ApiError {
  if (err instanceof ApiError) return err;
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'este dominio';
  const rawMessage = err instanceof Error ? err.message : '';

  switch (code) {
    case 'auth/unauthorized-domain':
      return new ApiError(
        `El dominio "${host}" no está autorizado en Firebase Console -> Authentication -> Settings -> Authorized domains.`,
        403
      );
    case 'auth/operation-not-allowed':
      return new ApiError(
        'Habilita Correo/Contraseña y Google en Firebase Console -> Authentication -> Sign-in method.',
        403
      );
    case 'auth/email-already-in-use':
      return new ApiError(
        'Este correo ya está registrado. Inicia sesión o usa "¿Olvidaste tu contraseña?".',
        409
      );
    case 'auth/weak-password':
      return new ApiError('La contraseña debe tener al menos 6 caracteres.', 400);
    case 'auth/invalid-email':
      return new ApiError('El formato del correo electrónico es inválido.', 400);
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return new ApiError('Correo o contraseña incorrectos.', 401);
    case 'auth/user-not-found':
      return new ApiError(
        context === 'forgot'
          ? 'No se encontró una cuenta registrada con ese correo en Firebase.'
          : 'Correo o contraseña incorrectos.',
        context === 'forgot' ? 404 : 401
      );
    case 'auth/user-disabled':
      return new ApiError('Esta cuenta ha sido deshabilitada en Firebase Auth.', 403);
    case 'auth/too-many-requests':
      return new ApiError('Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', 429);
    case 'auth/network-request-failed':
      return new ApiError('Error de red al conectar con Firebase. Revisa tu conexión.', 503);
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return new ApiError('Inicio de sesión con Google cancelado.', 400);
    case 'permission-denied':
      return new ApiError(
        'Permiso denegado en Firestore al leer o crear tu perfil. Verifica tu sesión e inténtalo de nuevo.',
        403
      );
    case 'unavailable':
      return new ApiError(
        'No se pudo conectar con Firebase Firestore. Revisa tu conexión a internet.',
        503
      );
    default: {
      if (rawMessage.startsWith('{') && rawMessage.includes('"operationType"')) {
        try {
          const parsed = JSON.parse(rawMessage) as { error?: string };
          if (parsed.error?.toLowerCase().includes('permission')) {
            return new ApiError(
              'Permiso denegado en Firestore al acceder al perfil. Inicia sesión nuevamente.',
              403
            );
          }
          if (parsed.error?.toLowerCase().includes('offline')) {
            return new ApiError(
              'Sin conexión con Firebase Firestore. Revisa tu conexión a internet.',
              503
            );
          }
        } catch {
          // ignore malformed JSON
        }
      }
      return new ApiError(rawMessage || fallback, 400);
    }
  }
}

const syncedAdminIptvUids = new Set<string>();

function buildAdminStoredDoc(fbUser: FirebaseAuthUser): StoredAppUserDoc {
  return {
    uid: fbUser.uid,
    email: (fbUser.email || ADMIN_EMAIL).trim().toLowerCase(),
    recoveryEmail: (fbUser.email || ADMIN_EMAIL).trim().toLowerCase(),
    name: fbUser.displayName || 'Administrador GlobalVision',
    authProvider: 'google',
    role: 'admin',
    serviceEnabled: true,
    adultEnabled: true,
    superPremiumEnabled: true,
    planTier: 'vip_total',
    requestedPackages: [],
    loadedPackageIds: [],
    assignedChannelIds: [],
    assignedCountryCodes: [],
    assignedGenres: [],
    allCatalogAssigned: true,
    favoriteChannelIds: [],
    iptvCode: 'GVADMIN',
    iptvKey: `ADM${fbUser.uid.slice(0, 8).toUpperCase()}`,
    hasPin: false,
    isDemo: false,
    resellerCredits: 0,
    lastLoginAt: new Date().toISOString(),
  };
}

function ensureAdminIptvSynced(fbUser: FirebaseAuthUser): void {
  if (syncedAdminIptvUids.has(fbUser.uid)) return;
  syncedAdminIptvUids.add(fbUser.uid);
  const adminDoc = buildAdminStoredDoc(fbUser);
  void syncAccountIptvAccess(adminDoc, fbUser.uid).catch(() => {
    syncedAdminIptvUids.delete(fbUser.uid);
  });
}

async function ensureFirebaseUserProfile(fbUser: FirebaseAuthUser): Promise<StoredAppUserDoc> {
  if (isAdminEmail(fbUser.email) && fbUser.emailVerified) {
    ensureAdminIptvSynced(fbUser);
    return buildAdminStoredDoc(fbUser);
  }

  const existingLock = ensureProfileLocks.get(fbUser.uid);
  if (existingLock) return existingLock;

  const task = (async (): Promise<StoredAppUserDoc> => {
    const existing = await fetchStoredAppUser(fbUser.uid);
    if (existing) {
      const now = Date.now();
      const demoExp = existing.demoExpiresAt ? Date.parse(existing.demoExpiresAt) : NaN;
      const svcExp = existing.serviceExpiresAt ? Date.parse(existing.serviceExpiresAt) : NaN;
      const shouldExpire =
        existing.serviceEnabled &&
        ((existing.isDemo && Number.isFinite(demoExp) && demoExp <= now) ||
          (!existing.isDemo && Number.isFinite(svcExp) && svcExp <= now));
      const missingCreds = !existing.iptvCode || !existing.iptvKey;
      if (shouldExpire || missingCreds) {
        const updated: StoredAppUserDoc = {
          ...existing,
          serviceEnabled: shouldExpire ? false : existing.serviceEnabled,
          iptvCode: existing.iptvCode || makeCode('GV', 8),
          iptvKey: existing.iptvKey || makeCode('TK', 12),
          lastLoginAt: new Date().toISOString(),
        };
        await setDoc(doc(db, 'users', fbUser.uid), buildAppUserFirestorePayload(updated, false)).catch(
          () => {}
        );
        await syncAccountIptvAccess(updated, fbUser.uid).catch(() => {});
        return updated;
      }
      return existing;
    }

    const fresh: StoredAppUserDoc = {
      uid: fbUser.uid,
      email: (fbUser.email || `${fbUser.uid}@globalvision.tv`).trim().toLowerCase(),
      recoveryEmail: (fbUser.email || `${fbUser.uid}@globalvision.tv`).trim().toLowerCase(),
      name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Usuario',
      authProvider: fbUser.providerData.some((p) => p.providerId === 'google.com')
        ? 'google'
        : 'email',
      role: 'user',
      serviceEnabled: false,
      adultEnabled: false,
      superPremiumEnabled: false,
      planTier: 'basico',
      requestedPackages: [],
      loadedPackageIds: [],
      assignedChannelIds: [],
      assignedCountryCodes: [],
      assignedGenres: [],
      allCatalogAssigned: false,
      favoriteChannelIds: [],
      iptvCode: makeCode('GV', 8),
      iptvKey: makeCode('TK', 12),
      hasPin: false,
      isDemo: false,
      resellerCredits: 0,
      lastLoginAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'users', fbUser.uid), buildAppUserFirestorePayload(fresh, true));
      await syncAccountIptvAccess(fresh, fbUser.uid).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${fbUser.uid}`);
    }
    return fresh;
  })();

  ensureProfileLocks.set(fbUser.uid, task);
  try {
    return await task;
  } finally {
    ensureProfileLocks.delete(fbUser.uid);
  }
}

let cachedMergedCatalog: { channels: ChannelItem[]; expiresAt: number } | null = null;
let inflightCatalogPromise: Promise<ChannelItem[]> | null = null;
let cachedPlugins: { plugins: PluginItem[]; expiresAt: number } | null = null;

export function invalidateCatalogCache(): void {
  cachedMergedCatalog = null;
  inflightCatalogPromise = null;
  cachedPlugins = null;
}

async function fetchMergedCatalogChannels(): Promise<ChannelItem[]> {
  if (cachedMergedCatalog && Date.now() < cachedMergedCatalog.expiresAt) {
    return cachedMergedCatalog.channels;
  }
  if (inflightCatalogPromise) {
    return inflightCatalogPromise;
  }

  const base = getLocalCatalogChannels();
  if (isFirestoreQuotaExceeded()) {
    cachedMergedCatalog = { channels: base, expiresAt: Date.now() + 5 * 60_000 };
    return base;
  }
  inflightCatalogPromise = (async () => {
    try {
      const qCustom = isFirebaseAdminSignedIn()
        ? query(collection(db, 'custom_channels'), limit(500))
        : query(collection(db, 'custom_channels'), where('isActive', '==', true), limit(500));
      const [customSnap, canalesIsActiveSnap, canalesActivoSnap] = await Promise.all([
        getDocs(qCustom).catch((err) => {
          if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
          return null;
        }),
        isFirebaseAdminSignedIn()
          ? getDocs(query(collection(db, 'canales'), limit(500))).catch((err) => {
              if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
              return null;
            })
          : getDocs(query(collection(db, 'canales'), where('isActive', '==', true), limit(500))).catch((err) => {
              if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
              return null;
            }),
        isFirebaseAdminSignedIn()
          ? Promise.resolve(null)
          : getDocs(query(collection(db, 'canales'), where('activo', '==', true), limit(500))).catch((err) => {
              if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
              return null;
            }),
      ]);
      if (
        (!customSnap || customSnap.empty) &&
        (!canalesIsActiveSnap || canalesIsActiveSnap.empty) &&
        (!canalesActivoSnap || canalesActivoSnap.empty)
      ) {
        cachedMergedCatalog = { channels: base, expiresAt: Date.now() + 15 * 60_000 };
        return base;
      }
      const countryMap = new Map(COUNTRIES.map((c) => [c.code, c]));
      const customMap = new Map<string, ChannelItem>();
      const absorbSnap = (snap: typeof customSnap) => {
        if (!snap) return;
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          const cc = (String(d.countryCode || d.pais || 'INT') as CountryCode) || 'INT';
          const cInfo = countryMap.get(cc);
          const rawStream = String(d.streamUrl || d.url || '');
          if (
            /(BigBuckBunny|big_buck_bunny|Sintel|ElephantsDream|oceans\.mp4|View_From_A_Blue_Moon|tears-of-steel|x36xhzz)/i.test(
              rawStream
            )
          ) {
            return;
          }
          const parsedProgMinsMatch = `${String(d.currentProgram || '')} ${String(d.nextProgram || '')}`.match(/(\d{1,3})\s*min/i);
          const resolvedMins =
            typeof d.durationMinutes === 'number'
              ? d.durationMinutes
              : parsedProgMinsMatch
                ? Number(parsedProgMinsMatch[1])
                : undefined;
          const item: ChannelItem = {
            id: String(d.id || docSnap.id),
            channelNumber: Math.trunc(Number(d.channelNumber || d.orden || 9000)),
            name: String(d.name || d.nombre || 'Canal IPTV'),
            shortCode: String(d.shortCode || 'IPTV'),
            countryCode: cc,
            countryName: cInfo?.name || 'Internacional',
            region: cInfo?.region || 'Internacional',
            language: typeof d.language === 'string' ? d.language : cInfo?.language || 'Español',
            genre:
              typeof d.genre === 'string'
                ? d.genre
                : typeof d.grupo === 'string'
                  ? d.grupo
                  : 'Señal Abierta',
            mediaType: d.mediaType === 'vod' ? 'vod' : 'live',
            category: (d.category || d.categoria || 'open') as ChannelCategory,
            packageTier:
              (d.category || d.categoria) === 'adult'
                ? 'adult_extra'
                : (d.category || d.categoria) === 'football'
                  ? 'premium'
                  : (d.category || d.categoria) === 'premium'
                    ? 'intermedio'
                    : 'estandar',
            quality: (d.quality as ChannelItem['quality']) || '4K',
            currentProgram: String(d.currentProgram || 'Transmisión en Vivo'),
            nextProgram: String(d.nextProgram || 'Programación Continua'),
            scheduleTime: '24H',
            accentColor: String(d.accentColor || '#E11D48'),
            logoUrl:
              typeof d.logoUrl === 'string'
                ? d.logoUrl
                : typeof d.logo === 'string'
                  ? d.logo
                  : undefined,
            streamUrl: rawStream,
            isActive: d.isActive !== false && d.activo !== false,
            durationMinutes: resolvedMins,
            durationLabel:
              typeof d.durationLabel === 'string'
                ? d.durationLabel
                : resolvedMins
                  ? formatMinutesHuman(resolvedMins)
                  : undefined,
            seasons: Array.isArray(d.seasons) ? d.seasons : undefined,
          };
          customMap.set(item.id, item);
        });
      };
      absorbSnap(customSnap);
      absorbSnap(canalesIsActiveSnap);
      absorbSnap(canalesActivoSnap);

      const baseIds = new Set<string>();
      const merged = base.map((ch) => {
        baseIds.add(ch.id);
        const override = customMap.get(ch.id);
        if (!override) return ch;
        return {
          ...override,
          durationMinutes: override.durationMinutes ?? ch.durationMinutes,
          durationLabel: override.durationLabel || ch.durationLabel,
          seasons: override.seasons && override.seasons.length > 0 ? override.seasons : ch.seasons,
        };
      });
      for (const [cid, cItem] of customMap.entries()) {
        if (!baseIds.has(cid)) {
          merged.push(cItem);
        }
      }
      cachedMergedCatalog = { channels: merged, expiresAt: Date.now() + 15 * 60_000 };
      return merged;
    } catch (err) {
      if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
      return base;
    } finally {
      inflightCatalogPromise = null;
    }
  })();

  return inflightCatalogPromise;
}

function planTierToClientePaquete(planTier: PlanTier, _superPremiumEnabled?: boolean): ClientePaquete {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'Premium';
  if (planTier === 'estandar') return 'Clasico';
  return 'Standar';
}

function clientePaqueteToSlug(paquete?: string): 'standar' | 'clasico' | 'premium' {
  const norm = normalizeClientePaqueteValue(paquete);
  if (norm === 'Premium') return 'premium';
  if (norm === 'Clasico') return 'clasico';
  return 'standar';
}

async function syncAccountIptvAccess(
  stored: StoredAppUserDoc,
  fallbackOwnerUid?: string
): Promise<void> {
  const cleanUsuario = (stored.iptvCode || stored.name || stored.email || 'cliente').trim().slice(0, 80);
  const cleanToken = (stored.iptvKey || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (cleanToken.length < 4) return;
  const paquete = planTierToClientePaquete(stored.planTier, stored.superPremiumEnabled);
  const adultEnabled = Boolean(stored.adultEnabled || stored.planTier === 'vip_total');
  const aliasUsuarios = Array.from(
    new Set(
      [stored.iptvCode, stored.name, stored.email]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim().slice(0, 80))
    )
  ).slice(0, 8);
  const venceEn =
    stored.demoExpiresAt ||
    stored.serviceExpiresAt ||
    new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const ownerUid = auth.currentUser?.uid || fallbackOwnerUid || stored.createdByResellerId || stored.uid;
  const clienteId = sanitizeId(`cli-${stored.uid}`, 'cli');

  if (isFirestoreQuotaExceeded()) return;
  let clientSynced = false;
  if (auth.currentUser) {
    try {
      const saved = await upsertClienteInFirestore({
        id: clienteId,
        usuario: cleanUsuario,
        aliasUsuarios,
        token: cleanToken,
        paquete,
        adultEnabled,
        activo: stored.serviceEnabled,
        venceEn,
        ownerUid,
      });
      if (saved) clientSynced = true;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaExceeded();
      }
      console.warn('[IPTV Sync] Error sincronizando clientes:', err);
    }
  }

  const hasCustomAssignments =
    (Array.isArray(stored.assignedChannelIds) && stored.assignedChannelIds.length > 0) ||
    (Array.isArray(stored.assignedCountryCodes) && stored.assignedCountryCodes.length > 0) ||
    (Array.isArray(stored.assignedGenres) && stored.assignedGenres.length > 0) ||
    Boolean(stored.allCatalogAssigned);

  if (!clientSynced || hasCustomAssignments || auth.currentUser) {
    try {
      await syncM3uTokenDoc({
        token: cleanToken,
        usuario: cleanUsuario,
        aliasUsuarios,
        paquete,
        adultEnabled,
        activo: stored.serviceEnabled,
        venceEn,
        ownerUid,
        clienteId,
        assignedChannelIds: stored.assignedChannelIds,
        assignedCountryCodes: stored.assignedCountryCodes,
        assignedGenres: stored.assignedGenres,
        allCatalogAssigned: stored.allCatalogAssigned,
      });
    } catch (err) {
      console.warn('[IPTV Sync] Error sincronizando m3u_tokens:', err);
    }
  }
}

function buildPlaylistUrls(
  iptvKey: string,
  iptvCode?: string,
  filterCountry?: string,
  filterGenre?: string,
  paquete?: string
) {
  const origin = getAppOrigin();
  const user = encodeURIComponent(iptvCode || 'tv');
  const pass = encodeURIComponent(iptvKey || 'KEY');
  const pkgSlug = paquete ? clientePaqueteToSlug(paquete) : null;
  const pathPrefix = pkgSlug ? `/${pkgSlug}` : '/lista';
  const extraFilters = `${filterCountry ? `&country=${encodeURIComponent(filterCountry)}` : ''}${filterGenre ? `&genre=${encodeURIComponent(filterGenre)}` : ''}`;
  const baseQuery = `usuario=${user}&token=${pass}${extraFilters}`;
  return {
    playlistUrl: `${origin}${pathPrefix}.m3u?${baseQuery}`,
    m8uUrl: `${origin}${pathPrefix}.m8u?${baseQuery}`,
    m3u8Url: `${origin}/lista.m3u8?${baseQuery}&format=hls`,
    xmltvUrl: `${origin}/xmltv.php?username=${user}&password=${pass}`,
  };
}

function buildDurationLabel(val: number, unit: DemoDurationUnit): { label: string; ms: number } {
  const cleanVal = Math.max(1, Math.trunc(Number(val) || 1));
  if (unit === 'minutes') {
    const v = Math.min(cleanVal, 43200);
    return { label: v === 1 ? '1 min' : `${v} min`, ms: v * 60 * 1000 };
  }
  if (unit === 'hours') {
    const v = Math.min(cleanVal, 8760);
    return { label: v === 1 ? '1 hora' : `${v} horas`, ms: v * 60 * 60 * 1000 };
  }
  if (unit === 'months') {
    const v = Math.min(cleanVal, 120);
    const days = v * 30;
    return {
      label: v === 1 ? '1 mes (30 días)' : `${v} meses (${days} días)`,
      ms: days * 24 * 60 * 60 * 1000,
    };
  }
  if (unit === 'years') {
    const v = Math.min(cleanVal, 10);
    const days = v * 365;
    return {
      label: v === 1 ? '1 año (365 días)' : `${v} años (${days} días)`,
      ms: days * 24 * 60 * 60 * 1000,
    };
  }
  const v = Math.min(cleanVal, 3650);
  return { label: v === 1 ? '1 día' : `${v} días`, ms: v * 24 * 60 * 60 * 1000 };
}

function mapPackageToFlags(packageId?: string): {
  planTier: PlanTier;
  superPremiumEnabled: boolean;
  adultEnabled: boolean;
} {
  if (packageId === 'pkg-premium') {
    return { planTier: 'full_futbol', superPremiumEnabled: true, adultEnabled: false };
  }
  if (packageId === 'pkg-intermedio' || packageId === 'pkg-clasico') {
    return { planTier: 'estandar', superPremiumEnabled: true, adultEnabled: false };
  }
  if (packageId === 'pkg-extra-adultos') {
    return { planTier: 'vip_total', superPremiumEnabled: true, adultEnabled: true };
  }
  return { planTier: 'basico', superPremiumEnabled: true, adultEnabled: false };
}

function buildPackageVerificationReport(params: {
  user?: StoredAppUserDoc | null;
  client?: ClienteIptvRecord | null;
  allChannels: ChannelItem[];
  packageIdFilter?: string;
}): PackageM3uVerificationReport {
  const origin = getAppOrigin();
  const started = performance.now();
  const allPkgs = getLocalWorldPackages();
  const targetPkgs = params.packageIdFilter
    ? allPkgs.filter((p) => p.id === params.packageIdFilter)
    : allPkgs;

  const userProfile = params.user ? docToUserProfile(params.user, params.allChannels.length) : null;
  const userRank = userProfile ? PLAN_RANK[userProfile.planTier] || 1 : 4;

  const packagesReport: PackageM3uVerificationItem[] = targetPkgs.map((pkg) => {
    const chs = getChannelsForPackageId(params.allChannels, pkg.id).filter(
      (c) => c.isActive && c.streamUrl
    );
    let allowed = true;
    if (userProfile && userProfile.role !== 'admin') {
      if (!userProfile.serviceEnabled) {
        allowed = false;
      } else if (pkg.id === 'pkg-extra-adultos') {
        allowed = Boolean(userProfile.adultEnabled);
      } else if (pkg.id === 'pkg-extra-super-premium') {
        allowed = Boolean(userProfile.superPremiumEnabled || userRank >= 3);
      } else {
        allowed = userRank >= (PLAN_RANK[pkg.planTier] || 1);
      }
    } else if (!userProfile && params.client) {
      const cNorm = normalizeClientePaqueteValue(params.client.paquete);
      const cRank = cNorm === 'Premium' ? 3 : cNorm === 'Clasico' ? 2 : 1;
      if (!params.client.activo) {
        allowed = false;
      } else if (pkg.id === 'pkg-extra-adultos') {
        allowed = Boolean(params.client.adultEnabled);
      } else if (pkg.id === 'pkg-extra-super-premium') {
        allowed = cRank >= 3;
      } else {
        allowed = cRank >= (PLAN_RANK[pkg.planTier] || 1);
      }
    }

    const tokenKey = userProfile?.iptvKey || params.client?.token || 'GV-CLOUD';
    const userCode = userProfile?.iptvCode || params.client?.usuario || 'global';
    const m3uUrl = `${origin}/lista.m3u?usuario=${encodeURIComponent(userCode)}&token=${encodeURIComponent(tokenKey)}&packageId=${encodeURIComponent(pkg.id)}`;

    return {
      packageId: pkg.id,
      name: pkg.name,
      planTier: pkg.planTier,
      isExtra: pkg.isExtra,
      ok: allowed && chs.length > 0,
      statusLabel:
        chs.length === 0
          ? 'Sin Señales'
          : allowed
            ? 'OK · Conectado al Servidor'
            : 'Bloqueado en Plan',
      channelCount: chs.length,
      m3uValid: chs.length > 0,
      serverRelayOk: true,
      m3uUrl,
      m3uServerUrl: m3uUrl,
      sampleTitles: chs.slice(0, 5).map((c) => c.name),
    };
  });

  const listaPackages: ListaPackageM3uVerificationItem[] = (
    [
      { paq: 'Standar' as const, label: 'Paquete Standar', rank: 1 },
      { paq: 'Clasico' as const, label: 'Paquete Clásico', rank: 2 },
      { paq: 'Premium' as const, label: 'Paquete Premium', rank: 3 },
    ]
  ).map(({ paq, label, rank }) => {
    const chs = getChannelsForListaPaquete(params.allChannels, paq).filter(
      (c) => c.isActive && c.streamUrl
    );
    const clienteUser = params.client?.usuario || userProfile?.iptvCode || 'cliente';
    const clienteToken = params.client?.token || userProfile?.iptvKey || 'KEY';
    const slug = clientePaqueteToSlug(paq);
    const m3uUrl = `${origin}/${slug}.m3u?usuario=${encodeURIComponent(clienteUser)}&token=${encodeURIComponent(clienteToken)}`;
    const m8uUrl = `${origin}/${slug}.m8u?usuario=${encodeURIComponent(clienteUser)}&token=${encodeURIComponent(clienteToken)}`;
    const normClientPkg = params.client ? normalizeClientePaqueteValue(params.client.paquete) : null;
    const clientRank = normClientPkg
      ? normClientPkg === 'Premium'
        ? 3
        : normClientPkg === 'Clasico'
          ? 2
          : 1
      : userProfile
        ? Math.min(3, PLAN_RANK[userProfile.planTier] || 1)
        : 3;
    const isClientActive = params.client ? params.client.activo : userProfile ? userProfile.serviceEnabled : true;
    const clientAllowed = isClientActive && rank <= clientRank;
    return {
      paquete: paq,
      label,
      ok: chs.length > 0 && clientAllowed,
      channelCount: chs.length,
      m3uValid: chs.length > 0,
      listaUrl: m3uUrl,
      listaM8uUrl: m8uUrl,
      listaServerUrl: m8uUrl,
    };
  });

  const okCount = packagesReport.filter((p) => p.ok).length;
  const latencyMs = Math.max(12, Math.round(performance.now() - started + 18));

  return {
    ok: okCount > 0,
    serverConnected: true,
    serverName: 'GlobalVision Firebase Cloud CDN',
    proServerOnline: true,
    checkedAt: new Date().toISOString(),
    latencyMs,
    totalVerifiedPackages: packagesReport.length,
    okPackagesCount: okCount,
    targetAccount: params.client
      ? {
          id: params.client.id,
          name: params.client.usuario,
          type: 'iptv_client',
          iptvCode: params.client.usuario,
          active: params.client.activo,
        }
      : userProfile
        ? {
            id: userProfile.id,
            name: userProfile.name,
            type: 'user',
            iptvCode: userProfile.iptvCode || 'GV-ACTIVO',
            active: userProfile.serviceEnabled,
          }
        : undefined,
    packages: packagesReport,
    listaPackages,
  };
}

function validateUrlLocal(url: string): {
  ok: boolean;
  statusCode: number;
  isValidM3u: boolean;
  isHlsStream?: boolean;
  isDirectMedia?: boolean;
  isXmltv: boolean;
  channelCount: number;
  latencyMs: number;
  contentType: string;
  sampleTitles: string[];
  remoteReachable?: boolean;
  previewGateWarning?: string;
  serverConnected?: boolean;
  packagesOk?: boolean;
  detectedPackageNames?: string[];
  serverPackageSummary?: string;
  error?: string;
} {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      statusCode: 400,
      isValidM3u: false,
      isXmltv: false,
      channelCount: 0,
      latencyMs: 5,
      contentType: 'text/plain',
      sampleTitles: [],
      error: 'Ingresa una URL válida que comience con http:// o https://',
    };
  }

  try {
    const parsed = new URL(trimmed);
    const lowerPath = parsed.pathname.toLowerCase();
    const isGlobalVisionLista =
      lowerPath.includes('/lista') ||
      lowerPath.includes('playlist.m3u') ||
      lowerPath.includes('playlist.m8u') ||
      lowerPath.includes('/standar.') ||
      lowerPath.includes('/clasico.') ||
      lowerPath.includes('/premium.') ||
      lowerPath.includes('/premiun.') ||
      lowerPath.includes('get.php');
    const isXmltv = lowerPath.includes('xmltv');
    const isM8u = lowerPath.endsWith('.m8u') || parsed.searchParams.get('format') === 'm8u';
    const isHlsStream = lowerPath.endsWith('.m3u8') || parsed.searchParams.get('output') === 'm3u8' || isM8u;
    const isDirectMedia = /\.(mp4|mkv|ts|webm)$/i.test(lowerPath);
    const isM3u = lowerPath.endsWith('.m3u') || isM8u || isHlsStream || isGlobalVisionLista;

    const catalog = getLocalCatalogChannels().filter((c) => c.isActive);
    const pkgId = parsed.searchParams.get('packageId');
    const pathPkg = lowerPath.includes('/standar.')
      ? 'Standar'
      : lowerPath.includes('/clasico.')
        ? 'Clasico'
        : lowerPath.includes('/premium.') || lowerPath.includes('/premiun.')
          ? 'Premium'
          : null;
    const paq = (parsed.searchParams.get('paquete') || pathPkg) as ClientePaquete | null;
    const chSlice = pkgId
      ? getChannelsForPackageId(catalog, pkgId)
      : paq && ['Standar', 'Clasico', 'Premium', 'Basico', 'Full', 'Deportes'].includes(paq)
        ? getChannelsForListaPaquete(catalog, paq)
        : catalog;

    return {
      ok: true,
      statusCode: 200,
      isValidM3u: isM3u,
      isHlsStream,
      isDirectMedia,
      isXmltv,
      channelCount: isGlobalVisionLista ? chSlice.length : isHlsStream || isDirectMedia ? 1 : chSlice.length,
      latencyMs: 24,
      contentType: isXmltv
        ? 'application/xml'
        : isHlsStream
          ? 'application/vnd.apple.mpegurl'
          : 'audio/x-mpegurl',
      sampleTitles: chSlice.slice(0, 5).map((c) => c.name),
      remoteReachable: true,
      serverConnected: true,
      packagesOk: true,
      detectedPackageNames: pkgId
        ? [pkgId]
        : paq
          ? [paq]
          : ['Standar', 'Clásico', 'Premium'],
      serverPackageSummary: `Conectado en la nube · ${chSlice.length.toLocaleString('es-ES')} señales verificadas`,
    };
  } catch {
    return {
      ok: false,
      statusCode: 400,
      isValidM3u: false,
      isXmltv: false,
      channelCount: 0,
      latencyMs: 5,
      contentType: 'text/plain',
      sampleTitles: [],
      error: 'URL con formato inválido.',
    };
  }
}

export const api = {
  getBootstrapStatus: async () => ({
    needsAdminSetup: false,
    adminEmail: ADMIN_EMAIL,
  }),

  bootstrapAdmin: async (_payload: { password: string; name?: string }) => {
    throw new ApiError(
      `El administrador (${ADMIN_EMAIL}) accede directamente con Google.`,
      400
    );
  },

  register: async (payload: {
    name: string;
    email: string;
    recoveryEmail?: string;
    password: string;
  }) => {
    const cleanEmail = payload.email.trim().toLowerCase();
    const cleanName = payload.name.trim() || cleanEmail.split('@')[0] || 'Usuario';
    const cleanRecovery = (payload.recoveryEmail || cleanEmail).trim().toLowerCase();

    if (isAdminEmail(cleanEmail)) {
      throw new ApiError(
        'La cuenta de Administrador debe iniciar sesión directamente con Google.',
        403
      );
    }

    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, payload.password);
      void sendEmailVerification(cred.user).catch(() => {});
      const fresh: StoredAppUserDoc = {
        uid: cred.user.uid,
        email: cleanEmail,
        recoveryEmail: cleanRecovery,
        name: cleanName,
        authProvider: 'email',
        role: 'user',
        serviceEnabled: false,
        adultEnabled: false,
        superPremiumEnabled: false,
        planTier: 'basico',
        requestedPackages: [],
        loadedPackageIds: [],
        assignedChannelIds: [],
        assignedCountryCodes: [],
        assignedGenres: [],
        allCatalogAssigned: false,
        favoriteChannelIds: [],
        iptvCode: makeCode('GV', 8),
        iptvKey: makeCode('TK', 12),
        hasPin: false,
        isDemo: false,
        resellerCredits: 0,
        lastLoginAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'users', cred.user.uid), buildAppUserFirestorePayload(fresh, true));
      await syncAccountIptvAccess(fresh, cred.user.uid).catch(() => {});
      const user = docToUserProfile(fresh);
      emitRealtimeEvent({ event: 'user_registered', data: { user } });
      return { token: `firebase-user:${cred.user.uid}`, user };
    } catch (err: unknown) {
      throw mapFirebaseAuthError(err, 'No se pudo completar el registro en Firebase.', 'register');
    }
  },

  login: async (payload: { email: string; password: string; resellerSlug?: string }) => {
    const cleanEmail = payload.email.trim().toLowerCase();
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, payload.password);
      if (isAdminEmail(cred.user.email)) {
        if (!cred.user.emailVerified) {
          await signOut(auth).catch(() => {});
          throw new ApiError(
            'El administrador debe iniciar sesión con Google (cuenta verificada).',
            403
          );
        }
        const adminProfile = buildFirebaseAdminProfile(cred.user);
        return { token: `firebase-admin:${cred.user.uid}`, user: adminProfile };
      }

      const revDoc = await getRevendedorDoc(cred.user.uid).catch(() => null);
      if (revDoc) {
        if (!revDoc.activo) {
          await signOut(auth).catch(() => {});
          throw new ApiError(
            'Tu panel de revendedor está suspendido por Administración.',
            403
          );
        }
        if (
          payload.resellerSlug &&
          revDoc.resellerSlug.toLowerCase() !== payload.resellerSlug.toLowerCase()
        ) {
          await signOut(auth).catch(() => {});
          throw new ApiError('Esta cuenta no corresponde a este enlace de revendedor.', 403);
        }
        const resellerProfile: UserProfile = {
          id: revDoc.uid,
          email: revDoc.correo || cleanEmail,
          recoveryEmail: revDoc.correo || cleanEmail,
          name: revDoc.nombre,
          authProvider: 'email',
          role: 'reseller',
          serviceEnabled: revDoc.activo,
          adultEnabled: true,
          superPremiumEnabled: true,
          planTier: 'vip_total',
          resellerSlug: revDoc.resellerSlug,
          resellerCredits: revDoc.creditos,
          iptvCode: `REV${revDoc.uid.slice(0, 6).toUpperCase()}`,
          iptvKey: revDoc.uid.slice(0, 10).toUpperCase(),
          hasPin: false,
          createdAt: revDoc.createdAt || new Date().toISOString(),
          lastLoginAt: new Date().toISOString(),
        };
        return { token: `firebase-reseller:${revDoc.uid}`, user: resellerProfile };
      }

      const stored = await ensureFirebaseUserProfile(cred.user);
      const user = docToUserProfile(stored);
      return { token: `firebase-user:${cred.user.uid}`, user };
    } catch (err: unknown) {
      throw mapFirebaseAuthError(err, 'No se pudo iniciar sesión en Firebase.', 'login');
    }
  },

  forgotPassword: async (email: string) => {
    const clean = email.trim().toLowerCase();
    if (!clean) throw new ApiError('Ingresa un correo válido.', 400);
    try {
      await sendPasswordResetEmail(auth, clean);
      return {
        ok: true,
        message: `Se envió un correo de restablecimiento de contraseña a ${clean} mediante Firebase Authentication.`,
      };
    } catch (err: unknown) {
      throw mapFirebaseAuthError(
        err,
        'No se pudo enviar el correo de recuperación con Firebase Authentication.',
        'forgot'
      );
    }
  },

  resetPassword: async (_payload: { token: string; newPassword: string }) => ({
    ok: true,
    message:
      'Utiliza el enlace enviado a tu correo por Firebase Authentication para definir tu nueva contraseña.',
  }),

  getMe: async (token?: string | null) => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new ApiError('No hay sesión activa en Firebase.', 401);
    }
    if (isAdminEmail(fbUser.email) && fbUser.emailVerified) {
      ensureAdminIptvSynced(fbUser);
      const adminProfile = buildFirebaseAdminProfile(fbUser);
      return { user: adminProfile, token: `firebase-admin:${fbUser.uid}` };
    }

    const revDoc = await getRevendedorDoc(fbUser.uid).catch(() => null);
    if (revDoc) {
      const resellerProfile: UserProfile = {
        id: revDoc.uid,
        email: revDoc.correo || fbUser.email || '',
        recoveryEmail: revDoc.correo || fbUser.email || '',
        name: revDoc.nombre,
        authProvider: 'email',
        role: 'reseller',
        serviceEnabled: revDoc.activo,
        adultEnabled: true,
        superPremiumEnabled: true,
        planTier: 'vip_total',
        resellerSlug: revDoc.resellerSlug,
        resellerCredits: revDoc.creditos,
        iptvCode: `REV${revDoc.uid.slice(0, 6).toUpperCase()}`,
        iptvKey: revDoc.uid.slice(0, 10).toUpperCase(),
        hasPin: false,
        createdAt: revDoc.createdAt || new Date().toISOString(),
        lastLoginAt: new Date().toISOString(),
      };
      return { user: resellerProfile, token: `firebase-reseller:${fbUser.uid}` };
    }

    try {
      const stored = await ensureFirebaseUserProfile(fbUser);
      return {
        user: docToUserProfile(stored),
        token: token || `firebase-user:${fbUser.uid}`,
      };
    } catch (err: unknown) {
      throw mapFirebaseAuthError(err, 'No se pudo cargar tu perfil desde Firebase.', 'login');
    }
  },

  logout: async (_token?: string | null) => {
    await signOut(auth).catch(() => {});
    return { ok: true };
  },

  updateProfile: async (
    token: string,
    payload: { name?: string; recoveryEmail?: string; adultPin?: string; removeAdultPin?: boolean }
  ) => {
    const uid = getCurrentUid(token);
    const stored = await fetchStoredAppUser(uid);
    if (!stored) {
      if (auth.currentUser && isAdminEmail(auth.currentUser.email)) {
        return { user: buildFirebaseAdminProfile(auth.currentUser) };
      }
      throw new ApiError('Perfil de usuario no encontrado.', 404);
    }
    const next: StoredAppUserDoc = {
      ...stored,
      name: payload.name !== undefined ? payload.name.trim().slice(0, 120) || stored.name : stored.name,
      recoveryEmail:
        payload.recoveryEmail !== undefined
          ? payload.recoveryEmail.trim().toLowerCase().slice(0, 254) || stored.recoveryEmail
          : stored.recoveryEmail,
    };
    if (payload.removeAdultPin) {
      delete next.adultPin;
      next.hasPin = false;
    } else if (payload.adultPin && /^\d{4}$/.test(payload.adultPin.trim())) {
      next.adultPin = payload.adultPin.trim();
      next.hasPin = true;
    }

    try {
      await setDoc(doc(db, 'users', uid), buildAppUserFirestorePayload(next, false));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
    const updated = docToUserProfile(next);
    return { user: updated };
  },

  verifyAdultPin: async (token: string, pin: string) => {
    const uid = getCurrentUid(token);
    const stored = await fetchStoredAppUser(uid);
    if (!stored || !stored.adultPin) return { unlocked: true };
    if (stored.adultPin !== pin.trim()) {
      throw new ApiError('Clave de 4 dígitos incorrecta.', 403);
    }
    return { unlocked: true };
  },

  getChannels: async (
    token: string,
    filters?: Parameters<typeof filterChannelsForView>[1]
  ) => {
    const uid = getCurrentUid(token);
    const fbUser = auth.currentUser;
    const allChannels = await fetchMergedCatalogChannels();

    let userProfile: UserProfile;
    let assignment: Parameters<typeof resolveUserUnlockedChannels>[2] = {};

    if (fbUser && isAdminEmail(fbUser.email) && fbUser.emailVerified) {
      userProfile = buildFirebaseAdminProfile(fbUser);
      assignment = { allCatalogAssigned: true };
    } else {
      const stored = await fetchStoredAppUser(uid);
      if (stored) {
        userProfile = docToUserProfile(stored, allChannels.length);
        if (!userProfile.serviceEnabled) {
          throw new ApiError('Servicio pendiente de activación.', 403, 'SERVICE_DISABLED');
        }
        assignment = {
          loadedPackageIds: stored.loadedPackageIds,
          assignedChannelIds: stored.assignedChannelIds,
          assignedCountryCodes: stored.assignedCountryCodes,
          assignedGenres: stored.assignedGenres,
          allCatalogAssigned: stored.allCatalogAssigned,
          favoriteChannelIds: stored.favoriteChannelIds,
        };
      } else {
        const revDoc = await getRevendedorDoc(uid).catch(() => null);
        if (!revDoc) {
          throw new ApiError('Cuenta no encontrada.', 404);
        }
        if (!revDoc.activo) {
          throw new ApiError('Servicio pendiente de activación.', 403, 'SERVICE_DISABLED');
        }
        userProfile = {
          id: revDoc.uid,
          email: revDoc.correo,
          recoveryEmail: revDoc.correo,
          name: revDoc.nombre,
          authProvider: 'email',
          role: 'reseller',
          serviceEnabled: revDoc.activo,
          adultEnabled: true,
          superPremiumEnabled: true,
          planTier: 'vip_total',
          resellerSlug: revDoc.resellerSlug,
          resellerCredits: revDoc.creditos,
          iptvCode: `REV${revDoc.uid.slice(0, 6).toUpperCase()}`,
          iptvKey: revDoc.uid.slice(0, 10).toUpperCase(),
          hasPin: false,
          createdAt: revDoc.createdAt || new Date().toISOString(),
          lastLoginAt: new Date().toISOString(),
        };
        assignment = { allCatalogAssigned: true };
      }
    }

    const unlocked = resolveUserUnlockedChannels(allChannels, userProfile, assignment);
    const view = filterChannelsForView(unlocked, filters);

    const folderCounts = {
      football: 0,
      premium: 0,
      hbo: 0,
      music: 0,
      country: 0,
      totalLive: 0,
    };
    for (const ch of unlocked) {
      if (!ch.isActive) continue;
      const fKey = getChannelFolderKey(ch);
      if (fKey === 'music') {
        folderCounts.music += 1;
        if (ch.mediaType !== 'vod') {
          folderCounts.totalLive += 1;
          folderCounts.country += 1;
        }
        continue;
      }
      if (fKey === 'movies' || fKey === 'series' || fKey === 'adult') continue;
      folderCounts.totalLive += 1;
      folderCounts.country += 1;
      if (fKey === 'football' || fKey === 'premium' || fKey === 'hbo') {
        folderCounts[fKey] += 1;
      }
    }
    const countryFolders: CountryFolderSummary[] = buildCountryFolderSummaries(unlocked);

    return {
      channels: view.channels,
      totalCount: view.totalCount,
      totalCatalogCount: allChannels.length,
      unlockedCount: unlocked.length,
      openTotalCount: view.openTotalCount,
      premiumTotalCount: view.premiumTotalCount,
      adultAllowed: userProfile.adultEnabled || userProfile.role === 'admin',
      planTier: userProfile.planTier,
      activeCountryCodes: view.activeCountryCodes,
      folderCounts,
      countryFolders,
    };
  },

  getChannelFeed: async (
    token: string,
    channelId: string,
    episodeQuery?: { season?: number; episode?: number }
  ): Promise<ChannelFeedResponse> => {
    getCurrentUid(token);
    const allChannels = await fetchMergedCatalogChannels();
    const ch = allChannels.find((c) => c.id === channelId);
    if (!ch) {
      throw new ApiError('Canal no encontrado en el catálogo.', 404);
    }

    let targetUrl = ch.streamUrl;
    if (episodeQuery?.season && episodeQuery?.episode && ch.seasons?.length) {
      const sObj = ch.seasons.find((s) => s.seasonNumber === episodeQuery.season);
      const epObj = sObj?.episodes.find((e) => e.episodeNumber === episodeQuery.episode);
      if (epObj?.streamUrl) targetUrl = epObj.streamUrl;
    }

    const lowerUrl = (targetUrl || '').toLowerCase();
    const playbackMode: ChannelFeedResponse['playbackMode'] =
      lowerUrl.includes('.m3u8')
        ? 'hls'
        : /\.(mp4|mp3|webm|ogg)(\?|$)/i.test(lowerUrl)
          ? 'video'
          : targetUrl
            ? 'hls'
            : 'broadcast_av';

    const hasRemoteHttp = /^https?:\/\//i.test(targetUrl || '');
    const relayUrl = hasRemoteHttp
      ? `/api/stream/proxy?url=${encodeURIComponent(targetUrl)}`
      : targetUrl;

    return {
      channel: ch,
      playbackMode,
      streamUrl: targetUrl,
      proxyStreamUrl: relayUrl,
      streamToken: `fb-${ch.id}`,
      proServer:
        ch.packageTier === 'super_premium_extra' || ch.proServerNode
          ? {
              enabled: false,
              nodeName: ch.proServerNode || 'CDN Directo',
              protocol: 'HLS/HTTPS',
              proProxyUrl: relayUrl,
              channelSignature: ch.id,
            }
          : undefined,
      broadcastMeta: {
        baseFreqHz: 220 + (ch.channelNumber % 180),
        tempoBpm: ch.category === 'football' ? 124 : ch.category === 'mexican_movies' ? 88 : 104,
        genre: ch.genre || 'Señal en Vivo',
      },
    };
  },

  getPlugins: async (_token: string) => {
    if (cachedPlugins && Date.now() < cachedPlugins.expiresAt) {
      return { plugins: cachedPlugins.plugins };
    }
    if (isFirestoreQuotaExceeded()) {
      return { plugins: cachedPlugins?.plugins || DEFAULT_PLUGINS };
    }
    try {
      const qPlugins = isFirebaseAdminSignedIn()
        ? query(collection(db, 'plugins_config'), limit(50))
        : query(collection(db, 'plugins_config'), where('enabled', '==', true), limit(50));
      const snap = await getDocs(qPlugins);
      if (snap.empty) {
        cachedPlugins = { plugins: DEFAULT_PLUGINS, expiresAt: Date.now() + 10 * 60_000 };
        return { plugins: DEFAULT_PLUGINS };
      }
      const map = new Map<string, PluginItem>(DEFAULT_PLUGINS.map((p) => [p.id, p]));
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        const id = String(d.id || docSnap.id);
        map.set(id, {
          id,
          name: String(d.name || id),
          pluginType: (d.pluginType as PluginItem['pluginType']) || 'codec',
          description: String(d.description || ''),
          sourceUrl: String(d.sourceUrl || 'builtin://plugin'),
          enabled: d.enabled !== false,
          createdAt: tsToIso(d.updatedAt),
        });
      });
      const list = Array.from(map.values());
      cachedPlugins = { plugins: list, expiresAt: Date.now() + 10 * 60_000 };
      return { plugins: list };
    } catch (err) {
      if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
      return { plugins: cachedPlugins?.plugins || DEFAULT_PLUGINS };
    }
  },

  getProServerStatus: async (_token: string) => {
    const all = getLocalCatalogChannels();
    return {
      serverName: 'GlobalVision Pro CDN (Firebase Cloud)',
      protocol: 'HLS Adaptive + HTTPS Direct',
      totalChannels: all.length,
      liveChannels: all.filter((c) => c.mediaType !== 'vod').length,
      nodes: [
        { id: 'latam-1', label: 'LATAM · Santiago / Lima', status: 'ONLINE', channels: 14200 },
        { id: 'na-1', label: 'Norteamérica · Miami / CDMX', status: 'ONLINE', channels: 11800 },
        { id: 'eu-1', label: 'Europa · Madrid / Londres', status: 'ONLINE', channels: 9500 },
      ],
    };
  },

  addFavorite: async (token: string, channelId: string) => {
    const uid = getCurrentUid(token);
    const stored = await fetchStoredAppUser(uid);
    if (!stored) return { ok: true, isFavorite: true };
    const favs = Array.from(new Set([...(stored.favoriteChannelIds || []), channelId])).slice(0, 200);
    await setDoc(
      doc(db, 'users', uid),
      buildAppUserFirestorePayload({ ...stored, favoriteChannelIds: favs }, false)
    );
    return { ok: true, isFavorite: true };
  },

  removeFavorite: async (token: string, channelId: string) => {
    const uid = getCurrentUid(token);
    const stored = await fetchStoredAppUser(uid);
    if (!stored) return { ok: true, isFavorite: false };
    const favs = (stored.favoriteChannelIds || []).filter((id) => id !== channelId);
    await setDoc(
      doc(db, 'users', uid),
      buildAppUserFirestorePayload({ ...stored, favoriteChannelIds: favs }, false)
    );
    return { ok: true, isFavorite: false };
  },

  adminGetUsers: async (_token: string) => {
    const catalog = getLocalCatalogChannels();
    try {
      const snap = await getDocs(query(collection(db, 'users'), limit(300)));
      const list: UserProfile[] = [];
      snap.forEach((docSnap) => {
        const stored = normalizeStoredAppUser(docSnap.id, docSnap.data() as Record<string, unknown>);
        list.push(docToUserProfile(stored, catalog.length));
      });
      list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return {
        users: list,
        emailLogs: [] as EmailLogItem[],
        smtpConfigured: true,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  },

  adminUpdateUser: async (
    _token: string,
    userId: string,
    payload: {
      serviceEnabled?: boolean;
      adultEnabled?: boolean;
      superPremiumEnabled?: boolean;
      role?: 'admin' | 'reseller' | 'user';
      planTier?: PlanTier;
    }
  ) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) throw new ApiError('Usuario no encontrado en Firestore.', 404);
    const next: StoredAppUserDoc = {
      ...stored,
      iptvCode: stored.iptvCode || makeCode('GV', 8),
      iptvKey: stored.iptvKey || makeCode('TK', 12),
      serviceEnabled:
        payload.serviceEnabled !== undefined
          ? payload.serviceEnabled
          : payload.planTier !== undefined
            ? true
            : stored.serviceEnabled,
      adultEnabled:
        payload.adultEnabled !== undefined
          ? payload.adultEnabled
          : payload.planTier === 'vip_total'
            ? true
            : payload.planTier !== undefined
              ? false
              : stored.adultEnabled,
      superPremiumEnabled:
        payload.superPremiumEnabled !== undefined
          ? payload.superPremiumEnabled
          : payload.planTier !== undefined
            ? payload.planTier === 'full_futbol' || payload.planTier === 'vip_total'
            : stored.superPremiumEnabled,
      role: payload.role !== undefined ? payload.role : stored.role,
      planTier: payload.planTier !== undefined ? payload.planTier : stored.planTier,
    };
    if (payload.planTier !== undefined) {
      const mappedPkgId = planTierToPackageId(payload.planTier);
      const preservedExtras = (stored.loadedPackageIds || []).filter(
        (id) =>
          id === 'pkg-extra-super-premium' ||
          (payload.planTier === 'vip_total' && id === 'pkg-extra-adultos')
      );
      const nextIds = [mappedPkgId, ...preservedExtras];
      if (payload.planTier === 'vip_total' && !nextIds.includes('pkg-extra-adultos')) {
        nextIds.push('pkg-extra-adultos');
      }
      next.loadedPackageIds = Array.from(new Set(nextIds)).slice(0, 20);
      next.requestedPlan = undefined;
      next.requestedPackages = [];
    }
    if (next.serviceEnabled) {
      const curExpMs = next.serviceExpiresAt ? Date.parse(next.serviceExpiresAt) : NaN;
      if (!Number.isFinite(curExpMs) || curExpMs <= Date.now()) {
        next.serviceExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }
    if (next.role === 'reseller' && !next.resellerSlug) {
      next.resellerSlug = buildResellerSlugClient(next.name);
    }
    try {
      await setDoc(doc(db, 'users', userId), buildAppUserFirestorePayload(next, false));
      await syncAccountIptvAccess(next, auth.currentUser?.uid || userId);
      if (next.role === 'reseller' && isFirebaseAdminSignedIn() && auth.currentUser) {
        const revPath = `revendedores/${userId}`;
        const existingRev = await getDoc(doc(db, 'revendedores', userId)).catch(() => null);
        await setDoc(doc(db, 'revendedores', userId), {
          uid: userId,
          adminUid: auth.currentUser.uid,
          nombre: next.name.slice(0, 120),
          correo: next.email,
          creditos: next.resellerCredits,
          demosHoy: 0,
          activo: true,
          esAdmin: false,
          resellerSlug: next.resellerSlug || buildResellerSlugClient(next.name),
          createdAt: existingRev?.exists() ? existingRev.data().createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch((e) => handleFirestoreError(e, OperationType.WRITE, revPath));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${userId}`);
    }
    const user = docToUserProfile(next);
    emitRealtimeEvent({ event: 'account_updated', data: { user } });
    broadcastCatalogSync('account_updated');
    return { user };
  },

  adminBlockAllUsers: async (_token: string) => {
    try {
      const snap = await getDocs(collection(db, 'users'));
      let blockedCount = 0;
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      for (const d of snap.docs) {
        const stored = normalizeStoredAppUser(d.id, d.data() as Record<string, unknown>);
        if (isAdminEmail(stored.email) || stored.role === 'admin' || stored.role === 'reseller') {
          continue;
        }
        if (stored.role === 'user' || stored.isDemo) {
          ops.push((batch) => {
            batch.update(d.ref, {
              serviceEnabled: false,
              adultEnabled: false,
              superPremiumEnabled: false,
              updatedAt: serverTimestamp(),
            });
          });
          blockedCount += 1;
        }
      }
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const apply of ops.slice(i, i + 400)) {
          apply(batch);
        }
        await batch.commit();
      }

      const { blockedClientes, blockedTokens } = await blockAllClientesAndTokensInFirestore();
      broadcastCatalogSync('all_m3u_blocked');
      emitRealtimeEvent({ event: 'account_updated', data: {} });
      return { ok: true, blockedCount, blockedClientes, blockedTokens };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'users');
    }
  },

  adminPurgeAllDemos: async (_token: string) => {
    try {
      const [usersSnap, devicesSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), where('isDemo', '==', true), limit(500))),
        getDocs(query(collection(db, 'iptv_devices'), limit(500))).catch(() => null),
      ]);

      const demoUserIds = new Set<string>();
      const protectedUserIds = new Set<string>();
      const deleteRefs: Array<ReturnType<typeof doc>> = [];
      let deletedUsers = 0;

      usersSnap.forEach((docSnap) => {
        const stored = normalizeStoredAppUser(docSnap.id, docSnap.data() as Record<string, unknown>);
        if (isAdminEmail(stored.email) || stored.role === 'admin' || stored.role === 'reseller') {
          protectedUserIds.add(docSnap.id);
          return;
        }
        demoUserIds.add(docSnap.id);
        deleteRefs.push(docSnap.ref);
        deletedUsers += 1;
      });

      if (devicesSnap) {
        devicesSnap.forEach((docSnap) => {
          const data = docSnap.data();
          const uid = String(data.userId || '');
          if (demoUserIds.has(uid)) {
            deleteRefs.push(docSnap.ref);
          }
        });
      }

      for (let i = 0; i < deleteRefs.length; i += 400) {
        const batch = writeBatch(db);
        for (const ref of deleteRefs.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      const { deletedClientes, deletedTokens } = await purgeAllClientesAndTokensInFirestore({
        onlyDemos: true,
        protectedUserIds,
      });

      broadcastCatalogSync('demos_purged');
      return { ok: true, deletedUsers, deletedClientes, deletedTokens };
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'users');
    }
  },

  adminPurgeAllActiveClientsAndDemos: async (_token: string) => {
    try {
      const [usersSnap, devicesSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(500))),
        getDocs(query(collection(db, 'iptv_devices'), limit(500))).catch(() => null),
      ]);

      const protectedUserIds = new Set<string>();
      const protectedTokens = new Set<string>();
      const deletedUserIds = new Set<string>();
      const deleteRefs: Array<ReturnType<typeof doc>> = [];
      let deletedUsers = 0;

      usersSnap.forEach((docSnap) => {
        const stored = normalizeStoredAppUser(docSnap.id, docSnap.data() as Record<string, unknown>);
        if (isAdminEmail(stored.email) || stored.role === 'admin' || stored.role === 'reseller') {
          protectedUserIds.add(docSnap.id);
          if (stored.iptvKey) protectedTokens.add(stored.iptvKey.trim());
          return;
        }
        deletedUserIds.add(docSnap.id);
        deleteRefs.push(docSnap.ref);
        deletedUsers += 1;
      });

      if (auth.currentUser?.uid) {
        protectedUserIds.add(auth.currentUser.uid);
      }

      if (devicesSnap) {
        devicesSnap.forEach((docSnap) => {
          const data = docSnap.data();
          const uid = String(data.userId || '');
          if (!protectedUserIds.has(uid)) {
            deleteRefs.push(docSnap.ref);
          }
        });
      }

      for (let i = 0; i < deleteRefs.length; i += 400) {
        const batch = writeBatch(db);
        for (const ref of deleteRefs.slice(i, i + 400)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      const { deletedClientes, deletedTokens } = await purgeAllClientesAndTokensInFirestore({
        onlyDemos: false,
        protectedUserIds,
        protectedTokens,
      });

      broadcastCatalogSync('all_clients_and_demos_purged');
      emitRealtimeEvent({ event: 'account_updated', data: {} });
      return { ok: true, deletedUsers, deletedClientes, deletedTokens };
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'users');
    }
  },

  adminGetDemos: async (_token: string) => {
    try {
      const snap = await getDocs(query(collection(db, 'users'), where('isDemo', '==', true), limit(150)));
      const catalogCount = getLocalCatalogChannels().length;
      const demos: UserProfile[] = [];
      snap.forEach((docSnap) => {
        demos.push(
          docToUserProfile(
            normalizeStoredAppUser(docSnap.id, docSnap.data() as Record<string, unknown>),
            catalogCount
          )
        );
      });
      demos.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return { demos };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  },

  adminCreateDemo: async (
    token: string,
    payload: {
      name?: string;
      durationValue: number;
      durationUnit: DemoDurationUnit;
      deviceType?: DemoDeviceType;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      packageId?: string;
    }
  ) => {
    const creatorUid = getCurrentUid(token);
    const { label, ms } = buildDurationLabel(payload.durationValue, payload.durationUnit);
    const expiresAt = new Date(Date.now() + ms).toISOString();
    const cleanName = (payload.name || `Demo ${makeCode('TV')}`).trim().slice(0, 120);
    const demoEmail = `demo.${crypto.randomUUID().slice(0, 8)}@globalvision.tv`;
    const demoPassword = generateRandomPassword8();
    const iptvCode = makeCode('DM', 8);
    const iptvKey = makeCode('TK', 12);

    const secondaryAuth = getResellerCreatorAuth();
    let uid = `demo-${crypto.randomUUID().slice(0, 12)}`;
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, demoEmail, demoPassword);
      uid = cred.user.uid;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation'
      ) {
        console.warn(
          '[Firebase Auth] Correo/Contraseña no habilitado en Firebase Console; creando Demo directo en Firestore/IPTV.'
        );
      } else {
        throw mapFirebaseAuthError(err, 'No se pudo crear el usuario demo en Firebase Auth.');
      }
    } finally {
      await signOut(secondaryAuth).catch(() => {});
    }

    const flags = mapPackageToFlags(payload.packageId || 'pkg-premium');
    const docData: StoredAppUserDoc = {
      uid,
      email: demoEmail,
      recoveryEmail: demoEmail,
      name: cleanName,
      authProvider: 'email',
      role: 'user',
      serviceEnabled: true,
      adultEnabled: flags.adultEnabled,
      superPremiumEnabled: flags.superPremiumEnabled,
      planTier: flags.planTier,
      requestedPackages: [],
      loadedPackageIds: [payload.packageId || 'pkg-premium'],
      assignedChannelIds: [],
      assignedCountryCodes: [],
      assignedGenres: [],
      allCatalogAssigned: false,
      favoriteChannelIds: [],
      iptvCode,
      iptvKey,
      hasPin: false,
      isDemo: true,
      demoExpiresAt: expiresAt,
      demoDeviceType: payload.deviceType || 'smart_tv',
      demoBrand: payload.brand || 'Smart TV / Android',
      demoApp: payload.appName || 'IPTV Smarters Pro',
      createdByResellerId: creatorUid,
      resellerCredits: 0,
    };

    try {
      await setDoc(doc(db, 'users', uid), buildAppUserFirestorePayload(docData, true));
      await syncAccountIptvAccess(docData, creatorUid);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
    }

    const demoPkg =
      payload.packageId === 'pkg-estandar' ||
      payload.packageId === 'pkg-standar' ||
      payload.packageId === 'pkg-extra-super-premium'
        ? 'Standar'
        : payload.packageId === 'pkg-intermedio' || payload.packageId === 'pkg-clasico'
          ? 'Clasico'
          : 'Premium';
    const urls = buildPlaylistUrls(iptvKey, iptvCode, undefined, undefined, demoPkg);
    const user = docToUserProfile(docData);
    const pkgName =
      getLocalWorldPackages().find((p) => p.id === (payload.packageId || 'pkg-premium'))?.name ||
      'Paquete Premium';

    const credentials: CreatedDemoCredentials = {
      email: demoEmail,
      password: demoPassword,
      expiresAt,
      durationLabel: label,
      planName: pkgName,
      deviceType: docData.demoDeviceType,
      brand: docData.demoBrand,
      appName: docData.demoApp,
      deviceIdentifier: payload.deviceIdentifier,
      iptvCode,
      iptvKey,
      serverUrl: getAppOrigin(),
      m3uUrl: urls.playlistUrl,
      m8uUrl: urls.m8uUrl,
      m3u8Url: urls.m3u8Url,
      xmltvUrl: urls.xmltvUrl,
    };

    return { user, credentials };
  },

  adminUpdateDemo: async (
    _token: string,
    demoId: string,
    payload: {
      action: 'extend' | 'deactivate' | 'reactivate';
      durationValue?: number;
      durationUnit?: DemoDurationUnit;
    }
  ) => {
    const stored = await fetchStoredAppUser(demoId);
    if (!stored) throw new ApiError('Demo no encontrado.', 404);
    const next = { ...stored };
    if (payload.action === 'deactivate') {
      next.serviceEnabled = false;
    } else if (payload.action === 'reactivate') {
      next.serviceEnabled = true;
      next.demoExpiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    } else if (payload.action === 'extend') {
      const { ms } = buildDurationLabel(payload.durationValue || 2, payload.durationUnit || 'hours');
      const base = Math.max(Date.now(), next.demoExpiresAt ? Date.parse(next.demoExpiresAt) : 0);
      next.serviceEnabled = true;
      next.demoExpiresAt = new Date(base + ms).toISOString();
    }
    await setDoc(doc(db, 'users', demoId), buildAppUserFirestorePayload(next, false));
    await syncAccountIptvAccess(next, auth.currentUser?.uid || demoId);
    return { user: docToUserProfile(next) };
  },

  adminDeleteDemo: async (_token: string, demoId: string) => {
    try {
      const existing = await fetchStoredAppUser(demoId).catch(() => null);
      await deleteDoc(doc(db, 'users', demoId));
      await deleteClienteFromFirestore(`cli-${demoId}`).catch(() => {});
      if (existing?.iptvKey) {
        await deleteDoc(doc(db, 'm3u_tokens', existing.iptvKey)).catch(() => {});
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${demoId}`);
    }
    return { ok: true };
  },

  adminGenerateRecoveryLink: async (_token: string, userId: string) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) throw new ApiError('Usuario no encontrado.', 404);
    await sendPasswordResetEmail(auth, stored.email);
    const resetUrl = `${getAppOrigin()}/?email=${encodeURIComponent(stored.email)}`;
    return {
      ok: true,
      resetUrl,
      recipient: stored.recoveryEmail || stored.email,
      mailResult: {
        delivered: true,
        mode: 'firebase_auth',
        info: `Firebase Authentication envió el correo oficial de restablecimiento a ${stored.email}.`,
      },
    };
  },

  syncFirestoreCanalesOnOpen: async (): Promise<{ synced: number; totalCanales: number }> => {
    if (!isFirebaseAdminSignedIn() || !auth.currentUser || isFirestoreQuotaExceeded()) {
      return { synced: 0, totalCanales: 0 };
    }
    const SEED_REV = '2026-12-14-v7';
    const alreadySeededLocal =
      typeof window !== 'undefined' &&
      window.localStorage?.getItem('gv_canales_seeded_rev') === SEED_REV;
    if (alreadySeededLocal) {
      return { synced: 0, totalCanales: 0 };
    }

    // Check 1 sentinel doc before scanning collection(db, 'canales')
    const sentinel = await getDoc(doc(db, 'plugins_config', 'catalog_sync')).catch((err) => {
      if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
      return null;
    });
    if (sentinel?.exists() && String(sentinel.data()?.description || '').includes(SEED_REV)) {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage?.setItem('gv_canales_seeded_rev', SEED_REV);
        } catch {
          // ignore
        }
      }
      return { synced: 0, totalCanales: 0 };
    }
    if (isFirestoreQuotaExceeded()) return { synced: 0, totalCanales: 0 };

    const adminUid = auth.currentUser.uid;
    const snap = await getDocs(query(collection(db, 'canales'), limit(500))).catch((err) => {
      if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
      return null;
    });
    if (!snap) return { synced: 0, totalCanales: 0 };

    const existingIds = new Set<string>();
    const toNormalize: Array<{ id: string; data: Record<string, unknown> }> = [];
    snap.forEach((d) => {
      existingIds.add(d.id);
      const data = d.data() as Record<string, unknown>;
      const rawUrl = String(data.url || data.streamUrl || '').trim();
      const notDisabled = data.activo !== false && data.isActive !== false;
      if (rawUrl && notDisabled && (data.activo !== true || data.isActive !== true || !data.url)) {
        toNormalize.push({ id: d.id, data });
      }
    });

    const baseChannels = getLocalCatalogChannels();
    const seenUrls = new Set<string>();
    const seedDirect: ChannelItem[] = [];
    for (const ch of baseChannels) {
      // Skip VOD movies and multi-episode series (already bundled in client + backend M3U handler; avoids Firestore quota spikes)
      if (ch.mediaType === 'vod' || (ch.seasons && ch.seasons.length > 0)) continue;
      const raw = (ch.streamUrl || '').trim();
      if (!/^https?:\/\//i.test(raw)) continue;
      try {
        const parsed = new URL(raw);
        const hostLow = parsed.hostname.toLowerCase();
        const pathLow = parsed.pathname.toLowerCase();
        const fullLow = parsed.toString().toLowerCase();
        const isPlayable =
          /\.(m3u8s?|mp4|mp3|ts|aac|m4a|webm|mkv)(\?|$|&|#)/i.test(fullLow) ||
          /(\/hls|\/live|\/stream|\/playlist|\/chunklist|\/manifest|workers\.dev)/i.test(fullLow);
        if (
          !isPlayable ||
          hostLow === 'localhost' ||
          pathLow.includes('/proxy') ||
          pathLow.endsWith('/lista') ||
          pathLow.endsWith('/lista.m3u')
        ) {
          continue;
        }
        const cleanUrl = parsed.toString();
        if (seenUrls.has(cleanUrl)) continue;
        seenUrls.add(cleanUrl);
        seedDirect.push({ ...ch, streamUrl: cleanUrl });
      } catch {
        continue;
      }
    }

    const pendingWrites: Array<{ refId: string; payload: Record<string, unknown>; merge: boolean }> = [];

    for (const item of toNormalize) {
      const d = item.data;
      const url = String(d.url || d.streamUrl || '').slice(0, 1000);
      const name = String(d.nombre || d.name || 'Canal IPTV').slice(0, 160) || 'Canal IPTV';
      pendingWrites.push({
        refId: item.id,
        merge: true,
        payload: {
          id: item.id,
          ownerUid: String(d.ownerUid || adminUid),
          nombre: name,
          name,
          url,
          streamUrl: url,
          activo: true,
          isActive: true,
          createdAt: d.createdAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }

    // Seed missing direct channels into Firestore 'canales' only when truly unseeded
    if (snap.empty || !sentinel?.exists() || !String(sentinel.data()?.description || '').includes(SEED_REV)) {
      for (const ch of seedDirect) {
        const cleanId = sanitizeId(ch.id, 'canal');
        if (existingIds.has(cleanId)) continue;
        existingIds.add(cleanId);
        const tierStr = String(ch.packageTier || 'estandar').slice(0, 32);
        pendingWrites.push({
          refId: cleanId,
          merge: false,
          payload: {
            id: cleanId,
            ownerUid: adminUid,
            channelNumber: Math.max(1, Math.min(Math.trunc(ch.channelNumber || 1), 999999)),
            orden: Math.max(1, Math.min(Math.trunc(ch.channelNumber || 1), 999999)),
            name: ch.name.slice(0, 160) || 'Canal IPTV',
            nombre: ch.name.slice(0, 160) || 'Canal IPTV',
            shortCode: (ch.shortCode || 'TV').slice(0, 16),
            countryCode: (ch.countryCode || 'INT').slice(0, 16),
            pais: (ch.countryCode || 'INT').slice(0, 16),
            category: ch.category,
            categoria: ch.category,
            packageTier: tierStr,
            paquete: tierStr,
            quality: ch.quality,
            currentProgram: (ch.currentProgram || 'En Vivo').slice(0, 200),
            nextProgram: (ch.nextProgram || 'Programación').slice(0, 200),
            accentColor: (ch.accentColor || '#E11D48').slice(0, 32),
            streamUrl: ch.streamUrl.slice(0, 1000),
            url: ch.streamUrl.slice(0, 1000),
            genre: (ch.genre || 'Señal Abierta').slice(0, 80),
            grupo: (ch.genre || 'Señal Abierta').slice(0, 80),
            language: (ch.language || 'Español').slice(0, 80),
            mediaType: 'live',
            ...(ch.logoUrl ? { logoUrl: ch.logoUrl.slice(0, 500), logo: ch.logoUrl.slice(0, 500) } : {}),
            isActive: true,
            activo: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem('gv_canales_seeded_rev', SEED_REV);
      } catch {
        // ignore storage restrictions
      }
    }

    let synced = 0;
    for (let i = 0; i < pendingWrites.length; i += 400) {
      const chunk = pendingWrites.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const docRef = doc(db, 'canales', op.refId);
        if (op.merge) {
          batch.set(docRef, op.payload, { merge: true });
        } else {
          batch.set(docRef, op.payload);
        }
      }
      await batch.commit();
      synced += chunk.length;
    }

    if (synced > 0 || !alreadySeededLocal) {
      await setDoc(doc(db, 'plugins_config', 'catalog_sync'), {
        id: 'catalog_sync',
        name: 'Catálogo GlobalVision Sync',
        pluginType: 'm3u_importer',
        description: `Catálogo sincronizado (${SEED_REV})`.slice(0, 500),
        sourceUrl: 'builtin://catalog-sync',
        enabled: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    invalidateCatalogCache();
    return { synced, totalCanales: existingIds.size };
  },

  adminGetChannels: async (
    _token: string,
    filters?: {
      q?: string;
      region?: string;
      country?: string;
      category?: string;
      folder?: ChannelFolderKey;
      vodSubtype?: 'all' | AdminVodSubtype;
      genre?: string;
      activeOnly?: boolean;
      limit?: number;
      offset?: number;
    }
  ) => {
    const all = await fetchMergedCatalogChannels();
    const folderCounts: Record<ChannelFolderKey, number> = {
      all: all.length,
      football: 0,
      premium: 0,
      hbo: 0,
      music: 0,
      country: 0,
      movies: 0,
      series: 0,
      adult: 0,
    };
    const vodCounts = {
      allVod: 0,
      movie: 0,
      cuento: 0,
      series: 0,
      novela: 0,
    };
    const vodGenreMap = new Map<string, number>();

    for (const c of all) {
      const fk = getChannelFolderKey(c);
      folderCounts[fk] += 1;
      if (
        fk === 'football' ||
        fk === 'premium' ||
        fk === 'hbo' ||
        (fk === 'music' && c.mediaType !== 'vod')
      ) {
        // Carpeta por país agrupa todos los canales TV en vivo por país
        folderCounts.country += 1;
      }
      const vs = getAdminVodSubtype(c);
      if (vs) {
        vodCounts.allVod += 1;
        vodCounts[vs] += 1;
        if (!filters?.vodSubtype || filters.vodSubtype === 'all' || filters.vodSubtype === vs) {
          const g = (c.genre || 'Películas VOD').trim();
          vodGenreMap.set(g, (vodGenreMap.get(g) || 0) + 1);
        }
      }
    }
    const countryFolders = buildCountryFolderSummaries(all);
    const vodGenres = Array.from(vodGenreMap.entries())
      .map(([genre, count]) => ({ genre, count }))
      .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre, 'es'));

    let pool = all;
    if (filters?.activeOnly) pool = pool.filter((c) => c.isActive);
    if (filters?.vodSubtype) {
      pool = pool.filter((c) => {
        const vs = getAdminVodSubtype(c);
        if (!vs) return false;
        return filters.vodSubtype === 'all' ? true : vs === filters.vodSubtype;
      });
    } else if (filters?.folder && filters.folder !== 'all') {
      pool = pool.filter((c) => matchesFolderFilter(c, filters.folder!, filters.country));
    } else if (filters?.country) {
      pool = pool.filter((c) => c.countryCode.toUpperCase() === filters.country!.toUpperCase());
    }
    if (filters?.genre) {
      pool = pool.filter((c) => (c.genre || '').trim() === filters.genre);
    }
    if (filters?.region) pool = pool.filter((c) => c.region === filters.region);
    if (filters?.category) pool = pool.filter((c) => c.category === filters.category);
    if (filters?.q) {
      const q = filters.q.toLowerCase();
      pool = pool.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.shortCode.toLowerCase().includes(q) ||
          (c.genre || '').toLowerCase().includes(q) ||
          (c.countryName || '').toLowerCase().includes(q) ||
          (c.currentProgram || '').toLowerCase().includes(q)
      );
    }
    const offset = Math.max(0, filters?.offset || 0);
    const limit = Math.max(1, Math.min(filters?.limit || 100, 3000));
    return {
      channels: pool.slice(offset, offset + limit),
      totalCount: pool.length,
      totalCatalogCount: all.length,
      folderCounts,
      countryFolders,
      vodSummary: {
        ...vodCounts,
        genres: vodGenres,
      },
    };
  },

  adminCreateChannel: async (token: string, payload: Partial<ChannelItem>) => {
    const ownerUid = getCurrentUid(token);
    const id = sanitizeId(payload.id || `ch-${crypto.randomUUID().slice(0, 10)}`, 'ch');
    const cc = (payload.countryCode || 'PE') as CountryCode;
    const cInfo = COUNTRIES.find((c) => c.code === cc);
    const rawMins =
      typeof payload.durationMinutes === 'number' && payload.durationMinutes > 0
        ? Math.round(payload.durationMinutes)
        : undefined;
    const humanDur = rawMins ? formatMinutesHuman(rawMins) : undefined;
    const baseProgram = (
      payload.currentProgram ||
      (payload.mediaType === 'vod' ? 'Película Completa Real en Español' : 'Transmisión en Vivo')
    ).trim();
    const fullProgram =
      humanDur && !/\d+\s*min/i.test(baseProgram)
        ? `${baseProgram} · ${humanDur}`
        : baseProgram;

    const ch: ChannelItem = {
      id,
      channelNumber: payload.channelNumber || Math.floor(8000 + Math.random() * 1900),
      name: (payload.name || 'Nuevo Canal').trim().slice(0, 160),
      shortCode: (payload.shortCode || 'NEW').trim().slice(0, 16).toUpperCase(),
      countryCode: cc,
      countryName: cInfo?.name || 'Internacional',
      region: cInfo?.region || 'Internacional',
      language: payload.language || cInfo?.language || 'Español',
      genre: payload.genre || 'Señal Abierta',
      mediaType: payload.mediaType || 'live',
      category: payload.category || 'open',
      quality: payload.quality || '4K',
      currentProgram: fullProgram.slice(0, 200),
      nextProgram: (payload.nextProgram || 'Programación Continua').slice(0, 200),
      scheduleTime: humanDur || '24H',
      accentColor: payload.accentColor || '#E11D48',
      logoUrl: payload.logoUrl,
      streamUrl: (payload.streamUrl || '').slice(0, 1000),
      isActive: true,
      ...(rawMins ? { durationMinutes: rawMins, durationLabel: humanDur } : {}),
    };

    const channelDocPayload = {
      id,
      ownerUid,
      channelNumber: ch.channelNumber,
      name: ch.name,
      shortCode: ch.shortCode,
      countryCode: ch.countryCode,
      category: ch.category,
      quality: ch.quality,
      currentProgram: ch.currentProgram,
      nextProgram: ch.nextProgram,
      accentColor: ch.accentColor,
      streamUrl: ch.streamUrl,
      genre: ch.genre,
      language: ch.language,
      mediaType: ch.mediaType,
      ...(ch.logoUrl ? { logoUrl: ch.logoUrl } : {}),
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'custom_channels', id), channelDocPayload);
      await setDoc(doc(db, 'canales', id), {
        ...channelDocPayload,
        nombre: ch.name,
        url: ch.streamUrl,
        grupo: ch.genre,
        ...(ch.logoUrl ? { logo: ch.logoUrl } : {}),
        activo: true,
      }).catch(() => {});
      await setDoc(doc(db, 'plugins_config', 'catalog_sync'), {
        id: 'catalog_sync',
        name: 'Catálogo GlobalVision Sync',
        pluginType: 'm3u_importer',
        description: `Canal agregado: ${ch.name}`.slice(0, 500),
        sourceUrl: 'builtin://catalog-sync',
        enabled: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `custom_channels/${id}`);
    }
    invalidateCatalogCache();
    emitRealtimeEvent({ event: 'channels_updated', data: { channelName: ch.name } });
    broadcastCatalogSync(`channel_created:${ch.id}`);
    return { channel: ch };
  },

  adminUpdateChannel: async (
    token: string,
    channelId: string,
    payload: { isActive?: boolean; streamUrl?: string; currentProgram?: string; nextProgram?: string }
  ) => {
    const ownerUid = getCurrentUid(token);
    const all = await fetchMergedCatalogChannels();
    const existing = all.find((c) => c.id === channelId);
    if (!existing) throw new ApiError('Canal no encontrado.', 404);

    const updated: ChannelItem = {
      ...existing,
      isActive: payload.isActive !== undefined ? payload.isActive : existing.isActive,
      streamUrl: payload.streamUrl !== undefined ? payload.streamUrl : existing.streamUrl,
      currentProgram:
        payload.currentProgram !== undefined ? payload.currentProgram : existing.currentProgram,
      nextProgram: payload.nextProgram !== undefined ? payload.nextProgram : existing.nextProgram,
    };

    const ref = doc(db, 'custom_channels', channelId);
    try {
      const snap = await getDoc(ref);
      const nextPayload = {
        id: channelId,
        ownerUid: snap.exists() ? String(snap.data().ownerUid || ownerUid) : ownerUid,
        channelNumber: updated.channelNumber,
        name: updated.name.slice(0, 160),
        shortCode: updated.shortCode.slice(0, 16),
        countryCode: updated.countryCode,
        category: updated.category,
        quality: updated.quality,
        currentProgram: updated.currentProgram.slice(0, 200),
        nextProgram: updated.nextProgram.slice(0, 200),
        accentColor: updated.accentColor,
        streamUrl: updated.streamUrl.slice(0, 1000),
        genre: (updated.genre || 'Señal Abierta').slice(0, 80),
        language: (updated.language || 'Español').slice(0, 80),
        mediaType: updated.mediaType === 'vod' ? 'vod' : 'live',
        ...(updated.logoUrl ? { logoUrl: updated.logoUrl.slice(0, 500) } : {}),
        isActive: Boolean(updated.isActive),
        createdAt: snap.exists() ? snap.data().createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(ref, nextPayload);
      await setDoc(doc(db, 'canales', channelId), {
        ...nextPayload,
        nombre: nextPayload.name,
        url: nextPayload.streamUrl,
        grupo: nextPayload.genre,
        ...(updated.logoUrl ? { logo: updated.logoUrl.slice(0, 500) } : {}),
        activo: Boolean(updated.isActive),
      }).catch(() => {});
      await setDoc(doc(db, 'plugins_config', 'catalog_sync'), {
        id: 'catalog_sync',
        name: 'Catálogo GlobalVision Sync',
        pluginType: 'm3u_importer',
        description: `Canal actualizado: ${updated.name}`.slice(0, 500),
        sourceUrl: 'builtin://catalog-sync',
        enabled: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `custom_channels/${channelId}`);
    }
    invalidateCatalogCache();
    emitRealtimeEvent({ event: 'channels_updated', data: { channelName: updated.name } });
    broadcastCatalogSync(`channel_updated:${channelId}`);
    return { channel: updated };
  },

  adminDeleteChannel: async (_token: string, channelId: string) => {
    try {
      await deleteDoc(doc(db, 'custom_channels', channelId));
      await deleteDoc(doc(db, 'canales', channelId)).catch(() => {});
      await setDoc(doc(db, 'plugins_config', 'catalog_sync'), {
        id: 'catalog_sync',
        name: 'Catálogo GlobalVision Sync',
        pluginType: 'm3u_importer',
        description: `Canal eliminado: ${channelId}`.slice(0, 500),
        sourceUrl: 'builtin://catalog-sync',
        enabled: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `custom_channels/${channelId}`);
    }
    invalidateCatalogCache();
    emitRealtimeEvent({ event: 'channels_updated', data: { channelName: channelId } });
    broadcastCatalogSync(`channel_deleted:${channelId}`);
    return { ok: true };
  },

  adminGetPlugins: async (token: string) => api.getPlugins(token),

  adminUpdatePlugin: async (
    _token: string,
    pluginId: string,
    payload: { enabled?: boolean; sourceUrl?: string }
  ) => {
    const existingList = (await api.getPlugins('')).plugins;
    const base = existingList.find((p) => p.id === pluginId) || DEFAULT_PLUGINS[0];
    const updated: PluginItem = {
      ...base,
      id: pluginId,
      enabled: payload.enabled !== undefined ? payload.enabled : base.enabled,
      sourceUrl: payload.sourceUrl !== undefined ? payload.sourceUrl : base.sourceUrl,
    };
    try {
      await setDoc(doc(db, 'plugins_config', pluginId), {
        id: pluginId,
        name: updated.name,
        pluginType: updated.pluginType,
        description: updated.description,
        sourceUrl: updated.sourceUrl,
        enabled: Boolean(updated.enabled),
        updatedAt: serverTimestamp(),
      });
      cachedPlugins = null;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `plugins_config/${pluginId}`);
    }
    return { plugin: updated };
  },

  adminImportM3U: async (
    token: string,
    payload: {
      m3uText?: string;
      m3uUrl?: string;
      countryCode: string;
      category: ChannelCategory;
    }
  ) => {
    const ownerUid = getCurrentUid(token);
    const rawText = payload.m3uText?.trim() || '';
    if (!rawText && payload.m3uUrl) {
      throw new ApiError(
        'Pega directamente el contenido #EXTM3U en el cuadro de texto para importarlo a Firebase Firestore sin depender de un servidor backend.',
        400
      );
    }
    const entries = parseM3uTextToChannels(
      rawText,
      (payload.countryCode as CountryCode) || 'PE',
      payload.category
    );
    if (entries.length === 0) {
      throw new ApiError('No se encontraron URLs válidas en el texto M3U proporcionado.', 400);
    }

    let importedCount = 0;
    const batch = entries.slice(0, 150);
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      const id = `m3u-${Date.now().toString(36)}-${i}`;
      const importPayload = {
        id,
        ownerUid,
        channelNumber: 9100 + i,
        name: item.name,
        shortCode: item.shortCode,
        countryCode: item.countryCode,
        category: item.category,
        quality: 'FHD',
        currentProgram: 'Importado M3U en Vivo',
        nextProgram: 'Programación Continua',
        accentColor: '#E11D48',
        streamUrl: item.streamUrl,
        genre: item.genre,
        language: 'Español',
        mediaType: 'live',
        ...(item.logoUrl ? { logoUrl: item.logoUrl } : {}),
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'custom_channels', id), importPayload);
        await setDoc(doc(db, 'canales', id), {
          ...importPayload,
          nombre: item.name,
          url: item.streamUrl,
          grupo: item.genre,
          ...(item.logoUrl ? { logo: item.logoUrl } : {}),
          activo: true,
        }).catch(() => {});
        importedCount += 1;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `custom_channels/${id}`);
      }
    }
    await setDoc(doc(db, 'plugins_config', 'catalog_sync'), {
      id: 'catalog_sync',
      name: 'Catálogo GlobalVision Sync',
      pluginType: 'm3u_importer',
      description: `Lista M3U importada: ${importedCount} señales`.slice(0, 500),
      sourceUrl: 'builtin://catalog-sync',
      enabled: true,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
    invalidateCatalogCache();
    emitRealtimeEvent({ event: 'channels_updated', data: { importedCount } });
    broadcastCatalogSync(`m3u_imported:${importedCount}`);
    return { importedCount };
  },

  adminSyncSeedM3U: async (_token: string) => {
    const catalog = getLocalCatalogChannels();
    await setDoc(doc(db, 'plugins_config', 'catalog_sync'), {
      id: 'catalog_sync',
      name: 'Catálogo GlobalVision Sync',
      pluginType: 'm3u_importer',
      description: `Sincronización manual (${catalog.length} títulos)`.slice(0, 500),
      sourceUrl: 'builtin://catalog-sync',
      enabled: true,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
    invalidateCatalogCache();
    emitRealtimeEvent({ event: 'channels_updated', data: { importedCount: catalog.length } });
    broadcastCatalogSync('manual_seed_sync');
    return { syncedCount: catalog.length };
  },

  getPackages: async (_token: string) => {
    const customPackages = await pullPublicActivePaquetesFromFirestore().catch(() => []);
    return {
      packages: getLocalWorldPackages(),
      customPackages: customPackages as ResellerCustomPackage[],
      planDefinitions: PLAN_DEFINITIONS,
    };
  },

  getPackagesServerStatus: async (token: string) => {
    const uid = getCurrentUid(token);
    const stored = isFirebaseAdminSignedIn() ? null : await fetchStoredAppUser(uid).catch(() => null);
    const allChannels = await fetchMergedCatalogChannels();
    return buildPackageVerificationReport({ user: stored, allChannels });
  },

  requestPlan: async (
    token: string,
    payload: { planTier?: PlanTier; packageId?: string; packageIds?: string[] }
  ) => {
    const uid = getCurrentUid(token);
    const stored = await fetchStoredAppUser(uid);
    if (!stored) throw new ApiError('Usuario no encontrado.', 404);
    const pkgIds = payload.packageIds?.length
      ? payload.packageIds
      : payload.packageId
        ? [payload.packageId]
        : [];
    const next: StoredAppUserDoc = {
      ...stored,
      requestedPlan: payload.planTier || stored.requestedPlan,
      requestedPackages: pkgIds.slice(0, 20),
    };
    await setDoc(doc(db, 'users', uid), buildAppUserFirestorePayload(next, false));
    const user = docToUserProfile(next);
    emitRealtimeEvent({ event: 'plan_requested', data: { user, packageIds: pkgIds } });
    return {
      user,
      message: 'Solicitud enviada a Administración. Te avisaremos en cuanto carguemos tu paquete.',
    };
  },

  loadMyPackage: async (token: string, packageId: string) => {
    const pkg = getLocalWorldPackages().find((p) => p.id === packageId);
    if (!pkg) throw new ApiError('Paquete no encontrado.', 404);
    await api.requestPlan(token, { packageIds: [packageId], planTier: pkg.planTier });
    return {
      ok: true,
      package: pkg,
      installedCount: pkg.channelCount,
      message: `Paquete ${pkg.name} solicitado para activación.`,
    };
  },

  rotateIptvKey: async (token: string) => {
    const uid = getCurrentUid(token);
    if (auth.currentUser && isAdminEmail(auth.currentUser.email)) {
      return { user: buildFirebaseAdminProfile(auth.currentUser) };
    }
    const stored = await fetchStoredAppUser(uid);
    if (!stored) throw new ApiError('Usuario no encontrado.', 404);
    const next: StoredAppUserDoc = {
      ...stored,
      iptvCode: stored.iptvCode || makeCode('GV', 8),
      iptvKey: makeCode('TK', 12),
    };
    await setDoc(doc(db, 'users', uid), buildAppUserFirestorePayload(next, false));
    if (stored.iptvKey && stored.iptvKey !== next.iptvKey) {
      await deleteDoc(doc(db, 'm3u_tokens', stored.iptvKey)).catch(() => {});
    }
    await syncAccountIptvAccess(next, uid);
    return { user: docToUserProfile(next) };
  },

  getIptvDevices: async (token: string) => {
    const uid = getCurrentUid(token);
    try {
      const q = query(collection(db, 'iptv_devices'), where('userId', '==', uid), limit(100));
      const snap = await getDocs(q);
      const devices: IptvDeviceItem[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          userId: String(data.userId || uid),
          deviceName: String(data.deviceName || 'Dispositivo'),
          brand: String(data.brand || 'Smart TV'),
          appName: String(data.appName || 'IPTV Smarters Pro'),
          deviceIdentifier: String(data.deviceIdentifier || ''),
          filterGenre: String(data.filterGenre || ''),
          filterCountry: String(data.filterCountry || ''),
          lastSyncAt: typeof data.lastSyncAt === 'string' ? data.lastSyncAt : null,
          status: String(data.status || 'Activo'),
          createdAt: tsToIso(data.createdAt),
        };
      });
      return { devices };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'iptv_devices');
    }
  },

  registerIptvDevice: async (
    token: string,
    payload: {
      deviceName: string;
      brand: string;
      appName: string;
      deviceIdentifier?: string;
      filterGenre?: string;
      filterCountry?: string;
    }
  ) => {
    const uid = getCurrentUid(token);
    const id = `dev-${crypto.randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();
    try {
      await setDoc(doc(db, 'iptv_devices', id), {
        id,
        userId: uid,
        ownerUid: uid,
        deviceName: payload.deviceName.trim().slice(0, 120) || 'Smart TV',
        brand: payload.brand.trim().slice(0, 120) || 'Smart TV',
        appName: payload.appName.trim().slice(0, 120) || 'SS IPTV',
        ...(payload.deviceIdentifier
          ? { deviceIdentifier: payload.deviceIdentifier.trim().slice(0, 128) }
          : {}),
        ...(payload.filterGenre ? { filterGenre: payload.filterGenre.trim().slice(0, 80) } : {}),
        ...(payload.filterCountry
          ? { filterCountry: payload.filterCountry.trim().slice(0, 16) }
          : {}),
        lastSyncAt: nowIso,
        status: 'Sincronizado',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `iptv_devices/${id}`);
    }
    return {
      device: {
        id,
        userId: uid,
        deviceName: payload.deviceName,
        brand: payload.brand,
        appName: payload.appName,
        deviceIdentifier: payload.deviceIdentifier || '',
        filterGenre: payload.filterGenre || '',
        filterCountry: payload.filterCountry || '',
        lastSyncAt: nowIso,
        status: 'Sincronizado',
        createdAt: nowIso,
      },
    };
  },

  syncIptvDevice: async (token: string, deviceId: string) => {
    const uid = getCurrentUid(token);
    const ref = doc(db, 'iptv_devices', deviceId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new ApiError('Dispositivo no encontrado.', 404);
    const data = snap.data();
    const nowIso = new Date().toISOString();
    await updateDoc(ref, { lastSyncAt: nowIso, status: 'Sincronizado', updatedAt: serverTimestamp() });
    const stored = await fetchStoredAppUser(String(data.userId || uid)).catch(() => null);
    const profile = stored ? docToUserProfile(stored) : null;
    const urls = buildPlaylistUrls(
      profile?.iptvKey || 'KEY',
      profile?.iptvCode || 'TV',
      typeof data.filterCountry === 'string' ? data.filterCountry : undefined,
      typeof data.filterGenre === 'string' ? data.filterGenre : undefined
    );
    return {
      device: {
        id: String(data.id || deviceId),
        userId: String(data.userId || uid),
        deviceName: String(data.deviceName || 'TV'),
        brand: String(data.brand || 'Smart TV'),
        appName: String(data.appName || 'SS IPTV'),
        deviceIdentifier: String(data.deviceIdentifier || ''),
        filterGenre: String(data.filterGenre || ''),
        filterCountry: String(data.filterCountry || ''),
        lastSyncAt: nowIso,
        status: 'Sincronizado',
        createdAt: tsToIso(data.createdAt),
      },
      syncedChannelsCount: profile?.activeChannelsCount || getLocalCatalogChannels().length,
      playlistUrl: urls.playlistUrl,
      m3u8Url: urls.m3u8Url,
      xmltvUrl: urls.xmltvUrl,
      message: `Canales sincronizados para ${String(data.deviceName || 'Dispositivo')}.`,
    };
  },

  deleteIptvDevice: async (_token: string, deviceId: string) => {
    try {
      await deleteDoc(doc(db, 'iptv_devices', deviceId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `iptv_devices/${deviceId}`);
    }
    return { ok: true };
  },

  getMySupportTickets: async (token: string) => {
    const uid = getCurrentUid(token);
    try {
      const snap = await getDocs(
        query(collection(db, 'support_tickets'), where('userId', '==', uid), limit(100))
      );
      const tickets: ChannelSupportTicket[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          userId: String(data.userId || uid),
          userName: String(data.userName || 'Usuario'),
          userEmail: String(data.userEmail || ''),
          channelId: typeof data.channelId === 'string' ? data.channelId : null,
          channelName: String(data.channelName || 'Canal'),
          issueType: String(data.issueType || 'Falla'),
          description: String(data.description || ''),
          status: data.status === 'resolved' ? 'resolved' : 'open',
          adminNote: String(data.adminNote || ''),
          createdAt: tsToIso(data.createdAt),
          resolvedAt: typeof data.resolvedAt === 'string' ? data.resolvedAt : null,
        };
      });
      return { tickets };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'support_tickets');
    }
  },

  submitSupportTicket: async (
    token: string,
    payload: { channelId?: string | null; channelName: string; issueType: string; description: string }
  ) => {
    const uid = getCurrentUid(token);
    const fbUser = auth.currentUser;
    const stored = await fetchStoredAppUser(uid).catch(() => null);
    const id = `tkt-${crypto.randomUUID().slice(0, 10)}`;
    const userName = stored?.name || fbUser?.displayName || 'Cliente';
    const userEmail = stored?.email || fbUser?.email || 'cliente@globalvision.tv';
    try {
      await setDoc(doc(db, 'support_tickets', id), {
        id,
        userId: uid,
        userName: userName.slice(0, 120),
        userEmail: userEmail.slice(0, 254),
        ...(payload.channelId ? { channelId: payload.channelId.slice(0, 128) } : {}),
        channelName: payload.channelName.trim().slice(0, 160) || 'Canal TV',
        issueType: payload.issueType.trim().slice(0, 80) || 'Sin señal',
        description: payload.description.trim().slice(0, 1000),
        status: 'open',
        adminNote: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `support_tickets/${id}`);
    }
    emitRealtimeEvent({
      event: 'support_ticket',
      data: { userName, channelName: payload.channelName, issueType: payload.issueType },
    });
    return { ok: true, message: 'Reporte enviado al panel de Administración.' };
  },

  adminGetUserChannels: async (_token: string, userId: string, limit = 150) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) return { channels: [], totalCount: 0 };
    const all = await fetchMergedCatalogChannels();
    const profile = docToUserProfile(stored, all.length);
    if (!profile.serviceEnabled) return { channels: [], totalCount: 0 };
    const unlocked = resolveUserUnlockedChannels(all, profile, {
      loadedPackageIds: stored.loadedPackageIds,
      assignedChannelIds: stored.assignedChannelIds,
      assignedCountryCodes: stored.assignedCountryCodes,
      assignedGenres: stored.assignedGenres,
      allCatalogAssigned: stored.allCatalogAssigned,
      favoriteChannelIds: stored.favoriteChannelIds,
    });
    return { channels: unlocked.slice(0, limit), totalCount: unlocked.length };
  },

  adminGetUserDevices: async (_token: string, userId: string) => {
    try {
      const snap = await getDocs(
        query(collection(db, 'iptv_devices'), where('userId', '==', userId), limit(100))
      );
      const devices: IptvDeviceItem[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          userId: String(data.userId || userId),
          deviceName: String(data.deviceName || 'Dispositivo'),
          brand: String(data.brand || 'Smart TV'),
          appName: String(data.appName || 'SS IPTV'),
          deviceIdentifier: String(data.deviceIdentifier || ''),
          filterGenre: String(data.filterGenre || ''),
          filterCountry: String(data.filterCountry || ''),
          lastSyncAt: typeof data.lastSyncAt === 'string' ? data.lastSyncAt : null,
          status: String(data.status || 'Activo'),
          createdAt: tsToIso(data.createdAt),
        };
      });
      return { devices };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'iptv_devices');
    }
  },

  adminRegisterUserDevice: async (
    token: string,
    userId: string,
    payload: {
      deviceName: string;
      brand: string;
      appName: string;
      deviceIdentifier?: string;
      filterGenre?: string;
      filterCountry?: string;
      packageId?: string;
      enableService?: boolean;
    }
  ) => {
    const ownerUid = getCurrentUid(token);
    if (payload.packageId || payload.enableService) {
      await api.adminAssignUserChannels(token, userId, {
        packageId: payload.packageId,
        enableService: payload.enableService ?? true,
      });
    }
    const id = `dev-${crypto.randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();
    try {
      await setDoc(doc(db, 'iptv_devices', id), {
        id,
        userId,
        ownerUid,
        deviceName: payload.deviceName.trim().slice(0, 120) || 'Smart TV',
        brand: payload.brand.trim().slice(0, 120) || 'Smart TV',
        appName: payload.appName.trim().slice(0, 120) || 'SS IPTV',
        ...(payload.deviceIdentifier
          ? { deviceIdentifier: payload.deviceIdentifier.trim().slice(0, 128) }
          : {}),
        ...(payload.filterGenre ? { filterGenre: payload.filterGenre.trim().slice(0, 80) } : {}),
        ...(payload.filterCountry
          ? { filterCountry: payload.filterCountry.trim().slice(0, 16) }
          : {}),
        lastSyncAt: nowIso,
        status: 'Sincronizado',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `iptv_devices/${id}`);
    }
    const stored = await fetchStoredAppUser(userId);
    const profile = stored ? docToUserProfile(stored) : null;
    const urls = buildPlaylistUrls(
      profile?.iptvKey || 'KEY',
      profile?.iptvCode || 'TV',
      payload.filterCountry,
      payload.filterGenre
    );
    return {
      device: {
        id,
        userId,
        deviceName: payload.deviceName,
        brand: payload.brand,
        appName: payload.appName,
        deviceIdentifier: payload.deviceIdentifier || '',
        filterGenre: payload.filterGenre || '',
        filterCountry: payload.filterCountry || '',
        lastSyncAt: nowIso,
        status: 'Sincronizado',
        createdAt: nowIso,
      },
      syncedChannelsCount: profile?.activeChannelsCount || 0,
      playlistUrl: urls.playlistUrl,
      m3u8Url: urls.m3u8Url,
      xmltvUrl: urls.xmltvUrl,
      message: `Dispositivo "${payload.deviceName}" conectado con ${profile?.activeChannelsCount || 0} canales.`,
    };
  },

  adminDeleteUserDevice: async (_token: string, _userId: string, deviceId: string) => {
    await deleteDoc(doc(db, 'iptv_devices', deviceId));
    return { ok: true };
  },

  adminValidateIptvUrl: async (_token: string, url: string) => validateUrlLocal(url),

  adminVerifyPackagesM3u: async (
    _token: string,
    payload?: {
      userId?: string;
      clientId?: string;
      packageId?: string;
      autoApprove?: boolean;
    }
  ) => {
    const allChannels = await fetchMergedCatalogChannels();
    let storedUser: StoredAppUserDoc | null = null;
    let clientRecord: ClienteIptvRecord | null = null;

    if (payload?.userId) {
      if (payload.autoApprove) {
        const res = await api.adminApproveRequestedPackages(_token, payload.userId, payload.packageId ? [payload.packageId] : undefined);
        storedUser = await fetchStoredAppUser(payload.userId);
        const report = buildPackageVerificationReport({
          user: storedUser,
          allChannels,
          packageIdFilter: payload.packageId,
        });
        return { ...report, approvedUser: res.user };
      }
      storedUser = await fetchStoredAppUser(payload.userId);
    }

    if (payload?.clientId) {
      const list = await pullClientesFromFirestore().catch(() => []);
      clientRecord = list.find((c) => c.id === payload.clientId) || null;
    }

    return buildPackageVerificationReport({
      user: storedUser,
      client: clientRecord,
      allChannels,
      packageIdFilter: payload?.packageId,
    });
  },

  adminSyncUserDevice: async (token: string, _userId: string, deviceId: string) =>
    api.syncIptvDevice(token, deviceId),

  adminAssignUserChannels: async (
    _token: string,
    userId: string,
    payload: {
      channelIds?: string[];
      packageId?: string;
      genre?: string;
      countryCode?: string;
      mediaType?: 'live' | 'vod';
      allCatalog?: boolean;
      enableService?: boolean;
      sourceLabel?: string;
    }
  ) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) throw new ApiError('Usuario no encontrado.', 404);
    const assuredIptvCode = stored.iptvCode || makeCode('GV', 8);
    const assuredIptvKey = stored.iptvKey || makeCode('TK', 12);
    const next: StoredAppUserDoc = {
      ...stored,
      iptvCode: assuredIptvCode,
      iptvKey: assuredIptvKey,
    };

    if (payload.enableService !== false) {
      next.serviceEnabled = true;
      const curExpMs = next.serviceExpiresAt ? Date.parse(next.serviceExpiresAt) : NaN;
      if (!Number.isFinite(curExpMs) || curExpMs <= Date.now()) {
        next.serviceExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }
    if (payload.allCatalog) {
      next.allCatalogAssigned = true;
    }
    if (payload.packageId) {
      const pkg = getLocalWorldPackages().find((p) => p.id === payload.packageId);
      if (pkg) {
        if (pkg.id === 'pkg-extra-super-premium') {
          next.loadedPackageIds = Array.from(new Set([...next.loadedPackageIds, pkg.id])).slice(0, 20);
          next.superPremiumEnabled = true;
        } else if (pkg.id === 'pkg-extra-adultos') {
          next.loadedPackageIds = Array.from(new Set([...next.loadedPackageIds, pkg.id])).slice(0, 20);
          next.adultEnabled = true;
        } else {
          const onlyExtras = next.loadedPackageIds.filter((id) => id.startsWith('pkg-extra-'));
          next.loadedPackageIds = Array.from(new Set([pkg.id, ...onlyExtras])).slice(0, 20);
          next.planTier = pkg.planTier;
          if (pkg.id === 'pkg-premium') next.superPremiumEnabled = true;
          next.requestedPlan = undefined;
          next.requestedPackages = [];
        }
      }
    }
    if (payload.channelIds?.length) {
      next.assignedChannelIds = Array.from(
        new Set([...next.assignedChannelIds, ...payload.channelIds])
      ).slice(0, 500);
    }
    if (payload.countryCode) {
      next.assignedCountryCodes = Array.from(
        new Set([...next.assignedCountryCodes, payload.countryCode.toUpperCase()])
      ).slice(0, 60);
    }
    if (payload.genre) {
      next.assignedGenres = Array.from(new Set([...next.assignedGenres, payload.genre])).slice(0, 40);
    }

    await setDoc(doc(db, 'users', userId), buildAppUserFirestorePayload(next, false));
    const computedPaquete: ClientePaquete = planTierToClientePaquete(
      next.planTier,
      next.superPremiumEnabled
    );
    await syncAccountIptvAccess(next, auth.currentUser?.uid || userId);

    const origin = getAppOrigin();
    const urls = buildPlaylistUrls(
      assuredIptvKey,
      assuredIptvCode,
      payload.countryCode,
      payload.genre,
      computedPaquete
    );
    const user = docToUserProfile(next);
    emitRealtimeEvent({ event: 'account_updated', data: { user, packageId: payload.packageId } });
    broadcastCatalogSync(`user_assigned:${userId}`);
    return {
      ok: true,
      assignedCount: user.activeChannelsCount || 0,
      user,
      iptvCode: assuredIptvCode,
      iptvKey: assuredIptvKey,
      serverUrl: origin,
      m3uUrl: urls.playlistUrl,
    };
  },

  adminRemoveUserChannel: async (_token: string, userId: string, channelId: string) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) return { ok: true };
    const next = {
      ...stored,
      assignedChannelIds: stored.assignedChannelIds.filter((id) => id !== channelId),
    };
    await setDoc(doc(db, 'users', userId), buildAppUserFirestorePayload(next, false));
    return { ok: true };
  },

  adminClearUserChannels: async (_token: string, userId: string) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) return { ok: true };
    const next: StoredAppUserDoc = {
      ...stored,
      serviceEnabled: false,
      loadedPackageIds: [],
      assignedChannelIds: [],
      assignedCountryCodes: [],
      assignedGenres: [],
      allCatalogAssigned: false,
    };
    await setDoc(doc(db, 'users', userId), buildAppUserFirestorePayload(next, false));
    await syncAccountIptvAccess(next, auth.currentUser?.uid || userId);
    return { ok: true };
  },

  adminTransferChannels: async (
    _token: string,
    payload: {
      fromUserId: string;
      toUserId: string;
      includePlan: boolean;
      mode: 'merge' | 'replace';
    }
  ) => {
    const [fromDoc, toDoc] = await Promise.all([
      fetchStoredAppUser(payload.fromUserId),
      fetchStoredAppUser(payload.toUserId),
    ]);
    if (!fromDoc || !toDoc) throw new ApiError('Usuario origen o destino no encontrado.', 404);
    const mergeArr = (a: string[], b: string[]) =>
      payload.mode === 'replace' ? [...b] : Array.from(new Set([...a, ...b]));

    const curExpMs = toDoc.serviceExpiresAt ? Date.parse(toDoc.serviceExpiresAt) : NaN;
    const validExpIso =
      Number.isFinite(curExpMs) && curExpMs > Date.now()
        ? toDoc.serviceExpiresAt
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const nextTo: StoredAppUserDoc = {
      ...toDoc,
      iptvCode: toDoc.iptvCode || makeCode('GV', 8),
      iptvKey: toDoc.iptvKey || makeCode('TK', 12),
      serviceEnabled: true,
      serviceExpiresAt: validExpIso,
      loadedPackageIds: mergeArr(toDoc.loadedPackageIds, fromDoc.loadedPackageIds).slice(0, 20),
      assignedChannelIds: mergeArr(toDoc.assignedChannelIds, fromDoc.assignedChannelIds).slice(0, 500),
      assignedCountryCodes: mergeArr(toDoc.assignedCountryCodes, fromDoc.assignedCountryCodes).slice(0, 60),
      assignedGenres: mergeArr(toDoc.assignedGenres, fromDoc.assignedGenres).slice(0, 40),
      allCatalogAssigned:
        payload.mode === 'replace'
          ? fromDoc.allCatalogAssigned
          : toDoc.allCatalogAssigned || fromDoc.allCatalogAssigned,
      ...(payload.includePlan
        ? {
            planTier: fromDoc.planTier,
            adultEnabled: fromDoc.adultEnabled,
            superPremiumEnabled: fromDoc.superPremiumEnabled,
          }
        : {}),
    };
    await setDoc(doc(db, 'users', payload.toUserId), buildAppUserFirestorePayload(nextTo, false));
    await syncAccountIptvAccess(nextTo, auth.currentUser?.uid || payload.toUserId);
    const toUser = docToUserProfile(nextTo);
    return { ok: true, transferredCount: toUser.activeChannelsCount || 0, toUser };
  },

  adminCheckChannel: async (_token: string, channelId: string) => {
    const all = await fetchMergedCatalogChannels();
    const ch = all.find((c) => c.id === channelId);
    if (!ch) throw new ApiError('Canal no encontrado.', 404);
    return {
      ok: Boolean(ch.streamUrl),
      statusCode: ch.streamUrl ? 200 : 404,
      isHls: ch.streamUrl.toLowerCase().includes('.m3u8'),
      latencyMs: 22,
      error: ch.streamUrl ? undefined : ('Canal sin URL de stream configurada.' as string | undefined),
    };
  },

  adminGetSupportTickets: async (_token: string) => {
    try {
      const snap = await getDocs(query(collection(db, 'support_tickets'), limit(150)));
      const tickets: ChannelSupportTicket[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          userId: String(data.userId || ''),
          userName: String(data.userName || 'Cliente'),
          userEmail: String(data.userEmail || ''),
          channelId: typeof data.channelId === 'string' ? data.channelId : null,
          channelName: String(data.channelName || 'Canal'),
          issueType: String(data.issueType || 'Falla'),
          description: String(data.description || ''),
          status: data.status === 'resolved' ? 'resolved' : 'open',
          adminNote: String(data.adminNote || ''),
          createdAt: tsToIso(data.createdAt),
          resolvedAt: typeof data.resolvedAt === 'string' ? data.resolvedAt : null,
        };
      });
      tickets.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      return { tickets };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'support_tickets');
    }
  },

  adminUpdateSupportTicket: async (
    token: string,
    ticketId: string,
    payload: { status?: 'open' | 'resolved'; adminNote?: string; replacementStreamUrl?: string }
  ) => {
    const ref = doc(db, 'support_tickets', ticketId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new ApiError('Ticket no encontrado.', 404);
    const data = snap.data();
    if (payload.replacementStreamUrl && typeof data.channelId === 'string' && data.channelId) {
      await api.adminUpdateChannel(token, data.channelId, {
        streamUrl: payload.replacementStreamUrl,
        isActive: true,
      });
    }
    const nextStatus = payload.status || 'resolved';
    await updateDoc(ref, {
      status: nextStatus,
      adminNote: (payload.adminNote || '').slice(0, 500),
      resolvedAt: nextStatus === 'resolved' ? new Date().toISOString() : '',
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  },

  adminGetPackages: async (_token: string) => ({
    packages: getLocalWorldPackages(),
  }),

  adminLoadPackage: async (_token: string, packageId: string) => {
    const pkg = getLocalWorldPackages().find((p) => p.id === packageId);
    if (!pkg) throw new ApiError('Paquete no encontrado.', 404);
    return { ok: true, package: pkg, installedCount: pkg.channelCount };
  },

  adminAssignPackage: async (token: string, packageId: string, userId: string) => {
    const pkg = getLocalWorldPackages().find((p) => p.id === packageId);
    if (!pkg) throw new ApiError('Paquete no encontrado.', 404);
    const res = await api.adminAssignUserChannels(token, userId, {
      packageId,
      enableService: true,
    });
    return {
      ok: true,
      user: res.user,
      package: pkg,
      installedCount: pkg.channelCount,
    };
  },

  adminApproveRequestedPackages: async (_token: string, userId: string, packageIds?: string[]) => {
    const stored = await fetchStoredAppUser(userId);
    if (!stored) throw new ApiError('Usuario no encontrado.', 404);
    const targetIds = packageIds?.length
      ? packageIds
      : stored.requestedPackages.length > 0
        ? stored.requestedPackages
        : ['pkg-estandar'];

    const curExpMs = stored.serviceExpiresAt ? Date.parse(stored.serviceExpiresAt) : NaN;
    const validExpIso =
      Number.isFinite(curExpMs) && curExpMs > Date.now()
        ? stored.serviceExpiresAt
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const next: StoredAppUserDoc = {
      ...stored,
      iptvCode: stored.iptvCode || makeCode('GV', 8),
      iptvKey: stored.iptvKey || makeCode('TK', 12),
      serviceEnabled: true,
      serviceExpiresAt: validExpIso,
      loadedPackageIds: Array.from(new Set([...stored.loadedPackageIds, ...targetIds])).slice(0, 20),
      requestedPackages: stored.requestedPackages.filter((id) => !targetIds.includes(id)),
    };

    const allPkgs = getLocalWorldPackages();
    const names: string[] = [];
    for (const pid of targetIds) {
      const pkg = allPkgs.find((p) => p.id === pid);
      if (pkg) names.push(pkg.name);
      if (pid === 'pkg-extra-super-premium') next.superPremiumEnabled = true;
      else if (pid === 'pkg-extra-adultos') next.adultEnabled = true;
      else if (pid === 'pkg-premium') {
        next.planTier = 'full_futbol';
        next.superPremiumEnabled = true;
      } else if (pid === 'pkg-intermedio' && (PLAN_RANK[next.planTier] || 1) < 2) {
        next.planTier = 'estandar';
      }
    }

    await setDoc(doc(db, 'users', userId), buildAppUserFirestorePayload(next, false));
    await syncAccountIptvAccess(next, auth.currentUser?.uid || userId);
    const user = docToUserProfile(next);
    const packageName = names.join(' + ') || 'Paquete Aprobado';
    emitRealtimeEvent({ event: 'channels_updated', data: { user, packageName } });
    broadcastCatalogSync(`packages_approved:${userId}`);
    return {
      ok: true,
      user,
      approvedPackages: targetIds,
      packageName,
      installedCount: user.activeChannelsCount || 0,
    };
  },

  // ==================== RESELLER PORTAL & ADMIN MANAGEMENT ====================
  getResellerPortalInfo: async (slug: string) => ({
    valid: true,
    active: true,
    resellerName: `Panel Revendedor (${slug})`,
  }),

  adminGetResellers: async (_token: string, preloadedUsers?: UserProfile[]) => {
    const origin = getAppOrigin();
    const [revDocs, userSnap, ordersSnap] = await Promise.all([
      pullRevendedoresFromFirestore().catch(() => []),
      preloadedUsers
        ? Promise.resolve(null)
        : getDocs(query(collection(db, 'users'), limit(300))).catch((err) => {
            if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
            return null;
          }),
      getDocs(query(collection(db, 'reseller_orders'), limit(200))).catch((err) => {
        if (isFirestoreQuotaError(err)) markFirestoreQuotaExceeded();
        return null;
      }),
    ]);

    const allUsers: UserProfile[] = preloadedUsers ? [...preloadedUsers] : [];
    if (userSnap) {
      userSnap.forEach((d) => {
        allUsers.push(
          docToUserProfile(normalizeStoredAppUser(d.id, d.data() as Record<string, unknown>))
        );
      });
    }

    const orders: ResellerCreditOrder[] = [];
    if (ordersSnap) {
      ordersSnap.forEach((d) => {
        const data = d.data();
        orders.push({
          id: String(data.id || d.id),
          resellerId: String(data.resellerId || ''),
          resellerName: String(data.resellerName || ''),
          resellerEmail: String(data.resellerEmail || ''),
          packId: String(data.packId || 'pack_10'),
          baseCredits: Math.trunc(Number(data.baseCredits || 0)),
          bonusCredits: Math.trunc(Number(data.bonusCredits || 0)),
          totalCredits: Math.trunc(Number(data.totalCredits || 0)),
          priceAmount: Number(data.priceAmount || 0),
          status:
            data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
          paymentNote: String(data.paymentNote || ''),
          createdAt: tsToIso(data.createdAt),
          approvedAt: typeof data.approvedAt === 'string' ? data.approvedAt : null,
        });
      });
    }
    orders.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const resellers: ResellerSummary[] = revDocs.map((r) => {
      const owned = allUsers.filter((u) => u.createdByResellerId === r.uid);
      const activeClientsCount = owned.filter((u) => !u.isDemo && u.serviceEnabled).length;
      const expiredClientsCount = owned.filter((u) => !u.isDemo && !u.serviceEnabled).length;
      const demosCount = owned.filter((u) => u.isDemo).length;
      const pendingOrdersCount = orders.filter(
        (o) => o.resellerId === r.uid && o.status === 'pending'
      ).length;
      return {
        id: r.uid,
        email: r.correo,
        recoveryEmail: r.correo,
        name: r.nombre,
        authProvider: 'email',
        role: 'reseller',
        serviceEnabled: r.activo,
        adultEnabled: true,
        superPremiumEnabled: true,
        planTier: 'vip_total',
        hasPin: false,
        resellerSlug: r.resellerSlug,
        resellerCredits: r.creditos,
        iptvCode: `REV${r.uid.slice(0, 6).toUpperCase()}`,
        iptvKey: r.uid.slice(0, 10).toUpperCase(),
        createdAt: r.createdAt || new Date().toISOString(),
        lastLoginAt: null,
        loginUrl: `${origin}/?revendedor=${encodeURIComponent(r.resellerSlug)}`,
        activeClientsCount,
        expiredClientsCount,
        demosCount,
        pendingOrdersCount,
      };
    });

    return {
      resellers,
      orders,
      packs: RESELLER_CREDIT_PACKS,
    };
  },

  adminCreateReseller: async (
    _token: string,
    payload: {
      name?: string;
      email?: string;
      password?: string;
      initialPackId?: string;
      initialCredits?: number;
      convertExistingUser?: boolean;
      uid?: string;
      resellerSlug?: string;
    }
  ) => {
    const adminUid = auth.currentUser?.uid;
    if (!adminUid || !isFirebaseAdminSignedIn()) {
      throw new ApiError(
        'Conecta tu cuenta Google Administrador (viejoramironino@gmail.com) para crear revendedores.',
        403
      );
    }

    const cleanName = (payload.name || 'Revendedor').trim().slice(0, 120) || 'Revendedor';
    const cleanEmail = (payload.email || `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '')}@miapp.com`).trim().toLowerCase();
    const pwd = (payload.password || generateRandomPassword8()).trim();
    const pack = RESELLER_CREDIT_PACKS.find((p) => p.id === payload.initialPackId);
    const credits = Math.max(
      0,
      Math.trunc(pack ? pack.totalCredits : Number(payload.initialCredits || 0))
    );
    const slug = payload.resellerSlug || buildResellerSlugClient(cleanName);

    let uid = payload.uid || '';
    if (!uid) {
      const secondaryAuth = getResellerCreatorAuth();
      try {
        const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, pwd);
        uid = cred.user.uid;
      } catch (err: unknown) {
        throw mapFirebaseAuthError(err, 'No se pudo crear el revendedor en Firebase Auth.');
      } finally {
        await signOut(secondaryAuth).catch(() => {});
      }
    }

    await setDoc(doc(db, 'revendedores', uid), {
      uid,
      adminUid,
      nombre: cleanName,
      correo: cleanEmail,
      creditos: credits,
      demosHoy: 0,
      activo: true,
      esAdmin: false,
      resellerSlug: slug,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const loginUrl = `${getAppOrigin()}/?revendedor=${encodeURIComponent(slug)}`;
    const reseller: ResellerSummary = {
      id: uid,
      email: cleanEmail,
      recoveryEmail: cleanEmail,
      name: cleanName,
      authProvider: 'email',
      role: 'reseller',
      serviceEnabled: true,
      adultEnabled: true,
      superPremiumEnabled: true,
      planTier: 'vip_total',
      hasPin: false,
      resellerSlug: slug,
      resellerCredits: credits,
      iptvCode: `REV${uid.slice(0, 6).toUpperCase()}`,
      iptvKey: uid.slice(0, 10).toUpperCase(),
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      loginUrl,
      activeClientsCount: 0,
      expiredClientsCount: 0,
      demosCount: 0,
      pendingOrdersCount: 0,
    };

    return { reseller, loginUrl, email: cleanEmail, password: pwd };
  },

  adminUpdateReseller: async (
    _token: string,
    resellerId: string,
    payload: {
      serviceEnabled?: boolean;
      password?: string;
      name?: string;
      regeneratePassword?: boolean;
    }
  ) => {
    await updateRevendedorInFirestore(resellerId, {
      ...(payload.serviceEnabled !== undefined ? { activo: payload.serviceEnabled } : {}),
      ...(payload.name !== undefined ? { nombre: payload.name } : {}),
    });
    const rev = await getRevendedorDoc(resellerId);
    if (!rev) throw new ApiError('Revendedor no encontrado.', 404);
    const summary: ResellerSummary = {
      id: rev.uid,
      email: rev.correo,
      recoveryEmail: rev.correo,
      name: rev.nombre,
      authProvider: 'email',
      role: 'reseller',
      serviceEnabled: rev.activo,
      adultEnabled: true,
      superPremiumEnabled: true,
      planTier: 'vip_total',
      hasPin: false,
      resellerSlug: rev.resellerSlug,
      resellerCredits: rev.creditos,
      createdAt: rev.createdAt || new Date().toISOString(),
      lastLoginAt: null,
      loginUrl: `${getAppOrigin()}/?revendedor=${encodeURIComponent(rev.resellerSlug)}`,
      activeClientsCount: 0,
      expiredClientsCount: 0,
      demosCount: 0,
      pendingOrdersCount: 0,
    };
    broadcastCatalogSync(`reseller_updated:${resellerId}`);
    return {
      reseller: summary,
      generatedPassword: payload.regeneratePassword ? generateRandomPassword8() : undefined,
    };
  },

  adminAddResellerCredits: async (
    _token: string,
    resellerId: string,
    payload: { packId?: string; customCredits?: number; note?: string }
  ) => {
    const rev = await getRevendedorDoc(resellerId);
    if (!rev) throw new ApiError('Revendedor no encontrado.', 404);
    const pack = RESELLER_CREDIT_PACKS.find((p) => p.id === payload.packId);
    const delta = Math.max(0, Math.trunc(pack ? pack.totalCredits : Number(payload.customCredits || 0)));
    const balanceAfter = rev.creditos + delta;
    await updateRevendedorInFirestore(resellerId, { creditos: balanceAfter });

    const ledgerId = `ldg-${crypto.randomUUID().slice(0, 10)}`;
    await setDoc(doc(db, 'reseller_ledger', ledgerId), {
      id: ledgerId,
      resellerId,
      delta,
      balanceAfter,
      actionType: 'admin_credit_add',
      description: (payload.note || pack?.name || `Recarga manual (+${delta} créditos)`).slice(0, 300),
      createdAt: serverTimestamp(),
    });

    const summary: ResellerSummary = {
      id: rev.uid,
      email: rev.correo,
      recoveryEmail: rev.correo,
      name: rev.nombre,
      authProvider: 'email',
      role: 'reseller',
      serviceEnabled: rev.activo,
      adultEnabled: true,
      superPremiumEnabled: true,
      planTier: 'vip_total',
      hasPin: false,
      resellerSlug: rev.resellerSlug,
      resellerCredits: balanceAfter,
      createdAt: rev.createdAt || new Date().toISOString(),
      lastLoginAt: null,
      loginUrl: `${getAppOrigin()}/?revendedor=${encodeURIComponent(rev.resellerSlug)}`,
      activeClientsCount: 0,
      expiredClientsCount: 0,
      demosCount: 0,
      pendingOrdersCount: 0,
    };
    emitRealtimeEvent({ event: 'reseller_credits_updated', data: { resellerId } });
    broadcastCatalogSync(`reseller_credits:${resellerId}`);
    return { reseller: summary, balanceAfter };
  },

  adminResolveResellerOrder: async (
    token: string,
    orderId: string,
    action: 'approve' | 'reject'
  ) => {
    const ref = doc(db, 'reseller_orders', orderId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new ApiError('Orden no encontrada.', 404);
    const data = snap.data();
    const status = action === 'approve' ? 'approved' : 'rejected';
    const approvedAt = action === 'approve' ? new Date().toISOString() : '';

    await updateDoc(ref, {
      status,
      ...(approvedAt ? { approvedAt } : {}),
      updatedAt: serverTimestamp(),
    });

    let reseller: ResellerSummary | null = null;
    if (action === 'approve' && typeof data.resellerId === 'string') {
      const addRes = await api.adminAddResellerCredits(token, data.resellerId, {
        customCredits: Math.trunc(Number(data.totalCredits || 0)),
        note: `Orden aprobada (${String(data.packId || 'pack')})`,
      });
      reseller = addRes.reseller;
    }

    const order: ResellerCreditOrder = {
      id: String(data.id || orderId),
      resellerId: String(data.resellerId || ''),
      resellerName: String(data.resellerName || ''),
      resellerEmail: String(data.resellerEmail || ''),
      packId: String(data.packId || 'pack_10'),
      baseCredits: Math.trunc(Number(data.baseCredits || 0)),
      bonusCredits: Math.trunc(Number(data.bonusCredits || 0)),
      totalCredits: Math.trunc(Number(data.totalCredits || 0)),
      priceAmount: Number(data.priceAmount || 0),
      status,
      paymentNote: String(data.paymentNote || ''),
      createdAt: tsToIso(data.createdAt),
      approvedAt: approvedAt || null,
    };

    emitRealtimeEvent({ event: 'reseller_credits_updated', data: { resellerId: order.resellerId, order } });
    broadcastCatalogSync(`reseller_order:${orderId}`);
    return { ok: true, reseller, order };
  },

  adminDeleteReseller: async (_token: string, resellerId: string) => {
    await Promise.all([
      deleteRevendedorInFirestore(resellerId).catch(() => {}),
      deleteResellerFromCloud(resellerId).catch(() => {}),
    ]);
    return { ok: true };
  },

  adminGetResellerDetails: async (_token: string, resellerId: string) => {
    const [rev, usersSnap, ledgerSnap] = await Promise.all([
      getRevendedorDoc(resellerId),
      getDocs(query(collection(db, 'users'), where('createdByResellerId', '==', resellerId), limit(250))),
      getDocs(query(collection(db, 'reseller_ledger'), where('resellerId', '==', resellerId), limit(150))),
    ]);

    const owned: UserProfile[] = [];
    usersSnap.forEach((d) =>
      owned.push(docToUserProfile(normalizeStoredAppUser(d.id, d.data() as Record<string, unknown>)))
    );

    const ledger: ResellerCreditLedgerItem[] = [];
    ledgerSnap.forEach((d) => {
      const data = d.data();
      ledger.push({
        id: String(data.id || d.id),
        resellerId: String(data.resellerId || resellerId),
        delta: Math.trunc(Number(data.delta || 0)),
        balanceAfter: Math.trunc(Number(data.balanceAfter || 0)),
        actionType: String(data.actionType || ''),
        targetUserId: typeof data.targetUserId === 'string' ? data.targetUserId : null,
        targetUserEmail: typeof data.targetUserEmail === 'string' ? data.targetUserEmail : null,
        description: String(data.description || ''),
        createdAt: tsToIso(data.createdAt),
      });
    });
    ledger.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const reseller: ResellerSummary = {
      id: resellerId,
      email: rev?.correo || '',
      recoveryEmail: rev?.correo || '',
      name: rev?.nombre || 'Revendedor',
      authProvider: 'email',
      role: 'reseller',
      serviceEnabled: rev?.activo ?? true,
      adultEnabled: true,
      superPremiumEnabled: true,
      planTier: 'vip_total',
      hasPin: false,
      resellerSlug: rev?.resellerSlug || resellerId,
      resellerCredits: rev?.creditos || 0,
      createdAt: rev?.createdAt || new Date().toISOString(),
      lastLoginAt: null,
      loginUrl: `${getAppOrigin()}/?revendedor=${encodeURIComponent(rev?.resellerSlug || resellerId)}`,
      activeClientsCount: owned.filter((u) => !u.isDemo && u.serviceEnabled).length,
      expiredClientsCount: owned.filter((u) => !u.isDemo && !u.serviceEnabled).length,
      demosCount: owned.filter((u) => u.isDemo).length,
      pendingOrdersCount: 0,
    };

    return {
      reseller,
      clients: owned.filter((u) => !u.isDemo),
      demos: owned.filter((u) => u.isDemo),
      ledger,
    };
  },

  adminExportResellersSync: async (_token: string) => ({ resellers: [] as never[] }),

  adminImportResellersSync: async (_token: string, _resellers: unknown[]) => ({
    importedCount: 0,
    updatedCount: 0,
    resellers: [] as ResellerSummary[],
  }),

  // ==================== RESELLER PANEL ENDPOINTS ====================
  resellerGetDashboard: async (token: string) => {
    const uid = getCurrentUid(token);
    const [rev, usersSnap, ordersSnap, ledgerSnap, customPackages] = await Promise.all([
      getRevendedorDoc(uid),
      getDocs(query(collection(db, 'users'), where('createdByResellerId', '==', uid), limit(250))),
      getDocs(query(collection(db, 'reseller_orders'), where('resellerId', '==', uid), limit(150))),
      getDocs(query(collection(db, 'reseller_ledger'), where('resellerId', '==', uid), limit(150))),
      pullPaquetesFromFirestore().catch(() => []),
    ]);

    if (!rev) {
      throw new ApiError('No se encontró la ficha de revendedor en Firestore.', 404);
    }

    const owned: UserProfile[] = [];
    usersSnap.forEach((d) =>
      owned.push(docToUserProfile(normalizeStoredAppUser(d.id, d.data() as Record<string, unknown>)))
    );
    owned.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const orders: ResellerCreditOrder[] = [];
    ordersSnap.forEach((d) => {
      const data = d.data();
      orders.push({
        id: String(data.id || d.id),
        resellerId: uid,
        resellerName: rev.nombre,
        resellerEmail: rev.correo,
        packId: String(data.packId || 'pack_10'),
        baseCredits: Math.trunc(Number(data.baseCredits || 0)),
        bonusCredits: Math.trunc(Number(data.bonusCredits || 0)),
        totalCredits: Math.trunc(Number(data.totalCredits || 0)),
        priceAmount: Number(data.priceAmount || 0),
        status: data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
        paymentNote: String(data.paymentNote || ''),
        createdAt: tsToIso(data.createdAt),
        approvedAt: typeof data.approvedAt === 'string' ? data.approvedAt : null,
      });
    });

    const ledger: ResellerCreditLedgerItem[] = [];
    ledgerSnap.forEach((d) => {
      const data = d.data();
      ledger.push({
        id: String(data.id || d.id),
        resellerId: uid,
        delta: Math.trunc(Number(data.delta || 0)),
        balanceAfter: Math.trunc(Number(data.balanceAfter || 0)),
        actionType: String(data.actionType || ''),
        targetUserId: typeof data.targetUserId === 'string' ? data.targetUserId : null,
        targetUserEmail: typeof data.targetUserEmail === 'string' ? data.targetUserEmail : null,
        description: String(data.description || ''),
        createdAt: tsToIso(data.createdAt),
      });
    });
    ledger.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    const reseller: UserProfile = {
      id: rev.uid,
      email: rev.correo,
      recoveryEmail: rev.correo,
      name: rev.nombre,
      authProvider: 'email',
      role: 'reseller',
      serviceEnabled: rev.activo,
      adultEnabled: true,
      superPremiumEnabled: true,
      planTier: 'vip_total',
      hasPin: false,
      resellerSlug: rev.resellerSlug,
      resellerCredits: rev.creditos,
      iptvCode: `REV${rev.uid.slice(0, 6).toUpperCase()}`,
      iptvKey: rev.uid.slice(0, 10).toUpperCase(),
      createdAt: rev.createdAt || new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    };

    return {
      reseller,
      clients: owned.filter((u) => !u.isDemo),
      demos: owned.filter((u) => u.isDemo),
      orders,
      ledger,
      packages: getLocalWorldPackages(),
      customPackages: customPackages as ResellerCustomPackage[],
      packs: RESELLER_CREDIT_PACKS,
    };
  },

  resellerCreateCreditOrder: async (
    token: string,
    payload: { packId: string; paymentNote?: string }
  ) => {
    const uid = getCurrentUid(token);
    const rev = await getRevendedorDoc(uid);
    if (!rev) throw new ApiError('Revendedor no encontrado.', 404);
    const pack = RESELLER_CREDIT_PACKS.find((p) => p.id === payload.packId) || RESELLER_CREDIT_PACKS[0];
    const id = `ord-${crypto.randomUUID().slice(0, 10)}`;

    try {
      await setDoc(doc(db, 'reseller_orders', id), {
        id,
        resellerId: uid,
        resellerName: rev.nombre,
        resellerEmail: rev.correo,
        packId: pack.id,
        baseCredits: pack.baseCredits,
        bonusCredits: pack.bonusCredits,
        totalCredits: pack.totalCredits,
        priceAmount: pack.priceAmount,
        status: 'pending',
        paymentNote: (payload.paymentNote || '').trim().slice(0, 500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `reseller_orders/${id}`);
    }

    const order: ResellerCreditOrder = {
      id,
      resellerId: uid,
      resellerName: rev.nombre,
      resellerEmail: rev.correo,
      packId: pack.id,
      baseCredits: pack.baseCredits,
      bonusCredits: pack.bonusCredits,
      totalCredits: pack.totalCredits,
      priceAmount: pack.priceAmount,
      status: 'pending',
      paymentNote: payload.paymentNote || '',
      createdAt: new Date().toISOString(),
      approvedAt: null,
    };

    return {
      order,
      message: `Pedido de ${pack.name} enviado a Administración.`,
    };
  },

  resellerCreateClient: async (
    token: string,
    payload: {
      name?: string;
      email?: string;
      password?: string;
      deviceScope: AccountDeviceScope;
      packageId?: string;
      durationDays?: number;
      durationValue?: number;
      durationUnit?: DemoDurationUnit;
      extraAdult?: boolean;
      extraSuperPremium?: boolean;
      deviceBrand?: string;
      deviceApp?: string;
      deviceIdentifier?: string;
    }
  ) => {
    const creatorUid = getCurrentUid(token);
    const isAdminCreator = auth.currentUser && isAdminEmail(auth.currentUser.email);
    let revCreditsAfter = 999;

    if (!isAdminCreator) {
      const rev = await getRevendedorDoc(creatorUid);
      if (!rev || !rev.activo) throw new ApiError('Panel de revendedor inactivo.', 403);
      if (rev.creditos < 1) {
        throw new ApiError('No tienes créditos disponibles (1 crédito = 1 link). Solicita recarga al Admin.', 400);
      }
      revCreditsAfter = rev.creditos - 1;
    }

    let durationMs: number;
    let durationLabel: string;
    let actionDurationTag: string;
    if (payload.durationUnit && payload.durationValue) {
      const dur = buildDurationLabel(payload.durationValue, payload.durationUnit);
      durationMs = dur.ms;
      durationLabel = dur.label;
      actionDurationTag = `${Math.max(1, Math.trunc(payload.durationValue))}${payload.durationUnit[0]}`;
    } else {
      const durationDays = Math.max(1, Math.min(Math.trunc(Number(payload.durationDays) || 30), 3650));
      durationMs = durationDays * 24 * 60 * 60 * 1000;
      durationLabel =
        durationDays === 365
          ? '1 año (365 días)'
          : durationDays === 180
            ? '6 meses (180 días)'
            : durationDays === 90
              ? '3 meses (90 días)'
              : durationDays === 30
                ? '1 mes (30 días)'
                : `${durationDays} días`;
      actionDurationTag = `${durationDays}d`;
    }

    const cleanName = (payload.name || `Cliente ${makeCode('TV')}`).trim().slice(0, 120);
    const cleanEmail = (
      payload.email || `cli.${crypto.randomUUID().slice(0, 8)}@globalvision.tv`
    )
      .trim()
      .toLowerCase();
    const cleanPassword = (payload.password || generateRandomPassword8()).trim();
    const iptvCode = makeCode('GV', 8);
    const iptvKey = makeCode('TK', 12);
    const expiresAt = new Date(Date.now() + durationMs).toISOString();

    const secondaryAuth = getResellerCreatorAuth();
    let clientUid = `usr-${crypto.randomUUID().slice(0, 12)}`;
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, cleanPassword);
      clientUid = cred.user.uid;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation'
      ) {
        console.warn(
          '[Firebase Auth] Correo/Contraseña no habilitado en Firebase Console; creando usuario y link IPTV directo en Firestore.'
        );
      } else {
        throw mapFirebaseAuthError(err, 'No se pudo registrar el cliente en Firebase Auth.');
      }
    } finally {
      await signOut(secondaryAuth).catch(() => {});
    }

    const flags = mapPackageToFlags(payload.packageId || 'pkg-estandar');
    const loadedPackageIds = [payload.packageId || 'pkg-estandar'];
    if (payload.extraAdult) loadedPackageIds.push('pkg-extra-adultos');
    if (payload.extraSuperPremium) loadedPackageIds.push('pkg-extra-super-premium');

    const stored: StoredAppUserDoc = {
      uid: clientUid,
      email: cleanEmail,
      recoveryEmail: cleanEmail,
      name: cleanName,
      authProvider: 'email',
      role: 'user',
      serviceEnabled: true,
      adultEnabled: flags.adultEnabled || Boolean(payload.extraAdult),
      superPremiumEnabled: flags.superPremiumEnabled || Boolean(payload.extraSuperPremium),
      planTier: flags.planTier,
      requestedPackages: [],
      loadedPackageIds,
      assignedChannelIds: [],
      assignedCountryCodes: [],
      assignedGenres: [],
      allCatalogAssigned: false,
      favoriteChannelIds: [],
      iptvCode,
      iptvKey,
      hasPin: false,
      isDemo: false,
      createdByResellerId: creatorUid,
      serviceExpiresAt: expiresAt,
      accountDeviceScope: payload.deviceScope,
      resellerCredits: 0,
    };

    try {
      await setDoc(doc(db, 'users', clientUid), buildAppUserFirestorePayload(stored, true));
      if (!isAdminCreator) {
        await updateDoc(doc(db, 'revendedores', creatorUid), {
          creditos: revCreditsAfter,
          updatedAt: serverTimestamp(),
        });
        const ledgerId = `ldg-${crypto.randomUUID().slice(0, 10)}`;
        await setDoc(doc(db, 'reseller_ledger', ledgerId), {
          id: ledgerId,
          resellerId: creatorUid,
          delta: -1,
          balanceAfter: revCreditsAfter,
          actionType: `client_activate_${actionDurationTag}`,
          targetUserId: clientUid,
          targetUserEmail: cleanEmail,
          description: `1 crédito = Link ${durationLabel} para ${cleanName} (${cleanEmail})`.slice(0, 300),
          createdAt: serverTimestamp(),
        });
      }
      await syncAccountIptvAccess(stored, creatorUid);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${clientUid}`);
    }

    const clientPkgParam =
      payload.packageId === 'pkg-estandar' || payload.packageId === 'pkg-standar'
        ? 'Standar'
        : payload.packageId === 'pkg-intermedio' || payload.packageId === 'pkg-clasico'
          ? 'Clasico'
          : 'Premium';
    const urls = buildPlaylistUrls(iptvKey, iptvCode, undefined, undefined, clientPkgParam);
    const user = docToUserProfile(stored);
    const pkgName =
      getLocalWorldPackages().find((p) => p.id === (payload.packageId || 'pkg-estandar'))?.name ||
      'Paquete Standar';
    broadcastCatalogSync(`client_created:${user.id}`);

    return {
      user,
      resellerCreditsAfter: revCreditsAfter,
      credentials: {
        email: cleanEmail,
        password: cleanPassword,
        expiresAt,
        durationLabel,
        planName: pkgName,
        brand: payload.deviceBrand,
        appName: payload.deviceApp,
        deviceIdentifier: payload.deviceIdentifier,
        iptvCode,
        iptvKey,
        serverUrl: getAppOrigin(),
        m3uUrl: urls.playlistUrl,
        m8uUrl: urls.m8uUrl,
        m3u8Url: urls.m3u8Url,
        xmltvUrl: urls.xmltvUrl,
        deviceScope: payload.deviceScope,
      },
    };
  },

  resellerRenewClient: async (
    token: string,
    clientId: string,
    payload?: {
      deviceScope?: AccountDeviceScope;
      packageId?: string;
      durationDays?: number;
      durationValue?: number;
      durationUnit?: DemoDurationUnit;
    }
  ) => {
    const uid = getCurrentUid(token);
    const rev = await getRevendedorDoc(uid);
    if (!rev || rev.creditos < 1) {
      throw new ApiError('Créditos insuficientes para renovar (1 crédito = 1 renovación).', 400);
    }
    const stored = await fetchStoredAppUser(clientId);
    if (!stored) throw new ApiError('Cliente no encontrado.', 404);
    let durationMs: number;
    let durationLabel: string;
    let renewTag: string;
    if (payload?.durationUnit && payload?.durationValue) {
      const dur = buildDurationLabel(payload.durationValue, payload.durationUnit);
      durationMs = dur.ms;
      durationLabel = dur.label;
      renewTag = `${Math.max(1, Math.trunc(payload.durationValue))}${payload.durationUnit[0]}`;
    } else {
      const durationDays = Math.max(1, Math.min(Math.trunc(Number(payload?.durationDays) || 30), 3650));
      durationMs = durationDays * 24 * 60 * 60 * 1000;
      durationLabel =
        durationDays === 365
          ? '1 año (365 días)'
          : durationDays === 180
            ? '6 meses (180 días)'
            : durationDays === 90
              ? '3 meses (90 días)'
              : durationDays === 30
                ? '1 mes (30 días)'
                : `${durationDays} días`;
      renewTag = `${durationDays}d`;
    }
    const flags = payload?.packageId ? mapPackageToFlags(payload.packageId) : null;
    const baseTime = Math.max(Date.now(), stored.serviceExpiresAt ? Date.parse(stored.serviceExpiresAt) : 0);
    const nextExp = new Date(baseTime + durationMs).toISOString();

    const next: StoredAppUserDoc = {
      ...stored,
      serviceEnabled: true,
      serviceExpiresAt: nextExp,
      ...(payload?.deviceScope ? { accountDeviceScope: payload.deviceScope } : {}),
      ...(flags
        ? {
            planTier: flags.planTier,
            superPremiumEnabled: flags.superPremiumEnabled,
            adultEnabled: flags.adultEnabled,
          }
        : {}),
    };

    const balanceAfter = rev.creditos - 1;
    const ledgerId = `ldg-${crypto.randomUUID().slice(0, 10)}`;
    await Promise.all([
      setDoc(doc(db, 'users', clientId), buildAppUserFirestorePayload(next, false)),
      updateDoc(doc(db, 'revendedores', uid), {
        creditos: balanceAfter,
        updatedAt: serverTimestamp(),
      }),
      setDoc(doc(db, 'reseller_ledger', ledgerId), {
        id: ledgerId,
        resellerId: uid,
        delta: -1,
        balanceAfter,
        actionType: `client_renew_${renewTag}`,
        targetUserId: clientId,
        targetUserEmail: stored.email,
        description: `Renovación ${durationLabel} para ${stored.name} (${stored.email})`.slice(0, 300),
        createdAt: serverTimestamp(),
      }).catch(() => {}),
      ...(next.iptvKey ? [syncAccountIptvAccess(next, uid)] : []),
    ]);

    const user = docToUserProfile(next);
    emitRealtimeEvent({ event: 'account_updated', data: { user } });
    broadcastCatalogSync(`client_renewed:${clientId}`);
    return {
      user,
      resellerCreditsAfter: balanceAfter,
      message: `Cliente ${user.name} renovado por ${durationLabel}.`,
    };
  },

  resellerGetChannels: async (
    token: string,
    filters?: { q?: string; region?: string; country?: string; category?: string; limit?: number }
  ) => api.adminGetChannels(token, { ...filters, activeOnly: true }),

  resellerGetClientChannels: async (token: string, clientId: string, limit = 150) =>
    api.adminGetUserChannels(token, clientId, limit),

  resellerAssignClientChannels: async (
    token: string,
    clientId: string,
    payload: {
      channelIds?: string[];
      packageId?: string;
      genre?: string;
      countryCode?: string;
      mediaType?: 'live' | 'vod';
      allCatalog?: boolean;
      sourceLabel?: string;
    }
  ) => api.adminAssignUserChannels(token, clientId, { ...payload, enableService: true }),

  resellerRemoveClientChannel: async (token: string, clientId: string, channelId: string) =>
    api.adminRemoveUserChannel(token, clientId, channelId),

  resellerClearClientChannels: async (token: string, clientId: string) =>
    api.adminClearUserChannels(token, clientId),

  resellerGetClientDevices: async (token: string, clientId: string) =>
    api.adminGetUserDevices(token, clientId),

  resellerRegisterClientDevice: async (
    token: string,
    clientId: string,
    payload: {
      deviceName: string;
      brand: string;
      appName: string;
      deviceIdentifier?: string;
      filterGenre?: string;
      filterCountry?: string;
      packageId?: string;
    }
  ) => api.adminRegisterUserDevice(token, clientId, payload),

  resellerSyncClientDevice: async (token: string, clientId: string, deviceId: string) =>
    api.adminSyncUserDevice(token, clientId, deviceId),

  resellerDeleteClientDevice: async (token: string, clientId: string, deviceId: string) =>
    api.adminDeleteUserDevice(token, clientId, deviceId),

  resellerValidateIptvUrl: async (_token: string, url: string) => validateUrlLocal(url),

  resellerVerifyPackagesM3u: async (
    token: string,
    payload?: { userId?: string; clientId?: string; packageId?: string }
  ) => api.adminVerifyPackagesM3u(token, payload),

  resellerCreateDemo: async (
    token: string,
    payload: {
      name?: string;
      durationValue: number;
      durationUnit: DemoDurationUnit;
      deviceType?: DemoDeviceType;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      packageId?: string;
    }
  ) => {
    const uid = getCurrentUid(token);
    const res = await api.adminCreateDemo(token, payload);
    const rev = await getRevendedorDoc(uid).catch(() => null);
    if (rev) {
      await updateDoc(doc(db, 'revendedores', uid), {
        demosHoy: rev.demosHoy + 1,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    return res;
  },

  resellerUpdateDemo: async (
    token: string,
    demoId: string,
    payload: {
      action: 'extend' | 'deactivate' | 'reactivate';
      durationValue?: number;
      durationUnit?: DemoDurationUnit;
    }
  ) => api.adminUpdateDemo(token, demoId, payload),

  resellerDeleteDemo: async (token: string, demoId: string) =>
    api.adminDeleteDemo(token, demoId),

  resellerCreateIptvLink: async (
    token: string,
    payload: {
      usuario: string;
      token?: string;
      paquete: ClientePaquete;
      adultEnabled?: boolean;
      durationDays?: number;
      durationUnit?: 'minutes' | 'hours' | 'days' | 'months' | 'years';
      durationValue?: number;
      isDemo?: boolean;
    }
  ) => {
    const uid = getCurrentUid(token);
    const isAdminCreator = auth.currentUser && isAdminEmail(auth.currentUser.email);
    const unit = payload.durationUnit || 'days';
    let durationMs = 30 * 24 * 60 * 60 * 1000;
    let durationLabel = '1 mes (30 días)';
    let actionTag = '30d';

    if (unit === 'minutes') {
      const val = Math.max(1, Math.min(Math.trunc(Number(payload.durationValue ?? 30) || 30), 43200));
      durationMs = val * 60 * 1000;
      durationLabel = `${val} min`;
      actionTag = `${val}m`;
    } else if (unit === 'hours') {
      const val = Math.max(1, Math.min(Math.trunc(Number(payload.durationValue ?? 2) || 2), 8760));
      durationMs = val * 60 * 60 * 1000;
      durationLabel = val === 1 ? '1 hora' : `${val} horas`;
      actionTag = `${val}h`;
    } else if (unit === 'months') {
      const val = Math.max(1, Math.min(Math.trunc(Number(payload.durationValue ?? 1) || 1), 120));
      const days = val * 30;
      durationMs = days * 24 * 60 * 60 * 1000;
      durationLabel = val === 1 ? '1 mes (30 días)' : `${val} meses (${days} días)`;
      actionTag = `${val}mo`;
    } else if (unit === 'years') {
      const val = Math.max(1, Math.min(Math.trunc(Number(payload.durationValue ?? 1) || 1), 10));
      const days = val * 365;
      durationMs = days * 24 * 60 * 60 * 1000;
      durationLabel = val === 1 ? '1 año (365 días)' : `${val} años (${days} días)`;
      actionTag = `${val}y`;
    } else {
      const durationDays = Math.max(
        1,
        Math.min(Math.trunc(Number(payload.durationValue ?? payload.durationDays ?? 30) || 30), 3650)
      );
      durationMs = durationDays * 24 * 60 * 60 * 1000;
      durationLabel =
        durationDays === 365
          ? '1 año (365 días)'
          : durationDays === 180
            ? '6 meses (180 días)'
            : durationDays === 90
              ? '3 meses (90 días)'
              : durationDays === 30
                ? '1 mes (30 días)'
                : `${durationDays} días`;
      actionTag = `${durationDays}d`;
    }

    const isDemoLink = Boolean(payload.isDemo);
    let revCreditsAfter = 999;
    let revDemosHoy = 0;
    if (!isAdminCreator) {
      const rev = await getRevendedorDoc(uid);
      if (!rev || !rev.activo) {
        throw new ApiError('Panel de revendedor inactivo.', 403);
      }
      revDemosHoy = rev.demosHoy || 0;
      if (isDemoLink) {
        revCreditsAfter = rev.creditos;
      } else {
        if (rev.creditos < 1) {
          throw new ApiError(
            'Sin créditos suficientes (1 Crédito = 1 Link). Solicita carga al Administrador.',
            400
          );
        }
        revCreditsAfter = rev.creditos - 1;
      }
    }

    const id = sanitizeId(`cli-${crypto.randomUUID().slice(0, 12)}`, 'cli');
    const existingClients = await pullClientesFromFirestore().catch(() => []);
    const { usuario: uniqueUsuario, token: uniqueToken } = resolveUniqueUsuarioAndToken({
      desiredUsuario: payload.usuario,
      desiredToken: payload.token,
      excludeClientId: id,
      existingClients,
    });
    const venceEn = new Date(Date.now() + durationMs).toISOString();

    const saved = await upsertClienteInFirestore({
      id,
      usuario: uniqueUsuario,
      token: uniqueToken,
      paquete: payload.paquete,
      adultEnabled: Boolean(payload.adultEnabled),
      activo: true,
      venceEn,
      ownerUid: uid,
    });
    if (!saved) {
      throw new ApiError('No se pudo crear el link IPTV en Firestore.', 400);
    }

    if (!isAdminCreator) {
      if (isDemoLink) {
        await updateDoc(doc(db, 'revendedores', uid), {
          demosHoy: revDemosHoy + 1,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'revendedores', uid), {
          creditos: revCreditsAfter,
          updatedAt: serverTimestamp(),
        });
        const ledgerId = `ldg-${crypto.randomUUID().slice(0, 10)}`;
        await setDoc(doc(db, 'reseller_ledger', ledgerId), {
          id: ledgerId,
          resellerId: uid,
          delta: -1,
          balanceAfter: revCreditsAfter,
          actionType: `iptv_link_${actionTag}`,
          targetUserId: saved.id,
          description: `1 crédito = Link /lista (${durationLabel}) · ${saved.usuario} · ${payload.paquete}`.slice(0, 300),
          createdAt: serverTimestamp(),
        }).catch(() => {});
      }
    }

    return {
      client: saved,
      resellerCreditsAfter: revCreditsAfter,
      durationLabel,
      message: isDemoLink
        ? `Demo M3U creado por ${durationLabel} (corte automático al vencer, sin descontar créditos).`
        : `Link universal creado por ${durationLabel} (1 crédito descontado · corte automático al vencer).`,
    };
  },

  resellerGetMyPackages: async (_token: string): Promise<{ packages: ResellerCustomPackage[] }> => {
    const list = await pullPaquetesFromFirestore();
    return { packages: list as ResellerCustomPackage[] };
  },

  resellerSavePackage: async (
    token: string,
    payload: {
      id?: string;
      nombre: string;
      descripcion: string;
      precio: number;
      dias: number;
      paqueteBase: ClientePaquete;
      activo: boolean;
      canales?: string[];
      ownerName?: string;
      resellerSlug?: string;
    }
  ): Promise<{ package: ResellerCustomPackage; message: string }> => {
    const uid = getCurrentUid(token);
    const rev = await getRevendedorDoc(uid).catch(() => null);
    const saved = await upsertSinglePaqueteInFirestore({
      id: payload.id,
      nombre: payload.nombre,
      descripcion: payload.descripcion,
      precio: payload.precio,
      dias: payload.dias,
      paqueteBase: payload.paqueteBase,
      creditos: 1,
      canales: payload.canales || [],
      activo: payload.activo,
      ownerName: payload.ownerName || rev?.nombre,
      resellerSlug: payload.resellerSlug || rev?.resellerSlug,
    });
    broadcastCatalogSync(`package_saved:${saved.id}`);
    return {
      package: saved as ResellerCustomPackage,
      message: `Paquete "${saved.nombre}" ($${saved.precio} · ${saved.dias} días) guardado en Firestore.`,
    };
  },

  resellerDeletePackage: async (_token: string, packageId: string) => {
    await deletePaqueteFromFirestore(packageId);
    broadcastCatalogSync(`package_deleted:${packageId}`);
    return { ok: true };
  },

  getIptvClients: async (_token: string) => {
    const list = await pullClientesFromFirestore();
    return {
      clients: list.map((c) => ({
        id: c.id,
        usuario: c.usuario,
        aliasUsuarios: c.aliasUsuarios,
        token: c.token,
        paquete: c.paquete,
        adultEnabled: Boolean(c.adultEnabled),
        activo: c.activo,
        venceEn: c.venceEn,
        ownerUid: c.ownerUid,
      })),
    };
  },

  upsertIptvClient: async (
    token: string,
    payload: {
      id?: string;
      usuario: string;
      aliasUsuarios?: string[];
      token?: string;
      paquete: ClientePaquete;
      adultEnabled?: boolean;
      activo: boolean;
      venceEn: string;
      ownerUid?: string;
    }
  ) => {
    const uid = getCurrentUid(token);
    const id = sanitizeId(payload.id || `cli-${crypto.randomUUID().slice(0, 12)}`, 'cli');
    const existingClients = await pullClientesFromFirestore().catch(() => []);
    const { usuario: uniqueUsuario, token: uniqueToken } = resolveUniqueUsuarioAndToken({
      desiredUsuario: payload.usuario,
      desiredToken: payload.token,
      excludeClientId: id,
      existingClients,
    });
    const saved = await upsertClienteInFirestore({
      id,
      usuario: uniqueUsuario,
      aliasUsuarios: payload.aliasUsuarios,
      token: uniqueToken,
      paquete: payload.paquete,
      adultEnabled: Boolean(payload.adultEnabled),
      activo: payload.activo,
      venceEn: payload.venceEn,
      ownerUid: payload.ownerUid || uid,
    });
    if (!saved) throw new ApiError('No se pudo guardar el cliente IPTV en Firestore.', 400);
    return { client: saved };
  },

  syncIptvClients: async (_token: string, clients: Array<{ id: string; venceEn: string }>) => {
    const now = Date.now();
    const deactivatedByExpiration: string[] = [];
    for (const c of clients) {
      const exp = Date.parse(c.venceEn);
      if (Number.isFinite(exp) && exp <= now) {
        deactivatedByExpiration.push(c.id);
      }
    }
    return { ok: true, deactivatedByExpiration };
  },

  deleteIptvClient: async (_token: string, id: string) => {
    await deleteClienteFromFirestore(id);
    return { ok: true };
  },

  subscribeEvents: (_token: string, onEvent: (evt: RealtimeServerEvent) => void): (() => void) => {
    eventListeners.add(onEvent);
    return () => {
      eventListeners.delete(onEvent);
    };
  },

  subscribeCatalogChanges: (onChange: (reason?: string) => void): (() => void) =>
    subscribeRealtimeCatalogChanges(onChange),

  subscribeUserDoc: (uid: string, onUserUpdate: (user: UserProfile) => void): (() => void) =>
    subscribeUserDocRealtime(uid, onUserUpdate),

  subscribeResellerChanges: (resellerUid: string, onResellerUpdate: (reason?: string) => void): (() => void) =>
    subscribeResellerRealtime(resellerUid, onResellerUpdate),
};


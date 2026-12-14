import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import {
  Activity,
  ArrowRightLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Clapperboard,
  Clock,
  Cloud,
  Coins,
  Copy,
  Crown,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  FileCode2,
  Film,
  FolderOpen,
  Globe,
  KeyRound,
  LifeBuoy,
  Link2,
  LogOut,
  Mail,
  Music,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Send,
  Server,
  Shield,
  Smartphone,
  Store,
  Trash2,
  Trophy,
  Tv,
  Upload,
  UserPlus,
  Users,
  Video,
  Wrench,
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
  buildMusicCountryFolderSummaries,
  formatVodDuration,
  getAdminVodSubtype,
  getChannelFolderLabel,
  matchesFolderFilter,
  type AdminVodSubtype,
  type ChannelFolderKey,
  type CountryFolderSummary,
} from '../lib/channelFolders.ts';
import {
  auth,
  FIRESTORE_PRICING_URL,
  FIRESTORE_UPGRADE_URL,
  googleProvider,
  isFirestoreQuotaError,
  isFirestoreQuotaExceeded,
  subscribeFirestoreQuotaState,
} from '../lib/firebase.ts';
import {
  buildLocalM3uText,
  getCatalogSummaryCounts,
  getChannelsForListaPaquete,
  getChannelsForPackageId,
  getLocalCatalogChannels,
  resolveUserUnlockedChannels,
} from '../lib/localCatalog.ts';
import {
  buildLocalPlanValidationResult,
  downloadHtmlChannelReport,
  downloadVideoStream,
} from '../lib/playlistValidator.ts';
import {
  deleteClienteFromFirestore,
  deleteResellerFromCloud,
  deleteRevendedorInFirestore,
  ensureClientM3uTokenDoc,
  generateResellerCorreo,
  isFirebaseAdminSignedIn,
  pullRevendedoresFromFirestore,
  syncPaquetesToFirestore,
  updateRevendedorInFirestore,
  upsertClienteInFirestore,
  type ClienteIptvRecord,
  type ClientePaquete,
} from '../lib/resellerCloudSync.ts';
import { AdminM3uValidatorPanel } from './AdminM3uValidatorPanel.tsx';
import { IptvAppCredentialsBox } from './IptvAppCredentialsBox.tsx';
import { PackageUrlsMatrix } from './PackageUrlsMatrix.tsx';
import {
  appRequiresSeparateCredentials,
  CHANNEL_GENRES,
  COUNTRIES,
  IPTV_DEVICE_BRANDS,
  IPTV_SUPPORTED_APPS,
  PLAN_DEFINITIONS,
  REGION_ORDER,
  RESELLER_CREDIT_PACKS,
  type ChannelCategory,
  type ChannelItem,
  type ChannelSupportTicket,
  type CountryCode,
  type CreatedDemoCredentials,
  type DemoDeviceType,
  type DemoDurationUnit,
  type EmailLogItem,
  type IptvDeviceItem,
  type PackageM3uVerificationReport,
  type PlanTier,
  type PluginItem,
  type ResellerCreditOrder,
  type ResellerSummary,
  type UserProfile,
  type WorldPackageItem,
} from '../types.ts';

interface AdminPanelProps {
  token: string;
  currentUser: UserProfile;
  onChannelsChanged: () => Promise<void>;
  onPluginsChanged: () => Promise<void>;
  onLogout: () => void;
}

type AdminTab =
  | 'users'
  | 'user_channels'
  | 'validator'
  | 'apps_folder'
  | 'smart_tv'
  | 'resellers'
  | 'iptv_lista'
  | 'transfer'
  | 'support'
  | 'packages'
  | 'demos'
  | 'channels'
  | 'vod_folder'
  | 'plugins'
  | 'mailer';

function planTierToPkgId(planTier: PlanTier): string {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'pkg-premium';
  if (planTier === 'estandar') return 'pkg-intermedio';
  return 'pkg-estandar';
}

function planTierToClientePaquete(planTier: PlanTier): ClientePaquete {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'Premium';
  if (planTier === 'estandar') return 'Clasico';
  return 'Standar';
}

function planTierToListaSlug(planTier: PlanTier): 'standar' | 'clasico' | 'premium' {
  if (planTier === 'vip_total' || planTier === 'full_futbol') return 'premium';
  if (planTier === 'estandar') return 'clasico';
  return 'standar';
}

interface ChannelHealthResult {
  checking?: boolean;
  ok?: boolean;
  statusCode?: number;
  isHls?: boolean;
  latencyMs?: number;
  error?: string;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  token,
  currentUser,
  onChannelsChanged,
  onPluginsChanged,
  onLogout,
}) => {
  const [tab, setTab] = useState<AdminTab>('users');
  const [validatorTargetUrl, setValidatorTargetUrl] = useState<string>('');
  const [changingPlanUserId, setChangingPlanUserId] = useState<string | null>(null);
  const [downloadingChannelVideoId, setDownloadingChannelVideoId] = useState<string | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLogItem[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [adminTotalCount, setAdminTotalCount] = useState(0);
  const [adminTotalCatalogCount, setAdminTotalCatalogCount] = useState(0);
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [worldPackages, setWorldPackages] = useState<WorldPackageItem[]>([]);
  const [supportTickets, setSupportTickets] = useState<ChannelSupportTicket[]>([]);
  const [selectedClientByPkg, setSelectedClientByPkg] = useState<Record<string, string>>({});
  const [busyPackageId, setBusyPackageId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Tab: Carga de Canales por Usuario Registrado
  const [selectedAssignUserId, setSelectedAssignUserId] = useState<string>('');
  const [userAssignedChannels, setUserAssignedChannels] = useState<ChannelItem[]>([]);
  const [userAssignedTotalCount, setUserAssignedTotalCount] = useState(0);
  const [userDevices, setUserDevices] = useState<IptvDeviceItem[]>([]);
  const [syncingUserDeviceId, setSyncingUserDeviceId] = useState<string | null>(null);
  const [loadingUserChannels, setLoadingUserChannels] = useState(false);
  const [assignPackageId, setAssignPackageId] = useState<string>('');
  const [assignGenre, setAssignGenre] = useState<string>('');
  const [assignRegion, setAssignRegion] = useState<string>('');
  const [assignCountry, setAssignCountry] = useState<string>('');
  const [assignAllCatalog, setAssignAllCatalog] = useState(false);
  const [selectedChannelIds, setSelectedChannelIds] = useState<Record<string, boolean>>({});
  const [assignChannelSearch, setAssignChannelSearch] = useState('');
  const [enableServiceOnAssign, setEnableServiceOnAssign] = useState(true);
  const [assigningUserChannels, setAssigningUserChannels] = useState(false);
  const [assignTargetApp, setAssignTargetApp] = useState('SS IPTV');
  const [listaAppName, setListaAppName] = useState('SS IPTV');
  const [channelDisplayLimit, setChannelDisplayLimit] = useState(100);
  const [blockingAllUsers, setBlockingAllUsers] = useState(false);
  const [purgingDemos, setPurgingDemos] = useState(false);
  const [purgingAllClientsAndDemos, setPurgingAllClientsAndDemos] = useState(false);
  const [confirmBulkAction, setConfirmBulkAction] = useState<
    null | 'block_m3u' | 'purge_demos' | 'purge_all'
  >(null);
  const [publicOrigin, setPublicOrigin] = useState<string>(() => getPublicServerOrigin());
  const [serverOriginDraft, setServerOriginDraft] = useState<string>(() =>
    isPreviewHost(getPublicServerOrigin()) ? '' : getPublicServerOrigin()
  );
  const [approvingPkgKey, setApprovingPkgKey] = useState<string | null>(null);

  // Tab: Carpeta de Aplicaciones Compatibles con el Servidor
  const [appsFolderGroup, setAppsFolderGroup] = useState<
    'all' | 'm3u_no_pass' | 'xtream_api' | 'pc_web_player'
  >('all');
  const [appsFolderDeviceFilter, setAppsFolderDeviceFilter] = useState<string>('');
  const [appsFolderSearch, setAppsFolderSearch] = useState<string>('');
  const [appsFolderSelectedClientKey, setAppsFolderSelectedClientKey] = useState<string>('');
  const [highlightedFolderAppId, setHighlightedFolderAppId] = useState<string | null>(null);

  // Buscador de clientes /lista + Lupita Global del Panel
  const [iptvClientSearch, setIptvClientSearch] = useState<string>('');
  const [globalAdminSearch, setGlobalAdminSearch] = useState<string>('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState<boolean>(false);
  const [mobileSearchExpanded, setMobileSearchExpanded] = useState<boolean>(false);
  const globalSearchBoxRef = useRef<HTMLDivElement | null>(null);
  const globalSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Tab: Apps Smart TV / Android & Validador URL
  const [tvDevName, setTvDevName] = useState('');
  const [tvBrandId, setTvBrandId] = useState<string>('samsung');
  const [tvAppName, setTvAppName] = useState<string>('SS IPTV');
  const [tvDevIdentifier, setTvDevIdentifier] = useState('');
  const [tvDevPackageId, setTvDevPackageId] = useState<string>('pkg-premium');
  const [tvDevCountry, setTvDevCountry] = useState<string>('');
  const [tvDevGenre, setTvDevGenre] = useState<string>('');
  const [registeringTvDevice, setRegisteringTvDevice] = useState(false);
  const [deletingTvDeviceId, setDeletingTvDeviceId] = useState<string | null>(null);
  const [tvFilterCountry, setTvFilterCountry] = useState<string>('');
  const [tvFilterGenre, setTvFilterGenre] = useState<string>('');
  const [tvFilterFormat, setTvFilterFormat] = useState<'direct' | 'proxy' | 'server'>('server');
  const [urlToValidate, setUrlToValidate] = useState<string>('');
  const [validatingUrl, setValidatingUrl] = useState(false);
  const [urlValidationResult, setUrlValidationResult] = useState<{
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
  } | null>(null);
  const [copiedTvKey, setCopiedTvKey] = useState<string | null>(null);
  const [pkgVerificationReport, setPkgVerificationReport] =
    useState<PackageM3uVerificationReport | null>(null);
  const [verifyingPackagesM3u, setVerifyingPackagesM3u] = useState(false);
  const [syncingPaquetesCloud, setSyncingPaquetesCloud] = useState(false);
  const [listaVerifyByClientId, setListaVerifyByClientId] = useState<
    Record<
      string,
      {
        checking?: boolean;
        ok?: boolean;
        channelCount?: number;
        paquete?: string;
        serverConnected?: boolean;
        latencyMs?: number;
        error?: string;
      }
    >
  >({});

  // Tab: Demos Premium con expiración automática por marca y app
  const [demos, setDemos] = useState<UserProfile[]>([]);
  const [demoName, setDemoName] = useState('');
  const [demoDeviceType, setDemoDeviceType] = useState<DemoDeviceType>('smart_tv');
  const [demoBrand, setDemoBrand] = useState<string>('Samsung Smart TV (Tizen)');
  const [demoApp, setDemoApp] = useState<string>('SS IPTV');
  const [demoPackageId, setDemoPackageId] = useState<string>('pkg-premium');
  const [demoIdentifier, setDemoIdentifier] = useState<string>('');
  const [demoDurationValue, setDemoDurationValue] = useState(24);
  const [demoDurationUnit, setDemoDurationUnit] = useState<DemoDurationUnit>('hours');
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [createdDemoCreds, setCreatedDemoCreds] = useState<CreatedDemoCredentials | null>(null);
  const [demoBusyId, setDemoBusyId] = useState<string | null>(null);
  const [expandedDemoRowId, setExpandedDemoRowId] = useState<string | null>(null);

  // Tab: Transferencia entre usuarios
  const [fromUserId, setFromUserId] = useState('');
  const [toUserId, setToUserId] = useState('');
  const [transferMode, setTransferMode] = useState<'merge' | 'replace'>('merge');
  const [transferIncludePlan, setTransferIncludePlan] = useState(true);
  const [transferring, setTransferring] = useState(false);

  // Tab: Soporte de Canales & Diagnóstico M3U8
  const [healthResults, setHealthResults] = useState<Record<string, ChannelHealthResult>>({});
  const [supportSearch, setSupportSearch] = useState('');
  const [repairUrlByTicket, setRepairUrlByTicket] = useState<Record<string, string>>({});
  const [adminNoteByTicket, setAdminNoteByTicket] = useState<Record<string, string>>({});
  const [resolvingTicketId, setResolvingTicketId] = useState<string | null>(null);
  const [batchChecking, setBatchChecking] = useState(false);

  // User filters & generated recovery link preview
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'pending' | 'active'>('all');
  const [showCreateUserForm, setShowCreateUserForm] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserPackageId, setNewUserPackageId] = useState('pkg-premium');
  const [newUserDeviceScope, setNewUserDeviceScope] = useState<'tv' | 'mobile_pc'>('tv');
  const [newUserExtraAdult, setNewUserExtraAdult] = useState(false);
  const [newUserExtraSuper, setNewUserExtraSuper] = useState(true);
  const [newUserDurationValue, setNewUserDurationValue] = useState<number>(30);
  const [newUserDurationUnit, setNewUserDurationUnit] = useState<DemoDurationUnit>('days');
  const [creatingAdminUser, setCreatingAdminUser] = useState(false);
  const [createdAdminUserCreds, setCreatedAdminUserCreds] = useState<{
    user: UserProfile;
    email: string;
    password: string;
    planName: string;
    durationLabel?: string;
    iptvCode?: string;
    iptvKey?: string;
    expiresAt: string;
  } | null>(null);
  const [recoveryPreview, setRecoveryPreview] = useState<{
    recipient: string;
    resetUrl: string;
    info: string;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Channel filters & creation
  const [channelSearch, setChannelSearch] = useState('');
  const [channelRegionFilter, setChannelRegionFilter] = useState<string>('');
  const [channelCategoryFilter, setChannelCategoryFilter] = useState<'all' | ChannelCategory>('all');
  const [channelFolderFilter, setChannelFolderFilter] = useState<ChannelFolderKey>('all');
  const [channelCountryFilter, setChannelCountryFilter] = useState<string>('');
  const [adminFolderCounts, setAdminFolderCounts] = useState<Record<ChannelFolderKey, number> | null>(null);
  const [adminCountryFolders, setAdminCountryFolders] = useState<CountryFolderSummary[]>([]);
  const [showAddChannel, setShowAddChannel] = useState(false);
  const [editingStreamId, setEditingStreamId] = useState<string | null>(null);
  const [editingStreamUrl, setEditingStreamUrl] = useState('');

  const [newChName, setNewChName] = useState('');
  const [newChCode, setNewChCode] = useState('');
  const [newChCountry, setNewChCountry] = useState<CountryCode | 'INT' | 'MX'>('PE');
  const [newChCategory, setNewChCategory] = useState<ChannelCategory>('open');
  const [newChQuality, setNewChQuality] = useState<'10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD'>('4K');
  const [newChProgram, setNewChProgram] = useState('');
  const [newChStream, setNewChStream] = useState('');

  // Tab: Carpeta Admin VOD (Películas, Series, Cuentos Infantiles, Novelas)
  const [vodSubtypeFilter, setVodSubtypeFilter] = useState<'all' | AdminVodSubtype>('all');
  const [vodGenreFilter, setVodGenreFilter] = useState<string>('');
  const [vodSearch, setVodSearch] = useState<string>('');
  const [vodDisplayLimit, setVodDisplayLimit] = useState<number>(200);
  const [adminVodSummary, setAdminVodSummary] = useState<{
    allVod: number;
    movie: number;
    cuento: number;
    series: number;
    novela: number;
    genres: Array<{ genre: string; count: number }>;
  } | null>(null);
  const [showAddVod, setShowAddVod] = useState(false);
  const [newVodName, setNewVodName] = useState('');
  const [newVodSubtype, setNewVodSubtype] = useState<'movie' | 'cuento'>('movie');
  const [newVodGenre, setNewVodGenre] = useState('Estrenos Acción');
  const [newVodMins, setNewVodMins] = useState('98');
  const [newVodCountry, setNewVodCountry] = useState<CountryCode>('MX');
  const [newVodLanguage, setNewVodLanguage] = useState('Español Latino');
  const [newVodQuality, setNewVodQuality] = useState<'4K' | 'FHD' | 'HD'>('FHD');
  const [newVodStream, setNewVodStream] = useState('');
  const [previewVodModal, setPreviewVodModal] = useState<{
    title: string;
    subtitle: string;
    duration: string;
    streamUrl: string;
  } | null>(null);
  const [episodesModalChannel, setEpisodesModalChannel] = useState<ChannelItem | null>(null);

  // M3U Plugin Importer
  const [m3uUrl, setM3uUrl] = useState('');
  const [m3uText, setM3uText] = useState('');
  const [m3uCountry, setM3uCountry] = useState<CountryCode | 'INT' | 'MX'>('PE');
  const [m3uCategory, setM3uCategory] = useState<ChannelCategory>('open');
  const [importingM3u, setImportingM3u] = useState(false);

  // Tab: Paneles de Revendedores & Créditos
  const [resellers, setResellers] = useState<ResellerSummary[]>([]);
  const [resellerOrders, setResellerOrders] = useState<ResellerCreditOrder[]>([]);
  const [resellerName, setResellerName] = useState('');
  const [resellerEmail, setResellerEmail] = useState('');
  const [resellerPassword, setResellerPassword] = useState('');
  const [resellerInitialPack, setResellerInitialPack] = useState<string>('');
  const [resellerInitialCustomCredits, setResellerInitialCustomCredits] = useState<string>('');
  const [resellerConvertExisting, setResellerConvertExisting] = useState(false);
  const [showQuickCreateResellerInUsers, setShowQuickCreateResellerInUsers] = useState(false);
  const [creatingReseller, setCreatingReseller] = useState(false);
  const [createdResellerInfo, setCreatedResellerInfo] = useState<{
    reseller: ResellerSummary;
    password: string;
    cloudSynced?: boolean;
  } | null>(null);
  const [copiedResellerKey, setCopiedResellerKey] = useState<string | null>(null);
  const [resellerBusyId, setResellerBusyId] = useState<string | null>(null);
  const [customCreditsByReseller, setCustomCreditsByReseller] = useState<Record<string, string>>({});
  const [newPasswordByReseller, setNewPasswordByReseller] = useState<Record<string, string>>({});
  const [showCreateResellerPwd, setShowCreateResellerPwd] = useState(false);
  const [showCreatedResellerPwd, setShowCreatedResellerPwd] = useState(true);
  const [showEditResellerPwdById, setShowEditResellerPwdById] = useState<Record<string, boolean>>({});
  const [resolvingOrderId, setResolvingOrderId] = useState<string | null>(null);
  const [expandedResellerId, setExpandedResellerId] = useState<string | null>(null);
  const [firebaseCloudConnected, setFirebaseCloudConnected] = useState<boolean>(() =>
    isFirebaseAdminSignedIn()
  );
  const [cloudSyncing, setCloudSyncing] = useState(false);

  // IPTV /lista Clientes (Firestore 'clientes' + backend /lista)
  const [iptvClients, setIptvClients] = useState<ClienteIptvRecord[]>([]);
  const [iptvClientUsuario, setIptvClientUsuario] = useState('');
  const [iptvClientPaquete, setIptvClientPaquete] = useState<ClientePaquete>('Standar');
  const [iptvClientMode, setIptvClientMode] = useState<'monthly' | 'demo'>('monthly');
  const [iptvClientDurationUnit, setIptvClientDurationUnit] = useState<DemoDurationUnit>('days');
  const [iptvClientDias, setIptvClientDias] = useState('30');
  const [iptvClientAdultExtra, setIptvClientAdultExtra] = useState(false);
  const [creatingIptvClient, setCreatingIptvClient] = useState(false);
  const [iptvClientBusyId, setIptvClientBusyId] = useState<string | null>(null);
  const [editingIptvClientId, setEditingIptvClientId] = useState<string | null>(null);
  const [editIptvUsuario, setEditIptvUsuario] = useState('');
  const [editIptvPaquete, setEditIptvPaquete] = useState<ClientePaquete>('Standar');
  const [editIptvFecha, setEditIptvFecha] = useState('');
  const [editIptvAdultExtra, setEditIptvAdultExtra] = useState(false);
  const [previewIptvM3u, setPreviewIptvM3u] = useState<{
    id: string;
    url: string;
    contentType: string;
    text: string;
  } | null>(null);
  const [loadingPreviewIptvId, setLoadingPreviewIptvId] = useState<string | null>(null);
  const [resellerDetailsById, setResellerDetailsById] = useState<
    Record<
      string,
      {
        loading: boolean;
        clients: UserProfile[];
        demos: UserProfile[];
        ledger: Array<{
          id: string;
          delta: number;
          balanceAfter: number;
          description: string;
          createdAt: string;
        }>;
      }
    >
  >({});

  const loadAdminChannels = useCallback(async () => {
    try {
      const filters: Parameters<typeof api.adminGetChannels>[1] =
        tab === 'vod_folder'
          ? {
              q: vodSearch.trim() || undefined,
              vodSubtype: vodSubtypeFilter,
              genre: vodGenreFilter || undefined,
              limit: Math.min(vodDisplayLimit, 3000),
            }
          : tab === 'channels'
            ? {
                q: channelSearch.trim() || undefined,
                region: channelRegionFilter || undefined,
                country: channelCountryFilter || undefined,
                category: channelCategoryFilter !== 'all' ? channelCategoryFilter : undefined,
                folder: channelFolderFilter !== 'all' ? channelFolderFilter : undefined,
                limit: Math.min(channelDisplayLimit, 2500),
              }
            : tab === 'support'
              ? {
                  q: supportSearch.trim() || undefined,
                  limit: 60,
                }
              : {
                  q: assignChannelSearch.trim() || undefined,
                  region: assignRegion || undefined,
                  country: assignCountry || undefined,
                  activeOnly: true,
                  limit: 80,
                };
      const chRes = await api.adminGetChannels(token, filters);
      setChannels(chRes.channels);
      setAdminTotalCount(chRes.totalCount);
      setAdminTotalCatalogCount(chRes.totalCatalogCount);
      if (chRes.folderCounts) setAdminFolderCounts(chRes.folderCounts);
      if (chRes.countryFolders) setAdminCountryFolders(chRes.countryFolders);
      if (chRes.vodSummary) setAdminVodSummary(chRes.vodSummary);
    } catch {
      // handled on main load
    }
  }, [
    token,
    tab,
    vodSearch,
    vodSubtypeFilter,
    vodGenreFilter,
    vodDisplayLimit,
    channelSearch,
    channelRegionFilter,
    channelCountryFilter,
    channelCategoryFilter,
    channelFolderFilter,
    channelDisplayLimit,
    supportSearch,
    assignChannelSearch,
    assignRegion,
    assignCountry,
  ]);

  const [quotaBanner, setQuotaBanner] = useState(() => isFirestoreQuotaExceeded());
  const syncedAuthUidRef = useRef<string | null>(null);

  useEffect(() => subscribeFirestoreQuotaState(setQuotaBanner), []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await api.syncFirestoreCanalesOnOpen().catch(() => null);
      const [usersRes, chRes, plRes, pkgRes, tktSettled] = await Promise.all([
        api.adminGetUsers(token),
        api.adminGetChannels(token, { activeOnly: true, limit: 100 }),
        api.adminGetPlugins(token),
        api.adminGetPackages(token),
        Promise.allSettled([api.adminGetSupportTickets(token)]),
      ]);
      const resellersRes = await api.adminGetResellers(token, usersRes.users);
      setUsers(usersRes.users);
      setEmailLogs(usersRes.emailLogs);
      setSmtpConfigured(usersRes.smtpConfigured);
      setChannels(chRes.channels);
      setAdminTotalCount(chRes.totalCount);
      setAdminTotalCatalogCount(chRes.totalCatalogCount);
      if (chRes.folderCounts) setAdminFolderCounts(chRes.folderCounts);
      if (chRes.countryFolders) setAdminCountryFolders(chRes.countryFolders);
      if (chRes.vodSummary) setAdminVodSummary(chRes.vodSummary);
      setPlugins(plRes.plugins);
      setWorldPackages(pkgRes.packages);
      if (tktSettled[0]?.status === 'fulfilled') {
        setSupportTickets(tktSettled[0].value.tickets);
      } else {
        setSupportTickets([]);
      }
      setDemos(usersRes.users.filter((u) => u.isDemo));
      setResellers(resellersRes.resellers);
      setResellerOrders(resellersRes.orders);

      const nonAdmins = usersRes.users.filter((u) => u.role !== 'admin');
      setSelectedAssignUserId((prev) => prev || nonAdmins[0]?.id || usersRes.users[0]?.id || '');
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        setQuotaBanner(true);
        setError(
          'Se alcanzó el límite diario gratuito de lecturas de Firestore (50,000 unidades/día). Los datos locales siguen visibles; la cuota se restablece a medianoche hora del Pacífico.'
        );
      } else {
        setError(err instanceof ApiError ? err.message : 'Error al cargar datos de administración.');
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const unsub = api.subscribeCatalogChanges(() => {
      void loadAdminChannels();
    });
    return unsub;
  }, [loadAdminChannels]);

  const syncResellersWithCloud = useCallback(
    async (
      silent = true,
      _direction: 'bidirectional' | 'push_only' = 'bidirectional'
    ): Promise<boolean> => {
      if (!isFirebaseAdminSignedIn()) return false;
      setCloudSyncing(true);
      try {
        const fresh = await api.adminGetResellers(token, users.length > 0 ? users : undefined);
        setResellers(fresh.resellers);
        setResellerOrders(fresh.orders);
        if (!silent) {
          setNotice(
            `Nube Firebase sincronizada (${fresh.resellers.length} paneles de revendedor en Firestore).`
          );
        }
        return true;
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudo sincronizar con Firebase Firestore.'
          );
        }
        return false;
      } finally {
        setCloudSyncing(false);
      }
    },
    [token, users]
  );

  const syncIptvClientsWithCloud = useCallback(async () => {
    try {
      const serverRes = await api.getIptvClients(token);
      const serverList = serverRes.clients;
      if (isFirebaseAdminSignedIn() && !isFirestoreQuotaExceeded()) {
        const syncRes = await api.syncIptvClients(token, serverList).catch(() => null);
        if (syncRes?.deactivatedByExpiration?.length) {
          const byId = new Map(serverList.map((c) => [c.id, c]));
          for (const expId of syncRes.deactivatedByExpiration) {
            const found = byId.get(expId);
            if (found && found.activo) {
              await upsertClienteInFirestore({ ...found, activo: false }).catch(() => {});
            }
          }
        }
      }
      setIptvClients(
        serverList.map((c) => ({
          id: c.id,
          ownerUid: c.ownerUid,
          usuario: c.usuario,
          token: c.token,
          paquete: c.paquete,
          activo: c.activo,
          venceEn: c.venceEn,
          adultEnabled: Boolean(c.adultEnabled),
          aliasUsuarios: c.aliasUsuarios,
        }))
      );
    } catch {
      // ignore initial load error
    }
  }, [token]);

  useEffect(() => {
    const initialConnected = isFirebaseAdminSignedIn();
    setFirebaseCloudConnected(initialConnected);
    const initialUid = auth.currentUser?.uid || null;
    if (initialUid && syncedAuthUidRef.current !== initialUid) {
      syncedAuthUidRef.current = initialUid;
      void syncIptvClientsWithCloud();
    }
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      const connected = isFirebaseAdminSignedIn();
      setFirebaseCloudConnected(connected);
      const nextUid = fbUser?.uid || null;
      if (connected && nextUid && syncedAuthUidRef.current !== nextUid) {
        syncedAuthUidRef.current = nextUid;
        void syncIptvClientsWithCloud();
      }
    });
    return unsub;
  }, [syncIptvClientsWithCloud]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadAdminChannels();
    }, 150);
    return () => window.clearTimeout(t);
  }, [loadAdminChannels]);

  const loadSelectedUserChannels = useCallback(
    async (userId: string) => {
      if (!userId) {
        setUserAssignedChannels([]);
        setUserAssignedTotalCount(0);
        setUserDevices([]);
        return;
      }
      setLoadingUserChannels(true);
      try {
        const [chRes, devRes] = await Promise.all([
          api.adminGetUserChannels(token, userId, 150),
          api.adminGetUserDevices(token, userId),
        ]);
        setUserAssignedChannels(
          [...chRes.channels].sort((a, b) => a.channelNumber - b.channelNumber)
        );
        setUserAssignedTotalCount(chRes.totalCount ?? chRes.channels.length);
        setUserDevices(devRes.devices);
      } catch {
        setUserAssignedChannels([]);
        setUserAssignedTotalCount(0);
        setUserDevices([]);
      } finally {
        setLoadingUserChannels(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (selectedAssignUserId) {
      void loadSelectedUserChannels(selectedAssignUserId);
      const targetUser = users.find((item) => item.id === selectedAssignUserId);
      if (targetUser) {
        setAssignPackageId(planTierToPkgId(targetUser.planTier));
      }
    }
  }, [selectedAssignUserId, loadSelectedUserChannels, users]);

  useEffect(() => {
    const unsub = api.subscribeEvents(token, (evt) => {
      if (evt.event === 'user_registered' && evt.data.user) {
        const regUser = evt.data.user;
        setUsers((prev) => {
          const exists = prev.some((u) => u.id === regUser.id);
          return exists ? prev.map((u) => (u.id === regUser.id ? regUser : u)) : [regUser, ...prev];
        });
        setNotice(
          evt.data.message ||
            `Nuevo usuario registrado: ${regUser.name} (${regUser.email}) — canales bloqueados hasta activación.`
        );
      } else if (evt.event === 'plan_requested' && evt.data.user) {
        const reqUser = evt.data.user;
        setUsers((prev) => {
          const exists = prev.some((u) => u.id === reqUser.id);
          return exists ? prev.map((u) => (u.id === reqUser.id ? reqUser : u)) : [reqUser, ...prev];
        });
        setNotice(
          `${reqUser.name} solicitó cargar "${evt.data.packageName || PLAN_DEFINITIONS[reqUser.requestedPlan || 'basico'].name}".`
        );
      } else if (evt.event === 'support_ticket') {
        setNotice(
          `Nuevo ticket de soporte de ${evt.data.userName || 'cliente'} para "${evt.data.channelName || 'Canal'}".`
        );
        void api.adminGetSupportTickets(token).then((res) => setSupportTickets(res.tickets));
      } else if (evt.event === 'demo_expired' && evt.data.user) {
        const expUser = evt.data.user;
        setUsers((prev) => prev.map((u) => (u.id === expUser.id ? expUser : u)));
        setDemos((prev) => prev.map((d) => (d.id === expUser.id ? expUser : d)));
        setNotice(
          evt.data.message || `El Demo Premium de ${expUser.email} expiró automáticamente.`
        );
      } else if (evt.event === 'reseller_order_created' || evt.event === 'reseller_activity') {
        if (evt.data.message) {
          setNotice(evt.data.message);
        }
        void api.adminGetResellers(token).then((r) => {
          setResellers(r.resellers);
          setResellerOrders(r.orders);
        });
        void api.adminGetUsers(token).then((u) => setUsers(u.users));
        void api.adminGetDemos(token).then((d) => setDemos(d.demos));
      }
    });
    return unsub;
  }, [token]);

  const handleAssignChannelsToUser = async () => {
    if (!selectedAssignUserId) {
      setError('Selecciona primero un usuario registrado.');
      return;
    }
    const pickedIds = Object.entries(selectedChannelIds)
      .filter(([, checked]) => checked)
      .map(([id]) => id);

    if (
      !assignPackageId &&
      !assignGenre &&
      !assignCountry &&
      !assignAllCatalog &&
      pickedIds.length === 0
    ) {
      setError(
        'Elige un paquete mundial, un género, un país, todo el catálogo mundial o marca canales individuales.'
      );
      return;
    }

    setError('');
    setNotice('');
    setAssigningUserChannels(true);
    try {
      const res = await api.adminAssignUserChannels(token, selectedAssignUserId, {
        packageId: assignPackageId || undefined,
        genre: assignGenre || undefined,
        countryCode: assignCountry || undefined,
        allCatalog: assignAllCatalog || undefined,
        channelIds: pickedIds.length > 0 ? pickedIds : undefined,
        enableService: enableServiceOnAssign,
      });
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setSelectedChannelIds({});
      setAssignPackageId('');
      setAssignGenre('');
      setAssignCountry('');
      setAssignAllCatalog(false);
      setNotice(
        `Se cargaron ${res.assignedCount} canales en vivo para ${res.user.name} y sus apps Smart TV / Android.`
      );
      await loadSelectedUserChannels(selectedAssignUserId);
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron asignar los canales.');
    } finally {
      setAssigningUserChannels(false);
    }
  };

  const handleAdminSyncDevice = async (deviceId: string) => {
    if (!selectedAssignUserId) return;
    setError('');
    setNotice('');
    setSyncingUserDeviceId(deviceId);
    try {
      const res = await api.adminSyncUserDevice(token, selectedAssignUserId, deviceId);
      setUserDevices((prev) => prev.map((d) => (d.id === res.device.id ? res.device : d)));
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo sincronizar el dispositivo IPTV.');
    } finally {
      setSyncingUserDeviceId(null);
    }
  };

  const handleRemoveAssignedChannel = async (channelId: string) => {
    if (!selectedAssignUserId) return;
    setError('');
    try {
      await api.adminRemoveUserChannel(token, selectedAssignUserId, channelId);
      setUserAssignedChannels((prev) => prev.filter((c) => c.id !== channelId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo quitar el canal asignado.');
    }
  };

  const handleClearAllAssignedChannels = async () => {
    if (!selectedAssignUserId) return;
    setError('');
    setNotice('');
    try {
      await api.adminClearUserChannels(token, selectedAssignUserId);
      setUserAssignedChannels([]);
      setNotice('Se bloquearon todos los canales de este usuario.');
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron bloquear los canales.');
    }
  };

  const handleBlockAllUsers = async () => {
    setError('');
    setNotice('');
    setBlockingAllUsers(true);
    setConfirmBulkAction(null);
    try {
      const res = await api.adminBlockAllUsers(token);
      setUsers((prev) =>
        prev.map((u) =>
          u.role === 'admin' || u.role === 'reseller'
            ? u
            : { ...u, serviceEnabled: false, adultEnabled: false, superPremiumEnabled: false }
        )
      );
      setDemos((prev) =>
        prev.map((d) => ({
          ...d,
          serviceEnabled: false,
          adultEnabled: false,
          superPremiumEnabled: false,
        }))
      );
      setIptvClients((prev) => prev.map((c) => ({ ...c, activo: false })));
      if (selectedAssignUser && selectedAssignUser.role === 'user') {
        setUserAssignedChannels([]);
      }
      setNotice(
        `M3U bloqueados en el servidor: ${res.blockedCount} cuentas de usuario/demo, ${res.blockedClientes} clientes /lista y ${res.blockedTokens} tokens M3U desactivados.`
      );
      await onChannelsChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo bloquear los enlaces M3U de clientes y demos.'
      );
    } finally {
      setBlockingAllUsers(false);
    }
  };

  const handlePurgeAllDemos = async () => {
    setError('');
    setNotice('');
    setPurgingDemos(true);
    setConfirmBulkAction(null);
    try {
      const res = await api.adminPurgeAllDemos(token);
      setDemos([]);
      setCreatedDemoCreds(null);
      setExpandedDemoRowId(null);
      setUsers((prev) => prev.filter((u) => !u.isDemo || u.role === 'admin'));
      setIptvClients((prev) =>
        prev.filter((c) => {
          const uLow = c.usuario.toLowerCase();
          return !uLow.startsWith('dm') && !uLow.includes('demo') && !c.id.toLowerCase().includes('demo');
        })
      );
      setNotice(
        `Demos eliminados por completo (${res.deletedUsers} usuarios demo, ${res.deletedClientes} clientes y ${res.deletedTokens} tokens M3U revocados del servidor).`
      );
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron borrar los demos.');
    } finally {
      setPurgingDemos(false);
    }
  };

  const handlePurgeAllActiveClientsAndDemos = async () => {
    setError('');
    setNotice('');
    setPurgingAllClientsAndDemos(true);
    setConfirmBulkAction(null);
    try {
      const res = await api.adminPurgeAllActiveClientsAndDemos(token);
      setDemos([]);
      setCreatedDemoCreds(null);
      setExpandedDemoRowId(null);
      setCreatedAdminUserCreds(null);
      setIptvClients([]);
      setUsers((prev) => prev.filter((u) => u.role === 'admin' || u.role === 'reseller'));
      setUserAssignedChannels([]);
      setSelectedAssignUserId('');
      setNotice(
        `Limpieza total completada en el servidor: ${res.deletedUsers} cuentas (clientes + demos), ${res.deletedClientes} clientes /lista y ${res.deletedTokens} tokens M3U borrados y bloqueados.`
      );
      await onChannelsChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo completar el borrado total de demos y clientes.'
      );
    } finally {
      setPurgingAllClientsAndDemos(false);
    }
  };

  const handleTransferChannels = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setTransferring(true);
    try {
      const res = await api.adminTransferChannels(token, {
        fromUserId,
        toUserId,
        includePlan: transferIncludePlan,
        mode: transferMode,
      });
      setUsers((prev) => prev.map((u) => (u.id === res.toUser.id ? res.toUser : u)));
      setNotice(
        `Transferencia completada: ${res.transferredCount} canales enviados a ${res.toUser.name}.`
      );
      if (selectedAssignUserId === toUserId) {
        await loadSelectedUserChannels(toUserId);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo completar la transferencia.');
    } finally {
      setTransferring(false);
    }
  };

  const handleCheckChannelHealth = async (ch: ChannelItem) => {
    setHealthResults((prev) => ({ ...prev, [ch.id]: { checking: true } }));
    try {
      const res = await api.adminCheckChannel(token, ch.id);
      setHealthResults((prev) => ({
        ...prev,
        [ch.id]: {
          checking: false,
          ok: res.ok,
          statusCode: res.statusCode,
          isHls: res.isHls,
          latencyMs: res.latencyMs,
          error: res.error,
        },
      }));
    } catch (err) {
      setHealthResults((prev) => ({
        ...prev,
        [ch.id]: {
          checking: false,
          ok: false,
          error: err instanceof ApiError ? err.message : 'Error de conexión',
        },
      }));
    }
  };

  const handleBatchCheckVisible = async (list: ChannelItem[]) => {
    setBatchChecking(true);
    const targets = list.filter((c) => c.streamUrl).slice(0, 10);
    await Promise.all(targets.map((c) => handleCheckChannelHealth(c)));
    setBatchChecking(false);
  };

  const handleResolveTicket = async (t: ChannelSupportTicket) => {
    setError('');
    setNotice('');
    setResolvingTicketId(t.id);
    try {
      await api.adminUpdateSupportTicket(token, t.id, {
        status: t.status === 'open' ? 'resolved' : 'open',
        adminNote: adminNoteByTicket[t.id] || 'Señal revisada y verificada por soporte técnico.',
        replacementStreamUrl: repairUrlByTicket[t.id]?.trim() || undefined,
      });
      setNotice(`Ticket de "${t.channelName}" actualizado correctamente.`);
      await loadData();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el ticket.');
    } finally {
      setResolvingTicketId(null);
    }
  };

  const handleToggleService = async (u: UserProfile) => {
    try {
      const res = await api.adminUpdateUser(token, u.id, {
        serviceEnabled: !u.serviceEnabled,
      });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
      if (res.user.serviceEnabled && !u.serviceEnabled && (res.user.activeChannelsCount || 0) > 0) {
        setNotice(
          `Servicio activado para ${res.user.name} con ${res.user.activeChannelsCount?.toLocaleString()} señales activas.`
        );
        await loadData();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el usuario.');
    }
  };

  const handleChangePlan = async (u: UserProfile, planTier: PlanTier) => {
    setError('');
    setNotice('');
    setChangingPlanUserId(u.id);
    try {
      const res = await api.adminUpdateUser(token, u.id, { planTier });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
      if (selectedAssignUserId === u.id) {
        setAssignPackageId(planTierToPkgId(planTier));
        await loadSelectedUserChannels(u.id);
      }
      await onChannelsChanged();
      setNotice(
        `Plan ${PLAN_DEFINITIONS[planTier].shortName} cargado y activado para ${res.user.name} (${(res.user.activeChannelsCount || 0).toLocaleString()} señales activas + Películas y Series).`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cambiar y cargar el plan.');
    } finally {
      setChangingPlanUserId(null);
    }
  };

  const handleQuickLoadUserPlan = async (
    u: UserProfile,
    planTier: PlanTier,
    adultOverride?: boolean
  ) => {
    setError('');
    setNotice('');
    setChangingPlanUserId(u.id);
    try {
      const res = await api.adminUpdateUser(token, u.id, {
        planTier,
        ...(adultOverride !== undefined ? { adultEnabled: adultOverride } : {}),
      });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
      setAssignPackageId(planTierToPkgId(planTier));
      if (selectedAssignUserId === u.id) {
        await loadSelectedUserChannels(u.id);
      }
      await onChannelsChanged();
      setNotice(
        `Paquete ${PLAN_DEFINITIONS[planTier].shortName}${res.user.adultEnabled ? ' +18' : ''} cargado para ${res.user.name} (${(res.user.activeChannelsCount || 0).toLocaleString()} señales).`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el paquete al usuario.');
    } finally {
      setChangingPlanUserId(null);
    }
  };

  const handleDownloadUserPlanHtml = (
    paquete: ClientePaquete,
    clientLabel: string,
    customUrl?: string
  ) => {
    try {
      const slug =
        paquete === 'Premium' ? 'premium' : paquete === 'Clasico' ? 'clasico' : 'standar';
      let parsedToken = '';
      if (customUrl) {
        try {
          parsedToken = new URL(customUrl, publicOrigin || 'https://localhost').searchParams.get('token') || '';
        } catch {
          // ignore
        }
      }
      const m3uUrl =
        customUrl ||
        `${publicOrigin}/${slug}.m3u?usuario=${encodeURIComponent(clientLabel)}&token=${encodeURIComponent(parsedToken)}`;
      const m8uUrl = m3uUrl.replace(`/${slug}.m3u`, `/${slug}.m8u`);
      const validationRes = buildLocalPlanValidationResult({
        paquete,
        usuario: clientLabel,
        token: parsedToken,
        url: m3uUrl,
      });
      downloadHtmlChannelReport({
        result: validationRes,
        planLabel: paquete,
        usuario: clientLabel,
        token: parsedToken,
        m3uUrl,
        m8uUrl,
      });
      setNotice(
        `Lista HTML descargada (${validationRes.totalEntries.toLocaleString()} entradas verificadas para ${clientLabel}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar la lista HTML.');
    }
  };

  const handleOpenValidatorWithUrl = (url: string) => {
    setValidatorTargetUrl(url);
    setTab('validator');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleDownloadCatalogVideo = async (ch: ChannelItem) => {
    if (!ch.streamUrl) {
      setError('Este canal usa motor integrado sin URL directa de video descargable.');
      return;
    }
    setError('');
    setNotice('');
    setDownloadingChannelVideoId(ch.id);
    try {
      const dl = await downloadVideoStream(ch.streamUrl, ch.name);
      setNotice(dl.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar el video.');
    } finally {
      setDownloadingChannelVideoId(null);
    }
  };

  const handleToggleAdult = async (u: UserProfile) => {
    try {
      const res = await api.adminUpdateUser(token, u.id, {
        adultEnabled: !u.adultEnabled,
      });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar permiso +18.');
    }
  };

  const handleToggleSuperPremium = async (u: UserProfile) => {
    try {
      const res = await api.adminUpdateUser(token, u.id, {
        superPremiumEnabled: !u.superPremiumEnabled,
      });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
      setNotice(
        res.user.superPremiumEnabled
          ? `Super Premium Pro Gratis activado para ${res.user.name}.`
          : `Super Premium Pro desactivado para ${res.user.name}.`
      );
      if (selectedAssignUserId === u.id) {
        await loadSelectedUserChannels(u.id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar Super Premium Pro.');
    }
  };

  const handleChangeUserRole = async (
    u: UserProfile,
    nextRole: 'user' | 'reseller' | 'admin'
  ) => {
    if (nextRole === u.role) return;
    setError('');
    setNotice('');
    try {
      const res = await api.adminUpdateUser(token, u.id, { role: nextRole });
      setUsers((prev) => prev.map((item) => (item.id === u.id ? res.user : item)));
      if (nextRole === 'reseller' || u.role === 'reseller') {
        const rList = await api.adminGetResellers(token);
        setResellers(rList.resellers);
        setResellerOrders(rList.orders);
        if (nextRole === 'reseller') {
          await syncResellersWithCloud(true, 'push_only');
          setNotice(
            `${res.user.name} ahora es Revendedor. Su panel y enlace público ya están disponibles en la pestaña "Revendedores".`
          );
        } else {
          setNotice(`Rol de ${res.user.name} actualizado a ${nextRole === 'admin' ? 'Admin' : 'Usuario'}.`);
        }
      } else {
        setNotice(`Rol de ${res.user.name} actualizado a ${nextRole === 'admin' ? 'Admin' : 'Usuario'}.`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cambiar el rol.');
    }
  };

  const handleGenerateRecoveryLink = async (u: UserProfile) => {
    setError('');
    setCopiedUrl(false);
    try {
      const res = await api.adminGenerateRecoveryLink(token, u.id);
      setRecoveryPreview({
        recipient: res.recipient,
        resetUrl: res.resetUrl,
        info: res.mailResult.info,
      });
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al generar enlace de recuperación.');
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await api.adminCreateChannel(token, {
        name: newChName,
        shortCode: newChCode,
        countryCode: newChCountry,
        category: newChCategory,
        quality: newChQuality,
        currentProgram: newChProgram || 'Transmisión en Vivo',
        streamUrl: newChStream,
      });
      setChannels((prev) => [...prev, res.channel]);
      setNewChName('');
      setNewChCode('');
      setNewChProgram('');
      setNewChStream('');
      setShowAddChannel(false);
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al crear canal.');
    }
  };

  const handleCreateVodItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const minsNum = Math.max(1, Math.min(600, Math.round(Number(newVodMins) || 95)));
      const effectiveGenre =
        newVodSubtype === 'cuento' ? 'Cuentos Infantiles' : newVodGenre || 'Cine en Español';
      const idPrefix = newVodSubtype === 'cuento' ? 'cuento-custom' : 'mov-custom';
      const code =
        newVodName
          .replace(/[^A-Za-z0-9]/g, '')
          .slice(0, 5)
          .toUpperCase() || 'VOD';
      const res = await api.adminCreateChannel(token, {
        id: `${idPrefix}-${Date.now().toString(36)}`,
        name: newVodName.trim(),
        shortCode: code,
        countryCode: newVodCountry,
        category: 'mexican_movies',
        mediaType: 'vod',
        genre: effectiveGenre,
        language: newVodLanguage,
        quality: newVodQuality,
        durationMinutes: minsNum,
        currentProgram: `${newVodSubtype === 'cuento' ? 'Cuento Infantil Real' : 'Película Completa Real'} · ${effectiveGenre}`,
        nextProgram: `${newVodLanguage} · MP4 Sin Cortes`,
        streamUrl: newVodStream.trim(),
      });
      setChannels((prev) => [res.channel, ...prev]);
      setNewVodName('');
      setNewVodStream('');
      setShowAddVod(false);
      setNotice(`Agregado a Carpeta VOD Admin: ${res.channel.name} (${minsNum} min).`);
      await loadAdminChannels();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar el título VOD.');
    }
  };

  const handleToggleChannelActive = async (ch: ChannelItem) => {
    try {
      const res = await api.adminUpdateChannel(token, ch.id, { isActive: !ch.isActive });
      setChannels((prev) => prev.map((c) => (c.id === ch.id ? res.channel : c)));
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el canal.');
    }
  };

  const handleSaveStreamUrl = async (ch: ChannelItem) => {
    try {
      const res = await api.adminUpdateChannel(token, ch.id, { streamUrl: editingStreamUrl });
      setChannels((prev) => prev.map((c) => (c.id === ch.id ? res.channel : c)));
      setEditingStreamId(null);
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'URL de stream inválida.');
    }
  };

  const handleDeleteChannel = async (ch: ChannelItem) => {
    try {
      await api.adminDeleteChannel(token, ch.id);
      setChannels((prev) => prev.filter((c) => c.id !== ch.id));
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el canal.');
    }
  };

  const handleTogglePlugin = async (plugin: PluginItem) => {
    try {
      const res = await api.adminUpdatePlugin(token, plugin.id, { enabled: !plugin.enabled });
      setPlugins((prev) => prev.map((p) => (p.id === plugin.id ? res.plugin : p)));
      await onPluginsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el plugin.');
    }
  };

  const handleImportM3U = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setImportingM3u(true);
    try {
      const res = await api.adminImportM3U(token, {
        m3uText: m3uText.trim() || undefined,
        m3uUrl: m3uUrl.trim() || undefined,
        countryCode: m3uCountry,
        category: m3uCategory,
      });
      setNotice(`Se importaron ${res.importedCount} canales IPTV correctamente.`);
      setM3uText('');
      setM3uUrl('');
      await loadData();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al importar lista M3U.');
    } finally {
      setImportingM3u(false);
    }
  };

  const handleSyncSeedM3U = async () => {
    setError('');
    setNotice('');
    try {
      const res = await api.adminSyncSeedM3U(token);
      setNotice(`Se sincronizaron ${res.syncedCount} canales con señales M3U reales.`);
      await loadData();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron sincronizar los canales.');
    }
  };

  const handleLoadWorldPackage = async (pkg: WorldPackageItem) => {
    setError('');
    setNotice('');
    setBusyPackageId(pkg.id);
    try {
      const res = await api.adminLoadPackage(token, pkg.id);
      setNotice(
        `Paquete "${res.package.name}" cargado (${res.installedCount} señales reales). Los canales ya están disponibles para clientes activos.`
      );
      await loadData();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el paquete mundial.');
    } finally {
      setBusyPackageId(null);
    }
  };

  const handleAssignWorldPackage = async (pkg: WorldPackageItem, explicitUserId?: string) => {
    const targetUserId = explicitUserId || selectedClientByPkg[pkg.id];
    if (!targetUserId) {
      setError('Selecciona primero un cliente para enviarle este paquete a su pantalla.');
      return;
    }
    setError('');
    setNotice('');
    setBusyPackageId(pkg.id);
    try {
      const res = await api.adminAssignPackage(token, pkg.id, targetUserId);
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setNotice(
        `Paquete "${res.package.name}" enviado y activado en vivo en la pantalla de ${res.user.name}.`
      );
      await loadData();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo enviar el paquete al cliente.');
    } finally {
      setBusyPackageId(null);
    }
  };

  const handleVerifyPackagesM3u = async (opts?: {
    userId?: string;
    clientId?: string;
    packageId?: string;
    autoApprove?: boolean;
  }) => {
    setError('');
    setNotice('');
    if (opts?.clientId) {
      const targetClient = iptvClients.find((item) => item.id === opts.clientId);
      if (targetClient) {
        void ensureClientM3uTokenDoc(targetClient);
      }
      setListaVerifyByClientId((prev) => ({
        ...prev,
        [opts.clientId!]: { ...prev[opts.clientId!], checking: true },
      }));
    } else {
      setVerifyingPackagesM3u(true);
    }
    try {
      const report = await api.adminVerifyPackagesM3u(token, opts);
      setPkgVerificationReport(report);
      if (opts?.clientId) {
        const clientItem = report.targetAccount;
        const activePkgCount =
          report.packages.reduce((max, p) => (p.ok ? Math.max(max, p.channelCount) : max), 0) ||
          report.listaPackages.find((l) => l.ok)?.channelCount ||
          0;
        setListaVerifyByClientId((prev) => ({
          ...prev,
          [opts.clientId!]: {
            checking: false,
            ok: report.ok && report.serverConnected,
            channelCount: activePkgCount,
            paquete: clientItem?.name || '',
            serverConnected: report.serverConnected,
            latencyMs: report.latencyMs,
          },
        }));
      }
      if (report.approvedUser) {
        setUsers((prev) =>
          prev.map((u) => (u.id === report.approvedUser!.id ? report.approvedUser! : u))
        );
        setNotice(
          `M3U verificado con el servidor y paquetes aprobados (OK) para ${report.approvedUser.name}.`
        );
        await loadData();
        await onChannelsChanged();
      } else {
        setNotice(
          `Servidor conectado (${report.serverName}): ${report.okPackagesCount}/${report.totalVerifiedPackages} paquetes M3U verificados con OK (${report.latencyMs} ms).`
        );
      }
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : 'No se pudo verificar la conexión M3U con el servidor.';
      if (opts?.clientId) {
        setListaVerifyByClientId((prev) => ({
          ...prev,
          [opts.clientId!]: { checking: false, ok: false, error: msg },
        }));
      }
      setError(msg);
    } finally {
      if (!opts?.clientId) {
        setVerifyingPackagesM3u(false);
      }
    }
  };

  const handleSyncPaquetesCloud = async () => {
    setError('');
    setNotice('');
    setSyncingPaquetesCloud(true);
    try {
      const payload = worldPackages.map((p) => ({
        id: p.id,
        nombre: p.name,
        descripcion: p.description,
        precio: p.planTier === 'vip_total' ? 25 : p.planTier === 'full_futbol' ? 15 : 10,
        creditos: 1,
        canales: p.channels.map((ch) => ch.name),
        activo: true,
      }));
      const count = await syncPaquetesToFirestore(payload);
      setNotice(
        count > 0
          ? `${count} paquetes sincronizados en Firebase Firestore (/paquetes).`
          : 'Conecta tu sesión Firebase Google de administrador para sincronizar /paquetes.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Error sincronizando paquetes en Firebase Firestore.'
      );
    } finally {
      setSyncingPaquetesCloud(false);
    }
  };

  const handleLoadSingleRequestedPackage = async (u: UserProfile, packageId: string) => {
    const key = `${u.id}:${packageId}`;
    setError('');
    setNotice('');
    setApprovingPkgKey(key);
    try {
      const res = await api.adminApproveRequestedPackages(token, u.id, [packageId]);
      setUsers((prev) => prev.map((item) => (item.id === res.user.id ? res.user : item)));
      setNotice(
        `Paquete "${res.packageName}" cargado y activado en el panel de ${res.user.name}.`
      );
      if (selectedAssignUserId === u.id) {
        await loadSelectedUserChannels(u.id);
      }
      await loadData();
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el paquete solicitado.');
    } finally {
      setApprovingPkgKey(null);
    }
  };

  const handleApproveRequestedPlan = async (u: UserProfile) => {
    if (u.requestedPackages && u.requestedPackages.length > 0) {
      setError('');
      setNotice('');
      setApprovingPkgKey(`${u.id}:all`);
      try {
        const res = await api.adminApproveRequestedPackages(token, u.id);
        setUsers((prev) => prev.map((item) => (item.id === res.user.id ? res.user : item)));
        setNotice(
          `Paquetes aprobados y enviados a ${res.user.name}: ${res.packageName} (+ Películas y Series GRATIS).`
        );
        if (selectedAssignUserId === u.id) {
          await loadSelectedUserChannels(u.id);
        }
        await loadData();
        await onChannelsChanged();
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'No se pudieron aprobar los paquetes.');
      } finally {
        setApprovingPkgKey(null);
      }
      return;
    }
    if (!u.requestedPlan) return;
    const matchingPkg =
      worldPackages.find((p) => p.planTier === u.requestedPlan) || worldPackages[0];
    if (matchingPkg) {
      await handleAssignWorldPackage(matchingPkg, u.id);
    } else {
      await handleChangePlan(u, u.requestedPlan);
    }
  };

  const copyTvValue = (key: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedTvKey(key);
    window.setTimeout(() => setCopiedTvKey(null), 2200);
  };

  const buildM3uFromPlaylistUrl = (playlistUrl: string): string => {
    const parsed = new URL(playlistUrl, window.location.origin);
    const countryFilter = parsed.searchParams.get('country') || undefined;
    const genreFilter = parsed.searchParams.get('genre') || undefined;
    const categoryFilter = parsed.searchParams.get('category') || undefined;
    const packageFilter = parsed.searchParams.get('package') || undefined;
    const pathLower = parsed.pathname.toLowerCase();
    const pathPkg = /\/standar\.(m3u8?|m8u)$/i.test(pathLower)
      ? 'Standar'
      : /\/clasico\.(m3u8?|m8u)$/i.test(pathLower)
        ? 'Clasico'
        : /\/premiu[mn]\.(m3u8?|m8u)$/i.test(pathLower)
          ? 'Premium'
          : undefined;
    const queryPkg = parsed.searchParams.get('paquete') || pathPkg;
    const usuarioParam = (parsed.searchParams.get('usuario') || parsed.searchParams.get('username') || '').trim();
    const tokenParam = (parsed.searchParams.get('token') || parsed.searchParams.get('key') || parsed.searchParams.get('password') || '').trim();
    const keyParam = parsed.searchParams.get('key') || tokenParam;

    const allCatalog = getLocalCatalogChannels();

    const matchesUserLabel = (query: string, candidates: Array<string | undefined | null>) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return candidates.some((cand) => {
        const c = (cand || '').trim().toLowerCase();
        return Boolean(c) && (c === q || c.split(/\s+/)[0] === q);
      });
    };

    // Si corresponde a un cliente IPTV, usuario o demo con token/key (y opcionalmente usuario)
    if (tokenParam) {
      const toRank = (raw?: string): number => {
        const s = (raw || '').toLowerCase();
        if (s.includes('premiu') || s.includes('deportes') || s.includes('futbol') || s.includes('vip')) return 3;
        if (s.includes('clasico') || s.includes('full') || s.includes('intermedio') || s === 'estandar') return 2;
        return 1;
      };
      const matchedClient = iptvClients.find(
        (c) =>
          c.token === tokenParam &&
          matchesUserLabel(usuarioParam, [c.usuario, ...(c.aliasUsuarios || [])])
      );
      if (matchedClient) {
        const valid = matchedClient.activo && Date.parse(matchedClient.venceEn) > Date.now();
        if (!valid) {
          return '#EXTM3U\n#PLAYLIST:Cliente vencido o desactivado\n';
        }
        const allowAdult = Boolean(matchedClient.adultEnabled);
        if (packageFilter === 'pkg-extra-adultos' && !allowAdult) {
          return '#EXTM3U\n#PLAYLIST:Adultos +18 requiere suscripción extra contratada\n';
        }
        if (packageFilter) {
          return buildLocalM3uText({
            channels: getChannelsForPackageId(allCatalog, packageFilter),
            title: `GlobalVision TV · ${matchedClient.usuario}`,
            countryFilter,
            genreFilter,
            categoryFilter,
          });
        }
        const contractedRank = toRank(matchedClient.paquete);
        const requestedRank = queryPkg ? toRank(queryPkg) : contractedRank;
        const effectiveRank = Math.min(requestedRank, contractedRank);
        const effectivePkg =
          effectiveRank === 3 ? 'Premium' : effectiveRank === 2 ? 'Clasico' : 'Standar';
        const pool = getChannelsForListaPaquete(allCatalog, effectivePkg, {
          includeAdultExtra: allowAdult,
        });
        return buildLocalM3uText({
          channels: pool,
          title: `GlobalVision TV · ${matchedClient.usuario} (${effectivePkg})`,
          countryFilter,
          genreFilter,
          categoryFilter,
        });
      }

      const matchedDemoOrUser = [...users, ...demos].find(
        (u) =>
          u.iptvKey === tokenParam &&
          matchesUserLabel(usuarioParam, [u.iptvCode, u.name, u.email])
      );
      if (matchedDemoOrUser) {
        const notExpiredDemo =
          !matchedDemoOrUser.demoExpiresAt ||
          Date.parse(matchedDemoOrUser.demoExpiresAt) > Date.now();
        const notExpiredService =
          !matchedDemoOrUser.serviceExpiresAt ||
          Date.parse(matchedDemoOrUser.serviceExpiresAt) > Date.now();
        if (
          matchedDemoOrUser.role !== 'admin' &&
          (!matchedDemoOrUser.serviceEnabled || !notExpiredDemo || !notExpiredService)
        ) {
          return '#EXTM3U\n#PLAYLIST:Cuenta o Demo vencido o desactivado\n';
        }
        const allowAdult = Boolean(
          matchedDemoOrUser.role === 'admin' ||
            matchedDemoOrUser.adultEnabled ||
            matchedDemoOrUser.planTier === 'vip_total'
        );
        if (packageFilter === 'pkg-extra-adultos' && !allowAdult) {
          return '#EXTM3U\n#PLAYLIST:Adultos +18 requiere suscripción extra contratada\n';
        }
        if (packageFilter) {
          return buildLocalM3uText({
            channels: getChannelsForPackageId(allCatalog, packageFilter),
            title: `GlobalVision TV · ${matchedDemoOrUser.iptvCode || matchedDemoOrUser.name}`,
            countryFilter,
            genreFilter,
            categoryFilter,
          });
        }
        const contractedRank =
          matchedDemoOrUser.role === 'admin' ||
          matchedDemoOrUser.planTier === 'full_futbol' ||
          matchedDemoOrUser.planTier === 'vip_total'
            ? 3
            : matchedDemoOrUser.planTier === 'estandar'
              ? 2
              : 1;
        const requestedRank = queryPkg ? toRank(queryPkg) : contractedRank;
        const effectiveRank = Math.min(requestedRank, contractedRank);
        const effectivePkg =
          effectiveRank === 3 ? 'Premium' : effectiveRank === 2 ? 'Clasico' : 'Standar';
        const pool = getChannelsForListaPaquete(allCatalog, effectivePkg, {
          includeAdultExtra: allowAdult,
        });
        return buildLocalM3uText({
          channels: pool,
          title: `GlobalVision TV · ${matchedDemoOrUser.iptvCode || matchedDemoOrUser.name} (${effectivePkg})`,
          countryFilter,
          genreFilter,
          categoryFilter,
        });
      }
    }

    if (queryPkg) {
      return buildLocalM3uText({
        channels: getChannelsForListaPaquete(allCatalog, queryPkg, { includeAdultExtra: false }),
        title: `GlobalVision TV · ${queryPkg}`,
        countryFilter,
        genreFilter,
        categoryFilter,
      });
    }

    const matchedUser =
      (keyParam ? users.find((u) => u.iptvKey === keyParam) : undefined) ||
      selectedAssignUser ||
      currentUser;

    if (
      packageFilter === 'pkg-extra-adultos' &&
      matchedUser.role !== 'admin' &&
      !matchedUser.adultEnabled
    ) {
      return '#EXTM3U\n#PLAYLIST:Adultos +18 requiere suscripción extra contratada\n';
    }

    const pool = packageFilter
      ? getChannelsForPackageId(allCatalog, packageFilter)
      : userAssignedChannels.length > 0 && selectedAssignUser?.id === matchedUser.id
        ? userAssignedChannels
        : resolveUserUnlockedChannels(allCatalog, matchedUser);

    return buildLocalM3uText({
      channels: pool,
      title: `GlobalVision TV · ${matchedUser.name}`,
      countryFilter,
      genreFilter,
      categoryFilter,
    });
  };

  const handleDownloadPlaylistFile = async (playlistUrl: string, filename: string) => {
    setError('');
    try {
      let text = '';
      if (/^https?:\/\/|^\//i.test(playlistUrl)) {
        try {
          const resp = await fetch(toBrowserFetchUrl(playlistUrl), { cache: 'no-store' });
          if (resp.status === 403 || resp.status === 401) {
            const msg = (await resp.text()).trim();
            throw new Error(msg || 'Cuenta vencida o token inválido — señal cortada.');
          }
          if (resp.ok) {
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('text/html')) {
              const bodyText = await resp.text();
              if (bodyText.trimStart().startsWith('#EXTM3U') && bodyText.includes('#EXTINF:')) {
                text = bodyText;
              }
            }
          }
        } catch (fetchErr) {
          if (fetchErr instanceof Error && /vencida|vencido|invalido|inválido|cortada/i.test(fetchErr.message)) {
            throw fetchErr;
          }
        }
      }
      if (!text) {
        text = buildM3uFromPlaylistUrl(playlistUrl);
      }
      if (!text.trimStart().startsWith('#EXTM3U')) {
        throw new Error('La respuesta no contiene una lista #EXTM3U válida.');
      }
      if (!text.includes('#EXTINF:')) {
        throw new Error('La lista #EXTM3U no tiene canales activos (cliente vencido o desactivado).');
      }
      const blob = new Blob([text], { type: 'audio/x-mpegurl;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      setNotice(
        `Archivo ${filename} descargado (${text.split('\n').filter((l) => l.startsWith('#EXTINF:')).length} señales con corte automático al vencer).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar el archivo M3U/M3U8.');
    }
  };

  const handleCopyPlaylistContent = async (playlistUrl: string, keyId: string) => {
    setError('');
    try {
      let text = '';
      if (/^https?:\/\/|^\//i.test(playlistUrl)) {
        try {
          const resp = await fetch(toBrowserFetchUrl(playlistUrl), { cache: 'no-store' });
          if (resp.status === 403 || resp.status === 401) {
            const msg = (await resp.text()).trim();
            throw new Error(msg || 'Cuenta vencida o token inválido — señal cortada.');
          }
          if (resp.ok) {
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('text/html')) {
              const bodyText = await resp.text();
              if (bodyText.trimStart().startsWith('#EXTM3U') && bodyText.includes('#EXTINF:')) {
                text = bodyText;
              }
            }
          }
        } catch (fetchErr) {
          if (fetchErr instanceof Error && /vencida|vencido|invalido|inválido|cortada/i.test(fetchErr.message)) {
            throw fetchErr;
          }
        }
      }
      if (!text) {
        text = buildM3uFromPlaylistUrl(playlistUrl);
      }
      if (!text.trimStart().startsWith('#EXTM3U')) {
        throw new Error('No se pudo obtener el contenido #EXTM3U.');
      }
      if (!text.includes('#EXTINF:')) {
        throw new Error('La lista #EXTM3U no tiene señales activas (cuenta vencida o desactivada).');
      }
      await navigator.clipboard.writeText(text);
      setCopiedTvKey(keyId);
      setNotice('Contenido #EXTM3U completo con señal de servidor copiado al portapapeles.');
      window.setTimeout(() => setCopiedTvKey(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo copiar el contenido M3U.');
    }
  };

  const handleAdminRegisterTvDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAssignUserId) {
      setError('Selecciona primero un usuario o demo para cargarle la app Smart TV / Android.');
      return;
    }
    const brandObj = IPTV_DEVICE_BRANDS.find((b) => b.id === tvBrandId);
    const brandLabel = brandObj?.label || tvBrandId;
    setError('');
    setNotice('');
    setRegisteringTvDevice(true);
    try {
      const res = await api.adminRegisterUserDevice(token, selectedAssignUserId, {
        deviceName: tvDevName.trim() || `${brandLabel} · ${tvAppName}`,
        brand: brandLabel,
        appName: tvAppName,
        deviceIdentifier: tvDevIdentifier.trim(),
        filterGenre: tvDevGenre,
        filterCountry: tvDevCountry,
        packageId: tvDevPackageId || undefined,
        enableService: true,
      });
      setUserDevices((prev) => [res.device, ...prev]);
      setTvDevName('');
      setTvDevIdentifier('');
      setUrlToValidate(res.playlistUrl);
      setNotice(res.message);
      await loadData();
      await loadSelectedUserChannels(selectedAssignUserId);
      await onChannelsChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo registrar ni cargar canales en la app Smart TV / Android.'
      );
    } finally {
      setRegisteringTvDevice(false);
    }
  };

  const handleAdminDeleteTvDevice = async (deviceId: string) => {
    if (!selectedAssignUserId) return;
    setError('');
    setDeletingTvDeviceId(deviceId);
    try {
      await api.adminDeleteUserDevice(token, selectedAssignUserId, deviceId);
      setUserDevices((prev) => prev.filter((d) => d.id !== deviceId));
      setNotice('Dispositivo IPTV desvinculado del cliente.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el dispositivo.');
    } finally {
      setDeletingTvDeviceId(null);
    }
  };

  const handleValidateIptvUrl = async (targetUrl?: string) => {
    const candidate = (targetUrl ?? urlToValidate).trim();
    if (!candidate) {
      setError('Ingresa o genera una URL M3U/M3U8/XMLTV para validar.');
      return;
    }
    setUrlToValidate(candidate);
    setError('');
    setValidatingUrl(true);
    try {
      const res = await api.adminValidateIptvUrl(token, candidate);
      setUrlValidationResult(res);
    } catch (err) {
      setUrlValidationResult({
        ok: false,
        statusCode: 0,
        isValidM3u: false,
        isXmltv: false,
        channelCount: 0,
        latencyMs: 0,
        contentType: '',
        sampleTitles: [],
        error: err instanceof ApiError ? err.message : 'No se pudo validar la URL IPTV.',
      });
    } finally {
      setValidatingUrl(false);
    }
  };

  const handleCreateDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setCreatingDemo(true);
    try {
      const res = await api.adminCreateDemo(token, {
        name: demoName.trim() || undefined,
        durationValue: demoDurationValue,
        durationUnit: demoDurationUnit,
        deviceType: demoDeviceType,
        brand: demoBrand,
        appName: demoApp,
        deviceIdentifier: demoIdentifier.trim() || undefined,
        packageId: demoPackageId,
      });
      setCreatedDemoCreds(res.credentials);
      setDemos((prev) => [res.user, ...prev]);
      setUsers((prev) => [res.user, ...prev]);
      setDemoName('');
      setDemoIdentifier('');
      setNotice(
        `Demo creado (${res.credentials.email}) para ${demoBrand} · ${demoApp} hasta ${new Date(
          res.credentials.expiresAt
        ).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}.`
      );
      await onChannelsChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear la cuenta Demo.');
    } finally {
      setCreatingDemo(false);
    }
  };

  const handleExtendDemo = async (
    demo: UserProfile,
    durationValue: number,
    durationUnit: DemoDurationUnit
  ) => {
    setError('');
    setNotice('');
    setDemoBusyId(demo.id);
    try {
      const res = await api.adminUpdateDemo(token, demo.id, {
        action: 'extend',
        durationValue,
        durationUnit,
      });
      setDemos((prev) => prev.map((d) => (d.id === res.user.id ? res.user : d)));
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setNotice(`Demo ${res.user.email} extendido y activo con Paquete Premium.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo extender el Demo.');
    } finally {
      setDemoBusyId(null);
    }
  };

  const handleDeactivateDemo = async (demo: UserProfile) => {
    setError('');
    setNotice('');
    setDemoBusyId(demo.id);
    try {
      const res = await api.adminUpdateDemo(token, demo.id, { action: 'deactivate' });
      setDemos((prev) => prev.map((d) => (d.id === res.user.id ? res.user : d)));
      setUsers((prev) => prev.map((u) => (u.id === res.user.id ? res.user : u)));
      setNotice(`Demo ${res.user.email} desactivado.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo desactivar el Demo.');
    } finally {
      setDemoBusyId(null);
    }
  };

  const handleDeleteDemo = async (demo: UserProfile) => {
    setError('');
    setNotice('');
    setDemoBusyId(demo.id);
    try {
      await api.adminDeleteDemo(token, demo.id);
      setDemos((prev) => prev.filter((d) => d.id !== demo.id));
      setUsers((prev) => prev.filter((u) => u.id !== demo.id));
      setNotice(`Demo ${demo.email} eliminado.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el Demo.');
    } finally {
      setDemoBusyId(null);
    }
  };

  const copyResellerText = (key: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedResellerKey(key);
    window.setTimeout(() => setCopiedResellerKey(null), 2200);
  };

  const generateQuickResellerPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let pwd = 'GV';
    for (let i = 0; i < 8; i++) {
      pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setResellerPassword(pwd);
    setShowCreateResellerPwd(true);
  };

  const handleCreateReseller = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    const cleanNameInput = resellerName.trim();
    if (!cleanNameInput) {
      setError('Ingresa el Nombre del revendedor.');
      return;
    }

    setCreatingReseller(true);
    try {
      if (!isFirebaseAdminSignedIn()) {
        await signInWithPopup(auth, googleProvider);
        const connected = isFirebaseAdminSignedIn();
        setFirebaseCloudConnected(connected);
        if (!connected) {
          setError('Conecta tu cuenta Google Administrador autorizada (viejoramironino@gmail.com) para crear revendedores en Firebase.');
          return;
        }
      }

      const selectedPackObj = RESELLER_CREDIT_PACKS.find((p) => p.id === resellerInitialPack);
      const parsedCustom = Number(resellerInitialCustomCredits);
      const initialCredits = selectedPackObj
        ? selectedPackObj.totalCredits
        : Number.isInteger(parsedCustom) && parsedCustom > 0
          ? parsedCustom
          : 0;

      const autoEmail = resellerEmail.trim() || generateResellerCorreo(cleanNameInput);
      const res = await api.adminCreateReseller(token, {
        name: cleanNameInput,
        email: autoEmail,
        password: resellerPassword.trim() || undefined,
        initialPackId: resellerInitialPack || undefined,
        initialCredits: selectedPackObj ? undefined : initialCredits,
        convertExistingUser: resellerConvertExisting,
      });

      setCreatedResellerInfo({
        reseller: res.reseller,
        password: res.password,
        cloudSynced: true,
      });
      setResellers((prev) => [
        res.reseller,
        ...prev.filter((item) => item.id !== res.reseller.id),
      ]);
      setUsers((prev) => [
        res.reseller,
        ...prev.filter((item) => item.id !== res.reseller.id),
      ]);
      setResellerName('');
      setResellerEmail('');
      setResellerPassword('');
      setResellerInitialPack('');
      setResellerInitialCustomCredits('');
      setResellerConvertExisting(false);
      setNotice(
        `Revendedor creado en Firebase Auth y Firestore: ${res.email} (Clave: ${res.password}).`
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'No se pudo crear la cuenta de revendedor.'
      );
    } finally {
      setCreatingReseller(false);
    }
  };

  const handleConnectFirebaseCloud = async () => {
    setError('');
    setNotice('');
    try {
      await signInWithPopup(auth, googleProvider);
      const connected = isFirebaseAdminSignedIn();
      setFirebaseCloudConnected(connected);
      if (!connected) {
        setError('La cuenta seleccionada no corresponde al administrador autorizado en Firebase (viejoramironino@gmail.com).');
        return;
      }
      const synced = await syncResellersWithCloud(false, 'bidirectional');
      if (synced) {
        setCreatedResellerInfo((prev) => (prev ? { ...prev, cloudSynced: true } : prev));
      }
    } catch {
      setError('No se pudo conectar con Google Firebase. Permite las ventanas emergentes e intenta nuevamente.');
    }
  };

  const syncRevendedorFirestoreFieldByEmail = async (
    correo: string,
    patch: { activo?: boolean; creditos?: number }
  ) => {
    if (!isFirebaseAdminSignedIn()) return;
    try {
      const list = await pullRevendedoresFromFirestore();
      const match = list.find((item) => item.correo.toLowerCase() === correo.toLowerCase());
      if (match) {
        await updateRevendedorInFirestore(match.uid, patch);
      }
    } catch {
      // non-fatal background firestore sync
    }
  };

  const handleToggleResellerStatus = async (r: ResellerSummary) => {
    setError('');
    setNotice('');
    setResellerBusyId(r.id);
    try {
      const res = await api.adminUpdateReseller(token, r.id, {
        serviceEnabled: !r.serviceEnabled,
      });
      setResellers((prev) => prev.map((item) => (item.id === r.id ? res.reseller : item)));
      setUsers((prev) => prev.map((item) => (item.id === r.id ? res.reseller : item)));
      await syncRevendedorFirestoreFieldByEmail(res.reseller.email, {
        activo: res.reseller.serviceEnabled,
      });
      setNotice(
        res.reseller.serviceEnabled
          ? `Panel de ${res.reseller.name} reactivado.`
          : `Panel de ${res.reseller.name} suspendido (activo = false en Firestore).`
      );
      await syncResellersWithCloud(true, 'push_only');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el revendedor.');
    } finally {
      setResellerBusyId(null);
    }
  };

  const handleUpdateResellerPassword = async (r: ResellerSummary, autoGenerate = false) => {
    const pwd = (newPasswordByReseller[r.id] || '').trim();
    if (!autoGenerate && pwd.length < 8) {
      setError('La nueva contraseña del revendedor debe tener al menos 8 caracteres.');
      return;
    }
    setError('');
    setNotice('');
    setResellerBusyId(r.id);
    try {
      const res = await api.adminUpdateReseller(
        token,
        r.id,
        autoGenerate ? { regeneratePassword: true } : { password: pwd }
      );
      setResellers((prev) => prev.map((item) => (item.id === r.id ? res.reseller : item)));
      setNewPasswordByReseller((prev) => ({ ...prev, [r.id]: '' }));
      const finalPwd = res.generatedPassword || pwd;
      const synced = await syncResellersWithCloud(true, 'push_only');
      setCreatedResellerInfo({
        reseller: res.reseller,
        password: finalPwd,
        cloudSynced: synced,
      });
      setNotice(
        autoGenerate
          ? `Nueva contraseña automática generada para ${res.reseller.name}: ${finalPwd}`
          : `Contraseña actualizada para el panel de ${res.reseller.name}.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setResellerBusyId(null);
    }
  };

  const handleAddCreditsToReseller = async (
    r: ResellerSummary,
    opts: { packId?: string; customCredits?: number }
  ) => {
    setError('');
    setNotice('');
    setResellerBusyId(r.id);
    try {
      const res = await api.adminAddResellerCredits(token, r.id, opts);
      setResellers((prev) => prev.map((item) => (item.id === r.id ? res.reseller : item)));
      setUsers((prev) => prev.map((item) => (item.id === r.id ? res.reseller : item)));
      setCustomCreditsByReseller((prev) => ({ ...prev, [r.id]: '' }));
      await syncRevendedorFirestoreFieldByEmail(res.reseller.email, {
        creditos: res.balanceAfter,
      });
      setNotice(
        `Créditos actualizados para ${res.reseller.name}. Saldo sin vencimiento: ${res.balanceAfter} créditos.`
      );
      await syncResellersWithCloud(true, 'push_only');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron agregar los créditos.');
    } finally {
      setResellerBusyId(null);
    }
  };

  const handleResolveOrder = async (orderId: string, action: 'approve' | 'reject') => {
    setError('');
    setNotice('');
    setResolvingOrderId(orderId);
    try {
      const res = await api.adminResolveResellerOrder(token, orderId, action);
      setResellerOrders((prev) => prev.map((o) => (o.id === orderId ? res.order : o)));
      if (res.reseller) {
        setResellers((prev) => prev.map((item) => (item.id === res.reseller!.id ? res.reseller! : item)));
        setUsers((prev) => prev.map((item) => (item.id === res.reseller!.id ? res.reseller! : item)));
        await syncRevendedorFirestoreFieldByEmail(res.reseller.email, {
          creditos: res.reseller.resellerCredits ?? 0,
        });
      }
      setNotice(
        action === 'approve'
          ? `Orden aprobada y acreditada (+${res.order.totalCredits} créditos sin vencimiento).`
          : 'Orden de compra de créditos rechazada.'
      );
      if (action === 'approve') {
        await syncResellersWithCloud(true, 'push_only');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo procesar la orden.');
    } finally {
      setResolvingOrderId(null);
    }
  };

  const handleDeleteReseller = async (r: ResellerSummary) => {
    setError('');
    setNotice('');
    setResellerBusyId(r.id);
    try {
      await api.adminDeleteReseller(token, r.id);
      setResellers((prev) => prev.filter((item) => item.id !== r.id));
      setUsers((prev) => prev.filter((item) => item.id !== r.id));
      setResellerOrders((prev) => prev.filter((o) => o.resellerId !== r.id));
      if (expandedResellerId === r.id) setExpandedResellerId(null);
      await deleteResellerFromCloud(r.id).catch(() => {});
      if (isFirebaseAdminSignedIn()) {
        const list = await pullRevendedoresFromFirestore().catch(() => []);
        const match = list.find((item) => item.correo.toLowerCase() === r.email.toLowerCase());
        if (match) {
          await deleteRevendedorInFirestore(match.uid).catch(() => {});
        }
      }
      setNotice(`Panel de revendedor ${r.name} eliminado.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el revendedor.');
    } finally {
      setResellerBusyId(null);
    }
  };

  const handleCreateAdminUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    const cleanNameInput = newUserName.trim();
    if (cleanNameInput.length < 2) {
      setError('Ingresa el nombre del usuario (mínimo 2 caracteres).');
      return;
    }

    setCreatingAdminUser(true);
    try {
      const res = await api.resellerCreateClient(token, {
        name: cleanNameInput,
        email: newUserEmail.trim() || undefined,
        password: newUserPassword.trim() || undefined,
        deviceScope: newUserDeviceScope,
        packageId: newUserPackageId,
        durationValue: Math.max(1, Math.trunc(newUserDurationValue || 1)),
        durationUnit: newUserDurationUnit,
        extraAdult: newUserExtraAdult,
        extraSuperPremium: newUserExtraSuper,
      });

      const mappedPkg: ClientePaquete =
        newUserPackageId === 'pkg-premium'
          ? 'Premium'
          : newUserPackageId === 'pkg-intermedio' || newUserPackageId === 'pkg-clasico'
            ? 'Clasico'
            : 'Standar';

      const aliasUsuarios = Array.from(
        new Set(
          [res.credentials.iptvCode, res.user.name, res.user.email]
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim())
        )
      );

      const iptvRecord: ClienteIptvRecord = {
        id: `cli-${res.user.id}`,
        ownerUid: auth.currentUser?.uid || currentUser.id,
        usuario: res.credentials.iptvCode || res.user.name || 'cliente',
        aliasUsuarios,
        token: res.credentials.iptvKey || res.user.id,
        paquete: mappedPkg,
        activo: true,
        adultEnabled: Boolean(res.user.adultEnabled),
        venceEn: res.credentials.expiresAt,
      };

      if (isFirebaseAdminSignedIn()) {
        await upsertClienteInFirestore(iptvRecord).catch(() => {});
      }

      setUsers((prev) => [res.user, ...prev.filter((u) => u.id !== res.user.id)]);
      setIptvClients((prev) => [iptvRecord, ...prev.filter((c) => c.id !== iptvRecord.id)]);
      setSelectedAssignUserId(res.user.id);
      setCreatedAdminUserCreds({
        user: res.user,
        email: res.credentials.email,
        password: res.credentials.password,
        planName: res.credentials.planName,
        durationLabel: res.credentials.durationLabel,
        iptvCode: res.credentials.iptvCode,
        iptvKey: res.credentials.iptvKey,
        expiresAt: res.credentials.expiresAt,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      setNotice(
        `Usuario ${res.user.name} creado y activado por ${res.credentials.durationLabel || '30 días'} (${res.credentials.email}).`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear el usuario.');
    } finally {
      setCreatingAdminUser(false);
    }
  };

  const computeIptvDurationMs = (
    rawVal: string,
    unit: DemoDurationUnit
  ): { ms: number; label: string } => {
    const n = Math.max(1, Math.trunc(Number(rawVal) || 1));
    if (unit === 'minutes') {
      const val = Math.min(n, 43200);
      return { ms: val * 60_000, label: `${val} min` };
    }
    if (unit === 'hours') {
      const val = Math.min(n, 8760);
      return { ms: val * 3_600_000, label: val === 1 ? '1 hora' : `${val} horas` };
    }
    if (unit === 'months') {
      const val = Math.min(n, 120);
      const days = val * 30;
      return {
        ms: days * 86_400_000,
        label: val === 1 ? '1 mes (30 días)' : `${val} meses (${days} días)`,
      };
    }
    if (unit === 'years') {
      const val = Math.min(n, 10);
      const days = val * 365;
      return {
        ms: days * 86_400_000,
        label: val === 1 ? '1 año (365 días)' : `${val} años (${days} días)`,
      };
    }
    const val = Math.min(n, 3650);
    return {
      ms: val * 86_400_000,
      label: val === 1 ? '1 día' : `${val} días`,
    };
  };

  const toDateTimeLocalInput = (val?: string | number | null, fallbackMs = Date.now() + 30 * 86400000) => {
    const ms = typeof val === 'number' ? val : val ? Date.parse(val) : NaN;
    const d = new Date(Number.isFinite(ms) ? ms : fallbackMs);
    const pad = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const parseDateTimeLocalToIso = (raw: string, fallbackIso: string): string => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return fallbackIso;
    const dtMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    if (dtMatch) {
      return new Date(
        Number(dtMatch[1]),
        Number(dtMatch[2]) - 1,
        Number(dtMatch[3]),
        Number(dtMatch[4]),
        Number(dtMatch[5]),
        0,
        0
      ).toISOString();
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return new Date(`${trimmed}T23:59:59.000Z`).toISOString();
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallbackIso;
  };

  const handleCreateIptvClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const cleanUsuario = iptvClientUsuario.trim();
    if (!cleanUsuario) {
      setError('Ingresa el nombre de usuario para la lista IPTV.');
      return;
    }
    const { ms: durationMs, label: durationLabel } = computeIptvDurationMs(
      iptvClientDias,
      iptvClientDurationUnit
    );
    const venceEn = new Date(Date.now() + durationMs).toISOString();
    const clientId = `cli-${crypto.randomUUID().slice(0, 12)}`;
    const generatedToken = Array.from(crypto.getRandomValues(new Uint8Array(8)))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    setCreatingIptvClient(true);
    try {
      const serverRes = await api.upsertIptvClient(token, {
        id: clientId,
        usuario: cleanUsuario,
        token: generatedToken,
        paquete: iptvClientPaquete,
        activo: true,
        venceEn,
        ownerUid: auth.currentUser?.uid || undefined,
        adultEnabled: iptvClientAdultExtra,
      });
      if (isFirebaseAdminSignedIn()) {
        await upsertClienteInFirestore({
          id: serverRes.client.id,
          ownerUid: serverRes.client.ownerUid,
          usuario: serverRes.client.usuario,
          token: serverRes.client.token,
          paquete: serverRes.client.paquete,
          activo: serverRes.client.activo,
          venceEn: serverRes.client.venceEn,
          adultEnabled: Boolean(serverRes.client.adultEnabled),
        }).catch(() => {});
      }
      setIptvClients((prev) => [
        {
          id: serverRes.client.id,
          ownerUid: serverRes.client.ownerUid,
          usuario: serverRes.client.usuario,
          token: serverRes.client.token,
          paquete: serverRes.client.paquete,
          activo: serverRes.client.activo,
          venceEn: serverRes.client.venceEn,
          adultEnabled: Boolean(serverRes.client.adultEnabled),
        },
        ...prev,
      ]);
      setIptvClientUsuario('');
      setIptvClientAdultExtra(false);
      setNotice(
        `Link ${iptvClientMode === 'demo' ? 'Demo' : 'Cliente'} "${serverRes.client.usuario}" creado por ${durationLabel} (${serverRes.client.paquete}${serverRes.client.adultEnabled ? ' + Adultos +18 Extra' : ''}). Corte automático: ${new Date(serverRes.client.venceEn).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear el cliente IPTV.');
    } finally {
      setCreatingIptvClient(false);
    }
  };

  const handleToggleIptvClient = async (c: ClienteIptvRecord) => {
    setIptvClientBusyId(c.id);
    setError('');
    try {
      const nextActivo = !c.activo;
      const res = await api.upsertIptvClient(token, {
        id: c.id,
        usuario: c.usuario,
        token: c.token,
        paquete: c.paquete,
        activo: nextActivo,
        venceEn: c.venceEn,
        ownerUid: c.ownerUid,
        adultEnabled: Boolean(c.adultEnabled),
      });
      if (isFirebaseAdminSignedIn()) {
        await upsertClienteInFirestore({
          ...res.client,
          aliasUsuarios: c.aliasUsuarios,
        }).catch(() => {});
      }
      setIptvClients((prev) =>
        prev.map((item) => (item.id === c.id ? { ...item, activo: res.client.activo } : item))
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el cliente IPTV.');
    } finally {
      setIptvClientBusyId(null);
    }
  };

  const handleDeleteIptvClient = async (c: ClienteIptvRecord) => {
    setIptvClientBusyId(c.id);
    setError('');
    try {
      await api.deleteIptvClient(token, c.id);
      if (isFirebaseAdminSignedIn()) {
        await deleteClienteFromFirestore(c.id).catch(() => {});
      }
      setIptvClients((prev) => prev.filter((item) => item.id !== c.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el cliente IPTV.');
    } finally {
      setIptvClientBusyId(null);
    }
  };

  const handleStartEditIptvClient = (c: ClienteIptvRecord) => {
    setEditingIptvClientId(c.id);
    setEditIptvUsuario(c.usuario);
    setEditIptvPaquete(
      c.paquete === 'Basico'
        ? 'Standar'
        : c.paquete === 'Full'
          ? 'Clasico'
          : c.paquete === 'Deportes'
            ? 'Premium'
            : c.paquete
    );
    setEditIptvFecha(toDateTimeLocalInput(c.venceEn));
    setEditIptvAdultExtra(Boolean(c.adultEnabled));
  };

  const handleSaveEditIptvClient = async (c: ClienteIptvRecord) => {
    const cleanUsuario = editIptvUsuario.trim();
    if (!cleanUsuario) {
      setError('El nombre de usuario no puede quedar vacío.');
      return;
    }
    const nextExpIso = parseDateTimeLocalToIso(editIptvFecha, c.venceEn);

    setIptvClientBusyId(c.id);
    setError('');
    setNotice('');
    try {
      const res = await api.upsertIptvClient(token, {
        id: c.id,
        usuario: cleanUsuario,
        token: c.token,
        paquete: editIptvPaquete,
        activo: Date.parse(nextExpIso) > Date.now() ? c.activo || true : false,
        venceEn: nextExpIso,
        ownerUid: c.ownerUid,
        adultEnabled: editIptvAdultExtra,
      });
      if (isFirebaseAdminSignedIn()) {
        await upsertClienteInFirestore(res.client).catch(() => {});
      }
      setIptvClients((prev) =>
        prev.map((item) => (item.id === c.id ? { ...item, ...res.client } : item))
      );
      setEditingIptvClientId(null);
      setNotice(
        `Cliente IPTV "${res.client.usuario}" actualizado (${res.client.paquete}${res.client.adultEnabled ? ' + Adultos +18 Extra' : ''} · Vence ${new Date(res.client.venceEn).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}).`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar los cambios.');
    } finally {
      setIptvClientBusyId(null);
    }
  };

  const handlePreviewIptvLista = async (c: ClienteIptvRecord) => {
    const pkgSlug =
      c.paquete === 'Premium' || c.paquete === 'Deportes'
        ? 'premium'
        : c.paquete === 'Clasico' || c.paquete === 'Full'
          ? 'clasico'
          : 'standar';
    const url = `${toIptvHttp8080Origin(publicOrigin)}/${pkgSlug}.m3u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
    setLoadingPreviewIptvId(c.id);
    setError('');
    void ensureClientM3uTokenDoc(c);
    try {
      const valid = c.activo && Date.parse(c.venceEn) > Date.now();
      let text = '';
      if (!valid) {
        text = '#EXTM3U\n#PLAYLIST:Cliente vencido o desactivado (0 señales)\n';
      } else {
        try {
          const resp = await fetch(toBrowserFetchUrl(url), { cache: 'no-store' });
          if (resp.status === 401 || resp.status === 403) {
            text = '#EXTM3U\n#PLAYLIST:Cliente vencido o desactivado (0 señales)\n';
          } else if (resp.ok) {
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('text/html')) {
              const bodyText = await resp.text();
              if (bodyText.trimStart().startsWith('#EXTM3U')) {
                text = bodyText;
              }
            }
          }
        } catch {
          // fallback below if network error
        }
        if (!text) {
          text = buildLocalM3uText({
            channels: getChannelsForListaPaquete(getLocalCatalogChannels(), c.paquete, {
              includeAdultExtra: Boolean(c.adultEnabled),
            }),
            title: `GlobalVision TV · ${c.usuario} (${c.paquete})`,
          });
        }
      }
      setPreviewIptvM3u({
        id: c.id,
        url,
        contentType: 'audio/x-mpegurl; charset=utf-8',
        text,
      });
    } catch {
      setError('No se pudo generar la vista previa #EXTM3U.');
    } finally {
      setLoadingPreviewIptvId(null);
    }
  };

  const handleToggleInspectReseller = async (r: ResellerSummary) => {
    if (expandedResellerId === r.id) {
      setExpandedResellerId(null);
      return;
    }
    setExpandedResellerId(r.id);
    setResellerDetailsById((prev) => ({
      ...prev,
      [r.id]: {
        loading: true,
        clients: prev[r.id]?.clients || [],
        demos: prev[r.id]?.demos || [],
        ledger: prev[r.id]?.ledger || [],
      },
    }));
    try {
      const details = await api.adminGetResellerDetails(token, r.id);
      setResellerDetailsById((prev) => ({
        ...prev,
        [r.id]: {
          loading: false,
          clients: details.clients,
          demos: details.demos,
          ledger: details.ledger,
        },
      }));
    } catch (err) {
      setResellerDetailsById((prev) => ({
        ...prev,
        [r.id]: { loading: false, clients: [], demos: [], ledger: [] },
      }));
      setError(err instanceof ApiError ? err.message : 'No se pudo cargar el detalle del revendedor.');
    }
  };

  const formatDemoRemaining = (expiresAt?: string | null) => {
    if (!expiresAt) return 'Sin fecha';
    const ms = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return 'Expirado';
    const totalMinutes = Math.ceil(ms / 60000);
    if (totalMinutes < 60) return `${totalMinutes} min restantes`;
    const totalHours = Math.floor(totalMinutes / 60);
    const remMins = totalMinutes % 60;
    if (totalHours < 24) return `${totalHours}h ${remMins}m restantes`;
    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return `${days}d ${remHours}h restantes`;
  };

  const selectedAssignUser = useMemo(
    () => users.find((u) => u.id === selectedAssignUserId) || null,
    [users, selectedAssignUserId]
  );

  const assignRegionCountries = useMemo(
    () => (assignRegion ? COUNTRIES.filter((c) => c.region === assignRegion) : COUNTRIES),
    [assignRegion]
  );

  const assignCatalogFiltered = useMemo(() => {
    const q = assignChannelSearch.trim().toLowerCase();
    return channels
      .filter(
        (c) =>
          c.isActive &&
          (!assignRegion || (c.region || '') === assignRegion) &&
          (!assignCountry || c.countryCode === assignCountry) &&
          (!q ||
            c.name.toLowerCase().includes(q) ||
            c.countryCode.toLowerCase().includes(q) ||
            (c.region || '').toLowerCase().includes(q) ||
            c.category.toLowerCase().includes(q))
      )
      .sort((a, b) => a.channelNumber - b.channelNumber);
  }, [channels, assignRegion, assignCountry, assignChannelSearch]);

  const supportChannelsFiltered = useMemo(() => {
    const q = supportSearch.trim().toLowerCase();
    return channels
      .filter(
        (c) =>
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.countryCode.toLowerCase().includes(q) ||
          c.streamUrl.toLowerCase().includes(q)
      )
      .sort((a, b) => a.channelNumber - b.channelNumber);
  }, [channels, supportSearch]);

  const filteredUsers = users.filter((u) => {
    const matchesSearch =
      !userSearch.trim() ||
      u.name.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.email.toLowerCase().includes(userSearch.toLowerCase());
    const matchesStatus =
      userStatusFilter === 'all' ||
      (userStatusFilter === 'active' && u.serviceEnabled) ||
      (userStatusFilter === 'pending' && !u.serviceEnabled);
    return matchesSearch && matchesStatus;
  });

  const filteredChannels = channels
    .filter((ch) => {
      const matchesSearch =
        !channelSearch.trim() ||
        ch.name.toLowerCase().includes(channelSearch.toLowerCase()) ||
        ch.shortCode.toLowerCase().includes(channelSearch.toLowerCase()) ||
        (ch.countryName || '').toLowerCase().includes(channelSearch.toLowerCase());
      const matchesRegion =
        !channelRegionFilter || (ch.region || '') === channelRegionFilter;
      const matchesCategory =
        channelCategoryFilter === 'all' || ch.category === channelCategoryFilter;
      const matchesFolder = matchesFolderFilter(
        ch,
        channelFolderFilter,
        channelCountryFilter || undefined
      );
      return matchesSearch && matchesRegion && matchesCategory && matchesFolder;
    })
    .sort((a, b) => a.channelNumber - b.channelNumber);

  const totalUsers = users.length;
  const activeUsers = users.filter((u) => u.serviceEnabled).length;
  const pendingUsers = users.filter((u) => !u.serviceEnabled).length;
  const openTicketsCount = supportTickets.filter((t) => t.status === 'open').length;
  const activeDemosCount = demos.filter((d) => d.serviceEnabled).length;
  const usersWithPendingRequests = useMemo(
    () =>
      users.filter(
        (u) => (u.requestedPackages && u.requestedPackages.length > 0) || Boolean(u.requestedPlan)
      ),
    [users]
  );
  const totalRequestedPackagesCount = useMemo(
    () =>
      usersWithPendingRequests.reduce(
        (sum, u) =>
          sum +
          (u.requestedPackages && u.requestedPackages.length > 0
            ? u.requestedPackages.length
            : u.requestedPlan
              ? 1
              : 0),
        0
      ),
    [usersWithPendingRequests]
  );
  const pendingResellerOrders = useMemo(
    () => resellerOrders.filter((o) => o.status === 'pending'),
    [resellerOrders]
  );
  const catalogSummary = useMemo(() => {
    const counts = getCatalogSummaryCounts();
    return {
      estLive: counts.standarLive.toLocaleString('es-ES'),
      clsLive: counts.clasicoLive.toLocaleString('es-ES'),
      prmLive: counts.premiumLive.toLocaleString('es-ES'),
      moviesCount: counts.moviesCount,
      kidsMoviesCount: counts.kidsMoviesCount,
      cuentosCount: counts.cuentosCount,
      musicVideosCount: counts.musicVideosCount,
      musicLiveCount: counts.musicLiveCount,
      seriesCount: counts.seriesCount,
      episodesCount: counts.episodesCount.toLocaleString('es-ES'),
    };
  }, []);
  const adminMusicCountryFolders = useMemo(
    () => buildMusicCountryFolderSummaries(getLocalCatalogChannels()),
    []
  );

  const filteredIptvClients = useMemo(() => {
    const q = iptvClientSearch.trim().toLowerCase();
    if (!q) return iptvClients;
    return iptvClients.filter(
      (c) =>
        c.usuario.toLowerCase().includes(q) ||
        c.token.toLowerCase().includes(q) ||
        c.paquete.toLowerCase().includes(q) ||
        (c.aliasUsuarios || []).some((a) => a.toLowerCase().includes(q))
    );
  }, [iptvClients, iptvClientSearch]);

  const appsFolderCounts = useMemo(() => {
    const m3uNoPass = IPTV_SUPPORTED_APPS.filter(
      (a) => (a.folderGroup || (a.requiresCredentials === false ? 'm3u_no_pass' : 'xtream_api')) === 'm3u_no_pass'
    ).length;
    const xtreamApi = IPTV_SUPPORTED_APPS.filter(
      (a) => (a.folderGroup || (a.requiresCredentials === false ? 'm3u_no_pass' : 'xtream_api')) === 'xtream_api'
    ).length;
    const pcWeb = IPTV_SUPPORTED_APPS.filter((a) => a.folderGroup === 'pc_web_player').length;
    return {
      all: IPTV_SUPPORTED_APPS.length,
      m3uNoPass,
      xtreamApi,
      pcWeb,
    };
  }, []);

  const filteredAppsFolderList = useMemo(() => {
    const q = appsFolderSearch.trim().toLowerCase();
    return IPTV_SUPPORTED_APPS.filter((app) => {
      const group =
        app.folderGroup || (app.requiresCredentials === false ? 'm3u_no_pass' : 'xtream_api');
      if (appsFolderGroup !== 'all' && group !== appsFolderGroup) return false;
      if (appsFolderDeviceFilter) {
        const matchesDevice =
          (app.deviceTags || []).includes(appsFolderDeviceFilter) ||
          app.supportedPlatforms.toLowerCase().includes(appsFolderDeviceFilter.toLowerCase());
        if (!matchesDevice) return false;
      }
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.protocol.toLowerCase().includes(q) ||
        app.supportedPlatforms.toLowerCase().includes(q) ||
        (app.portalUrl || '').toLowerCase().includes(q) ||
        (app.deviceTags || []).some((d) => d.toLowerCase().includes(q)) ||
        (app.formats || []).some((f) => f.toLowerCase().includes(q)) ||
        app.steps.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [appsFolderGroup, appsFolderDeviceFilter, appsFolderSearch]);

  const appsFolderSelectedAccount = useMemo(() => {
    if (appsFolderSelectedClientKey.startsWith('lista:')) {
      const id = appsFolderSelectedClientKey.slice('lista:'.length);
      const client = iptvClients.find((c) => c.id === id);
      if (client) {
        const pkgSlug =
          client.paquete === 'Premium' || client.paquete === 'Deportes'
            ? 'premium'
            : client.paquete === 'Clasico' || client.paquete === 'Full'
              ? 'clasico'
              : 'standar';
        return {
          label: `${client.usuario} (${client.paquete} · /lista)`,
          usuario: client.usuario,
          clave: client.token,
          pkgSlug,
          paquete: client.paquete,
          isDemo: client.usuario.toLowerCase().includes('demo'),
        };
      }
    }
    if (appsFolderSelectedClientKey.startsWith('user:')) {
      const id = appsFolderSelectedClientKey.slice('user:'.length);
      const u = users.find((x) => x.id === id);
      if (u) {
        const pkgSlug = planTierToListaSlug(u.planTier);
        return {
          label: `${u.name} (${u.email})`,
          usuario: u.iptvCode || u.name,
          clave: u.iptvKey || '',
          pkgSlug,
          paquete: planTierToClientePaquete(u.planTier),
          isDemo: Boolean(u.isDemo),
        };
      }
    }
    if (iptvClients.length > 0) {
      const client = iptvClients[0];
      const pkgSlug =
        client.paquete === 'Premium' || client.paquete === 'Deportes'
          ? 'premium'
          : client.paquete === 'Clasico' || client.paquete === 'Full'
            ? 'clasico'
            : 'standar';
      return {
        label: `${client.usuario} (${client.paquete} · /lista)`,
        usuario: client.usuario,
        clave: client.token,
        pkgSlug,
        paquete: client.paquete,
        isDemo: client.usuario.toLowerCase().includes('demo'),
      };
    }
    const firstNonAdmin = users.find((u) => u.role !== 'admin') || users[0];
    if (firstNonAdmin) {
      return {
        label: `${firstNonAdmin.name} (${firstNonAdmin.email})`,
        usuario: firstNonAdmin.iptvCode || firstNonAdmin.name,
        clave: firstNonAdmin.iptvKey || '',
        pkgSlug: planTierToListaSlug(firstNonAdmin.planTier),
        paquete: planTierToClientePaquete(firstNonAdmin.planTier),
        isDemo: Boolean(firstNonAdmin.isDemo),
      };
    }
    return {
      label: 'Ejemplo de prueba (crea un cliente o demo para token real)',
      usuario: 'cliente_demo',
      clave: 'TU_TOKEN_IPTV',
      pkgSlug: 'premium' as const,
      paquete: 'Premium' as ClientePaquete,
      isDemo: false,
    };
  }, [appsFolderSelectedClientKey, iptvClients, users]);

  const mergedCatalogForSearch = useMemo(() => {
    const map = new Map<string, ChannelItem>();
    for (const ch of getLocalCatalogChannels()) {
      map.set(ch.id, ch);
    }
    for (const ch of channels) {
      map.set(ch.id, ch);
    }
    return Array.from(map.values());
  }, [channels]);

  type AdminQuickNavItem = {
    id: string;
    label: string;
    subtitle: string;
    tab: AdminTab;
    keywords: string;
    action?: 'create_user' | 'block_m3u' | 'purge_all' | 'sync_cloud';
  };

  const adminQuickNavItems = useMemo<AdminQuickNavItem[]>(
    () => [
      {
        id: 'nav-apps-folder',
        label: 'Carpeta Apps Compatibles',
        subtitle: `${IPTV_SUPPORTED_APPS.length} aplicaciones IPTV (SS IPTV, Smarters, TiviMate, OTTPlayer, VLC...)`,
        tab: 'apps_folder',
        keywords: 'apps carpeta aplicaciones ss iptv smarters tivimate televizo ottplayer siptv vlc kodi ibo net flix servidor compatibles',
      },
      {
        id: 'nav-users',
        label: 'Usuarios y Planes',
        subtitle: `${totalUsers} usuarios registrados · activar, bloquear M3U o cambiar plan`,
        tab: 'users',
        keywords: 'usuarios cuentas planes aprobar servicio activar bloquear m3u',
      },
      {
        id: 'nav-create-user',
        label: 'Acción: Crear Nuevo Usuario',
        subtitle: 'Abrir formulario rápido de creación (30 días + URL M3U)',
        tab: 'users',
        action: 'create_user',
        keywords: 'nuevo usuario crear cliente cuenta alta',
      },
      {
        id: 'nav-iptv-lista',
        label: 'Clientes IPTV (/lista)',
        subtitle: `${iptvClients.length} clientes directos .M3U / .M8U y dominio del servidor`,
        tab: 'iptv_lista',
        keywords: 'lista m3u m8u clientes iptv token servidor dominio ss iptv',
      },
      {
        id: 'nav-demos',
        label: 'Demos TV / Móvil',
        subtitle: `${demos.length} demos con expiración automática por horas/minutos`,
        tab: 'demos',
        keywords: 'demos prueba gratis horas minutos samsung lg android tv',
      },
      {
        id: 'nav-resellers',
        label: 'Paneles de Revendedores',
        subtitle: `${resellers.length} revendedores · créditos, links públicos y pedidos`,
        tab: 'resellers',
        keywords: 'revendedores reseller creditos packs comision link publico',
      },
      {
        id: 'nav-vod-folder',
        label: 'Carpeta VOD Admin',
        subtitle: 'Películas reales, series completas, cuentos infantiles y novelas',
        tab: 'vod_folder',
        keywords: 'vod peliculas cine series cuentos infantiles novelas duracion mp4',
      },
      {
        id: 'nav-channels',
        label: 'Catálogo de Canales en Vivo',
        subtitle: 'TV por país, fútbol TNT Sports, noticias, deportes, música y +18',
        tab: 'channels',
        keywords: 'canales tv vivo futbol tnt sports espn paises musica',
      },
      {
        id: 'nav-validator',
        label: 'Validador M3U / HTML',
        subtitle: 'Comprobar listas .M3U, streams .M3U8 y exportar reporte HTML',
        tab: 'validator',
        keywords: 'validador m3u html comprobar test stream url',
      },
      {
        id: 'nav-smart-tv',
        label: 'Apps Smart TV / Android',
        subtitle: 'Registrar TV por marca/MAC/PIN y probar URLs en vivo',
        tab: 'smart_tv',
        keywords: 'smart tv android mac pin dispositivo cargar canales',
      },
      {
        id: 'nav-user-channels',
        label: 'Carga por Usuario',
        subtitle: 'Asignar paquetes, países o canales individuales a un usuario',
        tab: 'user_channels',
        keywords: 'carga asignar canales usuario paquete pais',
      },
      {
        id: 'nav-packages',
        label: 'Paquetes Mundiales',
        subtitle: `${worldPackages.length} paquetes Standar, Clásico, Premium y Adultos +18`,
        tab: 'packages',
        keywords: 'paquetes standar clasico premium adultos mundiales',
      },
      {
        id: 'nav-support',
        label: 'Soporte de Canales',
        subtitle: `${openTicketsCount} tickets abiertos · reparar enlaces M3U8 caídos`,
        tab: 'support',
        keywords: 'soporte tickets error canal caido reparar',
      },
      {
        id: 'nav-transfer',
        label: 'Transferencia entre Usuarios',
        subtitle: 'Copiar o mover canales y plan entre dos cuentas',
        tab: 'transfer',
        keywords: 'transferencia mover copiar canales usuario',
      },
      {
        id: 'nav-plugins',
        label: 'Plugins y M3U Importador',
        subtitle: `${plugins.length} plugins activos e importación masiva M3U`,
        tab: 'plugins',
        keywords: 'plugins m3u importar codecs proxy',
      },
      {
        id: 'nav-mailer',
        label: 'Correo SMTP y Recuperación',
        subtitle: `${emailLogs.length} registros de envío y estado SMTP`,
        tab: 'mailer',
        keywords: 'correo smtp email recuperacion logs',
      },
      {
        id: 'act-block-m3u',
        label: 'Acción: Bloquear Todos los M3U',
        subtitle: 'Desactivar acceso M3U/Xtream a clientes y demos activos',
        tab: 'users',
        action: 'block_m3u',
        keywords: 'bloquear m3u cortar desactivar todos servidor',
      },
      {
        id: 'act-purge-all',
        label: 'Acción: Borrar Demos y Clientes Activos',
        subtitle: 'Limpiar demos y clientes activos de la consola y del servidor',
        tab: 'users',
        action: 'purge_all',
        keywords: 'borrar eliminar limpiar demos clientes activos servidor',
      },
    ],
    [
      totalUsers,
      iptvClients.length,
      demos.length,
      resellers.length,
      worldPackages.length,
      openTicketsCount,
      plugins.length,
      emailLogs.length,
    ]
  );

  const globalSearchResults = useMemo(() => {
    const raw = globalAdminSearch.trim().toLowerCase();
    if (!raw) {
      return {
        isEmpty: true,
        sections: adminQuickNavItems.slice(0, 8),
        apps: [] as typeof IPTV_SUPPORTED_APPS,
        clients: [] as ClienteIptvRecord[],
        users: [] as UserProfile[],
        resellers: [] as ResellerSummary[],
        catalog: [] as ChannelItem[],
        packages: [] as WorldPackageItem[],
        tickets: [] as ChannelSupportTicket[],
        plugins: [] as PluginItem[],
        totalHits: 0,
      };
    }

    const sections = adminQuickNavItems
      .filter(
        (item) =>
          item.label.toLowerCase().includes(raw) ||
          item.subtitle.toLowerCase().includes(raw) ||
          item.keywords.includes(raw)
      )
      .slice(0, 6);

    const apps = IPTV_SUPPORTED_APPS.filter(
      (a) =>
        a.name.toLowerCase().includes(raw) ||
        a.protocol.toLowerCase().includes(raw) ||
        a.supportedPlatforms.toLowerCase().includes(raw) ||
        (a.portalUrl || '').toLowerCase().includes(raw) ||
        (a.deviceTags || []).some((t) => t.toLowerCase().includes(raw)) ||
        (raw.includes('sin ') && a.requiresCredentials === false) ||
        (raw.includes('xtream') && a.requiresCredentials !== false)
    ).slice(0, 8);

    const clients = iptvClients
      .filter(
        (c) =>
          c.usuario.toLowerCase().includes(raw) ||
          c.token.toLowerCase().includes(raw) ||
          c.paquete.toLowerCase().includes(raw) ||
          (c.activo ? 'activo' : 'desactivado').includes(raw) ||
          (c.aliasUsuarios || []).some((al) => al.toLowerCase().includes(raw))
      )
      .slice(0, 8);

    const matchedUsers = users
      .filter(
        (u) =>
          u.name.toLowerCase().includes(raw) ||
          u.email.toLowerCase().includes(raw) ||
          (u.iptvCode || '').toLowerCase().includes(raw) ||
          (u.iptvKey || '').toLowerCase().includes(raw) ||
          (u.demoApp || '').toLowerCase().includes(raw) ||
          (u.demoBrand || '').toLowerCase().includes(raw) ||
          u.planTier.toLowerCase().includes(raw) ||
          u.role.toLowerCase().includes(raw)
      )
      .slice(0, 8);

    const matchedResellers = resellers
      .filter(
        (r) =>
          r.name.toLowerCase().includes(raw) ||
          r.email.toLowerCase().includes(raw) ||
          (r.resellerSlug || '').toLowerCase().includes(raw)
      )
      .slice(0, 6);

    const exactOrPrefixCatalog: ChannelItem[] = [];
    const partialCatalog: ChannelItem[] = [];
    for (const ch of mergedCatalogForSearch) {
      const nameL = ch.name.toLowerCase();
      const genreL = (ch.genre || '').toLowerCase();
      const countryL = (ch.countryName || '').toLowerCase();
      const codeL = ch.countryCode.toLowerCase();
      const progL = (ch.currentProgram || '').toLowerCase();
      const numStr = String(ch.channelNumber);
      if (nameL.startsWith(raw) || numStr === raw || ch.shortCode.toLowerCase() === raw) {
        exactOrPrefixCatalog.push(ch);
      } else if (
        nameL.includes(raw) ||
        genreL.includes(raw) ||
        countryL.includes(raw) ||
        codeL === raw ||
        progL.includes(raw)
      ) {
        partialCatalog.push(ch);
      }
      if (exactOrPrefixCatalog.length >= 12) break;
    }
    const catalog = [...exactOrPrefixCatalog, ...partialCatalog].slice(0, 12);

    const packages = worldPackages
      .filter(
        (p) =>
          p.name.toLowerCase().includes(raw) ||
          p.regionLabel.toLowerCase().includes(raw) ||
          p.description.toLowerCase().includes(raw)
      )
      .slice(0, 5);

    const tickets = supportTickets
      .filter(
        (t) =>
          t.channelName.toLowerCase().includes(raw) ||
          t.userName.toLowerCase().includes(raw) ||
          t.userEmail.toLowerCase().includes(raw) ||
          t.issueType.toLowerCase().includes(raw) ||
          t.description.toLowerCase().includes(raw)
      )
      .slice(0, 5);

    const matchedPlugins = plugins
      .filter(
        (p) =>
          p.name.toLowerCase().includes(raw) ||
          p.pluginType.toLowerCase().includes(raw) ||
          p.description.toLowerCase().includes(raw)
      )
      .slice(0, 4);

    const totalHits =
      sections.length +
      apps.length +
      clients.length +
      matchedUsers.length +
      matchedResellers.length +
      catalog.length +
      packages.length +
      tickets.length +
      matchedPlugins.length;

    return {
      isEmpty: false,
      sections,
      apps,
      clients,
      users: matchedUsers,
      resellers: matchedResellers,
      catalog,
      packages,
      tickets,
      plugins: matchedPlugins,
      totalHits,
    };
  }, [
    globalAdminSearch,
    adminQuickNavItems,
    iptvClients,
    users,
    resellers,
    mergedCatalogForSearch,
    worldPackages,
    supportTickets,
    plugins,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen(true);
        setMobileSearchExpanded(true);
        window.setTimeout(() => globalSearchInputRef.current?.focus(), 20);
      } else if (e.key === 'Escape' && globalSearchOpen) {
        setGlobalSearchOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (
        globalSearchBoxRef.current &&
        !globalSearchBoxRef.current.contains(e.target as Node)
      ) {
        setGlobalSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [globalSearchOpen]);

  const closeLupitaSearch = () => {
    setGlobalSearchOpen(false);
    setMobileSearchExpanded(false);
  };

  const handleSelectQuickNav = (item: AdminQuickNavItem) => {
    setTab(item.tab);
    if (item.action === 'create_user') {
      setShowCreateUserForm(true);
      setShowQuickCreateResellerInUsers(false);
    } else if (item.action === 'block_m3u') {
      setConfirmBulkAction('block_m3u');
    } else if (item.action === 'purge_all') {
      setConfirmBulkAction('purge_all');
    }
    closeLupitaSearch();
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
      {/* Standalone Compact Admin Header + Universal Lupita Search */}
      <header className="sticky top-0 z-30 bg-[#0E131B]/95 backdrop-blur-md border-b border-white/[0.08]">
        <div
          ref={globalSearchBoxRef}
          className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 relative"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-rose-600/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-semibold text-white truncate">
                Consola de Administración · GlobalVision TV
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {currentUser.email} · {adminTotalCatalogCount.toLocaleString()} señales activas
              </p>
            </div>
          </div>

          {/* Lupita Buscador Universal (Desktop inline + Mobile expandable) */}
          <div
            className={`${
              mobileSearchExpanded
                ? 'order-last w-full block'
                : 'hidden md:block flex-1 max-w-md mx-2'
            } relative`}
          >
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-rose-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={globalSearchInputRef}
                type="text"
                value={globalAdminSearch}
                onFocus={() => setGlobalSearchOpen(true)}
                onChange={(e) => {
                  setGlobalAdminSearch(e.target.value);
                  setGlobalSearchOpen(true);
                }}
                placeholder="Lupita: buscar apps, usuarios, /lista, canales, películas..."
                aria-label="Buscador global del panel de administración"
                className="w-full min-h-[38px] pl-9 pr-16 py-1.5 rounded-lg bg-[#0A0D12] border border-white/15 focus:border-rose-500 text-xs text-white placeholder:text-slate-400 focus:outline-none transition-colors"
              />
              {globalAdminSearch ? (
                <button
                  type="button"
                  onClick={() => {
                    setGlobalAdminSearch('');
                    globalSearchInputRef.current?.focus();
                  }}
                  aria-label="Limpiar búsqueda global"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[10px] font-mono-tabular text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                  Ctrl+K
                </span>
              )}
            </div>

            {/* Dropdown de Resultados Globales de la Lupita */}
            {globalSearchOpen && (
              <div className="absolute left-0 right-0 mt-2 w-full md:min-w-[460px] lg:min-w-[560px] max-h-[75vh] overflow-y-auto rounded-xl bg-[#111622] border border-white/15 shadow-2xl p-3 space-y-3 z-50">
                <div className="flex items-center justify-between gap-2 px-1 pb-1.5 border-b border-white/[0.07] text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-rose-400" />
                    {globalSearchResults.isEmpty
                      ? 'Accesos rápidos y carpetas del panel'
                      : `${globalSearchResults.totalHits} resultados encontrados para "${globalAdminSearch.trim()}"`}
                  </span>
                  <button
                    type="button"
                    onClick={closeLupitaSearch}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cerrar (Esc)
                  </button>
                </div>

                {!globalSearchResults.isEmpty && globalSearchResults.totalHits === 0 && (
                  <div className="py-6 text-center space-y-1.5">
                    <p className="text-xs font-medium text-slate-300">
                      No se encontraron coincidencias para &quot;{globalAdminSearch.trim()}&quot;
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Prueba con un nombre de app (SS IPTV, TiviMate), usuario, paquete, canal (TNT Sports), película o sección.
                    </p>
                  </div>
                )}

                {globalSearchResults.sections.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Secciones y Acciones del Panel
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.sections.map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => handleSelectQuickNav(sec)}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-rose-600/20 border border-white/[0.06] hover:border-rose-500/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{sec.label}</p>
                            <p className="text-[11px] text-slate-400 truncate">{sec.subtitle}</p>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-white/5 text-slate-300 shrink-0">
                            Abrir
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.apps.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                      Carpeta Apps Compatibles ({globalSearchResults.apps.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.apps.map((app) => (
                        <button
                          key={app.id}
                          type="button"
                          onClick={() => {
                            setTab('apps_folder');
                            setAppsFolderGroup('all');
                            setAppsFolderDeviceFilter('');
                            setAppsFolderSearch(app.name);
                            setHighlightedFolderAppId(app.id);
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-emerald-600/15 border border-white/[0.06] hover:border-emerald-500/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{app.name}</p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {app.supportedPlatforms}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded shrink-0 ${
                              app.requiresCredentials === false
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-sky-500/20 text-sky-300'
                            }`}
                          >
                            {app.requiresCredentials === false ? 'Solo URL .M3U' : 'Xtream + M3U'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.clients.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
                      Clientes IPTV /lista ({globalSearchResults.clients.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.clients.map((cl) => (
                        <button
                          key={cl.id}
                          type="button"
                          onClick={() => {
                            setTab('iptv_lista');
                            setIptvClientSearch(cl.usuario);
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-cyan-600/15 border border-white/[0.06] hover:border-cyan-500/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {cl.usuario} · <span className="text-cyan-300">{cl.paquete}</span>
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono-tabular truncate">
                              Token: {cl.token}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded shrink-0 ${
                              cl.activo
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            {cl.activo ? 'Activo' : 'Bloqueado'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.users.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                      Usuarios y Demos ({globalSearchResults.users.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.users.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setSelectedAssignUserId(u.id);
                            if (u.isDemo) {
                              setTab('demos');
                              setExpandedDemoRowId(u.id);
                            } else {
                              setTab('users');
                              setUserStatusFilter('all');
                              setUserSearch(u.email || u.name);
                            }
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-sky-600/15 border border-white/[0.06] hover:border-sky-500/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {u.name} {u.isDemo ? '· Demo' : ''}
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {u.email}
                              {u.iptvCode ? ` · Código: ${u.iptvCode}` : ''}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded shrink-0 ${
                              u.serviceEnabled
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-amber-500/20 text-amber-300'
                            }`}
                          >
                            {u.serviceEnabled ? 'Activo' : 'Bloqueado'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.resellers.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                      Revendedores ({globalSearchResults.resellers.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.resellers.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            setTab('resellers');
                            setExpandedResellerId(r.id);
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-amber-600/15 border border-white/[0.06] hover:border-amber-500/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{r.name}</p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {r.email} · {r.resellerCredits ?? 0} créditos
                            </p>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0">
                            Revendedor
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.catalog.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-purple-400">
                      Canales, Películas, Series y Cuentos ({globalSearchResults.catalog.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.catalog.map((ch) => {
                        const isVod =
                          ch.mediaType === 'vod' || (ch.seasons && ch.seasons.length > 0);
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => {
                              if (isVod) {
                                setTab('vod_folder');
                                setVodSubtypeFilter('all');
                                setVodGenreFilter('');
                                setVodSearch(ch.name);
                              } else {
                                setTab('channels');
                                setChannelFolderFilter('all');
                                setChannelCategoryFilter('all');
                                setChannelRegionFilter('');
                                setChannelCountryFilter('');
                                setChannelSearch(ch.name);
                              }
                              closeLupitaSearch();
                            }}
                            className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-purple-600/15 border border-white/[0.06] hover:border-purple-500/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                #{ch.channelNumber} · {ch.name}
                              </p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {ch.genre || ch.category} · {ch.countryName || ch.countryCode}
                                {ch.durationLabel ? ` · ${ch.durationLabel}` : ''}
                              </p>
                            </div>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded shrink-0 ${
                                isVod
                                  ? 'bg-purple-500/20 text-purple-300'
                                  : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {isVod ? 'Carpeta VOD' : 'Canal TV'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {globalSearchResults.packages.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Paquetes Mundiales ({globalSearchResults.packages.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.packages.map((pkg) => (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => {
                            setTab('packages');
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-white/5 border border-white/[0.06] text-left flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{pkg.name}</p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {pkg.regionLabel} · {pkg.channelCount} señales
                            </p>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-white/5 text-slate-300 shrink-0">
                            Paquete
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.tickets.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-rose-400">
                      Tickets de Soporte ({globalSearchResults.tickets.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.tickets.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setTab('support');
                            setSupportSearch(t.channelName || t.userName);
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-rose-600/15 border border-white/[0.06] text-left flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {t.channelName} ({t.issueType})
                            </p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {t.userName} · {t.description}
                            </p>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 shrink-0">
                            {t.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {globalSearchResults.plugins.length > 0 && (
                  <div className="space-y-1">
                    <p className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Plugins ({globalSearchResults.plugins.length})
                    </p>
                    <div className="space-y-1">
                      {globalSearchResults.plugins.map((pl) => (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => {
                            setTab('plugins');
                            closeLupitaSearch();
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-[#0A0D12]/80 hover:bg-white/5 border border-white/[0.06] text-left flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{pl.name}</p>
                            <p className="text-[11px] text-slate-400 truncate">
                              {pl.pluginType} · {pl.description}
                            </p>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded bg-white/5 text-slate-300 shrink-0">
                            Plugin
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMobileSearchExpanded((v) => !v);
                setGlobalSearchOpen(true);
                window.setTimeout(() => globalSearchInputRef.current?.focus(), 30);
              }}
              aria-label="Abrir buscador Lupita del panel"
              className={`md:hidden min-h-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                mobileSearchExpanded || globalSearchOpen
                  ? 'bg-rose-600 border-rose-500 text-white'
                  : 'bg-[#0A0D12] border-white/15 text-slate-200 hover:bg-white/5'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span>Buscar</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('apps_folder')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                tab === 'apps_folder'
                  ? 'bg-violet-600 text-white'
                  : 'bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/35 text-violet-200'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Carpeta Apps</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('validator')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                tab === 'validator'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 text-emerald-200'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Validador M3U / HTML</span>
              <span className="md:hidden">Validador</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('users');
                setShowCreateUserForm(true);
                setShowQuickCreateResellerInUsers(false);
              }}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                tab === 'users' && showCreateUserForm
                  ? 'bg-sky-600 text-white'
                  : 'bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Crear Usuario</span>
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cerrar sesión</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-6 items-start">
        {/* Structured Left Sidebar Navigation */}
        <aside className="hidden lg:block sticky top-20 bg-[#121721] border border-white/[0.08] rounded-xl p-3 space-y-4">
          {(
            [
              {
                section: 'Gestión de Clientes',
                items: [
                  {
                    id: 'users' as AdminTab,
                    label: 'Usuarios y Planes',
                    badge:
                      totalRequestedPackagesCount > 0
                        ? String(totalRequestedPackagesCount)
                        : String(totalUsers),
                    Icon: Users,
                  },
                  {
                    id: 'user_channels' as AdminTab,
                    label: 'Carga por Usuario',
                    Icon: UserPlus,
                  },
                  {
                    id: 'demos' as AdminTab,
                    label: 'Demos TV / Móvil',
                    badge: activeDemosCount > 0 ? String(activeDemosCount) : undefined,
                    Icon: Clock,
                  },
                  {
                    id: 'resellers' as AdminTab,
                    label: 'Revendedores',
                    badge:
                      pendingResellerOrders.length > 0
                        ? `${pendingResellerOrders.length} ped.`
                        : String(resellers.length),
                    Icon: Store,
                  },
                ],
              },
              {
                section: 'Listas, Validador y Apps',
                items: [
                  {
                    id: 'validator' as AdminTab,
                    label: 'Validador M3U / HTML',
                    Icon: FileCode2,
                  },
                  {
                    id: 'iptv_lista' as AdminTab,
                    label: 'Clientes IPTV (/lista)',
                    badge: String(iptvClients.length),
                    Icon: Tv,
                  },
                  {
                    id: 'apps_folder' as AdminTab,
                    label: 'Carpeta Apps Compatibles',
                    badge: String(IPTV_SUPPORTED_APPS.length),
                    Icon: FolderOpen,
                  },
                  {
                    id: 'smart_tv' as AdminTab,
                    label: 'Apps Smart TV / Android',
                    Icon: Smartphone,
                  },
                ],
              },
              {
                section: 'Catálogo y Paquetes',
                items: [
                  {
                    id: 'packages' as AdminTab,
                    label: 'Paquetes Mundiales',
                    Icon: Globe,
                  },
                  {
                    id: 'vod_folder' as AdminTab,
                    label: 'Carpeta VOD Admin',
                    badge: adminVodSummary ? adminVodSummary.allVod.toLocaleString() : undefined,
                    Icon: Clapperboard,
                  },
                  {
                    id: 'channels' as AdminTab,
                    label: 'Catálogo Canales',
                    Icon: Film,
                  },
                ],
              },
              {
                section: 'Operaciones y Soporte',
                items: [
                  {
                    id: 'transfer' as AdminTab,
                    label: 'Transferencia',
                    Icon: ArrowRightLeft,
                  },
                  {
                    id: 'support' as AdminTab,
                    label: 'Soporte de Canales',
                    badge: openTicketsCount > 0 ? String(openTicketsCount) : undefined,
                    Icon: LifeBuoy,
                  },
                  {
                    id: 'plugins' as AdminTab,
                    label: 'Plugins y M3U',
                    Icon: Puzzle,
                  },
                  {
                    id: 'mailer' as AdminTab,
                    label: 'Correo SMTP',
                    Icon: Mail,
                  },
                ],
              },
            ] as Array<{
              section: string;
              items: Array<{
                id: AdminTab;
                label: string;
                badge?: string;
                Icon: React.ComponentType<{ className?: string }>;
              }>;
            }>
          ).map((group) => (
            <div key={group.section} className="space-y-1">
              <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {group.section}
              </p>
              <div className="space-y-0.5">
                {group.items.map(({ id, label, badge, Icon }) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTab(id)}
                      className={`w-full px-2.5 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? id === 'validator' || id === 'resellers'
                            ? 'bg-emerald-600 text-white'
                            : id === 'iptv_lista'
                              ? 'bg-cyan-600 text-white'
                              : id === 'apps_folder'
                                ? 'bg-violet-600 text-white'
                                : 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0 truncate">
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{label}</span>
                      </span>
                      {badge && (
                        <span
                          className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded shrink-0 ${
                            active
                              ? 'bg-black/25 text-white'
                              : 'bg-white/[0.07] text-slate-300'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        <main className="min-w-0 space-y-6">
          {/* Compact Mobile Tab Switcher */}
          <div className="lg:hidden flex items-center gap-1.5 p-1.5 bg-[#121721] border border-white/[0.08] rounded-xl overflow-x-auto">
            {(
              [
                ['users', 'Usuarios', Users],
                ['user_channels', 'Carga Usuario', UserPlus],
                ['validator', 'Validador M3U', FileCode2],
                ['iptv_lista', 'Clientes /lista', Tv],
                ['apps_folder', 'Carpeta Apps', FolderOpen],
                ['resellers', 'Revendedores', Store],
                ['smart_tv', 'Smart TV', Smartphone],
                ['demos', 'Demos', Clock],
                ['packages', 'Paquetes', Globe],
                ['vod_folder', 'Carpeta VOD', Clapperboard],
                ['channels', 'Catálogo', Film],
                ['support', 'Soporte', LifeBuoy],
                ['transfer', 'Transferencia', ArrowRightLeft],
                ['plugins', 'Plugins', Puzzle],
                ['mailer', 'Correo', Mail],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === id
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <p className="text-xs text-slate-400">Usuarios registrados</p>
              <p className="text-2xl font-semibold text-white font-mono-tabular">{totalUsers}</p>
            </div>
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <p className="text-xs text-slate-400">Servicios habilitados</p>
              <p className="text-2xl font-semibold text-emerald-400 font-mono-tabular">{activeUsers}</p>
            </div>
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <p className="text-xs text-slate-400">Pendientes de aprobación</p>
              <p className="text-2xl font-semibold text-amber-400 font-mono-tabular">{pendingUsers}</p>
            </div>
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-1">
              <p className="text-xs text-slate-400">Tickets soporte abiertos</p>
              <p className="text-2xl font-semibold text-rose-400 font-mono-tabular">{openTicketsCount}</p>
            </div>
          </div>

        {quotaBanner && (
          <div className="p-3.5 rounded-lg bg-amber-950/70 border border-amber-500/40 text-xs text-amber-100 space-y-2">
            <p className="font-medium text-amber-200">
              Cuota diaria gratuita de Firestore alcanzada (50,000 lecturas/día en Spark). Se restablece al día siguiente (medianoche hora del Pacífico).
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                href={FIRESTORE_UPGRADE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium"
              >
                Actualizar base de datos en Firebase Console
              </a>
              <a
                href={FIRESTORE_PRICING_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/15 text-amber-100"
              >
                Detalles de límites Spark / Enterprise
              </a>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-sm text-rose-200">
            {error}
          </div>
        )}

        {notice && (
          <div className="p-3.5 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-sm text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {recoveryPreview && (
          <div className="p-4 rounded-xl bg-[#121721] border border-emerald-500/30 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm font-medium text-white">
                Enlace de recuperación generado para {recoveryPreview.recipient}
              </p>
              <button
                type="button"
                onClick={() => setRecoveryPreview(null)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            <p className="text-xs text-slate-400">{recoveryPreview.info}</p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={recoveryPreview.resetUrl}
                className="flex-1 px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-slate-200 font-mono-tabular"
              />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(recoveryPreview.resetUrl);
                  setCopiedUrl(true);
                }}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Copiado' : 'Copiar enlace'}
              </button>
            </div>
          </div>
        )}

        {usersWithPendingRequests.length > 0 && (
          <section className="bg-[#121721] border border-amber-500/35 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h2 className="text-sm sm:text-base font-semibold text-white flex items-center gap-2">
                  <Send className="w-4 h-4 text-amber-400" />
                  Solicitudes de Paquetes Recibidas ({totalRequestedPackagesCount} paquetes por cargar)
                </h2>
                <p className="text-xs text-slate-400">
                  Cada paquete seleccionado por el usuario llega con su nombre por separado. Cárgalo aquí y aparecerá de inmediato en su panel.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {usersWithPendingRequests.map((reqUser) => {
                const reqPkgIds = reqUser.requestedPackages || [];
                const fallbackPlanPkg =
                  reqPkgIds.length === 0 && reqUser.requestedPlan
                    ? worldPackages.find((p) => p.planTier === reqUser.requestedPlan)
                    : null;
                const displayPkgIds =
                  reqPkgIds.length > 0
                    ? reqPkgIds
                    : fallbackPlanPkg
                      ? [fallbackPlanPkg.id]
                      : [];

                return (
                  <div
                    key={reqUser.id}
                    className="bg-[#0A0D12] border border-white/[0.08] rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{reqUser.name}</p>
                        <p className="text-xs text-slate-400 font-mono-tabular truncate">
                          {reqUser.email}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={verifyingPackagesM3u}
                          onClick={() =>
                            void handleVerifyPackagesM3u({ userId: reqUser.id, autoApprove: true })
                          }
                          className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Server className="w-3.5 h-3.5" />
                          {verifyingPackagesM3u ? 'Verificando...' : 'Verificar M3U & Aprobar OK'}
                        </button>
                        {displayPkgIds.length > 1 && (
                          <button
                            type="button"
                            disabled={approvingPkgKey === `${reqUser.id}:all`}
                            onClick={() => void handleApproveRequestedPlan(reqUser)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                          >
                            {approvingPkgKey === `${reqUser.id}:all`
                              ? 'Cargando...'
                              : `Cargar Todos (${displayPkgIds.length})`}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      {displayPkgIds.map((pid, idx) => {
                        const pkgObj = worldPackages.find((p) => p.id === pid);
                        const pkgKey = `${reqUser.id}:${pid}`;
                        const isLoadingThis = approvingPkgKey === pkgKey;
                        return (
                          <div
                            key={pid}
                            className="p-2.5 rounded-lg bg-[#121721] border border-white/[0.07] flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-amber-200 truncate">
                                {idx + 1}. {pkgObj?.name || pid}
                              </p>
                              {pkgObj && (
                                <p className="text-[11px] text-slate-400 truncate">
                                  {pkgObj.regionLabel} · {pkgObj.channelCount.toLocaleString()} señales
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={isLoadingThis}
                              onClick={() => void handleLoadSingleRequestedPackage(reqUser, pid)}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                            >
                              <Send className="w-3 h-3" />
                              {isLoadingThis ? 'Cargando...' : 'Cargar Paquete'}
                            </button>
                          </div>
                        );
                      })}
                      {displayPkgIds.length === 0 && reqUser.requestedPlan && (
                        <div className="p-2.5 rounded-lg bg-[#121721] border border-white/[0.07] flex items-center justify-between gap-3">
                          <span className="text-xs font-semibold text-amber-200">
                            {PLAN_DEFINITIONS[reqUser.requestedPlan].name}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleApproveRequestedPlan(reqUser)}
                            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white shrink-0 cursor-pointer"
                          >
                            Cargar Plan
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB A: CARGA DE CANALES POR USUARIO REGISTRADO */}
        {tab === 'user_channels' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-white">
                      Carga de Canales por Usuario Registrado
                    </h2>
                    <p className="text-xs text-slate-400">
                      Selecciona un usuario registrado o crea uno nuevo para cargarle paquetes o canales directamente a su pantalla y lista M3U Smart TV / Android.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('users');
                      setShowCreateUserForm(true);
                      setShowQuickCreateResellerInUsers(false);
                    }}
                    className="min-h-[34px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    + Crear Usuario
                  </button>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Usuario Registrado</label>
                  <select
                    value={selectedAssignUserId}
                    onChange={(e) => setSelectedAssignUserId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Seleccionar usuario...</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.email}) ·{' '}
                        {u.role === 'admin'
                          ? 'Admin'
                          : u.role === 'reseller'
                            ? 'Revendedor'
                            : PLAN_DEFINITIONS[u.planTier].shortName}{' '}
                        {u.serviceEnabled ? '· Activo' : '· Pendiente'}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedAssignUser && (
                  <div className="space-y-3">
                    {selectedAssignUser.iptvKey ? (
                      <IptvAppCredentialsBox
                        serverUrl={publicOrigin}
                        usuario={selectedAssignUser.iptvCode || selectedAssignUser.name}
                        token={selectedAssignUser.iptvKey}
                        appName={selectedAssignUser.demoApp || assignTargetApp}
                        onChangeAppName={setAssignTargetApp}
                        planName={PLAN_DEFINITIONS[selectedAssignUser.planTier].name}
                        adultEnabled={Boolean(selectedAssignUser.adultEnabled || selectedAssignUser.role === 'admin')}
                        expiresAt={selectedAssignUser.demoExpiresAt || selectedAssignUser.serviceExpiresAt || undefined}
                        accent="rose"
                        title={`Servidor Stream de ${selectedAssignUser.name} (Según App)`}
                      />
                    ) : (
                      <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06] text-xs text-slate-400">
                        Carga canales o un paquete para generar automáticamente Servidor, Usuario y Clave IPTV.
                      </div>
                    )}

                    {selectedAssignUser.requestedPackages &&
                      selectedAssignUser.requestedPackages.length > 0 && (
                        <div className="pt-2.5 mt-2 border-t border-white/[0.08] space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-semibold text-amber-300">
                              Paquetes solicitados por {selectedAssignUser.name} (por separado):
                            </p>
                            {selectedAssignUser.requestedPackages.length > 1 && (
                              <button
                                type="button"
                                disabled={approvingPkgKey === `${selectedAssignUser.id}:all`}
                                onClick={() => void handleApproveRequestedPlan(selectedAssignUser)}
                                className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white cursor-pointer"
                              >
                                Cargar Todos
                              </button>
                            )}
                          </div>
                          <div className="space-y-1.5">
                            {selectedAssignUser.requestedPackages.map((pid, idx) => {
                              const pkgObj = worldPackages.find((p) => p.id === pid);
                              const isLoadingThis =
                                approvingPkgKey === `${selectedAssignUser.id}:${pid}`;
                              return (
                                <div
                                  key={pid}
                                  className="p-2 rounded-lg bg-[#121721] border border-amber-500/25 flex items-center justify-between gap-2"
                                >
                                  <span className="text-[11px] text-white font-medium truncate">
                                    {idx + 1}. {pkgObj?.name || pid}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isLoadingThis}
                                    onClick={() =>
                                      void handleLoadSingleRequestedPackage(
                                        selectedAssignUser,
                                        pid
                                      )
                                    }
                                    className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-[11px] font-medium text-white shrink-0 cursor-pointer"
                                  >
                                    {isLoadingThis ? 'Cargando...' : 'Cargar'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {selectedAssignUser && (
                  <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-emerald-500/30 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-white">
                          Cargar y Activar Plan Rápido
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Plan actual:{' '}
                          <span className="text-emerald-300 font-medium">
                            {PLAN_DEFINITIONS[selectedAssignUser.planTier].shortName}
                          </span>{' '}
                          ·{' '}
                          <span className="font-mono-tabular text-slate-300">
                            {(selectedAssignUser.activeChannelsCount ?? userAssignedTotalCount).toLocaleString()} señales
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleDownloadUserPlanHtml(
                            planTierToClientePaquete(selectedAssignUser.planTier),
                            selectedAssignUser.name,
                            selectedAssignUser.iptvKey
                              ? `${publicOrigin}/${planTierToListaSlug(selectedAssignUser.planTier)}.m3u?usuario=${encodeURIComponent(selectedAssignUser.iptvCode || selectedAssignUser.name)}&token=${encodeURIComponent(selectedAssignUser.iptvKey)}`
                              : undefined
                          )
                        }
                        className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/35 text-[11px] font-medium text-sky-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <FileCode2 className="w-3 h-3" />
                        Descargar HTML
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          { label: 'Standar', tier: 'basico' as PlanTier, adult: false },
                          { label: 'Clásico', tier: 'estandar' as PlanTier, adult: false },
                          { label: 'Premium', tier: 'full_futbol' as PlanTier, adult: false },
                          { label: 'Premium +18', tier: 'vip_total' as PlanTier, adult: true },
                        ] as const
                      ).map((opt) => {
                        const isActivePlan =
                          selectedAssignUser.serviceEnabled &&
                          selectedAssignUser.planTier === opt.tier;
                        return (
                          <button
                            key={opt.tier}
                            type="button"
                            disabled={changingPlanUserId === selectedAssignUser.id}
                            onClick={() =>
                              void handleQuickLoadUserPlan(selectedAssignUser, opt.tier, opt.adult)
                            }
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                              isActivePlan
                                ? 'bg-emerald-600 text-white border-emerald-500'
                                : 'bg-[#121721] text-slate-200 border-white/10 hover:border-emerald-500/40'
                            }`}
                          >
                            {changingPlanUserId === selectedAssignUser.id ? '...' : opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {selectedAssignUser.iptvKey && (
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenValidatorWithUrl(
                            `${publicOrigin}/${planTierToListaSlug(selectedAssignUser.planTier)}.m3u?usuario=${encodeURIComponent(selectedAssignUser.iptvCode || selectedAssignUser.name)}&token=${encodeURIComponent(selectedAssignUser.iptvKey || '')}`
                          )
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/35 text-[11px] font-medium text-emerald-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Activity className="w-3.5 h-3.5" />
                        Validar M3U / M8U y Descargar Video de este Usuario
                      </button>
                    )}
                  </div>
                )}

                {/* User's Paired Android / Smart TV IPTV Apps */}
                <div className="space-y-2.5 pt-2 border-t border-white/[0.08]">
                  <h3 className="text-xs font-semibold text-white">
                    Apps IPTV Conectadas (Android / Smart TV) ({userDevices.length})
                  </h3>
                  {userDevices.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      El usuario aún no ha vinculado dispositivos en Smart TV / Android M3U.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {userDevices.map((dev) => (
                        <div
                          key={dev.id}
                          className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              {dev.deviceName} · <span className="text-emerald-300">{dev.appName}</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {dev.brand} {dev.deviceIdentifier ? `· ${dev.deviceIdentifier}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={syncingUserDeviceId === dev.id}
                            onClick={() => void handleAdminSyncDevice(dev.id)}
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white shrink-0 cursor-pointer"
                          >
                            {syncingUserDeviceId === dev.id ? 'Enviando...' : 'Enviar Canales'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-white">
                      Canales Cargados Actualmente ({userAssignedTotalCount.toLocaleString()})
                    </h3>
                    {userAssignedTotalCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearAllAssignedChannels()}
                        className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 text-[11px] font-medium text-rose-200 cursor-pointer"
                      >
                        Bloquear Todos
                      </button>
                    )}
                  </div>
                  {loadingUserChannels ? (
                    <p className="text-xs text-slate-400">Cargando lista del usuario...</p>
                  ) : userAssignedTotalCount === 0 ? (
                    <p className="text-xs text-slate-500">
                      Todos los canales están bloqueados para este usuario hasta que Administración le cargue canales o paquetes.
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                      {userAssignedChannels.slice(0, 100).map((ch) => (
                        <div
                          key={ch.id}
                          className="px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/[0.06] flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-white truncate">
                              CH {ch.channelNumber} · {ch.name}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {ch.countryCode} · {ch.genre || ch.sourceLabel || ch.category}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveAssignedChannel(ch.id)}
                            className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer shrink-0"
                            aria-label={`Quitar ${ch.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      {userAssignedTotalCount > 100 && (
                        <p className="text-[11px] text-slate-500 text-center py-1">
                          Mostrando 100 de {userAssignedTotalCount.toLocaleString()} canales asignados.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-white">
                  Cargar Paquete, Género, País o Catálogo Completo al Usuario
                </h3>
                <p className="text-xs text-slate-400">
                  Carga paquetes (Standar {catalogSummary.estLive} TV, Clásico {catalogSummary.clsLive} TV, Premium {catalogSummary.prmLive} TV + {catalogSummary.moviesCount} Pelís/Cuentos + {catalogSummary.musicVideosCount} Videos Musicales + {catalogSummary.seriesCount} Series y Extra Adultos +18 pago aparte), filtra por género/país o envía canales específicos ({adminTotalCatalogCount.toLocaleString()} señales).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Cargar Paquete</label>
                  <select
                    value={assignPackageId}
                    onChange={(e) => setAssignPackageId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Ningún paquete --</option>
                    {worldPackages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.channelCount.toLocaleString()} ch)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Cargar por Género</label>
                  <select
                    value={assignGenre}
                    onChange={(e) => setAssignGenre(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Todos / Ninguno --</option>
                    {CHANNEL_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Filtrar por Región</label>
                  <select
                    value={assignRegion}
                    onChange={(e) => {
                      const nextReg = e.target.value;
                      setAssignRegion(nextReg);
                      if (
                        nextReg &&
                        assignCountry &&
                        !COUNTRIES.some((c) => c.code === assignCountry && c.region === nextReg)
                      ) {
                        setAssignCountry('');
                      }
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Todas las regiones --</option>
                    {REGION_ORDER.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Cargar por País ({assignRegionCountries.length} Países)
                  </label>
                  <select
                    value={assignCountry}
                    onChange={(e) => setAssignCountry(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Todos / Ninguno --</option>
                    {assignRegionCountries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                <label className="flex items-center gap-2 text-xs text-emerald-300 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assignAllCatalog}
                    onChange={(e) => setAssignAllCatalog(e.target.checked)}
                    className="accent-emerald-500 w-4 h-4"
                  />
                  Cargar Catálogo Mundial Completo (+{adminTotalCatalogCount.toLocaleString()} Canales · Trad. Español)
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableServiceOnAssign}
                    onChange={(e) => setEnableServiceOnAssign(e.target.checked)}
                    className="accent-rose-600 w-4 h-4"
                  />
                  Habilitar servicio automáticamente
                </label>
              </div>

              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={assignChannelSearch}
                    onChange={(e) => setAssignChannelSearch(e.target.value)}
                    placeholder="O marca canales individuales (ej. América TV, Chilevisión, Cartoon Network, TNT, Estrenos)..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  />
                </div>

                <div className="max-h-64 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-lg bg-[#0A0D12] border border-white/[0.06]">
                  {assignCatalogFiltered.slice(0, 80).map((ch) => {
                    const checked = Boolean(selectedChannelIds[ch.id]);
                    return (
                      <label
                        key={ch.id}
                        className={`px-2.5 py-2 rounded-lg border text-xs flex items-center gap-2 cursor-pointer transition-colors ${
                          checked
                            ? 'bg-rose-600/15 border-rose-500/40 text-white'
                            : 'bg-[#121721] border-white/[0.05] text-slate-300 hover:border-white/15'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedChannelIds((prev) => ({
                              ...prev,
                              [ch.id]: e.target.checked,
                            }))
                          }
                          className="accent-rose-600"
                        />
                        <span className="truncate flex-1">
                          {ch.name}{' '}
                          <span className="text-[10px] text-slate-400">
                            ({ch.countryCode} · {ch.genre || ch.category})
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                disabled={assigningUserChannels || !selectedAssignUserId}
                onClick={() => void handleAssignChannelsToUser()}
                className="w-full min-h-[42px] px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {assigningUserChannels
                  ? 'Cargando canales...'
                  : 'Cargar Canales al Usuario y Sincronizar Apps IPTV'}
              </button>
            </div>
          </div>
        )}

        {/* TAB CARPETA DE APLICACIONES COMPATIBLES CON EL SERVIDOR */}
        {tab === 'apps_folder' && (
          <div className="space-y-5">
            <section className="bg-[#121721] border border-violet-500/30 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/40 flex items-center justify-center text-violet-300 shrink-0">
                    <FolderOpen className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-white">
                      Carpeta de Aplicaciones Compatibles con el Servidor
                    </h2>
                    <p className="text-xs text-slate-400">
                      Directorio completo de apps para Smart TV, Android, iPhone, Fire TV, Roku y PC organizadas por carpeta según método de ingreso (Solo URL .M3U sin usuario/clave vs Xtream API) y rutas activas del servidor.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono-tabular px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-violet-500/30 text-violet-200 self-start sm:self-auto shrink-0">
                  {IPTV_SUPPORTED_APPS.length} aplicaciones compatibles
                </span>
              </div>

              {/* Subcarpetas por método de conexión */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                {(
                  [
                    {
                      key: 'all' as const,
                      label: 'Todas las Apps',
                      sub: 'Smart TV, Móvil, TV Box y PC',
                      count: appsFolderCounts.all,
                      icon: <FolderOpen className="w-4 h-4 text-violet-400" />,
                      accent: 'border-violet-500 bg-violet-600/15 text-white',
                    },
                    {
                      key: 'm3u_no_pass' as const,
                      label: 'Sin Usuario ni Clave',
                      sub: 'SS IPTV, OTTPlayer, SIPTV, IBO, Flix...',
                      count: appsFolderCounts.m3uNoPass,
                      icon: <Link2 className="w-4 h-4 text-emerald-400" />,
                      accent: 'border-emerald-500 bg-emerald-600/15 text-white',
                    },
                    {
                      key: 'xtream_api' as const,
                      label: 'Xtream Codes API',
                      sub: 'Smarters, TiviMate, Televizo, XCIPTV...',
                      count: appsFolderCounts.xtreamApi,
                      icon: <Server className="w-4 h-4 text-sky-400" />,
                      accent: 'border-sky-500 bg-sky-600/15 text-white',
                    },
                    {
                      key: 'pc_web_player' as const,
                      label: 'PC / Mac / Web PWA',
                      sub: 'VLC, Kodi, PotPlayer, Navegador',
                      count: appsFolderCounts.pcWeb,
                      icon: <Tv className="w-4 h-4 text-amber-400" />,
                      accent: 'border-amber-500 bg-amber-600/15 text-white',
                    },
                  ] as const
                ).map((folder) => {
                  const active = appsFolderGroup === folder.key;
                  return (
                    <button
                      key={folder.key}
                      type="button"
                      onClick={() => {
                        setAppsFolderGroup(folder.key);
                        setHighlightedFolderAppId(null);
                      }}
                      className={`min-h-[74px] p-3 rounded-lg border text-left transition-colors flex flex-col justify-between gap-1.5 cursor-pointer ${
                        active
                          ? folder.accent
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        {folder.icon}
                        <span className="font-mono-tabular text-sm font-semibold text-white">
                          {folder.count}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{folder.label}</p>
                        <p className="text-[11px] text-slate-400 truncate">{folder.sub}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Filtro por Plataforma + Buscador de Carpeta Apps */}
              <div className="pt-2 border-t border-white/[0.07] space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    '',
                    'Samsung',
                    'LG',
                    'Android TV',
                    'Android Móvil',
                    'iPhone / Apple',
                    'Hisense / Roku',
                    'Fire TV',
                    'PC / Mac',
                  ].map((plat) => (
                    <button
                      key={plat || 'all-platforms'}
                      type="button"
                      onClick={() => setAppsFolderDeviceFilter(plat)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                        appsFolderDeviceFilter === plat
                          ? 'bg-violet-600 border-violet-500 text-white'
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      {plat || 'Todas las Plataformas'}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={appsFolderSearch}
                      onChange={(e) => {
                        setAppsFolderSearch(e.target.value);
                        setHighlightedFolderAppId(null);
                      }}
                      placeholder="Buscar app, TV Samsung/LG, protocolo (SS IPTV, Xtream, .M3U)..."
                      className="w-full min-h-[40px] pl-10 pr-8 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                    />
                    {appsFolderSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setAppsFolderSearch('');
                          setHighlightedFolderAppId(null);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        aria-label="Limpiar filtro de apps"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div>
                    <select
                      value={appsFolderSelectedClientKey}
                      onChange={(e) => setAppsFolderSelectedClientKey(e.target.value)}
                      aria-label="Seleccionar cliente o demo para previsualizar enlaces en cada app"
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="">
                        Previsualizar enlaces con: {appsFolderSelectedAccount.label}
                      </option>
                      {iptvClients.map((cl) => (
                        <option key={`lista:${cl.id}`} value={`lista:${cl.id}`}>
                          Cliente /lista: {cl.usuario} ({cl.paquete}) {cl.activo ? '' : '· Bloqueado'}
                        </option>
                      ))}
                      {users
                        .filter((u) => u.role !== 'admin')
                        .map((u) => (
                          <option key={`user:${u.id}`} value={`user:${u.id}`}>
                            Usuario{u.isDemo ? ' Demo' : ''}: {u.name} ({u.iptvCode || u.email})
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              </div>
            </section>

            {/* Carpeta de Rutas Activas del Servidor */}
            <section className="bg-[#121721] border border-cyan-500/25 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Server className="w-4 h-4 text-cyan-400" />
                    Rutas Compatibles del Servidor ({publicOrigin})
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Todas estas rutas responden en tu servidor propio con soporte directo para M3U, M8U, M3U8, Xtream Codes y XMLTV EPG.
                  </p>
                </div>
                {isPreviewHost() && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="url"
                      value={serverOriginDraft}
                      onChange={(e) => setServerOriginDraft(e.target.value)}
                      placeholder="http://ais-pre-...run.app o http://tv.tu-dominio.com"
                      className="min-w-[200px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/15 text-[11px] text-white font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          const saved = setPublicServerOrigin(serverOriginDraft);
                          setPublicOrigin(saved);
                          setNotice(
                            serverOriginDraft.trim()
                              ? `Enlaces de Apps actualizados al servidor: ${saved}`
                              : 'Dominio del servidor restablecido al dominio actual.'
                          );
                        } catch {
                          setError('Ingresa una URL válida del servidor (ej. http://tv.tu-dominio.com).');
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      Aplicar Dominio
                    </button>
                  </div>
                )}
              </div>

              {(() => {
                const u = encodeURIComponent(appsFolderSelectedAccount.usuario);
                const t = encodeURIComponent(appsFolderSelectedAccount.clave);
                const slug = appsFolderSelectedAccount.pkgSlug;
                const endpointRows = [
                  {
                    id: 'ep-m3u',
                    badge: 'M3U Paquete (SS IPTV / SIPTV)',
                    url: `${publicOrigin}/${slug}.m3u?usuario=${u}&token=${t}`,
                  },
                  {
                    id: 'ep-m8u',
                    badge: 'M8U (Reproductores M8U)',
                    url: `${publicOrigin}/${slug}.m8u?usuario=${u}&token=${t}`,
                  },
                  {
                    id: 'ep-lista',
                    badge: 'Lista Universal (/lista.m3u)',
                    url: `${publicOrigin}/lista.m3u?usuario=${u}&token=${t}`,
                  },
                  {
                    id: 'ep-m3u8',
                    badge: 'HLS M3U8 (VLC / Apple / Android)',
                    url: `${publicOrigin}/lista.m3u8?usuario=${u}&token=${t}`,
                  },
                  {
                    id: 'ep-xtream',
                    badge: 'Xtream API (Smarters / TiviMate / XCIPTV)',
                    url: `${publicOrigin}/player_api.php?username=${u}&password=${t}`,
                  },
                  {
                    id: 'ep-xmltv',
                    badge: 'Guía EPG XMLTV',
                    url: `${publicOrigin}/xmltv.php?username=${u}&password=${t}`,
                  },
                ];
                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                    {endpointRows.map((row) => (
                      <div
                        key={row.id}
                        className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/[0.07] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="block text-[10px] font-semibold text-cyan-300 truncate">
                            {row.badge}
                          </span>
                          <code className="block text-[11px] text-slate-300 font-mono-tabular truncate">
                            {row.url}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyTvValue(row.id, row.url)}
                          className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {copiedTvKey === row.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          Copiar
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </section>

            {/* Grid de Aplicaciones dentro de la Carpeta */}
            {filteredAppsFolderList.length === 0 ? (
              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-10 text-center space-y-2">
                <p className="text-sm font-medium text-slate-300">
                  No hay aplicaciones que coincidan con el filtro actual.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setAppsFolderGroup('all');
                    setAppsFolderDeviceFilter('');
                    setAppsFolderSearch('');
                    setHighlightedFolderAppId(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-xs font-medium text-white cursor-pointer"
                >
                  Mostrar las {IPTV_SUPPORTED_APPS.length} aplicaciones
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredAppsFolderList.map((app) => {
                  const needsCreds = app.requiresCredentials ?? app.protocol === 'Xtream + M3U';
                  const isHighlighted = highlightedFolderAppId === app.id;
                  const uEnc = encodeURIComponent(appsFolderSelectedAccount.usuario);
                  const tEnc = encodeURIComponent(appsFolderSelectedAccount.clave);
                  const appM3uUrl = `${publicOrigin}/${appsFolderSelectedAccount.pkgSlug}.m3u?usuario=${uEnc}&token=${tEnc}`;
                  const appXmltvUrl = `${publicOrigin}/xmltv.php?username=${uEnc}&password=${tEnc}`;
                  const readyAccessText = needsCreds
                    ? `📺 GlobalVision TV · ${app.name}\n🌐 Servidor / Portal: ${publicOrigin}\n👤 Usuario: ${appsFolderSelectedAccount.usuario}\n🔑 Contraseña / Clave: ${appsFolderSelectedAccount.clave}\n🔗 URL M3U respaldo: ${appM3uUrl}\n🗓️ EPG XMLTV: ${appXmltvUrl}`
                    : `📺 GlobalVision TV · ${app.name} (Sin usuario ni contraseña)\n${app.portalUrl ? `🌐 Portal web de carga: ${app.portalUrl}\n` : ''}🔗 Pega esta URL .M3U directamente:\n${appM3uUrl}\n🗓️ EPG XMLTV:\n${appXmltvUrl}`;

                  return (
                    <div
                      key={app.id}
                      className={`bg-[#121721] rounded-xl p-4 flex flex-col justify-between gap-3 border transition-colors ${
                        isHighlighted
                          ? 'border-violet-400 ring-1 ring-violet-400/50'
                          : 'border-white/[0.08] hover:border-white/20'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-white truncate">
                              {app.name}
                            </h3>
                            <p className="text-[11px] text-slate-400 truncate">
                              {app.supportedPlatforms}
                            </p>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap shrink-0 ${
                              needsCreds
                                ? 'bg-sky-500/15 border-sky-500/35 text-sky-200'
                                : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                            }`}
                          >
                            {needsCreds ? 'Xtream User/Clave' : 'Sin Clave · Solo URL'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          {(app.formats || ['M3U']).map((fmt) => (
                            <span
                              key={fmt}
                              className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[10px] font-mono-tabular text-slate-300"
                            >
                              {fmt}
                            </span>
                          ))}
                          {(app.deviceTags || []).map((tag) => (
                            <span
                              key={tag}
                              className="px-1.5 py-0.5 rounded bg-violet-500/10 text-[10px] text-violet-200"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>

                        {app.portalUrl && (
                          <div className="p-2 rounded-lg bg-[#0A0D12] border border-white/[0.07] flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-400 truncate">
                              Portal:{' '}
                              <span className="text-cyan-300 font-mono-tabular">
                                {app.portalUrl.replace(/^https?:\/\//, '')}
                              </span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => copyTvValue(`portal-${app.id}`, app.portalUrl || '')}
                                className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
                              >
                                {copiedTvKey === `portal-${app.id}` ? 'Copiado' : 'Copiar'}
                              </button>
                              <a
                                href={app.portalUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 rounded bg-white/5 hover:bg-white/10 text-cyan-300"
                                title={`Abrir ${app.portalUrl}`}
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          </div>
                        )}

                        <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-300 leading-relaxed">
                          {app.steps.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ol>
                      </div>

                      <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyTvValue(`folder-app-${app.id}`, readyAccessText)}
                          className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedTvKey === `folder-app-${app.id}` ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedTvKey === `folder-app-${app.id}`
                            ? 'Acceso Copiado'
                            : 'Copiar Acceso + Guía'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTvAppName(app.name);
                            setTab('smart_tv');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-[11px] text-slate-200 cursor-pointer"
                        >
                          Cargar TV
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDemoApp(app.name);
                            setTab('demos');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] text-amber-200 cursor-pointer"
                        >
                          Crear Demo
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB SMART TV / ANDROID APPS & VALIDATOR */}
        {tab === 'smart_tv' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Client selector + Valid URLs + Live URL Validator */}
              <div className="lg:col-span-5 space-y-4">
                <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-semibold text-white flex items-center gap-2">
                      <Link2 className="w-4 h-4 text-rose-400" />
                      URLs Válidas para Apps Smart TV y Celular
                    </h2>
                    <p className="text-xs text-slate-400">
                      Genera URLs reales verificadas (#EXTM3U / M3U8 / XMLTV / Xtream) para SS IPTV, IPTV Smarters Pro, TiviMate, Televizo, OTTPlayer, Smart IPTV y Set IPTV en todas las marcas.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Cliente o Demo Destino
                    </label>
                    <select
                      value={selectedAssignUserId}
                      onChange={(e) => setSelectedAssignUserId(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="">Seleccionar cliente...</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.email}) · {u.serviceEnabled ? 'Activo' : 'Pendiente'}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedAssignUser && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">País</label>
                          <select
                            value={tvFilterCountry}
                            onChange={(e) => setTvFilterCountry(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                          >
                            <option value="">Todos (40 Países)</option>
                            {COUNTRIES.map((c) => (
                              <option key={c.code} value={c.code}>
                                {c.flag} {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Género</label>
                          <select
                            value={tvFilterGenre}
                            onChange={(e) => setTvFilterGenre(e.target.value)}
                            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                          >
                            <option value="">Todos</option>
                            {CHANNEL_GENRES.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Señal</label>
                          <select
                            value={tvFilterFormat}
                            onChange={(e) =>
                              setTvFilterFormat(e.target.value as 'direct' | 'proxy' | 'server')
                            }
                            className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                          >
                            <option value="server">
                              Conectado al Servidor (Relay + Pro Anti-Cortes)
                            </option>
                            <option value="proxy">Relay Proxy Anti-Cortes</option>
                            <option value="direct">Directo HLS</option>
                          </select>
                        </div>
                      </div>

                      {(() => {
                        const assignUsuario = selectedAssignUser.iptvCode || selectedAssignUser.name;
                        const assignToken = selectedAssignUser.iptvKey || '';
                        const assignPkg =
                          selectedAssignUser.planTier === 'full_futbol' ||
                          selectedAssignUser.planTier === 'vip_total'
                            ? 'Premium'
                            : selectedAssignUser.planTier === 'estandar'
                              ? 'Clasico'
                              : 'Standar';
                        const assignSlug =
                          assignPkg === 'Premium'
                            ? 'premium'
                            : assignPkg === 'Clasico'
                              ? 'clasico'
                              : 'standar';
                        const httpOrigin = toIptvHttp8080Origin(publicOrigin || origin);
                        const params = new URLSearchParams();
                        params.set('usuario', assignUsuario);
                        params.set('token', assignToken);
                        if (tvFilterFormat === 'server' || tvFilterFormat === 'proxy') {
                          params.set('format', tvFilterFormat);
                        }
                        if (tvFilterCountry) params.set('country', tvFilterCountry);
                        if (tvFilterGenre) params.set('genre', tvFilterGenre);
                        const qs = params.toString();
                        const validM3u = `${httpOrigin}/${assignSlug}.m3u?${qs}`;
                        const validM8u = `${httpOrigin}/${assignSlug}.m8u?${qs}`;
                        const validM3u8 = `${httpOrigin}/lista.m3u8?${qs}`;
                        const validXmltv = `${httpOrigin}/xmltv.php?username=${encodeURIComponent(assignUsuario)}&password=${encodeURIComponent(assignToken)}`;
                        const assignExpired =
                          selectedAssignUser.role !== 'admin' &&
                          (!selectedAssignUser.serviceEnabled ||
                            Boolean(
                              selectedAssignUser.demoExpiresAt &&
                                Date.parse(selectedAssignUser.demoExpiresAt) <= Date.now()
                            ) ||
                            Boolean(
                              selectedAssignUser.serviceExpiresAt &&
                                Date.parse(selectedAssignUser.serviceExpiresAt) <= Date.now()
                            ));

                        return (
                          <div className="space-y-3 pt-1">
                            <div className="p-3 rounded-lg bg-[#0A0D12] border border-white/10 space-y-2 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">URL del Servidor (HTTP):</span>
                                <button
                                  type="button"
                                  onClick={() => copyTvValue('srv', httpOrigin)}
                                  className="text-slate-200 hover:text-white font-mono-tabular inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <span className="truncate max-w-[220px]">{httpOrigin}</span>
                                  {copiedTvKey === 'srv' ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">Usuario / Código TV:</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyTvValue('code', selectedAssignUser.iptvCode || '')
                                  }
                                  className="text-emerald-300 font-semibold font-mono-tabular inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <span>{selectedAssignUser.iptvCode || '—'}</span>
                                  {copiedTvKey === 'code' ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">Contraseña / Clave IPTV:</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    copyTvValue('key', selectedAssignUser.iptvKey || '')
                                  }
                                  className="text-amber-300 font-mono-tabular inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <span className="truncate max-w-[170px]">
                                    {selectedAssignUser.iptvKey || '—'}
                                  </span>
                                  {copiedTvKey === 'key' ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={assignExpired}
                                onClick={() =>
                                  void handleDownloadPlaylistFile(
                                    validM3u,
                                    `globalvision-${selectedAssignUser.iptvCode || 'tv'}.m3u`
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Descargar .M3U Válido
                              </button>
                              <button
                                type="button"
                                disabled={assignExpired}
                                onClick={() =>
                                  void handleDownloadPlaylistFile(
                                    validM3u8,
                                    `globalvision-${selectedAssignUser.iptvCode || 'tv'}.m3u8`
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg border border-white/15 hover:bg-white/5 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Descargar .M3U8 HLS
                              </button>
                              <button
                                type="button"
                                disabled={assignExpired}
                                onClick={() => void handleCopyPlaylistContent(validM3u, 'm3u-raw')}
                                className="px-3 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedTvKey === 'm3u-raw' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                Copiar #EXTM3U
                              </button>
                            </div>

                            <div className="p-2.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-[11px] text-cyan-100 space-y-2">
                              <p className="leading-relaxed">
                                <strong>SS IPTV, SmartOne IPTV, Smart IPTV y OTTPlayer:</strong> usan protocolo <strong>http://</strong> directo al servidor. Pega directamente la URL <strong>.M3U / .M8U</strong> o usa <strong>&quot;Descargar .M3U Válido&quot;</strong>.
                              </p>
                              {isPreviewHost() && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-slate-300">Dominio público del servidor:</span>
                                  <input
                                    type="url"
                                    value={serverOriginDraft}
                                    onChange={(e) => setServerOriginDraft(e.target.value)}
                                    placeholder="http://ais-pre-...run.app o http://tv.tu-dominio.com"
                                    className="flex-1 min-w-[190px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/15 text-[11px] text-white font-mono-tabular"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      try {
                                        const saved = setPublicServerOrigin(serverOriginDraft);
                                        setPublicOrigin(saved);
                                        setNotice(
                                          serverOriginDraft.trim()
                                            ? `Enlaces M3U actualizados al servidor: ${saved}`
                                            : 'Dominio del servidor restablecido al origen actual.'
                                        );
                                      } catch {
                                        setError('Ingresa una URL válida del servidor (ej. http://tv.tu-dominio.com).');
                                      }
                                    }}
                                    className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-[11px] font-semibold text-white cursor-pointer"
                                  >
                                    Guardar Dominio
                                  </button>
                                </div>
                              )}
                            </div>

                            {(
                              [
                                ['m3u', `URL M3U HTTP (${assignPkg} · SS IPTV / SmartOne IPTV)`, validM3u],
                                [
                                  'm8u',
                                  `URL M8U HTTP (${assignPkg} · Reproductores M8U / Smart TV)`,
                                  validM8u,
                                ],
                                ['m3u8', 'URL M3U8 HLS (VLC / LG / Android / Apple TV)', validM3u8],
                                ['xmltv', 'URL Guía EPG XMLTV (TiviMate / Smarters / Kodi)', validXmltv],
                              ] as const
                            ).map(([id, label, link]) => (
                              <div key={id} className="space-y-1">
                                <label className="block text-[11px] text-slate-400">{label}</label>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    readOnly
                                    value={assignExpired ? 'CUENTA VENCIDA / INACTIVA — SEÑAL CORTADA' : link}
                                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-[11px] text-slate-200 font-mono-tabular"
                                  />
                                  <button
                                    type="button"
                                    disabled={assignExpired}
                                    onClick={() => copyTvValue(id, link)}
                                    className="px-2.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] text-white inline-flex items-center gap-1 cursor-pointer shrink-0"
                                  >
                                    {copiedTvKey === id ? (
                                      <Check className="w-3 h-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    Copiar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleValidateIptvUrl(link)}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 text-[11px] text-emerald-200 cursor-pointer shrink-0"
                                  >
                                    Probar
                                  </button>
                                </div>
                              </div>
                            ))}

                            <PackageUrlsMatrix
                              serverUrl={httpOrigin}
                              usuario={selectedAssignUser.iptvCode || selectedAssignUser.name}
                              token={selectedAssignUser.iptvKey || ''}
                              highlightPaquete={
                                selectedAssignUser.planTier === 'full_futbol' ||
                                selectedAssignUser.planTier === 'vip_total'
                                  ? 'Premium'
                                  : selectedAssignUser.planTier === 'estandar'
                                    ? 'Clasico'
                                    : 'Standar'
                              }
                              adultEnabled={Boolean(selectedAssignUser.adultEnabled || selectedAssignUser.role === 'admin')}
                              expired={assignExpired}
                              compact
                              onDownload={(u, f) => void handleDownloadPlaylistFile(u, f)}
                            />
                          </div>
                        );
                      })()}
                    </>
                  )}
                </div>

                {/* Live URL Validator Card */}
                <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Activity className="w-4 h-4 text-emerald-400" />
                      Validador de URL IPTV / M3U / M3U8 / XMLTV en Vivo
                    </h3>
                    <p className="text-xs text-slate-400">
                      Comprueba si cualquier URL responde HTTP 200 con formato #EXTM3U / #EXT-X HLS válido y si un Smart TV externo puede leerla sin bloqueo.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={urlToValidate}
                      onChange={(e) => setUrlToValidate(e.target.value)}
                      placeholder="https://.../playlist.m3u8 o https://.../lista.m3u?usuario=..."
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                    />
                    <button
                      type="button"
                      disabled={validatingUrl}
                      onClick={() => void handleValidateIptvUrl()}
                      className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer shrink-0"
                    >
                      {validatingUrl ? 'Validando...' : 'Validar URL'}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">Probar señales públicas .m3u8 listas para Smart TV:</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleValidateIptvUrl('https://stream.ads.ottera.tv/playlist.m3u8?network_id=2153')
                      }
                      className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-slate-200 border border-white/10 cursor-pointer"
                    >
                      Runtime Español Cine (.m3u8)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleValidateIptvUrl(
                          'https://37b4c228.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmFrdXRlblRWLWZyX0ZJRkFQbHVzRnJlbmNoX0hMUw/playlist.m3u8'
                        )
                      }
                      className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[11px] text-slate-200 border border-white/10 cursor-pointer"
                    >
                      FIFA+ Live TV (.m3u8)
                    </button>
                  </div>
                  {urlValidationResult && (
                    <div className="space-y-2">
                      <div
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          urlValidationResult.ok
                            ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                            : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold">
                            {urlValidationResult.ok
                              ? `URL Válida (HTTP ${urlValidationResult.statusCode}) · ${urlValidationResult.latencyMs} ms`
                              : `URL con error (HTTP ${urlValidationResult.statusCode || 0})`}
                          </p>
                          {urlValidationResult.serverConnected && (
                            <span className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-[10px] font-semibold text-cyan-200">
                              {urlValidationResult.packagesOk
                                ? 'OK · Servidor Conectado'
                                : 'Servidor Conectado'}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] opacity-90">
                          {urlValidationResult.isHlsStream && !urlValidationResult.isValidM3u
                            ? `Stream HLS .m3u8 verificado · ${urlValidationResult.channelCount.toLocaleString()} variantes/señales`
                            : urlValidationResult.isValidM3u
                              ? `${urlValidationResult.isHlsStream ? 'Formato #EXTM3U / HLS .m3u8 verificado' : 'Formato #EXTM3U verificado'} · ${urlValidationResult.channelCount.toLocaleString()} señales detectadas`
                              : urlValidationResult.isXmltv
                                ? `Formato XMLTV EPG verificado · ${urlValidationResult.channelCount.toLocaleString()} canales`
                                : urlValidationResult.isDirectMedia
                                  ? `Stream multimedia directo activo (${urlValidationResult.contentType})`
                                  : urlValidationResult.error || `Tipo: ${urlValidationResult.contentType || 'Desconocido'}`}
                        </p>
                        {urlValidationResult.serverPackageSummary && (
                          <p className="text-[11px] text-cyan-200">
                            {urlValidationResult.serverPackageSummary}
                          </p>
                        )}
                        {urlValidationResult.detectedPackageNames &&
                          urlValidationResult.detectedPackageNames.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {urlValidationResult.detectedPackageNames.map((pkgName) => (
                                <span
                                  key={pkgName}
                                  className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/35 text-[10px] text-emerald-200"
                                >
                                  OK · {pkgName}
                                </span>
                              ))}
                            </div>
                          )}
                        {urlValidationResult.sampleTitles.length > 0 && (
                          <p className="text-[11px] text-slate-300 truncate">
                            Muestra: {urlValidationResult.sampleTitles.slice(0, 3).join(' · ')}
                          </p>
                        )}
                      </div>
                      {selectedAssignUser && (
                        <button
                          type="button"
                          disabled={verifyingPackagesM3u}
                          onClick={() =>
                            void handleVerifyPackagesM3u({ userId: selectedAssignUser.id })
                          }
                          className="w-full py-1.5 px-3 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Server className="w-3.5 h-3.5" />
                          {verifyingPackagesM3u
                            ? 'Verificando paquetes con servidor...'
                            : 'Verificar OK de Todos los Paquetes M3U con el Servidor'}
                        </button>
                      )}
                      {urlValidationResult.previewGateWarning && (
                        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                          {urlValidationResult.previewGateWarning}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Register & Push Channels to Multi-Brand / Multi-App Devices */}
              <div className="lg:col-span-7 space-y-4">
                <form
                  onSubmit={(e) => void handleAdminRegisterTvDevice(e)}
                  className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4"
                >
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-white flex items-center gap-2">
                      <Tv className="w-4 h-4 text-rose-400" />
                      Cargar Canales a Aplicación en Smart TV o Android / iOS
                    </h3>
                    <p className="text-xs text-slate-400">
                      Registra el televisor o celular del cliente según su marca y aplicación instalada (SS IPTV, IPTV Smarters, TiviMate, Televizo, Set IPTV, OTTPlayer, etc.) y envía sus canales al instante.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Marca de Televisor / Dispositivo
                      </label>
                      <select
                        value={tvBrandId}
                        onChange={(e) => {
                          const nextBrandId = e.target.value;
                          setTvBrandId(nextBrandId);
                          const bObj = IPTV_DEVICE_BRANDS.find((b) => b.id === nextBrandId);
                          if (bObj && bObj.recommendedApps.length > 0) {
                            setTvAppName(bObj.recommendedApps[0]);
                          }
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      >
                        {IPTV_DEVICE_BRANDS.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label} ({b.platform})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Aplicación IPTV Instalada
                      </label>
                      <select
                        value={tvAppName}
                        onChange={(e) => setTvAppName(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      >
                        {IPTV_SUPPORTED_APPS.map((app) => (
                          <option key={app.id} value={app.name}>
                            {app.name} · ({app.protocol})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Nombre del Equipo
                      </label>
                      <input
                        type="text"
                        value={tvDevName}
                        onChange={(e) => setTvDevName(e.target.value)}
                        placeholder="Ej. TV Sala Samsung / Celular Juan"
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Código PIN / MAC (Opcional)
                      </label>
                      <input
                        type="text"
                        value={tvDevIdentifier}
                        onChange={(e) => setTvDevIdentifier(e.target.value)}
                        placeholder="Ej. MAC o PIN de SS IPTV"
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Paquete de Canales a Cargar
                      </label>
                      <select
                        value={tvDevPackageId}
                        onChange={(e) => setTvDevPackageId(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      >
                        <option value="">-- Mantener canales actuales --</option>
                        {worldPackages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Filtrar Lista de la App por País (Opcional)
                      </label>
                      <select
                        value={tvDevCountry}
                        onChange={(e) => setTvDevCountry(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      >
                        <option value="">Todos los países de su paquete</option>
                        {COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Filtrar Lista de la App por Género (Opcional)
                      </label>
                      <select
                        value={tvDevGenre}
                        onChange={(e) => setTvDevGenre(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      >
                        <option value="">Todos los géneros (TV + Netflix/Disney + Series)</option>
                        {CHANNEL_GENRES.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Quick Setup Steps for Selected App */}
                  {(() => {
                    const guide = IPTV_SUPPORTED_APPS.find((a) => a.name === tvAppName);
                    if (!guide) return null;
                    return (
                      <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.07] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-amber-300">
                            Guía de carga en {guide.name}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {guide.supportedPlatforms}
                          </span>
                        </div>
                        <ol className="list-decimal list-inside space-y-1 text-slate-300 text-[11px]">
                          {guide.steps.map((st, idx) => (
                            <li key={idx}>{st}</li>
                          ))}
                        </ol>
                      </div>
                    );
                  })()}

                  <button
                    type="submit"
                    disabled={registeringTvDevice || !selectedAssignUserId}
                    className="w-full min-h-[42px] px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    {registeringTvDevice
                      ? 'Cargando canales a la app...'
                      : `Registrar ${tvAppName} y Cargar Canales al Equipo`}
                  </button>
                </form>

                {/* Registered Smart TV / Mobile Devices List */}
                <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      Equipos Smart TV y Móviles del Cliente ({userDevices.length})
                    </h3>
                    {selectedAssignUser && (
                      <span className="text-xs text-slate-400">{selectedAssignUser.name}</span>
                    )}
                  </div>

                  {userDevices.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Este usuario aún no tiene televisores o teléfonos vinculados. Usa el formulario superior para cargarle su app IPTV.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {userDevices.map((dev) => {
                        const dParams = new URLSearchParams();
                        dParams.set('usuario', selectedAssignUser?.iptvCode || selectedAssignUser?.name || '');
                        dParams.set('key', selectedAssignUser?.iptvKey || '');
                        if (dev.filterCountry) dParams.set('country', dev.filterCountry);
                        if (dev.filterGenre) dParams.set('genre', dev.filterGenre);
                        const devUrl = `${origin}/lista.m3u?${dParams.toString()}`;

                        return (
                          <div
                            key={dev.id}
                            className="p-3.5 rounded-xl bg-[#0A0D12] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-white">
                                  {dev.deviceName}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-emerald-600/20 border border-emerald-500/30 text-[11px] text-emerald-300">
                                  {dev.appName}
                                </span>
                                <span className="text-[11px] text-slate-400">{dev.brand}</span>
                              </div>
                              <p className="text-[11px] text-slate-400 font-mono-tabular truncate">
                                {dev.deviceIdentifier ? `MAC/PIN: ${dev.deviceIdentifier} · ` : ''}
                                {dev.filterCountry || 'Todos los países'} ·{' '}
                                {dev.filterGenre || 'Todos los géneros'}
                                {dev.lastSyncAt
                                  ? ` · Sincronizado ${new Date(dev.lastSyncAt).toLocaleString('es-PE')}`
                                  : ''}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => copyTvValue(`dev-${dev.id}`, devUrl)}
                                className="px-2.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-[11px] text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedTvKey === `dev-${dev.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                URL M3U
                              </button>
                              <button
                                type="button"
                                disabled={syncingUserDeviceId === dev.id}
                                onClick={() => void handleAdminSyncDevice(dev.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${syncingUserDeviceId === dev.id ? 'animate-spin' : ''}`}
                                />
                                Enviar Canales
                              </button>
                              <button
                                type="button"
                                disabled={deletingTvDeviceId === dev.id}
                                onClick={() => void handleAdminDeleteTvDevice(dev.id)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 cursor-pointer disabled:opacity-50"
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
              </div>
            </div>
          </div>
        )}

        {/* TAB B: TRANSFERENCIA DE CANALES Y PLANES */}
        {tab === 'transfer' && (
          <form
            onSubmit={(e) => void handleTransferChannels(e)}
            className="max-w-2xl bg-[#121721] border border-white/[0.08] rounded-xl p-6 space-y-5"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5 text-rose-500" />
                Transferencia de Canales y Planes entre Usuarios
              </h2>
              <p className="text-xs text-slate-400">
                Transfiere canales asignados, paquetes cargados y configuración de plan desde una cuenta registrada hacia otra al instante.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Usuario Origen (desde)</label>
                <select
                  required
                  value={fromUserId}
                  onChange={(e) => setFromUserId(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="">Seleccionar origen...</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email}) · {PLAN_DEFINITIONS[u.planTier].shortName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Usuario Destino (hacia)</label>
                <select
                  required
                  value={toUserId}
                  onChange={(e) => setToUserId(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="">Seleccionar destino...</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email}) · {PLAN_DEFINITIONS[u.planTier].shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Modo de Transferencia</label>
                <select
                  value={transferMode}
                  onChange={(e) => setTransferMode(e.target.value as 'merge' | 'replace')}
                  className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="merge">Combinar (mantener canales actuales del destino)</option>
                  <option value="replace">Reemplazar (dejar idéntico al origen)</option>
                </select>
              </div>

              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={transferIncludePlan}
                    onChange={(e) => setTransferIncludePlan(e.target.checked)}
                    className="accent-rose-600 w-4 h-4"
                  />
                  Transferir también Plan Contratado, Permiso +18 y Activar Servicio
                </label>
              </div>
            </div>

            <button
              type="submit"
              disabled={transferring || !fromUserId || !toUserId}
              className="min-h-[42px] px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <ArrowRightLeft className="w-4 h-4" />
              {transferring ? 'Transfiriendo...' : 'Ejecutar Transferencia en Vivo'}
            </button>
          </form>
        )}

        {/* TAB C: SOPORTE DE CANALES (TICKETS + MONITOR M3U8 EN VIVO) */}
        {tab === 'support' && (
          <div className="space-y-6">
            {/* Tickets Section */}
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-white flex items-center gap-2">
                    <LifeBuoy className="w-4 h-4 text-rose-400" />
                    Reportes y Soporte de Canales de Usuarios
                  </h2>
                  <p className="text-xs text-slate-400">
                    Revisa reportes de canales caídos, responde al cliente y reemplaza la URL M3U8 al instante.
                  </p>
                </div>
                <span className="text-xs font-mono-tabular text-slate-300">
                  {supportTickets.length} tickets
                </span>
              </div>

              {supportTickets.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No hay reportes de soporte de canales pendientes.
                </p>
              ) : (
                <div className="space-y-3">
                  {supportTickets.map((t) => (
                    <div
                      key={t.id}
                      className="p-4 rounded-xl bg-[#0A0D12] border border-white/[0.08] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-sm font-semibold text-white">{t.channelName}</span>
                          <span className="text-xs text-rose-400 ml-2">· {t.issueType}</span>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Reportado por {t.userName} ({t.userEmail}) ·{' '}
                            {new Date(t.createdAt).toLocaleString('es-PE')}
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-medium px-2.5 py-1 rounded-md ${
                            t.status === 'resolved'
                              ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                              : 'bg-amber-600/20 text-amber-300 border border-amber-500/30'
                          }`}
                        >
                          {t.status === 'resolved' ? 'Resuelto' : 'Abierto'}
                        </span>
                      </div>

                      <p className="text-xs text-slate-300">{t.description}</p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="url"
                          value={repairUrlByTicket[t.id] || ''}
                          onChange={(e) =>
                            setRepairUrlByTicket((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                          placeholder="URL M3U8 nueva de reemplazo (opcional)..."
                          className="px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white font-mono-tabular"
                        />
                        <input
                          type="text"
                          value={adminNoteByTicket[t.id] ?? t.adminNote ?? ''}
                          onChange={(e) =>
                            setAdminNoteByTicket((prev) => ({ ...prev, [t.id]: e.target.value }))
                          }
                          placeholder="Nota de respuesta al cliente..."
                          className="px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={resolvingTicketId === t.id}
                        onClick={() => void handleResolveTicket(t)}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        {resolvingTicketId === t.id
                          ? 'Guardando...'
                          : t.status === 'open'
                            ? 'Reparar y Marcar Resuelto'
                            : 'Reabrir Ticket'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Live M3U8 Stream Health Monitor */}
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-400" />
                    Diagnóstico en Vivo de Señales M3U8
                  </h3>
                  <p className="text-xs text-slate-400">
                    Verifica en tiempo real si el stream responde HTTP 200 y manifiesto #EXTM3U válido, o repara la URL directo.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={supportSearch}
                      onChange={(e) => setSupportSearch(e.target.value)}
                      placeholder="Buscar canal..."
                      className="pl-8 pr-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={batchChecking}
                    onClick={() => void handleBatchCheckVisible(supportChannelsFiltered)}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {batchChecking ? 'Verificando...' : 'Probar 10 Visibles'}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                      <th className="py-2.5 px-3 font-medium">Canal</th>
                      <th className="py-2.5 px-3 font-medium">Stream M3U8</th>
                      <th className="py-2.5 px-3 font-medium">Estado en Vivo</th>
                      <th className="py-2.5 px-3 font-medium text-right">Diagnóstico</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {supportChannelsFiltered.slice(0, 40).map((ch) => {
                      const res = healthResults[ch.id];
                      return (
                        <tr key={ch.id} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 px-3 font-medium text-white">
                            {ch.name}{' '}
                            <span className="text-slate-500 font-normal">({ch.countryCode})</span>
                          </td>
                          <td className="py-2.5 px-3">
                            {editingStreamId === ch.id ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="url"
                                  value={editingStreamUrl}
                                  onChange={(e) => setEditingStreamUrl(e.target.value)}
                                  className="w-56 px-2 py-1 rounded bg-[#0A0D12] border border-white/15 text-xs text-white font-mono-tabular"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveStreamUrl(ch)}
                                  className="px-2 py-1 rounded bg-emerald-600 text-white cursor-pointer"
                                >
                                  Guardar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingStreamId(ch.id);
                                  setEditingStreamUrl(ch.streamUrl);
                                }}
                                className="text-slate-400 hover:text-white font-mono-tabular truncate max-w-[260px] block cursor-pointer"
                              >
                                {ch.streamUrl || 'Motor A/V interno (clic para URL)'}
                              </button>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {!res ? (
                              <span className="text-slate-500">Sin verificar</span>
                            ) : res.checking ? (
                              <span className="text-amber-300">Probando señal...</span>
                            ) : res.ok ? (
                              <span className="text-emerald-400 font-mono-tabular">
                                OK · HTTP {res.statusCode} {res.isHls ? '(#EXTM3U)' : ''} · {res.latencyMs}ms
                              </span>
                            ) : (
                              <span className="text-rose-400">{res.error || 'Falla de señal'}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              disabled={res?.checking}
                              onClick={() => void handleCheckChannelHealth(ch)}
                              className="px-2.5 py-1 rounded border border-white/10 hover:bg-white/5 text-slate-200 cursor-pointer"
                            >
                              Probar Señal
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 0: WORLD PACKAGES */}
        {tab === 'packages' && (
          <div className="space-y-6">
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white">
                  Los 3 Paquetes de Servicio + Extras (Super Premium Gratis &amp; Adultos +18 Pago Aparte)
                </h2>
                <p className="text-xs text-slate-400">
                  Standar ({catalogSummary.estLive} TV por País incl. TNT Plus), Clásico ({catalogSummary.clsLive} TV Privada/Abierta), Premium ({catalogSummary.prmLive} TV + Fútbol y Deportes). Los 3 paquetes incluyen {catalogSummary.moviesCount} Películas/Cuentos Infantiles, {catalogSummary.musicVideosCount} Videos Musicales por País y {catalogSummary.seriesCount} Series/Novelas ({catalogSummary.episodesCount} ep.) en M3U y M8U, más Adultos +18 por suscripción aparte.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={verifyingPackagesM3u}
                  onClick={() => void handleVerifyPackagesM3u()}
                  className="min-h-[38px] px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Server className={`w-3.5 h-3.5 ${verifyingPackagesM3u ? 'animate-pulse' : ''}`} />
                  {verifyingPackagesM3u ? 'Verificando Servidor...' : 'Verificar M3U y Dar OK de Paquetes'}
                </button>
                {firebaseCloudConnected && (
                  <button
                    type="button"
                    disabled={syncingPaquetesCloud}
                    onClick={() => void handleSyncPaquetesCloud()}
                    className="min-h-[38px] px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs font-medium text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    {syncingPaquetesCloud ? 'Sincronizando...' : 'Sincronizar Paquetes con Firebase'}
                  </button>
                )}
              </div>
            </div>

            {pkgVerificationReport && (
              <div className="bg-[#121721] border border-cyan-500/35 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <p className="font-semibold text-white">
                      {pkgVerificationReport.serverName} ·{' '}
                      {pkgVerificationReport.serverConnected
                        ? 'Listas M3U Conectadas al Servidor'
                        : 'Desconectado'}{' '}
                      ({pkgVerificationReport.okPackagesCount}/{pkgVerificationReport.totalVerifiedPackages} Paquetes OK)
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Latencia: {pkgVerificationReport.latencyMs} ms · Pro Server:{' '}
                      {pkgVerificationReport.proServerOnline ? 'En línea' : 'En espera'} · Verificado:{' '}
                      {new Date(pkgVerificationReport.checkedAt).toLocaleTimeString('es-PE')}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {pkgVerificationReport.listaPackages.map((lp) => (
                    <span
                      key={lp.paquete}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                        lp.ok
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                          : 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                      }`}
                    >
                      /lista {lp.paquete}: {lp.ok ? `OK (${lp.channelCount})` : 'Sin señales'}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {worldPackages.map((pkg) => {
                const sortedClients = [...users].sort((a, b) => {
                  const aMatch =
                    (a.requestedPackages || []).includes(pkg.id) ||
                    a.requestedPlan === pkg.planTier
                      ? -1
                      : 0;
                  const bMatch =
                    (b.requestedPackages || []).includes(pkg.id) ||
                    b.requestedPlan === pkg.planTier
                      ? -1
                      : 0;
                  if (aMatch !== bMatch) return aMatch - bMatch;
                  return Number(a.serviceEnabled) - Number(b.serviceEnabled);
                });
                const selectedClientId = selectedClientByPkg[pkg.id] || '';
                const isBusy = busyPackageId === pkg.id;
                const isSuperPro = pkg.id === 'pkg-extra-super-premium';
                const verifiedItem = pkgVerificationReport?.packages.find(
                  (vp) => vp.packageId === pkg.id
                );
                const selectedClientObj = users.find((u) => u.id === selectedClientId);
                const linkKey = selectedClientObj?.iptvKey || currentUser.iptvKey || '';
                const linkUsuario =
                  selectedClientObj?.iptvCode ||
                  selectedClientObj?.name ||
                  currentUser.iptvCode ||
                  currentUser.name ||
                  '';
                const pkgServerM3uUrl = `${origin}/lista.m3u?usuario=${encodeURIComponent(
                  linkUsuario
                )}&key=${encodeURIComponent(linkKey)}&package=${encodeURIComponent(pkg.id)}`;

                return (
                  <div
                    key={pkg.id}
                    className={`bg-[#121721] border rounded-xl p-6 flex flex-col justify-between gap-5 ${
                      isSuperPro
                        ? 'border-cyan-500/40'
                        : pkg.isExtra
                          ? 'border-rose-500/30'
                          : 'border-white/[0.08]'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p
                            className={`text-[11px] font-medium ${
                              isSuperPro ? 'text-cyan-300' : 'text-rose-400'
                            }`}
                          >
                            {isSuperPro
                              ? 'Paquete Extra · 100% GRATIS · Servidor Pro Dedicado'
                              : pkg.isExtra
                                ? 'Suscripción Extra Adicional (Pago Aparte)'
                                : PLAN_DEFINITIONS[pkg.planTier].name}
                          </p>
                          <h3 className="text-lg font-semibold text-white mt-0.5">{pkg.name}</h3>
                          <p className="text-xs text-slate-400">
                            {pkg.regionLabel}
                            {pkg.resolutionsLabel ? ` · ${pkg.resolutionsLabel}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span className="text-xs font-mono-tabular px-2.5 py-1 rounded-md bg-white/5 text-slate-200">
                            {pkg.channelCount.toLocaleString()} señales
                          </span>
                          {verifiedItem && (
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                                verifiedItem.ok
                                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                  : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                              }`}
                            >
                              {verifiedItem.ok
                                ? `OK · Servidor Conectado · ${verifiedItem.channelCount} en M3U`
                                : verifiedItem.statusLabel}
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-slate-300 leading-relaxed">{pkg.description}</p>

                      {linkKey && (
                        <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-cyan-500/20 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-cyan-300 font-medium truncate">
                            Lista M3U Conectada al Servidor ({pkg.name})
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => copyTvValue(`pkg-m3u-${pkg.id}`, pkgServerM3uUrl)}
                              className="px-2.5 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-[11px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedTvKey === `pkg-m3u-${pkg.id}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Copiar M3U Servidor
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleDownloadPlaylistFile(
                                  pkgServerM3uUrl,
                                  `${pkg.id}-servidor.m3u`
                                )
                              }
                              className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              .M3U
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                        <p className="text-[11px] font-medium text-slate-400">
                          Canales incluidos listos para ver:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {pkg.channels.map((ch) => (
                            <span
                              key={ch.id}
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-[#0A0D12] border border-white/[0.08] text-slate-200"
                            >
                              <Tv className="w-3 h-3 text-rose-400" />
                              {ch.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <select
                          value={selectedClientId}
                          onChange={(e) =>
                            setSelectedClientByPkg((prev) => ({
                              ...prev,
                              [pkg.id]: e.target.value,
                            }))
                          }
                          className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white focus:outline-none focus:border-rose-500"
                        >
                          <option value="">Seleccionar cliente para enviar canales...</option>
                          {sortedClients.map((u) => {
                            const reqPkg = (u.requestedPackages || []).includes(pkg.id);
                            return (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.email})
                                {reqPkg
                                  ? ' ★ SOLICITÓ ESTE PAQUETE'
                                  : u.requestedPlan === pkg.planTier
                                    ? ' ★ SOLICITÓ ESTE PLAN'
                                    : !u.serviceEnabled
                                      ? ' · Pendiente'
                                      : ` · ${PLAN_DEFINITIONS[u.planTier].shortName}`}
                              </option>
                            );
                          })}
                        </select>

                        <button
                          type="button"
                          disabled={isBusy || !selectedClientId}
                          onClick={() => void handleAssignWorldPackage(pkg)}
                          className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {isBusy ? 'Enviando...' : 'Cargar y Enviar al Cliente'}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleLoadWorldPackage(pkg)}
                        className="w-full min-h-[38px] px-3.5 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        Solo Cargar Paquete al Servidor (Todos los Clientes Activos)
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 1: USERS & PLANS */}
        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Buscar por nombre o correo..."
                  className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start">
                <div className="flex items-center gap-1 p-1 bg-[#121721] border border-white/[0.08] rounded-lg">
                  {(
                    [
                      ['all', 'Todos'],
                      ['pending', 'Pendientes'],
                      ['active', 'Activos'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setUserStatusFilter(key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        userStatusFilter === key
                          ? 'bg-white/15 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowCreateUserForm((prev) => !prev);
                    setShowQuickCreateResellerInUsers(false);
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {showCreateUserForm ? 'Cerrar Formulario Usuario' : '+ Crear Usuario'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowQuickCreateResellerInUsers((prev) => !prev);
                    setShowCreateUserForm(false);
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Store className="w-3.5 h-3.5" />
                  {showQuickCreateResellerInUsers
                    ? 'Cerrar Formulario Revendedor'
                    : '+ Crear Cuenta de Revendedor'}
                </button>

                <button
                  type="button"
                  disabled={blockingAllUsers}
                  onClick={() => setConfirmBulkAction('block_m3u')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-xs font-medium text-amber-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {blockingAllUsers ? 'Bloqueando...' : 'Bloquear Todos los M3U'}
                </button>

                <button
                  type="button"
                  disabled={purgingAllClientsAndDemos}
                  onClick={() => setConfirmBulkAction('purge_all')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-xs font-medium text-rose-200 disabled:opacity-50 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {purgingAllClientsAndDemos ? 'Borrando...' : 'Borrar Demos y Clientes Activos'}
                </button>
              </div>
            </div>

            {confirmBulkAction && (
              <div className="p-4 rounded-xl bg-rose-950/35 border border-rose-500/45 flex flex-wrap items-center justify-between gap-3 text-xs">
                <p className="text-rose-100 leading-relaxed">
                  {confirmBulkAction === 'block_m3u'
                    ? '¿Bloquear TODOS los enlaces .M3U / .M8U / Xtream de clientes activos y demos activos en el servidor? (Se conserva el administrador).'
                    : '¿BORRAR permanentemente todos los demos y todos los clientes activos (usuarios, clientes /lista y tokens M3U) para dejar el servidor limpio?'}
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmBulkAction(null)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={blockingAllUsers || purgingAllClientsAndDemos}
                    onClick={() =>
                      void (confirmBulkAction === 'block_m3u'
                        ? handleBlockAllUsers()
                        : handlePurgeAllActiveClientsAndDemos())
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 font-semibold text-white cursor-pointer"
                  >
                    Confirmar
                  </button>
                </div>
              </div>
            )}

            {showCreateUserForm && (
              <form
                onSubmit={(e) => void handleCreateAdminUser(e)}
                noValidate
                className="bg-[#121721] border border-sky-500/35 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-sky-400" />
                      Crear Nuevo Usuario / Cliente (Horas, Días, Meses o Años + URL M3U)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Crea una cuenta de usuario lista para ingresar en web/app, SmartOne IPTV y SS IPTV. Al vencer el periodo configurado los canales y el link se invalidan automáticamente.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Nombre del Usuario *
                    </label>
                    <input
                      type="text"
                      required
                      value={newUserName}
                      onChange={(e) => setNewUserName(e.target.value)}
                      placeholder="Ej. Juan Pérez"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Correo (opcional)
                    </label>
                    <input
                      type="email"
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      placeholder="Auto si queda vacío"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Contraseña (opcional, mín. 8)
                    </label>
                    <input
                      type="text"
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      placeholder="Auto si queda vacía"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Paquete / Plan</label>
                    <select
                      value={newUserPackageId}
                      onChange={(e) => setNewUserPackageId(e.target.value)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="pkg-estandar">
                        Standar ({catalogSummary.estLive} TV + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                      </option>
                      <option value="pkg-intermedio">
                        Clásico ({catalogSummary.clsLive} TV + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                      </option>
                      <option value="pkg-premium">
                        Premium ({catalogSummary.prmLive} TV + Fútbol + Películas + Series)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Dispositivo</label>
                    <select
                      value={newUserDeviceScope}
                      onChange={(e) =>
                        setNewUserDeviceScope(
                          e.target.value === 'mobile_pc' ? 'mobile_pc' : 'tv'
                        )
                      }
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="tv">Smart TV / TV Box</option>
                      <option value="mobile_pc">Celular / PC / Tablet</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Vigencia del Link</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={
                          newUserDurationUnit === 'years'
                            ? 10
                            : newUserDurationUnit === 'months'
                              ? 120
                              : newUserDurationUnit === 'hours'
                                ? 8760
                                : newUserDurationUnit === 'minutes'
                                  ? 43200
                                  : 3650
                        }
                        value={newUserDurationValue}
                        onChange={(e) =>
                          setNewUserDurationValue(Math.max(1, Math.trunc(Number(e.target.value) || 1)))
                        }
                        className="w-20 min-h-[38px] px-2 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                      />
                      <select
                        value={newUserDurationUnit}
                        onChange={(e) => setNewUserDurationUnit(e.target.value as DemoDurationUnit)}
                        className="flex-1 min-h-[38px] px-2 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      >
                        <option value="hours">Horas</option>
                        <option value="days">Días</option>
                        <option value="months">Meses</option>
                        <option value="years">Años</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          ['24h', 24, 'hours'],
                          ['7 días', 7, 'days'],
                          ['1 mes', 1, 'months'],
                          ['3 meses', 3, 'months'],
                          ['1 año', 1, 'years'],
                        ] as const
                      ).map(([lbl, val, u]) => (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => {
                            setNewUserDurationValue(val);
                            setNewUserDurationUnit(u);
                          }}
                          className={`px-2 py-1 rounded-md border text-[11px] cursor-pointer ${
                            newUserDurationValue === val && newUserDurationUnit === u
                              ? 'bg-sky-600/30 border-sky-400 text-sky-200'
                              : 'bg-[#0A0D12] border-white/10 text-slate-300 hover:text-white'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newUserExtraSuper}
                        onChange={(e) => setNewUserExtraSuper(e.target.checked)}
                        className="rounded border-white/20 bg-[#0A0D12]"
                      />
                      <span>Incluir Super Premium / Fútbol</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newUserExtraAdult}
                        onChange={(e) => setNewUserExtraAdult(e.target.checked)}
                        className="rounded border-white/20 bg-[#0A0D12]"
                      />
                      <span>Incluir Extra Adultos +18 (Suscripción Aparte)</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={creatingAdminUser}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {creatingAdminUser ? 'Creando usuario...' : 'Crear Usuario'}
                  </button>
                </div>

                {createdAdminUserCreds && (
                  <IptvAppCredentialsBox
                    serverUrl={publicOrigin}
                    usuario={createdAdminUserCreds.iptvCode || createdAdminUserCreds.user.name}
                    token={createdAdminUserCreds.iptvKey || ''}
                    appName="XCIPTV Player"
                    email={createdAdminUserCreds.email}
                    password={createdAdminUserCreds.password}
                    planName={createdAdminUserCreds.planName}
                    durationLabel={createdAdminUserCreds.durationLabel}
                    adultEnabled={Boolean(createdAdminUserCreds.user.adultEnabled)}
                    expiresAt={createdAdminUserCreds.expiresAt}
                    accent="cyan"
                    title={`Usuario creado: ${createdAdminUserCreds.user.name} (${createdAdminUserCreds.planName})`}
                    onDownload={(u, f) => void handleDownloadPlaylistFile(u, f)}
                  />
                )}
              </form>
            )}

            {showQuickCreateResellerInUsers && (
              <form
                onSubmit={(e) => void handleCreateReseller(e)}
                noValidate
                className="bg-[#121721] border border-emerald-500/35 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Store className="w-4 h-4 text-emerald-400" />
                      Crear Nuevo Revendedor (Firebase Auth + Firestore)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Solo ingresa el <strong>Nombre</strong>: el sistema genera automáticamente <span className="font-mono-tabular text-emerald-300">{resellerName.trim() ? generateResellerCorreo(resellerName) : 'nombre@miapp.com'}</span> y una clave aleatoria de 8 caracteres.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('resellers')}
                    className="text-xs text-emerald-300 hover:text-emerald-200 underline cursor-pointer"
                  >
                    Ir a Gestión Completa de Revendedores
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Nombre del Revendedor
                    </label>
                    <input
                      type="text"
                      required
                      value={resellerName}
                      onChange={(e) => setResellerName(e.target.value)}
                      placeholder="Ej. Carlos Mendoza"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Créditos iniciales (opcional)
                    </label>
                    <select
                      value={resellerInitialPack}
                      onChange={(e) => setResellerInitialPack(e.target.value)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="">0 créditos</option>
                      {RESELLER_CREDIT_PACKS.map((p) => (
                        <option key={p.id} value={p.id}>
                          +{p.totalCredits} créditos ({p.priceLabel})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-400">
                    Correo automático: <strong className="text-emerald-300 font-mono-tabular">{resellerName.trim() ? generateResellerCorreo(resellerName) : 'nombre@miapp.com'}</strong> · Clave aleatoria: <strong className="text-amber-300">8 caracteres</strong>
                  </span>
                  <button
                    type="submit"
                    disabled={creatingReseller}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {creatingReseller ? 'Creando en Firebase...' : 'Crear Revendedor'}
                  </button>
                </div>

                {createdResellerInfo && (
                  <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-emerald-200">
                        Revendedor listo: {createdResellerInfo.reseller.name}
                      </p>
                      <p className="text-slate-300 font-mono-tabular">
                        Correo: <strong className="text-white">{createdResellerInfo.reseller.email}</strong> · Clave (8 chars): <strong className="text-amber-300">{createdResellerInfo.password}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyResellerText(
                          'quick-link',
                          `🎬 *ACCESO REVENDEDOR — GLOBALVISION TV*\n\n👤 *Nombre:* ${createdResellerInfo.reseller.name}\n📧 *Correo:* ${createdResellerInfo.reseller.email}\n🔑 *Clave:* ${createdResellerInfo.password}\n🔗 *Link:* ${createdResellerInfo.reseller.loginUrl}\n🪙 *Créditos:* ${createdResellerInfo.reseller.resellerCredits ?? 0}`
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedResellerKey === 'quick-link' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedResellerKey === 'quick-link' ? '¡Copiado para WhatsApp!' : 'Copiar para WhatsApp'}
                    </button>
                  </div>
                )}
              </form>
            )}

            <div className="bg-[#121721] border border-white/[0.08] rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3.5 px-4 font-medium">Usuario</th>
                    <th className="py-3.5 px-4 font-medium">Método / Códigos TV</th>
                    <th className="py-3.5 px-4 font-medium">Plan Contratado</th>
                    <th className="py-3.5 px-4 font-medium">Estado Servicio</th>
                    <th className="py-3.5 px-4 font-medium">Extras (+18 / Super Pro)</th>
                    <th className="py-3.5 px-4 font-medium">Rol</th>
                    <th className="py-3.5 px-4 font-medium text-right">Acciones / Listas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        Cargando usuarios registrados...
                      </td>
                    </tr>
                  ) : filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No hay usuarios que coincidan con el filtro.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const planPaquete = planTierToClientePaquete(u.planTier);
                      const planSlug = planTierToListaSlug(u.planTier);
                      const loadedPkgLabel = PLAN_DEFINITIONS[u.planTier].shortName;
                      const loadedSignalsCount = u.activeChannelsCount ?? 0;
                      const userM3uUrl = u.iptvKey
                        ? `${publicOrigin}/${planSlug}.m3u?usuario=${encodeURIComponent(u.iptvCode || u.name)}&token=${encodeURIComponent(u.iptvKey)}`
                        : '';
                      return (
                      <tr key={u.id} className="hover:bg-white/[0.02]">
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-white flex items-center gap-2">
                            <span>{u.name}</span>
                            {u.isDemo && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/35 text-[10px] font-semibold text-amber-300">
                                DEMO
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 font-mono-tabular">{u.email}</div>
                          {u.isDemo && u.demoExpiresAt && (
                            <div className="text-[11px] text-amber-300/90 font-mono-tabular">
                              Vence: {new Date(u.demoExpiresAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-xs text-slate-300">
                            {u.authProvider === 'google'
                              ? 'Google'
                              : u.authProvider === 'both'
                                ? 'Correo + Google'
                                : 'Correo'}{' '}
                            · <span className="text-emerald-300 font-mono-tabular">{u.iptvCode}</span>
                          </div>
                          <div className="text-xs text-slate-500 font-mono-tabular">
                            Rec: {u.recoveryEmail}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="space-y-1.5">
                            <select
                              disabled={changingPlanUserId === u.id}
                              value={u.planTier}
                              onChange={(e) => void handleChangePlan(u, e.target.value as PlanTier)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white focus:outline-none focus:border-rose-500 disabled:opacity-60"
                            >
                              {Object.values(PLAN_DEFINITIONS).map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.shortName}
                                </option>
                              ))}
                            </select>
                            <div className="text-[11px] font-mono-tabular">
                              {changingPlanUserId === u.id ? (
                                <span className="text-amber-300">Cargando plan y canales...</span>
                              ) : u.serviceEnabled ? (
                                <span className="text-emerald-400">
                                  Cargado: {loadedPkgLabel}
                                  {loadedSignalsCount > 0
                                    ? ` · ${loadedSignalsCount.toLocaleString()} señales`
                                    : ''}
                                </span>
                              ) : (
                                <span className="text-slate-500">
                                  Sin cargar (selecciona plan para activar)
                                </span>
                              )}
                            </div>
                            {(u.requestedPlan || (u.requestedPackages && u.requestedPackages.length > 0)) && (
                              <div className="space-y-1.5 pt-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] text-amber-300 font-semibold">
                                    Paquetes solicitados:
                                  </span>
                                  {u.requestedPackages && u.requestedPackages.length > 1 && (
                                    <button
                                      type="button"
                                      disabled={approvingPkgKey === `${u.id}:all`}
                                      onClick={() => void handleApproveRequestedPlan(u)}
                                      className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white cursor-pointer"
                                    >
                                      Cargar Todos
                                    </button>
                                  )}
                                </div>
                                {u.requestedPackages && u.requestedPackages.length > 0 ? (
                                  <div className="space-y-1">
                                    {u.requestedPackages.map((pid, idx) => {
                                      const pkgObj = worldPackages.find((p) => p.id === pid);
                                      const isLoadingThis = approvingPkgKey === `${u.id}:${pid}`;
                                      return (
                                        <div
                                          key={pid}
                                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0A0D12] border border-amber-500/25"
                                        >
                                          <span className="text-[11px] text-amber-200 truncate max-w-[190px]">
                                            {idx + 1}. {pkgObj?.name || pid}
                                          </span>
                                          <button
                                            type="button"
                                            disabled={isLoadingThis}
                                            onClick={() =>
                                              void handleLoadSingleRequestedPackage(u, pid)
                                            }
                                            className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-[11px] font-medium text-white shrink-0 cursor-pointer"
                                          >
                                            {isLoadingThis ? '...' : 'Cargar'}
                                          </button>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  u.requestedPlan && (
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[11px] text-amber-300 font-medium">
                                        {PLAN_DEFINITIONS[u.requestedPlan].shortName}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => void handleApproveRequestedPlan(u)}
                                        className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-[11px] font-medium text-white cursor-pointer"
                                      >
                                        Aprobar y Cargar
                                      </button>
                                    </div>
                                  )
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => void handleToggleService(u)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                              u.serviceEnabled
                                ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30'
                                : 'bg-amber-600/20 text-amber-300 border border-amber-500/30 hover:bg-amber-600/30'
                            }`}
                          >
                            {u.serviceEnabled ? 'Servicio Activo' : 'Habilitar Servicio'}
                          </button>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleSuperPremium(u)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                                u.superPremiumEnabled
                                  ? 'bg-cyan-600/20 text-cyan-200 border-cyan-500/40'
                                  : 'bg-white/5 text-slate-400 border-white/10 hover:text-white'
                              }`}
                            >
                              {u.superPremiumEnabled ? 'Super Pro Gratis ✓' : 'Activar Super Pro'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleAdult(u)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                                u.adultEnabled
                                  ? 'bg-rose-600/20 text-rose-300 border-rose-500/30'
                                  : 'bg-white/5 text-slate-400 border-white/10 hover:text-white'
                              }`}
                            >
                              {u.adultEnabled ? '+18 Permitido' : '+18 Bloqueado'}
                            </button>
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-col gap-1">
                            <select
                              disabled={u.id === currentUser.id}
                              value={u.role}
                              onChange={(e) =>
                                void handleChangeUserRole(
                                  u,
                                  e.target.value as 'user' | 'reseller' | 'admin'
                                )
                              }
                              className={`px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border text-xs font-medium focus:outline-none disabled:opacity-50 cursor-pointer ${
                                u.role === 'admin'
                                  ? 'border-amber-500/40 text-amber-300'
                                  : u.role === 'reseller'
                                    ? 'border-emerald-500/40 text-emerald-300'
                                    : 'border-white/10 text-slate-200'
                              }`}
                            >
                              <option value="user">Usuario</option>
                              <option value="reseller">Revendedor</option>
                              <option value="admin">Admin</option>
                            </select>
                            {u.role === 'reseller' && (
                              <span className="text-[11px] text-emerald-300/90 font-mono-tabular">
                                {u.resellerCredits ?? 0} créd.
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedAssignUserId(u.id);
                                setAssignPackageId(planTierToPkgId(u.planTier));
                                setTab('user_channels');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 cursor-pointer whitespace-nowrap"
                              title="Gestionar canales de este usuario"
                            >
                              <Tv className="w-3 h-3" />
                              Canales
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleDownloadUserPlanHtml(
                                  planPaquete,
                                  u.name,
                                  userM3uUrl || undefined
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/35 text-[11px] text-sky-200 cursor-pointer whitespace-nowrap"
                              title="Descargar lista HTML verificada según el plan"
                            >
                              <FileCode2 className="w-3 h-3" />
                              HTML
                            </button>
                            {userM3uUrl && (
                              <button
                                type="button"
                                onClick={() => handleOpenValidatorWithUrl(userM3uUrl)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-[11px] text-emerald-200 cursor-pointer whitespace-nowrap"
                                title="Validar M3U / M8U y descargar videos"
                              >
                                <Activity className="w-3 h-3" />
                                Validar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleGenerateRecoveryLink(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 text-[11px] text-slate-300 hover:text-white hover:bg-white/5 transition-colors cursor-pointer whitespace-nowrap"
                              title="Generar enlace de recuperación"
                            >
                              <KeyRound className="w-3 h-3" />
                              Clave
                            </button>
                          </div>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: CHANNELS */}
        {tab === 'channels' && (
          <div className="space-y-4">
            {/* Carpetas del Catálogo */}
            <section className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
                  <h2 className="text-sm font-semibold text-white">
                    Carpetas del Catálogo (M3U / Panel / Cliente)
                  </h2>
                </div>
                <span className="text-xs text-slate-400 font-mono-tabular">
                  {(adminFolderCounts?.all ?? adminTotalCatalogCount).toLocaleString()} señales totales · {adminCountryFolders.length} países
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2">
                {(
                  [
                    {
                      key: 'all' as ChannelFolderKey,
                      label: 'Todo',
                      sub: 'Catálogo completo',
                      icon: <Tv className="w-4 h-4 text-slate-300" />,
                      accent: 'border-rose-500 bg-rose-600/15 text-white',
                    },
                    {
                      key: 'football' as ChannelFolderKey,
                      label: 'Fútbol',
                      sub: 'Incl. Premium',
                      icon: <Trophy className="w-4 h-4 text-emerald-400" />,
                      accent: 'border-emerald-500 bg-emerald-600/15 text-white',
                    },
                    {
                      key: 'premium' as ChannelFolderKey,
                      label: 'Premium',
                      sub: 'Sin Fútbol',
                      icon: <Crown className="w-4 h-4 text-amber-400" />,
                      accent: 'border-amber-500 bg-amber-500/15 text-white',
                    },
                    {
                      key: 'hbo' as ChannelFolderKey,
                      label: 'Carpeta HBO',
                      sub: 'Señales HBO',
                      icon: <Clapperboard className="w-4 h-4 text-cyan-400" />,
                      accent: 'border-cyan-500 bg-cyan-600/15 text-white',
                    },
                    {
                      key: 'music' as ChannelFolderKey,
                      label: 'Música y Radios',
                      sub: `Radios + ${adminMusicCountryFolders.length} países`,
                      icon: <Music className="w-4 h-4 text-fuchsia-400" />,
                      accent: 'border-fuchsia-500 bg-fuchsia-600/15 text-white',
                    },
                    {
                      key: 'country' as ChannelFolderKey,
                      label: 'Por País',
                      sub: `${adminCountryFolders.length} países`,
                      icon: <Globe className="w-4 h-4 text-sky-400" />,
                      accent: 'border-sky-500 bg-sky-600/15 text-white',
                    },
                    {
                      key: 'movies' as ChannelFolderKey,
                      label: 'Películas',
                      sub: 'Cine & Cuentos',
                      icon: <Film className="w-4 h-4 text-purple-400" />,
                      accent: 'border-purple-500 bg-purple-600/15 text-white',
                    },
                    {
                      key: 'series' as ChannelFolderKey,
                      label: 'Series',
                      sub: 'Y Novelas',
                      icon: <Tv className="w-4 h-4 text-pink-400" />,
                      accent: 'border-pink-500 bg-pink-600/15 text-white',
                    },
                    {
                      key: 'adult' as ChannelFolderKey,
                      label: 'Adultos +18',
                      sub: 'Pago Aparte',
                      icon: <Shield className="w-4 h-4 text-rose-400" />,
                      accent: 'border-rose-500 bg-rose-600/15 text-white',
                    },
                  ] as const
                ).map((item) => {
                  const active = channelFolderFilter === item.key;
                  const countVal = adminFolderCounts ? (adminFolderCounts[item.key] ?? 0) : 0;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setChannelFolderFilter(item.key);
                        if (item.key !== 'country' && item.key !== 'music') {
                          setChannelCountryFilter('');
                        }
                        setChannelDisplayLimit(150);
                      }}
                      className={`min-h-[68px] p-2.5 rounded-lg border text-left transition-colors flex flex-col justify-between gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 ${
                        active
                          ? item.accent
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        {item.icon}
                        <span className="font-mono-tabular text-xs font-semibold text-white">
                          {countVal.toLocaleString()}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{item.label}</p>
                        <p className="text-[11px] text-slate-400 truncate">{item.sub}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {channelFolderFilter === 'music' && (
                <div className="pt-2 border-t border-white/[0.06] space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Videos Musicales y Canales Musicales agrupados por país:</span>
                    {channelCountryFilter && (
                      <button
                        type="button"
                        onClick={() => setChannelCountryFilter('')}
                        className="text-fuchsia-400 hover:text-fuchsia-300 font-medium cursor-pointer"
                      >
                        Ver todos los países musicales
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1.5 scrollbar-thin">
                    <button
                      type="button"
                      onClick={() => setChannelCountryFilter('')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        channelCountryFilter === ''
                          ? 'bg-fuchsia-600 border-fuchsia-500 text-white'
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      🎵 Todos ({adminMusicCountryFolders.length})
                    </button>
                    {adminMusicCountryFolders.map((cf) => (
                      <button
                        key={cf.code}
                        type="button"
                        onClick={() => {
                          setChannelFolderFilter('music');
                          setChannelCountryFilter(cf.code);
                          setChannelDisplayLimit(200);
                        }}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          channelCountryFilter === cf.code
                            ? 'bg-fuchsia-600 border-fuchsia-500 text-white'
                            : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20'
                        }`}
                      >
                        <span aria-hidden="true">{cf.flag}</span>
                        <span>{cf.name}</span>
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          ({cf.count})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(channelFolderFilter === 'country' || (channelFolderFilter !== 'music' && channelCountryFilter !== '')) && (
                <div className="pt-2 border-t border-white/[0.06] space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Selecciona una carpeta de país para inspeccionar sus canales en vivo:</span>
                    {channelCountryFilter && (
                      <button
                        type="button"
                        onClick={() => setChannelCountryFilter('')}
                        className="text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                      >
                        Ver todos los países
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1.5 scrollbar-thin">
                    <button
                      type="button"
                      onClick={() => setChannelCountryFilter('')}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        channelCountryFilter === ''
                          ? 'bg-sky-600 border-sky-500 text-white'
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white'
                      }`}
                    >
                      🌎 Todos ({adminCountryFolders.length})
                    </button>
                    {adminCountryFolders.map((cf) => (
                      <button
                        key={cf.code}
                        type="button"
                        onClick={() => {
                          setChannelFolderFilter('country');
                          setChannelCountryFilter(cf.code);
                          setChannelDisplayLimit(200);
                        }}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          channelCountryFilter === cf.code
                            ? 'bg-sky-600 border-sky-500 text-white'
                            : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20'
                        }`}
                      >
                        <span aria-hidden="true">{cf.flag}</span>
                        <span>{cf.name}</span>
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          ({cf.count})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={channelSearch}
                    onChange={(e) => setChannelSearch(e.target.value)}
                    placeholder="Buscar canal..."
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                  />
                </div>

                <select
                  value={channelRegionFilter}
                  onChange={(e) => {
                    setChannelRegionFilter(e.target.value);
                    setChannelDisplayLimit(100);
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white focus:outline-none focus:border-rose-500"
                >
                  <option value="">Todas las regiones</option>
                  {REGION_ORDER.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>

                <select
                  value={channelCategoryFilter}
                  onChange={(e) =>
                    setChannelCategoryFilter(e.target.value as 'all' | ChannelCategory)
                  }
                  className="min-h-[42px] px-3 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white focus:outline-none focus:border-rose-500"
                >
                  <option value="all">Todas las categorías</option>
                  <option value="open">Señal Abierta</option>
                  <option value="premium">Canales Premium</option>
                  <option value="football">Fútbol</option>
                  <option value="mexican_movies">Películas, Series y Cine</option>
                  <option value="adult">Adultos +18</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => void handleSyncSeedM3U()}
                  className="min-h-[42px] px-3.5 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Sincronizar M3U Reales
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddChannel((v) => !v)}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Agregar Canal
                </button>
              </div>
            </div>

            {showAddChannel && (
              <form
                onSubmit={(e) => void handleCreateChannel(e)}
                className="bg-[#121721] border border-white/10 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
              >
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Nombre del canal</label>
                  <input
                    type="text"
                    required
                    value={newChName}
                    onChange={(e) => setNewChName(e.target.value)}
                    placeholder="Ej. América Deportes"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Siglas (máx 8)</label>
                  <input
                    type="text"
                    required
                    maxLength={8}
                    value={newChCode}
                    onChange={(e) => setNewChCode(e.target.value.toUpperCase())}
                    placeholder="AMDP"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">País</label>
                  <select
                    value={newChCountry}
                    onChange={(e) =>
                      setNewChCountry(e.target.value as CountryCode | 'INT' | 'MX')
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                    <option value="MX">🇲🇽 México (Cine)</option>
                    <option value="INT">🌎 Internacional</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Categoría</label>
                  <select
                    value={newChCategory}
                    onChange={(e) => setNewChCategory(e.target.value as ChannelCategory)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    <option value="open">Señal Abierta</option>
                    <option value="premium">Premium / Paga</option>
                    <option value="football">Fútbol</option>
                    <option value="mexican_movies">Películas, Series y Cine</option>
                    <option value="adult">Adultos +18</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Calidad</label>
                  <select
                    value={newChQuality}
                    onChange={(e) =>
                      setNewChQuality(
                        e.target.value as '10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD'
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    <option value="10K">10K</option>
                    <option value="8K">8K</option>
                    <option value="4K">4K</option>
                    <option value="FHD">FHD</option>
                    <option value="HD">HD</option>
                    <option value="SD">Baja Res. SD</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Programa actual</label>
                  <input
                    type="text"
                    value={newChProgram}
                    onChange={(e) => setNewChProgram(e.target.value)}
                    placeholder="Transmisión en Vivo"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    URL de Stream (.m3u8 / .mp4) — Opcional
                  </label>
                  <input
                    type="url"
                    value={newChStream}
                    onChange={(e) => setNewChStream(e.target.value)}
                    placeholder="https://servidor-stream.ejemplo/canal/playlist.m3u8"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white cursor-pointer"
                  >
                    Guardar Canal
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddChannel(false)}
                    className="px-4 py-2 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            <div className="bg-[#121721] border border-white/[0.08] rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[880px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3 px-4 font-medium">Canal</th>
                    <th className="py-3 px-4 font-medium">Carpeta</th>
                    <th className="py-3 px-4 font-medium">País / Categoría</th>
                    <th className="py-3 px-4 font-medium">Stream URL</th>
                    <th className="py-3 px-4 font-medium">Estado</th>
                    <th className="py-3 px-4 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {filteredChannels.map((ch) => (
                    <tr key={ch.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono-tabular text-xs text-slate-500">
                            {ch.channelNumber}
                          </span>
                          <span className="font-medium text-white">{ch.name}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-200 whitespace-nowrap">
                        {getChannelFolderLabel(ch)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400">
                        <div>
                          {ch.region ? `${ch.region} · ` : ''}
                          {ch.countryCode} · {ch.genre || ch.category} · {ch.language || 'Español'} · {ch.quality}
                        </div>
                        {(ch.mediaType === 'vod' || (ch.seasons && ch.seasons.length > 0)) && (
                          <div className="font-mono-tabular text-[11px] text-emerald-300 mt-0.5">
                            Tiempo real: {formatVodDuration(ch)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {editingStreamId === ch.id ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="url"
                              value={editingStreamUrl}
                              onChange={(e) => setEditingStreamUrl(e.target.value)}
                              placeholder="https://.../playlist.m3u8"
                              className="w-56 px-2.5 py-1 rounded bg-[#0A0D12] border border-white/15 text-xs text-white font-mono-tabular"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveStreamUrl(ch)}
                              className="px-2.5 py-1 rounded bg-emerald-600 text-xs text-white cursor-pointer"
                            >
                              Guardar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStreamId(ch.id);
                              setEditingStreamUrl(ch.streamUrl);
                            }}
                            className="text-xs text-slate-400 hover:text-white font-mono-tabular truncate max-w-[220px] block cursor-pointer"
                          >
                            {ch.streamUrl || 'Motor A/V integrado (clic para URL)'}
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => void handleToggleChannelActive(ch)}
                          className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                            ch.isActive
                              ? 'bg-emerald-600/20 text-emerald-300'
                              : 'bg-white/5 text-slate-500'
                          }`}
                        >
                          {ch.isActive ? 'Activo' : 'Oculto'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {ch.seasons && ch.seasons.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setEpisodesModalChannel(ch)}
                              className="px-2 py-1 rounded bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/30 text-[11px] text-sky-200 cursor-pointer whitespace-nowrap"
                            >
                              Caps
                            </button>
                          )}
                          {ch.mediaType === 'vod' && ch.streamUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewVodModal({
                                  title: ch.name,
                                  subtitle: `${ch.genre || 'VOD'} · ${ch.language || 'Español'}`,
                                  duration: formatVodDuration(ch),
                                  streamUrl: ch.streamUrl,
                                })
                              }
                              className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              Ver
                            </button>
                          )}
                          {ch.streamUrl && (
                            <button
                              type="button"
                              disabled={downloadingChannelVideoId === ch.id}
                              onClick={() => void handleDownloadCatalogVideo(ch)}
                              className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              title="Descargar video o segmento de transmisión"
                            >
                              <Video className="w-3.5 h-3.5" />
                              {downloadingChannelVideoId === ch.id ? '...' : 'Video'}
                            </button>
                          )}
                          {(ch.id.startsWith('custom-') || ch.id.startsWith('m3u-')) && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteChannel(ch)}
                              className="p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                              aria-label="Eliminar canal"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {adminTotalCount > filteredChannels.length && (
                <div className="p-4 border-t border-white/[0.06] flex items-center justify-between text-xs text-slate-400">
                  <span>
                    Mostrando {filteredChannels.length} de {adminTotalCount.toLocaleString()} canales (Total servidor: {adminTotalCatalogCount.toLocaleString()})
                  </span>
                  <button
                    type="button"
                    onClick={() => setChannelDisplayLimit((n) => Math.min(n + 250, 2500))}
                    className="px-3.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-white cursor-pointer"
                  >
                    Mostrar 250 más
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2B: CARPETA VOD ADMIN (PELÍCULAS, SERIES, CUENTOS INFANTILES Y NOVELAS) */}
        {tab === 'vod_folder' && (
          <div className="space-y-4">
            <section className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <FolderOpen className="w-5 h-5 text-rose-400 shrink-0" />
                  <div>
                    <h2 className="text-sm font-semibold text-white">
                      Carpeta de Administrador · Películas, Series, Cuentos Infantiles y Novelas
                    </h2>
                    <p className="text-xs text-slate-400">
                      Cada título incluye categoría de película, nombre real, duración real y reproducción directa sin cortes.
                    </p>
                  </div>
                </div>
                <span className="text-xs text-slate-300 font-mono-tabular bg-[#0A0D12] px-3 py-1.5 rounded-lg border border-white/[0.08]">
                  {(adminVodSummary?.allVod ?? adminTotalCount).toLocaleString()} títulos VOD totales
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {(
                  [
                    {
                      key: 'all' as const,
                      label: 'Todo VOD Admin',
                      sub: 'Películas, Series, Cuentos y Novelas',
                      count: adminVodSummary?.allVod ?? 0,
                      icon: <FolderOpen className="w-4 h-4 text-rose-400" />,
                      accent: 'border-rose-500 bg-rose-600/15 text-white',
                    },
                    {
                      key: 'movie' as const,
                      label: 'Películas Reales',
                      sub: 'Por categoría y tiempo real',
                      count: adminVodSummary?.movie ?? 0,
                      icon: <Film className="w-4 h-4 text-purple-400" />,
                      accent: 'border-purple-500 bg-purple-600/15 text-white',
                    },
                    {
                      key: 'cuento' as const,
                      label: 'Cuentos Infantiles',
                      sub: 'Cuentos reales en español',
                      count: adminVodSummary?.cuento ?? 0,
                      icon: <BookOpen className="w-4 h-4 text-amber-400" />,
                      accent: 'border-amber-500 bg-amber-500/15 text-white',
                    },
                    {
                      key: 'series' as const,
                      label: 'Series Completas',
                      sub: 'Con capítulos y duración',
                      count: adminVodSummary?.series ?? 0,
                      icon: <Tv className="w-4 h-4 text-sky-400" />,
                      accent: 'border-sky-500 bg-sky-600/15 text-white',
                    },
                    {
                      key: 'novela' as const,
                      label: 'Novelas Estelares',
                      sub: 'Telenovelas completas',
                      count: adminVodSummary?.novela ?? 0,
                      icon: <Clapperboard className="w-4 h-4 text-pink-400" />,
                      accent: 'border-pink-500 bg-pink-600/15 text-white',
                    },
                  ] as const
                ).map((item) => {
                  const active = vodSubtypeFilter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        setVodSubtypeFilter(item.key);
                        setVodGenreFilter('');
                        setVodDisplayLimit(250);
                      }}
                      className={`min-h-[72px] p-3 rounded-lg border text-left transition-colors flex flex-col justify-between gap-1.5 cursor-pointer ${
                        active
                          ? item.accent
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        {item.icon}
                        <span className="font-mono-tabular text-sm font-semibold text-white">
                          {item.count.toLocaleString()}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{item.label}</p>
                        <p className="text-[11px] text-slate-400 truncate">{item.sub}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Categorías de Película / Género */}
              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Categoría de Película / Serie / Cuento:</span>
                  {vodGenreFilter && (
                    <button
                      type="button"
                      onClick={() => setVodGenreFilter('')}
                      className="text-rose-400 hover:text-rose-300 font-medium cursor-pointer"
                    >
                      Mostrar todas las categorías
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-1.5 scrollbar-thin">
                  <button
                    type="button"
                    onClick={() => {
                      setVodGenreFilter('');
                      setVodDisplayLimit(250);
                    }}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      vodGenreFilter === ''
                        ? 'bg-rose-600 border-rose-500 text-white'
                        : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white'
                    }`}
                  >
                    Todas las categorías ({adminVodSummary?.genres.length ?? 0})
                  </button>
                  {(adminVodSummary?.genres || []).map((g) => (
                    <button
                      key={g.genre}
                      type="button"
                      onClick={() => {
                        setVodGenreFilter(g.genre);
                        setVodDisplayLimit(500);
                      }}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        vodGenreFilter === g.genre
                          ? 'bg-purple-600 border-purple-500 text-white'
                          : 'bg-[#0A0D12] border-white/[0.08] text-slate-300 hover:text-white hover:border-white/20'
                      }`}
                    >
                      <span>{g.genre}</span>
                      <span className="font-mono-tabular text-[11px] text-slate-300/80">
                        ({g.count})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Barra de búsqueda y botón Agregar Película / Cuento Real */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={vodSearch}
                    onChange={(e) => setVodSearch(e.target.value)}
                    placeholder="Buscar película, serie, cuento o novela..."
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                  />
                </div>
                <select
                  value={vodGenreFilter}
                  onChange={(e) => {
                    setVodGenreFilter(e.target.value);
                    setVodDisplayLimit(500);
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-lg bg-[#121721] border border-white/[0.08] text-sm text-white focus:outline-none focus:border-rose-500"
                >
                  <option value="">Todas las categorías de película</option>
                  {(adminVodSummary?.genres || []).map((g) => (
                    <option key={g.genre} value={g.genre}>
                      {g.genre} ({g.count})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                {adminTotalCount > channels.length && (
                  <button
                    type="button"
                    onClick={() => setVodDisplayLimit(2500)}
                    className="min-h-[42px] px-3.5 py-2 rounded-lg border border-white/10 hover:bg-white/5 text-xs font-medium text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    Ver los {adminTotalCount.toLocaleString()} títulos
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowAddVod((v) => !v)}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Agregar Película / Cuento Real
                </button>
              </div>
            </div>

            {showAddVod && (
              <form
                onSubmit={(e) => void handleCreateVodItem(e)}
                className="bg-[#121721] border border-white/10 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
              >
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Nombre Real (con año)</label>
                  <input
                    type="text"
                    required
                    value={newVodName}
                    onChange={(e) => setNewVodName(e.target.value)}
                    placeholder="Ej. Toc Toc (2017)"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tipo en Carpeta VOD</label>
                  <select
                    value={newVodSubtype}
                    onChange={(e) => setNewVodSubtype(e.target.value as 'movie' | 'cuento')}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    <option value="movie">Película</option>
                    <option value="cuento">Cuento Infantil</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Categoría de Película</label>
                  <select
                    value={newVodSubtype === 'cuento' ? 'Cuentos Infantiles' : newVodGenre}
                    disabled={newVodSubtype === 'cuento'}
                    onChange={(e) => setNewVodGenre(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    <option value="Estrenos Acción">Estrenos Acción</option>
                    <option value="Estrenos Terror">Estrenos Terror</option>
                    <option value="Estrenos Comedia">Estrenos Comedia</option>
                    <option value="Estrenos Drama">Estrenos Drama</option>
                    <option value="Estrenos Ciencia Ficción">Estrenos Ciencia Ficción</option>
                    <option value="Estrenos Romance">Estrenos Romance</option>
                    <option value="Estrenos Animación">Estrenos Animación</option>
                    <option value="Películas Infantiles">Películas Infantiles</option>
                    <option value="Películas Netflix">Películas Netflix</option>
                    <option value="Películas Disney Premium">Películas Disney Premium</option>
                    <option value="Películas Paramount+">Películas Paramount+</option>
                    <option value="Películas Amazon Prime">Películas Amazon Prime</option>
                    <option value="Cine en Español">Cine en Español</option>
                    <option value="Estrenos 2026">Estrenos 2026</option>
                    <option value="Cuentos Infantiles">Cuentos Infantiles</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tiempo Real (minutos)</label>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    required
                    value={newVodMins}
                    onChange={(e) => setNewVodMins(e.target.value)}
                    placeholder="98"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Idioma</label>
                  <select
                    value={newVodLanguage}
                    onChange={(e) => setNewVodLanguage(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    <option value="Español Latino">Español Latino</option>
                    <option value="Español Castellano">Español Castellano</option>
                    <option value="Sub. Español">Subtitulada Español</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">País</label>
                    <select
                      value={newVodCountry}
                      onChange={(e) => setNewVodCountry(e.target.value as CountryCode)}
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                    >
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.flag} {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Calidad</label>
                    <select
                      value={newVodQuality}
                      onChange={(e) => setNewVodQuality(e.target.value as '4K' | 'FHD' | 'HD')}
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                    >
                      <option value="FHD">FHD</option>
                      <option value="4K">4K</option>
                      <option value="HD">HD</option>
                    </select>
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    URL Real de Película / Cuento (.mp4 / .m3u8)
                  </label>
                  <input
                    type="url"
                    required
                    value={newVodStream}
                    onChange={(e) => setNewVodStream(e.target.value)}
                    placeholder="https://archive.org/download/.../pelicula.mp4"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white cursor-pointer"
                  >
                    Guardar en Carpeta VOD
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddVod(false)}
                    className="px-4 py-2 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            {/* Tabla completa de la Carpeta VOD Admin */}
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[960px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3 px-4 font-medium">Nombre Real</th>
                    <th className="py-3 px-4 font-medium">Tipo</th>
                    <th className="py-3 px-4 font-medium">Categoría Película / Género</th>
                    <th className="py-3 px-4 font-medium">Tiempo Real</th>
                    <th className="py-3 px-4 font-medium">Película Real (.mp4 / .m3u8)</th>
                    <th className="py-3 px-4 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {channels.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-sm text-slate-400">
                        No se encontraron películas, series, cuentos ni novelas con ese filtro.
                      </td>
                    </tr>
                  ) : (
                    channels.map((ch) => {
                      const subtype = getAdminVodSubtype(ch);
                      const typeLabel =
                        subtype === 'novela'
                          ? 'Novela'
                          : subtype === 'series'
                            ? 'Serie'
                            : subtype === 'cuento'
                              ? 'Cuento Infantil'
                              : 'Película';
                      const typeBadgeClass =
                        subtype === 'novela'
                          ? 'bg-pink-600/20 text-pink-300 border-pink-500/30'
                          : subtype === 'series'
                            ? 'bg-sky-600/20 text-sky-300 border-sky-500/30'
                            : subtype === 'cuento'
                              ? 'bg-amber-600/20 text-amber-300 border-amber-500/30'
                              : 'bg-purple-600/20 text-purple-300 border-purple-500/30';
                      const durText = formatVodDuration(ch);
                      const totalEps =
                        ch.seasons?.reduce((acc, sn) => acc + (sn.episodes?.length || 0), 0) || 0;

                      return (
                        <tr key={ch.id} className="hover:bg-white/[0.02]">
                          <td className="py-3 px-4">
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono-tabular text-xs text-slate-500">
                                  #{ch.channelNumber}
                                </span>
                                <span className="font-medium text-white">{ch.name}</span>
                              </div>
                              <p className="text-[11px] text-slate-400 truncate max-w-[340px]">
                                {ch.language || 'Español'} · {ch.countryName || ch.countryCode} · {ch.nextProgram}
                              </p>
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded border text-xs font-medium ${typeBadgeClass}`}
                            >
                              {typeLabel}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-200 whitespace-nowrap">
                            {ch.genre || 'Películas VOD'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 font-mono-tabular text-xs font-semibold text-emerald-300">
                              <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              {durText}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            {editingStreamId === ch.id ? (
                              <div className="flex items-center gap-2">
                                <input
                                  type="url"
                                  value={editingStreamUrl}
                                  onChange={(e) => setEditingStreamUrl(e.target.value)}
                                  className="w-56 px-2.5 py-1 rounded bg-[#0A0D12] border border-white/15 text-xs text-white font-mono-tabular"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSaveStreamUrl(ch)}
                                  className="px-2.5 py-1 rounded bg-emerald-600 text-xs text-white cursor-pointer"
                                >
                                  Guardar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingStreamId(ch.id);
                                  setEditingStreamUrl(ch.streamUrl);
                                }}
                                title={ch.streamUrl}
                                className="text-xs text-slate-400 hover:text-white font-mono-tabular truncate max-w-[230px] block cursor-pointer"
                              >
                                {ch.streamUrl || 'Sin archivo directo'}
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {totalEps > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setEpisodesModalChannel(ch)}
                                  className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/30 text-xs font-medium text-sky-200 cursor-pointer"
                                >
                                  Capítulos ({totalEps})
                                </button>
                              )}
                              {ch.streamUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewVodModal({
                                      title: ch.name,
                                      subtitle: `${typeLabel} · ${ch.genre || 'VOD'} · ${ch.language || 'Español'}`,
                                      duration: durText,
                                      streamUrl: ch.streamUrl,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  Ver Real
                                </button>
                              )}
                              {ch.streamUrl && (
                                <button
                                  type="button"
                                  disabled={downloadingChannelVideoId === ch.id}
                                  onClick={() => void handleDownloadCatalogVideo(ch)}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                                  title="Descargar archivo MP4"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {(ch.id.startsWith('mov-custom-') || ch.id.startsWith('cuento-custom-') || ch.id.startsWith('custom-')) && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteChannel(ch)}
                                  className="p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                                  aria-label="Eliminar VOD"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              {adminTotalCount > channels.length && (
                <div className="p-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <span>
                    Mostrando {channels.length.toLocaleString()} de {adminTotalCount.toLocaleString()} títulos en la carpeta VOD Admin
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVodDisplayLimit((n) => Math.min(n + 250, 3000))}
                      className="px-3.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-white cursor-pointer"
                    >
                      Mostrar 250 más
                    </button>
                    <button
                      type="button"
                      onClick={() => setVodDisplayLimit(3000)}
                      className="px-3.5 py-1.5 rounded-lg bg-rose-600/20 border border-rose-500/40 hover:bg-rose-600/30 text-rose-200 cursor-pointer"
                    >
                      Mostrar todos
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: PLUGINS & M3U IMPORTER */}
        {tab === 'plugins' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {plugins.map((plugin) => (
                <div
                  key={plugin.id}
                  className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Puzzle className="w-4 h-4 text-rose-400 shrink-0" />
                      <h3 className="text-sm font-semibold text-white">{plugin.name}</h3>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">{plugin.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTogglePlugin(plugin)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
                      plugin.enabled
                        ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-white/5 text-slate-400 border border-white/10'
                    }`}
                  >
                    {plugin.enabled ? 'Activo' : 'Desactivado'}
                  </button>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => void handleImportM3U(e)}
              className="bg-[#121721] border border-white/[0.08] rounded-xl p-6 space-y-4"
            >
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-rose-400" />
                  Plugin Importador de Listas M3U / IPTV
                </h3>
                <p className="text-xs text-slate-400">
                  Pega el contenido de una lista #EXTM3U o ingresa la URL pública de un archivo .m3u/.m3u8
                  para cargar hasta 50 canales con transmisión real en el país seleccionado.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">País de destino</label>
                  <select
                    value={m3uCountry}
                    onChange={(e) =>
                      setM3uCountry(e.target.value as CountryCode | 'INT' | 'MX')
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                    <option value="MX">🇲🇽 México (Cine)</option>
                    <option value="INT">🌎 Internacional</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Categoría</label>
                  <select
                    value={m3uCategory}
                    onChange={(e) => setM3uCategory(e.target.value as ChannelCategory)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white"
                  >
                    <option value="open">Señal Abierta</option>
                    <option value="premium">Premium / Paga</option>
                    <option value="football">Fútbol</option>
                    <option value="mexican_movies">Películas, Series y Cine</option>
                    <option value="adult">Adultos +18</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">URL de Lista M3U (opcional)</label>
                  <input
                    type="url"
                    value={m3uUrl}
                    onChange={(e) => setM3uUrl(e.target.value)}
                    placeholder="https://ejemplo.com/lista.m3u8"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  O pega el texto #EXTM3U directamente
                </label>
                <textarea
                  rows={4}
                  value={m3uText}
                  onChange={(e) => setM3uText(e.target.value)}
                  placeholder={`#EXTM3U\n#EXTINF:-1 group-title="Noticias",Canal Perú Vivo\nhttps://servidor-cdn.ejemplo/peru/playlist.m3u8`}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                />
              </div>

              <button
                type="submit"
                disabled={importingM3u}
                className="px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {importingM3u ? 'Importando...' : 'Importar Canales al Servidor'}
              </button>
            </form>
          </div>
        )}

        {/* TAB DEMOS: GENERACIÓN AUTOMÁTICA DE DEMOS POR MARCA DE TV / TELÉFONO Y APP */}
        {tab === 'demos' && (
          <div className="space-y-6">
            <form
              onSubmit={(e) => void handleCreateDemo(e)}
              className="bg-[#121721] border border-white/[0.08] rounded-xl p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-400" />
                    Generar Demo para Smart TV o Teléfono (Según Marca y App Instalada)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Elige el tipo de dispositivo, marca del televisor o celular, app instalada (SS IPTV, IPTV Smarters, TiviMate, Televizo, etc.) y paquete. El sistema genera enlaces M3U/M8U válidos listos para entregar.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={blockingAllUsers}
                    onClick={() => setConfirmBulkAction('block_m3u')}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-xs font-medium text-amber-200 cursor-pointer"
                  >
                    Bloquear M3U Activos
                  </button>
                  <button
                    type="button"
                    disabled={purgingDemos}
                    onClick={() => setConfirmBulkAction('purge_demos')}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-xs font-medium text-rose-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {purgingDemos ? 'Borrando...' : 'Borrar Todos los Demos'}
                  </button>
                </div>
              </div>

              {(confirmBulkAction === 'purge_demos' || confirmBulkAction === 'block_m3u') && (
                <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/45 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-rose-100">
                    {confirmBulkAction === 'purge_demos'
                      ? '¿Borrar TODOS los demos y revocar todos sus enlaces M3U en el servidor?'
                      : '¿Bloquear TODOS los enlaces M3U de clientes activos y demos activos en el servidor?'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmBulkAction(null)}
                      className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={purgingDemos || blockingAllUsers}
                      onClick={() =>
                        void (confirmBulkAction === 'purge_demos'
                          ? handlePurgeAllDemos()
                          : handleBlockAllUsers())
                      }
                      className="px-3.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 font-semibold text-white cursor-pointer"
                    >
                      Confirmar
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Tipo de Dispositivo del Cliente
                  </label>
                  <select
                    value={demoDeviceType}
                    onChange={(e) => {
                      const nextType = e.target.value as DemoDeviceType;
                      setDemoDeviceType(nextType);
                      const matchingBrand = IPTV_DEVICE_BRANDS.find(
                        (b) => b.deviceType === nextType
                      );
                      if (matchingBrand) {
                        setDemoBrand(matchingBrand.label);
                        if (matchingBrand.recommendedApps.length > 0) {
                          setDemoApp(matchingBrand.recommendedApps[0]);
                        }
                      }
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="smart_tv">Smart TV (Televisor)</option>
                    <option value="phone">Teléfono Celular / Tablet</option>
                    <option value="tv_box">TV Box / Stick / PC</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Marca del Televisor o Teléfono
                  </label>
                  <select
                    value={demoBrand}
                    onChange={(e) => {
                      const nextLabel = e.target.value;
                      setDemoBrand(nextLabel);
                      const bObj = IPTV_DEVICE_BRANDS.find((b) => b.label === nextLabel);
                      if (bObj) {
                        setDemoDeviceType(bObj.deviceType);
                        if (bObj.recommendedApps.length > 0) {
                          setDemoApp(bObj.recommendedApps[0]);
                        }
                      }
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    {IPTV_DEVICE_BRANDS.map((b) => (
                      <option key={b.id} value={b.label}>
                        {b.label} ({b.platform})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Aplicación IPTV Instalada
                  </label>
                  <select
                    value={demoApp}
                    onChange={(e) => setDemoApp(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    {IPTV_SUPPORTED_APPS.map((app) => (
                      <option key={app.id} value={app.name}>
                        {app.name} ({app.protocol})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div className="lg:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">
                    Nombre o referencia del cliente (opcional)
                  </label>
                  <input
                    type="text"
                    value={demoName}
                    onChange={(e) => setDemoName(e.target.value)}
                    placeholder="Ej. Carlos Samsung 55 / Celular Android"
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Paquete del Demo</label>
                  <select
                    value={demoPackageId}
                    onChange={(e) => setDemoPackageId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="pkg-premium">
                      Premium ({catalogSummary.prmLive} TV + Fútbol + VOD)
                    </option>
                    <option value="pkg-intermedio">
                      Clásico ({catalogSummary.clsLive} TV + VOD)
                    </option>
                    <option value="pkg-estandar">
                      Standar ({catalogSummary.estLive} TV + VOD)
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Duración</label>
                  <input
                    type="number"
                    min={1}
                    max={
                      demoDurationUnit === 'years'
                        ? 10
                        : demoDurationUnit === 'months'
                          ? 120
                          : demoDurationUnit === 'days'
                            ? 3650
                            : demoDurationUnit === 'hours'
                              ? 8760
                              : 43200
                    }
                    required
                    value={demoDurationValue}
                    onChange={(e) => setDemoDurationValue(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Unidad de tiempo</label>
                  <select
                    value={demoDurationUnit}
                    onChange={(e) => setDemoDurationUnit(e.target.value as DemoDurationUnit)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="minutes">Minutos</option>
                    <option value="hours">Horas</option>
                    <option value="days">Días</option>
                    <option value="months">Meses</option>
                    <option value="years">Años</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    MAC o Código TV de la App (opcional)
                  </label>
                  <input
                    type="text"
                    value={demoIdentifier}
                    onChange={(e) => setDemoIdentifier(e.target.value)}
                    placeholder="Ej. Código PIN SS IPTV o MAC Smart IPTV"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {(
                      [
                        ['30 min', 30, 'minutes'],
                        ['24 horas', 24, 'hours'],
                        ['7 días', 7, 'days'],
                        ['1 mes', 1, 'months'],
                        ['1 año', 1, 'years'],
                      ] as const
                    ).map(([label, val, unit]) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setDemoDurationValue(val);
                          setDemoDurationUnit(unit);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 hover:border-amber-400/50 text-slate-300 hover:text-white cursor-pointer"
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    disabled={creatingDemo}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    {creatingDemo ? 'Generando Demo...' : 'Crear Demo con App y URLs'}
                  </button>
                </div>
              </div>
            </form>

            {createdDemoCreds && (
              <div className="bg-[#121721] border border-emerald-500/40 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <p className="text-sm font-semibold text-emerald-300">
                      Demo Generado · {createdDemoCreds.brand || 'Smart TV'} ·{' '}
                      {createdDemoCreds.appName || 'App IPTV'} ({createdDemoCreds.durationLabel})
                    </p>
                    <p className="text-xs text-slate-400">
                      {createdDemoCreds.planName} · Entrega estas credenciales exactas según la app elegida.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreatedDemoCreds(null)}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>

                <IptvAppCredentialsBox
                  serverUrl={createdDemoCreds.serverUrl || publicOrigin}
                  usuario={createdDemoCreds.iptvCode || ''}
                  token={createdDemoCreds.iptvKey || ''}
                  appName={createdDemoCreds.appName || demoApp}
                  email={createdDemoCreds.email}
                  password={createdDemoCreds.password}
                  planName={createdDemoCreds.planName}
                  durationLabel={createdDemoCreds.durationLabel}
                  expiresAt={createdDemoCreds.expiresAt}
                  accent="emerald"
                  title={`Servidor Stream y Datos para ${createdDemoCreds.appName || demoApp}`}
                  onDownload={(u, f) =>
                    void handleDownloadPlaylistFile(u.replace(publicOrigin, origin), f)
                  }
                />
              </div>
            )}

            <div className="bg-[#121721] border border-white/[0.08] rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3.5 px-4 font-medium">Demo / Enlaces .M3U y .M8U</th>
                    <th className="py-3.5 px-4 font-medium">Equipo / Marca & App</th>
                    <th className="py-3.5 px-4 font-medium">Plan Asignado</th>
                    <th className="py-3.5 px-4 font-medium">Expira</th>
                    <th className="py-3.5 px-4 font-medium">Estado</th>
                    <th className="py-3.5 px-4 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {demos.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        Aún no has creado cuentas Demo para TV o Celular.
                      </td>
                    </tr>
                  ) : (
                    demos.map((d) => {
                      const expired = d.demoExpiresAt ? Date.parse(d.demoExpiresAt) <= Date.now() : false;
                      const isActive = d.serviceEnabled && !expired;
                      const busy = demoBusyId === d.id;
                      const demoSlug =
                        d.planTier === 'full_futbol' || d.planTier === 'vip_total'
                          ? 'premium'
                          : d.planTier === 'estandar'
                            ? 'clasico'
                            : 'standar';
                      const demoUser = d.iptvCode || d.name;
                      const demoKey = d.iptvKey || '';
                      const demoM3uUrl = `${publicOrigin}/${demoSlug}.m3u?usuario=${encodeURIComponent(demoUser)}&token=${encodeURIComponent(demoKey)}`;
                      const demoM8uUrl = `${publicOrigin}/${demoSlug}.m8u?usuario=${encodeURIComponent(demoUser)}&token=${encodeURIComponent(demoKey)}`;
                      const safeDemoFile = demoUser.replace(/[^a-zA-Z0-9_-]/g, '_');
                      const isExpanded = expandedDemoRowId === d.id;
                      return (
                        <React.Fragment key={d.id}>
                          <tr className="hover:bg-white/[0.02]">
                            <td className="py-3.5 px-4 space-y-1.5">
                              <div className="font-medium text-white">{d.name}</div>
                              <div className="text-slate-400 font-mono-tabular">{d.email}</div>
                              {d.iptvCode && d.iptvKey && (
                                <div className="space-y-1 pt-0.5">
                                  <div className="text-[10px] text-cyan-300 font-mono-tabular">
                                    U: {d.iptvCode} · C: {d.iptvKey}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] text-emerald-300 font-semibold w-8 shrink-0">
                                      M3U
                                    </span>
                                    <input
                                      type="text"
                                      readOnly
                                      value={isActive ? demoM3uUrl : 'DEMO VENCIDO — LINK INVALIDADO'}
                                      className="w-56 px-2 py-0.5 rounded bg-[#0A0D12] border border-white/10 text-[10px] text-emerald-300 font-mono-tabular"
                                    />
                                    <button
                                      type="button"
                                      disabled={!isActive}
                                      onClick={() => copyTvValue(`row-m3u-${d.id}`, demoM3uUrl)}
                                      className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] text-white cursor-pointer"
                                    >
                                      {copiedTvKey === `row-m3u-${d.id}` ? 'OK' : 'Copiar'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!isActive}
                                      onClick={() =>
                                        void handleDownloadPlaylistFile(
                                          demoM3uUrl,
                                          `demo-${demoSlug}-${safeDemoFile}.m3u`
                                        )
                                      }
                                      className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] text-white cursor-pointer"
                                      title="Descargar .M3U con canales"
                                    >
                                      .M3U
                                    </button>
                                    {isActive && (
                                      <a
                                        href={demoM3uUrl.replace(publicOrigin, origin)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-1.5 py-0.5 rounded bg-cyan-600/25 hover:bg-cyan-600/40 text-[10px] text-cyan-200"
                                      >
                                        Abrir
                                      </a>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] text-amber-300 font-semibold w-8 shrink-0">
                                      M8U
                                    </span>
                                    <input
                                      type="text"
                                      readOnly
                                      value={isActive ? demoM8uUrl : 'DEMO VENCIDO — LINK INVALIDADO'}
                                      className="w-56 px-2 py-0.5 rounded bg-[#0A0D12] border border-white/10 text-[10px] text-amber-300 font-mono-tabular"
                                    />
                                    <button
                                      type="button"
                                      disabled={!isActive}
                                      onClick={() => copyTvValue(`row-m8u-${d.id}`, demoM8uUrl)}
                                      className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] text-white cursor-pointer"
                                    >
                                      {copiedTvKey === `row-m8u-${d.id}` ? 'OK' : 'Copiar'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!isActive}
                                      onClick={() =>
                                        void handleDownloadPlaylistFile(
                                          demoM8uUrl,
                                          `demo-${demoSlug}-${safeDemoFile}.m8u`
                                        )
                                      }
                                      className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] text-white cursor-pointer"
                                      title="Descargar .M8U con canales"
                                    >
                                      .M8U
                                    </button>
                                    {isActive && (
                                      <a
                                        href={demoM8uUrl.replace(publicOrigin, origin)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-1.5 py-0.5 rounded bg-cyan-600/25 hover:bg-cyan-600/40 text-[10px] text-cyan-200"
                                      >
                                        Abrir
                                      </a>
                                    )}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="text-slate-200 font-medium">
                                {d.demoBrand || 'Smart TV / Web'}
                              </div>
                              <div className="text-[11px] text-emerald-300">
                                {d.demoApp || 'IPTV Smarters / SS IPTV'}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-200">
                              {PLAN_DEFINITIONS[d.planTier].shortName}
                            </td>
                            <td className="py-3.5 px-4 font-mono-tabular">
                              <div className="text-white">
                                {d.demoExpiresAt
                                  ? new Date(d.demoExpiresAt).toLocaleString('es-PE', {
                                      dateStyle: 'short',
                                      timeStyle: 'short',
                                    })
                                  : '—'}
                              </div>
                              <div className={isActive ? 'text-emerald-300' : 'text-rose-400'}>
                                {formatDemoRemaining(d.demoExpiresAt)}
                              </div>
                            </td>
                            <td className="py-3.5 px-4">
                              <span
                                className={`px-2.5 py-1 rounded-md font-medium ${
                                  isActive
                                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-rose-600/20 text-rose-300 border border-rose-500/30'
                                }`}
                              >
                                {isActive ? 'Demo Activo' : 'Desactivado'}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                                {d.iptvKey && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedDemoRowId((prev) => (prev === d.id ? null : d.id))
                                      }
                                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-emerald-200 cursor-pointer"
                                    >
                                      {isExpanded ? 'Ocultar Box' : 'Ver Servidor / URLs'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        copyTvValue(
                                          `row-demo-${d.id}`,
                                          `📺 Demo ${d.demoApp || 'XCIPTV Player'} (${PLAN_DEFINITIONS[d.planTier].shortName})\nServidor: ${publicOrigin}\nUsuario: ${demoUser}\nClave: ${demoKey}\nM3U: ${demoM3uUrl}\nM8U: ${demoM8uUrl}`
                                        )
                                      }
                                      className="px-2.5 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-cyan-200 cursor-pointer"
                                    >
                                      {copiedTvKey === `row-demo-${d.id}` ? 'Copiado' : 'Copiar Servidor'}
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleExtendDemo(d, 24, 'hours')}
                                  className="px-2.5 py-1.5 rounded-lg border border-white/10 hover:bg-white/5 text-slate-200 cursor-pointer disabled:opacity-50"
                                >
                                  +24h
                                </button>
                                {isActive && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleDeactivateDemo(d)}
                                    className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 text-amber-300 hover:bg-amber-500/10 cursor-pointer disabled:opacity-50"
                                  >
                                    Desactivar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDeleteDemo(d)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 cursor-pointer disabled:opacity-50"
                                  aria-label="Eliminar demo"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && d.iptvKey && (
                            <tr className="bg-[#0A0D12]/80">
                              <td colSpan={6} className="p-4">
                                <IptvAppCredentialsBox
                                  serverUrl={publicOrigin}
                                  usuario={demoUser}
                                  token={demoKey}
                                  appName={d.demoApp || 'XCIPTV Player'}
                                  email={d.email}
                                  planName={PLAN_DEFINITIONS[d.planTier].name}
                                  adultEnabled={Boolean(d.adultEnabled)}
                                  expiresAt={d.demoExpiresAt || undefined}
                                  accent="cyan"
                                  title={`Links .M3U / .M8U y Servidor para ${d.name} (${PLAN_DEFINITIONS[d.planTier].shortName})`}
                                  onDownload={(u, f) =>
                                    void handleDownloadPlaylistFile(u.replace(publicOrigin, origin), f)
                                  }
                                />
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: PANELES DE REVENDEDORES */}
        {tab === 'resellers' && (
          <div className="space-y-6">
            {/* Barra de Sincronización Firebase Cliente (Opción 1) */}
            <div
              className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                firebaseCloudConnected
                  ? 'bg-emerald-950/25 border-emerald-500/35'
                  : 'bg-amber-950/25 border-amber-500/35'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <Cloud
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    firebaseCloudConnected ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                />
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-white">
                    {firebaseCloudConnected
                      ? 'Sincronización Firebase Cliente Activa (Vista Previa ↔ Enlace Público)'
                      : 'Sincroniza tus revendedores entre Vista Previa y Enlace Público'}
                  </p>
                  <p className="text-[11px] text-slate-300">
                    {firebaseCloudConnected
                      ? 'Cada revendedor que creas o actualizas se respalda en Firestore con tu cuenta Administrador (viejoramironino@gmail.com) y se importa automáticamente al abrir tu Panel Maestro.'
                      : 'Conecta tu Google Admin (viejoramironino@gmail.com) en Firebase para respaldar en la nube los paneles creados aquí y sincronizarlos automáticamente.'}
                  </p>
                </div>
              </div>
              {firebaseCloudConnected ? (
                <button
                  type="button"
                  disabled={cloudSyncing}
                  onClick={() => void syncResellersWithCloud(false)}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                  {cloudSyncing ? 'Sincronizando...' : 'Sincronizar Nube Ahora'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleConnectFirebaseCloud()}
                  className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  Conectar Google (Firebase Sync)
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Formulario Crear Panel de Revendedor (Solo Nombre + Auto-generación Firebase Auth + Firestore) */}
              <form
                onSubmit={(e) => void handleCreateReseller(e)}
                noValidate
                className="lg:col-span-5 bg-[#121721] border border-emerald-500/30 rounded-xl p-5 space-y-4"
              >
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-white flex items-center gap-2">
                    <Store className="w-4 h-4 text-emerald-400" />
                    Crear Revendedor (Firebase Auth + Firestore)
                  </h2>
                  <p className="text-xs text-slate-400">
                    Solo pide el <strong>Nombre</strong>. Genera correo (<span className="font-mono-tabular text-emerald-300">nombre@miapp.com</span>) y clave aleatoria de 8 caracteres en Firebase Auth y guarda en <span className="font-mono-tabular text-slate-300">revendedores</span>.
                  </p>
                </div>

                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Nombre del Revendedor <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={resellerName}
                    onChange={(e) => setResellerName(e.target.value)}
                    placeholder="Ej. Carlos Mendoza"
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500"
                  />
                </div>

                <div className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.08] space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Correo que se generará:</span>
                    <strong className="text-emerald-300 font-mono-tabular">
                      {resellerName.trim() ? generateResellerCorreo(resellerName) : 'nombre@miapp.com'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Clave aleatoria:</span>
                    <strong className="text-amber-300 font-mono-tabular">8 caracteres automáticos</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Estado inicial:</span>
                    <span className="text-slate-300">demosHoy=0 · activo=true · esAdmin=false</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs text-slate-300">Créditos iniciales (opcional)</label>
                  <select
                    value={resellerInitialPack}
                    onChange={(e) => setResellerInitialPack(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">0 créditos (o cantidad manual abajo)</option>
                    {RESELLER_CREDIT_PACKS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.baseCredits} créditos ({p.priceLabel}) + {p.bonusCredits} extras = {p.totalCredits} créditos
                      </option>
                    ))}
                  </select>
                  {!resellerInitialPack && (
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={resellerInitialCustomCredits}
                      onChange={(e) => setResellerInitialCustomCredits(e.target.value)}
                      placeholder="Cantidad manual opcional (ej. 0, 10, 30)"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular placeholder:text-slate-500"
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={creatingReseller}
                  className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {creatingReseller
                    ? 'Creando en Firebase Auth y Firestore...'
                    : 'Crear Revendedor (Correo + Clave 8 Chars)'}
                </button>
              </form>

              {/* Confirmación + Órdenes Pendientes */}
              <div className="lg:col-span-7 space-y-5">
                {createdResellerInfo && (
                  <div className="bg-emerald-950/35 border border-emerald-500/45 rounded-xl p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-emerald-200 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          Panel Listo: {createdResellerInfo.reseller.name}
                        </p>
                        <p className="text-xs text-slate-300 mt-0.5">
                          Link público generado automáticamente (funciona sin correo AI Studio y permite descargar la app en PC o teléfono).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreatedResellerInfo(null)}
                        className="text-xs text-slate-400 hover:text-white cursor-pointer"
                      >
                        Cerrar
                      </button>
                    </div>

                    <div
                      className={`p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                        createdResellerInfo.cloudSynced || firebaseCloudConnected
                          ? 'bg-emerald-950/50 border-emerald-500/35 text-emerald-200'
                          : 'bg-amber-950/45 border-amber-500/40 text-amber-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Cloud className="w-3.5 h-3.5 shrink-0" />
                        {createdResellerInfo.cloudSynced || firebaseCloudConnected
                          ? 'Sincronizado automáticamente en Firebase Cloud para enlace público.'
                          : 'Pendiente de respaldo en la nube: conecta Google Admin para sincronizar el link público automáticamente.'}
                      </span>
                      {!(createdResellerInfo.cloudSynced || firebaseCloudConnected) && (
                        <button
                          type="button"
                          onClick={() => void handleConnectFirebaseCloud()}
                          className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-medium cursor-pointer shrink-0"
                        >
                          Conectar y Sincronizar Ahora
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-slate-400 block">Correo generado</span>
                          <strong className="text-white font-mono-tabular break-all">
                            {createdResellerInfo.reseller.email}
                          </strong>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            copyResellerText('created-email', createdResellerInfo.reseller.email)
                          }
                          title="Copiar correo"
                          className="p-1.5 rounded-md bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0"
                        >
                          {copiedResellerKey === 'created-email' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-slate-400 block">Contraseña generada</span>
                          <strong className="text-amber-300 font-mono-tabular">
                            {showCreatedResellerPwd ? createdResellerInfo.password : '••••••••••'}
                          </strong>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setShowCreatedResellerPwd((prev) => !prev)}
                            title={showCreatedResellerPwd ? 'Ocultar contraseña' : 'Ver contraseña'}
                            className="p-1.5 rounded-md bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                          >
                            {showCreatedResellerPwd ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              copyResellerText('created-pwd', createdResellerInfo.password)
                            }
                            title="Copiar contraseña"
                            className="p-1.5 rounded-md bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                          >
                            {copiedResellerKey === 'created-pwd' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px] text-slate-400 block">
                        Link público de ingreso (PC y Teléfono · sin cuenta Google/AI Studio):
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={createdResellerInfo.reseller.loginUrl}
                          className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-emerald-300 font-mono-tabular"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            copyResellerText('created-link', createdResellerInfo.reseller.loginUrl)
                          }
                          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedResellerKey === 'created-link' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          Copiar Link Público
                        </button>
                        {(() => {
                          try {
                            const pubUrl = new URL(createdResellerInfo.reseller.loginUrl);
                            const slugParam =
                              pubUrl.searchParams.get('revendedor') ||
                              createdResellerInfo.reseller.resellerSlug ||
                              '';
                            if (pubUrl.origin !== window.location.origin && slugParam) {
                              const previewUrl = `${window.location.origin}/?revendedor=${encodeURIComponent(slugParam)}`;
                              return (
                                <button
                                  type="button"
                                  onClick={() => copyResellerText('created-preview-link', previewUrl)}
                                  className="px-3 py-2 rounded-lg bg-[#121721] border border-cyan-500/40 hover:bg-cyan-600/20 text-xs font-medium text-cyan-200 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  {copiedResellerKey === 'created-preview-link' ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <Link2 className="w-3.5 h-3.5" />
                                  )}
                                  {copiedResellerKey === 'created-preview-link'
                                    ? 'Link Previa Copiado'
                                    : 'Copiar Link Vista Previa'}
                                </button>
                              );
                            }
                          } catch {
                            // ignore invalid URL
                          }
                          return null;
                        })()}
                        <button
                          type="button"
                          onClick={() => {
                            const r = createdResellerInfo.reseller;
                            const msg = `🎬 *PANEL DE REVENDEDOR — GLOBALVISION TV*\n\n🔗 *Link público (PC y Teléfono, sin correo AI Studio):* ${r.loginUrl}\n📲 *Descargar App:* Abre el link y pulsa "Descargar App (PC / Móvil)"\n📧 *Correo:* ${r.email}\n🔑 *Contraseña:* ${createdResellerInfo.password}\n🪙 *Créditos disponibles:* ${r.resellerCredits ?? 0} (sin vencimiento)\n\n📌 Reglas del servicio:\n• 1 crédito = 1 cuenta en Televisor (30 días)\n• 1 crédito = 1 cuenta en Celular / PC / Notebook (30 días)\n• En el día 31 se bloquea automáticamente y requiere renovación\n• Demos ilimitados gratis hasta 24 horas`;
                            copyResellerText('created-wa', msg);
                          }}
                          className="px-3 py-2 rounded-lg bg-[#121721] border border-emerald-500/40 hover:bg-emerald-600/20 text-xs font-medium text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedResellerKey === 'created-wa' ? '¡Copiado para WhatsApp!' : 'Copiar para WhatsApp'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tabla de Tarifas + Pedidos Pendientes */}
                <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Coins className="w-4 h-4 text-amber-400" />
                      Packs Oficiales de Créditos (Sin Vencimiento) &amp; Pedidos ({pendingResellerOrders.length} pendientes)
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    {RESELLER_CREDIT_PACKS.map((p) => (
                      <div key={p.id} className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.07] space-y-1">
                        <p className="font-semibold text-white">{p.baseCredits} créditos · {p.priceLabel}</p>
                        <p className="text-emerald-300 font-medium">+ {p.bonusCredits} créditos extras = {p.totalCredits} totales</p>
                        <p className="text-[11px] text-slate-400">Sin fecha de vencimiento</p>
                      </div>
                    ))}
                  </div>

                  {resellerOrders.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                      <p className="text-xs font-semibold text-slate-300">Solicitudes de compra de créditos:</p>
                      <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                        {resellerOrders.map((o) => (
                          <div
                            key={o.id}
                            className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                          >
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-semibold text-white truncate">
                                {o.resellerName || 'Revendedor'} ({o.resellerEmail})
                              </p>
                              <p className="text-emerald-300 font-mono-tabular">
                                {o.baseCredits} créditos (${o.priceAmount.toLocaleString('es-CL')}) + {o.bonusCredits} extras = {o.totalCredits} créditos
                              </p>
                              {o.paymentNote && (
                                <p className="text-[11px] text-slate-400">Nota: {o.paymentNote}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {o.status === 'pending' ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={resolvingOrderId === o.id}
                                    onClick={() => void handleResolveOrder(o.id, 'approve')}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white cursor-pointer"
                                  >
                                    Aprobar (+{o.totalCredits})
                                  </button>
                                  <button
                                    type="button"
                                    disabled={resolvingOrderId === o.id}
                                    onClick={() => void handleResolveOrder(o.id, 'reject')}
                                    className="px-2.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/35 text-xs text-rose-200 cursor-pointer"
                                  >
                                    Rechazar
                                  </button>
                                </>
                              ) : (
                                <span
                                  className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                                    o.status === 'approved'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-rose-500/15 text-rose-300'
                                  }`}
                                >
                                  {o.status === 'approved' ? 'Aprobado' : 'Rechazado'}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Lista de Revendedores Registrados */}
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white">
                  Paneles de Revendedores Activos ({resellers.length})
                </h3>
                <span className="text-xs text-slate-400">
                  1 crédito = 30 días en Televisor o Celular/PC/Notebook · Día 31 bloqueo automático
                </span>
              </div>

              {resellers.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  Aún no has creado paneles de revendedores. Usa el formulario superior para crear el primero.
                </p>
              ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  {resellers.map((r) => (
                    <div
                      key={r.id}
                      className="p-4 rounded-xl bg-[#0A0D12] border border-white/[0.08] space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-white truncate">{r.name}</p>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                                r.serviceEnabled
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {r.serviceEnabled ? 'Conectado al Maestro' : 'Suspendido'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 font-mono-tabular truncate">
                            {r.email} · {r.lastLoginAt ? `Último ingreso: ${new Date(r.lastLoginAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}` : 'Pendiente primer ingreso'}
                          </p>
                        </div>
                        <div className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-right shrink-0">
                          <span className="text-[10px] text-amber-200 block">Créditos (sin vencimiento)</span>
                          <strong className="text-base font-mono-tabular text-amber-300">
                            {r.resellerCredits ?? 0}
                          </strong>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                        <div className="p-2 rounded-lg bg-[#121721] border border-white/[0.06]">
                          <span className="text-slate-400 block">Clientes Activos</span>
                          <strong className="text-emerald-300 font-mono-tabular">{r.activeClientsCount}</strong>
                        </div>
                        <div className="p-2 rounded-lg bg-[#121721] border border-white/[0.06]">
                          <span className="text-slate-400 block">Bloq. Día 31</span>
                          <strong className="text-rose-300 font-mono-tabular">{r.expiredClientsCount}</strong>
                        </div>
                        <div className="p-2 rounded-lg bg-[#121721] border border-white/[0.06]">
                          <span className="text-slate-400 block">Demos (24h)</span>
                          <strong className="text-cyan-300 font-mono-tabular">{r.demosCount}</strong>
                        </div>
                      </div>

                      {/* Link Propio */}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={r.loginUrl}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-emerald-300 font-mono-tabular"
                        />
                        <button
                          type="button"
                          onClick={() => copyResellerText(`link:${r.id}`, r.loginUrl)}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] font-medium text-emerald-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          {copiedResellerKey === `link:${r.id}` ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Link2 className="w-3 h-3" />
                          )}
                          {copiedResellerKey === `link:${r.id}` ? 'Copiado' : 'Copiar Link'}
                        </button>
                      </div>

                      {/* Cargar Packs o Créditos Directos */}
                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.06]">
                        {RESELLER_CREDIT_PACKS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            disabled={resellerBusyId === r.id}
                            onClick={() => void handleAddCreditsToReseller(r, { packId: p.id })}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-600/15 hover:bg-amber-600/30 border border-amber-500/35 text-[11px] font-medium text-amber-200 cursor-pointer disabled:opacity-50"
                          >
                            +{p.baseCredits}+{p.bonusCredits} ({p.totalCredits})
                          </button>
                        ))}
                        <div className="flex items-center gap-1 ml-auto">
                          <input
                            type="number"
                            min={1}
                            max={10000}
                            value={customCreditsByReseller[r.id] || ''}
                            onChange={(e) =>
                              setCustomCreditsByReseller((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                            placeholder="+Créditos"
                            className="w-24 px-2 py-1 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-white font-mono-tabular"
                          />
                          <button
                            type="button"
                            disabled={resellerBusyId === r.id}
                            onClick={() => {
                              const amt = Number(customCreditsByReseller[r.id]);
                              if (Number.isInteger(amt) && amt > 0) {
                                void handleAddCreditsToReseller(r, { customCredits: amt });
                              } else {
                                setError('Ingresa una cantidad entera positiva de créditos.');
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-medium text-white cursor-pointer"
                          >
                            Cargar
                          </button>
                        </div>
                      </div>

                      {/* Cambiar Clave / Clave Auto / Suspender / Eliminar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <div className="relative">
                            <input
                              type={showEditResellerPwdById[r.id] ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={newPasswordByReseller[r.id] || ''}
                              onChange={(e) =>
                                setNewPasswordByReseller((prev) => ({
                                  ...prev,
                                  [r.id]: e.target.value,
                                }))
                              }
                              placeholder="Nueva clave (mín. 8)"
                              className="w-36 pl-2.5 pr-8 py-1 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-white font-mono-tabular"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setShowEditResellerPwdById((prev) => ({
                                  ...prev,
                                  [r.id]: !prev[r.id],
                                }))
                              }
                              aria-label={
                                showEditResellerPwdById[r.id] ? 'Ocultar clave' : 'Ver clave'
                              }
                              title={showEditResellerPwdById[r.id] ? 'Ocultar clave' : 'Ver clave'}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-white cursor-pointer"
                            >
                              {showEditResellerPwdById[r.id] ? (
                                <EyeOff className="w-3 h-3" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={resellerBusyId === r.id}
                            onClick={() => void handleUpdateResellerPassword(r, false)}
                            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-white cursor-pointer"
                          >
                            Cambiar clave
                          </button>
                          <button
                            type="button"
                            disabled={resellerBusyId === r.id}
                            onClick={() => void handleUpdateResellerPassword(r, true)}
                            className="px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/30 text-[11px] text-cyan-200 cursor-pointer"
                          >
                            Clave Auto
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleInspectReseller(r)}
                            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium text-slate-200 cursor-pointer"
                          >
                            {expandedResellerId === r.id ? 'Ocultar Detalle' : 'Ver Conexión / Clientes'}
                          </button>
                          <button
                            type="button"
                            disabled={resellerBusyId === r.id}
                            onClick={() => void handleToggleResellerStatus(r)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                              r.serviceEnabled
                                ? 'bg-amber-600/20 text-amber-200 hover:bg-amber-600/35'
                                : 'bg-emerald-600/20 text-emerald-200 hover:bg-emerald-600/35'
                            }`}
                          >
                            {r.serviceEnabled ? 'Suspender' : 'Activar'}
                          </button>
                          <button
                            type="button"
                            disabled={resellerBusyId === r.id}
                            onClick={() => void handleDeleteReseller(r)}
                            className="px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 text-[11px] text-rose-200 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Eliminar
                          </button>
                        </div>
                      </div>

                      {expandedResellerId === r.id && (
                        <div className="p-3 rounded-lg bg-[#121721] border border-emerald-500/25 space-y-2 text-[11px]">
                          {resellerDetailsById[r.id]?.loading ? (
                            <p className="text-slate-400">Sincronizando datos del panel conectado...</p>
                          ) : (
                            <>
                              <p className="font-semibold text-emerald-300">
                                Panel Conectado al Maestro · {resellerDetailsById[r.id]?.clients.length ?? 0} clientes y {resellerDetailsById[r.id]?.demos.length ?? 0} demos
                              </p>
                              {(resellerDetailsById[r.id]?.clients.length ?? 0) > 0 && (
                                <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                                  {resellerDetailsById[r.id].clients.map((cl) => (
                                    <div key={cl.id} className="flex items-center justify-between text-slate-300 bg-[#0A0D12] px-2 py-1 rounded">
                                      <span className="truncate">{cl.name} ({cl.email})</span>
                                      <span className={cl.serviceEnabled ? 'text-emerald-300' : 'text-rose-300'}>
                                        {cl.serviceEnabled ? 'Activo' : 'Bloq. Día 31'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {(resellerDetailsById[r.id]?.ledger.length ?? 0) > 0 && (
                                <div className="space-y-1 max-h-28 overflow-y-auto pr-1 pt-1 border-t border-white/[0.06]">
                                  {resellerDetailsById[r.id].ledger.slice(0, 5).map((mov) => (
                                    <div key={mov.id} className="flex items-center justify-between text-slate-400">
                                      <span className="truncate">{mov.description}</span>
                                      <span className={mov.delta > 0 ? 'text-emerald-300 font-mono-tabular' : 'text-rose-300 font-mono-tabular'}>
                                        {mov.delta > 0 ? `+${mov.delta}` : mov.delta}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Acceso rápido a Clientes IPTV (/lista) */}
            <div className="bg-[#121721] border border-cyan-500/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-white flex items-center gap-2">
                  <Tv className="w-4 h-4 text-cyan-400" />
                  Clientes IPTV · Ruta M3U Directa (/lista) ({iptvClients.length})
                </p>
                <p className="text-xs text-slate-400">
                  Administra, edita y prueba las listas <span className="font-mono-tabular text-cyan-300">/lista?usuario=XXX&amp;token=XXX</span> desde su pestaña dedicada.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('iptv_lista')}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white cursor-pointer"
              >
                Abrir Pestaña Clientes IPTV (/lista)
              </button>
            </div>
          </div>
        )}

        {/* TAB VALIDADOR M3U / M8U, DESCARGA HTML Y VIDEO */}
        {tab === 'validator' && (
          <AdminM3uValidatorPanel
            users={users}
            publicOrigin={publicOrigin}
            initialUrl={validatorTargetUrl}
            onNotice={(msg) => setNotice(msg)}
            onError={(msg) => setError(msg)}
          />
        )}

        {/* TAB DEDICADA: CLIENTES IPTV (/lista) */}
        {tab === 'iptv_lista' && (
          <div className="space-y-6">
            <div className="bg-[#121721] border border-cyan-500/30 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-white flex items-center gap-2">
                    <Tv className="w-4 h-4 text-cyan-400" />
                    Clientes IPTV · Ruta M3U Directa (/lista) para SS IPTV ({iptvClients.length})
                  </h2>
                  <p className="text-xs text-slate-400">
                    Crea o edita clientes con paquete <strong>Standar</strong>, <strong>Clásico</strong> o <strong>Premium</strong>. Cada cliente recibe sus <strong>URLs únicas en .M3U y .M8U</strong> del servidor con TV por país y {catalogSummary.moviesCount} películas + {catalogSummary.seriesCount} series por género.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={verifyingPackagesM3u}
                    onClick={() => void handleVerifyPackagesM3u()}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Server className={`w-3.5 h-3.5 ${verifyingPackagesM3u ? 'animate-pulse' : ''}`} />
                    {verifyingPackagesM3u ? 'Verificando...' : 'Verificar OK Paquetes / M3U'}
                  </button>
                  <button
                    type="button"
                    disabled={blockingAllUsers}
                    onClick={() => setConfirmBulkAction('block_m3u')}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-xs font-medium text-amber-200 cursor-pointer shrink-0"
                  >
                    {blockingAllUsers ? 'Bloqueando...' : 'Bloquear Todos los M3U'}
                  </button>
                  <button
                    type="button"
                    disabled={purgingAllClientsAndDemos}
                    onClick={() => setConfirmBulkAction('purge_all')}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-xs font-medium text-rose-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {purgingAllClientsAndDemos ? 'Borrando...' : 'Borrar Demos y Clientes Activos'}
                  </button>
                </div>
              </div>
              {confirmBulkAction && (
                <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/45 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-rose-100">
                    {confirmBulkAction === 'block_m3u'
                      ? '¿Bloquear todos los enlaces .M3U / .M8U de clientes activos y demos activos en el servidor?'
                      : confirmBulkAction === 'purge_demos'
                        ? '¿Borrar TODOS los demos y revocar sus tokens M3U del servidor?'
                        : '¿BORRAR todos los demos y todos los clientes activos (y bloquear/eliminar sus M3U del servidor)?'}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmBulkAction(null)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={blockingAllUsers || purgingDemos || purgingAllClientsAndDemos}
                      onClick={() =>
                        void (confirmBulkAction === 'block_m3u'
                          ? handleBlockAllUsers()
                          : confirmBulkAction === 'purge_demos'
                            ? handlePurgeAllDemos()
                            : handlePurgeAllActiveClientsAndDemos())
                      }
                      className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 font-semibold text-white cursor-pointer"
                    >
                      Confirmar
                    </button>
                  </div>
                </div>
              )}
              {pkgVerificationReport && (
                <div className="p-3 rounded-lg bg-emerald-950/35 border border-emerald-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-200">
                  <span className="font-semibold">
                    {pkgVerificationReport.serverName}: {pkgVerificationReport.okPackagesCount}/
                    {pkgVerificationReport.totalVerifiedPackages} paquetes M3U OK ({pkgVerificationReport.latencyMs} ms)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {pkgVerificationReport.listaPackages.map((lp) => (
                      <span
                        key={lp.paquete}
                        className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30"
                      >
                        {lp.paquete}: {lp.ok ? `OK (${lp.channelCount})` : '0'}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-[11px] text-cyan-100 space-y-2">
                <p className="leading-relaxed">
                  <strong>Apps sin usuario ni contraseña (SS IPTV, Smart IPTV, OTTPlayer, VLC):</strong> NO solicitan usuario ni contraseña — solo pega directamente la URL <strong>.M3U / .M8U</strong> (ya incluye el token de acceso) o usa <strong>&quot;Descargar .M3U&quot;</strong> en <span className="underline">ss-iptv.com/users/playlist</span>.
                </p>
                {isPreviewHost() && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-300">Dominio público del servidor para enlaces M3U:</span>
                    <input
                      type="url"
                      value={serverOriginDraft}
                      onChange={(e) => setServerOriginDraft(e.target.value)}
                      placeholder="http://ais-pre-...run.app o http://tv.tu-dominio.com"
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded bg-[#0A0D12] border border-white/15 text-[11px] text-white font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          const saved = setPublicServerOrigin(serverOriginDraft);
                          setPublicOrigin(saved);
                          setNotice(
                            serverOriginDraft.trim()
                              ? `Enlaces M3U actualizados al servidor: ${saved}`
                              : 'Dominio del servidor restablecido al dominio actual.'
                          );
                        } catch {
                          setError('Ingresa una URL válida del servidor (ej. http://tv.tu-dominio.com).');
                        }
                      }}
                      className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      Aplicar Dominio
                    </button>
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => void handleCreateIptvClient(e)}
                className="space-y-3 p-4 rounded-xl bg-[#0A0D12] border border-cyan-500/20"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIptvClientMode('monthly');
                        setIptvClientDurationUnit('days');
                        setIptvClientDias('30');
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                        iptvClientMode === 'monthly'
                          ? 'bg-cyan-600 border-cyan-500 text-white'
                          : 'bg-[#121721] border-white/10 text-slate-300 hover:text-white'
                      }`}
                    >
                      Cliente Mensual / Días
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIptvClientMode('demo');
                        setIptvClientDurationUnit('hours');
                        setIptvClientDias('2');
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                        iptvClientMode === 'demo'
                          ? 'bg-amber-600 border-amber-500 text-white'
                          : 'bg-[#121721] border-white/10 text-slate-300 hover:text-white'
                      }`}
                    >
                      Modo Demo (Corte en Horas)
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {iptvClientMode === 'demo'
                      ? (
                          [
                            ['30 min', '30', 'minutes'],
                            ['1 hora', '1', 'hours'],
                            ['2 horas', '2', 'hours'],
                            ['4 horas', '4', 'hours'],
                            ['12 horas', '12', 'hours'],
                            ['24 horas', '24', 'hours'],
                          ] as const
                        ).map(([lbl, val, unit]) => (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() => {
                              setIptvClientDurationUnit(unit);
                              setIptvClientDias(val);
                            }}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                              iptvClientDurationUnit === unit && iptvClientDias === val
                                ? 'bg-amber-600/80 border-amber-400 text-white'
                                : 'bg-[#121721] border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))
                      : (
                          [
                            ['15 días', '15', 'days'],
                            ['1 mes', '1', 'months'],
                            ['3 meses', '3', 'months'],
                            ['6 meses', '6', 'months'],
                            ['1 año', '1', 'years'],
                            ['2 años', '2', 'years'],
                          ] as const
                        ).map(([lbl, val, unit]) => (
                          <button
                            key={lbl}
                            type="button"
                            onClick={() => {
                              setIptvClientDurationUnit(unit);
                              setIptvClientDias(val);
                            }}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
                              iptvClientDurationUnit === unit && iptvClientDias === val
                                ? 'bg-cyan-600/80 border-cyan-400 text-white'
                                : 'bg-[#121721] border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Usuario</label>
                    <input
                      type="text"
                      required
                      value={iptvClientUsuario}
                      onChange={(e) => setIptvClientUsuario(e.target.value)}
                      placeholder={iptvClientMode === 'demo' ? 'Ej. demo24h_carlos' : 'Ej. juan'}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Paquete</label>
                    <select
                      value={iptvClientPaquete}
                      onChange={(e) => setIptvClientPaquete(e.target.value as ClientePaquete)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      <option value="Standar">
                        Standar ({catalogSummary.estLive} TV por País + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                      </option>
                      <option value="Clasico">
                        Clásico ({catalogSummary.clsLive} TV Privada/Abierta + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                      </option>
                      <option value="Premium">
                        Premium ({catalogSummary.prmLive} TV Total + Fútbol + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Tiempo</label>
                    <input
                      type="number"
                      min={1}
                      max={
                        iptvClientDurationUnit === 'years'
                          ? 10
                          : iptvClientDurationUnit === 'months'
                            ? 120
                            : iptvClientDurationUnit === 'hours'
                              ? 8760
                              : iptvClientDurationUnit === 'minutes'
                                ? 43200
                                : 3650
                      }
                      value={iptvClientDias}
                      onChange={(e) => setIptvClientDias(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Unidad</label>
                    <select
                      value={iptvClientDurationUnit}
                      onChange={(e) => {
                        const u = e.target.value as DemoDurationUnit;
                        setIptvClientDurationUnit(u);
                        setIptvClientMode(u === 'hours' || u === 'minutes' ? 'demo' : 'monthly');
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#121721] border border-white/10 text-xs text-white"
                    >
                      <option value="hours">Horas (Demo / 24h)</option>
                      <option value="minutes">Minutos (Demo)</option>
                      <option value="days">Días</option>
                      <option value="months">Meses (30d c/u)</option>
                      <option value="years">Años (365d c/u)</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={creatingIptvClient}
                    className={`min-h-[40px] px-4 py-2 rounded-lg disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      iptvClientMode === 'demo'
                        ? 'bg-amber-600 hover:bg-amber-500'
                        : 'bg-cyan-600 hover:bg-cyan-500'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {creatingIptvClient
                      ? 'Creando...'
                      : iptvClientMode === 'demo'
                        ? 'Generar Demo M3U'
                        : 'Generar Link /lista'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-rose-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={iptvClientAdultExtra}
                      onChange={(e) => setIptvClientAdultExtra(e.target.checked)}
                      className="accent-rose-500 w-3.5 h-3.5"
                    />
                    <span>
                      Suscripción Extra Adultos +18 (Pago Aparte · incluye señales +18 y películas adultas)
                    </span>
                  </label>
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    Corte automático de señal:{' '}
                    <strong className="text-emerald-300">
                      {new Date(
                        Date.now() + computeIptvDurationMs(iptvClientDias, iptvClientDurationUnit).ms
                      ).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}
                    </strong>
                  </span>
                </div>
              </form>

              {iptvClients.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Aún no has generado links directos en /lista. Crea el primero arriba.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={iptvClientSearch}
                        onChange={(e) => setIptvClientSearch(e.target.value)}
                        placeholder="Filtrar cliente /lista por usuario, token o paquete..."
                        className="w-full min-h-[36px] pl-9 pr-8 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white placeholder:text-slate-500"
                      />
                      {iptvClientSearch && (
                        <button
                          type="button"
                          onClick={() => setIptvClientSearch('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono-tabular">
                      Mostrando {filteredIptvClients.length} de {iptvClients.length} clientes /lista
                    </span>
                  </div>
                  {filteredIptvClients.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      No hay clientes /lista que coincidan con &quot;{iptvClientSearch}&quot;.
                    </p>
                  ) : (
                    filteredIptvClients.map((c) => {
                    const expMs = Date.parse(c.venceEn);
                    const expired = Number.isFinite(expMs) && expMs <= Date.now();
                    const remainingMs = Number.isFinite(expMs) ? expMs - Date.now() : 0;
                    const isDemoWindow =
                      c.usuario.toLowerCase().includes('demo') ||
                      (remainingMs > 0 && remainingMs <= 48 * 3600 * 1000);
                    const pkgSlug =
                      c.paquete === 'Premium' || c.paquete === 'Deportes'
                        ? 'premium'
                        : c.paquete === 'Clasico' || c.paquete === 'Full'
                          ? 'clasico'
                          : 'standar';
                    const listaM3uUrl = `${publicOrigin}/${pkgSlug}.m3u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                    const listaM8uUrl = `${publicOrigin}/${pkgSlug}.m8u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                    const localM3uUrl = `${origin}/${pkgSlug}.m3u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                    const localM8uUrl = `${origin}/${pkgSlug}.m8u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                    const isEditing = editingIptvClientId === c.id;
                    const verifyInfo = listaVerifyByClientId[c.id];
                    return (
                      <div
                        key={c.id}
                        className="p-4 rounded-xl bg-[#0A0D12] border border-white/[0.08] space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <strong className="text-white">{c.usuario}</strong>
                            <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-medium">
                              {c.paquete}
                            </span>
                            {isDemoWindow && (
                              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-medium">
                                Demo Temporal
                              </span>
                            )}
                            {c.adultEnabled && (
                              <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 border border-rose-500/35 text-[11px] font-medium">
                                + Adultos +18 Extra
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                c.activo && !expired
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {c.activo && !expired
                                ? `Activo · ${formatDemoRemaining(c.venceEn)}`
                                : expired
                                  ? 'Vencido · Señal Cortada'
                                  : 'Desactivado · Señal Cortada'}
                            </span>
                            <span className="text-[11px] text-slate-400 font-mono-tabular">
                              Vence:{' '}
                              {new Date(c.venceEn).toLocaleString('es-CL', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                            </span>
                            {verifyInfo && !verifyInfo.checking && (
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                                  verifyInfo.ok
                                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                    : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                }`}
                              >
                                {verifyInfo.ok
                                  ? `OK · Paquete ${c.paquete} · ${verifyInfo.channelCount ?? 0} canales · Servidor Conectado`
                                  : verifyInfo.error || 'Error M3U'}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={verifyInfo?.checking}
                              onClick={() => void handleVerifyPackagesM3u({ clientId: c.id })}
                              className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Server className="w-3 h-3" />
                              {verifyInfo?.checking ? 'Verificando...' : 'Verificar M3U (OK)'}
                            </button>
                            <button
                              type="button"
                              disabled={iptvClientBusyId === c.id}
                              onClick={() =>
                                isEditing
                                  ? setEditingIptvClientId(null)
                                  : handleStartEditIptvClient(c)
                              }
                              className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/35 text-[11px] text-sky-200 cursor-pointer"
                            >
                              {isEditing ? 'Cancelar' : 'Editar Tiempo / Plan'}
                            </button>
                            <button
                              type="button"
                              disabled={iptvClientBusyId === c.id}
                              onClick={() => void handleToggleIptvClient(c)}
                              className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] text-white cursor-pointer"
                            >
                              {c.activo ? 'Desactivar' : 'Activar'}
                            </button>
                            <button
                              type="button"
                              disabled={iptvClientBusyId === c.id}
                              onClick={() => void handleDeleteIptvClient(c)}
                              className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/35 text-[11px] text-rose-200 cursor-pointer"
                            >
                              Eliminar
                            </button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="p-3 rounded-lg bg-[#121721] border border-sky-500/30 space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">
                                  Usuario
                                </label>
                                <input
                                  type="text"
                                  value={editIptvUsuario}
                                  onChange={(e) => setEditIptvUsuario(e.target.value)}
                                  className="w-full min-h-[36px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/10 text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">
                                  Paquete
                                </label>
                                <select
                                  value={editIptvPaquete}
                                  onChange={(e) =>
                                    setEditIptvPaquete(e.target.value as ClientePaquete)
                                  }
                                  className="w-full min-h-[36px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/10 text-xs text-white"
                                >
                                  <option value="Standar">Standar ({catalogSummary.estLive} TV por País + VOD)</option>
                                  <option value="Clasico">Clásico ({catalogSummary.clsLive} TV Privada/Abierta + VOD)</option>
                                  <option value="Premium">Premium ({catalogSummary.prmLive} TV Total + Fútbol + VOD)</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] text-slate-400 mb-1">
                                  Corte exacto (fecha y hora)
                                </label>
                                <input
                                  type="datetime-local"
                                  value={editIptvFecha}
                                  onChange={(e) => setEditIptvFecha(e.target.value)}
                                  className="w-full min-h-[36px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                                />
                              </div>
                              <button
                                type="button"
                                disabled={iptvClientBusyId === c.id}
                                onClick={() => void handleSaveEditIptvClient(c)}
                                className="min-h-[36px] px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white cursor-pointer"
                              >
                                Guardar Cambios
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="text-slate-400">Fijar desde ahora:</span>
                                {(
                                  [
                                    ['+2 horas', 2 * 3600 * 1000],
                                    ['+24 horas', 24 * 3600 * 1000],
                                    ['+15 días', 15 * 86400 * 1000],
                                    ['+1 mes (30d)', 30 * 86400 * 1000],
                                    ['+1 año (365d)', 365 * 86400 * 1000],
                                  ] as const
                                ).map(([lbl, deltaMs]) => (
                                  <button
                                    key={lbl}
                                    type="button"
                                    onClick={() =>
                                      setEditIptvFecha(toDateTimeLocalInput(Date.now() + deltaMs))
                                    }
                                    className="px-2 py-0.5 rounded bg-[#0A0D12] border border-white/10 hover:border-sky-400 text-slate-300 hover:text-white cursor-pointer"
                                  >
                                    {lbl}
                                  </button>
                                ))}
                              </div>
                              <label className="inline-flex items-center gap-2 text-[11px] text-rose-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editIptvAdultExtra}
                                  onChange={(e) => setEditIptvAdultExtra(e.target.checked)}
                                  className="accent-rose-500 w-3.5 h-3.5"
                                />
                                <span>
                                  Suscripción Extra Adultos +18 (Pago Aparte · señales +18 y películas adultas)
                                </span>
                              </label>
                            </div>
                          </div>
                        )}

                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-emerald-300 font-semibold w-28 shrink-0">/{pkgSlug}.m3u:</span>
                            <input
                              type="text"
                              readOnly
                              value={c.activo && !expired ? listaM3uUrl : 'CUENTA VENCIDA / DESACTIVADA — LINK INVALIDADO'}
                              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-emerald-300 font-mono-tabular"
                            />
                            <button
                              type="button"
                              disabled={!c.activo || expired}
                              onClick={() => {
                                void ensureClientM3uTokenDoc(c);
                                copyResellerText(`listam3u-${c.id}`, listaM3uUrl);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedResellerKey === `listam3u-${c.id}` ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedResellerKey === `listam3u-${c.id}` ? 'Copiado' : 'Copiar .M3U'}
                            </button>
                            <button
                              type="button"
                              disabled={!c.activo || expired}
                              onClick={() =>
                                void handleDownloadPlaylistFile(
                                  localM3uUrl,
                                  `globalvision-${pkgSlug}-${c.usuario.replace(/[^a-zA-Z0-9_-]/g, '_')}.m3u`
                                )
                              }
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              Descargar .M3U
                            </button>
                            <button
                              type="button"
                              disabled={loadingPreviewIptvId === c.id}
                              onClick={() => void handlePreviewIptvLista(c)}
                              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              {loadingPreviewIptvId === c.id ? 'Cargando...' : 'Ver #EXTM3U'}
                            </button>
                            {c.activo && !expired && (
                              <a
                                href={localM3uUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 inline-flex items-center gap-1"
                              >
                                <Link2 className="w-3 h-3" />
                                Abrir .M3U
                              </a>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-amber-300 font-semibold w-28 shrink-0">/{pkgSlug}.m8u:</span>
                            <input
                              type="text"
                              readOnly
                              value={c.activo && !expired ? listaM8uUrl : 'CUENTA VENCIDA / DESACTIVADA — LINK INVALIDADO'}
                              className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-amber-300 font-mono-tabular"
                            />
                            <button
                              type="button"
                              disabled={!c.activo || expired}
                              onClick={() => copyResellerText(`listam8u-${c.id}`, listaM8uUrl)}
                              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedResellerKey === `listam8u-${c.id}` ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedResellerKey === `listam8u-${c.id}` ? 'Copiado' : 'Copiar .M8U'}
                            </button>
                            <button
                              type="button"
                              disabled={!c.activo || expired}
                              onClick={() =>
                                void handleDownloadPlaylistFile(
                                  localM8uUrl,
                                  `globalvision-${pkgSlug}-${c.usuario.replace(/[^a-zA-Z0-9_-]/g, '_')}.m8u`
                                )
                              }
                              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              Descargar .M8U
                            </button>
                            {c.activo && !expired && (
                              <a
                                href={localM8uUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-[11px] font-medium text-cyan-200 inline-flex items-center gap-1"
                              >
                                <Link2 className="w-3 h-3" />
                                Abrir .M8U
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenValidatorWithUrl(listaM3uUrl)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] font-medium text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Activity className="w-3 h-3" />
                              Validar URL
                            </button>
                            <button
                              type="button"
                              disabled={!c.activo || expired}
                              onClick={() =>
                                handleDownloadUserPlanHtml(c.paquete, c.usuario, listaM3uUrl)
                              }
                              className="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/35 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-sky-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <FileCode2 className="w-3 h-3" />
                              Descargar HTML
                            </button>
                          </div>

                          {appRequiresSeparateCredentials(listaAppName) ? (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                              <div className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="text-[10px] text-slate-400 block">URL del Servidor HTTP ({listaAppName})</span>
                                  <code className="text-cyan-300 font-mono-tabular break-all">{publicOrigin}</code>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => copyResellerText(`srv-${c.id}`, publicOrigin)}
                                  className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
                                >
                                  {copiedResellerKey === `srv-${c.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                              <div className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="text-[10px] text-slate-400 block">Usuario</span>
                                  <code className="text-emerald-300 font-mono-tabular">{c.usuario}</code>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => copyResellerText(`usr-${c.id}`, c.usuario)}
                                  className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
                                >
                                  {copiedResellerKey === `usr-${c.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                              <div className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="text-[10px] text-slate-400 block">Contraseña / Clave</span>
                                  <code className="text-amber-300 font-mono-tabular">{c.token}</code>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => copyResellerText(`key-${c.id}`, c.token)}
                                  className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
                                >
                                  {copiedResellerKey === `key-${c.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="px-3 py-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-200">
                              <strong>{listaAppName}:</strong> NO pide usuario ni contraseña — solo pega directamente la URL <strong>http://...</strong> (<strong>.M3U / .M8U</strong>) o sube el archivo descargado.
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-slate-400 w-24 shrink-0">App / IPTV:</span>
                            <select
                              value={listaAppName}
                              onChange={(e) => setListaAppName(e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-white"
                            >
                              {IPTV_SUPPORTED_APPS.map((a) => (
                                <option key={a.id} value={a.name}>
                                  {a.name} ({a.protocol === 'Xtream + M3U' ? 'User/Clave' : 'Solo URL M3U'})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!c.activo || expired}
                              onClick={() =>
                                copyResellerText(
                                  `app-${c.id}`,
                                  appRequiresSeparateCredentials(listaAppName)
                                    ? `📺 GlobalVision TV (${listaAppName})\nServidor HTTP: ${publicOrigin}\nUsuario: ${c.usuario}\nClave: ${c.token}\nM3U Universal: ${listaM3uUrl}\nEPG XMLTV: ${publicOrigin}/xmltv.php?username=${encodeURIComponent(c.usuario)}&password=${encodeURIComponent(c.token)}`
                                    : `📺 GlobalVision TV (${listaAppName} — Sin usuario ni contraseña)\nPega directamente esta URL .M3U:\n${listaM3uUrl}\n\nURL .M8U alternativa:\n${listaM8uUrl}\n\nEPG XMLTV:\n${publicOrigin}/xmltv.php?username=${encodeURIComponent(c.usuario)}&password=${encodeURIComponent(c.token)}`
                                )
                              }
                              className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedResellerKey === `app-${c.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              {copiedResellerKey === `app-${c.id}` ? 'Copiado' : `Copiar Datos (${listaAppName})`}
                            </button>
                          </div>

                          <PackageUrlsMatrix
                            serverUrl={publicOrigin}
                            usuario={c.usuario}
                            token={c.token}
                            highlightPaquete={c.paquete}
                            adultEnabled={Boolean(c.adultEnabled)}
                            expired={!c.activo || expired}
                            onDownload={(u, f) => void handleDownloadPlaylistFile(u, f)}
                          />
                        </div>

                        {previewIptvM3u?.id === c.id && (
                          <div className="p-3 rounded-lg bg-[#121721] border border-cyan-500/30 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="text-cyan-300 font-mono-tabular">
                                Content-Type: {previewIptvM3u.contentType} · Líneas: {previewIptvM3u.text.split('\n').length}
                              </span>
                              <button
                                type="button"
                                onClick={() => setPreviewIptvM3u(null)}
                                className="text-slate-400 hover:text-white cursor-pointer"
                              >
                                Cerrar vista previa
                              </button>
                            </div>
                            <pre className="max-h-48 overflow-auto p-2.5 rounded bg-[#0A0D12] text-[11px] text-emerald-300 font-mono-tabular whitespace-pre-wrap">
                              {previewIptvM3u.text.split('\n').slice(0, 40).join('\n')}
                              {previewIptvM3u.text.split('\n').length > 40 ? '\n... (lista completa activa en /lista)' : ''}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: MAILER LOGS */}
        {tab === 'mailer' && (
          <div className="space-y-4">
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base font-semibold text-white">
                  Estado del Servidor de Correo (Recuperación)
                </h3>
                <p className="text-xs text-slate-400">
                  {smtpConfigured
                    ? 'SMTP propio configurado en las variables del servidor. Los enlaces de recuperación se envían directamente a la bandeja del usuario.'
                    : 'SMTP propio sin configurar en variables de entorno (SMTP_HOST, SMTP_USER, SMTP_PASS). El servidor usa modo sandbox o generación directa desde el Panel de Administrador.'}
                </p>
              </div>
              <span
                className={`text-xs font-medium px-3 py-1.5 rounded-lg whitespace-nowrap self-start sm:self-auto ${
                  smtpConfigured
                    ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-600/20 text-amber-300 border border-amber-500/30'
                }`}
              >
                {smtpConfigured ? 'SMTP Activo' : 'Modo Sandbox / Admin'}
              </span>
            </div>

            <div className="bg-[#121721] border border-white/[0.08] rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[640px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                    <th className="py-3 px-4 font-medium">Destinatario</th>
                    <th className="py-3 px-4 font-medium">Asunto</th>
                    <th className="py-3 px-4 font-medium">Estado</th>
                    <th className="py-3 px-4 font-medium">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {emailLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-slate-400">
                        Aún no se han registrado envíos de recuperación.
                      </td>
                    </tr>
                  ) : (
                    emailLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 font-mono-tabular text-white">
                          {log.recipientEmail}
                        </td>
                        <td className="py-3 px-4 text-slate-300">{log.subject}</td>
                        <td className="py-3 px-4">
                          <span className="text-slate-300">{log.status}</span>
                          <span className="text-slate-500 ml-2 truncate max-w-[220px] inline-block align-bottom">
                            {log.info}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-slate-400">
                          {new Date(log.createdAt).toLocaleString('es-PE')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Modal: Reproductor Real para Verificar Película / Cuento / Capítulo */}
        {previewVodModal && (
          <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-4xl bg-[#121721] border border-white/15 rounded-xl overflow-hidden shadow-2xl">
              <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-white truncate">
                    {previewVodModal.title}
                  </h3>
                  <p className="text-xs text-slate-400 truncate">
                    {previewVodModal.subtitle} · Tiempo Real: {previewVodModal.duration}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewVodModal(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                  aria-label="Cerrar reproductor"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="bg-black aspect-video w-full">
                <video
                  key={previewVodModal.streamUrl}
                  src={previewVodModal.streamUrl}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full"
                />
              </div>
              <div className="px-5 py-3 bg-[#0A0D12] border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono-tabular text-slate-400 truncate max-w-xl">
                  {previewVodModal.streamUrl}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(previewVodModal.streamUrl).catch(() => {});
                    setNotice('URL MP4 copiada al portapapeles.');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copiar URL MP4
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Capítulos y Tiempo Real de Serie / Novela */}
        {episodesModalChannel && (
          <div className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-4xl max-h-[85vh] bg-[#121721] border border-white/15 rounded-xl flex flex-col overflow-hidden shadow-2xl">
              <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-white truncate">
                    {episodesModalChannel.name}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {episodesModalChannel.genre} · {formatVodDuration(episodesModalChannel)} · Todos los capítulos con archivo MP4 real
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEpisodesModalChannel(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                  aria-label="Cerrar capítulos"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto space-y-5">
                {(episodesModalChannel.seasons || []).map((sn) => (
                  <div key={sn.seasonNumber} className="space-y-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-400">
                      {sn.title || `Temporada ${sn.seasonNumber}`} ({sn.episodes.length} capítulos)
                    </h4>
                    <div className="divide-y divide-white/[0.06] border border-white/[0.08] rounded-lg bg-[#0A0D12]">
                      {sn.episodes.map((ep) => (
                        <div
                          key={`${sn.seasonNumber}-${ep.episodeNumber}`}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-white truncate">
                              Cap. {ep.episodeNumber} · {ep.title}
                            </p>
                            <p className="font-mono-tabular text-[11px] text-slate-500 truncate">
                              {ep.streamUrl}
                            </p>
                          </div>
                          <span className="font-mono-tabular text-emerald-300 whitespace-nowrap shrink-0">
                            {ep.duration || (ep.durationMinutes ? `${ep.durationMinutes} min` : 'Real MP4')}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewVodModal({
                                title: `${episodesModalChannel.name} · T${sn.seasonNumber} Cap ${ep.episodeNumber}: ${ep.title}`,
                                subtitle: episodesModalChannel.genre || 'Serie / Novela',
                                duration:
                                  ep.duration ||
                                  (ep.durationMinutes ? `${ep.durationMinutes} min` : 'MP4 Real'),
                                streamUrl: ep.streamUrl,
                              })
                            }
                            className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            Ver Real
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        </main>
      </div>
    </div>
  );
};

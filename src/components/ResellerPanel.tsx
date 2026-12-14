import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  Laptop,
  Link2,
  LogOut,
  Monitor,
  Package,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  ShieldAlert,
  Smartphone,
  Store,
  Trash2,
  Tv,
  UserPlus,
  Users,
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
import { auth } from '../lib/firebase.ts';
import {
  buildLocalM3uText,
  getCatalogSummaryCounts,
  getChannelsForListaPaquete,
  getChannelsForPackageId,
  getLocalCatalogChannels,
  resolveUserUnlockedChannels,
} from '../lib/localCatalog.ts';
import {
  deleteClienteFromFirestore,
  upsertClienteInFirestore,
  type ClienteIptvRecord,
  type ClientePaquete,
} from '../lib/resellerCloudSync.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { IptvAppCredentialsBox } from './IptvAppCredentialsBox.tsx';
import { PackageUrlsMatrix } from './PackageUrlsMatrix.tsx';
import { M3uVlcVideoTester } from './M3uVlcVideoTester.tsx';
import {
  appRequiresSeparateCredentials,
  CHANNEL_GENRES,
  COUNTRIES,
  IPTV_DEVICE_BRANDS,
  IPTV_SUPPORTED_APPS,
  PLAN_DEFINITIONS,
  REGION_ORDER,
  RESELLER_CREDIT_PACKS,
  RESELLER_DURATION_OPTIONS,
  type AccountDeviceScope,
  type ChannelItem,
  type CreatedDemoCredentials,
  type DemoDeviceType,
  type DemoDurationUnit,
  type IptvDeviceItem,
  type PackageM3uVerificationReport,
  type ResellerCreditLedgerItem,
  type ResellerCreditOrder,
  type ResellerCustomPackage,
  type ResellerDurationDays,
  type UserProfile,
  type WorldPackageItem,
} from '../types.ts';

interface ResellerPanelProps {
  token: string;
  currentUser: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => void;
}

type ResellerTab =
  | 'clients'
  | 'iptv_lista'
  | 'packages'
  | 'user_channels'
  | 'demos'
  | 'smart_tv'
  | 'credits';

export const ResellerPanel: React.FC<ResellerPanelProps> = ({
  token,
  currentUser,
  onUserUpdated,
  onLogout,
}) => {
  const [tab, setTab] = useState<ResellerTab>('clients');
  const [reseller, setReseller] = useState<UserProfile>(currentUser);
  const [clients, setClients] = useState<UserProfile[]>([]);
  const [demos, setDemos] = useState<UserProfile[]>([]);
  const [orders, setOrders] = useState<ResellerCreditOrder[]>([]);
  const [ledger, setLedger] = useState<ResellerCreditLedgerItem[]>([]);
  const [worldPackages, setWorldPackages] = useState<WorldPackageItem[]>([]);
  const [customPackages, setCustomPackages] = useState<ResellerCustomPackage[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Tab 1: Crear / Activar Cliente (1 Crédito = 1 Link · 1/3/6/12 Meses)
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientPassword, setClientPassword] = useState('');
  const [clientScope, setClientScope] = useState<AccountDeviceScope>('tv');
  const [clientPackageId, setClientPackageId] = useState<string>('pkg-premium');
  const [clientDurationDays, setClientDurationDays] = useState<ResellerDurationDays>(30);
  const [clientDurationValue, setClientDurationValue] = useState<number>(30);
  const [clientDurationUnit, setClientDurationUnit] = useState<DemoDurationUnit>('days');
  const [clientExtraAdult, setClientExtraAdult] = useState(false);
  const [clientExtraSuper, setClientExtraSuper] = useState(true);
  const [clientDeviceBrand, setClientDeviceBrand] = useState('Samsung Smart TV (Tizen)');
  const [clientDeviceApp, setClientDeviceApp] = useState('SS IPTV');
  const [clientDeviceId, setClientDeviceId] = useState('');
  const [showClientPassword, setShowClientPassword] = useState(false);
  const [showCreatedClientPassword, setShowCreatedClientPassword] = useState(true);
  const [creatingClient, setCreatingClient] = useState(false);
  const [createdClientCreds, setCreatedClientCreds] = useState<CreatedDemoCredentials | null>(null);
  const [clientSearch, setClientSearch] = useState('');
  const [clientFilter, setClientFilter] = useState<'all' | 'active' | 'expired'>('all');
  const [renewBusyId, setRenewBusyId] = useState<string | null>(null);
  const [renewScopeByClient, setRenewScopeByClient] = useState<Record<string, AccountDeviceScope>>({});
  const [renewDaysByClient, setRenewDaysByClient] = useState<Record<string, number>>({});
  const [renewUnitByClient, setRenewUnitByClient] = useState<Record<string, DemoDurationUnit>>({});

  // Tab Mis Paquetes Manuales
  const [pkgEditId, setPkgEditId] = useState<string | null>(null);
  const [pkgNombre, setPkgNombre] = useState('');
  const [pkgPrecio, setPkgPrecio] = useState('10000');
  const [pkgDias, setPkgDias] = useState('30');
  const [pkgBase, setPkgBase] = useState<ClientePaquete>('Premium');
  const [pkgDesc, setPkgDesc] = useState('');
  const [pkgActivo, setPkgActivo] = useState(true);
  const [savingPkg, setSavingPkg] = useState(false);
  const [pkgBusyId, setPkgBusyId] = useState<string | null>(null);

  // Tab 2: Carga de Canales
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [catalogChannels, setCatalogChannels] = useState<ChannelItem[]>([]);
  const [catalogTotalCount, setCatalogTotalCount] = useState(0);
  const [totalCatalogCount, setTotalCatalogCount] = useState(0);
  const [clientAssignedChannels, setClientAssignedChannels] = useState<ChannelItem[]>([]);
  const [clientAssignedTotalCount, setClientAssignedTotalCount] = useState(0);
  const [clientDevices, setClientDevices] = useState<IptvDeviceItem[]>([]);
  const [loadingClientChannels, setLoadingClientChannels] = useState(false);
  const [syncingDeviceId, setSyncingDeviceId] = useState<string | null>(null);

  const [assignPackageId, setAssignPackageId] = useState('');
  const [assignGenre, setAssignGenre] = useState('');
  const [assignRegion, setAssignRegion] = useState('');
  const [assignCountry, setAssignCountry] = useState('');
  const [assignAllCatalog, setAssignAllCatalog] = useState(false);
  const [assignChannelSearch, setAssignChannelSearch] = useState('');
  const [selectedChannelIds, setSelectedChannelIds] = useState<Record<string, boolean>>({});
  const [assigningChannels, setAssigningChannels] = useState(false);
  const [assignTargetApp, setAssignTargetApp] = useState('SS IPTV');
  const [selectedDemoBoxId, setSelectedDemoBoxId] = useState<string | null>(null);
  const [listaAppName, setListaAppName] = useState('SS IPTV');

  // Tab 3: Demos Ilimitados (Máx. 24 horas)
  const [demoName, setDemoName] = useState('');
  const [demoDeviceType, setDemoDeviceType] = useState<DemoDeviceType>('smart_tv');
  const [demoBrand, setDemoBrand] = useState('Samsung Smart TV (Tizen)');
  const [demoApp, setDemoApp] = useState('SS IPTV');
  const [demoPackageId, setDemoPackageId] = useState('pkg-premium');
  const [demoIdentifier, setDemoIdentifier] = useState('');
  const [demoDurationValue, setDemoDurationValue] = useState(24);
  const [demoDurationUnit, setDemoDurationUnit] = useState<DemoDurationUnit>('hours');
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [createdDemoCreds, setCreatedDemoCreds] = useState<CreatedDemoCredentials | null>(null);
  const [demoBusyId, setDemoBusyId] = useState<string | null>(null);

  // Tab 4: Apps Smart TV / Celular / PC
  const [tvDevName, setTvDevName] = useState('');
  const [tvBrandId, setTvBrandId] = useState('samsung');
  const [tvAppName, setTvAppName] = useState('SS IPTV');
  const [tvDevIdentifier, setTvDevIdentifier] = useState('');
  const [tvDevPackageId, setTvDevPackageId] = useState('pkg-premium');
  const [tvDevCountry, setTvDevCountry] = useState('');
  const [tvDevGenre, setTvDevGenre] = useState('');
  const [registeringTvDevice, setRegisteringTvDevice] = useState(false);
  const [deletingTvDeviceId, setDeletingTvDeviceId] = useState<string | null>(null);
  const [tvFilterCountry, setTvFilterCountry] = useState('');
  const [tvFilterGenre, setTvFilterGenre] = useState('');
  const [tvFilterFormat, setTvFilterFormat] = useState<'direct' | 'proxy' | 'server'>('server');
  const [urlToValidate, setUrlToValidate] = useState('');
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
  const [verifyingPackages, setVerifyingPackages] = useState(false);
  const [listaVerifyByClientId, setListaVerifyByClientId] = useState<
    Record<
      string,
      {
        checking?: boolean;
        ok?: boolean;
        channelCount?: number;
        serverConnected?: boolean;
        error?: string;
      }
    >
  >({});

  // Tab 5: Comprar Créditos
  const [paymentNote, setPaymentNote] = useState('');
  const [orderingPackId, setOrderingPackId] = useState<string | null>(null);

  // Tab: Clientes IPTV (/lista y /lista.m3u)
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
    contentType: string;
    text: string;
  } | null>(null);
  const [loadingPreviewIptvId, setLoadingPreviewIptvId] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.resellerGetDashboard(token);
      setReseller(data.reseller);
      onUserUpdated(data.reseller);
      setClients(data.clients);
      setDemos(data.demos);
      setOrders(data.orders);
      setLedger(data.ledger);
      setWorldPackages(data.packages);
      setCustomPackages(data.customPackages || []);

      const firstTarget = data.clients[0]?.id || data.demos[0]?.id || '';
      setSelectedClientId((prev) => prev || firstTarget);

      try {
        const iptvRes = await api.getIptvClients(token);
        setIptvClients(
          iptvRes.clients.map((c) => ({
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
        // ignore secondary sync error
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Error al cargar el panel de revendedor.');
    } finally {
      setLoading(false);
    }
  }, [token, onUserUpdated]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const loadCatalogChannels = useCallback(async () => {
    try {
      const res = await api.resellerGetChannels(token, {
        q: assignChannelSearch.trim() || undefined,
        region: assignRegion || undefined,
        country: assignCountry || undefined,
        limit: 80,
      });
      setCatalogChannels(res.channels);
      setCatalogTotalCount(res.totalCount);
      setTotalCatalogCount(res.totalCatalogCount);
    } catch {
      // handled on dashboard load
    }
  }, [token, assignChannelSearch, assignRegion, assignCountry]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadCatalogChannels();
    }, 150);
    return () => window.clearTimeout(t);
  }, [loadCatalogChannels]);

  const loadSelectedClientDetails = useCallback(
    async (targetId: string) => {
      if (!targetId) {
        setClientAssignedChannels([]);
        setClientAssignedTotalCount(0);
        setClientDevices([]);
        return;
      }
      setLoadingClientChannels(true);
      try {
        const [chRes, devRes] = await Promise.all([
          api.resellerGetClientChannels(token, targetId, 150),
          api.resellerGetClientDevices(token, targetId),
        ]);
        setClientAssignedChannels(
          [...chRes.channels].sort((a, b) => a.channelNumber - b.channelNumber)
        );
        setClientAssignedTotalCount(chRes.totalCount ?? chRes.channels.length);
        setClientDevices(devRes.devices);
      } catch {
        setClientAssignedChannels([]);
        setClientAssignedTotalCount(0);
        setClientDevices([]);
      } finally {
        setLoadingClientChannels(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (selectedClientId) {
      void loadSelectedClientDetails(selectedClientId);
    }
  }, [selectedClientId, loadSelectedClientDetails]);

  useEffect(() => {
    const unsub = api.subscribeEvents(token, (evt) => {
      if (evt.event === 'reseller_credits_updated') {
        if (evt.data.user) {
          setReseller(evt.data.user);
          onUserUpdated(evt.data.user);
        }
        if (evt.data.message) {
          setNotice(evt.data.message);
        }
        void loadDashboard();
      } else if (evt.event === 'account_updated') {
        if (evt.data.user && evt.data.user.id === reseller.id) {
          setReseller(evt.data.user);
          onUserUpdated(evt.data.user);
        } else if (evt.data.user) {
          const updated = evt.data.user;
          setClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
          setDemos((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        }
        if (evt.data.message) {
          setNotice(evt.data.message);
        }
      }
    });
    const unsubReseller = api.subscribeResellerChanges(reseller.id, () => {
      void loadDashboard();
    });
    const unsubCatalog = api.subscribeCatalogChanges(() => {
      void loadCatalogChannels();
      void loadDashboard();
    });
    return () => {
      unsub();
      unsubReseller();
      unsubCatalog();
    };
  }, [token, reseller.id, loadDashboard, loadCatalogChannels, onUserUpdated]);

  const allManagedAccounts = useMemo(() => [...clients, ...demos], [clients, demos]);
  const selectedTargetAccount = useMemo(
    () => allManagedAccounts.find((u) => u.id === selectedClientId) || null,
    [allManagedAccounts, selectedClientId]
  );

  const isClientActive = (u: UserProfile) => {
    if (!u.serviceEnabled) return false;
    if (!u.serviceExpiresAt) return true;
    const ms = Date.parse(u.serviceExpiresAt);
    return !Number.isFinite(ms) || ms > Date.now();
  };

  const activeClientsCount = useMemo(
    () => clients.filter((c) => isClientActive(c)).length,
    [clients]
  );
  const expiredClientsCount = useMemo(
    () => clients.filter((c) => !isClientActive(c)).length,
    [clients]
  );
  const activeDemosCount = useMemo(
    () =>
      demos.filter(
        (d) =>
          d.serviceEnabled &&
          (!d.demoExpiresAt || Date.parse(d.demoExpiresAt) > Date.now())
      ).length,
    [demos]
  );

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return clients.filter((c) => {
      const matchQ =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.iptvCode || '').toLowerCase().includes(q);
      const active = isClientActive(c);
      const matchFilter =
        clientFilter === 'all' ||
        (clientFilter === 'active' && active) ||
        (clientFilter === 'expired' && !active);
      return matchQ && matchFilter;
    });
  }, [clients, clientSearch, clientFilter]);

  const mainPackages = useMemo(
    () => worldPackages.filter((p) => !p.isExtra),
    [worldPackages]
  );

  const assignRegionCountries = useMemo(
    () => (assignRegion ? COUNTRIES.filter((c) => c.region === assignRegion) : COUNTRIES),
    [assignRegion]
  );

  const formatRemaining30Days = (expiresAt?: string | null, enabled?: boolean) => {
    if (!enabled) return 'Bloqueado (Día 31 · Renovar)';
    if (!expiresAt) return 'Activo (30 días)';
    const ms = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return 'Bloqueado (Día 31 · Renovar)';
    const days = Math.floor(ms / (24 * 60 * 60 * 1000));
    const hours = Math.floor((ms % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    return days > 0 ? `${days}d ${hours}h restantes` : `${hours}h restantes`;
  };

  const formatDemoRemaining = (expiresAt?: string | null, enabled?: boolean) => {
    if (!enabled) return 'Expirado / Desactivado';
    if (!expiresAt) return 'Sin fecha';
    const ms = Date.parse(expiresAt) - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return 'Expirado';
    const totalMinutes = Math.ceil(ms / 60000);
    if (totalMinutes < 60) return `${totalMinutes} min restantes`;
    const totalHours = Math.floor(totalMinutes / 60);
    const remMins = totalMinutes % 60;
    return `${totalHours}h ${remMins}m restantes`;
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setCreatingClient(true);
    try {
      const res = await api.resellerCreateClient(token, {
        name: clientName.trim() || undefined,
        email: clientEmail.trim() || undefined,
        password: clientPassword.trim() || undefined,
        deviceScope: clientScope,
        packageId: clientPackageId,
        durationValue: Math.max(1, Math.trunc(clientDurationValue || 1)),
        durationUnit: clientDurationUnit,
        durationDays: clientDurationUnit === 'days' ? clientDurationDays : undefined,
        extraAdult: clientExtraAdult,
        extraSuperPremium: clientExtraSuper,
        deviceBrand: clientDeviceBrand,
        deviceApp: clientDeviceApp,
        deviceIdentifier: clientDeviceId.trim() || undefined,
      });
      setCreatedClientCreds(res.credentials);
      setClients((prev) => [res.user, ...prev]);
      setSelectedClientId(res.user.id);
      if (auth.currentUser) {
        const mappedPkg: ClientePaquete =
          clientPackageId === 'pkg-premium'
            ? 'Premium'
            : clientPackageId === 'pkg-intermedio' || clientPackageId === 'pkg-clasico'
              ? 'Clasico'
              : 'Standar';
        const aliasUsuarios = Array.from(
          new Set(
            [res.credentials.iptvCode, res.user.name, res.user.email]
              .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
              .map((v) => v.trim())
          )
        );
        await upsertClienteInFirestore({
          id: `cli-${res.user.id}`,
          usuario: res.credentials.iptvCode || res.user.name || 'cliente',
          aliasUsuarios,
          token: res.credentials.iptvKey || res.user.id,
          paquete: mappedPkg,
          adultEnabled: Boolean(res.user.adultEnabled),
          activo: true,
          venceEn: res.credentials.expiresAt,
          ownerUid: auth.currentUser.uid,
        }).catch(() => {});
      }
      setReseller((prev) => {
        const next = { ...prev, resellerCredits: res.resellerCreditsAfter };
        onUserUpdated(next);
        return next;
      });
      setClientName('');
      setClientEmail('');
      setClientPassword('');
      setClientDeviceId('');
      setNotice(
        `Link / Cuenta activada por ${res.credentials.durationLabel} (${clientScope === 'tv' ? 'Televisor / Smart TV' : 'Celular / PC / Notebook'}) · Se descontó 1 crédito. Saldo restante: ${res.resellerCreditsAfter}.`
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo activar la cuenta.');
    } finally {
      setCreatingClient(false);
    }
  };

  const handleRenewClient = async (c: UserProfile) => {
    setError('');
    setNotice('');
    setRenewBusyId(c.id);
    const scope = renewScopeByClient[c.id] || c.accountDeviceScope || 'tv';
    const durationValue = Math.max(1, Math.trunc(renewDaysByClient[c.id] || 30));
    const durationUnit = renewUnitByClient[c.id] || 'days';
    try {
      const res = await api.resellerRenewClient(token, c.id, {
        deviceScope: scope,
        durationValue,
        durationUnit,
        durationDays: durationUnit === 'days' ? durationValue : undefined,
      });
      setClients((prev) => prev.map((item) => (item.id === c.id ? res.user : item)));
      setReseller((prev) => {
        const next = { ...prev, resellerCredits: res.resellerCreditsAfter };
        onUserUpdated(next);
        return next;
      });
      setNotice(
        `${res.message} Créditos restantes (sin vencimiento): ${res.resellerCreditsAfter}.`
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo renovar la cuenta.');
    } finally {
      setRenewBusyId(null);
    }
  };

  const handleAssignChannels = async () => {
    if (!selectedClientId) {
      setError('Selecciona primero un cliente o demo para cargarle canales.');
      return;
    }
    const pickedIds = Object.entries(selectedChannelIds)
      .filter(([, checked]) => checked)
      .map(([id]) => id);
    if (!assignPackageId && !assignGenre && !assignCountry && !assignAllCatalog && pickedIds.length === 0) {
      setError('Elige un paquete, género, país, todo el catálogo o marca canales individuales.');
      return;
    }
    setError('');
    setNotice('');
    setAssigningChannels(true);
    try {
      const res = await api.resellerAssignClientChannels(token, selectedClientId, {
        packageId: assignPackageId || undefined,
        genre: assignGenre || undefined,
        countryCode: assignCountry || undefined,
        allCatalog: assignAllCatalog || undefined,
        channelIds: pickedIds.length > 0 ? pickedIds : undefined,
      });
      setClients((prev) => prev.map((c) => (c.id === res.user.id ? res.user : c)));
      setDemos((prev) => prev.map((d) => (d.id === res.user.id ? res.user : d)));
      setSelectedChannelIds({});
      setAssignPackageId('');
      setAssignGenre('');
      setAssignCountry('');
      setAssignAllCatalog(false);
      setNotice(`Se cargaron ${res.assignedCount} canales en vivo para ${res.user.name}.`);
      await loadSelectedClientDetails(selectedClientId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron asignar los canales.');
    } finally {
      setAssigningChannels(false);
    }
  };

  const handleRemoveChannel = async (channelId: string) => {
    if (!selectedClientId) return;
    setError('');
    try {
      await api.resellerRemoveClientChannel(token, selectedClientId, channelId);
      setClientAssignedChannels((prev) => prev.filter((c) => c.id !== channelId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo quitar el canal.');
    }
  };

  const handleClearClientChannels = async () => {
    if (!selectedClientId) return;
    setError('');
    setNotice('');
    try {
      await api.resellerClearClientChannels(token, selectedClientId);
      setClientAssignedChannels([]);
      setClientAssignedTotalCount(0);
      setNotice('Se quitaron todos los canales asignados de esta cuenta.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudieron limpiar los canales.');
    }
  };

  const handleSyncDevice = async (deviceId: string) => {
    if (!selectedClientId) return;
    setError('');
    setNotice('');
    setSyncingDeviceId(deviceId);
    try {
      const res = await api.resellerSyncClientDevice(token, selectedClientId, deviceId);
      setClientDevices((prev) => prev.map((d) => (d.id === res.device.id ? res.device : d)));
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo sincronizar el dispositivo.');
    } finally {
      setSyncingDeviceId(null);
    }
  };

  const handleCreateDemo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setCreatingDemo(true);
    try {
      const res = await api.resellerCreateDemo(token, {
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
      setSelectedClientId(res.user.id);
      setDemoName('');
      setDemoIdentifier('');
      setNotice(
        `Demo gratis creado (${res.credentials.durationLabel}) para ${demoBrand} · ${demoApp}.`
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear el Demo.');
    } finally {
      setCreatingDemo(false);
    }
  };

  const handleExtendDemo = async (demo: UserProfile, hours = 24) => {
    setError('');
    setNotice('');
    setDemoBusyId(demo.id);
    try {
      const res = await api.resellerUpdateDemo(token, demo.id, {
        action: 'extend',
        durationValue: Math.min(hours, 24),
        durationUnit: 'hours',
      });
      setDemos((prev) => prev.map((d) => (d.id === res.user.id ? res.user : d)));
      setNotice(`Demo ${res.user.email} reactivado por ${Math.min(hours, 24)} horas (máx. 24h).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo reactivar el Demo.');
    } finally {
      setDemoBusyId(null);
    }
  };

  const handleDeactivateDemo = async (demo: UserProfile) => {
    setError('');
    setNotice('');
    setDemoBusyId(demo.id);
    try {
      const res = await api.resellerUpdateDemo(token, demo.id, { action: 'deactivate' });
      setDemos((prev) => prev.map((d) => (d.id === res.user.id ? res.user : d)));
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
      await api.resellerDeleteDemo(token, demo.id);
      setDemos((prev) => prev.filter((d) => d.id !== demo.id));
      if (selectedClientId === demo.id) setSelectedClientId('');
      setNotice(`Demo ${demo.email} eliminado.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el Demo.');
    } finally {
      setDemoBusyId(null);
    }
  };

  const handleRegisterTvDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClientId) {
      setError('Selecciona primero un cliente o demo para registrarle la app.');
      return;
    }
    const brandObj = IPTV_DEVICE_BRANDS.find((b) => b.id === tvBrandId);
    const brandLabel = brandObj?.label || tvBrandId;
    setError('');
    setNotice('');
    setRegisteringTvDevice(true);
    try {
      const res = await api.resellerRegisterClientDevice(token, selectedClientId, {
        deviceName: tvDevName.trim() || `${brandLabel} · ${tvAppName}`,
        brand: brandLabel,
        appName: tvAppName,
        deviceIdentifier: tvDevIdentifier.trim(),
        filterGenre: tvDevGenre,
        filterCountry: tvDevCountry,
        packageId: tvDevPackageId || undefined,
      });
      setClientDevices((prev) => [res.device, ...prev]);
      setTvDevName('');
      setTvDevIdentifier('');
      setUrlToValidate(res.playlistUrl);
      setNotice(res.message);
      await loadSelectedClientDetails(selectedClientId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo registrar el dispositivo.');
    } finally {
      setRegisteringTvDevice(false);
    }
  };

  const handleDeleteTvDevice = async (deviceId: string) => {
    if (!selectedClientId) return;
    setError('');
    setDeletingTvDeviceId(deviceId);
    try {
      await api.resellerDeleteClientDevice(token, selectedClientId, deviceId);
      setClientDevices((prev) => prev.filter((d) => d.id !== deviceId));
      setNotice('Dispositivo desvinculado.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el dispositivo.');
    } finally {
      setDeletingTvDeviceId(null);
    }
  };

  const handleValidateUrl = async (targetUrl?: string) => {
    const candidate = (targetUrl ?? urlToValidate).trim();
    if (!candidate) {
      setError('Ingresa o genera una URL M3U/M3U8/XMLTV para validar.');
      return;
    }
    setUrlToValidate(candidate);
    setError('');
    setValidatingUrl(true);
    try {
      const res = await api.resellerValidateIptvUrl(token, candidate);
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
        error: err instanceof ApiError ? err.message : 'No se pudo validar la URL.',
      });
    } finally {
      setValidatingUrl(false);
    }
  };

  const handleVerifyResellerPackagesM3u = async (opts?: {
    userId?: string;
    clientId?: string;
  }) => {
    setError('');
    setNotice('');
    if (opts?.clientId) {
      setListaVerifyByClientId((prev) => ({
        ...prev,
        [opts.clientId!]: { ...prev[opts.clientId!], checking: true },
      }));
    } else {
      setVerifyingPackages(true);
    }
    try {
      const report = await api.resellerVerifyPackagesM3u(token, opts);
      setPkgVerificationReport(report);
      if (opts?.clientId) {
        const count =
          report.packages.reduce((max, p) => (p.ok ? Math.max(max, p.channelCount) : max), 0) ||
          report.listaPackages.find((l) => l.ok)?.channelCount ||
          0;
        setListaVerifyByClientId((prev) => ({
          ...prev,
          [opts.clientId!]: {
            checking: false,
            ok: report.ok && report.serverConnected,
            channelCount: count,
            serverConnected: report.serverConnected,
          },
        }));
      }
      setNotice(
        `Servidor conectado (${report.serverName}): ${report.okPackagesCount}/${report.totalVerifiedPackages} paquetes M3U con OK (${report.latencyMs} ms).`
      );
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
        setVerifyingPackages(false);
      }
    }
  };

  const copyTvValue = (key: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedTvKey(key);
    window.setTimeout(() => setCopiedTvKey(null), 2200);
  };

  const buildM3uFromUrl = (playlistUrl: string): string => {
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
        return buildLocalM3uText({
          channels: getChannelsForListaPaquete(allCatalog, effectivePkg, {
            includeAdultExtra: allowAdult,
          }),
          title: `GlobalVision TV · ${matchedClient.usuario} (${effectivePkg})`,
          countryFilter,
          genreFilter,
          categoryFilter,
        });
      }

      const matchedAccountFromParam = [...clients, ...demos].find(
        (u) =>
          u.iptvKey === tokenParam &&
          matchesUserLabel(usuarioParam, [u.iptvCode, u.name, u.email])
      );
      if (matchedAccountFromParam) {
        const notExpDemo =
          !matchedAccountFromParam.demoExpiresAt ||
          Date.parse(matchedAccountFromParam.demoExpiresAt) > Date.now();
        const notExpSvc =
          !matchedAccountFromParam.serviceExpiresAt ||
          Date.parse(matchedAccountFromParam.serviceExpiresAt) > Date.now();
        if (!matchedAccountFromParam.serviceEnabled || !notExpDemo || !notExpSvc) {
          return '#EXTM3U\n#PLAYLIST:Cuenta o Demo vencido o desactivado\n';
        }
        const allowAdult = Boolean(matchedAccountFromParam.adultEnabled || matchedAccountFromParam.planTier === 'vip_total');
        if (packageFilter === 'pkg-extra-adultos' && !allowAdult) {
          return '#EXTM3U\n#PLAYLIST:Adultos +18 requiere suscripción extra contratada\n';
        }
        if (packageFilter) {
          return buildLocalM3uText({
            channels: getChannelsForPackageId(allCatalog, packageFilter),
            title: `GlobalVision TV · ${matchedAccountFromParam.iptvCode || matchedAccountFromParam.name}`,
            countryFilter,
            genreFilter,
            categoryFilter,
          });
        }
        const contractedRank =
          matchedAccountFromParam.planTier === 'full_futbol' ||
          matchedAccountFromParam.planTier === 'vip_total'
            ? 3
            : matchedAccountFromParam.planTier === 'estandar'
              ? 2
              : 1;
        const requestedRank = queryPkg ? toRank(queryPkg) : contractedRank;
        const effectiveRank = Math.min(requestedRank, contractedRank);
        const effectivePkg =
          effectiveRank === 3 ? 'Premium' : effectiveRank === 2 ? 'Clasico' : 'Standar';
        return buildLocalM3uText({
          channels: getChannelsForListaPaquete(allCatalog, effectivePkg, {
            includeAdultExtra: allowAdult,
          }),
          title: `GlobalVision TV · ${matchedAccountFromParam.iptvCode || matchedAccountFromParam.name} (${effectivePkg})`,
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

    const combinedUsers = [...clients, ...demos];
    const matchedAccount =
      (keyParam ? combinedUsers.find((u) => u.iptvKey === keyParam) : undefined) ||
      selectedTargetAccount ||
      reseller;

    if (
      packageFilter === 'pkg-extra-adultos' &&
      matchedAccount.role !== 'admin' &&
      !matchedAccount.adultEnabled
    ) {
      return '#EXTM3U\n#PLAYLIST:Adultos +18 requiere suscripción extra contratada\n';
    }

    const pool = packageFilter
      ? getChannelsForPackageId(allCatalog, packageFilter)
      : clientAssignedChannels.length > 0 && selectedTargetAccount?.id === matchedAccount.id
        ? clientAssignedChannels
        : resolveUserUnlockedChannels(allCatalog, matchedAccount);

    return buildLocalM3uText({
      channels: pool,
      title: `GlobalVision TV · ${matchedAccount.name}`,
      countryFilter,
      genreFilter,
      categoryFilter,
    });
  };

  const handleDownloadPlaylist = async (playlistUrl: string, filename: string) => {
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
        text = buildM3uFromUrl(playlistUrl);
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
      setNotice(`Archivo ${filename} descargado correctamente (corte automático al vencer).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo descargar la lista M3U.');
    }
  };

  const handleOrderCredits = async (packId: string) => {
    setError('');
    setNotice('');
    setOrderingPackId(packId);
    try {
      const res = await api.resellerCreateCreditOrder(token, {
        packId,
        paymentNote: paymentNote.trim() || undefined,
      });
      setOrders((prev) => [res.order, ...prev]);
      setPaymentNote('');
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo enviar la solicitud de créditos.');
    } finally {
      setOrderingPackId(null);
    }
  };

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
      seriesCount: counts.seriesCount,
      episodesCount: counts.episodesCount.toLocaleString('es-ES'),
    };
  }, []);

  const localOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const [publicOrigin, setPublicOrigin] = useState<string>(() => getPublicServerOrigin());
  const [serverOriginDraft, setServerOriginDraft] = useState<string>(() =>
    isPreviewHost(getPublicServerOrigin()) ? '' : getPublicServerOrigin()
  );
  const origin = toIptvHttp8080Origin(publicOrigin || localOrigin);

  const computeIptvDurationMs = (
    rawVal: string,
    unit: DemoDurationUnit
  ): { ms: number; value: number } => {
    const n = Math.max(1, Math.trunc(Number(rawVal) || 1));
    if (unit === 'minutes') {
      const value = Math.min(n, 43200);
      return { ms: value * 60_000, value };
    }
    if (unit === 'hours') {
      const value = Math.min(n, 8760);
      return { ms: value * 3_600_000, value };
    }
    if (unit === 'months') {
      const value = Math.min(n, 120);
      return { ms: value * 30 * 86_400_000, value };
    }
    if (unit === 'years') {
      const value = Math.min(n, 10);
      return { ms: value * 365 * 86_400_000, value };
    }
    const value = Math.min(n, 3650);
    return { ms: value * 86_400_000, value };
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
      setError('Ingresa el nombre de usuario para crear el link IPTV.');
      return;
    }
    const { value: durationValue } = computeIptvDurationMs(iptvClientDias, iptvClientDurationUnit);
    const isDemoLink =
      iptvClientMode === 'demo' ||
      iptvClientDurationUnit === 'hours' ||
      iptvClientDurationUnit === 'minutes';

    setCreatingIptvClient(true);
    try {
      const res = await api.resellerCreateIptvLink(token, {
        usuario: cleanUsuario,
        paquete: iptvClientPaquete,
        durationUnit: iptvClientDurationUnit,
        durationValue,
        durationDays: iptvClientDurationUnit === 'days' ? durationValue : undefined,
        isDemo: isDemoLink,
        adultEnabled: iptvClientAdultExtra,
      });
      setIptvClients((prev) => [res.client, ...prev]);
      setReseller((prev) => {
        const next = { ...prev, resellerCredits: res.resellerCreditsAfter };
        onUserUpdated(next);
        return next;
      });
      setIptvClientUsuario('');
      setIptvClientAdultExtra(false);
      setNotice(
        `Link ${isDemoLink ? 'Demo' : 'Cliente'} "${res.client.usuario}" creado (${res.client.paquete}${res.client.adultEnabled ? ' + Adultos +18 Extra' : ''} · ${res.durationLabel}). Corte automático: ${new Date(res.client.venceEn).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}. Créditos: ${res.resellerCreditsAfter}.`
      );
      await loadDashboard();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo crear el link IPTV.');
    } finally {
      setCreatingIptvClient(false);
    }
  };

  const handleSaveCustomPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const nombre = pkgNombre.trim();
    if (!nombre) {
      setError('Ingresa el nombre del paquete.');
      return;
    }
    const precio = Math.max(0, Number(pkgPrecio) || 0);
    const dias = Math.max(1, Math.min(Math.trunc(Number(pkgDias) || 30), 3650));
    setSavingPkg(true);
    try {
      const res = await api.resellerSavePackage(token, {
        id: pkgEditId || undefined,
        nombre,
        descripcion: pkgDesc.trim(),
        precio,
        dias,
        paqueteBase: pkgBase,
        activo: pkgActivo,
        ownerName: reseller.name,
        resellerSlug: reseller.resellerSlug ?? undefined,
      });
      setCustomPackages((prev) => {
        const exists = prev.some((p) => p.id === res.package.id);
        return exists
          ? prev.map((p) => (p.id === res.package.id ? res.package : p))
          : [res.package, ...prev];
      });
      setPkgEditId(null);
      setPkgNombre('');
      setPkgDesc('');
      setPkgPrecio('10000');
      setPkgDias('30');
      setPkgBase('Premium');
      setPkgActivo(true);
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el paquete.');
    } finally {
      setSavingPkg(false);
    }
  };

  const handleToggleCustomPackage = async (pkg: ResellerCustomPackage) => {
    setPkgBusyId(pkg.id);
    setError('');
    try {
      const res = await api.resellerSavePackage(token, {
        id: pkg.id,
        nombre: pkg.nombre,
        descripcion: pkg.descripcion,
        precio: pkg.precio,
        dias: pkg.dias,
        paqueteBase: pkg.paqueteBase,
        activo: !pkg.activo,
        ownerName: reseller.name,
        resellerSlug: reseller.resellerSlug ?? undefined,
      });
      setCustomPackages((prev) => prev.map((p) => (p.id === pkg.id ? res.package : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el paquete.');
    } finally {
      setPkgBusyId(null);
    }
  };

  const handleDeleteCustomPackage = async (pkg: ResellerCustomPackage) => {
    setPkgBusyId(pkg.id);
    setError('');
    try {
      await api.resellerDeletePackage(token, pkg.id);
      setCustomPackages((prev) => prev.filter((p) => p.id !== pkg.id));
      if (pkgEditId === pkg.id) {
        setPkgEditId(null);
        setPkgNombre('');
        setPkgDesc('');
      }
      setNotice(`Paquete "${pkg.nombre}" eliminado.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar el paquete.');
    } finally {
      setPkgBusyId(null);
    }
  };

  const handleToggleIptvClient = async (c: ClienteIptvRecord) => {
    setIptvClientBusyId(c.id);
    setError('');
    try {
      const res = await api.upsertIptvClient(token, {
        id: c.id,
        usuario: c.usuario,
        token: c.token,
        paquete: c.paquete,
        activo: !c.activo,
        venceEn: c.venceEn,
        ownerUid: c.ownerUid,
        adultEnabled: Boolean(c.adultEnabled),
      });
      if (auth.currentUser) {
        await upsertClienteInFirestore(res.client).catch(() => {});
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

  const handleSaveEditIptvClient = async (c: ClienteIptvRecord) => {
    const cleanUsuario = editIptvUsuario.trim();
    if (!cleanUsuario) {
      setError('El usuario no puede quedar vacío.');
      return;
    }
    const nextExpIso = parseDateTimeLocalToIso(editIptvFecha, c.venceEn);
    setIptvClientBusyId(c.id);
    setError('');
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
      if (auth.currentUser) {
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
      if (auth.currentUser) {
        await deleteClienteFromFirestore(c.id).catch(() => {});
      }
      setIptvClients((prev) => prev.filter((item) => item.id !== c.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo eliminar el cliente IPTV.');
    } finally {
      setIptvClientBusyId(null);
    }
  };

  const handlePreviewIptvLista = async (c: ClienteIptvRecord) => {
    setLoadingPreviewIptvId(c.id);
    setError('');
    try {
      const pkgSlug =
        c.paquete === 'Premium' || c.paquete === 'Deportes'
          ? 'premium'
          : c.paquete === 'Clasico' || c.paquete === 'Full'
            ? 'clasico'
            : 'standar';
      const url = `${origin}/${pkgSlug}.m3u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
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
        contentType: 'audio/x-mpegurl; charset=utf-8',
        text,
      });
    } catch {
      setError('No se pudo generar la vista previa #EXTM3U.');
    } finally {
      setLoadingPreviewIptvId(null);
    }
  };

  if (!reseller.serviceEnabled) {
    return (
      <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
        <header className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <Store className="w-5 h-5 text-emerald-400" />
            <span className="text-base font-semibold text-white">Panel de Revendedor · GlobalVision TV</span>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="px-3.5 py-2 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Cerrar sesión
          </button>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#121721] border border-rose-500/40 rounded-xl p-6 text-center space-y-3">
            <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
            <h1 className="text-lg font-semibold text-white">Panel de Revendedor Suspendido</h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              Tu acceso como revendedor ({reseller.email}) se encuentra temporalmente suspendido por Administración. Contáctate con soporte para reactivarlo.
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0D12] text-slate-100 flex flex-col">
      {/* Header Independiente de Revendedor */}
      <header className="sticky top-0 z-30 bg-[#0E131B]/95 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Store className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm sm:text-base font-semibold text-white truncate">
                  Panel de Revendedor · {reseller.name}
                </p>
                <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-300 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Conectado al Panel Maestro
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                GlobalVision TV · {reseller.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setTab('credits')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-semibold text-amber-200 inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Coins className="w-4 h-4 text-amber-400" />
              <span className="font-mono-tabular">{reseller.resellerCredits ?? 0} Créditos</span>
              <span className="hidden md:inline text-[10px] text-emerald-300 font-normal">
                · Sin vencimiento
              </span>
            </button>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/5 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cerrar sesión</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-[#121721] border border-white/[0.08] rounded-xl">
          {(
            [
              ['clients', `Activar / Clientes (${clients.length})`, Users],
              ['iptv_lista', `Crear Links 1Cr=1Link (${iptvClients.length})`, Tv],
              ['packages', `Mis Paquetes (${customPackages.length})`, Package],
              ['user_channels', 'Carga de Canales', UserPlus],
              ['demos', `Demos Máx. 24h (${activeDemosCount} activos)`, Clock],
              ['smart_tv', 'Apps Smart TV / Celular / PC', Smartphone],
              ['credits', `Comprar Créditos (${reseller.resellerCredits ?? 0})`, Coins],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3.5 py-2 text-xs font-medium rounded-lg inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                tab === id
                  ? id === 'credits'
                    ? 'bg-amber-600 text-white'
                    : id === 'iptv_lista'
                      ? 'bg-cyan-600 text-white'
                      : id === 'packages'
                        ? 'bg-violet-600 text-white'
                        : 'bg-emerald-600 text-white'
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
          <div className="bg-[#121721] border border-amber-500/25 rounded-xl p-4 space-y-1">
            <p className="text-xs text-slate-400">Créditos Restantes</p>
            <p className="text-2xl font-semibold text-amber-300 font-mono-tabular">
              {reseller.resellerCredits ?? 0}
            </p>
            <p className="text-[11px] text-emerald-300">1 crédito = 1 link creado</p>
          </div>
          <div className="bg-[#121721] border border-cyan-500/25 rounded-xl p-4 space-y-1">
            <p className="text-xs text-slate-400">Links Creados Totales</p>
            <p className="text-2xl font-semibold text-cyan-300 font-mono-tabular">
              {clients.length + iptvClients.length}
            </p>
            <p className="text-[11px] text-slate-400">
              Cuentas: {clients.length} · Links /lista: {iptvClients.length}
            </p>
          </div>
          <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-1">
            <p className="text-xs text-slate-400">Cuentas Activas / Bloq.</p>
            <p className="text-2xl font-semibold text-emerald-400 font-mono-tabular">
              {activeClientsCount}{' '}
              <span className="text-sm font-normal text-rose-400">/ {expiredClientsCount}</span>
            </p>
            <p className="text-[11px] text-slate-400">Activas vs vencidas por renovar</p>
          </div>
          <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-4 space-y-1">
            <p className="text-xs text-slate-400">Demos Activos (Máx. 24h)</p>
            <p className="text-2xl font-semibold text-cyan-400 font-mono-tabular">
              {activeDemosCount}
            </p>
            <p className="text-[11px] text-slate-400">Demos ilimitados · 0 créditos</p>
          </div>
        </div>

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

        {/* TAB 1: ACTIVAR CUENTAS (1 CRÉDITO = 1 LINK) & CLIENTES */}
        {tab === 'clients' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Formulario Crear y Activar Cliente */}
            <form
              onSubmit={(e) => void handleCreateClient(e)}
              className="lg:col-span-5 bg-[#121721] border border-emerald-500/30 rounded-xl p-5 space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-emerald-400" />
                  Activar Cuenta / Link (1 Crédito = 1 Link)
                </h2>
                <p className="text-xs text-slate-400">
                  Descuenta <strong>1 crédito automáticamente</strong> y genera acceso completo + links <strong>http://</strong> del servidor por <strong>horas, días, meses o años</strong> según tu elección.
                </p>
              </div>

              {/* Duración Horas / Días / Meses / Años */}
              <div className="space-y-2">
                <label className="block text-xs text-slate-300">Vigencia del Link / Cuenta</label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {(
                    [
                      ['24h', 24, 'hours'],
                      ['7 días', 7, 'days'],
                      ['1 mes', 1, 'months'],
                      ['3 meses', 3, 'months'],
                      ['6 meses', 6, 'months'],
                      ['1 año', 1, 'years'],
                    ] as const
                  ).map(([lbl, val, u]) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => {
                        setClientDurationValue(val);
                        setClientDurationUnit(u);
                        if (u === 'days') {
                          const numVal = Number(val);
                          setClientDurationDays(
                            (numVal === 30 || numVal === 90 || numVal === 180 || numVal === 365
                              ? numVal
                              : 30) as ResellerDurationDays
                          );
                        }
                      }}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        clientDurationValue === val && clientDurationUnit === u
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-[#0A0D12] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={
                      clientDurationUnit === 'years'
                        ? 10
                        : clientDurationUnit === 'months'
                          ? 120
                          : clientDurationUnit === 'hours'
                            ? 8760
                            : clientDurationUnit === 'minutes'
                              ? 43200
                              : 3650
                    }
                    value={clientDurationValue}
                    onChange={(e) => setClientDurationValue(Math.max(1, Math.trunc(Number(e.target.value) || 1)))}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                  <select
                    value={clientDurationUnit}
                    onChange={(e) => setClientDurationUnit(e.target.value as DemoDurationUnit)}
                    className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="hours">Horas</option>
                    <option value="days">Días</option>
                    <option value="months">Meses</option>
                    <option value="years">Años</option>
                  </select>
                </div>
              </div>

              {/* Selector Smart TV vs Celular/PC/Notebook */}
              <div className="space-y-1.5">
                <label className="block text-xs text-slate-300">Dispositivo Principal (1 Crédito)</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setClientScope('tv');
                      setClientDeviceBrand('Samsung Smart TV (Tizen)');
                      setClientDeviceApp('SS IPTV');
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      clientScope === 'tv'
                        ? 'bg-emerald-600/20 border-emerald-500 text-white'
                        : 'bg-[#0A0D12] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Tv className="w-4 h-4 text-emerald-400" />
                      Televisor / Smart TV
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      1 Crédito · {clientDurationValue}{' '}
                      {clientDurationUnit === 'hours'
                        ? 'h'
                        : clientDurationUnit === 'months'
                          ? 'mes(es)'
                          : clientDurationUnit === 'years'
                            ? 'año(s)'
                            : 'días'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClientScope('mobile_pc');
                      setClientDeviceBrand('Teléfono Celular / Tablet Android');
                      setClientDeviceApp('IPTV Smarters Pro');
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      clientScope === 'mobile_pc'
                        ? 'bg-cyan-600/20 border-cyan-500 text-white'
                        : 'bg-[#0A0D12] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Laptop className="w-4 h-4 text-cyan-400" />
                      Celular / PC / Notebook
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      1 Crédito · {clientDurationValue}{' '}
                      {clientDurationUnit === 'hours'
                        ? 'h'
                        : clientDurationUnit === 'months'
                          ? 'mes(es)'
                          : clientDurationUnit === 'years'
                            ? 'año(s)'
                            : 'días'}
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Nombre del Cliente <span className="text-slate-500">(opcional)</span>
                  </label>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Auto-generado si se deja vacío"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">
                    Correo del Cliente <span className="text-emerald-400">(auto-generado si vacío)</span>
                  </label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="Auto-generado por sistema si se deja vacío"
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Contraseña (opcional: si la dejas vacía se genera automáticamente)
                </label>
                <div className="relative">
                  <input
                    type={showClientPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={clientPassword}
                    onChange={(e) => setClientPassword(e.target.value)}
                    placeholder="Mínimo 8 caracteres o dejar vacío para auto-generar"
                    className="w-full min-h-[40px] pl-3 pr-10 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => setShowClientPassword((prev) => !prev)}
                    aria-label={showClientPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    title={showClientPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showClientPassword ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Paquete de Canales Inicial</label>
                <select
                  value={clientPackageId}
                  onChange={(e) => setClientPackageId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  {mainPackages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.channelCount.toLocaleString('es-ES')} señales)
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex items-center gap-2 text-cyan-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clientExtraSuper}
                    onChange={(e) => setClientExtraSuper(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  Super Premium Pro Gratis
                </label>
                <label className="inline-flex items-center gap-2 text-rose-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clientExtraAdult}
                    onChange={(e) => setClientExtraAdult(e.target.checked)}
                    className="accent-rose-500"
                  />
                  Incluir Extra Adultos +18 (Suscripción Aparte)
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Marca / Dispositivo</label>
                  <select
                    value={clientDeviceBrand}
                    onChange={(e) => setClientDeviceBrand(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    {IPTV_DEVICE_BRANDS.map((b) => (
                      <option key={b.id} value={b.label}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">App IPTV</label>
                  <select
                    value={clientDeviceApp}
                    onChange={(e) => setClientDeviceApp(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    {IPTV_SUPPORTED_APPS.map((a) => (
                      <option key={a.id} value={a.name}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <input
                type="text"
                value={clientDeviceId}
                onChange={(e) => setClientDeviceId(e.target.value)}
                placeholder="MAC / PIN / ID del TV o Celular (opcional)"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
              />

              <button
                type="submit"
                disabled={creatingClient || (reseller.resellerCredits ?? 0) < 1}
                className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                {creatingClient
                  ? 'Activando Cuenta...'
                  : (reseller.resellerCredits ?? 0) < 1
                    ? 'Sin Créditos — Compra en Comprar Créditos'
                    : `Crear Link y Activar (${clientDurationValue}${clientDurationUnit === 'hours' ? 'h' : clientDurationUnit === 'months' ? 'm' : clientDurationUnit === 'years' ? 'a' : 'd'} · 1 Crédito)`}
              </button>
            </form>

            {/* Credenciales generadas + Lista de Clientes */}
            <div className="lg:col-span-7 space-y-5">
              {createdClientCreds && (
                <div className="bg-emerald-950/35 border border-emerald-500/45 rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-emerald-200 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        Cuenta Activada · {createdClientCreds.durationLabel} ({createdClientCreds.deviceScope === 'mobile_pc' ? 'Celular / PC / Notebook' : 'Televisor / Smart TV'})
                      </p>
                      <p className="text-xs text-slate-300 mt-0.5">
                        Vencimiento automático: {new Date(createdClientCreds.expiresAt).toLocaleString('es-PE')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreatedClientCreds(null)}
                      className="text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      Cerrar
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10">
                      <span className="text-slate-400 block">Correo Web</span>
                      <strong className="text-white font-mono-tabular break-all">{createdClientCreds.email}</strong>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10 flex items-center justify-between gap-1.5">
                      <div className="min-w-0">
                        <span className="text-slate-400 block">Contraseña Web</span>
                        <strong className="text-amber-300 font-mono-tabular">
                          {showCreatedClientPassword ? createdClientCreds.password : '••••••••••'}
                        </strong>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCreatedClientPassword((prev) => !prev)}
                        aria-label={showCreatedClientPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        title={showCreatedClientPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                        className="p-1 rounded text-slate-400 hover:text-white cursor-pointer shrink-0"
                      >
                        {showCreatedClientPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10">
                      <span className="text-slate-400 block">Usuario Xtream / TV</span>
                      <strong className="text-emerald-300 font-mono-tabular">{createdClientCreds.iptvCode}</strong>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/10">
                      <span className="text-slate-400 block">Clave Xtream / IPTV</span>
                      <strong className="text-cyan-300 font-mono-tabular">{createdClientCreds.iptvKey}</strong>
                    </div>
                  </div>

                  {createdClientCreds.iptvCode && createdClientCreds.iptvKey && (
                    <IptvAppCredentialsBox
                      serverUrl={createdClientCreds.serverUrl || origin}
                      usuario={createdClientCreds.iptvCode}
                      token={createdClientCreds.iptvKey}
                      appName={createdClientCreds.appName || clientDeviceApp}
                      email={createdClientCreds.email}
                      password={createdClientCreds.password}
                      planName={createdClientCreds.planName}
                      durationLabel={createdClientCreds.durationLabel}
                      expiresAt={createdClientCreds.expiresAt}
                      accent="emerald"
                      title={`Datos del Servidor y App · ${createdClientCreds.appName || clientDeviceApp}`}
                      onDownload={(u, f) => void handleDownloadPlaylist(u, f)}
                    />
                  )}
                </div>
              )}

              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-white">
                    Mis Clientes Activados ({filteredClients.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={clientSearch}
                        onChange={(e) => setClientSearch(e.target.value)}
                        placeholder="Buscar cliente..."
                        className="pl-8 pr-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                      />
                    </div>
                    {(['all', 'active', 'expired'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setClientFilter(f)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                          clientFilter === f
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#0A0D12] border border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        {f === 'all' ? 'Todos' : f === 'active' ? 'Activos' : 'Bloq. Día 31'}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredClients.length === 0 ? (
                  <p className="text-xs text-slate-400 py-8 text-center">
                    No hay clientes con este filtro. Activa tu primer cliente usando 1 crédito.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                    {filteredClients.map((c) => {
                      const active = isClientActive(c);
                      const currentScope = renewScopeByClient[c.id] || c.accountDeviceScope || 'tv';
                      return (
                        <div
                          key={c.id}
                          className={`p-3.5 rounded-xl bg-[#0A0D12] border space-y-2.5 ${
                            active ? 'border-white/[0.08]' : 'border-rose-500/35'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-white truncate">{c.name}</p>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                                    c.accountDeviceScope === 'mobile_pc'
                                      ? 'bg-cyan-500/15 text-cyan-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                  }`}
                                >
                                  {c.accountDeviceScope === 'mobile_pc'
                                    ? 'Celular / PC / Notebook'
                                    : 'Televisor / Smart TV'}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                                    active
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : 'bg-rose-500/20 text-rose-300'
                                  }`}
                                >
                                  {formatRemaining30Days(c.serviceExpiresAt, c.serviceEnabled)}
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 font-mono-tabular truncate mt-0.5">
                                {c.email} · TV Code: {c.iptvCode} · {(c.activeChannelsCount ?? 0).toLocaleString('es-ES')} canales
                              </p>
                              {c.iptvKey && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                  {(() => {
                                    const cSlug =
                                      c.planTier === 'full_futbol' || c.planTier === 'vip_total'
                                        ? 'premium'
                                        : c.planTier === 'estandar'
                                          ? 'clasico'
                                          : 'standar';
                                    const cUser = c.iptvCode || c.name;
                                    const cM3u = `${origin}/${cSlug}.m3u?usuario=${encodeURIComponent(cUser)}&token=${encodeURIComponent(c.iptvKey || '')}`;
                                    const cM8u = `${origin}/${cSlug}.m8u?usuario=${encodeURIComponent(cUser)}&token=${encodeURIComponent(c.iptvKey || '')}`;
                                    const cFile = cUser.replace(/[^a-zA-Z0-9_-]/g, '_');
                                    return (
                                      <>
                                        <button
                                          type="button"
                                          disabled={!active}
                                          onClick={() => copyTvValue(`cli-m3u-${c.id}`, cM3u)}
                                          className="px-2 py-0.5 rounded bg-emerald-600/20 hover:bg-emerald-600/35 disabled:opacity-40 disabled:cursor-not-allowed border border-emerald-500/30 text-[10px] text-emerald-200 cursor-pointer"
                                        >
                                          {!active
                                            ? 'M3U Vencido'
                                            : copiedTvKey === `cli-m3u-${c.id}`
                                              ? 'M3U OK'
                                              : 'Copiar .M3U'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!active}
                                          onClick={() =>
                                            void handleDownloadPlaylist(
                                              cM3u,
                                              `globalvision-${cSlug}-${cFile}.m3u`
                                            )
                                          }
                                          className="px-2 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] text-white cursor-pointer"
                                        >
                                          Descargar .M3U
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!active}
                                          onClick={() => copyTvValue(`cli-m8u-${c.id}`, cM8u)}
                                          className="px-2 py-0.5 rounded bg-amber-600/20 hover:bg-amber-600/35 disabled:opacity-40 disabled:cursor-not-allowed border border-amber-500/30 text-[10px] text-amber-200 cursor-pointer"
                                        >
                                          {!active
                                            ? 'M8U Vencido'
                                            : copiedTvKey === `cli-m8u-${c.id}`
                                              ? 'M8U OK'
                                              : 'Copiar .M8U'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={!active}
                                          onClick={() =>
                                            void handleDownloadPlaylist(
                                              cM8u,
                                              `globalvision-${cSlug}-${cFile}.m8u`
                                            )
                                          }
                                          className="px-2 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] text-white cursor-pointer"
                                        >
                                          Descargar .M8U
                                        </button>
                                      </>
                                    );
                                  })()}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={currentScope}
                                onChange={(e) =>
                                  setRenewScopeByClient((prev) => ({
                                    ...prev,
                                    [c.id]: e.target.value as AccountDeviceScope,
                                  }))
                                }
                                className="px-2 py-1 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-white"
                              >
                                <option value="tv">TV / Smart TV</option>
                                <option value="mobile_pc">Celular / PC</option>
                              </select>
                              <input
                                type="number"
                                min={1}
                                max={8760}
                                value={renewDaysByClient[c.id] || 30}
                                onChange={(e) =>
                                  setRenewDaysByClient((prev) => ({
                                    ...prev,
                                    [c.id]: Math.max(1, Number(e.target.value) || 1),
                                  }))
                                }
                                className="w-16 px-2 py-1 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-white font-mono-tabular"
                              />
                              <select
                                value={renewUnitByClient[c.id] || 'days'}
                                onChange={(e) => {
                                  const nextUnit = e.target.value as DemoDurationUnit;
                                  setRenewUnitByClient((prev) => ({
                                    ...prev,
                                    [c.id]: nextUnit,
                                  }));
                                  if (!renewDaysByClient[c.id]) {
                                    setRenewDaysByClient((prev) => ({
                                      ...prev,
                                      [c.id]: nextUnit === 'hours' ? 24 : nextUnit === 'days' ? 30 : 1,
                                    }));
                                  }
                                }}
                                className="px-2 py-1 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-white"
                              >
                                <option value="hours">Horas</option>
                                <option value="days">Días</option>
                                <option value="months">Meses</option>
                                <option value="years">Años</option>
                              </select>
                              <button
                                type="button"
                                disabled={renewBusyId === c.id || (reseller.resellerCredits ?? 0) < 1}
                                onClick={() => void handleRenewClient(c)}
                                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-[11px] font-medium text-white cursor-pointer"
                              >
                                {renewBusyId === c.id
                                  ? 'Renovando...'
                                  : `Renovar +${renewDaysByClient[c.id] || 30}${
                                      (renewUnitByClient[c.id] || 'days') === 'hours'
                                        ? 'h'
                                        : (renewUnitByClient[c.id] || 'days') === 'months'
                                          ? 'm'
                                          : (renewUnitByClient[c.id] || 'days') === 'years'
                                            ? 'a'
                                            : 'd'
                                    } (1 Cr.)`}
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedClientId(c.id);
                                setTab('user_channels');
                              }}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] font-medium text-emerald-200 cursor-pointer"
                            >
                              Cargar Canales / TV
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
        )}

        {/* TAB 2: CARGA DE CANALES (IGUAL QUE ADMIN PANEL) */}
        {tab === 'user_channels' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-white">
                    Carga de Canales por Cliente o Demo
                  </h2>
                  <p className="text-xs text-slate-400">
                    Carga paquetes completos, géneros, países o canales individuales directamente a la pantalla y lista M3U de tu cliente activo.
                  </p>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">Cuenta del Cliente / Demo</label>
                  <select
                    value={selectedClientId}
                    onChange={(e) => setSelectedClientId(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Seleccionar cuenta...</option>
                    {clients.map((u) => (
                      <option key={u.id} value={u.id}>
                        [Cliente] {u.name} ({u.email}) · {isClientActive(u) ? 'Activo' : 'Bloqueado Día 31'}
                      </option>
                    ))}
                    {demos.map((d) => (
                      <option key={d.id} value={d.id}>
                        [Demo 24h] {d.name} ({d.email}) · {d.serviceEnabled ? 'Activo' : 'Expirado'}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedTargetAccount && (
                  <div className="space-y-3">
                    {selectedTargetAccount.iptvKey ? (
                      <IptvAppCredentialsBox
                        serverUrl={origin}
                        usuario={selectedTargetAccount.iptvCode || selectedTargetAccount.name}
                        token={selectedTargetAccount.iptvKey}
                        appName={selectedTargetAccount.demoApp || assignTargetApp}
                        onChangeAppName={setAssignTargetApp}
                        planName={PLAN_DEFINITIONS[selectedTargetAccount.planTier].name}
                        adultEnabled={Boolean(selectedTargetAccount.adultEnabled)}
                        expiresAt={selectedTargetAccount.demoExpiresAt || selectedTargetAccount.serviceExpiresAt || undefined}
                        accent="emerald"
                        title={`Servidor Stream de ${selectedTargetAccount.name} (Según App)`}
                      />
                    ) : (
                      <div className="p-3.5 rounded-lg bg-[#0A0D12] border border-white/[0.06] text-xs text-slate-400">
                        Carga un paquete o canales para generar automáticamente Servidor, Usuario y Clave IPTV.
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                  <h3 className="text-xs font-semibold text-white">
                    Apps Conectadas ({clientDevices.length})
                  </h3>
                  {clientDevices.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Aún no hay dispositivos vinculados para esta cuenta.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {clientDevices.map((dev) => (
                        <div
                          key={dev.id}
                          className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              {dev.deviceName} · <span className="text-emerald-300">{dev.appName}</span>
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{dev.brand}</p>
                          </div>
                          <button
                            type="button"
                            disabled={syncingDeviceId === dev.id}
                            onClick={() => void handleSyncDevice(dev.id)}
                            className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] font-medium text-emerald-200 shrink-0 cursor-pointer"
                          >
                            {syncingDeviceId === dev.id ? 'Enviando...' : 'Sincronizar'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      Canales Cargados ({clientAssignedTotalCount.toLocaleString('es-ES')})
                    </span>
                    {clientAssignedChannels.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearClientChannels()}
                        className="text-[11px] text-rose-400 hover:text-rose-300 cursor-pointer"
                      >
                        Quitar todos
                      </button>
                    )}
                  </div>
                  {loadingClientChannels ? (
                    <p className="text-xs text-slate-400">Cargando lista...</p>
                  ) : clientAssignedChannels.length === 0 ? (
                    <p className="text-xs text-slate-500">Sin canales cargados todavía.</p>
                  ) : (
                    <div className="max-h-[260px] overflow-y-auto space-y-1.5 pr-1">
                      {clientAssignedChannels.map((ch) => (
                        <div
                          key={ch.id}
                          className="p-2 rounded-lg bg-[#0A0D12] border border-white/[0.06] flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              #{ch.channelNumber} {ch.name}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {ch.countryName || ch.countryCode} · {ch.genre || ch.category}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveChannel(ch.id)}
                            className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer shrink-0"
                            title="Quitar canal"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white">
                  Cargar Paquetes, Géneros o Canales al Cliente
                </h3>
                <button
                  type="button"
                  disabled={assigningChannels || !selectedClientId}
                  onClick={() => void handleAssignChannels()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {assigningChannels ? 'Cargando en vivo...' : 'Cargar Canales al Cliente'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">1. Cargar por Paquete</label>
                  <select
                    value={assignPackageId}
                    onChange={(e) => setAssignPackageId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Elegir paquete --</option>
                    {worldPackages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.channelCount.toLocaleString('es-ES')} señales)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">2. Cargar por Género</label>
                  <select
                    value={assignGenre}
                    onChange={(e) => setAssignGenre(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Elegir género --</option>
                    {CHANNEL_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">3. Filtrar por Región</label>
                  <select
                    value={assignRegion}
                    onChange={(e) => {
                      setAssignRegion(e.target.value);
                      setAssignCountry('');
                    }}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todas las Regiones (9)</option>
                    {REGION_ORDER.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">4. Cargar País Completo</label>
                  <select
                    value={assignCountry}
                    onChange={(e) => setAssignCountry(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">-- Elegir país --</option>
                    {assignRegionCountries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 p-3 rounded-lg bg-[#0A0D12] border border-white/[0.08] text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={assignAllCatalog}
                  onChange={(e) => setAssignAllCatalog(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>
                  Cargar <strong>Catálogo Mundial Completo</strong> ({totalCatalogCount.toLocaleString('es-ES')} canales activos sin +18)
                </span>
              </label>

              <div className="space-y-2 pt-2 border-t border-white/[0.08]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    Canales individuales ({catalogTotalCount.toLocaleString('es-ES')} encontrados)
                  </span>
                  <div className="relative w-60">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={assignChannelSearch}
                      onChange={(e) => setAssignChannelSearch(e.target.value)}
                      placeholder="Buscar canal..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[340px] overflow-y-auto pr-1">
                  {catalogChannels.map((ch) => {
                    const checked = Boolean(selectedChannelIds[ch.id]);
                    return (
                      <label
                        key={ch.id}
                        className={`p-2.5 rounded-lg border flex items-center gap-2.5 text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'bg-emerald-600/15 border-emerald-500/45 text-white'
                            : 'bg-[#0A0D12] border-white/[0.06] text-slate-300 hover:border-white/20'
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
                          className="accent-emerald-500"
                        />
                        <div className="min-w-0">
                          <p className="font-medium truncate">
                            #{ch.channelNumber} {ch.name}
                          </p>
                          <p className="text-[10px] text-slate-400 truncate">
                            {ch.countryName || ch.countryCode} · {ch.genre || ch.category}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: DEMOS ILIMITADOS (MÁXIMO 24 HORAS) */}
        {tab === 'demos' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={(e) => void handleCreateDemo(e)}
              className="lg:col-span-5 bg-[#121721] border border-cyan-500/30 rounded-xl p-5 space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  Generar Demo Gratis (Máx. 24h · Ilimitados)
                </h2>
                <p className="text-xs text-slate-400">
                  Crea demos <strong>ilimitados sin gastar créditos</strong> con una duración máxima de <strong>24 horas</strong> para Smart TV, Celular, PC o Notebook. Al vencer se bloquean automáticamente.
                </p>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Nombre del Cliente de Prueba</label>
                <input
                  type="text"
                  value={demoName}
                  onChange={(e) => setDemoName(e.target.value)}
                  placeholder="Ej. Prueba Samsung Sala"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-slate-300">Duración del Demo (Máximo 24 horas)</label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: '30 min', v: 30, u: 'minutes' as DemoDurationUnit },
                    { label: '2 horas', v: 2, u: 'hours' as DemoDurationUnit },
                    { label: '6 horas', v: 6, u: 'hours' as DemoDurationUnit },
                    { label: '12 horas', v: 12, u: 'hours' as DemoDurationUnit },
                    { label: '24 horas (Máx.)', v: 24, u: 'hours' as DemoDurationUnit },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setDemoDurationValue(preset.v);
                        setDemoDurationUnit(preset.u);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                        demoDurationValue === preset.v && demoDurationUnit === preset.u
                          ? 'bg-cyan-600 text-white'
                          : 'bg-[#0A0D12] border border-white/10 text-slate-300 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <input
                    type="number"
                    min={1}
                    max={demoDurationUnit === 'minutes' ? 1440 : 24}
                    value={demoDurationValue}
                    onChange={(e) => setDemoDurationValue(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                  <select
                    value={demoDurationUnit}
                    onChange={(e) => {
                      const nextUnit = e.target.value as DemoDurationUnit;
                      setDemoDurationUnit(nextUnit);
                      if (nextUnit === 'hours' && demoDurationValue > 24) setDemoDurationValue(24);
                      if (nextUnit === 'minutes' && demoDurationValue > 1440) setDemoDurationValue(1440);
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="hours">Horas (máx. 24h)</option>
                    <option value="minutes">Minutos (máx. 1440)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['smart_tv', 'Smart TV', Tv],
                    ['phone', 'Celular', Smartphone],
                    ['tv_box', 'TV Box / PC', Monitor],
                  ] as const
                ).map(([dt, label, Icon]) => (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => setDemoDeviceType(dt)}
                    className={`p-2 rounded-lg border text-[11px] font-medium flex flex-col items-center gap-1 cursor-pointer ${
                      demoDeviceType === dt
                        ? 'bg-cyan-600/20 border-cyan-500 text-white'
                        : 'bg-[#0A0D12] border-white/10 text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Marca</label>
                  <select
                    value={demoBrand}
                    onChange={(e) => setDemoBrand(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    {IPTV_DEVICE_BRANDS.map((b) => (
                      <option key={b.id} value={b.label}>
                        {b.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Aplicación IPTV</label>
                  <select
                    value={demoApp}
                    onChange={(e) => setDemoApp(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    {IPTV_SUPPORTED_APPS.map((a) => (
                      <option key={a.id} value={a.name}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Paquete del Demo</label>
                <select
                  value={demoPackageId}
                  onChange={(e) => setDemoPackageId(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  {worldPackages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <input
                type="text"
                value={demoIdentifier}
                onChange={(e) => setDemoIdentifier(e.target.value)}
                placeholder="MAC / PIN / ID del TV (opcional)"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
              />

              <button
                type="submit"
                disabled={creatingDemo}
                className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {creatingDemo ? 'Creando Demo...' : 'Crear Demo Gratis (0 Créditos · Máx. 24h)'}
              </button>
            </form>

            <div className="lg:col-span-7 space-y-5">
              {createdDemoCreds && (
                <div className="bg-cyan-950/35 border border-cyan-500/45 rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-cyan-200">
                        Demo Generado ({createdDemoCreds.durationLabel}) · {createdDemoCreds.brand} · {createdDemoCreds.appName}
                      </p>
                      <p className="text-xs text-slate-300">
                        Vence automáticamente: {new Date(createdDemoCreds.expiresAt).toLocaleString('es-PE')}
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
                    serverUrl={createdDemoCreds.serverUrl || origin}
                    usuario={createdDemoCreds.iptvCode || ''}
                    token={createdDemoCreds.iptvKey || ''}
                    appName={createdDemoCreds.appName || demoApp}
                    email={createdDemoCreds.email}
                    password={createdDemoCreds.password}
                    planName={createdDemoCreds.planName}
                    durationLabel={createdDemoCreds.durationLabel}
                    expiresAt={createdDemoCreds.expiresAt}
                    accent="cyan"
                    title={`Servidor Stream y Datos para ${createdDemoCreds.appName || demoApp}`}
                    onDownload={(u, f) => void handleDownloadPlaylist(u, f)}
                  />
                </div>
              )}

              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">
                  Mis Demos Creados ({demos.length} · Ilimitados)
                </h3>
                {demos.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center">
                    No has creado demos todavía. Crea demos ilimitados gratis de hasta 24 horas.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                    {demos.map((d) => {
                      const dExpired = d.demoExpiresAt ? Date.parse(d.demoExpiresAt) <= Date.now() : false;
                      const dActive = Boolean(d.serviceEnabled && !dExpired);
                      const dSlug =
                        d.planTier === 'full_futbol' || d.planTier === 'vip_total'
                          ? 'premium'
                          : d.planTier === 'estandar'
                            ? 'clasico'
                            : 'standar';
                      const dUser = d.iptvCode || d.name;
                      const dKey = d.iptvKey || '';
                      const dM3uUrl = `${origin}/${dSlug}.m3u?usuario=${encodeURIComponent(dUser)}&token=${encodeURIComponent(dKey)}`;
                      const dM8uUrl = `${origin}/${dSlug}.m8u?usuario=${encodeURIComponent(dUser)}&token=${encodeURIComponent(dKey)}`;
                      const dSafeFile = dUser.replace(/[^a-zA-Z0-9_-]/g, '_');
                      return (
                        <div
                          key={d.id}
                          className="p-3 rounded-xl bg-[#0A0D12] border border-white/[0.07] space-y-2.5 text-xs"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0 space-y-0.5">
                              <p className="font-semibold text-white truncate">
                                {d.name} ·{' '}
                                <span className="text-amber-300">
                                  {PLAN_DEFINITIONS[d.planTier].shortName}
                                </span>{' '}
                                ·{' '}
                                <span className={dActive ? 'text-cyan-300' : 'text-rose-400'}>
                                  {formatDemoRemaining(d.demoExpiresAt, d.serviceEnabled)}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-400 font-mono-tabular truncate">
                                Servidor HTTP: {origin} · User: {d.iptvCode} · Clave: {d.iptvKey || '—'} · App: {d.demoApp || 'IPTV'}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {d.iptvKey && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedDemoBoxId((prev) => (prev === d.id ? null : d.id))}
                                  className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] text-emerald-200 cursor-pointer"
                                >
                                  {selectedDemoBoxId === d.id ? 'Ocultar Servidor' : 'Ver Servidor / App'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedClientId(d.id);
                                  setTab('user_channels');
                                }}
                                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] text-white cursor-pointer"
                              >
                                Canales
                              </button>
                              <button
                                type="button"
                                disabled={demoBusyId === d.id}
                                onClick={() => void handleExtendDemo(d, 24)}
                                className="px-2.5 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/35 text-[11px] text-cyan-200 cursor-pointer"
                              >
                                +24h
                              </button>
                              {dActive && (
                                <button
                                  type="button"
                                  disabled={demoBusyId === d.id}
                                  onClick={() => void handleDeactivateDemo(d)}
                                  className="px-2.5 py-1 rounded bg-amber-600/20 hover:bg-amber-600/35 text-[11px] text-amber-200 cursor-pointer"
                                >
                                  Desactivar
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={demoBusyId === d.id}
                                onClick={() => void handleDeleteDemo(d)}
                                className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/35 text-[11px] text-rose-200 cursor-pointer"
                              >
                                Eliminar
                              </button>
                            </div>
                          </div>

                          {d.iptvKey && (
                            <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-semibold text-emerald-300 w-16 shrink-0">
                                  /{dSlug}.m3u
                                </span>
                                <input
                                  type="text"
                                  readOnly
                                  value={dActive ? dM3uUrl : 'DEMO VENCIDO — LINK INVALIDADO'}
                                  className="flex-1 min-w-[180px] px-2.5 py-1 rounded bg-[#121721] border border-white/10 text-[10px] text-emerald-300 font-mono-tabular"
                                />
                                <button
                                  type="button"
                                  disabled={!dActive}
                                  onClick={() => copyTvValue(`demo-m3u-${d.id}`, dM3uUrl)}
                                  className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] font-medium text-white cursor-pointer"
                                >
                                  {copiedTvKey === `demo-m3u-${d.id}` ? 'Copiado' : 'Copiar .M3U'}
                                </button>
                                <button
                                  type="button"
                                  disabled={!dActive}
                                  onClick={() =>
                                    void handleDownloadPlaylist(
                                      dM3uUrl,
                                      `demo-${dSlug}-${dSafeFile}.m3u`
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] font-medium text-white cursor-pointer"
                                >
                                  Descargar .M3U
                                </button>
                                {dActive && (
                                  <a
                                    href={dM3uUrl.replace(origin, localOrigin)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-[10px] text-cyan-200"
                                  >
                                    Abrir
                                  </a>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[10px] font-semibold text-amber-300 w-16 shrink-0">
                                  /{dSlug}.m8u
                                </span>
                                <input
                                  type="text"
                                  readOnly
                                  value={dActive ? dM8uUrl : 'DEMO VENCIDO — LINK INVALIDADO'}
                                  className="flex-1 min-w-[180px] px-2.5 py-1 rounded bg-[#121721] border border-white/10 text-[10px] text-amber-300 font-mono-tabular"
                                />
                                <button
                                  type="button"
                                  disabled={!dActive}
                                  onClick={() => copyTvValue(`demo-m8u-${d.id}`, dM8uUrl)}
                                  className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] font-medium text-white cursor-pointer"
                                >
                                  {copiedTvKey === `demo-m8u-${d.id}` ? 'Copiado' : 'Copiar .M8U'}
                                </button>
                                <button
                                  type="button"
                                  disabled={!dActive}
                                  onClick={() =>
                                    void handleDownloadPlaylist(
                                      dM8uUrl,
                                      `demo-${dSlug}-${dSafeFile}.m8u`
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-[10px] font-medium text-white cursor-pointer"
                                >
                                  Descargar .M8U
                                </button>
                                {dActive && (
                                  <a
                                    href={dM8uUrl.replace(origin, localOrigin)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2 py-1 rounded bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/35 text-[10px] text-cyan-200"
                                  >
                                    Abrir
                                  </a>
                                )}
                              </div>
                            </div>
                          )}

                          {selectedDemoBoxId === d.id && d.iptvKey && (
                            <IptvAppCredentialsBox
                              serverUrl={origin}
                              usuario={d.iptvCode || d.name}
                              token={d.iptvKey}
                              appName={d.demoApp || 'XCIPTV Player'}
                              email={d.email}
                              planName={PLAN_DEFINITIONS[d.planTier].name}
                              adultEnabled={Boolean(d.adultEnabled)}
                              expiresAt={d.demoExpiresAt || undefined}
                              accent="cyan"
                              title={`Conexión ${d.demoApp || 'App IPTV'} · ${d.name}`}
                              onDownload={(u, f) => void handleDownloadPlaylist(u, f)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: APPS SMART TV / CELULAR / PC */}
        {tab === 'smart_tv' && (
          <div className="space-y-6">
            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Generador M3U, Xtream y Vinculación de Apps Smart TV / Celular / PC
                  </h2>
                  <p className="text-xs text-slate-400">
                    Genera URLs listas para SS IPTV, IPTV Smarters Pro, TiviMate, Televizo, OTTPlayer, VLC y Kodi.
                  </p>
                </div>
                <select
                  value={selectedClientId}
                  onChange={(e) => setSelectedClientId(e.target.value)}
                  className="min-w-[260px] min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="">Elegir cliente o demo...</option>
                  {allManagedAccounts.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.isDemo ? '[Demo]' : '[Cliente]'} {u.name} ({u.email})
                    </option>
                  ))}
                </select>
              </div>

              {selectedTargetAccount?.iptvKey && (
                <div className="space-y-4 pt-2 border-t border-white/[0.08]">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <select
                      value={tvFilterCountry}
                      onChange={(e) => setTvFilterCountry(e.target.value)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="">Todos los países cargados</option>
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.flag} {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={tvFilterGenre}
                      onChange={(e) => setTvFilterGenre(e.target.value)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="">Todos los géneros</option>
                      {CHANNEL_GENRES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                    <select
                      value={tvFilterFormat}
                      onChange={(e) =>
                        setTvFilterFormat(e.target.value as 'direct' | 'proxy' | 'server')
                      }
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                    >
                      <option value="server">
                        Servidor Conectado (Relay + Pro Anti-Cortes)
                      </option>
                      <option value="proxy">Formato Relay Anti-Cortes</option>
                      <option value="direct">Formato Directo HLS</option>
                    </select>
                  </div>

                  {(() => {
                    const targetUsuario = selectedTargetAccount.iptvCode || selectedTargetAccount.name;
                    const targetToken = selectedTargetAccount.iptvKey || '';
                    const targetPkg =
                      selectedTargetAccount.planTier === 'full_futbol' ||
                      selectedTargetAccount.planTier === 'vip_total'
                        ? 'Premium'
                        : selectedTargetAccount.planTier === 'estandar'
                          ? 'Clasico'
                          : 'Standar';
                    const targetSlug =
                      targetPkg === 'Premium'
                        ? 'premium'
                        : targetPkg === 'Clasico'
                          ? 'clasico'
                          : 'standar';
                    const qs = new URLSearchParams();
                    qs.set('usuario', targetUsuario);
                    qs.set('token', targetToken);
                    if (tvFilterCountry) qs.set('country', tvFilterCountry);
                    if (tvFilterGenre) qs.set('genre', tvFilterGenre);
                    if (tvFilterFormat === 'server' || tvFilterFormat === 'proxy') {
                      qs.set('format', tvFilterFormat);
                    }
                    const fmtSuffix =
                      tvFilterFormat === 'server' || tvFilterFormat === 'proxy'
                        ? `&format=${tvFilterFormat}`
                        : '';
                    const m3uUrl = `${origin}/${targetSlug}.m3u?${qs.toString()}`;
                    const m8uUrl = `${origin}/${targetSlug}.m8u?${qs.toString()}`;
                    const m3u8Url = `${origin}/lista.m3u8?${qs.toString()}`;
                    const xmltvUrl = `${origin}/xmltv.php?username=${encodeURIComponent(targetUsuario)}&password=${encodeURIComponent(targetToken)}`;
                    const listaDirectUrl = `${origin}/lista?usuario=${encodeURIComponent(targetUsuario)}&token=${encodeURIComponent(targetToken)}${fmtSuffix}`;
                    const listaM3uDirectUrl = `${origin}/${targetSlug}.m3u?usuario=${encodeURIComponent(targetUsuario)}&token=${encodeURIComponent(targetToken)}${fmtSuffix}`;
                    const listaM8uDirectUrl = `${origin}/${targetSlug}.m8u?usuario=${encodeURIComponent(targetUsuario)}&token=${encodeURIComponent(targetToken)}${fmtSuffix}`;

                    return (
                      <div className="space-y-2.5 text-xs">
                        {[
                          { id: 'lista', label: 'URL Universal (/lista)', val: listaDirectUrl },
                          { id: 'lista_m3u', label: `URL ${targetPkg} (.m3u)`, val: listaM3uDirectUrl },
                          { id: 'lista_m8u', label: `URL ${targetPkg} (.m8u)`, val: listaM8uDirectUrl },
                          { id: 'm3u', label: 'URL M3U Completa', val: m3uUrl },
                          { id: 'm8u', label: 'URL M8U Completa', val: m8uUrl },
                          { id: 'm3u8', label: 'URL M3U8 (Apple / Safari / VLC)', val: m3u8Url },
                          { id: 'xmltv', label: 'Guía EPG XMLTV', val: xmltvUrl },
                        ].map((row) => (
                          <div key={row.id} className="flex flex-wrap items-center gap-2">
                            <span className="w-44 text-slate-400 shrink-0">{row.label}:</span>
                            <input
                              type="text"
                              readOnly
                              value={row.val}
                              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-emerald-300 font-mono-tabular"
                            />
                            <button
                              type="button"
                              onClick={() => copyTvValue(row.id, row.val)}
                              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedTvKey === row.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                              Copiar
                            </button>
                            {row.id !== 'xmltv' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDownloadPlaylist(
                                    row.val,
                                    `globalvision_${selectedTargetAccount.iptvCode || 'lista'}.${row.id.replace('lista_', '')}`
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                .{row.id.replace('lista_', '')}
                              </button>
                            )}
                          </div>
                        ))}

                        <PackageUrlsMatrix
                          serverUrl={origin}
                          usuario={targetUsuario || 'cliente'}
                          token={targetToken}
                          highlightPaquete={targetPkg}
                          adultEnabled={Boolean(selectedTargetAccount.adultEnabled)}
                          expired={!isClientActive(selectedTargetAccount)}
                          onDownload={(u, f) => void handleDownloadPlaylist(u, f)}
                        />

                        <div className="flex flex-wrap items-center gap-2 pt-2">
                          <input
                            type="text"
                            value={urlToValidate || m3uUrl}
                            onChange={(e) => setUrlToValidate(e.target.value)}
                            placeholder="Pega URL M3U/M3U8 para probar"
                            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                          />
                          <button
                            type="button"
                            disabled={validatingUrl}
                            onClick={() => void handleValidateUrl(urlToValidate || m3uUrl)}
                            className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Activity className="w-3.5 h-3.5" />
                            {validatingUrl ? 'Probando...' : 'Verificar Señal M3U'}
                          </button>
                          <button
                            type="button"
                            disabled={verifyingPackages}
                            onClick={() =>
                              void handleVerifyResellerPackagesM3u({
                                userId: selectedTargetAccount.id,
                              })
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Server className="w-3.5 h-3.5" />
                            {verifyingPackages ? 'Verificando...' : 'Verificar M3U y OK Paquetes'}
                          </button>
                        </div>

                        {urlValidationResult && (
                          <div
                            className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                              urlValidationResult.ok
                                ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200'
                                : 'bg-rose-950/35 border-rose-500/35 text-rose-200'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                {urlValidationResult.ok
                                  ? `OK (${urlValidationResult.latencyMs}ms) · ${urlValidationResult.channelCount} canales detectados en lista.`
                                  : urlValidationResult.error || 'La URL no respondió con una lista válida.'}
                              </span>
                              {urlValidationResult.serverConnected && (
                                <span className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/35 text-[10px] font-semibold text-cyan-200">
                                  {urlValidationResult.packagesOk
                                    ? 'OK · Servidor Conectado'
                                    : 'Servidor Conectado'}
                                </span>
                              )}
                            </div>
                            {urlValidationResult.serverPackageSummary && (
                              <p className="text-[11px] text-cyan-200">
                                {urlValidationResult.serverPackageSummary}
                              </p>
                            )}
                            {urlValidationResult.detectedPackageNames &&
                              urlValidationResult.detectedPackageNames.length > 0 && (
                                <div className="flex flex-wrap gap-1">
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
                          </div>
                        )}

                        {pkgVerificationReport && (
                          <div className="p-3 rounded-lg bg-[#0A0D12] border border-cyan-500/30 space-y-2 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-300 font-semibold">
                              <span>
                                {pkgVerificationReport.serverName} ·{' '}
                                {pkgVerificationReport.okPackagesCount}/
                                {pkgVerificationReport.totalVerifiedPackages} paquetes M3U con OK (
                                {pkgVerificationReport.latencyMs} ms)
                              </span>
                              <span>
                                {pkgVerificationReport.serverConnected
                                  ? 'Servidor Conectado'
                                  : 'Sin conexión'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {pkgVerificationReport.packages.map((vp) => (
                                <span
                                  key={vp.packageId}
                                  className={`px-2 py-0.5 rounded border ${
                                    vp.ok
                                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                                      : 'bg-white/5 border-white/10 text-slate-400'
                                  }`}
                                >
                                  {vp.name}: {vp.ok ? `OK (${vp.channelCount})` : vp.statusLabel}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        <M3uVlcVideoTester
                          defaultUrl={urlToValidate || m3uUrl}
                          serverUrl={origin}
                          usuario={targetUsuario || 'cliente'}
                          password={targetToken}
                          onNotice={(msg) => setNotice(msg)}
                          onError={(msg) => setError(msg)}
                        />
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={(e) => void handleRegisterTvDevice(e)}
                className="lg:col-span-5 bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-white">Vincular Nueva App Smart TV / Celular / PC</h3>
                <input
                  type="text"
                  value={tvDevName}
                  onChange={(e) => setTvDevName(e.target.value)}
                  placeholder="Nombre del dispositivo (ej. TV Sala)"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                />
                <select
                  value={tvBrandId}
                  onChange={(e) => setTvBrandId(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  {IPTV_DEVICE_BRANDS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </select>
                <select
                  value={tvAppName}
                  onChange={(e) => setTvAppName(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  {IPTV_SUPPORTED_APPS.map((a) => (
                    <option key={a.id} value={a.name}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <select
                  value={tvDevPackageId}
                  onChange={(e) => setTvDevPackageId(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="">Mantener canales actuales</option>
                  {worldPackages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={tvDevCountry}
                    onChange={(e) => setTvDevCountry(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todos países</option>
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={tvDevGenre}
                    onChange={(e) => setTvDevGenre(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                  >
                    <option value="">Todos géneros</option>
                    {CHANNEL_GENRES.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={tvDevIdentifier}
                  onChange={(e) => setTvDevIdentifier(e.target.value)}
                  placeholder="MAC / PIN / ID (opcional)"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                />
                <button
                  type="submit"
                  disabled={registeringTvDevice || !selectedClientId}
                  className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                >
                  {registeringTvDevice ? 'Sincronizando...' : 'Registrar y Enviar Canales'}
                </button>
              </form>

              <div className="lg:col-span-7 bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">
                  Dispositivos del Cliente ({clientDevices.length})
                </h3>
                {clientDevices.length === 0 ? (
                  <p className="text-xs text-slate-400">Sin dispositivos registrados todavía.</p>
                ) : (
                  <div className="space-y-2">
                    {clientDevices.map((dev) => (
                      <div
                        key={dev.id}
                        className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.07] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">
                            {dev.deviceName} · <span className="text-emerald-300">{dev.appName}</span>
                          </p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {dev.brand} {dev.deviceIdentifier ? `· ${dev.deviceIdentifier}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={syncingDeviceId === dev.id}
                            onClick={() => void handleSyncDevice(dev.id)}
                            className="px-2.5 py-1 rounded bg-emerald-600/20 text-emerald-200 text-[11px] cursor-pointer"
                          >
                            Sync
                          </button>
                          <button
                            type="button"
                            disabled={deletingTvDeviceId === dev.id}
                            onClick={() => void handleDeleteTvDevice(dev.id)}
                            className="px-2.5 py-1 rounded bg-rose-600/20 text-rose-200 text-[11px] cursor-pointer"
                          >
                            Quitar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-3 border-t border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {IPTV_SUPPORTED_APPS.slice(0, 4).map((app) => (
                    <div key={app.id} className="p-2.5 rounded-lg bg-[#0A0D12] border border-white/[0.06] text-[11px]">
                      <p className="font-semibold text-white">{app.name} ({app.protocol})</p>
                      <p className="text-slate-400 mt-0.5">{app.steps[0]}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: COMPRAR CRÉDITOS & HISTORIAL */}
        {tab === 'credits' && (
          <div className="space-y-6">
            <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-500/35 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <p className="font-semibold text-amber-200">Sin Fecha de Vencimiento</p>
                <p className="text-slate-300 mt-0.5">
                  Todos los créditos que compres permanecen en tu saldo indefinidamente hasta que los uses.
                </p>
              </div>
              <div>
                <p className="font-semibold text-emerald-200">1 Crédito = 30 Días (TV o Celular/PC/Notebook)</p>
                <p className="text-slate-300 mt-0.5">
                  1 crédito activa una cuenta de Televisor Smart TV o una cuenta de Celular/PC/Notebook por 30 días. En el día 31 se bloquea automáticamente y requiere renovación.
                </p>
              </div>
              <div>
                <p className="font-semibold text-cyan-200">Demos Gratis Ilimitados (Máx. 24h)</p>
                <p className="text-slate-300 mt-0.5">
                  Crea pruebas ilimitadas de hasta 24 horas sin gastar tus créditos.
                </p>
              </div>
            </div>

            <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Coins className="w-4 h-4 text-amber-400" />
                  Packs de Créditos para Revendedor
                </h2>
                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="Comprobante / nota de pago opcional (ej. Transf. #4821)"
                  className="sm:w-80 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {RESELLER_CREDIT_PACKS.map((pack) => (
                  <div
                    key={pack.id}
                    className="p-5 rounded-xl bg-[#0A0D12] border border-amber-500/30 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[11px] font-semibold">
                          +{pack.bonusCredits} Créditos Extras Gratis
                        </span>
                        <span className="text-lg font-bold text-white font-mono-tabular">
                          {pack.priceLabel}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-white">
                        {pack.baseCredits} Créditos + {pack.bonusCredits} Extras
                      </h3>
                      <p className="text-2xl font-bold text-amber-300 font-mono-tabular">
                        = {pack.totalCredits} Créditos Totales
                      </p>
                      <p className="text-xs text-slate-400 leading-relaxed">{pack.description}</p>
                    </div>
                    <button
                      type="button"
                      disabled={orderingPackId === pack.id}
                      onClick={() => void handleOrderCredits(pack.id)}
                      className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                    >
                      {orderingPackId === pack.id
                        ? 'Enviando Pedido...'
                        : `Comprar ${pack.baseCredits} + ${pack.bonusCredits} (${pack.priceLabel})`}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">Mis Pedidos de Créditos ({orders.length})</h3>
                {orders.length === 0 ? (
                  <p className="text-xs text-slate-400">No has enviado pedidos de compra aún.</p>
                ) : (
                  <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                    {orders.map((o) => (
                      <div
                        key={o.id}
                        className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.07] flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-white">
                            {o.baseCredits} + {o.bonusCredits} extras = {o.totalCredits} créditos (${o.priceAmount.toLocaleString('es-CL')})
                          </p>
                          <p className="text-[11px] text-slate-400 font-mono-tabular">
                            {new Date(o.createdAt).toLocaleString('es-PE')}
                            {o.paymentNote ? ` · ${o.paymentNote}` : ''}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded text-[11px] font-medium shrink-0 ${
                            o.status === 'approved'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : o.status === 'rejected'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {o.status === 'approved'
                            ? 'Acreditado'
                            : o.status === 'rejected'
                              ? 'Rechazado'
                              : 'Pendiente'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">Historial de Movimientos de Créditos</h3>
                {ledger.length === 0 ? (
                  <p className="text-xs text-slate-400">Sin movimientos registrados todavía.</p>
                ) : (
                  <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                    {ledger.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-lg bg-[#0A0D12] border border-white/[0.07] flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="text-white truncate">{item.description}</p>
                          <p className="text-[11px] text-slate-400 font-mono-tabular">
                            {new Date(item.createdAt).toLocaleString('es-PE')} · Saldo: {item.balanceAfter}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-mono-tabular font-semibold shrink-0 ${
                            item.delta > 0
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {item.delta > 0 ? `+${item.delta}` : item.delta}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB DEDICADA: MIS PAQUETES MANUALES (CARGA MANUAL REVENDEDOR) */}
        {tab === 'packages' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={(e) => void handleSaveCustomPackage(e)}
              className="lg:col-span-5 bg-[#121721] border border-violet-500/30 rounded-xl p-5 space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Package className="w-4 h-4 text-violet-400" />
                  {pkgEditId ? 'Editar Paquete Manual' : 'Cargar Nuevo Paquete Manual'}
                </h2>
                <p className="text-xs text-slate-400">
                  Los paquetes activos aparecen automáticamente en tu App Pública para clientes que ingresen con correo, mostrando su precio y días.
                </p>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Nombre del Paquete</label>
                <input
                  type="text"
                  required
                  value={pkgNombre}
                  onChange={(e) => setPkgNombre(e.target.value)}
                  placeholder="Ej. Plan Oro 3 Meses · Todo Incluido"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Precio ($)</label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    required
                    value={pkgPrecio}
                    onChange={(e) => setPkgPrecio(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Duración (Días)</label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    required
                    value={pkgDias}
                    onChange={(e) => setPkgDias(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white font-mono-tabular"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {RESELLER_DURATION_OPTIONS.map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    onClick={() => setPkgDias(String(opt.days))}
                    className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                      Number(pkgDias) === opt.days
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-[#0A0D12] border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Catálogo Base de Canales</label>
                <select
                  value={pkgBase}
                  onChange={(e) => setPkgBase(e.target.value as ClientePaquete)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                >
                  <option value="Standar">
                    Standar ({catalogSummary.estLive} TV por País + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                  </option>
                  <option value="Clasico">
                    Clásico ({catalogSummary.clsLive} TV Privada/Abierta + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                  </option>
                  <option value="Premium">
                    Premium ({catalogSummary.prmLive} TV + Fútbol + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Descripción para el cliente</label>
                <textarea
                  rows={3}
                  value={pkgDesc}
                  onChange={(e) => setPkgDesc(e.target.value)}
                  placeholder={`Incluye hasta ${catalogSummary.prmLive} canales organizados por país, ${catalogSummary.moviesCount} películas y ${catalogSummary.seriesCount} series completas por género en M3U/M8U...`}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0D12] border border-white/10 text-xs text-white"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pkgActivo}
                  onChange={(e) => setPkgActivo(e.target.checked)}
                  className="accent-violet-500"
                />
                Visible y activo en la App Pública con correo
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={savingPkg}
                  className="flex-1 min-h-[42px] px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {savingPkg ? 'Guardando...' : pkgEditId ? 'Actualizar Paquete' : 'Guardar Paquete Manual'}
                </button>
                {pkgEditId && (
                  <button
                    type="button"
                    onClick={() => {
                      setPkgEditId(null);
                      setPkgNombre('');
                      setPkgDesc('');
                    }}
                    className="min-h-[42px] px-3 py-2 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>

            <div className="lg:col-span-7 bg-[#121721] border border-white/[0.08] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Mis Paquetes Cargados ({customPackages.length})
                </h3>
                <span className="text-[11px] text-slate-400">Guardados en Firestore</span>
              </div>

              {customPackages.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Aún no has cargado paquetes manuales. Crea uno en el formulario para que aparezca con precio y días en tu App Pública.
                </p>
              ) : (
                <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                  {customPackages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className="p-4 rounded-xl bg-[#0A0D12] border border-white/[0.08] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-white">{pkg.nombre}</h4>
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-bold font-mono-tabular text-emerald-300">
                              ${pkg.precio.toLocaleString('es-CL')}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[11px] font-medium text-violet-200">
                              {pkg.dias} días · {pkg.paqueteBase}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                                pkg.activo
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-slate-700/50 text-slate-300'
                              }`}
                            >
                              {pkg.activo ? 'Activo' : 'Oculto'}
                            </span>
                          </div>
                          {pkg.descripcion && (
                            <p className="text-xs text-slate-300">{pkg.descripcion}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setPkgEditId(pkg.id);
                              setPkgNombre(pkg.nombre);
                              setPkgPrecio(String(pkg.precio));
                              setPkgDias(String(pkg.dias));
                              setPkgBase(
                                pkg.paqueteBase === 'Basico'
                                  ? 'Standar'
                                  : pkg.paqueteBase === 'Full'
                                    ? 'Clasico'
                                    : pkg.paqueteBase === 'Deportes'
                                      ? 'Premium'
                                      : pkg.paqueteBase
                              );
                              setPkgDesc(pkg.descripcion || '');
                              setPkgActivo(pkg.activo);
                            }}
                            className="px-2.5 py-1 rounded bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/35 text-[11px] text-sky-200 cursor-pointer"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            disabled={pkgBusyId === pkg.id}
                            onClick={() => void handleToggleCustomPackage(pkg)}
                            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] text-white cursor-pointer"
                          >
                            {pkg.activo ? 'Ocultar' : 'Activar'}
                          </button>
                          <button
                            type="button"
                            disabled={pkgBusyId === pkg.id}
                            onClick={() => void handleDeleteCustomPackage(pkg)}
                            className="p-1.5 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-200 cursor-pointer"
                            aria-label="Eliminar paquete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB DEDICADA: CLIENTES IPTV · 1 CRÉDITO = 1 LINK UNIVERSAL */}
        {tab === 'iptv_lista' && (
          <div className="bg-[#121721] border border-cyan-500/30 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Tv className="w-4 h-4 text-cyan-400" />
                  Crear Links Universales (1 Crédito = 1 Link) · {iptvClients.length} creados · {reseller.resellerCredits ?? 0} créditos disponibles
                </h2>
                <p className="text-xs text-slate-400">
                  Cada link nuevo descuenta automáticamente <strong>1 crédito</strong> y funciona de forma universal en <strong>Smart TV (Samsung/LG/Roku), Android TV/Box, Google Play Store, iPhone App Store</strong> y cualquier app IPTV (<span className="font-mono-tabular text-emerald-300">/lista.m3u · /get.php · Xtream player_api.php · XMLTV</span>).
                </p>
              </div>
              <button
                type="button"
                disabled={verifyingPackages}
                onClick={() => void handleVerifyResellerPackagesM3u()}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Server className={`w-3.5 h-3.5 ${verifyingPackages ? 'animate-pulse' : ''}`} />
                {verifyingPackages ? 'Verificando...' : 'Verificar M3U y OK Paquetes'}
              </button>
            </div>
            {pkgVerificationReport && (
              <div className="p-3 rounded-lg bg-emerald-950/35 border border-emerald-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-200">
                <span className="font-semibold">
                  {pkgVerificationReport.serverName}: {pkgVerificationReport.okPackagesCount}/
                  {pkgVerificationReport.totalVerifiedPackages} paquetes OK ({pkgVerificationReport.latencyMs} ms)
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
                <strong>SS IPTV, Smart IPTV y OTTPlayer NO piden usuario ni contraseña:</strong> el acceso del cliente va incluido en su URL <strong>.M3U / .M8U</strong> del servidor (también puedes usar <strong>&quot;Descargar .M3U&quot;</strong> en <span className="underline">ss-iptv.com/users/playlist</span>).
              </p>
              {isPreviewHost() && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-slate-300">Dominio público del servidor para enlaces:</span>
                  <input
                    type="url"
                    value={serverOriginDraft}
                    onChange={(e) => setServerOriginDraft(e.target.value)}
                    placeholder="http://ais-pre-...run.app o http://tv.tu-dominio.com"
                    className="flex-1 min-w-[200px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/15 text-[11px] text-white font-mono-tabular"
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
                    className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-[11px] font-semibold text-white cursor-pointer"
                  >
                    Guardar Dominio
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
                    Cliente Mensual (1 Crédito)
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
                    Modo Demo Gratis (Horas)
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
                          className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                            iptvClientDurationUnit === unit && iptvClientDias === val
                              ? 'bg-amber-600 border-amber-500 text-white'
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
                          className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                            iptvClientDurationUnit === unit && iptvClientDias === val
                              ? 'bg-cyan-600 border-cyan-500 text-white'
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
                  <label className="block text-xs text-slate-300 mb-1">Usuario / Nombre</label>
                  <input
                    type="text"
                    required
                    value={iptvClientUsuario}
                    onChange={(e) => setIptvClientUsuario(e.target.value)}
                    placeholder={iptvClientMode === 'demo' ? 'Ej. demo24h_luis' : 'Ej. juan'}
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
                      Premium ({catalogSummary.prmLive} TV + Fútbol + {catalogSummary.moviesCount} Películas + {catalogSummary.seriesCount} Series)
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
                  disabled={
                    creatingIptvClient ||
                    (iptvClientMode !== 'demo' &&
                      iptvClientDurationUnit !== 'hours' &&
                      iptvClientDurationUnit !== 'minutes' &&
                      (reseller.resellerCredits ?? 0) < 1)
                  }
                  className={`min-h-[40px] px-4 py-2 rounded-lg disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    iptvClientMode === 'demo'
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-cyan-600 hover:bg-cyan-500'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  {creatingIptvClient
                    ? 'Creando Link...'
                    : iptvClientMode === 'demo'
                      ? `Crear Demo (${iptvClientDias}${iptvClientDurationUnit === 'minutes' ? 'm' : 'h'} · Gratis)`
                      : (reseller.resellerCredits ?? 0) < 1
                        ? 'Sin Créditos'
                        : `Crear Link (${iptvClientDias}${iptvClientDurationUnit === 'months' ? 'm' : iptvClientDurationUnit === 'years' ? 'a' : 'd'} · 1 Crédito)`}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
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
                  Corte automático:{' '}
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
                Aún no tienes links creados en /lista. Crea uno arriba (1 crédito = 1 link mensual, o Modo Demo por horas gratis).
              </p>
            ) : (
              <div className="space-y-3">
                {iptvClients.map((c) => {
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
                  const listaM3uUrl = `${origin}/${pkgSlug}.m3u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                  const listaM8uUrl = `${origin}/${pkgSlug}.m8u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                  const xtreamGetUrl = `${origin}/get.php?username=${encodeURIComponent(c.usuario)}&password=${encodeURIComponent(c.token)}&type=m3u_plus&output=hls`;
                  const xmltvUrl = `${origin}/xmltv.php?username=${encodeURIComponent(c.usuario)}&password=${encodeURIComponent(c.token)}`;
                  const localM3uUrl = `${localOrigin}/${pkgSlug}.m3u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
                  const localM8uUrl = `${localOrigin}/${pkgSlug}.m8u?usuario=${encodeURIComponent(c.usuario)}&token=${encodeURIComponent(c.token)}`;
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
                            {formatDemoRemaining(c.venceEn, c.activo)}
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
                            onClick={() => void handleVerifyResellerPackagesM3u({ clientId: c.id })}
                            className="px-2.5 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/35 text-[11px] text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Server className="w-3 h-3" />
                            {verifyInfo?.checking ? 'Verificando...' : 'Verificar M3U (OK)'}
                          </button>
                          <button
                            type="button"
                            disabled={iptvClientBusyId === c.id}
                            onClick={() => {
                              if (isEditing) {
                                setEditingIptvClientId(null);
                              } else {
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
                              }
                            }}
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
                              <label className="block text-[11px] text-slate-400 mb-1">Usuario</label>
                              <input
                                type="text"
                                value={editIptvUsuario}
                                onChange={(e) => setEditIptvUsuario(e.target.value)}
                                className="w-full min-h-[36px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/10 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">Paquete</label>
                              <select
                                value={editIptvPaquete}
                                onChange={(e) => setEditIptvPaquete(e.target.value as ClientePaquete)}
                                className="w-full min-h-[36px] px-2.5 py-1 rounded bg-[#0A0D12] border border-white/10 text-xs text-white"
                              >
                                <option value="Standar">Standar ({catalogSummary.estLive} TV por País + Películas + Series)</option>
                                <option value="Clasico">Clásico ({catalogSummary.clsLive} TV Privada/Abierta + Películas + Series)</option>
                                <option value="Premium">Premium ({catalogSummary.prmLive} TV Total + Fútbol + Películas + Series)</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">Corte exacto (fecha y hora)</label>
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
                              <span>Suscripción Extra Adultos +18 (Pago Aparte · señales +18 y películas adultas)</span>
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
                            onClick={() => copyTvValue(`listam3u-${c.id}`, listaM3uUrl)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedTvKey === `listam3u-${c.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedTvKey === `listam3u-${c.id}` ? 'Copiado' : 'Copiar .M3U'}
                          </button>
                          <button
                            type="button"
                            disabled={!c.activo || expired}
                            onClick={() =>
                              void handleDownloadPlaylist(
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
                            onClick={() => copyTvValue(`listam8u-${c.id}`, listaM8uUrl)}
                            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedTvKey === `listam8u-${c.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedTvKey === `listam8u-${c.id}` ? 'Copiado' : 'Copiar .M8U'}
                          </button>
                          <button
                            type="button"
                            disabled={!c.activo || expired}
                            onClick={() =>
                              void handleDownloadPlaylist(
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
                        </div>
                        {appRequiresSeparateCredentials(listaAppName) ? (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                            <div className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] text-slate-400 block">URL del Servidor HTTP ({listaAppName})</span>
                                <code className="text-cyan-300 font-mono-tabular break-all">{origin}</code>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyTvValue(`srv-${c.id}`, origin)}
                                className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
                              >
                                {copiedTvKey === `srv-${c.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                            <div className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] text-slate-400 block">Usuario</span>
                                <code className="text-emerald-300 font-mono-tabular">{c.usuario}</code>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyTvValue(`usr-${c.id}`, c.usuario)}
                                className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
                              >
                                {copiedTvKey === `usr-${c.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                            <div className="px-2.5 py-1.5 rounded-lg bg-[#121721] border border-white/10 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] text-slate-400 block">Contraseña / Clave</span>
                                <code className="text-amber-300 font-mono-tabular">{c.token}</code>
                              </div>
                              <button
                                type="button"
                                onClick={() => copyTvValue(`key-${c.id}`, c.token)}
                                className="p-1 text-slate-300 hover:text-white cursor-pointer shrink-0"
                              >
                                {copiedTvKey === `key-${c.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="px-3 py-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-200">
                            <strong>{listaAppName}:</strong> NO pide usuario ni contraseña. Entrega únicamente la URL <strong>http://...</strong> (<strong>.M3U / .M8U</strong>) o el archivo descargado.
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
                          <input
                            type="text"
                            readOnly
                            value={!c.activo || expired ? 'CUENTA VENCIDA — LINK INVALIDADO' : appRequiresSeparateCredentials(listaAppName) ? xtreamGetUrl : listaM3uUrl}
                            className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-[#121721] border border-white/10 text-[11px] text-violet-300 font-mono-tabular"
                          />
                          <button
                            type="button"
                            disabled={!c.activo || expired}
                            onClick={() =>
                              copyTvValue(
                                `xtream-${c.id}`,
                                appRequiresSeparateCredentials(listaAppName)
                                  ? `📺 GlobalVision TV (${listaAppName})\nServidor HTTP: ${origin}\nUsuario: ${c.usuario}\nClave: ${c.token}\nM3U Universal: ${listaM3uUrl}\nEPG XMLTV: ${xmltvUrl}`
                                  : `📺 GlobalVision TV (${listaAppName} — Sin usuario ni contraseña)\nPega directamente esta URL .M3U:\n${listaM3uUrl}\n\nURL .M8U alternativa:\n${listaM8uUrl}\n\nEPG XMLTV:\n${xmltvUrl}`
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedTvKey === `xtream-${c.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedTvKey === `xtream-${c.id}` ? 'Copiado' : `Copiar Datos (${listaAppName})`}
                          </button>
                        </div>

                        <PackageUrlsMatrix
                          serverUrl={origin}
                          usuario={c.usuario}
                          token={c.token}
                          highlightPaquete={c.paquete}
                          adultEnabled={Boolean(c.adultEnabled)}
                          expired={!c.activo || expired}
                          onDownload={(u, f) => void handleDownloadPlaylist(u, f)}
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
                            {previewIptvM3u.text.split('\n').length > 40 ? '\n... (lista completa activa)' : ''}
                          </pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

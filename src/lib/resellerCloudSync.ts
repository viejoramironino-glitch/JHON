import { createUserWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  getResellerCreatorAuth,
  handleFirestoreError,
  isFirestoreQuotaError,
  markFirestoreQuotaExceeded,
  OperationType,
} from './firebase.ts';

export interface ResellerCloudSyncRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  resellerSlug: string;
  resellerCredits: number;
  serviceEnabled: boolean;
  iptvCode: string;
  iptvKey: string;
  createdAt?: string;
}

export interface RevendedorFirestoreDoc {
  uid: string;
  adminUid: string;
  nombre: string;
  correo: string;
  creditos: number;
  demosHoy: number;
  activo: boolean;
  esAdmin: boolean;
  resellerSlug: string;
  createdAt?: string;
  updatedAt?: string;
}

export type ClientePaquete = 'Standar' | 'Clasico' | 'Premium' | 'Basico' | 'Full' | 'Deportes';

export function normalizeClientePaqueteValue(raw: unknown): ClientePaquete {
  const val = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    val === 'premium' ||
    val === 'premiun' ||
    val === 'deportes' ||
    val === 'full_futbol' ||
    val === 'pkg-premium' ||
    val === 'vip_total'
  ) {
    return 'Premium';
  }
  if (
    val === 'clasico' ||
    val === 'pkg-clasico' ||
    val === 'full' ||
    val === 'intermedio' ||
    val === 'estandar' ||
    val === 'pkg-intermedio'
  ) {
    return 'Clasico';
  }
  if (val === 'standar' || val === 'pkg-standar' || val === 'basico' || val === 'pkg-estandar') {
    return 'Standar';
  }
  return 'Standar';
}

export interface ClienteIptvRecord {
  id: string;
  ownerUid: string;
  usuario: string;
  aliasUsuarios?: string[];
  token: string;
  paquete: ClientePaquete;
  adultEnabled?: boolean;
  activo: boolean;
  venceEn: string;
  createdAt?: string;
  updatedAt?: string;
}

export function generateCryptoCode(prefix: string, length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return `${prefix}${out}`;
}

export function resolveUniqueUsuarioAndToken(params: {
  desiredUsuario: string;
  desiredToken?: string;
  excludeClientId?: string;
  existingClients: Array<{ id: string; usuario: string; token: string }>;
}): { usuario: string; token: string } {
  const baseUser =
    params.desiredUsuario
      .trim()
      .replace(/\s+/g, '-')
      .replace(/[^a-zA-Z0-9._-]/g, '')
      .slice(0, 64) || generateCryptoCode('CLI', 6);

  const otherClients = params.existingClients.filter((c) => c.id !== params.excludeClientId);
  const existingUsersLower = new Set(otherClients.map((c) => c.usuario.trim().toLowerCase()));
  const existingTokens = new Set(otherClients.map((c) => c.token.trim()));

  let uniqueUsuario = baseUser;
  let attempts = 0;
  while (existingUsersLower.has(uniqueUsuario.toLowerCase()) && attempts < 10) {
    const suffix = generateCryptoCode('', 4);
    uniqueUsuario = `${baseUser.slice(0, 58)}-${suffix}`;
    attempts += 1;
  }
  if (existingUsersLower.has(uniqueUsuario.toLowerCase())) {
    uniqueUsuario = `${baseUser.slice(0, 50)}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  }

  let candidateToken = (params.desiredToken || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (candidateToken.length < 8 || existingTokens.has(candidateToken)) {
    candidateToken = generateCryptoCode('TK', 12);
    while (existingTokens.has(candidateToken)) {
      candidateToken = generateCryptoCode('TK', 12);
    }
  }

  return {
    usuario: uniqueUsuario,
    token: candidateToken,
  };
}

const ADMIN_ALLOWED_EMAILS = new Set([
  'viejoramironino@gmail.com',
]);

export function isFirebaseAdminSignedIn(): boolean {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) return false;
  return ADMIN_ALLOWED_EMAILS.has(user.email.trim().toLowerCase());
}

export function generateResellerCorreo(nombre: string, suffix = ''): string {
  const base = nombre
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]/g, '');
  const cleanBase = (base || 'revendedor').slice(0, 48);
  return `${cleanBase}${suffix}@miapp.com`;
}

export function generateRandomPassword8(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let pwd = '';
  const bytes = new Uint32Array(8);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 8; i++) {
    pwd += chars.charAt(bytes[i] % chars.length);
  }
  return pwd;
}

export function buildResellerSlugClient(nombre: string): string {
  const base = nombre
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${base || 'revendedor'}-${rand}`.slice(0, 80);
}

export async function createFirebaseResellerAccount(params: {
  nombre: string;
  creditos?: number;
  resellerSlug?: string;
}): Promise<{ doc: RevendedorFirestoreDoc; clave: string }> {
  const adminUser = auth.currentUser;
  if (!adminUser || !isFirebaseAdminSignedIn()) {
    throw new Error(
      'Conecta tu cuenta Google Administrador (viejoramironino@gmail.com) en Firebase antes de crear revendedores.'
    );
  }

  const cleanNombre = params.nombre.trim().slice(0, 120) || 'Revendedor';
  const cleanCreditos = Math.max(
    0,
    Math.min(Math.trunc(Number(params.creditos) || 0), 1000000)
  );
  const clave = generateRandomPassword8();
  const secondaryAuth = getResellerCreatorAuth();

  let correo = generateResellerCorreo(cleanNombre);
  let newUid = '';

  for (let attempt = 0; attempt < 3; attempt++) {
    const candidateCorreo =
      attempt === 0
        ? correo
        : generateResellerCorreo(cleanNombre, String(Math.floor(10 + Math.random() * 89)));
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, candidateCorreo, clave);
      newUid = cred.user.uid;
      correo = candidateCorreo;
      break;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/email-already-in-use' && attempt < 2) {
        continue;
      }
      if (code === 'auth/operation-not-allowed') {
        throw new Error(
          'Habilita el método de acceso "Correo electrónico/Contraseña" en Firebase Console → Authentication → Sign-in method.'
        );
      }
      throw err instanceof Error
        ? err
        : new Error('No se pudo registrar el revendedor en Firebase Authentication.');
    } finally {
      await signOut(secondaryAuth).catch(() => {});
    }
  }

  if (!newUid) {
    throw new Error('No se pudo obtener el UID del nuevo revendedor.');
  }

  const resellerSlug = (params.resellerSlug || buildResellerSlugClient(cleanNombre))
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 80);

  const docPath = `revendedores/${newUid}`;
  const payload = {
    uid: newUid,
    adminUid: adminUser.uid,
    nombre: cleanNombre,
    correo,
    creditos: cleanCreditos,
    demosHoy: 0,
    activo: true,
    esAdmin: false,
    resellerSlug: resellerSlug.length >= 3 ? resellerSlug : `rev-${newUid.slice(0, 8).toLowerCase()}`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'revendedores', newUid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, docPath);
  }

  return {
    doc: {
      uid: newUid,
      adminUid: adminUser.uid,
      nombre: cleanNombre,
      correo,
      creditos: cleanCreditos,
      demosHoy: 0,
      activo: true,
      esAdmin: false,
      resellerSlug: payload.resellerSlug,
    },
    clave,
  };
}

export async function getRevendedorDoc(uid: string): Promise<RevendedorFirestoreDoc | null> {
  const cleanUid = uid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) return null;
  const docPath = `revendedores/${cleanUid}`;
  try {
    const snap = await getDoc(doc(db, 'revendedores', cleanUid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || cleanUid),
      adminUid: String(data.adminUid || ''),
      nombre: String(data.nombre || 'Revendedor'),
      correo: String(data.correo || ''),
      creditos: Math.max(0, Math.trunc(Number(data.creditos) || 0)),
      demosHoy: Math.max(0, Math.trunc(Number(data.demosHoy) || 0)),
      activo: data.activo !== false,
      esAdmin: Boolean(data.esAdmin),
      resellerSlug: String(data.resellerSlug || ''),
      createdAt:
        data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : undefined,
      updatedAt:
        data.updatedAt instanceof Timestamp ? data.updatedAt.toDate().toISOString() : undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

let cachedRevendedores: { uid: string; items: RevendedorFirestoreDoc[]; expiresAt: number } | null = null;
export function invalidateRevendedoresCache(): void {
  cachedRevendedores = null;
}

export async function pullRevendedoresFromFirestore(forceRefresh = false): Promise<RevendedorFirestoreDoc[]> {
  if (!isFirebaseAdminSignedIn() || !auth.currentUser) return [];
  const uid = auth.currentUser.uid;
  if (!forceRefresh && cachedRevendedores && cachedRevendedores.uid === uid && Date.now() < cachedRevendedores.expiresAt) {
    return cachedRevendedores.items;
  }
  const path = 'revendedores';
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    const list: RevendedorFirestoreDoc[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      list.push({
        uid: String(data.uid || docSnap.id),
        adminUid: String(data.adminUid || ''),
        nombre: String(data.nombre || 'Revendedor'),
        correo: String(data.correo || ''),
        creditos: Math.max(0, Math.trunc(Number(data.creditos) || 0)),
        demosHoy: Math.max(0, Math.trunc(Number(data.demosHoy) || 0)),
        activo: data.activo !== false,
        esAdmin: Boolean(data.esAdmin),
        resellerSlug: String(data.resellerSlug || ''),
        createdAt:
          data.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : undefined,
        updatedAt:
          data.updatedAt instanceof Timestamp ? data.updatedAt.toDate().toISOString() : undefined,
      });
    });
    cachedRevendedores = { uid, items: list, expiresAt: Date.now() + 45_000 };
    return list;
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaExceeded();
      return cachedRevendedores?.items || [];
    }
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateRevendedorInFirestore(
  uid: string,
  patch: Partial<Pick<RevendedorFirestoreDoc, 'nombre' | 'correo' | 'creditos' | 'demosHoy' | 'activo' | 'resellerSlug'>>
): Promise<void> {
  if (!isFirebaseAdminSignedIn()) return;
  const cleanUid = uid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) return;
  const docPath = `revendedores/${cleanUid}`;
  try {
    const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.nombre !== undefined) cleanPatch.nombre = patch.nombre.trim().slice(0, 120) || 'Revendedor';
    if (patch.correo !== undefined) cleanPatch.correo = patch.correo.trim().toLowerCase().slice(0, 254);
    if (patch.creditos !== undefined) {
      cleanPatch.creditos = Math.max(0, Math.min(Math.trunc(Number(patch.creditos) || 0), 1000000));
    }
    if (patch.demosHoy !== undefined) {
      cleanPatch.demosHoy = Math.max(0, Math.min(Math.trunc(Number(patch.demosHoy) || 0), 10000));
    }
    if (patch.activo !== undefined) cleanPatch.activo = Boolean(patch.activo);
    if (patch.resellerSlug !== undefined) {
      cleanPatch.resellerSlug = patch.resellerSlug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .slice(0, 80);
    }
    await updateDoc(doc(db, 'revendedores', cleanUid), cleanPatch);
    invalidateRevendedoresCache();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteRevendedorInFirestore(uid: string): Promise<void> {
  if (!isFirebaseAdminSignedIn()) return;
  const cleanUid = uid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) return;
  const docPath = `revendedores/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'revendedores', cleanUid));
    invalidateRevendedoresCache();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

function cleanAliasList(aliases?: string[]): string[] {
  if (!Array.isArray(aliases)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of aliases) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 80);
    if (!trimmed) continue;
    const low = trimmed.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(trimmed);
    if (out.length >= 10) break;
  }
  return out;
}

let cachedClientes: { uid: string; items: ClienteIptvRecord[]; expiresAt: number } | null = null;
let inflightClientesPromise: Promise<ClienteIptvRecord[]> | null = null;

export function invalidateClientesCache(): void {
  cachedClientes = null;
}

const ensuredM3uTokensThisSession = new Set<string>();

export async function syncM3uTokenDoc(params: {
  token: string;
  usuario: string;
  aliasUsuarios?: string[];
  paquete: ClientePaquete;
  adultEnabled?: boolean;
  activo: boolean;
  venceEn: string | Date;
  ownerUid: string;
  clienteId?: string;
  skipLookup?: boolean;
  assignedChannelIds?: string[];
  assignedCountryCodes?: string[];
  assignedGenres?: string[];
  allCatalogAssigned?: boolean;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const cleanToken = params.token.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const cleanUsuario = params.usuario.trim().slice(0, 80) || 'cliente';
  if (cleanToken.length < 4) return;
  const cleanAliases = cleanAliasList(params.aliasUsuarios);

  const venceDate =
    params.venceEn instanceof Date
      ? params.venceEn
      : Number.isFinite(Date.parse(params.venceEn))
        ? new Date(Date.parse(params.venceEn))
        : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const tokenRef = doc(db, 'm3u_tokens', cleanToken);
  // On create, firestore.rules strictly requires ownerUid == request.auth.uid; on update, keep existing ownerUid and aliases.
  let resolvedOwnerUid = currentUser.uid;
  let effectiveAliases = cleanAliases;
  if (!params.skipLookup || cleanAliases.length === 0) {
    const existing = await getDoc(tokenRef).catch(() => null);
    if (existing?.exists()) {
      const exData = existing.data();
      if (typeof exData?.ownerUid === 'string' && exData.ownerUid) {
        resolvedOwnerUid = String(exData.ownerUid);
      }
      if (effectiveAliases.length === 0) {
        effectiveAliases = cleanAliasList(exData?.aliasUsuarios);
      }
    }
  }

  const cleanAssignedIds = Array.isArray(params.assignedChannelIds)
    ? Array.from(new Set(params.assignedChannelIds.map((v) => String(v).trim()).filter(Boolean))).slice(0, 500)
    : [];
  const cleanCountries = Array.isArray(params.assignedCountryCodes)
    ? Array.from(new Set(params.assignedCountryCodes.map((v) => String(v).trim().toUpperCase()).filter(Boolean))).slice(0, 60)
    : [];
  const cleanGenres = Array.isArray(params.assignedGenres)
    ? Array.from(new Set(params.assignedGenres.map((v) => String(v).trim()).filter(Boolean))).slice(0, 40)
    : [];

  const payload: Record<string, unknown> = {
    token: cleanToken,
    ownerUid: resolvedOwnerUid,
    usuario: cleanUsuario,
    ...(effectiveAliases.length > 0 ? { aliasUsuarios: effectiveAliases } : {}),
    paquete: params.paquete,
    adultEnabled: Boolean(params.adultEnabled),
    activo: Boolean(params.activo),
    venceEn: Timestamp.fromDate(venceDate),
    ...(cleanAssignedIds.length > 0 ? { assignedChannelIds: cleanAssignedIds } : {}),
    ...(cleanCountries.length > 0 ? { assignedCountryCodes: cleanCountries } : {}),
    ...(cleanGenres.length > 0 ? { assignedGenres: cleanGenres } : {}),
    ...(typeof params.allCatalogAssigned === 'boolean' ? { allCatalogAssigned: params.allCatalogAssigned } : {}),
    updatedAt: serverTimestamp(),
  };
  if (params.clienteId) {
    payload.clienteId = params.clienteId.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  }

  await setDoc(tokenRef, payload).catch((err) => {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaExceeded();
    }
    console.warn('[CloudSync] Error syncing m3u_tokens:', err);
  });
  ensuredM3uTokensThisSession.add(cleanToken);
}

export async function ensureClientM3uTokenDoc(client: ClienteIptvRecord): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const cleanToken = String(client.token || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (cleanToken.length < 4 || ensuredM3uTokensThisSession.has(cleanToken)) return;
  ensuredM3uTokensThisSession.add(cleanToken);
  try {
    const snap = await getDoc(doc(db, 'm3u_tokens', cleanToken));
    if (snap.exists()) return;
    await syncM3uTokenDoc({
      token: cleanToken,
      usuario: client.usuario,
      aliasUsuarios: client.aliasUsuarios,
      paquete: client.paquete,
      adultEnabled: Boolean(client.adultEnabled),
      activo: client.activo,
      venceEn: client.venceEn,
      ownerUid: currentUser.uid,
      clienteId: client.id,
      skipLookup: true,
    });
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaExceeded();
    }
  }
}

export async function upsertClienteInFirestore(record: {
  id: string;
  usuario: string;
  aliasUsuarios?: string[];
  token: string;
  paquete: ClientePaquete;
  adultEnabled?: boolean;
  activo: boolean;
  venceEn: string;
  ownerUid?: string;
  skipTokenSync?: boolean;
}): Promise<ClienteIptvRecord | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;

  const cleanId = record.id.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const cleanUsuario = record.usuario.trim().slice(0, 80) || 'cliente';
  const cleanToken = record.token.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!cleanId || cleanToken.length < 4) return null;
  const cleanAliases = cleanAliasList(record.aliasUsuarios);
  const adultEnabled = Boolean(record.adultEnabled);

  const parsedVence = Date.parse(record.venceEn);
  const venceDate = Number.isFinite(parsedVence)
    ? new Date(parsedVence)
    : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const docPath = `clientes/${cleanId}`;

  try {
    const ref = doc(db, 'clientes', cleanId);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      const prevToken = String(existingData.token || '').trim();
      const ownerUid = String(existingData.ownerUid || currentUser.uid);
      const mergedAliases =
        cleanAliases.length > 0 ? cleanAliases : cleanAliasList(existingData.aliasUsuarios);
      await updateDoc(ref, {
        usuario: cleanUsuario,
        ...(mergedAliases.length > 0 ? { aliasUsuarios: mergedAliases } : {}),
        token: cleanToken,
        paquete: record.paquete,
        adultEnabled,
        activo: Boolean(record.activo),
        venceEn: Timestamp.fromDate(venceDate),
        updatedAt: serverTimestamp(),
      });
      if (prevToken && prevToken !== cleanToken) {
        await deleteDoc(doc(db, 'm3u_tokens', prevToken)).catch(() => {});
      }
      if (!record.skipTokenSync) {
        await syncM3uTokenDoc({
          token: cleanToken,
          usuario: cleanUsuario,
          aliasUsuarios: mergedAliases,
          paquete: record.paquete,
          adultEnabled,
          activo: Boolean(record.activo),
          venceEn: venceDate,
          ownerUid,
          clienteId: cleanId,
          skipLookup: prevToken === cleanToken,
        });
      }
      invalidateClientesCache();
      return {
        id: cleanId,
        ownerUid,
        usuario: cleanUsuario,
        aliasUsuarios: mergedAliases.length > 0 ? mergedAliases : undefined,
        token: cleanToken,
        paquete: record.paquete,
        adultEnabled,
        activo: Boolean(record.activo),
        venceEn: venceDate.toISOString(),
      };
    } else {
      const ownerUid = record.ownerUid || currentUser.uid;
      await setDoc(ref, {
        id: cleanId,
        ownerUid,
        usuario: cleanUsuario,
        ...(cleanAliases.length > 0 ? { aliasUsuarios: cleanAliases } : {}),
        token: cleanToken,
        paquete: record.paquete,
        adultEnabled,
        activo: Boolean(record.activo),
        venceEn: Timestamp.fromDate(venceDate),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (!record.skipTokenSync) {
        await syncM3uTokenDoc({
          token: cleanToken,
          usuario: cleanUsuario,
          aliasUsuarios: cleanAliases,
          paquete: record.paquete,
          adultEnabled,
          activo: Boolean(record.activo),
          venceEn: venceDate,
          ownerUid,
          clienteId: cleanId,
          skipLookup: true,
        });
      }
      invalidateClientesCache();
      return {
        id: cleanId,
        ownerUid,
        usuario: cleanUsuario,
        aliasUsuarios: cleanAliases.length > 0 ? cleanAliases : undefined,
        token: cleanToken,
        paquete: record.paquete,
        adultEnabled,
        activo: Boolean(record.activo),
        venceEn: venceDate.toISOString(),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function pullClientesFromFirestore(forceRefresh = false): Promise<ClienteIptvRecord[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) return [];
  if (
    !forceRefresh &&
    cachedClientes &&
    cachedClientes.uid === currentUser.uid &&
    Date.now() < cachedClientes.expiresAt
  ) {
    return cachedClientes.items;
  }
  if (!forceRefresh && inflightClientesPromise) {
    return inflightClientesPromise;
  }
  const path = 'clientes';
  const task = (async (): Promise<ClienteIptvRecord[]> => {
    try {
      const q = isFirebaseAdminSignedIn()
        ? query(collection(db, path), limit(250))
        : query(collection(db, path), where('ownerUid', '==', currentUser.uid), limit(250));
      const snap = await getDocs(q);
      const results: ClienteIptvRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        const venceIso =
          d.venceEn instanceof Timestamp
            ? d.venceEn.toDate().toISOString()
            : typeof d.venceEn === 'string'
              ? d.venceEn
              : new Date().toISOString();
        const pkg: ClientePaquete = normalizeClientePaqueteValue(d.paquete);
        const aliases = Array.isArray(d.aliasUsuarios)
          ? cleanAliasList(d.aliasUsuarios as string[])
          : [];
        results.push({
          id: String(d.id || docSnap.id),
          ownerUid: String(d.ownerUid || currentUser.uid),
          usuario: String(d.usuario || ''),
          aliasUsuarios: aliases.length > 0 ? aliases : undefined,
          token: String(d.token || ''),
          paquete: pkg,
          adultEnabled: d.adultEnabled === true,
          activo: d.activo !== false,
          venceEn: venceIso,
          createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : undefined,
          updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined,
        });
      });
      cachedClientes = { uid: currentUser.uid, items: results, expiresAt: Date.now() + 60_000 };
      return results;
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        markFirestoreQuotaExceeded();
        return cachedClientes?.items || [];
      }
      handleFirestoreError(err, OperationType.LIST, path);
    } finally {
      inflightClientesPromise = null;
    }
  })();
  inflightClientesPromise = task;
  return task;
}

export async function deleteClienteFromFirestore(clienteId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const cleanId = clienteId.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
  const docPath = `clientes/${cleanId}`;
  try {
    const ref = doc(db, 'clientes', cleanId);
    const snap = await getDoc(ref).catch(() => null);
    const prevToken = snap?.exists() ? String(snap.data().token || '').trim() : '';
    await deleteDoc(ref);
    if (prevToken) {
      await deleteDoc(doc(db, 'm3u_tokens', prevToken)).catch(() => {});
    }
    invalidateClientesCache();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export async function blockAllClientesAndTokensInFirestore(): Promise<{
  blockedClientes: number;
  blockedTokens: number;
}> {
  if (!isFirebaseAdminSignedIn() || !auth.currentUser) {
    return { blockedClientes: 0, blockedTokens: 0 };
  }
  const [clientesSnap, tokensSnap] = await Promise.all([
    getDocs(query(collection(db, 'clientes'), limit(500))),
    getDocs(query(collection(db, 'm3u_tokens'), limit(500))),
  ]);

  let blockedClientes = 0;
  let blockedTokens = 0;
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  clientesSnap.forEach((docSnap) => {
    const data = docSnap.data();
    if (data.activo !== false) {
      ops.push((batch) => {
        batch.update(docSnap.ref, {
          activo: false,
          updatedAt: serverTimestamp(),
        });
      });
      blockedClientes += 1;
    }
  });

  tokensSnap.forEach((docSnap) => {
    const data = docSnap.data();
    if (data.activo !== false) {
      ops.push((batch) => {
        batch.update(docSnap.ref, {
          activo: false,
          updatedAt: serverTimestamp(),
        });
      });
      blockedTokens += 1;
    }
  });

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const apply of ops.slice(i, i + 400)) {
      apply(batch);
    }
    await batch.commit();
  }

  ensuredM3uTokensThisSession.clear();
  invalidateClientesCache();
  return { blockedClientes, blockedTokens };
}

export async function purgeAllClientesAndTokensInFirestore(options?: {
  onlyDemos?: boolean;
  protectedUserIds?: Set<string>;
  protectedTokens?: Set<string>;
}): Promise<{
  deletedClientes: number;
  deletedTokens: number;
}> {
  if (!isFirebaseAdminSignedIn() || !auth.currentUser) {
    return { deletedClientes: 0, deletedTokens: 0 };
  }
  const onlyDemos = Boolean(options?.onlyDemos);
  const protectedUserIds = options?.protectedUserIds;
  const protectedTokens = options?.protectedTokens;

  const isDemoDoc = (d: Record<string, unknown>, id: string): boolean => {
    const usuario = String(d.usuario || '').toLowerCase();
    const token = String(d.token || '').toLowerCase();
    const cliId = String(d.clienteId || id || '').toLowerCase();
    if (usuario.startsWith('dm') || usuario.includes('demo') || cliId.includes('demo')) {
      return true;
    }
    if (token && d.venceEn instanceof Timestamp) {
      const createdMs = d.createdAt instanceof Timestamp ? d.createdAt.toMillis() : Date.now();
      const diffHours = (d.venceEn.toMillis() - createdMs) / 3_600_000;
      if (diffHours > 0 && diffHours <= 48) return true;
    }
    return false;
  };

  const [clientesSnap, tokensSnap] = await Promise.all([
    getDocs(query(collection(db, 'clientes'), limit(500))),
    getDocs(query(collection(db, 'm3u_tokens'), limit(500))),
  ]);

  let deletedClientes = 0;
  let deletedTokens = 0;
  const deleteRefs: Array<ReturnType<typeof doc>> = [];
  const deletedTokenIds = new Set<string>();

  clientesSnap.forEach((docSnap) => {
    const d = docSnap.data() as Record<string, unknown>;
    const docId = docSnap.id;
    const matchedUserId = docId.startsWith('cli-') ? docId.slice(4) : '';
    if (protectedUserIds && matchedUserId && protectedUserIds.has(matchedUserId)) return;
    if (onlyDemos && !isDemoDoc(d, docId)) return;
    deleteRefs.push(docSnap.ref);
    deletedClientes += 1;
    const tok = String(d.token || '').trim();
    if (tok) deletedTokenIds.add(tok);
  });

  tokensSnap.forEach((docSnap) => {
    const d = docSnap.data() as Record<string, unknown>;
    const tokId = docSnap.id;
    if (protectedTokens && protectedTokens.has(tokId)) return;
    if (onlyDemos && !deletedTokenIds.has(tokId) && !isDemoDoc(d, tokId)) return;
    deleteRefs.push(docSnap.ref);
    deletedTokens += 1;
  });

  for (let i = 0; i < deleteRefs.length; i += 400) {
    const batch = writeBatch(db);
    for (const ref of deleteRefs.slice(i, i + 400)) {
      batch.delete(ref);
    }
    await batch.commit();
  }

  ensuredM3uTokensThisSession.clear();
  invalidateClientesCache();
  return { deletedClientes, deletedTokens };
}

function sanitizeSyncRecord(record: ResellerCloudSyncRecord) {
  const id = record.id.trim().slice(0, 128);
  const email = record.email.trim().toLowerCase().slice(0, 254);
  const name = record.name.trim().slice(0, 120) || 'Revendedor';
  const passwordHash = record.passwordHash.trim().slice(0, 256);
  const resellerSlug = record.resellerSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 80);
  const resellerCredits = Math.max(
    0,
    Math.min(Math.trunc(Number(record.resellerCredits) || 0), 1000000)
  );
  const serviceEnabled = Boolean(record.serviceEnabled);
  const iptvCode = (record.iptvCode || 'GV0000').trim().slice(0, 64);
  const iptvKey = (record.iptvKey || 'KEY000').trim().slice(0, 64);

  return {
    id,
    email,
    name,
    passwordHash,
    resellerSlug,
    resellerCredits,
    serviceEnabled,
    iptvCode,
    iptvKey,
  };
}

export async function pullResellersFromCloud(): Promise<ResellerCloudSyncRecord[]> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isFirebaseAdminSignedIn()) {
    return [];
  }
  const path = 'reseller_panels';
  try {
    const q = query(
      collection(db, path),
      where('adminUid', '==', currentUser.uid)
    );
    const snap = await getDocs(q);
    const results: ResellerCloudSyncRecord[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (
        typeof data.id === 'string' &&
        typeof data.email === 'string' &&
        typeof data.passwordHash === 'string' &&
        typeof data.resellerSlug === 'string'
      ) {
        const createdIso =
          data.createdAt instanceof Timestamp
            ? data.createdAt.toDate().toISOString()
            : typeof data.createdAt === 'string'
              ? data.createdAt
              : undefined;
        results.push({
          id: data.id,
          email: data.email,
          name: typeof data.name === 'string' ? data.name : 'Revendedor',
          passwordHash: data.passwordHash,
          resellerSlug: data.resellerSlug,
          resellerCredits: Number(data.resellerCredits || 0),
          serviceEnabled: data.serviceEnabled !== false,
          iptvCode: typeof data.iptvCode === 'string' ? data.iptvCode : '',
          iptvKey: typeof data.iptvKey === 'string' ? data.iptvKey : '',
          createdAt: createdIso,
        });
      }
    });
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function pushResellersToCloud(
  records: ResellerCloudSyncRecord[]
): Promise<number> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isFirebaseAdminSignedIn()) {
    return 0;
  }

  const path = 'reseller_panels';
  const existingTimestamps = new Map<string, unknown>();
  try {
    const q = query(
      collection(db, path),
      where('adminUid', '==', currentUser.uid)
    );
    const snap = await getDocs(q);
    snap.forEach((d) => {
      existingTimestamps.set(d.id, d.data().createdAt);
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }

  let synced = 0;
  for (const raw of records) {
    const clean = sanitizeSyncRecord(raw);
    if (
      !/^[a-zA-Z0-9_-]{1,128}$/.test(clean.id) ||
      clean.email.length < 3 ||
      clean.passwordHash.length < 16 ||
      !/^[a-z0-9-]{3,80}$/.test(clean.resellerSlug)
    ) {
      continue;
    }

    const docPath = `${path}/${clean.id}`;
    const existingCreatedAt = existingTimestamps.get(clean.id);
    try {
      await setDoc(doc(db, path, clean.id), {
        ...clean,
        adminUid: currentUser.uid,
        createdAt: existingCreatedAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      synced += 1;
    } catch (err) {
      handleFirestoreError(
        err,
        existingCreatedAt ? OperationType.UPDATE : OperationType.CREATE,
        docPath
      );
    }
  }
  return synced;
}

export async function deleteResellerFromCloud(resellerId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !isFirebaseAdminSignedIn()) {
    return;
  }
  const cleanId = resellerId.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
  const docPath = `reseller_panels/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'reseller_panels', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export interface PaqueteFirestoreDoc {
  id: string;
  ownerUid: string;
  ownerName?: string;
  resellerSlug?: string;
  nombre: string;
  descripcion: string;
  precio: number;
  dias: number;
  paqueteBase: ClientePaquete;
  creditos: number;
  canales: string[];
  activo: boolean;
  createdAt?: string;
  updatedAt?: string;
}

function normalizePaqueteDoc(id: string, d: Record<string, unknown>): PaqueteFirestoreDoc {
  const pkgBase: ClientePaquete = normalizeClientePaqueteValue(d.paqueteBase);
  const rawDias = Math.trunc(Number(d.dias) || 30);
  return {
    id: String(d.id || id),
    ownerUid: String(d.ownerUid || ''),
    ownerName: typeof d.ownerName === 'string' && d.ownerName ? d.ownerName : undefined,
    resellerSlug:
      typeof d.resellerSlug === 'string' && d.resellerSlug ? d.resellerSlug : undefined,
    nombre: String(d.nombre || 'Paquete IPTV'),
    descripcion: String(d.descripcion || ''),
    precio: Math.max(0, Number(d.precio || 0)),
    dias: Math.max(1, Math.min(rawDias, 3650)),
    paqueteBase: pkgBase,
    creditos: Math.max(0, Math.trunc(Number(d.creditos ?? 1))),
    canales: Array.isArray(d.canales)
      ? d.canales.filter((c): c is string => typeof c === 'string')
      : [],
    activo: d.activo !== false,
    createdAt: d.createdAt instanceof Timestamp ? d.createdAt.toDate().toISOString() : undefined,
    updatedAt: d.updatedAt instanceof Timestamp ? d.updatedAt.toDate().toISOString() : undefined,
  };
}

export async function upsertSinglePaqueteInFirestore(pkg: {
  id?: string;
  nombre: string;
  descripcion?: string;
  precio: number;
  dias: number;
  paqueteBase: ClientePaquete;
  creditos?: number;
  canales?: string[];
  activo: boolean;
  ownerName?: string;
  resellerSlug?: string;
}): Promise<PaqueteFirestoreDoc> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Debes iniciar sesión en Firebase para guardar paquetes.');
  }
  const colPath = 'paquetes';
  const cleanId = (pkg.id || `paq-${crypto.randomUUID().slice(0, 10)}`)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  const cleanNombre = (pkg.nombre || 'Paquete Personalizado').trim().slice(0, 120);
  const cleanDesc = (pkg.descripcion || '').trim().slice(0, 500);
  const cleanPrecio = Math.max(0, Math.min(Number(pkg.precio) || 0, 1000000));
  const cleanDias = Math.max(1, Math.min(Math.trunc(Number(pkg.dias) || 30), 3650));
  const cleanCreditos = Math.max(0, Math.min(Math.trunc(Number(pkg.creditos ?? 1)), 1000000));
  const cleanCanales = Array.isArray(pkg.canales)
    ? pkg.canales
        .filter((ch): ch is string => typeof ch === 'string' && ch.trim().length > 0)
        .map((ch) => ch.trim().slice(0, 120))
        .slice(0, 500)
    : [];

  const ref = doc(db, colPath, cleanId);
  const existingSnap = await getDoc(ref).catch(() => null);
  const existingData = existingSnap?.exists() ? existingSnap.data() : null;
  const ownerUid =
    existingData && typeof existingData.ownerUid === 'string' && existingData.ownerUid
      ? String(existingData.ownerUid)
      : currentUser.uid;

  const payload: Record<string, unknown> = {
    id: cleanId,
    ownerUid,
    nombre: cleanNombre,
    descripcion: cleanDesc,
    precio: cleanPrecio,
    dias: cleanDias,
    paqueteBase: pkg.paqueteBase,
    creditos: cleanCreditos,
    canales: cleanCanales,
    activo: Boolean(pkg.activo),
    createdAt: existingData?.createdAt ?? serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (pkg.ownerName) payload.ownerName = pkg.ownerName.trim().slice(0, 120);
  if (pkg.resellerSlug) payload.resellerSlug = pkg.resellerSlug.trim().slice(0, 80);

  try {
    await setDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, existingData ? OperationType.UPDATE : OperationType.CREATE, `${colPath}/${cleanId}`);
  }

  return {
    id: cleanId,
    ownerUid,
    ownerName: pkg.ownerName?.trim().slice(0, 120),
    resellerSlug: pkg.resellerSlug?.trim().slice(0, 80),
    nombre: cleanNombre,
    descripcion: cleanDesc,
    precio: cleanPrecio,
    dias: cleanDias,
    paqueteBase: pkg.paqueteBase,
    creditos: cleanCreditos,
    canales: cleanCanales,
    activo: Boolean(pkg.activo),
    updatedAt: new Date().toISOString(),
  };
}

export async function deletePaqueteFromFirestore(paqueteId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const cleanId = paqueteId.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) return;
  const docPath = `paquetes/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'paquetes', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export async function syncPaquetesToFirestore(
  packages: Array<{
    id: string;
    nombre: string;
    descripcion: string;
    precio?: number;
    dias?: number;
    paqueteBase?: ClientePaquete;
    creditos?: number;
    canales: string[];
    activo: boolean;
  }>
): Promise<number> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return 0;
  }

  let synced = 0;
  for (const pkg of packages) {
    await upsertSinglePaqueteInFirestore({
      id: pkg.id,
      nombre: pkg.nombre,
      descripcion: pkg.descripcion,
      precio: Number(pkg.precio ?? 0),
      dias: Math.trunc(Number(pkg.dias ?? 30)),
      paqueteBase: pkg.paqueteBase || 'Full',
      creditos: Math.trunc(Number(pkg.creditos ?? 1)),
      canales: pkg.canales || [],
      activo: pkg.activo,
    });
    synced += 1;
  }
  return synced;
}

export async function pullPaquetesFromFirestore(): Promise<PaqueteFirestoreDoc[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) return [];
  const colPath = 'paquetes';
  try {
    const q = query(collection(db, colPath), where('ownerUid', '==', currentUser.uid), limit(100));
    const snap = await getDocs(q);
    const results: PaqueteFirestoreDoc[] = [];
    snap.forEach((docSnap) => {
      results.push(normalizePaqueteDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
    });
    results.sort((a, b) => a.precio - b.precio || a.dias - b.dias);
    return results;
  } catch (err) {
    if (isFirestoreQuotaError(err)) {
      markFirestoreQuotaExceeded();
      return [];
    }
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function pullPublicActivePaquetesFromFirestore(): Promise<PaqueteFirestoreDoc[]> {
  const currentUser = auth.currentUser;
  if (!currentUser) return [];
  const colPath = 'paquetes';
  try {
    const q = query(collection(db, colPath), where('activo', '==', true), limit(100));
    const snap = await getDocs(q);
    const results: PaqueteFirestoreDoc[] = [];
    snap.forEach((docSnap) => {
      results.push(normalizePaqueteDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
    });
    results.sort((a, b) => a.precio - b.precio || a.dias - b.dias);
    return results;
  } catch {
    return [];
  }
}



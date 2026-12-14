import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { UNIVERSAL_DIRECT_CHANNELS } from './directChannels.mjs';
import { UNIVERSAL_VOD_MOVIES, UNIVERSAL_SERIES_NOVELAS } from './vodSeriesCatalog.mjs';

let bundledConfig = {};
try {
  const fnDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(fnDir, 'firebase-applet-config.json'),
    path.resolve(fnDir, '../firebase-applet-config.json'),
    path.resolve(fnDir, '../../firebase-applet-config.json'),
    path.resolve(fnDir, '../../../firebase-applet-config.json'),
  ];
  for (const cfgPath of candidates) {
    if (fs.existsSync(cfgPath)) {
      bundledConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      break;
    }
  }
} catch {
  bundledConfig = {};
}

const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || bundledConfig.projectId || 'gen-lang-client-0730980483';
const DATABASE_ID =
  process.env.FIREBASE_DATABASE_ID ||
  bundledConfig.firestoreDatabaseId ||
  'ai-studio-remixremixremixr-f92b8f34-d70a-4cd6-a396-00241a0c4f87';
const API_KEY = process.env.FIREBASE_API_KEY || bundledConfig.apiKey || '';

const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents`;
const TEST_FALLBACK_STREAM = 'https://d3cx6yargdnl7q.cloudfront.net/canelatv.m3u8';

const PROXY_SIGNING_SECRET =
  process.env.STREAM_PROXY_SECRET ||
  crypto
    .createHmac('sha256', 'globalvision-stream-gate-v1')
    .update(`${PROJECT_ID}:${DATABASE_ID}:${API_KEY}`)
    .digest('hex');

function signGateUrl(targetUrl, tk = '', exp = '') {
  const payload = tk || exp ? `${targetUrl}|${tk}|${exp}` : targetUrl;
  return crypto
    .createHmac('sha256', PROXY_SIGNING_SECRET)
    .update(payload)
    .digest('hex')
    .slice(0, 24);
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
  'Access-Control-Allow-Headers':
    'Origin, Content-Type, Accept, Range, Authorization, X-Requested-With, User-Agent',
  'Access-Control-Expose-Headers':
    'Content-Disposition, X-GlobalVision-User, X-GlobalVision-Contracted-Package, X-GlobalVision-Package, X-GlobalVision-Channels-Count, X-GlobalVision-Expires-At, X-GlobalVision-Mode',
};

const FIRESTORE_TIMEOUT_MS = 2800;
const CLIENT_CACHE_TTL_MS = 15 * 1000;
const CLIENT_STALE_MAX_MS = 60 * 1000;
const CHANNELS_CACHE_TTL_MS = 5 * 60 * 1000;

const clientLookupCache = new Map();
let channelsCache = { ts: 0, docs: [] };

let cachedAccessToken = '';
let cachedAccessTokenExp = 0;

// Filtra hosts y rutas muertas/expiradas/falsas si aún existen documentos antiguos en Firestore
export const DEAD_STREAM_PATTERNS = [
  /45\.171\.64\.30:6060/i,
  /46\.244\.99\.71:8181/i,
  /181\.78\.12\.119:16123/i,
  /\/1552\.m3u8/i,
  /aynaott\.com/i,
  /tdm\.com\.mo/i,
  /vod-c57\.interspace\.com/i,
  /teatrotv\.iostream\.it/i,
  /tvprato/i,
  /cnnheadlines-vizious/i,
  /live-telepacifico/i,
  /54627d4fc5996\.streamlock\.net\/SuperJtv/i,
  /Med7-TV7Tirana/i,
  /MinformoTV/i,
  /jireh-2-hls-video-us-isp\.dps\.live/i,
  /redirector\.rudo\.video\/.*\/(chv|chvn|chvdeportes)\//i,
  /15\.204\.246\.24:8080\/(DiscoveryHD|FoxSportsHD|FoxSports2HD|ESPNHD|ESPN2HD|ESPN3HD|TNTSportsHD)\//i,
  /cdnbarinas\.tvzamora\.com\/(axn|espn)\//i,
  /cablered\.iptvperu\.tv/i,
  /live-evg(7|8|10|11)\.tv360\.bitel\.com\.pe\/bitel\/(studiotvhuanta|arpegioSRT|cajamarcatvSRT|charapatvSRT|ecotv|andinatvSRT|abctv|bellaabanquinaSRT|studiopasco|ucayalitvSRT|uraniotv)\//i,
  /45\.184\.109\.10\/live\/69393EAE6ADBC65A68F942022362A202\/86\.m3u8/i,
  /38\.134\.250\.110:8000\/play\/a00n\/index\.m3u8/i,
  /(lbgo|183)\.bozztv\.com\/ssh101\/ssh101\/(jnetv|kalientecusco|visiononline|pratteltvperu)\//i,
  /s1\.tvdatta\.com:3978\/live\/diasporatvlive/i,
  /play\.folkloretv\.pe/i,
  /live\.telelima\.net/i,
  /ontvcable\.streamottmas\.workers\.dev/i,
  /alba-pe-atv-atvsur\.stream\.mediatiquestream\.com/i,
];

export function isDeadStreamUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return true;
  return DEAD_STREAM_PATTERNS.some((re) => re.test(s));
}

function parseBasicAuthHeader(headers) {
  if (!headers || typeof headers !== 'object') return { user: '', pass: '' };
  const raw = String(headers.authorization || headers.Authorization || '').trim();
  if (!raw || !/^basic\s+/i.test(raw)) return { user: '', pass: '' };
  const b64 = raw.replace(/^basic\s+/i, '').trim();
  if (!b64) return { user: '', pass: '' };
  try {
    const decoded = Buffer.from(b64, 'base64').toString('utf8');
    const colonIdx = decoded.indexOf(':');
    if (colonIdx === -1) return { user: decoded.trim(), pass: '' };
    return {
      user: decoded.slice(0, colonIdx).trim(),
      pass: decoded.slice(colonIdx + 1).trim(),
    };
  } catch {
    return { user: '', pass: '' };
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = FIRESTORE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getServiceAccountAccessToken() {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExp - 60000) {
    return cachedAccessToken;
  }

  let clientEmail = process.env.FIREBASE_CLIENT_EMAIL || '';
  let privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

  if ((!clientEmail || !privateKey) && process.env.FIREBASE_SERVICE_ACCOUNT) {
    try {
      const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      clientEmail = parsed.client_email || '';
      privateKey = (parsed.private_key || '').replace(/\\n/g, '\n');
    } catch {
      return '';
    }
  }

  if (!clientEmail || !privateKey) {
    return '';
  }

  try {
    const now = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claimSet = base64UrlEncode(
      JSON.stringify({
        iss: clientEmail,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token',
        exp: now + 3600,
        iat: now,
      })
    );
    const unsigned = `${header}.${claimSet}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = base64UrlEncode(signer.sign(privateKey));
    const assertion = `${unsigned}.${signature}`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`,
    });
    if (!tokenRes.ok) return '';
    const tokenJson = await tokenRes.json();
    if (tokenJson.access_token) {
      cachedAccessToken = tokenJson.access_token;
      cachedAccessTokenExp = Date.now() + (Number(tokenJson.expires_in) || 3500) * 1000;
      return cachedAccessToken;
    }
  } catch {
    return '';
  }
  return '';
}

function buildRestHeaders(accessToken) {
  const headers = { 'Content-Type': 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

function withKey(url, accessToken) {
  if (accessToken || !API_KEY) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}key=${encodeURIComponent(API_KEY)}`;
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map(decodeFirestoreValue)
      : [];
  }
  if ('mapValue' in val) {
    return decodeFirestoreFields(val.mapValue?.fields || {});
  }
  return undefined;
}

function decodeFirestoreFields(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function fetchDocumentById(collectionName, docId, accessToken) {
  const clean = String(docId || '').trim();
  if (!clean) return { doc: null, transientError: false };
  const url = withKey(
    `${FIRESTORE_BASE}/${encodeURIComponent(collectionName)}/${encodeURIComponent(clean)}`,
    accessToken
  );
  try {
    const res = await fetchWithTimeout(url, { headers: buildRestHeaders(accessToken) });
    if (res.status === 429 || res.status >= 500) {
      return { doc: null, transientError: true };
    }
    if (!res.ok) return { doc: null, transientError: false };
    const json = await res.json();
    if (!json.fields) return { doc: null, transientError: false };
    return {
      doc: {
        _id: clean,
        ...decodeFirestoreFields(json.fields),
      },
      transientError: false,
    };
  } catch {
    return { doc: null, transientError: true };
  }
}

function encodeFirestoreFilterValue(value) {
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  return { stringValue: String(value ?? '') };
}

async function runStructuredQuery(collectionId, filters, accessToken, limit = 5) {
  const url = withKey(`${FIRESTORE_BASE}:runQuery`, accessToken);
  const structuredQuery = {
    from: [{ collectionId }],
    limit,
  };

  if (filters.length === 1) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: filters[0].field },
        op: 'EQUAL',
        value: encodeFirestoreFilterValue(filters[0].value),
      },
    };
  } else if (filters.length > 1) {
    structuredQuery.where = {
      compositeFilter: {
        op: 'AND',
        filters: filters.map((f) => ({
          fieldFilter: {
            field: { fieldPath: f.field },
            op: 'EQUAL',
            value: encodeFirestoreFilterValue(f.value),
          },
        })),
      },
    };
  }

  try {
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: buildRestHeaders(accessToken),
      body: JSON.stringify({ structuredQuery }),
    });
    if (!res.ok) return [];
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    const docs = [];
    for (const row of rows) {
      if (row.document?.fields) {
        const parts = String(row.document.name || '').split('/');
        docs.push({
          _id: parts[parts.length - 1] || '',
          ...decodeFirestoreFields(row.document.fields),
        });
      }
    }
    return docs;
  } catch {
    return [];
  }
}

async function listCollectionDocs(collectionName, accessToken, maxDocs = 1000) {
  const collected = [];
  let pageToken = '';
  for (let page = 0; page < 5 && collected.length < maxDocs; page++) {
    const base = `${FIRESTORE_BASE}/${encodeURIComponent(collectionName)}?pageSize=250${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`;
    const url = withKey(base, accessToken);
    try {
      const res = await fetch(url, { headers: buildRestHeaders(accessToken) });
      if (!res.ok) break;
      const json = await res.json();
      if (Array.isArray(json.documents)) {
        for (const docItem of json.documents) {
          if (docItem.fields) {
            const parts = String(docItem.name || '').split('/');
            collected.push({
              _id: parts[parts.length - 1] || '',
              ...decodeFirestoreFields(docItem.fields),
            });
          }
        }
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    } catch {
      break;
    }
  }
  return collected;
}

function parseExpirationMs(docData) {
  const raw =
    docData.venceEn ??
    docData.vencimiento ??
    docData.expiresAt ??
    docData.vence_en ??
    docData.serviceExpiresAt ??
    docData.demoExpiresAt;
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const endOfDay = Date.parse(`${str}T23:59:59.999Z`);
    if (Number.isFinite(endOfDay)) return endOfDay;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : null;
}

function matchesClientRecord(docData, usuario, token) {
  if (!docData) return false;
  const docToken = String(docData.token || docData.key || docData.iptvKey || '').trim();
  const qToken = String(token || '').trim();
  if (!docToken || !qToken) return false;
  const tokenExact = docToken === qToken;
  const tokenCaseFold = qToken.length >= 8 && docToken.toLowerCase() === qToken.toLowerCase();
  if (!tokenExact && !tokenCaseFold) return false;

  const qUser = String(usuario || '').trim().toLowerCase();
  if (!qUser) return true;
  const candidates = [
    docData.usuario,
    docData.username,
    docData.user,
    docData.iptvCode,
    docData.name,
    docData.email,
    ...(Array.isArray(docData.aliasUsuarios) ? docData.aliasUsuarios : []),
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  if (candidates.includes(qUser)) return true;
  const qCompact = qUser.replace(/[^a-z0-9]/g, '');
  if (qCompact) {
    return candidates.some((c) => c.replace(/[^a-z0-9]/g, '') === qCompact);
  }
  return false;
}

async function findClientInFirestore(usuario, token, accessToken) {
  const cleanUser = String(usuario || '').trim();
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return { client: null, transientError: false };

  const cacheKey = `${cleanToken.toLowerCase()}::${cleanUser.toLowerCase()}`;
  const cached = clientLookupCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CLIENT_CACHE_TTL_MS) {
    const cachedExp = parseExpirationMs(cached.client);
    if (cached.client.activo === false || (cachedExp !== null && cachedExp <= Date.now())) {
      clientLookupCache.delete(cacheKey);
    } else {
      return { client: cached.client, transientError: false };
    }
  }

  let transientError = false;
  const cacheAndReturn = (clientDoc) => {
    if (clientDoc) {
      if (clientLookupCache.size > 500) {
        const firstKey = clientLookupCache.keys().next().value;
        if (firstKey !== undefined) clientLookupCache.delete(firstKey);
      }
      clientLookupCache.set(cacheKey, { ts: Date.now(), client: clientDoc });
    }
    return { client: clientDoc, transientError: false };
  };

  const tokenCandidates = [cleanToken];
  if (cleanToken.length >= 8) {
    const upper = cleanToken.toUpperCase();
    const lower = cleanToken.toLowerCase();
    if (!tokenCandidates.includes(upper)) tokenCandidates.push(upper);
    if (!tokenCandidates.includes(lower)) tokenCandidates.push(lower);
  }
  for (const tokCandidate of tokenCandidates) {
    const resTok = await fetchDocumentById('m3u_tokens', tokCandidate, accessToken);
    if (resTok.transientError) transientError = true;
    if (resTok.doc && matchesClientRecord(resTok.doc, cleanUser, cleanToken)) {
      return cacheAndReturn(resTok.doc);
    }
  }

  if (accessToken) {
    if (cleanUser) {
      const exactRows = await runStructuredQuery(
        'clientes',
        [
          { field: 'usuario', value: cleanUser },
          { field: 'token', value: cleanToken },
        ],
        accessToken,
        5
      );
      if (exactRows.length > 0) return cacheAndReturn(exactRows[0]);
    }

    const byTokenRows = await runStructuredQuery(
      'clientes',
      [{ field: 'token', value: cleanToken }],
      accessToken,
      10
    );
    const matchedCliente = byTokenRows.find((r) => matchesClientRecord(r, cleanUser, cleanToken));
    if (matchedCliente) return cacheAndReturn(matchedCliente);

    const directByToken = await fetchDocumentById('clientes', cleanToken, accessToken);
    if (directByToken.doc && matchesClientRecord(directByToken.doc, cleanUser, cleanToken)) {
      return cacheAndReturn(directByToken.doc);
    }
    if (cleanUser) {
      const directByComposite = await fetchDocumentById(
        'clientes',
        `${cleanUser}_${cleanToken}`,
        accessToken
      );
      if (directByComposite.doc && matchesClientRecord(directByComposite.doc, cleanUser, cleanToken)) {
        return cacheAndReturn(directByComposite.doc);
      }
    }

    const allClients = await listCollectionDocs('clientes', accessToken, 500);
    const found = allClients.find((r) => matchesClientRecord(r, cleanUser, cleanToken));
    if (found) return cacheAndReturn(found);

    const userRows = await runStructuredQuery(
      'users',
      [{ field: 'iptvKey', value: cleanToken }],
      accessToken,
      5
    );
    const matchedUser = userRows.find((u) => {
      if (String(u.iptvKey || '').trim().toLowerCase() !== cleanToken.toLowerCase()) return false;
      if (!cleanUser) return true;
      const code = String(u.iptvCode || '').trim().toLowerCase();
      const email = String(u.email || '').trim().toLowerCase();
      const name = String(u.name || '').trim().toLowerCase();
      const qUser = cleanUser.toLowerCase();
      return code === qUser || email === qUser || name === qUser;
    });
    if (matchedUser) {
      return cacheAndReturn({
        ...matchedUser,
        activo: matchedUser.serviceEnabled !== false && matchedUser.activo !== false,
      });
    }
  }

  if (transientError && cached && Date.now() - cached.ts < CLIENT_STALE_MAX_MS) {
    const cachedExp = parseExpirationMs(cached.client);
    if (cached.client.activo !== false && (cachedExp === null || cachedExp > Date.now())) {
      return { client: cached.client, transientError: false };
    }
  }

  return { client: null, transientError };
}

export async function resolveFirestoreTokenClient(usuario, token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return { client: null, transientError: false, expMs: null };
  const accessToken = await getServiceAccountAccessToken();
  const { client, transientError } = await findClientInFirestore(usuario, cleanToken, accessToken);
  const expMs = client ? parseExpirationMs(client) : null;
  return { client, transientError, expMs };
}

async function fetchActiveChannelsFromFirestore(accessToken) {
  if (Date.now() - channelsCache.ts < CHANNELS_CACHE_TTL_MS && Array.isArray(channelsCache.docs)) {
    return channelsCache.docs;
  }

  if (accessToken) {
    const adminCanales = await listCollectionDocs('canales', accessToken, 500);
    if (adminCanales.length > 0) {
      channelsCache = { ts: Date.now(), docs: adminCanales };
      return adminCanales;
    }
    const adminCustom = await listCollectionDocs('custom_channels', accessToken, 500);
    if (adminCustom.length > 0) {
      channelsCache = { ts: Date.now(), docs: adminCustom };
      return adminCustom;
    }
  }

  const seen = new Set();
  const collected = [];
  const appendUnique = (docs) => {
    for (const d of docs) {
      const key = String(d._id || d.id || d.url || d.streamUrl || '').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      collected.push(d);
    }
  };

  const [canalesActivo, canalesIsActive] = await Promise.all([
    runStructuredQuery('canales', [{ field: 'activo', value: true }], accessToken, 300),
    runStructuredQuery('canales', [{ field: 'isActive', value: true }], accessToken, 300),
  ]);
  appendUnique(canalesActivo);
  appendUnique(canalesIsActive);

  if (collected.length === 0) {
    const [customIsActive, customActivo] = await Promise.all([
      runStructuredQuery('custom_channels', [{ field: 'isActive', value: true }], accessToken, 200),
      runStructuredQuery('custom_channels', [{ field: 'activo', value: true }], accessToken, 200),
    ]);
    appendUnique(customIsActive);
    appendUnique(customActivo);
  }

  channelsCache = { ts: Date.now(), docs: collected };
  return collected;
}

function extractDirectM3u8Url(raw) {
  let candidate = String(raw || '')
    .replace(/[\u0000-\u001F\u007F\uFEFF]/g, '')
    .trim();
  if (!candidate) return '';

  if (/(\/api\/(stream|pro-server)\/proxy|\/\.netlify\/functions\/)/i.test(candidate)) {
    try {
      const parsedProxy = new URL(candidate, 'https://placeholder.local');
      const inner = parsedProxy.searchParams.get('url');
      if (inner) {
        candidate = inner.trim();
      } else {
        return '';
      }
    } catch {
      return '';
    }
  }

  if (!/^https?:\/\//i.test(candidate)) return '';
  if (DEAD_STREAM_PATTERNS.some((re) => re.test(candidate))) return '';

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      pathname.includes('/api/stream/proxy') ||
      pathname.includes('/api/pro-server/proxy') ||
      pathname === '/lista' ||
      pathname === '/lista.m3u' ||
      pathname === '/lista.m8u' ||
      pathname === '/lista.m3u8' ||
      /^\/(standar|clasico|premiu[mn])\.(m3u8?|m8u)$/i.test(pathname)
    ) {
      return '';
    }
    const fullLow = parsed.toString().toLowerCase();
    const hasPlayableExt =
      /\.(m3u8s?|mp4|mp3|ts|aac|m4a|webm|mkv)(\?|$|&|#)/i.test(fullLow) ||
      /(\/hls|\/live|\/stream|\/playlist|\/chunklist|\/manifest|workers\.dev)/i.test(fullLow);
    if (!hasPlayableExt) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

const DIRECT_META_BY_URL = new Map();
const DIRECT_META_BY_NAME = new Map();
if (Array.isArray(UNIVERSAL_DIRECT_CHANNELS)) {
  for (const ch of UNIVERSAL_DIRECT_CHANNELS) {
    const u = String(ch.url || '').trim();
    const n = String(ch.nombre || ch.name || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (u && !DIRECT_META_BY_URL.has(u)) DIRECT_META_BY_URL.set(u, ch);
    if (n && !DIRECT_META_BY_NAME.has(n)) DIRECT_META_BY_NAME.set(n, ch);
  }
}

function normalizeChannelDoc(raw, idx) {
  const url = extractDirectM3u8Url(
    raw.url || raw.streamUrl || raw.stream_url || raw.enlace || raw.link || raw.m3u8 || ''
  );
  if (!url) return null;

  const isActive = raw.activo !== false && raw.isActive !== false && raw.active !== false;
  if (!isActive) return null;

  const name = String(
    raw.nombre || raw.name || raw.titulo || raw.title || `Canal ${idx + 1}`
  )
    .replace(/[\u0000-\u001F\u007F\uFEFF,"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const group = String(
    raw.grupo || raw.groupTitle || raw.group || raw.genre || raw.categoria || raw.category || 'General'
  )
    .replace(/[\u0000-\u001F\u007F\uFEFF"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const order = Number.isFinite(Number(raw.orden ?? raw.channelNumber))
    ? Number(raw.orden ?? raw.channelNumber)
    : idx + 1;

  const rawPais = String(raw.pais || raw.countryCode || '').trim().toUpperCase();
  const country = rawPais === 'UK' ? 'GB' : rawPais;
  const logo = String(raw.logo || raw.logoUrl || '')
    .replace(/[\u0000-\u001F\u007F\uFEFF"]/g, '')
    .trim();

  const id = String(raw._id || raw.id || '').trim();
  const genre = String(raw.genre || raw.grupo || raw.groupTitle || raw.group || '').trim();

  return {
    id,
    name: name || `Canal ${idx + 1}`,
    group: group || 'General',
    genre,
    url,
    order,
    category: String(raw.categoria || raw.category || '').trim().toLowerCase(),
    country,
    logo: /^https?:\/\//i.test(logo) ? logo : '',
  };
}

function cleanAttr(val) {
  return String(val || '')
    .replace(/[\u0000-\u001F\u007F\uFEFF"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function handler(event) {
  const method = (event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: CORS_HEADERS,
      body: '',
    };
  }

  let params = { ...(event.queryStringParameters || {}) };
  if (method === 'POST' && event.body) {
    try {
      const rawBody = event.isBase64Encoded
        ? Buffer.from(event.body, 'base64').toString('utf-8')
        : String(event.body);
      const trimmedBody = rawBody.trim();
      if (trimmedBody.startsWith('{')) {
        const jsonBody = JSON.parse(trimmedBody);
        if (jsonBody && typeof jsonBody === 'object') {
          for (const [k, v] of Object.entries(jsonBody)) {
            if (!params[k] && v !== undefined && v !== null) params[k] = String(v);
          }
        }
      } else {
        const form = new URLSearchParams(rawBody);
        for (const [k, v] of form.entries()) {
          if (!params[k]) params[k] = v;
        }
      }
    } catch {
      // ignore invalid body
    }
  }

  const basicAuth = parseBasicAuthHeader(event.headers);
  const usuario = String(
    params.usuario || params.username || params.user || params.u || basicAuth.user || ''
  ).trim();
  const token = String(
    params.token || params.key || params.password || params.pass || params.pwd || params.tk || basicAuth.pass || ''
  ).trim();

  if (!token) {
    return {
      statusCode: 401,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
      body: method === 'HEAD' ? '' : 'Usuario o token invalido',
    };
  }

  const accessToken = await getServiceAccountAccessToken();
  const { client, transientError } = await findClientInFirestore(usuario, token, accessToken);

  if (!client && transientError) {
    return {
      statusCode: 503,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': '15',
        'Cache-Control': 'no-store',
      },
      body: method === 'HEAD' ? '' : 'Servidor temporalmente ocupado, intenta en unos segundos',
    };
  }

  if (!client || client.activo === false) {
    return {
      statusCode: 401,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
      body: method === 'HEAD' ? '' : 'Usuario o token invalido',
    };
  }

  const expMs = parseExpirationMs(client);
  if (expMs !== null && expMs <= Date.now()) {
    return {
      statusCode: 403,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
      body: method === 'HEAD' ? '' : 'Cuenta vencida',
    };
  }

  const filterGrupo = String(params.grupo || params.genre || '').trim().toLowerCase();
  const rawCountry = String(params.pais || params.country || '').trim().toUpperCase();
  const filterCountry = rawCountry === 'UK' ? 'GB' : rawCountry;
  const rawCategory = String(params.categoria || params.category || '').trim().toLowerCase();
  const filterCategory =
    rawCategory === 'futbol' || rawCategory === 'fútbol' || rawCategory === 'deportes' || rawCategory === 'sports'
      ? 'football'
      : rawCategory;
  const resolveCountryLabel = (() => {
    const cache = new Map();
    const regionNames =
      typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
        ? new Intl.DisplayNames(['es'], { type: 'region' })
        : null;
    const extras = {
      INT: 'Internacional',
      UK: 'Reino Unido',
      XK: 'Kosovo',
    };
    return (codeRaw) => {
      const code = String(codeRaw || 'INT').trim().toUpperCase() || 'INT';
      if (cache.has(code)) return cache.get(code);
      let label = extras[code] || '';
      if (!label && regionNames && /^[A-Z]{2}$/.test(code)) {
        try {
          label = regionNames.of(code) || code;
        } catch {
          label = code;
        }
      }
      if (!label) label = code;
      const formatted = `${label} (${code})`;
      cache.set(code, formatted);
      return formatted;
    };
  })();

  const resolvePlanRank = (rawPlan) => {
    const p = String(rawPlan || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!p) return 1;
    if (p === 'standar' || p === 'estandar_basico' || p === 'basico' || p === 'pkg-estandar' || p === 'pkg-standar') {
      return 1;
    }
    if (p === 'clasico' || p === 'pkg-clasico' || p === 'full' || p === 'estandar' || p === 'intermedio' || p === 'pkg-intermedio') {
      return 2;
    }
    if (
      p === 'premium' ||
      p === 'premiun' ||
      p === 'pkg-premium' ||
      p === 'deportes' ||
      p === 'full_futbol' ||
      p === 'futbol' ||
      p === 'pkg-futbol' ||
      p === 'pkg-deportes'
    ) {
      return 3;
    }
    if (p === 'vip_total' || p === 'pkg-extra-adultos' || p.includes('adult') || p.includes('+18')) {
      return 4;
    }
    return 1;
  };

  const reqPath = String(event.path || event.rawUrl || '').toLowerCase();
  const pathPkg = /\/standar(?:\.(?:m3u8?|m8u))?(?:$|\?)/i.test(reqPath)
    ? 'Standar'
    : /\/clasico(?:\.(?:m3u8?|m8u))?(?:$|\?)/i.test(reqPath)
      ? 'Clasico'
      : /\/premiu[mn](?:\.(?:m3u8?|m8u))?(?:$|\?)/i.test(reqPath)
        ? 'Premium'
        : '';

  const contractedRaw = String(client.paquete || client.planTier || 'Standar').trim();
  const contractedRank = resolvePlanRank(contractedRaw);
  const contractedLow = contractedRaw.toLowerCase();
  const allowAdultVod =
    Boolean(client.adultEnabled) ||
    contractedRank >= 4 ||
    contractedLow.includes('vip') ||
    contractedLow.includes('adult') ||
    contractedLow.includes('+18');
  const maxAllowedRank = allowAdultVod ? Math.max(contractedRank, 4) : Math.min(contractedRank, 3);

  const requestedPkg = String(
    params.paquete || params.packageId || params.package || pathPkg || ''
  ).trim();
  const reqRank = requestedPkg ? resolvePlanRank(requestedPkg) : 0;
  const reqAdultOnly = Boolean(requestedPkg && reqRank >= 4);
  if (reqAdultOnly && !allowAdultVod) {
    return {
      statusCode: 403,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
      body: 'Suscripcion Extra Adultos +18 requerida (pago aparte)',
    };
  }
  const clientRank = requestedPkg
    ? Math.min(reqRank, maxAllowedRank)
    : maxAllowedRank;
  const effectiveAllowAdult = allowAdultVod && (!requestedPkg || reqAdultOnly);
  const contractedLabel =
    contractedRank === 1 ? 'Standar' : contractedRank === 2 ? 'Clasico' : allowAdultVod ? 'Premium+18' : 'Premium';
  const pkgLabel =
    clientRank === 1 ? 'Standar' : clientRank === 2 ? 'Clasico' : effectiveAllowAdult ? 'Premium+18' : 'Premium';

  const effectiveExpMs =
    expMs !== null ? expMs : Date.now() + 365 * 24 * 60 * 60 * 1000;
  const remainingMs = Math.max(0, effectiveExpMs - Date.now());
  const isDemoMode = Boolean(
    client.isDemo ||
      client.is_demo ||
      (expMs !== null && remainingMs <= 48 * 60 * 60 * 1000)
  );
  const resolvedToken = String(client.token || token).trim() || token;

  const format = String(params.format || params.output || '').trim().toLowerCase();
  const isDownload = String(params.download || '').trim() === '1';
  const isM8u = format === 'm8u' || reqPath.endsWith('.m8u');
  const isM3u8 = format === 'hls' || format === 'm3u8' || reqPath.endsWith('.m3u8');
  const contentType =
    isM8u || isM3u8
      ? 'application/vnd.apple.mpegurl; charset=utf-8'
      : 'audio/x-mpegurl; charset=utf-8';
  const ext = isM8u ? 'm8u' : isM3u8 ? 'm3u8' : 'm3u';
  const slugPkg = pkgLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  if (method === 'HEAD') {
    const headHeaders = {
      ...CORS_HEADERS,
      'Content-Type': contentType,
      'Accept-Ranges': 'none',
      Vary: 'Accept-Encoding',
      'X-GlobalVision-User': cleanAttr(client.usuario || usuario),
      'X-GlobalVision-Contracted-Package': contractedLabel,
      'X-GlobalVision-Package': pkgLabel,
      'X-GlobalVision-Expires-At': new Date(effectiveExpMs).toISOString(),
      'X-GlobalVision-Mode': isDemoMode ? 'demo' : 'subscription',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    };
    if (isDownload) {
      headHeaders['Content-Disposition'] = `attachment; filename="globalvision-${slugPkg}.${ext}"`;
    }
    return { statusCode: 200, headers: headHeaders, body: '' };
  }

  const rawDocs = await fetchActiveChannelsFromFirestore(accessToken);

  const resolveFolderMeta = (ch, raw, countryLabel) => {
    const rawGroup = String(ch.group || '').toLowerCase();
    const rawName = String(ch.name || '').toLowerCase();
    const tier = String(raw.paquete || raw.packageTier || '').toLowerCase();
    const hboRegex = /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i;
    if (ch.category === 'adult' || tier === 'adult_extra' || tier === 'vip_total') {
      return { rank: 6, group: 'Carpeta Adultos +18 (Extra)' };
    }
    if (hboRegex.test(ch.name) || hboRegex.test(rawGroup)) {
      return { rank: 2, group: 'Carpeta HBO' };
    }
    const isNewsNotMusic =
      rawGroup.includes('noticias & actualidad') ||
      rawName.includes('cnn') ||
      rawName.includes('france 24') ||
      rawName.includes('dw español') ||
      rawName.includes('estrella news') ||
      rawName.includes('negocios tv') ||
      rawName.includes('actualidad 360');
    const isFootballCh =
      ch.category === 'football' ||
      rawGroup.includes('fútbol') ||
      rawGroup.includes('futbol') ||
      rawGroup.includes('deportes');
    if (isFootballCh) {
      return { rank: 1, group: 'Carpeta Fútbol (Incl. Premium)' };
    }
    if (
      !isNewsNotMusic &&
      (rawGroup.includes('música') ||
        rawGroup.includes('musica') ||
        rawGroup.includes('videos musicales') ||
        rawGroup.includes('radio') ||
        /\b(radio|radiovisione|fm|stereo|est[eé]reo|mtv|htv|bandamax|telehit|ritmoson|music)\b/i.test(ch.name || ''))
    ) {
      return { rank: 4, group: `Carpeta Música & Radios · ${countryLabel}` };
    }
    if (
      ch.category === 'premium' ||
      ch.category === 'mexican_movies' ||
      tier === 'intermedio' ||
      (tier === 'super_premium_extra' && ch.category !== 'open')
    ) {
      return { rank: 3, group: 'Carpeta Canales Premium (Sin Fútbol)' };
    }
    return { rank: 5, group: `Carpeta País · ${countryLabel}` };
  };

  const assignedIdsSet = new Set(
    (Array.isArray(client.assignedChannelIds) ? client.assignedChannelIds : [])
      .map((v) => String(v || '').trim())
      .filter(Boolean)
  );
  const assignedCountriesSet = new Set(
    (Array.isArray(client.assignedCountryCodes) ? client.assignedCountryCodes : [])
      .map((v) => {
        const c = String(v || '').trim().toUpperCase();
        return c === 'UK' ? 'GB' : c;
      })
      .filter(Boolean)
  );
  const assignedGenresSet = new Set(
    (Array.isArray(client.assignedGenres) ? client.assignedGenres : [])
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const hasExplicitAssignments =
    assignedIdsSet.size > 0 || assignedCountriesSet.size > 0 || assignedGenresSet.size > 0;
  const allCatalogAssigned = Boolean(client.allCatalogAssigned);

  const buildNormalized = (sourceDocs) => {
    const seenUrls = new Set();
    const seenNames = new Set();
    const out = [];
    for (let i = 0; i < sourceDocs.length; i++) {
      const raw = sourceDocs[i];
      const ch = normalizeChannelDoc(raw, i);
      if (!ch) continue;
      if (seenUrls.has(ch.url)) continue;
      const nameKey = ch.name.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seenNames.has(nameKey)) continue;

      const meta = DIRECT_META_BY_URL.get(ch.url) || DIRECT_META_BY_NAME.get(nameKey);
      if (!ch.id && meta?.id) ch.id = String(meta.id).trim();
      if (!ch.country && meta?.pais) ch.country = String(meta.pais).toUpperCase();
      if ((!ch.category || ch.category === 'general') && meta?.categoria) {
        ch.category = String(meta.categoria).toLowerCase();
      }
      if ((!ch.group || ch.group === 'General') && meta?.grupo) {
        ch.group = String(meta.grupo);
      }
      if (!ch.genre && meta?.grupo) {
        ch.genre = String(meta.grupo);
      }

      if (filterGrupo && !ch.group.toLowerCase().includes(filterGrupo)) continue;
      if (filterCountry && ch.country !== filterCountry) continue;
      if (filterCategory && ch.category !== filterCategory) continue;

      let tier = String(raw.paquete || raw.packageTier || meta?.paquete || '').toLowerCase();
      if (!tier) {
        if (ch.category === 'adult') tier = 'adult_extra';
        else if (ch.category === 'football') tier = 'premium';
        else if (ch.category === 'premium' || ch.category === 'mexican_movies') tier = 'intermedio';
        else tier = 'estandar';
      }

      const isAdultChannel =
        tier === 'adult_extra' ||
        tier === 'vip_total' ||
        tier === 'pkg-extra-adultos' ||
        ch.category === 'adult';
      if (isAdultChannel && !effectiveAllowAdult) {
        continue;
      }
      if (reqAdultOnly && !isAdultChannel) {
        continue;
      }

      const chGenreLow = String(ch.genre || ch.group || '').toLowerCase();
      const matchesAssigned =
        allCatalogAssigned ||
        (ch.id && assignedIdsSet.has(ch.id)) ||
        (ch.country && assignedCountriesSet.has(ch.country)) ||
        (assignedGenresSet.size > 0 &&
          Array.from(assignedGenresSet).some((g) => chGenreLow.includes(g)));

      const isFreePayChannel = tier === 'super_premium_extra' || tier === 'free_vod';
      if (!matchesAssigned && !isFreePayChannel && !isAdultChannel) {
        if ((tier === 'intermedio' || tier === 'clasico' || tier === 'pkg-clasico' || tier === 'pkg-intermedio') && clientRank < 2) continue;
        if (
          (tier === 'deportes' || tier === 'premium' || tier === 'premiun' || tier === 'pkg-premium' || ch.category === 'football') &&
          clientRank < 3
        ) {
          continue;
        }
      }

      seenUrls.add(ch.url);
      seenNames.add(nameKey);
      const countryLabel = resolveCountryLabel(ch.country);
      const folderMeta = resolveFolderMeta(ch, { ...raw, paquete: tier }, countryLabel);
      out.push({
        ...ch,
        countryLabel,
        folderRank: folderMeta.rank,
        group: folderMeta.group,
        durationSecs: -1,
      });
    }
    return out;
  };

  // Combinar catálogo verificado local primero con canales extra reales de Firestore
  const combinedSourceDocs = [
    ...(Array.isArray(UNIVERSAL_DIRECT_CHANNELS) ? UNIVERSAL_DIRECT_CHANNELS : []),
    ...(Array.isArray(rawDocs) ? rawDocs : []),
  ];
  const normalized = buildNormalized(combinedSourceDocs);

  normalized.sort((a, b) => {
    const ra = a.folderRank ?? 9;
    const rb = b.folderRank ?? 9;
    if (ra !== rb) return ra - rb;
    const cmpCountry = String(a.countryLabel || a.country || '').localeCompare(
      String(b.countryLabel || b.country || ''),
      'es'
    );
    if (cmpCountry !== 0) return cmpCountry;
    return String(a.name || '').localeCompare(String(b.name || ''), 'es');
  });

  if (filterCategory !== 'football' && !filterCountry) {
    const existingVodKeys = new Set(normalized.map((c) => `${c.name.toLowerCase()}::${c.url}`));
    let nextOrder = (normalized[normalized.length - 1]?.order || normalized.length) + 10;

    const sortedMovies = [...UNIVERSAL_VOD_MOVIES]
      .filter((m) => {
        const isAdultVod = m.category_name === 'Películas Adultos +18';
        if (reqAdultOnly) return isAdultVod && effectiveAllowAdult;
        return effectiveAllowAdult || !isAdultVod;
      })
      .sort((a, b) => {
        const cmpG = String(a.category_name || '').localeCompare(String(b.category_name || ''), 'es');
        if (cmpG !== 0) return cmpG;
        return String(a.name || '').localeCompare(String(b.name || ''), 'es');
      });

    for (const m of sortedMovies) {
      if (filterGrupo && !m.category_name.toLowerCase().includes(filterGrupo)) continue;
      if (filterCategory && filterCategory !== 'vod' && filterCategory !== 'movies') continue;
      const cleanUrl = extractDirectM3u8Url(m.stream_url);
      if (!cleanUrl) continue;
      const mins = m.duration_mins || 90;
      const movieTitle = `${m.name} (${m.duration_human || `${mins} min`})`;
      const key = `${movieTitle.toLowerCase()}::${cleanUrl}`;
      if (existingVodKeys.has(key)) continue;
      existingVodKeys.add(key);
      const cc = (m.country_code || 'US').toUpperCase();
      const vodGroup =
        m.category_name === 'Videos Musicales'
          ? `Carpeta Música & Radios · ${resolveCountryLabel(cc)}`
          : m.category_name === 'Películas Infantiles'
            ? 'Carpeta Películas Infantiles'
            : m.category_name === 'Cuentos Infantiles'
              ? 'Carpeta Cuentos Infantiles'
              : m.category_name === 'Películas Adultos +18'
                ? 'Carpeta Adultos +18 (Extra)'
                : m.category_name.startsWith('Pel')
                  ? `Carpeta ${m.category_name}`
                  : `Carpeta Películas · ${m.category_name}`;
      normalized.push({
        name: movieTitle,
        group: vodGroup,
        url: cleanUrl,
        order: nextOrder++,
        category: 'vod',
        country: cc,
        durationSecs: m.duration_secs || mins * 60,
      });
    }

    const sortedSeries = reqAdultOnly
      ? []
      : [...UNIVERSAL_SERIES_NOVELAS].sort((a, b) => {
          const cmpG = String(a.category_name || '').localeCompare(String(b.category_name || ''), 'es');
          if (cmpG !== 0) return cmpG;
          return String(a.name || '').localeCompare(String(b.name || ''), 'es');
        });

    for (const s of sortedSeries) {
      if (filterGrupo && !s.category_name.toLowerCase().includes(filterGrupo)) continue;
      if (filterCategory && filterCategory !== 'vod' && filterCategory !== 'series') continue;
      for (const sn of s.seasons) {
        for (const ep of sn.episodes) {
          const cleanUrl = extractDirectM3u8Url(ep.stream_url);
          if (!cleanUrl) continue;
          const epTitle = `${s.name} · T${sn.seasonNumber} E${ep.episode_num}: ${ep.title} (${ep.duration || '45 min'})`;
          const key = `${epTitle.toLowerCase()}::${cleanUrl}`;
          if (existingVodKeys.has(key)) continue;
          existingVodKeys.add(key);
          normalized.push({
            name: epTitle,
            group: `Carpeta Series & Novelas · ${s.category_name}`,
            url: cleanUrl,
            order: nextOrder++,
            category: 'vod',
            country: 'US',
            durationSecs: ep.duration_secs || 2700,
          });
        }
      }
    }
  }

  const hdrs = event.headers || {};
  const normalizePublicHost = (hostVal) => {
    const clean = String(hostVal || '').trim();
    if (!clean) return '';
    try {
      const p = new URL(`http://${clean}`);
      const h = p.hostname.toLowerCase().startsWith('ais-dev-') && p.hostname.toLowerCase().endsWith('.run.app')
        ? p.hostname.replace(/^ais-dev-/i, 'ais-pre-')
        : p.hostname;
      if (h.toLowerCase().endsWith('.run.app')) return h;
      if (p.port && p.port !== '80' && p.port !== '443') return `${h}:${p.port}`;
      return h;
    } catch {
      return clean;
    }
  };
  const rawHost = normalizePublicHost(
    String(
      hdrs['x-forwarded-host'] || hdrs['X-Forwarded-Host'] || hdrs.host || hdrs.Host || ''
    )
      .split(',')[0]
      .trim()
  );
  const streamProto = String(params.proto || '').trim().toLowerCase() === 'https' ? 'https' : 'http';
  let siteOrigin = rawHost ? `${streamProto}://${rawHost}` : '';
  if (!siteOrigin && event.rawUrl) {
    try {
      const parsedRaw = new URL(event.rawUrl);
      const cleanParsedHost = normalizePublicHost(parsedRaw.host);
      siteOrigin = cleanParsedHost ? `${streamProto}://${cleanParsedHost}` : '';
    } catch {
      siteOrigin = '';
    }
  }

  // Por defecto emitir señales a través del servidor (/api/stream/proxy con token y expiración); usar ?direct=1 o ?stream=direct para URLs directas
  const streamModeParam = String(params.stream || '').trim().toLowerCase();
  const formatModeParam = String(params.format || params.output || '').trim().toLowerCase();
  const directRequested =
    String(params.direct || '').trim() === '1' ||
    streamModeParam === 'direct' ||
    formatModeParam === 'direct';
  const useServerProxy = !directRequested;

  const formatStreamUrl = (directUrl) => {
    if (!useServerProxy || !siteOrigin) return directUrl;
    const expStr = String(effectiveExpMs);
    const sig = signGateUrl(directUrl, resolvedToken, expStr);
    return `${siteOrigin}/api/stream/proxy?url=${encodeURIComponent(
      directUrl
    )}&tk=${encodeURIComponent(resolvedToken)}&exp=${encodeURIComponent(expStr)}&sig=${sig}`;
  };

  const acceptEncoding = String(hdrs['accept-encoding'] || hdrs['Accept-Encoding'] || '').toLowerCase();
  const clientAcceptsGzip = /\bgzip\b/i.test(acceptEncoding);

  const lines = ['#EXTM3U'];
  let includedCount = 0;

  if (normalized.length === 0) {
    lines.push('#EXTINF:-1 group-title="General",Canela TV (Señal Real Directa)');
    lines.push(formatStreamUrl(TEST_FALLBACK_STREAM));
    includedCount = 1;
  } else {
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      const safeName = cleanAttr(ch.name);
      const safeGroup = cleanAttr(ch.group || 'General') || 'General';
      const safeLogo = ch.logo && ch.logo.length <= 180 ? cleanAttr(ch.logo) : '';
      const logoAttr = safeLogo ? ` tvg-logo="${safeLogo}"` : '';
      const dur = Number.isFinite(ch.durationSecs) && ch.durationSecs > 0 ? ch.durationSecs : -1;
      const extLine = `#EXTINF:${dur}${logoAttr} group-title="${safeGroup}",${safeName}`;
      const urlLine = formatStreamUrl(ch.url);
      lines.push(extLine);
      lines.push(urlLine);
      includedCount++;
    }
  }

  const rawBody = `${lines.join('\n')}\n`;
  const headers = {
    ...CORS_HEADERS,
    'Content-Type': contentType,
    Vary: 'Accept-Encoding',
    'X-GlobalVision-User': cleanAttr(client.usuario || usuario),
    'X-GlobalVision-Contracted-Package': contractedLabel,
    'X-GlobalVision-Package': pkgLabel,
    'X-GlobalVision-Channels-Count': String(includedCount),
    'X-GlobalVision-Expires-At': new Date(effectiveExpMs).toISOString(),
    'X-GlobalVision-Mode': isDemoMode ? 'demo' : 'subscription',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  };
  if (isDownload) {
    headers['Content-Disposition'] = `attachment; filename="globalvision-${slugPkg}.${ext}"`;
  }

  if (clientAcceptsGzip) {
    const gz = zlib.gzipSync(Buffer.from(rawBody, 'utf8'), { level: 6 });
    return {
      statusCode: 200,
      headers: {
        ...headers,
        'Content-Encoding': 'gzip',
      },
      body: gz.toString('base64'),
      isBase64Encoded: true,
    };
  }

  return {
    statusCode: 200,
    headers,
    body: rawBody,
  };
}

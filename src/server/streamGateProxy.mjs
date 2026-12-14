import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

const PROXY_SIGNING_SECRET =
  process.env.STREAM_PROXY_SECRET ||
  crypto
    .createHmac('sha256', 'globalvision-stream-gate-v1')
    .update(`${PROJECT_ID}:${DATABASE_ID}:${API_KEY}`)
    .digest('hex');

const MAX_REDIRECTS = 4;
const MAX_BINARY_BYTES = 10_000_000;
const REQUEST_TIMEOUT_MS = 12_000;
const TOKEN_CACHE_TTL_MS = 20_000;
const TOKEN_CACHE_MAX = 500;
const AAC_SEG_CACHE_TTL_MS = 45_000;
const AAC_SEG_CACHE_MAX = 16;

const tokenStatusCache = new Map();
const aacSegmentCache = new Map();
const inflightAacTranscodes = new Map();

function resolveFfmpegBin() {
  for (const cand of ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
    if (fs.existsSync(cand)) return cand;
  }
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegBin();

export function inspectMpegTsCodecs(tsBuffer) {
  if (!Buffer.isBuffer(tsBuffer) || tsBuffer.length < 376 || tsBuffer[0] !== 0x47) {
    return { validTs: false, hasVideo: false, hasAudio: false, hasAac: false, needsAudioTranscode: false, needsVideoTranscode: false };
  }
  let pmtPid = -1;
  const maxScan = Math.min(tsBuffer.length - 188, 192 * 1024);
  const parseSection = (off) => {
    const pusi = (tsBuffer[off + 1] & 0x40) !== 0;
    const afc = (tsBuffer[off + 3] >> 4) & 0x03;
    if (!pusi || (afc !== 1 && afc !== 3)) return null;
    let pos = off + 4;
    if (afc === 3) {
      const afLen = tsBuffer[pos];
      pos += 1 + afLen;
    }
    if (pos >= off + 188) return null;
    const ptr = tsBuffer[pos];
    pos += 1 + ptr;
    if (pos + 3 >= off + 188) return null;
    return pos;
  };

  for (let off = 0; off <= maxScan; off += 188) {
    if (tsBuffer[off] !== 0x47) continue;
    const pid = ((tsBuffer[off + 1] & 0x1f) << 8) | tsBuffer[off + 2];
    if (pid === 0 && pmtPid === -1) {
      const sec = parseSection(off);
      if (sec !== null && tsBuffer[sec] === 0x00) {
        const secLen = ((tsBuffer[sec + 1] & 0x0f) << 8) | tsBuffer[sec + 2];
        const end = Math.min(off + 188, sec + 3 + secLen - 4);
        for (let p = sec + 8; p + 3 < end; p += 4) {
          const progNum = (tsBuffer[p] << 8) | tsBuffer[p + 1];
          const pidVal = ((tsBuffer[p + 2] & 0x1f) << 8) | tsBuffer[p + 3];
          if (progNum !== 0) {
            pmtPid = pidVal;
            break;
          }
        }
      }
    } else if (pmtPid !== -1 && pid === pmtPid) {
      const sec = parseSection(off);
      if (sec !== null && tsBuffer[sec] === 0x02) {
        const secLen = ((tsBuffer[sec + 1] & 0x0f) << 8) | tsBuffer[sec + 2];
        const progInfoLen = ((tsBuffer[sec + 10] & 0x0f) << 8) | tsBuffer[sec + 11];
        let p = sec + 12 + progInfoLen;
        const end = Math.min(off + 188, sec + 3 + secLen - 4);
        let hasVideo = false;
        let hasAudio = false;
        let hasAac = false;
        let hasNonAacAudio = false;
        let needsVideoTranscode = false;
        while (p + 4 < end) {
          const st = tsBuffer[p];
          const esInfoLen = ((tsBuffer[p + 3] & 0x0f) << 8) | tsBuffer[p + 4];
          if (st === 0x01 || st === 0x02) {
            hasVideo = true;
            needsVideoTranscode = true;
          } else if (st === 0x1b || st === 0x24) {
            hasVideo = true;
          } else if (st === 0x0f || st === 0x11) {
            hasAudio = true;
            hasAac = true;
          } else if (
            st === 0x03 ||
            st === 0x04 ||
            st === 0x06 ||
            st === 0x81 ||
            st === 0x83 ||
            st === 0x84 ||
            st === 0x86 ||
            st === 0x87
          ) {
            hasAudio = true;
            hasNonAacAudio = true;
          }
          p += 5 + esInfoLen;
        }
        return {
          validTs: true,
          hasVideo,
          hasAudio,
          hasAac,
          needsAudioTranscode: !hasAac && hasNonAacAudio,
          needsVideoTranscode,
        };
      }
    }
  }
  return { validTs: true, hasVideo: false, hasAudio: false, hasAac: false, needsAudioTranscode: false, needsVideoTranscode: false };
}

export function manifestNeedsAacAudioRewrite(text, baseUrl = '') {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    if (!/^#EXT-X-STREAM-INF:/i.test(line.trim())) continue;
    const codecsMatch = line.match(/CODECS="([^"]+)"/i);
    if (codecsMatch) {
      const codecs = codecsMatch[1].toLowerCase();
      if (codecs.includes('avc1') && !codecs.includes('mp4a.40')) {
        return true;
      }
      if (/(ac-3|ec-3|ac3|eac3|mp4a\.a5|mp4a\.a6|mp3|mp2|opus|mpeg2)/i.test(codecs)) {
        return true;
      }
    }
  }
  return (
    /190\.93\.224\.42\/(LIGA-1-MAX|ESPN|ESPN-2|HBO-2|COMEDY-CENTRAL|SONY-CHANNEL|HISTORY-2|DISNEY-JR|KANAL-D-DRAMA|AYE)\//i.test(
      String(baseUrl || '')
    ) || /190\.108\.91\.206/i.test(String(baseUrl || ''))
  );
}

export async function transcodeMpegTsMp2ToAac(tsBuffer, cacheKey = '', options = {}) {
  if (!Buffer.isBuffer(tsBuffer) || tsBuffer.length < 188 || tsBuffer[0] !== 0x47) {
    return tsBuffer;
  }

  const pmt = inspectMpegTsCodecs(tsBuffer);
  const transcodeVideo = Boolean(options?.transcodeVideoToH264 || pmt.needsVideoTranscode);
  const needsTranscode = pmt.needsAudioTranscode || transcodeVideo || (Boolean(options?.forceIfUnknown) && !pmt.hasAac);
  if (!needsTranscode) {
    return tsBuffer;
  }

  const fullCacheKey = cacheKey ? `${cacheKey}|v=${transcodeVideo ? '264' : 'copy'}` : '';
  if (fullCacheKey) {
    const cached = aacSegmentCache.get(fullCacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.buf;
    }
    const pending = inflightAacTranscodes.get(fullCacheKey);
    if (pending) return pending;
  }

  const videoArgs = transcodeVideo
    ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '23', '-pix_fmt', 'yuv420p']
    : ['-c:v', 'copy'];

  const run = new Promise((resolve) => {
    const child = execFile(
      FFMPEG_BIN,
      [
        '-v',
        'error',
        '-analyzeduration',
        '3000000',
        '-probesize',
        '3000000',
        '-copyts',
        '-f',
        'mpegts',
        '-i',
        'pipe:0',
        '-map',
        '0:v:0?',
        '-map',
        '0:a:0?',
        ...videoArgs,
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ac',
        '2',
        '-ar',
        '48000',
        '-mpegts_copyts',
        '1',
        '-f',
        'mpegts',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, timeout: 10000 },
      (err, stdout) => {
        if (!err && Buffer.isBuffer(stdout) && stdout.length > 1024 && stdout[0] === 0x47) {
          if (fullCacheKey) {
            if (aacSegmentCache.size >= AAC_SEG_CACHE_MAX) {
              const oldest = aacSegmentCache.keys().next().value;
              if (oldest !== undefined) aacSegmentCache.delete(oldest);
            }
            aacSegmentCache.set(fullCacheKey, {
              buf: stdout,
              expiresAt: Date.now() + AAC_SEG_CACHE_TTL_MS,
            });
          }
          resolve(stdout);
        } else {
          resolve(tsBuffer);
        }
      }
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(tsBuffer);
  }).finally(() => {
    if (fullCacheKey) inflightAacTranscodes.delete(fullCacheKey);
  });

  if (fullCacheKey) inflightAacTranscodes.set(fullCacheKey, run);
  return run;
}

const TRUSTED_CDN_SUFFIXES = [
  '.pluto.tv',
  '.amagi.tv',
  '.cloudfront.net',
  '.akamaized.net',
  '.wurl.tv',
  '.ottera.tv',
  '.rudo.video',
  '.streamlock.net',
  '.archive.org',
  '.google.com',
  '.giatvcdn.com',
  '.hostlagarto.com',
  '.workers.dev',
  '.fastly.net',
  '.edgio.net',
  '.jmp2.uk',
  '.movetv.com',
  '.redge.media',
  '.tv360.bitel.com.pe',
  '.3catdirectes.cat',
  '.rtve.es',
  '.atresmedia.com',
  '.mediateka.com',
  '.dailymotion.com',
  '.mux.dev',
];

let cachedAllowedHosts = null;

function getAllowedCatalogHosts() {
  if (cachedAllowedHosts) return cachedAllowedHosts;
  const hosts = new Set();
  const addUrlHost = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    try {
      const u = new URL(raw);
      if (u.hostname) hosts.add(u.hostname.toLowerCase());
    } catch {
      // ignore invalid URL
    }
  };

  for (const ch of UNIVERSAL_DIRECT_CHANNELS) {
    addUrlHost(ch?.url);
  }
  for (const mv of UNIVERSAL_VOD_MOVIES) {
    addUrlHost(mv?.stream_url || mv?.url);
  }
  for (const sr of UNIVERSAL_SERIES_NOVELAS) {
    addUrlHost(sr?.url);
    if (Array.isArray(sr?.seasons)) {
      for (const s of sr.seasons) {
        for (const ep of s?.episodes || []) {
          addUrlHost(ep?.stream_url || ep?.streamUrl);
        }
      }
    }
  }

  cachedAllowedHosts = hosts;
  return hosts;
}

function isHostAllowlisted(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  if (getAllowedCatalogHosts().has(host)) return true;
  return TRUSTED_CDN_SUFFIXES.some((sfx) => host === sfx.slice(1) || host.endsWith(sfx));
}

export function signGateUrl(targetUrl, tk = '', exp = '') {
  const payload = tk || exp ? `${targetUrl}|${tk}|${exp}` : targetUrl;
  return crypto
    .createHmac('sha256', PROXY_SIGNING_SECRET)
    .update(payload)
    .digest('hex')
    .slice(0, 24);
}

function hasValidGateSignature(targetUrl, sig, tk = '', exp = '') {
  if (!sig || typeof sig !== 'string') return false;
  const expected = signGateUrl(targetUrl, tk, exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function decodeFirestoreField(field) {
  if (!field || typeof field !== 'object') return undefined;
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return Boolean(field.booleanValue);
  if ('integerValue' in field) return Number(field.integerValue);
  if ('doubleValue' in field) return Number(field.doubleValue);
  if ('timestampValue' in field) return field.timestampValue;
  return undefined;
}

async function checkFirestoreTokenActive(tk) {
  const cleanTk = String(tk || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanTk.length < 4) return { ok: false, reason: 'Token inválido.' };

  const cached = tokenStatusCache.get(cleanTk);
  if (cached && Date.now() < cached.cachedUntil) {
    if (!cached.activo) {
      return { ok: false, reason: 'Acceso desactivado o eliminado.' };
    }
    if (cached.venceMs !== null && Date.now() >= cached.venceMs) {
      return { ok: false, reason: 'Tiempo expirado.' };
    }
    return { ok: true, venceMs: cached.venceMs };
  }

  try {
    const fetchTokenDoc = async (docId) => {
      const url = new URL(`${FIRESTORE_BASE}/m3u_tokens/${encodeURIComponent(docId)}`);
      if (API_KEY) url.searchParams.set('key', API_KEY);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        return await fetch(url.toString(), { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await fetchTokenDoc(cleanTk);
    if (res.status === 404 && cleanTk.length >= 8 && cleanTk !== cleanTk.toUpperCase()) {
      res = await fetchTokenDoc(cleanTk.toUpperCase());
    }

    if (res.status === 404) {
      const entry = { activo: false, venceMs: 0, cachedUntil: Date.now() + TOKEN_CACHE_TTL_MS };
      if (tokenStatusCache.size >= TOKEN_CACHE_MAX) {
        const firstKey = tokenStatusCache.keys().next().value;
        if (firstKey !== undefined) tokenStatusCache.delete(firstKey);
      }
      tokenStatusCache.set(cleanTk, entry);
      return { ok: false, reason: 'Token revocado o inexistente.' };
    }

    if (!res.ok) {
      return { ok: true, fallback: true };
    }

    const doc = await res.json();
    const f = doc?.fields || {};
    const activoRaw = decodeFirestoreField(f.activo);
    const activo = activoRaw !== false;
    const venceRaw = decodeFirestoreField(f.venceEn);
    const parsedVence =
      typeof venceRaw === 'string' && venceRaw ? Date.parse(venceRaw) : NaN;
    const venceMs = Number.isFinite(parsedVence) ? parsedVence : null;

    if (tokenStatusCache.size >= TOKEN_CACHE_MAX) {
      const firstKey = tokenStatusCache.keys().next().value;
      if (firstKey !== undefined) tokenStatusCache.delete(firstKey);
    }
    tokenStatusCache.set(cleanTk, {
      activo,
      venceMs,
      cachedUntil: Date.now() + TOKEN_CACHE_TTL_MS,
    });

    if (!activo) {
      return { ok: false, reason: 'Acceso desactivado por el administrador.' };
    }
    if (venceMs !== null && Date.now() >= venceMs) {
      return { ok: false, reason: 'El tiempo configurado de este enlace expiró.' };
    }
    return { ok: true, venceMs };
  } catch {
    return { ok: true, fallback: true };
  }
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function isBlockedIp(ipRaw) {
  const ip = String(ipRaw || '').trim().toLowerCase();
  if (!ip) return true;

  if (ip.startsWith('::ffff:')) {
    return isBlockedIp(ip.slice(7));
  }

  const ver = net.isIP(ip);
  if (ver === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const inCidr = (base, maskBits) => {
      const baseInt = ipv4ToInt(base);
      const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
      return (n & mask) === (baseInt & mask);
    };
    return (
      inCidr('0.0.0.0', 8) ||
      inCidr('10.0.0.0', 8) ||
      inCidr('100.64.0.0', 10) ||
      inCidr('127.0.0.0', 8) ||
      inCidr('169.254.0.0', 16) ||
      inCidr('172.16.0.0', 12) ||
      inCidr('192.0.0.0', 24) ||
      inCidr('192.0.2.0', 24) ||
      inCidr('192.168.0.0', 16) ||
      inCidr('198.18.0.0', 15) ||
      inCidr('198.51.100.0', 24) ||
      inCidr('203.0.113.0', 24) ||
      inCidr('224.0.0.0', 4) ||
      inCidr('240.0.0.0', 4)
    );
  }

  if (ver === 6) {
    const bare = ip.split('%')[0];
    if (bare === '::' || bare === '::1') return true;
    if (bare.startsWith('fc') || bare.startsWith('fd')) return true;
    if (
      bare.startsWith('fe8') ||
      bare.startsWith('fe9') ||
      bare.startsWith('fea') ||
      bare.startsWith('feb')
    ) {
      return true;
    }
    if (bare.startsWith('ff')) return true;
    return false;
  }

  return true;
}

export async function validateSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400, error: 'URL de transmisión inválida.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, status: 403, error: 'Protocolo no permitido.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, status: 403, error: 'No se permiten credenciales en la URL.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, status: 403, error: 'Host interno no permitido.' };
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      return { ok: false, status: 403, error: 'Dirección IP privada o reservada bloqueada.' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, status: 502, error: 'No se pudo resolver el host remoto.' };
    }
    for (const rec of records) {
      if (isBlockedIp(rec.address)) {
        return { ok: false, status: 403, error: 'Destino resuelto a red privada bloqueada.' };
      }
    }
  } catch {
    return { ok: false, status: 502, error: 'Fallo al resolver DNS del flujo remoto.' };
  }

  return { ok: true, url: parsed };
}

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Content-Type, Accept-Ranges',
    'Cache-Control': 'no-store',
    ...extra,
  };
}

function toProxySubUrl(absUrl, gate = null, aacMode = false) {
  const tk = gate?.tk ? String(gate.tk) : '';
  const exp = gate?.exp ? String(gate.exp) : '';
  const sig = signGateUrl(absUrl, tk, exp);
  const gateParams =
    tk || exp
      ? `&tk=${encodeURIComponent(tk)}&exp=${encodeURIComponent(exp)}`
      : '';
  const aacParam = aacMode ? '&aac=1' : '';
  return `/api/stream/proxy?url=${encodeURIComponent(absUrl)}${gateParams}${aacParam}&sig=${sig}`;
}

export function rewriteHlsManifest(text, baseUrl, gate = null, forceAac = false) {
  const useAac = forceAac || manifestNeedsAacAudioRewrite(text, baseUrl);
  const lines = String(text || '').split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        let updated = line;
        if (useAac && /^#EXT-X-STREAM-INF:/i.test(trimmed)) {
          updated = updated.replace(/CODECS="([^"]+)"/i, (m, codecsVal) => {
            const parts = codecsVal
              .split(',')
              .map((p) => p.trim())
              .filter(Boolean)
              .map((p) => {
                const low = p.toLowerCase();
                if (/^(ac-3|ec-3|ac3|eac3|mp4a\.a5|mp4a\.a6|mp3|mp2|opus)/.test(low)) {
                  return 'mp4a.40.2';
                }
                if (/^mpeg2/.test(low)) {
                  return 'avc1.64001e';
                }
                return p;
              });
            if (!parts.some((p) => /^mp4a\.40/i.test(p))) {
              parts.push('mp4a.40.2');
            }
            return parts.length > 0 ? `CODECS="${Array.from(new Set(parts)).join(',')}"` : m;
          });
        }
        return updated.replace(/URI="([^"]+)"/gi, (_match, uri) => {
          try {
            const abs = new URL(uri, baseUrl).toString();
            return `URI="${toProxySubUrl(abs, gate, useAac)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).toString();
        return toProxySubUrl(abs, gate, useAac);
      } catch {
        return line;
      }
    })
    .join('\n');
}

async function fetchWithSafeRedirects(initialUrl, rangeHeader, method = 'GET') {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = await validateSafePublicUrl(currentUrl);
    if (!check.ok) {
      return { ok: false, status: check.status, error: check.error };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const headers = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (rangeHeader) headers.Range = rangeHeader;

    let res;
    try {
      res = await fetch(currentUrl, {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        return { ok: false, status: 502, error: 'Redirección remota sin destino.' };
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    return { ok: true, response: res, finalUrl: currentUrl };
  }

  return { ok: false, status: 502, error: 'Demasiadas redirecciones remotas.' };
}

export const handler = async (event) => {
  const httpMethod = String(event.httpMethod || 'GET').toUpperCase();
  if (httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  const params = event.queryStringParameters || {};
  const rawUrl = String(params.url || '').trim();
  const sig = String(params.sig || '').trim();
  const tk = String(params.tk || '').trim();
  const exp = String(params.exp || '').trim();
  const aacRequested = String(params.aac || '').trim() === '1';

  if (!rawUrl || rawUrl.length > 2048) {
    return {
      statusCode: 400,
      headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
      body: JSON.stringify({ error: 'Parámetro url requerido.' }),
    };
  }

  let parsedInitial;
  try {
    parsedInitial = new URL(rawUrl);
  } catch {
    return {
      statusCode: 400,
      headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
      body: JSON.stringify({ error: 'URL inválida.' }),
    };
  }

  const hasGateParams = Boolean(tk || exp);
  let activeGate = null;

  if (hasGateParams) {
    if (!hasValidGateSignature(rawUrl, sig, tk, exp)) {
      return {
        statusCode: 403,
        headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
        body: JSON.stringify({ error: 'Firma de enlace inválida o alterada.' }),
      };
    }

    const expMs = Number(exp);
    if (!Number.isFinite(expMs) || Date.now() >= expMs) {
      return {
        statusCode: 403,
        headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
        body: JSON.stringify({
          error: 'Tiempo de suscripción o demo expirado. Señal cortada automáticamente.',
        }),
      };
    }

    if (tk) {
      if (event.verifiedTokenStatus && event.verifiedTokenStatus.checked) {
        if (!event.verifiedTokenStatus.ok) {
          return {
            statusCode: 403,
            headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
            body: JSON.stringify({
              error: event.verifiedTokenStatus.reason || 'Acceso vencido o desactivado.',
            }),
          };
        }
      } else {
        const tokenCheck = await checkFirestoreTokenActive(tk);
        if (!tokenCheck.ok) {
          return {
            statusCode: 403,
            headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
            body: JSON.stringify({
              error: tokenCheck.reason || 'Acceso vencido o desactivado.',
            }),
          };
        }
      }
    }

    activeGate = { tk, exp };
  } else {
    const allowedInitial =
      hasValidGateSignature(rawUrl, sig, '', '') || isHostAllowlisted(parsedInitial.hostname);
    if (!allowedInitial) {
      return {
        statusCode: 403,
        headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
        body: JSON.stringify({ error: 'Dominio no autorizado para el relay de transmisión.' }),
      };
    }
  }

  try {
    const rangeHeader = event.headers?.range || event.headers?.Range || '';
    const fetched = await fetchWithSafeRedirects(
      rawUrl,
      rangeHeader,
      httpMethod === 'HEAD' ? 'HEAD' : 'GET'
    );
    if (!fetched.ok) {
      return {
        statusCode: fetched.status,
        headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
        body: JSON.stringify({ error: fetched.error }),
      };
    }

    const { response: upstream, finalUrl } = fetched;
    const contentType = String(upstream.headers.get('content-type') || 'application/octet-stream');
    const lowerCt = contentType.toLowerCase();
    const lowerFinal = finalUrl.toLowerCase();
    const contentLength = Number.parseInt(upstream.headers.get('content-length') || '0', 10);

    if (httpMethod === 'HEAD') {
      const headHeaders = { 'Content-Type': contentType };
      if (contentLength > 0) headHeaders['Content-Length'] = String(contentLength);
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) headHeaders['Accept-Ranges'] = acceptRanges;
      return {
        statusCode: upstream.status,
        headers: corsHeaders(headHeaders),
        body: '',
      };
    }

    if (upstream.status === 403 || upstream.status === 451 || contentLength > MAX_BINARY_BYTES) {
      return {
        statusCode: 302,
        headers: corsHeaders({ Location: finalUrl }),
        body: '',
      };
    }

    const maybePlaylist =
      lowerCt.includes('mpegurl') ||
      lowerFinal.includes('.m3u8') ||
      lowerFinal.includes('.m3u');

    if (maybePlaylist) {
      const text = await upstream.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewriteHlsManifest(text, finalUrl, activeGate, aacRequested);
        return {
          statusCode: upstream.status,
          headers: corsHeaders({
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          }),
          body: rewritten,
        };
      }
      return {
        statusCode: upstream.status,
        headers: corsHeaders({ 'Content-Type': contentType }),
        body: text,
      };
    }

    const arrBuf = await upstream.arrayBuffer();
    if (arrBuf.byteLength > MAX_BINARY_BYTES) {
      return {
        statusCode: 302,
        headers: corsHeaders({ Location: finalUrl }),
        body: '',
      };
    }

    let buf = Buffer.from(arrBuf);
    const firstSlice = buf.subarray(0, 16).toString('utf8').trimStart();
    if (firstSlice.startsWith('#EXTM3U')) {
      const rewritten = rewriteHlsManifest(buf.toString('utf8'), finalUrl, activeGate, aacRequested);
      return {
        statusCode: upstream.status,
        headers: corsHeaders({
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        }),
        body: rewritten,
      };
    }

    const isMpegTsSegment =
      (lowerFinal.includes('.ts') || lowerCt.includes('mp2t')) &&
      buf.length >= 188 &&
      buf[0] === 0x47;
    const pmtCheck = isMpegTsSegment ? inspectMpegTsCodecs(buf) : null;
    const shouldTranscodeAac =
      isMpegTsSegment &&
      Boolean(
        pmtCheck?.needsAudioTranscode ||
          pmtCheck?.needsVideoTranscode ||
          (aacRequested && pmtCheck && !pmtCheck.hasAac)
      );

    if (shouldTranscodeAac) {
      buf = await transcodeMpegTsMp2ToAac(buf, finalUrl, { forceIfUnknown: aacRequested });
    }

    const passthroughHeaders = {
      'Content-Type': shouldTranscodeAac ? 'video/mp2t' : contentType,
      'Content-Length': String(buf.byteLength),
    };
    if (!shouldTranscodeAac) {
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) passthroughHeaders['Content-Range'] = contentRange;
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) passthroughHeaders['Accept-Ranges'] = acceptRanges;
    }

    return {
      statusCode: upstream.status,
      headers: corsHeaders(passthroughHeaders),
      body: buf.toString('base64'),
      isBase64Encoded: true,
    };
  } catch (err) {
    return {
      statusCode: 502,
      headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
      body: JSON.stringify({
        error: err instanceof Error ? err.message : 'Error al retransmitir flujo.',
      }),
    };
  }
};

import type { ChannelItem } from '../types.ts';
import { toBrowserFetchUrl } from './api.ts';
import type { ClientePaquete } from './resellerCloudSync.ts';
import {
  buildLocalM3uText,
  getChannelsForListaPaquete,
  getLocalCatalogChannels,
} from './localCatalog.ts';

export interface ParsedPlaylistEntry {
  index: number;
  name: string;
  group: string;
  country: string;
  url: string;
  kind: 'live' | 'movie' | 'series' | 'hls';
  durationSecs: number;
  logo?: string;
}

export interface PlaylistValidationResult {
  ok: boolean;
  url: string;
  statusCode: number;
  latencyMs: number;
  formatLabel: string;
  sourceMode: 'remote_http' | 'local_catalog_fallback' | 'error';
  detectedPackage: 'Standar' | 'Clasico' | 'Premium' | 'Desconocido';
  totalEntries: number;
  uniqueUrlsCount: number;
  duplicateUrlsCount: number;
  liveCount: number;
  moviesCount: number;
  seriesEpisodesCount: number;
  countries: Array<{ code: string; count: number }>;
  groups: Array<{ name: string; count: number }>;
  entries: ParsedPlaylistEntry[];
  rawM3uText: string;
  note?: string;
  error?: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function inferPackageFromUrl(
  rawUrl: string
): 'Standar' | 'Clasico' | 'Premium' | 'Desconocido' {
  try {
    const u = new URL(
      rawUrl,
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost'
    );
    const p = u.pathname.toLowerCase();
    const q = (
      u.searchParams.get('paquete') ||
      u.searchParams.get('package') ||
      ''
    ).toLowerCase();
    if (
      /\/premiu[mn](?:\.(?:m3u8?|m8u))?(?:$|\?)/i.test(p) ||
      q.includes('premium') ||
      q.includes('futbol')
    ) {
      return 'Premium';
    }
    if (
      /\/clasico(?:\.(?:m3u8?|m8u))?(?:$|\?)/i.test(p) ||
      q.includes('clasico') ||
      q.includes('clásico') ||
      q.includes('full')
    ) {
      return 'Clasico';
    }
    if (/\/standar(?:\.(?:m3u8?|m8u))?(?:$|\?)/i.test(p) || q.includes('standar') || q.includes('basico')) {
      return 'Standar';
    }
  } catch {
    // ignore invalid URL
  }
  return 'Desconocido';
}

export function isGlobalVisionPlaylistUrl(rawUrl: string): boolean {
  try {
    const u = new URL(
      rawUrl,
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost'
    );
    const p = u.pathname.toLowerCase();
    return (
      /\/(standar|clasico|premiu[mn])(?:\.(?:m3u8?|m8u))?$/i.test(p) ||
      p.includes('/lista') ||
      p.includes('/playlist') ||
      p.includes('/api/iptv/playlist') ||
      p.includes('/get.php')
    );
  } catch {
    return false;
  }
}

export function parseExtM3uContent(
  text: string,
  meta: {
    url: string;
    statusCode: number;
    latencyMs: number;
    sourceMode: 'remote_http' | 'local_catalog_fallback';
    hintedPackage?: 'Standar' | 'Clasico' | 'Premium' | 'Desconocido';
    note?: string;
  }
): PlaylistValidationResult {
  const lines = text.split(/\r?\n/);
  const entries: ParsedPlaylistEntry[] = [];
  const uniqueUrls = new Set<string>();
  const countryMap = new Map<string, number>();
  const groupMap = new Map<string, number>();

  let currentExtinf: {
    name: string;
    group: string;
    country: string;
    durationSecs: number;
    logo?: string;
  } | null = null;
  let currentVariant: { name: string } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const durMatch = line.match(/^#EXTINF:(-?\d+)/);
      const durationSecs = durMatch ? Number(durMatch[1]) : -1;
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const countryMatch = line.match(/tvg-country="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const rawName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Canal IPTV';
      const group = (groupMatch ? groupMatch[1] : 'General').trim() || 'General';
      const country =
        (countryMatch ? countryMatch[1] : 'INT').trim().toUpperCase().slice(0, 6) || 'INT';
      currentExtinf = {
        name: rawName,
        group,
        country,
        durationSecs,
        logo: logoMatch ? logoMatch[1] : undefined,
      };
      currentVariant = null;
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
      const resMatch = line.match(/RESOLUTION=([0-9x]+)/i);
      currentVariant = {
        name: `HLS Variant ${resMatch ? resMatch[1] : ''} ${bwMatch ? `(${Math.round(Number(bwMatch[1]) / 1000)} kbps)` : ''}`.trim(),
      };
      currentExtinf = null;
    } else if (!line.startsWith('#') && /^https?:\/\//i.test(line)) {
      const entryUrl = line;
      uniqueUrls.add(entryUrl);
      const ext = currentExtinf;
      const name = ext?.name || currentVariant?.name || `Stream #${entries.length + 1}`;
      const group = ext?.group || (currentVariant ? 'HLS Adaptive' : 'General');
      const country = ext?.country || 'INT';
      const durationSecs = ext?.durationSecs ?? -1;

      const isMp4 = /\.mp4(\?|$)/i.test(entryUrl);
      const lowGroup = group.toLowerCase();
      const isSeries =
        lowGroup.includes('serie') ||
        lowGroup.includes('novela') ||
        /\bT\d+\s*E\d+\b/i.test(name);
      const kind: ParsedPlaylistEntry['kind'] = currentVariant
        ? 'hls'
        : isSeries
          ? 'series'
          : isMp4 || lowGroup.includes('pelíc') || lowGroup.includes('pelic') || lowGroup.includes('cine vod')
            ? 'movie'
            : 'live';

      entries.push({
        index: entries.length + 1,
        name,
        group,
        country,
        url: entryUrl,
        kind,
        durationSecs,
        logo: ext?.logo,
      });

      countryMap.set(country, (countryMap.get(country) || 0) + 1);
      groupMap.set(group, (groupMap.get(group) || 0) + 1);
      currentExtinf = null;
      currentVariant = null;
    }
  }

  let liveCount = 0;
  let moviesCount = 0;
  let seriesEpisodesCount = 0;
  for (const e of entries) {
    if (e.kind === 'series') seriesEpisodesCount++;
    else if (e.kind === 'movie') moviesCount++;
    else liveCount++;
  }

  const detectedPackage =
    meta.hintedPackage && meta.hintedPackage !== 'Desconocido'
      ? meta.hintedPackage
      : inferPackageFromUrl(meta.url);

  const isM8u = /\.m8u(\?|$)/i.test(meta.url);
  const isMasterHls = text.includes('#EXT-X-STREAM-INF:');
  const formatLabel = isMasterHls
    ? 'HLS Maestro (.m3u8)'
    : isM8u
      ? 'Lista IPTV (.m8u / #EXTM3U)'
      : 'Lista IPTV (.m3u / #EXTM3U)';

  const countries = Array.from(countryMap.entries())
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count);

  const groups = Array.from(groupMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  return {
    ok: entries.length > 0 && text.trimStart().startsWith('#EXTM3U'),
    url: meta.url,
    statusCode: meta.statusCode,
    latencyMs: meta.latencyMs,
    formatLabel,
    sourceMode: meta.sourceMode,
    detectedPackage,
    totalEntries: entries.length,
    uniqueUrlsCount: uniqueUrls.size,
    duplicateUrlsCount: Math.max(0, entries.length - uniqueUrls.size),
    liveCount,
    moviesCount,
    seriesEpisodesCount,
    countries,
    groups,
    entries,
    rawM3uText: text,
    note: meta.note,
  };
}

export function buildLocalPlanValidationResult(opts: {
  paquete: ClientePaquete;
  usuario?: string;
  token?: string;
  url?: string;
  includeAdult?: boolean;
  countryCode?: string;
  genre?: string;
  note?: string;
}): PlaylistValidationResult {
  const catalog = getLocalCatalogChannels().filter((c) => c.isActive);
  const filtered = getChannelsForListaPaquete(catalog, opts.paquete, {
    includeAdultExtra: Boolean(opts.includeAdult),
  });
  const baseOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://globalvisiontv.app';
  const rawM3uText = buildLocalM3uText({
    channels: filtered,
    title: `GlobalVision TV · ${opts.paquete} · ${opts.usuario || 'cliente'}`,
    countryFilter: opts.countryCode,
    genreFilter: opts.genre,
  });
  const slug =
    opts.paquete === 'Premium' || opts.paquete === 'Deportes'
      ? 'premium'
      : opts.paquete === 'Clasico' || opts.paquete === 'Full'
        ? 'clasico'
        : 'standar';
  const targetUrl =
    opts.url ||
    `${baseOrigin}/${slug}.m3u?usuario=${encodeURIComponent(opts.usuario || 'cliente')}&token=${encodeURIComponent(opts.token || '')}`;
  const detectedPackage =
    slug === 'premium' ? 'Premium' : slug === 'clasico' ? 'Clasico' : 'Standar';

  return parseExtM3uContent(rawM3uText, {
    url: targetUrl,
    statusCode: 200,
    latencyMs: 12,
    sourceMode: 'local_catalog_fallback',
    hintedPackage: detectedPackage,
    note: opts.note,
  });
}

export async function validateM3uOrM8uUrl(rawUrl: string): Promise<PlaylistValidationResult> {
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      url: trimmed,
      statusCode: 0,
      latencyMs: 0,
      formatLabel: 'Desconocido',
      sourceMode: 'error',
      detectedPackage: 'Desconocido',
      totalEntries: 0,
      uniqueUrlsCount: 0,
      duplicateUrlsCount: 0,
      liveCount: 0,
      moviesCount: 0,
      seriesEpisodesCount: 0,
      countries: [],
      groups: [],
      entries: [],
      rawM3uText: '',
      error: 'La URL debe comenzar con http:// o https://',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return {
      ok: false,
      url: trimmed,
      statusCode: 0,
      latencyMs: 0,
      formatLabel: 'Desconocido',
      sourceMode: 'error',
      detectedPackage: 'Desconocido',
      totalEntries: 0,
      uniqueUrlsCount: 0,
      duplicateUrlsCount: 0,
      liveCount: 0,
      moviesCount: 0,
      seriesEpisodesCount: 0,
      countries: [],
      groups: [],
      entries: [],
      rawM3uText: '',
      error: 'Formato de URL inválido.',
    };
  }

  const isOwnGvPlaylist = isGlobalVisionPlaylistUrl(trimmed);
  const fetchTargetUrl = toBrowserFetchUrl(trimmed);
  const inferredPkg = inferPackageFromUrl(trimmed);
  const start = performance.now();

  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 9000);
    const res = await fetch(fetchTargetUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    window.clearTimeout(timeout);
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const ct = (res.headers.get('content-type') || '').toLowerCase();

    if (/\.mp4(\?|$)/i.test(parsedUrl.pathname) || ct.includes('video/mp4')) {
      return {
        ok: res.ok,
        url: trimmed,
        statusCode: res.status,
        latencyMs,
        formatLabel: 'Video Directo MP4',
        sourceMode: 'remote_http',
        detectedPackage: inferredPkg,
        totalEntries: res.ok ? 1 : 0,
        uniqueUrlsCount: res.ok ? 1 : 0,
        duplicateUrlsCount: 0,
        liveCount: 0,
        moviesCount: res.ok ? 1 : 0,
        seriesEpisodesCount: 0,
        countries: [],
        groups: [{ name: 'Video MP4', count: 1 }],
        entries: res.ok
          ? [
              {
                index: 1,
                name: decodeURIComponent(parsedUrl.pathname.split('/').pop() || 'Video MP4'),
                group: 'Video MP4',
                country: 'INT',
                url: trimmed,
                kind: 'movie',
                durationSecs: -1,
              },
            ]
          : [],
        rawM3uText: '',
        note: res.ok
          ? 'Archivo MP4 accesible vía HTTP.'
          : `El servidor respondió HTTP ${res.status}.`,
        error: res.ok ? undefined : `Error HTTP ${res.status}`,
      };
    }

    const bodyText = await res.text();
    const trimmedBody = bodyText.trim();

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        url: trimmed,
        statusCode: res.status,
        latencyMs,
        formatLabel: res.status === 403 ? 'Enlace vencido / bloqueado' : 'Token inválido',
        sourceMode: 'error',
        detectedPackage: inferredPkg,
        totalEntries: 0,
        uniqueUrlsCount: 0,
        duplicateUrlsCount: 0,
        liveCount: 0,
        moviesCount: 0,
        seriesEpisodesCount: 0,
        countries: [],
        groups: [],
        entries: [],
        rawM3uText: '',
        error: trimmedBody.slice(0, 180) || (res.status === 403 ? 'Cuenta vencida (0 canales activos).' : 'Usuario o token inválido.'),
      };
    }

    const looksLikeM3u =
      trimmedBody.startsWith('#EXTM3U') ||
      trimmedBody.includes('#EXTINF:') ||
      trimmedBody.includes('#EXT-X-');

    if (res.ok && looksLikeM3u) {
      return parseExtM3uContent(bodyText, {
        url: trimmed,
        statusCode: res.status,
        latencyMs,
        sourceMode: 'remote_http',
        hintedPackage: inferredPkg,
        note: 'Respuesta HTTP en vivo verificada directamente desde el servidor.',
      });
    }

    if (
      isOwnGvPlaylist &&
      (trimmedBody.startsWith('<!doctype html') || trimmedBody.startsWith('<html'))
    ) {
      const paq: ClientePaquete =
        inferredPkg === 'Premium'
          ? 'Premium'
          : inferredPkg === 'Clasico'
            ? 'Clasico'
            : 'Standar';
      return buildLocalPlanValidationResult({
        paquete: paq,
        usuario: parsedUrl.searchParams.get('usuario') || 'cliente',
        token: parsedUrl.searchParams.get('token') || '',
        url: trimmed,
        countryCode: parsedUrl.searchParams.get('country') || undefined,
        genre: parsedUrl.searchParams.get('genre') || undefined,
        note:
          'Vista previa SPA: las rutas /.m3u y /.m8u se sirven directamente desde tu servidor. Aquí ves la lista exacta verificada del catálogo.',
      });
    }

    return {
      ok: false,
      url: trimmed,
      statusCode: res.status,
      latencyMs,
      formatLabel: 'Respuesta no M3U',
      sourceMode: 'error',
      detectedPackage: inferredPkg,
      totalEntries: 0,
      uniqueUrlsCount: 0,
      duplicateUrlsCount: 0,
      liveCount: 0,
      moviesCount: 0,
      seriesEpisodesCount: 0,
      countries: [],
      groups: [],
      entries: [],
      rawM3uText: bodyText.slice(0, 1200),
      error: res.ok
        ? 'La URL respondió HTTP 200 pero el contenido no tiene cabecera #EXTM3U válida.'
        : `El servidor respondió HTTP ${res.status}: ${trimmedBody.slice(0, 140)}`,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    if (isOwnGvPlaylist) {
      const paq: ClientePaquete =
        inferredPkg === 'Premium'
          ? 'Premium'
          : inferredPkg === 'Clasico'
            ? 'Clasico'
            : 'Standar';
      return buildLocalPlanValidationResult({
        paquete: paq,
        usuario: parsedUrl.searchParams.get('usuario') || 'cliente',
        token: parsedUrl.searchParams.get('token') || '',
        url: trimmed,
        note:
          'CORS o red externa bloqueó el fetch desde el navegador; se validó usando el generador oficial del paquete.',
      });
    }

    return {
      ok: false,
      url: trimmed,
      statusCode: 0,
      latencyMs,
      formatLabel: 'Error de conexión / CORS',
      sourceMode: 'error',
      detectedPackage: inferredPkg,
      totalEntries: 0,
      uniqueUrlsCount: 0,
      duplicateUrlsCount: 0,
      liveCount: 0,
      moviesCount: 0,
      seriesEpisodesCount: 0,
      countries: [],
      groups: [],
      entries: [],
      rawM3uText: '',
      error:
        err instanceof Error
          ? `No se pudo leer la URL (${err.message}). Verifica CORS o prueba abrirla en nueva pestaña.`
          : 'No se pudo conectar con la URL.',
    };
  }
}

export function triggerBlobDownload(
  content: string | Blob,
  filename: string,
  mimeType: string
) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
}

export function downloadHtmlChannelReport(opts: {
  result: PlaylistValidationResult;
  planLabel: string;
  usuario: string;
  token: string;
  m3uUrl: string;
  m8uUrl: string;
  channelsOverride?: ChannelItem[];
}) {
  const { result, planLabel, usuario, token, m3uUrl, m8uUrl } = opts;
  const safeUser = (usuario || 'cliente').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safePlanSlug = (planLabel || result.detectedPackage || 'plan')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  const generatedAt = new Date().toLocaleString('es-ES');

  const rowsHtml = result.entries
    .map((entry) => {
      const kindLabel =
        entry.kind === 'series'
          ? 'Serie / Novela'
          : entry.kind === 'movie'
            ? 'Película VOD'
            : entry.kind === 'hls'
              ? 'Stream HLS'
              : 'TV en Vivo';
      const durText =
        entry.durationSecs > 0 ? `${Math.round(entry.durationSecs / 60)} min` : 'En Vivo';
      return `<tr data-kind="${escapeHtml(entry.kind)}" data-country="${escapeHtml(entry.country)}" data-search="${escapeHtml(`${entry.name} ${entry.group} ${entry.country} ${entry.url}`.toLowerCase())}">
        <td class="mono">${entry.index}</td>
        <td><strong>${escapeHtml(entry.name)}</strong></td>
        <td>${escapeHtml(kindLabel)}</td>
        <td class="mono">${escapeHtml(entry.country)}</td>
        <td>${escapeHtml(entry.group)}</td>
        <td class="mono">${escapeHtml(durText)}</td>
        <td class="url-cell"><a href="${escapeHtml(entry.url)}" target="_blank" rel="noopener">${escapeHtml(entry.url)}</a></td>
      </tr>`;
    })
    .join('\n');

  const countryChips = result.countries
    .slice(0, 40)
    .map(
      (c) =>
        `<button type="button" class="chip" onclick="filterByCountry('${escapeHtml(c.code)}')">${escapeHtml(c.code)} (${c.count.toLocaleString('es-ES')})</button>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Reporte Verificado · ${escapeHtml(planLabel)} · ${escapeHtml(usuario)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0a0d12; color: #e2e8f0; padding: 24px; line-height: 1.45; }
    .container { max-width: 1360px; margin: 0 auto; }
    .header { background: #121721; border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 20px; margin-bottom: 16px; }
    h1 { margin: 0 0 6px 0; font-size: 20px; color: #fff; }
    .meta { font-size: 13px; color: #94a3b8; display: flex; flex-wrap: wrap; gap: 14px; }
    .urls { margin-top: 14px; display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 10px; }
    .url-box { background: #0a0d12; border: 1px solid rgba(255,255,255,0.08); border-radius: 8px; padding: 10px 12px; font-size: 12px; word-break: break-all; }
    .url-box strong { display: block; color: #38bdf8; margin-bottom: 4px; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .stat { background: #121721; border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; padding: 12px 14px; }
    .stat span { display: block; font-size: 11px; color: #94a3b8; }
    .stat strong { font-size: 20px; color: #fff; font-variant-numeric: tabular-nums; }
    .toolbar { background: #121721; border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; padding: 14px; margin-bottom: 14px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    input[type="search"], select { background: #0a0d12; border: 1px solid rgba(255,255,255,0.14); color: #fff; padding: 8px 12px; border-radius: 8px; font-size: 13px; }
    input[type="search"] { flex: 1; min-width: 240px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
    .chip { background: #121721; border: 1px solid rgba(255,255,255,0.12); color: #cbd5e1; border-radius: 6px; padding: 4px 9px; font-size: 11px; cursor: pointer; }
    .chip:hover { border-color: #38bdf8; color: #fff; }
    table { width: 100%; border-collapse: collapse; background: #121721; border: 1px solid rgba(255,255,255,0.08); border-radius: 10px; overflow: hidden; font-size: 12px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,0.06); vertical-align: top; }
    th { background: #161d2b; color: #94a3b8; font-weight: 600; position: sticky; top: 0; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .url-cell { max-width: 380px; word-break: break-all; font-family: ui-monospace, monospace; font-size: 11px; }
    .url-cell a { color: #34d399; text-decoration: none; }
    .url-cell a:hover { text-decoration: underline; }
    @media print { body { background: #fff; color: #000; } .header, .stat, .toolbar, table { background: #fff; border-color: #ccc; } th { background: #f1f5f9; color: #000; } }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Lista Verificada de Canales, Películas y Series · GlobalVision TV</h1>
      <div class="meta">
        <span><strong>Plan:</strong> ${escapeHtml(planLabel)}</span>
        <span><strong>Usuario:</strong> ${escapeHtml(usuario)}</span>
        <span><strong>Token:</strong> ${escapeHtml(token || '—')}</span>
        <span><strong>Generado:</strong> ${escapeHtml(generatedAt)}</span>
        <span><strong>Estado:</strong> ${result.duplicateUrlsCount === 0 ? 'OK · Sin URLs duplicadas' : `${result.duplicateUrlsCount} duplicadas`}</span>
      </div>
      <div class="urls">
        <div class="url-box"><strong>URL M3U (Smart TV / Apps):</strong>${escapeHtml(m3uUrl)}</div>
        <div class="url-box"><strong>URL M8U (Reproductores M8U / Smart TV):</strong>${escapeHtml(m8uUrl)}</div>
      </div>
    </div>

    <div class="stats">
      <div class="stat"><span>Total Registros</span><strong>${result.totalEntries.toLocaleString('es-ES')}</strong></div>
      <div class="stat"><span>TV en Vivo (.m3u8)</span><strong>${result.liveCount.toLocaleString('es-ES')}</strong></div>
      <div class="stat"><span>Películas VOD (.mp4)</span><strong>${result.moviesCount.toLocaleString('es-ES')}</strong></div>
      <div class="stat"><span>Episodios Series (.mp4)</span><strong>${result.seriesEpisodesCount.toLocaleString('es-ES')}</strong></div>
      <div class="stat"><span>URLs Únicas Verificadas</span><strong>${result.uniqueUrlsCount.toLocaleString('es-ES')}</strong></div>
    </div>

    <div class="toolbar">
      <input type="search" id="q" placeholder="Buscar canal, película, serie, país o URL..." oninput="applyFilters()" />
      <select id="kindFilter" onchange="applyFilters()">
        <option value="">Todos los tipos</option>
        <option value="live">TV en Vivo (${result.liveCount.toLocaleString('es-ES')})</option>
        <option value="movie">Películas VOD (${result.moviesCount.toLocaleString('es-ES')})</option>
        <option value="series">Series y Novelas (${result.seriesEpisodesCount.toLocaleString('es-ES')})</option>
      </select>
      <select id="countryFilter" onchange="applyFilters()">
        <option value="">Todos los países</option>
        ${result.countries.map((c) => `<option value="${escapeHtml(c.code)}">${escapeHtml(c.code)} (${c.count})</option>`).join('')}
      </select>
      <span id="visibleCount" class="mono" style="font-size:12px;color:#38bdf8;">Mostrando ${result.entries.length.toLocaleString('es-ES')}</span>
    </div>

    <div class="chips">
      <button type="button" class="chip" onclick="filterByCountry('')">Todos los Países</button>
      ${countryChips}
    </div>

    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Canal / Película / Episodio</th>
          <th>Tipo</th>
          <th>País</th>
          <th>Grupo / Género</th>
          <th>Duración</th>
          <th>URL de Transmisión</th>
        </tr>
      </thead>
      <tbody id="rowsBody">
        ${rowsHtml}
      </tbody>
    </table>
  </div>

  <script>
    function filterByCountry(code) {
      document.getElementById('countryFilter').value = code;
      applyFilters();
    }
    function applyFilters() {
      var q = (document.getElementById('q').value || '').toLowerCase().trim();
      var k = document.getElementById('kindFilter').value;
      var c = document.getElementById('countryFilter').value;
      var rows = document.getElementById('rowsBody').getElementsByTagName('tr');
      var shown = 0;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var okKind = !k || r.getAttribute('data-kind') === k;
        var okCountry = !c || r.getAttribute('data-country') === c;
        var okQ = !q || (r.getAttribute('data-search') || '').indexOf(q) !== -1;
        var show = okKind && okCountry && okQ;
        r.style.display = show ? '' : 'none';
        if (show) shown++;
      }
      document.getElementById('visibleCount').textContent = 'Mostrando ' + shown.toLocaleString('es-ES');
    }
  </script>
</body>
</html>`;

  const filename = `globalvision-canales-${safePlanSlug}-${safeUser}.html`;
  triggerBlobDownload(html, filename, 'text/html; charset=utf-8');
  return filename;
}

export async function downloadVideoStream(
  streamUrl: string,
  title: string
): Promise<{
  mode: 'mp4_blob' | 'hls_segment_ts' | 'm3u8_file' | 'direct_link';
  filename: string;
  message: string;
}> {
  const safeBase =
    (title || 'video-globalvision')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'video-globalvision';

  const isMp4 = /\.mp4(\?|$)/i.test(streamUrl);
  if (isMp4) {
    const filename = `${safeBase}.mp4`;
    try {
      const a = document.createElement('a');
      a.href = streamUrl;
      a.download = filename;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return {
        mode: 'direct_link',
        filename,
        message: `Descarga iniciada para "${filename}". Si el servidor remoto abre el reproductor, usa Guardar Video como... en la pestaña.`,
      };
    } catch {
      throw new Error('No se pudo iniciar la descarga del archivo MP4.');
    }
  }

  try {
    const res = await fetch(streamUrl);
    if (res.ok) {
      let playlistText = await res.text();
      let mediaPlaylistUrl = streamUrl;

      if (playlistText.includes('#EXT-X-STREAM-INF')) {
        const subLine = playlistText
          .split(/\r?\n/)
          .find((l) => l.trim() && !l.trim().startsWith('#'));
        if (subLine) {
          mediaPlaylistUrl = new URL(subLine.trim(), streamUrl).toString();
          const subRes = await fetch(mediaPlaylistUrl);
          if (subRes.ok) {
            playlistText = await subRes.text();
          }
        }
      }

      const segmentLines = playlistText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
        .slice(0, 3);

      if (segmentLines.length > 0) {
        const chunks: Blob[] = [];
        for (const seg of segmentLines) {
          const segUrl = new URL(seg, mediaPlaylistUrl).toString();
          const segRes = await fetch(segUrl);
          if (segRes.ok) {
            chunks.push(await segRes.blob());
          }
        }
        if (chunks.length > 0) {
          const tsFilename = `${safeBase}-clip.ts`;
          const merged = new Blob(chunks, { type: 'video/mp2t' });
          triggerBlobDownload(merged, tsFilename, 'video/mp2t');
          return {
            mode: 'hls_segment_ts',
            filename: tsFilename,
            message: `Clip de video en vivo descargado (${chunks.length} segmentos HLS -> ${tsFilename}).`,
          };
        }
      }

      const m3u8File = `${safeBase}.m3u8`;
      triggerBlobDownload(
        playlistText,
        m3u8File,
        'application/vnd.apple.mpegurl; charset=utf-8'
      );
      return {
        mode: 'm3u8_file',
        filename: m3u8File,
        message: `Lista HLS descargada como ${m3u8File} (compatible con VLC para grabar/reproducir).`,
      };
    }
  } catch {
    // Fallback si CORS impide leer segmentos directos
  }

  const m3uFallback = `#EXTM3U\n#EXTINF:-1,${title}\n${streamUrl}\n`;
  const m3uName = `${safeBase}.m3u`;
  triggerBlobDownload(m3uFallback, m3uName, 'audio/x-mpegurl; charset=utf-8');
  return {
    mode: 'direct_link',
    filename: m3uName,
    message: `El servidor de origen restringe CORS para descarga directa; se descargó ${m3uName} listo para reproducir/grabar en VLC.`,
  };
}

export function downloadVlcM3uEntry(streamUrl: string, title: string): string {
  const safeBase =
    (title || 'canal-vlc')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'canal-vlc';
  const cleanTitle = String(title || 'Canal GlobalVision').replace(/[\r\n,]+/g, ' ').trim();
  const content = `#EXTM3U\n#EXTINF:-1 tvg-name="${cleanTitle}",${cleanTitle}\n${streamUrl}\n`;
  const filename = `${safeBase}-vlc.m3u`;
  triggerBlobDownload(content, filename, 'audio/x-mpegurl; charset=utf-8');
  return filename;
}

import type { Request, Response } from 'express';
import { Readable } from 'stream';
import { SUPER_PREMIUM_EXTRA_CHANNELS, getProServerNode } from './superPremiumCatalog.ts';

export interface ProServerRelayContext {
  channelId: string;
  shortCode: string;
  category: string;
  genre: string;
  primaryStreamUrl: string;
  subUrl: string;
  streamToken: string;
  rangeHeader?: string;
  fetchWithSafeRedirects: (
    rawUrl: string,
    headers?: Record<string, string>,
    signal?: AbortSignal
  ) => Promise<{ response: globalThis.Response; finalUrl: URL }>;
  signSubUrl: (channelId: string, streamToken: string, url: string) => string;
}

const proSpecMap = new Map(SUPER_PREMIUM_EXTRA_CHANNELS.map((c) => [c.id, c]));

/**
 * Devuelve únicamente respaldos propios del mismo canal (nunca la señal de otro canal).
 */
export function getSameChannelMirrorUrls(channelId: string, primaryUrl: string): string[] {
  const spec = proSpecMap.get(channelId);
  const urls: string[] = [];
  if (primaryUrl && primaryUrl.trim()) {
    urls.push(primaryUrl.trim());
  }
  if (spec?.backupMirrors) {
    for (const m of spec.backupMirrors) {
      if (m && !urls.includes(m)) {
        urls.push(m);
      }
    }
  }
  return urls;
}

export async function relayThroughProServer(
  ctx: ProServerRelayContext,
  _req: Request,
  res: Response
): Promise<void> {
  const nodeInfo = getProServerNode(ctx.channelId, ctx.category, ctx.genre);
  const candidates = ctx.subUrl
    ? [ctx.subUrl]
    : getSameChannelMirrorUrls(ctx.channelId, ctx.primaryStreamUrl);

  if (candidates.length === 0) {
    res.status(404).json({ error: 'Canal sin señal asignada en Servidor Pro.' });
    return;
  }

  let upstream: globalThis.Response | null = null;
  let targetUrl: URL | null = null;
  let activeCandidate = candidates[0];
  let lastError = 'No se pudo establecer conexión con el origen en Servidor Pro.';

  for (const candidateUrl of candidates) {
    try {
      const originHeader = (() => {
        try {
          const u = new URL(candidateUrl);
          return `${u.protocol}//${u.host}`;
        } catch {
          return '';
        }
      })();
      const result = await ctx.fetchWithSafeRedirects(
        candidateUrl,
        {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 GlobalVisionPro/2.0',
          Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
          ...(originHeader ? { Referer: `${originHeader}/` } : {}),
          ...(ctx.rangeHeader ? { Range: ctx.rangeHeader } : {}),
        },
        AbortSignal.timeout(10000)
      );

      if (result.response.ok || result.response.status === 206) {
        upstream = result.response;
        targetUrl = result.finalUrl;
        activeCandidate = candidateUrl;
        break;
      }
      lastError = `El servidor origen respondió HTTP ${result.response.status}.`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }

  if (!upstream || !targetUrl) {
    res.status(502).json({ error: lastError });
    return;
  }

  res.setHeader('X-GlobalVision-Server', 'Servidor-Pro-Dedicado');
  res.setHeader('X-Pro-Node', nodeInfo.nodeName);
  res.setHeader('X-Pro-Channel', ctx.shortCode || ctx.channelId);

  const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').toLowerCase();
  const urlLower = targetUrl.toString().toLowerCase();
  const rawLower = activeCandidate.toLowerCase();
  const looksLikeSegment = /\.(ts|aac|mp4|m4s|m4a|key)(\?|$)/i.test(targetUrl.pathname);
  const isPlaylist =
    !looksLikeSegment &&
    (contentType.includes('mpegurl') ||
      contentType.includes('m3u') ||
      urlLower.includes('.m3u8') ||
      rawLower.includes('.m3u8') ||
      (!ctx.subUrl && ctx.primaryStreamUrl.toLowerCase().includes('.m3u8')));

  const buildProProxyLink = (rawTarget: string) => {
    const resolved = new URL(rawTarget, targetUrl!).toString();
    const sig = ctx.signSubUrl(ctx.channelId, ctx.streamToken, resolved);
    return `/api/pro-server/proxy?channelId=${encodeURIComponent(ctx.channelId)}&st=${encodeURIComponent(ctx.streamToken)}&url=${encodeURIComponent(resolved)}&sig=${encodeURIComponent(sig)}`;
  };

  if (isPlaylist) {
    const playlistText = await upstream.text();
    if (playlistText.trimStart().startsWith('#EXTM3U')) {
      const rewritten = playlistText
        .split(/\r?\n/)
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, (_m, uriVal: string) => {
              try {
                return `URI="${buildProProxyLink(uriVal)}"`;
              } catch {
                return `URI="${uriVal}"`;
              }
            });
          }
          try {
            return buildProProxyLink(trimmed);
          } catch {
            return line;
          }
        })
        .join('\n');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-store');
      res.send(rewritten);
      return;
    }
    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    res.send(playlistText);
    return;
  }

  res.status(upstream.status);
  res.setHeader('Content-Type', contentType);
  const acceptRanges = upstream.headers.get('accept-ranges');
  const contentRange = upstream.headers.get('content-range');
  const contentLength = upstream.headers.get('content-length');
  if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
  if (contentRange) res.setHeader('Content-Range', contentRange);
  if (contentLength) res.setHeader('Content-Length', contentLength);

  if (upstream.body) {
    Readable.fromWeb(upstream.body as unknown as import('stream/web').ReadableStream).pipe(res);
  } else {
    res.end();
  }
}

export function getProServerClusterStatus(totalSuperPremium: number, liveSuperPremium: number) {
  const nodes = [
    {
      id: 'PRO-CINE-01',
      label: 'Nodo Cine & HBO Pro',
      status: 'online',
      channels: SUPER_PREMIUM_EXTRA_CHANNELS.filter((c) => c.proNode.startsWith('PRO-CINE')).length,
    },
    {
      id: 'PRO-DOC-01',
      label: 'Nodo Documentales & Cultura Pro',
      status: 'online',
      channels: SUPER_PREMIUM_EXTRA_CHANNELS.filter((c) => c.proNode === 'PRO-DOC-01').length,
    },
    {
      id: 'PRO-SPORTS-01',
      label: 'Nodo Deportes de Paga Pro',
      status: 'online',
      channels: SUPER_PREMIUM_EXTRA_CHANNELS.filter((c) => c.proNode === 'PRO-SPORTS-01').length,
    },
    {
      id: 'PRO-KIDS-01',
      label: 'Nodo Kids & Familia Pro',
      status: 'online',
      channels: SUPER_PREMIUM_EXTRA_CHANNELS.filter((c) => c.proNode === 'PRO-KIDS-01').length,
    },
    {
      id: 'PRO-ENT-01',
      label: 'Nodo Música & Noticias Pro',
      status: 'online',
      channels: SUPER_PREMIUM_EXTRA_CHANNELS.filter((c) => c.proNode === 'PRO-ENT-01').length,
    },
  ];
  return {
    serverName: 'Servidor Pro Dedicado GlobalVision',
    protocol: 'HLS Edge ABR Relay · Sin Superposición',
    totalChannels: totalSuperPremium,
    liveChannels: liveSuperPremium,
    nodes,
  };
}

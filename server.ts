import crypto from 'crypto';
import dns from 'dns/promises';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import { createServer as createViteServer } from 'vite';

// Disable Vite HMR WebSocket in Cloud Run / AI Studio preview where proxy blocks ws:///@vite/client
if (process.env.K_SERVICE && process.env.DISABLE_HMR === undefined) {
  process.env.DISABLE_HMR = 'true';
}
import {
  ADMIN_EMAIL,
  db,
  expireOverdueDemos,
  expireOverdueServiceAccounts,
  generateIptvCode,
  generateIptvKey,
  getPersistentSessionSecret,
  hashPassword,
  hashToken,
  isAdminEmail,
  syncVerifiedSeedChannels,
  verifyPassword,
} from './src/server/db.ts';
import { isSmtpConfigured, sendRecoveryEmail } from './src/server/mailer.ts';
import { getProServerClusterStatus, getSameChannelMirrorUrls, relayThroughProServer } from './src/server/proServer.ts';
import { getProServerNode } from './src/server/superPremiumCatalog.ts';
import { getWorldPackages, installWorldPackageChannels } from './src/server/worldPackages.ts';
import { UNIVERSAL_DIRECT_CHANNELS } from './src/server/directChannels.mjs';
import { UNIVERSAL_VOD_MOVIES, UNIVERSAL_SERIES_NOVELAS } from './src/server/vodSeriesCatalog.mjs';
import {
  handler as firestoreListaHandler,
  isDeadStreamUrl,
  resolveFirestoreTokenClient,
} from './src/server/firestoreListaHandler.mjs';
import {
  handler as streamGateProxyHandler,
  inspectMpegTsCodecs,
  manifestNeedsAacAudioRewrite,
  signGateUrl,
  transcodeMpegTsMp2ToAac,
} from './src/server/streamGateProxy.mjs';
import {
  COUNTRIES,
  IPTV_SUPPORTED_APPS,
  PLAN_DEFINITIONS,
  RESELLER_CREDIT_PACKS,
  type AccountDeviceScope,
  type ChannelCategory,
  type ChannelItem,
  type DemoDeviceType,
  type IptvDeviceItem,
  type PackageTierTag,
  type PlanTier,
  type PluginItem,
  type ResellerCreditLedgerItem,
  type ResellerCreditOrder,
  type ResellerSummary,
  type SeriesSeason,
  type UserProfile,
} from './src/types.ts';

dotenv.config();

const countryByCode = new Map(COUNTRIES.map((c) => [c.code, c]));

const SESSION_SECRET = getPersistentSessionSecret();
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const STREAM_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'gv_session';

interface DbUserRow {
  id: string;
  email: string;
  recovery_email: string;
  name: string;
  password_hash: string | null;
  auth_provider: 'email' | 'google' | 'both';
  google_uid: string | null;
  role: 'admin' | 'reseller' | 'user';
  service_enabled: number;
  adult_enabled: number;
  super_premium_enabled: number;
  plan_tier: PlanTier;
  requested_plan: PlanTier | null;
  requested_packages: string | null;
  iptv_code: string | null;
  iptv_key: string | null;
  adult_pin_hash: string | null;
  is_demo?: number;
  demo_expires_at?: string | null;
  demo_device_type?: string | null;
  demo_brand?: string | null;
  demo_app?: string | null;
  reseller_slug?: string | null;
  reseller_credits?: number;
  created_by_reseller_id?: string | null;
  service_expires_at?: string | null;
  account_device_scope?: string | null;
  created_at: string;
  last_login_at: string | null;
}

interface DbChannelRow {
  id: string;
  channel_number: number;
  name: string;
  short_code: string;
  country_code: string;
  country_name?: string;
  language?: string;
  genre?: string;
  spanish_translated?: number;
  media_type?: 'live' | 'vod';
  category: ChannelCategory;
  package_tier?: PackageTierTag;
  quality: '10K' | '8K' | '4K' | 'FHD' | 'HD' | 'SD';
  current_program: string;
  next_program: string;
  schedule_time: string;
  accent_color: string;
  logo_url?: string;
  stream_url: string;
  duration_minutes?: number | null;
  duration_label?: string;
  seasons_json?: string;
  is_active: number;
}

interface DbIptvDeviceRow {
  id: string;
  user_id: string;
  device_name: string;
  brand: string;
  app_name: string;
  device_identifier: string;
  filter_genre: string;
  filter_country: string;
  last_sync_at: string | null;
  status: string;
  created_at: string;
}

interface DbPluginRow {
  id: string;
  name: string;
  plugin_type: PluginItem['pluginType'];
  description: string;
  source_url: string;
  enabled: number;
  created_at: string;
}

interface AuthenticatedRequest extends Request {
  user?: DbUserRow;
}

function initFirebaseAdmin() {
  if (getApps().length > 0) return getApp();
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let projectId = '';
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
      projectId = parsed.projectId || '';
    } catch {
      projectId = '';
    }
  }
  return initializeApp(projectId ? { projectId } : {});
}

initFirebaseAdmin();

function normalizePlanTier(plan: string | undefined | null): PlanTier {
  if (plan === 'basico' || plan === 'estandar' || plan === 'full_futbol' || plan === 'vip_total') {
    return plan;
  }
  return 'basico';
}

const FREE_BONUS_GENRES = new Set([
  'Estrenos 2026',
  'Películas Disney Premium',
  'Películas Netflix',
  'Películas Amazon Prime',
  'Películas Universal',
  'Películas en Estreno',
  'Series Narco',
  'Novelas Pasión',
  'Novelas Estelares',
  'Series Tortura y Crimen',
  'Series Depresión y Drama',
  'Series Muertes y Suspenso',
  'Estrenos Acción',
  'Estrenos Comedia',
  'Estrenos Terror',
  'Estrenos Drama',
  'Estrenos Ciencia Ficción',
  'Estrenos Animación',
  'Estrenos Romance',
]);

function isFreeBonusMovieOrSeries(channel: DbChannelRow): boolean {
  if (channel.category === 'adult') return false;
  if (channel.package_tier === 'free_vod') return true;
  if (channel.package_tier === 'intermedio' && channel.media_type !== 'vod') return false;
  if (
    channel.id.startsWith('mov-') ||
    channel.id.startsWith('ser-') ||
    channel.id.startsWith('vod-')
  ) {
    return true;
  }
  return Boolean(channel.genre && FREE_BONUS_GENRES.has(channel.genre));
}

function getRequiredPlanForCategory(category: ChannelCategory): PlanTier {
  if (category === 'open') return 'basico';
  if (category === 'premium' || category === 'mexican_movies') return 'estandar';
  if (category === 'football') return 'full_futbol';
  return 'vip_total';
}

const PLAN_RANK: Record<PlanTier, number> = {
  basico: 0,
  estandar: 1,
  full_futbol: 2,
  vip_total: 3,
};

function canAccessChannelCategory(user: DbUserRow, category: ChannelCategory): boolean {
  if (user.role === 'admin') return true;
  if (category === 'adult') {
    return user.adult_enabled === 1;
  }
  const tier = normalizePlanTier(user.plan_tier);
  return PLAN_DEFINITIONS[tier].categories.includes(category);
}

function getUserAssignedChannelIds(userId: string): Set<string> {
  const rows = db
    .prepare('SELECT channel_id FROM user_channels WHERE user_id = ?')
    .all(userId) as Array<{ channel_id: string }>;
  return new Set(rows.map((r) => r.channel_id));
}

function canUserPlayChannel(
  user: DbUserRow,
  channel: DbChannelRow,
  assignedSet?: Set<string>
): boolean {
  if (user.role === 'admin') return true;
  if (user.service_enabled !== 1) return false;
  if (channel.category === 'adult' && user.adult_enabled !== 1) {
    return false;
  }
  const hasAssigned = assignedSet
    ? assignedSet.has(channel.id)
    : Boolean(
        db
          .prepare('SELECT 1 FROM user_channels WHERE user_id = ? AND channel_id = ?')
          .get(user.id, channel.id)
      );
  return hasAssigned;
}

function parseRequestedPackages(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))
    );
  } catch {
    return [];
  }
}

function getUserActiveChannelsCount(row: DbUserRow): number {
  if (row.role === 'admin') {
    return (
      db.prepare('SELECT COUNT(*) as c FROM channels WHERE is_active = 1').get() as { c: number }
    ).c;
  }
  return (
    db.prepare('SELECT COUNT(*) as c FROM user_channels WHERE user_id = ?').get(row.id) as {
      c: number;
    }
  ).c;
}

function getUserLoadedPackages(row: DbUserRow): Array<{ name: string; channelCount: number }> {
  if (row.role === 'admin') {
    return [
      {
        name: 'Catálogo Completo Administración',
        channelCount: (
          db.prepare('SELECT COUNT(*) as c FROM channels WHERE is_active = 1').get() as {
            c: number;
          }
        ).c,
      },
    ];
  }
  const rows = db
    .prepare(
      `SELECT COALESCE(NULLIF(TRIM(uc.source_label), ''), 'Paquete Activo') AS name,
              COUNT(*) AS channelCount
       FROM user_channels uc
       JOIN channels c ON c.id = uc.channel_id
       WHERE uc.user_id = ? AND c.is_active = 1
       GROUP BY COALESCE(NULLIF(TRIM(uc.source_label), ''), 'Paquete Activo')
       ORDER BY MAX(uc.assigned_at) DESC`
    )
    .all(row.id) as Array<{ name: string; channelCount: number }>;
  return rows;
}

function mapUserProfile(row: DbUserRow): UserProfile {
  const planTier = normalizePlanTier(row.plan_tier);
  return {
    id: row.id,
    email: row.email,
    recoveryEmail: row.recovery_email,
    name: row.name,
    authProvider: row.auth_provider,
    role: row.role,
    serviceEnabled: row.service_enabled === 1,
    adultEnabled: row.adult_enabled === 1,
    superPremiumEnabled:
      row.super_premium_enabled === 1 ||
      row.role === 'admin' ||
      planTier === 'full_futbol' ||
      planTier === 'vip_total',
    planTier,
    requestedPlan: row.requested_plan ? normalizePlanTier(row.requested_plan) : null,
    requestedPackages: parseRequestedPackages(row.requested_packages),
    activeChannelsCount: getUserActiveChannelsCount(row),
    loadedPackages: getUserLoadedPackages(row),
    iptvCode: row.iptv_code || undefined,
    iptvKey: row.iptv_key || undefined,
    hasPin: Boolean(row.adult_pin_hash),
    isDemo: row.is_demo === 1,
    demoExpiresAt: row.demo_expires_at || null,
    demoDeviceType:
      row.demo_device_type === 'phone' || row.demo_device_type === 'tv_box'
        ? row.demo_device_type
        : row.is_demo === 1
          ? 'smart_tv'
          : null,
    demoBrand: row.demo_brand || null,
    demoApp: row.demo_app || null,
    resellerSlug: row.reseller_slug || null,
    resellerCredits: row.reseller_credits ?? 0,
    createdByResellerId: row.created_by_reseller_id || null,
    serviceExpiresAt: row.service_expires_at || null,
    accountDeviceScope:
      row.account_device_scope === 'tv' || row.account_device_scope === 'mobile_pc'
        ? row.account_device_scope
        : null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

function enforceDemoExpirationForUser(user: DbUserRow): DbUserRow {
  if (user.is_demo === 1 && user.service_enabled === 1 && user.demo_expires_at) {
    const expMs = Date.parse(user.demo_expires_at);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET service_enabled = 0,
               adult_enabled = 0,
               super_premium_enabled = 0,
               requested_plan = NULL,
               requested_packages = '[]'
           WHERE id = ?`
        ).run(user.id);
        db.prepare('DELETE FROM user_channels WHERE user_id = ?').run(user.id);
      });
      tx();
      return (db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow) || user;
    }
  }
  if (
    user.role === 'user' &&
    user.is_demo !== 1 &&
    user.service_enabled === 1 &&
    user.service_expires_at
  ) {
    const expMs = Date.parse(user.service_expires_at);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      db.prepare(
        `UPDATE users
         SET service_enabled = 0,
             adult_enabled = 0,
             super_premium_enabled = 0
         WHERE id = ?`
      ).run(user.id);
      return (db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow) || user;
    }
  }
  return user;
}

function parseChannelSeasons(raw: string | null | undefined): SeriesSeason[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SeriesSeason[]) : [];
  } catch {
    return [];
  }
}

function mapChannelRow(
  row: DbChannelRow,
  favoriteIds?: Set<string>,
  user?: DbUserRow,
  assignedIds?: Set<string>
): ChannelItem {
  const allowed = user ? canUserPlayChannel(user, row, assignedIds) : true;
  const cInfo = countryByCode.get(row.country_code as ChannelItem['countryCode']);
  const isFree = isFreeBonusMovieOrSeries(row) || row.package_tier === 'super_premium_extra';
  const proInfo = getProServerNode(row.id, row.category, row.genre);
  const parsedSeasons = allowed ? parseChannelSeasons(row.seasons_json) : [];
  return {
    id: row.id,
    channelNumber: row.channel_number,
    name: row.name,
    shortCode: row.short_code,
    countryCode: row.country_code as ChannelItem['countryCode'],
    countryName: row.country_name || cInfo?.name || (row.country_code === 'INT' ? 'Internacional' : row.country_code),
    region: cInfo?.region || 'Internacional',
    language: row.language || cInfo?.language || 'Español',
    genre:
      row.genre ||
      (row.category === 'football'
        ? 'Fútbol'
        : row.category === 'mexican_movies'
          ? 'Películas / Cable Cine'
          : row.category === 'premium'
            ? 'Premium'
            : row.category === 'adult'
              ? 'Adultos +18'
              : 'Señal Abierta'),
    spanishTranslated: row.spanish_translated !== 0,
    mediaType: row.media_type === 'vod' ? 'vod' : 'live',
    category: row.category,
    packageTier: row.package_tier,
    quality: row.quality,
    currentProgram: row.current_program,
    nextProgram: row.next_program,
    scheduleTime: row.schedule_time,
    accentColor: row.accent_color,
    logoUrl: row.logo_url || '',
    streamUrl: allowed ? row.stream_url : '',
    isActive: row.is_active === 1,
    isFavorite: favoriteIds ? favoriteIds.has(row.id) : false,
    isFreeWithAnyPlan: isFree,
    lockedByPlan: !allowed,
    requiredPlan: isFree ? 'basico' : getRequiredPlanForCategory(row.category),
    proServerNode: proInfo.enabled ? proInfo.nodeName : 'CORE-RELAY',
    durationMinutes: row.duration_minutes ?? undefined,
    durationLabel: row.duration_label || undefined,
    seasons: parsedSeasons.length > 0 ? parsedSeasons : undefined,
  };
}

function mapIptvDeviceRow(row: DbIptvDeviceRow): IptvDeviceItem {
  return {
    id: row.id,
    userId: row.user_id,
    deviceName: row.device_name,
    brand: row.brand,
    appName: row.app_name,
    deviceIdentifier: row.device_identifier,
    filterGenre: row.filter_genre,
    filterCountry: row.filter_country,
    lastSyncAt: row.last_sync_at,
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapPluginRow(row: DbPluginRow): PluginItem {
  return {
    id: row.id,
    name: row.name,
    pluginType: row.plugin_type,
    description: row.description,
    sourceUrl: row.source_url,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
  };
}

function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, exp: Date.now() + SESSION_TTL_MS }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      userId?: string;
      exp?: number;
    };
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed.userId;
  } catch {
    return null;
  }
}

function signStreamToken(userId: string, channelId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, channelId, exp: Date.now() + STREAM_TOKEN_TTL_MS }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyStreamToken(token: string): { userId: string; channelId: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      userId?: string;
      channelId?: string;
      exp?: number;
    };
    if (!parsed.userId || !parsed.channelId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return { userId: parsed.userId, channelId: parsed.channelId };
  } catch {
    return null;
  }
}

function signSubUrl(channelId: string, streamToken: string, url: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${channelId}|${streamToken}|${url}`)
    .digest('base64url');
}

function verifySubUrl(channelId: string, streamToken: string, url: string, sig: string): boolean {
  if (!sig) return false;
  const expected = signSubUrl(channelId, streamToken, url);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function isValidStreamUrl(urlStr: string): boolean {
  if (!urlStr) return true;
  if (isDeadStreamUrl(urlStr)) return false;
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const octets = ip.split('.').map(Number);
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(urlStr: string): Promise<URL> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs http o https.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Host no permitido.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error('Dirección IP privada o reservada bloqueada.');
    }
    return parsed;
  }
  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrBlockedIp(r.address))) {
    throw new Error('El dominio resuelve a una IP privada no permitida.');
  }
  return parsed;
}

async function fetchWithSafeRedirects(
  rawUrl: string,
  headers: Record<string, string> = {},
  signal?: AbortSignal
): Promise<{ response: globalThis.Response; finalUrl: URL }> {
  let currentUrl = await assertSafePublicUrl(rawUrl);
  for (let hop = 0; hop < 5; hop++) {
    const resp = await fetch(currentUrl.toString(), {
      headers,
      redirect: 'manual',
      signal,
    });
    if (
      resp.status === 301 ||
      resp.status === 302 ||
      resp.status === 303 ||
      resp.status === 307 ||
      resp.status === 308
    ) {
      const loc = resp.headers.get('location');
      if (!loc) {
        return { response: resp, finalUrl: currentUrl };
      }
      const nextRaw = new URL(loc, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextRaw);
      continue;
    }
    return { response: resp, finalUrl: currentUrl };
  }
  throw new Error('Demasiadas redirecciones desde el servidor de origen.');
}

function toPublicShareUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function getAppBaseUrl(req: Request): string {
  const publicEnv =
    process.env.PUBLIC_APP_URL?.trim() || process.env.SHARED_APP_URL?.trim();
  if (publicEnv && publicEnv !== 'MY_APP_URL') {
    try {
      const parsed = new URL(publicEnv);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return toPublicShareUrl(publicEnv);
      }
    } catch {
      // ignore invalid PUBLIC_APP_URL
    }
  }

  const proto = req.headers['x-forwarded-proto']?.toString().split(',')[0] || req.protocol || 'http';
  const reqHost = req.headers['x-forwarded-host']?.toString().split(',')[0] || req.get('host') || '';
  if (
    reqHost &&
    !reqHost.startsWith('localhost') &&
    !reqHost.startsWith('127.0.0.1')
  ) {
    return toPublicShareUrl(`${proto}://${reqHost}`);
  }

  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return toPublicShareUrl(envUrl);
      }
    } catch {
      // fall through
    }
  }
  return `${proto}://${reqHost || 'localhost:3000'}`;
}

function toPublicAiStudioHost(rawHost: string): string {
  const clean = String(rawHost || '').trim();
  if (!clean) return clean;
  try {
    const parsed = new URL(`http://${clean}`);
    const lowHost = parsed.hostname.toLowerCase();
    const host =
      lowHost.startsWith('ais-dev-') && lowHost.endsWith('.run.app')
        ? parsed.hostname.replace(/^ais-dev-/i, 'ais-pre-')
        : parsed.hostname;
    if (host.toLowerCase().endsWith('.run.app')) {
      return host;
    }
    if (host === 'localhost' || host === '127.0.0.1') {
      const localPort =
        !parsed.port || parsed.port === '80' || parsed.port === '443' || parsed.port === '8080'
          ? '3000'
          : parsed.port;
      return `${host}:${localPort}`;
    }
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
      return `${host}:${parsed.port}`;
    }
    return host;
  } catch {
    return clean;
  }
}

function getIptvHttpBaseUrl(req: Request): string {
  const rawProto = String(req.query?.proto || '').trim().toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim();
  if (rawHost) {
    return toPublicShareUrl(`${proto}://${toPublicAiStudioHost(rawHost)}`);
  }
  const base = getAppBaseUrl(req);
  try {
    const parsed = new URL(base);
    return toPublicShareUrl(`${proto}://${toPublicAiStudioHost(parsed.host)}`);
  } catch {
    return 'http://localhost:3000';
  }
}

function hasAdminLocalCredential(): boolean {
  if (process.env.ADMIN_PASSCODE?.trim()) return true;
  const adminRow = db
    .prepare('SELECT password_hash FROM users WHERE email = ? AND role = ?')
    .get(ADMIN_EMAIL, 'admin') as { password_hash: string | null } | undefined;
  return Boolean(adminRow?.password_hash);
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function isRequestHttps(req: Request): boolean {
  const forwarded = req.headers['x-forwarded-proto']?.toString().split(',')[0]?.trim().toLowerCase();
  return req.secure || forwarded === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [`${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', `Max-Age=${maxAgeSec}`];
  if (isRequestHttps(req)) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const attrs = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isRequestHttps(req)) {
    attrs.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const h = parsed.hostname.toLowerCase();
    return (
      h.endsWith('.run.app') ||
      h === 'localhost' ||
      h === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function verifyMutationCsrf(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (req.headers['x-requested-with'] === 'GlobalVisionTV') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host']?.toString().split(',')[0] || req.get('host') || '').trim();
  if (origin && host) {
    try {
      if (new URL(origin).host === host) return true;
    } catch {
      return false;
    }
  }
  if (origin && isAllowedOrigin(origin)) return true;
  return false;
}

interface AuthenticatedRequestWithToken extends AuthenticatedRequest {
  sessionToken?: string;
}

function requireAuth(req: AuthenticatedRequestWithToken, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  let fromCookie = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else {
    const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieToken) {
      token = cookieToken;
      fromCookie = true;
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
    return;
  }

  if (fromCookie && !verifyMutationCsrf(req)) {
    res.status(403).json({ error: 'Solicitud bloqueada por verificación de origen.' });
    return;
  }

  const tokenHash = hashToken(token);
  const isRevoked = db
    .prepare('SELECT 1 FROM revoked_tokens WHERE token_hash = ?')
    .get(tokenHash);
  if (isRevoked) {
    res.status(401).json({ error: 'Sesión cerrada. Vuelve a iniciar sesión.' });
    return;
  }
  const userId = verifySessionToken(token);
  if (!userId) {
    res.status(401).json({ error: 'Tu sesión expiró o es inválida. Vuelve a iniciar sesión.' });
    return;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow | undefined;
  if (!user) {
    res.status(401).json({ error: 'Usuario no encontrado.' });
    return;
  }
  req.user = enforceDemoExpirationForUser(user);
  req.sessionToken = token;
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Acceso restringido solo a administradores.' });
    return;
  }
  next();
}

function requireReseller(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || (req.user.role !== 'reseller' && req.user.role !== 'admin')) {
    res.status(403).json({ error: 'Acceso restringido solo a revendedores.' });
    return;
  }
  if (req.user.role === 'reseller' && req.user.service_enabled !== 1) {
    res.status(403).json({ error: 'Tu panel de revendedor está suspendido por Administración.' });
    return;
  }
  next();
}

function requireActiveService(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Sesión requerida.' });
    return;
  }
  if (req.user.service_enabled !== 1 && req.user.role !== 'admin') {
    res.status(403).json({
      code: 'SERVICE_DISABLED',
      error: 'Tu cuenta está pendiente de habilitación por un administrador.',
    });
    return;
  }
  next();
}

function parseM3UPlaylist(
  m3uContent: string
): Array<{ name: string; url: string; group: string; logo: string }> {
  const lines = m3uContent.split(/\r?\n/).map((l) => l.trim());
  const entries: Array<{ name: string; url: string; group: string; logo: string }> = [];
  let pendingName = '';
  let pendingGroup = '';
  let pendingLogo = '';

  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      pendingGroup = groupMatch ? groupMatch[1].trim() : '';
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const rawLogo = logoMatch ? logoMatch[1].trim() : '';
      pendingLogo = rawLogo && isValidStreamUrl(rawLogo) ? rawLogo : '';
      const commaIdx = line.lastIndexOf(',');
      pendingName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : 'Canal Importado';
    } else if (!line.startsWith('#')) {
      if (isValidStreamUrl(line)) {
        entries.push({
          name: pendingName || 'Canal IPTV',
          url: line,
          group: pendingGroup,
          logo: pendingLogo,
        });
      }
      pendingName = '';
      pendingGroup = '';
      pendingLogo = '';
    }
  }
  return entries.slice(0, 500);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    const isPublicIptvPath = /^\/(lista(\.m3u8?)?|api\/iptv\/playlist\.m3u8?|get\.php|xmltv\.php|player_api\.php|panel_api\.php|live\/|movie\/|series\/)/i.test(
      req.path
    );
    const origin = req.headers.origin;
    if (isPublicIptvPath) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Origin, Content-Type, Accept, Range, Authorization, User-Agent, X-Requested-With'
      );
    } else if (typeof origin === 'string' && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // ==================== REAL-TIME SSE PUSH REGISTRY ====================
  const sseClientsByUser = new Map<string, Set<Response>>();
  const sseAdminClients = new Set<Response>();

  const sendSseEvent = (res: Response, event: string, data: unknown) => {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      // ignore broken pipe; cleanup happens on close
    }
  };

  const pushEventToUser = (userId: string, event: string, data: unknown) => {
    const clients = sseClientsByUser.get(userId);
    if (!clients) return;
    for (const res of clients) {
      sendSseEvent(res, event, data);
    }
  };

  const pushEventToAllUsers = (event: string, data: unknown) => {
    for (const clients of sseClientsByUser.values()) {
      for (const res of clients) {
        sendSseEvent(res, event, data);
      }
    }
  };

  const pushEventToAdmins = (event: string, data: unknown) => {
    for (const res of sseAdminClients) {
      sendSseEvent(res, event, data);
    }
  };

  app.get('/api/events/stream', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let userSet = sseClientsByUser.get(user.id);
    if (!userSet) {
      userSet = new Set<Response>();
      sseClientsByUser.set(user.id, userSet);
    }
    userSet.add(res);
    if (user.role === 'admin') {
      sseAdminClients.add(res);
    }

    sendSseEvent(res, 'connected', { user: mapUserProfile(user) });

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const set = sseClientsByUser.get(user.id);
      if (set) {
        set.delete(res);
        if (set.size === 0) sseClientsByUser.delete(user.id);
      }
      sseAdminClients.delete(res);
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, smtpConfigured: isSmtpConfigured() });
  });

  let serverInfoProbeCache: { host: string; published: boolean; ts: number } | null = null;
  app.get('/api/server-info', async (req, res) => {
    const publicBase = getIptvHttpBaseUrl(req);
    let publicHost = 'localhost';
    try {
      publicHost = new URL(publicBase).hostname;
    } catch {
      // ignore
    }
    const isCloudRun = publicHost.toLowerCase().endsWith('.run.app');
    const devPreviewUrl =
      (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL.trim() : '') ||
      getAppBaseUrl(req);

    let publicPublished = !isCloudRun;
    if (isCloudRun) {
      const now = Date.now();
      if (
        serverInfoProbeCache &&
        serverInfoProbeCache.host === publicHost &&
        now - serverInfoProbeCache.ts < 15_000
      ) {
        publicPublished = serverInfoProbeCache.published;
      } else {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2500);
          const probe = await fetch(`https://${publicHost}/api/health`, {
            headers: { 'User-Agent': 'GlobalVision-ServerCheck/1.0' },
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          const ct = (probe.headers.get('content-type') || '').toLowerCase();
          publicPublished = probe.ok && ct.includes('application/json');
        } catch {
          publicPublished = false;
        }
        serverInfoProbeCache = { host: publicHost, published: publicPublished, ts: now };
      }
    }

    res.json({
      ok: true,
      publicServerUrl: publicBase,
      publicHost,
      xtreamPort: isCloudRun ? '80' : '8080',
      httpPort: isCloudRun ? '80' : '3000',
      devPreviewUrl,
      publicPublished,
      isCloudRun,
    });
  });

  app.get('/api/auth/bootstrap-status', (_req, res) => {
    res.json({
      needsAdminSetup: !hasAdminLocalCredential(),
      adminEmail: ADMIN_EMAIL,
    });
  });

  app.get('/api/auth/reseller-portal/:slug', (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!slug || !/^[a-z0-9\-]{3,80}$/.test(slug)) {
      res.status(404).json({ valid: false, error: 'Enlace de revendedor no válido.' });
      return;
    }
    const row = db
      .prepare(`SELECT name, service_enabled FROM users WHERE reseller_slug = ? AND role = 'reseller' LIMIT 1`)
      .get(slug) as { name: string; service_enabled: number } | undefined;
    if (!row) {
      res.status(404).json({ valid: false, error: 'Panel de revendedor no encontrado.' });
      return;
    }
    res.json({
      valid: true,
      active: row.service_enabled === 1,
      resellerName: row.name,
    });
  });

  app.post('/api/auth/bootstrap-admin', (req, res) => {
    if (hasAdminLocalCredential()) {
      res.status(409).json({ error: 'La contraseña de administrador ya fue configurada.' });
      return;
    }
    const { password, name } = req.body as { password?: string; name?: string };
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
      return;
    }

    const now = new Date().toISOString();
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(ADMIN_EMAIL) as
      | DbUserRow
      | undefined;
    const pwdHash = hashPassword(password);

    let userId: string;
    if (existing) {
      userId = existing.id;
      const nextProvider = existing.auth_provider === 'google' ? 'both' : 'email';
      db.prepare(
        `UPDATE users SET password_hash = ?, auth_provider = ?, role = 'admin', service_enabled = 1, adult_enabled = 1, super_premium_enabled = 1, plan_tier = 'vip_total', last_login_at = ? WHERE id = ?`
      ).run(pwdHash, nextProvider, now, userId);
    } else {
      userId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO users (id, email, recovery_email, name, password_hash, auth_provider, role, service_enabled, adult_enabled, super_premium_enabled, plan_tier, iptv_code, iptv_key, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, 'email', 'admin', 1, 1, 1, 'vip_total', ?, ?, ?, ?)`
      ).run(
        userId,
        ADMIN_EMAIL,
        ADMIN_EMAIL,
        typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'Administrador',
        pwdHash,
        generateIptvCode(),
        generateIptvKey(),
        now,
        now
      );
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
    const token = signSessionToken(user.id);
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: mapUserProfile(user) });
  });

  app.post('/api/auth/register', (req, res) => {
    const { name, email, recoveryEmail, password } = req.body as {
      name?: string;
      email?: string;
      recoveryEmail?: string;
      password?: string;
    };

    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanRecovery =
      typeof recoveryEmail === 'string' && recoveryEmail.trim()
        ? recoveryEmail.trim().toLowerCase()
        : cleanEmail;
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';

    if (!cleanName || cleanName.length < 2) {
      res.status(400).json({ error: 'Ingresa tu nombre completo (mínimo 2 caracteres).' });
      return;
    }
    if (!isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
      return;
    }
    if (!isValidEmail(cleanRecovery)) {
      res.status(400).json({ error: 'El correo de recuperación no es válido.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'Este correo ya está registrado. Inicia sesión o recupera tu contraseña.' });
      return;
    }

    const now = new Date().toISOString();
    const isAdmin = isAdminEmail(cleanEmail);
    const userId = crypto.randomUUID();
    const pwdHash = hashPassword(password);

    db.prepare(
      `INSERT INTO users (id, email, recovery_email, name, password_hash, auth_provider, role, service_enabled, adult_enabled, super_premium_enabled, plan_tier, iptv_code, iptv_key, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      cleanEmail,
      cleanRecovery,
      cleanName,
      pwdHash,
      isAdmin ? 'admin' : 'user',
      isAdmin ? 1 : 0,
      isAdmin ? 1 : 0,
      isAdmin ? 1 : 0,
      isAdmin ? 'vip_total' : 'basico',
      generateIptvCode(),
      generateIptvKey(),
      now,
      now
    );

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
    const profile = mapUserProfile(user);
    if (!isAdmin) {
      pushEventToAdmins('user_registered', {
        user: profile,
        message: `Nuevo registro por correo: ${profile.name} (${profile.email}). Todos sus canales iniciaron bloqueados.`,
      });
    }
    const token = signSessionToken(user.id);
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: profile });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password, resellerSlug } = req.body as {
      email?: string;
      password?: string;
      resellerSlug?: string;
    };
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanSlug = typeof resellerSlug === 'string' ? resellerSlug.trim().toLowerCase() : '';
    if (!isValidEmail(cleanEmail) || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Correo y contraseña requeridos.' });
      return;
    }

    const now = new Date().toISOString();
    const envAdminPasscode = process.env.ADMIN_PASSCODE?.trim();

    if (!cleanSlug && cleanEmail === ADMIN_EMAIL && envAdminPasscode) {
      const a = Buffer.from(password);
      const b = Buffer.from(envAdminPasscode);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        let adminUser = db.prepare('SELECT * FROM users WHERE email = ?').get(ADMIN_EMAIL) as
          | DbUserRow
          | undefined;
        if (!adminUser) {
          const id = crypto.randomUUID();
          db.prepare(
            `INSERT INTO users (id, email, recovery_email, name, auth_provider, role, service_enabled, adult_enabled, super_premium_enabled, plan_tier, iptv_code, iptv_key, created_at, last_login_at)
             VALUES (?, ?, ?, 'Administrador', 'email', 'admin', 1, 1, 1, 'vip_total', ?, ?, ?, ?)`
          ).run(id, ADMIN_EMAIL, ADMIN_EMAIL, generateIptvCode(), generateIptvKey(), now, now);
          adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUserRow;
        } else {
          db.prepare('UPDATE users SET last_login_at = ?, super_premium_enabled = 1 WHERE id = ?').run(now, adminUser.id);
        }
        const token = signSessionToken(adminUser.id);
        setSessionCookie(req, res, token);
        res.json({ token, user: mapUserProfile(adminUser) });
        return;
      }
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
      | DbUserRow
      | undefined;
    if (!user) {
      if (cleanSlug) {
        const slugOwner = db
          .prepare(`SELECT id FROM users WHERE reseller_slug = ? AND role = 'reseller' LIMIT 1`)
          .get(cleanSlug);
        if (slugOwner) {
          res.status(401).json({
            error: 'El correo ingresado no coincide con este panel de revendedor.',
          });
          return;
        }
        res.status(404).json({
          error:
            'Este enlace de revendedor no existe todavía en este entorno. Sincroniza desde Firebase Admin o crea el panel aquí.',
        });
        return;
      }
      res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
      return;
    }

    if (!user.password_hash) {
      res.status(401).json({
        error:
          'Esta cuenta fue creada con Google. Inicia sesión con Google o usa "Recuperar contraseña" para crear una contraseña local.',
      });
      return;
    }

    const passwordValid =
      verifyPassword(password, user.password_hash) ||
      (password.trim() !== password && verifyPassword(password.trim(), user.password_hash));

    if (!passwordValid) {
      res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
      return;
    }

    if (cleanSlug) {
      if (user.role !== 'reseller' || (user.reseller_slug || '').toLowerCase() !== cleanSlug) {
        res.status(403).json({
          error:
            'El correo o contraseña no corresponden a este enlace de panel de revendedor.',
        });
        return;
      }
    }

    if (user.role === 'reseller' && user.service_enabled !== 1) {
      res.status(403).json({
        error:
          'Este panel de revendedor se encuentra suspendido por Administración en el Panel Maestro.',
      });
      return;
    }

    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, user.id);
    const updated = enforceDemoExpirationForUser(
      db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow
    );
    if (updated.role === 'reseller') {
      pushEventToAdmins('reseller_activity', {
        resellerId: updated.id,
        message: `El revendedor ${updated.name} (${updated.email}) se conectó al Panel Maestro.`,
      });
    }
    const token = signSessionToken(updated.id);
    setSessionCookie(req, res, token);
    res.json({ token, user: mapUserProfile(updated) });
  });

  app.post('/api/auth/google', async (req, res) => {
    const { idToken } = req.body as { idToken?: string };
    if (typeof idToken !== 'string' || !idToken.trim()) {
      res.status(400).json({ error: 'Token de Google inválido.' });
      return;
    }

    try {
      const decoded = await getAuth().verifyIdToken(idToken);
      const email = decoded.email?.trim().toLowerCase();
      if (!email || !decoded.email_verified) {
        res.status(401).json({ error: 'La cuenta de Google debe tener un correo verificado.' });
        return;
      }

      const now = new Date().toISOString();
      const displayName = (decoded.name || email.split('@')[0] || 'Usuario').slice(0, 80);
      const isAdmin = isAdminEmail(email);

      const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
        | DbUserRow
        | undefined;

      let userId: string;
      if (existing) {
        userId = existing.id;
        const nextProvider =
          existing.auth_provider === 'email' || existing.auth_provider === 'both'
            ? 'both'
            : 'google';
        db.prepare(
          `UPDATE users
           SET google_uid = ?, auth_provider = ?, last_login_at = ?,
               role = CASE WHEN ? = 1 THEN 'admin' ELSE role END,
               service_enabled = CASE WHEN ? = 1 THEN 1 ELSE service_enabled END,
               adult_enabled = CASE WHEN ? = 1 THEN 1 ELSE adult_enabled END,
               super_premium_enabled = CASE WHEN ? = 1 THEN 1 ELSE super_premium_enabled END,
               plan_tier = CASE WHEN ? = 1 THEN 'vip_total' ELSE plan_tier END
           WHERE id = ?`
        ).run(
          decoded.uid,
          nextProvider,
          now,
          isAdmin ? 1 : 0,
          isAdmin ? 1 : 0,
          isAdmin ? 1 : 0,
          isAdmin ? 1 : 0,
          isAdmin ? 1 : 0,
          userId
        );
      } else {
        userId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO users (id, email, recovery_email, name, auth_provider, google_uid, role, service_enabled, adult_enabled, super_premium_enabled, plan_tier, iptv_code, iptv_key, created_at, last_login_at)
           VALUES (?, ?, ?, ?, 'google', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          userId,
          email,
          email,
          displayName,
          decoded.uid,
          isAdmin ? 'admin' : 'user',
          isAdmin ? 1 : 0,
          isAdmin ? 1 : 0,
          isAdmin ? 1 : 0,
          isAdmin ? 'vip_total' : 'basico',
          generateIptvCode(),
          generateIptvKey(),
          now,
          now
        );
      }

      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
      const profile = mapUserProfile(user);
      if (!existing && !isAdmin) {
        pushEventToAdmins('user_registered', {
          user: profile,
          message: `Nuevo registro con Google: ${profile.name} (${profile.email}). Todos sus canales iniciaron bloqueados.`,
        });
      }
      const token = signSessionToken(user.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: profile });
    } catch {
      res.status(401).json({ error: 'No se pudo verificar la autenticación con Google.' });
    }
  });

  app.post('/api/auth/firebase-reseller', async (req, res) => {
    const { idToken, nombre, creditos, resellerSlug } = req.body as {
      idToken?: string;
      nombre?: string;
      creditos?: number;
      resellerSlug?: string;
    };
    if (typeof idToken !== 'string' || !idToken.trim()) {
      res.status(400).json({ error: 'Token de Firebase inválido.' });
      return;
    }

    try {
      const decoded = await getAuth().verifyIdToken(idToken);
      const email = decoded.email?.trim().toLowerCase();
      if (!email || !decoded.uid) {
        res.status(401).json({ error: 'Cuenta Firebase inválida.' });
        return;
      }

      const now = new Date().toISOString();
      const existing = db
        .prepare('SELECT * FROM users WHERE google_uid = ? OR LOWER(email) = LOWER(?) LIMIT 1')
        .get(decoded.uid, email) as DbUserRow | undefined;

      let userId: string;
      if (existing) {
        if (existing.service_enabled !== 1 && existing.role !== 'admin') {
          res.status(403).json({ error: 'Tu cuenta de revendedor está desactivada (activo = false).' });
          return;
        }
        userId = existing.id;
        db.prepare(
          `UPDATE users
           SET google_uid = ?, last_login_at = ?,
               reseller_credits = CASE WHEN ? IS NOT NULL AND ? >= 0 THEN ? ELSE reseller_credits END
           WHERE id = ?`
        ).run(
          decoded.uid,
          now,
          typeof creditos === 'number' ? creditos : null,
          typeof creditos === 'number' ? creditos : -1,
          typeof creditos === 'number' ? Math.trunc(creditos) : 0,
          userId
        );
      } else {
        userId = crypto.randomUUID();
        const displayName =
          (typeof nombre === 'string' && nombre.trim()) ||
          decoded.name ||
          email.split('@')[0] ||
          'Revendedor';
        const cleanSlug =
          typeof resellerSlug === 'string' && resellerSlug.trim().length >= 3
            ? resellerSlug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 80)
            : buildResellerSlug(displayName);
        const safeCredits =
          typeof creditos === 'number' && Number.isFinite(creditos)
            ? Math.max(0, Math.min(Math.trunc(creditos), 1000000))
            : 0;
        db.prepare(
          `INSERT INTO users (
            id, email, recovery_email, name, auth_provider, google_uid, role,
            service_enabled, adult_enabled, super_premium_enabled, plan_tier,
            reseller_slug, reseller_credits, iptv_code, iptv_key, created_at, last_login_at
          ) VALUES (?, ?, ?, ?, 'email', ?, 'reseller', 1, 0, 1, 'full_futbol', ?, ?, ?, ?, ?, ?)`
        ).run(
          userId,
          email,
          email,
          displayName.slice(0, 80),
          decoded.uid,
          cleanSlug,
          safeCredits,
          generateIptvCode(),
          generateIptvKey(),
          now,
          now
        );
      }

      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
      if (userRow.service_enabled !== 1 && userRow.role !== 'admin') {
        res.status(403).json({ error: 'Tu cuenta de revendedor está desactivada (activo = false).' });
        return;
      }
      const token = signSessionToken(userRow.id);
      setSessionCookie(req, res, token);
      res.json({ token, user: mapUserProfile(userRow) });
    } catch {
      res.status(401).json({ error: 'No se pudo verificar la sesión de Firebase.' });
    }
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const { email } = req.body as { email?: string };
    const cleanInput = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!isValidEmail(cleanInput)) {
      res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
      return;
    }

    const user = db
      .prepare('SELECT * FROM users WHERE email = ? OR recovery_email = ? LIMIT 1')
      .get(cleanInput, cleanInput) as DbUserRow | undefined;

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashToken(rawToken);
      const expiresAt = Date.now() + 60 * 60 * 1000;
      const now = new Date().toISOString();

      db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL').run(
        user.id
      );

      db.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), user.id, tokenHash, expiresAt, now);

      const baseUrl = getAppBaseUrl(req);
      const resetUrl = `${baseUrl}/?resetToken=${rawToken}`;
      const targetEmail = user.recovery_email || user.email;

      await sendRecoveryEmail({
        to: targetEmail,
        userName: user.name,
        resetUrl,
      });
    }

    res.json({
      ok: true,
      message:
        'Si el correo existe en nuestro sistema, el servidor envió un enlace de recuperación a tu correo de recuperación registrado.',
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { token, newPassword } = req.body as { token?: string; newPassword?: string };
    if (typeof token !== 'string' || token.trim().length < 20) {
      res.status(400).json({ error: 'El token de recuperación es inválido.' });
      return;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'La nueva contraseña debe tener entre 8 y 128 caracteres.' });
      return;
    }

    const tokenHash = hashToken(token.trim());
    const record = db
      .prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?')
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: number; used_at: number | null }
      | undefined;

    if (!record || record.used_at !== null || record.expires_at < Date.now()) {
      res.status(400).json({ error: 'El enlace de recuperación expiró o ya fue utilizado.' });
      return;
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(record.user_id) as
      | DbUserRow
      | undefined;
    if (!user) {
      res.status(404).json({ error: 'Usuario asociado no encontrado.' });
      return;
    }

    const pwdHash = hashPassword(newPassword);
    const nextProvider = user.auth_provider === 'google' ? 'both' : user.auth_provider;
    const nowMs = Date.now();

    const applyReset = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, auth_provider = ? WHERE id = ?').run(
        pwdHash,
        nextProvider,
        user.id
      );
      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(nowMs, record.id);
    });
    applyReset();

    res.json({
      ok: true,
      message: 'Contraseña actualizada correctamente. Ya puedes iniciar sesión.',
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequestWithToken, res) => {
    if (req.sessionToken) {
      setSessionCookie(req, res, req.sessionToken);
    }
    res.json({ user: mapUserProfile(req.user!), token: req.sessionToken || '' });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequestWithToken, res) => {
    const token = req.sessionToken || '';
    if (token) {
      const tokenHash = hashToken(token);
      db.prepare('DELETE FROM revoked_tokens WHERE expires_at < ?').run(Date.now());
      db.prepare(
        'INSERT OR IGNORE INTO revoked_tokens (token_hash, expires_at) VALUES (?, ?)'
      ).run(tokenHash, Date.now() + SESSION_TTL_MS);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const { name, recoveryEmail, adultPin, removeAdultPin } = req.body as {
      name?: string;
      recoveryEmail?: string;
      adultPin?: string;
      removeAdultPin?: boolean;
    };
    const user = req.user!;

    const nextName =
      typeof name === 'string' && name.trim().length >= 2
        ? name.trim().slice(0, 80)
        : user.name;
    let nextRecovery = user.recovery_email;
    if (typeof recoveryEmail === 'string' && recoveryEmail.trim()) {
      const cleanRec = recoveryEmail.trim().toLowerCase();
      if (!isValidEmail(cleanRec)) {
        res.status(400).json({ error: 'El correo de recuperación ingresado no es válido.' });
        return;
      }
      nextRecovery = cleanRec;
    }

    let nextPinHash = user.adult_pin_hash;
    if (removeAdultPin === true) {
      nextPinHash = null;
    } else if (typeof adultPin === 'string' && adultPin.trim().length > 0) {
      if (!/^\d{4}$/.test(adultPin.trim())) {
        res.status(400).json({ error: 'El PIN parental debe ser exactamente de 4 dígitos.' });
        return;
      }
      nextPinHash = hashPassword(adultPin.trim());
    }

    db.prepare(
      'UPDATE users SET name = ?, recovery_email = ?, adult_pin_hash = ? WHERE id = ?'
    ).run(nextName, nextRecovery, nextPinHash, user.id);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow;
    res.json({ user: mapUserProfile(updated) });
  });

  app.post('/api/auth/verify-adult-pin', requireAuth, requireActiveService, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    if (!canAccessChannelCategory(user, 'adult')) {
      res.status(403).json({
        error:
          'El acceso a Adultos +18 requiere tener activo el Paquete Extra Adultos +18 por el administrador.',
      });
      return;
    }
    const { pin } = req.body as { pin?: string };
    if (!user.adult_pin_hash) {
      res.json({ unlocked: true });
      return;
    }
    if (typeof pin !== 'string' || !verifyPassword(pin.trim(), user.adult_pin_hash)) {
      res.status(403).json({ error: 'PIN parental incorrecto.' });
      return;
    }
    res.json({ unlocked: true });
  });

  // Public-to-authenticated packages catalog (available even while pending activation)
  app.get('/api/packages', requireAuth, (_req, res) => {
    res.json({
      packages: getWorldPackages(),
      planDefinitions: PLAN_DEFINITIONS,
    });
  });

  app.post('/api/auth/request-plan', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { planTier, packageId, packageIds } = req.body as {
      planTier?: PlanTier;
      packageId?: string;
      packageIds?: string[];
    };

    const allPackages = getWorldPackages();
    const pkgMap = new Map(allPackages.map((p) => [p.id, p]));
    const requestedPkgIds: string[] = [];

    if (Array.isArray(packageIds)) {
      for (const pid of packageIds) {
        if (typeof pid === 'string' && pkgMap.has(pid.trim()) && !requestedPkgIds.includes(pid.trim())) {
          requestedPkgIds.push(pid.trim());
        }
      }
    }
    if (typeof packageId === 'string' && packageId.trim()) {
      const cleanPid = packageId.trim();
      if (!pkgMap.has(cleanPid)) {
        res.status(404).json({ error: 'Paquete no encontrado.' });
        return;
      }
      if (!requestedPkgIds.includes(cleanPid)) {
        requestedPkgIds.push(cleanPid);
      }
    }

    let chosenPlan: PlanTier | undefined = planTier;
    const selectedPackages = requestedPkgIds.map((pid) => pkgMap.get(pid)!);
    const mainPackages = selectedPackages.filter((p) => !p.isExtra);
    if (mainPackages.length > 0) {
      chosenPlan = mainPackages.reduce<PlanTier>(
        (best, pkg) => (PLAN_RANK[pkg.planTier] > PLAN_RANK[best] ? pkg.planTier : best),
        'basico'
      );
    } else if (selectedPackages.length > 0) {
      chosenPlan = normalizePlanTier(planTier || user.plan_tier || 'basico');
    }

    if (
      chosenPlan !== 'basico' &&
      chosenPlan !== 'estandar' &&
      chosenPlan !== 'full_futbol' &&
      chosenPlan !== 'vip_total'
    ) {
      res.status(400).json({ error: 'Selecciona al menos un paquete o plan válido.' });
      return;
    }

    const packageNamesSummary =
      selectedPackages.length > 0
        ? selectedPackages.map((p) => p.name).join(' + ')
        : PLAN_DEFINITIONS[chosenPlan].name;

    db.prepare('UPDATE users SET requested_plan = ?, requested_packages = ? WHERE id = ?').run(
      chosenPlan,
      JSON.stringify(requestedPkgIds),
      user.id
    );
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow;
    const profile = mapUserProfile(updated);

    pushEventToAdmins('plan_requested', {
      user: profile,
      packageId: requestedPkgIds[0] || null,
      packageIds: requestedPkgIds,
      packageName: packageNamesSummary,
    });

    res.json({
      user: profile,
      message: `Solicitud enviada (${packageNamesSummary}). Administración cargará únicamente los canales de tu paquete seleccionado junto con Películas, Series y Novelas GRATIS.`,
    });
  });

  // Channel loading is strictly managed by Administration; users choose/request a plan via /api/auth/request-plan
  app.post('/api/packages/:packageId/load-mine', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    if (user.role !== 'admin') {
      res.status(403).json({
        error:
          'Todos los canales están bloqueados hasta que elijas tu paquete y Administración se encargue de cargarlos en tu cuenta.',
      });
      return;
    }
    const packageId = String(req.params.packageId || '').trim();
    const pkg = getWorldPackages().find((p) => p.id === packageId);
    if (!pkg) {
      res.status(404).json({ error: 'Paquete no encontrado.' });
      return;
    }

    const { installedCount } = installWorldPackageChannels(pkg.id);
    const now = new Date().toISOString();
    const assignTx = db.transaction(() => {
      insertPackageChannelsSql(user.id, pkg, now);
    });
    assignTx();

    db.prepare(`UPDATE iptv_devices SET last_sync_at = ?, status = 'synced' WHERE user_id = ?`).run(
      now,
      user.id
    );

    pushEventToUser(user.id, 'channels_updated', {
      packageId: pkg.id,
      packageName: pkg.name,
      installedCount,
    });

    res.json({
      ok: true,
      package: pkg,
      installedCount,
      message: `Paquete "${pkg.name}" cargado en tu pantalla y sincronizado con tu lista M3U / Apps Smart TV y Android.`,
    });
  });

  // Channels catalog (SQL-paginated & strictly separated by section to support 31,000+ M3U8 channels at <50ms)
  app.get('/api/channels', requireAuth, requireActiveService, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const includeAdult = canAccessChannelCategory(user, 'adult');

    const sectionQ = String(req.query.section || '').trim().toLowerCase();
    const countryQ = String(req.query.country || '').trim().toUpperCase();
    const regionQ = String(req.query.region || '').trim().toLowerCase();
    const categoryQ = String(req.query.category || '').trim().toLowerCase();
    const genreQ = String(req.query.genre || '').trim();
    const languageQ = String(req.query.language || '').trim().toLowerCase();
    const mediaTypeQ = String(req.query.mediaType || '').trim().toLowerCase();
    const favoritesOnlyQ =
      req.query.favoritesOnly === '1' || req.query.favoritesOnly === 'true';
    const sourceQ = String(req.query.source || '').trim().toLowerCase();
    const continentQ = String(req.query.continent || '').trim().toLowerCase();
    const searchQ = String(req.query.q || '').trim().toLowerCase();

    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
      : 120;
    const parsedOffset = Number(req.query.offset);
    const offset = Number.isFinite(parsedOffset) ? Math.max(Math.trunc(parsedOffset), 0) : 0;

    const fullCatalogCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM channels WHERE is_active = 1 AND category != 'adult'")
        .get() as { c: number }
    ).c;

    const unlockedCount =
      user.role === 'admin'
        ? fullCatalogCount
        : (
            db
              .prepare(
                `SELECT COUNT(*) as c FROM channels c
                 WHERE c.is_active = 1
                   AND (? = 1 OR c.category != 'adult')
                   AND EXISTS (SELECT 1 FROM user_channels uc WHERE uc.user_id = ? AND uc.channel_id = c.id)`
              )
              .get(includeAdult ? 1 : 0, user.id) as { c: number }
          ).c;

    // For non-admin users, totalCatalogCount strictly reflects only their active approved channels (never locked channels)
    const totalCatalogCount = user.role === 'admin' ? fullCatalogCount : unlockedCount;

    const activeCountryCodes =
      user.role === 'admin'
        ? COUNTRIES.map((c) => c.code)
        : (
            db
              .prepare(
                `SELECT DISTINCT UPPER(c.country_code) AS cc
                 FROM user_channels uc
                 JOIN channels c ON c.id = uc.channel_id
                 WHERE uc.user_id = ? AND c.is_active = 1 AND c.country_code != 'INT'`
              )
              .all(user.id) as Array<{ cc: string }>
          ).map((r) => r.cc);

    if ((sectionQ === 'adult' && !includeAdult) || (user.role !== 'admin' && unlockedCount === 0)) {
      res.json({
        channels: [],
        totalCount: 0,
        totalCatalogCount,
        unlockedCount,
        openTotalCount: 0,
        premiumTotalCount: 0,
        adultAllowed: includeAdult,
        planTier: normalizePlanTier(user.plan_tier),
        activeCountryCodes,
      });
      return;
    }

    const whereParts: string[] = ['c.is_active = 1'];
    const whereParams: Array<string | number> = [];

    // Hide all locked/unassigned channels for non-admin users so only approved active package channels appear
    if (user.role !== 'admin') {
      whereParts.push('EXISTS (SELECT 1 FROM user_channels uc WHERE uc.user_id = ? AND uc.channel_id = c.id)');
      whereParams.push(user.id);
    }

    if (!includeAdult && sectionQ !== 'adult') {
      whereParts.push("c.category != 'adult'");
    }

    if (sectionQ === 'countries') {
      whereParts.push("(c.category IN ('open', 'premium', 'football') OR (c.category = 'mexican_movies' AND COALESCE(c.media_type, 'live') = 'live'))");
      whereParts.push("COALESCE(c.media_type, 'live') = 'live'");
      whereParts.push("c.genre NOT IN ('Infantil / Kids', 'Infantil de Paga')");
      whereParts.push(
        "c.genre NOT IN ('Cine en Español', 'Estrenos 2026', 'Películas Disney Premium', 'Películas Netflix', 'Películas Amazon Prime', 'Películas Universal', 'Películas en Estreno', 'Series Narco', 'Novelas Pasión', 'Novelas Estelares', 'Series Tortura y Crimen', 'Series Depresión y Drama', 'Series Muertes y Suspenso')"
      );
      whereParts.push("c.genre NOT LIKE 'Estrenos %'");
      whereParts.push(
        "c.id NOT LIKE 'mov-%' AND c.id NOT LIKE 'ser-%' AND c.id NOT LIKE 'vod-%' AND c.id NOT LIKE 'kids-%' AND c.id NOT LIKE 'advod-%'"
      );

      if (!searchQ && countryQ) {
        whereParts.push('UPPER(c.country_code) = ?');
        whereParams.push(countryQ);
      } else if (searchQ && regionQ && regionQ !== 'all') {
        const regCodes = COUNTRIES.filter((c) => c.region.toLowerCase() === regionQ).map((c) => c.code);
        if (regCodes.length > 0) {
          whereParts.push(`UPPER(c.country_code) IN (${regCodes.map(() => '?').join(',')})`);
          whereParams.push(...regCodes);
        } else {
          whereParts.push('1 = 0');
        }
      }
      if (favoritesOnlyQ || categoryQ === 'favorites') {
        whereParts.push('EXISTS (SELECT 1 FROM user_favorites uf WHERE uf.user_id = ? AND uf.channel_id = c.id)');
        whereParams.push(user.id);
      }
    } else if (sectionQ === 'movies') {
      whereParts.push("(c.category = 'mexican_movies' OR c.genre IN ('HBO & Cine Premium', 'Películas / Cable Cine', 'Cine & Series de Paga'))");
      whereParts.push("c.id NOT LIKE 'ser-%'");
      whereParts.push(
        "c.genre NOT IN ('Series Narco', 'Novelas Pasión', 'Novelas Estelares', 'Series Tortura y Crimen', 'Series Depresión y Drama', 'Series Muertes y Suspenso')"
      );
      if (genreQ === 'hbo_cine') {
        whereParts.push("(c.genre = 'HBO & Cine Premium' OR LOWER(c.name) LIKE '%hbo%' OR LOWER(c.name) LIKE '%max%')");
      } else if (genreQ === 'cable_cine') {
        whereParts.push("(c.genre IN ('Películas / Cable Cine', 'HBO & Cine Premium', 'Cine & Series de Paga'))");
      } else if (genreQ === 'cable_estrenos') {
        whereParts.push(
          "(c.genre IN ('Películas / Cable Cine', 'HBO & Cine Premium', 'Cine & Series de Paga') OR (c.genre LIKE 'Estrenos %' AND c.genre != 'Estrenos 2026'))"
        );
      } else if (genreQ === 'estrenos_vod') {
        whereParts.push("(c.genre LIKE 'Estrenos %' AND c.genre != 'Estrenos 2026')");
      } else if (genreQ && genreQ !== 'all') {
        whereParts.push('LOWER(c.genre) = LOWER(?)');
        whereParams.push(genreQ);
      }
    } else if (sectionQ === 'series') {
      whereParts.push(
        "(c.id LIKE 'ser-%' OR c.genre IN ('Series Narco', 'Novelas Pasión', 'Novelas Estelares', 'Series Tortura y Crimen', 'Series Depresión y Drama', 'Series Muertes y Suspenso'))"
      );
      if (genreQ === 'solo_series') {
        whereParts.push("UPPER(c.schedule_time) LIKE 'SERIE %'");
      } else if (genreQ === 'solo_novelas') {
        whereParts.push("UPPER(c.schedule_time) LIKE 'NOVELA %'");
      } else if (genreQ === 'platform_netflix') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%netflix%' OR LOWER(c.current_program) LIKE '%netflix%')"
        );
      } else if (genreQ === 'platform_disney') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%disney%' OR LOWER(c.current_program) LIKE '%disney%')"
        );
      } else if (genreQ === 'platform_amazon') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%amazon%' OR LOWER(c.current_program) LIKE '%amazon%' OR LOWER(c.current_program) LIKE '%prime video%')"
        );
      } else if (genreQ === 'platform_universal') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%universal%' OR LOWER(c.current_program) LIKE '%universal%')"
        );
      } else if (genreQ === 'platform_hbo') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%hbo%' OR LOWER(c.current_program) LIKE '%hbo%')"
        );
      } else if (genreQ && genreQ !== 'all') {
        whereParts.push('LOWER(c.genre) = LOWER(?)');
        whereParams.push(genreQ);
      }
    } else if (sectionQ === 'kids') {
      whereParts.push(
        "(c.genre IN ('Infantil / Kids', 'Infantil de Paga', 'Estrenos Animación') OR c.id LIKE 'kids-%')"
      );
    } else if (sectionQ === 'super_premium') {
      whereParts.push("c.package_tier = 'super_premium_extra'");
      if (genreQ === 'cine') {
        whereParts.push("c.genre = 'Cine & Series de Paga'");
      } else if (genreQ === 'documentales') {
        whereParts.push("c.genre = 'Documentales & Cultura'");
      } else if (genreQ === 'deportes') {
        whereParts.push("c.genre = 'Deportes de Paga'");
      } else if (genreQ === 'kids') {
        whereParts.push("c.genre = 'Infantil de Paga'");
      } else if (genreQ === 'musica_noticias') {
        whereParts.push("c.genre = 'Música & Noticias'");
      } else if (genreQ && genreQ !== 'all') {
        whereParts.push('LOWER(c.genre) = LOWER(?)');
        whereParams.push(genreQ);
      }
    } else if (sectionQ === 'football') {
      whereParts.push("c.category = 'football'");
      if (sourceQ === 'directv') {
        whereParts.push(
          "(LOWER(c.id) LIKE 'fut-dsports%' OR LOWER(c.id) LIKE 'fut-espn%' OR LOWER(c.id) LIKE 'fut-tnt-sports%' OR LOWER(c.id) LIKE 'fut-fox-sports%' OR LOWER(c.name) LIKE '%dsports%' OR LOWER(c.name) LIKE '%directv%' OR LOWER(c.current_program) LIKE '%directv%')"
        );
      }
      const leagueOrCont = continentQ && continentQ !== 'all' ? continentQ : '';
      if (leagueOrCont === 'champions') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%champions%' OR LOWER(c.name) LIKE '%champions%' OR LOWER(c.name) LIKE '%campeones%' OR LOWER(c.current_program) LIKE '%champions%')"
        );
      } else if (leagueOrCont === 'premier') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%premier%' OR LOWER(c.name) LIKE '%premier%' OR LOWER(c.current_program) LIKE '%premier league%')"
        );
      } else if (leagueOrCont === 'laliga') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%laliga%' OR LOWER(c.name) LIKE '%laliga%' OR LOWER(c.current_program) LIKE '%laliga%')"
        );
      } else if (leagueOrCont === 'ligue1') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE '%ligue 1%' OR LOWER(c.name) LIKE '%ligue 1%' OR LOWER(c.name) LIKE '%équipe%' OR LOWER(c.current_program) LIKE '%ligue 1%')"
        );
      } else if (leagueOrCont === 'europa') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'europa%' OR UPPER(c.country_code) IN ('ES','GB','FR','DE','IT','PT','NL','SE','CH','PL','GR') OR LOWER(c.current_program) LIKE '%uefa%' OR LOWER(c.current_program) LIKE '%serie a%' OR LOWER(c.current_program) LIKE '%bundesliga%')"
        );
      } else if (leagueOrCont === 'sudamerica') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'sudamérica%' OR UPPER(c.country_code) IN ('PE','CL','AR','CO','EC','BO','PY','UY','VE','BR'))"
        );
      } else if (leagueOrCont === 'norteamerica') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'norteamérica%' OR UPPER(c.country_code) IN ('MX','US','CA'))"
        );
      } else if (leagueOrCont === 'asia') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'asia%' OR UPPER(c.country_code) IN ('JP','KR','CN','IN','TH','ID','PH','AE','IL'))"
        );
      } else if (leagueOrCont === 'africa') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'áfrica%' OR UPPER(c.country_code) IN ('EG','ZA','NG'))"
        );
      } else if (leagueOrCont === 'oceania') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'oceanía%' OR UPPER(c.country_code) IN ('AU'))"
        );
      } else if (leagueOrCont === 'mundial') {
        whereParts.push(
          "(LOWER(c.schedule_time) LIKE 'mundial%' OR UPPER(c.country_code) = 'INT')"
        );
      }
    } else if (sectionQ === 'adult') {
      whereParts.push("c.category = 'adult'");
      if (genreQ === 'live') {
        whereParts.push("COALESCE(c.media_type, 'live') = 'live'");
      } else if (genreQ === 'vod') {
        whereParts.push("c.media_type = 'vod'");
      }
    } else {
      // 'world' or generic filter
      whereParts.push("c.category != 'adult'");
      if (regionQ && regionQ !== 'all') {
        const regCodes = COUNTRIES.filter((c) => c.region.toLowerCase() === regionQ).map((c) => c.code);
        if (regCodes.length > 0) {
          whereParts.push(`UPPER(c.country_code) IN (${regCodes.map(() => '?').join(',')})`);
          whereParams.push(...regCodes);
        } else {
          whereParts.push('1 = 0');
        }
      }
      if (countryQ) {
        whereParts.push('UPPER(c.country_code) = ?');
        whereParams.push(countryQ);
      }
      if (genreQ && genreQ !== 'all') {
        whereParts.push('LOWER(c.genre) = LOWER(?)');
        whereParams.push(genreQ);
      }
    }

    if (languageQ) {
      whereParts.push('LOWER(c.language) LIKE ?');
      whereParams.push(`%${languageQ}%`);
    }
    if (mediaTypeQ === 'live' || mediaTypeQ === 'vod') {
      whereParts.push("COALESCE(c.media_type, 'live') = ?");
      whereParams.push(mediaTypeQ);
    }
    if (searchQ) {
      const likeTerm = `%${searchQ}%`;
      whereParts.push(
        '(LOWER(c.name) LIKE ? OR LOWER(c.short_code) LIKE ? OR LOWER(c.country_name) LIKE ? OR LOWER(c.genre) LIKE ? OR LOWER(c.current_program) LIKE ?)'
      );
      whereParams.push(likeTerm, likeTerm, likeTerm, likeTerm, likeTerm);
    }

    let rows: DbChannelRow[] = [];
    let totalCount = 0;
    let openTotalCount = 0;
    let premiumTotalCount = 0;

    if (sectionQ === 'countries') {
      const baseWhereSql = whereParts.join(' AND ');
      const premiumWhereSql = `(c.category IN ('premium', 'football') OR (c.category = 'mexican_movies' AND COALESCE(c.media_type, 'live') = 'live'))`;
      openTotalCount = (
        db
          .prepare(`SELECT COUNT(*) as c FROM channels c WHERE ${baseWhereSql} AND c.category = 'open'`)
          .get(...whereParams) as { c: number }
      ).c;
      premiumTotalCount = (
        db
          .prepare(
            `SELECT COUNT(*) as c FROM channels c WHERE ${baseWhereSql} AND ${premiumWhereSql}`
          )
          .get(...whereParams) as { c: number }
      ).c;

      if (categoryQ === 'open') {
        totalCount = openTotalCount;
        rows = db
          .prepare(
            `SELECT c.* FROM channels c WHERE ${baseWhereSql} AND c.category = 'open' ORDER BY c.channel_number ASC LIMIT ? OFFSET ?`
          )
          .all(...whereParams, limit, offset) as DbChannelRow[];
      } else if (categoryQ === 'premium') {
        totalCount = premiumTotalCount;
        rows = db
          .prepare(
            `SELECT c.* FROM channels c WHERE ${baseWhereSql} AND ${premiumWhereSql} ORDER BY c.channel_number ASC LIMIT ? OFFSET ?`
          )
          .all(...whereParams, limit, offset) as DbChannelRow[];
      } else {
        totalCount = openTotalCount + premiumTotalCount;
        const openRows = db
          .prepare(
            `SELECT c.* FROM channels c WHERE ${baseWhereSql} AND c.category = 'open' ORDER BY c.channel_number ASC LIMIT ? OFFSET ?`
          )
          .all(...whereParams, limit, offset) as DbChannelRow[];
        const premiumRows = db
          .prepare(
            `SELECT c.* FROM channels c WHERE ${baseWhereSql} AND ${premiumWhereSql} ORDER BY c.channel_number ASC LIMIT ? OFFSET ?`
          )
          .all(...whereParams, limit, offset) as DbChannelRow[];
        rows = [...openRows, ...premiumRows];
      }
    } else {
      const whereSql = whereParts.join(' AND ');
      totalCount = (
        db.prepare(`SELECT COUNT(*) as c FROM channels c WHERE ${whereSql}`).get(...whereParams) as {
          c: number;
        }
      ).c;
      rows = db
        .prepare(
          `SELECT c.* FROM channels c WHERE ${whereSql} ORDER BY c.channel_number ASC LIMIT ? OFFSET ?`
        )
        .all(...whereParams, limit, offset) as DbChannelRow[];
    }

    const rowIds = rows.map((r) => r.id);
    const favSet = new Set<string>();
    const assignedSet = new Set<string>();

    if (rowIds.length > 0) {
      const placeholders = rowIds.map(() => '?').join(',');
      const favRows = db
        .prepare(
          `SELECT channel_id FROM user_favorites WHERE user_id = ? AND channel_id IN (${placeholders})`
        )
        .all(user.id, ...rowIds) as Array<{ channel_id: string }>;
      for (const fr of favRows) favSet.add(fr.channel_id);

      if (user.role !== 'admin') {
        const ucRows = db
          .prepare(
            `SELECT channel_id FROM user_channels WHERE user_id = ? AND channel_id IN (${placeholders})`
          )
          .all(user.id, ...rowIds) as Array<{ channel_id: string }>;
        for (const ur of ucRows) assignedSet.add(ur.channel_id);
      }
    }

    const mapped = rows.map((r) => mapChannelRow(r, favSet, user, assignedSet));

    res.json({
      channels: mapped,
      totalCount,
      totalCatalogCount,
      unlockedCount,
      openTotalCount,
      premiumTotalCount,
      adultAllowed: includeAdult,
      planTier: normalizePlanTier(user.plan_tier),
      activeCountryCodes,
    });
  });

  // Active plugins list for player
  app.get('/api/plugins', requireAuth, requireActiveService, (_req, res) => {
    const rows = db.prepare('SELECT * FROM plugins ORDER BY id ASC').all() as DbPluginRow[];
    res.json({ plugins: rows.map(mapPluginRow) });
  });

  // ==================== SMART TV & ANDROID IPTV APP PAIRING & PLAYLIST SERVER ====================

  app.post('/api/iptv/rotate-key', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const nextCode = generateIptvCode();
    const nextKey = generateIptvKey();
    db.prepare('UPDATE users SET iptv_code = ?, iptv_key = ? WHERE id = ?').run(
      nextCode,
      nextKey,
      user.id
    );
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as DbUserRow;
    res.json({ user: mapUserProfile(updated) });
  });

  app.get('/api/iptv/devices', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM iptv_devices WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.user!.id) as DbIptvDeviceRow[];
    res.json({ devices: rows.map(mapIptvDeviceRow) });
  });

  app.post('/api/iptv/devices', requireAuth, (req: AuthenticatedRequest, res) => {
    const { deviceName, brand, appName, deviceIdentifier, filterGenre, filterCountry } = req.body as {
      deviceName?: string;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      filterGenre?: string;
      filterCountry?: string;
    };

    const cleanName = typeof deviceName === 'string' ? deviceName.trim().slice(0, 80) : '';
    const cleanBrand = typeof brand === 'string' ? brand.trim().slice(0, 40) : 'Android TV';
    const cleanApp = typeof appName === 'string' ? appName.trim().slice(0, 60) : 'IPTV Smarters Pro';
    const cleanId =
      typeof deviceIdentifier === 'string' ? deviceIdentifier.trim().slice(0, 64) : '';
    const cleanGenre = typeof filterGenre === 'string' ? filterGenre.trim().slice(0, 60) : '';
    const cleanCountry =
      typeof filterCountry === 'string' ? filterCountry.trim().toUpperCase().slice(0, 8) : '';

    if (!cleanName || cleanName.length < 2) {
      res.status(400).json({ error: 'Ingresa un nombre para identificar tu TV o celular.' });
      return;
    }

    const id = `dev-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO iptv_devices (id, user_id, device_name, brand, app_name, device_identifier, filter_genre, filter_country, last_sync_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'connected', ?)`
    ).run(id, req.user!.id, cleanName, cleanBrand, cleanApp, cleanId, cleanGenre, cleanCountry, now, now);

    const created = db.prepare('SELECT * FROM iptv_devices WHERE id = ?').get(id) as DbIptvDeviceRow;
    res.status(201).json({ device: mapIptvDeviceRow(created) });
  });

  type ClientePaqueteType = 'Standar' | 'Clasico' | 'Premium' | 'Basico' | 'Full' | 'Deportes';

  interface DbIptvClientRow {
    id: string;
    usuario: string;
    token: string;
    paquete: ClientePaqueteType;
    activo: number;
    adult_enabled?: number;
    vence_en: string;
    owner_uid: string;
    reseller_id: string | null;
    linked_user_id: string | null;
    created_at: string;
    updated_at: string;
  }

  interface ResolvedIptvIdentity {
    user: DbUserRow;
    clientPaquete?: ClientePaqueteType;
    isIptvClient: boolean;
  }

  const normalizeClientePaquete = (raw: unknown): ClientePaqueteType => {
    const val =
      typeof raw === 'string'
        ? raw
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
        : '';
    if (
      val === 'premium' ||
      val === 'premiun' ||
      val === 'vip_total' ||
      val === 'pkg-premium' ||
      val === 'deportes' ||
      val === 'deporte' ||
      val === 'sport' ||
      val === 'sports' ||
      val === 'futbol' ||
      val === 'full_futbol' ||
      val === 'pkg-deportes'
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
  };

  const normalizeMatchLabel = (raw: unknown): string =>
    typeof raw === 'string'
      ? raw
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
      : '';

  const matchesUsuarioQuery = (queryUser: string, candidates: Array<string | null | undefined>): boolean => {
    const q = normalizeMatchLabel(queryUser);
    if (!q) return true;
    const qCompact = q.replace(/[^a-z0-9]/g, '');
    for (const cand of candidates) {
      const c = normalizeMatchLabel(cand);
      if (!c) continue;
      if (c === q || c.split(/\s+/)[0] === q) return true;
      const cCompact = c.replace(/[^a-z0-9]/g, '');
      if (qCompact && cCompact && (cCompact === qCompact || cCompact.startsWith(qCompact))) return true;
    }
    return false;
  };

  const parseBasicAuth = (req: Request): { user: string; pass: string } => {
    const raw = String(req.headers.authorization || '').trim();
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
  };

  const readIptvParam = (req: Request, ...keys: string[]): string => {
    const q = req.query as Record<string, unknown>;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const p = (req.params || {}) as Record<string, unknown>;
    for (const k of keys) {
      const v = q[k] ?? b[k] ?? p[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    }
    const wantsUser = keys.some((k) => k === 'usuario' || k === 'username' || k === 'user' || k === 'u');
    const wantsPass = keys.some((k) => k === 'token' || k === 'password' || k === 'key' || k === 'pass' || k === 'pwd' || k === 'tk');
    if (wantsUser || wantsPass) {
      const basic = parseBasicAuth(req);
      if (wantsUser && basic.user) return basic.user;
      if (wantsPass && basic.pass) return basic.pass;
    }
    return '';
  };

  const findIptvIdentityForRequest = (req: Request): ResolvedIptvIdentity | null => {
    const key = readIptvParam(req, 'key', 'password', 'token');
    const username = readIptvParam(req, 'username', 'usuario');
    if (!key) return null;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // 1. Buscar en tabla users (iptv_key)
    const userCandidates = db
      .prepare('SELECT * FROM users WHERE LOWER(TRIM(iptv_key)) = LOWER(?)')
      .all(key) as DbUserRow[];

    for (const candidate of userCandidates) {
      if (
        username &&
        !matchesUsuarioQuery(username, [candidate.iptv_code, candidate.email, candidate.name])
      ) {
        continue;
      }
      const enforced = enforceDemoExpirationForUser(candidate);
      if (enforced.role !== 'admin' && enforced.service_expires_at) {
        const expMs = Date.parse(enforced.service_expires_at);
        if (Number.isFinite(expMs) && expMs <= nowMs) {
          db.prepare('UPDATE users SET service_enabled = 0 WHERE id = ?').run(enforced.id);
          enforced.service_enabled = 0;
        }
      }
      return { user: enforced, isIptvClient: false };
    }

    // 2. Buscar en tabla iptv_clients (clientes de /lista y /lista.m3u)
    const clientRow = db
      .prepare('SELECT * FROM iptv_clients WHERE LOWER(TRIM(token)) = LOWER(?) LIMIT 1')
      .get(key) as DbIptvClientRow | undefined;

    if (!clientRow) return null;

    const linkedUser = clientRow.linked_user_id
      ? (db
          .prepare('SELECT id, name, email, iptv_code, adult_enabled FROM users WHERE id = ?')
          .get(clientRow.linked_user_id) as
          | { id: string; name: string; email: string; iptv_code: string | null; adult_enabled: number }
          | undefined)
      : undefined;

    if (
      username &&
      !matchesUsuarioQuery(username, [
        clientRow.usuario,
        linkedUser?.name,
        linkedUser?.email,
        linkedUser?.iptv_code,
      ])
    ) {
      return null;
    }

    let isActivo = clientRow.activo === 1;
    const expMs = clientRow.vence_en ? Date.parse(clientRow.vence_en) : NaN;
    if (isActivo && Number.isFinite(expMs) && expMs <= nowMs) {
      isActivo = false;
      db.prepare('UPDATE iptv_clients SET activo = 0, updated_at = ? WHERE id = ?').run(
        nowIso,
        clientRow.id
      );
      if (clientRow.linked_user_id) {
        db.prepare('UPDATE users SET service_enabled = 0 WHERE id = ?').run(
          clientRow.linked_user_id
        );
      }
    }

    const clientPaquete = normalizeClientePaquete(clientRow.paquete);
    const mappedTier: PlanTier =
      clientPaquete === 'Premium' || clientPaquete === 'Deportes'
        ? 'full_futbol'
        : clientPaquete === 'Clasico' || clientPaquete === 'Full'
          ? 'estandar'
          : 'basico';
    const isAdultExtra = clientRow.adult_enabled === 1 || linkedUser?.adult_enabled === 1;

    const virtualUser: DbUserRow = {
      id: clientRow.id,
      email: `${clientRow.usuario.replace(/\s+/g, '_').toLowerCase()}@iptv.local`,
      recovery_email: '',
      name: clientRow.usuario,
      password_hash: null,
      auth_provider: 'email',
      google_uid: null,
      role: 'user',
      service_enabled: isActivo ? 1 : 0,
      adult_enabled: isAdultExtra ? 1 : 0,
      super_premium_enabled: clientPaquete === 'Premium' || clientPaquete === 'Deportes' ? 1 : 0,
      plan_tier: mappedTier,
      requested_plan: null,
      requested_packages: '[]',
      iptv_code: clientRow.usuario,
      iptv_key: clientRow.token,
      adult_pin_hash: null,
      is_demo: 0,
      service_expires_at: clientRow.vence_en,
      created_at: clientRow.created_at,
      last_login_at: nowIso,
    };

    return { user: virtualUser, clientPaquete, isIptvClient: true };
  };

  const findIptvIdentityForRequestAsync = async (
    req: Request
  ): Promise<ResolvedIptvIdentity | null> => {
    const localIdentity = findIptvIdentityForRequest(req);
    if (localIdentity) return localIdentity;

    const key = readIptvParam(req, 'key', 'password', 'token', 'pass', 'pwd', 'tk');
    const username = readIptvParam(req, 'username', 'usuario', 'user', 'u');
    if (!key) return null;

    try {
      const { client, expMs } = await resolveFirestoreTokenClient(username, key);
      if (!client) return null;

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const isExpired = expMs !== null && Number.isFinite(expMs) && expMs <= nowMs;
      const isActive = client.activo !== false && !isExpired;
      const rawPkg = String(client.paquete || client.planTier || 'Standar').trim();
      const clientPaquete = normalizeClientePaquete(rawPkg);
      const lowPkg = rawPkg.toLowerCase();
      const mappedTier: PlanTier =
        clientPaquete === 'Premium' || clientPaquete === 'Deportes' || lowPkg.includes('vip')
          ? 'full_futbol'
          : clientPaquete === 'Clasico' || clientPaquete === 'Full'
            ? 'estandar'
            : 'basico';
      const isAdultExtra =
        Boolean(client.adultEnabled) ||
        lowPkg.includes('vip') ||
        lowPkg.includes('adult') ||
        lowPkg.includes('+18');
      const displayUser = String(client.usuario || client.iptvCode || client.name || username || 'cliente').trim();
      const expIso =
        expMs !== null && Number.isFinite(expMs)
          ? new Date(expMs).toISOString()
          : new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();

      const virtualUser: DbUserRow = {
        id: String(client._id || client.id || `fs-${key}`),
        email: String(client.email || `${displayUser.replace(/\s+/g, '_').toLowerCase()}@iptv.local`),
        recovery_email: '',
        name: displayUser,
        password_hash: null,
        auth_provider: 'email',
        google_uid: null,
        role: 'user',
        service_enabled: isActive ? 1 : 0,
        adult_enabled: isAdultExtra ? 1 : 0,
        super_premium_enabled: clientPaquete === 'Premium' || clientPaquete === 'Deportes' ? 1 : 0,
        plan_tier: mappedTier,
        requested_plan: null,
        requested_packages: '[]',
        iptv_code: displayUser,
        iptv_key: String(client.token || client.iptvKey || key),
        adult_pin_hash: null,
        is_demo: client.isDemo ? 1 : 0,
        service_expires_at: expIso,
        created_at: nowIso,
        last_login_at: nowIso,
      };

      return { user: virtualUser, clientPaquete, isIptvClient: true };
    } catch {
      return null;
    }
  };

  const findIptvIdentityByAccountId = (accountId: string): ResolvedIptvIdentity | null => {
    const cleanId = accountId.trim();
    if (!cleanId) return null;

    const rawUser = db.prepare('SELECT * FROM users WHERE id = ?').get(cleanId) as
      | DbUserRow
      | undefined;
    if (rawUser) {
      const user = enforceDemoExpirationForUser(rawUser);
      return { user, isIptvClient: false };
    }

    const clientRow = db.prepare('SELECT * FROM iptv_clients WHERE id = ?').get(cleanId) as
      | DbIptvClientRow
      | undefined;
    if (!clientRow) return null;

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let isActivo = clientRow.activo === 1;
    const expMs = clientRow.vence_en ? Date.parse(clientRow.vence_en) : NaN;
    if (isActivo && Number.isFinite(expMs) && expMs <= nowMs) {
      isActivo = false;
      db.prepare('UPDATE iptv_clients SET activo = 0, updated_at = ? WHERE id = ?').run(
        nowIso,
        clientRow.id
      );
    }

    const clientPaquete = normalizeClientePaquete(clientRow.paquete);
    const mappedTier: PlanTier =
      clientPaquete === 'Premium' || clientPaquete === 'Deportes'
        ? 'full_futbol'
        : clientPaquete === 'Clasico' || clientPaquete === 'Full'
          ? 'estandar'
          : 'basico';
    const linkedUserAdult = clientRow.linked_user_id
      ? ((db.prepare('SELECT adult_enabled FROM users WHERE id = ?').get(clientRow.linked_user_id) as
          | { adult_enabled: number }
          | undefined)?.adult_enabled === 1)
      : false;

    const virtualUser: DbUserRow = {
      id: clientRow.id,
      email: `${clientRow.usuario.replace(/\s+/g, '_').toLowerCase()}@iptv.local`,
      recovery_email: '',
      name: clientRow.usuario,
      password_hash: null,
      auth_provider: 'email',
      google_uid: null,
      role: 'user',
      service_enabled: isActivo ? 1 : 0,
      adult_enabled: clientRow.adult_enabled === 1 || linkedUserAdult ? 1 : 0,
      super_premium_enabled: clientPaquete === 'Premium' || clientPaquete === 'Deportes' ? 1 : 0,
      plan_tier: mappedTier,
      requested_plan: null,
      requested_packages: '[]',
      iptv_code: clientRow.usuario,
      iptv_key: clientRow.token,
      adult_pin_hash: null,
      is_demo: 0,
      service_expires_at: clientRow.vence_en,
      created_at: clientRow.created_at,
      last_login_at: nowIso,
    };

    return { user: virtualUser, clientPaquete, isIptvClient: true };
  };

  interface PackageFilterSpec {
    label: string;
    tiers: Set<string> | null;
    footballOnly?: boolean;
    allNonAdult?: boolean;
  }

  const resolvePackageFilterSpec = (rawPkgParam: string): PackageFilterSpec | null => {
    const val = normalizeMatchLabel(rawPkgParam);
    if (!val) return null;
    if (val === 'standar' || val === 'pkg-standar' || val === 'pkg-estandar' || val === 'estandar_pkg' || val === 'basico') {
      return {
        label: 'Paquete Standar',
        tiers: new Set(['estandar', 'super_premium_extra', 'free_vod']),
      };
    }
    if (val === 'clasico' || val === 'pkg-clasico' || val === 'pkg-intermedio' || val === 'intermedio' || val === 'full') {
      return {
        label: 'Paquete Clasico',
        tiers: new Set(['estandar', 'intermedio', 'super_premium_extra', 'free_vod']),
      };
    }
    if (val === 'pkg-premium' || val === 'premium' || val === 'premiun' || val === 'vip_total') {
      return {
        label: 'Paquete Premium',
        tiers: new Set(['estandar', 'intermedio', 'premium', 'free_vod', 'super_premium_extra']),
        allNonAdult: true,
      };
    }
    if (val === 'pkg-extra-super-premium' || val === 'super-premium' || val === 'super_premium_extra') {
      return {
        label: 'Paquete Extra Super Premium',
        tiers: new Set(['super_premium_extra']),
      };
    }
    if (val === 'pkg-extra-adultos' || val === 'adultos' || val === 'adult_extra') {
      return {
        label: 'Paquete Extra Adultos +18',
        tiers: new Set(['adult_extra']),
      };
    }
    if (val === 'deportes' || val === 'deporte' || val === 'pkg-deportes') {
      return {
        label: 'Deportes',
        tiers: null,
        footballOnly: true,
      };
    }
    return null;
  };

  const channelMatchesPackageFilter = (ch: DbChannelRow, spec: PackageFilterSpec): boolean => {
    if (spec.footballOnly) {
      if (ch.category === 'adult') return false;
      const g = (ch.genre || '').toLowerCase();
      return (
        ch.category === 'football' ||
        g.includes('deport') ||
        g.includes('fut') ||
        g.includes('fút')
      );
    }
    if (spec.allNonAdult) {
      return ch.category !== 'adult';
    }
    if (!spec.tiers) return true;
    const tier = ch.package_tier || 'estandar';
    if (spec.tiers.has('adult_extra') && ch.category === 'adult') return true;
    return spec.tiers.has(tier);
  };

  const computeOkPackagesSummary = (channelsList: DbChannelRow[]): string[] => {
    const okList: string[] = [];
    const hasEstandar = channelsList.some((c) => c.package_tier === 'estandar' || c.package_tier === 'free_vod');
    const hasIntermedio = channelsList.some((c) => c.package_tier === 'intermedio');
    const hasPremium = channelsList.some((c) => c.package_tier === 'premium' || c.category === 'football');
    const hasSuper = channelsList.some((c) => c.package_tier === 'super_premium_extra');
    const hasAdult = channelsList.some((c) => c.package_tier === 'adult_extra' || c.category === 'adult');
    if (hasEstandar) okList.push('Estandar');
    if (hasIntermedio) okList.push('Intermedio');
    if (hasPremium) okList.push('Premium');
    if (hasSuper) okList.push('SuperPremium');
    if (hasAdult) okList.push('Adultos+18');
    return okList;
  };

  const canIptvIdentityPlayChannel = (
    identity: ResolvedIptvIdentity,
    channel: DbChannelRow,
    assignedSet?: Set<string>
  ): boolean => {
    const { user, clientPaquete, isIptvClient } = identity;
    if (user.role === 'admin') return true;
    if (user.service_enabled !== 1) return false;
    if (channel.category === 'adult' && user.adult_enabled !== 1) return false;

    if (isIptvClient && clientPaquete) {
      if (channel.category === 'adult' || channel.package_tier === 'adult_extra') {
        return user.adult_enabled === 1;
      }
      if (clientPaquete === 'Premium') return true;
      if (clientPaquete === 'Deportes') {
        const g = (channel.genre || '').toLowerCase();
        return (
          channel.category === 'football' ||
          g.includes('deport') ||
          g.includes('fut') ||
          g.includes('fút')
        );
      }
      const tier = channel.package_tier || 'estandar';
      if (tier === 'super_premium_extra' || tier === 'free_vod') return true;
      if (clientPaquete === 'Clasico' || clientPaquete === 'Full') {
        return tier === 'estandar' || tier === 'intermedio';
      }
      return tier === 'estandar';
    }

    if (user.role === 'reseller') {
      return canAccessChannelCategory(user, channel.category) || isFreeBonusMovieOrSeries(channel);
    }

    const effectiveAssigned = assignedSet ?? getUserAssignedChannelIds(user.id);
    if (effectiveAssigned.size > 0) {
      return effectiveAssigned.has(channel.id);
    }

    // Active account without explicit per-channel subset: allow plan tier + bonus VOD
    return canAccessChannelCategory(user, channel.category) || isFreeBonusMovieOrSeries(channel);
  };

  const syncDeviceChannelsForUser = (
    req: Request,
    user: DbUserRow,
    device: DbIptvDeviceRow
  ) => {
    const baseUrl = getAppBaseUrl(req);
    const assignedSet = getUserAssignedChannelIds(user.id);
    const identity: ResolvedIptvIdentity = { user, isIptvClient: false };
    const rows = db
      .prepare('SELECT * FROM channels WHERE is_active = 1 ORDER BY channel_number ASC')
      .all() as DbChannelRow[];

    const matching = rows.filter((ch) => {
      if (!ch.stream_url || !isValidStreamUrl(ch.stream_url)) return false;
      if (!canIptvIdentityPlayChannel(identity, ch, assignedSet)) return false;
      if (device.filter_country && ch.country_code.toUpperCase() !== device.filter_country.toUpperCase()) {
        return false;
      }
      if (device.filter_genre && (ch.genre || '').toLowerCase() !== device.filter_genre.toLowerCase()) {
        return false;
      }
      return true;
    });

    const now = new Date().toISOString();
    db.prepare(`UPDATE iptv_devices SET last_sync_at = ?, status = 'synced' WHERE id = ?`).run(
      now,
      device.id
    );
    const updatedDevice = db
      .prepare('SELECT * FROM iptv_devices WHERE id = ?')
      .get(device.id) as DbIptvDeviceRow;

    const params = new URLSearchParams();
    params.set('key', user.iptv_key || '');
    if (device.filter_country) params.set('country', device.filter_country);
    if (device.filter_genre) params.set('genre', device.filter_genre);

    return {
      device: mapIptvDeviceRow(updatedDevice),
      syncedChannelsCount: matching.length,
      playlistUrl: `${baseUrl}/api/iptv/playlist.m3u?${params.toString()}`,
      m3u8Url: `${baseUrl}/api/iptv/playlist.m3u8?${params.toString()}`,
      xmltvUrl: `${baseUrl}/xmltv.php?key=${encodeURIComponent(user.iptv_key || '')}`,
    };
  };

  app.post('/api/iptv/devices/:id/sync', requireAuth, requireActiveService, (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const device = db
      .prepare('SELECT * FROM iptv_devices WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as DbIptvDeviceRow | undefined;
    if (!device) {
      res.status(404).json({ error: 'Dispositivo IPTV no encontrado.' });
      return;
    }

    const result = syncDeviceChannelsForUser(req, req.user!, device);
    if (req.user!.role !== 'admin' && result.syncedChannelsCount === 0) {
      res.status(403).json({
        error:
          'Tus canales están bloqueados. Selecciona tu plan y espera a que Administración cargue tus canales.',
      });
      return;
    }
    res.json({
      ...result,
      message: `Se enviaron ${result.syncedChannelsCount} canales en vivo a ${device.app_name} (${device.device_name}). Actualiza la lista en tu app.`,
    });
  });

  app.delete('/api/iptv/devices/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '').trim();
    db.prepare('DELETE FROM iptv_devices WHERE id = ? AND user_id = ?').run(id, req.user!.id);
    res.json({ ok: true });
  });

  const buildSmartTvM3uHandler = async (req: Request, res: Response) => {
    const identity = await findIptvIdentityForRequestAsync(req);
    if (!identity) {
      res.status(401).type('text/plain').send('#EXTM3U\n#EXTINF:-1,Clave IPTV invalida\n');
      return;
    }
    const { user, isIptvClient } = identity;
    const nowMs = Date.now();
    const expStrCheck = user.service_expires_at || '';
    const expMsCheck = expStrCheck ? Date.parse(expStrCheck) : NaN;
    const isExpired =
      user.role !== 'admin' && Number.isFinite(expMsCheck) && expMsCheck <= nowMs;
    if ((user.service_enabled !== 1 || isExpired) && user.role !== 'admin') {
      res.status(403).type('text/plain').send('#EXTM3U\n#EXTINF:-1,Servicio pendiente de habilitacion o vencido\n');
      return;
    }

    const countryFilter = readIptvParam(req, 'country').toUpperCase();
    const regionFilter = readIptvParam(req, 'region').toLowerCase();
    const categoryFilter = readIptvParam(req, 'category');
    const genreFilter = readIptvParam(req, 'genre').toLowerCase();
    const languageFilter = readIptvParam(req, 'language').toLowerCase();
    const mediaTypeFilter = readIptvParam(req, 'mediaType').toLowerCase();
    const packageParam = readIptvParam(req, 'package', 'packageId', 'paquete');
    const packageSpec = resolvePackageFilterSpec(packageParam);
    const rawFormat = (readIptvParam(req, 'format', 'output') || 'server').toLowerCase();
    const directMode =
      rawFormat === 'direct' ||
      readIptvParam(req, 'direct') === '1' ||
      readIptvParam(req, 'stream').toLowerCase() === 'direct';
    const useServerProxy = !directMode;
    const baseUrl = getIptvHttpBaseUrl(req);
    const assignedSet = isIptvClient ? new Set<string>() : getUserAssignedChannelIds(user.id);

    let rows = db
      .prepare('SELECT * FROM channels WHERE is_active = 1 ORDER BY channel_number ASC')
      .all() as DbChannelRow[];
    if (rows.length === 0) {
      syncVerifiedSeedChannels();
      rows = db
        .prepare('SELECT * FROM channels WHERE is_active = 1 ORDER BY channel_number ASC')
        .all() as DbChannelRow[];
    }

    const extractDirectM3u8 = (rawUrl: string): string => {
      const trimmed = (rawUrl || '').trim();
      if (!trimmed || !/^https?:\/\//i.test(trimmed)) return '';
      if (isDeadStreamUrl(trimmed)) return '';
      try {
        const parsed = new URL(trimmed);
        const lowHost = parsed.hostname.toLowerCase();
        const lowPath = parsed.pathname.toLowerCase();
        if (
          lowHost === 'localhost' ||
          lowHost === '127.0.0.1' ||
          lowPath.includes('/api/stream/proxy') ||
          lowPath.includes('/api/pro-server/proxy') ||
          lowPath.includes('/api/iptv/') ||
          lowPath.includes('/lista')
        ) {
          return '';
        }
        const looksPlayable =
          /\.(m3u8s?|mp4|mp3|ts|aac|m4a|webm|mkv)$/i.test(lowPath) ||
          lowPath.includes('/hls') ||
          lowPath.includes('/live') ||
          lowPath.includes('/stream') ||
          lowPath.includes('/playlist') ||
          lowPath.includes('/chunklist') ||
          lowPath.includes('/manifest') ||
          lowHost.includes('workers.dev') ||
          parsed.search.toLowerCase().includes('.m3u8');
        return looksPlayable ? parsed.toString() : '';
      } catch {
        return '';
      }
    };

    const playable = rows.filter((ch) => {
      if (!ch.stream_url || !isValidStreamUrl(ch.stream_url)) return false;
      if (!useServerProxy && !extractDirectM3u8(ch.stream_url)) return false;
      if (!canIptvIdentityPlayChannel(identity, ch, assignedSet)) return false;
      if (packageSpec && !channelMatchesPackageFilter(ch, packageSpec)) return false;
      const cMeta = countryByCode.get(ch.country_code as ChannelItem['countryCode']);
      if (regionFilter && (cMeta?.region || 'Internacional').toLowerCase() !== regionFilter) {
        return false;
      }
      if (countryFilter && ch.country_code.toUpperCase() !== countryFilter) return false;
      if (categoryFilter && ch.category !== categoryFilter) return false;
      if (genreFilter && (ch.genre || '').toLowerCase() !== genreFilter) return false;
      if (languageFilter && !(ch.language || '').toLowerCase().includes(languageFilter)) return false;
      if (
        (mediaTypeFilter === 'live' || mediaTypeFilter === 'vod') &&
        (ch.media_type || 'live') !== mediaTypeFilter
      ) {
        return false;
      }
      return true;
    });

    if (user.role !== 'admin' && playable.length === 0) {
      res
        .status(403)
        .type('text/plain')
        .send('#EXTM3U\n#EXTINF:-1,Canales bloqueados: elige tu plan y espera la carga de Administracion\n');
      return;
    }

    const isFirestoreVirtual =
      String(user.id || '').startsWith('fs-') ||
      Boolean(
        !db.prepare('SELECT 1 FROM users WHERE id = ?').get(user.id) &&
          !db.prepare('SELECT 1 FROM iptv_clients WHERE id = ?').get(user.id)
      );
    const gateExpStr = String(
      user.service_expires_at ? Date.parse(user.service_expires_at) : Date.now() + 30 * 24 * 60 * 60 * 1000
    );
    const gateToken = user.iptv_key || '';

    const wrapSmartStreamUrl = (
      directStreamUrl: string,
      chId: string,
      chCategory: ChannelItem['category'],
      chGenre?: string | null,
      seasonNum?: number,
      episodeNum?: number
    ): string => {
      if (!useServerProxy) {
        return extractDirectM3u8(directStreamUrl) || directStreamUrl;
      }
      if (isFirestoreVirtual && gateToken) {
        return `${baseUrl}/api/stream/proxy?url=${encodeURIComponent(directStreamUrl)}&tk=${encodeURIComponent(gateToken)}&exp=${encodeURIComponent(gateExpStr)}&sig=${signGateUrl(directStreamUrl, gateToken, gateExpStr)}`;
      }
      const proInfo = getProServerNode(chId, chCategory, chGenre || undefined);
      const seasonParams =
        seasonNum && episodeNum ? `&season=${seasonNum}&episode=${episodeNum}` : '';
      return `${baseUrl}${proInfo.enabled && !seasonParams ? '/api/pro-server/proxy' : '/api/stream/proxy'}?channelId=${encodeURIComponent(chId)}${seasonParams}&st=${encodeURIComponent(signStreamToken(user.id, chId))}`;
    };

    const lines: string[] = ['#EXTM3U'];
    const seenDirectUrls = new Set<string>();
    for (const ch of playable) {
      const seasonsList = parseChannelSeasons(ch.seasons_json);
      if (seasonsList.length > 0) {
        const cleanSeries = ch.name.replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
        const safeGrp = (ch.genre || 'Series y Novelas').replace(/[\r\n"]+/g, ' ').trim();
        for (const sn of seasonsList) {
          for (const ep of sn.episodes) {
            const rawEpUrl = extractDirectM3u8(ep.streamUrl) || (isValidStreamUrl(ep.streamUrl) ? ep.streamUrl : '');
            if (!rawEpUrl) continue;
            const epUrl = wrapSmartStreamUrl(
              rawEpUrl,
              ch.id,
              ch.category,
              ch.genre,
              sn.seasonNumber,
              ep.episodeNumber
            );
            if (!epUrl || seenDirectUrls.has(epUrl)) continue;
            seenDirectUrls.add(epUrl);
            const epMins = ep.durationMinutes || 45;
            const epTitle = `${cleanSeries} · T${sn.seasonNumber} E${ep.episodeNumber}: ${ep.title} (${ep.duration || `${epMins} min`})`.replace(/[\r\n,"]+/g, ' ').trim();
            lines.push(`#EXTINF:${epMins * 60} tvg-name="${epTitle}" group-title="${safeGrp}",${epTitle}`);
            lines.push(epUrl);
          }
        }
        continue;
      }
      const cleanName = ch.name.replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
      const rawGrp = (ch.genre || '').toLowerCase();
      const cName = countryByCode.get(ch.country_code as ChannelItem['countryCode'])?.name || ch.country_name || ch.country_code || 'Internacional';
      const resolvedGrp =
        ch.category === 'adult'
          ? 'Carpeta Adultos +18'
          : ch.media_type === 'vod'
            ? (ch.genre || 'Películas VOD')
            : /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i.test(ch.name) || /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i.test(rawGrp)
              ? 'Carpeta HBO'
              : ch.category === 'football' || rawGrp.includes('fútbol') || rawGrp.includes('futbol') || rawGrp.includes('deportes')
                ? 'Carpeta Fútbol (Incl. Premium)'
                : ch.category === 'premium' || ch.category === 'mexican_movies' || ch.package_tier === 'intermedio' || (ch.package_tier === 'super_premium_extra' && ch.category !== 'open')
                  ? 'Carpeta Canales Premium (Sin Fútbol)'
                  : `Carpeta País · ${cName} (${ch.country_code || 'INT'})`;
      const safeGrp = resolvedGrp.replace(/[\r\n"]+/g, ' ').trim();
      const streamTarget = wrapSmartStreamUrl(ch.stream_url, ch.id, ch.category, ch.genre);
      if (!streamTarget || seenDirectUrls.has(streamTarget)) continue;
      seenDirectUrls.add(streamTarget);
      const durSecs = ch.media_type === 'vod' && ch.duration_minutes ? ch.duration_minutes * 60 : -1;
      lines.push(`#EXTINF:${durSecs} tvg-name="${cleanName}" group-title="${safeGrp}",${cleanName}`);
      lines.push(streamTarget);
    }

    const isM3u8 = req.path.endsWith('.m3u8');
    const isDownload = readIptvParam(req, 'download') === '1';
    res.setHeader(
      'Content-Type',
      isM3u8 ? 'application/vnd.apple.mpegurl; charset=utf-8' : 'audio/x-mpegurl; charset=utf-8'
    );
    if (isDownload) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="globalvision-${(user.iptv_code || 'tv').replace(/[^a-zA-Z0-9_-]/g, '')}.${isM3u8 ? 'm3u8' : 'm3u'}"`
      );
    }
    const okPackagesList = computeOkPackagesSummary(playable);
    res.setHeader('X-GlobalVision-Server', 'Connected');
    res.setHeader('X-GlobalVision-Package', packageSpec?.label || PLAN_DEFINITIONS[normalizePlanTier(user.plan_tier)].shortName);
    res.setHeader('X-GlobalVision-Packages-OK', okPackagesList.join(','));
    res.setHeader('X-GlobalVision-Channels-Count', String(playable.length));
    res.setHeader('X-GlobalVision-Stream-Mode', useServerProxy ? 'server' : 'direct');
    res.setHeader('Cache-Control', 'no-store');
    res.send(lines.join('\n') + '\n');
  };

  // Explicit CORS ONLY for token/key-authenticated IPTV endpoints required by Smart TV players (SS IPTV, Tizen, webOS)
  const iptvCorsMiddleware = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Origin, Content-Type, Accept, Range, Authorization, X-Requested-With, User-Agent'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };

  app.use(
    [
      '/lista',
      '/lista.m3u',
      '/lista.m8u',
      '/lista.m3u8',
      '/standar.m3u',
      '/standar.m8u',
      '/clasico.m3u',
      '/clasico.m8u',
      '/premium.m3u',
      '/premium.m8u',
      '/premiun.m3u',
      '/premiun.m8u',
      '/api/iptv/playlist.m3u',
      '/api/iptv/playlist.m3u8',
      '/get.php',
      '/xmltv.php',
      '/player_api.php',
      '/panel_api.php',
      '/live',
      '/movie',
      '/series',
    ],
    iptvCorsMiddleware
  );

  app.all('/api/iptv/playlist.m3u', buildSmartTvM3uHandler);
  app.all('/api/iptv/playlist.m3u8', buildSmartTvM3uHandler);
  app.all('/get.php', buildSmartTvM3uHandler);

  // Ruta pública IPTV .m3u y .m8u: /lista.m3u, /lista.m8u, /standar.m3u, /standar.m8u, /clasico.*, /premium.*
  app.all(
    [
      '/lista',
      '/lista.m3u',
      '/lista.m8u',
      '/lista.m3u8',
      '/standar.m3u',
      '/standar.m8u',
      '/clasico.m3u',
      '/clasico.m8u',
      '/premium.m3u',
      '/premium.m8u',
      '/premiun.m3u',
      '/premiun.m8u',
    ],
    async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const usuario = readIptvParam(req, 'usuario', 'username', 'user');
    const token = readIptvParam(req, 'token', 'key', 'password');
    const isM8uFmt =
      readIptvParam(req, 'format', 'output').toLowerCase() === 'm8u' ||
      req.path.toLowerCase().endsWith('.m8u');
    const isHlsFmt =
      readIptvParam(req, 'format', 'output').toLowerCase() === 'hls' ||
      req.path.toLowerCase().endsWith('.m3u8') ||
      isM8uFmt;

    const sendUnauthorized = () => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(401).send('Usuario o token invalido');
    };

    const sendExpired = () => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).send('Cuenta vencida');
    };

    if (!token) {
      sendUnauthorized();
      return;
    }

    // 1. Consultar Firestore (colección "clientes" / "m3u_tokens" y canales en "canales")
    try {
      const queryObj: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.query)) {
        if (typeof v === 'string') queryObj[k] = v;
        else if (Array.isArray(v) && typeof v[0] === 'string') queryObj[k] = v[0];
      }
      const hdrObj: Record<string, string> = {};
      for (const [hk, hv] of Object.entries(req.headers)) {
        if (typeof hv === 'string') hdrObj[hk] = hv;
        else if (Array.isArray(hv) && typeof hv[0] === 'string') hdrObj[hk] = hv[0];
      }
      const reqHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
      const reqProto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
      const fsResp = await firestoreListaHandler({
        httpMethod: req.method,
        path: req.path,
        rawUrl: reqHost ? `${reqProto}://${reqHost}${req.originalUrl}` : req.originalUrl,
        headers: hdrObj,
        queryStringParameters: queryObj,
        body: typeof req.body === 'string' ? req.body : '',
      });
      if (fsResp.statusCode === 200 || fsResp.statusCode === 403 || fsResp.statusCode === 503) {
        if (fsResp.headers) {
          for (const [hk, hv] of Object.entries(fsResp.headers)) {
            res.setHeader(hk, String(hv));
          }
        }
        if (req.method === 'HEAD') {
          res.status(fsResp.statusCode).end();
          return;
        }
        if ((fsResp as { isBase64Encoded?: boolean }).isBase64Encoded && typeof fsResp.body === 'string') {
          res.status(fsResp.statusCode).send(Buffer.from(fsResp.body, 'base64'));
          return;
        }
        res.status(fsResp.statusCode).send(fsResp.body);
        return;
      }
    } catch {
      // Fallback to SQLite check below
    }

    // 2. Fallback SQLite local (si el cliente se guardó solo en SQLite)
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let contractedPkg: ClientePaqueteType = 'Standar';
    let allowAdult = false;
    let resolvedLabelUser = usuario || 'Cliente';
    let fallbackExpMs = nowMs + 365 * 24 * 60 * 60 * 1000;

    const clientRow = db
      .prepare('SELECT * FROM iptv_clients WHERE LOWER(TRIM(token)) = LOWER(?) LIMIT 1')
      .get(token) as DbIptvClientRow | undefined;

    if (clientRow) {
      const linkedUser = clientRow.linked_user_id
        ? (db.prepare('SELECT id, name, email, iptv_code, adult_enabled FROM users WHERE id = ?').get(clientRow.linked_user_id) as
            | { id: string; name: string; email: string; iptv_code: string | null; adult_enabled: number }
            | undefined)
        : undefined;
      if (
        (usuario &&
          !matchesUsuarioQuery(usuario, [
            clientRow.usuario,
            linkedUser?.name,
            linkedUser?.email,
            linkedUser?.iptv_code,
          ])) ||
        clientRow.activo !== 1
      ) {
        sendUnauthorized();
        return;
      }
      const expMs = clientRow.vence_en ? Date.parse(clientRow.vence_en) : NaN;
      if (Number.isFinite(expMs)) {
        fallbackExpMs = expMs;
        if (expMs <= nowMs) {
          db.prepare('UPDATE iptv_clients SET activo = 0, updated_at = ? WHERE id = ?').run(
            nowIso,
            clientRow.id
          );
          sendExpired();
          return;
        }
      }
      contractedPkg = normalizeClientePaquete(clientRow.paquete);
      allowAdult = clientRow.adult_enabled === 1 || linkedUser?.adult_enabled === 1;
      resolvedLabelUser = clientRow.usuario || resolvedLabelUser;
    } else {
      const userRow = db
        .prepare('SELECT * FROM users WHERE LOWER(TRIM(iptv_key)) = LOWER(?) LIMIT 1')
        .get(token) as DbUserRow | undefined;
      if (
        !userRow ||
        (usuario && !matchesUsuarioQuery(usuario, [userRow.iptv_code, userRow.email, userRow.name])) ||
        (userRow.service_enabled !== 1 && userRow.role !== 'admin')
      ) {
        sendUnauthorized();
        return;
      }
      const expStr = userRow.demo_expires_at || userRow.service_expires_at || '';
      const expMs = expStr ? Date.parse(expStr) : NaN;
      if (Number.isFinite(expMs)) {
        fallbackExpMs = expMs;
        if (userRow.role !== 'admin' && expMs <= nowMs) {
          db.prepare('UPDATE users SET service_enabled = 0 WHERE id = ?').run(userRow.id);
          sendExpired();
          return;
        }
      }
      contractedPkg =
        userRow.role === 'admin' || userRow.plan_tier === 'full_futbol' || userRow.plan_tier === 'vip_total'
          ? 'Premium'
          : userRow.plan_tier === 'estandar'
            ? 'Clasico'
            : 'Standar';
      allowAdult = userRow.role === 'admin' || userRow.adult_enabled === 1 || userRow.plan_tier === 'vip_total';
      resolvedLabelUser = userRow.iptv_code || userRow.name || resolvedLabelUser;
    }

    const reqPackageFilter = readIptvParam(req, 'package', 'packageId').toLowerCase();
    if (reqPackageFilter === 'pkg-extra-adultos' && !allowAdult) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(403).send('Adultos +18 requiere suscripcion extra');
      return;
    }

    const lowReqPath = req.path.toLowerCase();
    const pathPkgFilter = /\/standar\.(m3u8?|m8u)$/i.test(lowReqPath)
      ? 'Standar'
      : /\/clasico\.(m3u8?|m8u)$/i.test(lowReqPath)
        ? 'Clasico'
        : /\/premiu[mn]\.(m3u8?|m8u)$/i.test(lowReqPath)
          ? 'Premium'
          : '';
    const pkgQueryParam = readIptvParam(req, 'paquete') || pathPkgFilter;
    const toListaRank = (raw: string): number => {
      const s = raw.toLowerCase();
      if (s.includes('premiu') || s.includes('deport') || s.includes('futbol') || s.includes('vip')) return 3;
      if (s.includes('clasico') || s.includes('full') || s.includes('intermedio') || s === 'estandar') return 2;
      return 1;
    };
    const contractedRank = toListaRank(contractedPkg);
    const requestedRank = pkgQueryParam ? toListaRank(pkgQueryParam) : contractedRank;
    const effectiveRank = Math.min(requestedRank, contractedRank);

    const isTierAllowed = (tierRaw?: string, catRaw?: string, mediaTypeRaw?: string): boolean => {
      const tier = (tierRaw || 'estandar').toLowerCase();
      const cat = (catRaw || 'open').toLowerCase();
      const isAdultItem = cat === 'adult' || tier === 'adult_extra';
      if (reqPackageFilter === 'pkg-extra-adultos') {
        return isAdultItem && allowAdult;
      }
      if (isAdultItem) {
        return allowAdult;
      }
      if (reqPackageFilter === 'pkg-extra-super-premium') {
        return tier === 'super_premium_extra';
      }
      if (mediaTypeRaw === 'vod' || tier === 'free_vod' || tier === 'super_premium_extra') {
        return true;
      }
      if (effectiveRank === 3) return true;
      if (effectiveRank === 2) return tier === 'estandar' || tier === 'intermedio' || cat === 'open' || cat === 'premium' || cat === 'mexican_movies';
      return tier === 'estandar' || cat === 'open';
    };

    const isPlayableDirectUrl = (rawUrl: string): string => {
      const trimmed = (rawUrl || '').trim();
      if (!/^https?:\/\//i.test(trimmed)) return '';
      if (isDeadStreamUrl(trimmed)) return '';
      try {
        const parsed = new URL(trimmed);
        const lowHost = parsed.hostname.toLowerCase();
        const lowPath = parsed.pathname.toLowerCase();
        if (
          lowHost === 'localhost' ||
          lowHost === '127.0.0.1' ||
          lowPath.includes('/proxy') ||
          lowPath.includes('/api/iptv/') ||
          lowPath.includes('/lista')
        ) {
          return '';
        }
        const ok =
          /\.(m3u8s?|mp4|mp3|ts|aac|m4a|webm|mkv)$/i.test(lowPath) ||
          lowPath.includes('/hls') ||
          lowPath.includes('/live') ||
          lowPath.includes('/stream') ||
          lowPath.includes('/playlist') ||
          lowPath.includes('/chunklist') ||
          lowPath.includes('/manifest') ||
          lowHost.includes('workers.dev') ||
          parsed.search.toLowerCase().includes('.m3u8');
        return ok ? parsed.toString() : '';
      } catch {
        return '';
      }
    };

    const localReqHost = toPublicAiStudioHost(
      String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim()
    );
    const localReqProto = readIptvParam(req, 'proto').toLowerCase() === 'https' ? 'https' : 'http';
    const localSiteOrigin = localReqHost ? `${localReqProto}://${localReqHost}` : '';
    const rawFallbackStream = readIptvParam(req, 'stream').toLowerCase();
    const rawFallbackFormat = readIptvParam(req, 'format', 'output').toLowerCase();
    const directRequestedFallback =
      readIptvParam(req, 'direct') === '1' ||
      rawFallbackStream === 'direct' ||
      rawFallbackFormat === 'direct';
    const useServerProxyFallback = !directRequestedFallback;
    const expStrFallback = String(fallbackExpMs);
    const wrapFallbackUrl = (directUrl: string): string => {
      if (!useServerProxyFallback || !localSiteOrigin) return directUrl;
      const sig = signGateUrl(directUrl, token, expStrFallback);
      return `${localSiteOrigin}/api/stream/proxy?url=${encodeURIComponent(directUrl)}&tk=${encodeURIComponent(token)}&exp=${encodeURIComponent(expStrFallback)}&sig=${sig}`;
    };

    const isDownload = readIptvParam(req, 'download') === '1';
    res.setHeader(
      'Content-Type',
      isHlsFmt
        ? 'application/vnd.apple.mpegurl; charset=utf-8'
        : 'audio/x-mpegurl; charset=utf-8'
    );
    if (isDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="lista.${isM8uFmt ? 'm8u' : 'm3u'}"`);
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-GlobalVision-User', resolvedLabelUser);
    res.setHeader('X-GlobalVision-Contracted-Package', contractedPkg);
    res.setHeader('X-GlobalVision-Expires-At', new Date(fallbackExpMs).toISOString());

    const dbChannels = db
      .prepare("SELECT * FROM channels WHERE is_active = 1 ORDER BY channel_number ASC")
      .all() as DbChannelRow[];

    const lines: string[] = ['#EXTM3U'];
    const seen = new Set<string>();
    const seenNames = new Set<string>();
    for (const ch of dbChannels) {
      if (!isTierAllowed(ch.package_tier, ch.category, ch.media_type)) continue;
      const seasonsList = parseChannelSeasons(ch.seasons_json);
      if (seasonsList.length > 0) {
        const cleanSeries = (ch.name || 'Serie').replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
        const safeGrp = (ch.genre || 'Series y Novelas').replace(/[\r\n"]+/g, ' ').trim();
        for (const sn of seasonsList) {
          for (const ep of sn.episodes) {
            const epUrl = isPlayableDirectUrl(ep.streamUrl || '');
            if (!epUrl) continue;
            const epMins = ep.durationMinutes || 45;
            const epTitle = `${cleanSeries} · T${sn.seasonNumber} E${ep.episodeNumber}: ${ep.title} (${ep.duration || `${epMins} min`})`.replace(/[\r\n,"]+/g, ' ').trim();
            lines.push(`#EXTINF:${epMins * 60} tvg-name="${epTitle}" group-title="${safeGrp}",${epTitle}`);
            lines.push(wrapFallbackUrl(epUrl));
          }
        }
        continue;
      }
      const finalUrl = isPlayableDirectUrl(ch.stream_url || '');
      if (!finalUrl) continue;
      const cleanName = (ch.name || 'Canal').replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
      const nameKey = cleanName.toLowerCase();
      if (ch.media_type !== 'vod' && (seen.has(finalUrl) || seenNames.has(nameKey))) continue;
      seen.add(finalUrl);
      if (ch.media_type !== 'vod') seenNames.add(nameKey);
      const rawGrp = (ch.genre || '').toLowerCase();
      const cName = countryByCode.get(ch.country_code as ChannelItem['countryCode'])?.name || ch.country_name || ch.country_code || 'Internacional';
      const isMusicOrRadioCh =
        !/cnn|france 24|dw español|estrella news|negocios tv|actualidad 360/i.test(cleanName) &&
        !rawGrp.includes('noticias & actualidad') &&
        (rawGrp.includes('música') ||
          rawGrp.includes('musica') ||
          rawGrp.includes('videos musicales') ||
          rawGrp.includes('radio') ||
          /\b(radio|radiovisione|fm|stereo|est[eé]reo|mtv|htv|bandamax|telehit|ritmoson|music)\b/i.test(cleanName));
      const resolvedGrp =
        ch.category === 'adult'
          ? 'Carpeta Adultos +18'
          : ch.media_type === 'vod'
            ? (rawGrp.includes('videos musicales') ? `Carpeta Música & Radios · ${cName} (${ch.country_code || 'INT'})` : `Carpeta Películas · ${ch.genre || 'Películas VOD'}`)
            : /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i.test(ch.name) || /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i.test(rawGrp)
              ? 'Carpeta HBO'
              : ch.category === 'football' || rawGrp.includes('fútbol') || rawGrp.includes('futbol') || rawGrp.includes('deportes')
                ? 'Carpeta Fútbol (Incl. Premium)'
                : isMusicOrRadioCh
                  ? `Carpeta Música & Radios · ${cName} (${ch.country_code || 'INT'})`
                  : ch.category === 'premium' || ch.category === 'mexican_movies' || ch.package_tier === 'intermedio' || (ch.package_tier === 'super_premium_extra' && ch.category !== 'open')
                    ? 'Carpeta Canales Premium (Sin Fútbol)'
                    : `Carpeta País · ${cName} (${ch.country_code || 'INT'})`;
      const safeGrp = resolvedGrp.replace(/[\r\n"]+/g, ' ').trim();
      const durSecs = ch.media_type === 'vod' && ch.duration_minutes ? ch.duration_minutes * 60 : -1;
      const safeLogo = (ch.logo_url || '').replace(/[\r\n"]+/g, '').trim();
      const logoAttr = /^https?:\/\//i.test(safeLogo) ? ` tvg-logo="${safeLogo}"` : '';
      lines.push(`#EXTINF:${durSecs} tvg-name="${cleanName}"${logoAttr} group-title="${safeGrp}",${cleanName}`);
      lines.push(wrapFallbackUrl(finalUrl));
    }
    for (const uCh of UNIVERSAL_DIRECT_CHANNELS as Array<{
      nombre: string;
      url: string;
      pais?: string;
      categoria?: string;
      paquete?: string;
      grupo?: string;
      logo?: string;
      activo?: boolean;
    }>) {
      if (uCh.activo === false) continue;
      if (!isTierAllowed(uCh.paquete, uCh.categoria, 'live')) continue;
      const finalUrl = isPlayableDirectUrl(String(uCh.url || ''));
      const cleanName = String(uCh.nombre || '').replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!finalUrl || !cleanName) continue;
      const nameKey = cleanName.toLowerCase();
      if (seen.has(finalUrl) || seenNames.has(nameKey)) continue;
      seen.add(finalUrl);
      seenNames.add(nameKey);
      const rawGrp = String(uCh.grupo || '').toLowerCase();
      const cc = String(uCh.pais || 'INT').toUpperCase();
      const cName = countryByCode.get(cc as ChannelItem['countryCode'])?.name || cc;
      const isMusicOrRadioU =
        !/cnn|france 24|dw español|estrella news|negocios tv|actualidad 360/i.test(cleanName) &&
        !rawGrp.includes('noticias & actualidad') &&
        (rawGrp.includes('música') ||
          rawGrp.includes('musica') ||
          rawGrp.includes('videos musicales') ||
          rawGrp.includes('radio') ||
          /\b(radio|radiovisione|fm|stereo|est[eé]reo|mtv|htv|bandamax|telehit|ritmoson|music)\b/i.test(cleanName));
      const resolvedGrp =
        uCh.categoria === 'adult'
          ? 'Carpeta Adultos +18'
          : /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i.test(cleanName) || /\bhbo(?:\d|\+|[^a-zA-Z]|$)/i.test(rawGrp)
            ? 'Carpeta HBO'
            : uCh.categoria === 'football' || rawGrp.includes('fútbol') || rawGrp.includes('futbol') || rawGrp.includes('deportes')
              ? 'Carpeta Fútbol (Incl. Premium)'
              : isMusicOrRadioU
                ? `Carpeta Música & Radios · ${cName} (${cc})`
                : uCh.categoria === 'premium' || uCh.categoria === 'mexican_movies' || uCh.paquete === 'intermedio' || (uCh.paquete === 'super_premium_extra' && uCh.categoria !== 'open')
                  ? 'Carpeta Canales Premium (Sin Fútbol)'
                  : `Carpeta País · ${cName} (${cc})`;
      const safeGrp = resolvedGrp.replace(/[\r\n"]+/g, ' ').trim();
      const safeLogo = String(uCh.logo || '').replace(/[\r\n"]+/g, '').trim();
      const logoAttr = /^https?:\/\//i.test(safeLogo) ? ` tvg-logo="${safeLogo}"` : '';
      lines.push(`#EXTINF:-1 tvg-name="${cleanName}"${logoAttr} group-title="${safeGrp}",${cleanName}`);
      lines.push(wrapFallbackUrl(finalUrl));
    }
    for (const mv of UNIVERSAL_VOD_MOVIES) {
      const isAdultVod = mv.category_name === 'Películas Adultos +18';
      if (!isTierAllowed(isAdultVod ? 'adult_extra' : 'free_vod', isAdultVod ? 'adult' : 'mexican_movies', 'vod')) continue;
      const finalUrl = isPlayableDirectUrl(String(mv.stream_url || ''));
      const cleanName = String(mv.name || '').replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!finalUrl || !cleanName || seenNames.has(cleanName.toLowerCase())) continue;
      seenNames.add(cleanName.toLowerCase());
      const ccMv = String(mv.country_code || 'INT').toUpperCase();
      const cNameMv = countryByCode.get(ccMv as ChannelItem['countryCode'])?.name || ccMv;
      const rawCatMv = String(mv.category_name || 'Películas VOD');
      const grpLabelMv = isAdultVod
        ? 'Carpeta Adultos +18'
        : rawCatMv === 'Videos Musicales'
          ? `Carpeta Música & Radios · ${cNameMv} (${ccMv})`
          : rawCatMv.startsWith('Pel')
            ? `Carpeta ${rawCatMv}`
            : `Carpeta Películas · ${rawCatMv}`;
      const safeGrp = grpLabelMv.replace(/[\r\n"]+/g, ' ').trim();
      const durSecs = mv.duration_secs || (mv.duration_mins ? mv.duration_mins * 60 : 5400);
      const safeLogo = String(mv.stream_icon || '').replace(/[\r\n"]+/g, '').trim();
      const logoAttr = /^https?:\/\//i.test(safeLogo) ? ` tvg-logo="${safeLogo}"` : '';
      lines.push(`#EXTINF:${durSecs} tvg-name="${cleanName}"${logoAttr} group-title="${safeGrp}",${cleanName}`);
      lines.push(wrapFallbackUrl(finalUrl));
    }
    for (const sr of UNIVERSAL_SERIES_NOVELAS) {
      const isAdultSeries = sr.category_name === 'Películas Adultos +18' || sr.genre === 'Adultos +18';
      if (!isTierAllowed(isAdultSeries ? 'adult_extra' : 'free_vod', isAdultSeries ? 'adult' : 'premium', 'vod')) continue;
      const cleanSeries = String(sr.name || 'Serie').replace(/[\r\n,"]+/g, ' ').replace(/\s+/g, ' ').trim();
      const safeGrp = `Carpeta Series & Novelas · ${String(sr.genre || sr.category_name || 'Series y Novelas').replace(/[\r\n"]+/g, ' ').trim()}`;
      const safeCover = String(sr.cover || '').replace(/[\r\n"]+/g, '').trim();
      const logoAttr = /^https?:\/\//i.test(safeCover) ? ` tvg-logo="${safeCover}"` : '';
      for (const sn of sr.seasons || []) {
        for (const ep of sn.episodes || []) {
          const epUrl = isPlayableDirectUrl(String(ep.stream_url || ''));
          if (!epUrl) continue;
          const epMins = ep.duration_mins || 45;
          const epNum = ep.episode_num || 1;
          const epTitle = `${cleanSeries} · T${sn.seasonNumber} E${epNum}: ${ep.title} (${ep.duration || `${epMins} min`})`.replace(/[\r\n,"]+/g, ' ').trim();
          if (seenNames.has(epTitle.toLowerCase())) continue;
          seenNames.add(epTitle.toLowerCase());
          lines.push(`#EXTINF:${epMins * 60} tvg-name="${epTitle}"${logoAttr} group-title="${safeGrp}",${epTitle}`);
          lines.push(wrapFallbackUrl(epUrl));
        }
      }
    }
    if (lines.length <= 2) {
      lines.push('#EXTINF:-1 tvg-name="Runtime Español Cine",Runtime Español Cine');
      lines.push(wrapFallbackUrl('https://stream.ads.ottera.tv/playlist.m3u8?network_id=2153'));
    }
    res.status(200).send(req.method === 'HEAD' ? '' : `${lines.join('\n')}\n`);
  });

  app.get('/api/iptv-clients', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const isAdminActor = req.user!.role === 'admin';
    const rows = (
      isAdminActor
        ? db.prepare('SELECT * FROM iptv_clients ORDER BY updated_at DESC').all()
        : db
            .prepare(
              'SELECT * FROM iptv_clients WHERE reseller_id = ? OR owner_uid = ? ORDER BY updated_at DESC'
            )
            .all(req.user!.id, req.user!.google_uid || req.user!.id)
    ) as DbIptvClientRow[];

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const mapped = rows.map((r) => {
      let activo = r.activo === 1;
      const expMs = r.vence_en ? Date.parse(r.vence_en) : NaN;
      if (activo && Number.isFinite(expMs) && expMs <= nowMs) {
        activo = false;
        db.prepare('UPDATE iptv_clients SET activo = 0, updated_at = ? WHERE id = ?').run(
          nowIso,
          r.id
        );
      }
      return {
        id: r.id,
        usuario: r.usuario,
        token: r.token,
        paquete: normalizeClientePaquete(r.paquete),
        activo,
        adultEnabled: r.adult_enabled === 1,
        venceEn: r.vence_en,
        ownerUid: r.owner_uid,
        resellerId: r.reseller_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });

    res.json({ clients: mapped });
  });

  app.post('/api/iptv-clients', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const { id, usuario, token, paquete, activo, venceEn, ownerUid, adultEnabled } = req.body as {
      id?: string;
      usuario?: string;
      token?: string;
      paquete?: string;
      activo?: boolean;
      venceEn?: string;
      ownerUid?: string;
      adultEnabled?: boolean;
    };

    const cleanUsuario = typeof usuario === 'string' ? usuario.trim().slice(0, 80) : '';
    if (!cleanUsuario) {
      res.status(400).json({ error: 'Ingresa el nombre de usuario IPTV.' });
      return;
    }

    const cleanToken =
      typeof token === 'string' && /^[a-zA-Z0-9_-]{4,128}$/.test(token.trim())
        ? token.trim()
        : generateIptvKey();
    const cleanId =
      typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id.trim())
        ? id.trim()
        : `cli-${crypto.randomUUID().slice(0, 12)}`;
    const cleanPaquete = normalizeClientePaquete(paquete);
    const parsedExp = venceEn ? Date.parse(venceEn) : NaN;
    const cleanVenceEn = Number.isFinite(parsedExp)
      ? new Date(parsedExp).toISOString()
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const isExpiredNow = Date.parse(cleanVenceEn) <= Date.now();
    const cleanActivo = isExpiredNow ? 0 : activo === false ? 0 : 1;
    const nowIso = new Date().toISOString();
    const cleanOwnerUid =
      (typeof ownerUid === 'string' && ownerUid.trim()) || req.user!.google_uid || req.user!.id;

    const existing = db.prepare('SELECT * FROM iptv_clients WHERE id = ?').get(cleanId) as
      | DbIptvClientRow
      | undefined;

    if (
      existing &&
      req.user!.role !== 'admin' &&
      existing.reseller_id !== req.user!.id &&
      existing.owner_uid !== (req.user!.google_uid || req.user!.id)
    ) {
      res.status(403).json({ error: 'No tienes permiso para modificar este cliente IPTV.' });
      return;
    }

    const tokenConflict = db
      .prepare('SELECT id FROM iptv_clients WHERE token = ? AND id != ? LIMIT 1')
      .get(cleanToken, cleanId) as { id: string } | undefined;
    if (tokenConflict) {
      res.status(409).json({ error: 'Ese token ya está asignado a otro cliente IPTV.' });
      return;
    }

    const cleanAdultEnabled =
      typeof adultEnabled === 'boolean' ? (adultEnabled ? 1 : 0) : existing?.adult_enabled === 1 ? 1 : 0;

    if (existing) {
      db.prepare(
        `UPDATE iptv_clients
         SET usuario = ?, token = ?, paquete = ?, activo = ?, adult_enabled = ?, vence_en = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        cleanUsuario,
        cleanToken,
        cleanPaquete,
        cleanActivo,
        cleanAdultEnabled,
        cleanVenceEn,
        nowIso,
        cleanId
      );
    } else {
      db.prepare(
        `INSERT INTO iptv_clients (id, usuario, token, paquete, activo, adult_enabled, vence_en, owner_uid, reseller_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        cleanId,
        cleanUsuario,
        cleanToken,
        cleanPaquete,
        cleanActivo,
        cleanAdultEnabled,
        cleanVenceEn,
        cleanOwnerUid,
        req.user!.id,
        nowIso,
        nowIso
      );
    }

    res.status(existing ? 200 : 201).json({
      client: {
        id: cleanId,
        usuario: cleanUsuario,
        token: cleanToken,
        paquete: cleanPaquete,
        activo: cleanActivo === 1,
        adultEnabled: cleanAdultEnabled === 1,
        venceEn: cleanVenceEn,
        ownerUid: cleanOwnerUid,
        resellerId: existing?.reseller_id ?? req.user!.id,
      },
    });
  });

  app.post('/api/iptv-clients/sync', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const { clients } = req.body as {
      clients?: Array<{
        id: string;
        usuario: string;
        token: string;
        paquete: string;
        activo: boolean;
        adultEnabled?: boolean;
        venceEn: string;
        ownerUid?: string;
      }>;
    };
    if (!Array.isArray(clients)) {
      res.status(400).json({ error: 'Formato inválido.' });
      return;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const deactivatedByExpiration: string[] = [];

    const tx = db.transaction(() => {
      for (const c of clients) {
        if (!c || typeof c.id !== 'string' || typeof c.token !== 'string' || typeof c.usuario !== 'string') {
          continue;
        }
        const cleanId = c.id.trim().slice(0, 128);
        const cleanToken = c.token.trim().slice(0, 128);
        const cleanUsuario = c.usuario.trim().slice(0, 80);
        if (!cleanId || !cleanToken || !cleanUsuario) continue;
        const cleanPkg = normalizeClientePaquete(c.paquete);
        const expMs = Date.parse(c.venceEn);
        const cleanVence = Number.isFinite(expMs) ? new Date(expMs).toISOString() : nowIso;
        const expired = Number.isFinite(expMs) && expMs <= nowMs;

        const existing = db.prepare('SELECT * FROM iptv_clients WHERE id = ?').get(cleanId) as
          | DbIptvClientRow
          | undefined;
        const nextAdult =
          typeof c.adultEnabled === 'boolean'
            ? c.adultEnabled
              ? 1
              : 0
            : existing?.adult_enabled === 1
              ? 1
              : 0;
        if (existing) {
          if (existing.activo === 0 && c.activo && expired) {
            deactivatedByExpiration.push(cleanId);
          } else {
            const finalActivo = expired ? 0 : c.activo ? 1 : 0;
            if (expired && c.activo) deactivatedByExpiration.push(cleanId);
            db.prepare(
              `UPDATE iptv_clients SET usuario = ?, token = ?, paquete = ?, activo = ?, adult_enabled = ?, vence_en = ?, updated_at = ? WHERE id = ?`
            ).run(cleanUsuario, cleanToken, cleanPkg, finalActivo, nextAdult, cleanVence, nowIso, cleanId);
          }
        } else {
          const finalActivo = expired ? 0 : c.activo ? 1 : 0;
          if (expired && c.activo) deactivatedByExpiration.push(cleanId);
          db.prepare(
            `INSERT OR IGNORE INTO iptv_clients (id, usuario, token, paquete, activo, adult_enabled, vence_en, owner_uid, reseller_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            cleanId,
            cleanUsuario,
            cleanToken,
            cleanPkg,
            finalActivo,
            nextAdult,
            cleanVence,
            (c.ownerUid || req.user!.google_uid || req.user!.id).slice(0, 128),
            req.user!.id,
            nowIso,
            nowIso
          );
        }
      }
    });
    tx();

    res.json({ ok: true, deactivatedByExpiration });
  });

  app.delete('/api/iptv-clients/:id', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const cleanId = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM iptv_clients WHERE id = ?').get(cleanId) as
      | DbIptvClientRow
      | undefined;
    if (!existing) {
      res.json({ ok: true });
      return;
    }
    if (
      req.user!.role !== 'admin' &&
      existing.reseller_id !== req.user!.id &&
      existing.owner_uid !== (req.user!.google_uid || req.user!.id)
    ) {
      res.status(403).json({ error: 'No tienes permiso para eliminar este cliente IPTV.' });
      return;
    }
    db.prepare('DELETE FROM iptv_clients WHERE id = ?').run(cleanId);
    res.json({ ok: true });
  });

  // XMLTV Electronic Program Guide for Smart TV & Android IPTV Apps (TiviMate, Smarters, Televizo, Kodi)
  app.all('/xmltv.php', async (req: Request, res: Response) => {
    const identity = await findIptvIdentityForRequestAsync(req);
    if (!identity || (identity.user.service_enabled !== 1 && identity.user.role !== 'admin')) {
      res.status(401).type('text/plain').send('Unauthorized');
      return;
    }
    const { user, isIptvClient } = identity;

    const escapeXml = (str: string) =>
      str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const pad = (n: number) => String(n).padStart(2, '0');
    const formatXmlDate = (d: Date) =>
      `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00 +0000`;

    const now = new Date();
    const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    const inFourHours = new Date(now.getTime() + 4 * 60 * 60 * 1000);

    const assignedSet = isIptvClient ? new Set<string>() : getUserAssignedChannelIds(user.id);
    const rows = db
      .prepare('SELECT * FROM channels WHERE is_active = 1 ORDER BY channel_number ASC LIMIT 600')
      .all() as DbChannelRow[];

    const playable = rows.filter(
      (ch) =>
        ch.stream_url &&
        isValidStreamUrl(ch.stream_url) &&
        canIptvIdentityPlayChannel(identity, ch, assignedSet)
    );

    const chunks: string[] = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<tv generator-info-name="GlobalVision TV">',
    ];

    for (const ch of playable) {
      chunks.push(
        `  <channel id="${escapeXml(ch.id)}"><display-name>${escapeXml(ch.name)}</display-name></channel>`
      );
    }
    for (const ch of playable) {
      chunks.push(
        `  <programme start="${formatXmlDate(now)}" stop="${formatXmlDate(inTwoHours)}" channel="${escapeXml(ch.id)}"><title lang="es">${escapeXml(ch.current_program)}</title><desc lang="es">${escapeXml(`${ch.genre || ch.category} · ${ch.language || 'Español'}`)}</desc></programme>`
      );
      chunks.push(
        `  <programme start="${formatXmlDate(inTwoHours)}" stop="${formatXmlDate(inFourHours)}" channel="${escapeXml(ch.id)}"><title lang="es">${escapeXml(ch.next_program)}</title></programme>`
      );
    }
    chunks.push('</tv>');

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(chunks.join('\n'));
  });

  // Xtream stream redirect handlers for Android/Smart TV apps (/live/:u/:p/:id & /movie/:u/:p/:id)
  const xtreamStreamRedirectHandler = async (req: Request, res: Response) => {
    const identity = await findIptvIdentityForRequestAsync(req);
    if (!identity || (identity.user.service_enabled !== 1 && identity.user.role !== 'admin')) {
      res.status(401).type('text/plain').send('Unauthorized');
      return;
    }
    const { user, isIptvClient } = identity;
    const assignedSet = isIptvClient ? new Set<string>() : getUserAssignedChannelIds(user.id);
    const rawId = String(req.params.streamId || '').replace(/\.(m3u8|ts|mp4|mkv)$/i, '').trim();
    const numId = Number(rawId);
    if (Number.isFinite(numId) && numId >= 500000) {
      const directList = UNIVERSAL_DIRECT_CHANNELS as Array<{ url?: string }>;
      const directItem = directList[numId - 500000];
      if (directItem?.url && isValidStreamUrl(directItem.url)) {
        res.redirect(302, directItem.url);
        return;
      }
    }
    const channel = Number.isFinite(numId)
      ? (db.prepare('SELECT * FROM channels WHERE channel_number = ? AND is_active = 1 LIMIT 1').get(numId) as DbChannelRow | undefined)
      : (db.prepare('SELECT * FROM channels WHERE id = ? AND is_active = 1 LIMIT 1').get(rawId) as DbChannelRow | undefined);

    if (
      !channel ||
      !channel.stream_url ||
      !isValidStreamUrl(channel.stream_url) ||
      !canIptvIdentityPlayChannel(identity, channel, assignedSet)
    ) {
      res.status(404).type('text/plain').send('Stream not found');
      return;
    }
    res.redirect(302, channel.stream_url);
  };

  app.all('/live/:username/:password/:streamId', xtreamStreamRedirectHandler);
  app.all('/movie/:username/:password/:streamId', xtreamStreamRedirectHandler);
  app.all('/series/:username/:password/:streamId', async (req: Request, res: Response) => {
    const identity = await findIptvIdentityForRequestAsync(req);
    if (!identity || (identity.user.service_enabled !== 1 && identity.user.role !== 'admin')) {
      res.status(401).type('text/plain').send('Unauthorized');
      return;
    }
    const { user, isIptvClient } = identity;
    const assignedSet = isIptvClient ? new Set<string>() : getUserAssignedChannelIds(user.id);
    const rawId = String(req.params.streamId || '').replace(/\.(m3u8|ts|mp4|mkv)$/i, '').trim();
    const epMatch = rawId.match(/^(\d+)_s(\d+)_e(\d+)$/i);
    if (epMatch) {
      const chNum = Number(epMatch[1]);
      const sNum = Number(epMatch[2]);
      const eNum = Number(epMatch[3]);
      const ch = db
        .prepare('SELECT * FROM channels WHERE channel_number = ? AND is_active = 1 LIMIT 1')
        .get(chNum) as DbChannelRow | undefined;
      if (ch && canIptvIdentityPlayChannel(identity, ch, assignedSet)) {
        const seasons = parseChannelSeasons(ch.seasons_json);
        const epUrl = seasons
          .find((s) => s.seasonNumber === sNum)
          ?.episodes.find((ep) => ep.episodeNumber === eNum)?.streamUrl;
        if (epUrl && isValidStreamUrl(epUrl)) {
          res.redirect(302, epUrl);
          return;
        }
      }
    }
    await xtreamStreamRedirectHandler(req, res);
  });

  // Xtream Codes compatible endpoint for Smart TV & Android apps (IPTV Smarters, TiviMate, Televizo, XCIPTV)
  app.all(['/player_api.php', '/panel_api.php'], async (req: Request, res: Response) => {
    const identity = await findIptvIdentityForRequestAsync(req);
    if (!identity || (identity.user.service_enabled !== 1 && identity.user.role !== 'admin')) {
      res.status(401).json({ user_info: { auth: 0 } });
      return;
    }
    const { user, isIptvClient } = identity;
    const assignedSet = isIptvClient ? new Set<string>() : getUserAssignedChannelIds(user.id);

    const action = readIptvParam(req, 'action');
    const baseUrl = getIptvHttpBaseUrl(req);
    const parsed = new URL(baseUrl);
    const expDateTs = user.service_expires_at
      ? Math.floor(Date.parse(user.service_expires_at) / 1000)
      : Math.floor((Date.now() + SESSION_TTL_MS) / 1000);
    if (user.role !== 'admin' && Number.isFinite(expDateTs) && expDateTs * 1000 <= Date.now()) {
      res.status(401).json({ user_info: { auth: 0, status: 'Expired' } });
      return;
    }

    const iptvPort = parsed.hostname.toLowerCase().endsWith('.run.app')
      ? '80'
      : !parsed.port || parsed.port === '80' || parsed.port === '443'
        ? '8080'
        : parsed.port;

    if (!action) {
      res.json({
        user_info: {
          username: user.iptv_code || user.email,
          password: user.iptv_key || '',
          message: 'GlobalVision TV Activo',
          auth: 1,
          status: 'Active',
          exp_date: String(Number.isFinite(expDateTs) ? expDateTs : Math.floor((Date.now() + SESSION_TTL_MS) / 1000)),
          is_trial: user.is_demo === 1 ? '1' : '0',
          active_cons: '0',
          created_at: String(Math.floor(new Date(user.created_at).getTime() / 1000)),
          max_connections: '5',
          allowed_output_formats: ['m3u8', 'ts'],
        },
        server_info: {
          url: parsed.hostname,
          port: iptvPort,
          https_port: '443',
          server_protocol: 'http',
          rtmp_port: '1935',
          timezone: 'America/Lima',
          timestamp_now: Math.floor(Date.now() / 1000),
          time_now: new Date().toISOString().replace('T', ' ').slice(0, 19),
        },
      });
      return;
    }

    const liveCategories = [
      { category_id: 'open', category_name: 'Señal Abierta por País (40 Países)' },
      { category_id: 'Infantil / Kids', category_name: 'Infantil / Kids (Español)' },
      { category_id: 'HBO & Cine Premium', category_name: 'HBO & Cine Premium' },
      { category_id: 'Películas / Cable Cine', category_name: 'Cable de Películas (TNT · Cinecanal)' },
      { category_id: 'premium', category_name: 'Canales Premium y Series' },
      { category_id: 'football', category_name: 'Fútbol en Vivo' },
      { category_id: 'Noticias', category_name: 'Noticias del Mundo (Trad. Español)' },
      { category_id: 'Documentales', category_name: 'Documentales (Trad. Español)' },
      { category_id: 'Música', category_name: 'Música y Conciertos' },
      { category_id: 'adult', category_name: 'Adultos +18' },
    ];

    const vodCategories = [
      { category_id: 'Cine en Español', category_name: 'Cine en Español (Clásicos Reales)' },
      { category_id: 'Estrenos Acción', category_name: 'Cine de Acción y Western' },
      { category_id: 'Estrenos Comedia', category_name: 'Cine de Comedia y Musical' },
      { category_id: 'Estrenos Terror', category_name: 'Cine de Terror y Suspenso' },
      { category_id: 'Estrenos Drama', category_name: 'Drama y Cine Negro' },
      { category_id: 'Estrenos Ciencia Ficción', category_name: 'Cine de Ciencia Ficción' },
      { category_id: 'Estrenos Animación', category_name: 'Animación y Cine Familiar' },
      { category_id: 'mexican_movies', category_name: 'Cine Mexicano Clásico' },
      ...(canAccessChannelCategory(user, 'adult')
        ? [{ category_id: 'Películas Adultos +18', category_name: 'Películas Adultos +18 (Extra +18)' }]
        : []),
    ];

    const seriesCategories = [
      { category_id: 'Series Narco', category_name: 'Series & Novelas Narco' },
      { category_id: 'Novelas Estelares', category_name: 'Novelas Estelares' },
      { category_id: 'Novelas Pasión', category_name: 'Novelas Pasión' },
      { category_id: 'Series Tortura y Crimen', category_name: 'Series Tortura y Crimen' },
      { category_id: 'Series Depresión y Drama', category_name: 'Series Depresión y Drama' },
      { category_id: 'Series Muertes y Suspenso', category_name: 'Series Muertes y Suspenso' },
    ];

    const mapLiveCategoryId = (ch: DbChannelRow): string =>
      ch.genre === 'Infantil / Kids' ||
      ch.genre === 'HBO & Cine Premium' ||
      ch.genre === 'Películas / Cable Cine' ||
      ch.genre === 'Noticias' ||
      ch.genre === 'Documentales' ||
      ch.genre === 'Música'
        ? ch.genre
        : ch.category;

    if (action === 'get_live_categories') {
      res.json(
        liveCategories
          .filter((c) => {
            if (c.category_id === 'adult') return canAccessChannelCategory(user, 'adult');
            return true;
          })
          .map((c) => ({ ...c, parent_id: 0 }))
      );
      return;
    }

    if (action === 'get_vod_categories') {
      res.json(vodCategories.map((c) => ({ ...c, parent_id: 0 })));
      return;
    }

    if (action === 'get_series_categories') {
      res.json(seriesCategories.map((c) => ({ ...c, parent_id: 0 })));
      return;
    }

    if (action === 'get_live_streams') {
      const rows = db
        .prepare("SELECT * FROM channels WHERE is_active = 1 AND COALESCE(media_type, 'live') = 'live' ORDER BY channel_number ASC")
        .all() as DbChannelRow[];
      const catFilter = readIptvParam(req, 'category_id');
      const seenUrls = new Set<string>();
      const seenNames = new Set<string>();
      const streams = rows
        .filter((ch) => {
          if (!ch.stream_url || !isValidStreamUrl(ch.stream_url)) return false;
          if (!canIptvIdentityPlayChannel(identity, ch, assignedSet)) return false;
          const u = ch.stream_url.trim();
          const nk = (ch.name || '').trim().toLowerCase();
          if (seenUrls.has(u) || seenNames.has(nk)) return false;
          seenUrls.add(u);
          seenNames.add(nk);
          if (!catFilter) return true;
          return (
            mapLiveCategoryId(ch) === catFilter ||
            ch.category === catFilter ||
            (ch.genre || '') === catFilter
          );
        })
        .map((ch) => ({
          num: ch.channel_number,
          name: ch.name,
          stream_type: 'live',
          stream_id: ch.channel_number,
          stream_icon: ch.logo_url || '',
          epg_channel_id: ch.id,
          added: '1700000000',
          category_id: mapLiveCategoryId(ch),
          custom_sid: '',
          tv_archive: 0,
          direct_source: ch.stream_url,
          tv_archive_duration: 0,
        }));

      const directList = UNIVERSAL_DIRECT_CHANNELS as Array<{
        nombre: string;
        url: string;
        grupo?: string;
        categoria?: string;
        logo?: string;
        activo?: boolean;
      }>;
      for (let i = 0; i < directList.length; i++) {
        const uCh = directList[i];
        if (uCh.activo === false) continue;
        const u = String(uCh.url || '').trim();
        const nm = String(uCh.nombre || '').trim();
        const nk = nm.toLowerCase();
        if (!u || !nm || !isValidStreamUrl(u) || seenUrls.has(u) || seenNames.has(nk)) continue;
        const cat = (uCh.categoria || 'open') as ChannelCategory;
        if (!canAccessChannelCategory(user, cat)) continue;
        const catId = cat === 'football' ? 'football' : cat === 'premium' ? 'premium' : 'open';
        if (catFilter && catId !== catFilter && (uCh.grupo || '') !== catFilter) continue;
        seenUrls.add(u);
        seenNames.add(nk);
        streams.push({
          num: streams.length + 1,
          name: nm,
          stream_type: 'live',
          stream_id: 500000 + i,
          stream_icon: String(uCh.logo || ''),
          epg_channel_id: `wld_${i + 1}`,
          added: '1700000000',
          category_id: catId,
          custom_sid: '',
          tv_archive: 0,
          direct_source: u,
          tv_archive_duration: 0,
        });
      }
      res.json(streams);
      return;
    }

    if (action === 'get_vod_streams') {
      const rows = db
        .prepare(
          "SELECT * FROM channels WHERE is_active = 1 AND (media_type = 'vod' OR category = 'mexican_movies') AND id NOT LIKE 'ser-%' ORDER BY channel_number ASC"
        )
        .all() as DbChannelRow[];
      const catFilter = readIptvParam(req, 'category_id');
      const streams = rows
        .filter((ch) => {
          if (!ch.stream_url || !isValidStreamUrl(ch.stream_url)) return false;
          if (!canIptvIdentityPlayChannel(identity, ch, assignedSet)) return false;
          if (!catFilter) return true;
          return ch.genre === catFilter || ch.category === catFilter;
        })
        .map((ch) => ({
          num: ch.channel_number,
          name: ch.name,
          stream_type: 'movie',
          stream_id: ch.channel_number,
          stream_icon: ch.logo_url || '',
          rating: '5',
          rating_5based: 5,
          added: '1700000000',
          category_id: ch.genre || ch.category,
          container_extension: ch.stream_url.toLowerCase().includes('.mp4') ? 'mp4' : 'm3u8',
          custom_sid: '',
          direct_source: ch.stream_url,
        }));
      res.json(streams);
      return;
    }

    if (action === 'get_vod_info') {
      const vodId = Number(readIptvParam(req, 'vod_id') || 0);
      const ch = db
        .prepare('SELECT * FROM channels WHERE channel_number = ? AND is_active = 1 LIMIT 1')
        .get(vodId) as DbChannelRow | undefined;
      if (!ch || !canIptvIdentityPlayChannel(identity, ch, assignedSet)) {
        res.json({});
        return;
      }
      const mins = ch.duration_minutes && ch.duration_minutes > 0 ? ch.duration_minutes : 105;
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      const hhmmss = `${String(hrs).padStart(2, '0')}:${String(rem).padStart(2, '0')}:00`;
      res.json({
        info: {
          name: ch.name,
          plot: ch.current_program,
          genre: ch.genre || 'Películas',
          releasedate: '2025',
          director: 'GlobalVision Cinema',
          duration: hhmmss,
          duration_secs: mins * 60,
        },
        movie_data: {
          stream_id: ch.channel_number,
          name: ch.name,
          added: '1700000000',
          category_id: ch.genre || ch.category,
          container_extension: ch.stream_url.toLowerCase().includes('.mp4') ? 'mp4' : 'm3u8',
          direct_source: ch.stream_url,
        },
      });
      return;
    }

    if (action === 'get_series') {
      const rows = db
        .prepare("SELECT * FROM channels WHERE is_active = 1 AND id LIKE 'ser-%' ORDER BY channel_number ASC")
        .all() as DbChannelRow[];
      const catFilter = readIptvParam(req, 'category_id');
      const seriesList = rows
        .filter((ch) => {
          if (!canIptvIdentityPlayChannel(identity, ch, assignedSet)) return false;
          if (!catFilter) return true;
          return ch.genre === catFilter;
        })
        .map((ch) => ({
          num: ch.channel_number,
          name: ch.name,
          series_id: ch.channel_number,
          cover: ch.logo_url || '',
          plot: ch.current_program,
          cast: ch.next_program,
          director: 'GlobalVision Series',
          genre: ch.genre || 'Series',
          releaseDate: '2025',
          last_modified: '1700000000',
          rating: '5',
          rating_5based: 5,
          category_id: ch.genre || 'Series Narco',
        }));
      res.json(seriesList);
      return;
    }

    if (action === 'get_series_info') {
      const seriesId = Number(readIptvParam(req, 'series_id') || 0);
      const ch = db
        .prepare('SELECT * FROM channels WHERE channel_number = ? AND is_active = 1 LIMIT 1')
        .get(seriesId) as DbChannelRow | undefined;
      if (!ch || !canIptvIdentityPlayChannel(identity, ch, assignedSet)) {
        res.json({ seasons: [], info: {}, episodes: {} });
        return;
      }
      const seasonsList = parseChannelSeasons(ch.seasons_json);
      const episodesMap: Record<string, unknown[]> = {};
      const xtreamSeasons = seasonsList.map((s) => {
        episodesMap[String(s.seasonNumber)] = s.episodes.map((ep) => ({
          id: `${ch.channel_number}_s${s.seasonNumber}_e${ep.episodeNumber}`,
          episode_num: ep.episodeNumber,
          title: ep.title,
          container_extension: ep.streamUrl.toLowerCase().includes('.mp4') ? 'mp4' : 'm3u8',
          info: {
            plot: ep.synopsis || ep.title,
            duration: ep.duration || `${ep.durationMinutes || 45} min`,
            duration_secs: (ep.durationMinutes || 45) * 60,
          },
          season: s.seasonNumber,
          direct_source: ep.streamUrl,
        }));
        return {
          air_date: s.year || '2024',
          episode_count: s.episodes.length,
          id: s.seasonNumber,
          name: s.title,
          overview: s.title,
          season_number: s.seasonNumber,
        };
      });
      res.json({
        seasons: xtreamSeasons,
        info: {
          name: ch.name,
          plot: ch.current_program,
          cast: ch.next_program,
          genre: ch.genre || 'Series',
          releaseDate: seasonsList[0]?.year || '2024',
        },
        episodes: episodesMap,
      });
      return;
    }

    if (action === 'get_short_epg' || action === 'get_simple_data_table') {
      const streamNum = Number(readIptvParam(req, 'stream_id') || 0);
      const ch = db
        .prepare('SELECT * FROM channels WHERE channel_number = ? LIMIT 1')
        .get(streamNum) as DbChannelRow | undefined;
      if (!ch) {
        res.json({ epg_listings: [] });
        return;
      }
      const nowSec = Math.floor(Date.now() / 1000);
      res.json({
        epg_listings: [
          {
            id: `${ch.channel_number}1`,
            epg_id: ch.id,
            title: Buffer.from(ch.current_program, 'utf-8').toString('base64'),
            lang: 'es',
            start: new Date(nowSec * 1000).toISOString().replace('T', ' ').slice(0, 19),
            end: new Date((nowSec + 7200) * 1000).toISOString().replace('T', ' ').slice(0, 19),
            description: Buffer.from(`${ch.genre || ''} · ${ch.language || 'Español'}`, 'utf-8').toString('base64'),
            channel_id: ch.id,
            start_timestamp: String(nowSec),
            stop_timestamp: String(nowSec + 7200),
          },
        ],
      });
      return;
    }

    res.json([]);
  });

  // ==================== CHANNEL SUPPORT TICKETS (USER) ====================

  app.get('/api/support/tickets', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM channel_support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(req.user!.id) as Array<{
      id: string;
      user_id: string;
      channel_id: string | null;
      channel_name: string;
      issue_type: string;
      description: string;
      status: 'open' | 'resolved';
      admin_note: string;
      created_at: string;
      resolved_at: string | null;
    }>;
    res.json({
      tickets: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        userName: req.user!.name,
        userEmail: req.user!.email,
        channelId: r.channel_id,
        channelName: r.channel_name,
        issueType: r.issue_type,
        description: r.description,
        status: r.status,
        adminNote: r.admin_note,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      })),
    });
  });

  app.post('/api/support/tickets', requireAuth, (req: AuthenticatedRequest, res) => {
    const { channelId, channelName, issueType, description } = req.body as {
      channelId?: string;
      channelName?: string;
      issueType?: string;
      description?: string;
    };

    const cleanChannel = typeof channelName === 'string' ? channelName.trim().slice(0, 80) : '';
    const cleanIssue = typeof issueType === 'string' ? issueType.trim().slice(0, 60) : 'Sin señal';
    const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 400) : '';
    if (!cleanChannel) {
      res.status(400).json({ error: 'Indica el nombre del canal con inconveniente.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO channel_support_tickets (id, user_id, channel_id, channel_name, issue_type, description, status, admin_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', '', ?)`
    ).run(id, req.user!.id, channelId || null, cleanChannel, cleanIssue, cleanDesc || cleanIssue, now);

    pushEventToAdmins('support_ticket', {
      channelName: cleanChannel,
      userName: req.user!.name,
      issueType: cleanIssue,
    });

    res.status(201).json({
      ok: true,
      message: `Reporte de soporte enviado para "${cleanChannel}". El administrador lo revisará desde Soporte de Canales.`,
    });
  });

  // ==================== MEDIA STREAMING SERVER ====================

  // Authorized stream feed descriptor for a specific channel (enforces Plan Tier or user_channels assignment)
  app.get('/api/stream/:channelId/feed', requireAuth, requireActiveService, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const channelId = String(req.params.channelId || '').trim();
    const channel = db
      .prepare('SELECT * FROM channels WHERE id = ? AND is_active = 1')
      .get(channelId) as DbChannelRow | undefined;

    if (!channel) {
      res.status(404).json({ error: 'Canal no encontrado o desactivado.' });
      return;
    }

    if (!canUserPlayChannel(user, channel)) {
      const reqPlan = getRequiredPlanForCategory(channel.category);
      res.status(403).json({
        code: 'PLAN_UPGRADE_REQUIRED',
        requiredPlan: reqPlan,
        error: `Canal bloqueado (${PLAN_DEFINITIONS[reqPlan].name}). Elige tu plan y espera a que Administración cargue tus canales.`,
      });
      return;
    }

    const reqSeason = Number(req.query.season || 0);
    const reqEpisode = Number(req.query.episode || 0);
    const seasonsList = parseChannelSeasons(channel.seasons_json);
    let effectiveStreamUrl = channel.stream_url;
    let episodeQuerySuffix = '';

    if (seasonsList.length > 0) {
      const targetSeason =
        (reqSeason > 0 ? seasonsList.find((s) => s.seasonNumber === reqSeason) : undefined) ||
        seasonsList[0];
      const targetEpisode =
        (reqEpisode > 0
          ? targetSeason?.episodes.find((ep) => ep.episodeNumber === reqEpisode)
          : undefined) || targetSeason?.episodes[0];
      if (targetEpisode?.streamUrl) {
        effectiveStreamUrl = targetEpisode.streamUrl;
        episodeQuerySuffix = `&season=${targetSeason.seasonNumber}&episode=${targetEpisode.episodeNumber}`;
      }
    }

    const streamToken = signStreamToken(user.id, channel.id);
    const hasExternalStream = Boolean(effectiveStreamUrl && effectiveStreamUrl.trim());
    const playbackMode = hasExternalStream
      ? effectiveStreamUrl.toLowerCase().includes('.m3u8')
        ? 'hls'
        : 'video'
      : 'broadcast_av';

    const proxyStreamUrl = hasExternalStream
      ? `/api/stream/proxy?channelId=${encodeURIComponent(channel.id)}&st=${encodeURIComponent(streamToken)}${episodeQuerySuffix}`
      : '';
    const proInfo = getProServerNode(channel.id, channel.category, channel.genre);
    const proProxyUrl =
      hasExternalStream && proInfo.enabled
        ? `/api/pro-server/proxy?channelId=${encodeURIComponent(channel.id)}&st=${encodeURIComponent(streamToken)}${episodeQuerySuffix}`
        : '';

    // Deterministic audio/visual signature per channel
    let hashSum = 0;
    for (let i = 0; i < channel.id.length; i++) {
      hashSum = (hashSum * 31 + channel.id.charCodeAt(i)) % 997;
    }
    const scaleNotes = [220, 246.94, 261.63, 293.66, 329.63, 349.23, 392.0, 440.0];
    const baseFreqHz = scaleNotes[hashSum % scaleNotes.length];
    const tempoBpm =
      channel.category === 'football'
        ? 124
        : channel.category === 'mexican_movies'
          ? 76
          : channel.category === 'premium'
            ? 96
            : 108;

    res.json({
      channel: mapChannelRow(channel, undefined, user),
      playbackMode,
      streamUrl: effectiveStreamUrl,
      proxyStreamUrl,
      streamToken,
      proServer: {
        enabled: proInfo.enabled,
        nodeName: proInfo.nodeName,
        protocol: proInfo.protocol,
        proProxyUrl,
        channelSignature: `${proInfo.nodeName} · ${channel.short_code}`,
      },
      broadcastMeta: {
        baseFreqHz,
        tempoBpm,
        genre: channel.category,
      },
    });
  });

  // SSRF-hardened CORS anti-freeze relay proxy with mirror failover & VOD Range support
  app.get('/api/stream/proxy', async (req: Request, res: Response) => {
    // Delegate URL relay requests (?url=...) without channelId to standalone streamGateProxyHandler (supports both gated & allowlisted hosts)
    if (req.query.url && !req.query.channelId) {
      try {
        const qObj: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.query)) {
          if (typeof v === 'string') qObj[k] = v;
          else if (Array.isArray(v) && typeof v[0] === 'string') qObj[k] = v[0];
        }
        const hdrObj: Record<string, string> = {};
        for (const [hk, hv] of Object.entries(req.headers)) {
          if (typeof hv === 'string') hdrObj[hk] = hv;
          else if (Array.isArray(hv) && typeof hv[0] === 'string') hdrObj[hk] = hv[0];
        }

        let verifiedTokenStatus: { checked: boolean; ok: boolean; reason?: string } | undefined;
        const cleanTk = String(qObj.tk || '').trim();
        if (cleanTk) {
          const nowMs = Date.now();
          const localClient = db
            .prepare('SELECT * FROM iptv_clients WHERE LOWER(TRIM(token)) = LOWER(?) LIMIT 1')
            .get(cleanTk) as DbIptvClientRow | undefined;
          if (localClient) {
            const cExp = localClient.vence_en ? Date.parse(localClient.vence_en) : NaN;
            if (localClient.activo !== 1 || (Number.isFinite(cExp) && cExp <= nowMs)) {
              verifiedTokenStatus = { checked: true, ok: false, reason: 'Acceso vencido o desactivado.' };
            } else {
              verifiedTokenStatus = { checked: true, ok: true };
            }
          } else {
            const localUser = db
              .prepare('SELECT * FROM users WHERE LOWER(TRIM(iptv_key)) = LOWER(?) LIMIT 1')
              .get(cleanTk) as DbUserRow | undefined;
            if (localUser) {
              const enforced = enforceDemoExpirationForUser(localUser);
              const uExp = enforced.service_expires_at ? Date.parse(enforced.service_expires_at) : NaN;
              if (
                (enforced.service_enabled !== 1 && enforced.role !== 'admin') ||
                (enforced.role !== 'admin' && Number.isFinite(uExp) && uExp <= nowMs)
              ) {
                verifiedTokenStatus = { checked: true, ok: false, reason: 'Cuenta vencida o desactivada.' };
              } else {
                verifiedTokenStatus = { checked: true, ok: true };
              }
            } else {
              const fsCheck = await resolveFirestoreTokenClient('', cleanTk).catch(() => ({
                client: null,
                transientError: true,
                expMs: null,
              }));
              if (fsCheck.client) {
                const isExp = fsCheck.expMs !== null && Number.isFinite(fsCheck.expMs) && fsCheck.expMs <= nowMs;
                if (fsCheck.client.activo === false || isExp) {
                  verifiedTokenStatus = { checked: true, ok: false, reason: 'Acceso vencido o desactivado.' };
                } else {
                  verifiedTokenStatus = { checked: true, ok: true };
                }
              } else if (!fsCheck.transientError) {
                verifiedTokenStatus = { checked: true, ok: false, reason: 'Token revocado o inexistente.' };
              }
            }
          }
        }

        const proxyResp = await streamGateProxyHandler({
          httpMethod: req.method,
          path: req.path,
          queryStringParameters: qObj,
          headers: hdrObj,
          verifiedTokenStatus,
        });
        if (proxyResp.headers) {
          for (const [hk, hv] of Object.entries(proxyResp.headers)) {
            res.setHeader(hk, String(hv));
          }
        }
        const outBody = proxyResp.isBase64Encoded
          ? Buffer.from(String(proxyResp.body || ''), 'base64')
          : proxyResp.body || '';
        res.status(proxyResp.statusCode || 200).send(outBody);
        return;
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Error en el proxy de transmisión.',
        });
        return;
      }
    }

    const channelId = String(req.query.channelId || '').trim();
    const streamToken = String(req.query.st || '').trim();
    const subUrl = String(req.query.url || '').trim();
    const subSig = String(req.query.sig || '').trim();
    const reqSeason = Number(req.query.season || 0);
    const reqEpisode = Number(req.query.episode || 0);

    if (!channelId || !streamToken) {
      res.status(401).json({ error: 'Token de transmisión requerido.' });
      return;
    }

    const verified = verifyStreamToken(streamToken);
    if (!verified || verified.channelId !== channelId) {
      res.status(401).json({ error: 'Token de transmisión inválido o expirado.' });
      return;
    }

    const identity = findIptvIdentityByAccountId(verified.userId);
    if (!identity || (identity.user.service_enabled !== 1 && identity.user.role !== 'admin')) {
      res.status(403).json({ error: 'Servicio no habilitado.' });
      return;
    }

    const channel = db
      .prepare('SELECT * FROM channels WHERE id = ? AND is_active = 1')
      .get(channelId) as DbChannelRow | undefined;
    if (!channel || !canIptvIdentityPlayChannel(identity, channel)) {
      res.status(403).json({ error: 'Canal no autorizado para tu plan.' });
      return;
    }

    let primaryTargetUrl = channel.stream_url;
    if (!subUrl && reqSeason > 0 && reqEpisode > 0) {
      const seasonsList = parseChannelSeasons(channel.seasons_json);
      const epUrl = seasonsList
        .find((s) => s.seasonNumber === reqSeason)
        ?.episodes.find((ep) => ep.episodeNumber === reqEpisode)?.streamUrl;
      if (epUrl) {
        primaryTargetUrl = epUrl;
      }
    }

    if (subUrl && !verifySubUrl(channelId, streamToken, subUrl, subSig)) {
      res.status(403).json({ error: 'Segmento o sub-lista no firmada para este canal.' });
      return;
    }

    const candidates = subUrl
      ? [subUrl]
      : getSameChannelMirrorUrls(channel.id, primaryTargetUrl);

    if (candidates.length === 0) {
      res.status(404).json({ error: 'Este canal no tiene una URL de stream externa asignada.' });
      return;
    }

    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    let upstream: globalThis.Response | null = null;
    let targetUrl: URL | null = null;
    let activeCandidate = candidates[0];
    let lastError = 'No se pudo conectar al servidor de origen.';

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
        const timeoutSig = AbortSignal.timeout(10000);
        const combinedSignal =
          typeof AbortSignal.any === 'function'
            ? AbortSignal.any([abortController.signal, timeoutSig])
            : timeoutSig;
        const result = await fetchWithSafeRedirects(
          candidateUrl,
          {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, video/mp4, */*',
            ...(originHeader ? { Referer: `${originHeader}/`, Origin: originHeader } : {}),
            ...(req.headers.range ? { Range: String(req.headers.range) } : {}),
          },
          combinedSignal
        );

        if (result.response.ok || result.response.status === 206) {
          upstream = result.response;
          targetUrl = result.finalUrl;
          activeCandidate = candidateUrl;
          break;
        }
        lastError = `El origen respondió con estado ${result.response.status}.`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
      }
    }

    if (!upstream || !targetUrl) {
      if (!res.headersSent) {
        res.status(502).json({ error: lastError });
      }
      return;
    }

    try {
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
          (!subUrl && primaryTargetUrl.toLowerCase().includes('.m3u8')));

      const aacRequested = String(req.query.aac || '').trim() === '1';
      const buildProxyLink = (rawTarget: string, aacMode = false) => {
        const resolved = new URL(rawTarget, targetUrl!).toString();
        const sig = signSubUrl(channelId, streamToken, resolved);
        const aacParam = aacMode ? '&aac=1' : '';
        return `/api/stream/proxy?channelId=${encodeURIComponent(channelId)}&st=${encodeURIComponent(streamToken)}&url=${encodeURIComponent(resolved)}${aacParam}&sig=${encodeURIComponent(sig)}`;
      };

      if (isPlaylist) {
        const playlistText = await upstream.text();
        if (playlistText.trimStart().startsWith('#EXTM3U')) {
          const useAacRewrite = aacRequested || manifestNeedsAacAudioRewrite(playlistText, targetUrl.toString());
          const rewritten = playlistText
            .split(/\r?\n/)
            .map((line) => {
              const trimmed = line.trim();
              if (!trimmed) return line;
              if (trimmed.startsWith('#')) {
                let updated = line;
                if (useAacRewrite && /^#EXT-X-STREAM-INF:/i.test(trimmed)) {
                  updated = updated.replace(/CODECS="([^"]+)"/i, (m, codecsVal: string) => {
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
                return updated.replace(/URI="([^"]+)"/g, (_m, uriVal: string) => {
                  try {
                    return `URI="${buildProxyLink(uriVal, useAacRewrite)}"`;
                  } catch {
                    return `URI="${uriVal}"`;
                  }
                });
              }
              try {
                return buildProxyLink(trimmed, useAacRewrite);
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

      if (/\.ts(\?|$)/i.test(targetUrl.pathname) || contentType.includes('mp2t')) {
        const rawBuf = Buffer.from(await upstream.arrayBuffer());
        const pmt = inspectMpegTsCodecs(rawBuf);
        const shouldTranscode =
          pmt.needsAudioTranscode ||
          pmt.needsVideoTranscode ||
          (aacRequested && !pmt.hasAac);
        const outBuf = shouldTranscode
          ? await transcodeMpegTsMp2ToAac(rawBuf, targetUrl.toString(), { forceIfUnknown: aacRequested })
          : rawBuf;
        res.status(upstream.status);
        res.setHeader('Content-Type', contentType || 'video/mp2t');
        res.setHeader('Content-Length', String(outBuf.length));
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.send(outBuf);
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
      res.setHeader('Cache-Control', 'public, max-age=60');

      if (upstream.body) {
        const nodeStream = Readable.fromWeb(
          upstream.body as unknown as import('stream/web').ReadableStream
        );
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        nodeStream.pipe(res);
      } else {
        res.end();
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'No se pudo conectar al servidor de origen.',
        });
      }
    }
  });

  // Dedicated Pro Server Relay for Super Premium, Pay-TV & World Sports channels (never overlays other channels)
  app.get('/api/pro-server/proxy', async (req: Request, res: Response) => {
    const channelId = String(req.query.channelId || '').trim();
    const streamToken = String(req.query.st || '').trim();
    const subUrl = String(req.query.url || '').trim();
    const subSig = String(req.query.sig || '').trim();

    if (!channelId || !streamToken) {
      res.status(401).json({ error: 'Token de Servidor Pro requerido.' });
      return;
    }

    const verified = verifyStreamToken(streamToken);
    if (!verified || verified.channelId !== channelId) {
      res.status(401).json({ error: 'Token de Servidor Pro inválido o expirado.' });
      return;
    }

    const identity = findIptvIdentityByAccountId(verified.userId);
    if (!identity || (identity.user.service_enabled !== 1 && identity.user.role !== 'admin')) {
      res.status(403).json({ error: 'Servicio no habilitado.' });
      return;
    }

    const channel = db
      .prepare('SELECT * FROM channels WHERE id = ? AND is_active = 1')
      .get(channelId) as DbChannelRow | undefined;
    if (!channel || !canIptvIdentityPlayChannel(identity, channel)) {
      res.status(403).json({ error: 'Canal no autorizado en tu paquete.' });
      return;
    }

    if (subUrl && !verifySubUrl(channelId, streamToken, subUrl, subSig)) {
      res.status(403).json({ error: 'Segmento o sub-lista no firmada para este canal.' });
      return;
    }

    try {
      await relayThroughProServer(
        {
          channelId: channel.id,
          shortCode: channel.short_code,
          category: channel.category,
          genre: channel.genre || '',
          primaryStreamUrl: channel.stream_url,
          subUrl,
          streamToken,
          rangeHeader: req.headers.range ? String(req.headers.range) : undefined,
          fetchWithSafeRedirects,
          signSubUrl,
        },
        req,
        res
      );
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Error de retransmisión en Servidor Pro.',
        });
      }
    }
  });

  app.get('/api/pro-server/status', requireAuth, requireActiveService, (_req, res) => {
    const totalSuper = (
      db
        .prepare("SELECT COUNT(*) as c FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra'")
        .get() as { c: number }
    ).c;
    const liveSuper = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra' AND TRIM(COALESCE(stream_url, '')) != ''"
        )
        .get() as { c: number }
    ).c;
    res.json(getProServerClusterStatus(totalSuper, liveSuper));
  });

  // Favorites
  app.post('/api/favorites/:channelId', requireAuth, requireActiveService, (req: AuthenticatedRequest, res) => {
    const channelId = String(req.params.channelId || '').trim();
    const channel = db.prepare('SELECT id FROM channels WHERE id = ?').get(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Canal no encontrado.' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO user_favorites (user_id, channel_id) VALUES (?, ?)').run(
      req.user!.id,
      channelId
    );
    res.json({ ok: true, isFavorite: true });
  });

  app.delete('/api/favorites/:channelId', requireAuth, requireActiveService, (req: AuthenticatedRequest, res) => {
    const channelId = String(req.params.channelId || '').trim();
    db.prepare('DELETE FROM user_favorites WHERE user_id = ? AND channel_id = ?').run(
      req.user!.id,
      channelId
    );
    res.json({ ok: true, isFavorite: false });
  });

  // ==================== ADMIN ROUTES ====================

  const buildResellerSlug = (name: string): string => {
    const clean =
      name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 30) || 'revendedor';
    for (let i = 0; i < 10; i++) {
      const candidate = `${clean}-${crypto.randomBytes(2).toString('hex')}`;
      const exists = db.prepare('SELECT 1 FROM users WHERE reseller_slug = ?').get(candidate);
      if (!exists) return candidate;
    }
    return `rev-${crypto.randomUUID().slice(0, 8)}`;
  };

  app.get('/api/admin/users', requireAuth, requireAdmin, (_req, res) => {
    const users = db
      .prepare('SELECT * FROM users ORDER BY created_at DESC')
      .all() as DbUserRow[];
    const emailLogs = db
      .prepare('SELECT * FROM email_logs ORDER BY created_at DESC LIMIT 25')
      .all();

    res.json({
      users: users.map(mapUserProfile),
      emailLogs,
      smtpConfigured: isSmtpConfigured(),
    });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }

    const { serviceEnabled, adultEnabled, superPremiumEnabled, role, planTier } = req.body as {
      serviceEnabled?: boolean;
      adultEnabled?: boolean;
      superPremiumEnabled?: boolean;
      role?: 'admin' | 'reseller' | 'user';
      planTier?: PlanTier;
    };

    if (target.id === req.user!.id && role && role !== 'admin') {
      res.status(400).json({ error: 'No puedes quitarte el rol de administrador a ti mismo.' });
      return;
    }

    const nextRole: DbUserRow['role'] =
      role === 'admin' || role === 'reseller' || role === 'user' ? role : target.role;
    const promotingToReseller = nextRole === 'reseller' && target.role !== 'reseller';
    const nextResellerSlug =
      nextRole === 'reseller'
        ? target.reseller_slug || buildResellerSlug(target.name || target.email)
        : target.reseller_slug || null;

    const nextService =
      typeof serviceEnabled === 'boolean'
        ? serviceEnabled
          ? 1
          : 0
        : promotingToReseller
          ? 1
          : target.service_enabled;
    const nextPlan = planTier
      ? normalizePlanTier(planTier)
      : promotingToReseller
        ? 'full_futbol'
        : normalizePlanTier(target.plan_tier);
    const nextAdult =
      typeof adultEnabled === 'boolean'
        ? adultEnabled
          ? 1
          : 0
        : planTier === 'vip_total'
          ? 1
          : target.adult_enabled;
    const nextSuperPremium =
      typeof superPremiumEnabled === 'boolean'
        ? superPremiumEnabled
          ? 1
          : 0
        : planTier === 'full_futbol' || planTier === 'vip_total'
          ? 1
          : target.super_premium_enabled;

    const now = new Date().toISOString();
    const existingAssignedCount = (
      db.prepare('SELECT COUNT(*) as c FROM user_channels WHERE user_id = ?').get(targetId) as {
        c: number;
      }
    ).c;
    let pendingPkgIds = parseRequestedPackages(target.requested_packages);
    if (pendingPkgIds.length === 0 && target.requested_plan) {
      const fallbackPkg = getWorldPackages().find((p) => p.planTier === target.requested_plan);
      if (fallbackPkg) pendingPkgIds = [fallbackPkg.id];
    }

    // If admin enables service for a user who has requested packages (or has no channels loaded yet), load their requested/plan packages automatically
    if (
      nextService === 1 &&
      (pendingPkgIds.length > 0 || existingAssignedCount === 0)
    ) {
      const autoPkgIds = [...pendingPkgIds];
      if (autoPkgIds.length === 0) {
        const defaultMainPkgId =
          nextPlan === 'estandar'
            ? 'pkg-intermedio'
            : nextPlan === 'full_futbol' || nextPlan === 'vip_total'
              ? 'pkg-premium'
              : 'pkg-estandar';
        autoPkgIds.push(defaultMainPkgId);
        if (nextAdult === 1 || nextPlan === 'vip_total') {
          autoPkgIds.push('pkg-extra-adultos');
        }
        if (nextSuperPremium === 1) {
          autoPkgIds.push('pkg-extra-super-premium');
        }
      }
      const result = assignPackagesListToUser(target, autoPkgIds);
      if (typeof adultEnabled === 'boolean' && (adultEnabled ? 1 : 0) !== (result.mapped.adultEnabled ? 1 : 0)) {
        db.prepare('UPDATE users SET adult_enabled = ? WHERE id = ?').run(nextAdult, targetId);
        if (nextAdult === 1) {
          db.prepare(
            `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
             SELECT ?, id, 'Paquete Extra · Adultos +18', ? FROM channels WHERE is_active = 1 AND (package_tier = 'adult_extra' OR category = 'adult')`
          ).run(targetId, now);
        } else {
          db.prepare(
            `DELETE FROM user_channels WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE package_tier = 'adult_extra' OR category = 'adult')`
          ).run(targetId);
        }
      }
      if (typeof superPremiumEnabled === 'boolean') {
        db.prepare('UPDATE users SET super_premium_enabled = ? WHERE id = ?').run(nextSuperPremium, targetId);
        if (nextSuperPremium === 1) {
          db.prepare(
            `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
             SELECT ?, id, 'Paquete Extra · Super Premium (Gratis)', ? FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra'`
          ).run(targetId, now);
        } else {
          db.prepare(
            `DELETE FROM user_channels WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE package_tier = 'super_premium_extra')`
          ).run(targetId);
        }
      }
      const finalUpdated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow;
      const finalMapped = mapUserProfile(finalUpdated);
      pushEventToUser(targetId, 'account_updated', {
        user: finalMapped,
        message: `¡Servicio habilitado! Ya puedes ver tus paquetes activos (${finalMapped.loadedPackages?.map((p) => p.name).join(' + ') || PLAN_DEFINITIONS[finalMapped.planTier].name}).`,
      });
      res.json({ user: finalMapped });
      return;
    }

    const shouldClearRequested = nextService === 1 || Boolean(planTier) || promotingToReseller;

    db.prepare(
      `UPDATE users SET service_enabled = ?, adult_enabled = ?, super_premium_enabled = ?, role = ?, reseller_slug = ?, plan_tier = ?, requested_plan = CASE WHEN ? = 1 THEN NULL ELSE requested_plan END, requested_packages = CASE WHEN ? = 1 THEN '[]' ELSE requested_packages END WHERE id = ?`
    ).run(
      nextService,
      nextAdult,
      nextSuperPremium,
      nextRole,
      nextResellerSlug,
      nextPlan,
      shouldClearRequested ? 1 : 0,
      shouldClearRequested ? 1 : 0,
      targetId
    );

    if (planTier && nextPlan !== target.plan_tier) {
      const targetPkgId =
        nextPlan === 'estandar'
          ? 'pkg-intermedio'
          : nextPlan === 'full_futbol' || nextPlan === 'vip_total'
            ? 'pkg-premium'
            : 'pkg-estandar';
      const targetPkg = getWorldPackages().find((p) => p.id === targetPkgId);
      if (targetPkg) {
        const syncPlanTx = db.transaction(() => {
          pruneDisallowedTiersForMainPkg(targetId, nextPlan, nextAdult === 1, nextSuperPremium === 1);
          insertPackageChannelsSql(targetId, targetPkg, now);
        });
        syncPlanTx();
      }
    }

    if (typeof adultEnabled === 'boolean' || planTier === 'vip_total') {
      if (nextAdult === 1) {
        db.prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, 'Paquete Extra · Adultos +18', ? FROM channels WHERE is_active = 1 AND (package_tier = 'adult_extra' OR category = 'adult')`
        ).run(targetId, now);
      } else {
        db.prepare(
          `DELETE FROM user_channels WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE package_tier = 'adult_extra' OR category = 'adult')`
        ).run(targetId);
      }
    }

    if (
      typeof superPremiumEnabled === 'boolean' ||
      planTier === 'full_futbol' ||
      planTier === 'vip_total'
    ) {
      if (nextSuperPremium === 1) {
        db.prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, 'Paquete Extra · Super Premium (Gratis)', ? FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra'`
        ).run(targetId, now);
      } else {
        db.prepare(
          `DELETE FROM user_channels WHERE user_id = ? AND channel_id IN (SELECT id FROM channels WHERE package_tier = 'super_premium_extra')`
        ).run(targetId);
      }
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow;
    const syncedPkg: ClientePaqueteType =
      updated.plan_tier === 'vip_total' || updated.plan_tier === 'full_futbol'
        ? 'Premium'
        : updated.plan_tier === 'estandar'
          ? 'Full'
          : 'Basico';
    db.prepare(
      `UPDATE iptv_clients
       SET activo = ?, paquete = ?, adult_enabled = ?, updated_at = ?
       WHERE linked_user_id = ? OR id = ?`
    ).run(
      updated.service_enabled === 1 ? 1 : 0,
      syncedPkg,
      updated.adult_enabled === 1 ? 1 : 0,
      now,
      targetId,
      `cli-${targetId}`
    );
    const mapped = mapUserProfile(updated);

    pushEventToUser(targetId, 'channels_updated', {
      packageName: PLAN_DEFINITIONS[nextPlan].shortName,
      installedCount: mapped.activeChannelsCount || 0,
    });
    pushEventToUser(targetId, 'account_updated', {
      user: mapped,
      message:
        nextService === 1
          ? `Tu ${PLAN_DEFINITIONS[nextPlan].name} fue habilitado en tu pantalla.`
          : 'Tu estado de servicio fue actualizado por el administrador.',
    });

    res.json({ user: mapped });
  });

  app.post('/api/admin/users/block-all', requireAuth, requireAdmin, (_req, res) => {
    const clientRows = db
      .prepare("SELECT id FROM users WHERE role = 'user'")
      .all() as Array<{ id: string }>;

    const tx = db.transaction(() => {
      db.prepare("DELETE FROM user_channels WHERE user_id IN (SELECT id FROM users WHERE role = 'user')").run();
      db.prepare(
        "UPDATE users SET service_enabled = 0, adult_enabled = 0, super_premium_enabled = 0 WHERE role = 'user'"
      ).run();
    });
    tx();

    const updatedUsers = db
      .prepare("SELECT * FROM users WHERE role = 'user'")
      .all() as DbUserRow[];
    for (const u of updatedUsers) {
      pushEventToUser(u.id, 'account_updated', {
        user: mapUserProfile(u),
        message: 'Todos los canales de tu cuenta han sido bloqueados por el administrador.',
      });
      pushEventToUser(u.id, 'channels_updated', {
        packageName: 'Bloqueo total de canales',
        installedCount: 0,
      });
    }

    res.json({ ok: true, blockedCount: clientRows.length });
  });

  // Admin: System-generated Premium Demo Accounts with configurable duration & auto-deactivation
  const resolveDemoDuration = (
    durationValue: unknown,
    durationUnit: unknown
  ): { durationMs: number; label: string } | null => {
    const val = Number(durationValue);
    if (!Number.isFinite(val) || !Number.isInteger(val) || val <= 0) return null;
    if (durationUnit === 'minutes') {
      if (val > 43200) return null;
      return {
        durationMs: val * 60 * 1000,
        label: val === 1 ? '1 minuto' : `${val} minutos`,
      };
    }
    if (durationUnit === 'hours') {
      if (val > 8760) return null;
      return {
        durationMs: val * 60 * 60 * 1000,
        label: val === 1 ? '1 hora' : `${val} horas`,
      };
    }
    if (durationUnit === 'months') {
      if (val > 120) return null;
      const days = val * 30;
      return {
        durationMs: days * 24 * 60 * 60 * 1000,
        label: val === 1 ? '1 mes (30 días)' : `${val} meses (${days} días)`,
      };
    }
    if (durationUnit === 'years') {
      if (val > 10) return null;
      const days = val * 365;
      return {
        durationMs: days * 24 * 60 * 60 * 1000,
        label: val === 1 ? '1 año (365 días)' : `${val} años (${days} días)`,
      };
    }
    if (durationUnit === 'days') {
      if (val > 3650) return null;
      return {
        durationMs: val * 24 * 60 * 60 * 1000,
        label: val === 1 ? '1 día' : `${val} días`,
      };
    }
    return null;
  };

  const generateSystemDemoEmail = (): string => {
    for (let attempt = 0; attempt < 15; attempt++) {
      const code = crypto.randomBytes(3).toString('hex');
      const candidate = `demo-${code}@demo.globalvision.tv`;
      const exists = db.prepare('SELECT 1 FROM users WHERE email = ?').get(candidate);
      if (!exists) return candidate;
    }
    return `demo-${crypto.randomUUID().slice(0, 8)}@demo.globalvision.tv`;
  };

  const generateSystemDemoPassword = (): string => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    let pwd = 'GV';
    for (let i = 0; i < 8; i++) {
      pwd += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    return pwd;
  };

  app.get('/api/admin/demos', requireAuth, requireAdmin, (_req, res) => {
    const expiredNow = expireOverdueDemos();
    for (const item of expiredNow) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(item.id) as DbUserRow | undefined;
      if (row) {
        const mapped = mapUserProfile(row);
        pushEventToUser(item.id, 'account_updated', {
          user: mapped,
          message: 'Tu Demo Premium ha expirado automáticamente. Solicita un paquete definitivo para continuar.',
        });
        pushEventToUser(item.id, 'channels_updated', {
          packageName: 'Demo expirado',
          installedCount: 0,
        });
      }
    }

    const demos = db
      .prepare('SELECT * FROM users WHERE is_demo = 1 ORDER BY created_at DESC')
      .all() as DbUserRow[];
    res.json({ demos: demos.map(mapUserProfile) });
  });

  app.post('/api/admin/demos', requireAuth, requireAdmin, (req, res) => {
    const {
      name,
      durationValue,
      durationUnit,
      deviceType,
      brand,
      appName,
      deviceIdentifier,
      packageId,
    } = req.body as {
      name?: string;
      durationValue?: number;
      durationUnit?: 'minutes' | 'hours' | 'days' | 'months' | 'years';
      deviceType?: DemoDeviceType;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      packageId?: string;
    };

    const resolvedDuration = resolveDemoDuration(durationValue, durationUnit);
    if (!resolvedDuration) {
      res.status(400).json({
        error: 'Duración inválida. Usa minutos, horas, días, meses o años válidos.',
      });
      return;
    }

    const allPkgs = getWorldPackages();
    const targetPkg =
      allPkgs.find((p) => p.id === (packageId || 'pkg-premium')) ||
      allPkgs.find((p) => p.id === 'pkg-premium');
    if (!targetPkg) {
      res.status(500).json({ error: 'No se encontró la configuración de Paquete.' });
      return;
    }
    installWorldPackageChannels(targetPkg.id);

    const resolvedDeviceType: DemoDeviceType =
      deviceType === 'phone' || deviceType === 'tv_box' ? deviceType : 'smart_tv';
    const cleanBrand =
      typeof brand === 'string' && brand.trim()
        ? brand.trim().slice(0, 60)
        : resolvedDeviceType === 'phone'
          ? 'Teléfono Celular Android'
          : 'Samsung Smart TV';
    const cleanApp =
      typeof appName === 'string' && appName.trim()
        ? appName.trim().slice(0, 60)
        : resolvedDeviceType === 'phone'
          ? 'IPTV Smarters Pro'
          : 'SS IPTV';
    const cleanDevId =
      typeof deviceIdentifier === 'string' ? deviceIdentifier.trim().slice(0, 64) : '';

    const demoId = crypto.randomUUID();
    const cleanEmail = generateSystemDemoEmail();
    const plainPassword = generateSystemDemoPassword();
    const pwdHash = hashPassword(plainPassword);
    const cleanName =
      typeof name === 'string' && name.trim()
        ? name.trim().slice(0, 60)
        : `Demo ${cleanBrand} · ${cleanApp}`;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + resolvedDuration.durationMs).toISOString();
    const iptvCode = generateIptvCode();
    const iptvKey = generateIptvKey();
    const includeSuper = targetPkg.planTier === 'full_futbol' || targetPkg.planTier === 'vip_total';

    const createDemoTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (
          id, email, recovery_email, name, password_hash, auth_provider, role,
          service_enabled, adult_enabled, super_premium_enabled, plan_tier,
          is_demo, demo_expires_at, demo_device_type, demo_brand, demo_app,
          iptv_code, iptv_key, created_at, last_login_at
        ) VALUES (?, ?, ?, ?, ?, 'email', 'user', 1, 0, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        demoId,
        cleanEmail,
        cleanEmail,
        cleanName,
        pwdHash,
        includeSuper ? 1 : 0,
        targetPkg.planTier,
        expiresAtIso,
        resolvedDeviceType,
        cleanBrand,
        cleanApp,
        iptvCode,
        iptvKey,
        nowIso
      );

      insertPackageChannelsSql(demoId, targetPkg, nowIso);

      const devId = `dev-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO iptv_devices (id, user_id, device_name, brand, app_name, device_identifier, filter_genre, filter_country, last_sync_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '', '', ?, 'synced', ?)`
      ).run(devId, demoId, cleanName, cleanBrand, cleanApp, cleanDevId, nowIso, nowIso);
    });
    createDemoTx();

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(demoId) as DbUserRow;
    const mapped = mapUserProfile(created);
    const baseUrl = getAppBaseUrl(req);
    const m3uUrl = `${baseUrl}/api/iptv/playlist.m3u?key=${encodeURIComponent(iptvKey)}`;
    const m3u8Url = `${baseUrl}/api/iptv/playlist.m3u8?key=${encodeURIComponent(iptvKey)}`;
    const xmltvUrl = `${baseUrl}/xmltv.php?key=${encodeURIComponent(iptvKey)}`;
    const appGuide = IPTV_SUPPORTED_APPS.find(
      (a) => a.name.toLowerCase() === cleanApp.toLowerCase() || cleanApp.toLowerCase().includes(a.name.toLowerCase().split(' ')[0])
    );

    res.status(201).json({
      user: mapped,
      credentials: {
        email: cleanEmail,
        password: plainPassword,
        expiresAt: expiresAtIso,
        durationLabel: resolvedDuration.label,
        planName: PLAN_DEFINITIONS[targetPkg.planTier].name,
        deviceType: resolvedDeviceType,
        brand: cleanBrand,
        appName: cleanApp,
        deviceIdentifier: cleanDevId || undefined,
        iptvCode,
        iptvKey,
        serverUrl: baseUrl,
        m3uUrl,
        m3u8Url,
        xmltvUrl,
        setupSteps: appGuide?.steps || [
          `Abre ${cleanApp} en tu ${cleanBrand}.`,
          `Ingresa la URL M3U válida o los datos Xtream (Servidor, Código ${iptvCode} y Clave ${iptvKey}).`,
          'Actualiza la lista para ver canales en vivo, películas Netflix/Disney y series por temporadas.',
        ],
      },
    });
  });

  app.patch('/api/admin/demos/:id', requireAuth, requireAdmin, (req, res) => {
    const demoId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ? AND is_demo = 1').get(demoId) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Cuenta demo no encontrada.' });
      return;
    }

    const { action, durationValue, durationUnit } = req.body as {
      action?: 'extend' | 'deactivate' | 'reactivate';
      durationValue?: number;
      durationUnit?: 'minutes' | 'hours' | 'days';
    };

    if (action === 'deactivate') {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET service_enabled = 0, adult_enabled = 0, super_premium_enabled = 0,
               demo_expires_at = ?, requested_plan = NULL, requested_packages = '[]'
           WHERE id = ?`
        ).run(new Date().toISOString(), demoId);
        db.prepare('DELETE FROM user_channels WHERE user_id = ?').run(demoId);
      });
      tx();

      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(demoId) as DbUserRow;
      const mapped = mapUserProfile(updated);
      pushEventToUser(demoId, 'account_updated', {
        user: mapped,
        message: 'Tu cuenta demo fue desactivada por Administración.',
      });
      pushEventToUser(demoId, 'channels_updated', {
        packageName: 'Demo desactivado',
        installedCount: 0,
      });
      res.json({ user: mapped });
      return;
    }

    const resolvedDuration = resolveDemoDuration(
      durationValue ?? 24,
      durationUnit ?? 'hours'
    );
    if (!resolvedDuration) {
      res.status(400).json({ error: 'Duración de extensión inválida.' });
      return;
    }

    const premiumPkg = getWorldPackages().find((p) => p.id === 'pkg-premium');
    if (premiumPkg) {
      installWorldPackageChannels(premiumPkg.id);
    }

    const existingExpMs = target.demo_expires_at ? Date.parse(target.demo_expires_at) : NaN;
    const baseMs =
      action === 'extend' && target.service_enabled === 1 && Number.isFinite(existingExpMs) && existingExpMs > Date.now()
        ? existingExpMs
        : Date.now();
    const nextExpiresAt = new Date(baseMs + resolvedDuration.durationMs).toISOString();
    const nowIso = new Date().toISOString();

    const extendTx = db.transaction(() => {
      db.prepare(
        `UPDATE users
         SET service_enabled = 1, plan_tier = 'full_futbol', super_premium_enabled = 1,
             demo_expires_at = ?, requested_plan = NULL, requested_packages = '[]'
         WHERE id = ?`
      ).run(nextExpiresAt, demoId);
      if (premiumPkg) {
        insertPackageChannelsSql(demoId, premiumPkg, nowIso);
      }
    });
    extendTx();

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(demoId) as DbUserRow;
    const mapped = mapUserProfile(updated);
    pushEventToUser(demoId, 'account_updated', {
      user: mapped,
      message: `Tu Demo Premium fue extendida (${resolvedDuration.label}).`,
    });
    pushEventToUser(demoId, 'channels_updated', {
      packageName: premiumPkg?.name || 'Paquete Premium',
      installedCount: mapped.activeChannelsCount || 0,
    });
    res.json({ user: mapped });
  });

  app.delete('/api/admin/demos/:id', requireAuth, requireAdmin, (req, res) => {
    const demoId = String(req.params.id || '').trim();
    const info = db.prepare('DELETE FROM users WHERE id = ? AND is_demo = 1').run(demoId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Cuenta demo no encontrada.' });
      return;
    }
    pushEventToUser(demoId, 'channels_updated', { installedCount: 0 });
    res.json({ ok: true });
  });

  // Admin: World TV Packages catalog, server install & direct push-to-client assignment
  app.get('/api/admin/packages', requireAuth, requireAdmin, (_req, res) => {
    res.json({ packages: getWorldPackages() });
  });

  app.post('/api/admin/packages/:packageId/load', requireAuth, requireAdmin, (req, res) => {
    const packageId = String(req.params.packageId || '').trim();
    try {
      const { pkg, installedCount } = installWorldPackageChannels(packageId);
      pushEventToAllUsers('channels_updated', {
        packageId: pkg.id,
        packageName: pkg.name,
        installedCount,
      });
      res.json({ ok: true, package: pkg, installedCount });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'No se pudo cargar el paquete mundial.',
      });
    }
  });

  const insertPackageChannelsSql = (
    userId: string,
    pkg: ReturnType<typeof getWorldPackages>[number],
    now: string
  ): number => {
    let inserted = 0;

    if (pkg.id === 'pkg-estandar') {
      inserted += db
        .prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND package_tier IN ('estandar', 'free_vod')`
        )
        .run(userId, pkg.name, now).changes;
    } else if (pkg.id === 'pkg-intermedio') {
      inserted += db
        .prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND package_tier IN ('estandar', 'intermedio', 'free_vod')`
        )
        .run(userId, pkg.name, now).changes;
    } else if (pkg.id === 'pkg-premium') {
      inserted += db
        .prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND package_tier IN ('estandar', 'intermedio', 'premium', 'free_vod', 'super_premium_extra')`
        )
        .run(userId, pkg.name, now).changes;
    } else if (pkg.id === 'pkg-extra-super-premium') {
      inserted += db
        .prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra'`
        )
        .run(userId, pkg.name, now).changes;
    } else if (pkg.id === 'pkg-extra-adultos') {
      inserted += db
        .prepare(
          `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
           SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND (package_tier = 'adult_extra' OR category = 'adult')`
        )
        .run(userId, pkg.name, now).changes;
    } else {
      const upsertUserCh = db.prepare(`
        INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
        VALUES (?, ?, ?, ?)
      `);
      for (const ch of pkg.channels) {
        upsertUserCh.run(userId, ch.id, pkg.name, now);
        inserted++;
      }
    }
    return inserted;
  };

  const pruneDisallowedTiersForMainPkg = (
    userId: string,
    mainPlan: PlanTier,
    adultEnabled: boolean,
    superPremiumEnabled: boolean
  ) => {
    const allowedTiers = ['estandar', 'free_vod'];
    if (mainPlan === 'estandar' || mainPlan === 'full_futbol' || mainPlan === 'vip_total') {
      allowedTiers.push('intermedio');
    }
    if (mainPlan === 'full_futbol' || mainPlan === 'vip_total') {
      allowedTiers.push('premium');
    }
    if (adultEnabled) {
      allowedTiers.push('adult_extra');
    }
    if (superPremiumEnabled || mainPlan === 'full_futbol' || mainPlan === 'vip_total') {
      allowedTiers.push('super_premium_extra');
    }
    while (allowedTiers.length < 6) allowedTiers.push('__none__');
    db.prepare(
      `DELETE FROM user_channels
       WHERE user_id = ?
         AND channel_id NOT LIKE 'custom-%'
         AND channel_id NOT LIKE 'm3u-%'
         AND channel_id IN (
           SELECT id FROM channels WHERE package_tier NOT IN (?, ?, ?, ?, ?, ?)
         )`
    ).run(
      userId,
      allowedTiers[0],
      allowedTiers[1],
      allowedTiers[2],
      allowedTiers[3],
      allowedTiers[4],
      allowedTiers[5]
    );
  };

  const assignPackagesListToUser = (target: DbUserRow, packageIdsInput: string[]) => {
    const allPkgs = getWorldPackages();
    const pkgMap = new Map(allPkgs.map((p) => [p.id, p]));
    const resolvedPkgs = packageIdsInput
      .map((pid) => pkgMap.get(pid))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (resolvedPkgs.length === 0) {
      throw new Error('No se encontraron paquetes válidos para asignar.');
    }

    let totalInstalledCount = 0;
    for (const p of resolvedPkgs) {
      const { installedCount } = installWorldPackageChannels(p.id);
      totalInstalledCount += installedCount;
    }

    const mainPkgs = resolvedPkgs.filter((p) => !p.isExtra);
    const hasExtraAdult = resolvedPkgs.some((p) => p.id === 'pkg-extra-adultos');
    const nextPlan: PlanTier =
      mainPkgs.length > 0
        ? mainPkgs.reduce<PlanTier>(
            (best, p) => (PLAN_RANK[p.planTier] > PLAN_RANK[best] ? p.planTier : best),
            'basico'
          )
        : normalizePlanTier(target.plan_tier);
    const hasExtraSuper =
      resolvedPkgs.some((p) => p.id === 'pkg-extra-super-premium') ||
      nextPlan === 'full_futbol' ||
      nextPlan === 'vip_total';
    const nextAdult = hasExtraAdult || target.adult_enabled === 1 ? 1 : 0;
    const nextSuper = hasExtraSuper || target.super_premium_enabled === 1 ? 1 : 0;

    const currentRequested = parseRequestedPackages(target.requested_packages);
    const assignedIdsSet = new Set(resolvedPkgs.map((p) => p.id));
    if (nextSuper === 1) {
      assignedIdsSet.add('pkg-extra-super-premium');
    }
    const remainingRequested = currentRequested.filter((id) => !assignedIdsSet.has(id));
    const nextRequestedPlan = remainingRequested.length > 0 ? target.requested_plan : null;

    db.prepare(
      `UPDATE users SET service_enabled = 1, plan_tier = ?, adult_enabled = ?, super_premium_enabled = ?, requested_plan = ?, requested_packages = ? WHERE id = ?`
    ).run(
      nextPlan,
      nextAdult,
      nextSuper,
      nextRequestedPlan,
      JSON.stringify(remainingRequested),
      target.id
    );

    const now = new Date().toISOString();
    const assignTx = db.transaction(() => {
      if (mainPkgs.length > 0) {
        pruneDisallowedTiersForMainPkg(target.id, nextPlan, nextAdult === 1, nextSuper === 1);
      }
      for (const pkg of resolvedPkgs) {
        insertPackageChannelsSql(target.id, pkg, now);
      }
    });
    assignTx();

    db.prepare(`UPDATE iptv_devices SET last_sync_at = ?, status = 'synced' WHERE user_id = ?`).run(
      now,
      target.id
    );

    const syncedCliPkg: ClientePaqueteType =
      nextPlan === 'vip_total' || nextPlan === 'full_futbol'
        ? 'Premium'
        : nextPlan === 'estandar'
          ? 'Clasico'
          : 'Standar';
    db.prepare(
      `UPDATE iptv_clients SET activo = 1, paquete = ?, adult_enabled = ?, updated_at = ? WHERE linked_user_id = ? OR id = ?`
    ).run(syncedCliPkg, nextAdult, now, target.id, `cli-${target.id}`);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as DbUserRow;
    const mapped = mapUserProfile(updated);
    const combinedNames = resolvedPkgs.map((p) => p.name).join(' + ');

    pushEventToUser(target.id, 'channels_updated', {
      packageId: resolvedPkgs[0].id,
      packageName: combinedNames,
      installedCount: totalInstalledCount,
    });

    pushEventToUser(target.id, 'account_updated', {
      user: mapped,
      packageId: resolvedPkgs[0].id,
      packageName: combinedNames,
      message: `¡Paquete activado (${combinedNames})! Ya aparece en tu panel junto con Películas, Series y Novelas GRATIS.`,
    });

    return { mapped, primaryPkg: resolvedPkgs[0], combinedNames, totalInstalledCount };
  };

  app.post('/api/admin/packages/:packageId/assign', requireAuth, requireAdmin, (req, res) => {
    const packageId = String(req.params.packageId || '').trim();
    const { userId } = req.body as { userId?: string };
    if (!userId || !userId.trim()) {
      res.status(400).json({ error: 'Selecciona el cliente que recibirá este paquete.' });
      return;
    }

    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId.trim()) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado.' });
      return;
    }

    try {
      const { mapped, primaryPkg, totalInstalledCount } = assignPackagesListToUser(target, [packageId]);
      res.json({ ok: true, user: mapped, package: primaryPkg, installedCount: totalInstalledCount });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'No se pudo asignar el paquete al cliente.',
      });
    }
  });

  app.post('/api/admin/users/:id/approve-packages', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado.' });
      return;
    }

    const bodyPkgIds = Array.isArray((req.body as { packageIds?: unknown })?.packageIds)
      ? ((req.body as { packageIds?: unknown[] }).packageIds || []).filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0
        )
      : [];

    let packageIdsToAssign =
      bodyPkgIds.length > 0 ? bodyPkgIds : parseRequestedPackages(target.requested_packages);

    if (packageIdsToAssign.length === 0 && target.requested_plan) {
      const fallback = getWorldPackages().find((p) => p.planTier === target.requested_plan);
      if (fallback) {
        packageIdsToAssign = [fallback.id];
      }
    }

    if (packageIdsToAssign.length === 0) {
      res.status(400).json({ error: 'El usuario no tiene paquetes solicitados.' });
      return;
    }

    try {
      const { mapped, combinedNames, totalInstalledCount } = assignPackagesListToUser(
        target,
        packageIdsToAssign
      );
      res.json({
        ok: true,
        user: mapped,
        approvedPackages: packageIdsToAssign,
        packageName: combinedNames,
        installedCount: totalInstalledCount,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'No se pudieron aprobar los paquetes.',
      });
    }
  });

  // Admin: Per-user IPTV devices, multi-brand app loader & live M3U URL validator
  app.get('/api/admin/users/:id/devices', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const rows = db
      .prepare('SELECT * FROM iptv_devices WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as DbIptvDeviceRow[];
    res.json({ devices: rows.map(mapIptvDeviceRow) });
  });

  app.post('/api/admin/users/:id/devices', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }

    const {
      deviceName,
      brand,
      appName,
      deviceIdentifier,
      filterGenre,
      filterCountry,
      packageId,
      enableService,
    } = req.body as {
      deviceName?: string;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      filterGenre?: string;
      filterCountry?: string;
      packageId?: string;
      enableService?: boolean;
    };

    const cleanBrand =
      typeof brand === 'string' && brand.trim() ? brand.trim().slice(0, 50) : 'Samsung Smart TV (Tizen)';
    const cleanApp =
      typeof appName === 'string' && appName.trim() ? appName.trim().slice(0, 60) : 'SS IPTV';
    const cleanName =
      typeof deviceName === 'string' && deviceName.trim()
        ? deviceName.trim().slice(0, 80)
        : `${cleanBrand} · ${cleanApp}`;
    const cleanId =
      typeof deviceIdentifier === 'string' ? deviceIdentifier.trim().slice(0, 64) : '';
    const cleanGenre = typeof filterGenre === 'string' ? filterGenre.trim().slice(0, 60) : '';
    const cleanCountry =
      typeof filterCountry === 'string' ? filterCountry.trim().toUpperCase().slice(0, 8) : '';

    const now = new Date().toISOString();
    if (packageId) {
      try {
        const { pkg } = installWorldPackageChannels(packageId);
        const pkgTx = db.transaction(() => {
          if (!pkg.isExtra) {
            const nextSuper =
              target.super_premium_enabled === 1 ||
              pkg.planTier === 'full_futbol' ||
              pkg.planTier === 'vip_total';
            pruneDisallowedTiersForMainPkg(userId, pkg.planTier, target.adult_enabled === 1, nextSuper);
            db.prepare('UPDATE users SET plan_tier = ?, super_premium_enabled = ? WHERE id = ?').run(
              pkg.planTier,
              nextSuper ? 1 : 0,
              userId
            );
          } else if (pkg.id === 'pkg-extra-adultos') {
            db.prepare('UPDATE users SET adult_enabled = 1 WHERE id = ?').run(userId);
          } else if (pkg.id === 'pkg-extra-super-premium') {
            db.prepare('UPDATE users SET super_premium_enabled = 1 WHERE id = ?').run(userId);
          }
          insertPackageChannelsSql(userId, pkg, now);
        });
        pkgTx();
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Paquete no encontrado.',
        });
        return;
      }
    }

    if ((enableService || packageId) && target.service_enabled !== 1) {
      db.prepare('UPDATE users SET service_enabled = 1 WHERE id = ?').run(userId);
      target.service_enabled = 1;
    }

    const devId = `dev-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO iptv_devices (id, user_id, device_name, brand, app_name, device_identifier, filter_genre, filter_country, last_sync_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'connected', ?)`
    ).run(devId, userId, cleanName, cleanBrand, cleanApp, cleanId, cleanGenre, cleanCountry, now, now);

    const createdDev = db.prepare('SELECT * FROM iptv_devices WHERE id = ?').get(devId) as DbIptvDeviceRow;
    const refreshedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
    const result = syncDeviceChannelsForUser(req, refreshedUser, createdDev);

    pushEventToUser(userId, 'channels_updated', {
      packageName: `${cleanApp} (${cleanBrand})`,
      installedCount: result.syncedChannelsCount,
    });

    res.status(201).json({
      ...result,
      message: `Dispositivo "${cleanName}" registrado y cargado con ${result.syncedChannelsCount} señales listas para ${cleanApp}.`,
    });
  });

  app.delete('/api/admin/users/:id/devices/:deviceId', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const deviceId = String(req.params.deviceId || '').trim();
    db.prepare('DELETE FROM iptv_devices WHERE id = ? AND user_id = ?').run(deviceId, userId);
    res.json({ ok: true });
  });

  app.post(['/api/admin/iptv/validate-url', '/api/reseller/iptv/validate-url'], requireAuth, requireReseller, async (req, res) => {
    const rawUrl = String((req.body as { url?: string })?.url || '').trim();
    if (!rawUrl || !isValidStreamUrl(rawUrl)) {
      res.status(400).json({ error: 'Ingresa una URL http:// o https:// válida para verificar.' });
      return;
    }

    const INTERNAL_IPTV_PATHS = new Set([
      '/lista',
      '/lista.m3u',
      '/api/iptv/playlist.m3u',
      '/api/iptv/playlist.m3u8',
      '/get.php',
      '/xmltv.php',
      '/player_api.php',
      '/panel_api.php',
    ]);

    const readLimitedBody = async (resp: globalThis.Response, maxBytes = 512 * 1024): Promise<string> => {
      if (!resp.body) return '';
      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let total = 0;
      let out = '';
      try {
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          total += value.byteLength;
          out += decoder.decode(value, { stream: true });
        }
      } finally {
        try {
          await reader.cancel();
        } catch {
          // ignore stream cancel error
        }
      }
      out += decoder.decode();
      return out;
    };

      const analyzeBody = (
        rawText: string,
        contentType: string,
        urlStr: string,
        statusOk: boolean,
        headers?: Headers
      ) => {
        const cleaned = rawText.replace(/^\uFEFF/, '').trimStart();
        const lowerCt = contentType.toLowerCase();
        const isPlaylistMime = lowerCt.includes('mpegurl') || lowerCt.includes('m3u');
        const isHlsStream =
          cleaned.includes('#EXT-X-STREAM-INF') ||
          cleaned.includes('#EXT-X-TARGETDURATION') ||
          cleaned.includes('#EXT-X-VERSION') ||
          lowerCt.includes('mpegurl') ||
          /\.m3u8(\?|$)/i.test(urlStr);
        const isDirectMedia =
          !isPlaylistMime &&
          (lowerCt.startsWith('video/') ||
            lowerCt.startsWith('audio/') ||
            /\.(mp4|m4v|ts)(\?|$)/i.test(urlStr));
        const isValidM3u = cleaned.startsWith('#EXTM3U') || cleaned.includes('#EXTINF:') || isHlsStream;
        const isXmltv = cleaned.includes('<tv') && (cleaned.includes('<channel') || cleaned.includes('<programme'));
        const isXtreamJson =
          (cleaned.startsWith('{') || cleaned.startsWith('[')) && lowerCt.includes('application/json');

        const lines = cleaned.split(/\r?\n/);
        const extinfLines = lines.filter((l) => l.startsWith('#EXTINF:'));
        const variantLines = lines.filter((l) => l.startsWith('#EXT-X-STREAM-INF'));
        const xmlChannelCount = isXmltv ? (cleaned.match(/<channel\s/g) || []).length : 0;

        const sampleTitles = extinfLines.slice(0, 5).map((l) => {
          const idx = l.lastIndexOf(',');
          return idx >= 0 ? l.slice(idx + 1).trim() : l;
        });
        if (sampleTitles.length === 0 && variantLines.length > 0) {
          sampleTitles.push(`Stream HLS (${variantLines.length} calidades)`);
        } else if (sampleTitles.length === 0 && isHlsStream && statusOk) {
          sampleTitles.push('Flujo HLS .m3u8 en vivo');
        } else if (sampleTitles.length === 0 && isDirectMedia && statusOk) {
          sampleTitles.push('Flujo directo de video');
        }

        const channelCount =
          extinfLines.length > 0
            ? extinfLines.length
            : variantLines.length > 0
              ? variantLines.length
              : xmlChannelCount > 0
                ? xmlChannelCount
                : (isHlsStream || isDirectMedia) && statusOk
                  ? 1
                  : 0;

        const hdrServer = (headers?.get('x-globalvision-server') || '').toLowerCase();
        const hdrPkgsOk = (headers?.get('x-globalvision-packages-ok') || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const hdrSinglePkg = (headers?.get('x-globalvision-package') || '').trim();
        const combinedTextLower = extinfLines.slice(0, 400).join('\n').toLowerCase();

        const detectedPackageNames: string[] = [];
        if (hdrPkgsOk.length > 0) {
          for (const p of hdrPkgsOk) {
            if (!detectedPackageNames.includes(p)) detectedPackageNames.push(p);
          }
        }
        if (hdrSinglePkg && !detectedPackageNames.includes(hdrSinglePkg)) {
          detectedPackageNames.push(hdrSinglePkg);
        }
        if (
          combinedTextLower.includes('señal abierta') ||
          combinedTextLower.includes('infantil') ||
          combinedTextLower.includes('tv en vivo') ||
          combinedTextLower.includes('películas')
        ) {
          if (!detectedPackageNames.includes('Estandar')) detectedPackageNames.push('Estandar');
        }
        if (
          combinedTextLower.includes('hbo') ||
          combinedTextLower.includes('cine premium') ||
          combinedTextLower.includes('cable cine')
        ) {
          if (!detectedPackageNames.includes('Intermedio')) detectedPackageNames.push('Intermedio');
        }
        if (
          combinedTextLower.includes('fútbol') ||
          combinedTextLower.includes('futbol') ||
          combinedTextLower.includes('deportes') ||
          combinedTextLower.includes('espn') ||
          combinedTextLower.includes('dsports')
        ) {
          if (!detectedPackageNames.includes('Premium')) detectedPackageNames.push('Premium');
        }
        if (
          combinedTextLower.includes('universal') ||
          combinedTextLower.includes('warner') ||
          combinedTextLower.includes('tnt') ||
          combinedTextLower.includes('discovery')
        ) {
          if (!detectedPackageNames.includes('SuperPremium')) detectedPackageNames.push('SuperPremium');
        }

        const serverConnected =
          hdrServer === 'connected' ||
          cleaned.includes('Servidor Conectado') ||
          cleaned.includes('/api/stream/proxy') ||
          cleaned.includes('/api/pro-server/proxy');
        const packagesOk = statusOk && isValidM3u && channelCount > 0;
        const serverPackageSummary = packagesOk
          ? `${serverConnected ? 'OK · M3U conectada al servidor' : 'OK · Lista M3U verificada'} (${
              detectedPackageNames.length > 0 ? detectedPackageNames.join(', ') : 'Activa'
            } · ${channelCount.toLocaleString()} señales)`
          : 'Sin paquetes activos detectados en la lista M3U.';

        return {
          isValidM3u,
          isHlsStream,
          isDirectMedia,
          isXmltv,
          isXtreamJson,
          channelCount,
          sampleTitles,
          serverConnected,
          packagesOk,
          detectedPackageNames,
          serverPackageSummary,
        };
      };

    const started = Date.now();
    try {
      const parsed = new URL(rawUrl);
      const parsedHost = parsed.hostname.toLowerCase();

      const ownHosts = new Set<string>(['localhost', '127.0.0.1']);
      const reqHostHeader = req.get('host')?.split(':')[0]?.toLowerCase();
      if (reqHostHeader) ownHosts.add(reqHostHeader);
      const fwdHostHeader = req.headers['x-forwarded-host']?.toString().split(',')[0]?.trim().split(':')[0]?.toLowerCase();
      if (fwdHostHeader) ownHosts.add(fwdHostHeader);
      const envAppUrl = process.env.APP_URL?.trim();
      if (envAppUrl && envAppUrl !== 'MY_APP_URL') {
        try {
          ownHosts.add(new URL(envAppUrl).hostname.toLowerCase());
        } catch {
          // ignore invalid APP_URL
        }
      }

      const isSameServerIptv = ownHosts.has(parsedHost) && INTERNAL_IPTV_PATHS.has(parsed.pathname);

      if (isSameServerIptv) {
        const serverPort = Number(process.env.PORT) || 3000;
        const internalTarget = `http://127.0.0.1:${serverPort}${parsed.pathname}${parsed.search}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        try {
          const localResp = await fetch(internalTarget, {
            headers: { 'User-Agent': 'GlobalVisionTV-Validator/2.0' },
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          const latencyMs = Date.now() - started;
          const contentType = localResp.headers.get('content-type') || '';
          const bodyText = await readLimitedBody(localResp, 512 * 1024);
          const analysis = analyzeBody(bodyText, contentType, rawUrl, localResp.ok, localResp.headers);

          // Probe whether external Smart TVs (SS IPTV / VLC) can download this exact URL without auth gate
          let remoteReachable = false;
          let previewGateWarning: string | undefined;
          if (parsedHost === 'localhost' || parsedHost === '127.0.0.1') {
            remoteReachable = false;
            previewGateWarning =
              'La URL usa localhost y solo funciona dentro de esta máquina. Para cargar en Smart TV / SS IPTV, descarga el archivo .M3U y súbelo manualmente en ss-iptv.com/users/playlist ("Abrir archivo"), o usa el enlace público publicado de tu app.';
          } else {
            try {
              const probeCtrl = new AbortController();
              const probeTimer = setTimeout(() => probeCtrl.abort(), 3500);
              const { response: extResp } = await fetchWithSafeRedirects(
                rawUrl,
                { 'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20', Accept: '*/*' },
                probeCtrl.signal
              );
              clearTimeout(probeTimer);
              const extCt = (extResp.headers.get('content-type') || '').toLowerCase();
              const extBody = await readLimitedBody(extResp, 16 * 1024);
              const extClean = extBody.replace(/^\uFEFF/, '').trimStart();
              if (
                extResp.ok &&
                (extClean.startsWith('#EXTM3U') ||
                  extClean.includes('<tv') ||
                  extCt.includes('mpegurl') ||
                  extCt.includes('application/json'))
              ) {
                remoteReachable = true;
              } else {
                remoteReachable = false;
                previewGateWarning =
                  parsedHost.startsWith('ais-dev-')
                    ? 'La lista del servidor responde OK internamente, pero el dominio de vista previa (ais-dev) exige sesión de navegador y devuelve una página HTML a dispositivos externos (por eso SS IPTV muestra "error al cargar con el contenido remoto"). Solución: pulsa "Descargar .M3U" y súbelo como archivo en ss-iptv.com/users/playlist ("Abrir archivo"), o publica la app para obtener una URL pública sin bloqueo.'
                    : `El servidor respondió internamente, pero la petición externa devolvió HTTP ${extResp.status} (${extCt || 'HTML'}). Si tu Smart TV no logra cargar la URL remota, descarga el archivo .M3U y súbelo manualmente a SS IPTV / OTTPlayer.`;
              }
            } catch {
              remoteReachable = false;
              previewGateWarning =
                parsedHost.startsWith('ais-dev-')
                  ? 'La lista #EXTM3U es válida internamente, pero el entorno de vista previa (ais-dev) bloquea descargas remotas desde Smart TVs. Descarga el archivo .M3U y súbelo en ss-iptv.com/users/playlist ("Abrir archivo") o usa la URL pública publicada.'
                  : 'La lista interna es válida, pero el acceso externo desde fuera de esta red dio timeout.';
            }
          }

          res.json({
            ok:
              localResp.ok &&
              (analysis.isValidM3u || analysis.isHlsStream || analysis.isXmltv || analysis.isXtreamJson),
            statusCode: localResp.status,
            isValidM3u: analysis.isValidM3u,
            isHlsStream: analysis.isHlsStream,
            isDirectMedia: analysis.isDirectMedia,
            isXmltv: analysis.isXmltv,
            channelCount: analysis.channelCount,
            latencyMs,
            contentType,
            sampleTitles: analysis.sampleTitles,
            remoteReachable,
            previewGateWarning,
            serverConnected: true,
            packagesOk: analysis.packagesOk,
            detectedPackageNames: analysis.detectedPackageNames,
            serverPackageSummary: analysis.serverPackageSummary,
            error: !localResp.ok ? `HTTP ${localResp.status}` : undefined,
          });
          return;
        } catch (err) {
          clearTimeout(timer);
          res.json({
            ok: false,
            statusCode: 0,
            isValidM3u: false,
            isXmltv: false,
            channelCount: 0,
            latencyMs: Date.now() - started,
            contentType: '',
            sampleTitles: [],
            remoteReachable: false,
            serverConnected: false,
            packagesOk: false,
            detectedPackageNames: [],
            error: err instanceof Error ? err.message : 'No se pudo verificar la lista local.',
          });
          return;
        }
      }

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        const { response: resp } = await fetchWithSafeRedirects(
          rawUrl,
          { 'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20', Accept: '*/*' },
          ctrl.signal
        );
        clearTimeout(timer);
        const latencyMs = Date.now() - started;
        const contentType = resp.headers.get('content-type') || '';
        const lowerCt = contentType.toLowerCase();

        const isRawMediaStream =
          lowerCt.startsWith('video/') ||
          (lowerCt.startsWith('audio/') && !lowerCt.includes('mpegurl') && !lowerCt.includes('m3u'));

        if (isRawMediaStream) {
          try {
            await resp.body?.cancel();
          } catch {
            // ignore
          }
          res.json({
            ok: resp.ok,
            statusCode: resp.status,
            isValidM3u: false,
            isHlsStream: false,
            isDirectMedia: true,
            isXmltv: false,
            channelCount: resp.ok ? 1 : 0,
            latencyMs,
            contentType,
            sampleTitles: resp.ok ? ['Stream directo de video/audio activo'] : [],
            remoteReachable: resp.ok,
            serverConnected: resp.ok,
            packagesOk: resp.ok,
            detectedPackageNames: [],
            serverPackageSummary: resp.ok ? 'OK · Stream multimedia activo' : 'Stream inactivo',
            error: !resp.ok ? `HTTP ${resp.status}` : undefined,
          });
          return;
        }

        const text = await readLimitedBody(resp, 512 * 1024);
        const analysis = analyzeBody(text, contentType, rawUrl, resp.ok, resp.headers);
        const isPlayableFormat =
          analysis.isValidM3u || analysis.isHlsStream || analysis.isXmltv || analysis.isDirectMedia;

        res.json({
          ok: resp.ok && isPlayableFormat,
          statusCode: resp.status,
          isValidM3u: analysis.isValidM3u,
          isHlsStream: analysis.isHlsStream,
          isDirectMedia: analysis.isDirectMedia,
          isXmltv: analysis.isXmltv,
          channelCount: analysis.channelCount,
          latencyMs,
          contentType,
          sampleTitles: analysis.sampleTitles,
          remoteReachable: resp.ok && isPlayableFormat,
          serverConnected: analysis.serverConnected || (resp.ok && isPlayableFormat),
          packagesOk: analysis.packagesOk,
          detectedPackageNames: analysis.detectedPackageNames,
          serverPackageSummary: analysis.serverPackageSummary,
          error: !resp.ok
            ? `HTTP ${resp.status}`
            : !isPlayableFormat
              ? `El servidor respondió HTML o formato no compatible (${contentType || 'desconocido'}) en vez de #EXTM3U/.m3u8`
              : undefined,
        });
      } catch (err) {
        clearTimeout(timer);
        res.json({
          ok: false,
          statusCode: 0,
          isValidM3u: false,
          isXmltv: false,
          channelCount: 0,
          latencyMs: Date.now() - started,
          contentType: '',
          sampleTitles: [],
          remoteReachable: false,
          serverConnected: false,
          packagesOk: false,
          detectedPackageNames: [],
          error: err instanceof Error ? err.message : 'No se pudo conectar a la URL.',
        });
      }
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'URL bloqueada por validación de seguridad.',
      });
    }
  });

  const buildPackageM3uVerificationReport = async (
    req: Request,
    requester: DbUserRow,
    opts?: {
      userId?: string;
      clientId?: string;
      packageId?: string;
      autoApprove?: boolean;
    }
  ) => {
    const started = Date.now();
    syncVerifiedSeedChannels(false);

    const serverPort = Number(process.env.PORT) || 3000;
    const baseUrl = getAppBaseUrl(req);
    const localOrigin = `http://127.0.0.1:${serverPort}`;

    let targetUser: DbUserRow | undefined;
    let targetClient: DbIptvClientRow | undefined;
    let targetIdentity: ResolvedIptvIdentity = { user: requester, isIptvClient: false };

    if (opts?.clientId) {
      targetClient = db
        .prepare('SELECT * FROM iptv_clients WHERE id = ?')
        .get(opts.clientId.trim()) as DbIptvClientRow | undefined;
      if (targetClient) {
        const resolved = findIptvIdentityByAccountId(targetClient.id);
        if (resolved) targetIdentity = resolved;
      }
    } else if (opts?.userId) {
      targetUser = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(opts.userId.trim()) as DbUserRow | undefined;
      if (targetUser) {
        targetIdentity = { user: enforceDemoExpirationForUser(targetUser), isIptvClient: false };
      }
    }

    let approvedUserProfile: UserProfile | undefined;
    if (opts?.autoApprove && targetUser && requester.role === 'admin') {
      const requestedIds = opts.packageId
        ? [opts.packageId]
        : parseRequestedPackages(targetUser.requested_packages);
      const fallbackPkgIds =
        requestedIds.length > 0
          ? requestedIds
          : targetUser.requested_plan
            ? getWorldPackages()
                .filter((p) => p.planTier === targetUser!.requested_plan)
                .map((p) => p.id)
            : [];
      if (fallbackPkgIds.length > 0) {
        try {
          const assignRes = assignPackagesListToUser(targetUser, fallbackPkgIds);
          approvedUserProfile = assignRes.mapped;
          targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUser.id) as DbUserRow;
          targetIdentity = { user: targetUser, isIptvClient: false };
        } catch {
          // ignore if requested package IDs are invalid
        }
      }
    }

    const accountKey = targetIdentity.user.iptv_key || requester.iptv_key || '';
    const accountCode = targetIdentity.user.iptv_code || targetIdentity.user.name || 'tv';

    const probeInternalM3u = async (pathAndQuery: string) => {
      try {
        const resp = await fetch(`${localOrigin}${pathAndQuery}`, {
          headers: { 'User-Agent': 'GlobalVisionTV-PackageCheck/2.0' },
          signal: AbortSignal.timeout(5000),
        });
        const text = await resp.text();
        const lines = text.split(/\r?\n/);
        const extinfLines = lines.filter((l) => l.startsWith('#EXTINF:'));
        const streamLines = lines.filter((l) => l.startsWith('http://') || l.startsWith('https://'));
        const hasRelayUrl = streamLines.some(
          (l) => l.includes('/api/stream/proxy') || l.includes('/api/pro-server/proxy')
        );
        const sampleTitles = extinfLines.slice(0, 3).map((l) => {
          const idx = l.lastIndexOf(',');
          return idx >= 0 ? l.slice(idx + 1).trim() : l;
        });
        return {
          ok: resp.ok && text.trimStart().startsWith('#EXTM3U') && extinfLines.length > 0,
          m3uValid: text.trimStart().startsWith('#EXTM3U'),
          channelCount: extinfLines.length,
          hasRelayUrl,
          sampleTitles,
        };
      } catch {
        return {
          ok: false,
          m3uValid: false,
          channelCount: 0,
          hasRelayUrl: false,
          sampleTitles: [],
        };
      }
    };

    const allWorldPkgs = getWorldPackages();
    const pkgsToCheck = opts?.packageId
      ? allWorldPkgs.filter((p) => p.id === opts.packageId)
      : allWorldPkgs;

    const packageResults = [];
    for (const pkg of pkgsToCheck) {
      const qDirect = `/api/iptv/playlist.m3u?key=${encodeURIComponent(accountKey)}&package=${encodeURIComponent(pkg.id)}`;
      const qServer = `/api/iptv/playlist.m3u?key=${encodeURIComponent(accountKey)}&package=${encodeURIComponent(pkg.id)}&format=server`;
      const [directProbe, serverProbe] = await Promise.all([
        probeInternalM3u(qDirect),
        probeInternalM3u(qServer),
      ]);
      const isOk = directProbe.ok && serverProbe.ok;
      packageResults.push({
        packageId: pkg.id,
        name: pkg.name,
        planTier: pkg.planTier,
        isExtra: pkg.isExtra,
        ok: isOk,
        statusLabel: (isOk
          ? 'OK · Conectado al Servidor'
          : directProbe.m3uValid
            ? 'Bloqueado en Plan'
            : 'Sin Señales') as 'OK · Conectado al Servidor' | 'Bloqueado en Plan' | 'Sin Señales',
        channelCount: directProbe.channelCount,
        m3uValid: directProbe.m3uValid,
        serverRelayOk: serverProbe.ok && serverProbe.hasRelayUrl,
        m3uUrl: `${baseUrl}${qDirect}`,
        m3uServerUrl: `${baseUrl}${qServer}`,
        sampleTitles: directProbe.sampleTitles,
      });
    }

    const listaCheckKey = targetClient?.token || accountKey;
    const listaCheckUser = targetClient?.usuario || accountCode;
    const listaTiers: ClientePaqueteType[] = targetClient
      ? [normalizeClientePaquete(targetClient.paquete)]
      : ['Standar', 'Clasico', 'Premium'];

    const listaResults = [];
    for (const lPkg of listaTiers) {
      const slug = lPkg === 'Standar' || lPkg === 'Basico' ? 'standar' : lPkg === 'Clasico' || lPkg === 'Full' ? 'clasico' : 'premium';
      const qLista = `/${slug}.m3u?usuario=${encodeURIComponent(listaCheckUser)}&token=${encodeURIComponent(listaCheckKey)}`;
      const qListaM8u = `/${slug}.m8u?usuario=${encodeURIComponent(listaCheckUser)}&token=${encodeURIComponent(listaCheckKey)}`;
      const qListaServer = `/lista.m3u?usuario=${encodeURIComponent(listaCheckUser)}&token=${encodeURIComponent(listaCheckKey)}&paquete=${encodeURIComponent(lPkg)}&format=server`;
      const probe = await probeInternalM3u(qListaServer);
      listaResults.push({
        paquete: lPkg,
        ok: probe.ok,
        channelCount: probe.channelCount,
        m3uValid: probe.m3uValid,
        listaUrl: `${baseUrl}${qLista}`,
        listaM8uUrl: `${baseUrl}${qListaM8u}`,
        listaServerUrl: `${baseUrl}${qListaServer}`,
      });
    }

    const totalSuper = (
      db
        .prepare("SELECT COUNT(*) as c FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra'")
        .get() as { c: number }
    ).c;
    const liveSuper = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM channels WHERE is_active = 1 AND package_tier = 'super_premium_extra' AND TRIM(COALESCE(stream_url, '')) != ''"
        )
        .get() as { c: number }
    ).c;
    const cluster = getProServerClusterStatus(totalSuper, liveSuper);
    const okCount = packageResults.filter((p) => p.ok).length;

    return {
      ok: okCount > 0 || listaResults.some((l) => l.ok),
      serverConnected: true,
      serverName: cluster.serverName,
      proServerOnline: cluster.nodes.every((n) => n.status === 'online'),
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - started,
      totalVerifiedPackages: packageResults.length,
      okPackagesCount: okCount,
      targetAccount: {
        id: targetIdentity.user.id,
        name: targetIdentity.user.name,
        type: targetIdentity.isIptvClient ? ('iptv_client' as const) : ('user' as const),
        iptvCode: accountCode,
        active: targetIdentity.user.service_enabled === 1 || targetIdentity.user.role === 'admin',
      },
      packages: packageResults,
      listaPackages: listaResults,
      ...(approvedUserProfile ? { approvedUser: approvedUserProfile } : {}),
    };
  };

  app.post(
    ['/api/admin/iptv/verify-packages-m3u', '/api/reseller/iptv/verify-packages-m3u'],
    requireAuth,
    requireReseller,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as {
        userId?: string;
        clientId?: string;
        packageId?: string;
        autoApprove?: boolean;
      };
      const report = await buildPackageM3uVerificationReport(req, req.user!, {
        userId: typeof body.userId === 'string' ? body.userId : undefined,
        clientId: typeof body.clientId === 'string' ? body.clientId : undefined,
        packageId: typeof body.packageId === 'string' ? body.packageId : undefined,
        autoApprove: req.user!.role === 'admin' && Boolean(body.autoApprove),
      });
      res.json(report);
    }
  );

  app.get('/api/packages/server-status', requireAuth, async (req: AuthenticatedRequest, res) => {
    const report = await buildPackageM3uVerificationReport(req, req.user!, {
      userId: req.user!.id,
    });
    res.json(report);
  });

  app.post('/api/admin/users/:id/devices/:deviceId/sync', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const deviceId = String(req.params.deviceId || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | DbUserRow
      | undefined;
    const device = db
      .prepare('SELECT * FROM iptv_devices WHERE id = ? AND user_id = ?')
      .get(deviceId, userId) as DbIptvDeviceRow | undefined;

    if (!target || !device) {
      res.status(404).json({ error: 'Usuario o dispositivo IPTV no encontrado.' });
      return;
    }

    if (target.service_enabled !== 1) {
      db.prepare('UPDATE users SET service_enabled = 1 WHERE id = ?').run(target.id);
      target.service_enabled = 1;
    }

    const result = syncDeviceChannelsForUser(req, target, device);
    pushEventToUser(target.id, 'channels_updated', {
      packageName: `${device.app_name} (${device.device_name})`,
      installedCount: result.syncedChannelsCount,
    });
    res.json({
      ...result,
      message: `Se enviaron ${result.syncedChannelsCount} canales a ${device.app_name} de ${target.name}.`,
    });
  });

  // Admin: Per-user channel management, Transfer & Channel Support
  app.get('/api/admin/users/:id/channels', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!target) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }
    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
      : 150;
    const totalCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM user_channels WHERE user_id = ?')
        .get(userId) as { c: number }
    ).c;

    const rows = db
      .prepare(
        `SELECT c.*, uc.source_label, uc.assigned_at
         FROM user_channels uc
         JOIN channels c ON c.id = uc.channel_id
         WHERE uc.user_id = ?
         ORDER BY c.channel_number ASC
         LIMIT ?`
      )
      .all(userId, limit) as Array<DbChannelRow & { source_label: string; assigned_at: string }>;

    res.json({
      channels: rows.map((r) => ({
        ...mapChannelRow(r),
        sourceLabel: r.source_label,
        assignedAt: r.assigned_at,
      })),
      totalCount,
    });
  });

  app.post('/api/admin/users/:id/channels', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }

    const { channelIds, packageId, genre, countryCode, mediaType, allCatalog, enableService, sourceLabel } =
      req.body as {
        channelIds?: string[];
        packageId?: string;
        genre?: string;
        countryCode?: string;
        mediaType?: 'live' | 'vod';
        allCatalog?: boolean;
        enableService?: boolean;
        sourceLabel?: string;
      };

    const pickedIds: string[] = Array.isArray(channelIds)
      ? channelIds.filter((cid): cid is string => typeof cid === 'string' && cid.trim().length > 0).map((c) => c.trim())
      : [];

    if (!packageId && !allCatalog && !genre && !countryCode && !mediaType && pickedIds.length === 0) {
      res.status(400).json({ error: 'Selecciona un paquete, género, país o canal válido para cargar.' });
      return;
    }

    const now = new Date().toISOString();
    let label = (sourceLabel || 'Asignación Admin').trim().slice(0, 60);
    let assignedCount = 0;

    if (packageId) {
      try {
        const { pkg } = installWorldPackageChannels(packageId);
        label = pkg.name;
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Paquete no encontrado.',
        });
        return;
      }
    }

    const tx = db.transaction(() => {
      if (packageId) {
        const allPkgs = getWorldPackages();
        const pkg = allPkgs.find((p) => p.id === packageId)!;
        if (!pkg.isExtra) {
          const nextSuper =
            target.super_premium_enabled === 1 ||
            pkg.planTier === 'full_futbol' ||
            pkg.planTier === 'vip_total';
          pruneDisallowedTiersForMainPkg(userId, pkg.planTier, target.adult_enabled === 1, nextSuper);
          db.prepare('UPDATE users SET plan_tier = ?, super_premium_enabled = ? WHERE id = ?').run(
            pkg.planTier,
            nextSuper ? 1 : 0,
            userId
          );
        } else if (pkg.id === 'pkg-extra-adultos') {
          db.prepare('UPDATE users SET adult_enabled = 1 WHERE id = ?').run(userId);
        } else if (pkg.id === 'pkg-extra-super-premium') {
          db.prepare('UPDATE users SET super_premium_enabled = 1 WHERE id = ?').run(userId);
        }
        assignedCount += insertPackageChannelsSql(userId, pkg, now);
      }

      if (allCatalog) {
        label = 'Catálogo Mundial Completo (40 Países)';
        const info = db
          .prepare(
            `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
             SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND category != 'adult'`
          )
          .run(userId, label, now);
        assignedCount += info.changes;
      } else if (genre || countryCode || mediaType) {
        const clauses = ['is_active = 1', "category != 'adult'"];
        const params: string[] = [];
        if (genre) {
          clauses.push('LOWER(genre) = LOWER(?)');
          params.push(genre.trim());
        }
        if (countryCode) {
          clauses.push('UPPER(country_code) = UPPER(?)');
          params.push(countryCode.trim());
        }
        if (mediaType === 'live' || mediaType === 'vod') {
          clauses.push('media_type = ?');
          params.push(mediaType);
        }
        label = [genre, countryCode, mediaType === 'vod' ? 'Estrenos VOD' : ''].filter(Boolean).join(' · ') || label;
        const info = db
          .prepare(
            `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
             SELECT ?, id, ?, ? FROM channels WHERE ${clauses.join(' AND ')}`
          )
          .run(userId, label, now, ...params);
        assignedCount += info.changes;
      }

      if (pickedIds.length > 0) {
        const channelExists = db.prepare('SELECT id FROM channels WHERE id = ?');
        const upsertUc = db.prepare(`
          INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
          VALUES (?, ?, ?, ?)
        `);
        for (const cid of Array.from(new Set(pickedIds))) {
          if (channelExists.get(cid)) {
            upsertUc.run(userId, cid, label, now);
            assignedCount++;
          }
        }
      }

      if (packageId) {
        const currentReq = parseRequestedPackages(target.requested_packages);
        const remainingReq = currentReq.filter((pid) => pid !== packageId);
        const nextReqPlan = remainingReq.length > 0 ? target.requested_plan : null;
        db.prepare('UPDATE users SET requested_plan = ?, requested_packages = ? WHERE id = ?').run(
          nextReqPlan,
          JSON.stringify(remainingReq),
          userId
        );
      }

      if (enableService || packageId) {
        db.prepare('UPDATE users SET service_enabled = 1 WHERE id = ?').run(userId);
      }
      db.prepare(`UPDATE iptv_devices SET last_sync_at = ?, status = 'synced' WHERE user_id = ?`).run(
        now,
        userId
      );
    });
    tx();

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
    const mapped = mapUserProfile(updated);

    pushEventToUser(userId, 'channels_updated', {
      packageName: label,
      installedCount: assignedCount,
    });
    pushEventToUser(userId, 'account_updated', {
      user: mapped,
      message: `Se cargaron ${assignedCount} canales (${label}) directamente en tu pantalla y apps IPTV.`,
    });

    res.json({ ok: true, assignedCount, user: mapped });
  });

  app.delete('/api/admin/users/:id/channels', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    db.prepare('DELETE FROM user_channels WHERE user_id = ?').run(userId);
    pushEventToUser(userId, 'channels_updated', {
      packageName: 'Bloqueo total de canales',
      installedCount: 0,
    });
    res.json({ ok: true });
  });

  app.delete('/api/admin/users/:id/channels/:channelId', requireAuth, requireAdmin, (req, res) => {
    const userId = String(req.params.id || '').trim();
    const channelId = String(req.params.channelId || '').trim();
    db.prepare('DELETE FROM user_channels WHERE user_id = ? AND channel_id = ?').run(
      userId,
      channelId
    );
    pushEventToUser(userId, 'channels_updated', { source: 'admin_unassign' });
    res.json({ ok: true });
  });

  app.post('/api/admin/transfer-channels', requireAuth, requireAdmin, (req, res) => {
    const { fromUserId, toUserId, includePlan, mode } = req.body as {
      fromUserId?: string;
      toUserId?: string;
      includePlan?: boolean;
      mode?: 'merge' | 'replace';
    };

    if (!fromUserId || !toUserId || fromUserId === toUserId) {
      res.status(400).json({ error: 'Selecciona un usuario origen y un usuario destino distintos.' });
      return;
    }

    const fromUser = db.prepare('SELECT * FROM users WHERE id = ?').get(fromUserId) as
      | DbUserRow
      | undefined;
    const toUser = db.prepare('SELECT * FROM users WHERE id = ?').get(toUserId) as
      | DbUserRow
      | undefined;

    if (!fromUser || !toUser) {
      res.status(404).json({ error: 'Usuario origen o destino no encontrado.' });
      return;
    }

    const sourceAssigned = db
      .prepare('SELECT channel_id, source_label FROM user_channels WHERE user_id = ?')
      .all(fromUserId) as Array<{ channel_id: string; source_label: string }>;

    const now = new Date().toISOString();
    const clearDest = db.prepare('DELETE FROM user_channels WHERE user_id = ?');
    const insertDest = db.prepare(
      'INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at) VALUES (?, ?, ?, ?)'
    );

    const tx = db.transaction(() => {
      if (mode === 'replace') {
        clearDest.run(toUserId);
      }
      for (const row of sourceAssigned) {
        insertDest.run(toUserId, row.channel_id, `Transferido de ${fromUser.name}`, now);
      }
      if (includePlan) {
        db.prepare(
          'UPDATE users SET plan_tier = ?, service_enabled = 1, adult_enabled = ?, super_premium_enabled = ? WHERE id = ?'
        ).run(fromUser.plan_tier, fromUser.adult_enabled, fromUser.super_premium_enabled, toUserId);
      }
    });
    tx();

    const updatedTo = db.prepare('SELECT * FROM users WHERE id = ?').get(toUserId) as DbUserRow;
    const mappedTo = mapUserProfile(updatedTo);

    pushEventToUser(toUserId, 'account_updated', {
      user: mappedTo,
      message: `Se transfirieron ${sourceAssigned.length} canales y configuración a tu pantalla.`,
    });
    pushEventToUser(toUserId, 'channels_updated', { source: 'admin_transfer' });

    res.json({
      ok: true,
      transferredCount: sourceAssigned.length,
      toUser: mappedTo,
    });
  });

  app.post('/api/admin/channels/:id/check', requireAuth, requireAdmin, async (req, res) => {
    const id = String(req.params.id || '').trim();
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as
      | DbChannelRow
      | undefined;
    if (!channel) {
      res.status(404).json({ error: 'Canal no encontrado.' });
      return;
    }
    if (!channel.stream_url) {
      res.json({ ok: false, statusCode: 0, isHls: false, latencyMs: 0, error: 'Sin URL M3U8 configurada (usa Motor A/V).' });
      return;
    }

    const started = Date.now();
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const { response: resp } = await fetchWithSafeRedirects(
          channel.stream_url,
          { 'User-Agent': 'Mozilla/5.0 (compatible; GlobalVisionTV/1.0)' },
          ctrl.signal
        );
        clearTimeout(timer);
        const latencyMs = Date.now() - started;
        if (!resp.ok) {
          res.json({
            ok: false,
            statusCode: resp.status,
            isHls: false,
            latencyMs,
            error: `El servidor respondió HTTP ${resp.status}`,
          });
          return;
        }
        const text = await resp.text();
        const isHls = text.includes('#EXTM3U');
        res.json({
          ok: isHls || resp.ok,
          statusCode: resp.status,
          isHls,
          latencyMs,
        });
      } catch (err) {
        clearTimeout(timer);
        res.json({
          ok: false,
          statusCode: 0,
          isHls: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : 'Tiempo de espera agotado',
        });
      }
    } catch (err) {
      res.json({
        ok: false,
        statusCode: 0,
        isHls: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'URL inválida',
      });
    }
  });

  app.get('/api/admin/support/tickets', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT t.*, u.name as user_name, u.email as user_email
         FROM channel_support_tickets t
         JOIN users u ON u.id = t.user_id
         ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END, t.created_at DESC`
      )
      .all() as Array<{
      id: string;
      user_id: string;
      user_name: string;
      user_email: string;
      channel_id: string | null;
      channel_name: string;
      issue_type: string;
      description: string;
      status: 'open' | 'resolved';
      admin_note: string;
      created_at: string;
      resolved_at: string | null;
    }>;

    res.json({
      tickets: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        userName: r.user_name,
        userEmail: r.user_email,
        channelId: r.channel_id,
        channelName: r.channel_name,
        issueType: r.issue_type,
        description: r.description,
        status: r.status,
        adminNote: r.admin_note,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      })),
    });
  });

  app.patch('/api/admin/support/tickets/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const ticket = db.prepare('SELECT * FROM channel_support_tickets WHERE id = ?').get(id) as
      | { id: string; user_id: string; channel_id: string | null; status: string; admin_note: string }
      | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Ticket de soporte no encontrado.' });
      return;
    }

    const { status, adminNote, replacementStreamUrl } = req.body as {
      status?: 'open' | 'resolved';
      adminNote?: string;
      replacementStreamUrl?: string;
    };

    if (typeof replacementStreamUrl === 'string' && replacementStreamUrl.trim()) {
      if (!isValidStreamUrl(replacementStreamUrl.trim())) {
        res.status(400).json({ error: 'URL de reemplazo inválida.' });
        return;
      }
      if (ticket.channel_id) {
        db.prepare('UPDATE channels SET stream_url = ?, is_active = 1 WHERE id = ?').run(
          replacementStreamUrl.trim(),
          ticket.channel_id
        );
        pushEventToAllUsers('channels_updated', { source: 'support_repair' });
      }
    }

    const nextStatus = status === 'resolved' || status === 'open' ? status : ticket.status;
    const nextNote =
      typeof adminNote === 'string' ? adminNote.trim().slice(0, 400) : ticket.admin_note;
    const resolvedAt = nextStatus === 'resolved' ? new Date().toISOString() : null;

    db.prepare(
      'UPDATE channel_support_tickets SET status = ?, admin_note = ?, resolved_at = ? WHERE id = ?'
    ).run(nextStatus, nextNote, resolvedAt, id);

    res.json({ ok: true });
  });

  app.post('/api/admin/users/:id/recovery-link', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = Date.now() + 60 * 60 * 1000;
    const now = new Date().toISOString();

    db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL').run(
      target.id
    );
    db.prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), target.id, tokenHash, expiresAt, now);

    const resetUrl = `${getAppBaseUrl(req)}/?resetToken=${rawToken}`;
    const mailResult = await sendRecoveryEmail({
      to: target.recovery_email || target.email,
      userName: target.name,
      resetUrl,
    });

    res.json({
      ok: true,
      resetUrl,
      recipient: target.recovery_email || target.email,
      mailResult,
    });
  });

  app.get('/api/admin/channels', requireAuth, requireAdmin, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const region = String(req.query.region || '').trim().toLowerCase();
    const country = String(req.query.country || '').trim().toUpperCase();
    const category = String(req.query.category || '').trim().toLowerCase();
    const activeOnly = req.query.activeOnly === '1' || req.query.activeOnly === 'true';

    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
      : 120;
    const parsedOffset = Number(req.query.offset);
    const offset = Number.isFinite(parsedOffset) ? Math.max(Math.trunc(parsedOffset), 0) : 0;

    const whereParts: string[] = [];
    const whereParams: Array<string | number> = [];

    if (activeOnly) {
      whereParts.push('is_active = 1');
    }
    if (region && region !== 'all') {
      const regCodes = COUNTRIES.filter((c) => c.region.toLowerCase() === region).map((c) => c.code);
      if (regCodes.length > 0) {
        whereParts.push(`UPPER(country_code) IN (${regCodes.map(() => '?').join(',')})`);
        whereParams.push(...regCodes);
      } else {
        whereParts.push('1 = 0');
      }
    }
    if (country) {
      whereParts.push('UPPER(country_code) = ?');
      whereParams.push(country);
    }
    if (category && category !== 'all') {
      whereParts.push('LOWER(category) = ?');
      whereParams.push(category);
    }
    if (q) {
      const likeTerm = `%${q}%`;
      whereParts.push(
        '(LOWER(name) LIKE ? OR LOWER(short_code) LIKE ? OR LOWER(country_name) LIKE ? OR LOWER(genre) LIKE ? OR LOWER(stream_url) LIKE ?)'
      );
      whereParams.push(likeTerm, likeTerm, likeTerm, likeTerm, likeTerm);
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const totalCatalogCount = (db.prepare('SELECT COUNT(*) as c FROM channels').get() as { c: number }).c;
    const totalCount = (
      db.prepare(`SELECT COUNT(*) as c FROM channels ${whereSql}`).get(...whereParams) as {
        c: number;
      }
    ).c;

    const rows = db
      .prepare(`SELECT * FROM channels ${whereSql} ORDER BY channel_number ASC LIMIT ? OFFSET ?`)
      .all(...whereParams, limit, offset) as DbChannelRow[];

    res.json({
      channels: rows.map((r) => mapChannelRow(r)),
      totalCount,
      totalCatalogCount,
    });
  });

  app.post('/api/admin/channels', requireAuth, requireAdmin, (req, res) => {
    const {
      name,
      shortCode,
      countryCode,
      category,
      genre,
      language,
      mediaType,
      quality,
      currentProgram,
      nextProgram,
      scheduleTime,
      accentColor,
      logoUrl,
      streamUrl,
    } = req.body as Partial<ChannelItem>;

    if (!name?.trim() || !shortCode?.trim() || !countryCode || !category) {
      res.status(400).json({ error: 'Nombre, siglas, país y categoría son obligatorios.' });
      return;
    }
    const cleanStream = typeof streamUrl === 'string' ? streamUrl.trim() : '';
    if (!isValidStreamUrl(cleanStream)) {
      res.status(400).json({ error: 'La URL del stream debe comenzar con http:// o https://.' });
      return;
    }
    const cleanLogo = typeof logoUrl === 'string' ? logoUrl.trim() : '';
    if (cleanLogo && !isValidStreamUrl(cleanLogo)) {
      res.status(400).json({ error: 'La URL del ícono debe comenzar con http:// o https://.' });
      return;
    }

    const maxNumRow = db.prepare('SELECT MAX(channel_number) as maxNum FROM channels').get() as {
      maxNum: number | null;
    };
    const nextNumber = (maxNumRow.maxNum || 950) + 1;
    const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
    const cInfo = countryByCode.get(countryCode as ChannelItem['countryCode']);
    const resolvedGenre =
      genre?.trim() ||
      (category === 'football'
        ? 'Fútbol'
        : category === 'mexican_movies'
          ? 'Películas / Cable Cine'
          : category === 'premium'
            ? 'Premium'
            : category === 'adult'
              ? 'Adultos +18'
              : 'Señal Abierta');

    const resolvedPkgTier: PackageTierTag =
      category === 'adult'
        ? 'adult_extra'
        : category === 'mexican_movies' || resolvedGenre === 'HBO & Cine Premium'
          ? 'intermedio'
          : category === 'football' || category === 'premium'
            ? 'premium'
            : 'estandar';

    db.prepare(
      `INSERT INTO channels (id, channel_number, name, short_code, country_code, country_name, language, genre, spanish_translated, media_type, category, package_tier, quality, current_program, next_program, schedule_time, accent_color, logo_url, stream_url, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(
      id,
      nextNumber,
      name.trim().slice(0, 60),
      shortCode.trim().toUpperCase().slice(0, 8),
      String(countryCode).slice(0, 4),
      cInfo?.name || String(countryCode),
      language?.trim() || cInfo?.language || 'Español',
      resolvedGenre,
      mediaType === 'vod' ? 'vod' : 'live',
      category,
      resolvedPkgTier,
      quality || '4K',
      (currentProgram || 'Transmisión en Vivo').trim().slice(0, 100),
      (nextProgram || 'Programación Continua').trim().slice(0, 100),
      (scheduleTime || '24 HORAS').trim().slice(0, 40),
      accentColor || '#E11D48',
      cleanLogo,
      cleanStream
    );

    const created = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as DbChannelRow;
    pushEventToAllUsers('channels_updated', { source: 'admin_create' });
    res.status(201).json({ channel: mapChannelRow(created) });
  });

  app.patch('/api/admin/channels/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as
      | DbChannelRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Canal no encontrado.' });
      return;
    }

    const { isActive, streamUrl, currentProgram, nextProgram } = req.body as {
      isActive?: boolean;
      streamUrl?: string;
      currentProgram?: string;
      nextProgram?: string;
    };

    const nextStream =
      typeof streamUrl === 'string' ? streamUrl.trim() : existing.stream_url;
    if (!isValidStreamUrl(nextStream)) {
      res.status(400).json({ error: 'La URL del stream debe comenzar con http:// o https://.' });
      return;
    }

    db.prepare(
      `UPDATE channels SET is_active = ?, stream_url = ?, current_program = ?, next_program = ? WHERE id = ?`
    ).run(
      typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active,
      nextStream,
      typeof currentProgram === 'string' && currentProgram.trim()
        ? currentProgram.trim().slice(0, 100)
        : existing.current_program,
      typeof nextProgram === 'string' && nextProgram.trim()
        ? nextProgram.trim().slice(0, 100)
        : existing.next_program,
      id
    );

    const updated = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as DbChannelRow;
    pushEventToAllUsers('channels_updated', { source: 'admin_update' });
    res.json({ channel: mapChannelRow(updated) });
  });

  app.delete('/api/admin/channels/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    db.prepare('DELETE FROM channels WHERE id = ?').run(id);
    pushEventToAllUsers('channels_updated', { source: 'admin_delete' });
    res.json({ ok: true });
  });

  app.post('/api/admin/channels/sync-m3u', requireAuth, requireAdmin, (_req, res) => {
    const syncedCount = syncVerifiedSeedChannels(true);
    pushEventToAllUsers('channels_updated', { source: 'admin_sync', syncedCount });
    res.json({ syncedCount });
  });

  // Admin: Plugin management & M3U playlist importer
  app.get('/api/admin/plugins', requireAuth, requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT * FROM plugins ORDER BY id ASC').all() as DbPluginRow[];
    res.json({ plugins: rows.map(mapPluginRow) });
  });

  app.patch('/api/admin/plugins/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT * FROM plugins WHERE id = ?').get(id) as
      | DbPluginRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Plugin no encontrado.' });
      return;
    }
    const { enabled, sourceUrl } = req.body as { enabled?: boolean; sourceUrl?: string };
    const nextUrl = typeof sourceUrl === 'string' ? sourceUrl.trim() : existing.source_url;
    if (!isValidStreamUrl(nextUrl)) {
      res.status(400).json({ error: 'URL de fuente inválida.' });
      return;
    }
    db.prepare('UPDATE plugins SET enabled = ?, source_url = ? WHERE id = ?').run(
      typeof enabled === 'boolean' ? (enabled ? 1 : 0) : existing.enabled,
      nextUrl,
      id
    );
    const updated = db.prepare('SELECT * FROM plugins WHERE id = ?').get(id) as DbPluginRow;
    res.json({ plugin: mapPluginRow(updated) });
  });

  app.post('/api/admin/plugins/import-m3u', requireAuth, requireAdmin, async (req, res) => {
    const { m3uText, m3uUrl, countryCode, category } = req.body as {
      m3uText?: string;
      m3uUrl?: string;
      countryCode?: string;
      category?: ChannelCategory;
    };

    if (!countryCode || !category) {
      res.status(400).json({ error: 'Selecciona país y categoría de destino.' });
      return;
    }

    let rawM3U = typeof m3uText === 'string' ? m3uText : '';
    if (!rawM3U.trim() && typeof m3uUrl === 'string' && m3uUrl.trim()) {
      try {
        const safeUrl = await assertSafePublicUrl(m3uUrl.trim());
        const response = await fetch(safeUrl.toString(), { redirect: 'manual' });
        if (!response.ok) {
          res.status(502).json({ error: 'No se pudo descargar la lista M3U desde la URL.' });
          return;
        }
        rawM3U = await response.text();
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'URL M3U inválida.',
        });
        return;
      }
    }

    const parsed = parseM3UPlaylist(rawM3U);
    if (parsed.length === 0) {
      res.status(400).json({ error: 'No se encontraron canales válidos (#EXTINF + URL) en la lista.' });
      return;
    }

    const maxNumRow = db.prepare('SELECT MAX(channel_number) as maxNum FROM channels').get() as {
      maxNum: number | null;
    };
    let nextNum = (maxNumRow.maxNum || 950) + 1;

    const cInfo = countryByCode.get(countryCode as ChannelItem['countryCode']);
    const defaultGenre =
      category === 'football'
        ? 'Fútbol'
        : category === 'mexican_movies'
          ? 'Películas / Cable Cine'
          : category === 'premium'
            ? 'Premium'
            : category === 'adult'
              ? 'Adultos +18'
              : 'Señal Abierta';

    const mappedPackageTier: PackageTierTag =
      category === 'football'
        ? 'premium'
        : category === 'adult'
          ? 'adult_extra'
          : category === 'mexican_movies'
            ? 'free_vod'
            : category === 'premium'
              ? 'intermedio'
              : 'estandar';

    const insert = db.prepare(`
      INSERT INTO channels (id, channel_number, name, short_code, country_code, country_name, language, genre, spanish_translated, media_type, category, package_tier, quality, current_program, next_program, schedule_time, accent_color, logo_url, stream_url, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'live', ?, ?, 'FHD', ?, 'Programación Continua', 'EN VIVO', '#E11D48', ?, ?, 1)
    `);

    const insertedIds: string[] = [];
    const importTx = db.transaction(() => {
      for (const item of parsed) {
        const id = `m3u-${crypto.randomUUID().slice(0, 8)}`;
        const code = item.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 5).toUpperCase() || 'IPTV';
        insert.run(
          id,
          nextNum++,
          item.name.slice(0, 60),
          code,
          countryCode.slice(0, 4),
          cInfo?.name || countryCode,
          cInfo?.language || 'Español',
          item.group ? item.group.slice(0, 40) : defaultGenre,
          category,
          mappedPackageTier,
          item.group ? `Señal ${item.group}` : 'Transmisión IPTV en Vivo',
          item.logo || '',
          item.url
        );
        insertedIds.push(id);
      }
    });
    importTx();

    pushEventToAllUsers('channels_updated', { source: 'm3u_import', importedCount: insertedIds.length });
    res.status(201).json({ importedCount: insertedIds.length });
  });

  // ==================== ADMIN: RESELLER PANELS & CREDIT MANAGEMENT ====================
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const MAX_RESELLER_DEMO_MS = 24 * 60 * 60 * 1000;

  const mapResellerSummary = (row: DbUserRow, baseUrl: string): ResellerSummary => {
    const clients = db
      .prepare(
        `SELECT service_enabled, is_demo, service_expires_at FROM users WHERE created_by_reseller_id = ?`
      )
      .all(row.id) as Array<{
      service_enabled: number;
      is_demo: number;
      service_expires_at: string | null;
    }>;
    let activeClientsCount = 0;
    let expiredClientsCount = 0;
    let demosCount = 0;
    const nowMs = Date.now();
    for (const c of clients) {
      if (c.is_demo === 1) {
        demosCount++;
      } else if (
        c.service_enabled === 1 &&
        (!c.service_expires_at || Date.parse(c.service_expires_at) > nowMs)
      ) {
        activeClientsCount++;
      } else {
        expiredClientsCount++;
      }
    }
    const pendingOrdersCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM reseller_credit_orders WHERE reseller_id = ? AND status = 'pending'`
        )
        .get(row.id) as { c: number }
    ).c;

    return {
      ...mapUserProfile(row),
      loginUrl: `${baseUrl}/?revendedor=${encodeURIComponent(row.reseller_slug || row.id)}`,
      activeClientsCount,
      expiredClientsCount,
      demosCount,
      pendingOrdersCount,
    };
  };

  const mapCreditOrderRow = (row: {
    id: string;
    reseller_id: string;
    reseller_name?: string;
    reseller_email?: string;
    pack_id: string;
    base_credits: number;
    bonus_credits: number;
    total_credits: number;
    price_amount: number;
    status: string;
    payment_note: string;
    created_at: string;
    approved_at: string | null;
  }): ResellerCreditOrder => ({
    id: row.id,
    resellerId: row.reseller_id,
    resellerName: row.reseller_name,
    resellerEmail: row.reseller_email,
    packId: row.pack_id,
    baseCredits: row.base_credits,
    bonusCredits: row.bonus_credits,
    totalCredits: row.total_credits,
    priceAmount: row.price_amount,
    status:
      row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending',
    paymentNote: row.payment_note || '',
    createdAt: row.created_at,
    approvedAt: row.approved_at || null,
  });

  app.get('/api/admin/resellers', requireAuth, requireAdmin, (req, res) => {
    expireOverdueDemos();
    expireOverdueServiceAccounts();
    const baseUrl = getAppBaseUrl(req);
    const resellerRows = db
      .prepare(`SELECT * FROM users WHERE role = 'reseller' ORDER BY created_at DESC`)
      .all() as DbUserRow[];
    const orderRows = db
      .prepare(
        `SELECT o.*, u.name AS reseller_name, u.email AS reseller_email
         FROM reseller_credit_orders o
         JOIN users u ON u.id = o.reseller_id
         ORDER BY CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END, o.created_at DESC
         LIMIT 100`
      )
      .all() as Array<{
      id: string;
      reseller_id: string;
      reseller_name: string;
      reseller_email: string;
      pack_id: string;
      base_credits: number;
      bonus_credits: number;
      total_credits: number;
      price_amount: number;
      status: string;
      payment_note: string;
      created_at: string;
      approved_at: string | null;
    }>;

    res.json({
      resellers: resellerRows.map((r) => mapResellerSummary(r, baseUrl)),
      orders: orderRows.map(mapCreditOrderRow),
      packs: RESELLER_CREDIT_PACKS,
    });
  });

  const generateResellerEmail = (baseName: string): string => {
    const cleanPrefix =
      baseName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 16) || 'revendedor';
    for (let i = 0; i < 15; i++) {
      const hex = crypto.randomBytes(2).toString('hex');
      const candidate = `${cleanPrefix}.${hex}@revendedor.globalvision.tv`;
      const exists = db.prepare('SELECT 1 FROM users WHERE email = ?').get(candidate);
      if (!exists) return candidate;
    }
    return `rev.${crypto.randomUUID().slice(0, 8)}@revendedor.globalvision.tv`;
  };

  const generateClientAutoEmail = (baseName: string): string => {
    const cleanPrefix =
      baseName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 16) || 'cliente';
    for (let i = 0; i < 15; i++) {
      const hex = crypto.randomBytes(3).toString('hex');
      const candidate = `${cleanPrefix}.${hex}@cliente.globalvision.tv`;
      const exists = db.prepare('SELECT 1 FROM users WHERE email = ?').get(candidate);
      if (!exists) return candidate;
    }
    return `cli.${crypto.randomUUID().slice(0, 8)}@cliente.globalvision.tv`;
  };

  app.post('/api/admin/resellers', requireAuth, requireAdmin, (req, res) => {
    const { name, email, password, initialPackId, initialCredits, convertExistingUser } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      initialPackId?: string;
      initialCredits?: number;
      convertExistingUser?: boolean;
    };

    const rawName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    const rawEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanEmail = rawEmail
      ? rawEmail
      : generateResellerEmail(rawName.length >= 2 ? rawName : 'Revendedor');

    if (!isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Ingresa un correo electrónico válido o déjalo vacío para generarlo automáticamente.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
      | DbUserRow
      | undefined;

    if (existing) {
      if (existing.role === 'admin') {
        res.status(409).json({
          error: 'Este correo pertenece al Administrador principal y no puede convertirse en revendedor.',
        });
        return;
      }
      if (existing.role === 'reseller') {
        res.status(409).json({
          error: 'Este correo ya pertenece a un panel de revendedor existente.',
        });
        return;
      }
      if (!convertExistingUser) {
        res.status(409).json({
          error:
            'Este correo ya existe como usuario registrado. Activa "Convertir si el correo ya existe", cámbiale el rol en "Usuarios y Planes", o usa otro correo.',
        });
        return;
      }
    }

    const cleanName =
      rawName.length >= 2
        ? rawName
        : existing?.name?.trim() || `Revendedor ${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const hasExplicitPassword = typeof password === 'string' && password.trim().length > 0;
    const plainPassword = hasExplicitPassword
      ? password!.trim()
      : existing?.password_hash
        ? ''
        : generateSystemDemoPassword();

    if (plainPassword && (plainPassword.length < 8 || plainPassword.length > 128)) {
      res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres (o déjala vacía para auto-generarla).' });
      return;
    }

    let startCredits = 0;
    let packLabel = '';
    if (initialPackId) {
      const pack = RESELLER_CREDIT_PACKS.find((p) => p.id === initialPackId);
      if (!pack) {
        res.status(400).json({ error: 'Pack de créditos inicial inválido.' });
        return;
      }
      startCredits = pack.totalCredits;
      packLabel = pack.name;
    } else if (typeof initialCredits === 'number' && Number.isFinite(initialCredits) && initialCredits > 0) {
      startCredits = Math.min(Math.trunc(initialCredits), 10000);
      packLabel = `${startCredits} créditos iniciales`;
    }

    const resellerId = existing ? existing.id : crypto.randomUUID();
    const slug = existing?.reseller_slug || buildResellerSlug(cleanName);
    const pwdHash = plainPassword ? hashPassword(plainPassword) : existing!.password_hash!;
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      if (existing) {
        db.prepare(
          `UPDATE users
           SET name = ?, password_hash = ?, role = 'reseller',
               auth_provider = CASE WHEN auth_provider = 'google' THEN 'both' ELSE auth_provider END,
               service_enabled = 1, plan_tier = 'full_futbol',
               reseller_slug = ?, reseller_credits = COALESCE(reseller_credits, 0) + ?,
               requested_plan = NULL, requested_packages = '[]'
           WHERE id = ?`
        ).run(cleanName, pwdHash, slug, startCredits, resellerId);
      } else {
        db.prepare(
          `INSERT INTO users (
            id, email, recovery_email, name, password_hash, auth_provider, role,
            service_enabled, adult_enabled, super_premium_enabled, plan_tier,
            iptv_code, iptv_key, reseller_slug, reseller_credits, created_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, 'email', 'reseller', 1, 0, 0, 'full_futbol', ?, ?, ?, ?, ?, NULL)`
        ).run(
          resellerId,
          cleanEmail,
          cleanEmail,
          cleanName,
          pwdHash,
          generateIptvCode(),
          generateIptvKey(),
          slug,
          startCredits,
          now
        );
      }

      if (startCredits > 0) {
        const balRow = db
          .prepare('SELECT reseller_credits FROM users WHERE id = ?')
          .get(resellerId) as { reseller_credits: number };
        db.prepare(
          `INSERT INTO reseller_credit_ledger (
            id, reseller_id, delta, balance_after, action_type, description, created_at
          ) VALUES (?, ?, ?, ?, 'admin_grant', ?, ?)`
        ).run(
          crypto.randomUUID(),
          resellerId,
          startCredits,
          balRow.reseller_credits,
          `Créditos iniciales asignados por Administración (${packLabel}) · Sin vencimiento`,
          now
        );
      }
    });
    tx();

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(resellerId) as DbUserRow;
    const baseUrl = getAppBaseUrl(req);
    const summary = mapResellerSummary(created, baseUrl);
    res.status(existing ? 200 : 201).json({
      reseller: summary,
      loginUrl: summary.loginUrl,
      email: cleanEmail,
      password: plainPassword || '(conserva su contraseña actual)',
    });
  });

  app.patch('/api/admin/resellers/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const target = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'reseller'`).get(id) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Panel de revendedor no encontrado.' });
      return;
    }

    const { serviceEnabled, password, name, regeneratePassword } = req.body as {
      serviceEnabled?: boolean;
      password?: string;
      name?: string;
      regeneratePassword?: boolean;
    };

    const nextEnabled =
      typeof serviceEnabled === 'boolean' ? (serviceEnabled ? 1 : 0) : target.service_enabled;
    const nextName =
      typeof name === 'string' && name.trim().length >= 2 ? name.trim().slice(0, 80) : target.name;
    let nextPwdHash = target.password_hash;
    let generatedPassword: string | undefined;
    if (regeneratePassword) {
      generatedPassword = generateSystemDemoPassword();
      nextPwdHash = hashPassword(generatedPassword);
    } else if (typeof password === 'string' && password.length > 0) {
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'La nueva contraseña debe tener entre 8 y 128 caracteres.' });
        return;
      }
      nextPwdHash = hashPassword(password);
    }

    db.prepare(`UPDATE users SET service_enabled = ?, name = ?, password_hash = ? WHERE id = ?`).run(
      nextEnabled,
      nextName,
      nextPwdHash,
      id
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUserRow;
    const baseUrl = getAppBaseUrl(req);
    const summary = mapResellerSummary(updated, baseUrl);
    pushEventToUser(id, 'account_updated', {
      user: mapUserProfile(updated),
      message:
        nextEnabled === 1
          ? 'Tu panel de revendedor está activo.'
          : 'Tu panel de revendedor fue suspendido por Administración.',
    });
    res.json({ reseller: summary, generatedPassword });
  });

  app.post('/api/admin/resellers/:id/credits', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const target = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'reseller'`).get(id) as
      | DbUserRow
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'Revendedor no encontrado.' });
      return;
    }

    const { packId, customCredits, note } = req.body as {
      packId?: string;
      customCredits?: number;
      note?: string;
    };

    let addAmount = 0;
    let desc = '';
    if (packId) {
      const pack = RESELLER_CREDIT_PACKS.find((p) => p.id === packId);
      if (!pack) {
        res.status(400).json({ error: 'Pack de créditos inválido.' });
        return;
      }
      addAmount = pack.totalCredits;
      desc = `Carga ${pack.name} (${pack.baseCredits} + ${pack.bonusCredits} extras = ${pack.totalCredits} créditos sin vencimiento)`;
    } else if (
      typeof customCredits === 'number' &&
      Number.isFinite(customCredits) &&
      Number.isInteger(customCredits) &&
      customCredits > 0 &&
      customCredits <= 10000
    ) {
      addAmount = customCredits;
      desc =
        typeof note === 'string' && note.trim()
          ? note.trim().slice(0, 120)
          : `Carga manual de ${addAmount} créditos por Administración (sin vencimiento)`;
    } else {
      res.status(400).json({ error: 'Indica un pack o cantidad entera válida de créditos (1-10000).' });
      return;
    }

    const now = new Date().toISOString();
    let balanceAfter = 0;
    const tx = db.transaction(() => {
      db.prepare(`UPDATE users SET reseller_credits = COALESCE(reseller_credits, 0) + ? WHERE id = ?`).run(
        addAmount,
        id
      );
      const row = db.prepare('SELECT reseller_credits FROM users WHERE id = ?').get(id) as {
        reseller_credits: number;
      };
      balanceAfter = row.reseller_credits;
      db.prepare(
        `INSERT INTO reseller_credit_ledger (
          id, reseller_id, delta, balance_after, action_type, description, created_at
        ) VALUES (?, ?, ?, ?, 'admin_grant', ?, ?)`
      ).run(crypto.randomUUID(), id, addAmount, balanceAfter, desc, now);
    });
    tx();

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUserRow;
    const baseUrl = getAppBaseUrl(req);
    pushEventToUser(id, 'reseller_credits_updated', {
      user: mapUserProfile(updated),
      message: `Se acreditaron +${addAmount} créditos sin vencimiento a tu cuenta (${desc}). Saldo actual: ${balanceAfter}.`,
    });
    res.json({ reseller: mapResellerSummary(updated, baseUrl), balanceAfter });
  });

  app.post('/api/admin/reseller-orders/:orderId/resolve', requireAuth, requireAdmin, (req, res) => {
    const orderId = String(req.params.orderId || '').trim();
    const { action } = req.body as { action?: 'approve' | 'reject' };
    if (action !== 'approve' && action !== 'reject') {
      res.status(400).json({ error: 'Acción inválida (approve | reject).' });
      return;
    }

    const order = db
      .prepare('SELECT * FROM reseller_credit_orders WHERE id = ?')
      .get(orderId) as
      | {
          id: string;
          reseller_id: string;
          pack_id: string;
          base_credits: number;
          bonus_credits: number;
          total_credits: number;
          price_amount: number;
          status: string;
          payment_note: string;
          created_at: string;
          approved_at: string | null;
        }
      | undefined;

    if (!order) {
      res.status(404).json({ error: 'Orden de compra no encontrada.' });
      return;
    }
    if (order.status !== 'pending') {
      res.status(400).json({ error: 'Esta orden ya fue procesada anteriormente.' });
      return;
    }

    const now = new Date().toISOString();
    let balanceAfter = 0;

    const tx = db.transaction(() => {
      if (action === 'approve') {
        db.prepare(
          `UPDATE reseller_credit_orders SET status = 'approved', approved_at = ? WHERE id = ?`
        ).run(now, orderId);
        db.prepare(
          `UPDATE users SET reseller_credits = COALESCE(reseller_credits, 0) + ? WHERE id = ?`
        ).run(order.total_credits, order.reseller_id);
        const balRow = db
          .prepare('SELECT reseller_credits FROM users WHERE id = ?')
          .get(order.reseller_id) as { reseller_credits: number };
        balanceAfter = balRow.reseller_credits;
        db.prepare(
          `INSERT INTO reseller_credit_ledger (
            id, reseller_id, delta, balance_after, action_type, description, created_at
          ) VALUES (?, ?, ?, ?, 'purchase', ?, ?)`
        ).run(
          crypto.randomUUID(),
          order.reseller_id,
          order.total_credits,
          balanceAfter,
          `Compra aprobada: ${order.base_credits} créditos ($${order.price_amount.toLocaleString('es-CL')}) + ${order.bonus_credits} extras = ${order.total_credits} créditos (sin vencimiento)`,
          now
        );
      } else {
        db.prepare(
          `UPDATE reseller_credit_orders SET status = 'rejected', approved_at = ? WHERE id = ?`
        ).run(now, orderId);
      }
    });
    tx();

    const updatedReseller = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(order.reseller_id) as DbUserRow | undefined;
    if (updatedReseller) {
      pushEventToUser(order.reseller_id, 'reseller_credits_updated', {
        user: mapUserProfile(updatedReseller),
        message:
          action === 'approve'
            ? `¡Compra aprobada! +${order.total_credits} créditos (${order.base_credits} + ${order.bonus_credits} extras) acreditados sin fecha de vencimiento.`
            : 'Tu solicitud de compra de créditos fue rechazada por Administración.',
      });
    }

    const baseUrl = getAppBaseUrl(req);
    res.json({
      ok: true,
      reseller: updatedReseller ? mapResellerSummary(updatedReseller, baseUrl) : null,
      order: mapCreditOrderRow({ ...order, status: action === 'approve' ? 'approved' : 'rejected', approved_at: now }),
    });
  });

  app.get('/api/admin/resellers/export-sync', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(`SELECT * FROM users WHERE role = 'reseller' ORDER BY created_at DESC`)
      .all() as DbUserRow[];
    res.json({
      resellers: rows
        .filter((r) => Boolean(r.password_hash && r.reseller_slug))
        .map((r) => ({
          id: r.id,
          email: r.email,
          name: r.name,
          passwordHash: r.password_hash || '',
          resellerSlug: (r.reseller_slug || '').toLowerCase(),
          resellerCredits: Number(r.reseller_credits || 0),
          serviceEnabled: r.service_enabled === 1,
          iptvCode: r.iptv_code || generateIptvCode(),
          iptvKey: r.iptv_key || generateIptvKey(),
          createdAt: r.created_at,
        })),
    });
  });

  app.post('/api/admin/resellers/import-sync', requireAuth, requireAdmin, (req, res) => {
    const { resellers } = req.body as {
      resellers?: Array<{
        id?: string;
        email?: string;
        name?: string;
        passwordHash?: string;
        resellerSlug?: string;
        resellerCredits?: number;
        serviceEnabled?: boolean;
        iptvCode?: string;
        iptvKey?: string;
        createdAt?: string;
      }>;
    };

    if (!Array.isArray(resellers)) {
      res.status(400).json({ error: 'Formato inválido de sincronización.' });
      return;
    }

    let importedCount = 0;
    let updatedCount = 0;
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      for (const item of resellers.slice(0, 200)) {
        const id = typeof item.id === 'string' ? item.id.trim() : '';
        const cleanEmail = typeof item.email === 'string' ? item.email.trim().toLowerCase() : '';
        const cleanName = typeof item.name === 'string' ? item.name.trim().slice(0, 120) : '';
        const pwdHash = typeof item.passwordHash === 'string' ? item.passwordHash.trim() : '';
        const slug = typeof item.resellerSlug === 'string' ? item.resellerSlug.trim().toLowerCase() : '';
        const credits =
          typeof item.resellerCredits === 'number' && Number.isFinite(item.resellerCredits)
            ? Math.max(0, Math.min(Math.trunc(item.resellerCredits), 1000000))
            : 0;
        const enabled = item.serviceEnabled === false ? 0 : 1;
        const iptvCode =
          typeof item.iptvCode === 'string' && item.iptvCode.trim()
            ? item.iptvCode.trim().slice(0, 64)
            : generateIptvCode();
        const iptvKey =
          typeof item.iptvKey === 'string' && item.iptvKey.trim()
            ? item.iptvKey.trim().slice(0, 64)
            : generateIptvKey();
        const createdAt =
          typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
            ? item.createdAt
            : now;

        if (
          !/^[a-zA-Z0-9_\-]{1,128}$/.test(id) ||
          !isValidEmail(cleanEmail) ||
          !cleanName ||
          pwdHash.length < 16 ||
          pwdHash.length > 256 ||
          !/^[a-z0-9\-]{3,80}$/.test(slug)
        ) {
          continue;
        }

        const existingById = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
          | DbUserRow
          | undefined;
        const existingByEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as
          | DbUserRow
          | undefined;
        const target = existingById || existingByEmail;

        if (target) {
          if (target.role === 'admin') continue;
          db.prepare(
            `UPDATE users
             SET email = ?, recovery_email = ?, name = ?, password_hash = ?, role = 'reseller',
                 service_enabled = ?, reseller_slug = ?, reseller_credits = ?,
                 iptv_code = ?, iptv_key = ?
             WHERE id = ?`
          ).run(
            cleanEmail,
            cleanEmail,
            cleanName,
            pwdHash,
            enabled,
            slug,
            credits,
            iptvCode,
            iptvKey,
            target.id
          );
          updatedCount += 1;
        } else {
          db.prepare(
            `INSERT INTO users (
              id, email, recovery_email, name, password_hash, auth_provider, role,
              service_enabled, adult_enabled, super_premium_enabled, plan_tier,
              iptv_code, iptv_key, reseller_slug, reseller_credits, created_at, last_login_at
            ) VALUES (?, ?, ?, ?, ?, 'email', 'reseller', ?, 0, 0, 'full_futbol', ?, ?, ?, ?, ?, NULL)`
          ).run(
            id,
            cleanEmail,
            cleanEmail,
            cleanName,
            pwdHash,
            enabled,
            iptvCode,
            iptvKey,
            slug,
            credits,
            createdAt
          );
          importedCount += 1;
        }
      }
    });
    tx();

    const baseUrl = getAppBaseUrl(req);
    const allResellers = db
      .prepare(`SELECT * FROM users WHERE role = 'reseller' ORDER BY created_at DESC`)
      .all() as DbUserRow[];
    res.json({
      importedCount,
      updatedCount,
      resellers: allResellers.map((r) => mapResellerSummary(r, baseUrl)),
    });
  });

  app.get('/api/admin/resellers/:id/details', requireAuth, requireAdmin, (req, res) => {
    expireOverdueDemos();
    expireOverdueServiceAccounts();
    const id = String(req.params.id || '').trim();
    const resellerRow = db
      .prepare(`SELECT * FROM users WHERE id = ? AND role = 'reseller'`)
      .get(id) as DbUserRow | undefined;
    if (!resellerRow) {
      res.status(404).json({ error: 'Panel de revendedor no encontrado.' });
      return;
    }

    const baseUrl = getAppBaseUrl(req);
    const allManaged = db
      .prepare(`SELECT * FROM users WHERE created_by_reseller_id = ? ORDER BY created_at DESC`)
      .all(id) as DbUserRow[];
    const clients = allManaged.filter((u) => u.is_demo !== 1).map(mapUserProfile);
    const demos = allManaged.filter((u) => u.is_demo === 1).map(mapUserProfile);
    const ledger = db
      .prepare(`SELECT * FROM reseller_credit_ledger WHERE reseller_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(id) as Array<{
      id: string;
      reseller_id: string;
      delta: number;
      balance_after: number;
      action_type: string;
      target_user_id: string | null;
      target_user_email: string | null;
      description: string;
      created_at: string;
    }>;

    res.json({
      reseller: mapResellerSummary(resellerRow, baseUrl),
      clients,
      demos,
      ledger: ledger.map(
        (l): ResellerCreditLedgerItem => ({
          id: l.id,
          resellerId: l.reseller_id,
          delta: l.delta,
          balanceAfter: l.balance_after,
          actionType: l.action_type,
          targetUserId: l.target_user_id,
          targetUserEmail: l.target_user_email,
          description: l.description,
          createdAt: l.created_at,
        })
      ),
    });
  });

  app.delete('/api/admin/resellers/:id', requireAuth, requireAdmin, (req, res) => {
    const id = String(req.params.id || '').trim();
    const info = db.prepare(`DELETE FROM users WHERE id = ? AND role = 'reseller'`).run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Revendedor no encontrado.' });
      return;
    }
    res.json({ ok: true });
  });

  // ==================== RESELLER PANEL ROUTES ====================
  const ensureResellerOwnsUser = (reseller: DbUserRow, targetId: string): DbUserRow | null => {
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow | undefined;
    if (!target) return null;
    if (reseller.role === 'admin') return target;
    if (target.created_by_reseller_id === reseller.id) return target;
    return null;
  };

  app.get('/api/reseller/dashboard', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    expireOverdueDemos();
    expireOverdueServiceAccounts();
    const reseller = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as DbUserRow;
    const allManaged = db
      .prepare(`SELECT * FROM users WHERE created_by_reseller_id = ? ORDER BY created_at DESC`)
      .all(reseller.id) as DbUserRow[];

    const clients = allManaged.filter((u) => u.is_demo !== 1).map(mapUserProfile);
    const demos = allManaged.filter((u) => u.is_demo === 1).map(mapUserProfile);
    const orders = db
      .prepare(`SELECT * FROM reseller_credit_orders WHERE reseller_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(reseller.id) as Array<{
      id: string;
      reseller_id: string;
      pack_id: string;
      base_credits: number;
      bonus_credits: number;
      total_credits: number;
      price_amount: number;
      status: string;
      payment_note: string;
      created_at: string;
      approved_at: string | null;
    }>;
    const ledger = db
      .prepare(`SELECT * FROM reseller_credit_ledger WHERE reseller_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(reseller.id) as Array<{
      id: string;
      reseller_id: string;
      delta: number;
      balance_after: number;
      action_type: string;
      target_user_id: string | null;
      target_user_email: string | null;
      description: string;
      created_at: string;
    }>;

    res.json({
      reseller: mapUserProfile(reseller),
      clients,
      demos,
      orders: orders.map(mapCreditOrderRow),
      ledger: ledger.map(
        (l): ResellerCreditLedgerItem => ({
          id: l.id,
          resellerId: l.reseller_id,
          delta: l.delta,
          balanceAfter: l.balance_after,
          actionType: l.action_type,
          targetUserId: l.target_user_id,
          targetUserEmail: l.target_user_email,
          description: l.description,
          createdAt: l.created_at,
        })
      ),
      packages: getWorldPackages(),
      packs: RESELLER_CREDIT_PACKS,
    });
  });

  app.post('/api/reseller/credit-orders', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const { packId, paymentNote } = req.body as { packId?: string; paymentNote?: string };
    const pack = RESELLER_CREDIT_PACKS.find((p) => p.id === packId);
    if (!pack) {
      res.status(400).json({ error: 'Selecciona un pack de créditos válido (10, 25 o 50 créditos).' });
      return;
    }

    const reseller = req.user!;
    const orderId = crypto.randomUUID();
    const now = new Date().toISOString();
    const cleanNote = typeof paymentNote === 'string' ? paymentNote.trim().slice(0, 180) : '';

    db.prepare(
      `INSERT INTO reseller_credit_orders (
        id, reseller_id, pack_id, base_credits, bonus_credits, total_credits, price_amount, status, payment_note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      orderId,
      reseller.id,
      pack.id,
      pack.baseCredits,
      pack.bonusCredits,
      pack.totalCredits,
      pack.priceAmount,
      cleanNote,
      now
    );

    const created = db
      .prepare('SELECT * FROM reseller_credit_orders WHERE id = ?')
      .get(orderId) as {
      id: string;
      reseller_id: string;
      pack_id: string;
      base_credits: number;
      bonus_credits: number;
      total_credits: number;
      price_amount: number;
      status: string;
      payment_note: string;
      created_at: string;
      approved_at: string | null;
    };

    pushEventToAdmins('reseller_order_created', {
      message: `El revendedor ${reseller.name} (${reseller.email}) solicitó ${pack.name} (${pack.priceLabel}).`,
    });

    res.status(201).json({
      order: mapCreditOrderRow(created),
      message: `Solicitud de ${pack.name} (${pack.priceLabel} -> ${pack.totalCredits} créditos sin vencimiento) enviada a Administración para su acreditación.`,
    });
  });

  app.post('/api/reseller/clients', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const {
      name,
      email,
      password,
      deviceScope,
      packageId,
      extraAdult,
      extraSuperPremium,
      deviceBrand,
      deviceApp,
      deviceIdentifier,
    } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      deviceScope?: AccountDeviceScope;
      packageId?: string;
      extraAdult?: boolean;
      extraSuperPremium?: boolean;
      deviceBrand?: string;
      deviceApp?: string;
      deviceIdentifier?: string;
    };

    const rawClientName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    const cleanName =
      rawClientName.length >= 2
        ? rawClientName
        : `Cliente ${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const rawClientEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanEmail = rawClientEmail ? rawClientEmail : generateClientAutoEmail(cleanName);
    const resolvedScope: AccountDeviceScope =
      deviceScope === 'mobile_pc' ? 'mobile_pc' : 'tv';

    if (!isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Ingresa un correo electrónico válido o déjalo vacío para generarlo automáticamente.' });
      return;
    }
    const plainPassword =
      typeof password === 'string' && password.trim().length > 0
        ? password.trim()
        : generateSystemDemoPassword();
    if (plainPassword.length < 8 || plainPassword.length > 128) {
      res.status(400).json({ error: 'La contraseña del cliente debe tener entre 8 y 128 caracteres.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'Este correo ya está registrado. Usa otro correo para la cuenta.' });
      return;
    }

    const allPkgs = getWorldPackages();
    const targetPkg =
      allPkgs.find((p) => p.id === (packageId || 'pkg-premium') && !p.isExtra) ||
      allPkgs.find((p) => p.id === 'pkg-premium');
    if (!targetPkg) {
      res.status(500).json({ error: 'No se encontró la configuración de Paquetes.' });
      return;
    }

    const pkgIdsToAssign = [targetPkg.id];
    if (extraAdult) pkgIdsToAssign.push('pkg-extra-adultos');
    if (extraSuperPremium || targetPkg.planTier === 'full_futbol' || targetPkg.planTier === 'vip_total') {
      pkgIdsToAssign.push('pkg-extra-super-premium');
    }
    for (const pid of pkgIdsToAssign) {
      installWorldPackageChannels(pid);
    }

    const resellerId = req.user!.id;
    const isAdminActor = req.user!.role === 'admin';
    const userId = crypto.randomUUID();
    const pwdHash = hashPassword(plainPassword);
    const iptvCode = generateIptvCode();
    const iptvKey = generateIptvKey();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + THIRTY_DAYS_MS).toISOString();
    const scopeLabel =
      resolvedScope === 'tv' ? 'Televisor / Smart TV' : 'Celular / PC / Notebook';

    let balanceAfter = 0;

    try {
      const tx = db.transaction(() => {
        if (!isAdminActor) {
          const debit = db
            .prepare(
              `UPDATE users SET reseller_credits = reseller_credits - 1 WHERE id = ? AND COALESCE(reseller_credits, 0) >= 1`
            )
            .run(resellerId);
          if (debit.changes === 0) {
            throw new Error('NO_CREDITS');
          }
          const balRow = db
            .prepare('SELECT reseller_credits FROM users WHERE id = ?')
            .get(resellerId) as { reseller_credits: number };
          balanceAfter = balRow.reseller_credits;
        }

        const includeSuper =
          Boolean(extraSuperPremium) ||
          targetPkg.planTier === 'full_futbol' ||
          targetPkg.planTier === 'vip_total';

        db.prepare(
          `INSERT INTO users (
            id, email, recovery_email, name, password_hash, auth_provider, role,
            service_enabled, adult_enabled, super_premium_enabled, plan_tier,
            is_demo, created_by_reseller_id, service_expires_at, account_device_scope,
            iptv_code, iptv_key, created_at, last_login_at
          ) VALUES (?, ?, ?, ?, ?, 'email', 'user', 1, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, NULL)`
        ).run(
          userId,
          cleanEmail,
          cleanEmail,
          cleanName,
          pwdHash,
          extraAdult ? 1 : 0,
          includeSuper ? 1 : 0,
          targetPkg.planTier,
          resellerId,
          expiresAtIso,
          resolvedScope,
          iptvCode,
          iptvKey,
          nowIso
        );

        for (const pid of pkgIdsToAssign) {
          const pkgObj = allPkgs.find((p) => p.id === pid);
          if (pkgObj) {
            insertPackageChannelsSql(userId, pkgObj, nowIso);
          }
        }

        if (deviceBrand || deviceApp) {
          const cleanBrand = (deviceBrand || (resolvedScope === 'tv' ? 'Samsung Smart TV (Tizen)' : 'Teléfono Celular / Tablet Android')).slice(0, 60);
          const cleanApp = (deviceApp || (resolvedScope === 'tv' ? 'SS IPTV' : 'IPTV Smarters Pro')).slice(0, 60);
          const cleanDevId = typeof deviceIdentifier === 'string' ? deviceIdentifier.trim().slice(0, 64) : '';
          db.prepare(
            `INSERT INTO iptv_devices (id, user_id, device_name, brand, app_name, device_identifier, filter_genre, filter_country, last_sync_at, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, '', '', ?, 'synced', ?)`
          ).run(
            `dev-${crypto.randomUUID().slice(0, 10)}`,
            userId,
            `${cleanName} · ${cleanBrand}`,
            cleanBrand,
            cleanApp,
            cleanDevId,
            nowIso,
            nowIso
          );
        }

        if (!isAdminActor) {
          db.prepare(
            `INSERT INTO reseller_credit_ledger (
              id, reseller_id, delta, balance_after, action_type, target_user_id, target_user_email, description, created_at
            ) VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            resellerId,
            balanceAfter,
            resolvedScope === 'tv' ? 'activate_tv' : 'activate_mobile_pc',
            userId,
            cleanEmail,
            `Activación 30 días (${scopeLabel}) para ${cleanName} (${cleanEmail}) · Vence día 31`,
            nowIso
          );
        }
      });
      tx();
      const mappedPkg: ClientePaqueteType =
        targetPkg.id === 'pkg-premium' ||
        targetPkg.planTier === 'vip_total' ||
        targetPkg.planTier === 'full_futbol'
          ? 'Premium'
          : targetPkg.planTier === 'estandar'
            ? 'Full'
            : 'Basico';
      db.prepare(
        `INSERT OR REPLACE INTO iptv_clients (id, usuario, token, paquete, activo, adult_enabled, vence_en, owner_uid, reseller_id, linked_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `cli-${userId}`,
        cleanName || iptvCode,
        iptvKey,
        mappedPkg,
        extraAdult || targetPkg.id === 'pkg-extra-adultos' || targetPkg.planTier === 'vip_total' ? 1 : 0,
        expiresAtIso,
        req.user!.google_uid || req.user!.id,
        resellerId,
        userId,
        nowIso,
        nowIso
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'NO_CREDITS') {
        res.status(402).json({
          error:
            'No tienes créditos suficientes. Compra un pack de créditos (10+3, 25+5 o 50+10) para activar cuentas.',
        });
        return;
      }
      throw err;
    }

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as DbUserRow;
    const baseUrl = getAppBaseUrl(req);
    const m3uUrl = `${baseUrl}/api/iptv/playlist.m3u?key=${encodeURIComponent(iptvKey)}`;
    const m3u8Url = `${baseUrl}/api/iptv/playlist.m3u8?key=${encodeURIComponent(iptvKey)}`;
    const xmltvUrl = `${baseUrl}/xmltv.php?key=${encodeURIComponent(iptvKey)}`;

    const mappedUser = mapUserProfile(created);
    if (!isAdminActor) {
      pushEventToAdmins('reseller_activity', {
        resellerId,
        user: mappedUser,
        message: `El revendedor ${req.user!.name} activó a ${mappedUser.name} (${scopeLabel} · 30 días).`,
      });
    }

    res.status(201).json({
      user: mappedUser,
      resellerCreditsAfter: isAdminActor ? req.user!.reseller_credits ?? 0 : balanceAfter,
      credentials: {
        email: cleanEmail,
        password: plainPassword,
        expiresAt: expiresAtIso,
        durationLabel: `30 días (${scopeLabel}) — bloquea día 31`,
        planName: PLAN_DEFINITIONS[targetPkg.planTier].name,
        deviceScope: resolvedScope,
        brand: deviceBrand || scopeLabel,
        appName: deviceApp || (resolvedScope === 'tv' ? 'SS IPTV' : 'IPTV Smarters Pro'),
        iptvCode,
        iptvKey,
        serverUrl: baseUrl,
        m3uUrl,
        m3u8Url,
        xmltvUrl,
      },
    });
  });

  app.post('/api/reseller/clients/:id/renew', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const clientId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, clientId);
    if (!target || target.is_demo === 1) {
      res.status(404).json({ error: 'Cuenta de cliente no encontrada en tu panel.' });
      return;
    }

    const { deviceScope, packageId } = req.body as {
      deviceScope?: AccountDeviceScope;
      packageId?: string;
    };
    const resolvedScope: AccountDeviceScope =
      deviceScope === 'mobile_pc' || deviceScope === 'tv'
        ? deviceScope
        : target.account_device_scope === 'mobile_pc'
          ? 'mobile_pc'
          : 'tv';
    const scopeLabel =
      resolvedScope === 'tv' ? 'Televisor / Smart TV' : 'Celular / PC / Notebook';

    const resellerId = req.user!.id;
    const isAdminActor = req.user!.role === 'admin';
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const existingExpMs = target.service_expires_at ? Date.parse(target.service_expires_at) : NaN;
    const baseMs =
      target.service_enabled === 1 && Number.isFinite(existingExpMs) && existingExpMs > nowMs
        ? existingExpMs
        : nowMs;
    const nextExpiresAt = new Date(baseMs + THIRTY_DAYS_MS).toISOString();

    let targetPkg = packageId
      ? getWorldPackages().find((p) => p.id === packageId)
      : undefined;
    if (targetPkg) {
      installWorldPackageChannels(targetPkg.id);
    } else {
      const assignedCount = (
        db.prepare('SELECT COUNT(*) as c FROM user_channels WHERE user_id = ?').get(target.id) as {
          c: number;
        }
      ).c;
      if (assignedCount === 0) {
        const fallbackId =
          target.plan_tier === 'estandar'
            ? 'pkg-intermedio'
            : target.plan_tier === 'full_futbol' || target.plan_tier === 'vip_total'
              ? 'pkg-premium'
              : 'pkg-estandar';
        targetPkg = getWorldPackages().find((p) => p.id === fallbackId);
        if (targetPkg) installWorldPackageChannels(targetPkg.id);
      }
    }

    let balanceAfter = 0;

    try {
      const tx = db.transaction(() => {
        if (!isAdminActor) {
          const debit = db
            .prepare(
              `UPDATE users SET reseller_credits = reseller_credits - 1 WHERE id = ? AND COALESCE(reseller_credits, 0) >= 1`
            )
            .run(resellerId);
          if (debit.changes === 0) {
            throw new Error('NO_CREDITS');
          }
          const balRow = db
            .prepare('SELECT reseller_credits FROM users WHERE id = ?')
            .get(resellerId) as { reseller_credits: number };
          balanceAfter = balRow.reseller_credits;
        }

        const nextPlan = targetPkg && !targetPkg.isExtra ? targetPkg.planTier : normalizePlanTier(target.plan_tier);
        const nextSuper =
          target.super_premium_enabled === 1 || nextPlan === 'full_futbol' || nextPlan === 'vip_total'
            ? 1
            : 0;

        db.prepare(
          `UPDATE users
           SET service_enabled = 1,
               service_expires_at = ?,
               account_device_scope = ?,
               plan_tier = ?,
               super_premium_enabled = ?
           WHERE id = ?`
        ).run(nextExpiresAt, resolvedScope, nextPlan, nextSuper, target.id);

        if (targetPkg) {
          if (!targetPkg.isExtra) {
            pruneDisallowedTiersForMainPkg(
              target.id,
              nextPlan,
              target.adult_enabled === 1,
              nextSuper === 1
            );
          }
          insertPackageChannelsSql(target.id, targetPkg, nowIso);
        }

        if (!isAdminActor) {
          db.prepare(
            `INSERT INTO reseller_credit_ledger (
              id, reseller_id, delta, balance_after, action_type, target_user_id, target_user_email, description, created_at
            ) VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            resellerId,
            balanceAfter,
            resolvedScope === 'tv' ? 'renew_tv' : 'renew_mobile_pc',
            target.id,
            target.email,
            `Renovación 30 días (${scopeLabel}) para ${target.name} (${target.email})`,
            nowIso
          );
        }
      });
      tx();
    } catch (err) {
      if (err instanceof Error && err.message === 'NO_CREDITS') {
        res.status(402).json({
          error: 'No tienes créditos disponibles para renovar esta cuenta. Compra más créditos primero.',
        });
        return;
      }
      throw err;
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id) as DbUserRow;
    const renewedPkg =
      updated.plan_tier === 'vip_total' || updated.plan_tier === 'full_futbol'
        ? 'Premium'
        : updated.plan_tier === 'estandar'
          ? 'Full'
          : 'Basico';
    db.prepare(
      `UPDATE iptv_clients
       SET activo = 1, vence_en = ?, paquete = ?, updated_at = ?
       WHERE linked_user_id = ? OR id = ?`
    ).run(nextExpiresAt, renewedPkg, nowIso, target.id, `cli-${target.id}`);
    const mapped = mapUserProfile(updated);
    pushEventToUser(target.id, 'account_updated', {
      user: mapped,
      message: `Tu cuenta fue renovada por 30 días (${scopeLabel}). ¡Disfruta tu programación!`,
    });
    pushEventToUser(target.id, 'channels_updated', {
      packageName: PLAN_DEFINITIONS[mapped.planTier].shortName,
      installedCount: mapped.activeChannelsCount || 0,
    });
    if (!isAdminActor) {
      pushEventToAdmins('reseller_activity', {
        resellerId: req.user!.id,
        user: mapped,
        message: `El revendedor ${req.user!.name} renovó por 30 días a ${mapped.name}.`,
      });
    }

    res.json({
      user: mapped,
      resellerCreditsAfter: isAdminActor ? req.user!.reseller_credits ?? 0 : balanceAfter,
      message: `Cuenta de ${mapped.name} renovada por 30 días (${scopeLabel}).`,
    });
  });

  app.get('/api/reseller/channels', requireAuth, requireReseller, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const region = String(req.query.region || '').trim().toLowerCase();
    const country = String(req.query.country || '').trim().toUpperCase();
    const category = String(req.query.category || '').trim().toLowerCase();
    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
      : 100;

    const whereParts: string[] = ['is_active = 1'];
    const whereParams: Array<string | number> = [];

    if (region && region !== 'all') {
      const regCodes = COUNTRIES.filter((c) => c.region.toLowerCase() === region).map((c) => c.code);
      if (regCodes.length > 0) {
        whereParts.push(`UPPER(country_code) IN (${regCodes.map(() => '?').join(',')})`);
        whereParams.push(...regCodes);
      } else {
        whereParts.push('1 = 0');
      }
    }
    if (country) {
      whereParts.push('UPPER(country_code) = ?');
      whereParams.push(country);
    }
    if (category && category !== 'all') {
      whereParts.push('LOWER(category) = ?');
      whereParams.push(category);
    }
    if (q) {
      const likeTerm = `%${q}%`;
      whereParts.push(
        '(LOWER(name) LIKE ? OR LOWER(short_code) LIKE ? OR LOWER(country_name) LIKE ? OR LOWER(genre) LIKE ?)'
      );
      whereParams.push(likeTerm, likeTerm, likeTerm, likeTerm);
    }

    const whereSql = `WHERE ${whereParts.join(' AND ')}`;
    const totalCatalogCount = (
      db.prepare('SELECT COUNT(*) as c FROM channels WHERE is_active = 1').get() as { c: number }
    ).c;
    const totalCount = (
      db.prepare(`SELECT COUNT(*) as c FROM channels ${whereSql}`).get(...whereParams) as {
        c: number;
      }
    ).c;
    const rows = db
      .prepare(`SELECT * FROM channels ${whereSql} ORDER BY channel_number ASC LIMIT ?`)
      .all(...whereParams, limit) as DbChannelRow[];

    res.json({
      channels: rows.map((r) => mapChannelRow(r)),
      totalCount,
      totalCatalogCount,
    });
  });

  app.get('/api/reseller/clients/:id/channels', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    const parsedLimit = Number(req.query.limit);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 500)
      : 150;
    const totalCount = (
      db.prepare('SELECT COUNT(*) as c FROM user_channels WHERE user_id = ?').get(targetId) as {
        c: number;
      }
    ).c;
    const rows = db
      .prepare(
        `SELECT c.*, uc.source_label, uc.assigned_at
         FROM user_channels uc
         JOIN channels c ON c.id = uc.channel_id
         WHERE uc.user_id = ?
         ORDER BY c.channel_number ASC
         LIMIT ?`
      )
      .all(targetId, limit) as Array<DbChannelRow & { source_label: string; assigned_at: string }>;

    res.json({
      channels: rows.map((r) => ({
        ...mapChannelRow(r),
        sourceLabel: r.source_label,
        assignedAt: r.assigned_at,
      })),
      totalCount,
    });
  });

  app.post('/api/reseller/clients/:id/channels', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    const refreshedTarget = enforceDemoExpirationForUser(target);
    if (refreshedTarget.service_enabled !== 1) {
      res.status(403).json({
        error:
          'Esta cuenta está vencida o bloqueada. Renuévala (1 crédito · 30 días) antes de cargarle canales.',
      });
      return;
    }

    const { channelIds, packageId, genre, countryCode, mediaType, allCatalog, sourceLabel } =
      req.body as {
        channelIds?: string[];
        packageId?: string;
        genre?: string;
        countryCode?: string;
        mediaType?: 'live' | 'vod';
        allCatalog?: boolean;
        sourceLabel?: string;
      };

    const pickedIds: string[] = Array.isArray(channelIds)
      ? channelIds.filter((cid): cid is string => typeof cid === 'string' && cid.trim().length > 0).map((c) => c.trim())
      : [];

    if (!packageId && !allCatalog && !genre && !countryCode && !mediaType && pickedIds.length === 0) {
      res.status(400).json({ error: 'Selecciona un paquete, género, país o canal válido para cargar.' });
      return;
    }

    const now = new Date().toISOString();
    let label = (sourceLabel || 'Carga Revendedor').trim().slice(0, 60);
    let assignedCount = 0;

    if (packageId) {
      try {
        const { pkg } = installWorldPackageChannels(packageId);
        label = pkg.name;
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Paquete no encontrado.',
        });
        return;
      }
    }

    const tx = db.transaction(() => {
      if (packageId) {
        const allPkgs = getWorldPackages();
        const pkg = allPkgs.find((p) => p.id === packageId)!;
        if (!pkg.isExtra) {
          const nextSuper =
            refreshedTarget.super_premium_enabled === 1 ||
            pkg.planTier === 'full_futbol' ||
            pkg.planTier === 'vip_total';
          pruneDisallowedTiersForMainPkg(
            targetId,
            pkg.planTier,
            refreshedTarget.adult_enabled === 1,
            nextSuper
          );
          db.prepare('UPDATE users SET plan_tier = ?, super_premium_enabled = ? WHERE id = ?').run(
            pkg.planTier,
            nextSuper ? 1 : 0,
            targetId
          );
        } else if (pkg.id === 'pkg-extra-adultos') {
          db.prepare('UPDATE users SET adult_enabled = 1 WHERE id = ?').run(targetId);
        } else if (pkg.id === 'pkg-extra-super-premium') {
          db.prepare('UPDATE users SET super_premium_enabled = 1 WHERE id = ?').run(targetId);
        }
        assignedCount += insertPackageChannelsSql(targetId, pkg, now);
      }

      if (allCatalog) {
        label = 'Catálogo Mundial Completo (40 Países)';
        const info = db
          .prepare(
            `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
             SELECT ?, id, ?, ? FROM channels WHERE is_active = 1 AND category != 'adult'`
          )
          .run(targetId, label, now);
        assignedCount += info.changes;
      } else if (genre || countryCode || mediaType) {
        const clauses = ['is_active = 1', "category != 'adult'"];
        const params: string[] = [];
        if (genre) {
          clauses.push('LOWER(genre) = LOWER(?)');
          params.push(genre.trim());
        }
        if (countryCode) {
          clauses.push('UPPER(country_code) = UPPER(?)');
          params.push(countryCode.trim());
        }
        if (mediaType === 'live' || mediaType === 'vod') {
          clauses.push('media_type = ?');
          params.push(mediaType);
        }
        label =
          [genre, countryCode, mediaType === 'vod' ? 'Estrenos VOD' : ''].filter(Boolean).join(' · ') ||
          label;
        const info = db
          .prepare(
            `INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
             SELECT ?, id, ?, ? FROM channels WHERE ${clauses.join(' AND ')}`
          )
          .run(targetId, label, now, ...params);
        assignedCount += info.changes;
      }

      if (pickedIds.length > 0) {
        const channelExists = db.prepare('SELECT id FROM channels WHERE id = ?');
        const upsertUc = db.prepare(`
          INSERT OR REPLACE INTO user_channels (user_id, channel_id, source_label, assigned_at)
          VALUES (?, ?, ?, ?)
        `);
        for (const cid of Array.from(new Set(pickedIds))) {
          if (channelExists.get(cid)) {
            upsertUc.run(targetId, cid, label, now);
            assignedCount++;
          }
        }
      }

      db.prepare(`UPDATE iptv_devices SET last_sync_at = ?, status = 'synced' WHERE user_id = ?`).run(
        now,
        targetId
      );
    });
    tx();

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow;
    const mapped = mapUserProfile(updated);

    pushEventToUser(targetId, 'channels_updated', {
      packageName: label,
      installedCount: assignedCount,
    });
    pushEventToUser(targetId, 'account_updated', {
      user: mapped,
      message: `Se cargaron ${assignedCount} canales (${label}) directamente en tu pantalla y apps IPTV.`,
    });

    res.json({ ok: true, assignedCount, user: mapped });
  });

  app.delete('/api/reseller/clients/:id/channels', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    db.prepare('DELETE FROM user_channels WHERE user_id = ?').run(targetId);
    pushEventToUser(targetId, 'channels_updated', {
      packageName: 'Bloqueo de canales',
      installedCount: 0,
    });
    res.json({ ok: true });
  });

  app.delete('/api/reseller/clients/:id/channels/:channelId', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const channelId = String(req.params.channelId || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    db.prepare('DELETE FROM user_channels WHERE user_id = ? AND channel_id = ?').run(
      targetId,
      channelId
    );
    pushEventToUser(targetId, 'channels_updated', { source: 'reseller_unassign' });
    res.json({ ok: true });
  });

  app.get('/api/reseller/clients/:id/devices', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM iptv_devices WHERE user_id = ? ORDER BY created_at DESC')
      .all(targetId) as DbIptvDeviceRow[];
    res.json({ devices: rows.map(mapIptvDeviceRow) });
  });

  app.post('/api/reseller/clients/:id/devices', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    const refreshedTarget = enforceDemoExpirationForUser(target);
    if (refreshedTarget.service_enabled !== 1) {
      res.status(403).json({
        error: 'Cuenta vencida o bloqueada. Renuévala (1 crédito · 30 días) antes de sincronizar dispositivos.',
      });
      return;
    }

    const {
      deviceName,
      brand,
      appName,
      deviceIdentifier,
      filterGenre,
      filterCountry,
      packageId,
    } = req.body as {
      deviceName?: string;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      filterGenre?: string;
      filterCountry?: string;
      packageId?: string;
    };

    const cleanBrand =
      typeof brand === 'string' && brand.trim() ? brand.trim().slice(0, 50) : 'Samsung Smart TV (Tizen)';
    const cleanApp =
      typeof appName === 'string' && appName.trim() ? appName.trim().slice(0, 60) : 'SS IPTV';
    const cleanName =
      typeof deviceName === 'string' && deviceName.trim()
        ? deviceName.trim().slice(0, 80)
        : `${cleanBrand} · ${cleanApp}`;
    const cleanId =
      typeof deviceIdentifier === 'string' ? deviceIdentifier.trim().slice(0, 64) : '';
    const cleanGenre = typeof filterGenre === 'string' ? filterGenre.trim().slice(0, 60) : '';
    const cleanCountry =
      typeof filterCountry === 'string' ? filterCountry.trim().toUpperCase().slice(0, 8) : '';

    const now = new Date().toISOString();
    if (packageId) {
      try {
        const { pkg } = installWorldPackageChannels(packageId);
        const pkgTx = db.transaction(() => {
          if (!pkg.isExtra) {
            const nextSuper =
              refreshedTarget.super_premium_enabled === 1 ||
              pkg.planTier === 'full_futbol' ||
              pkg.planTier === 'vip_total';
            pruneDisallowedTiersForMainPkg(
              targetId,
              pkg.planTier,
              refreshedTarget.adult_enabled === 1,
              nextSuper
            );
            db.prepare('UPDATE users SET plan_tier = ?, super_premium_enabled = ? WHERE id = ?').run(
              pkg.planTier,
              nextSuper ? 1 : 0,
              targetId
            );
          } else if (pkg.id === 'pkg-extra-adultos') {
            db.prepare('UPDATE users SET adult_enabled = 1 WHERE id = ?').run(targetId);
          } else if (pkg.id === 'pkg-extra-super-premium') {
            db.prepare('UPDATE users SET super_premium_enabled = 1 WHERE id = ?').run(targetId);
          }
          insertPackageChannelsSql(targetId, pkg, now);
        });
        pkgTx();
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Paquete no encontrado.',
        });
        return;
      }
    }

    const devId = `dev-${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO iptv_devices (id, user_id, device_name, brand, app_name, device_identifier, filter_genre, filter_country, last_sync_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'connected', ?)`
    ).run(devId, targetId, cleanName, cleanBrand, cleanApp, cleanId, cleanGenre, cleanCountry, now, now);

    const createdDev = db.prepare('SELECT * FROM iptv_devices WHERE id = ?').get(devId) as DbIptvDeviceRow;
    const refreshedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as DbUserRow;
    const result = syncDeviceChannelsForUser(req, refreshedUser, createdDev);

    pushEventToUser(targetId, 'channels_updated', {
      packageName: `${cleanApp} (${cleanBrand})`,
      installedCount: result.syncedChannelsCount,
    });

    res.status(201).json({
      ...result,
      message: `Dispositivo "${cleanName}" registrado y cargado con ${result.syncedChannelsCount} señales listas para ${cleanApp}.`,
    });
  });

  app.post('/api/reseller/clients/:id/devices/:deviceId/sync', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const deviceId = String(req.params.deviceId || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    const device = db
      .prepare('SELECT * FROM iptv_devices WHERE id = ? AND user_id = ?')
      .get(deviceId, targetId) as DbIptvDeviceRow | undefined;

    if (!target || !device) {
      res.status(404).json({ error: 'Cliente o dispositivo IPTV no encontrado.' });
      return;
    }
    const refreshedTarget = enforceDemoExpirationForUser(target);
    if (refreshedTarget.service_enabled !== 1) {
      res.status(403).json({
        error: 'Cuenta vencida o bloqueada. Renuévala (1 crédito) para volver a sincronizar.',
      });
      return;
    }

    const result = syncDeviceChannelsForUser(req, refreshedTarget, device);
    pushEventToUser(refreshedTarget.id, 'channels_updated', {
      packageName: `${device.app_name} (${device.device_name})`,
      installedCount: result.syncedChannelsCount,
    });
    res.json({
      ...result,
      message: `Se enviaron ${result.syncedChannelsCount} canales a ${device.app_name} de ${refreshedTarget.name}.`,
    });
  });

  app.delete('/api/reseller/clients/:id/devices/:deviceId', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const deviceId = String(req.params.deviceId || '').trim();
    const target = ensureResellerOwnsUser(req.user!, targetId);
    if (!target) {
      res.status(404).json({ error: 'Cliente no encontrado en tu panel.' });
      return;
    }
    db.prepare('DELETE FROM iptv_devices WHERE id = ? AND user_id = ?').run(deviceId, targetId);
    res.json({ ok: true });
  });

  // Unlimited Demos for Resellers (Max 24 hours, 0 credits)
  app.post('/api/reseller/demos', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const {
      name,
      durationValue,
      durationUnit,
      deviceType,
      brand,
      appName,
      deviceIdentifier,
      packageId,
    } = req.body as {
      name?: string;
      durationValue?: number;
      durationUnit?: 'minutes' | 'hours' | 'days';
      deviceType?: DemoDeviceType;
      brand?: string;
      appName?: string;
      deviceIdentifier?: string;
      packageId?: string;
    };

    const resolvedDuration = resolveDemoDuration(durationValue, durationUnit);
    if (!resolvedDuration || resolvedDuration.durationMs > MAX_RESELLER_DEMO_MS) {
      res.status(400).json({
        error: 'Los demos de revendedor tienen una duración máxima de 24 horas (ej. 1-1440 min o 1-24 horas).',
      });
      return;
    }

    const allPkgs = getWorldPackages();
    const targetPkg =
      allPkgs.find((p) => p.id === (packageId || 'pkg-premium')) ||
      allPkgs.find((p) => p.id === 'pkg-premium');
    if (!targetPkg) {
      res.status(500).json({ error: 'No se encontró la configuración de Paquete.' });
      return;
    }
    installWorldPackageChannels(targetPkg.id);

    const resolvedDeviceType: DemoDeviceType =
      deviceType === 'phone' || deviceType === 'tv_box' ? deviceType : 'smart_tv';
    const cleanBrand =
      typeof brand === 'string' && brand.trim()
        ? brand.trim().slice(0, 60)
        : resolvedDeviceType === 'phone'
          ? 'Teléfono Celular Android'
          : 'Samsung Smart TV';
    const cleanApp =
      typeof appName === 'string' && appName.trim()
        ? appName.trim().slice(0, 60)
        : resolvedDeviceType === 'phone'
          ? 'IPTV Smarters Pro'
          : 'SS IPTV';
    const cleanDevId =
      typeof deviceIdentifier === 'string' ? deviceIdentifier.trim().slice(0, 64) : '';

    const demoId = crypto.randomUUID();
    const cleanEmail = generateSystemDemoEmail();
    const plainPassword = generateSystemDemoPassword();
    const pwdHash = hashPassword(plainPassword);
    const cleanName =
      typeof name === 'string' && name.trim()
        ? name.trim().slice(0, 60)
        : `Demo ${cleanBrand} · ${cleanApp}`;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtIso = new Date(nowMs + resolvedDuration.durationMs).toISOString();
    const iptvCode = generateIptvCode();
    const iptvKey = generateIptvKey();
    const includeSuper = targetPkg.planTier === 'full_futbol' || targetPkg.planTier === 'vip_total';

    const createDemoTx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (
          id, email, recovery_email, name, password_hash, auth_provider, role,
          service_enabled, adult_enabled, super_premium_enabled, plan_tier,
          is_demo, demo_expires_at, demo_device_type, demo_brand, demo_app,
          created_by_reseller_id, iptv_code, iptv_key, created_at, last_login_at
        ) VALUES (?, ?, ?, ?, ?, 'email', 'user', 1, 0, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        demoId,
        cleanEmail,
        cleanEmail,
        cleanName,
        pwdHash,
        includeSuper ? 1 : 0,
        targetPkg.planTier,
        expiresAtIso,
        resolvedDeviceType,
        cleanBrand,
        cleanApp,
        req.user!.id,
        iptvCode,
        iptvKey,
        nowIso
      );

      insertPackageChannelsSql(demoId, targetPkg, nowIso);

      const devId = `dev-${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO iptv_devices (id, user_id, device_name, brand, app_name, device_identifier, filter_genre, filter_country, last_sync_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '', '', ?, 'synced', ?)`
      ).run(devId, demoId, cleanName, cleanBrand, cleanApp, cleanDevId, nowIso, nowIso);
    });
    createDemoTx();

    const mappedDemoPkg =
      targetPkg.planTier === 'vip_total' || targetPkg.planTier === 'full_futbol'
        ? 'Premium'
        : targetPkg.planTier === 'estandar'
          ? 'Full'
          : 'Basico';
    db.prepare(
      `INSERT OR REPLACE INTO iptv_clients (id, usuario, token, paquete, activo, adult_enabled, vence_en, owner_uid, reseller_id, linked_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `cli-${demoId}`,
      cleanName || iptvCode,
      iptvKey,
      mappedDemoPkg,
      targetPkg.id === 'pkg-extra-adultos' ? 1 : 0,
      expiresAtIso,
      req.user!.google_uid || req.user!.id,
      req.user!.id,
      demoId,
      nowIso,
      nowIso
    );

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(demoId) as DbUserRow;
    const mapped = mapUserProfile(created);
    const baseUrl = getAppBaseUrl(req);
    const m3uUrl = `${baseUrl}/api/iptv/playlist.m3u?key=${encodeURIComponent(iptvKey)}`;
    const m3u8Url = `${baseUrl}/api/iptv/playlist.m3u8?key=${encodeURIComponent(iptvKey)}`;
    const xmltvUrl = `${baseUrl}/xmltv.php?key=${encodeURIComponent(iptvKey)}`;
    const appGuide = IPTV_SUPPORTED_APPS.find(
      (a) =>
        a.name.toLowerCase() === cleanApp.toLowerCase() ||
        cleanApp.toLowerCase().includes(a.name.toLowerCase().split(' ')[0])
    );

    pushEventToAdmins('reseller_activity', {
      resellerId: req.user!.id,
      user: mapped,
      message: `El revendedor ${req.user!.name} creó Demo ${resolvedDuration.label} (${cleanEmail}).`,
    });

    res.status(201).json({
      user: mapped,
      credentials: {
        email: cleanEmail,
        password: plainPassword,
        expiresAt: expiresAtIso,
        durationLabel: resolvedDuration.label,
        planName: PLAN_DEFINITIONS[targetPkg.planTier].name,
        deviceType: resolvedDeviceType,
        brand: cleanBrand,
        appName: cleanApp,
        deviceIdentifier: cleanDevId || undefined,
        iptvCode,
        iptvKey,
        serverUrl: baseUrl,
        m3uUrl,
        m3u8Url,
        xmltvUrl,
        setupSteps: appGuide?.steps || [
          `Abre ${cleanApp} en tu ${cleanBrand}.`,
          `Ingresa la URL M3U válida o los datos Xtream (Servidor, Código ${iptvCode} y Clave ${iptvKey}).`,
          'Actualiza la lista para ver canales en vivo, películas y series por temporadas.',
        ],
      },
    });
  });

  app.patch('/api/reseller/demos/:id', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const demoId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, demoId);
    if (!target || target.is_demo !== 1) {
      res.status(404).json({ error: 'Cuenta demo no encontrada en tu panel.' });
      return;
    }

    const { action, durationValue, durationUnit } = req.body as {
      action?: 'extend' | 'deactivate' | 'reactivate';
      durationValue?: number;
      durationUnit?: 'minutes' | 'hours' | 'days';
    };

    if (action === 'deactivate') {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET service_enabled = 0, adult_enabled = 0, super_premium_enabled = 0,
               demo_expires_at = ?, requested_plan = NULL, requested_packages = '[]'
           WHERE id = ?`
        ).run(new Date().toISOString(), demoId);
        db.prepare('DELETE FROM user_channels WHERE user_id = ?').run(demoId);
      });
      tx();
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(demoId) as DbUserRow;
      const mapped = mapUserProfile(updated);
      pushEventToUser(demoId, 'account_updated', {
        user: mapped,
        message: 'Tu cuenta demo fue desactivada.',
      });
      res.json({ user: mapped });
      return;
    }

    const resolvedDuration = resolveDemoDuration(durationValue ?? 24, durationUnit ?? 'hours');
    if (!resolvedDuration || resolvedDuration.durationMs > MAX_RESELLER_DEMO_MS) {
      res.status(400).json({ error: 'La duración máxima de demo para revendedor es de 24 horas.' });
      return;
    }

    const premiumPkg = getWorldPackages().find((p) => p.id === 'pkg-premium');
    if (premiumPkg) installWorldPackageChannels(premiumPkg.id);

    const nowMs = Date.now();
    // Cap extension to max 24h from now for reseller demos
    const nextExpiresAt = new Date(nowMs + resolvedDuration.durationMs).toISOString();
    const nowIso = new Date(nowMs).toISOString();

    const extendTx = db.transaction(() => {
      db.prepare(
        `UPDATE users
         SET service_enabled = 1, plan_tier = 'full_futbol', super_premium_enabled = 1,
             demo_expires_at = ?, requested_plan = NULL, requested_packages = '[]'
         WHERE id = ?`
      ).run(nextExpiresAt, demoId);
      if (premiumPkg) {
        insertPackageChannelsSql(demoId, premiumPkg, nowIso);
      }
    });
    extendTx();

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(demoId) as DbUserRow;
    const mapped = mapUserProfile(updated);
    pushEventToUser(demoId, 'account_updated', {
      user: mapped,
      message: `Tu Demo fue reactivado (${resolvedDuration.label}).`,
    });
    res.json({ user: mapped });
  });

  app.delete('/api/reseller/demos/:id', requireAuth, requireReseller, (req: AuthenticatedRequest, res) => {
    const demoId = String(req.params.id || '').trim();
    const target = ensureResellerOwnsUser(req.user!, demoId);
    if (!target || target.is_demo !== 1) {
      res.status(404).json({ error: 'Cuenta demo no encontrada en tu panel.' });
      return;
    }
    db.prepare('DELETE FROM users WHERE id = ? AND is_demo = 1').run(demoId);
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    if (process.env.K_SERVICE && process.env.DISABLE_HMR === undefined) {
      process.env.DISABLE_HMR = 'true';
    }
    const disableHmr = process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`import '/@vite/env';
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
  }
  sheetsMap.delete(id);
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay {
  constructor() {}
}
`);
      });
    }
    app.use(vite.middlewares);
  }

  const runDemoExpirationSweep = () => {
    const expiredDemos = expireOverdueDemos();
    for (const item of expiredDemos) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(item.id) as DbUserRow | undefined;
      if (row) {
        const mapped = mapUserProfile(row);
        pushEventToUser(item.id, 'account_updated', {
          user: mapped,
          message:
            'Tu Demo Premium ha expirado automáticamente. Solicita un paquete definitivo para continuar.',
        });
        pushEventToUser(item.id, 'channels_updated', {
          packageName: 'Demo expirado',
          installedCount: 0,
        });
        pushEventToAdmins('demo_expired', {
          user: mapped,
          message: `Demo expirada automáticamente: ${mapped.name} (${mapped.email})`,
        });
      }
    }

    const expiredAccounts = expireOverdueServiceAccounts();
    for (const item of expiredAccounts) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(item.id) as DbUserRow | undefined;
      if (row) {
        const mapped = mapUserProfile(row);
        pushEventToUser(item.id, 'account_updated', {
          user: mapped,
          message:
            'Tu suscripción de 30 días venció (día 31). Solicita renovación para reactivar tu servicio.',
        });
        pushEventToUser(item.id, 'channels_updated', {
          packageName: 'Suscripción vencida (Día 31)',
          installedCount: 0,
        });
        if (item.resellerId) {
          pushEventToUser(item.resellerId, 'account_updated', {
            user: mapped,
            message: `Cuenta de ${mapped.name} (${mapped.email}) bloqueada automáticamente en día 31. Requiere renovación (1 crédito).`,
          });
        }
      }
    }
  };
  runDemoExpirationSweep();
  const demoSweepTimer = setInterval(runDemoExpirationSweep, 15000);
  demoSweepTimer.unref();

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`GlobalVision TV server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

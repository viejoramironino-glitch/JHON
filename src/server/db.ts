import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { buildSeedChannels } from './seedChannels.ts';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'globalvision.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    recovery_email TEXT NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT,
    auth_provider TEXT NOT NULL DEFAULT 'email',
    google_uid TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    service_enabled INTEGER NOT NULL DEFAULT 0,
    adult_enabled INTEGER NOT NULL DEFAULT 0,
    plan_tier TEXT NOT NULL DEFAULT 'basico',
    requested_plan TEXT,
    requested_packages TEXT NOT NULL DEFAULT '[]',
    adult_pin_hash TEXT,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    channel_number INTEGER NOT NULL,
    name TEXT NOT NULL,
    short_code TEXT NOT NULL,
    country_code TEXT NOT NULL,
    country_name TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'Español',
    genre TEXT NOT NULL DEFAULT 'General',
    spanish_translated INTEGER NOT NULL DEFAULT 1,
    media_type TEXT NOT NULL DEFAULT 'live',
    category TEXT NOT NULL,
    package_tier TEXT NOT NULL DEFAULT 'estandar',
    quality TEXT NOT NULL,
    current_program TEXT NOT NULL,
    next_program TEXT NOT NULL,
    schedule_time TEXT NOT NULL,
    accent_color TEXT NOT NULL,
    logo_url TEXT NOT NULL DEFAULT '',
    stream_url TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS user_favorites (
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    PRIMARY KEY (user_id, channel_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS email_logs (
    id TEXT PRIMARY KEY,
    recipient_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    info TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS plugins (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    plugin_type TEXT NOT NULL,
    description TEXT NOT NULL,
    source_url TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS revoked_tokens (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_channels (
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    source_label TEXT NOT NULL DEFAULT 'plan',
    assigned_at TEXT NOT NULL,
    PRIMARY KEY (user_id, channel_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS channel_support_tickets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    channel_id TEXT,
    channel_name TEXT NOT NULL,
    issue_type TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS iptv_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    brand TEXT NOT NULL,
    app_name TEXT NOT NULL,
    device_identifier TEXT NOT NULL DEFAULT '',
    filter_genre TEXT NOT NULL DEFAULT '',
    filter_country TEXT NOT NULL DEFAULT '',
    last_sync_at TEXT,
    status TEXT NOT NULL DEFAULT 'connected',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reseller_credit_orders (
    id TEXT PRIMARY KEY,
    reseller_id TEXT NOT NULL,
    pack_id TEXT NOT NULL,
    base_credits INTEGER NOT NULL,
    bonus_credits INTEGER NOT NULL,
    total_credits INTEGER NOT NULL,
    price_amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    payment_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    approved_at TEXT,
    FOREIGN KEY (reseller_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reseller_credit_ledger (
    id TEXT PRIMARY KEY,
    reseller_id TEXT NOT NULL,
    delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    action_type TEXT NOT NULL,
    target_user_id TEXT,
    target_user_email TEXT,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (reseller_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS iptv_clients (
    id TEXT PRIMARY KEY,
    usuario TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    paquete TEXT NOT NULL DEFAULT 'Basico',
    activo INTEGER NOT NULL DEFAULT 1,
    adult_enabled INTEGER NOT NULL DEFAULT 0,
    vence_en TEXT NOT NULL,
    owner_uid TEXT NOT NULL DEFAULT '',
    reseller_id TEXT,
    linked_user_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_iptv_clients_token ON iptv_clients(token);
  CREATE INDEX IF NOT EXISTS idx_iptv_clients_usuario ON iptv_clients(usuario);
  CREATE INDEX IF NOT EXISTS idx_iptv_clients_reseller ON iptv_clients(reseller_id);
`);

// Safe migrations for existing SQLite channels table
const channelCols = db.prepare('PRAGMA table_info(channels)').all() as Array<{ name: string }>;
if (!channelCols.some((c) => c.name === 'country_name')) {
  db.exec(`ALTER TABLE channels ADD COLUMN country_name TEXT NOT NULL DEFAULT ''`);
}
if (!channelCols.some((c) => c.name === 'language')) {
  db.exec(`ALTER TABLE channels ADD COLUMN language TEXT NOT NULL DEFAULT 'Español'`);
}
if (!channelCols.some((c) => c.name === 'genre')) {
  db.exec(`ALTER TABLE channels ADD COLUMN genre TEXT NOT NULL DEFAULT 'General'`);
}
if (!channelCols.some((c) => c.name === 'spanish_translated')) {
  db.exec(`ALTER TABLE channels ADD COLUMN spanish_translated INTEGER NOT NULL DEFAULT 1`);
}
if (!channelCols.some((c) => c.name === 'media_type')) {
  db.exec(`ALTER TABLE channels ADD COLUMN media_type TEXT NOT NULL DEFAULT 'live'`);
}
if (!channelCols.some((c) => c.name === 'logo_url')) {
  db.exec(`ALTER TABLE channels ADD COLUMN logo_url TEXT NOT NULL DEFAULT ''`);
}
if (!channelCols.some((c) => c.name === 'package_tier')) {
  db.exec(`ALTER TABLE channels ADD COLUMN package_tier TEXT NOT NULL DEFAULT 'estandar'`);
}
if (!channelCols.some((c) => c.name === 'seasons_json')) {
  db.exec(`ALTER TABLE channels ADD COLUMN seasons_json TEXT NOT NULL DEFAULT '[]'`);
}
if (!channelCols.some((c) => c.name === 'duration_minutes')) {
  db.exec(`ALTER TABLE channels ADD COLUMN duration_minutes INTEGER`);
}
if (!channelCols.some((c) => c.name === 'duration_label')) {
  db.exec(`ALTER TABLE channels ADD COLUMN duration_label TEXT NOT NULL DEFAULT ''`);
}

const iptvClientCols = db.prepare('PRAGMA table_info(iptv_clients)').all() as Array<{ name: string }>;
if (!iptvClientCols.some((c) => c.name === 'adult_enabled')) {
  db.exec(`ALTER TABLE iptv_clients ADD COLUMN adult_enabled INTEGER NOT NULL DEFAULT 0`);
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_channels_country ON channels(country_code);
  CREATE INDEX IF NOT EXISTS idx_channels_genre ON channels(genre);
  CREATE INDEX IF NOT EXISTS idx_channels_media_type ON channels(media_type);
  CREATE INDEX IF NOT EXISTS idx_channels_active_cat_num ON channels(is_active, category, channel_number);
  CREATE INDEX IF NOT EXISTS idx_channels_active_country_cat_num ON channels(is_active, country_code, category, channel_number);
  CREATE INDEX IF NOT EXISTS idx_channels_active_genre_num ON channels(is_active, genre, channel_number);
  CREATE INDEX IF NOT EXISTS idx_channels_pkg_tier ON channels(package_tier, quality, channel_number);
  CREATE INDEX IF NOT EXISTS idx_user_channels_user_id ON user_channels(user_id);
`);

// Safe migrations for existing SQLite databases
const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
if (!userCols.some((c) => c.name === 'plan_tier')) {
  db.exec(`ALTER TABLE users ADD COLUMN plan_tier TEXT NOT NULL DEFAULT 'basico'`);
}
if (!userCols.some((c) => c.name === 'requested_plan')) {
  db.exec(`ALTER TABLE users ADD COLUMN requested_plan TEXT`);
}
if (!userCols.some((c) => c.name === 'requested_packages')) {
  db.exec(`ALTER TABLE users ADD COLUMN requested_packages TEXT NOT NULL DEFAULT '[]'`);
}
if (!userCols.some((c) => c.name === 'iptv_code')) {
  db.exec(`ALTER TABLE users ADD COLUMN iptv_code TEXT`);
}
if (!userCols.some((c) => c.name === 'iptv_key')) {
  db.exec(`ALTER TABLE users ADD COLUMN iptv_key TEXT`);
}
if (!userCols.some((c) => c.name === 'super_premium_enabled')) {
  db.exec(`ALTER TABLE users ADD COLUMN super_premium_enabled INTEGER NOT NULL DEFAULT 0`);
}
if (!userCols.some((c) => c.name === 'is_demo')) {
  db.exec(`ALTER TABLE users ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0`);
}
if (!userCols.some((c) => c.name === 'demo_expires_at')) {
  db.exec(`ALTER TABLE users ADD COLUMN demo_expires_at TEXT`);
}
if (!userCols.some((c) => c.name === 'demo_device_type')) {
  db.exec(`ALTER TABLE users ADD COLUMN demo_device_type TEXT DEFAULT 'smart_tv'`);
}
if (!userCols.some((c) => c.name === 'demo_brand')) {
  db.exec(`ALTER TABLE users ADD COLUMN demo_brand TEXT DEFAULT ''`);
}
if (!userCols.some((c) => c.name === 'demo_app')) {
  db.exec(`ALTER TABLE users ADD COLUMN demo_app TEXT DEFAULT ''`);
}
if (!userCols.some((c) => c.name === 'reseller_slug')) {
  db.exec(`ALTER TABLE users ADD COLUMN reseller_slug TEXT`);
}
if (!userCols.some((c) => c.name === 'reseller_credits')) {
  db.exec(`ALTER TABLE users ADD COLUMN reseller_credits INTEGER NOT NULL DEFAULT 0`);
}
if (!userCols.some((c) => c.name === 'created_by_reseller_id')) {
  db.exec(`ALTER TABLE users ADD COLUMN created_by_reseller_id TEXT`);
}
if (!userCols.some((c) => c.name === 'service_expires_at')) {
  db.exec(`ALTER TABLE users ADD COLUMN service_expires_at TEXT`);
}
if (!userCols.some((c) => c.name === 'account_device_scope')) {
  db.exec(`ALTER TABLE users ADD COLUMN account_device_scope TEXT`);
}

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_reseller_slug ON users(reseller_slug) WHERE reseller_slug IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_users_created_by_reseller ON users(created_by_reseller_id);
  CREATE INDEX IF NOT EXISTS idx_reseller_orders_reseller ON reseller_credit_orders(reseller_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_reseller_ledger_reseller ON reseller_credit_ledger(reseller_id, created_at);
`);

export function generateIptvCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `GV${num}`;
}

export function generateIptvKey(): string {
  return crypto.randomBytes(12).toString('hex');
}

// Backfill iptv_code & iptv_key for existing users
const usersMissingIptv = db
  .prepare(`SELECT id FROM users WHERE iptv_code IS NULL OR iptv_code = '' OR iptv_key IS NULL OR iptv_key = ''`)
  .all() as Array<{ id: string }>;
if (usersMissingIptv.length > 0) {
  const updateIptv = db.prepare(`UPDATE users SET iptv_code = ?, iptv_key = ? WHERE id = ?`);
  const backfillTx = db.transaction(() => {
    for (const u of usersMissingIptv) {
      updateIptv.run(generateIptvCode(), generateIptvKey(), u.id);
    }
  });
  backfillTx();
}

export function getPersistentSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) return envSecret;
  const row = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'session_secret'`)
    .get() as { value: string } | undefined;
  if (row?.value) return row.value;
  const generated = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT OR IGNORE INTO app_settings (key, value) VALUES ('session_secret', ?)`).run(
    generated
  );
  const stored = db
    .prepare(`SELECT value FROM app_settings WHERE key = 'session_secret'`)
    .get() as { value: string };
  return stored.value;
}

export const ADMIN_EMAIL =
  process.env.ADMIN_EMAIL?.trim().toLowerCase() || 'viejoramironino@gmail.com';

const EXTRA_ADMIN_EMAILS = new Set([
  'viejoramironino@gmail.com',
]);

export function isAdminEmail(email: string): boolean {
  const clean = email.trim().toLowerCase();
  return clean === ADMIN_EMAIL || EXTRA_ADMIN_EMAILS.has(clean);
}

// Demote legacy remixed admin accounts unless explicitly overridden by ADMIN_EMAIL
db.prepare(
  `UPDATE users SET role = 'user' WHERE role = 'admin' AND LOWER(email) NOT IN (?, 'viejoramironino@gmail.com')`
).run(ADMIN_EMAIL);

// Ensure admin user has vip_total plan and super_premium_enabled if already created
db.prepare(`UPDATE users SET plan_tier = 'vip_total', super_premium_enabled = 1 WHERE role = 'admin'`).run();
db.prepare(
  `UPDATE users SET role = 'admin', service_enabled = 1, adult_enabled = 1, super_premium_enabled = 1, plan_tier = 'vip_total' WHERE LOWER(email) IN (?, 'viejoramironino@gmail.com')`
).run(ADMIN_EMAIL);

export function syncVerifiedSeedChannels(forceUpdateStreams = false): number {
  const seed = buildSeedChannels();
  const seedIds = new Set(seed.map((s) => s.id));

  const upsert = db.prepare(`
    INSERT INTO channels (
      id, channel_number, name, short_code, country_code, country_name,
      language, genre, spanish_translated, media_type, category, package_tier,
      quality, current_program, next_program, schedule_time, accent_color,
      logo_url, stream_url, duration_minutes, duration_label, seasons_json, is_active
    ) VALUES (
      @id, @channel_number, @name, @short_code, @country_code, @country_name,
      @language, @genre, @spanish_translated, @media_type, @category, @package_tier,
      @quality, @current_program, @next_program, @schedule_time, @accent_color,
      @logo_url, @stream_url, @duration_minutes, @duration_label, @seasons_json, @is_active
    )
    ON CONFLICT(id) DO UPDATE SET
      channel_number = excluded.channel_number,
      name = excluded.name,
      short_code = excluded.short_code,
      country_code = excluded.country_code,
      country_name = excluded.country_name,
      language = excluded.language,
      genre = excluded.genre,
      spanish_translated = excluded.spanish_translated,
      media_type = excluded.media_type,
      category = excluded.category,
      package_tier = excluded.package_tier,
      quality = excluded.quality,
      current_program = excluded.current_program,
      next_program = excluded.next_program,
      schedule_time = excluded.schedule_time,
      accent_color = excluded.accent_color,
      logo_url = CASE
        WHEN excluded.logo_url != '' THEN excluded.logo_url
        ELSE channels.logo_url
      END,
      stream_url = CASE
        WHEN @forceUpdate = 1 OR channels.stream_url = '' THEN excluded.stream_url
        ELSE channels.stream_url
      END,
      duration_minutes = COALESCE(excluded.duration_minutes, channels.duration_minutes),
      duration_label = CASE
        WHEN excluded.duration_label != '' THEN excluded.duration_label
        ELSE channels.duration_label
      END,
      seasons_json = CASE
        WHEN @forceUpdate = 1 OR channels.seasons_json = '[]' OR channels.seasons_json = '' THEN excluded.seasons_json
        ELSE channels.seasons_json
      END
  `);

  const existingSeedRows = db
    .prepare(
      `SELECT id, stream_url FROM channels WHERE id NOT LIKE 'custom-%' AND id NOT LIKE 'm3u-%'`
    )
    .all() as Array<{ id: string; stream_url: string }>;

  const removeObsolete = db.prepare('DELETE FROM channels WHERE id = ?');

  const assignedRowIds = new Set(
    (db.prepare('SELECT DISTINCT channel_id FROM user_channels').all() as Array<{ channel_id: string }>).map(
      (r) => r.channel_id
    )
  );

  const syncTx = db.transaction(() => {
    for (const row of existingSeedRows) {
      if (!seedIds.has(row.id) && !assignedRowIds.has(row.id) && (forceUpdateStreams || !row.stream_url)) {
        removeObsolete.run(row.id);
      }
    }
    for (const item of seed) {
      upsert.run({
        ...item,
        package_tier: item.package_tier || 'estandar',
        logo_url: item.logo_url || '',
        duration_minutes: item.duration_minutes ?? null,
        duration_label: item.duration_label || '',
        seasons_json: JSON.stringify(item.seasons || []),
        forceUpdate: forceUpdateStreams ? 1 : 0,
      });
    }
  });

  syncTx();
  return seed.length;
}

const CATALOG_MIGRATION_VERSION = 'v14_real_verified_m3u_l1max_video';
const currentCatalogVersion = db
  .prepare(`SELECT value FROM app_settings WHERE key = 'catalog_version'`)
  .get() as { value: string } | undefined;

if (currentCatalogVersion?.value !== CATALOG_MIGRATION_VERSION) {
  const legacyIdMap: Record<string, string> = {
    'pkg-pe-america': 'pe-open-amtv',
    'pkg-pe-panamericana': 'pe-open-panam',
    'pkg-pe-atv': 'pe-open-atv',
    'pkg-pe-latina': 'pe-open-latin',
    'pkg-cl-chilevision': 'cl-open-chv',
    'pkg-cl-mega': 'cl-open-mega',
    'pkg-cl-tvn': 'cl-open-tvn',
    'pkg-cl-teletrece': 'cl-open-t13',
    'pkg-open-nbc': 'us-open-nbc',
    'pkg-open-eltrece': 'ar-open-c13ar',
    'pe-prem-cmd': 'fut-cmd-movistar',
    'cl-prem-tntsc': 'fut-tnt-sports-cl',
    'world-cmd-movistar': 'fut-cmd-movistar',
    'world-tnt-sports-cl': 'fut-tnt-sports-cl',
    'world-espn-latam': 'fut-espn',
    'world-tyc-sports': 'fut-tyc',
    'world-fifa-es': 'fut-fifa-es',
    'world-bein-es': 'fut-bein-es',
    'world-lequipe-foot': 'fut-lequipe',
    'world-maxcine2': 'mx-maxcine2',
    'world-amc-es': 'cine-amc',
    'world-tcm-latam': 'cine-tcm',
    'world-cinemax-latam': 'mx-cinemax',
    'world-warner-tv': 'cine-warner',
    'world-mytime-mx': 'mx-mytime',
    'world-cnn-espanol': 'us-prem-cnne',
    'world-discovery-hd': 'pe-prem-disc',
    'world-history-hit': 'pe-prem-hist',
    'world-cnn-brasil': 'br-prem-cnnbr',
    'world-cnn-intl': 'us-prem-cnni',
    'world-24h-movies': 'us-prem-24hmv',
  };

  // Remap any legacy favorite or user_channel IDs BEFORE removing obsolete IDs so user assignments stay intact
  const remapTx = db.transaction(() => {
    const insertFavIgnore = db.prepare(
      'INSERT OR IGNORE INTO user_favorites (user_id, channel_id) VALUES (?, ?)'
    );
    const deleteFav = db.prepare('DELETE FROM user_favorites WHERE user_id = ? AND channel_id = ?');
    const insertUcIgnore = db.prepare(
      'INSERT OR IGNORE INTO user_channels (user_id, channel_id, source_label, assigned_at) VALUES (?, ?, ?, ?)'
    );
    const deleteUcOld = db.prepare('DELETE FROM user_channels WHERE user_id = ? AND channel_id = ?');

    for (const [oldId, newId] of Object.entries(legacyIdMap)) {
      const favUsers = db
        .prepare('SELECT user_id FROM user_favorites WHERE channel_id = ?')
        .all(oldId) as Array<{ user_id: string }>;
      for (const f of favUsers) {
        insertFavIgnore.run(f.user_id, newId);
        deleteFav.run(f.user_id, oldId);
      }

      const ucUsers = db
        .prepare('SELECT user_id, source_label, assigned_at FROM user_channels WHERE channel_id = ?')
        .all(oldId) as Array<{ user_id: string; source_label: string; assigned_at: string }>;
      for (const uc of ucUsers) {
        insertUcIgnore.run(uc.user_id, newId, uc.source_label, uc.assigned_at);
        deleteUcOld.run(uc.user_id, oldId);
      }
    }
  });
  remapTx();

  syncVerifiedSeedChannels(true);

  const hasEnabledUsers =
    (
      db
        .prepare(`SELECT COUNT(*) as c FROM users WHERE role != 'admin' AND service_enabled = 1`)
        .get() as { c: number }
    ).c > 0;
  // Never lock or wipe already-initialized deployments or active user accounts on system updates
  const shouldEnforceInitialLock = !currentCatalogVersion?.value && !hasEnabledUsers;

  const migrateTx = db.transaction(() => {
    if (shouldEnforceInitialLock) {
      db.prepare(`DELETE FROM user_channels WHERE user_id IN (SELECT id FROM users WHERE role != 'admin')`).run();
      db.prepare(
        `UPDATE users SET service_enabled = 0, adult_enabled = 0, super_premium_enabled = 0, requested_plan = NULL, requested_packages = '[]' WHERE role != 'admin'`
      ).run();
    } else {
      db.prepare(
        `UPDATE users SET super_premium_enabled = 1 WHERE service_enabled = 1 AND (plan_tier = 'full_futbol' OR plan_tier = 'vip_total')`
      ).run();
      // Sincronización ADITIVA (INSERT OR IGNORE) sin borrar jamás canales ya cargados al usuario por el administrador
      const activeUsers = db
        .prepare(
          `SELECT id, plan_tier, adult_enabled, super_premium_enabled FROM users WHERE role != 'admin' AND service_enabled = 1`
        )
        .all() as Array<{
        id: string;
        plan_tier: string;
        adult_enabled: number;
        super_premium_enabled: number;
      }>;
      const nowIso = new Date().toISOString();
      const hasPackageBasedChannels = db.prepare(`
        SELECT 1 FROM user_channels
        WHERE user_id = ?
          AND source_label IN (
            'plan',
            'Paquete Estándar',
            'Paquete Intermedio',
            'Paquete Premium',
            'Paquete Extra · Super Premium (Gratis)',
            'Paquete Extra · Adultos +18'
          )
        LIMIT 1
      `);
      const assignTierChannels = db.prepare(`
        INSERT OR IGNORE INTO user_channels (user_id, channel_id, source_label, assigned_at)
        SELECT ?, id, 'plan', ? FROM channels WHERE is_active = 1 AND package_tier IN (?, ?, ?, ?, ?, ?)
      `);
      for (const u of activeUsers) {
        if (!hasPackageBasedChannels.get(u.id)) {
          continue;
        }
        const tiers = ['estandar', 'free_vod'];
        if (u.plan_tier === 'estandar' || u.plan_tier === 'full_futbol' || u.plan_tier === 'vip_total') {
          tiers.push('intermedio');
        }
        if (u.plan_tier === 'full_futbol' || u.plan_tier === 'vip_total') {
          tiers.push('premium');
        }
        if (u.adult_enabled === 1) {
          tiers.push('adult_extra');
        }
        if (
          u.super_premium_enabled === 1 ||
          u.plan_tier === 'full_futbol' ||
          u.plan_tier === 'vip_total'
        ) {
          tiers.push('super_premium_extra');
        }
        while (tiers.length < 6) tiers.push('__none__');
        assignTierChannels.run(
          u.id,
          nowIso,
          tiers[0],
          tiers[1],
          tiers[2],
          tiers[3],
          tiers[4],
          tiers[5]
        );
      }
    }

    db.prepare(
      `INSERT OR REPLACE INTO app_settings (key, value) VALUES ('catalog_version', ?)`
    ).run(CATALOG_MIGRATION_VERSION);
  });

  migrateTx();
} else {
  const activeCountRow = db
    .prepare('SELECT COUNT(*) as c FROM channels WHERE is_active = 1')
    .get() as { c: number };
  if (activeCountRow.c < 35000) {
    syncVerifiedSeedChannels(false);
  }
}

// Seed built-in player & server plugins once
const pluginCount = db.prepare('SELECT COUNT(*) as count FROM plugins').get() as {
  count: number;
};
if (pluginCount.count === 0) {
  const now = new Date().toISOString();
  const seedPlugins = [
    {
      id: 'plugin-hls-adaptive',
      name: 'Motor HLS.js Adaptativo',
      plugin_type: 'codec',
      description:
        'Decodifica listas .m3u8 con cambio automático de bitrate y pistas de audio.',
      source_url: '',
      enabled: 1,
      created_at: now,
    },
    {
      id: 'plugin-cors-proxy',
      name: 'Relay Proxy de Streaming (CORS)',
      plugin_type: 'proxy',
      description:
        'Retransmite flujos HLS/MP4 externos a través del servidor propio para evitar bloqueos CORS.',
      source_url: '',
      enabled: 1,
      created_at: now,
    },
    {
      id: 'plugin-audio-eq',
      name: 'Ecualizador de Audio WebAudio (3 Bandas)',
      plugin_type: 'audio_eq',
      description:
        'Control en tiempo real de graves, medios, agudos y ganancia para cine, noticias y fútbol.',
      source_url: '',
      enabled: 1,
      created_at: now,
    },
    {
      id: 'plugin-pip-mini',
      name: 'Mini-Reproductor Flotante (PiP)',
      plugin_type: 'pip',
      description:
        'Permite minimizar el canal en reproducción mientras navegas entre países y categorías.',
      source_url: '',
      enabled: 1,
      created_at: now,
    },
    {
      id: 'plugin-m3u-importer',
      name: 'Importador de Listas M3U / IPTV',
      plugin_type: 'm3u_importer',
      description:
        'Importa canales masivamente desde archivos o URLs .m3u/.m3u8 hacia cualquier país.',
      source_url: '',
      enabled: 1,
      created_at: now,
    },
  ];
  const insertPlugin = db.prepare(`
    INSERT INTO plugins (id, name, plugin_type, description, source_url, enabled, created_at)
    VALUES (@id, @name, @plugin_type, @description, @source_url, @enabled, @created_at)
  `);
  for (const p of seedPlugins) {
    insertPlugin.run(p);
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function expireOverdueDemos(): Array<{ id: string; email: string; name: string }> {
  const activeDemos = db
    .prepare(
      `SELECT id, email, name, demo_expires_at FROM users
       WHERE is_demo = 1 AND service_enabled = 1 AND demo_expires_at IS NOT NULL`
    )
    .all() as Array<{ id: string; email: string; name: string; demo_expires_at: string }>;

  const nowMs = Date.now();
  const overdue = activeDemos.filter((d) => {
    const expMs = Date.parse(d.demo_expires_at);
    return Number.isFinite(expMs) && expMs <= nowMs;
  });

  if (overdue.length === 0) return [];

  const deactivateStmt = db.prepare(
    `UPDATE users
     SET service_enabled = 0,
         adult_enabled = 0,
         super_premium_enabled = 0,
         requested_plan = NULL,
         requested_packages = '[]'
     WHERE id = ?`
  );
  const clearChannelsStmt = db.prepare(`DELETE FROM user_channels WHERE user_id = ?`);

  const tx = db.transaction(() => {
    for (const d of overdue) {
      deactivateStmt.run(d.id);
      clearChannelsStmt.run(d.id);
    }
  });
  tx();

  return overdue.map((d) => ({ id: d.id, email: d.email, name: d.name }));
}

export function expireOverdueServiceAccounts(): Array<{
  id: string;
  email: string;
  name: string;
  resellerId: string | null;
}> {
  const activeAccounts = db
    .prepare(
      `SELECT id, email, name, service_expires_at, created_by_reseller_id FROM users
       WHERE role = 'user' AND COALESCE(is_demo, 0) = 0 AND service_enabled = 1 AND service_expires_at IS NOT NULL`
    )
    .all() as Array<{
    id: string;
    email: string;
    name: string;
    service_expires_at: string;
    created_by_reseller_id: string | null;
  }>;

  const nowMs = Date.now();
  const overdue = activeAccounts.filter((u) => {
    const expMs = Date.parse(u.service_expires_at);
    return Number.isFinite(expMs) && expMs <= nowMs;
  });

  if (overdue.length === 0) return [];

  const blockStmt = db.prepare(
    `UPDATE users
     SET service_enabled = 0,
         adult_enabled = 0,
         super_premium_enabled = 0
     WHERE id = ?`
  );

  const tx = db.transaction(() => {
    for (const u of overdue) {
      blockStmt.run(u.id);
    }
  });
  tx();

  return overdue.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    resellerId: u.created_by_reseller_id || null,
  }));
}



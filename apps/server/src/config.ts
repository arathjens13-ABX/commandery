import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repo root: apps/server/{src,dist} -> ../../.. */
export const REPO_ROOT = path.resolve(here, '../../..');

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  dataDir: string;
  webDist: string;
  engine: 'auto' | 'mock';
  allowedOrigins: string[];
  dev: boolean;
  clockBankMs: number;
  clockDecisionMs: number;
  botMinMs: number;
  botMaxMs: number;
  /** Disconnected with an empty bank for this long -> auto concede. */
  disconnectConcedeMs: number;
  /** A running game whose human players are all disconnected for this long is ended (unrated). Players who conceded / left count as gone at once. */
  abandonGameMs: number;
  /** A rated game counts only once every player has had this many turns (global turn >= N * this); shorter games are unrated. */
  ratedMinTurnsEach: number;
  maxConsecutiveTimeouts: number;
  queueWidenMs: number;
  queueTickMs: number;
  challengeTtlMs: number;
  lobbyThrottleMs: number;
  metaCacheMs: number;
  wsBurst: number;
  wsPerSec: number;
  maxPayload: number;
  heartbeatMs: number;
  helloTimeoutMs: number;
  sessionTtlMs: number;
  tableDisconnectMs: number;
  /** After a restart a game waits this long for a player to come back. */
  resumeWaitMs: number;
  /** Time added to the clock of the first decisions once somebody is back. */
  resumeSlackMs: number;
  /** Games that were saved longer ago than this are not brought back. */
  resumeMaxAgeMs: number;
  finishedRoomTtlMs: number;
  maxConnsPerIp: number;
  /** false = use the socket address; n = trust n proxy hops; string[] = trusted proxy addresses (X-Forwarded-For, right-most untrusted wins). */
  trustProxy: false | number | string[];
  /** Failed logins per (name, ip) before lockout (lockout 5 min, other IPs unaffected). */
  loginMaxFails: number;
  /** scrypt-costing operations (login, register, password-table create/join) per IP per minute. */
  authPerIpPerMin: number;
  /** New guest sessions (tokenless hello / logout) per IP per hour. */
  guestsPerIpPerHour: number;
  /** Periodic cleanup of expired sessions and stale guests. */
  cleanupEveryMs: number;
  guestRetentionMs: number;
  /** Min gap between two setStops changes of one player. */
  setStopsMinMs: number;
  /** How long other players have to answer an undo request. */
  undoTimeoutMs: number;
  replayCooldownMs: number;
  replayMaxConcurrent: number;
  serverVersion: string;
  /** Git commit this server was built from ('' when unknown): on /health, where the check after a deploy looks for it, and stored with card reports so they can be replayed on the same code. */
  buildSha: string;
  /** Base64 SPKI Ed25519 public key whose owner may read card reports at /api/reports. Null = nobody can. */
  reportsPublicKey: string | null;
  /** Card reports one player / one address may file per hour, how many are kept, and for how long. */
  reportsPerUserPerHour: number;
  reportsPerIpPerHour: number;
  reportsKeep: number;
  reportsRetentionMs: number;
  /** Canonical public origin (e.g. https://commandery.example.com); automatically allowed for WebSocket upgrades. */
  publicOrigin: string | null;
  /** Online SQLite backups: directory (default <dir of DB_PATH>/backups), interval (0 = off), number of newest files kept (daily and weekly ones are kept besides, see backup.ts). */
  backupDir: string;
  backupEveryMs: number;
  backupKeep: number;
  /** On SIGTERM: how long players see the "server restarting" notice before sockets close. */
  shutdownNoticeMs: number;
}

function num(v: string | undefined, d: number): number {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

/** TRUST_PROXY: unset/0/false = off; true/1 = one proxy hop; N = N hops; otherwise a comma list of trusted proxy IPs. */
export function parseTrustProxy(v: string | undefined): false | number | string[] {
  const t = (v ?? '').trim().toLowerCase();
  if (t === '' || t === '0' || t === 'false' || t === 'off' || t === 'no') return false;
  if (t === 'true' || t === 'on' || t === 'yes') return 1;
  if (/^\d+$/.test(t)) return Number(t);
  return t.split(',').map((x) => x.trim()).filter(Boolean);
}

/** PUBLIC_ORIGIN: scheme + host[:port] only. Returns null when unset or not a valid http(s) origin. */
export function parsePublicOrigin(v: string | undefined): string | null {
  const t = (v ?? '').trim();
  if (!t) return null;
  try {
    const u = new URL(t);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch { return null; }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  // Dev mode (any-localhost origins) is explicit: only NODE_ENV=development|test. Unset or production = strict.
  const dev = env.NODE_ENV === 'development' || env.NODE_ENV === 'test' || (env.NODE_ENV === undefined && process.argv.includes('--dev'));
  const publicOrigin = parsePublicOrigin(env.PUBLIC_ORIGIN);
  const dbPath = env.DB_PATH ?? path.join(REPO_ROOT, 'data', 'commandery.db');
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (publicOrigin && !allowedOrigins.includes(publicOrigin)) allowedOrigins.push(publicOrigin);
  const cfg: Config = {
    port: num(env.PORT, 8080),
    host: env.HOST ?? '0.0.0.0',
    dbPath,
    dataDir: env.DATA_DIR ?? path.join(REPO_ROOT, 'data', 'generated'),
    webDist: env.WEB_DIST ?? path.join(REPO_ROOT, 'apps', 'web', 'dist'),
    engine: env.ENGINE === 'mock' ? 'mock' : 'auto',
    allowedOrigins,
    dev,
    clockBankMs: num(env.CLOCK_BANK_MS, 10 * 60_000),
    clockDecisionMs: num(env.CLOCK_DECISION_MS, 30_000),
    botMinMs: num(env.BOT_MIN_MS, 300),
    botMaxMs: num(env.BOT_MAX_MS, 900),
    disconnectConcedeMs: num(env.DISCONNECT_CONCEDE_MS, 120_000),
    abandonGameMs: num(env.ABANDON_GAME_MS, 120_000),
    ratedMinTurnsEach: num(env.RATED_MIN_TURNS_EACH, 4),
    maxConsecutiveTimeouts: num(env.MAX_CONSECUTIVE_TIMEOUTS, 3),
    queueWidenMs: num(env.QUEUE_WIDEN_MS, 60_000),
    queueTickMs: num(env.QUEUE_TICK_MS, 5_000),
    challengeTtlMs: num(env.CHALLENGE_TTL_MS, 60_000),
    lobbyThrottleMs: num(env.LOBBY_THROTTLE_MS, 500),
    metaCacheMs: num(env.META_CACHE_MS, 5 * 60_000),
    wsBurst: num(env.WS_BURST, 60),
    wsPerSec: num(env.WS_PER_SEC, 30),
    maxPayload: 64 * 1024,
    heartbeatMs: num(env.HEARTBEAT_MS, 25_000),
    helloTimeoutMs: num(env.HELLO_TIMEOUT_MS, 15_000),
    sessionTtlMs: 30 * 24 * 3600_000,
    tableDisconnectMs: num(env.TABLE_DISCONNECT_MS, 60_000),
    resumeWaitMs: num(env.RESUME_WAIT_MS, 10 * 60_000),
    resumeSlackMs: num(env.RESUME_SLACK_MS, 60_000),
    resumeMaxAgeMs: num(env.RESUME_MAX_AGE_MS, 24 * 3600_000),
    finishedRoomTtlMs: num(env.FINISHED_ROOM_TTL_MS, 10 * 60_000),
    maxConnsPerIp: num(env.MAX_CONNS_PER_IP, 100),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    loginMaxFails: num(env.LOGIN_MAX_FAILS, 5),
    authPerIpPerMin: num(env.AUTH_PER_IP_PER_MIN, 10),
    guestsPerIpPerHour: num(env.GUESTS_PER_IP_PER_HOUR, 60),
    cleanupEveryMs: num(env.CLEANUP_EVERY_MS, 3600_000),
    guestRetentionMs: num(env.GUEST_RETENTION_MS, 30 * 24 * 3600_000),
    setStopsMinMs: num(env.SET_STOPS_MIN_MS, 1000),
    undoTimeoutMs: num(env.UNDO_TIMEOUT_MS, 30_000),
    replayCooldownMs: num(env.REPLAY_COOLDOWN_MS, 10_000),
    replayMaxConcurrent: num(env.REPLAY_MAX_CONCURRENT, 2),
    serverVersion: '0.1.0',
    buildSha: (env.BUILD_SHA ?? '').trim(),
    reportsPublicKey: (env.REPORTS_PUBLIC_KEY ?? '').trim() || null,
    reportsPerUserPerHour: num(env.REPORTS_PER_USER_PER_HOUR, 60),
    reportsPerIpPerHour: num(env.REPORTS_PER_IP_PER_HOUR, 120),
    reportsKeep: num(env.REPORTS_KEEP, 2000),
    reportsRetentionMs: num(env.REPORTS_RETENTION_MS, 90 * 24 * 3600_000),
    publicOrigin,
    backupDir: env.BACKUP_DIR ?? path.join(dbPath === ':memory:' ? REPO_ROOT : path.dirname(path.resolve(dbPath)), 'backups'),
    backupEveryMs: num(env.BACKUP_EVERY_MS, 6 * 3600_000),
    backupKeep: Math.max(1, Math.floor(num(env.BACKUP_KEEP, 4))),
    shutdownNoticeMs: num(env.SHUTDOWN_NOTICE_MS, 1500),
  };
  return { ...cfg, ...overrides };
}

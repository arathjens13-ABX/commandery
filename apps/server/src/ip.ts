import net from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Config } from './config.js';

const norm = (ip: string): string => ip.trim().toLowerCase().replace(/^::ffff:/, '');

export function clientIp(req: Pick<IncomingMessage, 'headers' | 'socket'>, cfg: Pick<Config, 'trustProxy'>): string {
  const remote = norm(req.socket.remoteAddress ?? 'unknown');
  const tp = cfg.trustProxy;
  if (!tp) return remote;
  const raw = req.headers['x-forwarded-for'];
  const xff = (Array.isArray(raw) ? raw.join(',') : raw ?? '').split(',').map(norm).filter(Boolean);
  const chain = [...xff, remote];
  let ip: string | undefined;
  if (typeof tp === 'number') ip = chain[chain.length - 1 - tp] ?? chain[0];
  else {
    const trusted = new Set(tp.map(norm));
    for (let i = chain.length - 1; i >= 0; i--) { if (!trusted.has(chain[i]!)) { ip = chain[i]; break; } }
    ip ??= chain[0];
  }
  return ip && net.isIP(ip) ? ip : remote;
}

/**
 * Garde-fou SSRF pour les probes HTTP et les webhooks sortants (worker).
 *
 * Deux niveaux de défense :
 *  1. `assertPublicTarget` / `resolvePublicTarget` — validation statique de l'URL
 *     et de toutes les adresses résolues (refus si UNE seule est privée).
 *  2. `createPinnedLookup` — épingle la résolution DNS utilisée par la connexion
 *     TCP, ce qui ferme la fenêtre de *DNS rebinding* (TOCTOU) entre la
 *     validation et la connexion réelle.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal',
]);

const BLOCKED_SUFFIXES = [
  '.local',
  '.internal',
  '.localhost',
  '.localdomain',
  '.home.arpa',
  '.lan',
  '.corp',
  '.intranet',
];

/** Normalise un hostname : minuscules, sans crochets IPv6, sans point final. */
export function normalizeHostname(raw: string): string {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  // FQDN absolu : « localhost. » doit être traité comme « localhost ».
  while (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

/** true si l'adresse IP appartient à une plage privée / réservée / non routable. */
export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) {
    const groups = parseIpv6(ip);
    // Forme IPv6 non reconnue : on refuse par prudence (fail closed).
    if (!groups) return true;
    return isPrivateIpv6Groups(groups);
  }
  // Chaîne qui prétend être une IPv6 sans être valide : fail closed, sinon un
  // résolveur défaillant pourrait faire passer une cible interne.
  if (ip.includes(':')) return true;
  return false;
}

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    nums.push(value);
  }
  return nums as [number, number, number, number];
}

function isPrivateIpv4(ip: string): boolean {
  const parsed = parseIpv4(ip);
  if (!parsed) return true;
  const [a, b, c] = parsed;

  if (a === 0 || a === 10 || a === 127) return true; // « this network », privé, loopback
  if (a === 169 && b === 254) return true; // link-local / métadonnées cloud
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0/24, TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // relais 6to4 anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + réservé + broadcast
  return false;
}

/**
 * Décompose une IPv6 en 8 groupes de 16 bits.
 * Gère `::`, la notation compressée, les zones `%eth0` et la queue IPv4
 * embarquée (`::ffff:127.0.0.1`).
 */
export function parseIpv6(raw: string): number[] | null {
  let ip = raw.trim().toLowerCase();
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  if (!ip.includes(':')) return null;

  // Convertit une éventuelle queue IPv4 en deux groupes hexadécimaux.
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };

  const head = parseGroups(halves[0] ?? '');
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;

  const rest = parseGroups(halves[1] ?? '');
  if (!rest) return null;
  const missing = 8 - head.length - rest.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...rest];
}

function ipv4FromGroups(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateIpv6Groups(g: number[]): boolean {
  const g0 = g[0] ?? 0;
  const g1 = g[1] ?? 0;
  const g5 = g[5] ?? 0;
  const g6 = g[6] ?? 0;
  const g7 = g[7] ?? 0;

  // ::/128 (non spécifié) et ::1/128 (loopback)
  if (g.every((value) => value === 0)) return true;
  if (g.slice(0, 7).every((value) => value === 0) && g7 === 1) return true;

  // ::ffff:0:0/96 — IPv4-mapped (ex. ::ffff:127.0.0.1)
  if (g.slice(0, 5).every((value) => value === 0) && g5 === 0xffff) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  // ::ffff:0:0:0/96 — IPv4-translated (SIIT, ex. ::ffff:0:127.0.0.1)
  if (g.slice(0, 4).every((value) => value === 0) && g[4] === 0xffff && g5 === 0) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  // ::/96 — IPv4-compatible, déprécié mais toujours routable sur certains stacks
  if (g.slice(0, 6).every((value) => value === 0)) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  // 64:ff9b::/96 — NAT64 : l'IPv4 cible est dans les 32 derniers bits
  if (g0 === 0x64 && g1 === 0xff9b && g.slice(2, 6).every((value) => value === 0)) {
    return isPrivateIpv4(ipv4FromGroups(g6, g7));
  }
  // 2002::/16 — 6to4 : l'IPv4 est embarquée dans les bits 16..47
  if (g0 === 0x2002) return isPrivateIpv4(ipv4FromGroups(g1, g[2] ?? 0));
  // 2001:0::/32 — Teredo : IPv4 client = complément à 1 des 32 derniers bits
  if (g0 === 0x2001 && g1 === 0x0000) {
    return isPrivateIpv4(ipv4FromGroups(~g6 & 0xffff, ~g7 & 0xffff));
  }

  if ((g0 & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g0 & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation 2001:db8::/32
  if (g0 === 0x0100 && g.slice(1, 4).every((value) => value === 0)) return true; // 100::/64 discard
  return false;
}

export interface TargetCheckOptions {
  allowPrivate?: boolean;
  resolve?: (hostname: string) => Promise<string[]>;
}

export class BlockedTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedTargetError';
  }
}

const defaultResolve = async (hostname: string): Promise<string[]> => {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
};

export interface PublicTarget {
  url: URL;
  /** Adresses validées — à épingler dans la connexion TCP (`createPinnedLookup`). */
  addresses: string[];
}

/**
 * Valide une URL de destination et retourne les adresses résolues.
 * Refuse les schémas non http(s), les hostnames internes et toute cible dont
 * AU MOINS une adresse résolue est privée (protection contre le round-robin DNS).
 */
export async function resolvePublicTarget(
  rawUrl: string,
  options: TargetCheckOptions = {},
): Promise<PublicTarget> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new BlockedTargetError('URL invalide');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedTargetError('protocole non autorisé');
  }

  const hostname = normalizeHostname(url.hostname);
  if (hostname === '') throw new BlockedTargetError('URL invalide');

  if (options.allowPrivate) {
    const addresses = isIP(hostname) ? [hostname] : await safeResolve(hostname, options.resolve);
    return { url, addresses };
  }

  if (BLOCKED_HOSTNAMES.has(hostname) || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw new BlockedTargetError('cible interne refusée');
  }

  let addresses: string[];
  if (isIP(hostname)) {
    addresses = [hostname];
  } else {
    addresses = await safeResolve(hostname, options.resolve);
  }
  if (addresses.length === 0) throw new BlockedTargetError('résolution DNS vide');
  if (addresses.some((address) => isPrivateIp(address))) {
    throw new BlockedTargetError('cible privée refusée (SSRF)');
  }
  return { url, addresses };
}

async function safeResolve(
  hostname: string,
  resolve: ((hostname: string) => Promise<string[]>) | undefined,
): Promise<string[]> {
  const resolver = resolve ?? defaultResolve;
  try {
    return await resolver(hostname);
  } catch {
    throw new BlockedTargetError('résolution DNS impossible');
  }
}

/**
 * Refuse les URLs non http(s) et les cibles privées/loopback.
 * `ALLOW_PRIVATE_TARGETS=true` permet le self-hosting de services internes.
 */
export async function assertPublicTarget(
  rawUrl: string,
  options: TargetCheckOptions = {},
): Promise<URL> {
  const target = await resolvePublicTarget(rawUrl, options);
  return target.url;
}

export type PinnedLookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | Array<{ address: string; family: number }>,
  family?: number,
) => void;

export type PinnedLookup = (
  hostname: string,
  options: { family?: number | string; all?: boolean; hints?: number } | number,
  callback: PinnedLookupCallback,
) => void;

/**
 * Construit une fonction `lookup` qui ne retourne QUE les adresses déjà
 * validées. Empêche un rebinding DNS entre la validation et la connexion.
 */
export function createPinnedLookup(addresses: readonly string[]): PinnedLookup {
  const pinned = addresses.filter((address) => isIP(address) !== 0);
  return (hostname, options, callback) => {
    if (pinned.length === 0) {
      const error = new Error(`aucune adresse épinglée pour ${hostname}`) as NodeJS.ErrnoException;
      error.code = 'ENOTFOUND';
      callback(error);
      return;
    }
    const family = typeof options === 'number' ? options : options?.family;
    const wantAll = typeof options === 'object' && options?.all === true;
    const filtered =
      family === 4 || family === 6 ? pinned.filter((address) => isIP(address) === family) : pinned;
    const chosen = filtered.length > 0 ? filtered : pinned;

    if (wantAll) {
      callback(
        null,
        chosen.map((address) => ({ address, family: isIP(address) })),
      );
      return;
    }
    const first = chosen[0] as string;
    callback(null, first, isIP(first));
  };
}

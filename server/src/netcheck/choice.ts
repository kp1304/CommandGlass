/**
 * Qué red de este PC va en el QR del tablet: la que elige el usuario en la ventana del PC o, si no ha elegido
 * (o esa red ya no está conectada), la recomendada: la tarjeta física por la que sale internet, no una VPN
 * ni una red virtual (ZeroTier, Tailscale, Hyper-V…).
 *
 * Se guarda el adaptador (su InterfaceGuid), no la IP: la IP cambia con el DHCP, el adaptador no.
 * Va en network.json de SHARED_DIR: es del PC, igual para LIVE, PTU y las demás versiones del juego.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDir, SHARED_DIR } from '../config.ts';
import { recommendedInterface, scanNetwork, type InterfaceInfo } from './scan.ts';

const FILE = join(SHARED_DIR, 'network.json');

interface SavedNetwork {
  /** null o ausente = automático (la recomendada en cada arranque). */
  adapterId?: string | null;
}

export function savedAdapterId(): string | null {
  try {
    if (!existsSync(FILE)) return null;
    const v = JSON.parse(readFileSync(FILE, 'utf8')) as SavedNetwork;
    return typeof v.adapterId === 'string' && v.adapterId ? v.adapterId : null;
  } catch {
    return null;
  }
}

export function saveAdapterId(adapterId: string | null): void {
  ensureDir(SHARED_DIR);
  writeFileSync(FILE, JSON.stringify({ adapterId } satisfies SavedNetwork, null, 2));
}

export interface Resolved {
  iface: InterfaceInfo;
  /** 'saved': la que eligió el usuario; 'recommended': automático, o la elegida ya no está conectada. */
  source: 'saved' | 'recommended';
}

/** La red que toca usar entre las conectadas ahora. */
export function resolveInterface(list: InterfaceInfo[], savedId: string | null): Resolved | null {
  const saved = savedId ? list.find((i) => i.id === savedId && i.ipv4) : undefined;
  if (saved) return { iface: saved, source: 'saved' };
  const rec = recommendedInterface(list);
  return rec ? { iface: rec, source: 'recommended' } : null;
}

/**
 * La IP del QR al arrancar el servidor. null = que decida pickLanIp (main.ts) como siempre:
 * fuera de Windows, si SC_LAN_IP fuerza una IP o si Windows no contesta a tiempo.
 */
export async function initialLanIp(port: number): Promise<string | null> {
  if (process.platform !== 'win32' || process.env.SC_LAN_IP) return null;
  try {
    // Modo rápido (sin reglas del cortafuegos) y con tiempo límite: no debe retrasar el arranque.
    const report = await scanNetwork(port, { firewall: false, qrIp: null, timeoutMs: 15_000 });
    return resolveInterface(report.interfaces, savedAdapterId())?.iface.ipv4 ?? null;
  } catch (err) {
    console.error('[red] No se ha podido leer la red de Windows:', err instanceof Error ? err.message : err);
    return null;
  }
}

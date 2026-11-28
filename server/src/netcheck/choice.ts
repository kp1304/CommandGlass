/**
 * Qué red de este PC va en el QR del tablet: la que elige el usuario en la ventana del PC o, si no ha elegido
 * (o esa red no está conectada), la recomendada: la tarjeta física por la que sale internet, no una VPN ni una
 * red virtual (ZeroTier, Tailscale, Hyper-V…).
 *
 * Se guarda el adaptador (su InterfaceGuid), no la IP: la IP cambia con el DHCP, el adaptador no. Va en
 * network.json de SHARED_DIR: es del PC, igual para LIVE, PTU y las demás versiones del juego.
 *
 * El servidor arranca con la IP de siempre (pickLanIp en main.ts) y esto la corrige en segundo plano, sin
 * retrasar el arranque. Después vigila las IPs del PC: si cambian (se conecta o desconecta una red), vuelve a
 * preguntar a Windows y cambia el QR si hace falta.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { ensureDir, SHARED_DIR } from '../config.ts';
import { recommendedInterface, scanNetwork, type AdapterKind, type InterfaceInfo } from './scan.ts';

const FILE = join(SHARED_DIR, 'network.json');

/** La red elegida a mano. Se guarda también cómo se llama, para decir cuál falta si no está conectada. */
export interface SavedNetwork {
  adapterId: string;
  kind: AdapterKind;
  name: string;
}

export function readSaved(): SavedNetwork | null {
  try {
    if (!existsSync(FILE)) return null;
    const v = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<SavedNetwork>;
    if (typeof v.adapterId !== 'string' || !v.adapterId) return null;
    return { adapterId: v.adapterId, kind: v.kind ?? 'other', name: typeof v.name === 'string' ? v.name : '' };
  } catch {
    return null;
  }
}

function writeSaved(saved: SavedNetwork | null): void {
  ensureDir(SHARED_DIR);
  writeFileSync(FILE, JSON.stringify(saved ?? { adapterId: null }, null, 2));
}

/** Nombre corto de una red: el de la wifi o, en Ethernet y las demás, el del dispositivo. */
export const networkName = (i: InterfaceInfo): string => (i.kind === 'wifi' && i.network ? i.network : i.description);

export interface Resolved {
  iface: InterfaceInfo;
  /** 'saved': la que eligió el usuario; 'recommended': automático, o la elegida no está conectada. */
  source: 'saved' | 'recommended';
}

/** La red que toca usar entre las conectadas ahora. */
export function resolveInterface(list: InterfaceInfo[], savedId: string | null): Resolved | null {
  const saved = savedId ? list.find((i) => i.id === savedId && i.ipv4) : undefined;
  if (saved) return { iface: saved, source: 'saved' };
  const rec = recommendedInterface(list);
  return rec ? { iface: rec, source: 'recommended' } : null;
}

/** Lo que ve la ventana del PC. */
export interface NetworkView {
  supported: boolean;
  /** Aún no se ha preguntado a Windows (acaba de arrancar). */
  scanning: boolean;
  currentIp: string;
  /** La red que lleva el QR ahora (null si la IP del QR no es de ninguna red conectada). */
  activeId: string | null;
  /** La red elegida a mano si no está conectada ahora (se está usando la recomendada). */
  missing: { kind: AdapterKind; name: string } | null;
  /** `blocked`: el cortafuegos no deja entrar al tablet por esa red (`public`: Windows la tiene como pública). */
  adapters: { id: string; kind: AdapterKind; alias: string; name: string; ipv4: string; vpn: boolean; public: boolean; blocked: boolean }[];
}

/** Las IPv4 de este PC según Node: si cambian, hay que volver a preguntar a Windows. */
function ipSignature(): string {
  const out: string[] = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) out.push(`${name}=${a.address}`);
  }
  return out.sort().join('|');
}

export interface NetworkContext {
  /** Puerto del servidor (para las reglas del cortafuegos). */
  port: number;
  /** La IP que lleva el QR ahora. */
  currentIp(): string;
  /** Cambia la IP del QR sin reiniciar el servidor. */
  setLanIp(ip: string): void;
}

export class NetworkChoice {
  private list: InterfaceInfo[] | null = null;
  private pending: Promise<InterfaceInfo[] | null> | null = null;
  private signature = '';
  private readonly enabled = process.platform === 'win32' && !process.env.SC_LAN_IP;
  private readonly ctx: NetworkContext;

  constructor(ctx: NetworkContext) {
    this.ctx = ctx;
  }

  /** Primera lectura en segundo plano y vigilancia de las IPs (cada 10 s, solo Node: no lanza PowerShell). */
  start(): void {
    if (!this.enabled) return;
    this.signature = ipSignature();
    void this.refresh();
    setInterval(() => {
      const sig = ipSignature();
      if (sig === this.signature) return;
      this.signature = sig;
      void this.refresh();
    }, 10_000).unref();
  }

  /** Pregunta a Windows (1–3 s) y pone en el QR la red que toca. Dos llamadas a la vez comparten la lectura. */
  refresh(): Promise<InterfaceInfo[] | null> {
    if (!this.enabled) return Promise.resolve(null);
    this.pending ??= scanNetwork(this.ctx.port)
      .then((list) => {
        this.list = list;
        this.apply();
        return list;
      })
      .catch((err: unknown) => {
        console.error('[red] No se han podido leer las redes de Windows:', err instanceof Error ? err.message : err);
        return null;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  }

  private apply(): void {
    if (!this.list) return;
    const r = resolveInterface(this.list, readSaved()?.adapterId ?? null);
    if (r?.iface.ipv4 && r.iface.ipv4 !== this.ctx.currentIp()) {
      this.ctx.setLanIp(r.iface.ipv4);
      console.log(`[red] El QR usa ahora ${r.iface.ipv4} (${networkName(r.iface)}).`);
    }
  }

  /** Elige una red conectada. La recomendada se guarda como «automático»: así sigue a la red buena si cambia. */
  async choose(adapterId: string): Promise<NetworkView | null> {
    const list = (await this.refresh()) ?? this.list;
    const iface = list?.find((i) => i.id === adapterId && i.ipv4);
    if (!list || !iface) return null;
    writeSaved(recommendedInterface(list)?.id === iface.id ? null : { adapterId: iface.id, kind: iface.kind, name: networkName(iface) });
    this.apply();
    return this.view();
  }

  view(): NetworkView {
    const currentIp = this.ctx.currentIp();
    if (!this.enabled || !this.list) {
      return { supported: this.enabled, scanning: this.enabled, currentIp, activeId: null, missing: null, adapters: [] };
    }
    const saved = readSaved();
    const connected = this.list.filter((i) => i.ipv4);
    const missing = saved && !connected.some((i) => i.id === saved.adapterId) ? { kind: saved.kind, name: saved.name } : null;
    // Primero las tarjetas del PC, luego las VPN; dentro, la que Windows prefiere.
    const sorted = [...connected].sort((a, b) => Number(b.hardware) - Number(a.hardware) || (a.metric ?? Infinity) - (b.metric ?? Infinity));
    return {
      supported: true,
      scanning: false,
      currentIp,
      activeId: connected.find((i) => i.ipv4 === currentIp)?.id ?? null,
      missing,
      adapters: sorted.map((i) => ({
        id: i.id,
        kind: i.kind,
        alias: i.alias,
        name: networkName(i),
        ipv4: i.ipv4!,
        vpn: !i.hardware,
        public: i.category === 'Public',
        blocked: i.firewall === 'blocked',
      })),
    };
  }
}

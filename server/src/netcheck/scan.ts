/**
 * Redes de este PC para el QR del tablet: qué IP tiene cada una, si es una tarjeta física o una VPN / red
 * virtual, por cuál sale internet y si el cortafuegos deja entrar al tablet. La regla del instalador es solo para
 * redes privadas, pero si Windows preguntó al abrir la app y se aceptó, también hay una para las públicas.
 *
 * Solo lee: pregunta a Windows con PowerShell (NetTCPIP, NetConnection y el COM del cortafuegos, que no necesita
 * administrador) y no cambia nada.
 * Idea y primera versión: kp1304 (https://github.com/robertogeek/CommandGlass/pull/1).
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';

export type AdapterKind = 'wifi' | 'ethernet' | 'other';

export interface InterfaceInfo {
  /** InterfaceGuid del adaptador: no cambia aunque cambie la IP o se renombre. */
  id: string;
  alias: string;
  /** Nombre del dispositivo, p. ej. «Intel(R) Wi-Fi 6E AX210» o «ZeroTier Virtual Port». */
  description: string;
  kind: AdapterKind;
  /** Tarjeta física del PC (no VPN, red virtual ni máquina virtual). */
  hardware: boolean;
  /** Nombre de la red en Windows: el de la wifi, o «Red 2» / «Network 2» en Ethernet. */
  network: string;
  /** Public, Private o DomainAuthenticated. */
  category: string;
  /** Puerta de enlace de la ruta por defecto IPv4 (la red por la que sale internet). */
  gateway: string | null;
  /** Métrica de esa ruta más la de la interfaz, como la cuenta Windows (menos = preferida). */
  metric: number | null;
  /** La IPv4 que iría en el QR (el tablet entra por IPv4). */
  ipv4: string | null;
  /** Si el cortafuegos deja entrar al tablet por esta red, según las reglas de CommandGlass. */
  firewall: FirewallVerdict;
}

/** Lo recoge todo de una vez en JSON. Nada se interpola: el script es fijo. */
const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$profiles = @(Get-NetConnectionProfile | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.InterfaceIndex; alias = [string]$_.InterfaceAlias; network = [string]$_.Name; category = [string]$_.NetworkCategory }
})
$addresses = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.AddressState -eq 'Preferred' } | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.InterfaceIndex; address = [string]$_.IPAddress }
})
$adapters = @(Get-NetAdapter | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.ifIndex; guid = [string]$_.InterfaceGuid; description = [string]$_.InterfaceDescription;
    hardware = [bool]$_.HardwareInterface; virtual = [bool]$_.Virtual; media = [string]$_.MediaType; physicalMedia = [string]$_.PhysicalMediaType }
})
$routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.ifIndex; gateway = [string]$_.NextHop; metric = [int]$_.RouteMetric }
})
$ifMetrics = @(Get-NetIPInterface -AddressFamily IPv4 | ForEach-Object { [pscustomobject]@{ index = [int]$_.ifIndex; metric = [int]$_.InterfaceMetric } })

# Cortafuegos, por COM (HNetCfg.FwPolicy2): Get-NetFirewallRule necesita administrador, esto no.
# Solo las reglas de entrada de los programas de CommandGlass, o de cualquier programa con el puerto del servidor.
$programs = @([string]$env:CG_NET_PROGRAMS -split '\|' | Where-Object { $_ })
$port = [int]$env:CG_NET_PORT
$firewall = @()
$rules = @()
try {
  $fw = New-Object -ComObject HNetCfg.FwPolicy2
  foreach ($bit in 1, 2, 4) { $firewall += [pscustomobject]@{ profile = $bit; enabled = [bool]$fw.FirewallEnabled($bit); allowByDefault = ($fw.DefaultInboundAction($bit) -eq 1) } }
  foreach ($r in $fw.Rules) {
    if ($r.Direction -ne 1 -or -not $r.Enabled) { continue }
    if ($r.Protocol -ne 6 -and $r.Protocol -ne 256) { continue }
    $app = if ($r.ApplicationName) { [Environment]::ExpandEnvironmentVariables([string]$r.ApplicationName) } else { '' }
    $mine = $app -and @($programs | Where-Object { $_ -ieq $app }).Count -gt 0
    $ports = [string]$r.LocalPorts
    $byPort = -not $app -and $ports -and $ports -ne '*' -and @($ports -split ',' | Where-Object {
      $s = $_.Trim(); $s -eq [string]$port -or ($s -match '^(\d+)-(\d+)$' -and $port -ge [int]$matches[1] -and $port -le [int]$matches[2]) }).Count -gt 0
    if (-not $mine -and -not $byPort) { continue }
    if ($mine -and $ports -and $ports -ne '*' -and -not ($ports -split ',' | Where-Object { $_.Trim() -eq [string]$port })) { continue }
    $rules += [pscustomobject]@{ allow = ($r.Action -eq 1); profiles = [int]$r.Profiles }
  }
} catch { $firewall = @() }

[pscustomobject]@{ profiles = $profiles; addresses = $addresses; adapters = $adapters; routes = $routes; ifMetrics = $ifMetrics; firewall = $firewall; rules = $rules } |
  ConvertTo-Json -Depth 4 -Compress
`;

interface RawReport {
  profiles?: unknown;
  addresses?: unknown;
  adapters?: unknown;
  routes?: unknown;
  ifMetrics?: unknown;
  firewall?: unknown;
  rules?: unknown;
}

/** Si el cortafuegos deja entrar al tablet en esa red. 'unknown' si no se ha podido leer. */
export type FirewallVerdict = 'allowed' | 'blocked' | 'unknown';

const PROFILE_BIT: Record<string, number> = { DomainAuthenticated: 1, Private: 2, Public: 4 };

/**
 * Como decide Windows Defender Firewall: apagado → pasa; una regla de bloqueo gana a cualquier permiso; si no,
 * una regla de permiso deja pasar; si no hay ninguna, manda la acción por defecto de ese perfil.
 */
export function firewallVerdict(
  category: string,
  firewall: { profile: number; enabled: boolean; allowByDefault: boolean }[],
  rules: { allow: boolean; profiles: number }[],
): FirewallVerdict {
  const bit = PROFILE_BIT[category] ?? 4;
  const p = firewall.find((f) => f.profile === bit);
  if (!p) return 'unknown';
  if (!p.enabled) return 'allowed';
  const applying = rules.filter((r) => (r.profiles & bit) !== 0);
  if (applying.some((r) => !r.allow)) return 'blocked';
  if (applying.some((r) => r.allow)) return 'allowed';
  return p.allowByDefault ? 'allowed' : 'blocked';
}

/** ConvertTo-Json de PowerShell 5.1 convierte a veces un array de un elemento en el elemento, o uno vacío en null. */
function arr<T>(v: unknown): T[] {
  if (v == null) return [];
  return (Array.isArray(v) ? v : [v]) as T[];
}

function runPowerShell(port: number, programs: string[], timeoutMs: number): Promise<RawReport> {
  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        // Puerto y programas van por variables de entorno: el script no interpola nada.
        env: { ...process.env, CG_NET_PORT: String(port), CG_NET_PROGRAMS: programs.join('|') },
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`PowerShell: ${err.message}${stderr ? `\n${stderr}` : ''}`));
        const text = stdout.replace(/^﻿/, '').trim();
        try {
          resolve(JSON.parse(text) as RawReport);
        } catch {
          reject(new Error(`PowerShell no devolvió JSON válido: ${text.slice(0, 300)}`));
        }
      },
    );
  });
}

/**
 * Adaptadores que dicen ser hardware pero son de una VPN o red virtual (y algunos que no lo dicen):
 * respaldo por si HardwareInterface miente, que pasa con algunos drivers.
 */
export const VIRTUAL_NAME =
  /ZeroTier|Tailscale|Wintun|WireGuard|TAP-|OpenVPN|Hyper-V|vEthernet|VirtualBox|VMware|Hamachi|Radmin|NordLynx|ProtonVPN|Mullvad|AnyConnect|Fortinet|GlobalProtect|Bluetooth|Loopback|WAN Miniport|Npcap|Docker|WSL/i;

function adapterKind(media: string, physicalMedia: string): AdapterKind {
  if (/802\.11|Wireless/i.test(`${media} ${physicalMedia}`)) return 'wifi';
  if (/802\.3/.test(media)) return 'ethernet';
  return 'other';
}

/** La IPv4 útil: ni de enlace local (169.254) ni de bucle local. */
export const usableIpv4 = (address: string): boolean => !address.startsWith('169.254.') && !address.startsWith('127.');

/**
 * La red que se recomienda para el tablet: una tarjeta física con IPv4, mejor la que tiene la ruta por defecto
 * (por donde sale internet), y entre varias, la de menor métrica (la que Windows prefiere).
 * Si solo hay redes virtuales, la mejor de ellas. null si no hay ninguna con IPv4.
 */
export function recommendedInterface(list: InterfaceInfo[]): InterfaceInfo | null {
  const rank = (i: InterfaceInfo): number[] => [i.hardware ? 0 : 1, i.gateway ? 0 : 1, i.metric ?? Number.MAX_SAFE_INTEGER];
  const sorted = list
    .filter((i) => i.ipv4)
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      for (let k = 0; k < ra.length; k++) if (ra[k] !== rb[k]) return ra[k]! - rb[k]!;
      return 0;
    });
  return sorted[0] ?? null;
}

/** Une lo que devuelve PowerShell en una lista de redes conectadas. Aparte para poder probarlo. */
export function buildInterfaces(raw: RawReport): InterfaceInfo[] {
  const addresses = arr<{ index: number; address: string }>(raw.addresses);
  const adapters = arr<{ index: number; guid: string; description: string; hardware: boolean; virtual: boolean; media: string; physicalMedia: string }>(raw.adapters);
  const routes = arr<{ index: number; gateway: string; metric: number }>(raw.routes);
  const ifMetrics = arr<{ index: number; metric: number }>(raw.ifMetrics);
  const firewall = arr<{ profile: number; enabled: boolean; allowByDefault: boolean }>(raw.firewall);
  const rules = arr<{ allow: boolean; profiles: number }>(raw.rules);
  return arr<{ index: number; alias: string; network: string; category: string }>(raw.profiles).map((p) => {
    const ad = adapters.find((a) => a.index === p.index);
    const description = ad?.description || p.alias;
    const route = routes
      .filter((r) => r.index === p.index)
      .map((r) => ({ ...r, total: r.metric + (ifMetrics.find((m) => m.index === p.index)?.metric ?? 0) }))
      .sort((a, b) => a.total - b.total)[0];
    return {
      id: ad?.guid || `if${p.index}`,
      alias: p.alias,
      description,
      kind: adapterKind(ad?.media ?? '', ad?.physicalMedia ?? ''),
      hardware: !!ad && ad.hardware && !ad.virtual && !VIRTUAL_NAME.test(`${description} ${p.alias}`),
      network: p.network,
      category: p.category,
      gateway: route?.gateway ?? null,
      metric: route?.total ?? null,
      ipv4: addresses.find((a) => a.index === p.index && usableIpv4(a.address))?.address ?? null,
      firewall: firewallVerdict(p.category, firewall, rules),
    };
  });
}

/** Los programas que pueden ser el servidor: este (CommandGlass.exe, o node.exe en desarrollo) y el instalado. */
function serverPrograms(): string[] {
  const out = [process.execPath];
  for (const root of [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) {
    if (root) out.push(join(root, 'CommandGlass', 'CommandGlass.exe'));
  }
  return [...new Set(out)];
}

/** Las redes conectadas ahora. Solo en Windows. */
export async function scanNetwork(port: number, timeoutMs = 20_000): Promise<InterfaceInfo[]> {
  if (process.platform !== 'win32') throw new Error('Solo en Windows.');
  return buildInterfaces(await runPowerShell(port, serverPrograms(), timeoutMs));
}

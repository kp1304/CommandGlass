/**
 * Comprobación de red de Windows para CommandGlass: por qué el tablet puede (o no) llegar al servidor.
 *
 * Solo lee: pregunta a Windows (PowerShell: NetTCPIP, NetConnection, NetSecurity y el COM del
 * cortafuegos, que no necesita administrador) y no cambia nada.
 *  - Qué IP usa cada red conectada, si es IPv4 o IPv6 y de qué tipo (privada, enlace local, global…).
 *  - Si Windows considera esa red Pública, Privada o de Dominio (perfil de red).
 *  - Si el cortafuegos de ese perfil deja entrar conexiones TCP al puerto del servidor,
 *    según las reglas que afectan al programa (node.exe / CommandGlass.exe) o al puerto.
 *  - Quién escucha en el puerto, si el servidor está en marcha.
 *
 * La evaluación del cortafuegos sigue las reglas básicas de Windows Defender Firewall:
 * cortafuegos apagado → pasa; una regla de bloqueo que encaja gana a cualquier permiso;
 * si no, una regla de permiso deja pasar; si no hay ninguna, manda la acción por defecto del perfil.
 * No evalúa filtros de dirección remota ni de interfaz (los muestra), así que es una estimación muy fiable,
 * no una prueba de conexión real desde el tablet.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

export type FirewallProfileName = 'Domain' | 'Private' | 'Public';
export type AddressScope = 'loopback' | 'link-local' | 'private' | 'shared' | 'unique-local' | 'public' | 'global';
export type Verdict = 'allowed' | 'blocked' | 'firewall-off' | 'unknown';

export interface Listener {
  address: string;
  pid: number;
  process: string;
  path: string | null;
}

export interface AddressInfo {
  address: string;
  family: 'IPv4' | 'IPv6';
  prefix: number;
  scope: AddressScope;
  /** La IP que el servidor pondría en el QR (misma lógica que pickLanIp en main.ts). */
  usedByQr: boolean;
  /** Si el servidor en marcha atiende en esta IP (null si no está en marcha). */
  servedByListener: boolean | null;
}

export interface FirewallProfile {
  name: FirewallProfileName;
  enabled: boolean;
  defaultInbound: 'Allow' | 'Block';
  /** false si una directiva de grupo hace que Windows ignore las reglas locales. */
  localRulesApply: boolean;
}

export interface FirewallRule {
  name: string;
  displayName: string;
  enabled: boolean;
  direction: string;
  action: string;
  profiles: string[];
  source: string;
  protocol: string;
  localPorts: string[];
  program: string;
  remoteAddresses: string[];
}

export interface FirewallVerdict {
  verdict: Verdict;
  /** Reglas que deciden el resultado (las de bloqueo si las hay, si no las de permiso). */
  decidingRules: FirewallRule[];
  /** Si la decisión sale de la acción por defecto del perfil (no hay ninguna regla que encaje). */
  byDefault: boolean;
}

export type AdapterKind = 'wifi' | 'ethernet' | 'other';

export interface InterfaceInfo {
  /** InterfaceGuid del adaptador: no cambia aunque cambie la IP o se renombre. */
  id: string;
  alias: string;
  index: number;
  /** Nombre del dispositivo, p. ej. «Intel(R) Wi-Fi 6E AX210» o «ZeroTier Virtual Port». */
  description: string;
  kind: AdapterKind;
  /** Tarjeta física del PC (no VPN, red virtual ni máquina virtual). */
  hardware: boolean;
  /** Nombre legible de la red: el de la wifi o, si no hay, el del dispositivo. */
  displayName: string;
  /** Puerta de enlace y métrica de la ruta por defecto IPv4 (la red por la que sale internet). */
  gateway: string | null;
  metric: number | null;
  /** La IPv4 que iría en el QR (el servidor solo atiende IPv4). */
  ipv4: string | null;
  /** Nombre del perfil de red en Windows: el de la wifi, o «Red 2» / «Network 2» en Ethernet. */
  network: string;
  /** Lo que dice Windows: Public, Private o DomainAuthenticated. */
  category: string;
  firewallProfile: FirewallProfileName;
  connectivity: { ipv4: string; ipv6: string };
  addresses: AddressInfo[];
  firewall: FirewallVerdict;
}

export interface NetworkReport {
  port: number;
  listening: Listener[];
  /** Programas para los que se han buscado reglas del cortafuegos. */
  programs: string[];
  qrAddress: string | null;
  interfaces: InterfaceInfo[];
  firewallProfiles: FirewallProfile[];
  rules: FirewallRule[];
  /** Si no se pudieron leer las reglas del cortafuegos (entonces el veredicto es 'unknown'). */
  rulesError: string | null;
  /** false en el modo rápido (sin reglas del cortafuegos): los veredictos son 'unknown'. */
  rulesChecked: boolean;
}

export interface ScanOptions {
  /** Leer las reglas del cortafuegos (lo más lento). Por defecto, sí. */
  firewall?: boolean;
  /** La IP que lleva el QR ahora; por defecto, la que elegiría pickLanIp. */
  qrIp?: string | null;
  timeoutMs?: number;
}

// ---------------------------------------------------------------- PowerShell

/** Lo recoge todo de una vez en JSON. Puerto y programas llegan por variables de entorno: nada se interpola. */
const PS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$port = [int]$env:CG_NETCHECK_PORT
$extra = @($env:CG_NETCHECK_PROGRAMS | ConvertFrom-Json)

$listening = @(Get-NetTCPConnection -State Listen -LocalPort $port | ForEach-Object {
  $p = Get-Process -Id $_.OwningProcess
  [pscustomobject]@{ address = [string]$_.LocalAddress; pid = [int]$_.OwningProcess; process = [string]$p.ProcessName; path = $p.Path }
})
$programs = @(@($extra) + @($listening | ForEach-Object { $_.path }) | Where-Object { $_ } | Sort-Object -Unique)

$profiles = @(Get-NetConnectionProfile | ForEach-Object {
  [pscustomobject]@{ alias = [string]$_.InterfaceAlias; index = [int]$_.InterfaceIndex; network = [string]$_.Name;
    category = [string]$_.NetworkCategory; ipv4 = [string]$_.IPv4Connectivity; ipv6 = [string]$_.IPv6Connectivity }
})
$addresses = @(Get-NetIPAddress | Where-Object { $_.AddressState -eq 'Preferred' } | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.InterfaceIndex; address = [string]$_.IPAddress; family = [string]$_.AddressFamily; prefix = [int]$_.PrefixLength }
})
$adapters = @(Get-NetAdapter | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.ifIndex; guid = [string]$_.InterfaceGuid; description = [string]$_.InterfaceDescription;
    hardware = [bool]$_.HardwareInterface; virtual = [bool]$_.Virtual; media = [string]$_.MediaType; physicalMedia = [string]$_.PhysicalMediaType }
})
$routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | ForEach-Object {
  [pscustomobject]@{ index = [int]$_.ifIndex; gateway = [string]$_.NextHop; metric = [int]$_.RouteMetric }
})
$ifMetrics = @(Get-NetIPInterface -AddressFamily IPv4 | ForEach-Object { [pscustomobject]@{ index = [int]$_.ifIndex; metric = [int]$_.InterfaceMetric } })
$firewall = @(Get-NetFirewallProfile -PolicyStore ActiveStore | ForEach-Object {
  [pscustomobject]@{ name = [string]$_.Name; enabled = [string]$_.Enabled; inbound = [string]$_.DefaultInboundAction; localRules = [string]$_.AllowLocalFirewallRules }
})

function Test-Port([string]$list) {
  foreach ($s in ($list -split ',')) {
    $s = $s.Trim()
    if ($s -eq '*' -or $s -eq [string]$port) { return $true }
    if ($s -match '^(\d+)-(\d+)$' -and $port -ge [int]$matches[1] -and $port -le [int]$matches[2]) { return $true }
  }
  return $false
}

# Las reglas se leen por COM (HNetCfg.FwPolicy2): Get-NetFirewallRule necesita administrador, esto no.
# Solo las de entrada TCP al puerto que sean de uno de los programas o de cualquier programa.
$rulesError = $null
$rules = @()
if ($env:CG_NETCHECK_RULES -ne '0') { try {
  $policy = New-Object -ComObject HNetCfg.FwPolicy2
  $rules = @(foreach ($r in $policy.Rules) {
    if ($r.Direction -ne 1) { continue }
    if ($r.Protocol -ne 6 -and $r.Protocol -ne 256) { continue }
    $prog = if ($r.ApplicationName) { [Environment]::ExpandEnvironmentVariables([string]$r.ApplicationName) } else { 'Any' }
    $forProgram = $prog -ne 'Any' -and @($programs | Where-Object { $_ -ieq $prog }).Count -gt 0
    $forPort = $r.LocalPorts -and $r.LocalPorts -ne '*' -and (Test-Port $r.LocalPorts)
    if (-not $forProgram -and -not ($prog -eq 'Any' -and $forPort)) { continue }
    $prof = @()
    if ($r.Profiles -band 1) { $prof += 'Domain' }
    if ($r.Profiles -band 2) { $prof += 'Private' }
    if ($r.Profiles -band 4) { $prof += 'Public' }
    [pscustomobject]@{
      name = [string]$r.Name; displayName = [string]$r.Name; enabled = [string][bool]$r.Enabled
      direction = 'Inbound'; action = $(if ($r.Action -eq 1) { 'Allow' } else { 'Block' }); profile = ($prof -join ', ')
      source = ''; protocol = $(if ($r.Protocol -eq 6) { 'TCP' } else { 'Any' })
      localPort = @($(if ($r.LocalPorts) { ([string]$r.LocalPorts -split ',') -replace '^\*$', 'Any' } else { 'Any' }))
      program = $prog
      remoteAddress = @($(if ($r.RemoteAddresses) { ([string]$r.RemoteAddresses -split ',') -replace '^\*$', 'Any' } else { 'Any' }))
    }
  })
} catch { $rulesError = [string]$_ } }

[pscustomobject]@{ listening = $listening; programs = $programs; profiles = $profiles; addresses = $addresses; firewall = $firewall; rules = $rules; rulesError = $rulesError
  adapters = $adapters; routes = $routes; ifMetrics = $ifMetrics } |
  ConvertTo-Json -Depth 5 -Compress
`;

interface RawReport {
  listening?: unknown;
  programs?: unknown;
  profiles?: unknown;
  addresses?: unknown;
  firewall?: unknown;
  rules?: unknown;
  rulesError?: string | null;
  adapters?: unknown;
  routes?: unknown;
  ifMetrics?: unknown;
}

/** ConvertTo-Json de PowerShell 5.1 a veces convierte un array de un elemento en el elemento, o en null si está vacío. */
function arr<T>(v: unknown): T[] {
  if (v == null) return [];
  return (Array.isArray(v) ? v : [v]) as T[];
}

function runPowerShell(port: number, programs: string[], firewall: boolean, timeoutMs: number): Promise<RawReport> {
  const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        env: {
          ...process.env,
          CG_NETCHECK_PORT: String(port),
          CG_NETCHECK_PROGRAMS: JSON.stringify(programs),
          CG_NETCHECK_RULES: firewall ? '1' : '0',
        },
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(`PowerShell: ${err.message}${stderr ? `\n${stderr}` : ''}`));
        const text = stdout.replace(/^﻿/, '').trim();
        try {
          resolve(JSON.parse(text) as RawReport);
        } catch {
          reject(new Error(`PowerShell no devolvió JSON válido:\n${text.slice(0, 500)}${stderr ? `\n${stderr}` : ''}`));
        }
      },
    );
  });
}

// ---------------------------------------------------------------- clasificación

export function addressScope(address: string, family: 'IPv4' | 'IPv6'): AddressScope {
  if (family === 'IPv4') {
    const [a = 0, b = 0] = address.split('.').map(Number);
    if (a === 127) return 'loopback';
    if (a === 169 && b === 254) return 'link-local';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
    if (a === 100 && b >= 64 && b <= 127) return 'shared';
    return 'public';
  }
  const a = address.toLowerCase();
  if (a === '::1') return 'loopback';
  if (/^fe[89ab]/.test(a)) return 'link-local';
  if (/^f[cd]/.test(a)) return 'unique-local';
  return 'global';
}

/** Copia de pickLanIp (server/src/main.ts): la IP que acaba en el QR. Si cambia allí, cámbiala aquí. */
export function qrAddress(): string | null {
  const candidates: { name: string; address: string }[] = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) {
        candidates.push({ name, address: a.address });
      }
    }
  }
  const virtual = /vEthernet|WSL|VirtualBox|VMware|Hyper-V|Loopback|Tailscale/i;
  const best =
    candidates.find((c) => !virtual.test(c.name) && c.address.startsWith('192.168.')) ??
    candidates.find((c) => !virtual.test(c.name)) ??
    candidates[0];
  return process.env.SC_LAN_IP ?? best?.address ?? null;
}

function profileFor(category: string): FirewallProfileName {
  if (category === 'DomainAuthenticated') return 'Domain';
  if (category === 'Private') return 'Private';
  return 'Public';
}

function served(listening: Listener[], address: string, family: 'IPv4' | 'IPv6'): boolean | null {
  if (listening.length === 0) return null;
  const bare = address.split('%')[0] ?? address;
  return listening.some(
    (l) =>
      l.address === bare ||
      (family === 'IPv4' && l.address === '0.0.0.0') ||
      // Node escucha en '::' en modo doble pila: atiende IPv6 e IPv4.
      l.address === '::',
  );
}

// ---------------------------------------------------------------- cortafuegos

const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function portMatches(ports: string[], port: number): boolean {
  return ports.some((p) => {
    if (p === 'Any' || p === String(port)) return true;
    const m = /^(\d+)-(\d+)$/.exec(p);
    return !!m && port >= Number(m[1]) && port <= Number(m[2]);
  });
}

/** Reglas de entrada activas que se aplican a una conexión TCP al puerto, en ese perfil, hacia uno de los programas. */
export function applicableRules(
  rules: FirewallRule[],
  profile: FirewallProfile,
  programs: string[],
  port: number,
): FirewallRule[] {
  return rules.filter(
    (r) =>
      r.enabled &&
      r.direction === 'Inbound' &&
      (r.profiles.includes('Any') || r.profiles.includes(profile.name)) &&
      ['TCP', 'Any', '6'].includes(r.protocol) &&
      portMatches(r.localPorts, port) &&
      (r.program === '' || r.program === 'Any' || programs.some((p) => samePath(p, r.program))) &&
      (profile.localRulesApply || r.source !== 'Local'),
  );
}

export function evaluateFirewall(
  profile: FirewallProfile | undefined,
  rules: FirewallRule[],
  programs: string[],
  port: number,
): FirewallVerdict {
  if (!profile) return { verdict: 'unknown', decidingRules: [], byDefault: false };
  if (!profile.enabled) return { verdict: 'firewall-off', decidingRules: [], byDefault: false };
  const rs = applicableRules(rules, profile, programs, port);
  const blocks = rs.filter((r) => r.action === 'Block');
  if (blocks.length) return { verdict: 'blocked', decidingRules: blocks, byDefault: false };
  const allows = rs.filter((r) => r.action === 'Allow');
  if (allows.length) return { verdict: 'allowed', decidingRules: allows, byDefault: false };
  return { verdict: profile.defaultInbound === 'Allow' ? 'allowed' : 'blocked', decidingRules: [], byDefault: true };
}

// ---------------------------------------------------------------- informe

/** Programas que pueden ser el servidor aunque no esté en marcha: este node.exe y CommandGlass.exe si está instalado. */
function candidatePrograms(): string[] {
  const out = [process.execPath];
  const roots = [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')];
  for (const root of roots) {
    if (!root) continue;
    const exe = join(root, 'CommandGlass', 'CommandGlass.exe');
    if (existsSync(exe)) out.push(exe);
  }
  return out;
}

/**
 * Adaptadores que dicen ser hardware pero son de una VPN o red virtual (y algunos que no lo dicen):
 * respaldo por si HardwareInterface miente, que pasa con algunos drivers.
 */
const VIRTUAL_NAME =
  /ZeroTier|Tailscale|Wintun|WireGuard|TAP-|OpenVPN|Hyper-V|vEthernet|VirtualBox|VMware|Hamachi|Radmin|NordLynx|ProtonVPN|Mullvad|AnyConnect|Fortinet|GlobalProtect|Bluetooth|Loopback|WAN Miniport|Npcap|Docker|WSL/i;

function adapterKind(media: string, physicalMedia: string): AdapterKind {
  if (/802\.11|Wireless/i.test(`${media} ${physicalMedia}`)) return 'wifi';
  if (/802\.3/.test(media)) return 'ethernet';
  return 'other';
}

/** La IPv4 útil de una red: ni de enlace local (169.254) ni de bucle local. */
const usableIpv4 = (addrs: AddressInfo[]): string | null =>
  addrs.find((a) => a.family === 'IPv4' && a.scope !== 'link-local' && a.scope !== 'loopback')?.address ?? null;

/**
 * La red que se recomienda para el tablet: una tarjeta física del PC con IPv4, mejor si es la que tiene
 * la ruta por defecto (por donde sale internet), y entre varias, la de menor métrica (la que Windows prefiere).
 * Si solo hay redes virtuales, la mejor de ellas. null si no hay ninguna con IPv4.
 */
export function recommendedInterface(list: InterfaceInfo[]): InterfaceInfo | null {
  const withIp = list.filter((i) => i.ipv4);
  const rank = (i: InterfaceInfo): number[] => [i.hardware ? 0 : 1, i.gateway ? 0 : 1, i.metric ?? Number.MAX_SAFE_INTEGER];
  return (
    [...withIp].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      for (let k = 0; k < ra.length; k++) if (ra[k] !== rb[k]) return ra[k]! - rb[k]!;
      return 0;
    })[0] ?? null
  );
}

export async function scanNetwork(port: number, opts: ScanOptions = {}): Promise<NetworkReport> {
  if (process.platform !== 'win32') throw new Error('La comprobación de red solo funciona en Windows.');
  const withRules = opts.firewall ?? true;
  const raw = await runPowerShell(port, candidatePrograms(), withRules, opts.timeoutMs ?? 120_000);

  const listening = arr<Listener>(raw.listening);
  const rulesError = raw.rulesError ? String(raw.rulesError) : null;
  const programs = arr<string>(raw.programs);
  const qr = opts.qrIp === undefined ? qrAddress() : opts.qrIp;

  const firewallProfiles: FirewallProfile[] = arr<{ name: string; enabled: string; inbound: string; localRules: string }>(
    raw.firewall,
  ).map((f) => ({
    name: f.name as FirewallProfileName,
    enabled: f.enabled !== 'False',
    // 'NotConfigured' equivale a Block, el valor por defecto de Windows.
    defaultInbound: f.inbound === 'Allow' ? 'Allow' : 'Block',
    localRulesApply: f.localRules !== 'False',
  }));

  const rules: FirewallRule[] = arr<Record<string, unknown>>(raw.rules).map((r) => ({
    name: String(r.name ?? ''),
    displayName: String(r.displayName ?? ''),
    enabled: r.enabled === 'True',
    direction: String(r.direction ?? ''),
    action: String(r.action ?? ''),
    profiles: String(r.profile ?? 'Any')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    source: String(r.source ?? ''),
    protocol: String(r.protocol ?? 'Any'),
    localPorts: arr<string>(r.localPort).map(String),
    program: String(r.program ?? 'Any'),
    remoteAddresses: arr<string>(r.remoteAddress).map(String),
  }));

  const addresses = arr<{ index: number; address: string; family: string; prefix: number }>(raw.addresses);
  const adapters = arr<{ index: number; guid: string; description: string; hardware: boolean; virtual: boolean; media: string; physicalMedia: string }>(
    raw.adapters,
  );
  const routes = arr<{ index: number; gateway: string; metric: number }>(raw.routes);
  const ifMetrics = arr<{ index: number; metric: number }>(raw.ifMetrics);

  const interfaces: InterfaceInfo[] = arr<{
    alias: string;
    index: number;
    network: string;
    category: string;
    ipv4: string;
    ipv6: string;
  }>(raw.profiles).map((p) => {
    const fwName = profileFor(p.category);
    const ad = adapters.find((a) => a.index === p.index);
    const description = ad?.description ?? p.alias;
    const kind = adapterKind(ad?.media ?? '', ad?.physicalMedia ?? '');
    const hardware = !!ad && ad.hardware && !ad.virtual && !VIRTUAL_NAME.test(`${description} ${p.alias}`);
    // La ruta por defecto preferida de esa interfaz: métrica total = la de la ruta + la de la interfaz (como Windows).
    const route = routes
      .filter((r) => r.index === p.index)
      .map((r) => ({ ...r, total: r.metric + (ifMetrics.find((m) => m.index === p.index)?.metric ?? 0) }))
      .sort((a, b) => a.total - b.total)[0];
    const addrs: AddressInfo[] = addresses
      .filter((a) => a.index === p.index)
      .map((a) => {
        const family = a.family === 'IPv6' ? 'IPv6' : 'IPv4';
        return {
          address: a.address,
          family,
          prefix: a.prefix,
          scope: addressScope(a.address, family),
          usedByQr: a.address === qr,
          servedByListener: served(listening, a.address, family),
        };
      });
    return {
      id: ad?.guid ?? `if${p.index}`,
      alias: p.alias,
      index: p.index,
      description,
      kind,
      hardware,
      // En wifi, el perfil de Windows lleva el nombre de la red; en Ethernet es genérico («Red 2»): mejor el dispositivo.
      displayName: kind === 'wifi' && p.network ? p.network : description,
      gateway: route?.gateway ?? null,
      metric: route?.total ?? null,
      ipv4: usableIpv4(addrs),
      network: p.network,
      category: p.category,
      firewallProfile: fwName,
      connectivity: { ipv4: p.ipv4, ipv6: p.ipv6 },
      addresses: addrs,
      firewall:
        rulesError || !withRules
          ? { verdict: 'unknown', decidingRules: [], byDefault: false }
          : evaluateFirewall(firewallProfiles.find((f) => f.name === fwName), rules, programs, port),
    };
  });

  return { port, listening, programs, qrAddress: qr, interfaces, firewallProfiles, rules, rulesError, rulesChecked: withRules && !rulesError };
}

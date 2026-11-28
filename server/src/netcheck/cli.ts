/**
 * Comprobación de red de Windows: node server/src/netcheck/cli.ts [--port 8777] [--json]
 * Solo lee la configuración de Windows; no cambia nada. Ver scan.ts.
 */
import { tx } from '../i18n.ts';
import { resolveInterface, savedAdapterId } from './choice.ts';
import { scanNetwork, type AddressScope, type FirewallRule, type InterfaceInfo, type NetworkReport } from './scan.ts';

const args = process.argv.slice(2);
const portArg = args.indexOf('--port');
const port = Number(portArg >= 0 ? args[portArg + 1] : (process.env.PORT ?? 8777));
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(tx('Puerto no válido.', 'Invalid port.'));
  process.exit(2);
}

const SCOPE: Record<AddressScope, () => string> = {
  loopback: () => tx('bucle local', 'loopback'),
  'link-local': () => tx('enlace local, no sirve para el tablet', 'link-local, not usable by the tablet'),
  private: () => tx('privada de red local', 'private LAN'),
  shared: () => tx('compartida (CGNAT / VPN)', 'shared (CGNAT / VPN)'),
  'unique-local': () => tx('IPv6 local única', 'IPv6 unique-local'),
  public: () => tx('pública', 'public'),
  global: () => tx('IPv6 global', 'IPv6 global'),
};

const CATEGORY: Record<string, () => string> = {
  Public: () => tx('Pública', 'Public'),
  Private: () => tx('Privada', 'Private'),
  DomainAuthenticated: () => tx('Dominio', 'Domain'),
};

const ruleLabel = (r: FirewallRule): string => {
  const scope = r.remoteAddresses.length && !r.remoteAddresses.includes('Any') ? `, ${tx('desde', 'from')} ${r.remoteAddresses.join(' ')}` : '';
  return `«${r.displayName || r.name}» (${r.action}, ${r.profiles.join('/')}${scope})`;
};

function firewallLine(i: InterfaceInfo, report: NetworkReport): string {
  const f = i.firewall;
  const head = tx(`Cortafuegos (perfil ${CATEGORY[i.category]?.() ?? i.category})`, `Firewall (${i.firewallProfile} profile)`);
  switch (f.verdict) {
    case 'firewall-off':
      return `${head}: ${tx('APAGADO, deja pasar todo', 'OFF, everything passes')}`;
    case 'unknown':
      return `${head}: ${tx('no se pudo leer', 'could not be read')}${report.rulesError ? ` — ${report.rulesError}` : ''}`;
    case 'allowed':
      return f.byDefault
        ? `${head}: ${tx('PASA (el perfil permite entradas por defecto)', 'PASSES (profile allows inbound by default)')}`
        : `${head}: ${tx('PASA', 'PASSES')} — ${f.decidingRules.map(ruleLabel).join('; ')}`;
    case 'blocked':
      if (!f.byDefault) return `${head}: ${tx('BLOQUEADO', 'BLOCKED')} — ${f.decidingRules.map(ruleLabel).join('; ')}`;
      return `${head}: ${tx('BLOQUEADO', 'BLOCKED')} — ${
        report.programs.length
          ? tx('ninguna regla permite el puerto ni el programa', 'no rule allows the port or the program')
          : tx('no hay programa que comprobar', 'no program to check')
      }`;
  }
}

function print(report: NetworkReport): void {
  console.log(tx(`CommandGlass · comprobación de red (puerto TCP ${report.port})\n`, `CommandGlass · network check (TCP port ${report.port})\n`));

  if (report.listening.length) {
    for (const l of report.listening) {
      console.log(`${tx('Servidor', 'Server')}: ${tx('escuchando en', 'listening on')} ${l.address}:${report.port} — ${l.process} (PID ${l.pid})`);
    }
  } else {
    console.log(tx('Servidor: no está en marcha (se comprueban las reglas para estos programas):', 'Server: not running (checking rules for these programs):'));
    for (const p of report.programs) console.log(`  ${p}`);
  }
  console.log(`${tx('IP del QR', 'QR address')}: ${report.qrAddress ?? tx('ninguna', 'none')}\n`);

  if (!report.interfaces.length) console.log(tx('No hay ninguna red conectada.', 'No network is connected.'));

  for (const i of report.interfaces) {
    console.log(`${i.alias}  «${i.network}»  ${CATEGORY[i.category]?.() ?? i.category}`);
    console.log(`  ${tx('Conectividad', 'Connectivity')}: IPv4 ${i.connectivity.ipv4}, IPv6 ${i.connectivity.ipv6}`);
    for (const a of i.addresses) {
      const marks = [SCOPE[a.scope]()];
      if (a.usedByQr) marks.push(tx('← la del QR', '← used by the QR'));
      if (a.servedByListener === false) marks.push(tx('el servidor no atiende aquí', 'server does not answer here'));
      console.log(`  ${a.family.padEnd(4)} ${a.address}/${a.prefix}  (${marks.join(', ')})`);
    }
    console.log(`  ${firewallLine(i, report)}\n`);
  }

  // Lo que conviene arreglar, en palabras sencillas.
  const tips: string[] = [];
  const qrIf = report.interfaces.find((i) => i.addresses.some((a) => a.usedByQr));
  if (report.qrAddress && !qrIf) {
    tips.push(tx(`La IP del QR (${report.qrAddress}) no está en ninguna red conectada.`, `The QR address (${report.qrAddress}) is not on any connected network.`));
  }
  if (qrIf?.category === 'Public') {
    tips.push(
      tx(
        `La red «${qrIf.network}» está como Pública: cámbiala a Privada en Configuración → Red e Internet → ${qrIf.alias} → Propiedades.`,
        `Network "${qrIf.network}" is set to Public: change it to Private in Settings → Network & Internet → ${qrIf.alias} → Properties.`,
      ),
    );
  }
  if (qrIf?.firewall.verdict === 'blocked') {
    tips.push(
      tx(
        'El cortafuegos bloquea al tablet en la red del QR. El instalador añade una regla para redes privadas; con npm start, permite node.exe cuando Windows lo pregunte.',
        'The firewall blocks the tablet on the QR network. The installer adds a rule for private networks; with npm start, allow node.exe when Windows asks.',
      ),
    );
  }
  if (report.listening.length && report.listening.every((l) => l.address.includes('.')) && report.interfaces.some((i) => i.addresses.some((a) => a.family === 'IPv6' && a.scope !== 'link-local'))) {
    tips.push(tx('El servidor solo atiende IPv4: el tablet tiene que usar la dirección IPv4.', 'The server only answers on IPv4: the tablet must use the IPv4 address.'));
  }
  if (tips.length) {
    console.log(tx('Qué revisar:', 'What to check:'));
    for (const t of tips) console.log(`  • ${t}`);
  } else if (qrIf) {
    console.log(tx('Todo en orden: el tablet debería poder conectarse.', 'All good: the tablet should be able to connect.'));
  }
}

try {
  const scanned = await scanNetwork(port);
  // La IP del QR es la que usa el servidor: la red elegida en la ventana del PC o la recomendada (choice.ts).
  const qr = process.env.SC_LAN_IP ?? resolveInterface(scanned.interfaces, savedAdapterId())?.iface.ipv4 ?? null;
  const report: NetworkReport = {
    ...scanned,
    qrAddress: qr,
    interfaces: scanned.interfaces.map((i) => ({ ...i, addresses: i.addresses.map((a) => ({ ...a, usedByQr: a.address === qr })) })),
  };
  if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else print(report);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}

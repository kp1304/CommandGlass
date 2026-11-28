/**
 * /api/network: la ventana del PC lista las redes de este PC y elige cuál va en el QR del tablet.
 *   GET  → redes conectadas, la recomendada, la guardada, la que usa el QR ahora y el cortafuegos de cada una.
 *   POST { adapterId: string | null } → la guarda (null = automático) y cambia la IP del QR al momento.
 *
 * Solo desde este PC: lo comprueba server.ts antes de llamar aquí, igual que /api/desktop.
 * El servidor sigue escuchando en todas las redes (0.0.0.0): elegir una solo cambia la dirección del QR.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolveInterface, saveAdapterId, savedAdapterId } from './choice.ts';
import { scanNetwork, type InterfaceInfo, type NetworkReport } from './scan.ts';

export interface NetworkApiContext {
  port: number;
  /** La IP que lleva el QR ahora. */
  currentIp(): string;
  /** Cambia la IP del QR (y el enlace para copiar) sin reiniciar el servidor. */
  setLanIp(ip: string): void;
}

/** Lo que necesita la ventana de cada red (sin el detalle completo de las reglas). */
export interface AdapterView {
  id: string;
  alias: string;
  description: string;
  displayName: string;
  kind: InterfaceInfo['kind'];
  hardware: boolean;
  network: string;
  category: string;
  ipv4: string | null;
  ipv6: { address: string; scope: string }[];
  gateway: string | null;
  internet: boolean;
  firewall: { verdict: InterfaceInfo['firewall']['verdict']; byDefault: boolean; rules: { name: string; action: string }[] };
}

export interface NetworkView {
  supported: boolean;
  port: number;
  currentIp: string;
  /** La red que lleva el QR ahora (null si la IP del QR no es de ninguna red conectada). */
  activeId: string | null;
  /** null = automático. */
  savedId: string | null;
  recommendedId: string | null;
  /** Si la red guardada ya no está conectada y se está usando la recomendada. */
  savedMissing: boolean;
  /** Si el servidor está escuchando en el puerto (si no, el cortafuegos se calcula para node.exe / CommandGlass.exe). */
  listening: boolean;
  rulesError: string | null;
  adapters: AdapterView[];
}

const toView = (i: InterfaceInfo): AdapterView => ({
  id: i.id,
  alias: i.alias,
  description: i.description,
  displayName: i.displayName,
  kind: i.kind,
  hardware: i.hardware,
  network: i.network,
  category: i.category,
  ipv4: i.ipv4,
  ipv6: i.addresses.filter((a) => a.family === 'IPv6').map((a) => ({ address: a.address, scope: a.scope })),
  gateway: i.gateway,
  internet: i.connectivity.ipv4 === 'Internet',
  firewall: {
    verdict: i.firewall.verdict,
    byDefault: i.firewall.byDefault,
    rules: i.firewall.decidingRules.map((r) => ({ name: r.displayName || r.name, action: r.action })),
  },
});

function buildView(report: NetworkReport, ctx: NetworkApiContext): NetworkView {
  const savedId = savedAdapterId();
  const resolved = resolveInterface(report.interfaces, savedId);
  const current = ctx.currentIp();
  // Lista: primero las tarjetas físicas, luego las virtuales; dentro, la de internet antes.
  const adapters = [...report.interfaces].sort(
    (a, b) => Number(b.hardware) - Number(a.hardware) || (a.metric ?? Infinity) - (b.metric ?? Infinity),
  );
  return {
    supported: true,
    port: ctx.port,
    currentIp: current,
    activeId: report.interfaces.find((i) => i.ipv4 === current)?.id ?? null,
    savedId,
    recommendedId: resolveInterface(report.interfaces, null)?.iface.id ?? null,
    savedMissing: !!savedId && resolved?.source !== 'saved',
    listening: report.listening.length > 0,
    rulesError: report.rulesError,
    adapters: adapters.map(toView),
  };
}

// Dos peticiones a la vez (la ventana y un clic) comparten el mismo escaneo: PowerShell tarda 1–2 s.
let pending: Promise<NetworkReport> | null = null;
function scan(ctx: NetworkApiContext): Promise<NetworkReport> {
  pending ??= scanNetwork(ctx.port, { qrIp: ctx.currentIp() }).finally(() => {
    pending = null;
  });
  return pending;
}

function send(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readBody(req: IncomingMessage, limit = 4096): Promise<unknown> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        resolve(null);
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

export async function handleNetworkApi(req: IncomingMessage, res: ServerResponse, ctx: NetworkApiContext): Promise<void> {
  if (process.platform !== 'win32') {
    const view: NetworkView = {
      supported: false,
      port: ctx.port,
      currentIp: ctx.currentIp(),
      activeId: null,
      savedId: null,
      recommendedId: null,
      savedMissing: false,
      listening: true,
      rulesError: null,
      adapters: [],
    };
    return send(res, 200, view);
  }

  try {
    if (req.method === 'GET') return send(res, 200, buildView(await scan(ctx), ctx));

    if (req.method === 'POST') {
      const body = (await readBody(req)) as { adapterId?: unknown } | null;
      if (!body || (body.adapterId !== null && typeof body.adapterId !== 'string')) return send(res, 400, { error: 'adapterId' });
      const adapterId = body.adapterId as string | null;
      const report = await scan(ctx);
      const chosen = adapterId === null ? resolveInterface(report.interfaces, null)?.iface : report.interfaces.find((i) => i.id === adapterId);
      if (!chosen?.ipv4) return send(res, 409, { error: 'no-ipv4' });
      saveAdapterId(adapterId);
      if (chosen.ipv4 !== ctx.currentIp()) {
        ctx.setLanIp(chosen.ipv4);
        console.log(`[red] El QR usa ahora ${chosen.ipv4} (${chosen.alias} · ${chosen.displayName}).`);
      }
      // La vista se calcula con el escaneo de antes, pero con la IP nueva: no hace falta volver a preguntar a Windows.
      const view = buildView(
        { ...report, interfaces: report.interfaces.map((i) => ({ ...i, addresses: i.addresses.map((a) => ({ ...a, usedByQr: a.address === chosen.ipv4 })) })) },
        ctx,
      );
      return send(res, 200, view);
    }

    res.writeHead(405, { Allow: 'GET, POST' }).end();
  } catch (err) {
    console.error('[red]', err);
    send(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
}

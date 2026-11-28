/**
 * /api/network: la ventana del PC ve las redes de este PC y elige cuál va en el QR del tablet.
 *   GET              → la vista (la última lectura; `?refresh=1` vuelve a preguntar a Windows).
 *   POST {adapterId} → elige esa red y cambia el QR al momento.
 *
 * Solo desde este PC: lo comprueba server.ts antes de llamar aquí, igual que /api/desktop.
 * El servidor sigue escuchando en todas las redes: elegir una solo cambia la dirección del QR.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { NetworkChoice } from './choice.ts';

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

export async function handleNetworkApi(req: IncomingMessage, res: ServerResponse, url: URL, choice: NetworkChoice): Promise<void> {
  if (req.method === 'GET') {
    if (url.searchParams.get('refresh') === '1') await choice.refresh();
    return send(res, 200, choice.view());
  }
  if (req.method === 'POST') {
    const body = (await readBody(req)) as { adapterId?: unknown } | null;
    if (!body || typeof body.adapterId !== 'string') return send(res, 400, { error: 'adapterId' });
    const view = await choice.choose(body.adapterId);
    return view ? send(res, 200, view) : send(res, 409, { error: 'not-connected' });
  }
  res.writeHead(405, { Allow: 'GET, POST' }).end();
}

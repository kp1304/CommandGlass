import { Cable, Network, RefreshCw, Settings, TriangleAlert, Wifi } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useLang } from '../lang.tsx';
import './networkPicker.css';

/**
 * Red del tablet (ventana del PC, debajo del QR): en qué red de este PC está el QR y, si hay varias, cuál usar.
 * Con una sola red no hay nada que elegir: solo se dice cuál es. Avisa si el cortafuegos no deja entrar al tablet
 * (solo mientras no hay ningún tablet conectado). Servidor: server/src/netcheck.
 * Idea y primera versión: kp1304 (https://github.com/robertogeek/CommandGlass/pull/1).
 */

type Kind = 'wifi' | 'ethernet' | 'other';

interface Adapter {
  id: string;
  kind: Kind;
  alias: string;
  name: string;
  ipv4: string;
  vpn: boolean;
  public: boolean;
  blocked: boolean;
}

interface NetworkView {
  supported: boolean;
  scanning: boolean;
  currentIp: string;
  activeId: string | null;
  missing: { kind: Kind; name: string } | null;
  adapters: Adapter[];
}

interface Props {
  /** Tablets conectados ahora: si ya hay alguno, el cortafuegos no es problema. */
  devices: number;
  /** El botón «Copiar enlace». */
  copy: ReactNode;
  /** Abre los ajustes de red de Windows (solo en la app de escritorio). */
  openSettings?: (kind: Kind) => void;
  /** Cambia cuando cambia el QR: entonces se vuelve a leer la red. */
  pairUrl?: string;
}

export function NetworkPicker({ devices, copy, openSettings, pairUrl }: Props) {
  const { t } = useLang();
  const [view, setView] = useState<NetworkView | null>(null);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);

  const load = async (refresh = false) => {
    try {
      const r = await fetch(`/api/network${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
      if (r.ok) setView((await r.json()) as NetworkView);
    } catch {
      /* sin servidor: la ventana ya lo avisa arriba */
    }
  };

  useEffect(() => {
    void load();
    // La lectura de Windows la hace el servidor (al arrancar y cuando cambian las IPs): esto solo pregunta el resultado.
    const id = setInterval(() => void load(), 15_000);
    return () => clearInterval(id);
  }, [pairUrl]);

  const choose = async (id: string) => {
    if (busy || id === view?.activeId) return;
    setBusy(true);
    try {
      const r = await fetch('/api/network', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adapterId: id }),
      });
      if (r.ok) {
        setView((await r.json()) as NetworkView);
        setChanged(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const recheck = async () => {
    setBusy(true);
    await load(true);
    setBusy(false);
  };

  const kindLabel = (kind: Kind, alias: string) =>
    kind === 'wifi' ? 'Wi-Fi' : kind === 'ethernet' ? 'Ethernet' : alias.replace(/\s*\[.*\]$/, '');
  const KindIcon = ({ kind }: { kind: Kind }) =>
    kind === 'wifi' ? <Wifi size={16} aria-hidden /> : kind === 'ethernet' ? <Cable size={16} aria-hidden /> : <Network size={16} aria-hidden />;

  const adapters = view?.adapters ?? [];
  const active = adapters.find((a) => a.id === view?.activeId) ?? null;

  // Aún sin datos (o fuera de Windows): lo de siempre.
  if (!view || !view.supported || adapters.length === 0 || !active) {
    return (
      <div className="desk-pair-foot">
        <span className="faint">{t('El tablet tiene que estar en la misma wifi que este PC.', 'The tablet must be on the same Wi-Fi as this PC.')}</span>
        {copy}
      </div>
    );
  }

  const where =
    active.kind === 'wifi'
      ? t('El tablet tiene que estar en esta wifi.', 'The tablet must be on this Wi-Fi.')
      : t('El tablet tiene que estar en la wifi del mismo router.', 'The tablet must be on the Wi-Fi of the same router.');
  let hint = active.vpn ? t('Es una VPN: el tablet también tiene que estar dentro de ella.', 'This is a VPN: the tablet must be on it too.') : where;
  if (view.missing) {
    const name = view.missing.kind === 'wifi' ? `«${view.missing.name}»` : kindLabel(view.missing.kind, view.missing.name);
    hint = t(
      `Tu red, ${name}, no está conectada: mientras tanto va esta. Cuando vuelva, el QR cambia solo.`,
      `Your network, ${name}, isn't connected: this one is used meanwhile. When it's back, the QR changes by itself.`,
    );
  } else if (changed && !active.vpn) {
    hint = t('QR actualizado. Si el tablet usaba la red anterior, vuelve a escanearlo.', 'QR updated. If the tablet used the previous network, scan it again.');
  }

  const warning = active.blocked && devices === 0 && (
    <div className="net-alert" role="alert">
      <div className="net-alert-text">
        <TriangleAlert size={18} aria-hidden />
        <div>
          <div className="net-alert-title">
            {active.public
              ? t(
                  `Windows tiene ${active.kind === 'wifi' ? `la wifi «${active.name}»` : 'esta red'} como pública y no deja entrar al tablet.`,
                  `Windows has ${active.kind === 'wifi' ? `the Wi-Fi "${active.name}"` : 'this network'} set as public and won't let the tablet in.`,
                )
              : t('El cortafuegos de Windows no deja entrar al tablet por esta red.', "Windows Firewall won't let the tablet in on this network.")}
          </div>
          <div className="sub">
            {active.public
              ? t('Márcala como privada y el tablet conectará.', 'Set it to private and the tablet will connect.')
              : t('Cuando Windows pregunte por CommandGlass, permite el acceso.', 'When Windows asks about CommandGlass, allow access.')}
          </div>
        </div>
      </div>
      <div className="net-alert-actions">
        {active.public && openSettings && (
          <button className="chip on" onClick={() => openSettings(active.kind)}>
            <Settings size={15} aria-hidden /> {active.kind === 'wifi' ? t('Abrir ajustes de la wifi', 'Open Wi-Fi settings') : t('Abrir ajustes de red', 'Open network settings')}
          </button>
        )}
        <button className="chip" onClick={() => void recheck()} disabled={busy}>
          <RefreshCw size={15} aria-hidden className={busy ? 'spin' : undefined} /> {t('Comprobar otra vez', 'Check again')}
        </button>
      </div>
    </div>
  );

  // Una sola red: nada que elegir, solo cuál es.
  if (adapters.length === 1 && !view.missing) {
    return (
      <>
        {warning}
        <div className="desk-pair-foot">
          <div className="net-one">
            <span className="net-one-name" title={active.name}>
              <KindIcon kind={active.kind} /> {kindLabel(active.kind, active.alias)}
              {active.kind === 'wifi' ? ` «${active.name}»` : ''} · {active.ipv4}
            </span>
            <span className="sub">{hint}</span>
          </div>
          {copy}
        </div>
      </>
    );
  }

  // Varias redes: se elige tocando y el QR cambia al momento.
  return (
    <>
      {warning}
      <div className="net-pick">
        <div className="net-pick-head">
          <span className="desk-sublabel">{t('Red del tablet', 'Tablet network')}</span>
          {copy}
        </div>
        <div className="net-options" role="group" aria-label={t('Red del tablet', 'Tablet network')}>
          {adapters.map((a) => (
            <button key={a.id} className={`net-option ${a.id === view.activeId ? 'on' : ''}`} aria-pressed={a.id === view.activeId} onClick={() => void choose(a.id)} disabled={busy}>
              <span className="net-option-kind">
                {kindLabel(a.kind, a.alias)}
                {a.vpn && <span className="net-tag">VPN</span>}
              </span>
              <span className="net-option-name" title={a.name}>{a.name}</span>
              <span className="net-option-ip">{a.ipv4}</span>
            </button>
          ))}
          {view.missing && (
            <button className="net-option missing" disabled aria-pressed={false}>
              <span className="net-option-kind">{kindLabel(view.missing.kind, view.missing.name)}</span>
              <span className="net-option-name" title={view.missing.name}>{view.missing.name}</span>
              <span className="net-option-ip">{t('Sin conectar', 'Not connected')}</span>
            </button>
          )}
        </div>
        <span className="sub" role="status">{hint}</span>
      </div>
    </>
  );
}

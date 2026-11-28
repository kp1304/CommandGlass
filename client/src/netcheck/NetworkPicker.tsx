import { Cable, Check, ChevronDown, ChevronRight, Network, RefreshCw, ShieldAlert, ShieldCheck, TriangleAlert, Wifi } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLang } from '../lang.tsx';
import './networkPicker.css';

/**
 * Red del tablet (ventana del PC): qué red de este PC va en el QR. Por defecto, la tarjeta física por la que
 * sale internet, no una VPN ni una red virtual (ZeroTier, Tailscale, Hyper-V…). Enseña si Windows la tiene
 * como Pública o Privada y si el cortafuegos deja entrar al tablet. Servidor: server/src/netcheck/routes.ts.
 */

interface AdapterView {
  id: string;
  alias: string;
  description: string;
  displayName: string;
  kind: 'wifi' | 'ethernet' | 'other';
  hardware: boolean;
  network: string;
  category: string;
  ipv4: string | null;
  ipv6: { address: string; scope: string }[];
  gateway: string | null;
  internet: boolean;
  firewall: { verdict: 'allowed' | 'blocked' | 'firewall-off' | 'unknown'; byDefault: boolean; rules: { name: string; action: string }[] };
}

interface NetworkView {
  supported: boolean;
  port: number;
  currentIp: string;
  activeId: string | null;
  savedId: string | null;
  recommendedId: string | null;
  savedMissing: boolean;
  listening: boolean;
  rulesError: string | null;
  adapters: AdapterView[];
}

const AUTO = 'auto';

export function NetworkPicker() {
  const { t } = useLang();
  const [view, setView] = useState<NetworkView | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [choice, setChoice] = useState<string>(AUTO);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // Detalles del adaptador y cómo arreglar cada problema: cerrados para que el panel quepa sin scroll.
  const [open, setOpen] = useState(false);

  const apply = (v: NetworkView) => {
    setView(v);
    setChoice(v.savedId && !v.savedMissing ? v.savedId : AUTO);
  };

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/network', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      apply((await r.json()) as NetworkView);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (view && !view.supported) return null;

  const byId = (id: string | null) => view?.adapters.find((a) => a.id === id) ?? null;
  const target = choice === AUTO ? byId(view?.recommendedId ?? null) : byId(choice);
  // Se puede confirmar si cambia lo guardado o si el QR no lleva todavía la red que toca (p. ej. tras reconectar).
  const savedChoice = view?.savedId && !view.savedMissing ? view.savedId : AUTO;
  const canConfirm = !!view && !!target?.ipv4 && !busy && (choice !== savedChoice || target.id !== view.activeId);

  const confirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch('/api/network', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adapterId: choice === AUTO ? null : choice }),
      });
      if (!r.ok) throw new Error(String(r.status));
      const v = (await r.json()) as NetworkView;
      const ipChanged = v.currentIp !== view?.currentIp;
      apply(v);
      setMsg(
        ipChanged
          ? t(
              'Código QR actualizado. Si el tablet ya estaba emparejado con la dirección anterior, vuelve a escanearlo.',
              'QR code updated. If the tablet was paired with the previous address, scan it again.',
            )
          : t('Guardado. El código QR no cambia.', "Saved. The QR code doesn't change."),
      );
    } catch {
      setMsg(t('No se ha podido cambiar la red. Prueba otra vez.', "Couldn't change the network. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const kindLabel = (a: AdapterView) =>
    !a.hardware ? t('Virtual', 'Virtual') : a.kind === 'wifi' ? 'Wi-Fi' : a.kind === 'ethernet' ? 'Ethernet' : a.alias;
  const optionLabel = (a: AdapterView) =>
    [kindLabel(a), a.displayName, a.ipv4 ?? t('sin IPv4', 'no IPv4')].join(' · ');

  const hardware = view?.adapters.filter((a) => a.hardware) ?? [];
  const virtual = view?.adapters.filter((a) => !a.hardware) ?? [];
  const recommended = byId(view?.recommendedId ?? null);

  // Lo que hay que arreglar para que el tablet conecte: un resumen corto para la línea de estado
  // y la explicación completa (con cómo arreglarlo) en «Detalles».
  const problems: { short: string; long: string }[] = [];
  if (view && view.adapters.length === 0) {
    const m = t('Este PC no está conectado a ninguna red.', "This PC isn't connected to any network.");
    problems.push({ short: t('Sin red', 'No network'), long: m });
  }
  if (view?.savedMissing && choice === AUTO) {
    problems.push({
      short: t('Tu red no está conectada', "Your network isn't connected"),
      long: t('La red que elegiste no está conectada ahora: se usa la recomendada.', "The network you chose isn't connected now: the recommended one is used."),
    });
  }
  if (target && !target.hardware) {
    problems.push({
      short: t('Red virtual o VPN', 'Virtual network or VPN'),
      long: t(
        'Es una red virtual o VPN: el tablet solo conecta si también está dentro de ella.',
        'This is a virtual network or VPN: the tablet can only connect if it is on it too.',
      ),
    });
  }
  if (target?.category === 'Public') {
    problems.push({
      short: t('Red pública: bloquea al tablet', 'Public network: blocks the tablet'),
      long: t(
        `Windows tiene esta red como Pública y no deja entrar al tablet. Cámbiala a Privada en Configuración → Red e Internet → ${target.kind === 'wifi' ? 'Wi-Fi' : target.alias} → Propiedades.`,
        `Windows has this network set to Public and won't let the tablet in. Change it to Private in Settings → Network & Internet → ${target.kind === 'wifi' ? 'Wi-Fi' : target.alias} → Properties.`,
      ),
    });
  } else if (target?.firewall.verdict === 'blocked') {
    problems.push({
      short: t('El cortafuegos bloquea al tablet', 'Firewall blocks the tablet'),
      long: t(
        'El cortafuegos de Windows no deja entrar al tablet en esta red. Cuando Windows pregunte por CommandGlass, permite el acceso en redes privadas.',
        "Windows Firewall won't let the tablet in on this network. When Windows asks about CommandGlass, allow access on private networks.",
      ),
    });
  }

  const firewallText = (a: AdapterView) => {
    switch (a.firewall.verdict) {
      case 'allowed':
        return { ok: true, text: t('Deja entrar al tablet', 'Lets the tablet in') };
      case 'firewall-off':
        return { ok: true, text: t('Apagado en esta red', 'Off on this network') };
      case 'blocked':
        return { ok: false, text: t('Bloquea al tablet', 'Blocks the tablet') };
      default:
        return { ok: null, text: t('No se ha podido comprobar', "Couldn't check") };
    }
  };

  const categoryText = (a: AdapterView) =>
    a.category === 'Public' ? t('Pública', 'Public') : a.category === 'Private' ? t('Privada', 'Private') : t('Dominio', 'Domain');

  return (
    <div className="desk-conn netpick" aria-label={t('Red del tablet', 'Tablet network')}>
      <div className="desk-sublabel">{t('Red del tablet', 'Tablet network')}</div>
      <div className="sub netpick-intro">
        {t('La red de este PC que va en el QR. El tablet tiene que estar en ella.', 'The network of this PC that goes in the QR. The tablet must be on it.')}
      </div>

      {!view ? (
        <div className="sub" role="status">
          {loadError ? t('No se han podido leer las redes de este PC.', "Couldn't read this PC's networks.") : t('Leyendo las redes de este PC…', "Reading this PC's networks…")}
        </div>
      ) : (
        <>
          <div className="netpick-row">
            <select
              className="select netpick-select"
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value);
                setMsg(null);
              }}
              disabled={busy || view.adapters.length === 0}
              aria-label={t('Red para el código QR', 'Network for the QR code')}
            >
              <option value={AUTO}>
                {t('Automática', 'Automatic')}
                {recommended ? ` · ${optionLabel(recommended)}` : ''}
              </option>
              {hardware.length > 0 && (
                <optgroup label={t('Tarjetas de este PC', "This PC's adapters")}>
                  {hardware.map((a) => (
                    <option key={a.id} value={a.id} disabled={!a.ipv4}>
                      {optionLabel(a)}
                    </option>
                  ))}
                </optgroup>
              )}
              {virtual.length > 0 && (
                <optgroup label={t('Redes virtuales y VPN', 'Virtual networks and VPNs')}>
                  {virtual.map((a) => (
                    <option key={a.id} value={a.id} disabled={!a.ipv4}>
                      {optionLabel(a)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button className="chip on" onClick={() => void confirm()} disabled={!canConfirm}>
              <Check size={15} aria-hidden /> {busy ? t('Guardando…', 'Saving…') : t('Confirmar', 'Confirm')}
            </button>
            <button className="chip netpick-refresh" onClick={() => void load()} disabled={loading || busy} title={t('Volver a leer las redes', 'Read the networks again')} aria-label={t('Volver a leer las redes', 'Read the networks again')}>
              <RefreshCw size={15} aria-hidden className={loading ? 'spin' : undefined} />
            </button>
          </div>

          {(target || problems.length > 0) && (
            <div className="netpick-status">
              {problems.length > 0 ? (
                <span className="netpick-warn">
                  <TriangleAlert size={15} aria-hidden /> {problems.map((p) => p.short).join(' · ')}
                </span>
              ) : target ? (
                <span className={firewallText(target).ok === null ? 'faint' : 'netpick-ok'}>
                  <ShieldCheck size={15} aria-hidden /> {categoryText(target)} · {firewallText(target).text}
                </span>
              ) : null}
              <button className="netpick-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} {t('Detalles', 'Details')}
              </button>
            </div>
          )}

          {open && (
            <div className="netpick-details">
              {target && (
                <dl className="netpick-facts">
                  <dt>{t('Adaptador', 'Adapter')}</dt>
                  <dd>
                    {target.kind === 'wifi' ? <Wifi size={14} aria-hidden /> : target.kind === 'ethernet' && target.hardware ? <Cable size={14} aria-hidden /> : <Network size={14} aria-hidden />}{' '}
                    {target.hardware ? t('Tarjeta del PC', 'PC hardware') : t('Virtual o VPN', 'Virtual or VPN')} · {target.description}
                  </dd>
                  <dt>{t('Red', 'Network')}</dt>
                  <dd>
                    {target.network || '—'} ·{' '}
                    <span className={target.category === 'Public' ? 'netpick-warn' : 'netpick-ok'}>
                      {categoryText(target)}
                    </span>
                    {target.internet ? t(' · con internet', ' · with internet') : ''}
                  </dd>
                  <dt>IPv4</dt>
                  <dd>{target.ipv4 ?? '—'}</dd>
                  <dt>IPv6</dt>
                  <dd>
                    {target.ipv6.length ? target.ipv6.map((a) => a.address.split('%')[0]).join(', ') : '—'}
                    <span className="faint"> · {t('el tablet usa IPv4', 'the tablet uses IPv4')}</span>
                  </dd>
                  <dt>{t('Cortafuegos', 'Firewall')}</dt>
                  <dd>
                    {(() => {
                      const f = firewallText(target);
                      const Icon = f.ok === false ? ShieldAlert : ShieldCheck;
                      return (
                        <span className={f.ok === false ? 'netpick-warn' : f.ok ? 'netpick-ok' : 'faint'} title={target.firewall.rules.map((r) => `${r.action}: ${r.name}`).join('\n') || undefined}>
                          <Icon size={14} aria-hidden /> {f.text}
                          {!view.listening && f.ok !== null ? t(' (estimado)', ' (estimated)') : ''}
                        </span>
                      );
                    })()}
                  </dd>
                </dl>
              )}
              {problems.length > 0 && (
                <ul className="netpick-problems">
                  {problems.map((p) => (
                    <li key={p.short}>
                      <TriangleAlert size={15} aria-hidden /> <span>{p.long}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {msg && (
            <div className="sub" role="status">
              {msg}
            </div>
          )}
        </>
      )}
    </div>
  );
}

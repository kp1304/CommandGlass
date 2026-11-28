import { Gift, Github, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import changelog from '../../CHANGELOG.md?raw';
import { useLang } from './lang.tsx';

/**
 * Novedades: la primera vez que se abre una versión nueva (o tras instalarla), la ventana del PC cuenta qué ha
 * cambiado, sacado de CHANGELOG.md, en el idioma de la app. Si algo viene de un colaborador (un enlace a su perfil
 * de GitHub en el changelog), se le da las gracias abajo. La versión vista se guarda en este PC (localStorage).
 */

const SEEN_KEY = 'cg-seen-version';
const OWNER = 'robertogeek';
export const CONTRIBUTORS_URL = 'https://github.com/robertogeek/CommandGlass#colaboradores--contributors';

interface Notes {
  version: string;
  items: string[];
  contributors: string[];
}

/** «v0.1.9 beta», «0.1.9-beta» o «v0.1.9 alpha.pantallas» → «0.1.9». null en desarrollo. */
export function baseVersion(label: string): string | null {
  return /^v?(\d+\.\d+\.\d+)/.exec(label.trim())?.[1] ?? null;
}

/** La sección de esa versión en un idioma: cada punto de la lista, y los colaboradores que salen en ella. */
export function notesFor(md: string, base: string, lang: 'es' | 'en'): Notes | null {
  const lines = md.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^## ${base.replace(/\./g, '\\.')}(?:[-\\s]|$)`).test(l));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  const section = lines.slice(start + 1, end < 0 ? undefined : end);
  const split = section.findIndex((l) => l.trim() === '**English**');
  const part = lang === 'en' && split >= 0 ? section.slice(split + 1) : split >= 0 ? section.slice(0, split) : section;
  const items: string[] = [];
  for (const l of part) {
    if (/^\s*[-*] /.test(l)) items.push(l.replace(/^\s*[-*] /, '').trim());
    else if (items.length && /^\s{2,}\S/.test(l)) items[items.length - 1] += ` ${l.trim()}`;
  }
  const contributors = [...new Set([...items.join(' ').matchAll(/\(https:\/\/github\.com\/([A-Za-z0-9-]+)\)/g)].map((m) => m[1]!))].filter(
    (u) => u.toLowerCase() !== OWNER,
  );
  return items.length ? { version: base, items, contributors } : null;
}

/** Negrita, `código` y [enlaces](https://…) del changelog, como elementos (nunca HTML). */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = out.length;
    if (m[1] !== undefined) out.push(<strong key={k}>{inline(m[1])}</strong>);
    else if (m[2] !== undefined) out.push(<code key={k}>{m[2]}</code>);
    else
      out.push(
        <a key={k} href={m[4]} target="_blank" rel="noreferrer">
          {m[3]}
        </a>,
      );
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

function writeSeen(v: string): void {
  try {
    localStorage.setItem(SEEN_KEY, v);
  } catch {
    /* sin almacenamiento: se volverá a enseñar, no pasa nada */
  }
}

export function WhatsNew({ version }: { version: string }) {
  const { t, lang } = useLang();
  const ref = useRef<HTMLDialogElement>(null);
  const base = baseVersion(version);
  const [notes] = useState(() => (base && readSeen() !== base ? notesFor(changelog, base, lang === 'en' ? 'en' : 'es') : null));
  const current = base ? notesFor(changelog, base, lang === 'en' ? 'en' : 'es') : null;

  useEffect(() => {
    if (notes && !ref.current?.open) ref.current?.showModal();
  }, [notes]);

  if (!notes || !base) return null;
  const shown = current ?? notes;
  const close = () => {
    writeSeen(base);
    ref.current?.close();
  };

  return (
    <dialog ref={ref} className="panel whats-new" aria-labelledby="whats-new-title" onClose={() => writeSeen(base)}>
      <div className="label" id="whats-new-title">
        <Gift size={16} aria-hidden /> {t(`Novedades de la ${base}`, `What's new in ${base}`)}
      </div>
      <ul className="whats-new-list">
        {shown.items.map((it, i) => (
          <li key={i}>{inline(it)}</li>
        ))}
      </ul>
      {shown.contributors.length > 0 && (
        <div className="whats-new-thanks">
          <Github size={16} aria-hidden />
          <span>
            {t('Gracias a quien ha colaborado en esta versión:', 'Thanks to who contributed to this version:')}{' '}
            {shown.contributors.map((u, i) => (
              <span key={u}>
                {i > 0 && ', '}
                <a href={`https://github.com/${u}`} target="_blank" rel="noreferrer">
                  @{u}
                </a>
              </span>
            ))}
            .{' '}
            <a href={CONTRIBUTORS_URL} target="_blank" rel="noreferrer">
              {t('Ver todos los colaboradores', 'See all contributors')}
            </a>
          </span>
        </div>
      )}
      <div className="whats-new-foot">
        <button className="chip on" onClick={close} autoFocus>
          <X size={15} aria-hidden /> {t('Cerrar', 'Close')}
        </button>
      </div>
    </dialog>
  );
}

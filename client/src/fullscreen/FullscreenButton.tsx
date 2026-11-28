import { Maximize, Minimize } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLang } from '../lang.tsx';
import { fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from './fullscreen.ts';
import './fullscreen.css';

/**
 * Botón de pantalla completa del tablet (cabecera, junto al idioma). Solo sale en Android y el resto:
 * en iPhone/iPad no (ver fullscreen.ts). La lógica está en fullscreen.ts; el aspecto, en fullscreen.css.
 */
export function FullscreenButton({ className }: { className?: string }) {
  const { t } = useLang();
  const [on, setOn] = useState(isFullscreen);
  useEffect(() => onFullscreenChange(() => setOn(isFullscreen())), []);
  if (!fullscreenSupported()) return null;

  const label = on ? t('Salir de pantalla completa', 'Exit full screen') : t('Pantalla completa', 'Full screen');
  const Icon = on ? Minimize : Maximize;
  return (
    <button
      type="button"
      className={`fullscreen-btn ${on ? 'on' : ''} ${className ?? ''}`}
      onClick={toggleFullscreen}
      aria-pressed={on}
      aria-label={label}
      title={label}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden />
    </button>
  );
}

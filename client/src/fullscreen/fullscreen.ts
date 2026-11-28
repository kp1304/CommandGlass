/**
 * Pantalla completa en el tablet sin instalar la app.
 *
 * Por qué: el tablet abre CommandGlass por http:// en la red local, y Chrome en Android solo instala una web
 * (sin barras del navegador) si va por https. Con http, "Añadir a pantalla de inicio" es solo un acceso directo
 * que se abre en una pestaña normal. La API de pantalla completa sí funciona con http, pero el navegador
 * solo deja entrar después de un toque, y la quita al recargar o con el gesto de volver.
 *
 * Por eso: si la persona la activa, se recuerda, y el primer toque tras recargar (o tras salir con el gesto
 * de volver) la vuelve a poner. Solo el botón la desactiva del todo.
 * Lo usan FullscreenButton.tsx (el botón) y main.tsx (startFullscreenKeeper).
 */

const KEY = 'cg-fullscreen';

type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = () => document as FsDocument;

/**
 * iPhone y iPad, aparte de Android:
 * - iPhone: Safari solo deja poner vídeos a pantalla completa, no la página.
 * - iPad: Safari sí lo permite (con el prefijo webkit, ya incluido arriba), pero SIN PROBAR en un iPad real.
 * En los dos, "Añadir a pantalla de inicio" ya abre la app sin barras aunque vaya por http, así que no hace falta.
 * Por eso el botón se queda solo para Android y el resto. Si se prueba en iPad y va bien, basta con quitar
 * isApple() de fullscreenSupported().
 */
function isApple(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Ya se abrió como app desde la pantalla de inicio: no hay barras que quitar. */
function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** Sale el botón: el navegador permite pantalla completa, no es iPhone/iPad y no está ya abierta como app. */
export function fullscreenSupported(): boolean {
  if (isApple() || isStandalone()) return false;
  return !!(doc().fullscreenEnabled || doc().webkitFullscreenEnabled);
}

export function isFullscreen(): boolean {
  return !!(doc().fullscreenElement || doc().webkitFullscreenElement);
}

/** La persona la ha dejado activada (se vuelve a poner al primer toque). */
export function fullscreenWanted(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

function setWanted(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* sin almacenamiento: no se recordará al recargar */
  }
}

async function enter(): Promise<void> {
  if (isFullscreen()) return;
  const el = document.documentElement as FsElement;
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else await el.webkitRequestFullscreen?.();
  } catch {
    /* el navegador no la ha dejado (p. ej. sin toque): se reintenta en el siguiente */
  }
}

async function exit(): Promise<void> {
  if (!isFullscreen()) return;
  try {
    if (document.exitFullscreen) await document.exitFullscreen();
    else await doc().webkitExitFullscreen?.();
  } catch {
    /* ya no estaba a pantalla completa */
  }
}

/** Para el botón: activa o desactiva, y lo recuerda. Hay que llamarlo desde un toque. */
export function toggleFullscreen(): void {
  if (isFullscreen()) {
    setWanted(false);
    void exit();
  } else {
    setWanted(true);
    void enter();
  }
}

/** Avisa cuando entra o sale de pantalla completa (también con el gesto de volver). Devuelve cómo dejar de escuchar. */
export function onFullscreenChange(cb: () => void): () => void {
  document.addEventListener('fullscreenchange', cb);
  document.addEventListener('webkitfullscreenchange', cb);
  return () => {
    document.removeEventListener('fullscreenchange', cb);
    document.removeEventListener('webkitfullscreenchange', cb);
  };
}

let started = false;

/**
 * Vuelve a poner la pantalla completa en el primer toque si la persona la dejó activada.
 * Se escucha `pointerup` y `keydown` porque son los eventos que el navegador cuenta como gesto
 * (un `pointerdown` con el dedo no vale). Se llama una vez, desde main.tsx.
 */
export function startFullscreenKeeper(): void {
  if (started || !fullscreenSupported()) return;
  started = true;
  const retry = () => {
    if (fullscreenWanted() && !isFullscreen()) void enter();
  };
  window.addEventListener('pointerup', retry, { capture: true, passive: true });
  window.addEventListener('keydown', retry, { capture: true, passive: true });
}

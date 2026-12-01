/* =====================================================================
   PWA – Service-Worker-Registrierung (nur im Production-Build)
   Relativer Pfad → funktioniert unter `/` und unter `/ko-lab/` (GitHub Pages).
   ===================================================================== */
import { status } from './state/bus';

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(reg => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'activated' && navigator.serviceWorker.controller) {
            status('UPDATE INSTALLIERT · NEU LADEN FÜR DIE NEUE VERSION', 'ok', 8000);
          }
        });
      });
    }).catch(e => console.info('[KO-LAB] Service Worker nicht registriert', e));
  });
}

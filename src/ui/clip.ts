/* Text in die Zwischenablage (mit Fallback für ältere WebViews) */
import { status } from '../state/bus';

export async function copyText(text: string, what = 'DIAGNOSE'): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); status(`${what} IN DER ZWISCHENABLAGE · BITTE SENDEN`, 'ok', 4000); return true; } catch { /* Fallback */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ok */ }
  ta.remove();
  status(ok ? `${what} IN DER ZWISCHENABLAGE · BITTE SENDEN` : 'KOPIEREN NICHT MÖGLICH · TEXT STEHT IN DER KONSOLE', ok ? 'ok' : 'err', 5000);
  if (!ok) console.log(text);
  return ok;
}

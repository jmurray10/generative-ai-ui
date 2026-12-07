/**
 * Host side of the frame-critique loop. The iframe posts a luminance report;
 * this asks /api/critique and, on the first failure, sends the closed fix list
 * back. A second failure stops. regenerate_section is never applied here:
 * that would call the model again, and the server already withholds it.
 */
import { useEffect, useState, type RefObject } from 'react';

export function gfxBadge(body: { status?: string; vision?: { ran?: boolean } } | null): string {
  if (!body || !body.status) return 'Frame check did not run';
  const vision = body.vision?.ran ? '' : ' · vision critique did not run';
  switch (body.status) {
    case 'pass':
      return `Frame check passed${vision}`;
    case 'tune':
      return 'Tuning the frame…';
    case 'needs_human':
      return `Needs a look${vision}`;
    case 'degraded':
      return `Shown without a full render${vision}`;
    default:
      return 'Frame check did not run';
  }
}

export function useGfxCritique(ref: RefObject<HTMLIFrameElement>, enabled: boolean, srcDoc: string): string {
  const [badge, setBadge] = useState('');
  useEffect(() => {
    if (!enabled) {
      setBadge('');
      return undefined;
    }
    const frame = ref.current;
    if (!frame) return undefined;
    let pass = 0;
    let stopped = false;
    const request = () => frame.contentWindow?.postMessage({ __gfxCall: 'capture' }, '*');
    const onMsg = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || !event.data || typeof event.data !== 'object') return;
      if (event.data.__gfxReady) request();
      if (!event.data.__gfxReport || stopped) return;
      const report = event.data.__gfxReport;
      void fetch('/api/critique', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report, pass }),
      })
        .then((res) => res.json())
        .then((body) => {
          if (stopped) return;
          const fixes = Array.isArray(body.fixes)
            ? body.fixes.filter((f: { action?: string }) => f && f.action && f.action !== 'regenerate_section')
            : [];
          if (body.status === 'tune' && pass < 1 && fixes.length) {
            pass += 1;
            setBadge('Tuning the frame…');
            frame.contentWindow?.postMessage({ __gfxCall: 'tune', fixes }, '*');
            window.setTimeout(request, 500);
            return;
          }
          setBadge(gfxBadge(body));
        })
        .catch(() => { if (!stopped) setBadge('Frame check did not run'); });
    };
    window.addEventListener('message', onMsg);
    const backup = window.setTimeout(request, 8000);
    return () => {
      stopped = true;
      window.clearTimeout(backup);
      window.removeEventListener('message', onMsg);
    };
  }, [enabled, srcDoc, ref]);
  return badge;
}

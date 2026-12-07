import React, { useEffect, useRef } from 'react';
import { createStage } from 'genui/gfx';

// Sample city built from the CC0 catalog (Kenney), not from boxes.
// Requires GFX_ORIGIN to be serving assets/gfx (scripts/gfx-fetch.mjs, scripts/gfx-static.mjs).
export default function App() {
  const ref = useRef(null);
  useEffect(() => {
    let stage;
    let dead = false;
    (async () => {
      const recipe = window.__GFX_RECIPE__ || 'city_street';
      stage = await createStage(ref.current, { recipe, tone: 'agx', quality: 'high' });
      if (dead) { stage.dispose(); return; }
      if (recipe === 'city_street') await stage.street();
      stage.expose();
    })();
    return () => { dead = true; if (stage) stage.dispose(); };
  }, []);
  return <canvas ref={ref} style={{ width: '100%', height: '100%', display: 'block', background: '#100e0c' }} />;
}

import React, { useEffect, useRef } from 'react';
import { createStage, THREE } from 'genui/gfx';

// Sample the kit can render with no model call: a short city block, not a city.
// Materials and the HDRI come from genui/gfx (CC0). Geometry is procedural.
export default function App() {
  const ref = useRef(null);
  useEffect(() => {
    let stage;
    let dead = false;
    (async () => {
      const recipe = window.__GFX_RECIPE__ || 'city_street';
      stage = await createStage(ref.current, { recipe, tone: 'agx', quality: 'high' });
      if (dead) { stage.dispose(); return; }
      if (recipe !== 'city_street') {
        const metal = await stage.mat(recipe === 'landscape' ? 'rock' : 'metal');
        const hero = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8, 1), metal);
        hero.position.y = recipe === 'landscape' ? 0.8 : 1;
        hero.userData.gfxMat = recipe === 'landscape' ? 'rock' : 'metal';
        stage.scene.add(hero);
        if (recipe === 'landscape') {
          const grass = await stage.mat('grass', { repeat: [8, 8] });
          const ground = new THREE.Mesh(new THREE.CircleGeometry(18, 48), grass);
          ground.rotation.x = -Math.PI / 2;
          ground.receiveShadow = true;
          stage.scene.add(ground);
        }
        stage.expose();
        return;
      }
      const brick = await stage.mat('brick_wall', { repeat: [2, 3] });
      const concrete = await stage.mat('concrete', { repeat: [2, 2] });
      const glass = await stage.mat('glass');
      const road = await stage.mat('asphalt_wet', { repeat: [10, 10] });
      const metal = await stage.mat('metal');
      if (dead) { stage.dispose(); return; }

      const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), road);
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      ground.userData.gfxMat = 'asphalt_wet';
      stage.scene.add(ground);

      const sidewalkMat = await stage.mat('concrete', { repeat: [6, 1] });
      for (const side of [-1, 1]) {
        const walk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.12, 36), sidewalkMat);
        walk.position.set(side * 5.2, 0.06, -10);
        walk.receiveShadow = true;
        walk.userData.gfxMat = 'concrete';
        stage.scene.add(walk);
      }

      const heights = [6, 11, 7.5, 14, 8, 12, 5.5, 9];
      heights.forEach((h, i) => {
        const side = i < 4 ? -1 : 1;
        const z = -2 - (i % 4) * 7;
        const bodyMat = i % 2 ? brick : concrete;
        const body = new THREE.Mesh(new THREE.BoxGeometry(5.2, h, 5.2), bodyMat);
        body.position.set(side * 8.4, h / 2, z);
        body.castShadow = true;
        body.receiveShadow = true;
        body.userData.gfxMat = i % 2 ? 'brick_wall' : 'concrete';
        stage.scene.add(body);
        const win = new THREE.Mesh(new THREE.BoxGeometry(4.6, h * 0.62, 0.12), glass);
        win.position.set(side * 8.4, h * 0.55, z + 2.62 * side);
        win.userData.gfxMat = 'glass';
        stage.scene.add(win);
      });

      for (const z of [-6, -18]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 4.2, 8), metal);
        pole.position.set(-3.1, 2.1, z);
        pole.castShadow = true;
        pole.userData.gfxMat = 'metal';
        stage.scene.add(pole);
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 16, 12),
          new THREE.MeshStandardMaterial({ color: '#ffd7ae', emissive: '#ffb15e', emissiveIntensity: 2.2 }),
        );
        bulb.position.set(-3.1, 4.2, z);
        stage.scene.add(bulb);
      }
      stage.expose();
    })();
    return () => { dead = true; if (stage) stage.dispose(); };
  }, []);
  return <canvas ref={ref} style={{ width: '100%', height: '100%', display: 'block', background: '#100e0c' }} />;
}

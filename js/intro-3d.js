const THREE = window.THREE;

export class Intro3D {
  constructor(splashCanvas, loadingCanvas) {
    this.splashCanvas = splashCanvas;
    this.loadingCanvas = loadingCanvas;
    this.disposed = false;
    this.initSplashScene();
    this.initLoadingShowcase();
  }

  createCowrieMesh() {
    const shell = new THREE.Group();
    const domeGeo = new THREE.SphereGeometry(0.24, 22, 16);
    const pos = domeGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const zNorm = Math.abs(z) / 0.24;
      const taper = 1 - 0.24 * zNorm * zNorm;
      x *= 0.82 * taper;
      z *= 1.32;
      y = y < 0 ? y * 0.28 : y * 0.65;
      pos.setXYZ(i, x, y, z);
    }
    domeGeo.computeVertexNormals();
    const domeMat = new THREE.MeshStandardMaterial({ color: 0xfff5e0, roughness: 0.16, metalness: 0.05 });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.castShadow = true;
    shell.add(dome);

    // Serrated mouth plate on bottom
    const vCv = document.createElement('canvas');
    vCv.width = 128;
    vCv.height = 128;
    const vCtx = vCv.getContext('2d');
    vCtx.fillStyle = '#f4ead5';
    vCtx.fillRect(0, 0, 128, 128);
    vCtx.fillStyle = '#240e04';
    vCtx.beginPath();
    vCtx.ellipse(64, 64, 12, 46, 0, 0, Math.PI * 2);
    vCtx.fill();
    vCtx.strokeStyle = '#fff9ec';
    vCtx.lineWidth = 2.5;
    for (let y = 24; y <= 104; y += 7) {
      vCtx.beginPath();
      vCtx.moveTo(46, y); vCtx.lineTo(56, y);
      vCtx.moveTo(72, y); vCtx.lineTo(82, y);
      vCtx.stroke();
    }
    const mouthGeo = new THREE.CircleGeometry(0.22, 20);
    mouthGeo.scale(0.8, 1.28, 1);
    const mouthMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(vCv), roughness: 0.3 });
    const mouth = new THREE.Mesh(mouthGeo, mouthMat);
    mouth.rotation.x = Math.PI / 2;
    mouth.position.y = -0.068;
    shell.add(mouth);

    return shell;
  }

  create3DBrandPlaque() {
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 320;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 1024, 320);

    // Extruded 3D Devilfronty's text
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 108px system-ui, sans-serif';
    for (let d = 8; d >= 1; d--) {
      ctx.fillStyle = d > 4 ? '#2b0d02' : '#70330a';
      ctx.fillText("Devilfronty's", 512 + d * 1.4, 118 + d * 1.6);
    }
    const g1 = ctx.createLinearGradient(0, 50, 0, 175);
    g1.addColorStop(0, '#ffffff');
    g1.addColorStop(0.5, '#ffe8a3');
    g1.addColorStop(1, '#d4942a');
    ctx.fillStyle = g1;
    ctx.shadowColor = 'rgba(255, 213, 79, 0.75)';
    ctx.shadowBlur = 20;
    ctx.fillText("Devilfronty's", 512, 118);
    ctx.shadowBlur = 0;

    // Extruded 3D Game Name below (cleanly sized so it never clips!)
    ctx.font = '900 54px system-ui, sans-serif';
    for (let d = 6; d >= 1; d--) {
      ctx.fillStyle = '#2b0d02';
      ctx.fillText('ચોમલ ઈસ્ટો 3D', 512 + d, 224 + d * 1.2);
    }
    const g2 = ctx.createLinearGradient(0, 185, 0, 260);
    g2.addColorStop(0, '#fff9d6');
    g2.addColorStop(0.5, '#ffd54f');
    g2.addColorStop(1, '#b8740e');
    ctx.fillStyle = g2;
    ctx.fillText('ચોમલ ઈસ્ટો 3D', 512, 224);

    const tex = new THREE.CanvasTexture(cv);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.35, 1.05), mat);
    mesh.position.set(0, 0.45, 0);
    return mesh;
  }

  initSplashScene() {
    if (!this.splashCanvas || !THREE) return;
    const renderer = new THREE.WebGLRenderer({ canvas: this.splashCanvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);

    const scene = new THREE.Scene();
    const aspect = w / h;
    const camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 50);
    const camZ = Math.max(7.4, 2.15 / (Math.tan((45 * Math.PI) / 360) * Math.min(aspect, 1.0)));
    camera.position.set(0, 0.4, camZ);
    camera.lookAt(0, -0.2, 0);

    scene.add(new THREE.AmbientLight(0xffe9c4, 0.9));
    const dir = new THREE.DirectionalLight(0xfff0d0, 1.35);
    dir.position.set(2.5, 6, 4);
    dir.castShadow = true;
    scene.add(dir);

    // Royal Brass-Rimmed Pedestal Floor (transparent outer so Haveli BG shows!)
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(2.55, 2.7, 0.16, 48),
      new THREE.MeshStandardMaterial({ color: 0x4b1d08, roughness: 0.45, metalness: 0.25 })
    );
    floor.position.y = -2.1;
    floor.receiveShadow = true;
    scene.add(floor);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(2.56, 0.06, 12, 48),
      new THREE.MeshStandardMaterial({ color: 0xe6b84c, roughness: 0.28, metalness: 0.78 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -2.02;
    scene.add(rim);

    const plaque = this.create3DBrandPlaque();
    scene.add(plaque);

    const cowries = [0, 1, 2, 3].map((i) => {
      const m = this.createCowrieMesh();
      m.position.set(-1.35 + i * 0.9 + (Math.random() - 0.5) * 0.4, 3.6 + Math.random() * 1.4 + i * 0.45, (Math.random() - 0.5) * 0.5);
      m.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      scene.add(m);
      return {
        mesh: m,
        vx: (Math.random() - 0.5) * 1.4,
        vy: -0.6 - Math.random() * 1.2,
        vz: (Math.random() - 0.5) * 0.7,
        rx: (Math.random() - 0.5) * 12,
        ry: (Math.random() - 0.5) * 12,
        rz: (Math.random() - 0.5) * 12,
        isOpen: Math.random() < 0.5,
        hitPlaque: false,
        bounces: 0,
        settled: false
      };
    });

    this.splashState = { renderer, scene, camera, plaque, cowries };
  }

  runSplashAnimation(sound) {
    return new Promise((resolve) => {
      if (!this.splashState) return resolve();
      const { renderer, scene, camera, plaque, cowries } = this.splashState;
      const t0 = performance.now();
      let last = t0;
      let settledAt = 0;
      let plaqueJolt = 0;

      const tick = (now) => {
        if (this.disposed) return resolve();
        const dt = Math.min(0.033, (now - last) / 1000);
        last = now;
        const elapsed = now - t0;

        // Plaque gentle entrance + jolt recovery
        const scaleIn = Math.min(1, elapsed / 450);
        plaque.scale.setScalar(0.75 + 0.25 * scaleIn);
        plaqueJolt *= 0.88;
        plaque.position.y = 0.45 - plaqueJolt * 0.18;
        plaque.rotation.z = Math.sin(elapsed * 0.02) * plaqueJolt * 0.08;

        if (elapsed > 450) {
          for (const c of cowries) {
            c.vy -= 13.5 * dt;
            c.mesh.position.x += c.vx * dt;
            c.mesh.position.y += c.vy * dt;
            c.mesh.position.z += c.vz * dt;
            c.mesh.rotation.x += c.rx * dt;
            c.mesh.rotation.y += c.ry * dt;
            c.mesh.rotation.z += c.rz * dt;

            // Collide with 3D Devilfronty's plaque
            if (!c.hitPlaque && c.mesh.position.y <= 0.85 && c.mesh.position.y >= 0.05 && Math.abs(c.mesh.position.x) < 2.2) {
              c.hitPlaque = true;
              c.vy = Math.abs(c.vy) * 0.32 + 0.8;
              c.vx += (Math.random() - 0.5) * 2.2;
              c.vz += (Math.random() - 0.5) * 1.2;
              plaqueJolt = 1.0;
              if (sound) sound.playCowrieHit(0.75);
            }

            // Bounds
            c.mesh.position.x = Math.max(-2.1, Math.min(2.1, c.mesh.position.x));
            c.mesh.position.z = Math.max(-1.2, Math.min(1.4, c.mesh.position.z));

            // Floor bounce & settle
            if (c.mesh.position.y <= -1.98) {
              c.mesh.position.y = -1.98;
              if (Math.abs(c.vy) > 1.2 && c.bounces < 2) {
                c.vy = Math.abs(c.vy) * 0.44;
                c.vx *= 0.65;
                c.vz *= 0.65;
                c.bounces++;
                if (sound) sound.playCowrieHit(0.5);
              } else {
                c.vy = 0;
                c.vx *= 0.82;
                c.vz *= 0.82;
                c.rx = 0;
                c.rz = 0;
                c.mesh.rotation.x = c.isOpen ? Math.PI : 0;
                c.mesh.rotation.z = 0;
                if (Math.abs(c.vx) < 0.08) c.settled = true;
              }
            }
          }
        }

        renderer.render(scene, camera);

        const allSettled = elapsed > 1000 && cowries.every((c) => c.settled);
        if (allSettled && !settledAt) settledAt = now;

        if ((settledAt && now - settledAt > 500) || elapsed > 5500) {
          resolve();
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
  }

  initLoadingShowcase() {
    if (!this.loadingCanvas || !THREE || !THREE.GLTFLoader) return;
    const renderer = new THREE.WebGLRenderer({ canvas: this.loadingCanvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(280, 170, false);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 280 / 170, 0.1, 30);
    camera.position.set(0, 1.35, 3.8);
    camera.lookAt(0, 0.35, 0);

    scene.add(new THREE.AmbientLight(0xffe9c4, 0.9));
    const key = new THREE.DirectionalLight(0xfff0d0, 1.3);
    key.position.set(2, 5, 3);
    scene.add(key);
    const warm = new THREE.PointLight(0xffb300, 1.5, 6);
    warm.position.set(0, 0.9, 1.2);
    scene.add(warm);

    const turntable = new THREE.Group();
    scene.add(turntable);

    // Pedestal disc
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.25, 0.16, 32),
      new THREE.MeshStandardMaterial({ color: 0xd4a238, roughness: 0.3, metalness: 0.75 })
    );
    turntable.add(ped);

    const loader = new THREE.GLTFLoader();
    const loadNorm = (path, targetSize, pos) => {
      loader.load(path, (gltf) => {
        const obj = gltf.scene;
        const b = new THREE.Box3().setFromObject(obj);
        const s = new THREE.Vector3();
        b.getSize(s);
        obj.scale.setScalar(targetSize / (Math.max(s.x, s.y, s.z) || 1));
        b.setFromObject(obj);
        const c = new THREE.Vector3();
        b.getCenter(c);
        obj.position.set(pos.x - c.x, pos.y - b.min.y, pos.z - c.z);
        turntable.add(obj);
      }, undefined, () => {});
    };

    loadNorm('assets/models/lotus.glb', 0.85, { x: 0, y: 0.08, z: 0 });
    loadNorm('assets/models/crown.glb', 0.65, { x: 0, y: 0.85, z: 0 });
    loadNorm('assets/models/diya.glb', 0.45, { x: -0.78, y: 0.08, z: 0.25 });
    loadNorm('assets/models/diya.glb', 0.45, { x: 0.78, y: 0.08, z: 0.25 });

    const renderLoop = () => {
      if (this.disposed) return;
      turntable.rotation.y += 0.015;
      renderer.render(scene, camera);
      requestAnimationFrame(renderLoop);
    };
    renderLoop();
  }

  dispose() {
    this.disposed = true;
    if (this.splashState && this.splashState.renderer) {
      this.splashState.renderer.dispose();
    }
  }
}

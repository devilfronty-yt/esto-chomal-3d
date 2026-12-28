import { PLAYER_DEFS, POWER_TILES, SAFE_KEYS, cellKey, getPlayerCoord } from './game-logic.js';
import { sound } from './audio.js';
import { CritterSystem } from './critters-3d.js';

const THREE = window.THREE;

export class Scene3D {
  constructor(canvas, onTokenTap, onThaliTap, onCritterShoo) {
    this.canvas = canvas;
    this.onTokenTap = onTokenTap;
    this.onThaliTap = onThaliTap;
    this.onCritterShoo = onCritterShoo;
    this.tokenMeshes = new Map(); // `${playerId}-${tokenId}` -> Group
    this.badgeSprites = new Map(); // playerId -> THREE.Sprite
    this.turnLightBars = new Map(); // playerId -> Mesh
    this.activeTurnId = 0;
    this.cowries = [];
    this.particles = [];
    this.bombState = null;
    this.highlightedKeys = new Set();
    this.shakeTime = 0;

    // Top-down 2D-style overhead angle while preserving 3D depth & shadows
    this.orbitYaw = 0;
    this.orbitPitch = 1.44;
    this.targetYaw = 0;
    this.targetPitch = 1.44;

    this.initRenderer();
    this.initLights();
    this.buildBoard();
    this.critters = new CritterSystem(this.boardGroup, sound, (crit, count) => {
      this.spawnBurst(Math.round(crit.mesh.position.x) + 2, Math.round(crit.mesh.position.z) + 2, 0xffe082);
      if (this.onCritterShoo) this.onCritterShoo(crit.def.type, count);
    });
    this.buildCowrieTray();
    this.preloadBombModel();
    this.preloadCenterLotus();
    this.preloadPawnModel();
    this.preloadCrownAndShield();
    this.initInput();
    this.animate();
  }

  preloadCrownAndShield() {
    this.winnerCrown = null;
    this.shieldTemplate = null;
    if (!THREE.GLTFLoader) return;
    const loader = new THREE.GLTFLoader();

    loader.load('assets/models/crown.glb', (gltf) => {
      const obj = gltf.scene;
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      obj.scale.setScalar(0.68 / maxDim);
      box.setFromObject(obj);
      const center = new THREE.Vector3();
      box.getCenter(center);
      obj.position.set(-center.x, -box.min.y, -center.z);
      obj.traverse((c) => { if (c.isMesh) c.castShadow = true; });
      const holder = new THREE.Group();
      holder.add(obj);
      holder.visible = false;
      this.boardGroup.add(holder);
      this.winnerCrown = holder;
    }, undefined, () => {});

    loader.load('assets/models/shield.glb', (gltf) => {
      const obj = gltf.scene;
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      obj.scale.setScalar(0.28 / maxDim);
      box.setFromObject(obj);
      const center = new THREE.Vector3();
      box.getCenter(center);
      obj.position.set(-center.x, -box.min.y, -center.z);
      this.shieldTemplate = obj;
    }, undefined, () => {});
  }

  preloadCenterLotus() {
    this.centerLotusMesh = null;
    if (!THREE.GLTFLoader) return;
    const loader = new THREE.GLTFLoader();
    loader.load('assets/models/lotus.glb', (gltf) => {
      const obj = gltf.scene;
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      obj.scale.setScalar(0.86 / maxDim);

      box.setFromObject(obj);
      const center = new THREE.Vector3();
      box.getCenter(center);
      obj.position.set(-center.x, -box.min.y + 0.05, -center.z);
      obj.traverse((c) => {
        if (c.isMesh) c.castShadow = true;
      });

      const holder = new THREE.Group();
      holder.add(obj);
      holder.position.set(0, 0.02, 0);
      this.boardGroup.add(holder);
      this.centerLotusMesh = holder;
    }, undefined, () => {});
  }

  preloadPawnModel() {
    this.pawnTemplate = null;
    if (!THREE.GLTFLoader) return;
    const loader = new THREE.GLTFLoader();
    loader.load('assets/models/pawn.glb', (gltf) => {
      const obj = gltf.scene;
      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      box.getSize(size);
      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      obj.scale.setScalar(0.46 / maxDim);

      box.setFromObject(obj);
      const center = new THREE.Vector3();
      box.getCenter(center);
      obj.position.set(-center.x, -box.min.y + 0.08, -center.z);
      this.pawnTemplate = obj;

      // Upgrade any already-created tokens to the 3D Sketchfab pawn
      for (const group of this.tokenMeshes.values()) {
        const oldBody = group.getObjectByName('tokenVisual');
        if (oldBody) {
          const colorHex = group.userData.colorHex || 0xd92b2b;
          group.remove(oldBody);
          const newVisual = this.buildPawnVisual(colorHex);
          group.add(newVisual);
        }
      }
    }, undefined, () => {});
  }

  preloadBombModel() {
    this.fbxBombTemplate = null;
    if (!THREE.FBXLoader) return;
    const texLoader = new THREE.TextureLoader();
    const bombTex = texLoader.load('assets/bomb/Material.png');
    const loader = new THREE.FBXLoader();
    loader.load(
      'assets/bomb/atombomb.fbx',
      (obj) => {
        const box = new THREE.Box3().setFromObject(obj);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 2.8 / maxDim;
        obj.scale.setScalar(scale);

        // Center horizontally and sit bottom at y = 0
        box.setFromObject(obj);
        const center = new THREE.Vector3();
        box.getCenter(center);
        obj.position.set(-center.x, -box.min.y, -center.z);

        obj.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.material = new THREE.MeshStandardMaterial({
              map: bombTex,
              roughness: 0.55,
              metalness: 0.1
            });
          }
        });

        const wrapper = new THREE.Group();
        wrapper.add(obj);
        this.fbxBombTemplate = wrapper;
      },
      undefined,
      () => {}
    );
  }

  initRenderer() {
    this.scene = new THREE.Scene();
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.initStudioEnvironment();

    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    this.renderer.setSize(w, h, false);
    this.updateCameraPos();

    window.addEventListener('resize', () => {
      const nw = this.canvas.clientWidth || window.innerWidth;
      const nh = this.canvas.clientHeight || window.innerHeight;
      this.camera.aspect = nw / nh;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(nw, nh, false);
    });
  }

  initLights() {
    const ambient = new THREE.AmbientLight(0xffe9c4, 0.75);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff0d4, 1.15);
    keyLight.position.set(4.5, 9.5, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 22;
    const d = 5.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    this.scene.add(keyLight);

    const rimLight = new THREE.PointLight(0xffb84d, 0.45, 18);
    rimLight.position.set(-4, 4, -4);
    this.scene.add(rimLight);
  }

  initStudioEnvironment() {
    if (!THREE.PMREMGenerator) return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x231910);
    const panels = [
      { pos: [-7, 7, -6], size: [6, 3, 0.2], col: 0xfff5e0, intensity: 0.85 },
      { pos: [7, 6, 5], size: [4, 4, 0.2], col: 0xffe0a3, intensity: 0.65 }
    ];
    for (const p of panels) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2]),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(p.col).multiplyScalar(p.intensity) })
      );
      m.position.set(p.pos[0], p.pos[1], p.pos[2]);
      envScene.add(m);
    }
    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
  }

  createWoodTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#4a200a';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 160; i++) {
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(28, 10, 2, 0.25)' : 'rgba(130, 62, 22, 0.18)';
      ctx.lineWidth = 1 + Math.random() * 3;
      ctx.beginPath();
      const y = Math.random() * 512;
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(170, y + (Math.random() - 0.5) * 18, 340, y + (Math.random() - 0.5) * 18, 512, y);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  getTileArrow(r, c) {
    // Outer ring (Anti-Clockwise)
    const outerArrows = {
      '4,3': '→', '4,4': '↑', '3,4': '↑',
      '1,4': '↑', '0,4': '←', '0,3': '←',
      '0,1': '←', '0,0': '↓', '1,0': '↓',
      '3,0': '↓', '4,0': '→', '4,1': '↑'
    };
    // Inner ring (Clockwise)
    const innerArrows = {
      '3,1': '↑', '2,1': '↑', '1,1': '→',
      '1,2': '→', '1,3': '↓', '2,3': '↓',
      '3,3': '←', '3,2': '←'
    };
    const k = cellKey(r, c);
    return outerArrows[k] || innerArrows[k] || null;
  }

  drawWoodGrain(ctx, w, h, baseHex, darkHex) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 42; i++) {
      ctx.strokeStyle = i % 2 === 0 ? darkHex : 'rgba(145, 62, 18, 0.22)';
      ctx.lineWidth = 1.5 + Math.random() * 3;
      const y = (i / 42) * h + (Math.random() - 0.5) * 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.33, y + (Math.random() - 0.5) * 6, w * 0.66, y + (Math.random() - 0.5) * 6, w, y);
      ctx.stroke();
    }
  }

  drawGoldArrow(ctx, dir) {
    ctx.save();
    ctx.translate(128, 128);
    const angles = { '→': 0, '↓': Math.PI / 2, '←': Math.PI, '↑': -Math.PI / 2 };
    ctx.rotate(angles[dir] || 0);

    // Drop shadow
    ctx.fillStyle = 'rgba(20, 6, 1, 0.65)';
    ctx.beginPath();
    ctx.moveTo(-42, -7);
    ctx.lineTo(12, -7);
    ctx.lineTo(12, -22);
    ctx.lineTo(46, 2);
    ctx.lineTo(12, 26);
    ctx.lineTo(12, 11);
    ctx.lineTo(-42, 11);
    ctx.closePath();
    ctx.fill();

    // Metallic Gold Gradient
    const grad = ctx.createLinearGradient(-40, -24, 40, 24);
    grad.addColorStop(0, '#fff2a6');
    grad.addColorStop(0.5, '#e8b339');
    grad.addColorStop(1, '#9e6610');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-44, -9);
    ctx.lineTo(10, -9);
    ctx.lineTo(10, -24);
    ctx.lineTo(44, 0);
    ctx.lineTo(10, 24);
    ctx.lineTo(10, 9);
    ctx.lineTo(-44, 9);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#734505';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  createTileTexture(r, c, showPower) {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext('2d');
    const key = cellKey(r, c);
    const isCenter = r === 2 && c === 2;
    const isSafe = SAFE_KEYS.has(key) && !isCenter;

    if (isCenter) {
      const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 130);
      grad.addColorStop(0, '#fff3b0');
      grad.addColorStop(0.45, '#e6a825');
      grad.addColorStop(1, '#6e3208');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 256, 256);
    } else {
      this.drawWoodGrain(ctx, 256, 256, '#5c2009', 'rgba(28, 7, 1, 0.34)');
    }

    // Outer beveled brass frame
    const bGrad = ctx.createLinearGradient(0, 0, 256, 256);
    bGrad.addColorStop(0, '#ffe38c');
    bGrad.addColorStop(0.5, '#c98e23');
    bGrad.addColorStop(1, '#8a550a');
    ctx.strokeStyle = bGrad;
    ctx.lineWidth = 12;
    ctx.strokeRect(6, 6, 244, 244);

    // Subtle inner dark groove
    ctx.strokeStyle = 'rgba(25, 6, 1, 0.7)';
    ctx.lineWidth = 3;
    ctx.strokeRect(14, 14, 228, 228);

    // Safe Cross (Chokdi) matching reference image
    if (isSafe) {
      const homePalette = {
        '4,2': { main: '#e62e2e', light: '#ff7070', dark: '#7a0c0c' },
        '2,4': { main: '#22c55e', light: '#86efac', dark: '#0f5e2c' },
        '0,2': { main: '#facc15', light: '#fef08a', dark: '#855805' },
        '2,0': { main: '#2589f5', light: '#7dc3ff', dark: '#0c3b7a' }
      };
      const pal = homePalette[key];

      // Colored inner glow frame
      ctx.strokeStyle = pal.main;
      ctx.lineWidth = 8;
      ctx.strokeRect(24, 24, 208, 208);

      // Shadow X
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 26;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(60, 62); ctx.lineTo(198, 200);
      ctx.moveTo(198, 62); ctx.lineTo(60, 200);
      ctx.stroke();

      // Main 3D X
      const xGrad = ctx.createLinearGradient(56, 56, 200, 200);
      xGrad.addColorStop(0, pal.light);
      xGrad.addColorStop(0.5, pal.main);
      xGrad.addColorStop(1, pal.dark);
      ctx.strokeStyle = xGrad;
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.moveTo(58, 58); ctx.lineTo(198, 198);
      ctx.moveTo(198, 58); ctx.lineTo(58, 198);
      ctx.stroke();
    } else if (isCenter) {
      // Glowing Golden Lotus
      ctx.shadowColor = '#fff7cc';
      ctx.shadowBlur = 18;
      ctx.font = '126px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🪷', 128, 134);
      ctx.shadowBlur = 0;
    } else {
      const arrow = this.getTileArrow(r, c);
      if (arrow) this.drawGoldArrow(ctx, arrow);
    }

    // Subtle corner Power Tile badge (keeps wood & arrow clean)
    if (showPower && POWER_TILES[key]) {
      ctx.font = 'bold 42px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(POWER_TILES[key] === 'shield' ? '🛡️' : '⚡', 206, 50);
    }

    return new THREE.CanvasTexture(cv);
  }

  createRoyalMatTexture() {
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 512;
    const ctx = cv.getContext('2d');

    // Deep Royal Crimson-Maroon Velvet base
    const bg = ctx.createRadialGradient(256, 256, 80, 256, 256, 265);
    bg.addColorStop(0, '#5a1414');
    bg.addColorStop(0.65, '#3b0c0c');
    bg.addColorStop(1, '#1f0606');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle fabric weave
    ctx.strokeStyle = 'rgba(255, 215, 130, 0.04)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 512; i += 8) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
    }

    // Gold-Zari Outer Border & Corner Mandalas
    ctx.strokeStyle = '#d4a238';
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, 484, 484);
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.65)';
    ctx.lineWidth = 3;
    ctx.strokeRect(26, 26, 460, 460);

    // Decorative Zari corner flourishes
    [[34, 34], [478, 34], [34, 478], [478, 478]].forEach(([cx, cy]) => {
      ctx.strokeStyle = 'rgba(255, 213, 79, 0.7)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 22, 0, Math.PI * 2);
      ctx.stroke();
    });

    return new THREE.CanvasTexture(cv);
  }

  setViewerSeat(seatId) {
    const angles = { 0: 0, 1: -Math.PI / 2, 2: Math.PI, 3: Math.PI / 2 };
    this.boardGroup.rotation.y = angles[seatId] ?? 0;
  }

  buildBoard() {
    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);

    // Royal Velvet & Gold-Zari Table Mat beneath the board
    const matGeo = new THREE.BoxGeometry(8.1, 0.12, 8.1);
    const matTex = this.createRoyalMatTexture();
    const matMaterial = new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.78, metalness: 0.12 });
    const royalMat = new THREE.Mesh(matGeo, matMaterial);
    royalMat.position.y = -0.44;
    royalMat.receiveShadow = true;
    this.boardGroup.add(royalMat);

    // Place 4 Glowing 3D Diyas at the corners of the Royal Mat
    if (THREE.GLTFLoader) {
      const loader = new THREE.GLTFLoader();
      loader.load('assets/models/diya.glb', (gltf) => {
        const tmpl = gltf.scene;
        const b = new THREE.Box3().setFromObject(tmpl);
        const s = new THREE.Vector3();
        b.getSize(s);
        tmpl.scale.setScalar(0.55 / (Math.max(s.x, s.y, s.z) || 1));
        b.setFromObject(tmpl);
        const c = new THREE.Vector3();
        b.getCenter(c);
        tmpl.position.set(-c.x, -b.min.y, -c.z);

        [[-3.52, -3.52], [3.52, -3.52], [-3.52, 3.52], [3.52, 3.52]].forEach(([dx, dz]) => {
          const holder = new THREE.Group();
          holder.add(tmpl.clone());
          holder.position.set(dx, -0.38, dz);
          // Warm flame glow point
          const flame = new THREE.Mesh(
            new THREE.SphereGeometry(0.06, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0xffd54f })
          );
          flame.position.set(0, 0.24, 0);
          holder.add(flame);
          this.boardGroup.add(holder);
        });
      }, undefined, () => {});
    }

    const legacyBoardMeshes = [];
    const woodTex = this.createWoodTexture();
    // Outer Rosewood Base (fallback while Sculta GLB loads)
    const baseGeo = new THREE.BoxGeometry(6.1, 0.42, 6.1);
    const baseMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.55, metalness: 0.1 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = -0.22;
    base.receiveShadow = true;
    this.boardGroup.add(base);
    legacyBoardMeshes.push(base);

    // Brass Rim
    const rimGeo = new THREE.BoxGeometry(6.24, 0.24, 6.24);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd4a238, roughness: 0.3, metalness: 0.75 });
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.y = -0.28;
    this.boardGroup.add(rim);
    legacyBoardMeshes.push(rim);

    // 4 Brass Corner Studs for royal finish
    const studGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.08, 16);
    [[-2.92, -2.92], [2.92, -2.92], [-2.92, 2.92], [2.92, 2.92]].forEach(([sx, sz]) => {
      const stud = new THREE.Mesh(studGeo, rimMat);
      stud.position.set(sx, 0.02, sz);
      this.boardGroup.add(stud);
      legacyBoardMeshes.push(stud);
    });

    // Load Sculta 3D Royal Rosewood & Gold 5x5 Board + Crystal Crown Pawns
    if (THREE.GLTFLoader) {
      const gltfLoader = new THREE.GLTFLoader();
      gltfLoader.load('assets/models/isto_board_3d.glb', (gltf) => {
        const root = gltf.scene;
        root.scale.setScalar(1.12);
        root.position.y = -0.34;
        root.traverse((obj) => {
          if (!obj.isMesh) return;
          obj.castShadow = true;
          obj.receiveShadow = true;
          const mName = obj.material ? obj.material.name : '';
          const col = obj.material && obj.material.color ? obj.material.color.clone() : new THREE.Color(0xffffff);
          if (mName === 'brushed_gold' || mName === 'center_gold') {
            obj.material = new THREE.MeshStandardMaterial({
              color: 0xd4a53a, metalness: 0.62, roughness: 0.26, envMapIntensity: 0.85
            });
          } else if (mName.startsWith('home_') || mName === 'crystal_lotus') {
            obj.material = new THREE.MeshPhysicalMaterial({
              color: col, roughness: 0.12, metalness: 0.05, clearcoat: 0.75, clearcoatRoughness: 0.08, envMapIntensity: 0.7
            });
          } else {
            obj.material = new THREE.MeshStandardMaterial({
              color: col, roughness: 0.42, metalness: 0.06, envMapIntensity: 0.55
            });
          }
        });
        this.boardGroup.add(root);
        legacyBoardMeshes.forEach((m) => { m.visible = false; });
      });

      gltfLoader.load('assets/models/isto_pawn_3d.glb', (gltf) => {
        this.glassPawnTemplate = gltf.scene;
        for (const grp of this.tokenMeshes.values()) {
          if (grp.userData && grp.userData.colorHex !== undefined) {
            const old = grp.getObjectByName('tokenVisual');
            if (old) grp.remove(old);
            grp.add(this.buildPawnVisual(grp.userData.colorHex));
          }
        }
      });
    }

    // 4 Side Turn-Indicator Light Bars (Bottom=0 Red, Right=1 Green, Top=2 Yellow, Left=3 Blue)
    const sideConfigs = [
      { id: 0, x: 0, z: 3.16, w: 5.8, d: 0.14, color: PLAYER_DEFS[0].threeColor },
      { id: 1, x: 3.16, z: 0, w: 0.14, d: 5.8, color: PLAYER_DEFS[1].threeColor },
      { id: 2, x: 0, z: -3.16, w: 5.8, d: 0.14, color: PLAYER_DEFS[2].threeColor },
      { id: 3, x: -3.16, z: 0, w: 0.14, d: 5.8, color: PLAYER_DEFS[3].threeColor }
    ];
    for (const sc of sideConfigs) {
      const barGeo = new THREE.BoxGeometry(sc.w, 0.14, sc.d);
      const barMat = new THREE.MeshStandardMaterial({
        color: 0x3b1b0a,
        emissive: sc.color,
        emissiveIntensity: 0.05,
        roughness: 0.25
      });
      const bar = new THREE.Mesh(barGeo, barMat);
      bar.position.set(sc.x, 0.02, sc.z);
      this.boardGroup.add(bar);
      this.turnLightBars.set(sc.id, { mesh: bar, color: sc.color });
    }

    this.turnPointLight = new THREE.PointLight(0xd92b2b, 0, 5.5);
    this.turnPointLight.position.set(0, 0.9, 3.16);
    this.boardGroup.add(this.turnPointLight);

    // 5x5 Tiles
    this.tileMeshes = [];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const tex = this.createTileTexture(r, c, true);
        const geo = new THREE.BoxGeometry(1.06, 0.08, 1.06);
        const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.12 });
        const tile = new THREE.Mesh(geo, mat);
        tile.position.set(c - 2, 0.01, r - 2);
        tile.position.x *= 1.12;
        tile.position.z *= 1.12;
        tile.receiveShadow = true;
        tile.userData = { r, c };
        this.boardGroup.add(tile);
        this.tileMeshes.push(tile);
      }
    }
  }

  refreshPowerTiles(showPower) {
    for (const tile of this.tileMeshes) {
      const { r, c } = tile.userData;
      if (POWER_TILES[cellKey(r, c)]) {
        tile.material.map = this.createTileTexture(r, c, showPower);
        tile.material.needsUpdate = true;
      }
    }
  }

  createCowrieTextures() {
    // 1. Glossy mottled ivory/caramel dorsal shell texture
    const dCanvas = document.createElement('canvas');
    dCanvas.width = 256;
    dCanvas.height = 256;
    const dCtx = dCanvas.getContext('2d');
    const grad = dCtx.createRadialGradient(128, 128, 20, 128, 128, 130);
    grad.addColorStop(0, '#fffdf7');
    grad.addColorStop(0.65, '#f5ebd6');
    grad.addColorStop(1, '#d8be94');
    dCtx.fillStyle = grad;
    dCtx.fillRect(0, 0, 256, 256);

    // Subtle natural shell spots / bands
    for (let i = 0; i < 28; i++) {
      dCtx.fillStyle = `rgba(176, 130, 74, ${0.06 + Math.random() * 0.1})`;
      dCtx.beginPath();
      dCtx.ellipse(
        30 + Math.random() * 196,
        30 + Math.random() * 196,
        6 + Math.random() * 18,
        4 + Math.random() * 10,
        Math.random() * Math.PI,
        0,
        Math.PI * 2
      );
      dCtx.fill();
    }

    // 2. Ventral serrated mouth texture (ivory lips + toothed dark slit)
    const vCanvas = document.createElement('canvas');
    vCanvas.width = 256;
    vCanvas.height = 256;
    const vCtx = vCanvas.getContext('2d');
    vCtx.fillStyle = '#f4ead5';
    vCtx.fillRect(0, 0, 256, 256);

    // Subtle outer rim shading
    const vGrad = vCtx.createRadialGradient(128, 128, 35, 128, 128, 128);
    vGrad.addColorStop(0, 'rgba(255,252,244,0)');
    vGrad.addColorStop(1, 'rgba(175,140,95,0.45)');
    vCtx.fillStyle = vGrad;
    vCtx.fillRect(0, 0, 256, 256);

    // Dark interior slit
    vCtx.fillStyle = '#240e04';
    vCtx.beginPath();
    vCtx.ellipse(128, 128, 22, 92, 0, 0, Math.PI * 2);
    vCtx.fill();

    // Serrated ivory teeth along both lips
    vCtx.strokeStyle = '#fff9ec';
    vCtx.lineWidth = 4.5;
    vCtx.lineCap = 'round';
    for (let y = 46; y <= 210; y += 12) {
      const distFromMid = Math.abs(y - 128) / 92;
      const halfGap = 16 * Math.sqrt(Math.max(0.1, 1 - distFromMid * distFromMid));
      // Left teeth
      vCtx.beginPath();
      vCtx.moveTo(128 - halfGap - 16, y);
      vCtx.lineTo(128 - halfGap + 4, y);
      vCtx.stroke();
      // Right teeth
      vCtx.beginPath();
      vCtx.moveTo(128 + halfGap + 16, y);
      vCtx.lineTo(128 + halfGap - 4, y);
      vCtx.stroke();
    }

    return {
      dorsal: new THREE.CanvasTexture(dCanvas),
      ventral: new THREE.CanvasTexture(vCanvas)
    };
  }

  createCowrieMesh(textures) {
    const shell = new THREE.Group();

    // Sculpted dorsal dome (flattened at bottom)
    const domeGeo = new THREE.SphereGeometry(0.21, 24, 18);
    const pos = domeGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Taper ends along Z for authentic cowrie shape
      const zNorm = Math.abs(z) / 0.21;
      const taper = 1 - 0.25 * zNorm * zNorm;
      x *= 0.82 * taper;
      z *= 1.32;
      // Flatten underside
      y = y < 0 ? y * 0.28 : y * 0.65;
      pos.setXYZ(i, x, y, z);
    }
    domeGeo.computeVertexNormals();

    const domeMat = new THREE.MeshStandardMaterial({
      map: textures.dorsal,
      roughness: 0.16,
      metalness: 0.04
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.castShadow = true;
    shell.add(dome);

    // Ventral underside plate with serrated mouth texture
    const mouthGeo = new THREE.CircleGeometry(0.20, 24);
    mouthGeo.scale(0.80, 1.28, 1);
    const mouthMat = new THREE.MeshStandardMaterial({
      map: textures.ventral,
      roughness: 0.32,
      metalness: 0.02
    });
    const mouth = new THREE.Mesh(mouthGeo, mouthMat);
    mouth.rotation.x = Math.PI / 2; // faces -Y by default; when shell flips Math.PI, faces +Y (UP!)
    mouth.position.y = -0.059;
    shell.add(mouth);

    return shell;
  }

  buildCowrieTray() {
    // 4 Realistic 3D Cowrie Shells thrown directly onto the Rosewood board
    const cowrieGroup = new THREE.Group();
    this.scene.add(cowrieGroup);

    const textures = this.createCowrieTextures();
    for (let i = 0; i < 4; i++) {
      const shell = this.createCowrieMesh(textures);
      shell.visible = false;
      cowrieGroup.add(shell);

      this.cowries.push({
        mesh: shell,
        vy: 0,
        vx: 0,
        vz: 0,
        rx: 0,
        rz: 0,
        targetFaceOpen: true,
        animating: false
      });
    }
  }

  hideCowries() {
    for (const c of this.cowries) {
      c.mesh.visible = false;
      c.animating = false;
    }
  }

  cellToWorld(r, c) {
    return { x: (c - 2) * 1.12, z: (r - 2) * 1.12 };
  }

  syncTokens(game) {
    // Remove old tokens
    for (const m of this.tokenMeshes.values()) {
      this.boardGroup.remove(m);
    }
    this.tokenMeshes.clear();

    for (const p of game.players) {
      const pDef = PLAYER_DEFS[p.id];
      for (const tok of p.tokens) {
        const g = this.createTokenMesh(pDef.threeColor);
        g.userData = { playerId: p.id, tokenId: tok.id };
        this.boardGroup.add(g);
        this.tokenMeshes.set(`${p.id}-${tok.id}`, g);
      }
    }
    this.updateTokenPositions(game);
  }

  buildPawnVisual(colorHex) {
    if (this.glassPawnTemplate) {
      const clone = this.glassPawnTemplate.clone(true);
      clone.scale.setScalar(1.08);
      clone.traverse((c) => {
        if (!c.isMesh) return;
        c.castShadow = true;
        const mName = c.material ? c.material.name : '';
        if (mName === 'glass_body') {
          c.material = new THREE.MeshPhysicalMaterial({
            color: colorHex, roughness: 0.10, metalness: 0.04, clearcoat: 0.65, clearcoatRoughness: 0.10, envMapIntensity: 0.65
          });
        } else if (mName === 'brushed_gold') {
          c.material = new THREE.MeshStandardMaterial({
            color: 0xd4a53a, metalness: 0.62, roughness: 0.26, envMapIntensity: 0.80
          });
        } else {
          c.material = new THREE.MeshStandardMaterial({
            color: 0x1a1512, metalness: 0.18, roughness: 0.36, envMapIntensity: 0.50
          });
        }
      });
      clone.name = 'tokenVisual';
      return clone;
    }
    const mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.28, metalness: 0.16 });
    if (this.pawnTemplate) {
      const clone = this.pawnTemplate.clone();
      clone.traverse((c) => {
        if (c.isMesh) {
          c.castShadow = true;
          c.material = mat;
        }
      });
      clone.name = 'tokenVisual';
      return clone;
    }
    const visual = new THREE.Group();
    const bodyGeo = new THREE.CylinderGeometry(0.11, 0.16, 0.26, 20);
    const body = new THREE.Mesh(bodyGeo, mat);
    body.position.y = 0.23;
    body.castShadow = true;
    visual.add(body);

    const headGeo = new THREE.SphereGeometry(0.115, 18, 14);
    const head = new THREE.Mesh(headGeo, mat);
    head.position.y = 0.39;
    head.castShadow = true;
    visual.add(head);
    visual.name = 'tokenVisual';
    return visual;
  }

  createTokenMesh(colorHex) {
    const group = new THREE.Group();
    group.userData.colorHex = colorHex;

    // Brass base ring
    const baseGeo = new THREE.CylinderGeometry(0.18, 0.21, 0.07, 20);
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xe6b84c, roughness: 0.3, metalness: 0.75 });
    const base = new THREE.Mesh(baseGeo, brassMat);
    base.position.y = 0.07;
    base.castShadow = true;
    group.add(base);

    group.add(this.buildPawnVisual(colorHex));

    // Selection glow ring (hidden by default)
    const ringGeo = new THREE.RingGeometry(0.22, 0.29, 24);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffe082, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    ring.visible = false;
    ring.name = 'selectRing';
    group.add(ring);

    // Shield protective halo (shown when Masala Shield is active)
    const shieldGeo = new THREE.TorusGeometry(0.24, 0.025, 10, 24);
    shieldGeo.rotateX(Math.PI / 2);
    const shieldMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const shieldRing = new THREE.Mesh(shieldGeo, shieldMat);
    shieldRing.position.y = 0.24;
    shieldRing.visible = false;
    shieldRing.name = 'shieldRing';
    group.add(shieldRing);

    return group;
  }

  setActiveTurnLight(playerId) {
    this.activeTurnId = playerId;
    const posMap = {
      0: { x: 0, z: 3.16 },
      1: { x: 3.16, z: 0 },
      2: { x: 0, z: -3.16 },
      3: { x: -3.16, z: 0 }
    };
    const p = posMap[playerId] || posMap[0];
    this.turnPointLight.color.setHex(PLAYER_DEFS[playerId].threeColor);
    this.turnPointLight.position.set(p.x, 1.0, p.z);
    this.turnPointLight.intensity = 1.6;
  }

  updatePlayerBadges(game, badgeInfos) {
    // Clear old sprites
    for (const sp of this.badgeSprites.values()) {
      this.boardGroup.remove(sp);
      if (sp.material && sp.material.map) sp.material.map.dispose();
      if (sp.material) sp.material.dispose();
    }
    this.badgeSprites.clear();

    // Place each player's plaque cleanly OUTSIDE their own side of the board,
    // rotated so the player sitting on that side reads it straight!
    const homeCoords = {
      0: { x: 0, y: 0.06, z: 3.62, rotZ: 0 },
      1: { x: 3.55, y: 0.06, z: 0, rotZ: Math.PI / 2 },
      2: { x: 0, y: 0.06, z: -3.62, rotZ: Math.PI },
      3: { x: -3.55, y: 0.06, z: 0, rotZ: -Math.PI / 2 }
    };

    for (const info of badgeInfos) {
      const cv = document.createElement('canvas');
      cv.width = 340;
      cv.height = 96;
      const ctx = cv.getContext('2d');

      // Pill background
      ctx.fillStyle = info.active ? 'rgba(58, 22, 5, 0.96)' : 'rgba(28, 11, 3, 0.88)';
      ctx.strokeStyle = info.active ? '#ffe082' : info.hex;
      ctx.lineWidth = info.active ? 6 : 4;
      ctx.beginPath();
      ctx.roundRect(8, 8, 324, 80, 26);
      ctx.fill();
      ctx.stroke();

      // Color dot
      ctx.fillStyle = info.hex;
      ctx.beginPath();
      ctx.arc(42, 48, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Name & Score
      ctx.fillStyle = '#fff8e7';
      ctx.font = 'bold 28px sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${info.shortName}`, 68, 38);

      ctx.fillStyle = '#ffe082';
      ctx.font = 'bold 23px sans-serif';
      ctx.fillText(`🪷 ${info.done}/4  ${info.gateLabel}`, 68, 68);

      const tex = new THREE.CanvasTexture(cv);
      const geo = new THREE.PlaneGeometry(1.85, 0.52);
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
      const plaque = new THREE.Mesh(geo, mat);
      const pos = homeCoords[info.id];
      plaque.position.set(pos.x, pos.y, pos.z);
      plaque.rotation.set(-Math.PI / 2, 0, pos.rotZ);
      this.boardGroup.add(plaque);
      this.badgeSprites.set(info.id, plaque);
    }
  }

  updateTokenPositions(game) {
    // Group tokens by cell to offset stacked tokens neatly
    const cellGroups = new Map();
    for (const p of game.players) {
      for (const tok of p.tokens) {
        const [r, c] = getPlayerCoord(p.id, tok.step);
        const k = cellKey(r, c);
        if (!cellGroups.has(k)) cellGroups.set(k, []);
        cellGroups.get(k).push(tok);
      }
    }

    for (const [k, list] of cellGroups.entries()) {
      const [r, c] = k.split(',').map(Number);
      const center = this.cellToWorld(r, c);
      const count = list.length;
      list.forEach((tok, idx) => {
        const mesh = this.tokenMeshes.get(`${tok.playerId}-${tok.id}`);
        if (!mesh) return;
        let ox = 0;
        let oz = 0;
        if (count > 1) {
          const angle = (idx / count) * Math.PI * 2 + 0.4;
          const radius = count === 2 ? 0.22 : 0.26;
          ox = Math.cos(angle) * radius;
          oz = Math.sin(angle) * radius;
        }
        mesh.position.set(center.x + ox, 0, center.z + oz);
        const scale = count > 2 ? 0.82 : 1.0;
        mesh.scale.setScalar(scale);
        const sRing = mesh.getObjectByName('shieldRing');
        if (sRing) sRing.visible = Boolean(tok.shield);

        // 3D Golden Shield floating badge when Shield is active
        let s3d = mesh.getObjectByName('shield3D');
        if (tok.shield && !s3d && this.shieldTemplate) {
          s3d = this.shieldTemplate.clone();
          s3d.name = 'shield3D';
          s3d.position.set(0.18, 0.48, 0);
          mesh.add(s3d);
        } else if (s3d) {
          s3d.visible = Boolean(tok.shield);
        }
      });
    }

    // Show 3D Golden Crown above 1st-place finisher's Home square
    if (this.winnerCrown) {
      if (game.finishOrder && game.finishOrder.length > 0) {
        const firstId = game.finishOrder[0].id;
        const homeCells = { 0: [4, 2], 1: [2, 4], 2: [0, 2], 3: [2, 0] };
        const [hr, hc] = homeCells[firstId] || [2, 2];
        const pos = this.cellToWorld(hr, hc);
        this.winnerCrown.position.set(pos.x, 0.55, pos.z);
        this.winnerCrown.visible = true;
      } else {
        this.winnerCrown.visible = false;
      }
    }
  }

  setHighlights(playerId, tokenIds) {
    this.highlightedKeys.clear();
    for (const [key, mesh] of this.tokenMeshes.entries()) {
      const ring = mesh.getObjectByName('selectRing');
      const isMatch = tokenIds.some((tid) => key === `${playerId}-${tid}`);
      if (ring) ring.visible = isMatch;
      if (isMatch) this.highlightedKeys.add(key);
    }
  }

  animateCowrieThrow(faces) {
    return new Promise((resolve) => {
      const spots = [
        { x: -1.15, z: 0.65 },
        { x: -0.38, z: -0.75 },
        { x: 0.42, z: 0.72 },
        { x: 1.15, z: -0.62 }
      ];
      this.cowries.forEach((c, i) => {
        const sp = spots[i];
        c.mesh.visible = true;
        c.mesh.position.set(
          sp.x + (Math.random() - 0.5) * 0.35,
          2.6 + Math.random() * 0.5,
          sp.z + (Math.random() - 0.5) * 0.35
        );
        c.vy = 2.2 + Math.random() * 1.1;
        c.vx = (Math.random() - 0.5) * 1.1;
        c.vz = (Math.random() - 0.5) * 1.1;
        c.rx = 14 + Math.random() * 10;
        c.rz = 11 + Math.random() * 9;
        c.targetFaceOpen = faces[i];
        c.animating = true;
      });

      setTimeout(() => {
        this.cowries.forEach((c) => {
          c.animating = false;
          c.mesh.position.y = 0.14;
          c.mesh.rotation.set(c.targetFaceOpen ? Math.PI : 0, (Math.random() - 0.5) * 1.8, 0);
        });
        resolve();
      }, 720);
    });
  }

  animateTokenHop(playerId, tokenId, fromStep, toStep) {
    return new Promise((resolve) => {
      const mesh = this.tokenMeshes.get(`${playerId}-${tokenId}`);
      if (!mesh) return resolve();

      const steps = [];
      for (let s = fromStep + 1; s <= toStep; s++) {
        const [r, c] = getPlayerCoord(playerId, s);
        steps.push(this.cellToWorld(r, c));
      }

      let idx = 0;
      const runStep = () => {
        if (idx >= steps.length) return resolve();
        const start = { x: mesh.position.x, z: mesh.position.z };
        const end = steps[idx];
        const t0 = performance.now();
        const dur = 120;

        const tick = (now) => {
          const p = Math.min(1, (now - t0) / dur);
          mesh.position.x = start.x + (end.x - start.x) * p;
          mesh.position.z = start.z + (end.z - start.z) * p;
          mesh.position.y = Math.sin(p * Math.PI) * 0.45;
          if (p < 1) {
            requestAnimationFrame(tick);
          } else {
            mesh.position.y = 0;
            idx++;
            runStep();
          }
        };
        requestAnimationFrame(tick);
      };
      runStep();
    });
  }

  spawnBurst(r, c, colorHex) {
    const pos = this.cellToWorld(r, c);
    for (let i = 0; i < 14; i++) {
      const geo = new THREE.SphereGeometry(0.05, 6, 6);
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const p = new THREE.Mesh(geo, mat);
      p.position.set(pos.x, 0.25, pos.z);
      this.boardGroup.add(p);
      this.particles.push({
        mesh: p,
        vx: (Math.random() - 0.5) * 3.2,
        vy: 1.5 + Math.random() * 2.5,
        vz: (Math.random() - 0.5) * 3.2,
        life: 1.0
      });
    }
  }

  setRotationLocked(locked) {
    this.rotationLocked = Boolean(locked);
  }

  initInput() {
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let startPos = null;
    let downPos = null;
    let dragging = false;

    this.canvas.addEventListener('pointerdown', (e) => {
      startPos = { x: e.clientX, y: e.clientY };
      downPos = { x: e.clientX, y: e.clientY };
      dragging = true;
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!dragging || !downPos) return;
      const dx = e.clientX - downPos.x;
      const dy = e.clientY - downPos.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        // Also check swipe over a critter to shoo it immediately!
        if (this.critters) {
          const rect = this.canvas.getBoundingClientRect();
          pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointer, this.camera);
          const cHits = raycaster.intersectObjects(this.critters.getHitMeshes(), false);
          if (cHits.length > 0 && this.critters.shooByObject(cHits[0].object, dx, dy)) {
            downPos = { x: e.clientX, y: e.clientY };
            return;
          }
        }
        if (this.rotationLocked) {
          downPos = { x: e.clientX, y: e.clientY };
          return;
        }
        this.targetYaw = Math.max(-0.35, Math.min(0.35, this.targetYaw - dx * 0.004));
        this.targetPitch = Math.max(1.05, Math.min(1.52, this.targetPitch + dy * 0.004));
        downPos = { x: e.clientX, y: e.clientY };
      }
    });

    this.canvas.addEventListener('pointerup', (e) => {
      dragging = false;
      if (!downPos) return;
      const rect = this.canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, this.camera);

      const meshes = [];
      for (const k of this.highlightedKeys) {
        const g = this.tokenMeshes.get(k);
        if (g) meshes.push(...g.children);
      }
      const hits = raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        let obj = hits[0].object;
        while (obj && obj.userData.tokenId === undefined) obj = obj.parent;
        if (obj && obj.userData.tokenId !== undefined) {
          this.onTokenTap(obj.userData.playerId, obj.userData.tokenId);
          downPos = null;
          return;
        }
      }
      // Tap on critter to shoo it away!
      if (this.critters) {
        const swipeDx = startPos ? e.clientX - startPos.x : 0;
        const swipeDy = startPos ? e.clientY - startPos.y : 0;
        const cHits = raycaster.intersectObjects(this.critters.getHitMeshes(), false);
        if (cHits.length > 0) {
          this.critters.shooByObject(cHits[0].object, swipeDx, swipeDy);
        }
      }
      // Tap on Brass Thali to throw cowries!
      if (this.thaliHitMesh && this.onThaliTap) {
        const thaliHits = raycaster.intersectObject(this.thaliHitMesh, false);
        if (thaliHits.length > 0) {
          this.onThaliTap();
        }
      }
      downPos = null;
      startPos = null;
    });
  }

  triggerShake(duration = 0.28) {
    this.shakeTime = duration;
  }

  createSutliTexture() {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#2e7d32';
    ctx.fillRect(0, 0, 256, 256);

    // Criss-cross jute twine wraps
    for (let i = -256; i < 512; i += 22) {
      ctx.strokeStyle = '#a5d6a7';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 256, 256);
      ctx.stroke();

      ctx.strokeStyle = '#1b5e20';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(i + 10, 0);
      ctx.lineTo(i + 266, 256);
      ctx.stroke();

      ctx.strokeStyle = '#81c784';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(i + 256, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
    }
    return new THREE.CanvasTexture(cv);
  }

  play3DSindariBomb(durationMs = 2200) {
    return new Promise((resolve) => {
      if (this.bombState) {
        this.boardGroup.remove(this.bombState.group);
        this.bombState = null;
      }

      // Cinematic 3/4 camera angle so the 3D bomb & burning fuse are clearly visible!
      const prevPitch = this.targetPitch;
      const prevYaw = this.targetYaw;
      this.targetPitch = 0.62;
      this.targetYaw = 0.15;

      const group = new THREE.Group();
      group.position.set(0, 0.2, 0);

      let fuseTopY = 2.15;
      if (this.fbxBombTemplate) {
        const fbxClone = this.fbxBombTemplate.clone();
        group.add(fbxClone);
        const b = new THREE.Box3().setFromObject(fbxClone);
        fuseTopY = Math.max(1.8, b.max.y * 0.92);
      } else {
        // Fallback procedural Green Sutli Atom Bomb (big & bold)
        const bodyGeo = new THREE.CylinderGeometry(0.24, 1.15, 2.0, 16);
        const bodyMat = new THREE.MeshStandardMaterial({
          map: this.createSutliTexture(),
          roughness: 0.75,
          metalness: 0.05
        });
        const body = new THREE.Mesh(bodyGeo, bodyMat);
        body.position.y = 1.0;
        body.castShadow = true;
        group.add(body);

        const baseGeo = new THREE.CylinderGeometry(1.17, 1.18, 0.2, 16);
        const redMat = new THREE.MeshStandardMaterial({ color: 0xc62828, roughness: 0.4 });
        const baseCap = new THREE.Mesh(baseGeo, redMat);
        baseCap.position.y = 0.1;
        group.add(baseCap);

        const topGeo = new THREE.CylinderGeometry(0.27, 0.30, 0.2, 16);
        const goldMat = new THREE.MeshStandardMaterial({ color: 0xe6b84c, roughness: 0.3, metalness: 0.7 });
        const topCap = new THREE.Mesh(topGeo, goldMat);
        topCap.position.y = 2.05;
        group.add(topCap);
      }

      // Curved fuse spark path at top of the bomb
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, fuseTopY, 0),
        new THREE.Vector3(0.32, fuseTopY + 0.55, 0.16),
        new THREE.Vector3(0.65, fuseTopY + 0.48, 0.28)
      );
      if (!this.fbxBombTemplate) {
        const fuseGeo = new THREE.TubeGeometry(curve, 16, 0.045, 8, false);
        const fuseMat = new THREE.MeshStandardMaterial({ color: 0xc89d54, roughness: 0.9 });
        group.add(new THREE.Mesh(fuseGeo, fuseMat));
      }

      // Glowing burning spark ember
      const sparkGeo = new THREE.SphereGeometry(0.14, 12, 12);
      const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffeb3b });
      const spark = new THREE.Mesh(sparkGeo, sparkMat);
      const sparkLight = new THREE.PointLight(0xff9800, 3.0, 6.0);
      spark.add(sparkLight);
      group.add(spark);

      this.boardGroup.add(group);

      this.bombState = {
        group,
        curve,
        spark,
        start: performance.now(),
        duration: durationMs,
        onDone: () => {
          this.boardGroup.remove(group);
          this.bombState = null;
          this.targetPitch = prevPitch;
          this.targetYaw = prevYaw;
          // Huge 3D explosion burst!
          this.triggerShake(0.6);
          const colors = [0xff5722, 0xff9800, 0xffeb3b, 0xffffff, 0x4caf50];
          for (let i = 0; i < 55; i++) {
            const pGeo = new THREE.SphereGeometry(0.07 + Math.random() * 0.07, 6, 6);
            const pMat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length] });
            const p = new THREE.Mesh(pGeo, pMat);
            p.position.set(0, 1.0, 0);
            this.boardGroup.add(p);
            this.particles.push({
              mesh: p,
              vx: (Math.random() - 0.5) * 7.5,
              vy: 2.5 + Math.random() * 6.0,
              vz: (Math.random() - 0.5) * 7.5,
              life: 1.4
            });
          }
          resolve();
        }
      };
    });
  }

  updateCameraPos() {
    const aspect = this.camera ? this.camera.aspect : 0.5;
    const halfFovRad = (42 * Math.PI) / 360;
    const minDistForWidth = 3.82 / (Math.tan(halfFovRad) * Math.min(aspect, 1.0));
    const dist = Math.max(10.6, minDistForWidth);
    let sx = 0;
    let sy = 0;
    if (this.shakeTime > 0) {
      sx = (Math.random() - 0.5) * 0.22;
      sy = (Math.random() - 0.5) * 0.22;
    }
    const x = Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * dist + sx;
    const y = Math.sin(this.orbitPitch) * dist + sy;
    const z = Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * dist;
    this.camera.position.set(x, y, z);
    this.camera.lookAt(0, 0, 0);
  }

  animate() {
    requestAnimationFrame(() => this.animate());

    const dt = 0.016;
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);

    // Smooth camera orbit
    this.orbitYaw += (this.targetYaw - this.orbitYaw) * 0.12;
    this.orbitPitch += (this.targetPitch - this.orbitPitch) * 0.12;
    this.updateCameraPos();
    // Cowrie physics directly on the Rosewood board
    for (const c of this.cowries) {
      if (!c.animating) continue;
      c.vy -= 14.5 * dt;
      c.mesh.position.y += c.vy * dt;
      c.mesh.position.x += c.vx * dt;
      c.mesh.position.z += c.vz * dt;
      c.mesh.rotation.x += c.rx * dt;
      c.mesh.rotation.z += c.rz * dt;
      c.mesh.position.x = Math.max(-1.85, Math.min(1.85, c.mesh.position.x));
      c.mesh.position.z = Math.max(-1.65, Math.min(1.65, c.mesh.position.z));
      if (c.mesh.position.y < 0.14) {
        c.mesh.position.y = 0.14;
        const impact = Math.abs(c.vy);
        if (impact > 0.65) {
          sound.playCowrieHit(Math.min(1, impact / 4.2));
        }
        c.vy = impact * 0.44;
        c.vx *= 0.65;
        c.vz *= 0.65;
      }
    }

    // Highlight pulse + gentle hop on selectable tokens
    const nowMs = performance.now();
    const pulse = 1 + Math.sin(nowMs * 0.008) * 0.16;
    const hoverY = Math.abs(Math.sin(nowMs * 0.006)) * 0.09;
    for (const k of this.highlightedKeys) {
      const g = this.tokenMeshes.get(k);
      if (!g) continue;
      const ring = g.getObjectByName('selectRing');
      if (ring) ring.scale.setScalar(pulse);
      g.position.y = hoverY;
    }

    // Gentle rotation on Center 3D Lotus & Winner 3D Crown
    if (this.centerLotusMesh) {
      this.centerLotusMesh.rotation.y += dt * 0.45;
    }
    if (this.winnerCrown && this.winnerCrown.visible) {
      this.winnerCrown.rotation.y += dt * 1.1;
    }

    if (this.critters) {
      this.critters.update(dt);
    }

    // Active player's side light pulse
    const glow = 1.2 + Math.sin(nowMs * 0.007) * 0.6;
    for (const [pid, entry] of this.turnLightBars.entries()) {
      const isTurn = pid === this.activeTurnId;
      entry.mesh.material.emissiveIntensity = isTurn ? glow : 0.04;
      entry.mesh.material.color.setHex(isTurn ? entry.color : 0x3b1b0a);
    }
    if (this.turnPointLight) {
      this.turnPointLight.intensity = 1.2 + Math.sin(nowMs * 0.007) * 0.55;
    }

    // 3D Sindari Bomb Fuse animation & sparks
    if (this.bombState) {
      const elapsed = nowMs - this.bombState.start;
      const t = Math.min(1, elapsed / this.bombState.duration);
      const pt = this.bombState.curve.getPoint(1 - t);
      this.bombState.spark.position.copy(pt);
      this.bombState.spark.scale.setScalar(0.9 + Math.sin(nowMs * 0.05) * 0.35);
      this.bombState.group.rotation.y += dt * 1.4;
      this.bombState.group.position.x = (Math.random() - 0.5) * 0.04 * t;

      // Emit live sparks from fuse tip
      if (Math.random() < 0.75) {
        const sGeo = new THREE.SphereGeometry(0.035, 5, 5);
        const sMat = new THREE.MeshBasicMaterial({ color: Math.random() < 0.5 ? 0xffeb3b : 0xff5722 });
        const sp = new THREE.Mesh(sGeo, sMat);
        const worldPt = pt.clone().add(this.bombState.group.position);
        sp.position.copy(worldPt);
        this.boardGroup.add(sp);
        this.particles.push({
          mesh: sp,
          vx: (Math.random() - 0.5) * 2.4,
          vy: 1.2 + Math.random() * 2.2,
          vz: (Math.random() - 0.5) * 2.4,
          life: 0.65
        });
      }

      if (t >= 1) {
        this.bombState.onDone();
      }
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.vy -= 8 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.life -= dt * 1.6;
      p.mesh.scale.setScalar(Math.max(0.01, p.life));
      if (p.life <= 0) {
        this.boardGroup.remove(p.mesh);
        this.particles.splice(i, 1);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

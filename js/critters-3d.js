const THREE = window.THREE;

const CRITTER_DEFS = [
  { type: 'frog', path: 'assets/models/critters/frog.glb', size: 0.52, y: -0.36, speed: 0.72, sound: 'frog', fly: false },
  { type: 'butterfly', path: 'assets/models/critters/butterfly.glb', size: 0.48, y: 0.28, speed: 0.85, sound: 'flutter', fly: true },
  { type: 'bee', path: 'assets/models/critters/bee.glb', size: 0.36, y: 0.32, speed: 1.05, sound: 'buzz', fly: true },
  { type: 'dragonfly', path: 'assets/models/critters/dragonfly.glb', size: 0.50, y: 0.30, speed: 1.15, sound: 'buzz', fly: true },
  { type: 'grasshopper', path: 'assets/models/critters/grasshopper.glb', size: 0.46, y: -0.36, speed: 0.65, sound: 'cricket', fly: false }
];

export class CritterSystem {
  constructor(boardGroup, sound, onShooCallback) {
    this.boardGroup = boardGroup;
    this.sound = sound;
    this.onShooCallback = onShooCallback;
    this.templates = new Map();
    this.active = [];
    this.nextSpawnIn = 4.5;
    this.shooCount = 0;
    this.preloadAll();
  }

  preloadAll() {
    if (!THREE || !THREE.GLTFLoader) return;
    const loader = new THREE.GLTFLoader();
    for (const def of CRITTER_DEFS) {
      loader.load(def.path, (gltf) => {
        const obj = gltf.scene;
        const b = new THREE.Box3().setFromObject(obj);
        const s = new THREE.Vector3();
        b.getSize(s);
        const maxDim = Math.max(s.x, s.y, s.z) || 1;
        obj.scale.setScalar(def.size / maxDim);

        b.setFromObject(obj);
        const c = new THREE.Vector3();
        b.getCenter(c);
        obj.position.set(-c.x, -b.min.y, -c.z);
        obj.traverse((ch) => { if (ch.isMesh) ch.castShadow = true; });

        this.templates.set(def.type, {
          def,
          scene: obj,
          animations: gltf.animations || []
        });
      }, undefined, () => {});
    }
  }

  cloneWithSkeleton(tmpl) {
    // Simple clone works for non-skinned or morph/node-animated GLBs;
    // for skinned meshes we re-use or clone hierarchy cleanly
    const wrapper = new THREE.Group();
    const clone = tmpl.scene.clone(true);
    wrapper.add(clone);
    return { wrapper, animRoot: clone };
  }

  spawnRandom() {
    const loadedTypes = Array.from(this.templates.keys());
    if (loadedTypes.length === 0) return;
    const type = loadedTypes[Math.floor(Math.random() * loadedTypes.length)];
    const tmpl = this.templates.get(type);
    const { def, animations } = tmpl;

    const { wrapper, animRoot } = this.cloneWithSkeleton(tmpl);

    // Pick random outer edge of the 8.1 x 8.1 Royal Velvet Mat
    const edge = Math.floor(Math.random() * 4);
    const along = (Math.random() - 0.5) * 6.4;
    let sx = 0, sz = 0, tx = 0, tz = 0;
    if (edge === 0) { sx = along; sz = 4.1; tx = (Math.random() - 0.5) * 5.0; tz = 3.25; }
    else if (edge === 1) { sx = 4.1; sz = along; tx = 3.25; tz = (Math.random() - 0.5) * 5.0; }
    else if (edge === 2) { sx = along; sz = -4.1; tx = (Math.random() - 0.5) * 5.0; tz = -3.25; }
    else { sx = -4.1; sz = along; tx = -3.25; tz = (Math.random() - 0.5) * 5.0; }

    wrapper.position.set(sx, def.y, sz);
    wrapper.userData.critterId = Math.random().toString(36).slice(2);

    const dx = tx - sx;
    const dz = tz - sz;
    const len = Math.hypot(dx, dz) || 1;
    const vx = (dx / len) * def.speed;
    const vz = (dz / len) * def.speed;
    wrapper.rotation.y = Math.atan2(vx, vz);

    let mixer = null;
    if (animations.length > 0) {
      mixer = new THREE.AnimationMixer(animRoot);
      const action = mixer.clipAction(animations[0]);
      action.play();
    }

    this.boardGroup.add(wrapper);
    this.active.push({
      id: wrapper.userData.critterId,
      def,
      mesh: wrapper,
      mixer,
      vx,
      vz,
      state: 'ROAM', // ROAM | FLEE
      age: 0,
      maxAge: 9 + Math.random() * 5,
      phase: Math.random() * Math.PI * 2
    });

    if (this.sound && this.sound.playCritterSound) {
      this.sound.playCritterSound(def.sound);
    }
  }

  getHitMeshes() {
    const out = [];
    for (const c of this.active) {
      if (c.state === 'ROAM') {
        c.mesh.traverse((ch) => { if (ch.isMesh) out.push(ch); });
      }
    }
    return out;
  }

  shooByObject(hitObj, swipeDx = 0, swipeDy = 0) {
    let cur = hitObj;
    while (cur && !cur.userData.critterId) cur = cur.parent;
    if (!cur) return false;
    const crit = this.active.find((c) => c.id === cur.userData.critterId && c.state === 'ROAM');
    if (!crit) return false;

    crit.state = 'FLEE';
    const mag = Math.hypot(swipeDx, swipeDy);
    let fx = crit.mesh.position.x || 1;
    let fz = crit.mesh.position.z || 1;
    if (mag > 8) {
      fx = swipeDx;
      fz = swipeDy;
    }
    const flen = Math.hypot(fx, fz) || 1;
    crit.vx = (fx / flen) * 6.5;
    crit.vz = (fz / flen) * 6.5;
    crit.mesh.rotation.y = Math.atan2(crit.vx, crit.vz);

    this.shooCount++;
    if (this.sound && this.sound.playShoo) this.sound.playShoo();
    if (this.onShooCallback) this.onShooCallback(crit, this.shooCount);
    return true;
  }

  update(dt) {
    this.nextSpawnIn -= dt;
    if (this.nextSpawnIn <= 0) {
      if (this.active.length < 2) {
        this.spawnRandom();
      }
      this.nextSpawnIn = 8 + Math.random() * 8;
    }

    for (let i = this.active.length - 1; i >= 0; i--) {
      const c = this.active[i];
      c.age += dt;
      if (c.mixer) c.mixer.update(dt);

      c.mesh.position.x += c.vx * dt;
      c.mesh.position.z += c.vz * dt;

      if (c.state === 'ROAM') {
        if (c.def.fly) {
          c.mesh.position.y = c.def.y + Math.sin(c.age * 7 + c.phase) * 0.08;
        } else if (c.def.type === 'frog') {
          c.mesh.position.y = c.def.y + Math.abs(Math.sin(c.age * 4.5 + c.phase)) * 0.14;
        }
        // Gently wander if nearing center board so it stays around the royal mat edges
        if (Math.abs(c.mesh.position.x) < 2.9 && Math.abs(c.mesh.position.z) < 2.9) {
          c.vx = -c.vx;
          c.vz = -c.vz;
          c.mesh.rotation.y = Math.atan2(c.vx, c.vz);
        }
        if (c.age > c.maxAge) {
          c.state = 'FLEE';
          const outLen = Math.hypot(c.mesh.position.x, c.mesh.position.z) || 1;
          c.vx = (c.mesh.position.x / outLen) * 3.5;
          c.vz = (c.mesh.position.z / outLen) * 3.5;
          c.mesh.rotation.y = Math.atan2(c.vx, c.vz);
        }
      } else {
        // FLEE upward & outward
        if (c.def.fly) c.mesh.position.y += dt * 2.5;
      }

      if (Math.abs(c.mesh.position.x) > 5.8 || Math.abs(c.mesh.position.z) > 5.8) {
        this.boardGroup.remove(c.mesh);
        this.active.splice(i, 1);
      }
    }
  }
}

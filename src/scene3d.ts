import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import gsap from 'gsap';
import type { WorldId } from './types';

export type CameraFocus = 'hub' | WorldId | 'victory';

interface WorldPalette {
  skyTop: THREE.Color;
  skyBottom: THREE.Color;
  fog: THREE.Color;
  accent: THREE.Color;
}

const PALETTES: Record<'hub' | WorldId, WorldPalette> = {
  hub: {
    skyTop: new THREE.Color('#2248a8'),
    skyBottom: new THREE.Color('#8cd7ff'),
    fog: new THREE.Color('#78c4f4'),
    accent: new THREE.Color('#ffcf5c'),
  },
  maths: {
    skyTop: new THREE.Color('#3b1f7a'),
    skyBottom: new THREE.Color('#f7b267'),
    fog: new THREE.Color('#b885c9'),
    accent: new THREE.Color('#fbbf24'),
  },
  science: {
    skyTop: new THREE.Color('#0c2754'),
    skyBottom: new THREE.Color('#38d9e8'),
    fog: new THREE.Color('#2794b8'),
    accent: new THREE.Color('#22d3ee'),
  },
  geography: {
    skyTop: new THREE.Color('#1358a6'),
    skyBottom: new THREE.Color('#8bf0d8'),
    fog: new THREE.Color('#64d0d8'),
    accent: new THREE.Color('#34d399'),
  },
};

const WORLD_CENTERS: Record<WorldId, THREE.Vector3> = {
  maths: new THREE.Vector3(-8.5, 0, -1.5),
  science: new THREE.Vector3(0, 0.4, -3.5),
  geography: new THREE.Vector3(8.5, 0, -1.5),
};

interface ConfettiPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class Scene3D {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private timer: THREE.Timer;

  private skyUniforms: {
    uTopColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
  };
  private fog: THREE.Fog;
  private accentLight: THREE.PointLight;

  private islandGroups: Record<WorldId, THREE.Group> = {
    maths: new THREE.Group(),
    science: new THREE.Group(),
    geography: new THREE.Group(),
  };

  // Animated hero sub-elements
  private mathsFloatingSymbols: THREE.Object3D[] = [];
  private mathsOrbitRing!: THREE.Group;
  private scienceAtomGroup!: THREE.Group;
  private sciencePlanetsGroup!: THREE.Group;
  private scienceBubbles: { mesh: THREE.Mesh; baseY: number; speed: number; phase: number }[] = [];
  private earthGlobe!: THREE.Mesh;
  private earthClouds!: THREE.Mesh;
  private geoClouds: { group: THREE.Group; angle: number; radius: number; speed: number; y: number }[] = [];
  private starDust!: THREE.Points;

  // Confetti & feedback rings
  private confettiPool: ConfettiPiece[] = [];
  private feedbackRing!: THREE.Mesh;
  private feedbackRingLife = 0;

  // Camera rig
  private currentFocus: CameraFocus = 'hub';
  private camPos = new THREE.Vector3(0, 5.2, 16.5);
  private camTarget = new THREE.Vector3(0, 1.4, -2.0);
  private pointerParallax = new THREE.Vector2(0, 0);
  private pointerTarget = new THREE.Vector2(0, 0);
  private elapsed = 0;
  private paused = false;
  private rafId = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.timer = new THREE.Timer();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog(PALETTES.hub.fog.clone(), 24, 65);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.2, 120);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);

    // Sky dome gradient
    this.skyUniforms = {
      uTopColor: { value: PALETTES.hub.skyTop.clone() },
      uBottomColor: { value: PALETTES.hub.skyBottom.clone() },
    };
    const skyGeo = new THREE.SphereGeometry(75, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uBottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          float t = smoothstep(-0.15, 0.65, h);
          vec3 col = mix(uBottomColor, uTopColor, t);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Pixar-warm lighting setup
    const hemi = new THREE.HemisphereLight(0xdff4ff, 0x5d4b7a, 1.65);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4d8, 2.8);
    sun.position.set(12, 22, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 55;
    sun.shadow.camera.left = -18;
    sun.shadow.camera.right = 18;
    sun.shadow.camera.top = 14;
    sun.shadow.camera.bottom = -14;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const rimLight = new THREE.DirectionalLight(0x8ee8ff, 1.1);
    rimLight.position.set(-14, 8, -12);
    this.scene.add(rimLight);

    this.accentLight = new THREE.PointLight(0xffcf5c, 18, 22, 1.6);
    this.accentLight.position.set(0, 5.5, 2);
    this.scene.add(this.accentLight);

    // Position the 3 world island groups
    (['maths', 'science', 'geography'] as WorldId[]).forEach((id) => {
      const grp = this.islandGroups[id];
      grp.position.copy(WORLD_CENTERS[id]);
      this.scene.add(grp);
    });

    this.buildDynamicWorldDetails();
    this.buildStarDust();
    this.buildFeedbackRing();
    this.loadIslandGLBs();

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost);

    this.rafId = requestAnimationFrame(this.loop);
  }

  private createSymbolBlock(symbol: string, bgHex: string, fgHex: string): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 112, 112);
    ctx.fillStyle = fgHex;
    ctx.font = 'bold 74px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(symbol, 64, 68);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.25,
      metalness: 0.15,
      emissive: new THREE.Color(bgHex),
      emissiveIntensity: 0.22,
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.58), mat);
    mesh.castShadow = true;
    return mesh;
  }

  private buildDynamicWorldDetails(): void {
    // -------------------------------------------------
    // 1. MATHS KINGDOM: Floating symbols & geometric orbit
    // -------------------------------------------------
    const mathsGroup = this.islandGroups.maths;
    const symbols: [string, string, string][] = [
      ['π', '#7c3aed', '#fde047'],
      ['+', '#f59e0b', '#ffffff'],
      ['∑', '#2563eb', '#fef08a'],
      ['∞', '#ec4899', '#ffffff'],
      ['7', '#10b981', '#ffffff'],
      ['%', '#ef4444', '#fef08a'],
    ];
    symbols.forEach(([sym, bg, fg], i) => {
      const block = this.createSymbolBlock(sym, bg, fg);
      const angle = (i / symbols.length) * Math.PI * 2;
      const radius = 2.65;
      block.position.set(
        Math.cos(angle) * radius,
        2.1 + (i % 2) * 0.65,
        Math.sin(angle) * radius
      );
      block.userData = { angle, radius, baseY: block.position.y, phase: i * 1.1 };
      mathsGroup.add(block);
      this.mathsFloatingSymbols.push(block);
    });

    this.mathsOrbitRing = new THREE.Group();
    this.mathsOrbitRing.position.set(0, 3.3, -0.3);
    const knot = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.45, 0.12, 48, 12),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        metalness: 0.7,
        roughness: 0.2,
        emissive: 0xd97706,
        emissiveIntensity: 0.25,
      })
    );
    this.mathsOrbitRing.add(knot);
    mathsGroup.add(this.mathsOrbitRing);

    // -------------------------------------------------
    // 2. SCIENCE EXPLORER: Glowing 3D Atom, Solar System & Flask Bubbles
    // -------------------------------------------------
    const sciGroup = this.islandGroups.science;
    this.scienceAtomGroup = new THREE.Group();
    this.scienceAtomGroup.position.set(0, 2.35, 0);

    const nucleus = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 20, 20),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x06b6d4,
        emissiveIntensity: 0.85,
        roughness: 0.15,
      })
    );
    this.scienceAtomGroup.add(nucleus);

    const ringColors = [0x22d3ee, 0xf472b6, 0x4ade80];
    ringColors.forEach((col, i) => {
      const orbitPivot = new THREE.Group();
      orbitPivot.rotation.set(i * 1.05, i * 0.7, i * 0.5);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1.05, 0.032, 10, 48),
        new THREE.MeshStandardMaterial({
          color: col,
          emissive: col,
          emissiveIntensity: 0.65,
          roughness: 0.2,
        })
      );
      orbitPivot.add(ring);

      const electron = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 14, 14),
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: col,
          emissiveIntensity: 1.2,
        })
      );
      electron.position.set(1.05, 0, 0);
      orbitPivot.add(electron);
      orbitPivot.userData = { speed: 1.4 + i * 0.45 };
      this.scienceAtomGroup.add(orbitPivot);
    });
    sciGroup.add(this.scienceAtomGroup);

    // Miniature Orbiting Solar System above lab
    this.sciencePlanetsGroup = new THREE.Group();
    this.sciencePlanetsGroup.position.set(0, 3.8, -0.5);
    const miniSun = new THREE.Mesh(
      new THREE.SphereGeometry(0.34, 20, 20),
      new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.1,
      })
    );
    this.sciencePlanetsGroup.add(miniSun);

    const saturnPivot = new THREE.Group();
    const saturn = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 18, 18),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.45 })
    );
    saturn.position.set(1.75, 0.15, 0);
    const saturnRing = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.52, 28),
      new THREE.MeshStandardMaterial({
        color: 0xfde68a,
        side: THREE.DoubleSide,
        roughness: 0.5,
      })
    );
    saturnRing.rotation.x = Math.PI * 0.4;
    saturn.add(saturnRing);
    saturnPivot.add(saturn);
    this.sciencePlanetsGroup.add(saturnPivot);

    const bluePlanet = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 16, 16),
      new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.4 })
    );
    bluePlanet.position.set(-1.25, -0.1, 0.7);
    this.sciencePlanetsGroup.add(bluePlanet);
    sciGroup.add(this.sciencePlanetsGroup);

    // Rising bubbles above flasks
    const bubbleMat = new THREE.MeshStandardMaterial({
      color: 0x86efac,
      emissive: 0x22c55e,
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.85,
    });
    for (let i = 0; i < 6; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.08 + (i % 3) * 0.03, 10, 10), bubbleMat);
      b.position.set(1.4 + (i % 2) * 0.35, 1.2 + i * 0.28, -0.1 + (i % 3) * 0.15);
      sciGroup.add(b);
      this.scienceBubbles.push({
        mesh: b,
        baseY: 1.25,
        speed: 0.65 + i * 0.12,
        phase: i * 0.9,
      });
    }

    // -------------------------------------------------
    // 3. GEOGRAPHY EXPLORER: Spinning 3D Earth Globe & Fluffy Clouds
    // -------------------------------------------------
    const geoGroup = this.islandGroups.geography;
    const texLoader = new THREE.TextureLoader();
    const earthTex = texLoader.load('assets/textures/earth_globe.jpg');
    earthTex.colorSpace = THREE.SRGBColorSpace;

    this.earthGlobe = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 32, 24),
      new THREE.MeshStandardMaterial({
        map: earthTex,
        roughness: 0.42,
        metalness: 0.05,
      })
    );
    this.earthGlobe.position.set(0, 1.7, 0);
    this.earthGlobe.castShadow = true;
    geoGroup.add(this.earthGlobe);

    this.earthClouds = new THREE.Mesh(
      new THREE.SphereGeometry(0.99, 24, 18),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.22,
        roughness: 0.9,
      })
    );
    this.earthClouds.position.copy(this.earthGlobe.position);
    geoGroup.add(this.earthClouds);

    // Stylized Pixar clouds drifting around Geography island
    const cloudMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      emissive: 0xdbeafe,
      emissiveIntensity: 0.12,
    });
    for (let i = 0; i < 4; i++) {
      const cg = new THREE.Group();
      const puffs = [
        [0, 0, 0, 0.34],
        [0.28, -0.05, 0, 0.24],
        [-0.26, -0.06, 0.05, 0.25],
      ];
      puffs.forEach(([px, py, pz, pr]) => {
        const p = new THREE.Mesh(new THREE.SphereGeometry(pr, 12, 10), cloudMat);
        p.position.set(px, py, pz);
        cg.add(p);
      });
      geoGroup.add(cg);
      this.geoClouds.push({
        group: cg,
        angle: (i / 4) * Math.PI * 2,
        radius: 2.7 + (i % 2) * 0.55,
        speed: 0.22 + i * 0.04,
        y: 2.3 + (i % 2) * 0.65,
      });
    }
  }

  private buildStarDust(): void {
    const count = 220;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 34;
      positions[i * 3 + 1] = Math.random() * 14 - 2;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 24 - 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfff8dc,
      size: 0.14,
      transparent: true,
      opacity: 0.75,
    });
    this.starDust = new THREE.Points(geo, mat);
    this.scene.add(this.starDust);
  }

  private buildFeedbackRing(): void {
    this.feedbackRing = new THREE.Mesh(
      new THREE.RingGeometry(1.8, 2.25, 36),
      new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
      })
    );
    this.feedbackRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.feedbackRing);
  }

  private loadIslandGLBs(): void {
    const loader = new GLTFLoader();
    const entries: [WorldId, string][] = [
      ['maths', 'assets/models/maths_island.glb'],
      ['science', 'assets/models/science_island.glb'],
      ['geography', 'assets/models/geography_island.glb'],
    ];

    entries.forEach(([id, path]) => {
      loader.load(
        path,
        (gltf) => {
          if (this.disposed) return;
          const root = gltf.scene;
          root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = obj as THREE.Mesh;
              m.castShadow = true;
              m.receiveShadow = true;
            }
          });
          this.islandGroups[id].add(root);
        },
        undefined,
        () => {
          // Graceful fallback platform if GLB ever fails
          const fallback = new THREE.Mesh(
            new THREE.CylinderGeometry(2.5, 1.4, 1.2, 12),
            new THREE.MeshStandardMaterial({ color: 0x88c0d0, roughness: 0.6 })
          );
          this.islandGroups[id].add(fallback);
        }
      );
    });
  }

  focusCamera(target: CameraFocus, duration = 1.15): void {
    this.currentFocus = target;

    let destPos = new THREE.Vector3(0, 5.2, 16.5);
    let destLook = new THREE.Vector3(0, 1.4, -2.0);
    let paletteKey: 'hub' | WorldId = 'hub';

    if (target === 'maths') {
      const c = WORLD_CENTERS.maths;
      destPos = new THREE.Vector3(c.x - 1.2, c.y + 3.6, c.z + 7.2);
      destLook = new THREE.Vector3(c.x, c.y + 1.8, c.z);
      paletteKey = 'maths';
    } else if (target === 'science') {
      const c = WORLD_CENTERS.science;
      destPos = new THREE.Vector3(c.x + 1.0, c.y + 3.8, c.z + 7.4);
      destLook = new THREE.Vector3(c.x, c.y + 2.0, c.z);
      paletteKey = 'science';
    } else if (target === 'geography') {
      const c = WORLD_CENTERS.geography;
      destPos = new THREE.Vector3(c.x + 1.2, c.y + 3.6, c.z + 7.2);
      destLook = new THREE.Vector3(c.x, c.y + 1.8, c.z);
      paletteKey = 'geography';
    } else if (target === 'victory') {
      destPos = new THREE.Vector3(0, 6.2, 14.2);
      destLook = new THREE.Vector3(0, 1.6, -2.0);
      paletteKey = 'hub';
    }

    gsap.killTweensOf(this.camPos);
    gsap.killTweensOf(this.camTarget);
    gsap.to(this.camPos, {
      x: destPos.x,
      y: destPos.y,
      z: destPos.z,
      duration,
      ease: 'power2.inOut',
    });
    gsap.to(this.camTarget, {
      x: destLook.x,
      y: destLook.y,
      z: destLook.z,
      duration,
      ease: 'power2.inOut',
    });

    const pal = PALETTES[paletteKey];
    gsap.to(this.skyUniforms.uTopColor.value, {
      r: pal.skyTop.r,
      g: pal.skyTop.g,
      b: pal.skyTop.b,
      duration,
    });
    gsap.to(this.skyUniforms.uBottomColor.value, {
      r: pal.skyBottom.r,
      g: pal.skyBottom.g,
      b: pal.skyBottom.b,
      duration,
    });
    gsap.to(this.fog.color, {
      r: pal.fog.r,
      g: pal.fog.g,
      b: pal.fog.b,
      duration,
    });
    gsap.to(this.accentLight.color, {
      r: pal.accent.r,
      g: pal.accent.g,
      b: pal.accent.b,
      duration,
    });
    gsap.to(this.accentLight.position, {
      x: destLook.x,
      y: destLook.y + 3.5,
      z: destLook.z + 2.5,
      duration,
    });
  }

  triggerConfetti(world: WorldId | null, count = 42): void {
    const origin = world ? WORLD_CENTERS[world].clone() : new THREE.Vector3(0, 1.5, -2);
    origin.y += 2.2;
    const colors = [0xfbbf24, 0x22c55e, 0x38bdf8, 0xf472b6, 0xa855f7, 0xf97316];
    const geo = new THREE.BoxGeometry(0.18, 0.18, 0.04);

    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: colors[i % colors.length],
        emissive: colors[i % colors.length],
        emissiveIntensity: 0.35,
        roughness: 0.3,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(origin);
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 4.5;
      const vel = new THREE.Vector3(
        Math.cos(angle) * spd,
        3.5 + Math.random() * 4.2,
        Math.sin(angle) * spd
      );
      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9
      );
      this.scene.add(mesh);
      this.confettiPool.push({
        mesh,
        vel,
        rotVel,
        life: 0,
        maxLife: 1.8 + Math.random() * 0.9,
      });
    }
  }

  triggerAnswerFeedback(world: WorldId, correct: boolean): void {
    const center = WORLD_CENTERS[world];
    this.feedbackRing.position.set(center.x, center.y + 0.55, center.z);
    this.feedbackRing.scale.set(0.5, 0.5, 0.5);
    const mat = this.feedbackRing.material as THREE.MeshBasicMaterial;
    mat.color.setHex(correct ? 0x22c55e : 0xef4444);
    mat.opacity = 0.85;
    this.feedbackRingLife = 0.75;

    if (correct) {
      this.triggerConfetti(world, 34);
    }
  }

  stepSimulation(dt: number): void {
    this.elapsed += dt;

    // Gentle floating bob of all 3 islands
    (['maths', 'science', 'geography'] as WorldId[]).forEach((id, idx) => {
      const base = WORLD_CENTERS[id];
      this.islandGroups[id].position.y =
        base.y + Math.sin(this.elapsed * 1.15 + idx * 2.1) * 0.22;
    });

    // Maths floating symbols & golden knot
    this.mathsFloatingSymbols.forEach((obj) => {
      const u = obj.userData;
      const a = u.angle + this.elapsed * 0.38;
      obj.position.x = Math.cos(a) * u.radius;
      obj.position.z = Math.sin(a) * u.radius;
      obj.position.y = u.baseY + Math.sin(this.elapsed * 2.1 + u.phase) * 0.22;
      obj.rotation.y += dt * 0.85;
      obj.rotation.x = Math.sin(this.elapsed * 1.3 + u.phase) * 0.25;
    });
    if (this.mathsOrbitRing) {
      this.mathsOrbitRing.rotation.y += dt * 0.9;
      this.mathsOrbitRing.rotation.x = Math.sin(this.elapsed * 0.8) * 0.25;
    }

    // Science atom & solar system & bubbles
    if (this.scienceAtomGroup) {
      this.scienceAtomGroup.rotation.y += dt * 0.45;
      this.scienceAtomGroup.children.forEach((child) => {
        if (child.userData?.speed) {
          child.rotation.z += dt * child.userData.speed;
        }
      });
    }
    if (this.sciencePlanetsGroup) {
      this.sciencePlanetsGroup.rotation.y += dt * 0.65;
    }
    this.scienceBubbles.forEach((b) => {
      const cycle = ((this.elapsed * b.speed + b.phase) % 1.4) / 1.4;
      b.mesh.position.y = b.baseY + cycle * 1.35;
      const s = Math.sin(cycle * Math.PI);
      b.mesh.scale.setScalar(0.4 + s * 0.85);
    });

    // Geography Earth globe & clouds
    if (this.earthGlobe) {
      this.earthGlobe.rotation.y += dt * 0.35;
    }
    if (this.earthClouds) {
      this.earthClouds.rotation.y += dt * 0.48;
    }
    this.geoClouds.forEach((c) => {
      const a = c.angle + this.elapsed * c.speed;
      c.group.position.set(
        Math.cos(a) * c.radius,
        c.y + Math.sin(this.elapsed * 1.2 + c.angle) * 0.14,
        Math.sin(a) * c.radius
      );
      c.group.lookAt(0, c.y, 0);
    });

    // Magical star dust drift
    if (this.starDust) {
      this.starDust.rotation.y = this.elapsed * 0.03;
    }

    // Feedback ring expansion
    if (this.feedbackRingLife > 0) {
      this.feedbackRingLife = Math.max(0, this.feedbackRingLife - dt);
      const t = 1 - this.feedbackRingLife / 0.75;
      const scale = 0.6 + t * 2.1;
      this.feedbackRing.scale.set(scale, scale, scale);
      (this.feedbackRing.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
    }

    // Confetti physics
    for (let i = this.confettiPool.length - 1; i >= 0; i--) {
      const p = this.confettiPool[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.confettiPool.splice(i, 1);
        continue;
      }
      p.vel.y -= 7.8 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.rotation.z += p.rotVel.z * dt;
      const fade = 1 - p.life / p.maxLife;
      p.mesh.scale.setScalar(Math.max(0.01, fade));
    }

    // Smooth camera parallax + subtle orbital sway
    this.pointerParallax.lerp(this.pointerTarget, Math.min(1, dt * 4));
    const swayX = Math.sin(this.elapsed * 0.35) * 0.45 + this.pointerParallax.x * 0.85;
    const swayY = Math.cos(this.elapsed * 0.28) * 0.22 + this.pointerParallax.y * 0.45;
    if (this.currentFocus === 'victory') {
      const orbitA = this.elapsed * 0.3;
      this.camera.position.set(
        Math.sin(orbitA) * 14.5,
        this.camPos.y + swayY,
        Math.cos(orbitA) * 14.5
      );
    } else {
      this.camera.position.set(
        this.camPos.x + swayX,
        this.camPos.y + swayY,
        this.camPos.z
      );
    }
    this.camera.lookAt(this.camTarget);
  }

  private loop = (time: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    if (!this.paused) {
      this.stepSimulation(dt);
    }
    this.renderer.render(this.scene, this.camera);
  };

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  getCameraPosition(): { x: number; y: number; z: number } {
    return {
      x: Math.round(this.camera.position.x * 100) / 100,
      y: Math.round(this.camera.position.y * 100) / 100,
      z: Math.round(this.camera.position.z * 100) / 100,
    };
  }

  private handleResize = (): void => {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = -((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    this.pointerTarget.set(nx, ny);
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.dispose();
  }
}

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  AgentRuntimeState,
  EntityRuntimeState,
  WorldConfig,
} from '@garden-house/contracts';
import { createChibiTexture, loadThemedSpriteTexture } from './chibiSprites';
import { addWallDecorations, createFurnitureMesh } from './furnitureMeshes';

export interface GardenSceneProps {
  config: WorldConfig;
  entities: EntityRuntimeState[];
  agents: AgentRuntimeState[];
  weather: 'clear' | 'rain' | 'storm';
  simTime?: number;
  floodedZoneIds: string[];
  selectedAgentId: string | null;
  followAgentId?: string | null;
  selectedEntityId: string | null;
  cameraPreset: 'iso' | 'top';
  showPaths: boolean;
  walkMode: boolean;
  historyTrail?: Array<{ x: number; z: number }>;
  onSelectAgent: (agentId: string) => void;
  onSelectEntity: (entityId: string) => void;
  onFloorClick: (x: number, z: number) => void;
}

interface AgentVisual {
  group: THREE.Group;
  sprite: THREE.Sprite;
  ring: THREE.Mesh;
  targetX: number;
  targetZ: number;
  isMoving: boolean;
  isSleeping: boolean;
  speechBubble: string | null;
  accentColor: string;
}

type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

function getDayPhase(simTime: number): DayPhase {
  const hour = (((simTime % 86400) + 86400) % 86400) / 3600;
  if (hour >= 5.5 && hour < 7.5) return 'dawn';
  if (hour >= 7.5 && hour < 17.5) return 'day';
  if (hour >= 17.5 && hour < 19.5) return 'dusk';
  return 'night';
}

export function GardenScene({
  config,
  entities,
  agents,
  weather,
  simTime = 28800,
  floodedZoneIds,
  selectedAgentId,
  followAgentId = null,
  selectedEntityId,
  cameraPreset,
  showPaths,
  walkMode,
  historyTrail = [],
  onSelectAgent,
  onSelectEntity,
  onFloorClick,
}: GardenSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const bubbleLayerRef = useRef<HTMLDivElement | null>(null);
  const bubbleElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const agentVisualsRef = useRef<Map<string, AgentVisual>>(new Map());
  const pathGroupRef = useRef<THREE.Group | null>(null);
  const entityGroupRef = useRef<THREE.Group | null>(null);
  const floodGroupRef = useRef<THREE.Group | null>(null);
  const rainPointsRef = useRef<THREE.Points | null>(null);
  const cloudGroupRef = useRef<THREE.Group | null>(null);
  const sunGroupRef = useRef<THREE.Group | null>(null);
  const moonGroupRef = useRef<THREE.Group | null>(null);
  const starPointsRef = useRef<THREE.Points | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const nightLampRef = useRef<THREE.PointLight | null>(null);
  const lawnMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const skyTexturesRef = useRef<Map<string, THREE.CanvasTexture>>(new Map());
  const sceneRef = useRef<THREE.Scene | null>(null);
  const weatherRef = useRef<'clear' | 'rain' | 'storm'>(weather);
  weatherRef.current = weather;
  const followAgentIdRef = useRef<string | null>(followAgentId);
  followAgentIdRef.current = followAgentId;

  const callbacksRef = useRef({
    onSelectAgent,
    onSelectEntity,
    onFloorClick,
    walkMode,
  });
  callbacksRef.current = { onSelectAgent, onSelectEntity, onFloorClick, walkMode };

  // Initialize Three.js scene once for the current world config
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const initialSky = createSkyGradientTexture('clear', 'day');
    skyTexturesRef.current.set('clear:day', initialSky);
    scene.background = initialSky;
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      200
    );
    const centerX = config.bounds.width / 2;
    const centerZ = config.bounds.depth / 2;
    camera.position.set(centerX, 20, centerZ + 17);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(centerX, 0, centerZ);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minDistance = 6;
    controls.maxDistance = 45;
    controls.update();
    controlsRef.current = controls;

    // Warm bright daylight + cozy night indoor fill
    const hemi = new THREE.HemisphereLight('#ffffff', '#d7e9cd', 1.2);
    scene.add(hemi);
    hemiLightRef.current = hemi;

    const sun = new THREE.DirectionalLight('#fff8e6', 1.15);
    sun.position.set(18, 26, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -20;
    sun.shadow.camera.right = 20;
    sun.shadow.camera.top = 20;
    sun.shadow.camera.bottom = -20;
    scene.add(sun);
    sunLightRef.current = sun;

    const nightLamp = new THREE.PointLight('#ffdf9e', 0, 40, 1.2);
    nightLamp.position.set(centerX, 6.5, centerZ);
    scene.add(nightLamp);
    nightLampRef.current = nightLamp;

    // Grassy garden yard surround under the house
    const lawnGeo = new THREE.PlaneGeometry(config.bounds.width + 6, config.bounds.depth + 6);
    const lawnMat = new THREE.MeshStandardMaterial({ color: '#9ed17e', roughness: 0.96 });
    const lawn = new THREE.Mesh(lawnGeo, lawnMat);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.set(centerX, -0.04, centerZ);
    lawn.receiveShadow = true;
    scene.add(lawn);
    lawnMatRef.current = lawnMat;

    // Base ground plane
    const groundGeo = new THREE.PlaneGeometry(config.bounds.width, config.bounds.depth);
    const groundMat = new THREE.MeshStandardMaterial({ color: '#e8e0d2', roughness: 0.95 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(centerX, -0.02, centerZ);
    ground.receiveShadow = true;
    ground.userData = { kind: 'floor' };
    scene.add(ground);

    // Subtle 0.5m grid overlay
    const gridHelper = new THREE.GridHelper(
      Math.max(config.bounds.width, config.bounds.depth),
      Math.max(config.bounds.width, config.bounds.depth) / config.bounds.cellSize,
      '#d2c8b8',
      '#e2dacb'
    );
    gridHelper.position.set(centerX, 0.002, centerZ);
    scene.add(gridHelper);

    // Floor zones & labels
    for (const zone of config.zones) {
      const w = zone.bounds.maxX - zone.bounds.minX;
      const d = zone.bounds.maxZ - zone.bounds.minZ;
      const cx = (zone.bounds.minX + zone.bounds.maxX) / 2;
      const cz = (zone.bounds.minZ + zone.bounds.maxZ) / 2;

      const zGeo = new THREE.PlaneGeometry(w - 0.06, d - 0.06);
      const isWaterZone = zone.tags.includes('water');
      const zMat = new THREE.MeshStandardMaterial({
        color: zone.color ?? '#ebe4d8',
        roughness: isWaterZone ? 0.18 : 0.92,
        metalness: isWaterZone ? 0.12 : 0,
        transparent: isWaterZone,
        opacity: isWaterZone ? 0.84 : 1,
      });
      const zMesh = new THREE.Mesh(zGeo, zMat);
      zMesh.rotation.x = -Math.PI / 2;
      zMesh.position.set(cx, isWaterZone ? -0.012 : 0.001, cz);
      zMesh.receiveShadow = true;
      zMesh.userData = { kind: 'floor', zoneId: zone.id };
      scene.add(zMesh);

      const labelSprite = createTextSprite(zone.name, 'rgba(60, 52, 46, 0.65)', 22);
      labelSprite.position.set(cx, 0.05, zone.bounds.minZ + 0.55);
      labelSprite.scale.set(3.2, 0.7, 1);
      scene.add(labelSprite);
    }

    // Cutaway walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#fffaf0',
      roughness: 0.84,
    });
    const wallTopMat = new THREE.MeshStandardMaterial({
      color: '#b89068',
      roughness: 0.75,
    });

    for (const wall of config.walls) {
      const dx = wall.x2 - wall.x1;
      const dz = wall.z2 - wall.z1;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dz, dx);
      const cutawayHeight = Math.min(1.25, wall.height);

      const wGeo = new THREE.BoxGeometry(len, cutawayHeight, wall.thickness);
      const wMesh = new THREE.Mesh(wGeo, [
        wallMat,
        wallMat,
        wallTopMat,
        wallMat,
        wallMat,
        wallMat,
      ]);
      wMesh.position.set((wall.x1 + wall.x2) / 2, cutawayHeight / 2, (wall.z1 + wall.z2) / 2);
      wMesh.rotation.y = -angle;
      wMesh.castShadow = true;
      wMesh.receiveShadow = true;
      scene.add(wMesh);
    }

    if (config.id === 'garden_home_v1') {
      addWallDecorations(scene);
    }

    const entityGroup = new THREE.Group();
    scene.add(entityGroup);
    entityGroupRef.current = entityGroup;

    const pathGroup = new THREE.Group();
    scene.add(pathGroup);
    pathGroupRef.current = pathGroup;

    const floodGroup = new THREE.Group();
    scene.add(floodGroup);
    floodGroupRef.current = floodGroup;

    // Rain / storm particle field
    const rainCount = 900;
    const rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPositions[i * 3] = Math.random() * config.bounds.width;
      rainPositions[i * 3 + 1] = Math.random() * 10 + 0.5;
      rainPositions[i * 3 + 2] = Math.random() * config.bounds.depth;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({
      color: '#4c94d4',
      size: 0.22,
      transparent: true,
      opacity: 0.85,
    });
    const rainPoints = new THREE.Points(rainGeo, rainMat);
    rainPoints.visible = false;
    scene.add(rainPoints);
    rainPointsRef.current = rainPoints;

    // Warm sun & drifting fluffy 3D clouds in the surrounding sky
    const sunGroup = new THREE.Group();
    const sunCore = new THREE.Mesh(
      new THREE.SphereGeometry(1.7, 24, 24),
      new THREE.MeshBasicMaterial({ color: '#fff3a1' })
    );
    const sunHalo = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 24, 24),
      new THREE.MeshBasicMaterial({ color: '#fde68a', transparent: true, opacity: 0.35 })
    );
    sunGroup.add(sunCore, sunHalo);
    sunGroup.position.set(centerX + 16, 13, -15);
    scene.add(sunGroup);
    sunGroupRef.current = sunGroup;

    // Glowing moon & starry night sky
    const moonGroup = new THREE.Group();
    const moonCore = new THREE.Mesh(
      new THREE.SphereGeometry(1.35, 24, 24),
      new THREE.MeshBasicMaterial({ color: '#f8fafc' })
    );
    const moonHalo = new THREE.Mesh(
      new THREE.SphereGeometry(2.1, 24, 24),
      new THREE.MeshBasicMaterial({ color: '#c7d2fe', transparent: true, opacity: 0.28 })
    );
    moonGroup.add(moonCore, moonHalo);
    moonGroup.position.set(centerX - 15, 13, -15);
    moonGroup.visible = false;
    scene.add(moonGroup);
    moonGroupRef.current = moonGroup;

    const starCount = 220;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPositions[i * 3] = centerX + (Math.random() - 0.5) * 65;
      starPositions[i * 3 + 1] = 8 + Math.random() * 14;
      starPositions[i * 3 + 2] = -18 + Math.random() * 12;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starPoints = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: '#fef9c3', size: 0.22, transparent: true, opacity: 0.85 })
    );
    starPoints.visible = false;
    scene.add(starPoints);
    starPointsRef.current = starPoints;

    const cloudGroup = new THREE.Group();
    const cloudSpecs = [
      { x: centerX - 18, y: 7.5, z: -10, scale: 1.15, speed: 0.32 },
      { x: centerX - 6, y: 9.2, z: -13, scale: 1.35, speed: 0.24 },
      { x: centerX + 8, y: 8.1, z: -11, scale: 1.05, speed: 0.38 },
      { x: centerX + 20, y: 9.6, z: -14, scale: 1.25, speed: 0.28 },
      { x: centerX - 21, y: 6.4, z: centerZ - 1, scale: 0.95, speed: 0.26 },
      { x: centerX + 22, y: 6.8, z: centerZ + 1, scale: 1.0, speed: 0.3 },
      { x: centerX - 14, y: 8.8, z: centerZ + 22, scale: 1.1, speed: 0.22 },
      { x: centerX + 12, y: 8.5, z: centerZ + 24, scale: 1.2, speed: 0.27 },
    ];
    for (const spec of cloudSpecs) {
      const cloud = createCloudCluster(spec.scale);
      cloud.position.set(spec.x, spec.y, spec.z);
      cloud.userData = { speed: spec.speed, baseY: spec.y, phase: spec.x * 0.3 };
      cloudGroup.add(cloud);
    }
    scene.add(cloudGroup);
    cloudGroupRef.current = cloudGroup;

    // Pointer picking
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (ev: PointerEvent) => {
      downX = ev.clientX;
      downY = ev.clientY;
    };

    const onPointerUp = (ev: PointerEvent) => {
      // Ignore camera drags
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 6) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(scene.children, true);
      for (const hit of hits) {
        const data = findUserData(hit.object);
        if (data?.kind === 'agent' && typeof data.agentId === 'string') {
          callbacksRef.current.onSelectAgent(data.agentId);
          return;
        }
        if (data?.kind === 'entity' && typeof data.entityId === 'string') {
          callbacksRef.current.onSelectEntity(data.entityId);
          return;
        }
      }

      if (callbacksRef.current.walkMode) {
        const floorHits = raycaster.intersectObject(ground, false);
        if (floorHits.length > 0) {
          const pt = floorHits[0].point;
          callbacksRef.current.onFloorClick(
            Number(pt.x.toFixed(2)),
            Number(pt.z.toFixed(2))
          );
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);
    const resizeObs = new ResizeObserver(onResize);
    resizeObs.observe(container);

    // Animation loop
    let animId = 0;
    const clock = new THREE.Clock();
    const projVec = new THREE.Vector3();
    const animate = () => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min(0.1, clock.getDelta());
      const elapsed = clock.elapsedTime;
      const cw = container.clientWidth;
      const ch = container.clientHeight;

      const visibleBubbles: Array<{ el: HTMLDivElement; sx: number; sy: number }> = [];

      for (const [agentId, visual] of agentVisualsRef.current.entries()) {
        const lerpAlpha = 1 - Math.exp(-12 * dt);
        visual.group.position.x = THREE.MathUtils.lerp(
          visual.group.position.x,
          visual.targetX,
          lerpAlpha
        );
        visual.group.position.z = THREE.MathUtils.lerp(
          visual.group.position.z,
          visual.targetZ,
          lerpAlpha
        );
        const bob = visual.isMoving ? Math.abs(Math.sin(elapsed * 10)) * 0.08 : 0;
        const sleepBob = visual.isSleeping ? Math.sin(elapsed * 2.2) * 0.025 : 0;
        visual.sprite.position.y = (visual.isSleeping ? 0.42 : 0.65) + bob + sleepBob;
        visual.sprite.material.rotation = visual.isSleeping ? 0.26 : 0;

        const el = bubbleElsRef.current.get(agentId);
        if (el) {
          if (visual.speechBubble) {
            projVec.set(visual.group.position.x, 1.75, visual.group.position.z);
            projVec.project(camera);
            if (projVec.z < 1) {
              const sx = (projVec.x * 0.5 + 0.5) * cw;
              const sy = (-projVec.y * 0.5 + 0.5) * ch;
              visibleBubbles.push({ el, sx, sy });
            } else {
              el.style.display = 'none';
            }
          } else {
            el.style.display = 'none';
          }
        }
      }

      // Stagger nearby speech bubbles vertically so they never obscure each other
      visibleBubbles.sort((a, b) => a.sx - b.sx);
      const placed: Array<{ sx: number; sy: number }> = [];
      for (const b of visibleBubbles) {
        let adjustedY = b.sy;
        for (const p of placed) {
          if (Math.abs(b.sx - p.sx) < 190 && Math.abs(adjustedY - p.sy) < 54) {
            adjustedY = p.sy - 56;
          }
        }
        placed.push({ sx: b.sx, sy: adjustedY });
        const clampedX = Math.max(115, Math.min(cw - 115, b.sx));
        const clampedY = Math.max(60, adjustedY);
        b.el.style.display = 'block';
        b.el.style.transform = `translate(-50%, -100%) translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0)`;
      }

      if (followAgentIdRef.current) {
        const followed = agentVisualsRef.current.get(followAgentIdRef.current);
        if (followed) {
          controls.target.lerp(
            new THREE.Vector3(followed.group.position.x, 0, followed.group.position.z),
            0.08
          );
        }
      }

      controls.update();
      if (cloudGroupRef.current) {
        const minX = centerX - 30;
        const maxX = centerX + 30;
        const weatherSpeedBoost = weatherRef.current === 'storm' ? 2.4 : weatherRef.current === 'rain' ? 1.5 : 1.0;
        for (const cloud of cloudGroupRef.current.children) {
          const speed = Number(cloud.userData.speed ?? 0.25) * weatherSpeedBoost;
          const baseY = Number(cloud.userData.baseY ?? 8);
          const phase = Number(cloud.userData.phase ?? 0);
          cloud.position.x += speed * dt;
          if (cloud.position.x > maxX) cloud.position.x = minX;
          cloud.position.y = baseY + Math.sin(elapsed * 0.45 + phase) * 0.18;
        }
      }
      if (rainPointsRef.current && rainPointsRef.current.visible) {
        const pos = rainPointsRef.current.geometry.getAttribute('position') as THREE.BufferAttribute;
        const speed = weatherRef.current === 'storm' ? 14 : 9;
        const wind = weatherRef.current === 'storm' ? 2.5 : 0.4;
        for (let i = 0; i < pos.count; i++) {
          let x = pos.getX(i) + wind * dt;
          let y = pos.getY(i) - speed * dt;
          if (y < 0) y = 9.5;
          if (x > config.bounds.width) x = 0;
          pos.setXY(i, x, y);
        }
        pos.needsUpdate = true;
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      resizeObs.disconnect();
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      skyTexturesRef.current.forEach((tex) => tex.dispose());
      skyTexturesRef.current.clear();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      agentVisualsRef.current.clear();
      bubbleElsRef.current.clear();
      if (bubbleLayerRef.current) bubbleLayerRef.current.innerHTML = '';
    };
  }, [config]);

  // Camera preset switching
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const cx = config.bounds.width / 2;
    const cz = config.bounds.depth / 2;
    if (cameraPreset === 'top') {
      camera.position.set(cx, 28, cz + 0.01);
    } else {
      camera.position.set(cx, 20, cz + 17);
    }
    controls.target.set(cx, 0, cz);
    controls.update();
  }, [cameraPreset, config]);

  // Sync weather, day-to-night cycle & flood water planes
  useEffect(() => {
    const scene = sceneRef.current;
    const floodGroup = floodGroupRef.current;
    const rainPoints = rainPointsRef.current;
    if (!scene || !floodGroup || !rainPoints) return;

    const phase = getDayPhase(simTime);
    const skyKey = `${weather}:${phase}`;
    let skyTex = skyTexturesRef.current.get(skyKey);
    if (!skyTex) {
      skyTex = createSkyGradientTexture(weather, phase);
      skyTexturesRef.current.set(skyKey, skyTex);
    }
    scene.background = skyTex;

    if (sunGroupRef.current) {
      sunGroupRef.current.visible = weather === 'clear' && phase !== 'night';
      const sunY = phase === 'day' ? 13 : 7.5;
      sunGroupRef.current.position.y = sunY;
    }
    if (moonGroupRef.current) {
      moonGroupRef.current.visible = phase === 'night' && weather !== 'storm';
    }
    if (starPointsRef.current) {
      starPointsRef.current.visible = phase === 'night' && weather === 'clear';
    }
    if (hemiLightRef.current && sunLightRef.current && nightLampRef.current) {
      if (phase === 'night') {
        hemiLightRef.current.color.set('#a5b4fc');
        hemiLightRef.current.groundColor.set('#334155');
        hemiLightRef.current.intensity = 0.72;
        sunLightRef.current.color.set('#c7d2fe');
        sunLightRef.current.intensity = 0.48;
        nightLampRef.current.intensity = 1.15;
      } else if (phase === 'dusk') {
        hemiLightRef.current.color.set('#fed7aa');
        hemiLightRef.current.groundColor.set('#9a7b6e');
        hemiLightRef.current.intensity = 0.92;
        sunLightRef.current.color.set('#fb923c');
        sunLightRef.current.intensity = 0.85;
        nightLampRef.current.intensity = 0.55;
      } else if (phase === 'dawn') {
        hemiLightRef.current.color.set('#fde68a');
        hemiLightRef.current.groundColor.set('#cbd5e1');
        hemiLightRef.current.intensity = 1.02;
        sunLightRef.current.color.set('#fed7aa');
        sunLightRef.current.intensity = 0.95;
        nightLampRef.current.intensity = 0.25;
      } else {
        hemiLightRef.current.color.set('#ffffff');
        hemiLightRef.current.groundColor.set('#d7e9cd');
        hemiLightRef.current.intensity = 1.2;
        sunLightRef.current.color.set('#fff8e6');
        sunLightRef.current.intensity = 1.15;
        nightLampRef.current.intensity = 0;
      }
    }
    if (lawnMatRef.current) {
      const theme = config.theme ?? 'house';
      if (phase === 'night') {
        lawnMatRef.current.color.set(
          theme === 'beach' ? '#7a6c52' : theme === 'camping' ? '#2c4232' : '#4d6b53'
        );
      } else if (phase === 'dusk') {
        lawnMatRef.current.color.set(
          theme === 'beach' ? '#c8a97e' : theme === 'camping' ? '#587851' : '#7aa16c'
        );
      } else if (theme === 'beach') {
        lawnMatRef.current.color.set(
          weather === 'storm' ? '#b8a88a' : weather === 'rain' ? '#cfbe9d' : '#ecd9ae'
        );
      } else if (theme === 'camping') {
        lawnMatRef.current.color.set(
          weather === 'storm' ? '#4f6d52' : weather === 'rain' ? '#5d825d' : '#72a362'
        );
      } else if (theme === 'fishing') {
        lawnMatRef.current.color.set(
          weather === 'storm' ? '#5b7f64' : weather === 'rain' ? '#6d9973' : '#85c774'
        );
      } else {
        lawnMatRef.current.color.set(
          weather === 'storm' ? '#6c8e6e' : weather === 'rain' ? '#7ea67b' : '#9ed17e'
        );
      }
    }
    if (cloudGroupRef.current) {
      const cloudColor =
        phase === 'night'
          ? '#64748b'
          : phase === 'dusk'
            ? '#fbcfe8'
            : weather === 'storm'
              ? '#9aa9ba'
              : weather === 'rain'
                ? '#dce5ef'
                : '#ffffff';
      for (const cloud of cloudGroupRef.current.children) {
        cloud.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material.color.set(cloudColor);
          }
        });
      }
    }
    rainPoints.visible = weather !== 'clear';

    floodGroup.clear();
    for (const zoneId of floodedZoneIds) {
      const zone = config.zones.find((z) => z.id === zoneId);
      if (!zone) continue;
      const w = zone.bounds.maxX - zone.bounds.minX;
      const d = zone.bounds.maxZ - zone.bounds.minZ;
      const cx = (zone.bounds.minX + zone.bounds.maxX) / 2;
      const cz = (zone.bounds.minZ + zone.bounds.maxZ) / 2;

      // Shallow ankle-deep translucent water volume
      const water = new THREE.Mesh(
        new THREE.BoxGeometry(w - 0.1, 0.22, d - 0.1),
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          transparent: true,
          opacity: 0.62,
          roughness: 0.12,
        })
      );
      water.position.set(cx, 0.12, cz);
      floodGroup.add(water);

      // Bright foam rim so flooded boundary is unmistakably visible
      const foam = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(zone.bounds.minX + 0.08, 0.24, zone.bounds.minZ + 0.08),
          new THREE.Vector3(zone.bounds.maxX - 0.08, 0.24, zone.bounds.minZ + 0.08),
          new THREE.Vector3(zone.bounds.maxX - 0.08, 0.24, zone.bounds.maxZ - 0.08),
          new THREE.Vector3(zone.bounds.minX + 0.08, 0.24, zone.bounds.maxZ - 0.08),
        ]),
        new THREE.LineBasicMaterial({ color: '#e0f2fe' })
      );
      floodGroup.add(foam);
    }
  }, [weather, simTime, floodedZoneIds, config]);

  // Sync entities
  useEffect(() => {
    const group = entityGroupRef.current;
    if (!group) return;
    group.clear();

    for (const entity of entities) {
      const mesh = createFurnitureMesh(entity, entity.id === selectedEntityId);
      group.add(mesh);
    }
  }, [entities, selectedEntityId]);

  // Sync agents & path overlays
  useEffect(() => {
    const entityGroup = entityGroupRef.current;
    const scene = entityGroup?.parent;
    const pathGroup = pathGroupRef.current;
    if (!scene || !pathGroup) return;

    const visuals = agentVisualsRef.current;

    for (const agent of agents) {
      let visual = visuals.get(agent.id);
      if (!visual) {
        const group = new THREE.Group();
        group.position.set(agent.x, 0, agent.z);
        group.userData = { kind: 'agent', agentId: agent.id };

        // Ground shadow
        const shadowGeo = new THREE.CircleGeometry(0.28, 20);
        const shadowMat = new THREE.MeshBasicMaterial({
          color: '#2c2520',
          transparent: true,
          opacity: 0.22,
        });
        const shadow = new THREE.Mesh(shadowGeo, shadowMat);
        shadow.rotation.x = -Math.PI / 2;
        shadow.position.y = 0.01;
        group.add(shadow);

        // Selection ring
        const ringGeo = new THREE.RingGeometry(0.32, 0.4, 24);
        const ringMat = new THREE.MeshBasicMaterial({
          color: agent.accentColor,
          side: THREE.DoubleSide,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.015;
        ring.visible = false;
        group.add(ring);

        // Chibi billboard (reuse user sprite PNG with trip outfits when on a trip, fallback to canvas texture)
        const theme = config.theme ?? 'house';
        const fallbackTex = createChibiTexture(agent.id, theme);
        const spriteMat = new THREE.SpriteMaterial({
          map: fallbackTex,
          transparent: true,
        });
        void loadThemedSpriteTexture(agent.id, theme)
          .then((loadedTex) => {
            spriteMat.map = loadedTex;
            spriteMat.needsUpdate = true;
          })
          .catch(() => {
            const loader = new THREE.TextureLoader();
            loader.load(`/sprites/${agent.id}.png`, (loadedTex) => {
              loadedTex.colorSpace = THREE.SRGBColorSpace;
              spriteMat.map = loadedTex;
              spriteMat.needsUpdate = true;
            });
          });
        const sprite = new THREE.Sprite(spriteMat);
        const size = agent.id === 'nixia' ? 1.15 : 1.32;
        sprite.scale.set(size, size, 1);
        sprite.position.y = size * 0.52;
        sprite.userData = { kind: 'agent', agentId: agent.id };
        group.add(sprite);

        // Nameplate
        const nameSprite = createTextSprite(agent.displayName, '#2b2420', 26, '#ffffffdd');
        nameSprite.position.set(0, size + 0.14, 0);
        nameSprite.scale.set(1.35, 0.32, 1);
        group.add(nameSprite);

        scene.add(group);
        visual = {
          group,
          sprite,
          ring,
          targetX: agent.x,
          targetZ: agent.z,
          isMoving: false,
          isSleeping: false,
          speechBubble: agent.speechBubble,
          accentColor: agent.accentColor,
        };
        visuals.set(agent.id, visual);

        if (bubbleLayerRef.current && !bubbleElsRef.current.has(agent.id)) {
          const el = document.createElement('div');
          el.className = 'speech-bubble';
          el.style.borderColor = agent.accentColor;
          el.style.display = 'none';
          bubbleLayerRef.current.appendChild(el);
          bubbleElsRef.current.set(agent.id, el);
        }
      }

      visual.targetX = agent.x;
      visual.targetZ = agent.z;
      visual.isMoving = agent.activeTask?.state === 'MOVING';
      visual.isSleeping =
        agent.activeTask?.action === 'REST' &&
        agent.activeTask?.state === 'INTERACTING' &&
        Boolean(agent.activeTask?.targetId?.startsWith('bed_'));
      visual.ring.visible = agent.id === selectedAgentId;
      const effectiveBubble = agent.speechBubble ?? (visual.isSleeping ? 'Zzz...' : null);
      visual.speechBubble = effectiveBubble;

      const bubbleEl = bubbleElsRef.current.get(agent.id);
      if (bubbleEl && bubbleEl.textContent !== (effectiveBubble ?? '')) {
        bubbleEl.textContent = effectiveBubble ?? '';
      }
    }

    // Update planned A* path overlay + historical trajectory trail for selected agent
    pathGroup.clear();
    if (showPaths) {
      if (selectedAgentId && historyTrail.length >= 2) {
        const selAgent = agents.find((a) => a.id === selectedAgentId);
        const trailPts = historyTrail.map((p) => new THREE.Vector3(p.x, 0.03, p.z));
        const trailGeo = new THREE.BufferGeometry().setFromPoints(trailPts);
        const trailMat = new THREE.LineBasicMaterial({
          color: selAgent?.accentColor ?? '#64748b',
          transparent: true,
          opacity: 0.42,
        });
        pathGroup.add(new THREE.Line(trailGeo, trailMat));
      }
      for (const agent of agents) {
        const task = agent.activeTask;
        if (!task || task.state !== 'MOVING' || task.waypoints.length === 0) continue;
        if (selectedAgentId && agent.id !== selectedAgentId) continue;

        const pts: THREE.Vector3[] = [new THREE.Vector3(agent.x, 0.06, agent.z)];
        for (let i = task.waypointIndex; i < task.waypoints.length; i++) {
          const wp = task.waypoints[i];
          pts.push(new THREE.Vector3(wp.x, 0.06, wp.z));
        }

        const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
        const lineMat = new THREE.LineBasicMaterial({ color: agent.accentColor });
        const line = new THREE.Line(lineGeo, lineMat);
        pathGroup.add(line);

        const last = pts[pts.length - 1];
        const markerGeo = new THREE.RingGeometry(0.14, 0.22, 16);
        const markerMat = new THREE.MeshBasicMaterial({
          color: agent.accentColor,
          side: THREE.DoubleSide,
        });
        const marker = new THREE.Mesh(markerGeo, markerMat);
        marker.rotation.x = -Math.PI / 2;
        marker.position.set(last.x, 0.04, last.z);
        pathGroup.add(marker);
      }
    }
  }, [agents, selectedAgentId, showPaths, historyTrail]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div
        ref={mountRef}
        className="garden-viewport"
        style={{ cursor: walkMode ? 'crosshair' : 'grab' }}
      />
      <div ref={bubbleLayerRef} className="bubble-layer" />
    </div>
  );
}

function findUserData(obj: THREE.Object3D | null): Record<string, unknown> | undefined {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (curr.userData && curr.userData.kind) return curr.userData;
    curr = curr.parent;
  }
  return undefined;
}

function createTextSprite(
  text: string,
  color: string,
  fontSize = 24,
  bgColor?: string
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 72;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (bgColor) {
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(24, 10, 272, 52, 14);
    ctx.fill();
  }

  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true }));
}

function createSkyGradientTexture(
  weather: 'clear' | 'rain' | 'storm',
  phase: DayPhase = 'day'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);

  if (phase === 'night') {
    grad.addColorStop(0, weather === 'storm' ? '#090d16' : '#0f172a');
    grad.addColorStop(0.55, weather === 'storm' ? '#1e293b' : '#1e293b');
    grad.addColorStop(1, weather === 'storm' ? '#334155' : '#312e81');
  } else if (phase === 'dusk') {
    grad.addColorStop(0, '#4338ca');
    grad.addColorStop(0.45, '#db2777');
    grad.addColorStop(0.8, '#fb923c');
    grad.addColorStop(1, '#fde68a');
  } else if (phase === 'dawn') {
    grad.addColorStop(0, '#60a5fa');
    grad.addColorStop(0.5, '#f9a8d4');
    grad.addColorStop(0.85, '#fed7aa');
    grad.addColorStop(1, '#fef9c3');
  } else if (weather === 'storm') {
    grad.addColorStop(0, '#4a5f78');
    grad.addColorStop(0.55, '#6e849d');
    grad.addColorStop(1, '#a9bac9');
  } else if (weather === 'rain') {
    grad.addColorStop(0, '#6a89a8');
    grad.addColorStop(0.55, '#9ab6cf');
    grad.addColorStop(1, '#d3e2ee');
  } else {
    grad.addColorStop(0, '#3b9ae8');
    grad.addColorStop(0.5, '#7ec8f8');
    grad.addColorStop(0.85, '#c4ebff');
    grad.addColorStop(1, '#e6f6ff');
  }

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createCloudCluster(scale = 1): THREE.Group {
  const group = new THREE.Group();
  const puffs = [
    { x: 0, y: 0.25, z: 0, r: 1.05 },
    { x: -1.0, y: 0.0, z: 0.12, r: 0.8 },
    { x: 1.05, y: 0.05, z: -0.1, r: 0.85 },
    { x: -0.45, y: 0.52, z: -0.15, r: 0.72 },
    { x: 0.5, y: 0.45, z: 0.15, r: 0.68 },
  ];
  for (const puff of puffs) {
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.95,
      metalness: 0,
      transparent: true,
      opacity: 0.92,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(puff.r, 14, 12), mat);
    mesh.position.set(puff.x, puff.y, puff.z);
    mesh.scale.set(1.2, 0.72, 0.9);
    group.add(mesh);
  }
  group.scale.setScalar(scale);
  return group;
}

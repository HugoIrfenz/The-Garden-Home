import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  AgentRuntimeState,
  EntityRuntimeState,
  WorldConfig,
} from '@garden-house/contracts';
import { createChibiTexture } from './chibiSprites';
import { addWallDecorations, createFurnitureMesh } from './furnitureMeshes';

export interface GardenSceneProps {
  config: WorldConfig;
  entities: EntityRuntimeState[];
  agents: AgentRuntimeState[];
  weather: 'clear' | 'rain' | 'storm';
  floodedZoneIds: string[];
  selectedAgentId: string | null;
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
  speechBubble: string | null;
  accentColor: string;
}

export function GardenScene({
  config,
  entities,
  agents,
  weather,
  floodedZoneIds,
  selectedAgentId,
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
  const sceneRef = useRef<THREE.Scene | null>(null);
  const weatherRef = useRef<'clear' | 'rain' | 'storm'>(weather);
  weatherRef.current = weather;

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
    scene.background = new THREE.Color('#f6f0e4');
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

    // Warm bright studio lighting
    const hemi = new THREE.HemisphereLight('#fffdf8', '#e6d4b8', 1.15);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight('#fff6e0', 1.1);
    sun.position.set(18, 26, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -20;
    sun.shadow.camera.right = 20;
    sun.shadow.camera.top = 20;
    sun.shadow.camera.bottom = -20;
    scene.add(sun);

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
      const zMat = new THREE.MeshStandardMaterial({
        color: zone.color ?? '#ebe4d8',
        roughness: 0.92,
      });
      const zMesh = new THREE.Mesh(zGeo, zMat);
      zMesh.rotation.x = -Math.PI / 2;
      zMesh.position.set(cx, 0.001, cz);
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

    addWallDecorations(scene);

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
        visual.sprite.position.y = 0.65 + bob;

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

      controls.update();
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

  // Sync weather & flood water planes
  useEffect(() => {
    const scene = sceneRef.current;
    const floodGroup = floodGroupRef.current;
    const rainPoints = rainPointsRef.current;
    if (!scene || !floodGroup || !rainPoints) return;

    scene.background = new THREE.Color(
      weather === 'storm' ? '#cfd7e3' : weather === 'rain' ? '#e3e8ee' : '#f6f0e4'
    );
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
  }, [weather, floodedZoneIds, config]);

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

        // Chibi billboard (load sliced user sprite PNG, fallback to canvas texture)
        const fallbackTex = createChibiTexture(agent.id);
        const spriteMat = new THREE.SpriteMaterial({
          map: fallbackTex,
          transparent: true,
        });
        const loader = new THREE.TextureLoader();
        loader.load(`/sprites/${agent.id}.png`, (loadedTex) => {
          loadedTex.colorSpace = THREE.SRGBColorSpace;
          spriteMat.map = loadedTex;
          spriteMat.needsUpdate = true;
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
      visual.ring.visible = agent.id === selectedAgentId;
      visual.speechBubble = agent.speechBubble;

      const bubbleEl = bubbleElsRef.current.get(agent.id);
      if (bubbleEl && bubbleEl.textContent !== (agent.speechBubble ?? '')) {
        bubbleEl.textContent = agent.speechBubble ?? '';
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

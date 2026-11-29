import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { EntityRuntimeState } from '@garden-house/contracts';

const gltfLoader = new GLTFLoader();

export function createFurnitureMesh(entity: EntityRuntimeState, selected: boolean): THREE.Group {
  const group = new THREE.Group();
  group.position.set(entity.transform.x, 0, entity.transform.z);
  group.rotation.y = entity.transform.yaw;
  group.userData = { kind: 'entity', entityId: entity.id };

  const w = entity.footprint.width * entity.transform.scale;
  const d = entity.footprint.depth * entity.transform.scale;

  switch (entity.type) {
    case 'rug': {
      const color = typeof entity.properties.color === 'string' ? entity.properties.color : '#e6dfd1';
      const rug = box(w, 0.02, d, color, 0.95);
      rug.position.y = 0.01;
      rug.castShadow = false;
      group.add(rug);
      break;
    }

    case 'bed': {
      const blanketColor =
        typeof entity.properties.blanketColor === 'string'
          ? entity.properties.blanketColor
          : '#c9b8a8';
      const frame = box(w, 0.24, d, '#d8c5ad');
      frame.position.y = 0.12;
      group.add(frame);

      const mattress = box(w - 0.12, 0.16, d - 0.12, '#faf7f2');
      mattress.position.y = 0.3;
      group.add(mattress);

      const blanket = box(w - 0.1, 0.18, d * 0.62, blanketColor);
      blanket.position.set(0, 0.31, d * 0.14);
      group.add(blanket);

      const headboard = box(w, 0.65, 0.12, '#c4ad93');
      headboard.position.set(0, 0.325, -d / 2 + 0.06);
      group.add(headboard);

      const pillow = box(w * 0.55, 0.12, 0.32, '#ffffff');
      pillow.position.set(0, 0.43, -d / 2 + 0.32);
      group.add(pillow);
      break;
    }

    case 'cctv_desk': {
      const top = box(w, 0.08, d, '#3b3842');
      top.position.y = 0.68;
      group.add(top);
      for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
        const leg = box(0.08, 0.66, d - 0.1, '#2a2730');
        leg.position.set(lx, 0.33, 0);
        group.add(leg);
      }
      // Three security monitors
      for (const mx of [-0.52, 0, 0.52]) {
        const mon = box(0.44, 0.3, 0.05, '#1e293b');
        mon.position.set(mx, 0.9, -d * 0.2);
        group.add(mon);
        const screen = box(0.38, 0.24, 0.02, '#5c6bc0');
        screen.position.set(mx, 0.9, -d * 0.17);
        group.add(screen);
      }
      // Purple chair
      const chair = box(0.45, 0.42, 0.45, '#7c4dff');
      chair.position.set(0, 0.22, d * 0.55);
      group.add(chair);
      break;
    }

    case 'desk': {
      const top = box(w, 0.08, d, '#cfa982');
      top.position.y = 0.68;
      group.add(top);
      for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
        const leg = box(0.08, 0.66, d - 0.1, '#b08b66');
        leg.position.set(lx, 0.33, 0);
        group.add(leg);
      }
      const mon = box(0.55, 0.34, 0.05, '#2f3542');
      mon.position.set(0, 0.9, -d * 0.2);
      group.add(mon);
      const chair = box(0.45, 0.42, 0.45, '#8fa8be');
      chair.position.set(0, 0.22, d * 0.55);
      group.add(chair);
      break;
    }

    case 'sofa': {
      const base = box(w, 0.32, d, '#efe8dc');
      base.position.y = 0.16;
      group.add(base);
      const back = box(w, 0.42, 0.22, '#e4dccd');
      back.position.set(0, 0.48, -d / 2 + 0.11);
      group.add(back);
      for (const ax of [-w / 2 + 0.12, w / 2 - 0.12]) {
        const arm = box(0.24, 0.34, d, '#e4dccd');
        arm.position.set(ax, 0.36, 0);
        group.add(arm);
      }
      break;
    }

    case 'tv': {
      const console = box(w + 0.15, 0.4, d, '#cfa982');
      console.position.y = 0.2;
      group.add(console);
      const screen = box(0.12, 0.85, d * 0.88, '#263238');
      screen.position.set(0, 0.88, 0);
      group.add(screen);
      break;
    }

    case 'fridge': {
      const body = box(w, 1.55, d, '#f2f0eb');
      body.position.y = 0.775;
      group.add(body);
      const handle = box(0.04, 0.45, 0.05, '#b0a99f');
      handle.position.set(w * 0.28, 1.0, d / 2 + 0.02);
      group.add(handle);
      break;
    }

    case 'stove': {
      const island = box(w, 0.82, d, '#e6ece8');
      island.position.y = 0.41;
      group.add(island);
      const top = box(w + 0.06, 0.06, d + 0.06, '#faf8f4');
      top.position.y = 0.85;
      group.add(top);
      const cooktop = box(0.85, 0.02, 0.65, '#2d3138');
      cooktop.position.y = 0.89;
      group.add(cooktop);
      break;
    }

    case 'counter': {
      const cab = box(w, 0.82, d, '#dfe6e1');
      cab.position.y = 0.41;
      group.add(cab);
      const top = box(w + 0.04, 0.06, d + 0.04, '#faf8f4');
      top.position.y = 0.85;
      group.add(top);
      break;
    }

    case 'table': {
      const top = box(w, 0.08, d, '#cfa982');
      top.position.y = 0.68;
      group.add(top);
      const leg = box(w * 0.7, 0.64, d * 0.6, '#b8926a');
      leg.position.y = 0.32;
      group.add(leg);
      break;
    }

    case 'easel': {
      const stand = box(0.1, 1.15, 0.1, '#a9825a');
      stand.position.y = 0.58;
      group.add(stand);
      const canvas = box(0.65, 0.55, 0.05, '#fffdf9');
      canvas.position.set(0, 0.92, 0.08);
      group.add(canvas);
      const paint = box(0.45, 0.35, 0.02, '#4db6ac');
      paint.position.set(0, 0.92, 0.11);
      group.add(paint);
      break;
    }

    case 'bookshelf': {
      const frame = box(w, 1.35, d, '#a47e5b');
      frame.position.y = 0.675;
      group.add(frame);
      for (const sy of [0.35, 0.72, 1.08]) {
        const books = box(w - 0.06, 0.22, d - 0.14, sy > 0.8 ? '#7ca5b8' : '#d69f7e');
        books.position.y = sy;
        group.add(books);
      }
      break;
    }

    case 'cabinet': {
      const cab = box(w, 1.1, d, '#e8dfd5');
      cab.position.y = 0.55;
      group.add(cab);
      break;
    }

    case 'window': {
      const cond = typeof entity.state.condition === 'number' ? entity.state.condition : 100;
      const isOpen = entity.state.open === true;
      const damaged = cond < 100;

      // Wooden outer frame + sill
      const sill = box(w + 0.16, 0.12, d + 0.18, '#a47e5b', 0.75);
      sill.position.y = 0.25;
      group.add(sill);

      const leftPost = box(0.1, 1.15, d + 0.08, '#8d6a49', 0.75);
      leftPost.position.set(-w / 2, 0.82, 0);
      group.add(leftPost);

      const rightPost = box(0.1, 1.15, d + 0.08, '#8d6a49', 0.75);
      rightPost.position.set(w / 2, 0.82, 0);
      group.add(rightPost);

      const topBar = box(w + 0.1, 0.1, d + 0.08, '#8d6a49', 0.75);
      topBar.position.set(0, 1.38, 0);
      group.add(topBar);

      // Swinging double glass panes (open swings outward, closed sits flush)
      const paneW = w * 0.46;
      const paneMat = new THREE.MeshStandardMaterial({
        color: damaged ? '#fb923c' : isOpen ? '#bae6fd' : '#60a5fa',
        transparent: true,
        opacity: isOpen ? 0.55 : 0.82,
        roughness: 0.15,
      });

      const leftPivot = new THREE.Group();
      leftPivot.position.set(-w / 2 + 0.05, 0.82, 0);
      leftPivot.rotation.y = isOpen ? 0.85 : 0;
      const leftPane = new THREE.Mesh(new THREE.BoxGeometry(paneW, 0.98, 0.08), paneMat);
      leftPane.position.x = paneW / 2;
      leftPivot.add(leftPane);
      group.add(leftPivot);

      const rightPivot = new THREE.Group();
      rightPivot.position.set(w / 2 - 0.05, 0.82, 0);
      rightPivot.rotation.y = isOpen ? -0.85 : 0;
      const rightPane = new THREE.Mesh(new THREE.BoxGeometry(paneW, 0.98, 0.08), paneMat);
      rightPane.position.x = -paneW / 2;
      rightPivot.add(rightPane);
      group.add(rightPivot);

      // Visible amber/red warning X bars when damaged by storm
      if (damaged) {
        const bar1 = box(w * 0.9, 0.08, 0.14, '#ea580c', 0.6);
        bar1.position.set(0, 0.82, 0.1);
        bar1.rotation.z = 0.55;
        group.add(bar1);
        const bar2 = box(w * 0.9, 0.08, 0.14, '#ea580c', 0.6);
        bar2.position.set(0, 0.82, 0.1);
        bar2.rotation.z = -0.55;
        group.add(bar2);
      }
      break;
    }

    case 'landmark': {
      if (entity.assetId.startsWith('asset_')) {
        const placeholder = box(w, 1.2, d, '#c8b6e2', 0.7);
        placeholder.position.y = 0.6;
        group.add(placeholder);
        gltfLoader.load(
          `/api/v1/assets/${entity.assetId}/content`,
          (gltf) => {
            group.remove(placeholder);
            const root = gltf.scene;
            const bounds = new THREE.Box3().setFromObject(root);
            const size = new THREE.Vector3();
            bounds.getSize(size);
            const maxDim = Math.max(0.01, size.x, size.y, size.z);
            const targetScale = Math.max(w, d) / maxDim;
            root.scale.setScalar(targetScale);
            const scaledBox = new THREE.Box3().setFromObject(root);
            root.position.y -= scaledBox.min.y;
            group.add(root);
          },
          undefined,
          () => {
            // Keep placeholder if GLB fails to load visually
          }
        );
      } else {
        // Original primitive Monas monument approximation
        const base = box(w, 0.35, d, '#ece6dc', 0.75);
        base.position.y = 0.175;
        group.add(base);
        const bowl = box(w * 0.72, 0.22, d * 0.72, '#dfd7ca', 0.75);
        bowl.position.y = 0.46;
        group.add(bowl);
        const obelisk = box(w * 0.28, 1.55, d * 0.28, '#f8f5ef', 0.6);
        obelisk.position.y = 1.32;
        group.add(obelisk);
        const flame = new THREE.Mesh(
          new THREE.ConeGeometry(w * 0.14, 0.35, 8),
          new THREE.MeshStandardMaterial({
            color: '#f59e0b',
            emissive: '#d97706',
            emissiveIntensity: 0.35,
            roughness: 0.3,
          })
        );
        flame.position.y = 2.25;
        flame.castShadow = true;
        group.add(flame);
      }
      break;
    }

    case 'lamp': {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.08, 1.1, 10),
        new THREE.MeshStandardMaterial({ color: '#b59d82', roughness: 0.7 })
      );
      pole.position.y = 0.55;
      group.add(pole);
      const shade = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.22, 0.28, 14),
        new THREE.MeshStandardMaterial({ color: '#fff4dc', emissive: '#ffe7b3', emissiveIntensity: 0.25 })
      );
      shade.position.y = 1.15;
      group.add(shade);
      break;
    }

    case 'plant': {
      const pot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.14, 0.32, 12),
        new THREE.MeshStandardMaterial({ color: '#d49a79', roughness: 0.85 })
      );
      pot.position.y = 0.16;
      pot.castShadow = true;
      group.add(pot);
      const leaves = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 12, 10),
        new THREE.MeshStandardMaterial({ color: '#6b9e6b', roughness: 0.85 })
      );
      leaves.position.y = 0.5;
      leaves.castShadow = true;
      group.add(leaves);
      break;
    }

    case 'planter': {
      const planterBox = box(w, 0.34, d, '#d8ccb8');
      planterBox.position.y = 0.17;
      group.add(planterBox);
      for (const bx of [-w * 0.3, 0, w * 0.3]) {
        const bush = new THREE.Mesh(
          new THREE.SphereGeometry(0.25, 12, 10),
          new THREE.MeshStandardMaterial({ color: '#8ab07d', roughness: 0.88 })
        );
        bush.position.set(bx, 0.44, 0);
        bush.castShadow = true;
        group.add(bush);
      }
      break;
    }

    case 'tree': {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, 0.9, 10),
        new THREE.MeshStandardMaterial({ color: '#8d6e53', roughness: 0.9 })
      );
      trunk.position.y = 0.45;
      trunk.castShadow = true;
      group.add(trunk);
      const canopy = new THREE.Mesh(
        new THREE.SphereGeometry(0.72, 14, 12),
        new THREE.MeshStandardMaterial({ color: '#7ea870', roughness: 0.85 })
      );
      canopy.position.y = 1.28;
      canopy.castShadow = true;
      group.add(canopy);
      break;
    }

    case 'bench': {
      const seat = box(w, 0.1, d, '#c49b71');
      seat.position.y = 0.38;
      group.add(seat);
      for (const lx of [-w / 2 + 0.15, w / 2 - 0.15]) {
        const leg = box(0.12, 0.36, d - 0.1, '#8c6d4f');
        leg.position.set(lx, 0.18, 0);
        group.add(leg);
      }
      break;
    }

    case 'pillow':
    case 'snack':
    default: {
      const color = entity.state.displaced
        ? '#e76f51'
        : entity.type === 'snack'
        ? '#f3c68f'
        : '#e8b48c';
      const item = box(w, 0.2, d, color);
      item.position.y = 0.1;
      group.add(item);
      break;
    }
  }

  if (selected) {
    const outline = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(w, d) * 0.58, Math.max(w, d) * 0.66, 24),
      new THREE.MeshBasicMaterial({ color: '#d97706', side: THREE.DoubleSide })
    );
    outline.rotation.x = -Math.PI / 2;
    outline.position.y = 0.025;
    group.add(outline);
  }

  return group;
}

function box(w: number, h: number, d: number, color: string, roughness = 0.82): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness })
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function addWallDecorations(scene: THREE.Scene): void {
  const addPainting = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    frameColor: string,
    artColor: string
  ) => {
    const frame = box(w, h, d, frameColor, 0.7);
    frame.position.set(x, y, z);
    scene.add(frame);

    const art = box(
      w > d ? w * 0.78 : w + 0.02,
      h * 0.74,
      d > w ? d * 0.78 : d + 0.02,
      artColor,
      0.6
    );
    art.position.set(x, y, z);
    scene.add(art);
  };

  // Vivianne's room: moonlit framed poster on west wall
  addPainting(0.18, 0.92, 3.2, 0.06, 0.65, 0.85, '#5a4a42', '#7c6fa0');

  // Nixia's room: purple neon strip & security plaque on north wall
  addPainting(9.8, 0.96, 0.18, 1.3, 0.22, 0.06, '#3b2d4a', '#a855f7');

  // Angela & Hugo's room: strategy map board on north wall
  addPainting(18.8, 0.95, 0.18, 1.8, 0.72, 0.06, '#8b6848', '#689cc2');

  // Virelia's room: warm floral clock/frame on west wall
  addPainting(0.18, 0.95, 9.6, 0.06, 0.55, 0.55, '#b88b68', '#f2a2b8');

  // Zaria's studio: trio of colorful art canvases on south wall (Z = 12.82)
  addPainting(9.2, 0.92, 12.82, 0.6, 0.55, 0.06, '#8c6b4f', '#2ec4b6');
  addPainting(10.2, 0.92, 12.82, 0.6, 0.55, 0.06, '#8c6b4f', '#f59e0b');
  addPainting(11.2, 0.92, 12.82, 0.6, 0.55, 0.06, '#8c6b4f', '#ec4899');

  // Living room: large warm landscape painting on east wall
  addPainting(23.82, 1.0, 10.6, 0.06, 0.75, 1.8, '#8d6a49', '#e29578');

  // Kitchen: spice shelf on north kitchen wall (Z = 13.18)
  addPainting(9.2, 0.98, 13.18, 1.6, 0.26, 0.12, '#a47e5b', '#e7c697');
}

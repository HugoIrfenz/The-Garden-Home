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
      const bezel = box(0.12, 0.88, d * 0.9, '#1f2937');
      bezel.position.set(0, 0.88, 0);
      group.add(bezel);
      const genre = typeof entity.state.genre === 'string' ? entity.state.genre : 'Cozy Mystery';
      const screenTex = getMovieTexture(genre);
      const screenFace = new THREE.Mesh(
        new THREE.PlaneGeometry(d * 0.82, 0.76),
        new THREE.MeshBasicMaterial({ map: screenTex })
      );
      screenFace.rotation.y = -Math.PI / 2;
      screenFace.position.set(-0.07, 0.88, 0);
      group.add(screenFace);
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
      if (entity.id === 'tea_table_virelia') {
        const servings = typeof entity.state.servings === 'number' ? entity.state.servings : 0;
        const teapot = new THREE.Mesh(
          new THREE.SphereGeometry(0.11, 10, 10),
          new THREE.MeshStandardMaterial({ color: '#f9a8d4', roughness: 0.35 })
        );
        teapot.position.set(-0.15, 0.79, -0.1);
        group.add(teapot);
        for (let i = 0; i < Math.min(2, servings); i++) {
          const scone = new THREE.Mesh(
            new THREE.SphereGeometry(0.06, 8, 8),
            new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.6 })
          );
          scone.scale.set(1, 0.65, 1);
          scone.position.set(0.14, 0.75, -0.1 + i * 0.18);
          group.add(scone);
        }
      }
      break;
    }

    case 'easel': {
      // Wooden A-frame easel legs + tray
      for (const lx of [-0.2, 0.2]) {
        const frontLeg = box(0.06, 1.28, 0.06, '#a9825a');
        frontLeg.position.set(lx, 0.62, 0.05);
        frontLeg.rotation.z = lx < 0 ? -0.14 : 0.14;
        group.add(frontLeg);
      }
      const backLeg = box(0.06, 1.22, 0.06, '#8f6b47');
      backLeg.position.set(0, 0.58, -0.2);
      backLeg.rotation.x = 0.28;
      group.add(backLeg);
      const tray = box(0.7, 0.05, 0.14, '#8f6b47');
      tray.position.set(0, 0.62, 0.1);
      group.add(tray);

      const canvasBoard = box(0.72, 0.6, 0.04, '#fffdf9');
      canvasBoard.position.set(0, 0.96, 0.08);
      group.add(canvasBoard);

      const presetIdx =
        typeof entity.state.paintingPreset === 'number' ? entity.state.paintingPreset : 0;
      const artTex = getPaintingTexture(presetIdx);
      const artPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(0.64, 0.52),
        new THREE.MeshBasicMaterial({ map: artTex })
      );
      artPlane.position.set(0, 0.96, 0.105);
      group.add(artPlane);
      break;
    }

    case 'bookshelf': {
      // Open-front wooden bookcase facing -X into the room (+X back panel against wall)
      const woodColor = '#9c734e';
      const innerWood = '#b58b63';
      const backPanel = box(0.06, 1.38, d, '#7e5c3e');
      backPanel.position.set(w / 2 - 0.03, 0.69, 0);
      group.add(backPanel);

      for (const sz of [-d / 2 + 0.03, d / 2 - 0.03]) {
        const side = box(w, 1.38, 0.06, woodColor);
        side.position.set(0, 0.69, sz);
        group.add(side);
      }
      for (const py of [0.04, 0.48, 0.92, 1.35]) {
        const plank = box(w - 0.02, 0.05, d - 0.04, innerWood);
        plank.position.set(0, py, 0);
        group.add(plank);
      }

      const booksOut = typeof entity.state.booksOut === 'number' ? entity.state.booksOut : 0;
      const bookColors = ['#5b8fb9', '#e07a5f', '#81b29a', '#f2cc8f', '#9b72aa', '#6d9dc5'];
      const shelves = [0.2, 0.64, 1.08];
      shelves.forEach((sy, sIdx) => {
        const count = sIdx === 2 ? Math.max(1, 5 - booksOut) : 5;
        for (let b = 0; b < count; b++) {
          const bh = 0.24 + ((b + sIdx) % 3) * 0.04;
          const bz = -d * 0.34 + b * (d * 0.165);
          const book = box(w - 0.14, bh, 0.1, bookColors[(b + sIdx * 2) % bookColors.length]);
          book.position.set(-0.04, sy + (bh - 0.24) / 2, bz);
          group.add(book);
        }
      });
      // Show taken-out stacked books on top shelf when booksOut > 0
      for (let i = 0; i < Math.min(3, booksOut); i++) {
        const looseBook = box(0.24, 0.05, 0.18, bookColors[(i + 1) % bookColors.length]);
        looseBook.position.set(-0.06, 1.4 + i * 0.055, -0.18 + i * 0.2);
        looseBook.rotation.y = 0.22 * (i - 1);
        group.add(looseBook);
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
        const landmarkKind =
          typeof entity.properties.landmarkKind === 'string'
            ? entity.properties.landmarkKind
            : 'monas';
        if (landmarkKind === 'sandcastle') {
          const base = box(w * 0.9, 0.25, d * 0.9, '#ebd296', 0.9);
          base.position.y = 0.125;
          group.add(base);
          const keep = box(w * 0.5, 0.45, d * 0.5, '#f2dc9b', 0.88);
          keep.position.y = 0.45;
          group.add(keep);
          for (const sx of [-w * 0.34, w * 0.34]) {
            for (const sz of [-d * 0.34, d * 0.34]) {
              const turret = new THREE.Mesh(
                new THREE.CylinderGeometry(0.14, 0.16, 0.52, 10),
                new THREE.MeshStandardMaterial({ color: '#e6ca86', roughness: 0.88 })
              );
              turret.position.set(sx, 0.38, sz);
              group.add(turret);
              const cone = new THREE.Mesh(
                new THREE.ConeGeometry(0.17, 0.22, 10),
                new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.7 })
              );
              cone.position.set(sx, 0.74, sz);
              group.add(cone);
            }
          }
          const flag = box(0.28, 0.16, 0.03, '#38bdf8', 0.6);
          flag.position.set(0.12, 0.85, 0);
          group.add(flag);
        } else if (landmarkKind === 'rowboat') {
          const hull = box(w * 0.92, 0.34, d * 0.72, '#8b5e3c', 0.8);
          hull.position.y = 0.18;
          group.add(hull);
          const rim = box(w * 0.96, 0.08, d * 0.78, '#a47148', 0.75);
          rim.position.y = 0.36;
          group.add(rim);
          for (const bx of [-w * 0.2, w * 0.2]) {
            const bench = box(0.18, 0.06, d * 0.68, '#d4a373', 0.75);
            bench.position.set(bx, 0.32, 0);
            group.add(bench);
          }
          const oar = box(w * 0.88, 0.04, 0.08, '#e9c46a', 0.7);
          oar.position.set(0, 0.42, 0.14);
          oar.rotation.y = 0.15;
          group.add(oar);
        } else if (landmarkKind === 'camp_sign') {
          const post = box(0.14, 1.35, 0.14, '#7c5836', 0.85);
          post.position.y = 0.675;
          group.add(post);
          const arrow1 = box(0.9, 0.22, 0.06, '#d97706', 0.75);
          arrow1.position.set(0.12, 1.12, 0.09);
          arrow1.rotation.z = 0.08;
          group.add(arrow1);
          const arrow2 = box(0.82, 0.2, 0.06, '#15803d', 0.75);
          arrow2.position.set(-0.1, 0.82, 0.09);
          arrow2.rotation.z = -0.06;
          group.add(arrow2);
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
      const back = box(w, 0.34, 0.08, '#b38860');
      back.position.set(0, 0.62, -d / 2 + 0.06);
      group.add(back);
      for (const lx of [-w / 2 + 0.15, w / 2 - 0.15]) {
        const leg = box(0.12, 0.36, d - 0.1, '#8c6d4f');
        leg.position.set(lx, 0.18, 0);
        group.add(leg);
      }
      break;
    }

    case 'fountain': {
      const basin = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.48, w * 0.52, 0.32, 16),
        new THREE.MeshStandardMaterial({ color: '#d6d3d1', roughness: 0.75 })
      );
      basin.position.y = 0.16;
      basin.castShadow = true;
      basin.receiveShadow = true;
      group.add(basin);
      const water = new THREE.Mesh(
        new THREE.CylinderGeometry(w * 0.42, w * 0.42, 0.05, 16),
        new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.15, transparent: true, opacity: 0.85 })
      );
      water.position.y = 0.31;
      group.add(water);
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.2, 0.55, 12),
        new THREE.MeshStandardMaterial({ color: '#e7e5e4', roughness: 0.7 })
      );
      pillar.position.y = 0.52;
      group.add(pillar);
      const topBowl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.12, 0.12, 12),
        new THREE.MeshStandardMaterial({ color: '#d6d3d1', roughness: 0.7 })
      );
      topBowl.position.y = 0.8;
      group.add(topBowl);
      // Tiny orange koi silhouettes + water droplets
      for (let k = 0; k < 2; k++) {
        const koi = new THREE.Mesh(
          new THREE.SphereGeometry(0.06, 8, 8),
          new THREE.MeshStandardMaterial({ color: '#fb923c', roughness: 0.4 })
        );
        koi.scale.set(1.8, 0.6, 0.8);
        koi.position.set(k === 0 ? 0.32 : -0.28, 0.33, k === 0 ? 0.15 : -0.22);
        group.add(koi);
      }
      break;
    }

    case 'swing': {
      for (const sx of [-w * 0.44, w * 0.44]) {
        const postL = box(0.08, 1.45, 0.08, '#9a714d');
        postL.position.set(sx, 0.7, -d * 0.28);
        postL.rotation.x = 0.18;
        group.add(postL);
        const postR = box(0.08, 1.45, 0.08, '#9a714d');
        postR.position.set(sx, 0.7, d * 0.28);
        postR.rotation.x = -0.18;
        group.add(postR);
      }
      const canopy = box(w * 1.02, 0.08, d * 0.82, '#e76f51');
      canopy.position.set(0, 1.42, 0);
      group.add(canopy);
      const seat = box(w * 0.72, 0.09, d * 0.48, '#f4d3a1');
      seat.position.set(0, 0.42, 0);
      group.add(seat);
      const cushion = box(w * 0.68, 0.06, d * 0.42, '#8ecae6');
      cushion.position.set(0, 0.48, 0);
      group.add(cushion);
      for (const rx of [-w * 0.32, w * 0.32]) {
        const rope = box(0.03, 0.95, 0.03, '#78716c');
        rope.position.set(rx, 0.92, 0);
        group.add(rope);
      }
      break;
    }

    case 'flowerbed': {
      const frame = box(w, 0.24, d, '#a47e5b');
      frame.position.y = 0.12;
      group.add(frame);
      const soil = box(w - 0.12, 0.06, d - 0.12, entity.state.watered ? '#4a3525' : '#6b4f3a');
      soil.position.y = 0.23;
      group.add(soil);
      const bloomLevel = typeof entity.state.bloomLevel === 'number' ? entity.state.bloomLevel : 1;
      const flowerColors = ['#fb7185', '#facc15', '#c084fc', '#fb923c', '#f472b6'];
      const count = 4 + bloomLevel * 2;
      for (let i = 0; i < count; i++) {
        const fx = -w * 0.38 + (i / Math.max(1, count - 1)) * (w * 0.76);
        const fz = (i % 2 === 0 ? -1 : 1) * d * 0.18;
        const stem = box(0.04, 0.16 + bloomLevel * 0.05, 0.04, '#4d7c0f');
        stem.position.set(fx, 0.34, fz);
        group.add(stem);
        const bloom = new THREE.Mesh(
          new THREE.SphereGeometry(0.08 + bloomLevel * 0.025, 10, 8),
          new THREE.MeshStandardMaterial({
            color: flowerColors[i % flowerColors.length],
            roughness: 0.6,
          })
        );
        bloom.position.set(fx, 0.44 + bloomLevel * 0.05, fz);
        group.add(bloom);
      }
      // Little blue watering can sitting at the corner
      const can = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.1, 0.16, 10),
        new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.45 })
      );
      can.position.set(w * 0.42, 0.32, d * 0.25);
      group.add(can);
      break;
    }

    case 'pillow': {
      const plushieKind =
        typeof entity.properties.plushieKind === 'string' ? entity.properties.plushieKind : 'cat';
      const baseColor = entity.state.displaced
        ? '#fb7185'
        : typeof entity.properties.color === 'string'
          ? entity.properties.color
          : '#c084fc';
      const plush = buildPlushieGroup(plushieKind, baseColor, Boolean(entity.state.displaced));
      group.add(plush);
      break;
    }

    case 'snack': {
      const snackKind =
        typeof entity.properties.snackKind === 'string' ? entity.properties.snackKind : 'chips';
      if (snackKind === 'meal_plate') {
        const servings = typeof entity.state.servings === 'number' ? entity.state.servings : 0;
        const dirtyPlates =
          typeof entity.state.dirtyPlates === 'number' ? entity.state.dirtyPlates : 0;
        // Serving platter
        const platter = new THREE.Mesh(
          new THREE.CylinderGeometry(0.24, 0.2, 0.04, 16),
          new THREE.MeshStandardMaterial({ color: '#fafaf9', roughness: 0.25 })
        );
        platter.position.y = 0.03;
        group.add(platter);
        // Visible food servings
        for (let i = 0; i < Math.min(3, servings); i++) {
          const angle = (i * Math.PI * 2) / 3;
          const treat = new THREE.Mesh(
            new THREE.SphereGeometry(0.065, 10, 8),
            new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.5 })
          );
          treat.scale.set(1, 0.75, 1);
          treat.position.set(Math.cos(angle) * 0.08, 0.08, Math.sin(angle) * 0.08);
          group.add(treat);
        }
        // Dirty plates stacked on the side waiting to go back to kitchen
        for (let p = 0; p < Math.min(3, dirtyPlates); p++) {
          const dp = new THREE.Mesh(
            new THREE.CylinderGeometry(0.14, 0.11, 0.03, 14),
            new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4 })
          );
          dp.position.set(0.24, 0.025 + p * 0.032, 0.08);
          group.add(dp);
        }
      } else {
        // Cute snack bowl + crinkly snack pouch
        const bowl = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.11, 0.12, 12),
          new THREE.MeshStandardMaterial({
            color: entity.state.displaced ? '#e76f51' : '#f59e0b',
            roughness: 0.45,
          })
        );
        bowl.position.y = 0.06;
        group.add(bowl);
        const puffs = new THREE.Mesh(
          new THREE.SphereGeometry(0.11, 10, 8),
          new THREE.MeshStandardMaterial({ color: '#fde68a', roughness: 0.7 })
        );
        puffs.scale.set(1, 0.65, 1);
        puffs.position.y = 0.12;
        group.add(puffs);
        const bag = box(0.16, 0.22, 0.07, '#a855f7');
        bag.position.set(-0.14, 0.11, -0.05);
        bag.rotation.z = 0.22;
        group.add(bag);
      }
      break;
    }

    case 'tent': {
      const tentColor =
        typeof entity.properties.tentColor === 'string' ? entity.properties.tentColor : '#e07a5f';
      const groundSheet = box(w, 0.05, d, '#475569', 0.9);
      groundSheet.position.y = 0.025;
      group.add(groundSheet);
      const tentPrism = new THREE.Mesh(
        new THREE.ConeGeometry(Math.max(w, d) * 0.62, 1.45, 4),
        new THREE.MeshStandardMaterial({ color: tentColor, roughness: 0.78 })
      );
      tentPrism.rotation.y = Math.PI / 4;
      tentPrism.scale.set(w / Math.max(0.5, d), 1, 1);
      tentPrism.position.y = 0.74;
      tentPrism.castShadow = true;
      group.add(tentPrism);
      const flapDoor = box(w * 0.34, 0.85, 0.08, '#1e293b', 0.85);
      flapDoor.position.set(0, 0.44, d * 0.35);
      group.add(flapDoor);
      break;
    }

    case 'campfire': {
      // Stone ring pit
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI * 2) / 8;
        const stone = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 8, 8),
          new THREE.MeshStandardMaterial({ color: '#78716c', roughness: 0.9 })
        );
        stone.scale.set(1.2, 0.75, 1);
        stone.position.set(Math.cos(ang) * 0.48, 0.1, Math.sin(ang) * 0.48);
        group.add(stone);
      }
      // Crossed firewood logs
      for (const rot of [0.45, -0.45, 1.5]) {
        const log = box(0.7, 0.11, 0.12, '#6b4226', 0.88);
        log.position.y = 0.11;
        log.rotation.y = rot;
        group.add(log);
      }
      // Glowing embers & flame
      const outerFlame = new THREE.Mesh(
        new THREE.ConeGeometry(0.24, 0.62, 10),
        new THREE.MeshStandardMaterial({
          color: '#f97316',
          emissive: '#ea580c',
          emissiveIntensity: 0.7,
          roughness: 0.3,
        })
      );
      outerFlame.position.y = 0.42;
      group.add(outerFlame);
      const innerFlame = new THREE.Mesh(
        new THREE.ConeGeometry(0.13, 0.38, 8),
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: '#facc15',
          emissiveIntensity: 0.9,
          roughness: 0.25,
        })
      );
      innerFlame.position.y = 0.36;
      group.add(innerFlame);
      break;
    }

    case 'beach_umbrella': {
      const umbrellaColor =
        typeof entity.properties.umbrellaColor === 'string'
          ? entity.properties.umbrellaColor
          : '#fb7185';
      const towel1 = box(0.7, 0.04, 1.15, '#fef3c7', 0.9);
      towel1.position.set(-0.42, 0.02, 0.05);
      group.add(towel1);
      const towel2 = box(0.7, 0.04, 1.15, umbrellaColor, 0.9);
      towel2.position.set(0.42, 0.02, 0.05);
      group.add(towel2);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 1.55, 8),
        new THREE.MeshStandardMaterial({ color: '#d4a373', roughness: 0.7 })
      );
      pole.position.y = 0.78;
      group.add(pole);
      const canopy = new THREE.Mesh(
        new THREE.ConeGeometry(1.05, 0.48, 8),
        new THREE.MeshStandardMaterial({ color: umbrellaColor, roughness: 0.6 })
      );
      canopy.position.y = 1.52;
      canopy.castShadow = true;
      group.add(canopy);
      break;
    }

    case 'fishing_spot': {
      // Wooden pier planks over crystal water + angled fishing rod + bucket
      const deck = box(w * 0.95, 0.14, d * 0.9, '#b08968', 0.8);
      deck.position.y = 0.2;
      group.add(deck);
      for (const px of [-w * 0.4, w * 0.4]) {
        for (const pz of [-d * 0.35, d * 0.35]) {
          const piling = new THREE.Mesh(
            new THREE.CylinderGeometry(0.07, 0.07, 0.48, 8),
            new THREE.MeshStandardMaterial({ color: '#7f5539', roughness: 0.85 })
          );
          piling.position.set(px, 0.24, pz);
          group.add(piling);
        }
      }
      const bucket = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.11, 0.24, 10),
        new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.5 })
      );
      bucket.position.set(-0.35, 0.38, 0.1);
      group.add(bucket);
      const rod = box(0.04, 0.04, 1.35, '#854d0e', 0.6);
      rod.position.set(0.28, 0.65, 0.35);
      rod.rotation.x = -0.45;
      group.add(rod);
      const bobber = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 8, 8),
        new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.35 })
      );
      bobber.position.set(0.28, 0.06, 0.95);
      group.add(bobber);
      break;
    }

    default: {
      const color = entity.state.displaced ? '#e76f51' : '#e8b48c';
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
  const addWallpaperPanel = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    pattern: 'moonlit' | 'cyber' | 'sky' | 'floral' | 'studio' | 'cozy' | 'kitchen'
  ) => {
    const tex = createWallpaperTexture(pattern);
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 })
    );
    panel.position.set(x, y, z);
    panel.receiveShadow = true;
    scene.add(panel);
  };

  const addCanvasPainting = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    frameColor: string,
    tex: THREE.Texture,
    faceAxis: 'x+' | 'x-' | 'z+' | 'z-'
  ) => {
    const frame = box(w, h, d, frameColor, 0.65);
    frame.position.set(x, y, z);
    scene.add(frame);

    const planeW = faceAxis.startsWith('x') ? d * 0.84 : w * 0.84;
    const planeH = h * 0.78;
    const art = new THREE.Mesh(
      new THREE.PlaneGeometry(planeW, planeH),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    const offset = 0.005;
    if (faceAxis === 'z+') {
      art.position.set(x, y, z + d / 2 + offset);
    } else if (faceAxis === 'z-') {
      art.position.set(x, y, z - d / 2 - offset);
      art.rotation.y = Math.PI;
    } else if (faceAxis === 'x+') {
      art.position.set(x + w / 2 + offset, y, z);
      art.rotation.y = Math.PI / 2;
    } else {
      art.position.set(x - w / 2 - offset, y, z);
      art.rotation.y = -Math.PI / 2;
    }
    scene.add(art);
  };

  // 1. Vivianne's room (plum/moonlit quiet aesthetic)
  addWallpaperPanel(0.14, 0.75, 2.75, 0.02, 1.32, 5.1, 'moonlit');
  addCanvasPainting(0.18, 0.92, 3.2, 0.06, 0.68, 0.9, '#4a3b34', getPaintingTexture(5), 'x+');
  addCanvasPainting(2.1, 0.94, 0.18, 0.95, 0.62, 0.06, '#4a3b34', getPaintingTexture(1), 'z+');

  // 2. Nixia's room (deep violet cyber neon + pixel art aesthetic)
  addWallpaperPanel(10.5, 0.68, 0.14, 6.5, 1.24, 0.02, 'cyber');
  const neonStrip = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.08, 0.05),
    new THREE.MeshStandardMaterial({
      color: '#c084fc',
      emissive: '#a855f7',
      emissiveIntensity: 0.85,
      roughness: 0.3,
    })
  );
  neonStrip.position.set(11.9, 1.18, 0.17);
  scene.add(neonStrip);
  addCanvasPainting(9.2, 0.88, 0.18, 1.15, 0.56, 0.06, '#2b2038', getPaintingTexture(8), 'z+');
  addCanvasPainting(7.17, 0.92, 2.7, 0.06, 0.58, 0.85, '#2b2038', getPaintingTexture(4), 'x+');

  // 3. Angela & Hugo's room (pastel sky-blue organizer aesthetic)
  addWallpaperPanel(16.2, 0.68, 0.14, 4.0, 1.24, 0.02, 'sky');
  addWallpaperPanel(21.8, 0.68, 0.14, 3.8, 1.24, 0.02, 'sky');
  addCanvasPainting(
    16.2,
    0.92,
    0.18,
    1.55,
    0.66,
    0.06,
    '#7c5e42',
    createWallPosterTexture('STRATEGY & GARDEN MAP', '#e0f2fe', '#0284c7', '#f59e0b'),
    'z+'
  );
  addCanvasPainting(14.17, 0.92, 2.7, 0.06, 0.62, 0.9, '#7c5e42', getPaintingTexture(7), 'x+');

  // 4. Virelia's room (blush rose floral & tea cottagecore aesthetic)
  addWallpaperPanel(0.14, 0.68, 10.5, 0.02, 1.24, 4.6, 'floral');
  addCanvasPainting(
    0.18,
    0.92,
    9.6,
    0.06,
    0.62,
    0.62,
    '#b88b68',
    createWallPosterTexture('TEA & BLOSSOMS', '#ffe4e6', '#fb7185', '#f59e0b'),
    'x+'
  );
  addCanvasPainting(0.18, 0.92, 11.4, 0.06, 0.55, 0.72, '#b88b68', getPaintingTexture(3), 'x+');

  // 5. Zaria's studio (mint artistic gallery wall)
  addWallpaperPanel(10.5, 0.68, 12.84, 6.4, 1.22, 0.02, 'studio');
  addCanvasPainting(8.9, 0.9, 12.8, 0.68, 0.58, 0.06, '#8c6b4f', getPaintingTexture(0), 'z-');
  addCanvasPainting(10.0, 0.9, 12.8, 0.68, 0.58, 0.06, '#8c6b4f', getPaintingTexture(2), 'z-');
  addCanvasPainting(11.1, 0.9, 12.8, 0.68, 0.58, 0.06, '#8c6b4f', getPaintingTexture(4), 'z-');
  addCanvasPainting(7.17, 0.9, 10.6, 0.06, 0.64, 0.9, '#8c6b4f', getPaintingTexture(6), 'x+');

  // 6. Living room (warm cozy lounge + panoramic sunset art)
  addWallpaperPanel(23.84, 0.72, 11.4, 0.02, 1.24, 2.8, 'cozy');
  addCanvasPainting(23.8, 0.96, 11.4, 0.06, 0.72, 1.65, '#8d6a49', getPaintingTexture(0), 'x-');
  addCanvasPainting(14.17, 0.94, 10.6, 0.06, 0.66, 1.2, '#8d6a49', getPaintingTexture(9), 'x+');

  // 7. Kitchen & Dining (sage backsplash + menu chalkboard & spice shelf)
  addWallpaperPanel(4.2, 0.68, 13.14, 7.6, 1.22, 0.02, 'kitchen');
  addCanvasPainting(
    9.2,
    0.94,
    13.18,
    1.5,
    0.58,
    0.06,
    '#7c5e42',
    createWallPosterTexture("CAFE MENU: PASTRIES & TEA", '#1f2937', '#fde68a', '#86efac'),
    'z+'
  );
}

const wallpaperCache = new Map<string, THREE.CanvasTexture>();
const wallPosterCache = new Map<string, THREE.CanvasTexture>();

function createWallpaperTexture(
  pattern: 'moonlit' | 'cyber' | 'sky' | 'floral' | 'studio' | 'cozy' | 'kitchen'
): THREE.CanvasTexture {
  const cached = wallpaperCache.get(pattern);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const themes: Record<typeof pattern, { bg: string; stripe: string; accent: string }> = {
    moonlit: { bg: '#3f3854', stripe: '#4c4466', accent: '#c4b5fd' },
    cyber: { bg: '#2c2240', stripe: '#3b2d56', accent: '#22d3ee' },
    sky: { bg: '#d8ecf8', stripe: '#c7e2f4', accent: '#ffffff' },
    floral: { bg: '#fce7f3', stripe: '#fbcfe8', accent: '#f472b6' },
    studio: { bg: '#e6f4f1', stripe: '#d2ece7', accent: '#2ec4b6' },
    cozy: { bg: '#f5ebe0', stripe: '#ead8c5', accent: '#d4a373' },
    kitchen: { bg: '#e6efe6', stripe: '#d4e4d4', accent: '#ffffff' },
  };
  const theme = themes[pattern];
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, 256, 128);

  if (pattern === 'kitchen') {
    // Neat subway tile grid
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    for (let y = 0; y < 128; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
      const offset = (y / 24) % 2 === 0 ? 0 : 24;
      for (let x = offset; x < 256; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 24);
        ctx.stroke();
      }
    }
  } else {
    // Vertical aesthetic wallpaper stripes + subtle motifs
    ctx.fillStyle = theme.stripe;
    for (let x = 0; x < 256; x += 32) {
      ctx.fillRect(x, 0, 14, 128);
    }
    ctx.fillStyle = theme.accent;
    for (let x = 16; x < 256; x += 48) {
      for (let y = 24; y < 110; y += 44) {
        ctx.beginPath();
        ctx.arc(x, y, pattern === 'cyber' ? 2.5 : 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  wallpaperCache.set(pattern, tex);
  return tex;
}

function createWallPosterTexture(
  title: string,
  bgColor: string,
  accent1: string,
  accent2: string
): THREE.CanvasTexture {
  const key = `${title}:${bgColor}`;
  const cached = wallPosterCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = accent1;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 240, 112);

  ctx.fillStyle = accent2;
  ctx.beginPath();
  ctx.arc(46, 64, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = accent1;
  ctx.fillRect(78, 72, 144, 6);
  ctx.fillRect(78, 88, 108, 6);

  ctx.fillStyle = bgColor === '#1f2937' ? '#f8fafc' : '#1e293b';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.fillText(title.slice(0, 24), 78, 54);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  wallPosterCache.set(key, tex);
  return tex;
}

const movieTextureCache = new Map<string, THREE.CanvasTexture>();
const paintingTextureCache = new Map<number, THREE.CanvasTexture>();

function getMovieTexture(genre: string): THREE.CanvasTexture {
  const cached = movieTextureCache.get(genre);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;

  const g = genre.toLowerCase();
  const grad = ctx.createLinearGradient(0, 0, 0, 144);
  if (g.includes('sci-fi')) {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#312e81');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 144);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(178, 52, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#a5f3fc';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(178, 52, 42, 10, -0.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    for (const [sx, sy] of [[30, 25], [70, 42], [115, 22], [225, 30], [50, 90]]) {
      ctx.fillRect(sx, sy, 3, 3);
    }
  } else if (g.includes('forest')) {
    grad.addColorStop(0, '#38bdf8');
    grad.addColorStop(0.6, '#bae6fd');
    grad.addColorStop(1, '#4ade80');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 144);
    ctx.fillStyle = '#15803d';
    ctx.beginPath();
    ctx.arc(70, 96, 36, 0, Math.PI * 2);
    ctx.arc(140, 102, 44, 0, Math.PI * 2);
    ctx.arc(205, 92, 32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(46, 36, 16, 0, Math.PI * 2);
    ctx.fill();
  } else if (g.includes('comedy')) {
    grad.addColorStop(0, '#f97316');
    grad.addColorStop(1, '#facc15');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 144);
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(128, 66, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(118, 58, 4, 0, Math.PI * 2);
    ctx.arc(138, 58, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(128, 68, 14, 0.15, Math.PI - 0.15);
    ctx.stroke();
  } else {
    // Cozy Mystery
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.7, '#3b2f63');
    grad.addColorStop(1, '#4c3b4d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 144);
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(195, 38, 16, 0, Math.PI * 2);
    ctx.fill();
    // Cozy lit house windows on screen
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(58, 60, 76, 56);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(72, 74, 18, 18);
    ctx.fillRect(102, 74, 18, 18);
  }

  // Subtle movie title banner at bottom
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(0, 114, 256, 30);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 14px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`NOW PLAYING: ${genre.toUpperCase()}`, 128, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  movieTextureCache.set(genre, tex);
  return tex;
}

function getPaintingTexture(presetIdx: number): THREE.CanvasTexture {
  const idx = ((Math.floor(presetIdx) % 10) + 10) % 10;
  const cached = paintingTextureCache.get(idx);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const palettes: Array<[string, string, string, string]> = [
    ['#fb7185', '#fdba74', '#fef08a', '#166534'], // 0 Sunset Garden
    ['#0f172a', '#1d4ed8', '#fef08a', '#312e81'], // 1 Starry Courtyard
    ['#38bdf8', '#bae6fd', '#0284c7', '#fef3c7'], // 2 Ocean Breeze
    ['#fbcfe8', '#f472b6', '#fdf2f8', '#78350f'], // 3 Cherry Blossoms
    ['#18181b', '#ec4899', '#22d3ee', '#a3e635'], // 4 Abstract Neon
    ['#1e1b4b', '#4338ca', '#fde68a', '#09090b'], // 5 Moonlit Cat
    ['#64748b', '#94a3b8', '#bae6fd', '#334155'], // 6 Rainy Window
    ['#7dd3fc', '#fde047', '#eab308', '#65a30d'], // 7 Golden Meadow
    ['#09090b', '#7c3aed', '#f43f5e', '#38bdf8'], // 8 Cyber Skyline
    ['#fef3c7', '#f59e0b', '#78350f', '#dcfce7'], // 9 Warm Teacup
  ];

  const [c1, c2, c3, c4] = palettes[idx];
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, c1);
  grad.addColorStop(0.65, c2);
  grad.addColorStop(1, c4);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 160, 128);

  if (idx === 4) {
    // Abstract Neon shapes
    ctx.fillStyle = c2;
    ctx.beginPath();
    ctx.arc(52, 58, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c3;
    ctx.fillRect(78, 32, 48, 48);
    ctx.fillStyle = c4;
    ctx.beginPath();
    ctx.moveTo(24, 110);
    ctx.lineTo(80, 50);
    ctx.lineTo(132, 110);
    ctx.fill();
  } else if (idx === 5) {
    // Moonlit Cat
    ctx.fillStyle = c3;
    ctx.beginPath();
    ctx.arc(112, 34, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c4;
    ctx.beginPath();
    ctx.arc(72, 86, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(72, 58, 14, 0, Math.PI * 2);
    ctx.fill();
  } else if (idx === 8) {
    // Cyber Skyline
    ctx.fillStyle = '#1e1b4b';
    ctx.fillRect(14, 52, 26, 76);
    ctx.fillRect(46, 34, 30, 94);
    ctx.fillRect(84, 48, 28, 80);
    ctx.fillRect(118, 28, 26, 100);
    ctx.fillStyle = c4;
    ctx.fillRect(52, 46, 6, 6);
    ctx.fillRect(124, 40, 6, 6);
    ctx.fillStyle = c3;
    ctx.fillRect(20, 64, 6, 6);
  } else {
    // Scenic sun/moon + hills/blossoms
    ctx.fillStyle = c3;
    ctx.beginPath();
    ctx.arc(114, 38, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c4;
    ctx.beginPath();
    ctx.ellipse(80, 124, 95, 38, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c1;
    for (const [bx, by] of [[32, 82], [58, 72], [96, 86], [128, 76]]) {
      ctx.beginPath();
      ctx.arc(bx, by, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  paintingTextureCache.set(idx, tex);
  return tex;
}

function buildPlushieGroup(kind: string, color: string, displaced: boolean): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.78 });
  const bellyMat = new THREE.MeshStandardMaterial({ color: '#fff8f3', roughness: 0.8 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.4 });
  const noseMat = new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.5 });

  // Chubby plush body
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 12), mat);
  body.scale.set(1.05, 0.92, 0.95);
  body.position.y = 0.14;
  body.castShadow = true;
  g.add(body);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), bellyMat);
  belly.position.set(0, 0.13, 0.08);
  g.add(belly);

  // Cute round head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 12), mat);
  head.position.set(0, 0.31, 0.02);
  head.castShadow = true;
  g.add(head);

  // Ears by plushie type
  if (kind === 'bunny') {
    for (const ex of [-0.065, 0.065]) {
      const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.16, 10), mat);
      ear.position.set(ex, 0.47, 0.01);
      ear.rotation.z = ex < 0 ? 0.18 : -0.18;
      g.add(ear);
    }
  } else if (kind === 'bear') {
    for (const ex of [-0.095, 0.095]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 10), mat);
      ear.position.set(ex, 0.42, 0.01);
      g.add(ear);
    }
  } else {
    // Cat pointy ears
    for (const ex of [-0.075, 0.075]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.095, 8), mat);
      ear.position.set(ex, 0.43, 0.01);
      ear.rotation.z = ex < 0 ? 0.25 : -0.25;
      g.add(ear);
    }
  }

  // Eyes & nose
  for (const ex of [-0.048, 0.048]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), eyeMat);
    eye.position.set(ex, 0.32, 0.145);
    g.add(eye);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), noseMat);
  nose.position.set(0, 0.295, 0.155);
  g.add(nose);

  // Little round tail
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), bellyMat);
  tail.position.set(0, 0.11, -0.16);
  g.add(tail);

  if (displaced) {
    g.rotation.z = 0.48;
    g.position.y = 0.05;
  }
  return g;
}

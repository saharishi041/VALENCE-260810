import * as THREE from 'three';
import type { AABBCollider, MapSpec } from '../../../shared/types/game.ts';
import { createFloorStencilTexture, createSurfaceMaps } from './TextureGenerator.ts';

function scaleBoxUVs(geo: THREE.BoxGeometry, w: number, h: number, d: number, tile = 3.2): void {
  const uv = geo.attributes.uv;
  // BoxGeometry has 6 faces * 4 vertices = 24 UVs: +X, -X, +Y, -Y, +Z, -Z
  const faceScales: Array<[number, number]> = [
    [d / tile, h / tile], // +X
    [d / tile, h / tile], // -X
    [w / tile, d / tile], // +Y
    [w / tile, d / tile], // -Y
    [w / tile, h / tile], // +Z
    [w / tile, h / tile], // -Z
  ];
  for (let face = 0; face < 6; face++) {
    const [sx, sy] = faceScales[face];
    for (let v = 0; v < 4; v++) {
      const idx = face * 4 + v;
      uv.setXY(idx, uv.getX(idx) * sx, uv.getY(idx) * sy);
    }
  }
  uv.needsUpdate = true;
}

function buildRampGeometry(c: AABBCollider): THREE.BufferGeometry {
  const w = c.maxX - c.minX;
  const h = c.maxY - c.minY;
  const d = c.maxZ - c.minZ;
  const shape = new THREE.Shape();

  if (c.rampAxis === 'z') {
    if (c.rampDir === -1) {
      shape.moveTo(0, 0);
      shape.lineTo(d, 0);
      shape.lineTo(0, h);
    } else {
      shape.moveTo(0, 0);
      shape.lineTo(d, 0);
      shape.lineTo(d, h);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false });
    geo.rotateY(-Math.PI / 2);
    geo.translate(c.maxX, c.minY, c.minZ);
    geo.computeVertexNormals();
    return geo;
  } else {
    if (c.rampDir === -1) {
      shape.moveTo(0, 0);
      shape.lineTo(w, 0);
      shape.lineTo(0, h);
    } else {
      shape.moveTo(0, 0);
      shape.lineTo(w, 0);
      shape.lineTo(w, h);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    geo.translate(c.minX, c.minY, c.minZ);
    geo.computeVertexNormals();
    return geo;
  }
}

function buildSculptedArch(spanW: number, height: number, depth: number, mat: THREE.Material): THREE.Mesh {
  const outer = new THREE.Shape();
  const hw = spanW / 2;
  outer.moveTo(-hw, 0);
  outer.lineTo(-hw, height);
  outer.lineTo(hw, height);
  outer.lineTo(hw, 0);
  outer.lineTo(hw * 0.68, 0);
  outer.lineTo(hw * 0.68, height * 0.56);
  outer.absarc(0, height * 0.56, hw * 0.68, 0, Math.PI, false);
  outer.lineTo(-hw * 0.68, 0);
  outer.closePath();

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -depth / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export interface MapAnimatedProp {
  mesh: THREE.Object3D;
  axis: 'x' | 'y' | 'z';
  speed: number;
}

export function buildMapSceneGroup(
  map: MapSpec,
  maxAnisotropy: number,
  shadowsEnabled: boolean
): {
  mapGroup: THREE.Group;
  coreMesh: THREE.Group;
  droppedCoreMesh: THREE.Group;
  buyBarrierGroup: THREE.Group;
  siteRings: THREE.Mesh[];
  animatedProps: MapAnimatedProp[];
} {
  const mapGroup = new THREE.Group();
  const siteRings: THREE.Mesh[] = [];
  const animatedProps: MapAnimatedProp[] = [];

  const floorKind =
    map.id === 'vespera_quay'
      ? 'floor_stone'
      : map.id === 'kharak_array'
        ? 'floor_sand'
        : 'floor_tech';

  const floorSet = createSurfaceMaps(floorKind, map.theme.floorColor, map.theme.accentColor, maxAnisotropy);
  floorSet.map.repeat.set(22, 18);
  floorSet.bumpMap.repeat.set(22, 18);
  floorSet.roughnessMap.repeat.set(22, 18);

  const concreteSet = createSurfaceMaps(
    'concrete',
    map.id === 'vespera_quay' ? '#CFC5B4' : '#333D4D',
    map.theme.accentColor,
    maxAnisotropy
  );
  const metalSet = createSurfaceMaps('metal', '#283242', map.theme.accentColor, maxAnisotropy);
  const crateSet = createSurfaceMaps('crate', '#4A433B', map.theme.accentColor, maxAnisotropy);
  const stoneSet = createSurfaceMaps('stone', '#DDD3C2', map.theme.accentColor, maxAnisotropy);
  const sandSet = createSurfaceMaps('sandstone', '#B87A4B', map.theme.accentColor, maxAnisotropy);

  const matMap: Record<AABBCollider['material'], THREE.MeshStandardMaterial> = {
    concrete: new THREE.MeshStandardMaterial({
      map: concreteSet.map,
      bumpMap: concreteSet.bumpMap,
      bumpScale: 0.035,
      roughnessMap: concreteSet.roughnessMap,
      roughness: 0.84,
      metalness: 0.14,
    }),
    metal: new THREE.MeshStandardMaterial({
      map: metalSet.map,
      bumpMap: metalSet.bumpMap,
      bumpScale: 0.025,
      roughnessMap: metalSet.roughnessMap,
      roughness: 0.34,
      metalness: 0.78,
    }),
    crate: new THREE.MeshStandardMaterial({
      map: crateSet.map,
      bumpMap: crateSet.bumpMap,
      bumpScale: 0.045,
      roughnessMap: crateSet.roughnessMap,
      roughness: 0.62,
      metalness: 0.28,
    }),
    stone: new THREE.MeshStandardMaterial({
      map: stoneSet.map,
      bumpMap: stoneSet.bumpMap,
      bumpScale: 0.04,
      roughnessMap: stoneSet.roughnessMap,
      roughness: 0.78,
      metalness: 0.05,
    }),
    sandstone: new THREE.MeshStandardMaterial({
      map: sandSet.map,
      bumpMap: sandSet.bumpMap,
      bumpScale: 0.05,
      roughnessMap: sandSet.roughnessMap,
      roughness: 0.9,
      metalness: 0.04,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.36,
      roughness: 0.08,
      metalness: 0.15,
    }),
    barrier: new THREE.MeshStandardMaterial({
      color: '#00D1B2',
      transparent: true,
      opacity: 0.5,
      roughness: 0.2,
    }),
  };

  // Extended terrain base
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorSet.map,
    bumpMap: floorSet.bumpMap,
    bumpScale: 0.025,
    roughnessMap: floorSet.roughnessMap,
    roughness: map.id === 'helios_foundry' ? 0.54 : 0.84,
    metalness: map.id === 'helios_foundry' ? 0.18 : 0.04,
  });
  const arenaW = map.bounds.maxX - map.bounds.minX;
  const arenaD = map.bounds.maxZ - map.bounds.minZ;
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(arenaW + 12, arenaD + 12), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = shadowsEnabled;
  mapGroup.add(floorMesh);

  // Stenciled floor callout decals (A, B, MID / PLAZA / RELAY)
  if (map.stencils) {
    for (const st of map.stencils) {
      const stencilTex = createFloorStencilTexture(st.text, st.color ?? map.theme.accentColor);
      const stMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(4.2, 4.2),
        new THREE.MeshBasicMaterial({
          map: stencilTex,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
        })
      );
      stMesh.rotation.x = -Math.PI / 2;
      if (st.rotY) stMesh.rotation.z = st.rotY;
      stMesh.position.set(st.x, 0.025, st.z);
      mapGroup.add(stMesh);
    }
  }

  // Outer perimeter & signature map landmarks
  const trimMat = new THREE.MeshStandardMaterial({
    color: map.theme.accentColor,
    roughness: 0.3,
    metalness: 0.65,
    emissive: map.theme.accentColor,
    emissiveIntensity: 0.18,
  });

  if (map.theme.perimeterType === 'coastal') {
    const sea = new THREE.Mesh(
      new THREE.PlaneGeometry(440, 440),
      new THREE.MeshStandardMaterial({ color: '#1769AA', roughness: 0.14, metalness: 0.72 })
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -1.2;
    mapGroup.add(sea);

    // Coastal cliff instanced mesh
    const cliffGeo = new THREE.DodecahedronGeometry(15, 1);
    const cliffMat = new THREE.MeshStandardMaterial({ color: '#8C7A65', roughness: 0.9 });
    const cliffInst = new THREE.InstancedMesh(cliffGeo, cliffMat, 14);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2;
      const dist = 92 + (i % 3) * 18;
      dummy.position.set(Math.cos(angle) * dist, 2, Math.sin(angle) * dist);
      dummy.scale.set(1.3 + (i % 2) * 0.4, 0.7 + (i % 3) * 0.35, 1.2);
      dummy.rotation.y = angle;
      dummy.updateMatrix();
      cliffInst.setMatrixAt(i, dummy.matrix);
    }
    mapGroup.add(cliffInst);

    // Vespera Mid Fountain Water & Spire Ornament
    const fountainWater = new THREE.Mesh(
      new THREE.CylinderGeometry(2.65, 2.65, 0.18, 24),
      new THREE.MeshStandardMaterial({ color: '#38BDF8', roughness: 0.08, metalness: 0.75, emissive: '#0284C7', emissiveIntensity: 0.25 })
    );
    fountainWater.position.set(0, 1.28, -1);
    mapGroup.add(fountainWater);

    // Roman Travertine Arches framing A/B Promenade gateways
    const archMat = matMap.stone;
    const archA = buildSculptedArch(7.5, 5.4, 2.2, archMat);
    archA.position.set(-26.5, 0, 6.5);
    const archB = buildSculptedArch(7.5, 5.4, 2.2, archMat);
    archB.position.set(26.5, 0, 7);
    const archMidW = buildSculptedArch(7.5, 5.4, 2.2, archMat);
    archMidW.rotation.y = Math.PI / 2;
    archMidW.position.set(-13.5, 0, -5);
    const archMidE = buildSculptedArch(7.5, 5.4, 2.2, archMat);
    archMidE.rotation.y = Math.PI / 2;
    archMidE.position.set(13.5, 0, -5);
    mapGroup.add(archA, archB, archMidW, archMidE);

    // Belltower Spire Crown at B
    const spireRoof = new THREE.Mesh(
      new THREE.ConeGeometry(2.9, 3.2, 4),
      new THREE.MeshStandardMaterial({ color: '#C25E3A', roughness: 0.7 })
    );
    spireRoof.rotation.y = Math.PI / 4;
    spireRoof.position.set(27, 8.1, -10.5);
    mapGroup.add(spireRoof);
  } else if (map.theme.perimeterType === 'desert') {
    const desertFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(440, 440),
      new THREE.MeshStandardMaterial({ color: '#B47D4E', roughness: 0.94, metalness: 0.02 })
    );
    desertFloor.rotation.x = -Math.PI / 2;
    desertFloor.position.y = -0.25;
    mapGroup.add(desertFloor);

    // Instanced Desert Mesas
    const mesaInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(8, 15, 22, 7),
      new THREE.MeshStandardMaterial({ color: '#9C5C36', roughness: 0.92 }),
      14
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2;
      const dist = 78 + (i % 3) * 20;
      dummy.position.set(Math.cos(angle) * dist, 8, Math.sin(angle) * dist);
      dummy.scale.set(1, 0.8 + (i % 3) * 0.3, 1);
      dummy.updateMatrix();
      mesaInst.setMatrixAt(i, dummy.matrix);
    }
    mapGroup.add(mesaInst);

    // Kharak Rotating Radar Array on Site A Pedestal
    const radarHead = new THREE.Group();
    const radarArm = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.4, 0.6), matMap.metal);
    const radarDish = new THREE.Mesh(
      new THREE.SphereGeometry(2.3, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.42),
      new THREE.MeshStandardMaterial({ color: '#E2E8F0', roughness: 0.35, metalness: 0.6, side: THREE.DoubleSide })
    );
    radarDish.rotation.x = 1.05;
    radarDish.position.y = 0.8;
    radarHead.add(radarArm, radarDish);
    radarHead.position.set(-27.5, 5.1, -10.5);
    mapGroup.add(radarHead);
    animatedProps.push({ mesh: radarHead, axis: 'y', speed: 0.55 });

    // B-Site Munitions Silo Dome
    const siloDome = new THREE.Mesh(
      new THREE.SphereGeometry(2.05, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      matMap.metal
    );
    siloDome.position.set(27, 4.8, -11);
    mapGroup.add(siloDome);

    // Tensioned Desert Shade Canopies over Mid & A/B entrances
    const canopyMat = new THREE.MeshStandardMaterial({
      color: '#D97706',
      roughness: 0.9,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
    });
    for (const [cx, cy, cz, w, d] of [
      [-26.5, 5.85, 6.5, 8.2, 4.4],
      [26.5, 5.85, 6.5, 8.2, 4.4],
      [0, 5.2, -2, 10.5, 8.0],
    ]) {
      const canopy = new THREE.Mesh(new THREE.PlaneGeometry(w, d), canopyMat);
      canopy.rotation.x = -Math.PI / 2 + 0.08;
      canopy.position.set(cx, cy, cz);
      mapGroup.add(canopy);
    }
  } else {
    // Helios Foundry Orbital Skyline + Animated Reactor Turbine + Cryo Tanks
    const deck = new THREE.Mesh(
      new THREE.PlaneGeometry(440, 440),
      new THREE.MeshStandardMaterial({ color: '#0A101B', roughness: 0.65, metalness: 0.4 })
    );
    deck.rotation.x = -Math.PI / 2;
    deck.position.y = -1.5;
    mapGroup.add(deck);

    // Instanced orbital towers + emissive skyline beacons
    const towerInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(10, 32, 10),
      new THREE.MeshStandardMaterial({ color: '#182233', roughness: 0.4, metalness: 0.65 }),
      16
    );
    const beaconInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(10.3, 0.45, 10.3),
      new THREE.MeshBasicMaterial({ color: map.theme.accentColor }),
      16
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2;
      const dist = 74 + (i % 3) * 16;
      const sy = 0.75 + (i % 5) * 0.3;
      dummy.position.set(Math.cos(angle) * dist, 12 * sy - 4, Math.sin(angle) * dist);
      dummy.scale.set(1, sy, 1);
      dummy.updateMatrix();
      towerInst.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 26 * sy - 4;
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beaconInst.setMatrixAt(i, dummy.matrix);
    }
    mapGroup.add(towerInst, beaconInst);

    // Helios Site A Spinning Plasma Reactor Ring above reactor plinth
    const reactorRing = new THREE.Group();
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(2.3, 0.22, 10, 28),
      new THREE.MeshStandardMaterial({
        color: '#00D1B2',
        emissive: '#00D1B2',
        emissiveIntensity: 1.2,
        metalness: 0.8,
        roughness: 0.2,
      })
    );
    torus.rotation.x = Math.PI / 2.6;
    const innerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.45, 0.14, 8, 22),
      new THREE.MeshStandardMaterial({ color: '#38BDF8', emissive: '#0EA5E9', emissiveIntensity: 1.1 })
    );
    innerRing.rotation.y = Math.PI / 3;
    reactorRing.add(torus, innerRing);
    reactorRing.position.set(-27, 6.2, -10);
    mapGroup.add(reactorRing);
    animatedProps.push({ mesh: reactorRing, axis: 'y', speed: 1.2 });

    // Helios Site B Dual Cryo Glass Cylinders
    const cryoGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.1, 3.6, 16),
      new THREE.MeshStandardMaterial({
        color: '#22D3EE',
        emissive: '#06B6D4',
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.72,
      })
    );
    cryoGlass.position.set(26, 2.4, -11);
    mapGroup.add(cryoGlass);

    // Overhead Steel Gantry Trusses spanning A & B bays
    for (const [gx, gz] of [
      [-27, -10],
      [27, -10],
    ]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(16, 0.45, 0.65), matMap.metal);
      beam.position.set(gx, 6.4, gz);
      mapGroup.add(beam);
    }
  }

  // Build every collider mesh cleanly with proportional world-space UVs
  for (const c of map.colliders) {
    const baseMat = matMap[c.material] ?? matMap.concrete;
    const mat = c.color
      ? new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.45, metalness: 0.55 })
      : baseMat;

    if (c.isRamp) {
      const rampMesh = new THREE.Mesh(buildRampGeometry(c), mat);
      rampMesh.castShadow = shadowsEnabled;
      rampMesh.receiveShadow = shadowsEnabled;
      mapGroup.add(rampMesh);
    } else {
      const w = c.maxX - c.minX;
      const h = c.maxY - c.minY;
      const d = c.maxZ - c.minZ;
      const geo = new THREE.BoxGeometry(w, h, d);
      scaleBoxUVs(geo, w, h, d, c.material === 'crate' ? Math.max(w, h, d) : 3.2);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((c.minX + c.maxX) / 2, (c.minY + c.maxY) / 2, (c.minZ + c.maxZ) / 2);
      mesh.castShadow = shadowsEnabled && c.material !== 'glass';
      mesh.receiveShadow = shadowsEnabled;
      mapGroup.add(mesh);

      // Architectural rim trim on taller non-lintel walls
      if (h >= 2.2 && c.minY < 0.5 && !c.id.includes('_wall_')) {
        const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.14, d + 0.08), trimMat);
        trim.position.set((c.minX + c.maxX) / 2, c.maxY - 0.12, (c.minZ + c.maxZ) / 2);
        mapGroup.add(trim);
      }
    }
  }

  // Translucent Buy-Phase Energy Barriers (shown only during BUY phase)
  const buyBarrierGroup = new THREE.Group();
  const buyBarrierMat = new THREE.MeshBasicMaterial({
    color: '#00D1B2',
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const buyEdgeMat = new THREE.MeshBasicMaterial({ color: '#5EEAD4' });
  for (const bb of map.buyBarriers) {
    const w = bb.maxX - bb.minX;
    const h = bb.maxY - bb.minY;
    const d = bb.maxZ - bb.minZ;
    const cx = (bb.minX + bb.maxX) / 2;
    const cy = (bb.minY + bb.maxY) / 2;
    const cz = (bb.minZ + bb.maxZ) / 2;
    const shield = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), buyBarrierMat);
    shield.position.set(cx, cy, cz);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d + 0.06), buyEdgeMat);
    topBar.position.set(cx, bb.maxY - 0.06, cz);
    buyBarrierGroup.add(shield, topBar);
  }
  buyBarrierGroup.visible = false;
  mapGroup.add(buyBarrierGroup);

  // Holographic Bomb Site Rings, Volumetric Beacons & Kinetic Markers
  for (const site of map.bombSites) {
    const isA = site.id === 'A';
    const siteColor = isA ? '#FF3B4E' : '#00D1B2';
    const siteAccent = isA ? '#FDA4AF' : '#5EEAD4';

    // 1. Double concentric holographic ground rings
    const ringMat = new THREE.MeshBasicMaterial({
      color: siteColor,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(site.radius - 0.28, site.radius, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(site.x, 0.04, site.z);

    const innerRingMat = new THREE.MeshBasicMaterial({
      color: siteAccent,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.45,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(site.radius * 0.45, site.radius * 0.48, 36), innerRingMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.set(site.x, 0.045, site.z);
    mapGroup.add(ring, innerRing);
    siteRings.push(ring);

    // 2. High-intensity vertical beacon column beam
    const beamGeo = new THREE.CylinderGeometry(0.35, 0.75, 16, 16, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: siteColor,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(site.x, 8, site.z);
    mapGroup.add(beam);

    // 3. Floating kinetic holographic site marker
    const markerGroup = new THREE.Group();
    const marker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.65, 0),
      new THREE.MeshStandardMaterial({
        color: siteColor,
        emissive: siteColor,
        emissiveIntensity: 0.85,
        metalness: 0.8,
        roughness: 0.2,
      })
    );
    const markerOrbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.1, 0.05, 8, 24),
      new THREE.MeshBasicMaterial({ color: siteAccent, transparent: true, opacity: 0.75 })
    );
    markerOrbitRing.rotation.x = Math.PI / 3;
    markerGroup.add(marker, markerOrbitRing);
    markerGroup.position.set(site.x, 4.8, site.z);
    mapGroup.add(markerGroup);
    animatedProps.push({ mesh: markerGroup, axis: 'y', speed: 1.1 });
  }

  // Planted Core Device
  const coreMesh = new THREE.Group();
  coreMesh.visible = false;
  const coreBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.4, 0.25, 8),
    new THREE.MeshStandardMaterial({ color: '#1E293B', metalness: 0.8, roughness: 0.25 })
  );
  coreBase.position.y = 0.125;
  const coreOrb = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.24, 1),
    new THREE.MeshStandardMaterial({
      color: '#FF3B4E',
      emissive: '#FF3B4E',
      emissiveIntensity: 1.5,
    })
  );
  coreOrb.position.y = 0.55;
  const corePulseRing = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.68, 24),
    new THREE.MeshBasicMaterial({ color: '#FF3B4E', side: THREE.DoubleSide, transparent: true, opacity: 0.8 })
  );
  corePulseRing.rotation.x = -Math.PI / 2;
  corePulseRing.position.y = 0.05;
  coreMesh.add(coreBase, coreOrb, corePulseRing);
  mapGroup.add(coreMesh);

  // Dropped Core Pickup Beacon
  const droppedCoreMesh = new THREE.Group();
  droppedCoreMesh.visible = false;
  const dOrb = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.26, 0),
    new THREE.MeshStandardMaterial({ color: '#FACC15', emissive: '#EAB308', emissiveIntensity: 1.2 })
  );
  dOrb.position.y = 0.45;
  const dRing = new THREE.Mesh(
    new THREE.RingGeometry(0.65, 0.82, 24),
    new THREE.MeshBasicMaterial({ color: '#FACC15', side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
  );
  dRing.rotation.x = -Math.PI / 2;
  dRing.position.y = 0.05;
  droppedCoreMesh.add(dOrb, dRing);
  mapGroup.add(droppedCoreMesh);

  return { mapGroup, coreMesh, droppedCoreMesh, buyBarrierGroup, siteRings, animatedProps };
}

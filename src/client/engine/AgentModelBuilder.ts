import * as THREE from 'three';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';

export type RigTeamMode = 'showcase' | 'ally' | 'enemy';

export interface AgentRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Group;
  outlineRing: THREE.Mesh;
  shadowDisc: THREE.Mesh;
  agentId: string;
  teamMode: RigTeamMode;
  nameSprite: THREE.Sprite | null;
  walkPhase: number;
  strideAmp: number;
  updateTag: (name: string, hp: number, maxHp: number, revealed: boolean) => void;
  setBuffState: (cloaked: boolean, overdrive: boolean, revealed: boolean) => void;
}

export interface BuildAgentRigOptions {
  teamMode?: RigTeamMode;
  playerName?: string;
}

function createBeveledChestGeometry(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.26, -0.18);
  shape.lineTo(0.26, -0.18);
  shape.lineTo(0.31, 0.06);
  shape.lineTo(0.21, 0.21);
  shape.lineTo(-0.21, 0.21);
  shape.lineTo(-0.31, 0.06);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.3,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.028,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

function blendHex(hexA: string, hexB: string, t: number): THREE.Color {
  const cA = new THREE.Color(hexA);
  const cB = new THREE.Color(hexB);
  return cA.lerp(cB, t);
}

// Shared static geometries reused across every spawned agent rig (never disposed per-rig)
const SHARED_RIG_GEOS = (() => {
  const legGeo = new THREE.BoxGeometry(0.19, 0.72, 0.21);
  legGeo.translate(0, -0.36, 0);
  const shadowDiscGeo = new THREE.PlaneGeometry(1.22, 1.22);
  const outlineRingAllyGeo = new THREE.RingGeometry(0.42, 0.52, 24);
  const outlineRingEnemyGeo = new THREE.RingGeometry(0.44, 0.56, 24);
  const bootGeo = new THREE.BoxGeometry(0.21, 0.16, 0.27);
  const shinGeo = new THREE.BoxGeometry(0.205, 0.26, 0.07);
  const kneeGeo = new THREE.BoxGeometry(0.16, 0.11, 0.05);
  const torsoGeo = new THREE.BoxGeometry(0.47, 0.64, 0.28);
  const beltGeo = new THREE.BoxGeometry(0.51, 0.1, 0.32);
  const buckleGeo = new THREE.BoxGeometry(0.14, 0.08, 0.04);
  const chestGeo = createBeveledChestGeometry();
  const collarGeo = new THREE.CylinderGeometry(0.18, 0.23, 0.1, 10);
  const chestBeaconGeo = new THREE.BoxGeometry(0.28, 0.06, 0.04);
  const pauldronGeo = new THREE.BoxGeometry(0.2, 0.16, 0.29);
  const shoulderStripGeo = new THREE.BoxGeometry(0.045, 0.055, 0.31);
  const packGeo = new THREE.BoxGeometry(0.33, 0.36, 0.17);
  const packBeaconGeo = new THREE.BoxGeometry(0.14, 0.22, 0.05);
  const helmetGeo = new THREE.BoxGeometry(0.31, 0.32, 0.33);
  const chinGuardGeo = new THREE.BoxGeometry(0.25, 0.09, 0.14);
  const backHeadLightGeo = new THREE.BoxGeometry(0.16, 0.06, 0.04);
  const leftArmGeo = new THREE.BoxGeometry(0.135, 0.48, 0.15);
  const gauntletLGeo = new THREE.BoxGeometry(0.15, 0.18, 0.165);
  const rSleeveGeo = new THREE.BoxGeometry(0.135, 0.44, 0.15);
  const rGauntletGeo = new THREE.BoxGeometry(0.15, 0.17, 0.165);
  const heldGunGeo = new THREE.BoxGeometry(0.075, 0.11, 0.52);
  const gunRailGeo = new THREE.BoxGeometry(0.045, 0.035, 0.34);

  const set = new Set<THREE.BufferGeometry>([
    legGeo,
    shadowDiscGeo,
    outlineRingAllyGeo,
    outlineRingEnemyGeo,
    bootGeo,
    shinGeo,
    kneeGeo,
    torsoGeo,
    beltGeo,
    buckleGeo,
    chestGeo,
    collarGeo,
    chestBeaconGeo,
    pauldronGeo,
    shoulderStripGeo,
    packGeo,
    packBeaconGeo,
    helmetGeo,
    chinGuardGeo,
    backHeadLightGeo,
    leftArmGeo,
    gauntletLGeo,
    rSleeveGeo,
    rGauntletGeo,
    heldGunGeo,
    gunRailGeo,
  ]);
  for (const g of set) g.userData.sharedRigGeo = true;

  return {
    legGeo,
    shadowDiscGeo,
    outlineRingAllyGeo,
    outlineRingEnemyGeo,
    bootGeo,
    shinGeo,
    kneeGeo,
    torsoGeo,
    beltGeo,
    buckleGeo,
    chestGeo,
    collarGeo,
    chestBeaconGeo,
    pauldronGeo,
    shoulderStripGeo,
    packGeo,
    packBeaconGeo,
    helmetGeo,
    chinGuardGeo,
    backHeadLightGeo,
    leftArmGeo,
    gauntletLGeo,
    rSleeveGeo,
    rGauntletGeo,
    heldGunGeo,
    gunRailGeo,
  };
})();

export function buildAgentRig(
  agentId: string,
  teamColorHex: string,
  contactShadowTex: THREE.Texture,
  options: BuildAgentRigOptions = {}
): AgentRig {
  const agent = AGENT_BY_ID[agentId] ?? AGENT_BY_ID.kael;
  const teamMode: RigTeamMode = options.teamMode ?? 'showcase';
  const isAlly = teamMode === 'ally';
  const isEnemy = teamMode === 'enemy';

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  // Preserve signature agent palette in showcase; in matches blend armor slightly toward team tint while keeping agent silhouette & accents crisp
  const armorColor = isAlly
    ? blendHex(agent.primaryColor, '#0F4C5C', 0.48)
    : isEnemy
      ? blendHex(agent.primaryColor, '#641220', 0.56)
      : new THREE.Color(agent.primaryColor);

  const trimColor = isAlly
    ? blendHex(agent.accentColor, '#2DD4BF', 0.55)
    : isEnemy
      ? blendHex(agent.accentColor, '#FF3B4E', 0.6)
      : new THREE.Color(agent.accentColor);

  const undersuitColor = isAlly ? '#142030' : isEnemy ? '#1D1218' : '#161B26';
  const visorColor = isAlly ? '#5EEAD4' : isEnemy ? '#FF4D5E' : agent.visorColor;
  const emissiveAccent = isAlly ? '#00E5CC' : isEnemy ? '#FF3B4E' : agent.accentColor;

  const armorMat = new THREE.MeshStandardMaterial({
    color: armorColor,
    emissive: isAlly ? '#083344' : isEnemy ? '#3B0712' : '#000000',
    emissiveIntensity: isAlly ? 0.25 : isEnemy ? 0.35 : 0.05,
    metalness: 0.58,
    roughness: 0.32,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    emissive: isAlly ? '#0D9488' : isEnemy ? '#E11D48' : agent.accentColor,
    emissiveIntensity: isAlly ? 0.42 : isEnemy ? 0.58 : 0.18,
    metalness: 0.72,
    roughness: 0.22,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: '#0F1520',
    metalness: 0.78,
    roughness: 0.28,
  });
  const undersuitMat = new THREE.MeshStandardMaterial({
    color: undersuitColor,
    metalness: 0.14,
    roughness: 0.82,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: visorColor,
    emissive: emissiveAccent,
    emissiveIntensity: isEnemy ? 1.5 : isAlly ? 1.25 : 1.05,
    metalness: 0.2,
    roughness: 0.12,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: emissiveAccent,
    emissive: emissiveAccent,
    emissiveIntensity: isEnemy ? 1.55 : isAlly ? 1.25 : 0.95,
    metalness: 0.15,
    roughness: 0.18,
  });
  const agentSigMat = new THREE.MeshStandardMaterial({
    color: agent.accentColor,
    emissive: agent.accentColor,
    emissiveIntensity: teamMode === 'showcase' ? 0.9 : 0.55,
    metalness: 0.35,
    roughness: 0.25,
  });

  // Ground contact shadow disc (prevents floating look)
  const shadowDisc = new THREE.Mesh(
    SHARED_RIG_GEOS.shadowDiscGeo,
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.02;
  root.add(shadowDisc);

  // Team identification ground ring
  const outlineRing = new THREE.Mesh(
    isEnemy ? SHARED_RIG_GEOS.outlineRingEnemyGeo : SHARED_RIG_GEOS.outlineRingAllyGeo,
    new THREE.MeshBasicMaterial({
      color: isAlly ? '#2DD4BF' : isEnemy ? '#FF3B4E' : teamColorHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: isEnemy ? 0.86 : 0.72,
    })
  );
  outlineRing.rotation.x = -Math.PI / 2;
  outlineRing.position.y = 0.03;
  root.add(outlineRing);

  // Articulated Legs with boots + knee guards
  const leftLeg = new THREE.Mesh(SHARED_RIG_GEOS.legGeo, undersuitMat);
  leftLeg.position.set(-0.145, 0.74, 0);

  const rightLeg = new THREE.Mesh(SHARED_RIG_GEOS.legGeo, undersuitMat);
  rightLeg.position.set(0.145, 0.74, 0);

  const bootL = new THREE.Mesh(SHARED_RIG_GEOS.bootGeo, darkMetalMat);
  bootL.position.set(0, -0.64, -0.025);
  const bootR = new THREE.Mesh(SHARED_RIG_GEOS.bootGeo, darkMetalMat);
  bootR.position.set(0, -0.64, -0.025);

  const shinL = new THREE.Mesh(SHARED_RIG_GEOS.shinGeo, armorMat);
  shinL.position.set(0, -0.37, -0.1);
  const shinR = new THREE.Mesh(SHARED_RIG_GEOS.shinGeo, armorMat);
  shinR.position.set(0, -0.37, -0.1);

  const kneeL = new THREE.Mesh(SHARED_RIG_GEOS.kneeGeo, trimMat);
  kneeL.position.set(0, -0.22, -0.12);
  const kneeR = new THREE.Mesh(SHARED_RIG_GEOS.kneeGeo, trimMat);
  kneeR.position.set(0, -0.22, -0.12);

  leftLeg.add(bootL, shinL, kneeL);
  rightLeg.add(bootR, shinR, kneeR);

  // Torso Core + Tactical Utility Belt + Beveled Chestplate
  const torso = new THREE.Mesh(SHARED_RIG_GEOS.torsoGeo, undersuitMat);
  torso.position.set(0, 1.07, 0);
  torso.castShadow = true;

  const belt = new THREE.Mesh(SHARED_RIG_GEOS.beltGeo, darkMetalMat);
  belt.position.set(0, 0.8, 0);
  const buckle = new THREE.Mesh(SHARED_RIG_GEOS.buckleGeo, trimMat);
  buckle.position.set(0, 0.8, -0.17);

  const chestPlate = new THREE.Mesh(SHARED_RIG_GEOS.chestGeo, armorMat);
  chestPlate.position.set(0, 1.18, 0);
  chestPlate.castShadow = true;

  const collar = new THREE.Mesh(SHARED_RIG_GEOS.collarGeo, darkMetalMat);
  collar.position.set(0, 1.41, 0);

  const chestBeacon = new THREE.Mesh(SHARED_RIG_GEOS.chestBeaconGeo, beaconMat);
  chestBeacon.position.set(0, 1.22, -0.185);

  // Shoulder Pauldrons + Glowing Team Strips
  const pauldronL = new THREE.Mesh(SHARED_RIG_GEOS.pauldronGeo, trimMat);
  pauldronL.position.set(-0.34, 1.33, 0);
  pauldronL.rotation.z = 0.14;
  const pauldronR = new THREE.Mesh(SHARED_RIG_GEOS.pauldronGeo, trimMat);
  pauldronR.position.set(0.34, 1.33, 0);
  pauldronR.rotation.z = -0.14;

  const shoulderStripL = new THREE.Mesh(SHARED_RIG_GEOS.shoulderStripGeo, beaconMat);
  shoulderStripL.position.set(-0.43, 1.36, 0);
  const shoulderStripR = new THREE.Mesh(SHARED_RIG_GEOS.shoulderStripGeo, beaconMat);
  shoulderStripR.position.set(0.43, 1.36, 0);

  // Backpack Reactor Core
  const pack = new THREE.Mesh(SHARED_RIG_GEOS.packGeo, armorMat);
  pack.position.set(0, 1.17, 0.22);
  const packBeacon = new THREE.Mesh(SHARED_RIG_GEOS.packBeaconGeo, beaconMat);
  packBeacon.position.set(0, 1.18, 0.305);

  // Head & Helmet
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.57, 0);
  const helmet = new THREE.Mesh(SHARED_RIG_GEOS.helmetGeo, armorMat);
  helmet.castShadow = true;
  const chinGuard = new THREE.Mesh(SHARED_RIG_GEOS.chinGuardGeo, darkMetalMat);
  chinGuard.position.set(0, -0.1, -0.12);
  const backHeadLight = new THREE.Mesh(SHARED_RIG_GEOS.backHeadLightGeo, beaconMat);
  backHeadLight.position.set(0, 0.04, 0.168);
  headGroup.add(helmet, chinGuard, backHeadLight);

  // Agent-Specific Helmet Visor + Signature Silhouette Rig
  if (agent.id === 'kael') {
    // Swept dual-fin helmet crest + dual angled jump-jet thruster wings
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.1, 0.08), visorMat);
    visor.position.set(0, 0.02, -0.15);
    const finL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.34), trimMat);
    finL.position.set(-0.08, 0.19, 0.03);
    finL.rotation.x = -0.15;
    const finR = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.34), trimMat);
    finR.position.set(0.08, 0.19, 0.03);
    finR.rotation.x = -0.15;
    headGroup.add(visor, finL, finR);

    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.18), trimMat);
      wing.position.set(side * 0.26, 1.24, 0.26);
      wing.rotation.set(0.28, 0, -side * 0.36);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 0.12, 10), agentSigMat);
      nozzle.position.set(side * 0.3, 1.07, 0.32);
      nozzle.rotation.x = 0.3;
      bodyGroup.add(wing, nozzle);
    }
  } else if (agent.id === 'nyx') {
    // Stealth cowl + split twin-slit assassin optics + dual phase-fold blades on back
    const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.14, 12, 1, true), undersuitMat);
    cowl.position.set(0, -0.1, 0);
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.06), visorMat);
    eyeL.position.set(-0.075, 0.02, -0.155);
    eyeL.rotation.z = -0.22;
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.06), visorMat);
    eyeR.position.set(0.075, 0.02, -0.155);
    eyeR.rotation.z = 0.22;
    headGroup.add(cowl, eyeL, eyeR);

    for (const side of [-1, 1]) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.56, 0.09), agentSigMat);
      blade.position.set(side * 0.2, 1.32, 0.28);
      blade.rotation.set(0.18, 0, -side * 0.24);
      bodyGroup.add(blade);
    }
  } else if (agent.id === 'aegis') {
    // Heavy bastion crest + asymmetrical left tower-shield pauldron + twin dorsal capacitors
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.08), visorMat);
    visor.position.set(0, 0.03, -0.15);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.16), trimMat);
    brow.position.set(0, 0.14, -0.1);
    headGroup.add(visor, brow);

    const towerShield = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.54, 0.36), armorMat);
    towerShield.position.set(-0.46, 1.24, -0.02);
    const shieldCore = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.12), agentSigMat);
    shieldCore.position.set(-0.51, 1.24, -0.02);
    bodyGroup.add(towerShield, shieldCore);

    for (const side of [-1, 1]) {
      const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.4, 12), trimMat);
      cell.position.set(side * 0.13, 1.24, 0.27);
      bodyGroup.add(cell);
    }
  } else if (agent.id === 'ward') {
    // Tactical brimmed helmet + monocular optic + telemetry antenna array
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.045, 0.16), darkMetalMat);
    brim.position.set(0, 0.1, -0.16);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.07), visorMat);
    visor.position.set(0, 0.01, -0.15);
    const optic = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 10), agentSigMat);
    optic.rotation.x = Math.PI / 2;
    optic.position.set(0.1, 0.03, -0.17);
    headGroup.add(brim, visor, optic);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.46, 8), darkMetalMat);
    mast.position.set(-0.15, 1.52, 0.24);
    const mastTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.042, 0), agentSigMat);
    mastTip.position.set(-0.15, 1.76, 0.24);
    bodyGroup.add(mast, mastTip);
  } else if (agent.id === 'umbra') {
    // High-collar cloak mantle + hooded respirator + twin pressurized toxin canisters
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.37), undersuitMat);
    hood.position.set(0, 0.02, 0.02);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.07, 0.07), visorMat);
    visor.position.set(0, 0.03, -0.155);
    const filterCan = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 10), darkMetalMat);
    filterCan.rotation.x = Math.PI / 2;
    filterCan.position.set(0, -0.09, -0.18);
    headGroup.add(hood, visor, filterCan);

    const mantle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.18, 12, 1, true), undersuitMat);
    mantle.position.set(0, 1.39, 0.02);
    bodyGroup.add(mantle);

    for (const side of [-1, 1]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.36, 12), darkMetalMat);
      tank.position.set(side * 0.13, 1.18, 0.27);
      const glowBand = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.14, 12), agentSigMat);
      glowBand.position.set(side * 0.13, 1.2, 0.27);
      bodyGroup.add(tank, glowBand);
    }
  } else if (agent.id === 'solaris') {
    // Domed solar visor + radial dorsal solar plasma fins
    const domeVisor = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10, 0, Math.PI, 0, Math.PI * 0.6), visorMat);
    domeVisor.rotation.y = Math.PI;
    domeVisor.position.set(0, 0.02, -0.04);
    headGroup.add(domeVisor);

    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.022, 8, 18), agentSigMat);
    coreRing.position.set(0, 1.2, -0.19);
    bodyGroup.add(coreRing);

    [-0.45, 0, 0.45].forEach((angle, idx) => {
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.34, 0.16), trimMat);
      vane.position.set(Math.sin(angle) * 0.22, 1.38 + (idx === 1 ? 0.06 : 0), 0.25);
      vane.rotation.z = -angle;
      vane.rotation.x = 0.22;
      bodyGroup.add(vane);
    });
  } else if (agent.id === 'sonar') {
    // Wide cyan sensor visor + twin parabolic acoustic ear-fins + dorsal sonar dish
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.095, 0.08), visorMat);
    visor.position.set(0, 0.02, -0.155);
    for (const side of [-1, 1]) {
      const earFin = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.22, 0.14), agentSigMat);
      earFin.position.set(side * 0.19, 0.08, 0.02);
      earFin.rotation.z = -side * 0.24;
      headGroup.add(earFin);
    }
    headGroup.add(visor);

    const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.06, 0.07, 14), trimMat);
    dish.rotation.x = Math.PI / 2.4;
    dish.position.set(0, 1.36, 0.28);
    const emitter = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), agentSigMat);
    emitter.position.set(0, 1.39, 0.34);
    bodyGroup.add(dish, emitter);
  } else {
    // Valkyrie: Heavy V-shaped breacher visor + chest ordnance canisters + shoulder missile pod
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.08), visorMat);
    visor.position.set(0, 0.02, -0.155);
    const vCrest = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.32), trimMat);
    vCrest.position.set(0, 0.18, 0.01);
    headGroup.add(visor, vCrest);

    for (let i = -1; i <= 1; i++) {
      const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.12, 8), agentSigMat);
      canister.position.set(i * 0.11, 1.07, -0.185);
      canister.rotation.z = 0.2;
      bodyGroup.add(canister);
    }
    const missilePod = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.24), darkMetalMat);
    missilePod.position.set(0.34, 1.46, 0.04);
    const podCap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.03), agentSigMat);
    podCap.position.set(0.34, 1.46, -0.085);
    bodyGroup.add(missilePod, podCap);
  }

  // Left Arm + Gauntlet
  const leftArm = new THREE.Mesh(SHARED_RIG_GEOS.leftArmGeo, undersuitMat);
  leftArm.position.set(-0.34, 1.06, -0.11);
  leftArm.rotation.x = 0.65;
  const gauntletL = new THREE.Mesh(SHARED_RIG_GEOS.gauntletLGeo, armorMat);
  gauntletL.position.set(0, -0.12, 0);
  leftArm.add(gauntletL);

  // Right Arm + Tactical Rifle Silhouette
  const rightArm = new THREE.Group();
  rightArm.position.set(0.33, 1.24, -0.05);
  const rSleeve = new THREE.Mesh(SHARED_RIG_GEOS.rSleeveGeo, undersuitMat);
  rSleeve.position.set(0, -0.16, -0.16);
  rSleeve.rotation.x = Math.PI / 2.3;
  const rGauntlet = new THREE.Mesh(SHARED_RIG_GEOS.rGauntletGeo, armorMat);
  rGauntlet.position.set(0, -0.2, -0.22);
  rGauntlet.rotation.x = Math.PI / 2.3;
  const heldGun = new THREE.Mesh(SHARED_RIG_GEOS.heldGunGeo, darkMetalMat);
  heldGun.position.set(-0.08, -0.08, -0.35);
  const gunRail = new THREE.Mesh(SHARED_RIG_GEOS.gunRailGeo, trimMat);
  gunRail.position.set(-0.08, -0.02, -0.36);
  rightArm.add(rSleeve, rGauntlet, heldGun, gunRail);

  bodyGroup.add(
    leftLeg,
    rightLeg,
    torso,
    belt,
    buckle,
    chestPlate,
    collar,
    chestBeacon,
    pauldronL,
    pauldronR,
    shoulderStripL,
    shoulderStripR,
    pack,
    packBeacon,
    headGroup,
    leftArm,
    rightArm
  );

  // Inverted-hull silhouette shell on match players (reuses existing geometry buffers)
  if (teamMode !== 'showcase') {
    const rimMat = new THREE.MeshBasicMaterial({
      color: isEnemy ? '#FF3B4E' : '#2DD4BF',
      side: THREE.BackSide,
      transparent: true,
      opacity: isEnemy ? 0.68 : 0.24,
      depthWrite: false,
    });
    const addRimShell = (sourceMesh: THREE.Mesh, scale: number, parent: THREE.Object3D = bodyGroup) => {
      const shell = new THREE.Mesh(sourceMesh.geometry, rimMat);
      shell.position.copy(sourceMesh.position);
      shell.rotation.copy(sourceMesh.rotation);
      shell.scale.setScalar(scale);
      parent.add(shell);
    };
    addRimShell(chestPlate, 1.07);
    addRimShell(pauldronL, 1.1);
    addRimShell(pauldronR, 1.1);
    addRimShell(pack, 1.08);
    addRimShell(helmet, 1.08, headGroup);
  }

  // Overhead team / enemy tag sprite (never added in showcase mode)
  let nameSprite: THREE.Sprite | null = null;
  let updateTag: (name: string, hp: number, maxHp: number, revealed: boolean) => void = () => {};

  if (teamMode !== 'showcase') {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 68;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;

    const spriteMat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      depthTest: !isAlly,
    });
    nameSprite = new THREE.Sprite(spriteMat);
    nameSprite.position.set(0, 2.28, 0);
    nameSprite.scale.set(1.38, 0.37, 1);
    if (isAlly) {
      nameSprite.renderOrder = 12;
    }
    root.add(nameSprite);

    let lastName = '';
    let lastHp = -1;
    let lastMaxHp = -1;
    let lastRevealed = false;

    const drawTag = (name: string, hp: number, maxHp: number, revealed: boolean) => {
      if (!ctx || !nameSprite) return;
      const clampedHp = Math.max(0, Math.round(hp));
      const clampedMax = Math.max(1, Math.round(maxHp));
      if (
        name === lastName &&
        clampedHp === lastHp &&
        clampedMax === lastMaxHp &&
        revealed === lastRevealed
      ) {
        return;
      }
      lastName = name;
      lastHp = clampedHp;
      lastMaxHp = clampedMax;
      lastRevealed = revealed;

      const mat = nameSprite.material;
      const shouldWallShow = isAlly || revealed;
      mat.depthTest = !shouldWallShow;
      nameSprite.renderOrder = shouldWallShow ? 12 : 1;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const accent = isAlly ? '#2DD4BF' : revealed ? '#FACC15' : '#FF3B4E';
      const textCol = isAlly ? '#99F6E4' : revealed ? '#FEF08A' : '#FECDD3';
      const bgCol = isAlly ? 'rgba(8, 28, 34, 0.82)' : 'rgba(34, 10, 16, 0.84)';

      const cardX = 18;
      const cardY = 6;
      const cardW = 220;
      const cardH = 38;
      const r = 6;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, r);
      ctx.fillStyle = bgCol;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();

      ctx.font = '700 17px Inter, system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillStyle = textCol;
      const labelPrefix = isAlly ? '▼ ' : '◆ ';
      const shortName = name.length > 13 ? `${name.slice(0, 12)}…` : name;
      ctx.fillText(`${labelPrefix}${shortName}`, canvas.width / 2, 20);

      const barX = cardX + 12;
      const barY = 33;
      const barW = cardW - 24;
      const barH = 5;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(barX, barY, barW, barH);
      const pct = Math.max(0, Math.min(1, clampedHp / clampedMax));
      ctx.fillStyle = accent;
      ctx.fillRect(barX, barY, barW * pct, barH);

      ctx.beginPath();
      ctx.moveTo(canvas.width / 2 - 7, 46);
      ctx.lineTo(canvas.width / 2 + 7, 46);
      ctx.lineTo(canvas.width / 2, 56);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.fill();

      tex.needsUpdate = true;
    };

    updateTag = drawTag;
    drawTag(options.playerName ?? (isAlly ? 'ALLY' : 'ENEMY'), 100, 100, false);
  }

  let prevCloaked = false;
  let prevOverdrive = false;
  let prevRevealed = false;
  const setBuffState = (cloaked: boolean, overdrive: boolean, revealed: boolean) => {
    if (cloaked === prevCloaked && overdrive === prevOverdrive && revealed === prevRevealed) return;
    prevCloaked = cloaked;
    prevOverdrive = overdrive;
    prevRevealed = revealed;

    const opacity = cloaked ? 0.34 : 1.0;
    for (const mat of [armorMat, trimMat, darkMetalMat, undersuitMat]) {
      mat.transparent = cloaked;
      mat.opacity = opacity;
    }
    if (overdrive) {
      beaconMat.emissive.set('#F59E0B');
      beaconMat.emissiveIntensity = 1.95;
    } else if (revealed && !isAlly) {
      beaconMat.emissive.set('#FACC15');
      beaconMat.emissiveIntensity = 1.85;
    } else {
      beaconMat.emissive.set(emissiveAccent);
      beaconMat.emissiveIntensity = isEnemy ? 1.55 : isAlly ? 1.25 : 0.95;
    }
  };

  return {
    root,
    bodyGroup,
    headGroup,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    outlineRing,
    shadowDisc,
    agentId: agent.id,
    teamMode,
    nameSprite,
    walkPhase: Math.random() * Math.PI * 2,
    strideAmp: 0,
    updateTag,
    setBuffState,
  };
}

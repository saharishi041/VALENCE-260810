import * as THREE from 'three';
import { AGENT_BY_ID } from '../../../shared/constants/agents.ts';
import { WEAPON_SKINS } from '../../../shared/constants/progression.ts';
import { WEAPONS } from '../../../shared/constants/weapons.ts';
import type { WeaponId } from '../../../shared/types/game.ts';

function buildTacticalArms(agentId: string, category: string): THREE.Group {
  const agent = AGENT_BY_ID[agentId] ?? AGENT_BY_ID.kael;
  const arms = new THREE.Group();
  arms.name = 'first_person_arms';

  const sleeveMat = new THREE.MeshStandardMaterial({
    color: agent.primaryColor,
    roughness: 0.58,
    metalness: 0.3,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    color: '#192231',
    roughness: 0.34,
    metalness: 0.72,
  });
  const cuffMat = new THREE.MeshStandardMaterial({
    color: agent.accentColor,
    emissive: agent.accentColor,
    emissiveIntensity: 0.55,
    roughness: 0.24,
    metalness: 0.65,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: '#0E131C',
    roughness: 0.8,
    metalness: 0.14,
  });

  // Right forearm, armored bracer & glove gripping rear pistol grip
  const rightForearm = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.063, 0.32), sleeveMat);
  rightForearm.position.set(0.03, -0.09, 0.14);
  rightForearm.rotation.set(0.28, -0.14, 0);

  const rightBracer = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.024, 0.18), plateMat);
  rightBracer.position.set(0.024, -0.062, 0.1);
  rightBracer.rotation.set(0.28, -0.14, 0);

  const rightCuff = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.069, 0.028), cuffMat);
  rightCuff.position.set(0.015, -0.065, 0.02);
  rightCuff.rotation.set(0.28, -0.14, 0);

  const rightGlove = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.058, 0.095), gloveMat);
  rightGlove.position.set(0.0, -0.062, -0.035);
  rightGlove.rotation.x = 0.24;

  arms.add(rightForearm, rightBracer, rightCuff, rightGlove);

  // Left support hand, armored bracer & forearm
  const isTwoHandLong = category !== 'pistol' && category !== 'melee';
  const leftForearm = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.06, 0.34), sleeveMat);
  const leftBracer = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.024, 0.19), plateMat);
  const leftCuff = new THREE.Mesh(new THREE.BoxGeometry(0.073, 0.067, 0.026), cuffMat);
  const leftGlove = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.052, 0.092), gloveMat);

  if (isTwoHandLong) {
    leftForearm.position.set(-0.18, -0.1, -0.05);
    leftForearm.rotation.set(0.22, 0.56, 0.12);
    leftBracer.position.set(-0.14, -0.068, -0.11);
    leftBracer.rotation.set(0.22, 0.56, 0.12);
    leftCuff.position.set(-0.1, -0.065, -0.17);
    leftCuff.rotation.set(0.22, 0.56, 0.12);
    leftGlove.position.set(-0.025, -0.035, -0.25);
    leftGlove.rotation.set(0.1, 0.35, 0);
  } else {
    leftForearm.position.set(-0.16, -0.12, 0.12);
    leftForearm.rotation.set(0.32, 0.45, 0);
    leftBracer.position.set(-0.125, -0.088, 0.065);
    leftBracer.rotation.set(0.32, 0.45, 0);
    leftCuff.position.set(-0.09, -0.09, 0.01);
    leftCuff.rotation.set(0.32, 0.45, 0);
    leftGlove.position.set(-0.03, -0.075, -0.045);
    leftGlove.rotation.set(0.24, 0.3, 0);
  }
  arms.add(leftForearm, leftBracer, leftCuff, leftGlove);
  return arms;
}

export function buildWeaponViewModel(
  weaponId: WeaponId,
  skinId = 'standard_matte',
  agentId = 'kael',
  includeArms = true
): THREE.Group {
  const spec = WEAPONS[weaponId];
  const skin = WEAPON_SKINS.find((s) => s.id === skinId) ?? WEAPON_SKINS[0];

  const group = new THREE.Group();
  group.name = `weapon_${weaponId}`;

  const primaryMat = new THREE.MeshStandardMaterial({
    color: skin.primaryHex,
    metalness: skin.metalness,
    roughness: skin.roughness,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: skin.accentHex,
    metalness: Math.min(0.95, skin.metalness + 0.12),
    roughness: Math.max(0.15, skin.roughness - 0.1),
  });
  const gripMat = new THREE.MeshStandardMaterial({
    color: '#14171F',
    metalness: 0.1,
    roughness: 0.85,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: '#475569',
    metalness: 0.88,
    roughness: 0.24,
  });
  const opticGlassMat = new THREE.MeshStandardMaterial({
    color: '#22D3EE',
    emissive: '#0891B2',
    emissiveIntensity: 0.9,
    metalness: 0.1,
    roughness: 0.1,
  });

  if (spec.category === 'melee') {
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.12, 0.036), gripMat);
    handle.position.set(0, -0.05, 0);
    handle.rotation.x = 0.25;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.014, 0.065), accentMat);
    guard.position.set(0, 0.015, -0.01);
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0);
    bladeShape.lineTo(0.036, 0);
    bladeShape.lineTo(0.022, 0.23);
    bladeShape.lineTo(0, 0.26);
    bladeShape.closePath();
    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.008,
      bevelEnabled: true,
      bevelThickness: 0.002,
      bevelSize: 0.002,
      bevelSegments: 1,
    });
    const blade = new THREE.Mesh(bladeGeo, steelMat);
    blade.rotation.y = Math.PI / 2;
    blade.position.set(-0.004, 0.02, -0.01);
    blade.rotation.x = -0.55;
    const edgeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.18, 0.006), opticGlassMat);
    edgeGlow.position.set(0, 0.11, -0.08);
    edgeGlow.rotation.x = -0.55;
    const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.022, 8), accentMat);
    pommel.position.set(0, -0.11, 0.015);
    group.add(handle, guard, blade, edgeGlow, pommel);
    if (includeArms) group.add(buildTacticalArms(agentId, spec.category));
    group.position.set(0.24, -0.22, -0.4);
    return group;
  }

  const isPistol = spec.category === 'pistol';
  const isSmg = spec.category === 'smg';
  const isSniper = spec.category === 'sniper';
  const isShotgun = spec.category === 'shotgun';

  const bodyLen = isPistol ? 0.24 : isSmg ? 0.38 : isSniper ? 0.66 : isShotgun ? 0.54 : 0.48;
  const barrelLen = isPistol ? 0.14 : isSmg ? 0.22 : isSniper ? 0.46 : isShotgun ? 0.34 : 0.28;

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.072, bodyLen), primaryMat);
  receiver.position.set(0, 0, -bodyLen * 0.35);

  const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.022, bodyLen * 0.92), accentMat);
  upperRail.position.set(0, 0.042, -bodyLen * 0.35);

  const barrelRadius = isShotgun ? 0.016 : isSniper ? 0.013 : 0.011;
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(barrelRadius, barrelRadius, barrelLen, 10),
    steelMat
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.014, -bodyLen * 0.8 - barrelLen * 0.45);

  const hasSuppressor = weaponId === 'eclipse_carbine' || weaponId === 'viper_c9';
  const muzzle = new THREE.Mesh(
    new THREE.CylinderGeometry(
      hasSuppressor ? 0.021 : 0.016,
      hasSuppressor ? 0.021 : 0.014,
      hasSuppressor ? 0.16 : 0.055,
      10
    ),
    hasSuppressor ? gripMat : accentMat
  );
  muzzle.rotation.x = Math.PI / 2;
  muzzle.position.set(0, 0.014, -bodyLen * 0.8 - barrelLen * 0.95);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.046), gripMat);
  grip.position.set(0, -0.072, -0.04);
  grip.rotation.x = 0.26;

  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.026, 0.05), steelMat);
  guard.position.set(0, -0.046, -0.095);

  group.add(receiver, upperRail, barrel, muzzle, grip, guard);

  if (weaponId === 'monarch_44') {
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.065, 8), steelMat);
    cyl.rotation.x = Math.PI / 2;
    cyl.position.set(0, 0.008, -0.14);
    cyl.name = 'mag_mesh';
    group.add(cyl);
  } else if (isShotgun) {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, barrelLen * 0.88, 8), gripMat);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, -0.018, -bodyLen * 0.72 - barrelLen * 0.35);
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.04, 0.16), accentMat);
    pump.position.set(0, -0.022, -bodyLen * 0.82);
    pump.name = 'mag_mesh';
    group.add(tube, pump);
  } else {
    const mag = new THREE.Mesh(
      new THREE.BoxGeometry(
        isPistol ? 0.024 : 0.032,
        weaponId === 'bastion_pdw' ? 0.045 : isPistol ? 0.09 : 0.14,
        weaponId === 'bastion_pdw' ? 0.22 : isPistol ? 0.034 : 0.055
      ),
      gripMat
    );
    mag.name = 'mag_mesh';
    mag.position.set(
      0,
      weaponId === 'bastion_pdw' ? 0.04 : isPistol ? -0.08 : -0.09,
      isPistol ? -0.045 : -bodyLen * 0.45
    );
    if (weaponId !== 'bastion_pdw') mag.rotation.x = isPistol ? 0.24 : -0.18;
    group.add(mag);
  }

  if (isSniper) {
    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.24, 12), gripMat);
    scopeTube.rotation.x = Math.PI / 2;
    scopeTube.position.set(0, 0.082, -0.16);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.01, 12), opticGlassMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0.082, -0.04);
    group.add(scopeTube, lens);
  } else if (isPistol) {
    const rearLeft = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.014), gripMat);
    rearLeft.position.set(-0.011, 0.056, -0.02);
    const rearRight = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.014), gripMat);
    rearRight.position.set(0.011, 0.056, -0.02);
    const frontPost = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.013, 0.012), opticGlassMat);
    frontPost.position.set(0, 0.056, -bodyLen * 0.72);
    group.add(rearLeft, rearRight, frontPost);
  } else {
    // Open-window holographic optic frame so ADS aligns cleanly through the sight
    const holoBase = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.008, 0.064), gripMat);
    holoBase.position.set(0, 0.055, -0.13);
    const holoLeft = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.032, 0.054), gripMat);
    holoLeft.position.set(-0.021, 0.072, -0.13);
    const holoRight = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.032, 0.054), gripMat);
    holoRight.position.set(0.021, 0.072, -0.13);
    const holoTop = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.006, 0.054), gripMat);
    holoTop.position.set(0, 0.089, -0.13);
    const holoGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.036, 0.028),
      new THREE.MeshBasicMaterial({
        color: '#22D3EE',
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    holoGlass.position.set(0, 0.072, -0.125);
    const holoDot = new THREE.Mesh(new THREE.SphereGeometry(0.0018, 6, 6), opticGlassMat);
    holoDot.position.set(0, 0.072, -0.125);
    group.add(holoBase, holoLeft, holoRight, holoTop, holoGlass, holoDot);
  }

  if (!isPistol) {
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.075, 0.18), primaryMat);
    stock.position.set(0, -0.015, 0.06);
    group.add(stock);
  }

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.name = 'muzzle_anchor';
  muzzleAnchor.position.set(0, 0.016, -bodyLen * 0.8 - barrelLen - 0.05);
  group.add(muzzleAnchor);

  if (includeArms) {
    group.add(buildTacticalArms(agentId, spec.category));
  }

  group.position.set(0.24, -0.22, -0.34);
  return group;
}

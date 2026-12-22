import type { AABBCollider, BuyBarrierBox, MapId, MapSpec } from '../types/game.ts';

function box(
  id: string,
  cx: number,
  y0: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  material: AABBCollider['material'],
  color?: string,
  penetrable = false
): AABBCollider {
  return {
    id,
    minX: cx - w / 2,
    minY: y0,
    minZ: cz - d / 2,
    maxX: cx + w / 2,
    maxY: y0 + h,
    maxZ: cz + d / 2,
    material,
    color,
    penetrable,
  };
}

// Overhead portal / doorway lintel (players walk cleanly underneath, blocks high grenades/shots)
function lintel(
  id: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  material: AABBCollider['material'],
  yBottom = 3.2,
  yTop = 5.8
): AABBCollider {
  return {
    id,
    minX: cx - w / 2,
    minY: yBottom,
    minZ: cz - d / 2,
    maxX: cx + w / 2,
    maxY: yTop,
    maxZ: cz + d / 2,
    material,
  };
}

function ramp(
  id: string,
  cx: number,
  y0: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  rampAxis: 'x' | 'z',
  rampDir: 1 | -1,
  material: AABBCollider['material']
): AABBCollider {
  return {
    id,
    minX: cx - w / 2,
    minY: y0,
    minZ: cz - d / 2,
    maxX: cx + w / 2,
    maxY: y0 + h,
    maxZ: cz + d / 2,
    material,
    isRamp: true,
    rampAxis,
    rampDir,
  };
}

function barrier(id: string, cx: number, cz: number, w: number, d: number): BuyBarrierBox {
  return {
    id,
    minX: cx - w / 2,
    minY: 0,
    minZ: cz - d / 2,
    maxX: cx + w / 2,
    maxY: 5.5,
    maxZ: cz + d / 2,
  };
}

function buildArenaPerimeter(prefix: string, halfW: number, halfD: number, mat: AABBCollider['material']): AABBCollider[] {
  return [
    box(`${prefix}_wall_n`, 0, 0, -halfD - 1, halfW * 2 + 4, 8.5, 2, mat),
    box(`${prefix}_wall_s`, 0, 0, halfD + 1, halfW * 2 + 4, 8.5, 2, mat),
    box(`${prefix}_wall_w`, -halfW - 1, 0, 0, 2, 8.5, halfD * 2 + 2, mat),
    box(`${prefix}_wall_e`, halfW + 1, 0, 0, 2, 8.5, halfD * 2 + 2, mat),
  ];
}

export const MAPS: Record<MapId, MapSpec> = {
  helios_foundry: {
    id: 'helios_foundry',
    name: 'Helios Foundry',
    location: 'Low-Orbit Research Platform 04',
    description:
      'Asymmetric tungsten corridors, enclosed reactor bays, overhead gantry Heaven overlooks, and penetrable vent crates.',
    thumbnail: '/src/assets/images/map_helios_foundry_1795424803358.jpg',
    theme: {
      skyColor: '#0E1726',
      fogColor: '#121E31',
      fogDensity: 0.008,
      sunColor: '#E2EFFF',
      sunIntensity: 1.95,
      sunPosition: [28, 46, 22],
      hemiSky: '#6390C8',
      hemiGround: '#1D2533',
      floorColor: '#232B38',
      accentColor: '#00D1B2',
      perimeterType: 'orbital',
    },
    bounds: { minX: -40, maxX: 40, minZ: -34, maxZ: 34 },
    colliders: [
      ...buildArenaPerimeter('hf', 40, 34, 'concrete'),

      // === MID LANE & ELEVATED CATWALK BRIDGE ===
      // Staggered lane walls framing A Main, Mid, and B Main doorways
      box('hf_div_a_n', -14, 0, -15, 2.4, 5.8, 12, 'concrete'),
      box('hf_div_a_m', -14, 0, 3, 2.4, 5.8, 11, 'concrete'),
      box('hf_div_a_s', -14, 0, 19, 2.4, 5.8, 10, 'concrete'),
      lintel('hf_lintel_a_link', -14, -6, 2.6, 7.5, 'metal'), // A-to-Mid link portal

      box('hf_div_b_n', 14, 0, -14, 2.4, 5.8, 13, 'concrete'),
      box('hf_div_b_m', 14, 0, 4, 2.4, 5.8, 10, 'concrete'),
      box('hf_div_b_s', 14, 0, 19, 2.4, 5.8, 10, 'concrete'),
      lintel('hf_lintel_b_link', 14, -5, 2.6, 7.5, 'metal'), // B-to-Mid link portal

      // Elevated Mid Reactor Bridge + North/South Ramps
      box('hf_mid_plat', 0, 0, -1, 11, 2.0, 9, 'metal'),
      ramp('hf_mid_ramp_s', 0, 0, 6.5, 5.5, 2.0, 6, 'z', -1, 'metal'),
      ramp('hf_mid_ramp_n', 0, 0, -8.5, 5.5, 2.0, 6, 'z', 1, 'metal'),
      // Staggered Mid anti-awp pillars & double-stack jump boxes
      box('hf_mid_pillar_w', -3.6, 2.0, -3.2, 1.8, 2.4, 1.8, 'concrete'),
      box('hf_mid_pillar_e', 3.6, 2.0, 1.2, 1.8, 2.4, 1.8, 'concrete'),
      box('hf_mid_crate_low', -9.2, 0, 11.5, 1.5, 1.15, 1.5, 'crate', undefined, true),
      box('hf_mid_crate_hi', -10.8, 0, 11.5, 1.5, 2.25, 1.5, 'crate', undefined, true),

      // === A-SITE REACTOR BAY (West: x=-27, z=-10) ===
      // Enclosed A Main choke portal with overhead gantry
      box('hf_a_gate_w', -34, 0, 6, 12, 5.8, 2.4, 'concrete'),
      box('hf_a_gate_e', -19.5, 0, 6, 7, 5.8, 2.4, 'concrete'),
      lintel('hf_a_gate_lintel', -25.5, 6, 6.5, 2.6, 'metal'),
      // A Site central Plasma Reactor & glass observation screen
      box('hf_a_reactor', -27, 0, -10, 4.0, 5.2, 4.0, 'metal', '#0F4C5C'),
      box('hf_a_glass_screen', -21.5, 0, -7, 0.35, 2.2, 4.0, 'glass', undefined, true),
      // Penetrable double-stack crates on A Site
      box('hf_a_crate_step', -32.2, 0, -4.5, 1.6, 1.15, 1.6, 'crate', undefined, true),
      box('hf_a_crate_top', -33.8, 0, -4.5, 1.7, 2.25, 1.7, 'crate', undefined, true),
      box('hf_a_cover_back', -23, 0, -16.5, 2.6, 1.6, 2.2, 'crate', undefined, true),
      // A Heaven Overlook + Ramp from Defender Spawn
      box('hf_a_heaven', -34, 0, -21, 10, 2.4, 6.5, 'metal'),
      ramp('hf_a_heaven_ramp', -26.5, 0, -21, 5.5, 2.4, 4.2, 'x', -1, 'metal'),
      box('hf_a_heaven_rail', -33, 2.4, -18, 5, 1.0, 0.4, 'metal'),

      // === B-SITE CRYO VAULT (East: x=27, z=-10) ===
      // B Main choke tunnel with cubby corner
      box('hf_b_gate_w', 20, 0, 7, 8, 5.8, 2.4, 'concrete'),
      box('hf_b_gate_e', 34.5, 0, 7, 11, 5.8, 2.4, 'concrete'),
      lintel('hf_b_gate_lintel', 26.5, 7, 6.5, 2.6, 'metal'),
      box('hf_b_cubby', 36.5, 0, 15, 3.0, 3.6, 3.0, 'concrete'),
      // B Cryo Containment + Double Crates + Elevated Gantry
      box('hf_b_cryo_main', 26, 0, -11, 3.4, 4.2, 3.4, 'metal', '#164E63'),
      box('hf_b_cryo_sub', 31.5, 0, -5, 2.2, 1.6, 3.2, 'crate', undefined, true),
      box('hf_b_pillar', 20.5, 0, -3.5, 2.2, 5.4, 2.2, 'concrete'),
      box('hf_b_gantry', 34, 0, -19.5, 9, 2.2, 6.5, 'metal'),
      ramp('hf_b_gantry_ramp', 27, 0, -19.5, 5.5, 2.2, 4.2, 'x', 1, 'metal'),

      // === SPAWN STAGING COVER (Blocks instant spawn-to-spawn sightlines) ===
      box('hf_atk_baffle', 0, 0, 22.5, 6.4, 2.8, 2.0, 'concrete'),
      box('hf_atk_side_w', -22, 0, 18, 3.2, 2.2, 2.2, 'crate', undefined, true),
      box('hf_atk_side_e', 22, 0, 18, 3.2, 2.2, 2.2, 'crate', undefined, true),
      box('hf_def_baffle', 0, 0, -23.5, 6.4, 3.0, 2.0, 'concrete'),
    ],
    buyBarriers: [
      barrier('hf_buy_atk_mid', 0, 16.5, 25, 0.5),
      barrier('hf_buy_atk_a', -26, 13.5, 22, 0.5),
      barrier('hf_buy_atk_b', 26, 13.5, 22, 0.5),
      barrier('hf_buy_def_mid', 0, -14.5, 25, 0.5),
      barrier('hf_buy_def_a', -26, -15.5, 22, 0.5),
      barrier('hf_buy_def_b', 26, -15.5, 22, 0.5),
    ],
    bombSites: [
      { id: 'A', label: 'A Site · Reactor Core', x: -27, y: 0, z: -10, radius: 7.5 },
      { id: 'B', label: 'B Site · Cryo Vault', x: 27, y: 0, z: -10, radius: 7.5 },
    ],
    stencils: [
      { text: 'A', x: -27, z: -4, color: '#FF3B4E' },
      { text: 'B', x: 27, z: -4, color: '#00D1B2' },
      { text: 'MID', x: 0, z: 12, color: '#94A3B8' },
    ],
    spawns: {
      ATTACKER: [
        { x: -4, y: 0, z: 29, yaw: 0 },
        { x: 0, y: 0, z: 29, yaw: 0 },
        { x: 4, y: 0, z: 29, yaw: 0 },
        { x: -8, y: 0, z: 27, yaw: 0 },
        { x: 8, y: 0, z: 27, yaw: 0 },
      ],
      DEFENDER: [
        { x: -4, y: 0, z: -29, yaw: Math.PI },
        { x: 0, y: 0, z: -29, yaw: Math.PI },
        { x: 4, y: 0, z: -29, yaw: Math.PI },
        { x: -27, y: 0, z: -25, yaw: Math.PI },
        { x: 27, y: 0, z: -25, yaw: Math.PI },
      ],
      FFA: [
        { x: -30, y: 0, z: 25, yaw: -0.5 },
        { x: 30, y: 0, z: 25, yaw: 0.5 },
        { x: -30, y: 0, z: -25, yaw: -2.4 },
        { x: 30, y: 0, z: -25, yaw: 2.4 },
        { x: -7, y: 0, z: 28, yaw: 0 },
        { x: 7, y: 0, z: -28, yaw: Math.PI },
        { x: -21, y: 0, z: 0, yaw: -1.5 },
        { x: 21, y: 0, z: 0, yaw: 1.5 },
      ],
    },
    callouts: [
      { name: 'A Reactor', x: -27, z: -10 },
      { name: 'A Heaven', x: -34, z: -21, elevated: true },
      { name: 'A Main', x: -26, z: 10 },
      { name: 'Mid Bridge', x: 0, z: -1, elevated: true },
      { name: 'B Cryo', x: 27, z: -10 },
      { name: 'B Gantry', x: 34, z: -19.5, elevated: true },
      { name: 'B Main', x: 27, z: 10 },
      { name: 'Attack Spawn', x: 0, z: 29 },
      { name: 'Defense Spawn', x: 0, z: -29 },
    ],
  },

  vespera_quay: {
    id: 'vespera_quay',
    name: 'Vespera Quay',
    location: 'Adriatic Coastal Sector',
    description:
      'Sunlit travertine colonnades, sunken Mid fountain plaza, A Promenade terrace, and B Belltower overlooking the sea.',
    thumbnail: '/src/assets/images/map_vespera_quay_1795424802939.jpg',
    theme: {
      skyColor: '#4E8CC2',
      fogColor: '#76A9D6',
      fogDensity: 0.0055,
      sunColor: '#FFF3D6',
      sunIntensity: 2.2,
      sunPosition: [35, 52, 28],
      hemiSky: '#9FD1FF',
      hemiGround: '#C29B76',
      floorColor: '#D6CCBD',
      accentColor: '#EA580C',
      perimeterType: 'coastal',
    },
    bounds: { minX: -40, maxX: 40, minZ: -34, maxZ: 34 },
    colliders: [
      ...buildArenaPerimeter('vq', 40, 34, 'stone'),

      // === SUNKEN / STEPPED FOUNTAIN COURTYARD (MID) ===
      box('vq_mid_fountain', 0, 0, -1, 6.2, 1.3, 6.2, 'stone'),
      box('vq_mid_spire', 0, 1.3, -1, 2.0, 3.1, 2.0, 'stone'),
      box('vq_mid_planter_w', -6.8, 0, 3.5, 2.4, 1.35, 2.4, 'stone'),
      box('vq_mid_planter_e', 6.8, 0, -5.5, 2.4, 1.35, 2.4, 'stone'),

      // Travertine Colonnade Archways separating lanes
      box('vq_arch_w1', -13.5, 0, -14, 2.4, 5.4, 12, 'stone'),
      box('vq_arch_w2', -13.5, 0, 4, 2.4, 5.4, 10, 'stone'),
      box('vq_arch_w3', -13.5, 0, 20, 2.4, 5.4, 9, 'stone'),
      lintel('vq_arch_w_lintel', -13.5, -5, 2.6, 7.5, 'stone'),

      box('vq_arch_e1', 13.5, 0, -14, 2.4, 5.4, 12, 'stone'),
      box('vq_arch_e2', 13.5, 0, 4, 2.4, 5.4, 10, 'stone'),
      box('vq_arch_e3', 13.5, 0, 20, 2.4, 5.4, 9, 'stone'),
      lintel('vq_arch_e_lintel', 13.5, -5, 2.6, 7.5, 'stone'),

      // === A-SITE PROMENADE (West) ===
      box('vq_a_choke_w', -35, 0, 6.5, 10, 5.4, 2.4, 'stone'),
      box('vq_a_choke_e', -19.5, 0, 6.5, 7, 5.4, 2.4, 'stone'),
      lintel('vq_a_choke_lintel', -26.5, 6.5, 7.5, 2.6, 'stone'),
      box('vq_a_terrace', -32.5, 0, -17.5, 10, 2.2, 8, 'stone'),
      ramp('vq_a_ramp', -25, 0, -17.5, 5.5, 2.2, 4.2, 'x', -1, 'stone'),
      box('vq_a_crate_1', -25.5, 0, -7.5, 2.4, 2.1, 2.4, 'crate', undefined, true),
      box('vq_a_crate_step', -31, 0, -3.5, 1.6, 1.15, 1.6, 'crate', undefined, true),
      box('vq_a_crate_hi', -32.7, 0, -3.5, 1.7, 2.2, 1.7, 'crate', undefined, true),

      // === B-SITE BELLTOWER PLAZA (East) ===
      box('vq_b_choke_w', 19.5, 0, 7, 7, 5.4, 2.4, 'stone'),
      box('vq_b_choke_e', 35, 0, 7, 10, 5.4, 2.4, 'stone'),
      lintel('vq_b_choke_lintel', 26.5, 7, 7.5, 2.6, 'stone'),
      box('vq_b_tower', 27, 0, -10.5, 3.8, 6.5, 3.8, 'stone'),
      box('vq_b_balcony', 34, 0, -18.5, 8, 2.2, 7, 'stone'),
      ramp('vq_b_ramp', 27.5, 0, -18.5, 5.5, 2.2, 4.2, 'x', 1, 'stone'),
      box('vq_b_cover_1', 21, 0, -12, 2.2, 1.65, 3.2, 'crate', undefined, true),
      box('vq_b_cover_2', 31, 0, -2, 2.6, 1.85, 2.2, 'crate', undefined, true),

      // Harbor & Citadel spawn baffles
      box('vq_atk_baffle', 0, 0, 22.5, 5.8, 2.6, 2.0, 'stone'),
      box('vq_def_baffle', 0, 0, -23.5, 5.8, 2.6, 2.0, 'stone'),
      box('vq_south_wall_w', -23, 0, 17, 3.8, 2.2, 2.0, 'stone'),
      box('vq_south_wall_e', 23, 0, 17, 3.8, 2.2, 2.0, 'stone'),
    ],
    buyBarriers: [
      barrier('vq_buy_atk_mid', 0, 16.5, 25, 0.5),
      barrier('vq_buy_atk_a', -26, 13.5, 22, 0.5),
      barrier('vq_buy_atk_b', 26, 13.5, 22, 0.5),
      barrier('vq_buy_def_mid', 0, -14.5, 25, 0.5),
      barrier('vq_buy_def_a', -26, -15.5, 22, 0.5),
      barrier('vq_buy_def_b', 26, -15.5, 22, 0.5),
    ],
    bombSites: [
      { id: 'A', label: 'A Site · Promenade', x: -27, y: 0, z: -9.5, radius: 7.5 },
      { id: 'B', label: 'B Site · Belltower', x: 27, y: 0, z: -10.5, radius: 7.5 },
    ],
    stencils: [
      { text: 'A', x: -27, z: -3.5, color: '#EA580C' },
      { text: 'B', x: 27, z: -4, color: '#00D1B2' },
      { text: 'PLAZA', x: 0, z: 11, color: '#475569' },
    ],
    spawns: {
      ATTACKER: [
        { x: -4, y: 0, z: 29, yaw: 0 },
        { x: 0, y: 0, z: 29, yaw: 0 },
        { x: 4, y: 0, z: 29, yaw: 0 },
        { x: -8, y: 0, z: 27, yaw: 0 },
        { x: 8, y: 0, z: 27, yaw: 0 },
      ],
      DEFENDER: [
        { x: -4, y: 0, z: -29, yaw: Math.PI },
        { x: 0, y: 0, z: -29, yaw: Math.PI },
        { x: 4, y: 0, z: -29, yaw: Math.PI },
        { x: -27, y: 0, z: -25, yaw: Math.PI },
        { x: 27, y: 0, z: -25, yaw: Math.PI },
      ],
      FFA: [
        { x: -30, y: 0, z: 25, yaw: -0.5 },
        { x: 30, y: 0, z: 25, yaw: 0.5 },
        { x: -30, y: 0, z: -25, yaw: -2.4 },
        { x: 30, y: 0, z: -25, yaw: 2.4 },
        { x: -7, y: 0, z: 28, yaw: 0 },
        { x: 7, y: 0, z: -28, yaw: Math.PI },
        { x: -20, y: 0, z: 0, yaw: -1.5 },
        { x: 20, y: 0, z: 0, yaw: 1.5 },
      ],
    },
    callouts: [
      { name: 'A Promenade', x: -27, z: -9.5 },
      { name: 'A Terrace', x: -32.5, z: -17.5, elevated: true },
      { name: 'A Gate', x: -26, z: 10 },
      { name: 'Fountain Plaza', x: 0, z: -1 },
      { name: 'B Belltower', x: 27, z: -10.5 },
      { name: 'B Balcony', x: 34, z: -18.5, elevated: true },
      { name: 'B Gate', x: 26, z: 10 },
      { name: 'Harbor Spawn', x: 0, z: 29 },
      { name: 'Citadel Spawn', x: 0, z: -29 },
    ],
  },

  kharak_array: {
    id: 'kharak_array',
    name: 'Kharak Array',
    location: 'Sahara Deep-Space Relay',
    description:
      'Reinforced sandstone relay canyons, elevated dual sniper overpass, penetrable munitions containers, and dish Array.',
    thumbnail: '/src/assets/images/map_kharak_array_1795424803355.jpg',
    theme: {
      skyColor: '#D98A4E',
      fogColor: '#D99B66',
      fogDensity: 0.0068,
      sunColor: '#FFE1B0',
      sunIntensity: 2.3,
      sunPosition: [-34, 42, 24],
      hemiSky: '#FDBA74',
      hemiGround: '#7C4A2D',
      floorColor: '#B8895C',
      accentColor: '#F59E0B',
      perimeterType: 'desert',
    },
    bounds: { minX: -40, maxX: 40, minZ: -34, maxZ: 34 },
    colliders: [
      ...buildArenaPerimeter('ka', 40, 34, 'sandstone'),

      // Long Canyon Sandstone Dividers & Portals
      box('ka_ridge_w1', -14.5, 0, -14, 2.8, 6.0, 12, 'sandstone'),
      box('ka_ridge_w2', -14.5, 0, 4, 2.8, 6.0, 10, 'sandstone'),
      box('ka_ridge_w3', -14.5, 0, 20, 2.8, 6.0, 9, 'sandstone'),
      lintel('ka_ridge_w_lintel', -14.5, -5, 3.0, 7.5, 'concrete'),

      box('ka_ridge_e1', 14.5, 0, -14, 2.8, 6.0, 12, 'sandstone'),
      box('ka_ridge_e2', 14.5, 0, 4, 2.8, 6.0, 10, 'sandstone'),
      box('ka_ridge_e3', 14.5, 0, 20, 2.8, 6.0, 9, 'sandstone'),
      lintel('ka_ridge_e_lintel', 14.5, -5, 3.0, 7.5, 'concrete'),

      // Central Bunker & Dual Overpass
      box('ka_mid_bunker', 0, 0, -2, 9.5, 2.3, 8, 'concrete'),
      ramp('ka_mid_ramp_s', 0, 0, 5, 5.2, 2.3, 6, 'z', -1, 'concrete'),
      ramp('ka_mid_ramp_n', 0, 0, -9, 5.2, 2.3, 6, 'z', 1, 'concrete'),
      box('ka_mid_shield', 0, 2.3, -2, 3.4, 1.5, 1.1, 'metal'),

      // A-Site Radar Relay (West)
      box('ka_a_choke_w', -35, 0, 6.5, 10, 5.8, 2.6, 'sandstone'),
      box('ka_a_choke_e', -19.5, 0, 6.5, 7, 5.8, 2.6, 'sandstone'),
      lintel('ka_a_choke_lintel', -26.5, 6.5, 7.5, 2.8, 'concrete'),
      box('ka_a_pedestal', -27.5, 0, -10.5, 4.2, 4.6, 4.2, 'concrete'),
      box('ka_a_crate_1', -21.5, 0, -14.5, 2.4, 1.8, 2.4, 'crate', undefined, true),
      box('ka_a_crate_step', -32, 0, -2.5, 1.6, 1.15, 1.6, 'crate', undefined, true),
      box('ka_a_crate_top', -33.7, 0, -2.5, 1.7, 2.25, 1.7, 'crate', undefined, true),
      box('ka_a_bunker', -33.5, 0, -20, 8.5, 2.1, 6, 'concrete'),
      ramp('ka_a_ramp', -26.5, 0, -20, 5.5, 2.1, 4.2, 'x', -1, 'concrete'),

      // B-Site Munitions Silo (East)
      box('ka_b_choke_w', 19.5, 0, 6.5, 7, 5.8, 2.6, 'sandstone'),
      box('ka_b_choke_e', 35, 0, 6.5, 10, 5.8, 2.6, 'sandstone'),
      lintel('ka_b_choke_lintel', 26.5, 6.5, 7.5, 2.8, 'concrete'),
      box('ka_b_silo', 27, 0, -11, 3.8, 4.8, 3.8, 'metal'),
      box('ka_b_cover_1', 21, 0, -6, 2.4, 1.6, 2.4, 'crate', undefined, true),
      box('ka_b_cover_2', 32.5, 0, -5, 2.6, 2.2, 2.6, 'crate', undefined, true),
      box('ka_b_ledge', 34, 0, -19.5, 8, 2.2, 6.5, 'sandstone'),
      ramp('ka_b_ramp', 27.5, 0, -19.5, 5.5, 2.2, 4.2, 'x', 1, 'concrete'),

      // Approach baffles
      box('ka_lane_w', -27, 0, 16, 3.2, 2.0, 2.2, 'sandstone'),
      box('ka_lane_e', 27, 0, 16, 3.2, 2.0, 2.2, 'sandstone'),
      box('ka_atk_baffle', 0, 0, 22.5, 6.0, 2.7, 2.0, 'concrete'),
      box('ka_def_baffle', 0, 0, -23.5, 6.0, 2.7, 2.0, 'concrete'),
    ],
    buyBarriers: [
      barrier('ka_buy_atk_mid', 0, 16.5, 25, 0.5),
      barrier('ka_buy_atk_a', -26, 13.5, 22, 0.5),
      barrier('ka_buy_atk_b', 26, 13.5, 22, 0.5),
      barrier('ka_buy_def_mid', 0, -14.5, 25, 0.5),
      barrier('ka_buy_def_a', -26, -15.5, 22, 0.5),
      barrier('ka_buy_def_b', 26, -15.5, 22, 0.5),
    ],
    bombSites: [
      { id: 'A', label: 'A Site · Radar Dish', x: -27, y: 0, z: -10.5, radius: 7.5 },
      { id: 'B', label: 'B Site · Munitions Silo', x: 27, y: 0, z: -11, radius: 7.5 },
    ],
    stencils: [
      { text: 'A', x: -27, z: -3.5, color: '#F59E0B' },
      { text: 'B', x: 27, z: -4, color: '#00D1B2' },
      { text: 'RELAY', x: 0, z: 11.5, color: '#78350F' },
    ],
    spawns: {
      ATTACKER: [
        { x: -4, y: 0, z: 29, yaw: 0 },
        { x: 0, y: 0, z: 29, yaw: 0 },
        { x: 4, y: 0, z: 29, yaw: 0 },
        { x: -8, y: 0, z: 27, yaw: 0 },
        { x: 8, y: 0, z: 27, yaw: 0 },
      ],
      DEFENDER: [
        { x: -4, y: 0, z: -29, yaw: Math.PI },
        { x: 0, y: 0, z: -29, yaw: Math.PI },
        { x: 4, y: 0, z: -29, yaw: Math.PI },
        { x: -27, y: 0, z: -25, yaw: Math.PI },
        { x: 27, y: 0, z: -25, yaw: Math.PI },
      ],
      FFA: [
        { x: -30, y: 0, z: 25, yaw: -0.5 },
        { x: 30, y: 0, z: 25, yaw: 0.5 },
        { x: -30, y: 0, z: -25, yaw: -2.4 },
        { x: 30, y: 0, z: -25, yaw: 2.4 },
        { x: -7, y: 0, z: 28, yaw: 0 },
        { x: 7, y: 0, z: -28, yaw: Math.PI },
        { x: -21, y: 0, z: 0, yaw: -1.5 },
        { x: 21, y: 0, z: 0, yaw: 1.5 },
      ],
    },
    callouts: [
      { name: 'A Radar', x: -27, z: -10.5 },
      { name: 'A Bunker', x: -33.5, z: -20, elevated: true },
      { name: 'A Approach', x: -26, z: 10 },
      { name: 'Bunker Bridge', x: 0, z: -2, elevated: true },
      { name: 'B Silo', x: 27, z: -11 },
      { name: 'B Ridge', x: 34, z: -19.5, elevated: true },
      { name: 'B Approach', x: 26, z: 10 },
      { name: 'Convoy Spawn', x: 0, z: 29 },
      { name: 'Array Spawn', x: 0, z: -29 },
    ],
  },
};

export const MAP_LIST: MapSpec[] = Object.values(MAPS);

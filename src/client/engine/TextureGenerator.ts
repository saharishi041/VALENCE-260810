import * as THREE from 'three';

export interface SurfaceTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export function createSurfaceTexture(
  kind: 'concrete' | 'metal' | 'crate' | 'stone' | 'sandstone' | 'floor_tech' | 'floor_stone' | 'floor_sand',
  baseHex: string,
  accentHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle surface grain
  for (let i = 0; i < 2800; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const alpha = Math.random() * 0.065;
    ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.fillRect(x, y, 2, 2);
  }

  if (kind === 'concrete' || kind === 'floor_tech') {
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 3;
    const step = kind === 'floor_tech' ? 128 : 256;
    for (let x = 0; x <= size; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size);
      ctx.stroke();
    }
    for (let y = 0; y <= size; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    if (kind === 'floor_tech') {
      ctx.fillStyle = accentHex;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(10, 10, 24, 4);
      ctx.fillRect(266, 266, 24, 4);
      ctx.globalAlpha = 1;
    } else {
      // Tie-rod architectural concrete dimples
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      for (const px of [48, 208, 304, 464]) {
        for (const py of [48, 208, 304, 464]) {
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  } else if (kind === 'metal') {
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let y = 0; y < size; y += 4) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.38)';
    ctx.lineWidth = 5;
    ctx.strokeRect(4, 4, size - 8, size - 8);
    ctx.fillStyle = accentHex;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(16, 16, 52, 8);
    ctx.globalAlpha = 1;
  } else if (kind === 'crate') {
    // Penetrable composite & slatted timber/armor tactical crate
    ctx.fillStyle = 'rgba(138, 96, 58, 0.34)';
    for (let y = 26; y < size - 26; y += 44) {
      ctx.fillRect(24, y, size - 48, 36);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.52)';
    ctx.lineWidth = 18;
    ctx.strokeRect(10, 10, size - 20, size - 20);
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(18, 18);
    ctx.lineTo(size - 18, size - 18);
    ctx.moveTo(size - 18, 18);
    ctx.lineTo(18, size - 18);
    ctx.stroke();

    ctx.fillStyle = accentHex;
    ctx.fillRect(28, size - 56, 130, 16);
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(32 + i * 20, size - 56, 10, 16);
    }
  } else if (kind === 'stone' || kind === 'floor_stone') {
    ctx.strokeStyle = 'rgba(85, 70, 55, 0.3)';
    ctx.lineWidth = 3;
    const rows = 4;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      const offset = r % 2 === 0 ? 0 : 128;
      for (let x = offset; x < size; x += 256) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rowH);
        ctx.stroke();
      }
    }
  } else if (kind === 'sandstone' || kind === 'floor_sand') {
    for (let y = 0; y < size; y += 22) {
      ctx.fillStyle = y % 44 === 0 ? 'rgba(0,0,0,0.07)' : 'rgba(255,230,190,0.07)';
      ctx.fillRect(0, y, size, 11);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  return tex;
}

export function createSurfaceMaps(
  kind: 'concrete' | 'metal' | 'crate' | 'stone' | 'sandstone' | 'floor_tech' | 'floor_stone' | 'floor_sand',
  baseHex: string,
  accentHex: string,
  maxAnisotropy: number
): SurfaceTextureSet {
  const map = createSurfaceTexture(kind, baseHex, accentHex, maxAnisotropy);

  // Companion bump & roughness maps (strictly NoColorSpace linear!)
  const size = 256;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  rCtx.fillStyle = kind === 'metal' ? '#606060' : '#CCCCCC';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const v = 105 + Math.floor(Math.random() * 50);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(x, y, 2, 2);

    const rv = kind === 'metal' ? 70 + Math.floor(Math.random() * 65) : 165 + Math.floor(Math.random() * 75);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, 3, 3);
  }

  if (kind === 'concrete' || kind === 'stone' || kind === 'floor_tech' || kind === 'floor_stone') {
    bCtx.strokeStyle = '#383838';
    bCtx.lineWidth = 2;
    const step = kind.startsWith('floor') ? 64 : 128;
    for (let x = 0; x <= size; x += step) {
      bCtx.beginPath();
      bCtx.moveTo(x, 0);
      bCtx.lineTo(x, size);
      bCtx.stroke();
    }
    for (let y = 0; y <= size; y += step) {
      bCtx.beginPath();
      bCtx.moveTo(0, y);
      bCtx.lineTo(size, y);
      bCtx.stroke();
    }
  } else if (kind === 'crate') {
    bCtx.strokeStyle = '#303030';
    bCtx.lineWidth = 8;
    bCtx.strokeRect(6, 6, size - 12, size - 12);
    bCtx.beginPath();
    bCtx.moveTo(10, 10);
    bCtx.lineTo(size - 10, size - 10);
    bCtx.stroke();
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap, roughnessMap };
}

export function createFloorStencilTexture(text: string, accentHex: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);

  // Outer tactical stencil frame
  ctx.strokeStyle = accentHex;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 8;
  ctx.strokeRect(18, 18, size - 36, size - 36);

  // Corner brackets
  ctx.fillStyle = accentHex;
  ctx.fillRect(10, 10, 36, 10);
  ctx.fillRect(size - 46, size - 20, 36, 10);

  // Bold stencil letter / callout
  ctx.font = `900 ${text.length > 2 ? 56 : 138}px "Chakra Petch", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accentHex;
  ctx.globalAlpha = 0.78;
  ctx.fillText(text, size / 2, size / 2 + 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createBulletDecalTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(10, 10, 14, 0.95)');
  grad.addColorStop(0.32, 'rgba(28, 32, 42, 0.78)');
  grad.addColorStop(0.65, 'rgba(60, 68, 80, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

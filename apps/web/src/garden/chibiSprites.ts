import * as THREE from 'three';

interface ChibiPalette {
  hair: string;
  hairAccent?: string;
  eyeLeft: string;
  eyeRight: string;
  outfit: string;
  outfitTrim: string;
  twinBuns?: boolean;
  longHair?: boolean;
  sleepy?: boolean;
}

const PALETTES: Record<string, ChibiPalette> = {
  angela: {
    hair: '#9cd3f5',
    hairAccent: '#5e9ec7',
    eyeLeft: '#e59a24',
    eyeRight: '#e59a24',
    outfit: '#f4f7fb',
    outfitTrim: '#4c8fc2',
  },
  vivianne: {
    hair: '#f2f0f5',
    eyeLeft: '#b9384f',
    eyeRight: '#b9384f',
    outfit: '#26242b',
    outfitTrim: '#8c3144',
    longHair: true,
    sleepy: true,
  },
  nixia: {
    hair: '#d5d2df',
    hairAccent: '#8d4cd9',
    eyeLeft: '#d92b7a',
    eyeRight: '#d92b7a',
    outfit: '#2e2538',
    outfitTrim: '#9b5de5',
    twinBuns: true,
  },
  virelia: {
    hair: '#f5b8ca',
    eyeLeft: '#e3a530',
    eyeRight: '#e3a530',
    outfit: '#fff8f0',
    outfitTrim: '#e57b99',
  },
  zaria: {
    hair: '#2eb5a8',
    hairAccent: '#236b8e',
    eyeLeft: '#2eb5a8',
    eyeRight: '#eab308',
    outfit: '#34495e',
    outfitTrim: '#f59e0b',
  },
};

export function createChibiTexture(agentId: string): THREE.CanvasTexture {
  const palette = PALETTES[agentId] ?? PALETTES.angela;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Back hair for long hair
  if (palette.longHair) {
    ctx.fillStyle = palette.hair;
    roundRect(ctx, 64, 92, 128, 168, 42);
    ctx.fill();
    ctx.strokeStyle = '#332e38';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Twin buns
  if (palette.twinBuns) {
    for (const bx of [68, 188]) {
      ctx.beginPath();
      ctx.arc(bx, 74, 24, 0, Math.PI * 2);
      ctx.fillStyle = palette.hair;
      ctx.fill();
      ctx.strokeStyle = '#2d2638';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(bx, 74, 10, 0, Math.PI * 2);
      ctx.fillStyle = palette.hairAccent ?? '#8d4cd9';
      ctx.fill();
    }
  }

  // Body / outfit
  ctx.fillStyle = palette.outfit;
  roundRect(ctx, 84, 188, 88, 92, 24);
  ctx.fill();
  ctx.strokeStyle = '#2d2a32';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Outfit trim / collar
  ctx.fillStyle = palette.outfitTrim;
  roundRect(ctx, 102, 192, 52, 18, 8);
  ctx.fill();

  // Feet
  ctx.fillStyle = '#3b3640';
  roundRect(ctx, 94, 276, 24, 16, 8);
  ctx.fill();
  roundRect(ctx, 138, 276, 24, 16, 8);
  ctx.fill();

  // Head
  ctx.beginPath();
  ctx.arc(128, 124, 62, 0, Math.PI * 2);
  ctx.fillStyle = '#fdece2';
  ctx.fill();
  ctx.strokeStyle = '#2d2a32';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Hair cap + bangs
  ctx.beginPath();
  ctx.arc(128, 114, 65, Math.PI * 0.95, Math.PI * 2.05);
  ctx.lineTo(186, 132);
  ctx.quadraticCurveTo(156, 104, 128, 118);
  ctx.quadraticCurveTo(100, 104, 70, 132);
  ctx.closePath();
  ctx.fillStyle = palette.hair;
  ctx.fill();
  ctx.strokeStyle = '#2d2a32';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Eyes
  drawEye(ctx, 104, 134, palette.eyeLeft, palette.sleepy);
  drawEye(ctx, 152, 134, palette.eyeRight, palette.sleepy);

  // Subtle blush
  ctx.fillStyle = 'rgba(244, 143, 155, 0.45)';
  ctx.beginPath();
  ctx.ellipse(90, 148, 8, 5, 0, 0, Math.PI * 2);
  ctx.ellipse(166, 148, 8, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Small smile
  ctx.beginPath();
  ctx.strokeStyle = '#5c4347';
  ctx.lineWidth = 3;
  ctx.arc(128, 150, 7, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function drawEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  sleepy?: boolean
): void {
  ctx.beginPath();
  ctx.ellipse(x, y, 8, sleepy ? 6 : 10, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x - 2, y - 3, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  if (sleepy) {
    ctx.beginPath();
    ctx.strokeStyle = '#2d2a32';
    ctx.lineWidth = 3;
    ctx.moveTo(x - 9, y - 4);
    ctx.lineTo(x + 9, y - 4);
    ctx.stroke();
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

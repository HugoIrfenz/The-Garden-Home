import * as THREE from 'three';
import type { WorldTheme } from '@garden-house/contracts';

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

interface SpriteAnchors {
  cx: number;
  chinY: number;
  headTopY: number;
  shoulderW: number;
  waistW: number;
  skirtH: number;
}

const SPRITE_ANCHORS: Record<string, SpriteAnchors> = {
  angela: { cx: 0.535, chinY: 0.585, headTopY: 0.21, shoulderW: 0.145, waistW: 0.165, skirtH: 0.265 },
  nixia: { cx: 0.53, chinY: 0.625, headTopY: 0.325, shoulderW: 0.135, waistW: 0.175, skirtH: 0.195 },
  virelia: { cx: 0.51, chinY: 0.585, headTopY: 0.21, shoulderW: 0.13, waistW: 0.185, skirtH: 0.28 },
  vivianne: { cx: 0.515, chinY: 0.57, headTopY: 0.185, shoulderW: 0.145, waistW: 0.18, skirtH: 0.25 },
  zaria: { cx: 0.51, chinY: 0.6, headTopY: 0.22, shoulderW: 0.14, waistW: 0.16, skirtH: 0.19 },
};

interface TripOutfitStyle {
  topColor: string;
  bottomColor: string;
  accentColor: string;
  hatColor: string;
}

function getTripOutfitStyle(agentId: string, theme: Exclude<WorldTheme, 'house'>): TripOutfitStyle {
  const table: Record<Exclude<WorldTheme, 'house'>, Record<string, TripOutfitStyle>> = {
    camping: {
      angela: { topColor: '#5b8fb9', bottomColor: '#3f5166', accentColor: '#fbbf24', hatColor: '#3b6a94' },
      vivianne: { topColor: '#6d3954', bottomColor: '#2d2633', accentColor: '#f43f5e', hatColor: '#52293e' },
      nixia: { topColor: '#7c3aed', bottomColor: '#312344', accentColor: '#fb923c', hatColor: '#6d28d9' },
      virelia: { topColor: '#90b77d', bottomColor: '#f3d1dc', accentColor: '#f472b6', hatColor: '#7ca36b' },
      zaria: { topColor: '#2c7a7b', bottomColor: '#334155', accentColor: '#f59e0b', hatColor: '#1f5f61' },
    },
    beach: {
      angela: { topColor: '#7dd3fc', bottomColor: '#e0f2fe', accentColor: '#fb7185', hatColor: '#f3d49b' },
      vivianne: { topColor: '#4c3a5d', bottomColor: '#2d233a', accentColor: '#c084fc', hatColor: '#e9d5ff' },
      nixia: { topColor: '#a855f7', bottomColor: '#38bdf8', accentColor: '#f472b6', hatColor: '#f472b6' },
      virelia: { topColor: '#f9a8d4', bottomColor: '#fff1f2', accentColor: '#fbbf24', hatColor: '#f5deb3' },
      zaria: { topColor: '#2dd4bf', bottomColor: '#facc15', accentColor: '#fb7185', hatColor: '#fde047' },
    },
    fishing: {
      angela: { topColor: '#f8fafc', bottomColor: '#4f7cac', accentColor: '#eab308', hatColor: '#6096ba' },
      vivianne: { topColor: '#cbd5e1', bottomColor: '#5c5368', accentColor: '#b9485f', hatColor: '#786e85' },
      nixia: { topColor: '#e9d5ff', bottomColor: '#6b4c9a', accentColor: '#f97316', hatColor: '#8b5cf6' },
      virelia: { topColor: '#ffe4e6', bottomColor: '#7ca982', accentColor: '#f472b6', hatColor: '#90be96' },
      zaria: { topColor: '#fef3c7', bottomColor: '#4d7c73', accentColor: '#f59e0b', hatColor: '#639b90' },
    },
  };
  return (
    table[theme][agentId] ?? {
      topColor: '#7dd3fc',
      bottomColor: '#475569',
      accentColor: '#f59e0b',
      hatColor: '#eab308',
    }
  );
}

const dataUrlCache = new Map<string, string>();
const baseImageCache = new Map<string, Promise<HTMLImageElement>>();

function loadBaseSpriteImage(agentId: string): Promise<HTMLImageElement> {
  const existing = baseImageCache.get(agentId);
  if (existing) return existing;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = `/sprites/${agentId}.png`;
  });
  baseImageCache.set(agentId, p);
  return p;
}

/**
 * Reuses the real `/sprites/<id>.png` head, hair, face, and limbs while painting
 * crisp trip-specific clothes (camping, beach, fishing) matching the sprite's chibi outline.
 */
export function compositeTripSpriteCanvas(
  baseImg: HTMLImageElement,
  agentId: string,
  theme: WorldTheme
): HTMLCanvasElement {
  const W = baseImg.naturalWidth || 512;
  const H = baseImg.naturalHeight || 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(baseImg, 0, 0, W, H);

  if (theme === 'house') {
    return canvas;
  }

  const anchor = SPRITE_ANCHORS[agentId] ?? SPRITE_ANCHORS.angela;
  const style = getTripOutfitStyle(agentId, theme);
  const cx = anchor.cx * W;
  const chinY = anchor.chinY * H;
  const topW = anchor.shoulderW * W;
  const botW = anchor.waistW * W;
  const bodyH = anchor.skirtH * H;
  const lw = Math.max(3, Math.round(W * 0.013));
  const outline = '#493f44';

  // 1. Paint trip garment silhouette cleanly over the torso
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - topW * 0.48, chinY);
  ctx.lineTo(cx + topW * 0.48, chinY);
  ctx.lineTo(cx + botW * 0.56, chinY + bodyH);
  ctx.quadraticCurveTo(cx, chinY + bodyH + H * 0.025, cx - botW * 0.56, chinY + bodyH);
  ctx.closePath();
  ctx.fillStyle = style.topColor;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lw;
  ctx.stroke();

  if (theme === 'camping') {
    // Cozy lower skirt/trouser hem + center explorer zipper + pocket + neck bandana
    ctx.fillStyle = style.bottomColor;
    ctx.beginPath();
    ctx.moveTo(cx - botW * 0.48, chinY + bodyH * 0.55);
    ctx.lineTo(cx + botW * 0.48, chinY + bodyH * 0.55);
    ctx.lineTo(cx + botW * 0.55, chinY + bodyH);
    ctx.quadraticCurveTo(cx, chinY + bodyH + H * 0.02, cx - botW * 0.55, chinY + bodyH);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Camp backpack shoulder straps
    ctx.strokeStyle = outline;
    ctx.lineWidth = lw * 0.75;
    for (const sx of [-topW * 0.28, topW * 0.28]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx, chinY + H * 0.01);
      ctx.lineTo(cx + sx * 1.1, chinY + bodyH * 0.55);
      ctx.stroke();
    }

    // Neckerchief bandana triangle
    ctx.fillStyle = style.accentColor;
    ctx.beginPath();
    ctx.moveTo(cx - topW * 0.34, chinY + H * 0.01);
    ctx.lineTo(cx + topW * 0.34, chinY + H * 0.01);
    ctx.lineTo(cx, chinY + H * 0.085);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = lw * 0.8;
    ctx.stroke();
  } else if (theme === 'beach') {
    // Striped sundress / beach top + ruffled skirt hem + neck ribbon
    ctx.fillStyle = style.bottomColor;
    ctx.beginPath();
    ctx.moveTo(cx - botW * 0.46, chinY + bodyH * 0.48);
    ctx.lineTo(cx + botW * 0.46, chinY + bodyH * 0.48);
    ctx.lineTo(cx + botW * 0.55, chinY + bodyH);
    ctx.quadraticCurveTo(cx, chinY + bodyH + H * 0.022, cx - botW * 0.55, chinY + bodyH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = lw * 0.8;
    ctx.stroke();

    // Waist sash / ribbon
    ctx.fillStyle = style.accentColor;
    roundRect(ctx, cx - botW * 0.44, chinY + bodyH * 0.43, botW * 0.88, H * 0.032, 6);
    ctx.fill();
    ctx.stroke();
  } else {
    // Fishing overalls (bib over gingham/shirt + straps + front tackle pocket)
    ctx.fillStyle = style.bottomColor;
    roundRect(ctx, cx - botW * 0.44, chinY + bodyH * 0.28, botW * 0.88, bodyH * 0.72, 10);
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = lw * 0.85;
    ctx.stroke();

    // Overall shoulder straps + brass buttons
    for (const sx of [-topW * 0.27, topW * 0.27]) {
      ctx.fillStyle = style.bottomColor;
      roundRect(ctx, cx + sx - W * 0.016, chinY + H * 0.01, W * 0.032, bodyH * 0.32, 4);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx + sx, chinY + bodyH * 0.31, W * 0.01, 0, Math.PI * 2);
      ctx.fillStyle = style.accentColor;
      ctx.fill();
    }

    // Center tackle chest pocket
    ctx.fillStyle = style.accentColor;
    roundRect(ctx, cx - botW * 0.2, chinY + bodyH * 0.42, botW * 0.4, bodyH * 0.24, 5);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // 2. Re-stamp the chin/face ellipse from base PNG so hair/chin overlap the collar seamlessly
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, chinY - H * 0.145, W * 0.175, H * 0.155, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(baseImg, 0, 0, W, H);
  ctx.restore();

  // 3. Cute lightweight headpiece accessory per trip theme
  const crownY = anchor.headTopY * H;
  ctx.save();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lw * 0.85;
  if (theme === 'camping') {
    // Snug knit camp beanie perched at crown
    ctx.fillStyle = style.hatColor;
    ctx.beginPath();
    ctx.ellipse(cx, crownY + H * 0.012, W * 0.11, H * 0.052, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, crownY - H * 0.042, W * 0.022, 0, Math.PI * 2);
    ctx.fillStyle = style.accentColor;
    ctx.fill();
    ctx.stroke();
  } else if (theme === 'beach') {
    // Chic straw beach sunhat brim + colorful ribbon
    ctx.fillStyle = style.hatColor;
    ctx.beginPath();
    ctx.ellipse(cx, crownY + H * 0.016, W * 0.165, H * 0.032, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, crownY + H * 0.008, W * 0.095, H * 0.045, -0.05, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = style.accentColor;
    roundRect(ctx, cx - W * 0.09, crownY - H * 0.002, W * 0.18, H * 0.018, 4);
    ctx.fill();
    ctx.stroke();
  } else {
    // Cozy angler bucket hat + lure pin
    ctx.fillStyle = style.hatColor;
    ctx.beginPath();
    ctx.ellipse(cx, crownY + H * 0.014, W * 0.145, H * 0.03, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, crownY + H * 0.006, W * 0.095, H * 0.046, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + W * 0.045, crownY - H * 0.012, W * 0.014, 0, Math.PI * 2);
    ctx.fillStyle = style.accentColor;
    ctx.fill();
  }
  ctx.restore();

  return canvas;
}

export async function getThemedSpriteDataUrl(
  agentId: string,
  theme: WorldTheme = 'house'
): Promise<string> {
  if (theme === 'house') return `/sprites/${agentId}.png`;
  const key = `${agentId}:${theme}`;
  const cached = dataUrlCache.get(key);
  if (cached) return cached;
  const img = await loadBaseSpriteImage(agentId);
  const canvas = compositeTripSpriteCanvas(img, agentId, theme);
  const url = canvas.toDataURL('image/png');
  dataUrlCache.set(key, url);
  return url;
}

export async function loadThemedSpriteTexture(
  agentId: string,
  theme: WorldTheme = 'house'
): Promise<THREE.Texture> {
  const img = await loadBaseSpriteImage(agentId);
  const source: HTMLCanvasElement | HTMLImageElement =
    theme === 'house' ? img : compositeTripSpriteCanvas(img, agentId, theme);
  const texture =
    source instanceof HTMLCanvasElement
      ? new THREE.CanvasTexture(source)
      : new THREE.Texture(source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createChibiTexture(
  agentId: string,
  theme: WorldTheme = 'house'
): THREE.CanvasTexture {
  const palette = PALETTES[agentId] ?? PALETTES.angela;
  const outfitColor =
    theme === 'house'
      ? palette.outfit
      : getTripOutfitStyle(agentId, theme).topColor;
  const trimColor =
    theme === 'house'
      ? palette.outfitTrim
      : getTripOutfitStyle(agentId, theme).accentColor;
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
  ctx.fillStyle = outfitColor;
  roundRect(ctx, 84, 188, 88, 92, 24);
  ctx.fill();
  ctx.strokeStyle = '#2d2a32';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Outfit trim / collar
  ctx.fillStyle = trimColor;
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

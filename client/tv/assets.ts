// Loads sprites through assets/sprites/manifest.json.

import { ASSETS } from '../common/assets.js';

const SPRITES = `${ASSETS}sprites/`;

export interface SheetDef {
  file: string;
  w: number;
  h: number;
  frames: number;
}

export interface Manifest {
  base: string;
  fps: number;
  characters: { slot: number; name: string; folder: string }[];
  characterAnimations: Record<'idle' | 'run' | 'jump' | 'fall' | 'doubleJump' | 'hit', SheetDef>;
  sprites: Record<string, SheetDef>;
  backgrounds: Record<string, string>;
  terrain: {
    file: string;
    cell: number;
    styles: Record<string, { col: number; row: number }>;
    platformHeight: number;
    platformStyles: Record<string, { col: number; row: number }>;
  };
  font: { white: string; black: string; w: number; h: number; rows: string[] };
}

/** A horizontal strip of equally sized animation frames. */
export class Sheet {
  constructor(
    readonly image: HTMLImageElement,
    readonly w: number,
    readonly h: number,
    readonly frames: number,
  ) {}

  draw(ctx: CanvasRenderingContext2D, frame: number, x: number, y: number, scale = 1, flip = false): void {
    const f = ((Math.floor(frame) % this.frames) + this.frames) % this.frames;
    const dw = this.w * scale;
    const dh = this.h * scale;
    if (!flip) {
      ctx.drawImage(this.image, f * this.w, 0, this.w, this.h, x, y, dw, dh);
      return;
    }
    ctx.save();
    ctx.translate(x + dw, y);
    ctx.scale(-1, 1);
    ctx.drawImage(this.image, f * this.w, 0, this.w, this.h, 0, 0, dw, dh);
    ctx.restore();
  }
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

export async function loadManifest(): Promise<Manifest> {
  const res = await fetch(`${SPRITES}manifest.json`);
  if (!res.ok) throw new Error(`Could not load the sprite manifest (${res.status})`);
  return (await res.json()) as Manifest;
}

/** URL of a file inside the Pixel Adventure folder. */
export function spriteUrl(manifest: Manifest, file: string): string {
  return encodeURI(`${SPRITES}${manifest.base}${file}`);
}

export async function loadSheet(manifest: Manifest, def: SheetDef, folder = ''): Promise<Sheet> {
  const img = await loadImage(spriteUrl(manifest, folder + def.file));
  return new Sheet(img, def.w, def.h, def.frames);
}

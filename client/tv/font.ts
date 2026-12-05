// The Pixel Adventure pixel font: capitals, digits and . , : ? ! ( ) + -

import type { Manifest } from './assets.js';

export interface TextOptions {
  scale?: number;
  align?: 'left' | 'center' | 'right';
  color?: 'white' | 'black';
  /** Draws a black copy one font pixel down-right first, for contrast. */
  shadow?: boolean;
}

export class PixelFont {
  private readonly glyphs = new Map<string, { sx: number; sy: number }>();
  readonly w: number;
  readonly h: number;

  constructor(
    private readonly white: HTMLImageElement,
    private readonly black: HTMLImageElement,
    def: Manifest['font'],
  ) {
    this.w = def.w;
    this.h = def.h;
    def.rows.forEach((row, r) => {
      [...row].forEach((ch, c) => this.glyphs.set(ch, { sx: c * def.w, sy: r * def.h }));
    });
  }

  width(text: string, scale = 1): number {
    return text.length * this.w * scale;
  }

  draw(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, opts: TextOptions = {}): void {
    const scale = opts.scale ?? 1;
    const upper = text.toUpperCase();
    let left = x;
    if (opts.align === 'center') left = x - this.width(upper, scale) / 2;
    else if (opts.align === 'right') left = x - this.width(upper, scale);
    left = Math.round(left);
    if (opts.shadow) this.drawRun(ctx, upper, left + scale, y + scale, scale, this.black);
    this.drawRun(ctx, upper, left, y, scale, opts.color === 'black' ? this.black : this.white);
  }

  private drawRun(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, scale: number, img: HTMLImageElement): void {
    for (let i = 0; i < text.length; i++) {
      const g = this.glyphs.get(text[i]!);
      if (g) ctx.drawImage(img, g.sx, g.sy, this.w, this.h, x + i * this.w * scale, y, this.w * scale, this.h * scale);
    }
  }
}

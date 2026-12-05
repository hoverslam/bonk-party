// The Pixel Adventure pixel font: capitals, digits and . , : ? ! ( ) + -
// Drawn in any color (a tinted copy of the white sheet, made once per color), with an optional glow
// and the Void Arena's split (DESIGN.md 11.6).

import type { Manifest } from './assets.js';
import { THEME } from './theme.js';

export interface TextOptions {
  scale?: number;
  align?: 'left' | 'center' | 'right';
  /** Any CSS color; white by default. */
  color?: string;
  /** Draws a black copy one font pixel down-right first, for contrast. */
  shadow?: boolean;
  /** A soft glow of this color around the letters. */
  glow?: string;
  /** Copies to the left and right, dark and light: the announcer's look. Neutral greys, or these two colors. */
  split?: boolean | readonly [string, string];
}

export class PixelFont {
  private readonly glyphs = new Map<string, { sx: number; sy: number }>();
  private readonly tinted = new Map<string, HTMLCanvasElement>();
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
    if (opts.split) {
      const offset = Math.max(1, Math.floor(scale / 2));
      const [dark, light] = opts.split === true ? [THEME.splitDark, THEME.splitLight] : opts.split;
      this.drawRun(ctx, upper, left - offset, y, scale, this.sheet(dark));
      this.drawRun(ctx, upper, left + offset, y, scale, this.sheet(light));
    }
    const sheet = this.sheet(opts.color ?? 'white');
    if (opts.glow) {
      ctx.save();
      ctx.shadowColor = opts.glow;
      ctx.shadowBlur = 4 + scale * 2;
      this.drawRun(ctx, upper, left, y, scale, sheet);
      ctx.restore();
    } else {
      this.drawRun(ctx, upper, left, y, scale, sheet);
    }
  }

  /** The glyph sheet in a color: the white sheet tinted once and kept. */
  private sheet(color: string): CanvasImageSource {
    if (color === 'white' || color === '#fff' || color === '#ffffff') return this.white;
    if (color === 'black' || color === '#000' || color === '#000000') return this.black;
    let canvas = this.tinted.get(color);
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = this.white.width;
      canvas.height = this.white.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(this.white, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      this.tinted.set(color, canvas);
    }
    return canvas;
  }

  private drawRun(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, scale: number, img: CanvasImageSource): void {
    for (let i = 0; i < text.length; i++) {
      const g = this.glyphs.get(text[i]!);
      if (g) ctx.drawImage(img, g.sx, g.sy, this.w, this.h, x + i * this.w * scale, y, this.w * scale, this.h * scale);
    }
  }
}

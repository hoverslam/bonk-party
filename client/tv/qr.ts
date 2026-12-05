import qrcode from '../vendor/qrcode.js';

const QUIET_ZONE = 4; // modules of white border the QR standard asks for

/** Renders a QR code at one pixel per module, white border included. Scale it up with smoothing off. */
export function renderQr(text: string): HTMLCanvasElement {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const size = n + QUIET_ZONE * 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (qr.isDark(row, col)) ctx.fillRect(col + QUIET_ZONE, row + QUIET_ZONE, 1, 1);
    }
  }
  return canvas;
}

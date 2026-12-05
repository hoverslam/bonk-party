// Scales the 960x540 canvas to the screen (DESIGN.md 11.2): an exact integer
// multiple in device pixels where possible (x2 at 1080p, x4 at 4K), otherwise
// the largest fit.

export const WIDTH = 960;
export const HEIGHT = 540;

export function setupStage(stage: HTMLElement, overlay: HTMLElement): void {
  const fit = () => {
    const dpr = window.devicePixelRatio || 1;
    const k = Math.floor(Math.min((innerWidth * dpr) / WIDTH, (innerHeight * dpr) / HEIGHT));
    const scale = k >= 1 ? k / dpr : Math.min(innerWidth / WIDTH, innerHeight / HEIGHT);
    const w = WIDTH * scale;
    const h = HEIGHT * scale;
    // Snap the position to whole device pixels so the canvas stays sharp.
    stage.style.width = `${w}px`;
    stage.style.height = `${h}px`;
    stage.style.left = `${Math.floor(((innerWidth - w) / 2) * dpr) / dpr}px`;
    stage.style.top = `${Math.floor(((innerHeight - h) / 2) * dpr) / dpr}px`;
    overlay.style.transform = `scale(${scale})`;
  };
  window.addEventListener('resize', fit);
  fit();
}

// Player slots: character and HUD color (DESIGN.md 11.1).

import { ASSETS } from './assets.js';

export const SLOT_COLORS = ['#6bf27a', '#ffb13d', '#ff6fb5', '#6fa8f5'] as const; // green, orange, pink, blue: bright for the dark look (11.6)

export const CHARACTER_NAMES = ['Ninja Frog', 'Mask Dude', 'Pink Man', 'Virtual Guy'] as const;

/** First frame of the character's idle animation, for the phone's top bar. */
export function characterIdleUrl(slot: number): string {
  return encodeURI(`${ASSETS}sprites/pixel-adventure/Main Characters/${CHARACTER_NAMES[slot]}/Idle (32x32).png`);
}

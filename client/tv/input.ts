// Combines phone buttons and the TV keyboard (DESIGN.md 10.3) into one input per slot.

import type { Input } from '../../shared/physics.js';
import { Button, SLOT_COUNT } from '../../shared/protocol.js';

/** Keyboard players for testing without phones: P1 and P2 (slots 0 and 1). Matched by the key's label. */
const KEYS: Record<string, [slot: number, button: number]> = {
  arrowleft: [0, Button.Left],
  arrowright: [0, Button.Right],
  arrowdown: [0, Button.Down],
  z: [0, Button.Jump],
  x: [0, Button.Action],
  a: [1, Button.Left],
  d: [1, Button.Right],
  s: [1, Button.Down],
  j: [1, Button.Jump],
  k: [1, Button.Action],
};

export class Inputs {
  private readonly phone = new Array<number>(SLOT_COUNT).fill(0);
  private readonly keyboard = new Array<number>(SLOT_COUNT).fill(0);
  private readonly held = new Array<number>(SLOT_COUNT).fill(0);
  /** Jump went down since the last take(): a tap between two updates still jumps. */
  private readonly jumpLatch = new Array<boolean>(SLOT_COUNT).fill(false);
  private readonly actionLatch = new Array<boolean>(SLOT_COUNT).fill(false);
  /** Slots that have used the keyboard since the page loaded. */
  readonly keyboardSlots = new Set<number>();
  /** Called when a keyboard player presses a key for the first time. */
  onKeyboardPlayer: (slot: number) => void = () => {};

  constructor() {
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => {
      this.keyboard.fill(0);
      for (let s = 0; s < SLOT_COUNT; s++) this.update(s);
    });
  }

  setPhone(slot: number, buttons: number): void {
    if (slot < 0 || slot >= SLOT_COUNT) return;
    this.phone[slot] = buttons;
    this.update(slot);
  }

  /** Buttons held right now. */
  heldFor(slot: number): number {
    return this.held[slot] ?? 0;
  }

  /** The input for one update. Clears the jump and action latches. */
  take(slot: number): Input {
    const input = { held: this.held[slot] ?? 0, jumpPressed: this.jumpLatch[slot] ?? false, actionPressed: this.actionLatch[slot] ?? false };
    this.jumpLatch[slot] = false;
    this.actionLatch[slot] = false;
    return input;
  }

  private key(e: KeyboardEvent, down: boolean): void {
    const mapping = KEYS[e.key.toLowerCase()];
    if (!mapping || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    const [slot, bit] = mapping;
    this.keyboard[slot] = down ? this.keyboard[slot]! | bit : this.keyboard[slot]! & ~bit;
    this.update(slot);
    if (down && !this.keyboardSlots.has(slot)) {
      this.keyboardSlots.add(slot);
      this.onKeyboardPlayer(slot);
    }
  }

  private update(slot: number): void {
    const buttons = this.phone[slot]! | this.keyboard[slot]!;
    if (buttons & Button.Jump && !(this.held[slot]! & Button.Jump)) this.jumpLatch[slot] = true;
    if (buttons & Button.Action && !(this.held[slot]! & Button.Action)) this.actionLatch[slot] = true;
    this.held[slot] = buttons;
  }
}

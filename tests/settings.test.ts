// Host settings (DESIGN.md 3.7): what the host's phone sends is checked against the choices.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_SETTINGS, SETTING_CHOICES, applySetting, type Settings } from '../shared/protocol.js';

describe('host settings', () => {
  test('the defaults from 3.7', () => {
    assert.deepEqual(DEFAULT_SETTINGS, {
      level: 'random',
      lives: 5,
      roundsToWin: 2,
      cpuPlayers: 'fill',
      powerUps: 'normal',
      difficulty: 'normal',
      announcer: 'on',
      music: 'on',
      crunch: 'on',
    });
    for (const [key, choices] of Object.entries(SETTING_CHOICES)) {
      assert.ok((choices as unknown[]).includes(DEFAULT_SETTINGS[key as keyof Settings]), key);
    }
  });

  test('valid choices are taken, numbers arrive as text', () => {
    const s = { ...DEFAULT_SETTINGS };
    assert.ok(applySetting(s, 'lives', '10'));
    assert.ok(applySetting(s, 'roundsToWin', 5));
    assert.ok(applySetting(s, 'level', '4'));
    assert.ok(applySetting(s, 'powerUps', 'off'));
    assert.deepEqual(s, { ...DEFAULT_SETTINGS, lives: 10, roundsToWin: 5, level: '4', powerUps: 'off' });
    assert.ok(!applySetting(s, 'lives', '10'), 'no change');
  });

  test('anything else is ignored', () => {
    const s = { ...DEFAULT_SETTINGS };
    for (const [key, value] of [
      ['lives', '11'],
      ['lives', '0'],
      ['roundsToWin', '4'],
      ['level', '6'],
      ['difficulty', 'insane'],
      ['announcerPack', 'default'],
      ['toString', 'x'],
      ['__proto__', 'x'],
    ]) {
      assert.ok(!applySetting(s, key!, value), `${key} = ${value}`);
    }
    assert.deepEqual(s, DEFAULT_SETTINGS);
  });
});

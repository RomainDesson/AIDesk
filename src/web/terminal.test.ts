import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { WorkerInfo } from '../shared/types.ts';
import { spinnerFrame, stateGlyph, titledRule } from './terminal.ts';

describe('terminal text', () => {
    describe('section rule', () => {
        it('should frame the title with rule lines up to the given width', () => {
            // Given
            const title = 'Needs you (2)';

            // When
            const rule = titledRule(title, 24);

            // Then
            assert.equal(rule, '── Needs you (2) ───────');
        });

        it('should cut a title too long for the width with an ellipsis', () => {
            // Given
            const title = 'Waiting for your review';

            // When
            const rule = titledRule(title, 20);

            // Then
            assert.equal(rule.length, 20);
            assert.ok(rule.startsWith('── Waiting for'), rule);
            assert.ok(rule.includes('…'), rule);
            assert.ok(!rule.includes(title), rule);
        });
    });

    describe('activity spinner', () => {
        it('should step through the braille frames, one per tick', () => {
            // Given
            const ticks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

            // When
            const frames = ticks.map((tick) => spinnerFrame(tick)).join('');

            // Then
            assert.equal(frames, '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏');
        });

        it('should start over after the last frame', () => {
            // Given
            const tick = 10;

            // When
            const frame = spinnerFrame(tick);

            // Then
            assert.equal(frame, '⠋');
        });
    });

    describe('worker state glyph', () => {
        it('should give each worker state its glyph', () => {
            // Given
            const states: WorkerInfo['state'][] = ['requires_action', 'running', 'starting', 'idle', 'stopped', 'error'];

            // When
            const glyphs = Object.fromEntries(states.map((state) => [state, stateGlyph(state)]));

            // Then
            assert.deepEqual(glyphs, {
                requires_action: '!',
                running: '●',
                starting: '◐',
                idle: '○',
                stopped: '✓',
                error: '✗',
            });
        });
    });
});

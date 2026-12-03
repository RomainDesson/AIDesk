import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { summarisePrompt } from './guard.ts';

describe('guard', () => {
    describe('prompt summaries for the board', () => {
        it('should show the command of a Bash prompt', () => {
            // Given
            const input = { command: 'npm run check:type', description: 'Type check' };

            // When
            const prompt = summarisePrompt('r1', 'Bash', input);

            // Then
            assert.deepEqual(prompt, { requestId: 'r1', toolName: 'Bash', summary: 'Bash: npm run check:type', needsWorkerView: false });
        });

        it('should send questions to the worker view', () => {
            // Given
            const input = { questions: [{ question: 'Which branch is the target?', header: 'Branch', options: [] }] };

            // When
            const prompt = summarisePrompt('r2', 'AskUserQuestion', input);

            // Then
            assert.equal(prompt.summary, 'AskUserQuestion: Which branch is the target?');
            assert.equal(prompt.needsWorkerView, true);
        });

        it('should name the server and tool of an MCP prompt', () => {
            // Given
            const input = { slug: 'time-metrics', name: 'Time Metrics' };

            // When
            const prompt = summarisePrompt('r3', 'mcp__features__create_feature', input);

            // Then
            assert.match(prompt.summary, /^features · create_feature: \{"slug":"time-metrics"/);
        });
    });
});

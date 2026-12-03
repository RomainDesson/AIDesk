import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { TranscriptBlock, TranscriptMessage } from '../shared/types.ts';
import { condenseTranscript, extractFacts, transcriptVersion } from './workerDigest.ts';

let uuid = 0;
const message = (role: TranscriptMessage['role'], blocks: TranscriptBlock[], parentToolUseId: string | null = null): TranscriptMessage => ({
    uuid: `m${(uuid += 1)}`,
    role,
    parentToolUseId,
    blocks,
});

const session = () => [
    message('user', [{ kind: 'text', text: 'Add the French label to the Pay badge tooltip' }]),
    message('assistant', [
        { kind: 'text', text: 'Looking at the badge.' },
        { kind: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/repo/PayBadge.tsx' } },
    ]),
    message('assistant', [{ kind: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/repo/PayBadge.tsx' } }]),
    message('assistant', [{ kind: 'tool_use', id: 't3', name: 'Write', input: { file_path: '/repo/fr.json' } }]),
    message('assistant', [{ kind: 'tool_use', id: 't4', name: 'Bash', input: { command: 'npm run check:type' } }]),
    message('user', [{ kind: 'tool_result', toolUseId: 't4', content: 'error TS2322: boom', isError: true }]),
    message('assistant', [{ kind: 'tool_use', id: 't5', name: 'Edit', input: { file_path: '/repo/PayBadge.tsx' } }]),
    // A subagent's edit is a detail of its Task call, not the worker's own action.
    message('assistant', [{ kind: 'tool_use', id: 's1', name: 'Edit', input: { file_path: '/repo/other.ts' } }], 'task-1'),
    message('assistant', [{ kind: 'text', text: 'Done: the tooltip says "Délai restant".' }]),
];

describe('worker digest', () => {
    describe('facts', () => {
        it('should list each changed file once, in first-touched order, ignoring subagents', () => {
            // Given
            const messages = session();

            // When
            const facts = extractFacts(messages);

            // Then
            assert.deepEqual(facts.filesChanged, ['/repo/PayBadge.tsx', '/repo/fr.json']);
        });

        it('should count tool calls, commands and errors, and keep the last answer', () => {
            // Given
            const messages = session();

            // When
            const facts = extractFacts(messages);

            // Then
            assert.equal(facts.toolCallCount, 5);
            assert.equal(facts.commandCount, 1);
            assert.deepEqual(facts.recentCommands, ['npm run check:type']);
            assert.equal(facts.errorCount, 1);
            assert.equal(facts.userMessageCount, 1);
            assert.equal(facts.lastAnswer, 'Done: the tooltip says "Délai restant".');
        });
    });

    describe('condensed transcript', () => {
        it('should keep messages and one line per tool call, and only errors among results', () => {
            // Given
            const messages = session();

            // When
            const text = condenseTranscript(messages);

            // Then
            assert.match(text, /^USER: Add the French label/);
            assert.match(text, /\[tool\] Edit: \/repo\/PayBadge\.tsx/);
            assert.match(text, /\[tool error\] error TS2322: boom/);
            assert.doesNotMatch(text, /other\.ts/);
        });

        it('should keep the beginning and the end of a session that is too long', () => {
            // Given
            const messages = [
                message('user', [{ kind: 'text', text: 'THE TASK' }]),
                ...Array.from({ length: 200 }, (_, index) => message('assistant', [{ kind: 'text', text: `step ${index} ${'x'.repeat(80)}` }])),
                message('assistant', [{ kind: 'text', text: 'THE FINAL ANSWER' }]),
            ];

            // When
            const text = condenseTranscript(messages, 2_000);

            // Then
            assert.ok(text.length < 2_100);
            assert.match(text, /THE TASK/);
            assert.match(text, /middle of the session left out/);
            assert.match(text, /THE FINAL ANSWER$/);
        });
    });

    describe('version', () => {
        it('should change when the worker writes anything', () => {
            // Given
            const messages = session();
            const before = transcriptVersion(messages);

            // When
            const after = transcriptVersion([...messages, message('assistant', [{ kind: 'text', text: 'one more thing' }])]);

            // Then
            assert.notEqual(before, after);
        });
    });
});

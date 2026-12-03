import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { WsServerMessage } from '../../shared/types.ts';
import { AgentChannel } from './channel.ts';

const kinds = (messages: WsServerMessage[]) => messages.map((message) => (message.type === 'event' ? message.event.kind : message.type));

describe('agent channel', () => {
    it('should replay buffered events to a late subscriber, without streaming deltas', () => {
        // Given
        const channel = new AgentChannel('w00000001');
        channel.emit({ kind: 'user', id: 'u1', text: 'hello' });
        channel.emit({ kind: 'assistant_delta', messageId: 'm1', text: 'Hel' });
        channel.emit({ kind: 'assistant', messageId: 'm1', parentToolUseId: null, blocks: [{ kind: 'text', text: 'Hello' }] });

        // When
        const received: WsServerMessage[] = [];
        channel.subscribe((message) => received.push(message));

        // Then
        assert.deepEqual(kinds(received), ['user', 'assistant']);
    });

    it('should drop older events when a history event restates the conversation (resume)', () => {
        // Given
        const channel = new AgentChannel('w00000001');
        channel.emit({ kind: 'user', id: 'u1', text: 'before stop' });
        channel.emit({ kind: 'history', messages: [] });
        channel.emit({ kind: 'user', id: 'u2', text: 'after resume' });

        // When
        const received: WsServerMessage[] = [];
        channel.subscribe((message) => received.push(message));

        // Then
        assert.deepEqual(kinds(received), ['history', 'user']);
    });

    it('should keep increasing seq across a resume', () => {
        // Given
        const channel = new AgentChannel('w00000001');
        const received: WsServerMessage[] = [];
        channel.subscribe((message) => received.push(message));

        // When
        channel.emit({ kind: 'user', id: 'u1', text: 'one' });
        channel.emit({ kind: 'history', messages: [] });
        channel.emit({ kind: 'user', id: 'u2', text: 'two' });

        // Then
        assert.deepEqual(
            received.map((message) => (message.type === 'event' ? message.seq : 0)),
            [1, 2, 3],
        );
    });
});

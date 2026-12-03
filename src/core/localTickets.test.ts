import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { createLocalTicket, listLocalTickets, readLocalTicket, setLocalTicketStatus } from './localTickets.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-local-tickets-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

const ticketFile = (key: string) => path.join(home, 'tickets', 'hive-desk', `${key}.md`);

const body = 'Les tickets vivent en local, un fichier par ticket.\n\n## Critères d’acceptation\n1. Lister les tickets du projet.\n2. Créer un ticket.';

describe('local tickets', () => {
    describe('ticket files', () => {
        it('should have no ticket when the project has no tickets folder', async () => {
            // Given
            const folder = path.join(home, 'tickets', 'hive-desk');

            // When
            const tickets = await listLocalTickets('hive-desk');

            // Then
            assert.equal(existsSync(folder), false);
            assert.deepEqual(tickets, []);
        });

        it('should create the first ticket with the initials of the slug words as prefix, in tickets/<slug>/<KEY>.md', async () => {
            // Given
            const ticket = { title: 'Page Tickets locaux', body };

            // When
            const key = await createLocalTicket('hive-desk', ticket);

            // Then
            assert.equal(key, 'HD-1');
            assert.equal(existsSync(ticketFile('HD-1')), true);
        });

        it('should keep the whole slug as prefix when it has a single word', async () => {
            // Given
            const ticket = { title: 'Report exporter', body };

            // When
            const key = await createLocalTicket('beta', ticket);

            // Then
            assert.equal(key, 'BETA-1');
        });

        it('should number a new ticket after the highest existing key, not after the count', async () => {
            // Given
            await createLocalTicket('hive-desk', { title: 'Premier', body });
            await createLocalTicket('hive-desk', { title: 'Deuxième', body });
            await rm(ticketFile('HD-1'));

            // When
            const key = await createLocalTicket('hive-desk', { title: 'Troisième', body });

            // Then
            assert.equal(key, 'HD-3');
        });
    });

    describe('reading', () => {
        it('should list the tickets of the project in key order', async () => {
            // Given
            await createLocalTicket('hive-desk', { title: 'Premier', body });
            await createLocalTicket('hive-desk', { title: 'Deuxième', body });

            // When
            const tickets = await listLocalTickets('hive-desk');

            // Then
            assert.deepEqual(
                tickets.map(({ key, title, status }) => ({ key, title, status })),
                [
                    { key: 'HD-1', title: 'Premier', status: 'todo' },
                    { key: 'HD-2', title: 'Deuxième', status: 'todo' },
                ],
            );
        });

        it('should give back the title, status and body as written, with the creation date', async () => {
            // Given
            const key = await createLocalTicket('hive-desk', { title: 'Page Tickets locaux', body });

            // When
            const { created, ...ticket } = await readLocalTicket('hive-desk', key);

            // Then
            assert.deepEqual(ticket, { key: 'HD-1', title: 'Page Tickets locaux', status: 'todo', body });
            assert.match(created, /^\d{4}-\d{2}-\d{2}$/);
        });
    });

    describe('status', () => {
        it('should change the status and keep the title and the body', async () => {
            // Given
            const key = await createLocalTicket('hive-desk', { title: 'Page Tickets locaux', body });

            // When
            await setLocalTicketStatus('hive-desk', key, 'doing');

            // Then
            const { created: _created, ...ticket } = await readLocalTicket('hive-desk', key);
            assert.deepEqual(ticket, { key: 'HD-1', title: 'Page Tickets locaux', status: 'doing', body });
        });
    });
});

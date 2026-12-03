import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Project } from '../../core/projects.ts';
import { createOrchestrators } from './orchestrators.ts';
import type { WorkerEvent } from './workerEvents.ts';

const beeHive: Project = { slug: 'bee-hive', name: 'Bee Hive', root: '/code/bee-hive', tickets: 'jira', jiraKeys: ['ABC'], delivery: 'pr' };
const acme: Project = { slug: 'acme', name: 'Acme App Pot', root: '/code/acme-app', tickets: 'local', delivery: 'merge' };

/** A fake orchestrator that records the events it gets and whether it was stopped. */
const fakeDispatcher = (project?: Project) => {
    const events: WorkerEvent[] = [];
    return {
        project,
        events,
        stopped: false,
        handleWorkerEvent: (event: WorkerEvent) => {
            events.push(event);
        },
        stop() {
            this.stopped = true;
        },
    };
};

type Fake = ReturnType<typeof fakeDispatcher>;

const event = (cwd: string): WorkerEvent & { cwd: string } => ({ id: 'w00000001', title: 'A worker', state: 'idle', cwd });

const setup = (projects: Project[] = [beeHive, acme]) => {
    const created: Fake[] = [];
    let listeners: ((event: WorkerEvent) => void)[] = [];
    let current = projects;
    const orchestrators = createOrchestrators({
        createDispatcher: (project?: Project) => {
            const dispatcher = fakeDispatcher(project);
            created.push(dispatcher);
            return dispatcher;
        },
        listProjects: async () => current,
        onWorkerEvent: (listener: (event: WorkerEvent) => void) => {
            listeners = [...listeners, listener];
            return () => {
                listeners = listeners.filter((item) => item !== listener);
            };
        },
    });
    /** A worker event comes in, then the registry has time to route it. */
    const emit = async (worker: WorkerEvent & { cwd: string }) => {
        listeners.forEach((listener) => listener(worker));
        await new Promise((resolve) => setImmediate(resolve));
    };
    return { orchestrators, created, emit, setProjects: (next: Project[]) => (current = next) };
};

describe('orchestrators', () => {
    describe('creation', () => {
        it('should hold the Général orchestrator and create no project one at startup', () => {
            // Given
            const { orchestrators, created } = setup();

            // When
            const general = orchestrators.general;

            // Then
            assert.equal(created.length, 1);
            assert.equal(created[0]?.project, undefined);
            assert.equal(general, created[0]);
        });

        it('should create the orchestrator of a project on the first ask, and give the same one after', async () => {
            // Given
            const { orchestrators, created } = setup();

            // When
            const first = await orchestrators.forProject('bee-hive');
            const second = await orchestrators.forProject('bee-hive');

            // Then
            assert.equal(first, second);
            assert.equal(created.length, 2);
            assert.deepEqual(created[1]?.project, beeHive);
        });

        it('should give nothing for a project that does not exist', async () => {
            // Given
            const { orchestrators, created } = setup();

            // When
            const unknown = await orchestrators.forProject('nope');

            // Then
            assert.equal(unknown, undefined);
            assert.equal(created.length, 1);
        });
    });

    describe('routing the events of the workers', () => {
        it('should create the orchestrator of the project at its first event, and give it the event', async () => {
            // Given
            const { created, emit } = setup();

            // When
            await emit(event('/code/bee-hive/frontend'));

            // Then
            assert.equal(created.length, 2);
            assert.equal(created[1]?.project?.slug, 'bee-hive');
            assert.equal(created[1]?.events.length, 1);
            assert.equal(created[0]?.events.length, 0);
        });

        it('should give the event of a worker in a worktree of the project to that project', async () => {
            // Given
            const { created, emit } = setup();

            // When
            await emit(event('/code/acme-app.worktrees/HD-1'));

            // Then
            assert.equal(created[1]?.project?.slug, 'acme');
            assert.equal(created[1]?.events.length, 1);
        });

        it('should give the event of a worker outside every project to the Général', async () => {
            // Given
            const { created, emit } = setup();

            // When
            await emit(event('/tmp/elsewhere'));

            // Then
            assert.equal(created.length, 1);
            assert.equal(created[0]?.events.length, 1);
        });
    });

    describe('removed project', () => {
        it('should stop the orchestrator of a project that left the list, and only that one', async () => {
            // Given
            const { orchestrators, created, setProjects } = setup();
            await orchestrators.forProject('bee-hive');
            await orchestrators.forProject('acme');

            // When
            setProjects([acme]);
            await orchestrators.syncProjects();

            // Then
            assert.equal(created[0]?.stopped, false);
            assert.equal(created[1]?.stopped, true);
            assert.equal(created[2]?.stopped, false);
        });
    });
});

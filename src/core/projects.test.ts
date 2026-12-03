import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { addProject, listProjects, type Project, projectOf } from './projects.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), 'hive-desk-projects-'));
    process.env.HIVE_DESK_HOME = home;
});

afterEach(async () => {
    delete process.env.HIVE_DESK_HOME;
    await rm(home, { recursive: true, force: true });
});

/** A real folder under the temp data folder: a project's root must exist. */
const folder = async (name: string) => {
    const directory = path.join(home, 'code', name);
    await mkdir(directory, { recursive: true });
    return directory;
};

const beeHive = (root: string): Project => ({ slug: 'bee-hive', name: 'Bee Hive', root, tickets: 'jira', jiraKeys: ['ABC'], delivery: 'pr' });

const hiveDesk = (root: string): Project => ({ slug: 'hive-desk', name: 'AIDesk', root, tickets: 'local', delivery: 'merge' });

describe('project registry', () => {
    describe('projects file', () => {
        it('should have no project when projects.json is missing', async () => {
            // Given
            const file = path.join(home, 'projects.json');

            // When
            const projects = await listProjects();

            // Then
            assert.equal(existsSync(file), false);
            assert.deepEqual(projects, []);
        });

        it('should store the projects in projects.json and give them back unchanged', async () => {
            // Given
            const projects = [beeHive(await folder('bee-hive')), hiveDesk(await folder('hive-desk'))];

            // When
            for (const project of projects) {
                await addProject(project);
            }

            // Then
            assert.equal(existsSync(path.join(home, 'projects.json')), true);
            assert.deepEqual(await listProjects(), projects);
        });
    });

    describe('setup command', () => {
        it('should be stored with the project and given back when there is one', async () => {
            // Given
            const project = { ...hiveDesk(await folder('hive-desk')), setupCommand: 'npm ci' };

            // When
            await addProject(project);

            // Then
            assert.deepEqual(await listProjects(), [project]);
        });
    });

    describe('project of a folder', () => {
        const projects = [beeHive('/code/bee-hive'), hiveDesk('/code/hive-desk')];

        it('should map the project folder and its sub-folders to the project', () => {
            // Given
            const folders = ['/code/hive-desk', '/code/hive-desk/src/core'];

            // When
            const slugs = folders.map((cwd) => projectOf(projects, cwd)?.slug);

            // Then
            assert.deepEqual(slugs, ['hive-desk', 'hive-desk']);
        });

        it('should map a git worktree next to the project folder to the project', () => {
            // Given
            const worktree = '/code/hive-desk.worktrees/HD-15';

            // When
            const project = projectOf(projects, worktree);

            // Then
            assert.equal(project?.slug, 'hive-desk');
        });
    });
});

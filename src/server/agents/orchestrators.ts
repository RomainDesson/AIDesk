import { expandHome } from '../../core/paths.ts';
import { projectOf, type Project } from '../../core/projects.ts';
import type { WorkerEvent } from './workerEvents.ts';

/** What the registry needs of an orchestrator. Narrow on purpose: tests pass fakes. */
type Orchestrator = {
    handleWorkerEvent: (event: WorkerEvent) => void;
    stop: () => void;
};

/**
 * The Général orchestrator and one per project. A project's orchestrator is created on its first message
 * or worker event, never at startup. Worker events go to the project holding the worker's folder, or to the Général.
 */
export const createOrchestrators = <D extends Orchestrator>({
    createDispatcher,
    listProjects,
    onWorkerEvent,
}: {
    createDispatcher: (project?: Project) => D;
    listProjects: () => Promise<Project[]>;
    onWorkerEvent: (listener: (event: WorkerEvent) => void) => () => void;
}) => {
    const general = createDispatcher();
    /** Each one keeps the project it was created with: its prompt and its tools use that folder. */
    const byProject = new Map<string, { project: Project; dispatcher: D }>();

    const ensure = (project: Project) => {
        let entry = byProject.get(project.slug);
        if (!entry) {
            entry = { project, dispatcher: createDispatcher(project) };
            byProject.set(project.slug, entry);
        }
        return entry.dispatcher;
    };

    onWorkerEvent((event) => {
        // Projects that cannot be read hold no worker: the Général gets the event rather than nobody.
        void listProjects()
            .catch((): Project[] => [])
            .then((projects) => {
                const project = projectOf(projects, expandHome(event.cwd));
                (project ? ensure(project) : general).handleWorkerEvent(event);
            });
    });

    return {
        general,
        /** Undefined for a project that does not exist. */
        forProject: async (slug: string) => {
            const project = (await listProjects()).find((item) => item.slug === slug);
            return project && ensure(project);
        },
        /** A project removed or moved stops its orchestrator: the next message starts a new one on its new folder. Files stay. */
        syncProjects: async () => {
            const projects = await listProjects();
            byProject.forEach(({ project, dispatcher }, slug) => {
                const current = projects.find((item) => item.slug === slug);
                if (!current || current.root !== project.root || current.name !== project.name) {
                    dispatcher.stop();
                    byProject.delete(slug);
                }
            });
        },
        stopAll: () => {
            general.stop();
            byProject.forEach(({ dispatcher }) => dispatcher.stop());
        },
    };
};

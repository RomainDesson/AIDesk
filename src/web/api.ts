import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
    AppConfigDto,
    ArtifactWithFeatures,
    DispatcherInfo,
    DocContent,
    Feature,
    FeatureCandidate,
    FeatureDetail,
    FeatureInput,
    FeaturePatch,
    FeatureSummary,
    HealthDto,
    HostDto,
    LocalTicket,
    LocalTicketInput,
    LocalTicketStatus,
    MyPr,
    MyPrsDto,
    MyTicketsDto,
    PlanDto,
    Project,
    ProjectDto,
    ProjectPatch,
    RerunFailedDto,
    SessionSummary,
    ResumeWorkerInput,
    TicketDetail,
    TranscriptMessage,
    UsageDto,
    WorkerInfo,
    WorkerQuickView,
} from '../shared/types.ts';

export class ApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message);
    }
}

const request = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await fetch(`/api${url}`, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 204) {
        return undefined as T;
    }
    const payload: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message =
            typeof payload === 'object' && payload !== null && 'error' in payload ? String(payload.error) : response.statusText;
        throw new ApiError(response.status, message);
    }
    return payload as T;
};

export const api = {
    get: <T>(url: string) => request<T>('GET', url),
    post: <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
    put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body ?? {}),
    patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
    delete: <T>(url: string, body?: unknown) => request<T>('DELETE', url, body),
};

export const docUrl = (slug: string, path: string) =>
    `/api/features/${encodeURIComponent(slug)}/doc?path=${encodeURIComponent(path)}`;

// ─── Query keys ─────────────────────────────────────────────────────────

export const keys = {
    features: ['features'] as const,
    candidates: ['features', 'candidates'] as const,
    feature: (slug: string) => ['feature', slug] as const,
    doc: (slug: string, path: string) => ['doc', slug, path] as const,
    ticket: (key: string) => ['ticket', key] as const,
    sessions: ['sessions'] as const,
    transcript: (id: string) => ['transcript', id] as const,
    artifacts: ['artifacts'] as const,
    workers: ['workers'] as const,
    dispatcher: (project?: string) => ['dispatcher', project ?? ''] as const,
    config: ['config'] as const,
    health: ['health'] as const,
    host: ['host'] as const,
    usage: ['usage'] as const,
    myTickets: ['my-tickets'] as const,
    myPrs: ['my-prs'] as const,
    quickView: (workerId: string) => ['quick-view', workerId] as const,
    plan: (project?: string) => ['plan', project ?? ''] as const,
    projects: ['projects'] as const,
    projectSuggestions: ['projects', 'suggestions'] as const,
    localTickets: (slug: string) => ['projects', slug, 'tickets'] as const,
};

// ─── Reads ──────────────────────────────────────────────────────────────

export const useFeatures = (enabled = true) =>
    useQuery({ queryKey: keys.features, queryFn: () => api.get<FeatureSummary[]>('/features'), enabled });

export const useCandidates = (enabled: boolean) =>
    useQuery({ queryKey: keys.candidates, queryFn: () => api.get<FeatureCandidate[]>('/features/candidates'), enabled });

export const useFeature = (slug: string) =>
    useQuery({ queryKey: keys.feature(slug), queryFn: () => api.get<FeatureDetail>(`/features/${encodeURIComponent(slug)}`) });

export const useDoc = (slug: string, path: string | undefined) =>
    useQuery({
        queryKey: keys.doc(slug, path ?? ''),
        queryFn: () => api.get<DocContent>(`/features/${encodeURIComponent(slug)}/doc?path=${encodeURIComponent(path ?? '')}`),
        enabled: Boolean(path),
    });

export const useTicket = (key: string | undefined) =>
    useQuery({
        queryKey: keys.ticket(key ?? ''),
        queryFn: () => api.get<TicketDetail>(`/jira/issue/${encodeURIComponent(key ?? '')}`),
        enabled: Boolean(key),
    });

export const useSessions = () => useQuery({ queryKey: keys.sessions, queryFn: () => api.get<SessionSummary[]>('/sessions') });

export const useTranscript = (id: string) =>
    useQuery({ queryKey: keys.transcript(id), queryFn: () => api.get<TranscriptMessage[]>(`/sessions/${id}/transcript`) });

export const useArtifacts = () =>
    useQuery({ queryKey: keys.artifacts, queryFn: () => api.get<ArtifactWithFeatures[]>('/artifacts') });

/** `project`: the orchestrator of that project. Without it, the Général. */
const dispatcherPath = (project?: string) => (project ? `/dispatcher/${encodeURIComponent(project)}` : '/dispatcher');

export const useDispatcher = (project?: string) =>
    useQuery({ queryKey: keys.dispatcher(project), queryFn: () => api.get<DispatcherInfo>(dispatcherPath(project)) });

export const useConfig = () => useQuery({ queryKey: keys.config, queryFn: () => api.get<AppConfigDto>('/config') });

export const useHealth = () => useQuery({ queryKey: keys.health, queryFn: () => api.get<HealthDto>('/health') });

/** Does not change while the server runs. */
export const useHost = () => useQuery({ queryKey: keys.host, queryFn: () => api.get<HostDto>('/host'), staleTime: Infinity });

/** Plan usage: the server caches it 5 minutes, so polling at that pace costs one probe per 5 minutes. */
export const useUsage = () =>
    useQuery({
        queryKey: keys.usage,
        queryFn: () => api.get<UsageDto>('/usage'),
        refetchInterval: 5 * 60_000,
        staleTime: 4 * 60_000,
    });

// ─── Writes ─────────────────────────────────────────────────────────────

const useInvalidate = () => {
    const client = useQueryClient();
    return (...queryKeys: readonly (readonly string[])[]) =>
        Promise.all(queryKeys.map((queryKey) => client.invalidateQueries({ queryKey })));
};

export const useCreateFeature = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (input: FeatureInput) => api.post<Feature>('/features', input),
        onSuccess: () => invalidate(keys.features),
    });
};

export const useUpdateFeature = (slug: string) => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (patch: FeaturePatch) => api.patch<Feature>(`/features/${encodeURIComponent(slug)}`, patch),
        onSuccess: () => invalidate(keys.features, keys.feature(slug), keys.sessions, keys.artifacts),
    });
};

export const useDeleteFeature = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (slug: string) => api.delete<void>(`/features/${encodeURIComponent(slug)}`),
        onSuccess: () => invalidate(keys.features, keys.sessions, keys.artifacts),
    });
};

export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: () => api.get<ProjectDto[]>('/projects') });

export const useProjectSuggestions = (enabled = true) =>
    useQuery({ queryKey: keys.projectSuggestions, queryFn: () => api.get<string[]>('/projects/suggestions'), enabled });

export const useCreateProject = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (input: Project) => api.post<Project>('/projects', input),
        onSuccess: () => invalidate(keys.projects),
    });
};

export const useUpdateProject = (slug: string) => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (patch: ProjectPatch) => api.patch<Project>(`/projects/${encodeURIComponent(slug)}`, patch),
        onSuccess: () => invalidate(keys.projects),
    });
};

export const useDeleteProject = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (slug: string) => api.delete<void>(`/projects/${encodeURIComponent(slug)}`),
        onSuccess: () => invalidate(keys.projects),
    });
};

export const useLocalTickets = (slug: string, enabled = true) =>
    useQuery({
        queryKey: keys.localTickets(slug),
        queryFn: () => api.get<LocalTicket[]>(`/projects/${encodeURIComponent(slug)}/tickets`),
        enabled,
    });

export const useCreateLocalTicket = (slug: string) => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (input: LocalTicketInput) => api.post<{ key: string }>(`/projects/${encodeURIComponent(slug)}/tickets`, input),
        onSuccess: () => invalidate(keys.localTickets(slug)),
    });
};

export const useSetLocalTicketStatus = (slug: string) => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: ({ key, status }: { key: string; status: LocalTicketStatus }) =>
            api.patch<LocalTicket>(`/projects/${encodeURIComponent(slug)}/tickets/${encodeURIComponent(key)}`, { status }),
        onSuccess: () => invalidate(keys.localTickets(slug)),
    });
};

export const usePinSession = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: ({ slug, sessionId, pinned }: { slug: string; sessionId: string; pinned: boolean }) =>
            pinned
                ? api.put<Feature>(`/features/${encodeURIComponent(slug)}/sessions/${sessionId}`)
                : api.delete<Feature>(`/features/${encodeURIComponent(slug)}/sessions/${sessionId}`),
        onSuccess: (_feature, { slug }) => invalidate(keys.features, keys.feature(slug), keys.sessions),
    });
};

export const useLinkArtifact = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: ({ slug, url, title, linked }: { slug: string; url: string; title?: string; linked: boolean }) =>
            linked
                ? api.post<Feature>(`/features/${encodeURIComponent(slug)}/artifacts`, { url, ...(title && { title }) })
                : api.delete<Feature>(`/features/${encodeURIComponent(slug)}/artifacts`, { url }),
        onSuccess: (_feature, { slug }) => invalidate(keys.features, keys.feature(slug), keys.artifacts),
    });
};

export const useResumeWorker = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (input: ResumeWorkerInput) => api.post<WorkerInfo>('/workers/resume', input),
        onSuccess: () => invalidate(keys.workers),
    });
};

export const useStopWorker = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (workerId: string) => api.post<void>(`/workers/${encodeURIComponent(workerId)}/stop`),
        onSuccess: () => invalidate(keys.workers, keys.sessions),
    });
};

export const useDismissWorker = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (workerId: string) => api.delete<void>(`/workers/${encodeURIComponent(workerId)}`),
        onSuccess: () => invalidate(keys.workers),
    });
};

export const useResetDispatcher = (project?: string) => {
    const client = useQueryClient();
    return useMutation({
        mutationFn: () => api.post<DispatcherInfo>(`${dispatcherPath(project)}/reset`),
        onSuccess: (info) => client.setQueryData(keys.dispatcher(project), info),
    });
};

export const useSaveConfig = () => {
    const invalidate = useInvalidate();
    return useMutation({
        mutationFn: (config: AppConfigDto) => api.put<AppConfigDto>('/config', config),
        onSuccess: () => invalidate(keys.config, keys.health, keys.features),
    });
};

// ─── Worker quick view (Desk panel) ─────────────────────────────────────

/** Facts + cached brief. Never calls a model: cheap enough to refetch when the worker moves. */
export const useWorkerQuickView = (workerId: string) =>
    useQuery({
        queryKey: keys.quickView(workerId),
        queryFn: () => api.get<WorkerQuickView>(`/workers/${encodeURIComponent(workerId)}/brief`),
    });

/** Writes a brief when the worker did something new (or always with `force`). Calls a model: a few seconds. */
export const useWriteBrief = (workerId: string) => {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (force: boolean) =>
            api.post<WorkerQuickView>(`/workers/${encodeURIComponent(workerId)}/brief${force ? '?force=1' : ''}`),
        onSuccess: (view) => queryClient.setQueryData(keys.quickView(workerId), view),
    });
};

// ─── Ticket plan ────────────────────────────────────────────────────────

/** The orchestrator's ticket plan. Its tools change it, not the socket: polled, it is a small local file. */
export const usePlan = (project?: string) =>
    useQuery({
        queryKey: keys.plan(project),
        queryFn: () => api.get<PlanDto>(project ? `/plan?project=${encodeURIComponent(project)}` : '/plan'),
        refetchInterval: 5_000,
    });

// ─── My tickets ─────────────────────────────────────────────────────────

/** Open Jira tickets assigned to you. The server caches Jira 5 minutes; polling at that pace is enough. */
export const useMyTickets = (enabled = true) =>
    useQuery({
        queryKey: keys.myTickets,
        queryFn: () => api.get<MyTicketsDto>('/my-tickets'),
        enabled,
        staleTime: 4 * 60_000,
        refetchInterval: 5 * 60_000,
    });

// ─── My PRs ─────────────────────────────────────────────────────────────

/** Your open PRs, read by gh on the server (20-second cache). Every minute while a CI runs, every 3 minutes otherwise. */
export const useMyPrs = (enabled = true) =>
    useQuery({
        queryKey: keys.myPrs,
        queryFn: () => api.get<MyPrsDto>('/my-prs'),
        enabled,
        staleTime: 60_000,
        refetchInterval: (query) => (query.state.data?.prs.some((pr) => pr.ci === 'pending') ? 60_000 : 3 * 60_000),
    });

/** Asks GitHub again, past the server cache. */
export const useRefreshMyPrs = () => {
    const queryClient = useQueryClient();
    return async () => {
        queryClient.setQueryData(keys.myPrs, await api.get<MyPrsDto>('/my-prs?refresh=1'));
    };
};

/** GitHub queues the new attempt a moment after accepting the rerun: reload the list after that. */
const RERUN_SETTLE_MS = 3_000;

export const useRerunFailedChecks = () => {
    const refresh = useRefreshMyPrs();
    return useMutation({
        mutationFn: ({ repo, number }: Pick<MyPr, 'repo' | 'number'>) =>
            api.post<RerunFailedDto>('/my-prs/rerun-failed', { repo, number }),
        onSuccess: () => {
            setTimeout(() => void refresh().catch(() => undefined), RERUN_SETTLE_MS);
        },
    });
};

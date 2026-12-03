import { readdir } from 'node:fs/promises';
import path from 'node:path';

import type {
    ArtifactEntry,
    ArtifactWithFeatures,
    DocEntry,
    Feature,
    FeatureCandidate,
    FeatureDetail,
    FeatureSummary,
    FeatureTicket,
    MyTicket,
    MyTicketsDto,
    Progress,
    SessionSummary,
    TicketSummary,
} from '../shared/types.ts';
import { listArtifacts, normaliseArtifactUrl } from './artifacts.ts';
import type { AppConfig } from './config.ts';
import { findContextDoc, guessEpicKey, guessFeatureName, listDocs, readDoc } from './featureDocs.ts';
import type { JiraService } from './jira.ts';
import { contractHome, expandHome } from './paths.ts';
import { getFeature, listFeatures, matchFeature } from './registry.ts';
import { listAllSessions, type RawSession } from './sessions.ts';
import { TICKET_KEY } from './ticketKeys.ts';

export type FeatureServiceDeps = {
    getConfig: () => Promise<AppConfig>;
    /** Throws when Jira is not configured: callers turn that into `jiraError`. */
    getJira: () => Promise<JiraService>;
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const countProgress = (tickets: { statusGroup: TicketSummary['statusGroup'] }[]): Progress => {
    const progress: Progress = { todo: 0, doing: 0, done: 0, total: tickets.length };
    tickets.forEach((ticket) => {
        progress[ticket.statusGroup] += 1;
    });
    return progress;
};

/** Feature slugs per ticket key: epic, extra tickets, and the keys each feature owns (epic tree, local docs). */
export const buildTicketIndex = (features: Feature[], keysBySlug: Map<string, string[]>) => {
    const index = new Map<string, string[]>();
    const add = (key: string, slug: string) => index.set(key, [...new Set([...(index.get(key) ?? []), slug])]);
    features.forEach((feature) => {
        if (feature.epic) {
            add(feature.epic, feature.slug);
        }
        feature.extraTickets.forEach((key) => add(key, feature.slug));
        keysBySlug.get(feature.slug)?.forEach((key) => add(key, feature.slug));
    });
    return index;
};

export const linkSession = (session: RawSession, features: Feature[], ticketIndex: Map<string, string[]>): SessionSummary => {
    const pinned = features.filter((feature) => feature.sessions.includes(session.id)).map((feature) => feature.slug);
    const byTicket = session.ticketKeys.flatMap((key) => ticketIndex.get(key) ?? []).filter((slug) => !pinned.includes(slug));
    return {
        ...session,
        features: [
            ...pinned.map((slug) => ({ slug, reason: 'pinned' as const })),
            ...[...new Set(byTicket)].map((slug) => ({ slug, reason: 'ticket' as const })),
        ],
    };
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Words that identify a feature in free text such as an artifact title. */
const featureTerms = (feature: Feature) =>
    [feature.slug, feature.name, ...feature.aliases, ...(feature.epic ? [feature.epic] : []), ...feature.extraTickets]
        .map((term) => term.trim().toLowerCase())
        .filter((term) => term.length >= 3);

export const titleMatchesFeature = (title: string, feature: Feature) => {
    const haystack = title.toLowerCase();
    return featureTerms(feature).some((term) =>
        new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(term)}($|[^\\p{L}\\p{N}])`, 'u').test(haystack),
    );
};

const manualArtifact = (url: string): ArtifactEntry => ({
    url,
    title: url,
    owner: 'unknown',
    lastSeenAt: new Date(0).toISOString(),
    source: 'manual',
});

export const createFeatureService = ({ getConfig, getJira }: FeatureServiceDeps) => {
    const epicTicketsOf = async (feature: Feature, refresh = false): Promise<TicketSummary[]> => {
        if (!feature.epic) {
            return [];
        }
        const jira = await getJira();
        return jira.getEpicTickets(feature.epic, refresh);
    };

    const docTicketKeysOf = async (feature: Feature) =>
        feature.folder
            ? (await listDocs(feature.folder).catch(() => [])).flatMap((doc) => (doc.ticketKey ? [doc.ticketKey] : []))
            : [];

    /** Epic tickets of every feature. A Jira failure on one feature leaves its entry out. */
    const epicTicketsBySlug = async (features: Feature[]) => {
        const results = await Promise.allSettled(features.map((feature) => epicTicketsOf(feature)));
        const map = new Map<string, TicketSummary[]>();
        const errors = new Map<string, string>();
        results.forEach((result, index) => {
            const feature = features[index];
            if (!feature) {
                return;
            }
            if (result.status === 'fulfilled') {
                map.set(feature.slug, result.value);
            } else {
                errors.set(feature.slug, errorMessage(result.reason));
            }
        });
        return { map, errors };
    };

    /** Every ticket key a feature owns: its epic tree plus the keys named by its local docs. */
    const ownedKeysBySlug = async (features: Feature[], epicTickets: Map<string, TicketSummary[]>) => {
        const docKeys = await Promise.all(features.map(docTicketKeysOf));
        return new Map(
            features.map((feature, index) => [
                feature.slug,
                [...(epicTickets.get(feature.slug) ?? []).map((ticket) => ticket.key), ...(docKeys[index] ?? [])],
            ]),
        );
    };

    const linkedSessions = async (features: Feature[], keysBySlug: Map<string, string[]>) => {
        const index = buildTicketIndex(features, keysBySlug);
        return (await listAllSessions()).map((session) => linkSession(session, features, index));
    };

    const listSummaries = async (): Promise<FeatureSummary[]> => {
        const features = await listFeatures();
        const [{ map, errors }, jira] = await Promise.all([
            epicTicketsBySlug(features),
            getJira().catch(() => undefined),
        ]);
        const sessions = await linkedSessions(features, await ownedKeysBySlug(features, map));
        const epics = await Promise.all(
            features.map((feature) =>
                feature.epic && jira ? jira.getTicket(feature.epic).catch(() => undefined) : Promise.resolve(undefined),
            ),
        );
        return features.map((feature, index) => {
            const own = sessions.filter((session) => session.features.some((link) => link.slug === feature.slug));
            const tickets = map.get(feature.slug);
            const epic = epics[index];
            return {
                ...feature,
                epicSummary: epic?.summary,
                epicStatus: epic?.status,
                progress: tickets ? countProgress(tickets) : undefined,
                sessionCount: own.length,
                lastActivity: own[0]?.lastModified,
                jiraError: errors.get(feature.slug),
            };
        });
    };

    const getDetail = async (slug: string, refresh = false): Promise<FeatureDetail | undefined> => {
        const feature = await getFeature(slug);
        if (!feature) {
            return undefined;
        }
        const features = await listFeatures();
        let jiraError: string | undefined;
        const captureJira = <T>(fallback: T) => (error: unknown) => {
            jiraError ??= errorMessage(error);
            return fallback;
        };

        let folderError: string | undefined;
        const docs: DocEntry[] = feature.folder
            ? await listDocs(feature.folder).catch((error: unknown) => {
                  folderError = errorMessage(error);
                  return [];
              })
            : [];
        const contextEntry = findContextDoc(docs);
        const context =
            feature.folder && contextEntry ? await readDoc(feature.folder, contextEntry.path).catch(() => undefined) : undefined;

        const jira = await getJira().catch(captureJira(undefined));
        const [epic, epicTickets, extras] = await Promise.all([
            feature.epic && jira ? jira.getTicket(feature.epic, refresh).catch(captureJira(undefined)) : undefined,
            feature.epic && jira ? jira.getEpicTickets(feature.epic, refresh).catch(captureJira<TicketSummary[]>([])) : [],
            jira ? jira.getTickets(feature.extraTickets, refresh).catch(captureJira<TicketSummary[]>([])) : [],
        ]);
        // Tickets named by a local doc but outside the epic (e.g. PRD/ABC-126.md under another epic).
        const known = new Set([...epicTickets, ...extras].map((ticket) => ticket.key));
        const docOnlyKeys = [...new Set(docs.flatMap((doc) => (doc.ticketKey ? [doc.ticketKey] : [])))].filter(
            (key) => !known.has(key) && key !== feature.epic,
        );
        const docTickets =
            jira && docOnlyKeys.length > 0 ? await jira.getTickets(docOnlyKeys, refresh).catch(captureJira<TicketSummary[]>([])) : [];

        // Other features' tickets come from the cache only: no extra Jira calls for this page.
        const keysBySlug = new Map<string, string[]>([
            [feature.slug, [...epicTickets, ...extras, ...docTickets].map((ticket) => ticket.key).concat(docOnlyKeys)],
        ]);
        if (jira) {
            features
                .filter((other) => other.slug !== feature.slug && other.epic)
                .forEach((other) => {
                    const cached = jira.peekEpicTickets(other.epic ?? '');
                    if (cached) {
                        keysBySlug.set(other.slug, cached.map((ticket) => ticket.key));
                    }
                });
        }
        const sessions = (await linkedSessions(features, keysBySlug)).filter((session) =>
            session.features.some((link) => link.slug === feature.slug),
        );

        const epicKeys = new Set(epicTickets.map((ticket) => ticket.key));
        const extraKeys = new Set(extras.map((ticket) => ticket.key));
        const seen = new Set<string>();
        const tickets: FeatureTicket[] = [...epicTickets, ...extras, ...docTickets]
            .filter((ticket) => !seen.has(ticket.key) && seen.add(ticket.key))
            .map((ticket) => ({
                ...ticket,
                docs: docs.filter((doc) => doc.ticketKey === ticket.key).map((doc) => doc.path),
                sessionCount: sessions.filter((session) => session.ticketKeys.includes(ticket.key)).length,
                origin: epicKeys.has(ticket.key) ? 'epic' : extraKeys.has(ticket.key) ? 'extra' : 'doc',
            }));

        const store = await listArtifacts();
        const linked = new Set(feature.artifacts.map(normaliseArtifactUrl));
        const artifacts = [...linked].map((url) => store.find((artifact) => artifact.url === url) ?? manualArtifact(url));
        const artifactSuggestions = store.filter(
            (artifact) => !linked.has(artifact.url) && titleMatchesFeature(artifact.title, feature),
        );

        return {
            feature,
            epic,
            tickets,
            progress: countProgress(tickets),
            docs,
            context,
            sessions,
            artifacts,
            artifactSuggestions,
            jiraError,
            folderError,
        };
    };

    /** Feature by slug, name, alias, epic key, or any ticket key it owns (epic tree, extra, local doc). */
    const resolve = async (reference: string): Promise<Feature | undefined> => {
        const features = await listFeatures();
        const direct = matchFeature(features, reference);
        if (direct) {
            return direct;
        }
        const key = reference.trim().toUpperCase();
        if (!TICKET_KEY.test(key)) {
            return undefined;
        }
        const { map } = await epicTicketsBySlug(features);
        const owned = await ownedKeysBySlug(features, map);
        return features.find((feature) => owned.get(feature.slug)?.includes(key));
    };

    const listCandidates = async (): Promise<FeatureCandidate[]> => {
        const config = await getConfig();
        const root = expandHome(config.featuresRoot);
        const known = new Set((await listFeatures()).map((feature) => feature.folder && expandHome(feature.folder)));
        const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
        const candidates = await Promise.all(
            entries
                .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
                .map((entry) => path.join(root, entry.name))
                .filter((folder) => !known.has(folder))
                .map(async (folder): Promise<FeatureCandidate> => {
                    const docs = await listDocs(folder).catch(() => []);
                    const contextEntry = findContextDoc(docs);
                    const context = contextEntry ? (await readDoc(folder, contextEntry.path).catch(() => undefined))?.content : undefined;
                    return {
                        slug: path.basename(folder).toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
                        folder: contractHome(folder),
                        guessedEpic: context ? guessEpicKey(context) : undefined,
                        guessedName: context ? guessFeatureName(context) : undefined,
                    };
                }),
        );
        return candidates;
    };

    const listArtifactsWithFeatures = async (): Promise<ArtifactWithFeatures[]> => {
        const [store, features] = await Promise.all([listArtifacts(), listFeatures()]);
        const storeUrls = new Set(store.map((artifact) => artifact.url));
        const manual = [...new Set(features.flatMap((feature) => feature.artifacts.map(normaliseArtifactUrl)))]
            .filter((url) => !storeUrls.has(url))
            .map(manualArtifact);
        return [...store, ...manual].map((artifact) => {
            const linkedTo = features.filter((feature) => feature.artifacts.map(normaliseArtifactUrl).includes(artifact.url));
            return {
                ...artifact,
                features: linkedTo.map((feature) => feature.slug),
                suggestedFeatures: features
                    .filter((feature) => !linkedTo.includes(feature) && !feature.archived && titleMatchesFeature(artifact.title, feature))
                    .map((feature) => feature.slug),
            };
        });
    };

    const listSessionsLinked = async () => {
        const features = await listFeatures();
        const { map } = await epicTicketsBySlug(features);
        return linkedSessions(features, await ownedKeysBySlug(features, map));
    };

    /** Feature slugs per ticket key, with the same ownership rules as sessions (epic tree, extras, local docs). */
    const ticketOwners = async () => {
        const features = await listFeatures();
        const { map } = await epicTicketsBySlug(features);
        return buildTicketIndex(features, await ownedKeysBySlug(features, map));
    };

    /** Your open tickets, in progress first, each with the features that own it (or own its parent). */
    const myTickets = async (refresh = false): Promise<MyTicketsDto> => {
        const fetchedAt = new Date().toISOString();
        try {
            const jira = await getJira();
            const [tickets, owners] = await Promise.all([jira.getMyOpenTickets(refresh), ticketOwners()]);
            const withFeatures: MyTicket[] = tickets.map((ticket) => ({
                ...ticket,
                features: owners.get(ticket.key) ?? (ticket.parentKey ? owners.get(ticket.parentKey) : undefined) ?? [],
            }));
            const rank = (ticket: MyTicket) => (ticket.statusGroup === 'doing' ? 0 : 1);
            // Stable sort: Jira's "most recently updated first" order is kept inside each group.
            return { tickets: withFeatures.sort((a, b) => rank(a) - rank(b)), fetchedAt };
        } catch (error) {
            return { tickets: [], fetchedAt, jiraError: errorMessage(error) };
        }
    };

    return { listSummaries, getDetail, resolve, listCandidates, listArtifactsWithFeatures, listSessionsLinked, myTickets };
};

export type FeatureService = ReturnType<typeof createFeatureService>;

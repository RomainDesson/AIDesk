import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, FileText, FolderOpen, Layers, RefreshCw, SquareTerminal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import type { WorkerFacts, WorkerInfo, WorkerQuickView } from '../../shared/types.ts';
import { keys, useConfig, useWorkerQuickView, useWriteBrief } from '../api.ts';
import { STATE_LABELS } from '../agent/agentState.ts';
import { Composer, formatCost } from '../agent/Conversation.tsx';
import { liveSocket } from '../agent/liveSocket.ts';
import { useWorker } from '../agent/useWorkersBoard.ts';
import { LinkTargetsProvider, Markdown } from '../components/Markdown.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { shortPath, timeAgo } from '../format.ts';
import { RULE_WIDTH, stateGlyph, titledRule } from '../terminal.ts';
import { PromptLine } from './WorkersBoard.tsx';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** `/home/me/repo/src/a.ts` shown as `src/a.ts` when it lives in the worker's folder. */
const relativeTo = (cwd: string, file: string) => {
    const base = cwd.replace(/^~/, '').replace(/\/+$/, '');
    const index = base ? file.indexOf(`${base}/`) : -1;
    return index >= 0 ? file.slice(index + base.length + 1) : file;
};

/** Writes the brief once per opening, and only if the worker did something since the last one. */
const useBriefOnOpen = (workerId: string, view: WorkerQuickView | undefined) => {
    const write = useWriteBrief(workerId);
    const askedFor = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (view && view.stale && !view.writing && askedFor.current !== workerId) {
            askedFor.current = workerId;
            write.mutate(false);
        }
    }, [view, workerId, write]);
    return write;
};

/** Facts move with the worker: refetch them (no model call) whenever the board says it did something. */
const useFollowWorker = (worker: WorkerInfo | undefined) => {
    const queryClient = useQueryClient();
    const workerId = worker?.id;
    const lastActivity = worker?.lastActivity;
    const seen = useRef<string | undefined>(undefined);
    useEffect(() => {
        const marker = `${workerId}:${lastActivity}`;
        // The first value is the one the initial fetch already reflects.
        if (workerId && seen.current !== undefined && seen.current !== marker) {
            void queryClient.invalidateQueries({ queryKey: keys.quickView(workerId) });
        }
        seen.current = marker;
    }, [queryClient, workerId, lastActivity]);
};

const BriefSection = ({ view, writing, error, onRewrite }: { view: WorkerQuickView; writing: boolean; error?: string | undefined; onRewrite: () => void }) => {
    const { brief, stale } = view;
    return (
        <section className="worker-panel__section" aria-label="Brief">
            <div className="worker-panel__section-title">
                <span className="rule" aria-hidden="true">
                    {titledRule('Brief', RULE_WIDTH)}
                </span>
                {brief && !writing && (
                    <button type="button" className="btn btn--small btn--ghost" onClick={onRewrite} title="Write a new brief">
                        <RefreshCw size={12} /> Rewrite
                    </button>
                )}
            </div>
            {writing && (
                <div className="row small muted">
                    <Spinner /> Writing the brief…
                </div>
            )}
            {error && !writing && <div className="callout callout--error small">{error}</div>}
            {brief ? (
                <div className={writing ? 'worker-panel__brief worker-panel__brief--old' : 'worker-panel__brief'}>
                    <Markdown>{brief.markdown}</Markdown>
                </div>
            ) : (
                !writing && <span className="small faint">Nothing to summarise yet: the worker has not started.</span>
            )}
            {brief && (
                <div className="worker-panel__meta">
                    {timeAgo(brief.generatedAt)} · {brief.model.replace(/^claude-/, '')}
                    {brief.costUsd !== undefined && ` · ${formatCost(brief.costUsd)}`}
                    {stale && !writing && (
                        <>
                            {' · '}
                            <button type="button" className="link-btn" onClick={onRewrite}>
                                the worker did more since: update
                            </button>
                        </>
                    )}
                </div>
            )}
        </section>
    );
};

const FactsSection = ({ facts, cwd }: { facts: WorkerFacts; cwd: string }) => (
    <section className="worker-panel__section" aria-label="Facts">
        <div className="worker-panel__section-title">
            <span className="rule" aria-hidden="true">
                {titledRule('Facts', RULE_WIDTH)}
            </span>
        </div>
        <div className="worker-panel__meta">
            {plural(facts.toolCallCount, 'tool call')} · {plural(facts.commandCount, 'command')} ·{' '}
            {plural(facts.filesChanged.length, 'file')} changed
            {facts.errorCount > 0 && <span style={{ color: 'var(--danger)' }}> · {plural(facts.errorCount, 'error')}</span>}
        </div>

        {facts.lastAnswer && (
            <details className="worker-panel__details" open>
                <summary>Last answer</summary>
                <div className="worker-panel__answer">
                    <Markdown>{facts.lastAnswer}</Markdown>
                </div>
            </details>
        )}

        {facts.filesChanged.length > 0 && (
            <details className="worker-panel__details">
                <summary>Files changed ({facts.filesChanged.length})</summary>
                <ul className="worker-panel__list">
                    {facts.filesChanged.map((file) => (
                        <li key={file} className="mono" title={file}>
                            <FileText size={11} /> {relativeTo(cwd, file)}
                        </li>
                    ))}
                </ul>
            </details>
        )}

        {facts.recentCommands.length > 0 && (
            <details className="worker-panel__details">
                <summary>
                    Recent commands ({facts.recentCommands.length}
                    {facts.commandCount > facts.recentCommands.length ? ` of ${facts.commandCount}` : ''})
                </summary>
                <ul className="worker-panel__list">
                    {facts.recentCommands.map((command, index) => (
                        <li key={`${index}-${command}`} className="mono" title={command}>
                            <SquareTerminal size={11} /> {command}
                        </li>
                    ))}
                </ul>
            </details>
        )}
    </section>
);

type WorkerPanelProps = { workerId: string; onBack: () => void };

/** A worker seen from the Desk: brief, facts, prompts, and a box to write to it, without leaving the dispatcher. */
export const WorkerPanel = ({ workerId, onBack }: WorkerPanelProps) => {
    const live = useWorker(workerId);
    const quickView = useWorkerQuickView(workerId);
    const write = useBriefOnOpen(workerId, quickView.data);
    const [sentNote, setSentNote] = useState(false);
    // The feature page is gone while features is off: the badge stays, as plain text.
    const modules = useConfig().data?.modules;
    useFollowWorker(live);

    const worker = live ?? quickView.data?.worker;
    const running = worker?.state === 'running' || worker?.state === 'starting';
    const writing = write.isPending || Boolean(quickView.data?.writing);

    const send = (text: string) => {
        const sent = liveSocket.send({ type: 'send', agentId: workerId, text });
        if (sent) {
            setSentNote(true);
            setTimeout(() => setSentNote(false), 2_500);
        }
        return sent;
    };

    return (
        <LinkTargetsProvider cwd={worker?.cwd} repo={worker?.repo}>
            <aside className="board worker-panel" aria-label={worker ? `Worker ${worker.title}` : 'Worker'}>
                <header className="board__header worker-panel__header">
                    <div className="row">
                        <button type="button" className="btn btn--small btn--ghost" onClick={onBack}>
                            <ArrowLeft size={13} /> Board
                        </button>
                        <span className="spacer" />
                        <Link to={`/workers/${workerId}`} className="btn btn--small btn--ghost">
                            Full chat <ExternalLink size={12} />
                        </Link>
                    </div>
                </header>
                {worker && (
                    <div className="worker-panel__subbar">
                        <>
                            <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                                <span className={`dot dot--${worker.state}`} title={STATE_LABELS[worker.state]} aria-hidden="true">
                                    {stateGlyph(worker.state)}
                                </span>
                                <h2 className="ellipsis" title={worker.title}>
                                    {worker.title}
                                </h2>
                            </div>
                            <div className="worker-card__meta">
                                <span className="small muted">{STATE_LABELS[worker.state]}</span>
                                {worker.featureSlug &&
                                    (modules?.features ? (
                                        <Link to={`/features/${worker.featureSlug}`} className="badge badge--accent" style={{ textDecoration: 'none' }}>
                                            <Layers size={11} /> {worker.featureSlug}
                                        </Link>
                                    ) : (
                                        <span className="badge badge--accent">
                                            <Layers size={11} /> {worker.featureSlug}
                                        </span>
                                    ))}
                                {worker.ticketKeys.map((key) => (
                                    <span key={key} className="key">
                                        {key}
                                    </span>
                                ))}
                                <span className="worker-card__cwd" title={worker.cwd}>
                                    <FolderOpen size={11} /> {shortPath(worker.cwd)}
                                </span>
                                {worker.costUsd > 0 && <span className="small faint">{formatCost(worker.costUsd)}</span>}
                            </div>
                        </>
                    </div>
                )}

                <div className="board__scroll">
                    {quickView.isError && <div className="callout callout--error small">{quickView.error.message}</div>}
                    {worker?.pendingPrompts.map((prompt) => <PromptLine key={prompt.requestId} worker={worker} prompt={prompt} />)}
                    {quickView.data && (
                        <>
                            <BriefSection
                                view={quickView.data}
                                writing={writing}
                                error={write.isError ? write.error.message : undefined}
                                onRewrite={() => write.mutate(true)}
                            />
                            <FactsSection facts={quickView.data.facts} cwd={worker?.cwd ?? ''} />
                        </>
                    )}
                    {quickView.isPending && (
                        <div className="row small muted">
                            <Spinner /> Reading the worker…
                        </div>
                    )}
                </div>

                <footer className="worker-panel__footer">
                    {sentNote && <div className="small" style={{ color: 'var(--done)' }}>Sent to the worker.</div>}
                    <Composer
                        key={workerId}
                        placeholder={worker?.state === 'stopped' ? 'Message this worker: it resumes…' : 'Message this worker…'}
                        onSend={send}
                        running={running}
                        onInterrupt={() => liveSocket.send({ type: 'interrupt', agentId: workerId })}
                    />
                </footer>
            </aside>
        </LinkTargetsProvider>
    );
};

import { Bot, Copy, FolderOpen, Layers, Square, User } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import type { WorkerInfo } from '../../shared/types.ts';
import { useConfig, useStopWorker } from '../api.ts';
import { isLive, STATE_LABELS } from '../agent/agentState.ts';
import { Composer, ConversationThread, formatCost, useStickyScroll } from '../agent/Conversation.tsx';
import { PermissionPrompt } from '../agent/PermissionPrompt.tsx';
import { useAgentStream } from '../agent/useAgentStream.ts';
import { useWorker } from '../agent/useWorkersBoard.ts';
import { LinkTargetsProvider, Markdown } from '../components/Markdown.tsx';
import { Spinner } from '../components/Spinner.tsx';
import { shortPath, timeAgo } from '../format.ts';
import { stateGlyph } from '../terminal.ts';

const WorkerHeader = ({ worker, workerId }: { worker: WorkerInfo | undefined; workerId: string }) => {
    const stop = useStopWorker();
    // The feature page is gone while features is off: the badge stays, as plain text.
    const modules = useConfig().data?.modules;
    const [copied, setCopied] = useState(false);
    const state = worker?.state ?? 'starting';

    const copySessionId = async () => {
        if (!worker?.sessionId) {
            return;
        }
        await navigator.clipboard.writeText(worker.sessionId);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <header className="chat__header">
            <div className="chat__title">
                <span className={`dot dot--${state}`} title={STATE_LABELS[state]} aria-hidden="true">
                    {stateGlyph(state)}
                </span>
                <h2 className="ellipsis">{worker?.title ?? workerId}</h2>
            </div>
            <div className="chat__meta">
                {worker?.featureSlug &&
                    (modules?.features ? (
                        <Link to={`/features/${worker.featureSlug}`} className="badge badge--accent chat__chip">
                            <Layers size={12} /> {worker.featureSlug}
                        </Link>
                    ) : (
                        <span className="badge badge--accent chat__chip">
                            <Layers size={12} /> {worker.featureSlug}
                        </span>
                    ))}
                {worker?.ticketKeys.map((key) => (
                    <span key={key} className="key">
                        {key}
                    </span>
                ))}
                {worker?.cwd && (
                    <span className="badge" title={worker.cwd}>
                        <FolderOpen size={12} /> {shortPath(worker.cwd)}
                    </span>
                )}
                {worker && (
                    <span className="badge" title={`Started ${timeAgo(worker.createdAt)}`}>
                        {worker.createdBy === 'dispatcher' ? <Bot size={12} /> : <User size={12} />}
                        by {worker.createdBy === 'dispatcher' ? 'orchestrator' : 'you'}
                    </span>
                )}
                {worker?.model && worker.model !== 'default' && <span className="badge">{worker.model}</span>}
                {worker && worker.costUsd > 0 && <span className="small faint">{formatCost(worker.costUsd)}</span>}
                <span className="small muted">{STATE_LABELS[state]}</span>
                {worker?.sessionId && (
                    <button type="button" className="btn btn--ghost btn--small mono" onClick={() => void copySessionId()} title="Copy session id">
                        <Copy size={12} /> {copied ? 'Copied' : worker.sessionId.slice(0, 8)}
                    </button>
                )}
                {isLive(worker?.state) && (
                    <button type="button" className="btn btn--small" onClick={() => stop.mutate(workerId)} disabled={stop.isPending}>
                        <Square size={12} /> Stop
                    </button>
                )}
            </div>
        </header>
    );
};

export const WorkerPage = () => {
    const { id = '' } = useParams();
    const { state, connection, sendText, decide, interrupt } = useAgentStream(id);
    const boardEntry = useWorker(id);
    const streamInfo = state.info?.kind === 'worker' ? state.info : undefined;
    // The board is pushed on every change; the stream's info covers the first paint.
    const worker = boardEntry ?? streamInfo;
    const running = worker?.state === 'running' || worker?.state === 'starting';
    const scroll = useStickyScroll([state.items, state.deltas, state.results, state.permissions, running]);

    const send = (text: string) => {
        scroll.pin();
        return sendText(text);
    };

    if (state.gone && !worker) {
        return (
            <div className="page">
                <div className="callout">
                    This worker no longer exists. Its session is still in <Link to="/sessions">Sessions</Link>.
                </div>
            </div>
        );
    }

    return (
        <LinkTargetsProvider cwd={worker?.cwd} repo={worker?.repo}>
            <div className="chat">
                <WorkerHeader worker={worker} workerId={id} />

                <div className="chat__scroll" ref={scroll.ref} onScroll={scroll.onScroll}>
                    <div className="chat__column">
                        {worker?.task && (
                            <details className="worker-task">
                                <summary>Task</summary>
                                <Markdown>{worker.task}</Markdown>
                            </details>
                        )}
                        {connection === 'connecting' && state.items.length === 0 && (
                            <div className="row muted">
                                <Spinner /> Connecting…
                            </div>
                        )}
                        <ConversationThread
                            state={state}
                            running={running}
                            busyLabel="Working…"
                            startHint="Envoie un message à ce worker."
                            empty={
                                connection === 'open' && (
                                    <div className="chat__empty">
                                        <h2>{worker?.state === 'stopped' ? 'This worker is stopped.' : 'Nothing yet.'}</h2>
                                        <p className="muted">A message resumes it.</p>
                                    </div>
                                )
                            }
                        />
                        {worker?.state === 'stopped' && state.items.length > 0 && (
                            <div className="callout small">Stopped. Send a message to resume this worker.</div>
                        )}
                    </div>
                </div>

                <footer className="chat__footer">
                    <div className="chat__column chat__column--footer">
                        {connection === 'reconnecting' && <div className="callout callout--warning small">Connection lost, reconnecting…</div>}
                        {state.permissions.map((request) => (
                            <PermissionPrompt
                                key={request.requestId}
                                request={request}
                                onDecide={(decision, answers) => decide(request.requestId, decision, answers)}
                            />
                        ))}
                        <Composer
                            placeholder={
                                worker?.state === 'stopped'
                                    ? 'Message this worker to resume it…'
                                    : 'Message this worker directly…  (Enter to send, Shift+Enter for a new line)'
                            }
                            onSend={send}
                            running={running}
                            onInterrupt={interrupt}
                        />
                    </div>
                </footer>
            </div>
        </LinkTargetsProvider>
    );
};

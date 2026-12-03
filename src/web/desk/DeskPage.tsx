import { RotateCcw } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { dispatcherId, type Project } from '../../shared/types.ts';
import { useDispatcher, useLocalTickets, useProjects, useResetDispatcher } from '../api.ts';
import { STATE_LABELS } from '../agent/agentState.ts';
import { Composer, ConversationThread, useStickyScroll } from '../agent/Conversation.tsx';
import { liveSocket } from '../agent/liveSocket.ts';
import { PermissionPrompt } from '../agent/PermissionPrompt.tsx';
import { useAgentStream } from '../agent/useAgentStream.ts';
import { useWorkersBoard } from '../agent/useWorkersBoard.ts';
import { Spinner } from '../components/Spinner.tsx';
import { stateGlyph } from '../terminal.ts';
import { renderDispatchTool } from './DispatchTool.tsx';
import { WorkerPanel } from './WorkerPanel.tsx';
import { WorkersBoard } from './WorkersBoard.tsx';
import './desk.css';

/** Suggestions follow the orchestrator. A click only fills the composer; `slot` is where the caret lands (where you type the ticket key). */
const buildSuggestions = (project: Project | undefined, firstTodoKey: string | undefined) => {
    if (project?.tickets === 'local') {
        return {
            examples: ['Split a task into tickets', ...(firstTodoKey ? [`Start ${firstTodoKey}`] : []), 'Who is waiting for me?'],
            slot: undefined,
        };
    }
    const prefix = project?.jiraKeys?.[0];
    if (!prefix) {
        return { examples: ['Split a ticket into tickets', 'Start a ticket', 'Who is waiting for me?'], slot: undefined };
    }
    const slot = `${prefix}-`;
    return { examples: [`Split ${slot} into tickets`, `Start ${slot} on develop`, 'Who is waiting for me?'], slot };
};

const EmptyConsole = ({ examples, onPick }: { examples: string[]; onPick: (text: string) => void }) => (
    <div className="chat__empty">
        <h2>What should get done?</h2>
        <p className="muted">I hand each request to a worker and I'm free again right away. Ask several things in a row.</p>
        <div className="row" style={{ justifyContent: 'center' }}>
            {examples.map((example) => (
                <button key={example} type="button" className="btn btn--small" onClick={() => onPick(example)}>
                    {example}
                </button>
            ))}
        </div>
    </div>
);

/** `project`: the orchestrator of that project. Without it, the Général. */
const DispatcherConsole = ({ project }: { project: string | undefined }) => {
    const agentId = dispatcherId(project);
    const { state, connection, sendText, decide, interrupt } = useAgentStream(agentId);
    const dispatcher = useDispatcher(project);
    const reset = useResetDispatcher(project);
    const board = useWorkersBoard();
    const [params, setParams] = useSearchParams();
    const prefill = params.get('prefill') ?? '';
    const projects = useProjects();
    const current = project ? projects.data?.find((item) => item.slug === project) : undefined;
    const localTickets = useLocalTickets(project ?? '', current?.tickets === 'local');
    const firstTodoKey = localTickets.data?.find((ticket) => ticket.status === 'todo')?.key;
    const { examples, slot } = buildSuggestions(current, firstTodoKey);
    const caret = slot && examples.includes(prefill) && prefill.includes(slot) ? prefill.indexOf(slot) + slot.length : undefined;

    const info = state.info?.kind === 'dispatcher' ? state.info : dispatcher.data;
    const running = info?.state === 'running' || info?.state === 'starting';
    const renderTool = useMemo(() => renderDispatchTool(board.data), [board.data]);
    const scroll = useStickyScroll([state.items, state.deltas, state.results, running]);

    const send = (text: string) => {
        scroll.pin();
        const sent = sendText(text);
        if (sent && prefill) {
            const next = new URLSearchParams(params);
            next.delete('prefill');
            setParams(next, { replace: true });
        }
        return sent;
    };

    const startOver = () => {
        if (window.confirm('Start a new conversation with the orchestrator? Workers keep running.')) {
            reset.mutate(undefined, { onSuccess: () => liveSocket.resubscribe(agentId) });
        }
    };

    return (
        <section className="chat desk__console" aria-label="Orchestrator">
            <header className="chat__header">
                <div className="chat__title">
                    <span className={`dot dot--${info?.state ?? 'starting'}`} title={STATE_LABELS[info?.state ?? 'starting']} aria-hidden="true">
                        {stateGlyph(info?.state ?? 'starting')}
                    </span>
                    <h2>{current ? `Orchestrator · ${current.name}` : 'Orchestrator'}</h2>
                    {info?.model && info.model !== 'default' && <span className="badge">{info.model}</span>}
                </div>
                <div className="chat__meta">
                    <button type="button" className="btn btn--small btn--ghost" onClick={startOver} disabled={reset.isPending}>
                        <RotateCcw size={13} /> New conversation
                    </button>
                </div>
            </header>

            <div className="chat__scroll" ref={scroll.ref} onScroll={scroll.onScroll}>
                <div className="chat__column">
                    {connection === 'connecting' && state.items.length === 0 && (
                        <div className="row muted">
                            <Spinner /> Connecting…
                        </div>
                    )}
                    <ConversationThread
                        state={state}
                        running={running}
                        busyLabel="Dispatching…"
                        startHint="Demande ce que tu veux : l'orchestrateur l'envoie au bon worker."
                        showResultMeta={false}
                        renderTool={renderTool}
                        empty={
                            connection === 'open' && (
                                <EmptyConsole
                                    examples={examples}
                                    onPick={(text) => {
                                        const next = new URLSearchParams(params);
                                        next.set('prefill', text);
                                        setParams(next, { replace: true });
                                    }}
                                />
                            )
                        }
                    />
                </div>
            </div>

            <footer className="chat__footer">
                <div className="chat__column chat__column--footer">
                    {connection === 'reconnecting' && <div className="callout callout--warning small">Connection lost, reconnecting…</div>}
                    {state.gone && (
                        <div className="callout callout--warning small">
                            This project no longer exists. <Link to="/">Back to General</Link>
                        </div>
                    )}
                    {state.permissions.map((request) => (
                        <PermissionPrompt
                            key={request.requestId}
                            request={request}
                            onDecide={(decision, answers) => decide(request.requestId, decision, answers)}
                        />
                    ))}
                    <Composer
                        key={prefill}
                        initialText={prefill}
                        initialCaret={caret}
                        placeholder="Ask for anything: it goes to the right worker.  (Enter to send)"
                        onSend={send}
                        running={running}
                        onInterrupt={interrupt}
                    />
                </div>
            </footer>
        </section>
    );
};

/** Left: the orchestrator selected by `?project=<slug>` (the Général without it). Right: the workers board, or one worker's quick view (`?worker=w…`). */
export const DeskPage = () => {
    const [params, setParams] = useSearchParams();
    const workerId = params.get('worker');
    const project = params.get('project') ?? undefined;
    const back = () => {
        const next = new URLSearchParams(params);
        next.delete('worker');
        setParams(next);
    };
    return (
        <div className="desk">
            {/* A new orchestrator is a new conversation: nothing of the previous one carries over. */}
            <DispatcherConsole key={project ?? ''} project={project} />
            {workerId ? <WorkerPanel key={workerId} workerId={workerId} onBack={back} /> : <WorkersBoard project={project} />}
        </div>
    );
};

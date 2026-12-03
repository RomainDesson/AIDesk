import { Link } from 'react-router-dom';

import type { PlannedTicket, WorkerInfo } from '../../shared/types.ts';
import { usePlan } from '../api.ts';
import { planGlyph, RULE_WIDTH, titledRule } from '../terminal.ts';

type PlanRowProps = { entry: PlannedTicket; canStart: boolean; worker: WorkerInfo | undefined };

const PlanRow = ({ entry, canStart, worker }: PlanRowProps) => (
    <li className="plan-row">
        <span
            className={`dot dot--${entry.status}`}
            role="img"
            aria-label={entry.status}
            title={entry.note ? `${entry.status} · ${entry.note}` : entry.status}
        >
            {planGlyph(entry.status)}
        </span>
        <span className="key" title={entry.title}>
            {entry.ticket}
        </span>
        {entry.base && <span className="badge">{entry.base}</span>}
        {entry.after.length > 0 && <span className="plan-row__after ellipsis">after {entry.after.join(', ')}</span>}
        {canStart && <span className="plan-row__ready">can start</span>}
        <span className="spacer" />
        {/* finish_ticket removes the worker from the board: a done ticket keeps its id, without a link. */}
        {worker ? (
            <Link to={{ search: `?worker=${worker.id}` }} className="plan-row__worker ellipsis" title={`Quick view of ${worker.title}`}>
                {worker.id}
            </Link>
        ) : (
            entry.workerId && <span className="plan-row__worker faint">{entry.workerId}</span>
        )}
    </li>
);

/** The ticket plan of the orchestrator selected on the Desk, above the workers. Hidden while the plan is empty. */
export const PlanSection = ({ workers, project }: { workers: WorkerInfo[] | undefined; project: string | undefined }) => {
    const plan = usePlan(project);

    if (plan.isError) {
        return <div className="callout callout--error small">Plan: {plan.error.message}</div>;
    }
    if (!plan.data || plan.data.entries.length === 0) {
        return null;
    }
    const { entries, canStart } = plan.data;
    const label = `Plan (${entries.length})`;
    return (
        <section className="board-section" aria-label="Plan">
            <h3 className="board-section__title rule" aria-label={label}>
                {titledRule(label, RULE_WIDTH)}
            </h3>
            <ul className="plan">
                {entries.map((entry) => (
                    <PlanRow
                        key={entry.ticket}
                        entry={entry}
                        canStart={canStart.includes(entry.ticket)}
                        worker={workers?.find((worker) => worker.id === entry.workerId)}
                    />
                ))}
            </ul>
        </section>
    );
};

import type { Progress, StatusGroup } from '../../shared/types.ts';

export const StatusBadge = ({ status, group }: { status: string; group: StatusGroup }) => (
    <span className={`badge badge--${group}`}>{status}</span>
);

export const ProgressBar = ({ progress }: { progress: Progress }) => {
    const total = Math.max(progress.total, 1);
    return (
        <div
            className="progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
            aria-label={`${progress.done} of ${progress.total} done`}
        >
            <div className="progress__done" style={{ width: `${(progress.done / total) * 100}%` }} />
            <div className="progress__doing" style={{ width: `${(progress.doing / total) * 100}%` }} />
        </div>
    );
};

export const ProgressLegend = ({ progress }: { progress: Progress }) => (
    <div className="row small muted">
        <span>
            <strong style={{ color: 'var(--done)' }}>{progress.done}</strong> done
        </span>
        <span>·</span>
        <span>
            <strong style={{ color: 'var(--doing)' }}>{progress.doing}</strong> in progress
        </span>
        <span>·</span>
        <span>
            <strong>{progress.todo}</strong> to do
        </span>
    </div>
);

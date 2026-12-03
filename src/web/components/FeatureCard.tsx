import { History } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { FeatureSummary } from '../../shared/types.ts';
import { timeAgo } from '../format.ts';
import { ProgressBar, ProgressLegend } from './Status.tsx';

export const FeatureCard = ({ feature }: { feature: FeatureSummary }) => (
    <Link to={`/features/${feature.slug}`} className="card card--link">
        <div className="row">
            <h2 className="ellipsis" style={{ flex: 1 }}>
                {feature.name}
            </h2>
            {feature.archived && <span className="badge">archived</span>}
        </div>
        {feature.epic ? (
            <div className="row small">
                <span className="key">{feature.epic}</span>
                <span className="muted ellipsis" style={{ flex: 1 }}>
                    {feature.epicSummary ?? ''}
                </span>
                {feature.epicStatus && <span className="badge">{feature.epicStatus}</span>}
            </div>
        ) : (
            <span className="small faint">No epic</span>
        )}
        {feature.progress && feature.progress.total > 0 && (
            <>
                <ProgressBar progress={feature.progress} />
                <ProgressLegend progress={feature.progress} />
            </>
        )}
        {feature.jiraError && <span className="small" style={{ color: 'var(--danger)' }}>Jira: {feature.jiraError}</span>}
        <div className="row small muted">
            <History size={14} /> {feature.sessionCount} session{feature.sessionCount === 1 ? '' : 's'}
            {feature.lastActivity && <span className="faint">· last {timeAgo(feature.lastActivity)}</span>}
        </div>
    </Link>
);

import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useFeatures } from '../api.ts';
import { FeatureCard } from '../components/FeatureCard.tsx';
import { FeatureForm } from '../components/FeatureForm.tsx';
import { QueryState } from '../components/QueryState.tsx';

export const FeaturesPage = () => {
    const features = useFeatures();
    const navigate = useNavigate();
    const [creating, setCreating] = useState(false);
    const [showArchived, setShowArchived] = useState(false);

    return (
        <div className="page">
            <div className="page-header">
                <div className="page-header__title">
                    <h1>Features</h1>
                    <span className="muted">A feature = a Jira epic, its tickets, a local docs folder, artifacts and sessions.</span>
                </div>
                <div className="row">
                    <label className="row small muted">
                        <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />
                        Show archived
                    </label>
                    <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
                        <Plus size={16} /> New feature
                    </button>
                </div>
            </div>

            <QueryState query={features} label="Loading features and Jira">
                {(data) => {
                    const shown = data.filter((feature) => showArchived || !feature.archived);
                    return shown.length === 0 ? (
                        <div className="empty">
                            No feature yet.{' '}
                            <button type="button" className="btn btn--small" onClick={() => setCreating(true)}>
                                Add one
                            </button>
                        </div>
                    ) : (
                        <div className="grid">
                            {shown.map((feature) => (
                                <FeatureCard key={feature.slug} feature={feature} />
                            ))}
                        </div>
                    );
                }}
            </QueryState>

            {creating && <FeatureForm onClose={() => setCreating(false)} onSaved={(slug) => navigate(`/features/${slug}`)} />}
        </div>
    );
};

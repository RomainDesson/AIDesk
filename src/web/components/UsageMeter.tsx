import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';

import type { UsageDto, UsageWindow } from '../../shared/types.ts';
import { api, keys, useUsage } from '../api.ts';
import { RULE_WIDTH, titledRule } from '../terminal.ts';

const WARNING_AT = 50;
const DANGER_AT = 80;

/** "in 3h 52m" for the 5-hour window. */
const resetsIn = (iso: string | undefined) => {
    const time = iso ? Date.parse(iso) : Number.NaN;
    if (Number.isNaN(time)) {
        return '';
    }
    const minutes = Math.max(0, Math.round((time - Date.now()) / 60_000));
    const hours = Math.floor(minutes / 60);
    return hours > 0 ? `resets in ${hours}h ${String(minutes % 60).padStart(2, '0')}m` : `resets in ${minutes}m`;
};

/** "Fri 00:00" (local time) for the weekly window. */
const resetsOn = (iso: string | undefined) => {
    const date = iso ? new Date(iso) : undefined;
    if (!date || Number.isNaN(date.getTime())) {
        return '';
    }
    return `resets ${date.toLocaleDateString('en-GB', { weekday: 'short' })} ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

const level = (utilization: number) => {
    if (utilization >= DANGER_AT) {
        return ' usage__fill--danger';
    }
    if (utilization >= WARNING_AT) {
        return ' usage__fill--warning';
    }
    return '';
};

type MeterRowProps = { label: string; title: string; window: UsageWindow | undefined; reset: string };

const MeterRow = ({ label, title, window, reset }: MeterRowProps) => {
    if (!window) {
        return null;
    }
    const percent = Math.min(100, Math.max(0, window.utilization));
    return (
        <div className="usage__row">
            <span className="usage__label">{label}</span>
            <div
                className="usage__bar"
                role="meter"
                aria-label={title}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
            >
                <div className={`usage__fill${level(percent)}`} style={{ width: `${percent}%` }} />
            </div>
            <span className="usage__percent">{percent}%</span>
            {reset && <span className="usage__reset">{reset}</span>}
        </div>
    );
};

/** claude.ai plan usage of Claude Code: the 5-hour and weekly windows. */
export const UsageMeter = () => {
    const usage = useUsage();
    const queryClient = useQueryClient();
    const [refreshing, setRefreshing] = useState(false);

    const refresh = async () => {
        setRefreshing(true);
        try {
            queryClient.setQueryData(keys.usage, await api.get<UsageDto>('/usage?refresh=1'));
        } finally {
            setRefreshing(false);
        }
    };

    const data = usage.data;
    const updated = data ? new Date(data.fetchedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';

    return (
        <section className="usage" aria-label="Claude usage">
            <div className="usage__header">
                <span className="sidebar__section-title rule" aria-hidden="true">
                    {titledRule(`Claude usage${data?.plan ? ` · ${data.plan}` : ''}`, RULE_WIDTH)}
                </span>
                <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22 }}
                    onClick={refresh}
                    disabled={refreshing || usage.isFetching}
                    aria-label="Refresh usage"
                    title={updated ? `Updated ${updated}. Click to refresh.` : 'Refresh'}
                >
                    <RefreshCw size={12} className={refreshing || usage.isFetching ? 'spin' : undefined} />
                </button>
            </div>
            {usage.isPending && <span className="small faint">Reading usage…</span>}
            {usage.isError && <span className="small faint">Usage unavailable</span>}
            {data && !data.available && (
                <span className="small faint" title={data.error}>
                    Usage unavailable
                </span>
            )}
            {data?.available && (
                <>
                    <MeterRow label="5h" title="5-hour usage" window={data.fiveHour} reset={resetsIn(data.fiveHour?.resetsAt)} />
                    <MeterRow label="Week" title="Weekly usage" window={data.sevenDay} reset={resetsOn(data.sevenDay?.resetsAt)} />
                </>
            )}
        </section>
    );
};

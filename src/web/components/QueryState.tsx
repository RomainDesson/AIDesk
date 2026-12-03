import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { Spinner } from './Spinner.tsx';

type QueryStateProps<T> = { query: UseQueryResult<T>; children: (data: T) => ReactNode; label?: string };

/** Loading and error states shared by every page. */
export const QueryState = <T,>({ query, children, label = 'Loading' }: QueryStateProps<T>) => {
    if (query.isPending) {
        return (
            <div className="row muted" style={{ padding: 24 }}>
                <Spinner /> {label}…
            </div>
        );
    }
    if (query.isError) {
        return <div className="callout callout--error">{query.error.message}</div>;
    }
    return <>{children(query.data)}</>;
};

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 24 * 3600],
    ['month', 30 * 24 * 3600],
    ['week', 7 * 24 * 3600],
    ['day', 24 * 3600],
    ['hour', 3600],
    ['minute', 60],
];

export const timeAgo = (value: number | string | undefined) => {
    if (value === undefined) {
        return '';
    }
    const time = typeof value === 'number' ? value : Date.parse(value);
    if (Number.isNaN(time)) {
        return '';
    }
    const seconds = (time - Date.now()) / 1000;
    for (const [unit, size] of STEPS) {
        if (Math.abs(seconds) >= size) {
            return RELATIVE.format(Math.round(seconds / size), unit);
        }
    }
    return 'just now';
};

export const formatDate = (value: number | string | undefined) => {
    if (value === undefined) {
        return '';
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

/** `/home/me/code/acme-app` → `acme-app`, keeping one parent when the name is generic. */
export const shortPath = (value: string | undefined) => {
    if (!value) {
        return '';
    }
    const parts = value.split('/').filter(Boolean);
    const last = parts.at(-1) ?? value;
    const generic = ['frontend', 'src', 'app', 'web'];
    return generic.includes(last) && parts.length > 1 ? `${parts.at(-2)}/${last}` : last;
};

export const formatBytes = (bytes: number) => {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/** Compact age for tight spots: "now", "4m", "2h", "3d". */
export const shortAgo = (time: number, now = Date.now()) => {
    const minutes = Math.floor((now - time) / 60_000);
    if (minutes < 1) {
        return 'now';
    }
    if (minutes < 60) {
        return `${minutes}m`;
    }
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
};

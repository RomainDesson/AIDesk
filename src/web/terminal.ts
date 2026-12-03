import type { PlanStatus, WorkerInfo } from '../shared/types.ts';

const RULE = '─';
const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';

const STATE_GLYPHS: Record<WorkerInfo['state'], string> = {
    requires_action: '!',
    running: '●',
    starting: '◐',
    idle: '○',
    stopped: '✓',
    error: '✗',
};

const PLAN_GLYPHS: Record<PlanStatus, string> = {
    queued: '○',
    running: '●',
    done: '✓',
    blocked: '✗',
};

/** Wider than any column: the CSS cuts a rule at the edge of its box. */
export const RULE_WIDTH = 160;

/** `── Needs you (2) ──────`, `width` characters long. A title too long for it is cut with `…`. */
export const titledRule = (title: string, width: number) => {
    const lead = `${RULE.repeat(2)} `;
    // A space and at least one rule character after the title.
    const room = width - lead.length - 2;
    const text = title.length > room ? `${title.slice(0, room - 1)}…` : title;
    return `${lead}${text} `.padEnd(width, RULE);
};

/** The braille activity spinner, one frame per tick. */
export const spinnerFrame = (tick: number) => SPINNER.charAt(tick % SPINNER.length);

export const stateGlyph = (state: WorkerInfo['state']) => STATE_GLYPHS[state];

export const planGlyph = (status: PlanStatus) => PLAN_GLYPHS[status];

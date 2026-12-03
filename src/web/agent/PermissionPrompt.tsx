import { ShieldQuestion } from 'lucide-react';
import { useState } from 'react';

import type { PermissionDecision } from '../../shared/types.ts';
import { Markdown } from '../components/Markdown.tsx';
import { describeTool, prettyJson } from './thread.ts';
import type { PermissionRequest } from './useAgentStream.ts';

type Decide = (decision: PermissionDecision, answers?: Record<string, string>) => void;

type PermissionPromptProps = { request: PermissionRequest; onDecide: Decide };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

// ─── AskUserQuestion ────────────────────────────────────────────────────

type Question = {
    question: string;
    header?: string;
    multiSelect: boolean;
    options: { label: string; description?: string }[];
};

const parseQuestions = (input: unknown): Question[] => {
    const raw = isRecord(input) && Array.isArray(input.questions) ? input.questions : [];
    return raw.filter(isRecord).map((question) => ({
        question: String(question.question ?? ''),
        header: typeof question.header === 'string' ? question.header : undefined,
        multiSelect: question.multiSelect === true,
        options: (Array.isArray(question.options) ? question.options : []).filter(isRecord).map((option) => ({
            label: String(option.label ?? ''),
            description: typeof option.description === 'string' ? option.description : undefined,
        })),
    }));
};

type Answer = { selected: string[]; other: string; otherChecked: boolean };

const answerText = ({ selected, other, otherChecked }: Answer) =>
    [...selected, ...(otherChecked && other.trim() ? [other.trim()] : [])].join(', ');

const QuestionForm = ({ input, onDecide }: { input: unknown; onDecide: Decide }) => {
    const questions = parseQuestions(input);
    const [answers, setAnswers] = useState<Answer[]>(() =>
        questions.map(() => ({ selected: [], other: '', otherChecked: false })),
    );

    const update = (index: number, change: (answer: Answer) => Answer) =>
        setAnswers((current) => current.map((answer, position) => (position === index ? change(answer) : answer)));

    const complete = answers.every((answer) => answerText(answer) !== '');

    const submit = () =>
        onDecide(
            'allow',
            Object.fromEntries(questions.map((question, index) => [question.question, answerText(answers[index] ?? { selected: [], other: '', otherChecked: false })])),
        );

    return (
        <div className="stack">
            {questions.map((question, index) => {
                const answer = answers[index] ?? { selected: [], other: '', otherChecked: false };
                const name = `question-${index}`;
                const choose = (label: string) =>
                    update(index, (current) =>
                        question.multiSelect
                            ? {
                                  ...current,
                                  selected: current.selected.includes(label)
                                      ? current.selected.filter((item) => item !== label)
                                      : [...current.selected, label],
                              }
                            : { ...current, selected: [label], otherChecked: false },
                    );
                return (
                    <fieldset key={question.question} className="question">
                        <legend className="question__legend">
                            {question.header && <span className="badge badge--accent">{question.header}</span>}
                            <span>{question.question}</span>
                        </legend>
                        {question.options.map((option) => (
                            <label key={option.label} className="question__option">
                                <input
                                    type={question.multiSelect ? 'checkbox' : 'radio'}
                                    name={name}
                                    checked={answer.selected.includes(option.label)}
                                    onChange={() => choose(option.label)}
                                />
                                <span>
                                    <span className="question__label">{option.label}</span>
                                    {option.description && <span className="question__description">{option.description}</span>}
                                </span>
                            </label>
                        ))}
                        <label className="question__option">
                            <input
                                type={question.multiSelect ? 'checkbox' : 'radio'}
                                name={name}
                                checked={answer.otherChecked}
                                onChange={() =>
                                    update(index, (current) =>
                                        question.multiSelect
                                            ? { ...current, otherChecked: !current.otherChecked }
                                            : { ...current, selected: [], otherChecked: true },
                                    )
                                }
                            />
                            <input
                                className="input"
                                placeholder="Other…"
                                value={answer.other}
                                onFocus={() =>
                                    update(index, (current) =>
                                        question.multiSelect
                                            ? { ...current, otherChecked: true }
                                            : { ...current, selected: [], otherChecked: true },
                                    )
                                }
                                onChange={(event) => {
                                    const other = event.target.value;
                                    update(index, (current) => ({ ...current, other }));
                                }}
                            />
                        </label>
                    </fieldset>
                );
            })}
            <div className="row">
                <button type="button" className="btn btn--primary" disabled={!complete} onClick={submit}>
                    Send answers
                </button>
                <button type="button" className="btn btn--danger" onClick={() => onDecide('deny')}>
                    Decline
                </button>
            </div>
        </div>
    );
};

// ─── Generic tool approval ──────────────────────────────────────────────

const InputPreview = ({ toolName, input }: { toolName: string; input: unknown }) => {
    const fields = isRecord(input) ? input : {};
    if (toolName === 'Bash' && typeof fields.command === 'string') {
        return (
            <>
                {typeof fields.description === 'string' && <div className="muted small">{fields.description}</div>}
                <pre className="tool__pre">{fields.command}</pre>
            </>
        );
    }
    const filePath = fields.file_path ?? fields.notebook_path;
    if (typeof filePath === 'string') {
        return (
            <>
                <div className="mono">{filePath}</div>
                <details>
                    <summary className="small muted">Details</summary>
                    <pre className="tool__pre">{prettyJson(input)}</pre>
                </details>
            </>
        );
    }
    if (toolName === 'WebFetch' && typeof fields.url === 'string') {
        return <div className="mono">{fields.url}</div>;
    }
    return <pre className="tool__pre">{prettyJson(input)}</pre>;
};

export const PermissionPrompt = ({ request, onDecide }: PermissionPromptProps) => {
    const { label } = describeTool(request.toolName, request.input);

    if (request.toolName === 'AskUserQuestion') {
        return (
            <div className="permission">
                <div className="permission__title">
                    <ShieldQuestion size={16} /> Claude has a question
                </div>
                <QuestionForm input={request.input} onDecide={onDecide} />
            </div>
        );
    }

    if (request.toolName === 'ExitPlanMode') {
        const plan = isRecord(request.input) && typeof request.input.plan === 'string' ? request.input.plan : '';
        return (
            <div className="permission">
                <div className="permission__title">
                    <ShieldQuestion size={16} /> Approve this plan?
                </div>
                <div className="permission__plan">
                    <Markdown>{plan || '_(empty plan)_'}</Markdown>
                </div>
                <div className="row">
                    <button type="button" className="btn btn--primary" onClick={() => onDecide('allow')}>
                        Approve
                    </button>
                    <button type="button" className="btn btn--danger" onClick={() => onDecide('deny')}>
                        Reject
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="permission">
            <div className="permission__title">
                <ShieldQuestion size={16} /> Allow <span className="mono">{label}</span>?
            </div>
            {request.reason && <div className="muted small">{request.reason}</div>}
            <InputPreview toolName={request.toolName} input={request.input} />
            <div className="row">
                <button type="button" className="btn btn--primary" onClick={() => onDecide('allow')}>
                    Allow
                </button>
                {request.canAlwaysAllow && (
                    <button type="button" className="btn" onClick={() => onDecide('allow_always')}>
                        Always allow
                    </button>
                )}
                <button type="button" className="btn btn--danger" onClick={() => onDecide('deny')}>
                    Deny
                </button>
            </div>
        </div>
    );
};

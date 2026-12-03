import { createContext, useContext, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components, type Options } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { isEditorUrl, remarkLinkify, safeUrl, type LinkTargets } from '../linkify.ts';

const LinkTargetsContext = createContext<LinkTargets>({});

/** Tells the Markdown below where tickets, PRs and files live. An inner provider adds to the outer one. */
export const LinkTargetsProvider = ({ jiraSiteUrl, homeDir, cwd, repo, children }: LinkTargets & { children: ReactNode }) => {
    const outer = useContext(LinkTargetsContext);
    const value = useMemo(
        () => ({
            jiraSiteUrl: jiraSiteUrl ?? outer.jiraSiteUrl,
            homeDir: homeDir ?? outer.homeDir,
            cwd: cwd ?? outer.cwd,
            repo: repo ?? outer.repo,
        }),
        [outer, jiraSiteUrl, homeDir, cwd, repo],
    );
    return <LinkTargetsContext.Provider value={value}>{children}</LinkTargetsContext.Provider>;
};

/** Raw HTML stays disabled (react-markdown's default): content comes from tickets, transcripts and files. */
const components: Components = {
    a: ({ href, children }) =>
        href && isEditorUrl(href) ? (
            // VS Code opens over the page: a new tab would stay blank.
            <a href={href} rel="noopener noreferrer" title="Open in VS Code">
                {children}
            </a>
        ) : (
            <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
            </a>
        ),
};

const useMarkdownOptions = (): Options => {
    const targets = useContext(LinkTargetsContext);
    return useMemo(
        () => ({ remarkPlugins: [remarkGfm, [remarkLinkify, targets]], urlTransform: safeUrl, components }),
        [targets],
    );
};

type MarkdownProps = { children: string; className?: string };

export const Markdown = ({ children, className }: MarkdownProps) => {
    const options = useMarkdownOptions();
    return (
        <div className={`markdown${className ? ` ${className}` : ''}`}>
            <ReactMarkdown {...options}>{children}</ReactMarkdown>
        </div>
    );
};

const PREVIEW_ELEMENTS = ['a', 'code', 'strong', 'em', 'del'];

/** A few lines of Markdown read as one paragraph: links and inline styles kept, blocks flattened to text. */
export const MarkdownPreview = ({ children, className }: MarkdownProps) => {
    const options = useMarkdownOptions();
    return (
        <p className={className}>
            <ReactMarkdown {...options} allowedElements={PREVIEW_ELEMENTS} unwrapDisallowed>
                {children}
            </ReactMarkdown>
        </p>
    );
};

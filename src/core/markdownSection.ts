import { readFile } from 'node:fs/promises';

import { isErrnoException } from './jsonStore.ts';

/** The text under `## <heading>`, up to the next `## ` heading or the end, trimmed. Undefined when the heading is absent. */
export const markdownSection = (text: string, heading: string) => {
    const lines = text.split('\n');
    const start = lines.findIndex((line) => line.trimEnd() === `## ${heading}`);
    if (start === -1) {
        return undefined;
    }
    const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
    return lines
        .slice(start + 1, end === -1 ? undefined : end)
        .join('\n')
        .trim();
};

/** A file that is missing or cannot be read has no section: the caller falls back, it never fails on it. */
export const readMarkdownSection = async (file: string, heading: string) => {
    const text = await readFile(file, 'utf8').catch((error: unknown) => {
        if (!isErrnoException(error) || error.code !== 'ENOENT') {
            console.error(`Reading ${file} failed:`, error);
        }
        return undefined;
    });
    return text === undefined ? undefined : markdownSection(text, heading);
};

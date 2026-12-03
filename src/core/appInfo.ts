import { readFileSync } from 'node:fs';
import path from 'node:path';

import { APP_ROOT } from './paths.ts';

const { version } = JSON.parse(readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')) as { version: string };

/** Client id sent to the Claude Agent SDK by every call site. */
export const SDK_CLIENT_APP = `aidesk/${version}`;

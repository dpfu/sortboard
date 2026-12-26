import path from 'node:path';
import { fileURLToPath } from 'node:url';

const helperDir = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(helperDir, '..', 'fixtures');

export const imageFixturePath = path.join(fixturesDir, 'tiny-image.png');
export const webmVideoFixturePath = path.join(fixturesDir, 'tiny-video.webm');

import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const sourceUrl =
  'https://raw.githubusercontent.com/google/material-design-icons/master/variablefont/MaterialSymbolsRounded%5BFILL,GRAD,opsz,wght%5D.codepoints';

const response = await fetch(sourceUrl);
if (!response.ok) throw new Error(`Material Symbols catalogue returned ${response.status}`);

const names = [...new Set(
  (await response.text())
    .split('\n')
    .map((line) => line.trim().split(/\s+/, 1)[0])
    .filter(Boolean),
)].sort();

if (names.length < 4_000 || names.some((name) => !/^[a-z0-9_]+$/.test(name))) {
  throw new Error(`Unexpected Material Symbols catalogue (${names.length} names)`);
}

const source = `/**
 * Generated from Google's official Material Symbols Rounded codepoints.
 * Run \`npm run update-material-icons\` to refresh this catalogue.
 */
export const materialIconNames: readonly string[] = \`${names.join('\n')}\`.split('\\n');
`;

await Promise.all([
  writeFile(resolve('client/src/lib/materialIconNames.ts'), source),
  writeFile(resolve('server/src/channels/materialIconNames.ts'), source),
]);

console.log(`Wrote ${names.length} Material Symbols names.`);

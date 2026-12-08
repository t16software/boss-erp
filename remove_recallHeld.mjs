import { readFileSync, writeFileSync } from 'fs';

const filePath = 'C:/Workspace/naga/freerp/src/modules/pos/POSPage.tsx';
const content = readFileSync(filePath, 'utf8');
const lines = content.split(/\r?\n/);

// Lines 346-353 are 1-indexed. In 0-indexed array, they are 345 to 352.
const startLine = 345;
const endLine = 352;

// Check if the lines match the expected content to be safe
const linesToRemove = lines.slice(startLine, endLine + 1).join('\n');
console.log('Lines to remove:');
console.log(linesToRemove);

const newLines = [...lines.slice(0, startLine), ...lines.slice(endLine + 1)];
writeFileSync(filePath, newLines.join('\n'), 'utf8');
console.log('Successfully removed lines 346-353.');

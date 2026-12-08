import { readFileSync, writeFileSync } from 'fs';

const filePath = 'C:/Workspace/naga/freerp/src/modules/pos/POSPage.tsx';
const content = readFileSync(filePath, 'utf8');
const linesArr = content.split(/\r?\n/);

const startIdx = linesArr.findIndex(line => line.includes('const recallHeld ='));
if (startIdx === -1) {
    console.error('Could not find recallHeld');
    process.exit(1);
}

// Check for the known 8 lines
const endIdx = startIdx + 7;
const linesToRemove = linesArr.slice(startIdx, endIdx + 1);
console.log('Found lines to remove:');
console.log(linesToRemove.join('\n'));

const newLines = [...linesArr.slice(0, startIdx), ...linesArr.slice(endIdx + 1)];
writeFileSync(filePath, newLines.join('\n'), 'utf8');
console.log('Successfully removed recallHeld.');

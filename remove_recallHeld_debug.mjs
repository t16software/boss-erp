import { readFileSync, writeFileSync } from 'fs';

const filePath = 'C:/Workspace/naga/freerp/src/modules/pos/POSPage.tsx';
const content = readFileSync(filePath, 'utf8');
const lines = content.split(/\r?\n/);

// Find the line number containing 'const recallHeld'
const target = 'const recallHeld =';
const matchingLines = [];
lines.forEach((line, idx) => {
    if (line.includes(target)) {
        matchingLines.push({ lineNumber: idx + 1, content: line });
    }
});

console.log('Matches found for "' + target + '":');
console.log(JSON.stringify(matchingLines, null, 2));

if (matchingLines.length === 1) {
    const startIdx = matchingLines[0].lineNumber - 1;
    const endIdx = startIdx + 7;
    console.log('Removing lines ' + (startIdx + 1) + ' to ' + (endIdx + 1));
    const newLines = [...lines.slice(0, startIdx), ...lines.slice(endIdx + 1)];
    writeFileSync(filePath, newLines.join('\n'), 'utf8');
    console.log('Done.');
} else {
    console.log('Zero or multiple matches found. No action taken.');
}

console.log('stdout line');
process._rawDebug('RAW_DEBUG_LINE');
const fs = await import('node:fs');
fs.writeFileSync('raw-test.txt', 'fs write ok\n');
process.exit(0);

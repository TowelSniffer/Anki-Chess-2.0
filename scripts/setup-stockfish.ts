import fs from 'fs';
import path from 'path';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf-8'));
const sfVersion = pkg.dependencies.stockfish.replace(/[^0-9.]/g, '');
const sfMajor = sfVersion.split('.')[0];

const publicDir = path.resolve('public');
if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir);

// --- CLEANUP LOGIC ---
fs.readdirSync(publicDir).forEach(file => {
    if (file.startsWith('_stockfish')) {
        console.log(`Cleaning up old Stockfish file: ${file}`);
        fs.unlinkSync(path.join(publicDir, file));
    }
});

const binDir = path.resolve(`node_modules/stockfish/bin`);

console.log('Deploying Stockfish Lite-Single WASM and ASM fallbacks...');
fs.readdirSync(binDir).forEach(file => {
    // Only grab lite-single and asm files
    if (file.includes('lite-single') || file.includes('-asm')) {
        if (file.endsWith('.js') || file.endsWith('.wasm')) {
            const newName = file.replace(`stockfish-${sfMajor}`, `stockfish-${sfVersion}`);
            const destName = `_chessRs-${newName}`;

            fs.copyFileSync(path.resolve(binDir, file), path.resolve(publicDir, destName));
            console.log(`Successfully deployed ${destName}`);
        }
    }
});

// Копирует общие правила игры (../domain) в functions/domain перед развёртыванием и запуском эмулятора.
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
rmSync(here + 'domain', { recursive: true, force: true });
cpSync(here + '../domain', here + 'domain', { recursive: true });
console.log('domain → functions/domain');

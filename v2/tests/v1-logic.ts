// 直接取用線上 V1.1 網頁裡的程式碼，確認兩邊的備份真的互通，而不是另外照著寫一份。
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const code = /\/\*LOGIC_START\*\/([\s\S]*?)\/\*LOGIC_END\*\//.exec(html)![1]!;
const mod = { exports: {} as Record<string, (...a: unknown[]) => unknown> };
vm.runInNewContext(code, { module: mod, URL, Date, Number, console });
export const v1 = mod.exports;

import type { ReactNode } from 'react';
import { httpsUrl } from '../lib/domain';

// 很小的 Markdown 顯示器。所有內容都以純文字交給 React，不會產生 HTML；圖片與 HTML 標籤略過。
function inline(s: string, key: string): ReactNode[] {
  const out: ReactNode[] = [], re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|!?\[([^\]\n]*)\]\(\s*<?([^\s)>]+)>?[^)\n]*\)/g;
  let last = 0, n = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[1] !== undefined) out.push(<code key={k} className="rounded bg-surface-2 px-1 font-mono text-[0.9em] break-words">{m[1]}</code>);
    else if (m[2] !== undefined) out.push(<strong key={k}>{m[2]}</strong>);
    else if (!m[0].startsWith('!')) {
      const href = httpsUrl(m[4]);
      out.push(href ? <a key={k} href={href} target="_blank" rel="noopener noreferrer" className="text-brand-ink underline break-words">{m[3] || href}</a> : m[3]);
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const lines = text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!, k = `l${i}`;
    if (/^\s*(```|~~~)/.test(raw)) {
      const code: string[] = [];
      while (++i < lines.length && !/^\s*(```|~~~)/.test(lines[i]!)) code.push(lines[i]!);
      out.push(<pre key={k} className="overflow-x-auto rounded-lg bg-surface-2 p-3 font-mono text-xs">{code.join('\n')}</pre>);
      continue;
    }
    const line = raw.replace(/<\/?[a-z][^>]*>/gi, '').replace(/&nbsp;/g, ' ');
    if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) continue;
    const h = /^\s*#{1,6}\s+(.+?)#*$/.exec(line), li = /^(\s*)(?:[-*+]|(\d+)[.)])\s+(.+)$/.exec(line);
    if (h) out.push(<p key={k} className="pt-2 font-bold">{inline(h[1]!, k)}</p>);
    else if (li) out.push(<p key={k} className="flex gap-2" style={{ paddingLeft: Math.min(li[1]!.length, 6) * 6 }}><span aria-hidden className="text-muted">{li[2] ? `${li[2]}.` : '•'}</span><span className="min-w-0">{inline(li[3]!, k)}</span></p>);
    else out.push(<p key={k}>{inline(line.replace(/^\s*>\s?/, ''), k)}</p>);
  }
  return <div className="space-y-1.5 text-sm leading-relaxed break-words">{out.length ? out : <p className="text-muted">（沒有內容）</p>}</div>;
}

'use client';
// shadcn/ui 風格的基礎元件：Radix 負責無障礙行為，Tailwind 負責外觀。
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';
import { clsx } from 'clsx';
import type { ClassValue } from 'clsx';
import { ChevronDown, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useRef } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import type { Metric, Repo } from '../lib/domain';
import { growthText, relTime } from '../lib/domain';

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

const button = cva('inline-flex items-center justify-center gap-1.5 rounded-lg border font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50', {
  variants: {
    variant: {
      default: 'border-line-strong bg-surface text-ink hover:bg-surface-2', primary: 'border-brand bg-brand text-white hover:bg-indigo-700',
      ghost: 'border-transparent text-muted hover:bg-surface-2 hover:text-ink', danger: 'border-line-strong bg-surface text-danger hover:bg-surface-2',
      on: 'border-brand-ink bg-surface text-brand-ink hover:bg-surface-2',
    },
    size: { default: 'min-h-10 px-3.5 text-sm', sm: 'min-h-9 px-2.5 text-[13px]', icon: 'size-10 shrink-0' },
  }, defaultVariants: { variant: 'default', size: 'default' },
});
export function Button({ className, variant, size, type = 'button', ...p }: ComponentProps<'button'> & VariantProps<typeof button>) {
  return <button type={type} className={cn(button({ variant, size }), className)} {...p} />;
}
export function LinkButton({ className, variant, size, children, ...p }: ComponentProps<'a'> & VariantProps<typeof button>) {
  return <a className={cn(button({ variant, size }), className)} {...p}>{children}</a>;
}
export const Card = ({ className, ...p }: ComponentProps<'section'>) => <section className={cn('rounded-2xl border border-line bg-surface p-4 sm:p-5', className)} {...p} />;
export const Title = ({ className, ...p }: ComponentProps<'h2'>) => <h2 className={cn('text-base font-bold', className)} {...p} />;
export const Hint = ({ className, ...p }: ComponentProps<'p'>) => <p className={cn('text-[13px] leading-relaxed text-muted', className)} {...p} />;
const field = 'min-h-10 rounded-lg border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink placeholder:text-muted';
export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input className={cn(field, className)} {...p} />;
// 自己畫箭頭，iPhone 上才不會變成灰色的系統樣式。
export const Select = ({ className, ...p }: ComponentProps<'select'>) => (
  <span className={cn('relative inline-flex min-w-0', className)}><select className={cn(field, 'w-full appearance-none pr-9')} {...p} /><ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted" /></span>
);
export const Checkbox = ({ className, ...p }: ComponentProps<'input'>) => <input type="checkbox" className={cn('size-4 accent-brand', className)} {...p} />;

const TONES = { live: 'bg-live-bg text-live', cache: 'bg-cache-bg text-cache', import: 'bg-import-bg text-import', plain: 'bg-surface-2 text-muted', brand: 'bg-surface-2 text-brand-ink' };
export function Badge({ tone = 'plain', className, ...p }: ComponentProps<'span'> & { tone?: keyof typeof TONES }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap', TONES[tone], className)} {...p} />;
}
const SOURCE = { live: ['live', '即時'], cache: ['cache', '快取'], import: ['import', '匯入'], unknown: ['plain', '未知'] } as const;
// 每個數值旁都寫出來源和取得時間。
export function SourceBadge({ m, className }: { m: Metric<unknown> | undefined; className?: string }) {
  const [tone, label] = SOURCE[m?.source ?? 'unknown'];
  return (
    <Badge tone={tone} className={className} title={[m?.fetchedAt && new Date(m.fetchedAt).toLocaleString('zh-TW'), m?.error && reasonText(m.error)].filter(Boolean).join(' · ') || undefined}>
      {label}{m?.fetchedAt ? ` · ${relTime(m.fetchedAt)}` : ''}
    </Badge>
  );
}
const REASONS: Record<string, string> = {
  rate_limited: 'GitHub 額度暫時用完', not_found: 'GitHub 上找不到，可能已刪除、改名或改成私人', upstream: 'GitHub 回應異常', timeout: 'GitHub 沒有及時回應',
  identity: '這個名稱現在是別的專案', mismatch: 'Issues 與 PR 數對不起來', internal: '伺服器發生錯誤', superseded: '已被新的同步取代', 'tracking removed': '已移除追蹤',
};
export const reasonText = (r: string | null | undefined) => (r ? REASONS[r] ?? r : '');

export function Sheet({ open, onClose, title, subtitle, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const opener = useRef<HTMLElement | null>(null); // 關閉後把焦點還給原本按的那顆按鈕
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-slate-950/60" />
        <Dialog.Content onOpenAutoFocus={() => { opener.current = document.activeElement as HTMLElement | null; }} onCloseAutoFocus={() => opener.current?.focus()}
          className="sheet fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-surface shadow-xl sm:w-[540px]">
          <header className="flex items-start gap-2 border-b border-line p-4">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="font-mono font-bold break-all">{title}</Dialog.Title>
              <Dialog.Description className="text-[13px] text-muted">{subtitle}</Dialog.Description>
            </div>
            <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label="關閉"><X className="size-5" /></Button></Dialog.Close>
          </header>
          <div className="flex-1 space-y-6 overflow-y-auto p-4">{children}</div>
          {footer && <footer className="flex flex-wrap gap-2 border-t border-line p-4">{footer}</footer>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line-strong px-4 py-10 text-center"><p className="font-semibold">{title}</p>{children && <div className="mt-1 text-sm text-muted">{children}</div>}</div>;
}
export const Loading = ({ label = '讀取中' }: { label?: string }) => <div role="status" className="py-10 text-center text-sm text-muted">{label}…</div>;
// 今年的省略年份，手機標題列才放得下。
export const time = (iso: string | null | undefined) => {
  if (!iso) return '無';
  const d = new Date(iso);
  return d.toLocaleString('zh-TW', { ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }), month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
};
// 百分比放第二行，手機上兩欄才放得下。
export function Growth({ g }: { g: Repo['growth']['d7'] }) {
  const [n, pct] = growthText(g).split('（');
  return <span className="tabular-nums">{n}{pct && <span className="block text-[12px] text-muted">{pct.replace('）', '')}</span>}</span>;
}

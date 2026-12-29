'use client';
import { LineChart } from 'echarts/charts';
import { AriaComponent, GridComponent, TooltipComponent } from 'echarts/components';
import { init, use as register } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';
import { formatNum } from '../lib/domain';

register([LineChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer]);
export type Series = { id: string; name: string; slot: number; points: { t: string; v: number; origin: string }[] };

// 每個點都是真實採樣，不補點也不平滑。匯入的點用空心圓，和伺服器自己取得的分開。
export default function Chart({ series, label }: { series: Series[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!, chart = init(el, undefined, { renderer: 'svg' });
    const draw = () => {
      const css = getComputedStyle(document.documentElement), v = (n: string) => css.getPropertyValue(n).trim();
      const all = series.flatMap((s) => s.points.map((p) => p.v)), min = Math.min(...all), max = Math.max(...all), pad = Math.max(1, Math.ceil((max - min) * 0.08));
      chart.setOption({
        animation: false, aria: { enabled: true, label: { description: `${label} 折線圖，數字在下方表格` } },
        grid: { left: 8, right: 16, top: 16, bottom: 4, containLabel: true },
        tooltip: { trigger: 'axis', confine: true, backgroundColor: v('--surface'), borderColor: v('--line-strong'), textStyle: { color: v('--ink'), fontSize: 13 }, axisPointer: { lineStyle: { color: v('--line-strong') } },
          valueFormatter: (x: unknown) => (typeof x === 'number' ? x.toLocaleString('en-US') : '沒有資料') },
        xAxis: { type: 'time', axisLine: { lineStyle: { color: v('--line-strong') } }, axisTick: { show: false }, axisLabel: { color: v('--muted'), hideOverlap: true, formatter: { year: '{yyyy}', month: '{M}/{d}', day: '{M}/{d}', hour: '{HH}:{mm}', minute: '{HH}:{mm}' } }, splitLine: { show: false } },
        yAxis: { type: 'value', min: min < 0 ? min - pad : Math.max(0, min - pad), max: max + pad, minInterval: 1, splitNumber: 4, axisLabel: { color: v('--muted'), formatter: (n: number) => (max - min >= 1000 || max < 1000 ? formatNum(n) : n.toLocaleString('en-US')), showMinLabel: false, showMaxLabel: false }, splitLine: { lineStyle: { color: v('--line') } } },
        series: series.map((s) => ({ name: s.name, type: 'line', color: v(`--series-${s.slot + 1}`), lineStyle: { width: 2 }, symbolSize: 8, showSymbol: s.points.length <= 60,
          data: s.points.map((p) => ({ value: [p.t, p.v], symbol: p.origin === 'import' ? 'emptyCircle' : 'circle' })) })),
      }, true);
    };
    draw();
    const size = new ResizeObserver(() => chart.resize()), theme = new MutationObserver(draw);
    size.observe(el); theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => { size.disconnect(); theme.disconnect(); chart.dispose(); };
  }, [series, label]);
  return <div ref={box} className="h-72 w-full sm:h-80" data-testid="chart" />;
}

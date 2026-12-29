import type { EChartsOption } from '@app/graphs/echarts';
import { hashrateScale } from '@app/shared/hashrate-share';

type PoolPoint = [time: number, rate: number, share: number];

function observations(rows: unknown): PoolPoint[] {
  if (!Array.isArray(rows)) { throw new Error('Invalid pool history'); }
  const samples = new Map<number, PoolPoint>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row?.timestamp) || row.timestamp <= 0 || row.timestamp > 0xffffffff ||
        !Number.isFinite(row.avgHashrate) || row.avgHashrate < 0 ||
        !Number.isFinite(row.share) || row.share < 0 || row.share > 1) {
      continue;
    }
    const time = row.timestamp * 1000;
    samples.set(time, [time, row.avgHashrate, row.share * 100]);
  }
  if (rows.length && !samples.size) { throw new Error('No valid pool observations'); }
  return [...samples.values()].sort((a, b) => a[0] - b[0]);
}

export function poolChart(rows: unknown, locale: string, compact: boolean): EChartsOption {
  const samples = observations(rows);
  if (!samples.length) {
    return {
      title: {
        text: $localize`:@@7989855514418840406:Not enough data yet`,
        textStyle: { color: '#a8bad7', fontSize: 14, fontWeight: 'normal' },
        left: 'center', top: 'center',
      },
      series: [],
    };
  }

  const rateName = $localize`:@@79a9dc5b1caca3cbeb1733a19515edacc5fc7920:Hashrate`;
  const shareName = $localize`:@@charts.share:Pool share`;
  const peak = samples.reduce((max, point) => Math.max(max, point[1]), 0);
  const base = samples.reduce((min, point) => Math.min(min, point[1]), peak);
  const padding = Math.max((peak - base) * 0.05, peak * 0.005);
  const { hashrateDivider, hashrateUnit } = hashrateScale(peak);
  const axis = new Intl.NumberFormat(locale, { maximumSignificantDigits: 4, useGrouping: false });
  const detail = new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 });
  const date = new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  const label = { fontFamily: 'Arial, sans-serif', fontSize: compact ? 10 : 12, color: '#a8bad7', hideOverlap: true, margin: compact ? 5 : 9 };
  // Preserve a visible range for a single pool at 100% and for an idle
  // pool at 0%. Never extend the share scale beyond its possible values.
  const low = samples.reduce((min, p) => Math.min(min, p[2]), 100);
  const high = samples.reduce((max, p) => Math.max(max, p[2]), 0);
  const minShare = high - low > 50 ? 0 : Math.min(99, Math.floor(low));
  const maxShare = high - low > 50 ? 100 : Math.max(minShare + 1, Math.ceil(high));
  const single = samples.length === 1;

  return {
    animation: false,
    color: ['#63d7f7', '#ffb768'],
    grid: { containLabel: true, top: 48, bottom: 58, left: compact ? 12 : 16, right: compact ? 9 : 16 },
    legend: {
      top: 2, itemWidth: compact ? 14 : 22, itemHeight: 9,
      textStyle: { color: '#dce7f9', fontSize: compact ? 11 : 13 },
      data: [{ name: rateName, icon: 'roundRect' }, { name: shareName, icon: 'roundRect' }],
    },
    tooltip: {
      trigger: 'axis', triggerOn: 'mousemove|click', confine: true, transitionDuration: 0,
      backgroundColor: '#101c30', borderColor: '#365071',
      textStyle: { color: '#e6efff', fontSize: compact ? 11 : 13 },
      formatter: (ticks): string => {
        if (!Array.isArray(ticks) || !ticks.length) { return ''; }
        const lines = ticks.map(tick => {
          const value = tick.data[1];
          if (tick.seriesIndex === 1) {
            return tick.marker + ' ' + shareName + ' · ' + detail.format(value) + '%';
          }
          const scale = hashrateScale(value);
          return tick.marker + ' ' + rateName + ' · ' +
            detail.format(value / scale.hashrateDivider) + ' ' + scale.hashrateUnit;
        });
        return '<b>' + date.format(ticks[0].data[0]) + '</b><br>' + lines.join('<br>');
      },
    },
    xAxis: {
      type: 'time', splitNumber: compact ? 3 : 7,
      min: single ? samples[0][0] - 43200000 : undefined,
      max: single ? samples[0][0] + 43200000 : undefined,
      axisLabel: label,
    },
    yAxis: [
      {
        type: 'value', scale: true, splitNumber: 4,
        min: Math.max(0, base - padding),
        max: peak === 0 ? 1 : peak - base < peak * 0.01 ? peak + padding : undefined,
        axisLabel: { ...label, formatter: (value: number): string => axis.format(value / hashrateDivider) + ' ' + hashrateUnit },
        splitLine: { lineStyle: { type: 'dotted', color: '#334866' } },
      },
      {
        type: 'value', position: 'right', min: minShare, max: maxShare, interval: (maxShare - minShare) / 4,
        axisLabel: { ...label, formatter: (value: number): string => axis.format(value) + '%' },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        type: 'line', name: rateName, yAxisIndex: 0, symbol: 'circle', showSymbol: samples.length <= 7,
        data: samples.map(([time, rate]) => [time, rate]), lineStyle: { width: 2.5 },
      },
      {
        type: 'line', name: shareName, yAxisIndex: 1, symbol: 'diamond', showSymbol: samples.length <= 7,
        data: samples.map(([time, , share]) => [time, share]), lineStyle: { width: 2, type: 'dashed' },
      },
    ],
    dataZoom: single ? [] : [
      { type: 'inside', zoomLock: true, moveOnMouseMove: false, minSpan: 5 },
      {
        type: 'slider', left: 12, right: 12, bottom: 4, height: 28, minSpan: 5, showDetail: false,
        brushSelect: false, borderColor: '#415879', fillerColor: 'rgba(100,159,255,0.16)',
      },
    ],
  };
}

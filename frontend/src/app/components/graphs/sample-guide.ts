import type { echarts } from '@app/graphs/echarts';

/** Draw outside the SVG so inspecting a point leaves exports, zoom and hover intact. */
export class SampleGuide {
  private timestamp: number | null = null;
  private chart?: echarts.ECharts;
  private marker?: HTMLElement;
  private ready = false;

  attach(chart: echarts.ECharts, marker: HTMLElement): void {
    this.chart = chart;
    this.marker = marker;
    this.ready = !!chart.getOption()?.xAxis;
    chart.on('finished', () => {
      this.ready = true;
      this.position();
    });
    this.position();
  }

  set time(at: number | null) {
    this.timestamp = at;
    this.position();
  }

  private readonly position = (): void => {
    if (!this.marker || !this.chart || this.chart.isDisposed()) { return; }
    this.marker.hidden = true;
    if (!this.timestamp || !this.ready) { return; }
    const x = this.chart.convertToPixel({xAxisIndex: 0}, this.timestamp * 1000);
    if (typeof x !== 'number' || !Number.isFinite(x) || !this.chart.containPixel({gridIndex: 0}, [x, 30])) { return; }
    this.marker.style.left = x + 'px';
    this.marker.hidden = false;
  };
}

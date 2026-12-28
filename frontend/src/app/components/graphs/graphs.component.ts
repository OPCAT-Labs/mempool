import { Component, HostListener, OnInit, ViewEncapsulation } from '@angular/core';
import { StateService } from '@app/services/state.service';
import { WebsocketService } from '@app/services/websocket.service';
import { Router, ActivatedRoute } from '@angular/router';
import { handleDemoRedirect } from '../../shared/common.utils';

@Component({
  selector: 'app-graphs',
  // Shared layout for the routed chart headers. All selectors are scoped to app-graphs.
  encapsulation: ViewEncapsulation.None,
  templateUrl: './graphs.component.html',
  styleUrls: ['./graphs.component.scss'],
})
export class GraphsComponent implements OnInit {
  isMainnet = this.stateService.isMainnet();

  constructor(
    public stateService: StateService,
    private websocketService: WebsocketService,
    private router: Router,
    private route: ActivatedRoute
  ) { }

  // Preserve native links and Tab order. Arrows only move focus, so one can
  // explore all periods without issuing a request on every keystroke.
  @HostListener('keydown', ['$event'])
  navigateOptions(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
        !(event.target instanceof HTMLElement)) { return; }
    const link = event.target.closest('a');
    const group = link?.closest('nav.chart-tabs,nav.periods');
    if (!group) { return; }
    const links = Array.from(group.querySelectorAll('a')).filter(item => item.getClientRects().length);
    const index = links.indexOf(link);
    if (index < 0) { return; }
    let target: HTMLAnchorElement;
    switch (event.key) {
      case 'Home': target = links[0]; break;
      case 'End': target = links[links.length - 1]; break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const forward = (event.key === 'ArrowRight') !== (getComputedStyle(group).direction === 'rtl');
        target = links[(index + (forward ? 1 : -1) + links.length) % links.length];
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        const current = link.getBoundingClientRect();
        const center = current.left + current.width / 2;
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        const nextRow = links.map(item => ({ item, rect: item.getBoundingClientRect() }))
          .filter(({ rect }) => (rect.top - current.top) * direction > 1)
          .sort((a, b) => (a.rect.top - b.rect.top) * direction ||
            Math.abs(a.rect.left + a.rect.width / 2 - center) - Math.abs(b.rect.left + b.rect.width / 2 - center));
        target = nextRow[0]?.item;
        break;
      }
    }
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  ngOnInit(): void {
    this.websocketService.want(['blocks']);

    handleDemoRedirect(this.route, this.router);
  }
}

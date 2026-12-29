import { Injectable } from '@angular/core';
import { Location } from '@angular/common';
import { Title, Meta } from '@angular/platform-browser';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { filter, map, switchMap } from 'rxjs';
import { StateService } from '@app/services/state.service';

@Injectable({
  providedIn: 'root'
})
export class SeoService {
  network = '';
  baseTitle = 'OP_CAT Layer Explorer';
  baseDescription = 'Explore OP_CAT Layer blocks, transactions and native assets.';
  baseDomain = 'mempool.opcatlabs.io';

  canonicalLink: HTMLLinkElement = document.getElementById('canonical') as HTMLLinkElement;

  constructor(
    private titleService: Title,
    private metaService: Meta,
    private stateService: StateService,
    private router: Router,
    private activatedRoute: ActivatedRoute,
    private location: Location,
  ) {
    // save original meta tags
    this.baseDescription = metaService.getTag('name=\'description\'')?.content || this.baseDescription;
    this.baseTitle = titleService.getTitle()?.split(' - ')?.[0] || this.baseTitle;
    // Use the live host so the canonical <link> and twitter:domain meta (read by iOS Safari Share → Copy Link, Twitter cards, etc.) reflect the actual deployment instead of the upstream value baked into index.*.html.
    if (typeof window !== 'undefined' && window.location?.host) {
      this.baseDomain = window.location.host;
      this.canonicalLink?.setAttribute('href', window.location.origin + window.location.pathname);
      this.metaService.updateTag({ name: 'twitter:domain', content: this.baseDomain });
    } else {
      try {
        const canonicalUrl = new URL(this.canonicalLink?.href || '');
        this.baseDomain = canonicalUrl?.host;
      } catch (e) {
        // leave as default
      }
    }

    this.stateService.networkChanged$.subscribe((network) => this.network = network);
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.activatedRoute),
      map(route => {
        while (route.firstChild) { route = route.firstChild; }
        return route;
      }),
      filter(route => route.outlet === 'primary'),
      switchMap(route => route.data),
    ).subscribe(() => {
      this.clearSoft404();
    });
  }

  // Put the network first so a narrow wallet title bar cannot truncate it.
  private readonly testnetLabel = $localize`:@@opcat.testnet:Testnet`;

  setTitle(newTitle: string): void {
    const testnet = this.network === 'testnet';
    const title = testnet ? this.testnetLabel + ' · ' + newTitle : newTitle;
    this.titleService.setTitle(title + ' - ' + (testnet ? 'OP_CAT' : this.getTitle()));
    this.metaService.updateTag({ property: 'og:title', content: title});
    this.metaService.updateTag({ name: 'twitter:title', content: title});
    this.metaService.updateTag({ property: 'og:meta:ready', content: 'ready'});
  }

  resetTitle(): void {
    this.titleService.setTitle(this.getTitle());
    this.metaService.updateTag({ property: 'og:title', content: this.getTitle()});
    this.metaService.updateTag({ name: 'twitter:title', content: this.getTitle()});
    this.metaService.updateTag({ property: 'og:meta:ready', content: 'ready'});
  }

  setEnterpriseTitle(title: string, override: boolean = false): void {
    if (override) {
      this.baseTitle = title;
    } else {
      this.baseTitle = title + ' - ' + this.baseTitle;
    }
    this.resetTitle();
  }

  setDescription(newDescription: string): void {
    this.metaService.updateTag({ name: 'description', content: newDescription});
    this.metaService.updateTag({ name: 'twitter:description', content: newDescription});
    this.metaService.updateTag({ property: 'og:description', content: newDescription});
  }

  resetDescription(): void {
    this.metaService.updateTag({ name: 'description', content: this.getDescription()});
    this.metaService.updateTag({ name: 'twitter:description', content: this.getDescription()});
    this.metaService.updateTag({ property: 'og:description', content: this.getDescription()});
  }

  updateCanonical(path: string): void {
    // The language and mounted network are in the document base, not in the
    // Angular route. A shared link must reopen on this same network.
    const origin = typeof window === 'undefined' ? 'https://' + this.baseDomain : window.location.origin;
    this.canonicalLink?.setAttribute('href', origin + this.location.prepareExternalUrl(path));
  }

  getTitle(): string {
    if (this.network === 'testnet') { return this.testnetLabel + ' · OP_CAT'; }
    if (this.network === 'testnet4') { return this.baseTitle + ' - Bitcoin Testnet4'; }
    if (this.network === 'signet') { return this.baseTitle + ' - Bitcoin Signet'; }
    if (this.network === 'liquid') { return this.baseTitle + ' - Liquid Network'; }
    if (this.network === 'liquidtestnet') { return this.baseTitle + ' - Liquid Testnet'; }
    return this.baseTitle;
  }

  getDescription(): string {
    return this.baseDescription;
  }

  ucfirst(str: string): string {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  clearSoft404(): void {
    window['soft404'] = false;
  }

  logSoft404(): void {
    window['soft404'] = true;
  }
}

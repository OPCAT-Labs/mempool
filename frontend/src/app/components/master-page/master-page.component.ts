import { ChangeDetectorRef, Component, ElementRef, HostListener, inject, Input, ViewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { languageText, matchingLanguages } from './language-menu';
import { opcatLanguages } from '@app/shared/opcat-locale';
import { LanguageService } from '@app/services/language.service';
import { StateService } from '@app/services/state.service';
import { SearchVisibilityService } from '../search-form/search-visibility.service';
import { networkDestination } from '@app/shared/explorer-network';
import { NavigationService } from '@app/services/navigation.service';

@Component({
  selector: 'app-master-page',
  host: { '[class.testnet]': 'state.isAnyTestnet()' },
  templateUrl: './master-page.component.html',
  styleUrls: ['./master-page.component.scss'],
})
export class MasterPageComponent {
  @Input() headerVisible = true;
  @Input() footerVisibleOverride: boolean | null = null;
  @ViewChild('homeLink') homeLink?: ElementRef<HTMLAnchorElement>;
  @ViewChild('menuTrigger') menuTrigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('navigation') navigation?: ElementRef<HTMLElement>;
  menuOpen = false;
  readonly mainnetLabel = $localize`:@@opcat.mainnet:Mainnet`;
  readonly testnetLabel = $localize`:@@opcat.testnet:Testnet`;
  readonly language = this.locale.getLanguage();
  get networkHome(): string {
    return networkDestination(this.state.isAnyTestnet(), this.locale.getLanguageForUrl(), this.state.env.OPCAT_DEFAULT_NETWORK);
  }
  private readonly names = typeof Intl.DisplayNames === 'function'
    ? [this.language, 'en'].map(code => new Intl.DisplayNames(code, { type: 'language' })) : [];
  private readonly allLanguages = opcatLanguages.map(lang => {
    const localName = this.names[0]?.of(lang.code);
    return {
      ...lang,
      translation: localName && languageText(localName) !== languageText(lang.name) ? localName : '',
      aliases: languageText([lang.name, lang.code, localName, this.names[1]?.of(lang.code)].join(' ')),
    };
  });
  languages = this.allLanguages;
  area = '';
  private currentPath = '';

  constructor(
    public state: StateService,
    public visibility: SearchVisibilityService,
    private locale: LanguageService,
    private cd: ChangeDetectorRef,
    router: Router
  ) {
    // Initializes subnet routing and the first-navigation tracker.
    inject(NavigationService);
    this.updateRoute(router.url);
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.updateRoute(event.urlAfterRedirects);
        this.menuOpen = false;
      }
    });
  }

  private updateRoute(url: string): void {
    this.currentPath = url.split(/[?#]/)[0].replace(/^\/(testnet4?|signet)(?=\/|$)/, '');
    const path = this.currentPath.split('/')[1] || '';
    if (/^\/tx\/(test|push)(?:\/|$)/.test(this.currentPath)) {
      this.area = this.currentPath.split('/')[2];
    } else {
      const sections: Record<string, string> = {
        block: 'blocks', cat20: 'tokens', api: 'docs', pushtx: 'push',
      };
      this.area = sections[path] ?? path;
    }
  }

  get home(): boolean {
    return !this.currentPath || this.currentPath === '/';
  }

  get footerVisible(): boolean {
    return this.footerVisibleOverride ?? !/^\/(docs|api)\b/.test(this.currentPath);
  }

  revealMenu(group?: HTMLElement): void {
    // The dropdown moves focus on the same key press that reveals its items.
    this.cd.detectChanges();
    if (!this.menuOpen || !group) { return; }
    // Child items expand inside the scrollable mobile nav. Keep the toggle
    // visible while revealing the last item, without scrolling the page.
    requestAnimationFrame(() => {
      const nav = this.navigation?.nativeElement;
      if (!this.menuOpen || !nav || !nav.contains(group)) { return; }
      const bounds = nav.getBoundingClientRect();
      const box = group.getBoundingClientRect();
      nav.scrollTop += Math.min(box.top - bounds.top, Math.max(0, box.bottom - bounds.bottom + 6));
    });
  }

  backToTop(): void {
    window.scrollTo({ top: 0, behavior: 'instant' });
    this.homeLink?.nativeElement.focus({ preventScroll: true });
  }

  toggleMenu(event: MouseEvent): void {
    this.menuOpen = !this.menuOpen;
    if (this.menuOpen && event.detail === 0) {
      this.cd.detectChanges();
      this.navigation?.nativeElement.querySelector('a')?.focus();
    }
  }

  leaveMenu(event: FocusEvent): void {
    const target = event.relatedTarget as Node;
    if (this.menuOpen && target && !this.navigation?.nativeElement.contains(target)
        && !this.menuTrigger?.nativeElement.contains(target)) {
      this.closeMenu();
    }
  }

  @HostListener('focusin', ['$event'])
  onFocusChange(event: FocusEvent): void {
    const target = event.target as Node;
    if (this.menuOpen && !this.navigation?.nativeElement.contains(target)
        && !this.menuTrigger?.nativeElement.contains(target)) {
      this.closeMenu();
    }
  }

  @HostListener('window:resize')
  onResize(): void {
    if (this.menuOpen && window.matchMedia('(min-width:981px)').matches) {
      this.closeMenu();
    }
  }

  dismissMenu(): void {
    this.closeMenu();
    this.menuTrigger?.nativeElement.focus();
  }

  @HostListener('document:keydown.escape')
  escapeMenu(): void {
    // The inner dropdown handles the first Escape and restores its trigger.
    if (this.menuOpen && !this.navigation?.nativeElement.querySelector('.dropdown-menu.show')) {
      this.dismissMenu();
    }
  }

  closeMenu(): void {
    this.menuOpen = false;
  }

  filterLanguages(input: HTMLInputElement, reset = false): void {
    if (reset) {
      input.value = '';
    }
    this.languages = matchingLanguages(this.allLanguages, input.value);
    input.closest('.languages').scrollTop = 0;
  }

  clearLanguageFilter(input: HTMLInputElement): void {
    this.filterLanguages(input, true);
    input.focus();
  }

  languageKey(event: KeyboardEvent, input: HTMLInputElement): void {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) { return; }
    const menu = input.closest('.languages');
    const first = menu.querySelector<HTMLButtonElement>('button.dropdown-item');
    if (event.target === input) {
      if (event.key === 'Escape' && input.value) {
        this.clearLanguageFilter(input);
      } else if (event.key === 'Enter' && this.languages.length === 1) {
        first?.click();
      } else if (event.key === 'ArrowDown') {
        first?.focus();
      } else if (event.key === 'ArrowUp') {
        menu.querySelector<HTMLButtonElement>('button.dropdown-item:last-child')?.focus();
      } else {
        return;
      }
    } else if (event.key === 'ArrowUp' && event.target === first) {
      input.focus();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  changeLanguage(code: string): void {
    this.locale.setLanguage(code);
    if (this.language === code) {
      return;
    }
    const path = this.locale.stripLanguageFromUrl(window.location.pathname);
    const url = new URL(location.href);
    url.pathname = (code === 'en' ? '' : '/' + code) + path;
    if (url.searchParams.has('lang') || code === 'en') { url.searchParams.set('lang', code); }
    window.location.assign(url.href);
  }
}

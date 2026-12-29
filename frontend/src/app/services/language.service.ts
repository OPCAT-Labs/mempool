import { DOCUMENT, getLocaleId } from '@angular/common';
import { LOCALE_ID, Inject, Injectable } from '@angular/core';
import { languages } from '@app/app.constants';

@Injectable({
  providedIn: 'root'
})
export class LanguageService {
  private language = 'en';
  private languages = languages;
  constructor(
    @Inject(DOCUMENT) private document: Document,
    @Inject(LOCALE_ID) private locale: string,
  ) {
    this.language = getLocaleId(this.locale).substring(0, 2);
  }

  getLanguage(): string {
    return this.language;
  }

  stripLanguageFromUrl(urlPath: string): string {
    const path = urlPath || this.document.location.pathname;
    const prefix = path.split('/')[1];
    const tail = this.languages.some(lang => lang.code === prefix) ? path.slice(prefix.length + 1) : path;
    // Keep language changes on this origin, including slashless bookmarks.
    return '/' + tail.replace(/^\/+/, '');
  }

  getLanguageForUrl(): string {
    return this.language === 'en' ? '' : '/' + this.language;
  }

  setLanguage(language: string): void {
    try {
      window.OpCatLanguage?.save(language);
      document.cookie = `lang=${language}; expires=Thu, 18 Dec 2050 12:00:00 UTC; path=/`;
    } catch (e) {
      // The locale in the URL still works when cookies are disabled.
    }
  }
}

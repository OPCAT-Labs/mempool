import { enableProdMode } from '@angular/core';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';

import { AppModule } from './app/app.module';
import { selectExplorerLocale } from './app/shared/opcat-locale';
import { environment } from './environments/environment';

if (environment.production) {
  enableProdMode();
}

document.addEventListener('DOMContentLoaded', () => {
  if (selectExplorerLocale()) { return; }
  platformBrowserDynamic().bootstrapModule(AppModule)
  .catch(err => console.error(err));
});

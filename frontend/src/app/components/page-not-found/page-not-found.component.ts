import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SeoService } from '@app/services/seo.service';

@Component({
  selector: 'app-page-not-found',
  standalone: true,
  imports: [RouterLink],
  template: `
    <main>
      <a routerLink="/" class="brand"><img src="/resources/opcat/a9f/Explorer-Primary-on-dark.svg" alt="OP_CAT Explorer" width="200" height="36"></a>
      <section>
        <img data-d17="lost" src="/resources/opcat/mascot/lost.svg" width="240" height="96" alt="">
        <h1>404</h1>
        <p>Page not found</p>
        <a routerLink="/" class="home" i18n>Overview</a>
      </section>
    </main>
  `,
  styles: [`
    main { min-height: 100vh; min-height: 100dvh; background: #0a1020; color: #f6f8ff; display: flex; flex-direction: column; align-items: center; padding: 28px 16px; }
    section { margin: auto; padding: 24px 0 8vh; text-align: center; }
    h1 { color: #f6f8ff; font-size: clamp(54px, 10vw, 82px); letter-spacing: -.055em; font-weight: 720; line-height: 1; }
    p { color: #b6c9ef; font-size: 19px; margin: 10px auto 24px; }
    .home { display: inline-block; border-radius: 9px; background: #2456dc; padding: 12px 24px; color: white; font-weight: 600; }
    .home:hover { background: #3165ea; }
  `]
})
export class PageNotFoundComponent {
  constructor(seo: SeoService) {
    seo.setTitle('404');
    seo.logSoft404();
  }
}

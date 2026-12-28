import { DestroyRef, Injectable, signal } from '@angular/core';

@Injectable({providedIn: 'root'})
export class SearchVisibilityService {
  readonly aboveViewport = signal(false);

  watch(element: HTMLElement, destroyRef: DestroyRef): void {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    // Observe only the homepage search. The compact form already lives in the sticky header.
    const observer = new IntersectionObserver(([entry]) => {
      this.aboveViewport.set(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    }, { rootMargin: '-68px 0px 0px' });
    observer.observe(element);
    destroyRef.onDestroy(() => {
      observer.disconnect();
      this.aboveViewport.set(false);
    });
  }
}

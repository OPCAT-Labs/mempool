import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';

// A shared transaction link opens the same contract details on phones and desktops.
// Keep the compact tracker available for explicit status links.
export const TrackerGuard: CanMatchFn = (_route, segments) => {
  const mode = inject(Router).getCurrentNavigation()?.extractedUrl.queryParams?.mode;
  return mode === 'status' && window.innerWidth < 768 && segments.length === 2 &&
    !['push', 'test', 'preview'].includes(segments[1].path);
};

import { Injectable } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';

@Injectable({
  providedIn: 'root'
})
export class StorageService {
  constructor(private router: Router, private route: ActivatedRoute) {
    // Each chart validates its URL fragment. Opening a chart without a
    // fragment must not clear the saved range or change another chart's range.
    if (!this.getValue('graphWindowPreference')) {
      this.setValue('graphWindowPreference', '2h');
    }
    if (!this.getValue('miningWindowPreference')) {
      this.setValue('miningWindowPreference', '1w');
    }
  }

  getValue(key: string): string {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      console.log(e);
      return '';
    }
  }

  setValue(key: string, value: any): void {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      console.log(e);
    }
  }

  removeItem(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch (e) {
      console.log(e);
    }
  }

  getAuth(): any | null {
    try {
      return JSON.parse(localStorage.getItem('auth'));
    } catch(e) {
      return null;
    }
  }
}

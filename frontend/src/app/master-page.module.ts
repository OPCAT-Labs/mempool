import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  Routes,
  RouterModule,
  ActivatedRouteSnapshot,
  RouterStateSnapshot,
  UrlTree,
  createUrlTreeFromSnapshot,
} from '@angular/router';
import { MasterPageComponent } from '@components/master-page/master-page.component';
import { SharedModule } from '@app/shared/shared.module';

import { StartComponent } from '@components/start/start.component';
import { PushTransactionComponent } from '@components/push-transaction/push-transaction.component';
import { TestTransactionsComponent } from '@components/test-transactions/test-transactions.component';
import { CalculatorComponent } from '@components/calculator/calculator.component';
import { BlocksList } from '@components/blocks-list/blocks-list.component';
import { RbfList } from '@components/rbf-list/rbf-list.component';
import { StratumList } from '@components/stratum/stratum-list/stratum-list.component';
import { ServerHealthComponent } from '@components/server-health/server-health.component';
import { ServerStatusComponent } from '@components/server-health/server-status.component';
import { FaucetComponent } from '@components/faucet/faucet.component';

const browserWindow = window || {};
// @ts-ignore
const browserWindowEnv = browserWindow.__env || {};

const routes: Routes = [
  {
    path: '',
    component: MasterPageComponent,
    children: [
      // The explorer has no chart dependencies. Leave custom builds on their own dashboard.
      ...(!browserWindowEnv?.customize ? [{
        path: '',
        pathMatch: 'full' as const,
        loadComponent: () => import('@app/dashboard/explorer.component').then(m => m.ExplorerComponent),
      }] : []),
      {
        path: 'mining/blocks',
        redirectTo: 'blocks',
        pathMatch: 'full',
      },
      {
        path: 'tx/push',
        component: PushTransactionComponent,
      },
      {
        path: 'pushtx',
        component: PushTransactionComponent,
      },
      {
        path: 'tx/test',
        component: TestTransactionsComponent,
      },
      {
        path: 'about',
        loadChildren: () =>
          import('@components/about/about.module').then((m) => m.AboutModule),
      },
      {
        path: 'blocks/:page',
        component: BlocksList,
      },
      {
        path: 'blocks',
        redirectTo: 'blocks/1',
      },
      {
        path: 'rbf',
        component: RbfList,
      },
      ...(browserWindowEnv.STRATUM_ENABLED
        ? [
            {
              path: 'stratum',
              component: StartComponent,
              children: [
                {
                  path: '',
                  component: StratumList,
                },
              ],
            },
          ]
        : []),
      {
        path: 'terms-of-service',
        loadChildren: () =>
          import('@components/terms-of-service/terms-of-service.module').then(
            (m) => m.TermsOfServiceModule
          ),
      },
      {
        path: 'privacy-policy',
        loadChildren: () =>
          import('@components/privacy-policy/privacy-policy.module').then(
            (m) => m.PrivacyPolicyModule
          ),
      },
      {
        path: 'trademark-policy',
        loadChildren: () =>
          import('@components/trademark-policy/trademark-policy.module').then(
            (m) => m.TrademarkModule
          ),
      },
      {
        path: 'tx',
        data: { networkSpecific: true },
        loadChildren: () =>
          import('@components/transaction/transaction.module').then(
            (m) => m.TransactionModule
          ),
      },
      {
        path: 'block',
        data: { networkSpecific: true },
        loadChildren: () =>
          import('@components/block/block.module').then((m) => m.BlockModule),
      },
      {
        // Keep shared collection paths on this network and retain any NFT selection.
        path: 'collections/:id',
        pathMatch: 'full',
        children: [],
        canActivate: [(route: ActivatedRouteSnapshot): UrlTree => createUrlTreeFromSnapshot(
          route, ['..'], { ...route.queryParams, id: route.url[1].path }, route.fragment
        )],
      },
      ...['tokens', 'collections'].map(path => ({
        path,
        loadComponent: () =>
          import('@components/native-assets/native-assets.component').then(m => m.NativeAssetsComponent),
      })),
      {
        path: 'cat20',
        data: { networkSpecific: true },
        loadChildren: () =>
          import('@components/cat20-token/cat20-token.module').then(
            (m) => m.Cat20TokenModule
          ),
      },
      {
        path: 'docs',
        loadChildren: () =>
          import('@app/docs/docs.module').then((m) => m.DocsModule),
      },
      {
        path: 'api',
        loadChildren: () =>
          import('@app/docs/docs.module').then((m) => m.DocsModule),
      },
      {
        path: 'lightning',
        loadChildren: () =>
          import('@app/lightning/lightning.module').then(
            (m) => m.LightningModule
          ),
        data: {
          preload: browserWindowEnv && browserWindowEnv.LIGHTNING === true,
          networks: ['bitcoin'],
        },
      },
      {
        path: 'tools/calculator',
        component: CalculatorComponent,
      },
    ],
  },
];

if (window['__env']?.OFFICIAL_MEMPOOL_SPACE) {
  routes[0].children.push({
    path: 'monitoring',
    data: { networks: ['bitcoin', 'liquid'] },
    component: ServerHealthComponent,
  });
  routes[0].children.push({
    path: 'nodes',
    data: { networks: ['bitcoin', 'liquid'] },
    component: ServerStatusComponent,
  });
  if (window['isMempoolSpaceBuild']) {
    routes[0].children.push({
      path: 'faucet',
      canActivate: [
        (route: ActivatedRouteSnapshot, state: RouterStateSnapshot) => {
          return state.url.startsWith('/testnet4/');
        },
      ],
      component: StartComponent,
      data: { networkSpecific: true },
      children: [
        {
          path: '',
          data: { networks: ['bitcoin'] },
          component: FaucetComponent,
        },
      ],
    });
  }
}

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class MasterPageRoutingModule {}

@NgModule({
  imports: [CommonModule, MasterPageRoutingModule, SharedModule],
  declarations: [MasterPageComponent],
  exports: [MasterPageComponent],
})
export class MasterPageModule {}

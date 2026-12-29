import { BlockFocusComponent } from './block-focus.component';
import { BlockLensComponent } from '@app/dashboard/block-lens.component';
import { BlockVisualizationComponent } from '@app/dashboard/block-visualization.component';
import { BlockFrameComponent } from './block-frame.component';
import { BlockDataComponent } from './block-data.component';
import { SpendRunsComponent } from './spend-runs.component';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Routes, RouterModule } from '@angular/router';
import { BlockComponent } from '@components/block/block.component';
import { BlockTransactionsComponent } from '@components/block/block-transactions.component';
import { SharedModule } from '@app/shared/shared.module';

const routes: Routes = [
  {
    path: ':id',
    component: BlockComponent,
    data: {
      ogImage: true
    }
  }
];

@NgModule({
  imports: [
    RouterModule.forChild(routes)
  ],
  exports: [
    RouterModule
  ]
})
export class BlockRoutingModule { }

@NgModule({
  imports: [
    CommonModule,
    BlockRoutingModule,
    SharedModule,
    BlockLensComponent,
    BlockVisualizationComponent,
  ],
  declarations: [
    BlockComponent,
    BlockTransactionsComponent,
    BlockFocusComponent,
    SpendRunsComponent,
    BlockDataComponent,
    BlockFrameComponent,
  ]
})
export class BlockModule { }







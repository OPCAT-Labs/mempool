import { HolderWatchComponent } from './holder-watch.component';
import { OutputSpendComponent } from '../native-assets/output-spend.component';
import { TokenFoldComponent } from './token-fold.component';
import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Cat20TokenRoutingModule } from './cat20-token-routing.module';
import { Cat20TokenComponent } from './cat20-token.component';
import { SharedModule } from '@app/shared/shared.module';

@NgModule({
  declarations: [
    TokenFoldComponent,
    HolderWatchComponent,
    Cat20TokenComponent
  ],
  imports: [
    CommonModule,
    OutputSpendComponent,
    Cat20TokenRoutingModule,
    SharedModule
  ],
  exports: [
    Cat20TokenComponent
  ]
})
export class Cat20TokenModule { }

import { ChangeDetectorRef, Pipe, PipeTransform } from '@angular/core';
import { CatService } from '@app/services/cat.service';
import { StateService } from '@app/services/state.service';

@Pipe({
  name: 'catOwnerAddress',
  pure: false,
})
export class CatOwnerAddressPipe implements PipeTransform {
  private requestedOwner: string;
  private lastOwner: string;
  private lastNetwork: string;
  private lastAddress: string;

  constructor(
    private state: StateService,
    private cat: CatService,
    private cd: ChangeDetectorRef,
  ) {}

  transform(owner: string): string {
    if (!owner) {
      return '';
    }

    // The holders tab can render before any transaction has been decoded.
    // Wait for the same SDK instead of linking the raw P2PKH script as an address.
    const runtime = this.cat.runtime;
    if (!runtime) {
      if (this.requestedOwner !== owner) {
        this.requestedOwner = owner;
        this.lastAddress = '';
        this.cat.loadRuntime().then(() => this.cd.markForCheck(), () => {
          if (this.requestedOwner === owner) {
            this.lastAddress = owner;
          }
          this.cd.markForCheck();
        });
      }
      return this.lastAddress || '';
    }

    const network = this.state.network;
    if (this.lastOwner !== owner || this.lastNetwork !== network) {
      this.lastOwner = owner;
      this.lastNetwork = network;
      this.lastAddress = owner;
      try {
        const chain = network === '' || network === 'mainnet' ? 'opcat-mainnet' : 'opcat-testnet';
        const address = runtime.Script.fromHex(owner).toAddress(runtime.fromSupportedNetwork(chain));
        this.lastAddress = address?.toString() || owner;
      } catch {
        // Non-address contract scripts retain their original representation.
      }
    }
    return this.lastAddress;
  }
}

// Smoke tests for the OP_CAT explorer frontend (R3700 redesign).
//
// Served by preview-opcat.cjs: the production locale build, with read-only
// GET/WebSocket proxying to the public mempool.opcatlabs.io and
// testnet.opcatlabs.io APIs. Assertions use a fixed historical block and its
// coinbase transaction, so they don't depend on the current tip.
const BLOCK_HEIGHT = 457000;
const BLOCK_HASH = '084ecfd939d9688b4e32865892d40ac68d1c19cf18263c4e50ff8419da7f27d4';
const COINBASE_TXID = 'dc73b75ab2033511aaa30f5f1fa20f73dd6252b0a852b899ad51b9f52ddd339f';

describe('OP_CAT explorer smoke', () => {
  beforeEach(() => {
    // Served by server-simple.js in production; not by the public APIs.
    cy.intercept('GET', '/api/v1/btc-reference/pools/24h', { fixture: 'opcat_btc_reference.json' });
  });

  it('loads the mainnet home page in Chinese', () => {
    cy.visit('/zh/');
    cy.document().its('documentElement.lang').should('eq', 'zh');
    cy.get('app-explorer').should('exist');
    cy.get('h1').should('contain.text', 'OP_CAT');
    cy.get('app-search-form input.form-control').should('be.visible');
    cy.get('a[href^="/zh/block/"]', { timeout: 20000 }).should('have.length.at.least', 3);
  });

  it('searches for a block height and opens the block', () => {
    cy.visit('/zh/');
    cy.get('app-search-form input.form-control').type(`${BLOCK_HEIGHT}{enter}`);
    cy.location('pathname', { timeout: 20000 }).should('match', /^\/zh\/block\//);
    cy.get('app-block h1', { timeout: 20000 }).should('contain.text', `#${BLOCK_HEIGHT}`);
  });

  it('shows block details', () => {
    cy.visit(`/zh/block/${BLOCK_HASH}`);
    cy.get('app-block h1', { timeout: 20000 }).should('contain.text', `#${BLOCK_HEIGHT}`);
    cy.get('app-block').should('contain.text', BLOCK_HASH);
    cy.get(`app-block-transactions a[href*="/tx/${COINBASE_TXID}"]`, { timeout: 20000 }).should('exist');
  });

  it('shows transaction details', () => {
    cy.visit(`/zh/tx/${COINBASE_TXID}`);
    cy.get('app-transaction', { timeout: 20000 }).should('exist');
    cy.get('body', { timeout: 20000 }).should('contain.text', COINBASE_TXID.slice(0, 12));
    cy.get(`a[href*="/block/${BLOCK_HASH}"], a[href*="/block/${BLOCK_HEIGHT}"]`, { timeout: 20000 }).should('exist');
  });

  it('switches language to English and to Arabic (RTL)', () => {
    cy.visit('/zh/');
    cy.get('button.dropdown-toggle.lang').click();
    cy.contains('button.dropdown-item', 'English').click();
    cy.document({ timeout: 20000 }).its('documentElement.lang').should('match', /^en/);
    cy.get('h1').should('contain.text', 'OP_CAT');

    cy.get('button.dropdown-toggle.lang').click();
    cy.contains('button.dropdown-item', 'العربية').click();
    cy.location('pathname', { timeout: 20000 }).should('match', /^\/ar\//);
    cy.document().its('documentElement.lang').should('eq', 'ar');
    cy.document().its('documentElement.dir').should('eq', 'rtl');
    cy.get('app-explorer').should('exist');
  });

  it('switches from mainnet to testnet', () => {
    cy.visit('/zh/');
    cy.get('button.dropdown-toggle.network').click();
    cy.get('a.dropdown-item[href="/zh/testnet/"]').click();
    cy.location('pathname', { timeout: 20000 }).should('eq', '/zh/testnet/');
    cy.get('app-explorer').should('exist');
    cy.get('a[href^="/zh/testnet/block/"]', { timeout: 20000 }).should('have.length.at.least', 3);
  });
});

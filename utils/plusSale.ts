/**
 * Whether Plus can be bought in this build: a Stripe price is configured for it.
 *
 * Read from the build environment, not from services/entitlements, so the answer is the
 * same everywhere and a test that mocks the entitlements module does not break it. While
 * this is false, every Plus control reads "Coming soon" rather than offering a purchase.
 */
export const isPlusOnSale = (): boolean =>
  Boolean(
    import.meta.env.VITE_STRIPE_PLUS_MONTHLY_PRICE_ID ||
    import.meta.env.VITE_STRIPE_PLUS_YEARLY_PRICE_ID
  );

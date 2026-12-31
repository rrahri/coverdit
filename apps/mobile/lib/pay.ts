import type { CreateGiftResponse } from "@coverdit/shared";
import {
  PlatformPay,
  PlatformPayError,
  confirmPlatformPayPayment,
  initPaymentSheet,
  initStripe,
  isPlatformPaySupported,
  presentPaymentSheet,
} from "@stripe/stripe-react-native";

const MERCHANT_ID = "merchant.com.coverdit.app";
const NAME = "Coverdit";
const RETURN_URL = "coverdit://stripe-redirect";

const isTest = (key: string) => key.startsWith("pk_test_");

// Gets Stripe ready and says whether this phone can show Apple Pay or Google Pay.
export async function preparePayments(key: string): Promise<boolean> {
  await initStripe({
    publishableKey: key,
    merchantIdentifier: MERCHANT_ID,
    urlScheme: "coverdit",
  });
  return isPlatformPaySupported({ googlePay: { testEnv: isTest(key) } });
}

const amount = (cents: number) => (cents / 100).toFixed(2);

// The rows on the Apple Pay sheet. They come from the API's answer, which is also what
// Stripe will charge, so the sheet can never show a different total.
export function applePayRows(
  gift: Pick<
    CreateGiftResponse,
    "giftCents" | "tipCents" | "feeCents" | "totalCents"
  >,
): PlatformPay.CartSummaryItem[] {
  const row = (label: string, cents: number) => ({
    label,
    amount: amount(cents),
    paymentType: PlatformPay.PaymentType.Immediate as const,
  });
  return [
    row("Gift", gift.giftCents),
    ...(gift.tipCents ? [row("Help run Coverdit", gift.tipCents)] : []),
    ...(gift.feeCents ? [row("Processing fee", gift.feeCents)] : []),
    // Apple shows the last row as "Pay Coverdit" with the total.
    row(NAME, gift.totalCents),
  ];
}

export type PayResult = "paid" | "canceled";

export async function payWithWallet(
  gift: CreateGiftResponse,
  key: string,
): Promise<PayResult> {
  const { error } = await confirmPlatformPayPayment(gift.clientSecret, {
    applePay: {
      merchantCountryCode: "US",
      currencyCode: "USD",
      cartItems: applePayRows(gift),
    },
    googlePay: {
      testEnv: isTest(key),
      merchantName: NAME,
      merchantCountryCode: "US",
      currencyCode: "USD",
    },
  });
  if (!error) return "paid";
  if (error.code === PlatformPayError.Canceled) return "canceled";
  throw new Error(error.localizedMessage ?? error.message);
}

export async function payWithCard(
  gift: CreateGiftResponse,
): Promise<PayResult> {
  const { error: setup } = await initPaymentSheet({
    paymentIntentClientSecret: gift.clientSecret,
    merchantDisplayName: NAME,
    returnURL: RETURN_URL,
  });
  if (setup) throw new Error(setup.localizedMessage ?? setup.message);
  const { error } = await presentPaymentSheet();
  if (!error) return "paid";
  if (error.code === "Canceled") return "canceled";
  throw new Error(error.localizedMessage ?? error.message);
}

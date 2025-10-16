const listeners = new Set();

const IAPResponseCode = {
  OK: 0,
  USER_CANCELED: 1,
  ERROR: 2,
  DEFERRED: 3,
};

const InAppPurchaseState = {
  PURCHASING: 0,
  PURCHASED: 1,
  FAILED: 2,
  DEFERRED: 3,
  RESTORED: 4,
};

function warn(method) {
  console.warn(`[@amharicflow/iap-stub] ${method} called but expo-in-app-purchases is not installed.`);
}

export const __isStub = true;
export { IAPResponseCode, InAppPurchaseState };

export async function connectAsync() {
  warn('connectAsync');
  return { responseCode: IAPResponseCode.OK };
}

export function setPurchaseListener(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function finishTransactionAsync() {
  warn('finishTransactionAsync');
  return true;
}

export async function getProductsAsync() {
  warn('getProductsAsync');
  return { responseCode: IAPResponseCode.OK, results: [] };
}

export async function purchaseItemAsync() {
  const error = new Error('In-app purchases are not available in this environment.');
  error.code = 'UNAVAILABLE';
  warn('purchaseItemAsync');
  throw error;
}

export async function getPurchaseHistoryAsync() {
  warn('getPurchaseHistoryAsync');
  return { responseCode: IAPResponseCode.OK, results: [] };
}

export async function getBillingResponseCodeAsync() {
  warn('getBillingResponseCodeAsync');
  return IAPResponseCode.ERROR;
}

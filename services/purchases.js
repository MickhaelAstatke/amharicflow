import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as InAppPurchases from 'expo-in-app-purchases';
import { analytics } from './analytics';

const PRODUCT_IDS = (process.env?.EXPO_PUBLIC_IAP_PRODUCT_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
const PRODUCT_ID_SET = new Set(PRODUCT_IDS);
const VERIFY_ENDPOINT =
  process.env?.EXPO_PUBLIC_IAP_VERIFY_URL || process.env?.IAP_VERIFY_URL || process.env?.EXPO_PUBLIC_PURCHASE_VERIFY_URL || '';

const purchaseListeners = new Set();
let connected = false;
const iapSupported = !InAppPurchases?.__isStub;

function matchesConfiguredProduct(purchase) {
  if (!purchase) return false;
  if (!PRODUCT_ID_SET.size) return true;
  return PRODUCT_ID_SET.has(purchase.productId);
}

async function ensureConnection() {
  if (connected) return true;
  if (!iapSupported) {
    console.warn('[iap] In-app purchases module is unavailable in this environment.');
    return false;
  }
  try {
    await InAppPurchases.connectAsync();
    connected = true;
    return true;
  } catch (error) {
    console.warn('[iap] Failed to connect', error);
    return false;
  }
}

function notify(event) {
  purchaseListeners.forEach((listener) => listener(event));
}

if (iapSupported) {
  InAppPurchases.setPurchaseListener(({ responseCode, results, errorCode }) => {
    if (responseCode === InAppPurchases.IAPResponseCode.OK) {
      results?.forEach((purchase) => {
        if (!purchase.acknowledged) {
          InAppPurchases.finishTransactionAsync(purchase, false).catch((err) => console.warn('[iap] finish failed', err));
        }
        analytics.track('purchase_completed', { productId: purchase.productId, orderId: purchase.orderId });
        notify({ type: 'purchase', purchase });
      });
    } else if (responseCode === InAppPurchases.IAPResponseCode.USER_CANCELED) {
      analytics.track('purchase_cancelled', {});
      notify({ type: 'cancelled' });
    } else {
      analytics.track('purchase_error', { code: errorCode });
      notify({ type: 'error', errorCode });
    }
  });
}

function isPurchaseCancelled(purchase) {
  const {
    cancellationDate,
    cancellationReason,
    revokedTime,
    revocationTime,
    revocationDate,
    revocationDateMs,
    revoked,
    refunded,
    isRefundedIOS,
  } = purchase || {};
  return Boolean(
    cancellationDate ||
      cancellationReason ||
      revokedTime ||
      revocationTime ||
      revocationDate ||
      revocationDateMs ||
      revoked ||
      refunded ||
      isRefundedIOS,
  );
}

function normaliseExpiryValue(value) {
  if (value == null) return null;
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (Number.isFinite(numeric)) {
    if (numeric === 0) return null;
    return numeric > 1e12 ? numeric : numeric * 1000;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getExpirationTimestamp(purchase) {
  const { expirationTime, expiresDateMs, expiresDate, expirationDate, expirationDateMs } = purchase || {};
  const candidates = [expirationTime, expiresDateMs, expiresDate, expirationDate, expirationDateMs]
    .map(normaliseExpiryValue)
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!candidates.length) return null;
  return Math.max(...candidates);
}

function isPurchasePending(purchase) {
  if (!purchase) return false;
  const { pending, isPending, purchaseState, purchaseStateAndroid, transactionState, transactionStateIOS, status } = purchase;
  if (pending || isPending) return true;
  const pendingStrings = ['PENDING', 'DEFERRED'];
  if (typeof status === 'string' && pendingStrings.includes(status.toUpperCase())) return true;
  const stringState = (transactionState || transactionStateIOS || '').toString().toUpperCase();
  if (pendingStrings.includes(stringState)) return true;
  if (typeof purchaseState === 'number' && InAppPurchases?.InAppPurchaseState) {
    if (purchaseState === InAppPurchases.InAppPurchaseState.PENDING) return true;
  }
  if (typeof purchaseStateAndroid === 'number') {
    if (purchaseStateAndroid === 2) return true;
    if (purchaseStateAndroid === 1) return false;
  }
  const stringPurchaseState = purchaseStateAndroid?.toString?.().toUpperCase?.();
  if (typeof stringPurchaseState === 'string' && pendingStrings.includes(stringPurchaseState)) return true;
  return false;
}

function isPurchaseLocallyActive(purchase) {
  if (!purchase || !matchesConfiguredProduct(purchase)) return false;
  if (isPurchaseCancelled(purchase)) return false;
  if (isPurchasePending(purchase)) return false;

  const {
    purchaseState,
    purchaseStateAndroid,
    transactionState,
    transactionStateIOS,
    acknowledged,
    isAcknowledgedAndroid,
    autoRenewing,
    autoRenewingAndroid,
    verified,
  } = purchase;

  if (typeof verified === 'boolean' && !verified) {
    return false;
  }

  if (typeof purchaseState === 'number' && InAppPurchases?.InAppPurchaseState) {
    if (
      purchaseState !== InAppPurchases.InAppPurchaseState.PURCHASED &&
      purchaseState !== InAppPurchases.InAppPurchaseState.RESTORED
    ) {
      return false;
    }
  }

  if (typeof purchaseStateAndroid === 'number' && purchaseStateAndroid !== 0) {
    return false;
  }

  const txState = (transactionState || transactionStateIOS || '').toString().toUpperCase();
  if (txState) {
    const validStates = ['PURCHASED', 'RESTORED'];
    const invalidStates = ['FAILED', 'CANCELLED', 'CANCELED', 'REFUNDED'];
    if (invalidStates.includes(txState)) return false;
    if (!validStates.includes(txState)) return false;
  }

  const expiry = getExpirationTimestamp(purchase);
  if (expiry) {
    if (expiry <= Date.now()) {
      return false;
    }
    return true;
  }

  const renewing =
    typeof autoRenewing === 'boolean' ? autoRenewing : typeof autoRenewingAndroid === 'boolean' ? autoRenewingAndroid : null;
  if (renewing != null) {
    return renewing || acknowledged || isAcknowledgedAndroid;
  }

  return Boolean(acknowledged || isAcknowledgedAndroid);
}

async function verifyPurchase(purchase) {
  if (!purchase || !matchesConfiguredProduct(purchase)) {
    return false;
  }
  const locallyActive = isPurchaseLocallyActive(purchase);
  if (!VERIFY_ENDPOINT || typeof fetch !== 'function') {
    return locallyActive;
  }
  try {
    const response = await fetch(VERIFY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform: Platform.OS || purchase?.platform || 'unknown',
        productId: purchase.productId,
        purchaseToken: purchase.purchaseToken || purchase.originalPurchaseToken,
        transactionId: purchase.orderId || purchase.transactionId,
        receipt: purchase.transactionReceipt || purchase.originalJson,
      }),
    });
    if (!response.ok) {
      throw new Error(`verify responded ${response.status}`);
    }
    const payload = await response.json();
    if (typeof payload?.valid === 'boolean') {
      return payload.valid && locallyActive;
    }
    if (typeof payload?.active === 'boolean') {
      return payload.active && locallyActive;
    }
    if (typeof payload?.entitlementActive === 'boolean') {
      return payload.entitlementActive && locallyActive;
    }
    return locallyActive;
  } catch (error) {
    console.warn('[iap] verify failed', error);
    return locallyActive;
  }
}

export function usePurchases() {
  const [status, setStatus] = useState('idle');
  const [entitlementActive, setEntitlementActive] = useState(false);
  const [products, setProducts] = useState([]);
  const listenerRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    if (!iapSupported) {
      setStatus('unavailable');
      return () => {
        mounted = false;
      };
    }
    (async () => {
      const ok = await ensureConnection();
      if (!mounted || !ok) return;
      setStatus('connected');
      if (!PRODUCT_IDS.length) return;
      try {
        const items = await InAppPurchases.getProductsAsync(PRODUCT_IDS);
        if (!mounted) return;
        setProducts(items?.results || []);
      } catch (error) {
        console.warn('[iap] getProducts failed', error);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!iapSupported) return undefined;
    let cancelled = false;
    const listener = (event) => {
      if (event.type === 'purchase') {
        const { purchase } = event;
        if (!matchesConfiguredProduct(purchase)) {
          setStatus('idle');
          return;
        }
        setStatus('verifying');
        verifyPurchase(purchase)
          .then((valid) => {
            if (cancelled) return;
            setEntitlementActive(valid);
            setStatus(valid ? 'purchased' : 'invalid');
            if (!valid) {
              analytics.track('purchase_invalidated', { productId: purchase?.productId, orderId: purchase?.orderId });
            }
          })
          .catch((error) => {
            console.warn('[iap] verify error', error);
            if (cancelled) return;
            setEntitlementActive(false);
            setStatus('error');
          });
      } else if (event.type === 'cancelled') {
        setStatus('idle');
      } else if (event.type === 'error') {
        setStatus('error');
      } else if (event.type === 'restore_empty') {
        setEntitlementActive(false);
        setStatus('idle');
      }
    };
    purchaseListeners.add(listener);
    listenerRef.current = listener;
    return () => {
      cancelled = true;
      if (listenerRef.current) purchaseListeners.delete(listenerRef.current);
    };
  }, []);

  const purchasePremium = useCallback(async () => {
    if (!iapSupported) {
      throw new Error('In-app purchases are not available in this build.');
    }
    if (!PRODUCT_IDS.length) {
      throw new Error('No product identifiers configured');
    }
    setStatus('purchasing');
    await ensureConnection();
    await InAppPurchases.purchaseItemAsync(PRODUCT_IDS[0]);
  }, []);

  const restorePurchases = useCallback(async () => {
    if (!iapSupported) {
      setStatus('unavailable');
      setEntitlementActive(false);
      analytics.track('purchase_restore_attempted', { restored: false, reason: 'unavailable' });
      return false;
    }
    setStatus('restoring');
    await ensureConnection();
    try {
      const { results } = await InAppPurchases.getPurchaseHistoryAsync();
      const qualifying = (results || []).filter((result) => matchesConfiguredProduct(result));
      const verificationResults = await Promise.all(qualifying.map((purchase) => verifyPurchase(purchase)));
      const activePurchases = qualifying.filter((_, index) => verificationResults[index]);
      const hasActive = activePurchases.length > 0;
      setEntitlementActive(hasActive);
      setStatus(hasActive ? 'restored' : 'idle');
      analytics.track('purchase_restore_attempted', {
        restored: hasActive,
        totalPurchases: qualifying.length,
        activePurchases: activePurchases.length,
      });
      if (!hasActive) {
        notify({ type: 'restore_empty' });
      } else {
        activePurchases.forEach((purchase) => {
          analytics.track('purchase_verified', { productId: purchase?.productId, orderId: purchase?.orderId });
        });
      }
      return hasActive;
    } catch (error) {
      console.warn('[iap] restore failed', error);
      setStatus('error');
      analytics.track('purchase_restore_attempted', { restored: false, error: error.message });
      throw error;
    }
  }, []);

  return useMemo(() => ({
    status,
    entitlementActive,
    products,
    purchasePremium,
    restorePurchases,
  }), [entitlementActive, products, purchasePremium, restorePurchases, status]);
}

export default usePurchases;

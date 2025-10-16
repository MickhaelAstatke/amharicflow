import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as InAppPurchases from 'expo-in-app-purchases';
import { analytics } from './analytics';

const PRODUCT_IDS = (process.env?.EXPO_PUBLIC_IAP_PRODUCT_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);

const purchaseListeners = new Set();
let connected = false;
const iapSupported = !InAppPurchases?.__isStub;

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

function isPurchaseActive(purchase) {
  if (!purchase) return false;
  const { purchaseState, acknowledged, autoRenewing, expirationTime, expiresDateMs, expiresDate, isAcknowledgedAndroid } = purchase;
  if (typeof purchaseState === 'number' && InAppPurchases?.InAppPurchaseState) {
    if (purchaseState !== InAppPurchases.InAppPurchaseState.PURCHASED && purchaseState !== InAppPurchases.InAppPurchaseState.RESTORED) {
      return false;
    }
  }

  const expiryCandidates = [expirationTime, expiresDateMs, expiresDate].filter(Boolean);
  if (expiryCandidates.length) {
    const latestExpiry = Math.max(
      ...expiryCandidates.map((value) => {
        const date = typeof value === 'string' ? Number(value) : value;
        if (!Number.isFinite(date)) {
          const parsed = Date.parse(value);
          return Number.isFinite(parsed) ? parsed : 0;
        }
        return value > 1e12 ? value : value * 1000;
      }),
    );
    if (Number.isFinite(latestExpiry) && latestExpiry > 0) {
      return latestExpiry > Date.now();
    }
  }

  if (typeof autoRenewing === 'boolean') {
    return autoRenewing || acknowledged || isAcknowledgedAndroid;
  }

  return Boolean(acknowledged || isAcknowledgedAndroid);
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
    const listener = (event) => {
      if (event.type === 'purchase') {
        setEntitlementActive(true);
        setStatus('purchased');
      } else if (event.type === 'cancelled') {
        setStatus('idle');
      } else if (event.type === 'error') {
        setStatus('error');
      }
    };
    purchaseListeners.add(listener);
    listenerRef.current = listener;
    return () => {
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
    const { results } = await InAppPurchases.getPurchaseHistoryAsync();
    const qualifying = (results || []).filter((result) => PRODUCT_IDS.includes(result?.productId) && isPurchaseActive(result));
    const hasActive = qualifying.length > 0;
    setEntitlementActive(hasActive);
    setStatus(hasActive ? 'restored' : 'idle');
    analytics.track('purchase_restore_attempted', { restored: hasActive });
    if (!hasActive) {
      notify({ type: 'restore_empty' });
    }
    return hasActive;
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

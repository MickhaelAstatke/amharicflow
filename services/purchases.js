import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as InAppPurchases from 'expo-in-app-purchases';
import { analytics } from './analytics';

const PRODUCT_IDS = (process.env?.EXPO_PUBLIC_IAP_PRODUCT_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);

const purchaseListeners = new Set();
let connected = false;

async function ensureConnection() {
  if (connected) return true;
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

export function usePurchases() {
  const [status, setStatus] = useState('idle');
  const [entitlementActive, setEntitlementActive] = useState(false);
  const [products, setProducts] = useState([]);
  const listenerRef = useRef(null);

  useEffect(() => {
    let mounted = true;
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
    if (!PRODUCT_IDS.length) {
      throw new Error('No product identifiers configured');
    }
    setStatus('purchasing');
    await ensureConnection();
    await InAppPurchases.purchaseItemAsync(PRODUCT_IDS[0]);
  }, []);

  const restorePurchases = useCallback(async () => {
    setStatus('restoring');
    await ensureConnection();
    const { results } = await InAppPurchases.getPurchaseHistoryAsync();
    const hasActive = results?.some((result) => result?.acknowledged);
    setEntitlementActive(Boolean(hasActive));
    setStatus(hasActive ? 'restored' : 'idle');
    analytics.track('purchase_restore_attempted', { restored: hasActive });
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

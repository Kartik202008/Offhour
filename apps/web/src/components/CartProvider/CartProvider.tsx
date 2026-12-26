'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ApiError,
  addCartItem,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItem,
  type CartItemWithVariant,
} from '@/lib/api';
import { useAuth } from '@/components/AuthProvider/AuthProvider';

interface CartContextValue {
  items: CartItemWithVariant[];
  itemCount: number;
  totalAmount: number;
  isLoading: boolean;
  error: string | null;
  refreshCart: () => Promise<void>;
  addItem: (variantId: string, quantity?: number) => Promise<void>;
  updateQuantity: (itemId: string, quantity: number) => Promise<void>;
  removeItem: (itemId: string) => Promise<void>;
  clearAll: () => Promise<void>;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading: authLoading, refreshSession } = useAuth();
  const [items, setItems] = useState<CartItemWithVariant[]>([]);
  const [totalAmount, setTotalAmount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshCart = useCallback(async () => {
    if (!isAuthenticated) {
      setItems([]);
      setTotalAmount(0);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const data = await getCart();
      if (!mountedRef.current) return;
      setItems(data.items);
      setTotalAmount(data.totalAmount);
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError && err.status === 401) {
        setItems([]);
        setTotalAmount(0);
        await refreshSession();
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load shopping bag.');
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [isAuthenticated, refreshSession]);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      setItems([]);
      setTotalAmount(0);
      setError(null);
      return;
    }
    void refreshCart();
  }, [authLoading, isAuthenticated, refreshCart]);

  const addItem = useCallback(async (variantId: string, quantity = 1) => {
    setError(null);
    const data = await addCartItem(variantId, quantity);
    if (!mountedRef.current) return;
    setItems(data.items);
    setTotalAmount(data.totalAmount);
  }, []);

  const updateQuantity = useCallback(async (itemId: string, quantity: number) => {
    setError(null);
    const data = await updateCartItem(itemId, quantity);
    if (!mountedRef.current) return;
    setItems(data.items);
    setTotalAmount(data.totalAmount);
  }, []);

  const removeItem = useCallback(async (itemId: string) => {
    setError(null);
    await removeCartItem(itemId);
    if (!mountedRef.current) return;
    const data = await getCart();
    if (!mountedRef.current) return;
    setItems(data.items);
    setTotalAmount(data.totalAmount);
  }, []);

  const clearAll = useCallback(async () => {
    setError(null);
    await clearCart();
    if (!mountedRef.current) return;
    setItems([]);
    setTotalAmount(0);
  }, []);

  const itemCount = useMemo(
    () => items.reduce((sum, item) => sum + item.quantity, 0),
    [items]
  );

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      itemCount,
      totalAmount,
      isLoading,
      error,
      refreshCart,
      addItem,
      updateQuantity,
      removeItem,
      clearAll,
    }),
    [items, itemCount, totalAmount, isLoading, error, refreshCart, addItem, updateQuantity, removeItem, clearAll]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return ctx;
}

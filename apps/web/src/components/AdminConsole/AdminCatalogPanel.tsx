'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  adjustVariantStock,
  createAdminCategory,
  createAdminProduct,
  createAdminVariant,
  deactivateAdminProduct,
  deactivateAdminVariant,
  deleteAdminCategory,
  getAdminCategories,
  getAdminProductById,
  getAdminProducts,
  getVariantAdjustments,
  updateAdminProduct,
  updateAdminVariant,
  type AdminCategoryItem,
  type AdminProductDetailItem,
  type AdminProductListItem,
  type InventoryAdjustmentItem,
} from '@/lib/api';
import { computeDiscountPercent, formatMoney } from '@/lib/format';
import { AdminProductImagesSection } from './AdminProductImagesSection';
import styles from './AdminConsole.module.css';

function rupeesToPaise(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function paiseToRupees(paise?: number | null): string {
  if (paise === null || paise === undefined) return '';
  return String(paise / 100);
}

export function AdminCatalogPanel() {
  const [categories, setCategories] = useState<AdminCategoryItem[]>([]);
  const [products, setProducts] = useState<AdminProductListItem[]>([]);
  const [selected, setSelected] = useState<AdminProductDetailItem | null>(null);
  const [adjustments, setAdjustments] = useState<InventoryAdjustmentItem[] | null>(null);
  const [historySku, setHistorySku] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const editSectionRef = useRef<HTMLElement>(null);

  const [catName, setCatName] = useState('');
  const [catSlug, setCatSlug] = useState('');

  // Add Product (in Rupees for ease of use!)
  const [prodName, setProdName] = useState('');
  const [prodSlug, setProdSlug] = useState('');
  const [prodMrpRs, setProdMrpRs] = useState('');
  const [prodPriceRs, setProdPriceRs] = useState('');
  const [prodCatId, setProdCatId] = useState('');

  // Edit Selected Product
  const [editName, setEditName] = useState('');
  const [editMrpRs, setEditMrpRs] = useState('');
  const [editPriceRs, setEditPriceRs] = useState('');
  const [editCatId, setEditCatId] = useState('');
  const [editActive, setEditActive] = useState(true);

  const [varSku, setVarSku] = useState('');
  const [varSize, setVarSize] = useState('M');
  const [varColor, setVarColor] = useState('Obsidian');
  const [varStock, setVarStock] = useState('5');
  const [varPriceAdjRs, setVarPriceAdjRs] = useState('0');

  const [stockDelta, setStockDelta] = useState('1');
  const [stockReason, setStockReason] = useState('MANUAL_ADJUSTMENT');
  const [stockNote, setStockNote] = useState('');

  const notifyOk = (msg: string) => {
    setError(null);
    setOk(msg);
  };
  const notifyErr = (msg: string) => {
    setOk(null);
    setError(msg);
  };

  const loadAll = useCallback(async () => {
    try {
      const [cRes, pRes] = await Promise.all([
        getAdminCategories(),
        getAdminProducts({ pageSize: 50 }),
      ]);
      setCategories(cRes.items);
      setProducts(pRes.items);
      setProdCatId((prev) => prev || cRes.items[0]?.id || '');
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to load catalog.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openProduct = async (id: string, shouldScroll = false) => {
    setBusy(`open:${id}`);
    try {
      const res = await getAdminProductById(id);
      setSelected(res.product);
      setEditName(res.product.name);
      setEditMrpRs(paiseToRupees(res.product.mrpPrice));
      setEditPriceRs(paiseToRupees(res.product.price));
      setEditCatId(res.product.categoryId);
      setEditActive(res.product.isActive);
      setAdjustments(null);
      setHistorySku(null);
      if (shouldScroll) {
        setTimeout(() => {
          editSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to load product.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateCategory = async () => {
    if (!catName.trim() || !catSlug.trim()) {
      notifyErr('Please enter both Category Name and Slug.');
      return;
    }
    setBusy('cat:create');
    try {
      await createAdminCategory({ name: catName.trim(), slug: catSlug.trim().toLowerCase() });
      setCatName('');
      setCatSlug('');
      notifyOk('Category created.');
      await loadAll();
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to create category.');
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    setBusy(`cat:del:${id}`);
    try {
      await deleteAdminCategory(id);
      notifyOk('Category deleted.');
      await loadAll();
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to delete category.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateProduct = async () => {
    const sellingPaise = rupeesToPaise(prodPriceRs);
    const mrpPaise = rupeesToPaise(prodMrpRs);
    if (!prodName.trim() || !prodSlug.trim() || !prodCatId || sellingPaise === null) {
      notifyErr('Name, slug, category, and selling price (₹) are required.');
      return;
    }
    if (mrpPaise !== null && mrpPaise < sellingPaise) {
      notifyErr('MRP (₹) must be greater than or equal to the selling price (₹).');
      return;
    }
    setBusy('prod:create');
    try {
      await createAdminProduct({
        name: prodName.trim(),
        slug: prodSlug.trim().toLowerCase(),
        price: sellingPaise,
        mrpPrice: mrpPaise,
        categoryId: prodCatId,
      });
      setProdName('');
      setProdSlug('');
      setProdMrpRs('');
      setProdPriceRs('');
      notifyOk('Product added with MRP & automatic discount.');
      await loadAll();
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to create product.');
    } finally {
      setBusy(null);
    }
  };

  const handleToggleProductActive = async (product: AdminProductListItem) => {
    setBusy(`prod:toggle:${product.id}`);
    try {
      if (product.isActive) {
        await deactivateAdminProduct(product.id);
        notifyOk(`"${product.name}" deactivated.`);
      } else {
        await updateAdminProduct(product.id, { isActive: true });
        notifyOk(`"${product.name}" reactivated.`);
      }
      await loadAll();
      if (selected?.id === product.id) {
        await openProduct(product.id, false);
      }
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to update product status.');
    } finally {
      setBusy(null);
    }
  };

  const handleUpdateProduct = async () => {
    if (!selected) return;
    const sellingPaise = rupeesToPaise(editPriceRs);
    const mrpPaise = editMrpRs.trim() === '' ? null : rupeesToPaise(editMrpRs);
    if (!editName.trim() || sellingPaise === null) {
      notifyErr('Product name and valid selling price (₹) are required.');
      return;
    }
    if (mrpPaise !== null && mrpPaise < sellingPaise) {
      notifyErr('MRP (₹) must be greater than or equal to the selling price (₹).');
      return;
    }
    setBusy('prod:update');
    try {
      await updateAdminProduct(selected.id, {
        name: editName.trim(),
        price: sellingPaise,
        mrpPrice: mrpPaise,
        categoryId: editCatId,
        isActive: editActive,
      });
      notifyOk('Product price, MRP & details saved!');
      await openProduct(selected.id, false);
      await loadAll();
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to update product.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateVariant = async () => {
    if (!selected) return;
    if (!varSku.trim() || !varSize.trim() || !varColor.trim()) {
      notifyErr('SKU, Size, and Color are required to add a variant.');
      return;
    }
    setBusy('var:create');
    try {
      await createAdminVariant(selected.id, {
        sku: varSku.trim(),
        size: varSize.trim(),
        color: varColor.trim(),
        stock: Number(varStock) || 0,
        priceAdj: Math.round((Number(varPriceAdjRs) || 0) * 100),
      });
      setVarSku('');
      notifyOk('Variant added.');
      await openProduct(selected.id, false);
      await loadAll();
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to create variant.');
    } finally {
      setBusy(null);
    }
  };

  const handleAdjustStock = async (variantId: string, sku: string) => {
    if (!selected) return;
    const delta = Number(stockDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      notifyErr('Stock Delta must be a non-zero whole number (e.g. 5 or -2).');
      return;
    }
    setBusy(`var:adj:${variantId}`);
    try {
      await adjustVariantStock(variantId, {
        delta,
        reason: stockReason,
        note: stockNote.trim() || undefined,
      });
      setStockNote('');
      notifyOk(`Stock updated (${delta > 0 ? `+${delta}` : delta}) for ${sku}.`);
      await openProduct(selected.id, false);
      const hist = await getVariantAdjustments(variantId);
      setAdjustments(hist.items);
      setHistorySku(sku);
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to adjust stock.');
    } finally {
      setBusy(null);
    }
  };

  const handleToggleVariant = async (variantId: string, sku: string, isActive: boolean) => {
    if (!selected) return;
    setBusy(`var:toggle:${variantId}`);
    try {
      if (isActive) {
        await deactivateAdminVariant(variantId);
        notifyOk(`Variant ${sku} deactivated.`);
      } else {
        await updateAdminVariant(variantId, { isActive: true });
        notifyOk(`Variant ${sku} reactivated.`);
      }
      await openProduct(selected.id, false);
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to update variant.');
    } finally {
      setBusy(null);
    }
  };

  const handleViewHistory = async (variantId: string, sku: string) => {
    setBusy(`var:hist:${variantId}`);
    try {
      const h = await getVariantAdjustments(variantId);
      setAdjustments(h.items);
      setHistorySku(sku);
      notifyOk(`Loaded ${h.items.length} adjustment record(s) for ${sku}.`);
    } catch (err) {
      notifyErr(err instanceof Error ? err.message : 'Unable to load adjustment history.');
    } finally {
      setBusy(null);
    }
  };

  const createSellingPaise = rupeesToPaise(prodPriceRs);
  const createMrpPaise = rupeesToPaise(prodMrpRs);
  const createDiscountPreview =
    createSellingPaise !== null
      ? computeDiscountPercent(createSellingPaise, createMrpPaise)
      : null;

  const editSellingPaise = rupeesToPaise(editPriceRs);
  const editMrpPaise = rupeesToPaise(editMrpRs);
  const editDiscountPreview =
    editSellingPaise !== null
      ? computeDiscountPercent(editSellingPaise, editMrpPaise)
      : null;

  return (
    <div className={styles.panelPage}>
      {(error || ok) && (
        <div
          className={`${styles.toast} ${error ? styles.toastError : styles.toastOk}`}
          role={error ? 'alert' : 'status'}
        >
          <span>{error ?? ok}</span>
          <button
            type="button"
            className={styles.toastClose}
            aria-label="Dismiss notification"
            onClick={() => {
              setError(null);
              setOk(null);
            }}
          >
            ✕
          </button>
        </div>
      )}

      <div className="container">
        {error && <div className={styles.alertError}>{error}</div>}
        {ok && <div className={styles.alertOk}>{ok}</div>}

        <section className={styles.section}>
          <h2 className={`display-heading ${styles.sectionTitle}`}>Categories</h2>
          <div className={styles.row} style={{ marginBottom: 16 }}>
            <div className={styles.field}>
              <label className={styles.label}>Name</label>
              <input className={styles.input} value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Outerwear" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Slug</label>
              <input className={styles.input} value={catSlug} onChange={(e) => setCatSlug(e.target.value)} placeholder="outerwear" />
            </div>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={busy === 'cat:create'}
              onClick={() => void handleCreateCategory()}
            >
              {busy === 'cat:create' ? 'Adding…' : 'Add Category'}
            </button>
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Slug</th>
                  <th>Products</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.slug}</td>
                    <td className="tabular-nums">{c.productCount}</td>
                    <td>
                      <button
                        type="button"
                        className={styles.btnDanger}
                        disabled={c.productCount > 0 || busy === `cat:del:${c.id}`}
                        title={
                          c.productCount > 0
                            ? 'Cannot delete category while products belong to it'
                            : 'Delete category'
                        }
                        onClick={() => void handleDeleteCategory(c.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className={styles.section}>
          <h2 className={`display-heading ${styles.sectionTitle}`}>Add &amp; Manage Products</h2>
          <div className={styles.row} style={{ marginBottom: 8 }}>
            <div className={styles.field}>
              <label className={styles.label}>Name</label>
              <input className={styles.input} value={prodName} onChange={(e) => setProdName(e.target.value)} placeholder="Linen Overshirt" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Slug</label>
              <input className={styles.input} value={prodSlug} onChange={(e) => setProdSlug(e.target.value)} placeholder="linen-overshirt" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>MRP (₹)</label>
              <input className={styles.input} type="number" value={prodMrpRs} onChange={(e) => setProdMrpRs(e.target.value)} placeholder="2499" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Selling Price (₹)</label>
              <input className={styles.input} type="number" value={prodPriceRs} onChange={(e) => setProdPriceRs(e.target.value)} placeholder="1899" />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>Category</label>
              <select className={styles.select} value={prodCatId} onChange={(e) => setProdCatId(e.target.value)}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={busy === 'prod:create'}
              onClick={() => void handleCreateProduct()}
            >
              {busy === 'prod:create' ? 'Adding…' : 'Add Product'}
            </button>
          </div>
          {createDiscountPreview && (
            <p className={styles.muted} style={{ marginBottom: 14, color: 'var(--status-in)' }}>
              Auto Discount Preview: <strong>{createDiscountPreview}% OFF</strong> will be shown automatically to customers.
            </p>
          )}

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Selling Price</th>
                  <th>MRP</th>
                  <th>Discount</th>
                  <th>Variants</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => {
                  const pct = computeDiscountPercent(p.price, p.mrpPrice);
                  return (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{p.category.name}</td>
                      <td className="tabular-nums">{formatMoney(p.price, p.currency)}</td>
                      <td className="tabular-nums">
                        {p.mrpPrice ? formatMoney(p.mrpPrice, p.currency) : '—'}
                      </td>
                      <td>
                        {pct ? (
                          <span className={styles.badge} style={{ color: 'var(--status-in)' }}>
                            {pct}% OFF
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="tabular-nums">{p.variantCount}</td>
                      <td>
                        <span className={styles.badge}>{p.isActive ? 'ACTIVE' : 'INACTIVE'}</span>
                      </td>
                      <td className={styles.actionsInline}>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={busy === `open:${p.id}`}
                          onClick={() => void openProduct(p.id, true)}
                        >
                          {busy === `open:${p.id}` ? 'Loading…' : 'Edit / Stock'}
                        </button>
                        <button
                          type="button"
                          className={p.isActive ? styles.btnDanger : styles.btn}
                          disabled={busy === `prod:toggle:${p.id}`}
                          onClick={() => void handleToggleProductActive(p)}
                        >
                          {p.isActive ? 'Deactivate' : 'Reactivate'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {selected && (
          <section ref={editSectionRef} className={styles.section}>
            <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
                Edit Product — {selected.name}
              </h2>
              <button type="button" className={styles.btn} onClick={() => setSelected(null)}>
                Close
              </button>
            </div>

            <div className={styles.row} style={{ marginBottom: 8 }}>
              <div className={styles.field}>
                <label className={styles.label}>Product Name</label>
                <input className={styles.input} value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>MRP (₹)</label>
                <input className={styles.input} type="number" value={editMrpRs} onChange={(e) => setEditMrpRs(e.target.value)} placeholder="Optional" />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Selling Price (₹)</label>
                <input className={styles.input} type="number" value={editPriceRs} onChange={(e) => setEditPriceRs(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Category</label>
                <select className={styles.select} value={editCatId} onChange={(e) => setEditCatId(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className={styles.field} style={{ flex: '0 0 auto', minWidth: 110 }}>
                <label className={styles.label}>Status</label>
                <select
                  className={styles.select}
                  value={editActive ? 'active' : 'inactive'}
                  onChange={(e) => setEditActive(e.target.value === 'active')}
                >
                  <option value="active">ACTIVE</option>
                  <option value="inactive">INACTIVE</option>
                </select>
              </div>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={busy === 'prod:update'}
                onClick={() => void handleUpdateProduct()}
              >
                {busy === 'prod:update' ? 'Saving…' : 'Save Price & Details'}
              </button>
            </div>
            {editDiscountPreview && (
              <p className={styles.muted} style={{ marginBottom: 16, color: 'var(--status-in)' }}>
                Calculated customer discount: <strong>{editDiscountPreview}% OFF</strong>
              </p>
            )}

            <AdminProductImagesSection
              productId={selected.id}
              images={selected.images ?? []}
              onRefresh={() => openProduct(selected.id, false)}
              onSuccess={notifyOk}
              onError={notifyErr}
            />

            <p className={styles.label} style={{ marginTop: 18, marginBottom: 8 }}>
              Add Variant
            </p>
            <div className={styles.row} style={{ marginBottom: 16 }}>
              <div className={styles.field}>
                <label className={styles.label}>SKU</label>
                <input className={styles.input} value={varSku} onChange={(e) => setVarSku(e.target.value)} placeholder="OXF-WHT-XL" />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Size</label>
                <input className={styles.input} value={varSize} onChange={(e) => setVarSize(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Color</label>
                <input className={styles.input} value={varColor} onChange={(e) => setVarColor(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Initial Stock</label>
                <input className={styles.input} type="number" value={varStock} onChange={(e) => setVarStock(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Price Adj (₹)</label>
                <input className={styles.input} type="number" value={varPriceAdjRs} onChange={(e) => setVarPriceAdjRs(e.target.value)} />
              </div>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={busy === 'var:create'}
                onClick={() => void handleCreateVariant()}
              >
                {busy === 'var:create' ? 'Adding…' : 'Add Variant'}
              </button>
            </div>

            <div className={styles.row} style={{ marginBottom: 16 }}>
              <div className={styles.field}>
                <label className={styles.label}>Stock Delta (+/-)</label>
                <input className={styles.input} type="number" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} />
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Reason</label>
                <select className={styles.select} value={stockReason} onChange={(e) => setStockReason(e.target.value)}>
                  <option value="MANUAL_ADJUSTMENT">MANUAL_ADJUSTMENT</option>
                  <option value="RETURN">RETURN</option>
                  <option value="DAMAGE">DAMAGE</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label}>Note</label>
                <input className={styles.input} value={stockNote} onChange={(e) => setStockNote(e.target.value)} />
              </div>
            </div>

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Variant</th>
                    <th>Stock</th>
                    <th>Reserved</th>
                    <th>Price Adj</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.variants.map((v) => (
                    <tr key={v.id}>
                      <td className="tabular-nums">{v.sku}</td>
                      <td>
                        {v.color} · {v.size}
                      </td>
                      <td className="tabular-nums">{v.stock}</td>
                      <td className="tabular-nums">{v.activeReserved ?? 0}</td>
                      <td className="tabular-nums">{formatMoney(v.priceAdj, selected.currency)}</td>
                      <td>
                        <span className={styles.badge}>{v.isActive ? 'ACTIVE' : 'INACTIVE'}</span>
                      </td>
                      <td className={styles.actionsInline}>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={busy === `var:adj:${v.id}`}
                          onClick={() => void handleAdjustStock(v.id, v.sku)}
                        >
                          Apply Delta
                        </button>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={busy === `var:hist:${v.id}`}
                          onClick={() => void handleViewHistory(v.id, v.sku)}
                        >
                          History
                        </button>
                        <button
                          type="button"
                          className={v.isActive ? styles.btnDanger : styles.btn}
                          disabled={busy === `var:toggle:${v.id}`}
                          onClick={() => void handleToggleVariant(v.id, v.sku, v.isActive)}
                        >
                          {v.isActive ? 'Deactivate' : 'Reactivate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {adjustments !== null && (
              <div style={{ marginTop: 20 }}>
                <p className={styles.label}>
                  Inventory Adjustment Audit History {historySku ? `· ${historySku}` : ''}
                </p>
                {adjustments.length === 0 ? (
                  <p className={styles.muted} style={{ marginTop: 8 }}>
                    No stock adjustments recorded for this variant yet.
                  </p>
                ) : (
                  <div className={styles.tableWrap} style={{ marginTop: 8 }}>
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Delta</th>
                          <th>Stock Change</th>
                          <th>Reason</th>
                          <th>Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {adjustments.map((a) => (
                          <tr key={a.id}>
                            <td className="tabular-nums">{new Date(a.createdAt).toLocaleString('en-IN')}</td>
                            <td className="tabular-nums">{a.delta > 0 ? `+${a.delta}` : a.delta}</td>
                            <td className="tabular-nums">
                              {a.previousStock} → {a.newStock}
                            </td>
                            <td>{a.reason}</td>
                            <td>{a.note ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

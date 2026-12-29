'use client';

import { useState } from 'react';
import { isSafeImageUrl } from '@offhour/shared';
import {
  addAdminProductImage,
  deleteAdminProductImage,
  reorderAdminProductImages,
  updateAdminProductImage,
  type AdminProductImageItem,
} from '@/lib/api';
import styles from './AdminConsole.module.css';

interface AdminProductImagesSectionProps {
  productId: string;
  images: AdminProductImageItem[];
  onRefresh: () => Promise<void>;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function AdminProductImagesSection({
  productId,
  images,
  onRefresh,
  onSuccess,
  onError,
}: AdminProductImagesSectionProps) {
  const [newUrl, setNewUrl] = useState('');
  const [newAlt, setNewAlt] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState('');
  const [editAlt, setEditAlt] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const handleAdd = async () => {
    const url = newUrl.trim();
    if (!isSafeImageUrl(url)) {
      onError('Enter a valid https:// URL or a safe relative path starting with /.');
      return;
    }
    setBusy('add');
    try {
      await addAdminProductImage(productId, { url, alt: newAlt.trim() || null });
      setNewUrl('');
      setNewAlt('');
      onSuccess('Product image added.');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to add image.');
    } finally {
      setBusy(null);
    }
  };

  const startEdit = (img: AdminProductImageItem) => {
    setEditingId(img.id);
    setEditUrl(img.url);
    setEditAlt(img.alt ?? '');
  };

  const handleSaveEdit = async (imageId: string) => {
    const url = editUrl.trim();
    if (!isSafeImageUrl(url)) {
      onError('Enter a valid https:// URL or a safe relative path starting with /.');
      return;
    }
    setBusy(`save:${imageId}`);
    try {
      await updateAdminProductImage(productId, imageId, {
        url,
        alt: editAlt.trim() || null,
      });
      setEditingId(null);
      onSuccess('Product image updated.');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update image.');
    } finally {
      setBusy(null);
    }
  };

  const handleReorder = async (nextOrder: AdminProductImageItem[], actionKey: string, msg: string) => {
    setBusy(actionKey);
    try {
      await reorderAdminProductImages(
        productId,
        nextOrder.map((img) => img.id)
      );
      onSuccess(msg);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to reorder images.');
    } finally {
      setBusy(null);
    }
  };

  const moveImage = async (idx: number, direction: -1 | 1) => {
    const target = idx + direction;
    if (target < 0 || target >= images.length) return;
    const next = [...images];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item!);
    await handleReorder(next, `move:${item!.id}`, 'Image order updated.');
  };

  const setPrimary = async (idx: number) => {
    if (idx <= 0 || idx >= images.length) return;
    const next = [...images];
    const [item] = next.splice(idx, 1);
    next.unshift(item!);
    await handleReorder(next, `primary:${item!.id}`, 'Primary image updated.');
  };

  const handleDelete = async (imageId: string) => {
    setBusy(`del:${imageId}`);
    try {
      await deleteAdminProductImage(productId, imageId);
      if (editingId === imageId) setEditingId(null);
      onSuccess('Product image removed.');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to remove image.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ marginTop: 22 }}>
      <p className={styles.label} style={{ marginBottom: 8 }}>
        Product Images ({images.length}) — First image is the primary display image
      </p>

      <div className={styles.row} style={{ marginBottom: 14 }}>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="admin-img-url">
            Image URL (https:// or /images/…)
          </label>
          <input
            id="admin-img-url"
            className={styles.input}
            placeholder="https://example.com/garment.jpg or /images/editorial/..."
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            disabled={busy !== null}
          />
        </div>
        <div className={styles.field}>
          <label className={styles.label} htmlFor="admin-img-alt">
            Alt Text (optional)
          </label>
          <input
            id="admin-img-alt"
            className={styles.input}
            placeholder="Describe garment view"
            value={newAlt}
            onChange={(e) => setNewAlt(e.target.value)}
            disabled={busy !== null}
          />
        </div>
        <button
          type="button"
          className={styles.btnPrimary}
          disabled={busy !== null}
          onClick={() => void handleAdd()}
        >
          {busy === 'add' ? 'Adding…' : 'Add Image'}
        </button>
      </div>

      {images.length === 0 ? (
        <p className={styles.muted}>No images attached to this product yet.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Preview</th>
                <th>Role</th>
                <th>URL &amp; Alt Text</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {images.map((img, idx) => {
                const isEditing = editingId === img.id;
                const safePreview = isSafeImageUrl(img.url);
                return (
                  <tr key={img.id}>
                    <td>
                      {safePreview ? (
                        <img
                          src={img.url}
                          alt={img.alt ?? ''}
                          style={{
                            width: 48,
                            height: 60,
                            objectFit: 'cover',
                            border: '1px solid var(--border, #e5e0d8)',
                            background: '#f7f4ee',
                          }}
                        />
                      ) : (
                        <span className={styles.muted}>Invalid</span>
                      )}
                    </td>
                    <td>
                      <span className={styles.badge}>
                        {idx === 0 ? 'PRIMARY' : `#${idx + 1}`}
                      </span>
                    </td>
                    <td>
                      {isEditing ? (
                        <div className={styles.row} style={{ gap: 8 }}>
                          <input
                            className={styles.input}
                            aria-label="Edit image URL"
                            value={editUrl}
                            onChange={(e) => setEditUrl(e.target.value)}
                            disabled={busy !== null}
                          />
                          <input
                            className={styles.input}
                            aria-label="Edit image alt text"
                            placeholder="Alt text"
                            value={editAlt}
                            onChange={(e) => setEditAlt(e.target.value)}
                            disabled={busy !== null}
                          />
                        </div>
                      ) : (
                        <div>
                          <div style={{ wordBreak: 'break-all', fontSize: 12 }}>{img.url}</div>
                          <div className={styles.muted} style={{ fontSize: 11 }}>
                            {img.alt || 'No alt text'}
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      <div className={styles.actionsInline}>
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              className={styles.btnPrimary}
                              disabled={busy !== null}
                              onClick={() => void handleSaveEdit(img.id)}
                            >
                              {busy === `save:${img.id}` ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button"
                              className={styles.btn}
                              disabled={busy !== null}
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={styles.btn}
                              disabled={busy !== null}
                              onClick={() => startEdit(img)}
                            >
                              Edit
                            </button>
                            {idx > 0 && (
                              <button
                                type="button"
                                className={styles.btn}
                                disabled={busy !== null}
                                onClick={() => void setPrimary(idx)}
                              >
                                Set Primary
                              </button>
                            )}
                            <button
                              type="button"
                              className={styles.btn}
                              disabled={busy !== null || idx === 0}
                              aria-label="Move image up"
                              onClick={() => void moveImage(idx, -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className={styles.btn}
                              disabled={busy !== null || idx === images.length - 1}
                              aria-label="Move image down"
                              onClick={() => void moveImage(idx, 1)}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className={styles.btnDanger}
                              disabled={busy !== null}
                              onClick={() => void handleDelete(img.id)}
                            >
                              {busy === `del:${img.id}` ? 'Removing…' : 'Remove'}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

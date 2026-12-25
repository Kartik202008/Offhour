'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { Address } from '@offhour/shared';
import {
  ApiError,
  createAddress,
  deleteAddress,
  getAddresses,
  updateAddress,
} from '@/lib/api';
import {
  EMPTY_ADDRESS_FORM,
  toCreateAddressPayload,
  toUpdateAddressPayload,
  validateAddressForm,
  type AddressFieldErrors,
  type AddressFormFields,
} from '@/lib/account-validation';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import styles from './AddressBookView.module.css';

function addressToForm(addr: Address): AddressFormFields {
  return {
    label: addr.label ?? '',
    recipientName: addr.recipientName,
    phone: addr.phone,
    line1: addr.line1,
    line2: addr.line2 ?? '',
    city: addr.city,
    state: addr.state,
    postalCode: addr.postalCode,
    country: addr.country,
    isDefault: addr.isDefault,
  };
}

export function AddressBookView() {
  const { refreshSession } = useAuth();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fields, setFields] = useState<AddressFormFields>(EMPTY_ADDRESS_FORM);
  const [fieldErrors, setFieldErrors] = useState<AddressFieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const submitInFlightRef = useRef(false);
  const actionInFlightRef = useRef(false);

  const loadAddresses = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await getAddresses();
      setAddresses(res.items);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refreshSession();
        return;
      }
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Unable to load your saved addresses right now.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [refreshSession]);

  useEffect(() => {
    void loadAddresses();
  }, [loadAddresses]);

  const openCreateForm = () => {
    setActionError(null);
    setSuccessMsg(null);
    setEditingId(null);
    setFields({
      ...EMPTY_ADDRESS_FORM,
      isDefault: addresses.length === 0,
    });
    setFieldErrors({});
    setFormOpen(true);
  };

  const openEditForm = (addr: Address) => {
    setActionError(null);
    setSuccessMsg(null);
    setEditingId(addr.id);
    setFields(addressToForm(addr));
    setFieldErrors({});
    setFormOpen(true);
    setConfirmDeleteId(null);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingId(null);
    setFieldErrors({});
  };

  const handleFieldChange = <K extends keyof AddressFormFields>(
    key: K,
    value: AddressFormFields[K]
  ) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: undefined }));
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitInFlightRef.current) return;
    setActionError(null);
    setSuccessMsg(null);

    const errors = validateAddressForm(fields);
    if (errors) {
      setFieldErrors(errors);
      return;
    }

    submitInFlightRef.current = true;
    setFieldErrors({});
    setSubmitting(true);
    try {
      if (editingId) {
        await updateAddress(editingId, toUpdateAddressPayload(fields));
        setSuccessMsg('Address updated.');
      } else {
        await createAddress(toCreateAddressPayload(fields));
        setSuccessMsg('New address saved.');
      }
      closeForm();
      await loadAddresses();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refreshSession();
        return;
      }
      setActionError(
        err instanceof Error
          ? err.message
          : 'Unable to save this address right now. Please try again.'
      );
    } finally {
      submitInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    if (actionInFlightRef.current || busyId) return;
    actionInFlightRef.current = true;
    setActionError(null);
    setSuccessMsg(null);
    setBusyId(id);
    try {
      await updateAddress(id, { isDefault: true });
      setSuccessMsg('Default address updated.');
      await loadAddresses();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refreshSession();
        return;
      }
      setActionError(
        err instanceof Error ? err.message : 'Unable to update default address.'
      );
    } finally {
      actionInFlightRef.current = false;
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async (id: string) => {
    if (actionInFlightRef.current || busyId) return;
    actionInFlightRef.current = true;
    setActionError(null);
    setSuccessMsg(null);
    setBusyId(id);
    try {
      await deleteAddress(id);
      setConfirmDeleteId(null);
      setSuccessMsg('Address removed.');
      await loadAddresses();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await refreshSession();
        return;
      }
      setActionError(
        err instanceof Error ? err.message : 'Unable to remove this address.'
      );
    } finally {
      actionInFlightRef.current = false;
      setBusyId(null);
    }
  };

  return (
    <div className={styles.wrap}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <span className="eyebrow">Shipping Book</span>
          <h1 className={`display-heading ${styles.title}`}>Saved Addresses</h1>
          <p className={styles.subtitle}>
            Manage delivery addresses stored securely in your OFFHOUR account.
          </p>
        </div>

        <button
          type="button"
          className={styles.addBtn}
          onClick={openCreateForm}
          disabled={formOpen && editingId === null}
        >
          <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>Add Address</span>
        </button>
      </header>

      {successMsg && (
        <div className={styles.alertSuccess} role="status">
          {successMsg}
        </div>
      )}

      {actionError && (
        <div className={styles.alertError} role="alert">
          {actionError}
        </div>
      )}

      {/* Create / Edit Address Form */}
      {formOpen && (
        <section
          className={styles.formCard}
          aria-labelledby="address-form-heading"
        >
          <div className={styles.formHeader}>
            <h2 id="address-form-heading" className={`display-heading ${styles.formTitle}`}>
              {editingId ? 'Edit Address' : 'New Address'}
            </h2>
            <button
              type="button"
              className={styles.iconCloseBtn}
              onClick={closeForm}
              aria-label="Cancel address form"
            >
              <X size={16} strokeWidth={1.35} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className={styles.form} noValidate>
            <div className={styles.row2}>
              <div className={styles.field}>
                <label htmlFor="addr-label" className={styles.label}>
                  Label (Optional)
                </label>
                <input
                  id="addr-label"
                  type="text"
                  value={fields.label}
                  onChange={(e) => handleFieldChange('label', e.target.value)}
                  placeholder="Home, Studio, Office"
                  aria-invalid={Boolean(fieldErrors.label)}
                  className={`${styles.input} ${fieldErrors.label ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.label && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.label}</p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="addr-recipient" className={styles.label}>
                  Recipient Name *
                </label>
                <input
                  id="addr-recipient"
                  type="text"
                  autoComplete="name"
                  value={fields.recipientName}
                  onChange={(e) => handleFieldChange('recipientName', e.target.value)}
                  placeholder="Aria Mehta"
                  aria-invalid={Boolean(fieldErrors.recipientName)}
                  className={`${styles.input} ${fieldErrors.recipientName ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.recipientName && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.recipientName}</p>
                )}
              </div>
            </div>

            <div className={styles.row2}>
              <div className={styles.field}>
                <label htmlFor="addr-phone" className={styles.label}>
                  Phone Number *
                </label>
                <input
                  id="addr-phone"
                  type="tel"
                  autoComplete="tel"
                  value={fields.phone}
                  onChange={(e) => handleFieldChange('phone', e.target.value)}
                  placeholder="+91 98765 43210"
                  aria-invalid={Boolean(fieldErrors.phone)}
                  className={`${styles.input} ${fieldErrors.phone ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.phone && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.phone}</p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="addr-country" className={styles.label}>
                  Country Code (ISO-2) *
                </label>
                <input
                  id="addr-country"
                  type="text"
                  maxLength={2}
                  value={fields.country}
                  onChange={(e) => handleFieldChange('country', e.target.value.toUpperCase())}
                  placeholder="IN"
                  aria-invalid={Boolean(fieldErrors.country)}
                  className={`${styles.input} ${fieldErrors.country ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.country && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.country}</p>
                )}
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="addr-line1" className={styles.label}>
                Address Line 1 *
              </label>
              <input
                id="addr-line1"
                type="text"
                autoComplete="address-line1"
                value={fields.line1}
                onChange={(e) => handleFieldChange('line1', e.target.value)}
                placeholder="Street, building, house number"
                aria-invalid={Boolean(fieldErrors.line1)}
                className={`${styles.input} ${fieldErrors.line1 ? styles.inputInvalid : ''}`}
                disabled={submitting}
              />
              {fieldErrors.line1 && (
                <p className={styles.fieldError} role="alert">{fieldErrors.line1}</p>
              )}
            </div>

            <div className={styles.field}>
              <label htmlFor="addr-line2" className={styles.label}>
                Address Line 2 (Optional)
              </label>
              <input
                id="addr-line2"
                type="text"
                autoComplete="address-line2"
                value={fields.line2}
                onChange={(e) => handleFieldChange('line2', e.target.value)}
                placeholder="Apartment, floor, landmark"
                aria-invalid={Boolean(fieldErrors.line2)}
                className={`${styles.input} ${fieldErrors.line2 ? styles.inputInvalid : ''}`}
                disabled={submitting}
              />
              {fieldErrors.line2 && (
                <p className={styles.fieldError} role="alert">{fieldErrors.line2}</p>
              )}
            </div>

            <div className={styles.row3}>
              <div className={styles.field}>
                <label htmlFor="addr-city" className={styles.label}>
                  City *
                </label>
                <input
                  id="addr-city"
                  type="text"
                  autoComplete="address-level2"
                  value={fields.city}
                  onChange={(e) => handleFieldChange('city', e.target.value)}
                  placeholder="Mumbai"
                  aria-invalid={Boolean(fieldErrors.city)}
                  className={`${styles.input} ${fieldErrors.city ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.city && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.city}</p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="addr-state" className={styles.label}>
                  State / Province *
                </label>
                <input
                  id="addr-state"
                  type="text"
                  autoComplete="address-level1"
                  value={fields.state}
                  onChange={(e) => handleFieldChange('state', e.target.value)}
                  placeholder="Maharashtra"
                  aria-invalid={Boolean(fieldErrors.state)}
                  className={`${styles.input} ${fieldErrors.state ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.state && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.state}</p>
                )}
              </div>

              <div className={styles.field}>
                <label htmlFor="addr-postal" className={styles.label}>
                  {fields.country.trim().toUpperCase() === 'IN' ? 'PIN Code *' : 'Postal Code *'}
                </label>
                <input
                  id="addr-postal"
                  type="text"
                  autoComplete="postal-code"
                  value={fields.postalCode}
                  onChange={(e) => handleFieldChange('postalCode', e.target.value)}
                  placeholder={fields.country.trim().toUpperCase() === 'IN' ? '400050' : '10001'}
                  aria-invalid={Boolean(fieldErrors.postalCode)}
                  className={`${styles.input} ${fieldErrors.postalCode ? styles.inputInvalid : ''}`}
                  disabled={submitting}
                />
                {fieldErrors.postalCode && (
                  <p className={styles.fieldError} role="alert">{fieldErrors.postalCode}</p>
                )}
              </div>
            </div>

            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={fields.isDefault}
                onChange={(e) => handleFieldChange('isDefault', e.target.checked)}
                disabled={submitting}
                className={styles.checkbox}
              />
              <span>Set as default shipping address</span>
            </label>

            <div className={styles.formActions}>
              <button type="submit" className={styles.saveBtn} disabled={submitting}>
                {submitting
                  ? 'Saving…'
                  : editingId
                  ? 'Update Address'
                  : 'Save Address'}
              </button>
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={closeForm}
                disabled={submitting}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* List States */}
      {isLoading ? (
        <div className={styles.grid} aria-busy="true" aria-label="Loading saved addresses">
          {Array.from({ length: 2 }).map((_, idx) => (
            <div key={idx} className={styles.skeletonCard} />
          ))}
        </div>
      ) : loadError ? (
        <div className={styles.stateBox} role="alert">
          <span className="eyebrow">Address Error</span>
          <h2 className={`display-heading ${styles.stateTitle}`}>Unable to load addresses</h2>
          <p className={styles.stateBody}>{loadError}</p>
          <button type="button" className={styles.saveBtn} onClick={() => void loadAddresses()}>
            Retry
          </button>
        </div>
      ) : addresses.length === 0 ? (
        <div className={styles.stateBox} role="status">
          <span className="eyebrow">Empty Book</span>
          <h2 className={`display-heading ${styles.stateTitle}`}>No saved addresses yet</h2>
          <p className={styles.stateBody}>
            Add your home or studio address now. Your first address is set as default
            automatically.
          </p>
          {!formOpen && (
            <button type="button" className={styles.saveBtn} onClick={openCreateForm}>
              Add First Address
            </button>
          )}
        </div>
      ) : (
        <div className={styles.grid}>
          {addresses.map((addr) => {
            const busy = busyId === addr.id;
            const confirming = confirmDeleteId === addr.id;

            return (
              <article
                key={addr.id}
                className={`${styles.addressCard} ${addr.isDefault ? styles.defaultCard : ''}`}
              >
                <div className={styles.cardTop}>
                  <span className="eyebrow">{addr.label ?? 'Address'}</span>
                  {addr.isDefault && (
                    <span className={styles.defaultBadge}>Default</span>
                  )}
                </div>

                <div className={styles.cardBody}>
                  <p className={styles.recipient}>{addr.recipientName}</p>
                  <p className={styles.line}>{addr.line1}</p>
                  {addr.line2 && <p className={styles.line}>{addr.line2}</p>}
                  <p className={styles.line}>
                    {addr.city}, {addr.state} {addr.postalCode}
                  </p>
                  <p className={styles.line}>{addr.country}</p>
                  <p className={`${styles.phone} tabular-nums`}>{addr.phone}</p>
                </div>

                <div className={styles.cardActions}>
                  {confirming ? (
                    <div className={styles.confirmRow} role="group" aria-label="Confirm delete">
                      <span className={styles.confirmText}>Remove this address?</span>
                      <button
                        type="button"
                        className={styles.confirmDeleteBtn}
                        disabled={busy}
                        onClick={() => void handleConfirmDelete(addr.id)}
                      >
                        {busy ? 'Removing…' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        className={styles.actionBtn}
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className={styles.actionLeft}>
                        <button
                          type="button"
                          className={styles.actionBtn}
                          onClick={() => openEditForm(addr)}
                          disabled={busy}
                        >
                          <Pencil size={13} strokeWidth={1.35} aria-hidden="true" />
                          <span>Edit</span>
                        </button>

                        {!addr.isDefault && (
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() => void handleSetDefault(addr.id)}
                            disabled={busy}
                          >
                            <Check size={13} strokeWidth={1.4} aria-hidden="true" />
                            <span>{busy ? 'Updating…' : 'Set Default'}</span>
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        className={styles.deleteBtn}
                        onClick={() => setConfirmDeleteId(addr.id)}
                        disabled={busy}
                        aria-label={`Delete ${addr.label ?? addr.recipientName} address`}
                      >
                        <Trash2 size={13} strokeWidth={1.35} aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

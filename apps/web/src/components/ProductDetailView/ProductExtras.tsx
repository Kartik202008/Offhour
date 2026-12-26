'use client';

import { useEffect, useState } from 'react';
import { Ruler, Truck, X } from 'lucide-react';
import styles from './ProductExtras.module.css';

export function PincodeChecker() {
  const [pincode, setPincode] = useState('');
  const [result, setResult] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleCheck = () => {
    const clean = pincode.replace(/\D/g, '');
    if (!/^[1-9][0-9]{5}$/.test(clean)) {
      setResult({ type: 'err', text: 'Enter a valid 6-digit Indian pincode.' });
      return;
    }

    const isMetroPrefix = ['11', '40', '56', '60', '70', '50', '41', '38', '12', '20'].includes(
      clean.slice(0, 2)
    );
    const windowText = isMetroPrefix ? '2–4 business days' : '4–7 business days';
    setResult({
      type: 'ok',
      text: `Estimated delivery to ${clean}: ${windowText}. Cash on Delivery & 7% reward voucher eligible.`,
    });
  };

  return (
    <div className={styles.pincodeBox}>
      <div className={styles.pincodeHeader}>
        <Truck size={14} strokeWidth={1.5} aria-hidden="true" />
        <span>Delivery &amp; COD Check</span>
      </div>
      <div className={styles.pincodeRow}>
        <label htmlFor="pdp-pincode-input" className="sr-only">
          Enter 6-digit delivery pincode
        </label>
        <input
          id="pdp-pincode-input"
          type="text"
          inputMode="numeric"
          maxLength={6}
          placeholder="Enter 6-digit pincode"
          value={pincode}
          onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleCheck();
            }
          }}
          className={styles.pincodeInput}
        />
        <button type="button" onClick={handleCheck} className={styles.pincodeBtn}>
          Check
        </button>
      </div>
      {result && (
        <p
          className={result.type === 'ok' ? styles.pincodeOk : styles.pincodeErr}
          role={result.type === 'ok' ? 'status' : 'alert'}
        >
          {result.text}
        </p>
      )}
    </div>
  );
}

export function SizeGuideButton({ categorySlug }: { categorySlug?: string }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const isShoes = categorySlug === 'shoes';

  return (
    <>
      <button type="button" className={styles.guideTrigger} onClick={() => setOpen(true)}>
        <Ruler size={13} strokeWidth={1.5} aria-hidden="true" />
        <span>Size Guide</span>
      </button>

      {open && (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-labelledby="size-guide-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className={styles.modalCard}>
            <div className={styles.modalHeader}>
              <div>
                <span className="eyebrow">Atelier Measurements</span>
                <h2 id="size-guide-title" className={`display-heading ${styles.modalTitle}`}>
                  {isShoes ? 'Footwear Size Guide' : 'Apparel Size Guide'}
                </h2>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label="Close size guide"
                onClick={() => setOpen(false)}
              >
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            {isShoes ? (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>UK / IND</th>
                      <th>EU</th>
                      <th>US</th>
                      <th>Foot Length (cm)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr><td>6</td><td>40</td><td>7</td><td>25.0</td></tr>
                    <tr><td>7</td><td>41</td><td>8</td><td>25.8</td></tr>
                    <tr><td>8</td><td>42</td><td>9</td><td>26.6</td></tr>
                    <tr><td>9</td><td>43</td><td>10</td><td>27.5</td></tr>
                    <tr><td>10</td><td>44</td><td>11</td><td>28.3</td></tr>
                    <tr><td>11</td><td>45</td><td>12</td><td>29.1</td></tr>
                  </tbody>
                </table>
              </div>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Size</th>
                      <th>Chest (in)</th>
                      <th>Waist (in)</th>
                      <th>Length (in)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr><td>XS</td><td>34–36</td><td>28–29</td><td>27.5</td></tr>
                    <tr><td>S</td><td>36–38</td><td>30–31</td><td>28.5</td></tr>
                    <tr><td>M</td><td>38–40</td><td>32–33</td><td>29.5</td></tr>
                    <tr><td>L</td><td>40–42</td><td>34–36</td><td>30.5</td></tr>
                    <tr><td>XL</td><td>42–44</td><td>37–39</td><td>31.0</td></tr>
                  </tbody>
                </table>
              </div>
            )}

            <p className={styles.guideNote}>
              Measured flat on the garment. Between sizes? Take the larger size for a relaxed
              OFFHOUR drape, or contact our Concierge for exact piece measurements.
            </p>
          </div>
        </div>
      )}
    </>
  );
}

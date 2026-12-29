'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminContactMessage,
  AdminNotificationOutboxItem,
  AdminNotificationsListResponse,
} from '@offhour/shared';
import {
  deleteAdminContactMessage,
  getAdminContactMessages,
  getAdminNotifications,
  retryAdminNotification,
} from '@/lib/api';
import styles from './AdminConsole.module.css';

const PAGE_SIZE = 20;

export function AdminInboxPanel() {
  const [messages, setMessages] = useState<AdminContactMessage[]>([]);
  const [msgPage, setMsgPage] = useState(1);
  const [msgTotal, setMsgTotal] = useState(0);
  const [msgTotalPages, setMsgTotalPages] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [selected, setSelected] = useState<AdminContactMessage | null>(null);
  const [msgLoading, setMsgLoading] = useState(true);

  const [notifData, setNotifData] = useState<AdminNotificationsListResponse | null>(null);
  const [notifStatus, setNotifStatus] = useState<'' | 'PENDING' | 'SENT' | 'FAILED'>('');
  const [notifLoading, setNotifLoading] = useState(true);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const detailRef = useRef<HTMLElement>(null);

  const loadMessages = useCallback(async () => {
    setMsgLoading(true);
    setError(null);
    try {
      const res = await getAdminContactMessages({
        page: msgPage,
        pageSize: PAGE_SIZE,
        search: appliedSearch || undefined,
      });
      setMessages(res.items);
      setMsgTotal(res.total);
      setMsgTotalPages(res.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load contact messages.');
    } finally {
      setMsgLoading(false);
    }
  }, [msgPage, appliedSearch]);

  const loadNotifications = useCallback(async () => {
    setNotifLoading(true);
    try {
      const res = await getAdminNotifications({
        page: 1,
        pageSize: 20,
        status: notifStatus || undefined,
      });
      setNotifData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notification queue.');
    } finally {
      setNotifLoading(false);
    }
  }, [notifStatus]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleDeleteMessage = async (item: AdminContactMessage) => {
    if (inFlightRef.current) return;
    if (!window.confirm(`Permanently delete inquiry from ${item.email}?`)) return;
    inFlightRef.current = true;
    setBusyKey(`del:${item.id}`);
    setError(null);
    setOk(null);
    try {
      await deleteAdminContactMessage(item.id);
      if (selected?.id === item.id) setSelected(null);
      setOk('Contact message deleted.');
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete message.');
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  const handleRetryNotification = async (item: AdminNotificationOutboxItem) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusyKey(`retry:${item.id}`);
    setError(null);
    setOk(null);
    try {
      await retryAdminNotification(item.id);
      setOk('Notification queued for next scheduled delivery attempt.');
      await loadNotifications();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to queue retry.');
    } finally {
      inFlightRef.current = false;
      setBusyKey(null);
    }
  };

  return (
    <div className={styles.panelPage}>
      <div className="container">
        {error && (
          <div className={styles.alertError} role="alert">
            {error}
          </div>
        )}
        {ok && (
          <div className={styles.alertOk} role="status">
            {ok}
          </div>
        )}

        <section className={styles.section}>
          <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 16 }}>
            <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
              Contact Inbox ({msgTotal})
            </h2>
            <div className={styles.actionsInline}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setMsgPage(1);
                  setAppliedSearch(searchInput.trim());
                }}
                className={styles.actionsInline}
              >
                <input
                  type="search"
                  className={styles.input}
                  aria-label="Search contact messages"
                  placeholder="Search sender, subject, or text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
                <button type="submit" className={styles.btn} disabled={msgLoading}>
                  Search
                </button>
              </form>
              <button
                type="button"
                className={styles.btn}
                disabled={msgLoading}
                onClick={() => void loadMessages()}
              >
                Refresh
              </button>
            </div>
          </div>

          {msgLoading ? (
            <p className={styles.muted} aria-busy="true">
              Loading contact inquiries…
            </p>
          ) : messages.length === 0 ? (
            <p className={styles.muted}>No customer inquiries match the current filter.</p>
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Received</th>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Subject</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {messages.map((m) => (
                      <tr key={m.id}>
                        <td className="tabular-nums">
                          {new Date(m.createdAt).toLocaleString('en-IN')}
                        </td>
                        <td>{m.name}</td>
                        <td>{m.email}</td>
                        <td>{m.subject}</td>
                        <td>
                          <div className={styles.actionsInline}>
                            <button
                              type="button"
                              className={styles.btn}
                              onClick={() => {
                                setSelected(m);
                                setTimeout(() => {
                                  detailRef.current?.scrollIntoView({
                                    behavior: 'smooth',
                                    block: 'start',
                                  });
                                }, 40);
                              }}
                            >
                              Read
                            </button>
                            <button
                              type="button"
                              className={styles.btn}
                              disabled={busyKey !== null}
                              onClick={() => void handleDeleteMessage(m)}
                            >
                              {busyKey === `del:${m.id}` ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {msgTotalPages > 1 && (
                <div
                  className={styles.row}
                  style={{ justifyContent: 'space-between', marginTop: 16 }}
                >
                  <span className={styles.muted}>
                    Page {msgPage} of {msgTotalPages}
                  </span>
                  <div className={styles.actionsInline}>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={msgLoading || msgPage <= 1}
                      onClick={() => setMsgPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={msgLoading || msgPage >= msgTotalPages}
                      onClick={() => setMsgPage((p) => Math.min(msgTotalPages, p + 1))}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {selected && (
          <section ref={detailRef} className={styles.section}>
            <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <div>
                <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
                  {selected.subject}
                </h2>
                <p className={styles.muted} style={{ marginTop: 4 }}>
                  From {selected.name} ({selected.email}) ·{' '}
                  {new Date(selected.createdAt).toLocaleString('en-IN')}
                </p>
              </div>
              <button type="button" className={styles.btn} onClick={() => setSelected(null)}>
                Close
              </button>
            </div>

            <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65, marginBottom: 16 }}>
              {selected.message}
            </p>

            <div className={styles.actionsInline}>
              <a
                href={`mailto:${encodeURIComponent(selected.email)}?subject=${encodeURIComponent(
                  `Re: ${selected.subject}`
                )}`}
                className={styles.btnPrimary}
              >
                Reply via Email Client
              </a>
              <button
                type="button"
                className={styles.btn}
                disabled={busyKey !== null}
                onClick={() => void handleDeleteMessage(selected)}
              >
                {busyKey === `del:${selected.id}` ? 'Deleting…' : 'Delete Inquiry'}
              </button>
            </div>
          </section>
        )}

        <section className={styles.section}>
          <div className={styles.row} style={{ justifyContent: 'space-between', marginBottom: 16 }}>
            <div>
              <h2 className={`display-heading ${styles.sectionTitle}`} style={{ margin: 0 }}>
                Transactional Notification Outbox
              </h2>
              {notifData && (
                <p className={styles.muted} style={{ marginTop: 4 }}>
                  Pending: {notifData.summary.pending} · Sent: {notifData.summary.sent} · Failed:{' '}
                  {notifData.summary.failed} · Email Provider:{' '}
                  <strong>
                    {notifData.summary.providerConfigured ? 'Configured' : 'Not Configured'}
                  </strong>
                </p>
              )}
            </div>
            <div className={styles.actionsInline}>
              <select
                className={styles.select}
                aria-label="Filter notifications by status"
                value={notifStatus}
                onChange={(e) =>
                  setNotifStatus(e.target.value as '' | 'PENDING' | 'SENT' | 'FAILED')
                }
              >
                <option value="">All Statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="SENT">SENT</option>
                <option value="FAILED">FAILED</option>
              </select>
              <button
                type="button"
                className={styles.btn}
                disabled={notifLoading}
                onClick={() => void loadNotifications()}
              >
                Refresh
              </button>
            </div>
          </div>

          {notifLoading ? (
            <p className={styles.muted} aria-busy="true">
              Loading notification queue…
            </p>
          ) : !notifData || notifData.items.length === 0 ? (
            <p className={styles.muted}>No notification records match this filter.</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Created</th>
                    <th>Type</th>
                    <th>Recipient</th>
                    <th>Status</th>
                    <th>Retries</th>
                    <th>Last Error</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {notifData.items.map((n) => (
                    <tr key={n.id}>
                      <td className="tabular-nums">
                        {new Date(n.createdAt).toLocaleString('en-IN')}
                      </td>
                      <td>{n.type}</td>
                      <td>{n.recipient}</td>
                      <td>
                        <span className={styles.badge}>{n.status}</span>
                      </td>
                      <td className="tabular-nums">
                        {n.retryCount}/{n.maxRetries}
                      </td>
                      <td>{n.lastError ?? '—'}</td>
                      <td>
                        {n.status === 'FAILED' ? (
                          <button
                            type="button"
                            className={styles.btn}
                            disabled={busyKey !== null}
                            onClick={() => void handleRetryNotification(n)}
                          >
                            {busyKey === `retry:${n.id}` ? 'Queueing…' : 'Queue Retry'}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

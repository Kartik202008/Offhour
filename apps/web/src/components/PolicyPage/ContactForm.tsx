'use client';

import { useState, type FormEvent } from 'react';
import { ApiError, sendContactMessage } from '@/lib/api';
import styles from './PolicyPage.module.css';

export function ContactForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await sendContactMessage({
        name: name.trim(),
        email: email.trim(),
        subject: subject.trim(),
        message: message.trim(),
      });
      setSuccess(res.message);
      setName('');
      setEmail('');
      setSubject('');
      setMessage('');
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to send your message. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <div className={styles.field}>
        <label htmlFor="contact-name" className={styles.label}>
          Full Name
        </label>
        <input
          id="contact-name"
          type="text"
          required
          minLength={2}
          className={styles.input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Your name"
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="contact-email" className={styles.label}>
          Email Address
        </label>
        <input
          id="contact-email"
          type="email"
          required
          className={styles.input}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="contact-subject" className={styles.label}>
          Subject
        </label>
        <input
          id="contact-subject"
          type="text"
          required
          minLength={3}
          className={styles.input}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Order support, sizing, return or inquiry"
        />
      </div>

      <div className={styles.field}>
        <label htmlFor="contact-message" className={styles.label}>
          Message
        </label>
        <textarea
          id="contact-message"
          required
          minLength={10}
          className={styles.textarea}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Include your Order Number if writing about an existing purchase."
        />
      </div>

      {error && (
        <p className={styles.feedbackErr} role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className={styles.feedbackOk} role="status">
          {success}
        </p>
      )}

      <button type="submit" className={styles.submitBtn} disabled={submitting}>
        {submitting ? 'Sending…' : 'Send Inquiry'}
      </button>
    </form>
  );
}

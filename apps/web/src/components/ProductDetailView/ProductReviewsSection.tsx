'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { BadgeCheck, Star, Trash2 } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import {
  ApiError,
  deleteProductReview,
  getProductReviews,
  submitProductReview,
  type ProductReviewItem,
  type ProductReviewsResponse,
} from '@/lib/api';
import styles from './ProductExtras.module.css';

export function ProductReviewsSection({ slug }: { slug: string }) {
  const { user, isAuthenticated } = useAuth();
  const [data, setData] = useState<ProductReviewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const res = await getProductReviews(slug);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load reviews.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmitting(true);
    try {
      await submitProductReview(slug, {
        rating,
        title: title.trim() || undefined,
        comment: comment.trim(),
      });
      setFeedback({ type: 'ok', text: 'Your review has been saved.' });
      setTitle('');
      setComment('');
      await load();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to submit review.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (review: ProductReviewItem) => {
    setFeedback(null);
    try {
      await deleteProductReview(slug, review.id);
      setFeedback({ type: 'ok', text: 'Review deleted.' });
      await load();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to delete review.',
      });
    }
  };

  const summary = data?.summary;
  const reviews = data?.items ?? [];

  return (
    <section className={styles.reviewsSection} aria-labelledby="reviews-heading">
      <div className={styles.reviewsHeader}>
        <div>
          <span className="eyebrow">Client Impressions</span>
          <h2 id="reviews-heading" className={`display-heading ${styles.reviewsTitle}`}>
            Reviews &amp; Ratings
          </h2>
        </div>

        {summary && summary.totalReviews > 0 && (
          <div className={styles.ratingSummary}>
            <span className={`${styles.avgNumber} tabular-nums`}>
              {summary.averageRating.toFixed(1)}
            </span>
            <div>
              <div className={styles.starsRow} aria-label={`${summary.averageRating} out of 5 stars`}>
                {[1, 2, 3, 4, 5].map((s) => (
                  <Star
                    key={s}
                    size={15}
                    strokeWidth={1.5}
                    fill={s <= Math.round(summary.averageRating) ? 'currentColor' : 'none'}
                  />
                ))}
              </div>
              <span className={styles.reviewCount}>
                {summary.totalReviews} {summary.totalReviews === 1 ? 'review' : 'reviews'}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className={styles.reviewsGrid}>
        <div className={styles.reviewsListCol}>
          {loading && <p className={styles.mutedText}>Loading reviews…</p>}
          {error && <p className={styles.pincodeErr}>{error}</p>}
          {!loading && !error && reviews.length === 0 && (
            <p className={styles.mutedText}>
              No reviews yet. Be the first to share how this piece fits and feels.
            </p>
          )}
          {reviews.map((review) => {
            const canDelete =
              user && (user.id === review.userId || user.isAdminAuthorized === true);
            return (
              <article key={review.id} className={styles.reviewCard}>
                <div className={styles.reviewTop}>
                  <div className={styles.starsRow}>
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        size={13}
                        strokeWidth={1.5}
                        fill={s <= review.rating ? 'currentColor' : 'none'}
                      />
                    ))}
                  </div>
                  <div className={styles.reviewMeta}>
                    <span className={styles.reviewAuthor}>{review.authorName}</span>
                    {review.isVerifiedPurchase && (
                      <span className={styles.verifiedBadge}>
                        <BadgeCheck size={12} strokeWidth={1.8} aria-hidden="true" />
                        Verified Purchase
                      </span>
                    )}
                    <span className={styles.reviewDate}>
                      {new Date(review.createdAt).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(review)}
                        className={styles.deleteBtn}
                        aria-label="Delete review"
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                </div>
                {review.title && <h3 className={styles.reviewHeading}>{review.title}</h3>}
                <p className={styles.reviewBody}>{review.comment}</p>
              </article>
            );
          })}
        </div>

        <div className={styles.reviewFormCol}>
          <h3 className={styles.formTitle}>Write a Review</h3>
          {!isAuthenticated ? (
            <p className={styles.mutedText}>
              <Link href={`/login?next=${encodeURIComponent(`/products/${slug}`)}`} className={styles.inlineLink}>
                Sign in
              </Link>{' '}
              to rate this garment and share your feedback.
            </p>
          ) : (
            <form className={styles.reviewForm} onSubmit={handleSubmit}>
              <div>
                <span className={styles.fieldLabel}>Rating</span>
                <div className={styles.starPicker} role="radiogroup" aria-label="Select star rating">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={rating === s}
                      aria-label={`${s} star${s > 1 ? 's' : ''}`}
                      onClick={() => setRating(s)}
                      className={styles.starBtn}
                    >
                      <Star
                        size={19}
                        strokeWidth={1.5}
                        fill={s <= rating ? 'currentColor' : 'none'}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Headline (optional)</span>
                <input
                  type="text"
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Crisp drape and true fit"
                  className={styles.input}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Your Review</span>
                <textarea
                  required
                  minLength={5}
                  maxLength={2000}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share notes on fabric, sizing, or finish…"
                  className={styles.textarea}
                />
              </label>

              {feedback && (
                <p
                  className={feedback.type === 'ok' ? styles.pincodeOk : styles.pincodeErr}
                  role={feedback.type === 'ok' ? 'status' : 'alert'}
                >
                  {feedback.text}
                </p>
              )}

              <button type="submit" className={styles.submitBtn} disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit Review'}
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

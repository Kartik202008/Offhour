import { z } from 'zod';

export const CreateProductReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  comment: z.string().trim().min(5, 'Please write at least 5 characters').max(2000),
});

export type CreateProductReviewInput = z.infer<typeof CreateProductReviewSchema>;

export const ProductReviewItemSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  userId: z.string().uuid(),
  authorName: z.string(),
  rating: z.number().int().min(1).max(5),
  title: z.string().nullable(),
  comment: z.string(),
  isVerifiedPurchase: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type ProductReviewItem = z.infer<typeof ProductReviewItemSchema>;

export const ProductReviewsResponseSchema = z.object({
  items: z.array(ProductReviewItemSchema),
  summary: z.object({
    totalReviews: z.number().int().nonnegative(),
    averageRating: z.number().nonnegative(),
    distribution: z.record(z.string(), z.number().int().nonnegative()),
  }),
});

export type ProductReviewsResponse = z.infer<typeof ProductReviewsResponseSchema>;

export const NewsletterSubscribeSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(200),
});

export type NewsletterSubscribeInput = z.infer<typeof NewsletterSubscribeSchema>;

export const CreateContactMessageSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name').max(120),
  email: z.string().trim().email('Please enter a valid email address').max(200),
  subject: z.string().trim().min(3, 'Please enter a subject').max(160),
  message: z.string().trim().min(10, 'Please enter a message (min 10 characters)').max(3000),
});

export type CreateContactMessageInput = z.infer<typeof CreateContactMessageSchema>;

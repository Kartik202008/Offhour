import { z } from 'zod';

export const AddressSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  label: z.string().nullable(),
  recipientName: z.string(),
  phone: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string(),
  country: z.string(),
  isDefault: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type Address = z.infer<typeof AddressSchema>;

const CountryCodeSchema = z
  .string()
  .trim()
  .length(2, 'Country must be a 2-letter ISO code')
  .transform((v) => v.toUpperCase());

export const CreateAddressSchema = z
  .object({
    label: z.string().trim().min(1).max(60).nullable().optional(),
    recipientName: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(7).max(24),
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().min(1).max(200).nullable().optional(),
    city: z.string().trim().min(1).max(100),
    state: z.string().trim().min(1).max(100),
    postalCode: z.string().trim().min(3).max(20),
    country: CountryCodeSchema.default('IN'),
    isDefault: z.boolean().optional(),
  })
  .strict();

export type CreateAddressInput = z.infer<typeof CreateAddressSchema>;

export const UpdateAddressSchema = z
  .object({
    label: z.string().trim().min(1).max(60).nullable().optional(),
    recipientName: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().min(7).max(24).optional(),
    line1: z.string().trim().min(1).max(200).optional(),
    line2: z.string().trim().min(1).max(200).nullable().optional(),
    city: z.string().trim().min(1).max(100).optional(),
    state: z.string().trim().min(1).max(100).optional(),
    postalCode: z.string().trim().min(3).max(20).optional(),
    country: CountryCodeSchema.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export type UpdateAddressInput = z.infer<typeof UpdateAddressSchema>;

export const AddressResponseSchema = z.object({
  address: AddressSchema,
});

export type AddressResponse = z.infer<typeof AddressResponseSchema>;

export const AddressesResponseSchema = z.object({
  items: z.array(AddressSchema),
});

export type AddressesResponse = z.infer<typeof AddressesResponseSchema>;

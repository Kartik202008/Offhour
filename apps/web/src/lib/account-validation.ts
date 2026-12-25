import type { CreateAddressInput, UpdateAddressInput } from '@offhour/shared';

export interface AddressFormFields {
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

export type AddressFieldErrors = Partial<Record<keyof AddressFormFields, string>>;

export const EMPTY_ADDRESS_FORM: AddressFormFields = {
  label: '',
  recipientName: '',
  phone: '',
  line1: '',
  line2: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'IN',
  isDefault: false,
};

const INDIA_PIN_PATTERN = /^[1-9][0-9]{5}$/;
const INTL_POSTAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 -]{1,18}[A-Za-z0-9]$/;
const PHONE_CHARS_PATTERN = /^[0-9+\-()\s]+$/;

export function validateProfileName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter your full name.';
  if (trimmed.length > 120) return 'Name must be 120 characters or fewer.';
  return null;
}

export function validateAddressForm(fields: AddressFormFields): AddressFieldErrors | null {
  const errors: AddressFieldErrors = {};

  const label = fields.label.trim();
  if (label.length > 60) {
    errors.label = 'Label must be 60 characters or fewer.';
  }

  const recipientName = fields.recipientName.trim();
  if (!recipientName) {
    errors.recipientName = 'Enter the recipient name.';
  } else if (recipientName.length > 120) {
    errors.recipientName = 'Recipient name must be 120 characters or fewer.';
  }

  const phone = fields.phone.trim();
  const digitsOnly = phone.replace(/\D/g, '');
  if (!phone) {
    errors.phone = 'Enter a contact phone number.';
  } else if (!PHONE_CHARS_PATTERN.test(phone) || phone.length < 7 || phone.length > 24) {
    errors.phone = 'Enter a valid phone number (7–24 characters).';
  } else if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    errors.phone = 'Phone number must contain 7 to 15 digits.';
  }

  const line1 = fields.line1.trim();
  if (!line1) {
    errors.line1 = 'Enter street address line 1.';
  } else if (line1.length > 200) {
    errors.line1 = 'Address line 1 must be 200 characters or fewer.';
  }

  const line2 = fields.line2.trim();
  if (line2.length > 200) {
    errors.line2 = 'Address line 2 must be 200 characters or fewer.';
  }

  const city = fields.city.trim();
  if (!city) {
    errors.city = 'Enter the city.';
  } else if (city.length > 100) {
    errors.city = 'City must be 100 characters or fewer.';
  }

  const state = fields.state.trim();
  if (!state) {
    errors.state = 'Enter the state or province.';
  } else if (state.length > 100) {
    errors.state = 'State must be 100 characters or fewer.';
  }

  const country = fields.country.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) {
    errors.country = 'Use a 2-letter ISO country code (e.g. IN, US, GB).';
  }

  const postalCode = fields.postalCode.trim();
  if (!postalCode) {
    errors.postalCode = 'Enter a postal / PIN code.';
  } else if (country === 'IN' && !INDIA_PIN_PATTERN.test(postalCode)) {
    errors.postalCode = 'Enter a valid 6-digit Indian PIN code.';
  } else if (country !== 'IN' && !INTL_POSTAL_PATTERN.test(postalCode)) {
    errors.postalCode = 'Enter a valid postal code (3–20 characters).';
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

export function toCreateAddressPayload(fields: AddressFormFields): CreateAddressInput {
  return {
    label: fields.label.trim() ? fields.label.trim() : null,
    recipientName: fields.recipientName.trim(),
    phone: fields.phone.trim(),
    line1: fields.line1.trim(),
    line2: fields.line2.trim() ? fields.line2.trim() : null,
    city: fields.city.trim(),
    state: fields.state.trim(),
    postalCode: fields.postalCode.trim(),
    country: fields.country.trim().toUpperCase(),
    isDefault: fields.isDefault,
  };
}

export function toUpdateAddressPayload(fields: AddressFormFields): UpdateAddressInput {
  return {
    label: fields.label.trim() ? fields.label.trim() : null,
    recipientName: fields.recipientName.trim(),
    phone: fields.phone.trim(),
    line1: fields.line1.trim(),
    line2: fields.line2.trim() ? fields.line2.trim() : null,
    city: fields.city.trim(),
    state: fields.state.trim(),
    postalCode: fields.postalCode.trim(),
    country: fields.country.trim().toUpperCase(),
    isDefault: fields.isDefault,
  };
}

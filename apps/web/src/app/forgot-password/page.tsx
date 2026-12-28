import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/AuthForm/ForgotPasswordForm';

export const metadata: Metadata = {
  title: 'Forgot Password — OFFHOUR',
  description: 'Request a secure password reset link for your OFFHOUR account.',
};

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}

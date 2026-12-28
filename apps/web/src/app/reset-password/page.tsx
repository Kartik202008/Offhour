import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/AuthForm/ResetPasswordForm';

export const metadata: Metadata = {
  title: 'Reset Password — OFFHOUR',
  description: 'Set a new password for your OFFHOUR account.',
};

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordForm />
    </Suspense>
  );
}

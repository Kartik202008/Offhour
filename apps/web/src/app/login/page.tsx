import { Suspense } from 'react';
import { LoginForm } from '@/components/AuthForm/LoginForm';

export const metadata = {
  title: 'Sign In — OFFHOUR',
  description: 'Sign in to your OFFHOUR member account.',
};

export default function LoginPage() {
  return (
    <Suspense fallback={<main aria-busy="true" />}>
      <LoginForm />
    </Suspense>
  );
}

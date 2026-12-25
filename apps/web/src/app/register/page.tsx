import { Suspense } from 'react';
import { RegisterForm } from '@/components/AuthForm/RegisterForm';

export const metadata = {
  title: 'Register — OFFHOUR',
  description: 'Create an OFFHOUR customer account.',
};

export default function RegisterPage() {
  return (
    <Suspense fallback={<main aria-busy="true" />}>
      <RegisterForm />
    </Suspense>
  );
}

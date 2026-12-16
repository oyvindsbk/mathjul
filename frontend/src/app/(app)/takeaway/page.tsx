import type { Metadata } from 'next';
import TakeawayClient from './client';

export const metadata: Metadata = {
  title: 'Takeaway',
};

export default function TakeawayPage() {
  return <TakeawayClient />;
}

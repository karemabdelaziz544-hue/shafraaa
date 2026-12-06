import { redirect } from 'next/navigation';

export default function PosRedirectPage() {
  redirect('/sales/new');
}

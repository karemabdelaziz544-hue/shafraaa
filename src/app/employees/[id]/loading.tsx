import { TablePageSkeleton } from '@/components/ui/skeleton';

export default function EmployeeDetailLoading() {
  return <TablePageSkeleton columns={5} rows={5} />;
}

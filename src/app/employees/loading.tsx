import { TablePageSkeleton } from '@/components/ui/skeleton';

export default function EmployeesLoading() {
  return <TablePageSkeleton columns={5} rows={4} />;
}

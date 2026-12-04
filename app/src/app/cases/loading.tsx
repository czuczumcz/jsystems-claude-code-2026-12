import { CaseTableSkeleton } from "@/components/case-list/case-table-skeleton";

export default function Loading() {
  return (
    <>
      <h1 className="mb-6 text-[30px] leading-10 font-semibold text-heading">Sprawy</h1>
      <CaseTableSkeleton />
    </>
  );
}

import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <>
      <Skeleton className="mb-6 h-10 w-80" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-[560px] lg:col-span-2" />
        <Skeleton className="h-[560px]" />
      </div>
    </>
  );
}

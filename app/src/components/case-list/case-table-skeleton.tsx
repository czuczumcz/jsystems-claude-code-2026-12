import { Skeleton } from "@/components/ui/skeleton";

export function CaseTableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4"
      aria-busy="true"
      aria-label="Ładowanie spraw"
    >
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full" />
      ))}
    </div>
  );
}

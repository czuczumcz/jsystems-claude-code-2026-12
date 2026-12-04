import Link from "next/link";
import { CaseTable } from "@/components/case-list/case-table";
import { buttonVariants } from "@/components/ui/button";
import { getCaseRepository } from "@/server/db/repositories/case-repository";
import { cn } from "cn";

// Reads SQLite at request time; never prerender.
export const dynamic = "force-dynamic";

export default async function CasesPage({ searchParams }: { searchParams: Promise<{ cursor?: string | string[] }> }) {
  const { cursor } = await searchParams;
  const { rows, nextCursor } = getCaseRepository().listCases({
    limit: 50,
    cursor: typeof cursor === "string" ? cursor : null,
  });

  return (
    <>
      <h1 className="mb-6 text-[30px] leading-10 font-semibold text-heading">Sprawy</h1>
      <CaseTable rows={rows} />
      {nextCursor ? (
        <div className="mt-6 flex justify-end">
          <Link
            href={`/cases?cursor=${encodeURIComponent(nextCursor)}`}
            className={cn(buttonVariants({ variant: "brand-secondary" }))}
          >
            Następna strona
          </Link>
        </div>
      ) : null}
    </>
  );
}

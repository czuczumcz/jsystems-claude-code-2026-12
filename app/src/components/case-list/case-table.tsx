import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  PENDING_FINAL_DECISION,
  caseTypeLabel,
  decisionLabel,
  decisionSourceLabel,
  reasonLabel,
  routingLabel,
  type CaseListRow,
} from "@/shared";
import { cn } from "cn";

const dateTimeFormat = new Intl.DateTimeFormat("pl-PL", { dateStyle: "short", timeStyle: "short" });

function formatCreatedAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormat.format(date);
}

const EMPTY = "—";

/** Pure presentational case list (AC-50). The whole row is clickable through a stretched anchor in the first cell. */
export function CaseTable({ rows }: { rows: CaseListRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-border bg-background-mint py-16 text-center">
        <p className="text-lg font-semibold text-heading">Brak zapisanych spraw</p>
        <Link href="/cases/new" className={cn(buttonVariants({ variant: "brand" }))}>
          Nowa sprawa
        </Link>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-background">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Utworzono</TableHead>
            <TableHead>Typ</TableHead>
            <TableHead>Produkt</TableHead>
            <TableHead>Przyczyna</TableHead>
            <TableHead>Propozycja</TableHead>
            <TableHead>Routing</TableHead>
            <TableHead>Decyzja końcowa</TableHead>
            <TableHead>Źródło</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} className="relative cursor-pointer hover:bg-background-peach-light">
              <TableCell>
                <Link
                  href={`/cases/${row.id}`}
                  className="font-semibold text-primary hover:underline after:absolute after:inset-0"
                >
                  {formatCreatedAt(row.createdAt)}
                </Link>
              </TableCell>
              <TableCell>{caseTypeLabel(row.caseType)}</TableCell>
              <TableCell>{row.productName}</TableCell>
              <TableCell>{reasonLabel(row.reasonCategory)}</TableCell>
              <TableCell>{row.proposalDecision ? decisionLabel(row.proposalDecision) : EMPTY}</TableCell>
              <TableCell>{row.routing ? routingLabel(row.routing) : EMPTY}</TableCell>
              <TableCell>{row.finalDecision ? decisionLabel(row.finalDecision) : PENDING_FINAL_DECISION}</TableCell>
              <TableCell>{row.decisionSource ? decisionSourceLabel(row.decisionSource) : EMPTY}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

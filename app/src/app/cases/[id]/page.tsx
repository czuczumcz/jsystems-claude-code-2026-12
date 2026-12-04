import { notFound } from "next/navigation";
import { CaseWorkspace } from "@/components/case/case-workspace";
import { getCaseServiceDeps, getCaseViewOrThrow } from "@/server/services/case-service";
import { ApiException } from "@/server/services/case-service/http";
import { caseTypeLabel, categoryLabel } from "@/shared";

// Reads SQLite at request time; never prerender.
export const dynamic = "force-dynamic";

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let view;
  try {
    view = getCaseViewOrThrow(getCaseServiceDeps(), id);
  } catch (err) {
    if (err instanceof ApiException && err.status === 404) notFound();
    throw err;
  }
  return (
    <>
      <h1 className="mb-1 text-[30px] leading-10 font-semibold text-heading">
        {caseTypeLabel(view.form.caseType)}: {view.form.modelName}
      </h1>
      <p className="mb-6 text-text-secondary">
        {categoryLabel(view.form.category)}
      </p>
      <CaseWorkspace initialView={view} />
    </>
  );
}

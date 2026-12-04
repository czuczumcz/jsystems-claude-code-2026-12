import { CaseForm } from "@/components/form/case-form";
import { getConfig } from "@/server/config";

// The business date comes from server config at request time.
export const dynamic = "force-dynamic";

export default function NewCasePage() {
  const { businessDate } = getConfig();
  return (
    <>
      <h1 className="mb-6 text-[30px] leading-10 font-semibold text-heading">Nowa sprawa</h1>
      <CaseForm businessDate={businessDate} />
    </>
  );
}

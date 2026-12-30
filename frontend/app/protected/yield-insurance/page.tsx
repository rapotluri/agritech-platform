import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import dynamic from "next/dynamic";

const YieldInsuranceWizard = dynamic(
  () => import("@/components/yield-insurance/YieldInsuranceWizard"),
  { ssr: false }
);

export default async function YieldInsurancePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return redirect("/sign-in");
  }

  return <YieldInsuranceWizard />;
}

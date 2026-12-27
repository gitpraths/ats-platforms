import { useState } from "react";
import { UserPlus } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../components/ui/tabs";
import { EnrolmentsTab } from "../components/training/EnrolmentsTab";
import { CohortEnrolTab } from "../components/training/CohortEnrolTab";
import { EnrolmentDialog } from "../components/training/EnrolmentDialog";
import { usePermissions } from "../hooks/usePermissions";
import type { TrainingStatus } from "../types";

export interface PrefilterToEnrolments {
  training_id?: string;
  date_from?: string;
  status?: TrainingStatus[];
}

export default function Training() {
  const [tab, setTab] = useState<"enrolments" | "cohort">("enrolments");
  const [showAddModal, setShowAddModal] = useState(false);
  // Allows the Cohort tab to push the user to Enrolments with pre-applied filters
  // after a successful bulk enrol.
  const [prefilter, setPrefilter] = useState<PrefilterToEnrolments | undefined>(undefined);

  const { hasPermission, isAdmin } = usePermissions();
  const canEnrol = isAdmin || hasPermission("training:enroll");

  function viewEnrolments(filters: PrefilterToEnrolments) {
    setPrefilter(filters);
    setTab("enrolments");
  }

  return (
    <div className="h-[calc(100vh-3.5rem)] bg-[#F1F5F9] p-2.5 sm:p-3 flex flex-col overflow-hidden">
      <div className="w-full max-w-7xl xl:max-w-[1500px] 2xl:max-w-[1600px] mx-auto h-full border border-slate-200 rounded-2xl shadow-sm bg-[#F8FAFC] p-3 sm:p-4 flex flex-col min-h-0 overflow-hidden gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as "enrolments" | "cohort")} className="flex-1 min-h-0 flex flex-col gap-2">
          <div className="flex-none flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Training Program</h1>
              <TabsList className="h-8">
                <TabsTrigger value="enrolments" className="text-xs px-3 py-1">Enrolments</TabsTrigger>
                {canEnrol && <TabsTrigger value="cohort" className="text-xs px-3 py-1">Cohort enrol</TabsTrigger>}
              </TabsList>
            </div>
            {canEnrol && (
              <button
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#e88e2e] text-white rounded-lg text-xs font-medium hover:bg-[#d07d20] shadow-sm transition"
              >
                <UserPlus size={14} /> + Add Candidate
              </button>
            )}
          </div>

          <TabsContent value="enrolments" className="mt-0 flex-1 min-h-0 flex flex-col overflow-hidden">
            <EnrolmentsTab prefilter={prefilter} onPrefilterConsumed={() => setPrefilter(undefined)} />
          </TabsContent>

          {canEnrol && (
            <TabsContent value="cohort" className="mt-0 flex-1 min-h-0 overflow-y-auto pr-1">
              <CohortEnrolTab onViewEnrolments={viewEnrolments} />
            </TabsContent>
          )}
        </Tabs>

        {showAddModal && (
          <EnrolmentDialog
            enrolment={null}
            onClose={() => setShowAddModal(false)}
          />
        )}
      </div>
    </div>
  );
}

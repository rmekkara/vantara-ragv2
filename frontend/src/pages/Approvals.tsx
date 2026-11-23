import { AnimatePresence, motion } from "framer-motion";
import { ShieldCheck } from "../components/icons";
import { useState } from "react";
import { useApi, useIdentity } from "../api";
import ApprovalCard from "../components/ApprovalCard";
import { Segmented } from "../components/controls";
import { Swap } from "../components/motion";
import { Empty, Err, PageHead, PageSkeleton } from "../components/ui";
import { dur, ease } from "../design/motion";

export const cardPresence = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: { duration: dur.base, ease: ease.out } },
  exit: { opacity: 0, height: 0, marginBottom: 0, transition: { duration: dur.base, ease: ease.out } },
};

export default function Approvals() {
  const id = useIdentity();
  const [status, setStatus] = useState("PENDING");
  const [mine, setMine] = useState<"all" | "mine">("all");
  const { data, error, reload } = useApi<any[]>(`/api/approvals${status ? `?status=${status}` : ""}`, 4000);
  const rows = (data ?? []).filter((a) => mine === "all" || a.required_role === id.role);
  return (
    <>
      <PageHead title="Approvals" sub="Every human gate in one inbox. The server enforces the approver role on every decision." />
      <div className="filters">
        <Segmented label="Status" value={status} onChange={setStatus}
          options={[["PENDING", "Pending"], ["APPROVED", "Approved"], ["REJECTED", "Rejected"], ["ACKNOWLEDGED", "Acknowledged"], ["", "All"]]} />
        <Segmented label="Scope" value={mine} onChange={setMine} options={[["all", "All gates"], ["mine", `My role · ${id.role}`]]} />
      </div>
      <Err e={error} />
      <Swap k={data ? `d${status}` : "l"}>
        {!data ? <PageSkeleton rows={4} /> : (
          <div>
            <AnimatePresence initial={false}>
              {rows.map((a) => (
                <motion.div key={a.approval_id} layout {...cardPresence} style={{ marginBottom: 16, overflow: "hidden" }}>
                  <ApprovalCard a={a} onDone={reload} />
                </motion.div>
              ))}
            </AnimatePresence>
            {!rows.length && <Empty icon={ShieldCheck}>{status === "PENDING" ? "Nothing is waiting for a decision." : "No approvals in this view."}</Empty>}
          </div>
        )}
      </Swap>
    </>
  );
}

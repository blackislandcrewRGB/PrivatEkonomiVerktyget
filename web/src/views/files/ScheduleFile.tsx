import { useEffect, useState } from "react";
import { getJson, uploadSchedule, type SchedulePreview, type WorkSite } from "../../api";
import { Card } from "../../components/Card";
import { navigate, scrollToAnchor } from "../../shell/routes";
import { ScheduleImport } from "../commute/ScheduleImport";
import { FileCard, SavedCard } from "./FileCard";

/** Arbetsschemat before it is saved: the same preview as in Pendling › Pass per månad. */
export function ScheduleFile({ file, onSaved, onClose }: { file: File; onSaved: () => void; onClose: () => void }) {
  const [read, setRead] = useState<{ preview: SchedulePreview; sites: WorkSite[] } | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([uploadSchedule(file), getJson<WorkSite[]>("/work-sites")]).then(
      ([preview, sites]) => setRead({ preview, sites }),
      (e) => setError((e as Error).message),
    );
  }, [file]);
  if (saved)
    return (
      <SavedCard
        text="Schemat är inläst."
        show="Visa passen"
        onShow={() => {
          navigate("commute");
          scrollToAnchor("shifts-title");
        }}
      />
    );
  if (!read) return <FileCard title="Arbetsschema" error={error} onClose={onClose} />;
  return (
    <Card aria-label="Arbetsschema" className="flow-root p-0 pt-4 sm:p-0 sm:pt-5">
      <ScheduleImport
        file={file}
        {...read}
        onCancel={onClose}
        onDone={() => {
          setSaved(true);
          onSaved();
        }}
      />
    </Card>
  );
}

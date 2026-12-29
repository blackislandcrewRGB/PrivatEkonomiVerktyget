import type { ReactNode } from "react";
import { CircleCheck } from "lucide-react";
import { Card } from "../../components/Card";
import { BUTTON } from "../settings/ui";

/** A dropped file's preview: what it is, what it says, and its own save button. */
export function FileCard({
  title,
  error,
  save,
  onClose,
  children,
}: {
  title: string;
  error?: string | null;
  save?: { label: string; run: () => void; disabled?: boolean };
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Card aria-label={title} className="space-y-3 text-[13px]">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
      {error && (
        <p role="alert" className="text-alarm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {save && (
          <button type="button" className={BUTTON.blue} disabled={save.disabled} onClick={save.run}>
            {save.label}
          </button>
        )}
        <button type="button" className={BUTTON.link} onClick={onClose}>
          {save ? "Avbryt" : "Stäng"}
        </button>
      </div>
    </Card>
  );
}

/** What was saved, with the way to where it is shown. */
export function SavedCard({ text, show, onShow }: { text: string; show: string; onShow: () => void }) {
  return (
    <Card role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
      <span className="flex min-w-0 flex-1 basis-64 items-center gap-2 font-medium text-positive-text">
        <CircleCheck className="size-4 shrink-0" aria-hidden /> {text}
      </span>
      <button type="button" className={BUTTON.link} onClick={onShow}>
        {show}
      </button>
    </Card>
  );
}

import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";
import { requestIntent } from "./intents";
import { navigate, type ViewId } from "./routes";

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

/**
 * A file dropped anywhere in the window goes to Fyll i, which says what it
 * is; Importer has the same inbox, so there it stays. A drop zone of a
 * view's own comes first: it has then prevented the browser's own handling.
 */
export function WindowDrop({ view }: { view: ViewId }) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // dragover keeps coming while the file is held there; when it stops, the file has left.
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      setOver(!e.defaultPrevented);
      e.preventDefault();
      clearTimeout(timer);
      timer = setTimeout(() => setOver(false), 200);
    };
    const onDrop = (e: DragEvent) => {
      setOver(false);
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const files = [...e.dataTransfer!.files];
      if (!files.length) return;
      if (view !== "fillin" && view !== "imports") navigate("fillin");
      requestIntent({ kind: "files.dropped", files });
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [view]);
  if (!over) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 nav:bottom-8" role="status">
      <p className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-[13px] font-semibold text-white shadow-panel">
        <ArrowUp className="size-4" aria-hidden /> Släpp filen så ser verktyget vad det är
      </p>
    </div>
  );
}

import { useRef, useState } from "react";
import { FileInbox, type FileInboxHandle } from "../files/FileInbox";
import { ManualData } from "./ManualDataView";

/**
 * Fyll i (/fyll-i): the one place to remember. Any file is dropped at the
 * top and shown before it is saved; below is everything the tool has to be
 * told, by when it is done, each row with its file or the form it is typed in.
 */
export function FillInView({ onSaved }: { onSaved: () => void }) {
  const inbox = useRef<FileInboxHandle>(null);
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-6">
      <FileInbox
        ref={inbox}
        onSaved={() => {
          setVersion((v) => v + 1);
          onSaved();
        }}
      />
      <ManualData version={version} onPick={() => inbox.current?.pick()} />
    </div>
  );
}

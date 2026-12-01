import { m } from "@gousset/i18n/messages";
import { Button } from "@gousset/ui/components/button";
import { ImportPrompt } from "@gousset/ui/components/import-prompt";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { chooseLibraryVersion } from "@/functions/import-profiles";
import { profileRefusalMessage } from "@/i18n/imports";
import { whileBusy } from "@/lib/while-busy";
import { importKeys, importQueries } from "@/queries/imports";

// What the import screen says of the user's copies of library profiles (#258), above his imports:
// those brought up to date on their own, said once (the screen's read of them is the write that
// forgets them), and his changed ones the library has a newer version of, until he takes it or
// keeps his own. Motion: none of their own; a notice the user answered goes at once.

/** The library's notices, each in an inset line, the choices of a changed copy beside it. */
export function LibraryNotices() {
  const { data: notices } = useQuery(importQueries.notices());
  const queryClient = useQueryClient();
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  const [refused, setRefused] = useState<{ readonly id: string; readonly message: string }>();

  if (notices === undefined) {
    return null;
  }

  const choose = (profileId: string, choice: "take" | "keep") =>
    whileBusy(
      (pending) => setBusy(pending ? profileId : undefined),
      async () => {
        const answer = await chooseLibraryVersion({ data: { profileId, choice } });

        if ("refused" in answer) {
          setRefused({ id: profileId, message: profileRefusalMessage(answer) });

          return;
        }

        setRefused(undefined);
        setAnswered(new Set([...answered, profileId]));
        await queryClient.invalidateQueries({ queryKey: importKeys.profiles() });
      },
    );

  return (
    <>
      {notices.updated.map((each) => (
        <ImportPrompt
          key={`updated-${each.id}`}
          message={m.importLibraryUpdated({ name: each.name, version: String(each.to) })}
        />
      ))}
      {notices.newer
        .filter((each) => !answered.has(each.id))
        .map((each) => (
          <ImportPrompt
            key={`newer-${each.id}`}
            message={m.importLibraryNewer({
              name: each.name,
              version: String(each.newer),
              taken: String(each.version),
            })}
            actions={
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy !== undefined}
                  onClick={async () => choose(each.id, "keep")}
                >
                  {m.importLibraryKeep()}
                </Button>
                <Button
                  size="sm"
                  loading={busy === each.id}
                  disabled={busy !== undefined}
                  onClick={async () => choose(each.id, "take")}
                >
                  {m.importLibraryTake({ version: String(each.newer) })}
                </Button>
              </>
            }
            error={refused?.id === each.id ? refused.message : undefined}
          />
        ))}
    </>
  );
}

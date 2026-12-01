import type { Look } from "@gousset/core/look";
import type { AvatarFace } from "@gousset/ui/components/avatar";

import { logoAnswerOf, logoFileRefusal } from "./merchant-logo";
import type { LogoAnswer } from "./merchant-logo";

// A bank's logo (#209), as the pages show it and upload it: `/api/institutions/$institutionId/logo`,
// which answers as a merchant's logo route does (#204).

/** Where a bank's logo is read, set and removed. */
const logoPath = (institutionId: string) =>
  `/api/institutions/${encodeURIComponent(institutionId)}/logo`;

/** The logo's address, its version named so that a browser keeps it; undefined for none. */
export function institutionLogoSrc(institutionId: string, look: Look): string | undefined {
  return look.logo === null
    ? undefined
    : `${logoPath(institutionId)}?v=${encodeURIComponent(look.logo)}`;
}

/** A bank named on a page, as its avatar draws it: its logo, or its initials on its colour. */
export function institutionAvatar(institution: {
  readonly id: string;
  readonly name: string;
  readonly look: Look;
}): AvatarFace {
  return {
    name: institution.name,
    src: institutionLogoSrc(institution.id, institution.look),
    color: institution.look.color,
  };
}

/**
 * Sets a bank's logo from a picked file, refused here first when it cannot be one
 * (`logoFileRefusal`); the server checks its bytes and answers the logo's new version.
 */
export async function uploadInstitutionLogo(
  institutionId: string,
  file: File,
): Promise<LogoAnswer> {
  const refused = logoFileRefusal(file);

  if (refused !== undefined) {
    return { refused };
  }

  return logoAnswerOf(
    fetch(logoPath(institutionId), {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    }),
  );
}

/** Removes a bank's logo: its avatar of initials is shown again. */
export function removeInstitutionLogo(institutionId: string): Promise<LogoAnswer> {
  return logoAnswerOf(fetch(logoPath(institutionId), { method: "DELETE" }));
}

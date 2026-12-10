import { Option, Schema } from "effect";

const jsonEmailOf = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ email: Schema.String })),
);

function refusal(status: 400 | 415, code: string, message: string) {
  return { refused: Response.json({ code, message }, { status }) };
}

/**
 * The e-mail a sign-in tries, read from the body as better-auth reads it: a JSON body or a form
 * body (`application/x-www-form-urlencoded`), the media types its `/sign-in/email` allows. Any
 * other body is refused here, so that no sign-in reaches better-auth without going through the
 * failed-attempt limit. The request is cloned: better-auth reads it afterwards.
 */
export async function signInEmailOf(
  request: Request,
): Promise<{ email: string } | { refused: Response }> {
  const [mediaType = ""] = (request.headers.get("content-type") ?? "").toLowerCase().split(";");

  if (mediaType.trim() === "application/json") {
    const body = jsonEmailOf(await request.clone().text());

    return Option.isSome(body)
      ? { email: body.value.email }
      : refusal(400, "INVALID_SIGN_IN_BODY", "The body must be JSON with an e-mail.");
  }

  if (mediaType.trim() === "application/x-www-form-urlencoded") {
    const [email, ...more] = new URLSearchParams(await request.clone().text()).getAll("email");

    // A form may give a field twice; better-auth would keep the last. One e-mail, or none read.
    return email !== undefined && more.length === 0
      ? { email }
      : refusal(400, "INVALID_SIGN_IN_BODY", "The form must give the e-mail once.");
  }

  return refusal(
    415,
    "UNSUPPORTED_MEDIA_TYPE",
    "Send the sign-in as application/json or application/x-www-form-urlencoded.",
  );
}

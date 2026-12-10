import { describe, expect, it } from "vite-plus/test";

import { signInEmailOf } from "./sign-in-body";

const URL_ = "https://gousset.example.com/api/auth/sign-in/email";

function post(contentType: string | undefined, body: string) {
  return new Request(URL_, {
    method: "POST",
    headers: contentType === undefined ? {} : { "Content-Type": contentType },
    body,
  });
}

async function statusOf(request: Request) {
  const read = await signInEmailOf(request);

  return "refused" in read ? read.refused.status : read.email;
}

describe("the e-mail of a sign-in body", () => {
  it("is read from a JSON body", async () => {
    const body = JSON.stringify({ email: "ada@example.com", password: "a-password" });

    expect(await statusOf(post("application/json", body))).toBe("ada@example.com");
    expect(await statusOf(post("Application/JSON; charset=utf-8", body))).toBe("ada@example.com");
  });

  it("is read from a form body", async () => {
    const body = "email=ada%40example.com&password=a-password";

    expect(await statusOf(post("application/x-www-form-urlencoded", body))).toBe("ada@example.com");
    expect(await statusOf(post("application/x-www-form-urlencoded;charset=UTF-8", body))).toBe(
      "ada@example.com",
    );
  });

  it("leaves the request readable for better-auth", async () => {
    const request = post("application/json", JSON.stringify({ email: "ada@example.com" }));

    await signInEmailOf(request);

    expect(await request.text()).toContain("ada@example.com");
  });

  it("refuses any other content type with 415", async () => {
    const body = JSON.stringify({ email: "ada@example.com", password: "a-password" });

    expect(await statusOf(post("text/plain", body))).toBe(415);
    expect(await statusOf(post("multipart/form-data; boundary=x", body))).toBe(415);
    expect(await statusOf(post("application/vnd.api+json", body))).toBe(415);
    expect(await statusOf(post(undefined, body))).toBe(415);
  });

  it("refuses with 400 a body whose e-mail cannot be read", async () => {
    expect(await statusOf(post("application/json", "{not json"))).toBe(400);
    expect(await statusOf(post("application/json", JSON.stringify({ email: 42 })))).toBe(400);
    expect(await statusOf(post("application/json", JSON.stringify({ password: "x" })))).toBe(400);
    expect(await statusOf(post("application/x-www-form-urlencoded", "password=x"))).toBe(400);
  });

  it("refuses with 400 a form body that gives the e-mail twice", async () => {
    const body = "email=ada%40example.com&email=bob%40example.com&password=x";

    expect(await statusOf(post("application/x-www-form-urlencoded", body))).toBe(400);
  });
});

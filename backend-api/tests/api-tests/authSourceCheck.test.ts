import { AxiosResponse } from "axios";
import { randomUUID } from "crypto";
import { SESSIONS_API_INSTANCE } from "./utils/apiInstance";
import {
  expectedSecurityHeaders,
  generateRandomString,
} from "./utils/apiTestData";
import {
  createSessionForSub,
  getActiveSessionIdFromSub,
  issueBiometricToken,
} from "./utils/apiTestHelpers";
import { expect, it, describe, beforeAll } from "vitest";

const validAuthSourceCheckRequestBody = {
  sessionId: "58f4281d-d988-49ce-9586-6ef70a2be0b4",
  userSurname: "DECERQUEIRA",
  userForenames: ["KENNETH"],
  userDateOfBirth: "1965-07-08",
  validFrom: "2018-01-01",
  validUntil: "2027-12-31",
  issuingAuthority: "DVLA",
  licenceNumber: "DECER607085K912305",
  postcode: "BA2 5AA",
};

describe("POST /async/authSourceCheck", () => {
  describe("Given a request body with missing fields", () => {
    let response: AxiosResponse;

    beforeAll(async () => {
      const requestBody = { sessionId: "unused" };

      response = await SESSIONS_API_INSTANCE.post(
        "/async/authSourceCheck",
        requestBody,
      );
    });

    it("Returns a 400 'Bad Request' status code", async () => {
      expect(response.status).toBe(400);
      expect(response.statusText).toBe("Bad Request");
    });

    it("Returns a descriptive error message", async () => {
      expect(response.data).toStrictEqual({
        error: "invalid_request",
        error_description:
          "userSurname in request body is either null or undefined.",
      });
    });

    it("Returns a standard security headers", async () => {
      expect(response.headers).toEqual(
        expect.objectContaining(expectedSecurityHeaders),
      );
    });
  });

  describe("Given an invalid session", () => {
    describe("The session doesn't exist", () => {
      let response: AxiosResponse;

      beforeAll(async () => {
        response = await SESSIONS_API_INSTANCE.post("/async/authSourceCheck", {
          ...validAuthSourceCheckRequestBody,
          sessionId: randomUUID(), // Not found!
        });
      });

      it("Returns 401 Unauthorized response with invalid_session error", () => {
        expect(response.status).toBe(401);
        expect(response.statusText).toBe("Unauthorized");
        expect(response.data).toStrictEqual({
          error: "invalid_session",
          error_description: "Session does not exist or in incorrect state",
        });
        expect(response.headers).toEqual(
          expect.objectContaining(expectedSecurityHeaders),
        );
      });
    });
  });

  describe("Given a valid session", () => {
    let sessionId: string;
    let response: AxiosResponse;

    beforeAll(async () => {
      const sub = randomUUID();
      const govukSigninJourneyId = generateRandomString();

      await createSessionForSub(sub, govukSigninJourneyId);
      sessionId = await getActiveSessionIdFromSub(sub);

      await issueBiometricToken(sessionId);
    });

    describe("A request body with all required fields present", () => {
      beforeAll(async () => {
        response = await SESSIONS_API_INSTANCE.post("/async/authSourceCheck", {
          ...validAuthSourceCheckRequestBody,
          sessionId,
        });
      });

      it("Returns a 501 'Not Implemented' status code", async () => {
        expect(response.status).toBe(501);
        expect(response.statusText).toBe("Not Implemented");
      });

      it("Returns a descriptive error message", async () => {
        expect(response.data).toStrictEqual({
          error: "Not Implemented",
        });
      });

      it("Returns a standard security headers", async () => {
        expect(response.headers).toEqual(
          expect.objectContaining(expectedSecurityHeaders),
        );
      });
    });
  });
});

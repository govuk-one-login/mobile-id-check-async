import { APIGatewayProxyResult, Context } from "aws-lambda";
import "../../../tests/testUtils/matchers";
import { SessionRegistry } from "../common/session/SessionRegistry/SessionRegistry";
import { GetSessionError } from "../common/session/SessionRegistry/types";
import { buildLambdaContext } from "../testUtils/mockContext";
import { buildRequest } from "../testUtils/mockRequest";
import { errorResult, successResult } from "../utils/result";
import {
  expectedSecurityHeaders,
  mockGovukSigninJourneyId,
  mockInertSessionRegistry,
  mockSessionId,
  validAuthSourceCheckRequestBody,
  validBiometricTokenIssuedSessionAttributes,
} from "../testUtils/unitTestData";
import { IAsyncAuthSourceCheckDependencies } from "./handlerDependencies";
import { lambdaHandlerConstructor } from "./asyncAuthSourceCheckHandler";
import {
  vi,
  expect,
  it,
  beforeEach,
  describe,
  type MockInstance,
} from "vitest";

describe("Async Authoritative Source Check", () => {
  let dependencies: IAsyncAuthSourceCheckDependencies;
  let context: Context;
  let consoleErrorSpy: MockInstance;
  let consoleInfoSpy: MockInstance;
  let result: APIGatewayProxyResult;

  beforeEach(() => {
    dependencies = {
      env: {
        SESSION_TABLE_NAME: "mockTableName",
      },
      getSessionRegistry: () => mockAuthSourceCheckSessionRegistrySuccess,
    };

    context = buildLambdaContext();
    consoleErrorSpy = vi.spyOn(console, "error");
    consoleInfoSpy = vi.spyOn(console, "info");
  });

  describe("On every lambda invocation", () => {
    const iphoneUserAgent =
      "OneLogin/1.9.0 iPhone14,3 iOS/16.4 CFNetwork/1.2.3 Darwin/4.5.6";

    beforeEach(async () => {
      result = await lambdaHandlerConstructor(
        dependencies,
        {
          ...validRequest,
          headers: { "User-Agent": iphoneUserAgent },
        },
        context,
      );
    });

    it("Logs a STARTED message, including version and User-Agent", () => {
      expect(consoleInfoSpy).toHaveBeenCalledWithLogFields({
        messageCode: "MOBILE_ASYNC_AUTH_SOURCE_CHECK_STARTED",
        functionVersion: "1",
        function_arn: "arn:12345",
        userAgent: {
          userAgentHeader: iphoneUserAgent,
          deviceType: "iPhone",
        },
      });
    });

    describe("Config validation", () => {
      describe.each(["SESSION_TABLE_NAME"])(
        "Given %s environment variable is missing",
        (envVar: string) => {
          beforeEach(async () => {
            delete dependencies.env[envVar];
            result = await lambdaHandlerConstructor(
              dependencies,
              validRequest,
              context,
            );
          });
          it("returns 500 Internal server error", () => {
            expect(result).toStrictEqual({
              statusCode: 500,
              body: JSON.stringify({
                error: "server_error",
                error_description: "Internal Server Error",
              }),
              headers: expectedSecurityHeaders,
            });
          });
          it("logs INVALID_CONFIG", () => {
            expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
              messageCode: "MOBILE_ASYNC_AUTH_SOURCE_CHECK_INVALID_CONFIG",
              data: {
                missingEnvironmentVariables: [envVar],
              },
            });
          });
        },
      );
    });
    describe("With an invalid request that fails schema validation", () => {
      beforeEach(async () => {
        result = await lambdaHandlerConstructor(
          dependencies,
          {
            ...invalidPartialRequest,
            headers: { "User-Agent": iphoneUserAgent },
          },
          context,
        );
      });

      it("Logs an error code", () => {
        expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
          messageCode: "MOBILE_ASYNC_AUTH_SOURCE_CHECK_REQUEST_BODY_INVALID",
          errorMessage:
            "validFrom in request body is either null or undefined.",
        });
      });

      it("Returns a ClientError status", () => {
        expect(result.statusCode).toEqual(400);
      });

      it("Returns an error JSON body", () => {
        expect(result.body).toEqual(
          JSON.stringify({
            error: "invalid_request",
            error_description:
              "validFrom in request body is either null or undefined.",
          }),
        );
      });
    });

    describe("With an valid request", () => {
      it("Logs a completion code", () => {
        expect(consoleInfoSpy).toHaveBeenCalledWithLogFields({
          messageCode: "MOBILE_ASYNC_AUTH_SOURCE_CHECK_COMPLETED",
          persistentIdentifiers: {
            govukSigninJourneyId: mockGovukSigninJourneyId,
          },
        });
      });

      it("Returns a NotImplemented status", () => {
        expect(result.statusCode).toEqual(501);
      });
    });
  });

  describe("Retrieving a session", () => {
    describe("Given there is an unexpected error retrieving the session", () => {
      beforeEach(async () => {
        dependencies.getSessionRegistry = () => ({
          ...mockInertSessionRegistry,
          getSession: vi.fn().mockResolvedValue(
            errorResult({
              errorType: GetSessionError.INTERNAL_SERVER_ERROR,
            }),
          ),
        });
        result = await lambdaHandlerConstructor(
          dependencies,
          validRequest,
          context,
        );
      });

      it("Returns 500 Internal server error", async () => {
        expect(result).toStrictEqual({
          statusCode: 500,
          body: JSON.stringify({
            error: "server_error",
            error_description: "Internal Server Error",
          }),
          headers: expectedSecurityHeaders,
        });
      });
    });

    describe("Given failure is due to client error", () => {
      describe("Given session was not found", () => {
        beforeEach(async () => {
          dependencies.getSessionRegistry = () => ({
            ...mockInertSessionRegistry,
            getSession: vi.fn().mockResolvedValue(
              errorResult({
                errorType: GetSessionError.SESSION_NOT_FOUND,
              }),
            ),
          });
          result = await lambdaHandlerConstructor(
            dependencies,
            validRequest,
            context,
          );
        });

        it("Returns 401 Unauthorized", () => {
          expect(result).toStrictEqual({
            statusCode: 401,
            body: JSON.stringify({
              error: "invalid_session",
              error_description: "Session does not exist or in incorrect state",
            }),
            headers: expectedSecurityHeaders,
          });
        });
      });
    });

    describe("Given the session is invalid", () => {
      beforeEach(async () => {
        dependencies.getSessionRegistry = () => ({
          ...mockInertSessionRegistry,
          getSession: vi.fn().mockResolvedValue(
            errorResult({
              errorType: GetSessionError.SESSION_NOT_VALID,
            }),
          ),
        });
        result = await lambdaHandlerConstructor(
          dependencies,
          validRequest,
          context,
        );
      });

      it("Returns 401 Unauthorized", () => {
        expect(result).toStrictEqual({
          statusCode: 401,
          body: JSON.stringify({
            error: "invalid_session",
            error_description: "Session does not exist or in incorrect state",
          }),
          headers: expectedSecurityHeaders,
        });
      });
    });
  });
});

const invalidPartialRequest = buildRequest({
  body: JSON.stringify({
    sessionId: mockSessionId,
    userSurname: "DECERQUEIRA",
    userForenames: ["KENNETH"],
    userDateOfBirth: "1965-07-08",
    // validFrom should come next, causing a 'field missing' validation error.
  }),
});

const validRequest = buildRequest({
  body: JSON.stringify(validAuthSourceCheckRequestBody),
});

export const mockAuthSourceCheckSessionRegistrySuccess: SessionRegistry = {
  ...mockInertSessionRegistry,
  getSession: vi
    .fn()
    .mockResolvedValue(
      successResult(validBiometricTokenIssuedSessionAttributes),
    ),
};

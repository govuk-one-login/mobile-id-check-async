import {
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import "../../../tests/testUtils/matchers";
import { logger } from "../common/logging/logger";
import { buildCloudFormationCustomResourceEvent } from "../testUtils/mockCloudFormationCustomResourceEvent";
import { buildLambdaContext } from "../testUtils/mockContext";
import {
  MockCustomResourceEventSenderErrorResult,
  MockCustomResourceEventSenderSuccessResult,
} from "./customResourceEventSender/tests/mocks";
import { IJwksDependencies } from "./handlerDependencies";
import {
  MockJwksBuilderErrorResult,
  MockJwksBuilderSuccessResult,
} from "./jwksBuilder/tests/mocks";
import { lambdaHandlerConstructor } from "./jwksHandler";
import {
  MockJwksUploaderErrorResult,
  MockJwksUploaderSuccessResult,
} from "./jwksUploader/tests/mocks";

describe("Json Web Keys", () => {
  let dependencies: IJwksDependencies;
  let consoleInfoSpy: MockInstance;
  let consoleErrorSpy: MockInstance;
  let mockCustomResourceEventSender: MockCustomResourceEventSenderSuccessResult;

  const env = {
    ENCRYPTION_KEY_ID: "mockEncryptionKeyId",
    VERIFIABLE_CREDENTIAL_SIGNING_KEY_ID:
      "mockVerifiableCredentialSigningKeyId",
    JWKS_BUCKET_NAME: "mockJwksBucketName",
    JWKS_FILE_NAME: "mockJwksFileName",
  };

  beforeEach(() => {
    mockCustomResourceEventSender =
      new MockCustomResourceEventSenderSuccessResult();
    dependencies = {
      env,
      jwksBuilder: () => new MockJwksBuilderSuccessResult(),
      jwksUploader: () => new MockJwksUploaderSuccessResult(),
      customResourceResultSender: () => mockCustomResourceEventSender,
    };
    consoleInfoSpy = vi.spyOn(console, "info");
    consoleErrorSpy = vi.spyOn(console, "error");
  });

  describe("On every invocation", () => {
    beforeEach(async () => {
      await lambdaHandlerConstructor(
        dependencies,
        buildCloudFormationCustomResourceEvent(),
        buildLambdaContext(),
      );
    });
    it("Adds context, version and user agent to log attributes and logs STARTED message", () => {
      expect(consoleInfoSpy).toHaveBeenCalledWithLogFields({
        messageCode: "MOBILE_ASYNC_JWKS_STARTED",
        functionVersion: "1",
        function_arn: "arn:12345", // example field to verify that context has been added
        userAgent: { userAgentHeader: "", deviceType: "unknown" },
      });
    });
    it("Clears pre-existing log attributes", async () => {
      logger.appendKeys({ testKey: "testValue" });
      await lambdaHandlerConstructor(
        dependencies,
        buildCloudFormationCustomResourceEvent(),
        buildLambdaContext(),
      );
      expect(consoleInfoSpy).not.toHaveBeenCalledWithLogFields({
        testKey: "testValue",
      });
    });
  });

  describe("Environment variable validation", () => {
    describe.each(Object.keys(env))("Given %s is missing", (envVar: string) => {
      it("Logs JWKS_INVALID_CONFIG and sends a 'FAILED' custom resource result", async () => {
        dependencies.env = JSON.parse(JSON.stringify(env));
        delete dependencies.env[envVar];

        const result = await lambdaHandlerConstructor(
          dependencies,
          buildCloudFormationCustomResourceEvent(),
          buildLambdaContext(),
        );

        expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
          messageCode: "MOBILE_ASYNC_JWKS_INVALID_CONFIG",
          data: {
            missingEnvironmentVariables: [envVar],
          },
        });
        expect(mockCustomResourceEventSender.getResult()[0].result).toBe(
          "FAILED",
        );
        expect(result).toStrictEqual(undefined);
      });

      it("Logs JWKS_ERROR_SENDING_FAILED_EVENT when the custom resource result fails to send", async () => {
        dependencies.env = JSON.parse(JSON.stringify(env));
        delete dependencies.env[envVar];
        dependencies.customResourceResultSender = () =>
          new MockCustomResourceEventSenderErrorResult();

        const result = await lambdaHandlerConstructor(
          dependencies,
          buildCloudFormationCustomResourceEvent(),
          buildLambdaContext(),
        );

        expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
          messageCode: "MOBILE_ASYNC_JWKS_ERROR_SENDING_FAILED_EVENT",
          errorMessage: "Error sending Custom Resource event",
        });
        expect(result).toStrictEqual(undefined);
      });
    });

    describe("Given the RequestType is 'Delete'", () => {
      it("Sends a 'SUCCESS' custom resource result", async () => {
        const result = await lambdaHandlerConstructor(
          dependencies,
          buildCloudFormationCustomResourceEvent("Delete"),
          buildLambdaContext(),
        );

        expect(mockCustomResourceEventSender.getResult()[0].result).toBe(
          "SUCCESS",
        );
        expect(result).toStrictEqual(undefined);
      });

      it("Logs JWKS_ERROR_SENDING_SUCCESS_EVENT when the custom resource result fails to send", async () => {
        dependencies.customResourceResultSender = () =>
          new MockCustomResourceEventSenderErrorResult();

        const result = await lambdaHandlerConstructor(
          dependencies,
          buildCloudFormationCustomResourceEvent("Delete"),
          buildLambdaContext(),
        );

        expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
          messageCode: "MOBILE_ASYNC_JWKS_ERROR_SENDING_SUCCESS_EVENT",
          data: {
            errorMessage: "Error sending Custom Resource event",
          },
        });
        expect(result).toStrictEqual(undefined);
      });
    });

    describe("JWKS Builder", () => {
      describe("Given that building the JWKS fails", () => {
        it("Logs JWKS_ERROR_BUILDING_JWKS and sends a 'FAILED' custom resource result", async () => {
          dependencies.jwksBuilder = () => new MockJwksBuilderErrorResult();

          const result = await lambdaHandlerConstructor(
            dependencies,
            buildCloudFormationCustomResourceEvent(),
            buildLambdaContext(),
          );

          expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
            messageCode: "MOBILE_ASYNC_JWKS_ERROR_BUILDING_JWKS",
            data: {
              errorMessage: "Error formatting public key as JWK",
            },
          });
          expect(mockCustomResourceEventSender.getResult()[0].result).toBe(
            "FAILED",
          );
          expect(result).toStrictEqual(undefined);
        });

        it("Logs JWKS_ERROR_SENDING_FAILED_EVENT when the custom resource result fails to send", async () => {
          dependencies.customResourceResultSender = () =>
            new MockCustomResourceEventSenderErrorResult();
          dependencies.jwksBuilder = () => new MockJwksBuilderErrorResult();

          const result = await lambdaHandlerConstructor(
            dependencies,
            buildCloudFormationCustomResourceEvent(),
            buildLambdaContext(),
          );

          expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
            messageCode: "MOBILE_ASYNC_JWKS_ERROR_SENDING_FAILED_EVENT",
            data: {
              errorMessage: "Error sending Custom Resource event",
            },
          });
          expect(result).toStrictEqual(undefined);
        });
      });
    });

    describe("JWKS Uploader", () => {
      describe("Given that uploading the JWKS fails", () => {
        it("Logs JWKS_ERROR_UPLOADING_JWKS and send a 'FAILED' custom resource result", async () => {
          dependencies.jwksUploader = () => new MockJwksUploaderErrorResult();

          const result = await lambdaHandlerConstructor(
            dependencies,
            buildCloudFormationCustomResourceEvent(),
            buildLambdaContext(),
          );

          expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
            messageCode: "MOBILE_ASYNC_JWKS_ERROR_UPLOADING_JWKS",
            data: {
              errorMessage: "Error uploading file to S3",
            },
          });
          expect(mockCustomResourceEventSender.getResult()[0].result).toBe(
            "FAILED",
          );
          expect(result).toStrictEqual(undefined);
        });

        it("Logs JWKS_ERROR_SENDING_FAILED_EVENT when the custom resource result fails to send", async () => {
          dependencies.customResourceResultSender = () =>
            new MockCustomResourceEventSenderErrorResult();
          dependencies.jwksUploader = () => new MockJwksUploaderErrorResult();

          const result = await lambdaHandlerConstructor(
            dependencies,
            buildCloudFormationCustomResourceEvent(),
            buildLambdaContext(),
          );

          expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
            messageCode: "MOBILE_ASYNC_JWKS_ERROR_SENDING_FAILED_EVENT",
            data: {
              errorMessage: "Error sending Custom Resource event",
            },
          });
          expect(result).toStrictEqual(undefined);
        });
      });
    });
  });

  describe("Given the JWKS is uploaded successfully", () => {
    it("Sends a 'SUCCESS' custom event result", async () => {
      const result = await lambdaHandlerConstructor(
        dependencies,
        buildCloudFormationCustomResourceEvent(),
        buildLambdaContext(),
      );

      expect(mockCustomResourceEventSender.getResult()[0].result).toBe(
        "SUCCESS",
      );
      expect(result).toStrictEqual(undefined);
    });

    it("Logs JWKS_ERROR_SENDING_SUCCESS_EVENT when the custom resource result fails to send", async () => {
      dependencies.customResourceResultSender = () =>
        new MockCustomResourceEventSenderErrorResult();

      const result = await lambdaHandlerConstructor(
        dependencies,
        buildCloudFormationCustomResourceEvent(),
        buildLambdaContext(),
      );

      expect(consoleErrorSpy).toHaveBeenCalledWithLogFields({
        messageCode: "MOBILE_ASYNC_JWKS_ERROR_SENDING_SUCCESS_EVENT",
        data: {
          errorMessage: "Error sending Custom Resource event",
        },
      });
      expect(result).toStrictEqual(undefined);
    });
  });
});

import { CloudFormationCustomResourceEvent, Context } from "aws-lambda";
import { dependencies, IJwksDependencies } from "./handlerDependencies";
import { getJwksConfig } from "./jwksConfig";
import { LogMessage } from "../common/logging/LogMessage";
import { logger } from "../common/logging/logger";
import { setupLogger } from "../common/logging/setupLogger";

export async function lambdaHandlerConstructor(
  dependencies: IJwksDependencies,
  event: CloudFormationCustomResourceEvent,
  context: Context,
): Promise<void> {
  setupLogger(context);
  logger.info(LogMessage.JWKS_STARTED);

  const resultSender = dependencies.customResourceResultSender(event, context);

  if (event.RequestType === "Delete") {
    const sendEventResult = await resultSender.sendEvent("SUCCESS");
    if (sendEventResult.isError) {
      logger.error(LogMessage.JWKS_ERROR_SENDING_SUCCESS_EVENT, {
        data: { errorMessage: sendEventResult.value.errorMessage },
      });
    }
    return;
  }

  const configResult = getJwksConfig(dependencies.env);

  if (configResult.isError) {
    const sendEventResult = await resultSender.sendEvent("FAILED");
    if (sendEventResult.isError) {
      logger.error(LogMessage.JWKS_ERROR_SENDING_FAILED_EVENT, {
        data: { errorMessage: sendEventResult.value.errorMessage },
      });
    }
    return;
  }

  const environmentVariables = configResult.value;

  const keyIds = [
    environmentVariables.ENCRYPTION_KEY_ID,
    environmentVariables.VERIFIABLE_CREDENTIAL_SIGNING_KEY_ID,
  ];

  const jwksBuilder = dependencies.jwksBuilder(keyIds);
  const jwksBuilderResult = await jwksBuilder.buildJwks();
  if (jwksBuilderResult.isError) {
    logger.error(LogMessage.JWKS_ERROR_BUILDING_JWKS, {
      data: { errorMessage: jwksBuilderResult.value.errorMessage },
    });
    const sendEventResult = await resultSender.sendEvent("FAILED");
    if (sendEventResult.isError) {
      logger.error(LogMessage.JWKS_ERROR_SENDING_FAILED_EVENT, {
        data: { errorMessage: sendEventResult.value.errorMessage },
      });
    }
    return;
  }

  const jwks = jwksBuilderResult.value;
  const jwksUploader = dependencies.jwksUploader();
  const jwksUploaderResult = await jwksUploader.uploadJwks(
    jwks,
    environmentVariables.JWKS_BUCKET_NAME,
    environmentVariables.JWKS_FILE_NAME,
  );
  if (jwksUploaderResult.isError) {
    logger.error(LogMessage.JWKS_ERROR_UPLOADING_JWKS, {
      data: { errorMessage: jwksUploaderResult.value.errorMessage },
    });
    const sendEventResult = await resultSender.sendEvent("FAILED");
    if (sendEventResult.isError) {
      logger.error(LogMessage.JWKS_ERROR_SENDING_FAILED_EVENT, {
        data: { errorMessage: sendEventResult.value.errorMessage },
      });
    }
    return;
  }

  const sendEventResult = await resultSender.sendEvent("SUCCESS");
  if (sendEventResult.isError) {
    logger.error(LogMessage.JWKS_ERROR_SENDING_SUCCESS_EVENT, {
      data: { errorMessage: sendEventResult.value.errorMessage },
    });
  }

  logger.info(LogMessage.JWKS_COMPLETED);
}

export const lambdaHandler = lambdaHandlerConstructor.bind(null, dependencies);

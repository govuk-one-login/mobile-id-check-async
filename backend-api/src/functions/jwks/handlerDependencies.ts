import { CloudFormationCustomResourceEvent, Context } from "aws-lambda";
import {
  CustomResourceEventSender,
  ICustomResourceEventSender,
} from "./customResourceEventSender/customResourceEventSender";
import { IJwksBuilder, JwksBuilder } from "./jwksBuilder/jwksBuilder";
import { IJwksUploader, JwksUploader } from "./jwksUploader/jwksUploader";

export interface IJwksDependencies {
  env: NodeJS.ProcessEnv;
  jwksBuilder: (keyIds: string[]) => IJwksBuilder;
  jwksUploader: () => IJwksUploader;
  customResourceResultSender: (
    event: CloudFormationCustomResourceEvent,
    context: Context,
  ) => ICustomResourceEventSender;
}

export const dependencies: IJwksDependencies = {
  env: process.env,
  jwksBuilder: (keyIds: string[]) => new JwksBuilder(keyIds),
  jwksUploader: () => new JwksUploader(),
  customResourceResultSender: (
    event: CloudFormationCustomResourceEvent,
    context: Context,
  ) => new CustomResourceEventSender(event, context),
};
